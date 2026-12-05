package io.github.yuloong07star.luwi.tool

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 「更多设置」那一份的读与写 (2026-11-10)
 *
 * 两批: ① 表情那两格 —— **缺键回缺省**、**越界夹进范围**、**坏值不炸**;
 * ② 去群味 —— 带全 14 个群味老键的 `sim.json` **读得回来不炸**, 而写盘**一个老键都不写**
 * (方案 `docs/Luwi-更多设置去群味-方案-2026-11-10.md`)
 */
class SimSettingTest {

    private val json = Json

    private fun root(text: String): JsonObject = json.parseToJsonElement(text) as JsonObject

    @Test
    fun `没有 sticker 段时回 2 MB 与 200 张`() {
        val sticker = SimSetting.planFrom(root("""{"v":1}""")).sticker

        assertEquals(2, sticker.maxMb)
        assertEquals(200, sticker.maxCount)
        assertEquals(2L * 1024 * 1024, sticker.maxBytes)
    }

    @Test
    fun `两格都读得回来`() {
        val sticker = SimSetting.planFrom(root("""{"sticker":{"maxMb":5,"maxCount":30}}""")).sticker

        assertEquals(5, sticker.maxMb)
        assertEquals(30, sticker.maxCount)
    }

    @Test
    fun `越界夹进范围 (单张 1到20, 张数 20到500)`() {
        assertEquals(1, SimSetting.planFrom(root("""{"sticker":{"maxMb":0,"maxCount":0}}""")).sticker.maxMb)
        assertEquals(20, SimSetting.planFrom(root("""{"sticker":{"maxMb":999}}""")).sticker.maxMb)
        assertEquals(500, SimSetting.planFrom(root("""{"sticker":{"maxCount":99999}}""")).sticker.maxCount)
    }

    @Test
    fun `坏值回缺省, 不炸`() {
        val sticker = SimSetting.planFrom(root("""{"sticker":{"maxMb":"很大","maxCount":null}}""")).sticker

        assertEquals(2, sticker.maxMb)
        assertEquals(200, sticker.maxCount)
    }

    @Test
    fun `sticker 段本身坏掉时也回缺省`() {
        assertEquals(2, SimSetting.planFrom(root("""{"sticker":"nope"}""")).sticker.maxMb)
    }

    @Test
    fun `两个范围就是 1到20 与 20到500`() {
        assertEquals(1..20, SimSetting.STICKER_MB_RANGE)
        assertEquals(20..500, SimSetting.STICKER_COUNT_RANGE)
    }

    /** 2026-11-15 (主人: "当前发送表情包的概率太小"): 多久贴一张, 0 = 不贴 */
    @Test
    fun `多久贴一张缺省 4, 范围 0到20, 越界与坏值都夹回`() {
        assertEquals(0..20, SimSetting.STICKER_EVERY_RANGE)
        assertEquals(4, SimSetting.planFrom(root("""{"v":1}""")).sticker.everyN)
        assertEquals(0, SimSetting.planFrom(root("""{"sticker":{"everyN":0}}""")).sticker.everyN)
        assertEquals(20, SimSetting.planFrom(root("""{"sticker":{"everyN":99}}""")).sticker.everyN)
        assertEquals(0, SimSetting.planFrom(root("""{"sticker":{"everyN":-3}}""")).sticker.everyN)
        assertEquals(4, SimSetting.planFrom(root("""{"sticker":{"everyN":"很多"}}""")).sticker.everyN)
    }

    @Test
    fun `多久贴一张会落盘 (toJson 里有 everyN 这一格)`() {
        val plan = SimSetting.Plan(sticker = SimSetting.Sticker(everyN = 7))
        val sticker = SimSetting.toJson(plan)["sticker"] as JsonObject
        assertEquals("7", sticker["everyN"].toString())
        assertEquals("2", sticker["maxMb"].toString())
    }

    /** 2026-11-20 (方案 §9.2): 情绪与关系那五格, 缺键 / 越界 / 坏值都落到缺省或范围里 */
    @Test
    fun `没有 affect 段时回 1 · 0 · 1 · 2 · 1`() {
        val affect = SimSetting.planFrom(root("""{"v":1}""")).affect

        assertEquals(SimSetting.Affect(), affect)
        assertEquals(1, affect.baseline)
        assertEquals(0, affect.empathy)
        assertEquals(1, affect.boundary)
        assertEquals(2, affect.recall)
        assertEquals(1, affect.honesty)
    }

    @Test
    fun `五格都读得回来`() {
        val affect = SimSetting.planFrom(
            root("""{"affect":{"baseline":2,"empathy":2,"boundary":0,"recall":3,"honesty":0}}"""),
        ).affect

        assertEquals(2, affect.baseline)
        assertEquals(2, affect.empathy)
        assertEquals(0, affect.boundary)
        assertEquals(3, affect.recall)
        assertEquals(0, affect.honesty)
    }

    @Test
    fun `五格的越界夹进范围, 坏值回缺省`() {
        assertEquals(2, SimSetting.planFrom(root("""{"affect":{"baseline":9}}""")).affect.baseline)
        assertEquals(0, SimSetting.planFrom(root("""{"affect":{"boundary":-3}}""")).affect.boundary)
        assertEquals(3, SimSetting.planFrom(root("""{"affect":{"recall":99}}""")).affect.recall)
        assertEquals(1, SimSetting.planFrom(root("""{"affect":{"honesty":"很透明"}}""")).affect.honesty)
    }

    @Test
    fun `affect 段本身坏掉时也回缺省`() {
        assertEquals(SimSetting.Affect(), SimSetting.planFrom(root("""{"affect":"nope"}""")).affect)
    }

    @Test
    fun `五个范围就是 0到2 三次, 0到3 一次, 再一个 0到2`() {
        assertEquals(0..2, SimSetting.AFFECT_BASELINE_RANGE)
        assertEquals(0..2, SimSetting.AFFECT_EMPATHY_RANGE)
        assertEquals(0..2, SimSetting.AFFECT_BOUNDARY_RANGE)
        assertEquals(0..3, SimSetting.AFFECT_RECALL_RANGE)
        assertEquals(0..2, SimSetting.AFFECT_HONESTY_RANGE)
    }

    @Test
    fun `五格都会落盘 (toJson 的 affect 段)`() {
        val plan = SimSetting.Plan(
            affect = SimSetting.Affect(baseline = 0, empathy = 1, boundary = 2, recall = 3, honesty = 0),
        )
        val affect = SimSetting.toJson(plan)["affect"] as JsonObject

        assertEquals("0", affect["baseline"].toString())
        assertEquals("1", affect["empathy"].toString())
        assertEquals("2", affect["boundary"].toString())
        assertEquals("3", affect["recall"].toString())
        assertEquals("0", affect["honesty"].toString())
    }

    @Test
    fun `带全 14 个群味老键的 sim 文件也读得回来 (不认识的就当没有)`() {
        val plan = SimSetting.planFrom(
            root(
                """
                {"v":1,
                 "wake":{"mode":"active","gapMinMs":120000,"gapMaxMs":180000,"preSleepWaitMs":0,
                   "triggers":{"name":false,"keywords":true,"question":true,"poke":false,
                     "probability":0.5,"anyMessage":true},
                   "maxWakePerMinute":3,"maxWakePerHour":9,"noActionLimit":5,
                   "quietEnabled":false,"quietFrom":"01:00","quietTo":"02:00"},
                 "wait":{"defaultMs":1000,"quietMs":2000,"minQuietAfterNewMs":3000},
                 "context":{"wakeMessageLimit":3,"wakeMaxChars":1000},
                 "router":{"gameMinutes":120,"wishDays":30}}
                """.trimIndent(),
            ),
        )

        // 留下来的那几格照读
        assertEquals(120_000L, plan.wake.gapMinMs)
        assertEquals(180_000L, plan.wake.gapMaxMs)
        assertEquals(0L, plan.wake.preSleepWaitMs)
        // 2026-11-20 撤掉的那几格 (mode / quiet*) 与群味那几段一样: 当没有, 也不崩
        // 撤掉的那几段不参与, 也不该把这一份读崩
        assertEquals(SimSetting.Send(), plan.send)
        assertEquals(SimSetting.Router(), plan.router)
        assertEquals(SimSetting.Sticker(), plan.sticker)
    }

    @Test
    fun `写盘只写留下来的键, 14 个群味老键一个都不写`() {
        val text = SimSetting.toJson(SimSetting.Plan()).toString()
        val gone = listOf(
            "triggers", "name", "keywords", "question", "poke", "probability", "anyMessage",
            "maxWakePerMinute", "maxWakePerHour", "noActionLimit",
            "wait", "defaultMs", "quietMs", "minQuietAfterNewMs",
            "context", "wakeMessageLimit", "wakeMaxChars",
            // 2026-11-10: 这两把尺子搬去 router.json, sim.json 不再写
            "gameMinutes", "wishDays",
            // 2026-11-20: 潜水 / 活跃那一格与静默那三格都搬走 / 删掉, 这一份不再写
            "mode", "quietEnabled", "quietFrom", "quietTo",
            // 2026-11-20: 三格只有数字、没有读者的开口设置
            "maxMessageChars", "maxPerMinute", "maxPerHour",
        )
        for (key in gone) {
            assertFalse("写盘里还有群味老键 $key", text.contains("\"$key\":"))
        }
        // 四段与主动场那一档都还在
        listOf("\"wake\"", "\"send\"", "\"router\"", "\"proactive\"", "\"sticker\"").forEach {
            assertTrue("写盘里缺 $it", text.contains(it))
        }
    }
    @Test
    fun `冷却缺键回 30 分钟`() {
        assertEquals(30 * 60_000L, SimSetting.planFrom(root("""{"v":1}""")).router.cooldownMs)
    }

    @Test
    fun `冷却写 0 夹到下限 10 分钟, 写 9999 分钟夹到上限 720 分钟`() {
        // 键叫 cooldownMs, 所以 9999 分钟要先换成毫秒再喂进来
        assertEquals(10 * 60_000L, SimSetting.planFrom(root("""{"router":{"cooldownMs":0}}""")).router.cooldownMs)
        assertEquals(
            720 * 60_000L,
            SimSetting.planFrom(root("""{"router":{"cooldownMs":599940000}}""")).router.cooldownMs,
        )
    }

    @Test
    fun `冷却的边界值原样保留`() {
        assertEquals(10 * 60_000L, SimSetting.planFrom(root("""{"router":{"cooldownMs":600000}}""")).router.cooldownMs)
        assertEquals(720 * 60_000L, SimSetting.planFrom(root("""{"router":{"cooldownMs":43200000}}""")).router.cooldownMs)
    }

    @Test
    fun `冷却写坏了回 30 分钟`() {
        assertEquals(30 * 60_000L, SimSetting.planFrom(root("""{"router":{"cooldownMs":"abc"}}""")).router.cooldownMs)
    }

    @Test
    fun `闸按拨出来的分钟数放行, 不再写死 30`() {
        val last = 1_000_000L
        // 拨到 10: 9 分不放、11 分放行
        assertEquals(false, ProactiveGate.open(last, last + 9 * 60_000L, 10 * 60_000L))
        assertTrue(ProactiveGate.open(last, last + 11 * 60_000L, 10 * 60_000L))
        // 拨到 720: 719 分不放、721 分放行
        assertEquals(false, ProactiveGate.open(last, last + 719 * 60_000L, 720 * 60_000L))
        assertTrue(ProactiveGate.open(last, last + 721 * 60_000L, 720 * 60_000L))
        // 不给参数时仍是缺省 30 分钟
        assertEquals(false, ProactiveGate.open(last, last + 29 * 60_000L))
        assertTrue(ProactiveGate.open(last, last + 31 * 60_000L))
    }

    @Test
    fun `被拦时那句话报的是拨出来的分钟数`() {
        val last = 1_000_000L
        val why = ProactiveGate.blockedReason(last, last + 5 * 60_000L, 10 * 60_000L)
        assertTrue(why.contains("10 分钟"))
        assertTrue(why.contains("5 分钟"))
    }

}
