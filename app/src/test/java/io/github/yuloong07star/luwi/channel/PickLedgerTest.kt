package io.github.yuloong07star.luwi.channel

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 挑选台账与出网准入 (2.8.1 #55, 评审 B1 / B5)
 *
 * 这本账只在特权进程的内存里, 所以这里能真跑: 记一笔 → 认, 改一个字符 → 不认, 没记过 → 不认。**这张表
 * 里没有一行是恒真的** —— 谁把 `holds` 改成 `return true`, 下面第二条与第三条当场红
 */
class PickLedgerTest {

    private val one = "a".repeat(64)
    private val two = "b".repeat(64)

    @Test
    fun `记一笔就认这一笔`() {
        val ledger = PickLedger()
        assertFalse(ledger.holds(one))
        assertTrue(ledger.remember(one, "/sdcard/DSH/Luwi/lw-in/shot.png"))
        assertTrue(ledger.holds(one))
        assertEquals("/sdcard/DSH/Luwi/lw-in/shot.png", ledger.pathOf(one))
        assertEquals(1, ledger.size())
    }

    @Test
    fun `没记过的一律不认`() {
        val ledger = PickLedger()
        ledger.remember(one, "/x/a.png")
        assertFalse(ledger.holds(two))
        // 改一个字符就是另一份内容
        assertFalse(ledger.holds(one.dropLast(1) + "c"))
        // 长度不对的 sha 进不了账
        assertFalse(ledger.remember("short", "/x/b.png"))
        assertFalse(ledger.holds("short"))
    }

    @Test
    fun `大小写与空白归一`() {
        val ledger = PickLedger()
        assertTrue(ledger.remember("  ${"AB".repeat(32)}  ", "/x/a.png"))
        assertTrue(ledger.holds("ab".repeat(32)))
    }

    @Test
    fun `超过上限挤掉最久没问过的那一份`() {
        val ledger = PickLedger(capacity = 3)
        for (index in 0 until 4) {
            ledger.remember(("%064x").format(index), "/x/$index.png")
        }
        assertEquals(3, ledger.size())
        // 第 0 份被挤掉, 后三份在
        assertFalse(ledger.holds("%064x".format(0)))
        assertTrue(ledger.holds("%064x".format(3)))
    }

    @Test
    fun `重启就是空账`() {
        val ledger = PickLedger()
        ledger.remember(one, "/x/a.png")
        val restarted = PickLedger()
        assertFalse(restarted.holds(one))
    }
}

/**
 * 准入: 开关 / 台账 / 预算 / 一次性票 (评审 B2)
 *
 * 票那两条是这一组的重点: 一枚只能花一次, 而且只对发它的那个 sha 有效 —— 没有这两条, 那张票就等于又
 * 一枚落盘的口令
 */
class OcrAdmissionTest {

    private val one = "a".repeat(64)
    private val two = "b".repeat(64)

    private fun admitted(): OcrAdmission {
        val ledger = PickLedger()
        ledger.remember(one, "/x/a.png")
        return OcrAdmission(ledger)
    }

    @Test
    fun `开关关着直接拒`() {
        val grant = admitted().admit(one, cloudSwitch = false)
        assertFalse(grant.admitted)
        assertEquals("", grant.ticket)
    }

    @Test
    fun `没挑过的直接拒`() {
        val grant = admitted().admit(two, cloudSwitch = true)
        assertFalse(grant.admitted)
        assertEquals("", grant.ticket)
    }

    @Test
    fun `挑过且开关开着才给票`() {
        val grant = admitted().admit(one, cloudSwitch = true)
        assertTrue(grant.admitted)
        assertTrue(grant.ticket.isNotEmpty())
    }

    @Test
    fun `一枚票只能用一次`() {
        val admission = admitted()
        val grant = admission.admit(one, cloudSwitch = true)
        assertTrue(admission.spend(grant.ticket, one))
        assertFalse(admission.spend(grant.ticket, one))
    }

    @Test
    fun `票绑着发它的那个 sha`() {
        val admission = admitted()
        val grant = admission.admit(one, cloudSwitch = true)
        assertFalse(admission.spend(grant.ticket, two))
        // 绑错了一次不算花掉, 换回对的 sha 仍然能用
        assertTrue(admission.spend(grant.ticket, one))
    }

    @Test
    fun `预算用完就拒`() {
        var now = 0L
        val ledger = PickLedger()
        ledger.remember(one, "/x/a.png")
        val admission = OcrAdmission(ledger, hourlyMax = 2, now = { now })
        assertTrue(admission.admit(one, true).admitted)
        now += 1_000
        assertTrue(admission.admit(one, true).admitted)
        now += 1_000
        assertFalse(admission.admit(one, true).admitted)
        // 过了一小时又有了 (记账里那两条已经过期)
        now += 3_600_000
        assertTrue(admission.admit(one, true).admitted)
    }
}
