package io.github.yuloong07star.luwi.channel

import java.util.Locale

/**
 * 上传那一份文件的类型白名单 (2.8.1 #55, 评审 B3)
 *
 * 三条规矩:
 *
 * 1. **扩展名白名单说了算**: 不在这张表里的一律拒绝, 而且拒绝发生在**读字节之前** —— 挑一个 12 MB 的
 *    apk 不该先被 `readBytes()` 整个读进来再说"不收"
 * 2. **魔数只用来校验, 不用来猜**: 扩展名说 png 而文件头是 zip 容器, 这一份就是坏名字, 拒绝; 以前那种
 *    "认不出就按 docx 交"的兜底整段撤掉 (它会把一个随便什么 zip 当文档传给云端)
 * 3. 纯 Kotlin, 没有 Android 依赖: `OcrFilesTest` 在 JVM 上直接跑, 判据 `check-ocr-npu.mjs` 再核一遍
 *    这张表的字面量
 */
object OcrFiles {

    /** 认的那七族 (与云端那条接口吃的一致: 三种图 + PDF + openxmlformats 三件) */
    enum class Kind(val mime: String, val image: Boolean) {
        PNG("image/png", true),
        JPEG("image/jpeg", true),
        WEBP("image/webp", true),
        PDF("application/pdf", false),
        DOCX("application/vnd.openxmlformats-officedocument.wordprocessingml.document", false),
        PPTX("application/vnd.openxmlformats-officedocument.presentationml.presentation", false),
        XLSX("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", false),
    }

    /** 扩展名 → 族; 这就是那张白名单本身 (gif 不在这里: 端侧读得动, 云端那接口不吃) */
    private val BY_EXT: Map<String, Kind> = mapOf(
        "png" to Kind.PNG,
        "jpg" to Kind.JPEG,
        "jpeg" to Kind.JPEG,
        "webp" to Kind.WEBP,
        "pdf" to Kind.PDF,
        "docx" to Kind.DOCX,
        "pptx" to Kind.PPTX,
        "xlsx" to Kind.XLSX,
    )

    /** 白名单那一排字面量 (判据按它核; 顺序是声明顺序, 不是字母序) */
    val EXTS: List<String> = BY_EXT.keys.toList()

    /** 校验要几个字节: zip 的 `PK\x03\x04` 与 WEBP 的 `RIFF....WEBP` 都在 12 字节之内 */
    const val HEAD_BYTES: Int = 16

    /** 一次判定: 认出来的族 (认不出就是 null) 与那句人话 */
    data class Verdict(val kind: Kind?, val refusal: String) {
        val ok: Boolean get() = kind != null
    }

    /** 只按名字判: 不在白名单里的当场拒绝, 调用方**连打开都不该打开** */
    fun byName(name: String): Verdict {
        val ext = name.substringAfterLast('.', "").lowercase(Locale.ROOT)
        val kind = BY_EXT[ext]
            ?: return Verdict(
                null,
                "只认这些: ${EXTS.joinToString("/")} —— $name 不在里面",
            )
        return Verdict(kind, "")
    }

    /**
     * 名字 + 文件头一起判: 家族认得出, 而且头与名字对得上
     *
     * `head` 是文件开头 [HEAD_BYTES] 个字节 (少了就按少的判), 不是整个文件
     */
    fun check(name: String, head: ByteArray): Verdict {
        val named = byName(name)
        if (!named.ok) return named
        val kind = named.kind!!
        return if (magicMatches(kind, head)) {
            named
        } else {
            Verdict(null, "$name 的内容不是 ${kind.name.lowercase(Locale.ROOT)}: 文件头对不上")
        }
    }

    /** 文件头与扩展名那一族对不对得上 (只做一致性校验, 不做猜测) */
    fun magicMatches(kind: Kind, head: ByteArray): Boolean = when (kind) {
        Kind.PNG -> head.size >= 8 && head[0] == 0x89.toByte() && head[1] == 0x50.toByte() &&
            head[2] == 0x4E.toByte() && head[3] == 0x47.toByte()

        Kind.JPEG -> head.size >= 3 && head[0] == 0xFF.toByte() && head[1] == 0xD8.toByte() &&
            head[2] == 0xFF.toByte()

        Kind.WEBP -> head.size >= 12 && ascii(head, 0, 4) == "RIFF" && ascii(head, 8, 4) == "WEBP"

        Kind.PDF -> ascii(head, 0, 4) == "%PDF"

        // openxmlformats 三件都是 zip 容器: 分不出是哪一件, 但"是 zip"这一条要成立
        Kind.DOCX, Kind.PPTX, Kind.XLSX ->
            head.size >= 4 && head[0] == 0x50.toByte() && head[1] == 0x4B.toByte() &&
                head[2] == 0x03.toByte() && head[3] == 0x04.toByte()
    }

    /** 这一份是不是图 (桥解码之前按它分两条支) */
    fun isImage(kind: Kind?): Boolean = kind?.image == true

    private fun ascii(bytes: ByteArray, from: Int, length: Int): String {
        if (bytes.size < from + length) return ""
        return String(bytes, from, length, Charsets.US_ASCII)
    }
}
