package io.github.yuloong07star.luwi.tool

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 2.8.3 #3: 使用时段按"包级会话"回放的真值表
 *
 * 审查指出的回归: 同包多 Activity 切换时, 旧 Activity 的 PAUSED/STOPPED 会把包级 running 抹掉,
 * foreground 变空而用户还在用; 且同包切换会被当成新使用时段重置 since. 这里用纯函数钉住:
 * 同包切换两种事件顺序都不丢前台 / 不重置 since, 真正离开去别的应用或超过切换宽限才算新时段.
 */
class UsageLedgerReplayTest {

    private val pkg = "com.ss.android.ugc.aweme"
    private val other = "com.android.chrome"

    private fun up(at: Long, p: String = pkg, act: String = "A") =
        UsageSignal(p, act, at, UsageEventKind.RESUMED)

    private fun down(at: Long, p: String = pkg, act: String = "A") =
        UsageSignal(p, act, at, UsageEventKind.PAUSED)

    private fun stop(at: Long, p: String = pkg, act: String = "A") =
        UsageSignal(p, act, at, UsageEventKind.STOPPED)

    @Test
    fun `同包切换 RESUMED 在前 PAUSED 在后 不丢前台 不重置 since`() {
        val now = 600_000L
        val replay = replayUsageSignals(
            listOf(
                up(0, act = "A"),
                up(1_000, act = "B"),
                down(1_000, act = "A"),
                stop(1_100, act = "A"),
            ),
            now,
        )
        assertEquals(pkg, replay.foreground)
        assertEquals(0L, replay.foregroundSince)
        assertEquals(now, replay.totals[pkg])
    }

    @Test
    fun `同包切换 PAUSED 先 RESUMED 后 在宽限内延续同一段会话`() {
        val now = 600_000L
        val replay = replayUsageSignals(
            listOf(
                up(0, act = "A"),
                down(1_000, act = "A"),
                stop(1_100, act = "A"),
                up(1_200, act = "B"),
            ),
            now,
        )
        assertEquals(pkg, replay.foreground)
        assertEquals(0L, replay.foregroundSince)
        assertEquals(now, replay.totals[pkg])
    }

    @Test
    fun `同包同为 Activity 类的两个实例 旧实例 PAUSED 不抹掉新实例`() {
        val now = 300_000L
        val replay = replayUsageSignals(
            listOf(
                up(0, act = "Detail"),
                up(1_000, act = "Detail"),
                down(2_000, act = "Detail"),
                stop(2_100, act = "Detail"),
            ),
            now,
        )
        assertEquals(pkg, replay.foreground)
        assertEquals(0L, replay.foregroundSince)
        assertEquals(now, replay.totals[pkg])
    }

    @Test
    fun `同包切换超过宽限才算新使用时段`() {
        val now = 60_000L
        val replay = replayUsageSignals(
            listOf(
                up(0, act = "A"),
                down(1_000, act = "A"),
                stop(1_050, act = "A"),
                up(10_000, act = "B"),
            ),
            now,
        )
        assertEquals(pkg, replay.foreground)
        assertEquals(10_000L, replay.foregroundSince)
        assertEquals(1_000L + (now - 10_000L), replay.totals[pkg])
    }

    @Test
    fun `切到别的应用立刻结束旧包前台 回来是新时段`() {
        val now = 200_000L
        val replay = replayUsageSignals(
            listOf(
                up(0),
                down(100_000),
                stop(100_200),
                up(100_100, p = other, act = "Main"),
                down(150_000, p = other, act = "Main"),
                up(150_000, act = "B"),
            ),
            now,
        )
        assertEquals(pkg, replay.foreground)
        assertEquals(150_000L, replay.foregroundSince)
        assertEquals(100_000L + (now - 150_000L), replay.totals[pkg])
        assertEquals(49_900L, replay.totals[other])
    }

    @Test
    fun `离开后没有回来 前台是别的应用 旧包时长结在离开那一刻`() {
        val now = 500_000L
        val replay = replayUsageSignals(
            listOf(
                up(0),
                down(100_000),
                stop(100_200),
                up(100_100, p = other, act = "Main"),
            ),
            now,
        )
        assertEquals(other, replay.foreground)
        assertEquals(100_100L, replay.foregroundSince)
        assertEquals(100_000L, replay.totals[pkg])
        assertEquals(now - 100_100L, replay.totals[other])
    }

    @Test
    fun `熄屏 PAUSED 后没有新 RESUMED 不算前台 时长只算到 PAUSED`() {
        val now = 900_000L
        val replay = replayUsageSignals(
            listOf(
                up(0),
                down(200_000),
                stop(200_100),
            ),
            now,
        )
        assertNull(replay.foreground)
        assertEquals(0L, replay.foregroundSince)
        assertEquals(200_000L, replay.totals[pkg])
    }

    @Test
    fun `重复的 STOPPED 不会重复记时 也不影响同包另一个 Activity`() {
        val now = 120_000L
        val replay = replayUsageSignals(
            listOf(
                up(0, act = "A"),
                up(10_000, act = "B"),
                down(20_000, act = "A"),
                stop(21_000, act = "A"),
                stop(30_000, act = "A"),
            ),
            now,
        )
        assertEquals(pkg, replay.foreground)
        assertEquals(0L, replay.foregroundSince)
        assertEquals(now, replay.totals[pkg])
    }

    @Test
    fun `只有 PAUSED 没有 RESUMED 的包不入账 也不占前台`() {
        val replay = replayUsageSignals(listOf(down(1_000)), 5_000L)
        assertNull(replay.foreground)
        assertEquals(0L, replay.foregroundSince)
        assertNull(replay.totals[pkg])
    }

    @Test
    fun `空事件表 回空账`() {
        val replay = replayUsageSignals(emptyList(), 5_000L)
        assertNull(replay.foreground)
        assertEquals(0L, replay.foregroundSince)
        assertEquals(emptyMap<String, Long>(), replay.totals)
    }

    @Test
    fun `写盘 payload 无前台时显式写 foreground null 而不是省略这一格`() {
        val payload = UsageLedger.payloadOf(
            now = 1_000L,
            day = "2026-12-21",
            snapshot = UsageLedger.Snapshot(
                access = true,
                apps = listOf(UsageLedger.App("com.ss.android.ugc.aweme", "抖音", 60_000L, false)),
                foreground = null,
                foregroundSince = 0L,
            ),
        )
        assertTrue(payload.containsKey("foreground"))
        assertEquals("null", payload["foreground"].toString())
        assertEquals("1", payload["v"].toString())
        assertEquals("\"2026-12-21\"", payload["day"].toString())
        assertTrue(payload["today"].toString().contains("com.ss.android.ugc.aweme"))
        assertTrue(!payload.toString().contains("\"foreground\":{\"pkg\""))
    }

    @Test
    fun `写盘 payload 有前台时写 foreground 对象与 since`() {
        val payload = UsageLedger.payloadOf(
            now = 2_000L,
            day = "2026-12-21",
            snapshot = UsageLedger.Snapshot(
                access = true,
                apps = emptyList(),
                foreground = "com.ss.android.ugc.aweme",
                foregroundSince = 1_234L,
            ),
        )
        assertEquals(
            "{\"pkg\":\"com.ss.android.ugc.aweme\",\"since\":1234}",
            payload["foreground"].toString(),
        )
        assertEquals("[]", payload["today"].toString())
    }
}
