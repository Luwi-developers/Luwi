package io.github.yuloong07star.luwi.channel

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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

    @Test
    fun `还在建的那几块也算进上限`() {
        val three = listOf(screen(7, "a"), screen(9, "b"), screen(11, "c"))

        // 三块 + 一块在建 = 到顶: 只数名单的话 (3 < 4) 会放进第四块, 而那正是并发建屏时的漏洞
        assertNull(ScreenRoster.capacityProblem(three, building = 0))
        assertTrue(ScreenRoster.capacityProblem(three, building = 1) != null)
        assertTrue(ScreenRoster.capacityProblem(three, building = 1)!!.contains("1 more being built"))
    }

    @Test
    fun `缺省名取第一个空着的号, 关掉再建不会重名`() {
        // 建了一块 (虚拟屏 1), 又建一块 (虚拟屏 2), 关掉 2 号那块之后再建:
        // 按"第几块"算会又得到「虚拟屏 2」, 面板上两行同名
        val one = screen(7, "虚拟屏 1")

        assertEquals("虚拟屏 2", ScreenRoster.defaultLabel(listOf(one)))
        assertEquals("虚拟屏 1", ScreenRoster.defaultLabel(listOf(screen(9, "开发台"))))
        // 1 号空出来就先用 1 号, 不是永远往后加
        assertEquals("虚拟屏 1", ScreenRoster.defaultLabel(listOf(screen(9, "虚拟屏 2"))))
    }

    @Test
    fun `四块都用过缺省名时缺省名仍然唯一`() {
        val named = (1..ScreenRoster.MAX_SCREENS).map { screen(it, "虚拟屏 $it") }

        val next = ScreenRoster.defaultLabel(named)

        assertFalse(named.any { it.label == next })
    }
}
