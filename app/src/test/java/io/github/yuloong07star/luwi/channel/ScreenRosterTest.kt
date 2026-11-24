package io.github.yuloong07star.luwi.channel

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 虚拟屏名单那三条算术 ([ScreenRoster])
 *
 * 2026-11-24 (2.8.1 #52) 之前这里是单槽: 建新屏先关旧屏, `screens` 永远只有一块。主人要"允许 luwi 使用
 * 多个虚拟屏"之后, 三条事必须成立 —— 建两块就是两块、释放一块只掉一块、到上限时说一句能照做的话。
 * 这三条是那一单的验收判据 ("建两块 screens 长度为 2"、"按 displayId 释放只掉一块"), 而且它们不需要
 * 设备就能量
 */
class ScreenRosterTest {

    private fun screen(displayId: Int, label: String) = ScreenState(displayId, 1080, 2460, 480, label)

    @Test
    fun `建第二块不会挤掉第一块`() {
        val first = screen(7, "开发台")
        val second = screen(9, "看片")

        val after = ScreenRoster.withAdded(ScreenRoster.withAdded(emptyList(), first), second)

        assertEquals(2, after.size)
        assertEquals(listOf(7, 9), after.map { it.displayId })
    }

    @Test
    fun `按 displayId 释放只掉那一块`() {
        val screens = listOf(screen(7, "开发台"), screen(9, "看片"), screen(11, "地图"))

        val after = ScreenRoster.without(screens, 9)

        assertEquals(listOf(7, 11), after.map { it.displayId })
        assertEquals(listOf(9), screens.map { it.displayId }.filterNot { it == 7 || it == 11 })
    }

    @Test
    fun `释放一个不认识的 id 什么都不动`() {
        val screens = listOf(screen(7, "开发台"), screen(9, "看片"))

        assertEquals(screens, ScreenRoster.without(screens, 404))
    }

    @Test
    fun `上限是四块`() {
        assertEquals(4, ScreenRoster.MAX_SCREENS)
    }

    @Test
    fun `没到上限时不说二话`() {
        val three = listOf(screen(7, "a"), screen(9, "b"), screen(11, "c"))

        assertNull(ScreenRoster.capacityProblem(three))
    }

    @Test
    fun `到上限时说清是哪几块挡着, 并且给的是能照做的那一步`() {
        val four = listOf(screen(7, "开发台"), screen(9, "看片"), screen(11, "地图"), screen(13, "文档"))

        val said = ScreenRoster.capacityProblem(four)

        assertTrue(said != null)
        assertTrue(said!!.contains("4 virtual screens"))
        // 这句话是给模型看的: 要点名"去关一块", 而不是"我替你关掉最老的"
        assertTrue(said.contains("lw_screen_release"))
        assertTrue(said.contains("\"开发台\" (displayId 7)"))
        assertTrue(said.contains("displayId 13"))
    }
}
