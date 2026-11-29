package io.github.yuloong07star.luwi.ui

import io.github.yuloong07star.luwi.channel.ScreenState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 「虚拟屏」那一层的行 ([ScreenMenu])
 *
 * 门户抽屉与球菜单都照这里画, 所以这一处说了算: 每块屏两行 (`screen-<id>` 选中 / `screen-release-<id>`
 * 只释放那一块)、头顶那句带块数、id 里的 displayId 认得回来。2026-11-24 (2.8.1 #52) 之前屏只有一块,
 * 这一层只有三行固定项; 现在行数随屏数走, 那正是那一单的验收判据之一
 */
class ScreenMenuTest {

    private fun screen(displayId: Int, label: String) = ScreenState(displayId, 1080, 2460, 480, label)

    private val two = listOf(screen(7, "开发台"), screen(9, "看片"))

    @Test
    fun `两块屏四行, 顺序是屏的先后`() {
        val rows = ScreenMenu.rows(two, selectedId = 7)

        assertEquals(
            listOf("screen-7", "screen-release-7", "screen-9", "screen-release-9"),
            rows.map { it.id },
        )
        // 名字就是人给它起的那个
        assertEquals(listOf("开发台", "释放 开发台", "看片", "释放 看片"), rows.map { it.title })
    }

    @Test
    fun `选中态只落在一块上`() {
        val rows = ScreenMenu.rows(two, selectedId = 9)

        assertFalse(rows[0].on)
        assertFalse(rows[1].on)
        assertTrue(rows[2].on)
        assertFalse(rows[3].on)
        assertTrue(rows[2].summary.contains("已选中"))
        assertTrue(rows[0].summary.contains("未选中"))
    }

    @Test
    fun `没有选中哪一块时一行都不亮`() {
        assertTrue(ScreenMenu.rows(two, selectedId = -1).none { it.on })
    }

    @Test
    fun `没有屏时一行也不出`() {
        assertTrue(ScreenMenu.rows(emptyList(), selectedId = -1).isEmpty())
    }

    // 2.8.1 #F6: 行尾徽标与缩略格只由这一层说, 门户与球菜单照画
    @Test
    fun `行尾那枚徽标说正在看还是待选`() {
        val rows = ScreenMenu.rows(two, selectedId = 9)

        assertEquals(listOf("待选", "", "正在看", ""), rows.map { it.badge })
    }

    @Test
    fun `缩略那一格只留给选中那一行`() {
        val rows = ScreenMenu.rows(two, selectedId = 9)

        assertEquals(listOf(false, false, true, false), rows.map { it.thumb })
    }

    @Test
    fun `头顶那句有几块就说几块`() {
        val plain = "虚拟屏"
        val numbered = "虚拟屏 %1\$d 块"

        assertEquals("虚拟屏", ScreenMenu.headline(0, plain, numbered))
        assertEquals("虚拟屏 1 块", ScreenMenu.headline(1, plain, numbered))
        assertEquals("虚拟屏 2 块", ScreenMenu.headline(2, plain, numbered))
    }

    @Test
    fun `id 里的 displayId 认得回来`() {
        assertEquals(7, ScreenMenu.displayIdOf("screen-7", ScreenMenu.SELECT))
        assertEquals(7, ScreenMenu.displayIdOf("screen-release-7", ScreenMenu.RELEASE))
        // 前缀不对 / 尾巴不是数 / 空态那几行: 一律 null, 免得拿一个猜出来的 id 去关屏
        assertNull(ScreenMenu.displayIdOf("screen-release-7", ScreenMenu.SELECT))
        assertNull(ScreenMenu.displayIdOf("screen-", ScreenMenu.SELECT))
        assertNull(ScreenMenu.displayIdOf("screen-abc", ScreenMenu.SELECT))
        assertNull(ScreenMenu.displayIdOf("touch", ScreenMenu.SELECT))
        assertNull(ScreenMenu.displayIdOf("none", ScreenMenu.RELEASE))
    }

    @Test
    fun `小窗那一行不会被当成分屏的行`() {
        // 2026-11-24 审查 blocker: `screen-window` 也以 `screen-` 开头, 认成屏那一行就会静默吃掉它
        assertNull(ScreenMenu.displayIdOf("screen-window", ScreenMenu.SELECT))
        assertNull(ScreenMenu.displayIdOf("screen-window", ScreenMenu.RELEASE))
        // 它也不该出现在屏那几行里 (面板上小窗是固定的一行, 不随屏数走)
        assertTrue(ScreenMenu.rows(two, selectedId = -1).none { it.id == "screen-window" })
    }

    @Test
    fun `一块屏两行的 id 都带着它自己的 displayId`() {
        val rows = ScreenMenu.rows(two, selectedId = -1)

        assertEquals(listOf(7, 7, 9, 9), rows.map { it.displayId })
        assertEquals(ScreenMenu.selectId(7), rows[0].id)
        assertEquals(ScreenMenu.releaseId(9), rows[3].id)
        assertEquals(listOf(ScreenMenu.Act.SELECT, ScreenMenu.Act.RELEASE, ScreenMenu.Act.SELECT, ScreenMenu.Act.RELEASE), rows.map { it.act })
    }
}
