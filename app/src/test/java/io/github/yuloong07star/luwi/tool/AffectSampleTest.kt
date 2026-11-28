package io.github.yuloong07star.luwi.tool

import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 五格拨完, 她下一场大概会怎么开口 (2.8.1 #F12, 卡片 `R-AFFECT-SAMPLE`)
 *
 * 六组真值: 缺省 / 语气拨到最热 / 改成先给办法 / 不提旧事 / 说来路说明白 / 四格一起改
 * 每组钉两件: **跟前面那几组都不一样** (拨了没反应等于这五格没接线), 以及**长度落在 12~40 字**
 * (太短读不出口气, 太长那一行放不下), 纯函数, 不碰设备
 */
class AffectSampleTest {

    private val default = SimSetting.Affect()
    private val baselineHot = default.copy(baseline = 2)
    private val empathyFix = default.copy(empathy = 2)
    private val recallNone = default.copy(recall = 0)
    private val honestyPlain = default.copy(honesty = 2)

    /** 「全默认之外四格都改」: 语气 / 先不先给办法 / 边界 / 提旧事 —— 透明程度留缺省 */
    private val fourChanged = default.copy(baseline = 2, empathy = 2, boundary = 0, recall = 1)

    private fun line(affect: SimSetting.Affect): String = SimSetting.affectSample(affect)

    private fun assertSample(text: String) {
        assertTrue("示例句是空的", text.isNotBlank())
        assertTrue("示例句长度 ${text.length} 落在 12~40 外面: $text", text.length in 12..40)
    }

    @Test
    fun `缺省那一组是一句 12 到 40 字的基准句`() {
        assertSample(line(default))
    }

    @Test
    fun `语气拨到最热之后与基准句不同`() {
        val text = line(baselineHot)

        assertSample(text)
        assertNotEquals("语气拨到 2 之后句式没变", line(default), text)
    }

    @Test
    fun `改成先给办法之后与前面两句都不同`() {
        val text = line(empathyFix)

        assertSample(text)
        listOf(default, baselineHot).forEach { assertNotEquals(line(it), text) }
    }

    @Test
    fun `不提旧事之后与前面三句都不同`() {
        val text = line(recallNone)

        assertSample(text)
        listOf(default, baselineHot, empathyFix).forEach { assertNotEquals(line(it), text) }
    }

    @Test
    fun `说来路说明白之后与前面四句都不同`() {
        val text = line(honestyPlain)

        assertSample(text)
        listOf(default, baselineHot, empathyFix, recallNone).forEach { assertNotEquals(line(it), text) }
    }

    @Test
    fun `四格一起改之后与前面五句都不同`() {
        val text = line(fourChanged)

        assertSample(text)
        listOf(default, baselineHot, empathyFix, recallNone, honestyPlain).forEach {
            assertNotEquals(line(it), text)
        }
    }
}
