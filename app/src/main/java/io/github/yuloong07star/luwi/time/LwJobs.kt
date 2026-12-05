package io.github.yuloong07star.luwi.time

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import io.github.yuloong07star.luwi.host.DshHost
import java.io.File
import java.time.Instant
import java.time.ZoneId
import org.json.JSONObject

/**
 * 唯一的排程者: 全仓只有一个地方碰 AlarmManager
 *
 * 之前是自动指令 (41) / 探索 (42) / 主动对话 (43) / 判断层 (44) 四个号码各自排表, 谁也不知道
 * 别人什么时候响. 现在只有一本 `jobs.json`, 取最近的那个, 按 `then.kind` 决定 45 还是 41
 *
 * 约定: 这一层只读账, 写账的人还是各自的配置 (automation / router); 它只负责"下一响是谁"
 */
internal object LwJobs {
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
    fun arm(context: Context, job: Job): Boolean {
        val manager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pending = PendingIntent.getBroadcast(
            context,
            channelOf(job),
            Intent(context, LwJobsReceiver::class.java).apply {
                action = LwJobsReceiver.ACTION
                putExtra(LwJobsReceiver.EXTRA_SOURCE, job.source)
                putExtra(LwJobsReceiver.EXTRA_ID, job.id)
                putExtra(LwJobsReceiver.EXTRA_CHANNEL, channelOf(job))
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return runCatching {
            if (canArmExactly(context)) {
                manager.setAlarmClock(AlarmManager.AlarmClockInfo(job.nextAt, pending), pending)
                true
            } else {
                manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, job.nextAt, pending)
                false
            }
        }.getOrElse { false }
    }

    /**
     * 对账: 挑下一响排上; 过期的那条按 [whenDue] 处理
     * 回一行读数 (没有账就 null)
     */
    fun reconcile(context: Context, now: Long = System.currentTimeMillis(), zone: ZoneId = ZoneId.systemDefault()): String? {
        val job = nextOf(read(context)) ?: return null
        val due = whenDue(job, now)
        if (due == "skip") return reading(job, now, zone) + " · 跳过"
        val exact = arm(context, job)
        return reading(job, now, zone, degraded = !exact)
    }

    /** 下一次触发离现在还有多久, 读数的另一半 */
    fun leftOf(job: Job, now: Long): Long = job.nextAt - now

    /** 给日志用的一行: `channel=hard schedule=...` */
    fun logLine(job: Job): String =
        "channel=" + (if (channelOf(job) == LwClock.RC_HARD) "hard" else "regular") +
            " source=" + job.source + " id=" + job.id +
            " at=" + Instant.ofEpochMilli(job.nextAt)
}
