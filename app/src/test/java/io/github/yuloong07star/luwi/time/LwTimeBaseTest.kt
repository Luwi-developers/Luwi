package io.github.yuloong07star.luwi.time

import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * 可信时间的六条: 跳变 / 频偏 / 回拨 / 往返 / NTP / DST
 *
 * 全部是纯函数与注入的 ticker, 不进设备也不碰 Context —— 这样它们能在 `testDebugUnitTest` 里跑
 */
class LwTimeBaseTest {
    private val anchor = LwTimeBase.Anchor(
        baseUtcMs = 1_000_000L,
        baseElapsedMs = 500_000L,
        rttMs = 18L,
        ppm = 0.0,
        takenUtcMs = 1_000_000L,
        server = "ntp.aliyun.com",
    )

    private val pattern = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm")

    @Before
    fun reset() {
        LwTimeBase.reset()
    }

    // 一、系统钟跳变不影响推算: now() 只随单调时钟走
    @Test
    fun systemClockJumpDoesNotMoveTrustedNow() {
        LwTimeBase.seed(anchor)
        LwTimeBase.useTicker { 560_000L }
        // 锚点刻意选在 1970 年附近: 只要 now() 走了墙上时间, 这个断言立刻炸
        assertEquals(1_060_000L, LwTimeBase.now())
        // 单调时钟往前一小时, 可信时间就严格加一小时 (墙上时间在这条路径上一次都没读)
        LwTimeBase.useTicker { 560_000L + 3_600_000L }
        assertEquals(1_060_000L + 3_600_000L, LwTimeBase.now())
    }

    // 二、频偏回归: 真值 17 ppm, 12 条 ±5 ms 噪声, 误差小于 5 ppm
    @Test
    fun skewRegressionRecoversPpm() {
        val step = 6 * 60_000L
        val truePpm = 17.0
        val samples = (0 until 12).map { index ->
            val elapsed = 1_000_000L + index * step
            val noise = if (index % 2 == 0) 5L else -5L
            val utc = (elapsed * (1.0 + truePpm / 1_000_000.0)).toLong() + noise
            LwTimeBase.Sample(utc, elapsed, 20L + index % 3, "ntp.aliyun.com")
        }
        val ppm = LwTimeBase.estimatePpm(samples)
        assertTrue("ppm=$ppm", abs(ppm - truePpm) < 5.0)
        // 样本不足三条不估
        assertEquals(0.0, LwTimeBase.estimatePpm(samples.take(2)), 0.0)
    }

    // 三、回拨拒绝: 新锚点比旧推算落后 5 秒 -> 不接受, 时间轴不回拨
    @Test
    fun anchorRejectsBackwardsJump() {
        LwTimeBase.seed(anchor)
        LwTimeBase.useTicker { 600_000L }
        val behind = LwNtp.Reply(utcMs = 1_095_000L, elapsedMs = 600_000L, rttMs = 20L, server = "ntp.aliyun.com")
        val decision = LwTimeBase.adopt(anchor, behind, listOf(LwTimeBase.Sample(1_095_000L, 600_000L, 20L, "x")))
        assertFalse(decision.accepted)
        assertEquals(5_000L, decision.driftMs)
        // 被拒的那一版不许进时间轴: 仍是旧锚点推出来的那一刻
        assertEquals(1_100_000L, LwTimeBase.now())
        assertEquals(anchor.baseUtcMs, decision.anchor.baseUtcMs)
        // 小幅回拨 (<=200 ms) 直接接受, 用来吸掉真实 NTP 的抖动
        val small = LwNtp.Reply(utcMs = 1_100_000L - 120L, elapsedMs = 600_000L, rttMs = 20L, server = "ntp.aliyun.com")
        assertTrue(LwTimeBase.adopt(anchor, small, emptyList()).accepted)
    }

    // 四、elapsedFor 与 at 严格互逆
    @Test
    fun elapsedForRoundTrip() {
        val skewed = anchor.copy(ppm = 12.4)
        LwTimeBase.seed(skewed)
        val target = skewed.baseUtcMs + 3_600_000L
        val elapsed = LwTimeBase.elapsedFor(target)
        assertTrue(abs(LwTimeBase.at(elapsed, skewed) - target) <= 2L)
        // 同一刻的往返也要对得上
        assertEquals(skewed.baseElapsedMs, LwTimeBase.elapsedFor(skewed.baseUtcMs))
    }

    // 五、NTP: 对称往返 / 单边延迟 / 超时与时钟回退
    @Test
    fun ntpOffsetAndDelay() {
        // 对称: offset 0, rtt 200
        assertEquals(0L, LwNtp.offsetOf(t1 = 1_000L, t2 = 1_100L, t3 = 1_100L, t4 = 1_200L))
        assertEquals(200L, LwNtp.rttOf(e1 = 0L, e4 = 200L, t2 = 1_100L, t3 = 1_100L))
        // 单边延迟: 去程 1 秒, 回程 100 ms -> offset 450, rtt 1.1 秒 (超过上限, 整条丢)
        assertEquals(450L, LwNtp.offsetOf(t1 = 0L, t2 = 1_000L, t3 = 1_000L, t4 = 1_100L))
        val slow = LwNtp.rttOf(e1 = 0L, e4 = 1_100L, t2 = 1_000L, t3 = 1_000L)
        assertEquals(1_100L, slow)
        assertFalse(LwNtp.usable(slow))
        assertTrue(LwNtp.usable(0L))
        assertTrue(LwNtp.usable(LwNtp.MAX_RTT_MS))
        assertFalse(LwNtp.usable(LwNtp.MAX_RTT_MS + 1))
        // 超时 / 时钟回退: 负的 rtt 也不能用
        assertFalse(LwNtp.usable(LwNtp.rttOf(e1 = 500L, e4 = 400L, t2 = 0L, t3 = 0L)))
        // 时间戳换算: 1970-01-01T00:00:01Z
        val buffer = ByteArray(48)
        var seconds = 2_208_988_801L
        for (step in 0..3) {
            buffer[32 + 3 - step] = (seconds and 0xFF).toByte()
            seconds = seconds shr 8
        }
        assertEquals(1_000L, LwNtp.stampAt(buffer, 32))
    }

    // 六、DST: 春季缺失的那一格顺延, 秋季重复的那一格取第一次
    @Test
    fun dstGapAndOverlap() {
        val east = ZoneId.of("America/New_York")
        val gapFrom = LocalDateTime.parse("2026-03-08 01:00", pattern).atZone(east).toInstant().toEpochMilli()
        val gap = LwClock.next("daily", gapFrom, east, minutes = 150)!!
        assertEquals("2026-03-08 03:30", Instant.ofEpochMilli(gap).atZone(east).format(pattern))
        val overlapFrom = LocalDateTime.parse("2026-11-01 00:10", pattern).atZone(east).toInstant().toEpochMilli()
        val overlap = LwClock.next("daily", overlapFrom, east, minutes = 90)!!
        val at = Instant.ofEpochMilli(overlap).atZone(east)
        assertEquals("2026-11-01 01:30", at.format(pattern))
        assertEquals(java.time.ZoneOffset.ofHours(-4), at.offset)
    }
}
