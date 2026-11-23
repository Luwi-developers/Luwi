package io.github.yuloong07star.luwi.tool

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 工具链下载那几笔进度算术 (2.8.1 #49)
 *
 * 主人那一句 "点击下载开发工具没有反应, 要求出现下载进度" 落到可量的地方只有三件:
 *
 *   1. 百分比算得对 (0 / 一半 / 满, 下超了夹回 100, 拿不到总长回 0)
 *   2. **回调不会每个字节都叫一次** (113 MB 按 64 KB 一块是 1800 次, 那样刷 UI 会把主线程压死),
 *      但也不能一声不响 —— 一趟真下载至少叫几次, 最后那一块一定叫
 *   3. 那一行字里的字节数是人话 (MB / KB / B)
 */
class ToolchainProgressTest {

    /** 工具链包 113 MB 那一档 (真正的 `luwi-toolchain.zip` 就是这么大) */
    private val packBytes = 113L * 1024 * 1024

    /* ── 百分比 ─────────────────────────────────────────────────────────── */

    @Test
    fun `百分比三档`() {
        assertEquals(0, ToolchainProgress.percentOf(0, packBytes))
        assertEquals(50, ToolchainProgress.percentOf(packBytes / 2, packBytes))
        assertEquals(100, ToolchainProgress.percentOf(packBytes, packBytes))
    }

    @Test
    fun `没有总长时回 0`() {
        assertEquals(0, ToolchainProgress.percentOf(1024, 0))
        assertEquals(0, ToolchainProgress.percentOf(1024, -1))
    }

    @Test
    fun `下超了夹回 100, 倒数的字节不出现负数`() {
        assertEquals(100, ToolchainProgress.percentOf(packBytes * 2, packBytes))
        assertEquals(0, ToolchainProgress.percentOf(-10, packBytes))
    }

    /* ── 该不该报 ───────────────────────────────────────────────────────── */

    @Test
    fun `同一百分比里没走满 256 KB 就不报`() {
        // 113 MB 的 1% 是 1.18 MB, 100 KB 这一块既没过 1% 也没过 256 KB
        assertFalse(ToolchainProgress.shouldReport(0, 0L, 100L * 1024, packBytes))
        // 走满 256 KB 就报 (哪怕百分比还没变)
        assertTrue(ToolchainProgress.shouldReport(0, 0L, ToolchainProgress.STEP_BYTES, packBytes))
        // 总长很小的时候靠百分比推着走: 1% 只有 10 字节, 那也要报
        assertTrue(ToolchainProgress.shouldReport(0, 0L, 10L, 1000L))
    }

    /**
     * 一趟真下载: 1808 块喂进去, 回调按「1% 或 256 KB」里较密的那一档走 (这里约 500 次),
     * 不是每块一次 —— 每块都刷的话是 1808 次, 桥与重组都扛不住
     *
     * 两头的闸都要量: 少于 3 次 = 界面几乎不动 (还是"点了没反应"), 超过块数的三分之一 =
     * 等于每块都在刷
     */
    @Test
    fun `一路喂字节只报有限次, 且收尾一定走满`() {
        val seen = mutableListOf<Pair<Long, Long>>()
        val reporter = ToolchainProgress.Reporter { downloaded, total -> seen += downloaded to total }
        val chunk = 64L * 1024
        var written = 0L
        reporter.feed(written, packBytes)
        while (written < packBytes) {
            written += chunk
            reporter.feed(written, packBytes)
        }
        val chunks = (packBytes + chunk - 1) / chunk
        assertTrue("回调太少 ($seen)", seen.size >= 3)
        assertTrue("回调太密 (${seen.size} 次 / $chunks 块)", seen.size.toLong() <= chunks / 3)
        // 单调不减, 收尾是总长
        var previous = -1L
        seen.forEach { (downloaded, total) ->
            assertEquals(packBytes, total)
            assertTrue("进度倒退了: $seen", downloaded >= previous)
            previous = downloaded
        }
        assertEquals(packBytes, seen.last().first)
        assertEquals(100, ToolchainProgress.percentOf(seen.last().first, seen.last().second))
    }

    @Test
    fun `续传从已有字节接着报, 不从 0 再走一遍`() {
        val seen = mutableListOf<Long>()
        val reporter = ToolchainProgress.Reporter { downloaded, _ -> seen += downloaded }
        // 断了之后从 60 MB 接着下
        reporter.feed(60L * 1024 * 1024, packBytes)
        reporter.feed(60L * 1024 * 1024 + 2 * 1024 * 1024, packBytes)
        assertEquals(2, seen.size)
        assertEquals(60L * 1024 * 1024, seen.first())
        assertTrue(seen.all { it >= 60L * 1024 * 1024 })
    }

    /* ── 那一行字 ───────────────────────────────────────────────────────── */

    @Test
    fun `字节换人话`() {
        assertEquals("0 B", ToolchainProgress.bytesText(0))
        assertEquals("300 B", ToolchainProgress.bytesText(300))
        assertEquals("5 KB", ToolchainProgress.bytesText(5L * 1024))
        assertEquals("1.5 MB", ToolchainProgress.bytesText(1024L * 1024 + 512L * 1024))
        assertEquals("113.0 MB", ToolchainProgress.bytesText(packBytes))
        assertEquals("1.00 GB", ToolchainProgress.bytesText(1024L * 1024 * 1024))
    }

    /* ── 那份读数 ───────────────────────────────────────────────────────── */

    @Test
    fun `三站在跑, 收尾两站不在跑`() {
        assertTrue(ToolchainProgress.Snapshot(ToolchainProgress.Phase.DOWNLOADING).running)
        assertTrue(ToolchainProgress.Snapshot(ToolchainProgress.Phase.UNPACKING).running)
        assertTrue(ToolchainProgress.Snapshot(ToolchainProgress.Phase.STAGING).running)
        assertFalse(ToolchainProgress.Snapshot(ToolchainProgress.Phase.IDLE).running)
        assertFalse(ToolchainProgress.Snapshot(ToolchainProgress.Phase.READY).running)
        assertFalse(ToolchainProgress.Snapshot(ToolchainProgress.Phase.FAILED).running)
    }

    @Test
    fun `读数里百分比跟着字节走`() {
        val snapshot = ToolchainProgress.Snapshot(
            phase = ToolchainProgress.Phase.DOWNLOADING,
            downloaded = packBytes / 4,
            total = packBytes,
        )
        assertEquals(25, snapshot.percent)
        // 换站之后 note 换掉, 已下字节不丢 (收尾那一行还要念它)
        val settled = snapshot.copy(phase = ToolchainProgress.Phase.READY, note = "工具链装好了")
        assertEquals(25, settled.percent)
        assertEquals("工具链装好了", settled.note)
    }

    /* ── 收尾两档 ───────────────────────────────────────────────────────── */

    /**
     * 失败那一档: 原因原样留在 note 上, 读数不再算"在跑"
     *
     * 界面两条路都靠它: 设置页那一行把这一句交给 `said`, 门户抽屉的「上一趟」那一行念同一个 note
     * (没有它, 下完 113 MB 却装不上就是"进度条停在 100% 然后没了")
     */
    @Test
    fun `失败那一档带上原因`() {
        val line = "工具链包没下下来: ghproxy.net: unexpected end of stream"
        val failed = ToolchainProgress.Snapshot(
            phase = ToolchainProgress.Phase.FAILED,
            downloaded = 40L * 1024 * 1024,
            total = packBytes,
            note = line,
        )
        assertFalse(failed.running)
        assertEquals(line, failed.note)
        // 失败时已下的那一段也照实报 (40 / 113 MB 约 35%, 人看得见"断在哪一格")
        assertEquals(35, failed.percent)
    }

    /**
     * 取消 / 重来那一档: 读数回到 IDLE, 已下字节清零、note 空
     *
     * 这一档的语义是"一个字节都不算": 门面下一次再按要能从 0% 重新走 (条上不许留着上一次的 100%)
     */
    @Test
    fun `取消那一档回到一个字节不留`() {
        val cancelled = ToolchainProgress.Snapshot()
        assertEquals(ToolchainProgress.Phase.IDLE, cancelled.phase)
        assertEquals(0L, cancelled.downloaded)
        assertEquals(0L, cancelled.total)
        assertEquals("", cancelled.note)
        assertEquals(0, cancelled.percent)
        assertFalse(cancelled.running)
    }
}
