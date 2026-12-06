package io.github.yuloong07star.luwi.time

import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/**
 * 时间的唯一入口: 词表、解析、下一次触发都只在这里算
 *
 * 之前这些散在 AutomationRule (抽时刻) / AutomationEngine (迟到窗口) / ProactiveSchedule 与
 * RouterTick (各自排自己的闹钟) 三处, 同一天的不同任务各算各的, 常常对不齐. 现在只留一份,
 * 别处要用就调这里
 *
 * 纯函数, 不碰 Android 的类型, 也不读写任何文件
 */
internal object LwClock {
    /** 词表, 顺序就是设置页里列的顺序 */
    val KINDS = listOf("daily", "workdays", "weekend", "weekly", "monthly", "every", "once")

    /** 硬档闹钟 (setAlarmClock) 与常规闹钟的 requestCode, 全仓只有这两个号 */
    const val RC_HARD = 45
    const val RC_REGULAR = 41

    /** 迟到窗口: 过了这么久就不再补, 直接等下一次 */
    const val LATE_LIMIT_MINUTES = 20L

    /** 一周七天, 1 是周一, 连着工作日与周末两档 */
    private val WORKDAYS = listOf(1, 2, 3, 4, 5)
    private val WEEKEND = listOf(6, 7)

    /** `07:30` / `7:30` / `07：30` -> 450, 认不出来回 null */
    fun minutesOf(text: String): Int? {
        val pieces = text.trim().replace('\uFF1A', ':').split(':')
        if (pieces.size != 2) return null
        val hour = pieces[0].trim().toIntOrNull() ?: return null
        val minute = pieces[1].trim().toIntOrNull() ?: return null
        if (hour !in 0..23 || minute !in 0..59) return null
        return hour * 60 + minute
    }

    /** 带时区的 ISO 时刻 (`Z` 或 `+08:00`) -> 毫秒, 不带时区的不收 */
    fun momentOf(text: String): Long? =
        runCatching { OffsetDateTime.parse(text.trim()).toInstant().toEpochMilli() }.getOrNull()

    /** `+30m` / `+2h` / `+1d` / `-15m` -> 毫秒位移, 认不出来回 null */
    fun offsetOf(text: String): Long? {
        val value = text.trim()
        if (value.length < 3) return null
        // 必须写成 +30m / -15m, 光一个 "30m" 不收: 没有符号就没有方向
        if (value.first() != '+' && value.first() != '-') return null
        val unit = value.last().lowercaseChar()
        val per = when (unit) {
            'm' -> 60_000L
            'h' -> 60L * 60L * 1000L
            'd' -> 24L * 60L * 60L * 1000L
            else -> return null
        }
        val number = value.dropLast(1).toLongOrNull() ?: return null
        return number * per
    }

    /**
     * `once` 那个时刻: 先认 `2026-12-03 08:00` (按 [zone] 的本机墙上时间),
     * 再认位移 (`+30m`) 按 [now] 往后推; 两者都不认就是 null
     */
    fun onceAt(text: String, now: Long, zone: ZoneId): Long? {
        val value = text.trim()
        momentOf(value)?.let { return it }
        offsetOf(value)?.let { return now + it }
        val pattern = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm")
        return runCatching {
            val at = java.time.LocalDateTime.parse(value, pattern)
            at.atZone(zone).toInstant().toEpochMilli()
        }.getOrNull()
    }

    /**
     * 从 [from] 之后最近一次触发
     *
     * - `daily` / `workdays` / `weekend`: 每天的 [minutes] 那个时刻
     * - `weekly`: [days] 里那几个周几
     * - `monthly`: 每个月的 [dayOfMonth] 那一天, **小月没有 31 就跳过这个月**
     * - `every`: 每隔 [everyMinutes] 分钟一次, 从 [from] 直接加
     * - `once`: 见 [onceAt], 排不出就 null
     */
    fun next(
        kind: String,
        from: Long,
        zone: ZoneId,
        minutes: Int? = null,
        days: List<Int> = emptyList(),
        dayOfMonth: Int? = null,
        everyMinutes: Int? = null,
        at: String? = null,
    ): Long? {
        when (kind) {
            "daily", "workdays", "weekend" -> {
                val minute = minutes ?: return null
                val allow = when (kind) {
                    "workdays" -> WORKDAYS
                    "weekend" -> WEEKEND
                    else -> emptyList()
                }
                return nextMinutes(minute, allow, from, zone)
            }

            "weekly" -> {
                val minute = minutes ?: return null
                if (days.isEmpty()) return null
                return nextMinutes(minute, days, from, zone)
            }

            "monthly" -> {
                val minute = minutes ?: return null
                val day = dayOfMonth ?: return null
                return nextMonthly(day, minute, from, zone)
            }

            "every" -> {
                val gap = everyMinutes ?: return null
                if (gap <= 0) return null
                return from + gap * 60_000L
            }

            "once" -> {
                val text = at ?: return null
                val when_ = onceAt(text, from, zone) ?: return null
                return if (when_ > from) when_ else null
            }

            else -> return null
        }
    }

    /** 下一个周几/工作日里 [minutes] 那个时刻; 最多往后找 8 天 */
    private fun nextMinutes(minutes: Int, days: List<Int>, from: Long, zone: ZoneId): Long? {
        val today = Instant.ofEpochMilli(from).atZone(zone).toLocalDate()
        for (step in 0..8) {
            val date = today.plusDays(step.toLong())
            if (days.isNotEmpty() && date.dayOfWeek.value !in days) continue
            val when_ = at(date, minutes, zone)
            if (when_ > from) return when_
        }
        return null
    }

    /** 每个月的第 [dayOfMonth] 天; 这个月没有那一天 (31 号遇小月) 就跳到下个月 */
    private fun nextMonthly(dayOfMonth: Int, minutes: Int, from: Long, zone: ZoneId): Long? {
        val today = Instant.ofEpochMilli(from).atZone(zone).toLocalDate()
        for (step in 0..14) {
            val month = today.withDayOfMonth(1).plusMonths(step.toLong())
            if (dayOfMonth > month.lengthOfMonth()) continue
            val when_ = at(month.withDayOfMonth(dayOfMonth), minutes, zone)
            if (when_ > from) return when_
        }
        return null
    }

    private fun at(date: LocalDate, minutes: Int, zone: ZoneId): Long =
        date.atStartOfDay(zone).plusMinutes(minutes.toLong()).toInstant().toEpochMilli()

    /** 这次触发算不算"迟到" (过了 [LATE_LIMIT_MINUTES] 就不再补) */
    fun late(target: Long, now: Long): Boolean = now - target > LATE_LIMIT_MINUTES * 60_000L

    /**
     * 排哪条通道: 提醒类 (`remind`) 走硬档 45, 其余 (`task` / `router`) 走常规 41
     */
    fun channelOf(thenKind: String): Int = if (thenKind == "remind") RC_HARD else RC_REGULAR

    /**
     * 调用方没给"到点做什么"时的默认: 时间类默认提醒, 其余默认开一场
     *
     * 以前这里按 `task` 兜底, 会把本该准点的提醒悄悄降成常规档; 档位只由用户的配置决定
     * (自动指令的 `then.kind` / 主动对话开关), 没有或未开就什么都不做 (2026-12-06 主人定)
     */
    fun defaultThenKind(whenKind: String?): String =
        if (whenKind == "time" || whenKind == "once") "remind" else "task"

    /**
     * 一行读数: `下次 12-03 08:00 (还有 3 小时 12 分)`
     */
    fun describe(at: Long, now: Long, zone: ZoneId): String {
        val text = Instant.ofEpochMilli(at).atZone(zone).format(DateTimeFormatter.ofPattern("MM-dd HH:mm"))
        val left = at - now
        if (left <= 0) return "下次 $text (已过 ${span(-left)})"
        return "下次 $text (还有 ${span(left)})"
    }

    /** 毫秒跨度说成"3 小时 12 分" */
    private fun span(millis: Long): String {
        val total = millis / 60_000L
        val days = total / (24 * 60)
        val hours = (total % (24 * 60)) / 60
        val minutes = total % 60
        val pieces = mutableListOf<String>()
        if (days > 0) pieces += "$days 天"
        if (hours > 0) pieces += "$hours 小时"
        if (minutes > 0 || pieces.isEmpty()) pieces += "$minutes 分"
        return pieces.joinToString(" ")
    }
}
