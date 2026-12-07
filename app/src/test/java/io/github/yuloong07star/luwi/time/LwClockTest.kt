package io.github.yuloong07star.luwi.time

import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LwClockTest {
    private val zone = ZoneId.of("Asia/Shanghai")
    private val pattern = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm")

    private fun at(text: String): Long =
        LocalDateTime.parse(text, pattern).atZone(zone).toInstant().toEpochMilli()

    private fun text(at: Long): String =
        java.time.Instant.ofEpochMilli(at).atZone(zone).format(pattern)

    // 一、词表: 七个 kind 一个不多一个不少
    @Test
    fun vocabularyIsTheSevenKinds() {
        assertEquals(listOf("daily", "workdays", "weekend", "weekly", "monthly", "every", "once"), LwClock.KINDS)
    }

    // 二、parse: 十二例
    @Test
    fun minutesOfTwelveCases() {
        assertEquals(450, LwClock.minutesOf("07:30"))
        assertEquals(450, LwClock.minutesOf("7:30"))
        assertEquals(450, LwClock.minutesOf("07\uFF1A30"))
        assertEquals(1439, LwClock.minutesOf("23:59"))
        assertEquals(0, LwClock.minutesOf("00:00"))
        assertEquals(425, LwClock.minutesOf(" 7 : 05 "))
        assertNull(LwClock.minutesOf("24:00"))
        assertNull(LwClock.minutesOf("07:60"))
        assertNull(LwClock.minutesOf("0730"))
        assertNull(LwClock.minutesOf("7"))
        assertNull(LwClock.minutesOf(""))
        assertNull(LwClock.minutesOf("12:0a"))
    }

    // 三、位移: +30m / +2h / +1d / 认不出
    @Test
    fun offsetOfCases() {
        assertEquals(1_800_000L, LwClock.offsetOf("+30m"))
        assertEquals(7_200_000L, LwClock.offsetOf("+2h"))
        assertEquals(86_400_000L, LwClock.offsetOf("+1d"))
        assertEquals(-900_000L, LwClock.offsetOf("-15m"))
        assertNull(LwClock.offsetOf("30m"))
        assertNull(LwClock.offsetOf("+30x"))
        assertNull(LwClock.offsetOf("+"))
    }

    // 四、next: 八例 (跨天 / 工作日 / 周末 / 周几 / 月末 / 间隔 / 位移 / 绝对时刻)
    @Test
    fun nextEightCases() {
        val saturday = at("2026-12-05 10:00")
        // 1 每天: 今天是周六 10:00, 07:30 已过 -> 明天 07:30
        assertEquals("2026-12-06 07:30", text(LwClock.next("daily", saturday, zone, minutes = 450)!!))
        // 2 工作日: 周六 -> 周一 07:30
        assertEquals("2026-12-07 07:30", text(LwClock.next("workdays", saturday, zone, minutes = 450)!!))
        // 3 周末: 周六 10:00 -> 周日 07:30
        assertEquals("2026-12-06 07:30", text(LwClock.next("weekend", saturday, zone, minutes = 450)!!))
        // 4 周几: 只要周三 (2026-12-09)
        assertEquals("2026-12-09 07:30", text(LwClock.next("weekly", saturday, zone, minutes = 450, days = listOf(3))!!))
        // 5 月末: 4 月没有 31 号 -> 5 月 31 日
        assertEquals("2026-05-31 07:30", text(LwClock.next("monthly", at("2026-04-01 09:00"), zone, minutes = 450, dayOfMonth = 31)!!))
        // 6 月末: 1 月有 31 号 -> 就是 1 月 31 日
        assertEquals("2026-01-31 07:30", text(LwClock.next("monthly", at("2026-01-15 09:00"), zone, minutes = 450, dayOfMonth = 31)!!))
        // 7 间隔: 每 30 分钟
        assertEquals("2026-12-05 10:30", text(LwClock.next("every", saturday, zone, everyMinutes = 30)!!))
        // 8 一次: 位移 +30m 与绝对时刻都认
        assertEquals("2026-12-05 10:30", text(LwClock.next("once", saturday, zone, at = "+30m")!!))
        assertEquals("2026-12-03 08:00", text(LwClock.next("once", at("2026-12-01 09:00"), zone, at = "2026-12-03 08:00")!!))
        // 排不出来就是 null
        assertNull(LwClock.next("weekly", saturday, zone, minutes = 450, days = emptyList()))
        assertNull(LwClock.next("pause", saturday, zone, minutes = 450))
    }

    // 五、迟到: 四例
    @Test
    fun lateFourCases() {
        val target = at("2026-12-05 08:00")
        assertTrue(!LwClock.late(target, target))
        assertTrue(!LwClock.late(target, target + 19 * 60_000L))
        assertTrue(LwClock.late(target, target + 21 * 60_000L))
        assertTrue(LwClock.late(target, target + 2 * 60 * 60_000L))
    }

    // 六、通道: 三例
    @Test
    fun channelThreeCases() {
        assertEquals(45, LwClock.channelOf("remind"))
        assertEquals(41, LwClock.channelOf("task"))
        assertEquals(41, LwClock.channelOf("router"))
        assertEquals(45, LwClock.RC_HARD)
        assertEquals(41, LwClock.RC_REGULAR)
        assertEquals(20L, LwClock.LATE_LIMIT_MINUTES)
    }

    // 七、读数: 那一行要能读
    @Test
    fun describeSaysWhenAndHowLong() {
        val now = at("2026-12-05 08:00")
        val later = at("2026-12-05 11:12")
        assertEquals("下次 12-05 11:12 (还有 3 小时 12 分)", LwClock.describe(later, now, zone))
        val past = at("2026-12-05 07:30")
        assertEquals("下次 12-05 07:30 (已过 30 分)", LwClock.describe(past, now, zone))
    }

    // 八、没给 then.kind 时的默认: 时间类提醒, 其余开一场
    @Test
    fun defaultThenKindFallsBackByWhenKind() {
        assertEquals("remind", LwClock.defaultThenKind("time"))
        assertEquals("remind", LwClock.defaultThenKind("once"))
        assertEquals("task", LwClock.defaultThenKind("unlock"))
        assertEquals("task", LwClock.defaultThenKind("all"))
        assertEquals("task", LwClock.defaultThenKind(null))
    }

    // 九、DST 缺口: 春季 02:30 不存在, 顺延到 03:30
    @Test
    fun dstGapSkipsForward() {
        val east = ZoneId.of("America/New_York")
        val from = LocalDateTime.parse("2026-03-08 01:00", pattern).atZone(east).toInstant().toEpochMilli()
        val next = LwClock.next("daily", from, east, minutes = 150)!!
        assertEquals(
            "2026-03-08 03:30",
            java.time.Instant.ofEpochMilli(next).atZone(east).format(pattern),
        )
    }

    // 十、DST 重复: 秋季 01:30 有两次, 取第一次 (EDT)
    @Test
    fun dstOverlapTakesFirst() {
        val east = ZoneId.of("America/New_York")
        val from = LocalDateTime.parse("2026-11-01 00:10", pattern).atZone(east).toInstant().toEpochMilli()
        val next = LwClock.next("daily", from, east, minutes = 90)!!
        val at = java.time.Instant.ofEpochMilli(next).atZone(east)
        assertEquals("2026-11-01 01:30", at.format(pattern))
        assertEquals(java.time.ZoneOffset.ofHours(-4), at.offset)
    }

    // 十一、规则时刻是墙上时刻 (#26): from 差一个 985 ms 的系统钟差也排到同一刻
    @Test
    fun ruleInstantsAreWallClockInstants() {
        val eight = at("2026-12-05 08:00")
        val from = at("2026-12-05 07:30")
        // 系统钟比可信时间慢 985 ms: from 两种取值都必须排到同一个 08:00
        assertEquals(eight, LwClock.next("daily", from, zone, minutes = 480)!!)
        assertEquals(eight, LwClock.next("daily", from - 985L, zone, minutes = 480)!!)
        // 08:00 之后接上 985 ms 的差, 也只排明天, 不会被拽回今天
        assertEquals(at("2026-12-06 08:00"), LwClock.next("daily", eight + 985L, zone, minutes = 480)!!)
    }
}
