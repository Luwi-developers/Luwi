package io.github.yuloong07star.luwi.channel

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 云端 OCR 的那道闸 (2.8.1 #55, 评审 B4)
 *
 * 四行就够: 请求档两档 × 开关两态。屏图那三档的"恒本地"由 [OcrGate.routeOf] 钉住 —— 它认不出 `upload`
 * 以外的任何一串, 所以 `screen` / `frame` / `virtual` 与拼错的 `uplod` 全落在 [OcrGate.Route.LOCAL]
 */
class OcrGateTest {

    @Test
    fun `开关关着时云端那一档也不放行`() {
        assertFalse(OcrGate.cloudAllowed(OcrGate.Route.CLOUD, false))
    }

    @Test
    fun `开关开着且请求云端才放行`() {
        assertTrue(OcrGate.cloudAllowed(OcrGate.Route.CLOUD, true))
    }

    @Test
    fun `本地的请求档开关开着也不出网`() {
        assertFalse(OcrGate.cloudAllowed(OcrGate.Route.LOCAL, true))
        assertFalse(OcrGate.cloudAllowed(OcrGate.Route.LOCAL, false))
    }

    @Test
    fun `只有 upload 那一档是云端请求`() {
        assertEquals(OcrGate.Route.CLOUD, OcrGate.routeOf("upload"))
        assertEquals(OcrGate.Route.CLOUD, OcrGate.routeOf(" Upload "))
        for (other in listOf("screen", "frame", "virtual", "uplod", "", null)) {
            assertEquals("$other 该按本地处理", OcrGate.Route.LOCAL, OcrGate.routeOf(other))
        }
    }

    /**
     * 读数那一行: `where` 分开两条分支, `cloud` 由 engine 推出来
     *
     * 这三条钉住的是"记错了会红": 云端分支必须写 `engine=cloud cloud=true where=ocr`; 回本地兜底那一趟
     * 必须写 `fallback=1`; 文档那条必须写 `where=ocrFile`
     */
    @Test
    fun `读数带 where 与 fallback`() {
        assertEquals(
            "engine=cloud cloud=true where=ocr fallback=0 lines=3",
            OcrGate.reading(OcrGate.ENGINE_CLOUD, OcrGate.Where.OCR, false, 3),
        )
        assertEquals(
            "engine=local cloud=false where=ocr fallback=1 lines=0",
            OcrGate.reading(OcrGate.ENGINE_LOCAL, OcrGate.Where.OCR, true, 0),
        )
        assertEquals(
            "engine=cloud cloud=true where=ocrFile fallback=0 lines=2 pages=1",
            OcrGate.reading(OcrGate.ENGINE_CLOUD, OcrGate.Where.FILE, false, 2, extra = "pages=1"),
        )
    }

    @Test
    fun `引擎名认不出云端时不会自相矛盾`() {
        // 只要不写 cloud, cloud 那一格就恒 false —— 画不出 `engine=local cloud=true`
        assertFalse(OcrGate.reading("npu", OcrGate.Where.OCR, false, 1).contains("cloud=true"))
        assertTrue(OcrGate.reading(OcrGate.ENGINE_CLOUD, OcrGate.Where.OCR, false, 1).contains("cloud=true"))
    }
}
