package io.github.yuloong07star.luwi.ui

import io.github.yuloong07star.luwi.channel.ScreenState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 「虚拟屏」那一层的徽标与空态行 (2.8.1 #F6)
 *
 * 屏怎么排由 [ScreenMenu] 说了算 (#52 的 `ScreenMenuTest` 管那一半), 这一段管 #F6 加在上面的两件事:
 * 每块屏**选中那一行**尾部那枚「使用中 / 空闲」, 以及空态那行在建屏在途时不可点
 *
 * 全是纯函数真跑, 不碰设备: 屏用 [ScreenState] 造, 文案照 `values-zh` 给 (两块文案 `虚拟屏 %1$d 块` /
 * 使用中 / 空闲 / 建一块虚拟屏 / 正在建…). 0 块 2 例 / 2 块 4 例, 与判据工具那两节同口径
 */
class ScreenPanelTest {

    private val busy = "使用中"
    private val idle = "空闲"

    private fun screen(id: Int, label: String) =
        ScreenState(displayId = id, width = 1080, height = 2400, dpi = 440, label = label)

    // ── 0 块: 空态那一行可点, 一块屏行都没有 ─────────────────────────────────

    @Test
    fun `0 块时只有一行可点的建屏行`() {
        val row = ScreenMenu.createRow(creating = false, hint = "建一块虚拟屏", pending = "正在建…")
        assertEquals("建一块虚拟屏", row.title)
        assertTrue(row.enabled)
        assertTrue(ScreenMenu.rows(emptyList(), -1).isEmpty())
    }

    @Test
    fun `建屏在途时那一行不可点且写正在建`() {
        val row = ScreenMenu.createRow(creating = true, hint = "建一块虚拟屏", pending = "正在建…")
        assertEquals("正在建…", row.title)
        assertFalse(row.enabled)
    }

    // ── 2 块: 每块两行, 选中那一行带状态徽标 ─────────────────────────────────

    @Test
    fun `2 块时头顶那句写块数`() {
        // 资源里那一句是 `虚拟屏 %1$d 块` (位置参数); 这里用 `%d` 量同一件事, 免得在源码里写 `$`
        assertEquals("虚拟屏 2 块", ScreenMenu.headline(2, "虚拟屏", "虚拟屏 %d 块"))
    }

    @Test
    fun `2 块时每块两行且 id 带 displayId`() {
        val rows = ScreenMenu.rows(listOf(screen(2, "开发台"), screen(3, "看片")), 2)
        assertEquals(
            listOf("screen-2", "screen-release-2", "screen-3", "screen-release-3"),
            rows.map { it.id },
        )
    }

    @Test
    fun `2 块时只有选中的那块写使用中, 释放行不带徽标`() {
        val rows = ScreenMenu.rows(listOf(screen(2, "开发台"), screen(3, "看片")), 2)
        assertEquals(
            listOf("使用中", null, "空闲", null),
            rows.map { ScreenMenu.badgeOf(it, busy, idle)?.text },
        )
        assertEquals(
            listOf(ScreenMenu.BUSY, null, ScreenMenu.IDLE, null),
            rows.map { ScreenMenu.badgeOf(it, busy, idle)?.state },
        )
    }

    @Test
    fun `释放那一行不带徽标`() {
        val release = ScreenMenu.rows(listOf(screen(7, "开发台")), 7).single { it.act == ScreenMenu.Act.RELEASE }
        assertNull(ScreenMenu.badgeOf(release, busy, idle))
    }

    // ── 缩略那一格: 尺寸变了 / 过了 TTL 都要重拍 ─────────────────────────────

    @Test
    fun `缩略按尺寸认格, 改过尺寸的那一格不许再用`() {
        val tall = screen(2, "开发台")
        val wide = tall.copy(width = 2400, height = 1080)
        assertTrue(ScreenThumb.thumbSized(1080, 2400, tall))
        assertFalse(ScreenThumb.thumbSized(1080, 2400, wide))
        // 交出去只看尺寸、过期照画; 重拍才看 TTL —— 一分钟前拍的那张仍然能画, 但该重拍了
        assertTrue(ScreenThumb.thumbSized(1080, 2400, tall))
        assertFalse(ScreenThumb.thumbFresh(1080, 2400, 1_000L, tall, 61_000L, ScreenThumb.THUMB_TTL_MS))
    }

    @Test
    fun `缩略一拍攒久了要重拍`() {
        val one = screen(2, "开发台")
        val ttl = ScreenThumb.THUMB_TTL_MS
        // 从常量取值而不是自己写一个字面量: 常量被改成分钟级时这条跟着红
        assertTrue(ScreenThumb.thumbFresh(1080, 2400, 1_000L, one, 1_000L + ttl - 1, ttl))
        assertFalse(ScreenThumb.thumbFresh(1080, 2400, 1_000L, one, 1_000L + ttl, ttl))
    }

    @Test
    fun `缩略按 3 倍屏画 (32 dp 那一档)`() {
        assertEquals(96, ScreenThumb.THUMB_TARGET_PX)
    }
}
