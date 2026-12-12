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

    /** 账本文件名: `$DSH_HOME/lw/jobs.json` */
    const val FILE = "jobs.json"

    /** 过期补一次时往前让多久: 1.5 秒足够让接收器在本进程里排上, 又不会立刻重入 */
    private const val CATCH_UP_DELAY_MS = 1_500L

    /**
     * 一条排期: 谁排的 / 哪一条 / 什么时候 / 到点干什么 / 这一版 `nextAt` 已经送出去过的时刻
     *
     * `firedAt` 是给"过期补一次"用的闸: 补完这一次之后写者还没改写账时, 对账只看不动手,
     * 免得拿同一个过去的时间反复 arm, 变成每秒一次的自我重排 (2026-12-06)
     */
    data class Job(
        val source: String,
        val id: String,
        val nextAt: Long,
        val thenKind: String,
        val firedAt: Long = 0L,
        /** 上一响比目标晚多少 (业务口径, 含补发); 0 = 还没响过或没量到 */
        val lastLateMs: Long = 0L,
    )

    /** 对账与写账共用的一把锁: `read -> 判 -> 写 -> 排` 必须是一段, 否则两个写者交叉会丢行 */
    private val gate = Any()

    /** 上一次排出去的那一版账: 同源同 id 同 nextAt 同通道就不再 cancel + set 一遍 */
    @Volatile private var armedKey: String = ""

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
     * 撤了准点权限之后排哪一条: 硬档 (remind) 整条退常规, 号码一起退 —— 只有它依赖 setAlarmClock
     *
     * 2.8.2 #11 的 f4f2a840 带来的口径, 与 #26 的 ELAPSED 基准合在一条上: 退下来那条走
     * setExactAndAllowWhileIdle / setAndAllowWhileIdle, 到点日志与读数一律记 `channel=常规`
     */
    fun channelFor(job: Job, exact: Boolean): Int =
        if (channelOf(job) == LwClock.RC_HARD && exact) LwClock.RC_HARD else LwClock.RC_REGULAR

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
            jobs += Job(source, id, nextAt, thenKind, row.optLong("firedAt", 0L), row.optLong("lastLateMs", 0L))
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
    /**
     * 整本账一次写: 临时文件 + fsync + 改名
     *
     * 没有 renameTo 失败后的原地改写兜底, 改名失败就是没写进去, 由调用方如实上报
     */
    fun write(context: Context, jobs: List<Job>): Boolean = runCatching {
        val file = fileOf(context)
        val dir = file.parentFile ?: return@runCatching false
        if (!dir.isDirectory && !dir.mkdirs()) return@runCatching false
        val text = encode(jobs)
        val temp = File(dir, "$FILE.tmp")
        try {
            temp.outputStream().use { output ->
                output.write(text.toByteArray(Charsets.UTF_8))
                output.fd.sync()
            }
            temp.renameTo(file)
        } finally {
            temp.delete()
        }
    }.getOrDefault(false)

    /**
     * 只改自己那一条: 别的来源原样留着
     *
     * 三个写者各排各的闹钟, 谁都不许把别人的那一行写丢 (这正是"一本账"要解决的问题)
     * `read -> merge -> write` 三步整段上锁: 两个写者同时改账, 后写的会把先写的那一行覆盖掉
     */
    fun upsert(context: Context, source: String, id: String, nextAt: Long, thenKind: String): Boolean =
        synchronized(gate) {
            if (source !in SOURCES || id.isBlank() || nextAt <= 0L) return@synchronized false
            val jobs = read(context)
            val saved = write(context, merge(jobs, Job(source, id, nextAt, thenKind)))
            // 写完顺手把最近那一响排上: 全仓只有这一层碰 AlarmManager, 写的人不用管闹钟
            if (saved) reconcile(context)
            saved
        }

    /** 撤掉自己那一条: 排期关掉之后, 账本上不许留一个不会响的幽灵 */
    fun drop(context: Context, source: String, id: String): Boolean = synchronized(gate) {
        val jobs = read(context)
        val rest = without(jobs, source, id)
        if (rest.size == jobs.size) return@synchronized true
        val saved = write(context, rest)
        if (saved) reconcile(context)
        saved
    }

    /** 同一来源同一条目替换掉, 别人的那一行原样留着 (纯函数, 好测) */
    fun merge(jobs: List<Job>, job: Job): List<Job> {
        val previous = jobs.firstOrNull { it.source == job.source && it.id == job.id }
        val replacement = if (previous != null && previous.nextAt == job.nextAt && previous.firedAt == job.nextAt) {
            job.copy(firedAt = previous.firedAt, lastLateMs = previous.lastLateMs)
        } else {
            job
        }
        return without(jobs, job.source, job.id) + replacement
    }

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
                    .put("then", job.thenKind)
                    .put("firedAt", job.firedAt)
                    .put("lastLateMs", job.lastLateMs),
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
     * **只有硬档 (remind) 走 `setAlarmClock`** —— 它会在状态栏挂一个闹钟图标、并比普通精确闹钟更强势,
     * 常规档 (task / router) 用 `setExactAndAllowWhileIdle`; 没有准点权限就都退
     * `setAndAllowWhileIdle`, 并把 `degraded` 回报给调用方写进读数 (2026-12-06 主人定)
     *
     * 常规档 **钉在单调时钟上** (`ELAPSED_REALTIME_WAKEUP` + [LwTimeBase.wallElapsedFor]): 用户改时间、
     * 运营商校时都平移不了它; 硬档只能吃 RTC, 由 `TIME_SET` 广播与 60 秒看门狗两道兜
     *
     * 目标怎么换算 (#26): `nextAt` 是**系统钟**量出来的墙上时刻, 用排程那一刻的"系统钟差快照"
     * (`elapsedNow + nextAt - sysNow`) 换成 elapsed. 不用 [LwTimeBase.elapsedFor]: 那条按可信时间轴算,
     * 真机上系统钟慢 985 ms 就早响 985 ms, 到点两边都记成晚了 (2026-12-06)
     *
     * 幂等短路: 同源同 id 同 nextAt 同通道已经排过就不再 cancel + set 一遍 —— 系统侧每次 set 都是
     * "撤销 + 重新入队", 在 Doze 边缘反复重排会让系统重新算 defer
     */
    private fun arm(context: Context, job: Job, wakeAt: Long): Boolean {
        val manager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val exactAllowed = canArmExactly(context)
        val channel = channelFor(job, exactAllowed)
        val exact = channel == LwClock.RC_HARD || exactAllowed
        val key = job.source + "|" + job.id + "|" + job.nextAt + "|" + channel + "|" + (if (exact) "exact" else "idle")
        if (key == armedKey) return exact
        val targetElapsed = LwTimeBase.wallElapsedFor(wakeAt)
        val set = runCatching {
            val pending = checkNotNull(pendingOf(context, channel, job, targetElapsed))
            when {
                channel == LwClock.RC_HARD -> {
                    // showIntent 指门户: 点状态栏那颗闹钟图标回到应用首屏, 不落某一层
                    manager.setAlarmClock(AlarmManager.AlarmClockInfo(wakeAt, showIntentOf(context)), pending)
                    true
                }
                exact -> {
                    manager.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, targetElapsed, pending)
                    true
                }
                else -> {
                    manager.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, targetElapsed, pending)
                    true
                }
            }
        }.getOrDefault(false)
        armedKey = if (set) key else ""
        return if (set) exact else false
    }

    /**
     * 状态栏闹钟图标点开哪一页: 门户
     *
     * `MainActivity` 不带会话 id 打开时就是门户首屏 (带 id 才落到某一场对话);
     * `SINGLE_TOP` 让它复用现有窗口, 从球 / 通知回来也不会另起一屏
     */
    private fun showIntentOf(context: Context): PendingIntent = PendingIntent.getActivity(
        context,
        0,
        Intent(context, io.github.yuloong07star.luwi.MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    /** 撤掉两条通道的闹钟 (账空了、或者整条作废时用) */
    private fun cancel(context: Context) {
        armedKey = ""
        val manager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        for (channel in intArrayOf(LwClock.RC_HARD, LwClock.RC_REGULAR)) {
            runCatching {
                val pending = pendingOf(context, channel) ?: return@runCatching
                manager.cancel(pending)
                pending.cancel()
            }
        }
    }

    /**
     * 把"这一版 nextAt 已经送出去过"记进账: 补一次之后不再拿同一个过去的时间反复 arm
     *
     * @param lateMs 这一响比目标晚了多少 (业务口径), 记进 `lastLateMs` 供 `tools/clock-stats.mjs` 出分位
     */
    fun markFired(context: Context, source: String, id: String, target: Long, lateMs: Long): Boolean =
        synchronized(gate) {
            runCatching {
                val jobs = read(context)
                val hit = jobForDelivery(jobs, source, id, target) ?: return@runCatching false
                // 系统已经交付这次唤醒。落盘失败时允许对账重新排它。
                if (armedKey.startsWith("$source|$id|$target|")) armedKey = ""
                write(context, merge(jobs, hit.copy(firedAt = hit.nextAt, lastLateMs = lateMs)))
            }.getOrDefault(false)
        }

    internal fun jobForDelivery(jobs: List<Job>, source: String, id: String, target: Long): Job? =
        jobs.firstOrNull { it.source == source && it.id == id && it.nextAt == target && it.firedAt != target }

    /**
     * 清掉升级前那三条旧闹钟 (41 自动化 / 43 主动对话 / 44 判断层)
     *
     * 接收器类已经从清单里删了, 但老机器上那三条 PendingIntent 还在系统里排着; 到点会去找一个
     * 不存在的类. 这里按"组件名 + 号码"把它们找出来撤掉 —— 类不在也能匹配, 因为匹配
     * 只看 Intent 的 component 字符串; 号码只用来对上旧的那条, 不参与排程 (2026-12-06 主人定: 升级时清掉)
     */
    fun cleanupLegacy(context: Context) {
        val manager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager ?: return
        val pkg = context.packageName
        val legacy = listOf(
            41 to "$pkg.automation.AutomationAlarmReceiver",
            43 to "$pkg.tool.ProactiveAlarmReceiver",
            44 to "$pkg.tool.RouterTickReceiver",
        )
        var cleared = 0
        for ((code, className) in legacy) {
            val pending = runCatching {
                PendingIntent.getBroadcast(
                    context,
                    code,
                    Intent().setClassName(pkg, className),
                    PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE,
                )
            }.getOrNull() ?: continue
            runCatching { manager.cancel(pending) }
            runCatching { pending.cancel() }
            cleared += 1
        }
        if (cleared > 0) Log.i(TAG, "cleared $cleared legacy alarms (41/43/44)")
    }

    /**
     * 与 [arm] 里同一个 PendingIntent; extras 不参与匹配, 但接收器要靠它们认人
     *
     * [armedElapsed] 是真正排给系统的那一刻 (elapsed 口径): 到点那一拍用它算"系统唤醒晚了多少",
     * 与业务口径的 late 分开记 (2026-12-06 刀三)
     */
    private fun pendingOf(
        context: Context,
        channel: Int,
        job: Job? = null,
        armedElapsed: Long = 0L,
    ): PendingIntent? = PendingIntent.getBroadcast(
        context,
        channel,
        Intent(context, LwJobsReceiver::class.java)
            .setAction(LwJobsReceiver.ACTION)
            .putExtra(LwJobsReceiver.EXTRA_CHANNEL, channel)
            .putExtra(LwJobsReceiver.EXTRA_SOURCE, job?.source.orEmpty())
            .putExtra(LwJobsReceiver.EXTRA_ID, job?.id.orEmpty())
            .putExtra(LwJobsReceiver.EXTRA_TARGET, job?.nextAt ?: 0L)
            .putExtra(LwJobsReceiver.EXTRA_ARMED, armedElapsed),
        (if (job == null) PendingIntent.FLAG_NO_CREATE else PendingIntent.FLAG_CANCEL_CURRENT) or
            PendingIntent.FLAG_IMMUTABLE,
    )

    /**
     * 对账: 挑下一响排上; 过期的那条按 [whenDue] 处理
     * 回一行读数 (没有账就 null)
     *
     * `now` 默认取**系统钟** (#26): 账上的 `nextAt` 是按系统钟解析出来的墙上时刻, 判过期 / 补发必须用
     * 同一把尺子. 以前用可信时间, 系统钟慢的那 985 ms 会让一笔刚到点的排期看着"还没到"
     * 整段上锁: 里面会写账本, 而 write 本身不是原子的读改写
     */
    fun reconcile(
        context: Context,
        now: Long = System.currentTimeMillis(),
        zone: ZoneId = ZoneId.systemDefault(),
    ): String? = synchronized(gate) { reconcileLocked(context, now, zone) }

    /** [reconcile] 的本体: 调用方已经拿着 [gate] */
    private fun reconcileLocked(context: Context, now: Long, zone: ZoneId): String? {
        val jobs = read(context)
        val expired = jobs.filter { whenDue(it, now) == "skip" }
        val pending = jobs - expired.toSet()
        if (expired.isNotEmpty() && !write(context, pending)) {
            Log.w(TAG, "could not prune expired jobs")
        }
        val job = nextOf(pending.filter { it.firedAt != it.nextAt })
        if (job == null) {
            cancel(context)
            return null
        }
        // 补发只推迟实际唤醒，广播仍带账本的 nextAt。
        val wakeAt = if (whenDue(job, now) == "catch-up") now + CATCH_UP_DELAY_MS else job.nextAt
        val exact = arm(context, job, wakeAt)
        return reading(job.copy(nextAt = wakeAt), now, zone, degraded = !exact)
    }

    /**
     * 五个入口都走这一个: 服务起来 / 解锁 / 旧闹钟广播到点 / 一场跑完 / 15 分钟心跳
     *
     * 只做对账, 不抛错: 账本空 (reconcile 回 null) 就什么都不打; 出错只记一笔, 绝不让
     * 广播接收器或心跳线程因为一本账本崩掉
     */
    fun poke(context: Context, why: String) {
        LwTimeBase.ensure(context)
        runCatching { reconcile(context) }
            .onSuccess { line -> Log.i(TAG, "reconcile after $why: " + (line ?: "ledger empty") + LwTimeBase.badge()) }
            .onFailure { Log.w(TAG, "reconcile after $why failed", it) }
    }

    /** 一行给 logcat 看的注记: 排程的中间结论也挂在这个 TAG 上, 读数一条 `-s LwJobs` 就够 */
    fun note(text: String) {
        Log.i(TAG, text)
    }

    /** 下一次触发离现在还有多久, 读数的另一半 */
    fun leftOf(job: Job, now: Long): Long = job.nextAt - now

    /** 给日志用的一行: `channel=hard schedule=...` */
    fun logLine(job: Job): String =
        "channel=" + (if (channelOf(job) == LwClock.RC_HARD) "hard" else "regular") +
            " source=" + job.source + " id=" + job.id +
            " at=" + Instant.ofEpochMilli(job.nextAt)
}
