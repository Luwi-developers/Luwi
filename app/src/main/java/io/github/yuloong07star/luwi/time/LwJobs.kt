package io.github.yuloong07star.luwi.time

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import io.github.yuloong07star.luwi.host.DshHost
import java.io.File
import java.time.Instant
import java.time.ZoneId
import org.json.JSONArray
import org.json.JSONObject

/**
 * 唯一的排程者: 全仓只有一个地方碰 AlarmManager
 *
 * 之前是自动指令 (41) / 探索 (42) / 主动对话 (43) / 判断层 (44) 四个号码各自排表, 谁也不知道
 * 别人什么时候响. 现在只有一本 `jobs.json`, 取最近的那个, 按 `then.kind` 决定 45 还是 41
 *
 * 约定: 账本有三个写者 (自动指令 / 主动对话排期 / 判断层心跳), 它们各自在排自己的闹钟时顺手
 * 写下 `nextAt`; 读的人只有这一层. 拆掉旧闹钟之后, 写者也会一起并进来
 */
internal object LwJobs {
    private const val TAG = "LwJobs"

    /** 补跑之后账先推到这么远: 执行者会写回真值; 它不写就最多隔这么久再补一次 */
    private const val CATCH_UP_REST_MS = 20 * 60_000L

    /** 账本文件名: `$DSH_HOME/lw/jobs.json` */
    const val FILE = "jobs.json"

    /** 一条排期: 谁排的 / 哪一条 / 什么时候 / 到点干什么 */
    data class Job(val source: String, val id: String, val nextAt: Long, val thenKind: String)

    fun fileOf(context: Context): File = File(File(File(context.filesDir, DshHost.HOME_DIR), "lw"), FILE)

    /**
     * 挑下一响: 时间最早的先响; 同一时刻就按 source 排 (automation 先于 router), 再按 id
     * 一条都没有就 null
     */
    fun nextOf(jobs: List<Job>): Job? = jobs
        .filter { it.nextAt > 0L }
        .sortedWith(compareBy({ it.nextAt }, { if (it.source == "automation") 0 else 1 }, { it.id }))
        .firstOrNull()

    /** 到点走哪条通道: remind 硬档 45, task / router 常规 41 */
    fun channelOf(job: Job): Int = LwClock.channelOf(job.thenKind)

    /** 通道的名字, 读数与日志都用它 */
    fun channelName(channel: Int): String = if (channel == LwClock.RC_HARD) "硬档" else "常规"

    /**
     * 过期了还没响的那一条怎么办: 20 分钟内补一次, 超过就跳过
     * 回 `catch-up` / `skip` / `wait`
     */
    fun whenDue(job: Job, now: Long): String = when {
        job.nextAt > now -> "wait"
        LwClock.late(job.nextAt, now) -> "skip"
        else -> "catch-up"
    }

    /**
     * 一行读数: `automation · 08:00 起床 · 下次 12-06 08:00 (还有 9 小时 12 分) · 硬档`
     */
    fun reading(job: Job, now: Long, zone: ZoneId, degraded: Boolean = false): String {
        val channel = if (degraded) "降级" else channelName(channelOf(job))
        return "${job.source} · ${job.id} · ${LwClock.describe(job.nextAt, now, zone)} · $channel"
    }

    /** 从内容解析: 坏的条目直接丢, 不让一条脏数据挡住整本账 */
    fun parse(text: String): List<Job> {
        val root = runCatching { JSONObject(text) }.getOrNull() ?: return emptyList()
        val list = root.optJSONArray("jobs") ?: return emptyList()
        val jobs = ArrayList<Job>(list.length())
        for (index in 0 until list.length()) {
            val row = list.optJSONObject(index) ?: continue
            val source = row.optString("source").ifBlank { continue }
            val id = row.optString("id").ifBlank { continue }
            val nextAt = row.optLong("nextAt", 0L)
            if (nextAt <= 0L) continue
            val thenKind = row.optString("then").ifBlank { if (source == "automation") "task" else "router" }
            jobs += Job(source, id, nextAt, thenKind)
        }
        return jobs
    }

    /** 读账本; 没有、读坏都是空账 (不抛错) */
    fun read(context: Context): List<Job> = runCatching {
        val file = fileOf(context)
        if (!file.exists()) emptyList() else parse(file.readText())
    }.getOrElse { emptyList() }

    /** 账本认的三个来源: 自动指令 / 判断层心跳 / 主动对话排期 (后两个拆掉旧闹钟之后并成 router) */
    val SOURCES = listOf("automation", "router", "proactive")

    /**
     * 写整份账本: 先落临时文件再改名 —— 半份账本比没有账本更难查
     *
     * 写失败只回 false, 不抛错: 到点响不响现在还得看旧闹钟, 账本坏了不该把排期一起带坏
     */
    fun write(context: Context, jobs: List<Job>): Boolean = runCatching {
        val file = fileOf(context)
        val dir = file.parentFile ?: return@runCatching false
        if (!dir.isDirectory && !dir.mkdirs()) return@runCatching false
        val text = encode(jobs)
        val temp = File(dir, "$FILE.tmp")
        temp.writeText(text, Charsets.UTF_8)
        if (temp.renameTo(file)) {
            true
        } else {
            file.writeText(text, Charsets.UTF_8)
            temp.delete()
            true
        }
    }.getOrDefault(false)

    /**
     * 只改自己那一条: 别的来源原样留着
     *
     * 三个写者各排各的闹钟, 谁都不许把别人的那一行写丢 (这正是"一本账"要解决的问题)
     */
    fun upsert(context: Context, source: String, id: String, nextAt: Long, thenKind: String): Boolean {
        if (source !in SOURCES || id.isBlank() || nextAt <= 0L) return false
        val saved = write(context, merge(read(context), Job(source, id, nextAt, thenKind)))
        // 写完顺手把最近那一响排上: 全仓只有这一层碰 AlarmManager, 写的人不用管闹钟
        if (saved) reconcile(context)
        return saved
    }

    /** 撤掉自己那一条: 排期关掉之后, 账本上不许留一个不会响的幽灵 */
    fun drop(context: Context, source: String, id: String): Boolean {
        val jobs = read(context)
        val rest = without(jobs, source, id)
        if (rest.size == jobs.size) return true
        val saved = write(context, rest)
        if (saved) reconcile(context)
        return saved
    }

    /** 同一来源同一条目替换掉, 别人的那一行原样留着 (纯函数, 好测) */
    fun merge(jobs: List<Job>, job: Job): List<Job> =
        jobs.filterNot { it.source == job.source && it.id == job.id } + job

    /** 只摘掉指定的那一条 (纯函数) */
    fun without(jobs: List<Job>, source: String, id: String): List<Job> =
        jobs.filterNot { it.source == source && it.id == id }

    fun encode(jobs: List<Job>): String {
        val list = JSONArray()
        jobs.sortedWith(compareBy({ it.nextAt }, { it.source }, { it.id })).forEach { job ->
            list.put(
                JSONObject()
                    .put("source", job.source)
                    .put("id", job.id)
                    .put("nextAt", job.nextAt)
                    .put("then", job.thenKind),
            )
        }
        return JSONObject().put("jobs", list).toString(2)
    }

    /** 准点闹钟的权限: 关掉之后 setAlarmClock 会退化, 这里只回答"能不能" */
    fun canArmExactly(context: Context): Boolean = runCatching {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return@runCatching true
        val manager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        manager.canScheduleExactAlarms()
    }.getOrElse { false }

    /**
     * 排下一响: 全仓唯一一处 setAlarmClock
     *
     * 没有准点权限就退 `setAndAllowWhileIdle`, 并把 `degraded` 回报给调用方写进读数
     */
    fun arm(context: Context, job: Job, at: Long = job.nextAt): Boolean {
        val manager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pending = pendingOf(context, channelOf(job), job)
        return runCatching {
            if (canArmExactly(context)) {
                manager.setAlarmClock(AlarmManager.AlarmClockInfo(at, pending), pending)
                true
            } else {
                manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending)
                false
            }
        }.getOrElse { false }
    }

    /** 撤掉两条通道的闹钟 (账空了、或者整条作废时用) */
    fun cancel(context: Context) {
        val manager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        for (channel in intArrayOf(LwClock.RC_HARD, LwClock.RC_REGULAR)) {
            runCatching { manager.cancel(pendingOf(context, channel)) }
        }
    }

    /**
     * 与 [arm] 里同一个 PendingIntent
     *
     * extras 不参与匹配 (身份只看 action 与 requestCode), 但接收器要靠它们知道"是谁到点了":
     * 只带 action 的话 [LwJobsReceiver] 读到的 source 是空串, 到点什么也不干
     */
    private fun pendingOf(context: Context, channel: Int, job: Job? = null): PendingIntent = PendingIntent.getBroadcast(
        context,
        channel,
        Intent(context, LwJobsReceiver::class.java)
            .setAction(LwJobsReceiver.ACTION)
            .putExtra(LwJobsReceiver.EXTRA_SOURCE, job?.source.orEmpty())
            .putExtra(LwJobsReceiver.EXTRA_ID, job?.id.orEmpty())
            .putExtra(LwJobsReceiver.EXTRA_CHANNEL, channel),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    /**
     * 对账: 挑下一响排上; 过期的那条按 [whenDue] 处理
     * 回一行读数 (没有账就 null)
     */
    fun reconcile(context: Context, now: Long = System.currentTimeMillis(), zone: ZoneId = ZoneId.systemDefault()): String? {
        val job = nextOf(read(context))
        if (job == null) {
            cancel(context)
            return null
        }
        val due = whenDue(job, now)
        if (due == "skip") {
            // 过期太久的整条作废: 撤掉闹钟, 下一笔账由写者补
            cancel(context)
            return reading(job, now, zone) + " · 跳过"
        }
        if (due == "catch-up") {
            // 已过点但还在补跑窗口里: 先把账推到窗口之外, 再按"现在"补这一响
            // 不推的话 arm 进去的还是过去的时刻, 响完 poke 又排, 20 分钟内会重排成风暴
            write(context, merge(read(context), job.copy(nextAt = now + CATCH_UP_REST_MS)))
            val exact = arm(context, job.copy(nextAt = now + CATCH_UP_REST_MS), at = now)
            return reading(job, now, zone, degraded = !exact) + " · 补跑"
        }
        val exact = arm(context, job)
        return reading(job, now, zone, degraded = !exact)
    }

    /**
     * 五个入口都走这一个: 服务起来 / 解锁 / 旧闹钟广播到点 / 一场跑完 / 15 分钟心跳
     *
     * 只做对账, 不抛错: 账本空 (reconcile 回 null) 就什么都不打; 出错只记一笔, 绝不让
     * 广播接收器或心跳线程因为一本账本崩掉
     */
    fun poke(context: Context, why: String) {
        runCatching { reconcile(context) }
            .onSuccess { line -> if (line != null) Log.i(TAG, "reconcile after $why: $line") }
            .onFailure { Log.w(TAG, "reconcile after $why failed", it) }
    }

    /** 下一次触发离现在还有多久, 读数的另一半 */
    fun leftOf(job: Job, now: Long): Long = job.nextAt - now

    /** 给日志用的一行: `channel=hard schedule=...` */
    fun logLine(job: Job): String =
        "channel=" + (if (channelOf(job) == LwClock.RC_HARD) "hard" else "regular") +
            " source=" + job.source + " id=" + job.id +
            " at=" + Instant.ofEpochMilli(job.nextAt)
}
