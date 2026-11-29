package io.github.yuloong07star.luwi.channel

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 识别任务的批量分组 ([OcrBatch])
 *
 * 边界只有三个: 最后一组不满、总数比 batch 小、batch 为 1 (必须与逐段跑等价)
 */
class OcrBatchTest {

    @Test
    fun `按批分组且最后一组可以不满`() {
        assertEquals(
            listOf(0..3, 4..7, 8..11, 12..15, 16..19, 20..23, 24..27, 28..28),
            OcrBatch.groups(29, 4),
        )
    }

    @Test
    fun `总数比 batch 小`() {
        assertEquals(listOf(0..2), OcrBatch.groups(3, 8))
    }

    @Test
    fun `batch 一就是逐段`() {
        assertEquals(listOf(0..0, 1..1, 2..2), OcrBatch.groups(3, 1))
    }

    @Test
    fun `空与非法参数回空表`() {
        assertTrue(OcrBatch.groups(0, 4).isEmpty())
        assertTrue(OcrBatch.groups(5, 0).isEmpty())
        assertTrue(OcrBatch.groups(-1, 4).isEmpty())
    }

    /**
     * 出网边界: 屏上那三档绝不出门, upload 也要开关开着 (2.8.1 #55 重做)
     *
     * 旧的那条「云端恒关」断言随双后端设计退场, 这条按新口径把同一件事钉得更死:
     * 四种来源 x 开关两态 = 八行, 只有 `upload + 开` 一行允许云端
     */
    @Test
    fun `八行真值表只有 upload 且开关开才出网`() {
        val sources = listOf("screen", "frame", "virtual", "upload")
        sources.forEach { source ->
            assertFalse("$source + 开关关 不该出网", OcrGate.cloudAllowed(OcrGate.routeOf(source), false))
        }
        listOf("screen", "frame", "virtual").forEach { source ->
            assertFalse("$source + 开关开 仍不该出网", OcrGate.cloudAllowed(OcrGate.routeOf(source), true))
        }
        assertTrue("upload + 开关开 才允许", OcrGate.cloudAllowed(OcrGate.routeOf("upload"), true))
        assertFalse("认不出的来源按本地", OcrGate.cloudAllowed(OcrGate.routeOf("scratch"), true))
        assertFalse("缺省来源按本地", OcrGate.cloudAllowed(OcrGate.routeOf(null), true))
    }

    /** 读数不许自相矛盾: `cloud` 只能由 engine 推出来 */
    @Test
    fun `读数里的 cloud 跟着 engine 走`() {
        val local = OcrGate.reading(OcrGate.ENGINE_LOCAL, OcrGate.Where.OCR, fallback = false, lines = 3)
        val cloud = OcrGate.reading(OcrGate.ENGINE_CLOUD, OcrGate.Where.FILE, fallback = true, lines = 3)
        assertTrue(local.contains("engine=local cloud=false where=ocr"))
        assertTrue(cloud.contains("engine=cloud cloud=true where=ocrFile fallback=1"))
    }
}
