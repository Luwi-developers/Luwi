package io.github.yuloong07star.luwi.host

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 「回应用」那一次请求的两条判据
 *
 * 这一条值得单测是因为它的错法是静默的: `BallReturn` 是界面那一侧 `LaunchedEffect` 的钥匙, 而 Compose
 * 的状态在"值没变"时不会通知任何人 —— 如果同一个会话连点两次拿到的是同一个对象, 第二次就什么都不发生
 * (主人 2026-10-07 报的"在 dsh 应用里双击回复框没有任何反馈"就落在这一档)
 */
class BallReturnTest {

    @Test
    fun `同一个会话连问两次也一定是一次新的请求`() {
        BallReturn.ask("session-a")
        val first = BallReturn.request
        assertEquals("session-a", first?.session)

        BallReturn.ask("session-a")
        val second = BallReturn.request
        assertEquals("session-a", second?.session)
        assertTrue(
            "第二次必须是新的序号, 否则界面那一步不会被叫到",
            (second?.seq ?: 0L) > (first?.seq ?: 0L),
        )
    }

    @Test
    fun `做完旧的请求不许把新来的那一个清掉`() {
        BallReturn.ask("session-b")
        val first = BallReturn.request
        BallReturn.ask("session-b")
        val second = BallReturn.request

        BallReturn.done(first?.seq ?: 0L)
        assertEquals("旧的收尾不该吃掉第二下", second, BallReturn.request)

        BallReturn.done(second?.seq ?: 0L)
        assertNull(BallReturn.request)
    }

    @Test
    fun `null 不进请求`() {
        BallReturn.ask("session-c")
        val before = BallReturn.request
        // `null` 是"这个 intent 没带那个键" (比如从桌面图标冷启动那一档), 界面照旧只是被提到前面
        BallReturn.ask(null)
        assertEquals("没带那个键不该盖掉已经在办的那一次", before, BallReturn.request)
        BallReturn.done(before?.seq ?: 0L)
        assertNull(BallReturn.request)
    }

    /**
     * **空串 / 空白也不进请求** (2026-12-12 主人: "浮标的返回应用按钮改成将 luwi 推到前台的逻辑";
     * "通知点按都改成只推前台")
     *
     * 以前空串是"去新会话界面"的记号; 现在球菜单与所有对话通知都只推前台, 不再有"没有就开一场新的"
     * 那一档。空串、纯空白与 null 一样: 一个字节都不写, 界面停在这一场
     */
    @Test
    fun `空串与空白都不进请求`() {
        BallReturn.ask("session-d")
        val before = BallReturn.request
        BallReturn.ask("")
        assertEquals("空串不该盖掉已经在办的那一次", before, BallReturn.request)
        BallReturn.ask("   ")
        assertEquals("纯空白也不该进请求", before, BallReturn.request)
        BallReturn.done(before?.seq ?: 0L)
        assertNull(BallReturn.request)
    }

    /**
     * **空闲的时候, 空串与空白也造不出请求** (2026-12-13 补)
     *
     * 上面那一条钉的是"不盖掉在办的那一次", 这里钉的是另一半: 一笔账都没有的时候也不许凭空开一场。
     * 它正是被删掉的那四条断言 (`空会话进请求就是去新会话界面`) 的等价物 —— **改动前这两条会红**:
     * 那时 `ask("")` 就是 `BallReturn.NEW_SESSION`, 请求会被造出来
     */
    @Test
    fun `空闲时空白也造不出请求`() {
        BallReturn.ask("session-e")
        BallReturn.done(BallReturn.request?.seq ?: 0L)
        BallReturn.ask("")
        assertNull("收尾之后, 空串不该造出新请求", BallReturn.request)
        BallReturn.ask("   ")
        assertNull("纯空白同样不造", BallReturn.request)
    }
}
