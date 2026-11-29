package io.github.yuloong07star.luwi.channel

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 上传那一份的类型白名单 (2.8.1 #55, 评审 B3)
 *
 * 三件事各钉一条: 不在表里的当场拒、名字对而内容不对也拒、只认表里那七族
 */
class OcrFilesTest {

    private fun head(vararg bytes: Int): ByteArray = ByteArray(bytes.size) { bytes[it].toByte() }

    private val pngHead = head(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0)
    private val jpegHead = head(0xFF, 0xD8, 0xFF, 0xE0, 0, 0, 0, 0, 0, 0, 0, 0)
    private val zipHead = head(0x50, 0x4B, 0x03, 0x04, 0, 0, 0, 0, 0, 0, 0, 0)
    private val pdfHead = "%PDF-1.7".toByteArray(Charsets.US_ASCII)
    private val webpHead = "RIFF0000WEBPVP8 ".toByteArray(Charsets.US_ASCII)

    @Test
    fun `白名单那七族`() {
        assertEquals(
            listOf("png", "jpg", "jpeg", "webp", "pdf", "docx", "pptx", "xlsx"),
            OcrFiles.EXTS,
        )
    }

    @Test
    fun `不在白名单的当场拒`() {
        for (name in listOf("a.apk", "a.zip", "a.gif", "a.exe", "noext", "a.")) {
            assertFalse("$name 该被拒", OcrFiles.byName(name).ok)
            assertNull(OcrFiles.byName(name).kind)
        }
    }

    @Test
    fun `表里的按扩展名认`() {
        assertEquals(OcrFiles.Kind.PNG, OcrFiles.byName("shot.PNG").kind)
        assertEquals(OcrFiles.Kind.JPEG, OcrFiles.byName("a.jpeg").kind)
        assertEquals(OcrFiles.Kind.JPEG, OcrFiles.byName("a.jpg").kind)
        assertEquals(OcrFiles.Kind.WEBP, OcrFiles.byName("a.webp").kind)
        assertEquals(OcrFiles.Kind.PDF, OcrFiles.byName("a.pdf").kind)
        assertEquals(OcrFiles.Kind.DOCX, OcrFiles.byName("a.docx").kind)
        assertEquals(OcrFiles.Kind.XLSX, OcrFiles.byName("a.xlsx").kind)
        assertEquals(OcrFiles.Kind.PPTX, OcrFiles.byName("a.pptx").kind)
    }

    @Test
    fun `名字对上了内容也要对得上`() {
        assertTrue(OcrFiles.check("a.png", pngHead).ok)
        assertTrue(OcrFiles.check("a.jpg", jpegHead).ok)
        assertTrue(OcrFiles.check("a.webp", webpHead).ok)
        assertTrue(OcrFiles.check("a.pdf", pdfHead).ok)
        assertTrue(OcrFiles.check("a.docx", zipHead).ok)
        // 名字说 png 而内容是 zip 容器: 拒 (魔数只做校验, 不拿来猜)
        assertFalse(OcrFiles.check("a.png", zipHead).ok)
        assertFalse(OcrFiles.check("a.pdf", pngHead).ok)
        assertFalse(OcrFiles.check("a.docx", pdfHead).ok)
    }

    @Test
    fun `空的头一律不认`() {
        assertFalse(OcrFiles.check("a.png", ByteArray(0)).ok)
        assertFalse(OcrFiles.check("a.pdf", ByteArray(2)).ok)
    }

    @Test
    fun `图与非图分得开`() {
        assertTrue(OcrFiles.isImage(OcrFiles.byName("a.png").kind))
        assertFalse(OcrFiles.isImage(OcrFiles.byName("a.pdf").kind))
        assertFalse(OcrFiles.isImage(null))
    }

    @Test
    fun `校验只要十六个字节`() {
        assertEquals(16, OcrFiles.HEAD_BYTES)
    }
}
