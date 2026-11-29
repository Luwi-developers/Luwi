package io.github.yuloong07star.luwi.channel

import android.graphics.Bitmap
import android.util.Log
import io.github.yuloong07star.luwi.host.DshHost
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * 云端那一条路: 应用把主人挑过的那一份交给宿主, 宿主带上自己的令牌去打官方 (2.8.1 #55)
 *
 * 与 `/lw-asr` / `/lw-tts` 同一套分工: 令牌只活在宿主进程里, 应用这一侧**一个字节的凭据都不外带**。
 * 旧版本在这里读 `$DSH_HOME/lw/ocr-token` 当口令 —— 那条已经删了 (评审 B2): 同一个 uid 的进程
 * `cat` 一下就能拿它直接 POST 一张屏图出网, 旁路掉整个挑选台账与开关。现在改成:
 *
 * 1. 发之前先把 sha256 交给**特权进程**要一次准入 ([admit]): 台账上有没有这一份、开关开着没有、这一小时
 *    还有没有余额, 全在那边答 (那边是唯一知道"哪几张是主人真挑过"的地方);
 * 2. 放行会带回一枚一次性票, 随请求交上去; 宿主那条 `/lw-ocr` 路由拿它回来核一次 (`ocrSpend`), 核不上
 *    一律 403 —— 一枚只对发它的那个 sha 有效, 也只能用一次
 *
 * 这条路上没有任何"猜"的空间: 开关关 / 没挑过 / 超预算 / 没有特权进程, 直接抛 [CloudUnavailable],
 * 由 [LwOcr.ocr] 接住回本地并记 `fallback=1`
 */
object OcrBackend {

    /** 云端那条路的日志 tag, 与端侧那两个模型分开看 */
    private const val TAG = "LwOcrCloud"

    /** 宿主那条路由的名字 (host-plugin 的 `LW_OCR_ROUTE` 是同一串) */
    const val ROUTE_PATH = "/lw-ocr"

    /** 一张图 / 一份文件压到多少字节以内才肯发: 12 MB 与 `LwIn.MAX_BYTES` 同数 */
    const val CLOUD_MAX_BYTES = 12 * 1024 * 1024

    /** 图片以外的上传用这个坐标空间: 官方把框归一到 0–1000, 文档没有"像素"这回事 */
    const val PAGE_UNITS = 1000

    /** 回环这一跳: 连不上就是"宿主没在跑", 一秒里就该知道 */
    private const val CONNECT_TIMEOUT_MS = 5_000

    /**
     * 应用这一头等多久
     *
     * **必须短于宿主那一头** (宿主给官方 180 s): 两头一样长就是倒挂, 应用可能刚好在宿主把答案交回来
     * 的那一刻掐掉
     */
    private const val READ_TIMEOUT_MS = 120_000

    /** 回来的正文夹住上限: 一页文字几十 KB, 一份失控的答复不该把内存吃掉 */
    private const val MAX_ANSWER_BYTES = 4 shl 20

    /** JPEG 质量: 云端认的是文字, 90 与 100 在识别结果上没有差别, 体积差一倍 */
    private const val JPEG_QUALITY = 90

    /** 云端报回来的那几页, 已经拆成行 (坐标是那张图自己的像素) */
    class CloudAnswer(
        val lines: List<LwOcr.Line>,
        val pageCount: Int,
        val deduped: Boolean,
        val elapsedMs: Long,
    )

    /** 云端这一趟没成: 没准入 / 断网 / 429 / 没登录 / 图太大 —— 调用方接住它回本地 */
    class CloudUnavailable(message: String, val kind: String) : IllegalStateException(message)

    /** 这份文件该带哪个 Content-Type 去官方 (认不出的一律 `application/octet-stream`) */
    fun mimeOf(name: String): String = OcrFiles.byName(name).kind?.mime ?: "application/octet-stream"

    /** 一份文件的 sha256 (`PickLedger` 那张凭证的键) */
    fun sha256Of(file: File): String? = runCatching {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { stream ->
            val buffer = ByteArray(1 shl 16)
            while (true) {
                val read = stream.read(buffer)
                if (read <= 0) break
                digest.update(buffer, 0, read)
            }
        }
        digest.digest().toHex()
    }.getOrNull()

    /** 一段字节的 sha256 */
    fun sha256Of(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).toHex()

    /**
     * 问特权进程要一次准入
     *
     * @param sha256 这一趟要发出去的内容
     * @param cloudSwitch 设置里那颗开关 (由应用传进去: 特权进程自己不读那份文件)
     * @return 一次性票
     */
    private fun admit(sha256: String, cloudSwitch: Boolean): String {
        val service = PrivilegedChannel.current()
            ?: throw CloudUnavailable(
                "the privileged channel is not up, so nothing can be admitted for the cloud",
                kind = "no channel",
            )
        val grant = try {
            service.ocrAdmit(sha256, cloudSwitch)
        } catch (error: Throwable) {
            throw CloudUnavailable("asking the privileged side failed: ${error.message}", kind = "no channel")
        }
        if (!grant.admitted) {
            throw CloudUnavailable(grant.reason, kind = "not admitted")
        }
        return grant.ticket
    }

    /**
     * 把一份文件原样送到宿主那条回环路由
     *
     * 图片走 [read(bitmap)] 那一支 (先压 JPEG); PDF / Word / PPT 走这一支, 官方那接口本来就吃这几种。
     * 准入发生在**读到字节之后、发出去之前**: sha 要按真正要发的那些字节算
     */
    fun read(
        bytes: ByteArray,
        name: String,
        mime: String,
        cloudSwitch: Boolean,
        width: Int,
        height: Int,
    ): CloudAnswer {
        if (bytes.isEmpty()) throw CloudUnavailable("there is nothing to read", kind = "empty file")
        if (bytes.size > CLOUD_MAX_BYTES) {
            throw CloudUnavailable(
                "the file is ${bytes.size / 1024} KB, over the ${CLOUD_MAX_BYTES / 1024} KB cloud limit",
                kind = "too large",
            )
        }
        val hash = sha256Of(bytes)
        val ticket = admit(hash, cloudSwitch)
        return post(bytes, name, mime, hash, ticket, width, height)
    }

    /** 一张图: 先压 JPEG, 再走 [read] 那一支 */
    fun read(bitmap: Bitmap, cloudSwitch: Boolean): CloudAnswer =
        read(encode(bitmap), "upload.jpg", "image/jpeg", cloudSwitch, bitmap.width, bitmap.height)

    /** 真正的那一跳 (准入已经过了) */
    private fun post(
        bytes: ByteArray,
        name: String,
        mime: String,
        hash: String,
        ticket: String,
        width: Int,
        height: Int,
    ): CloudAnswer {
        val started = System.nanoTime()
        Log.i(TAG, "sending ${bytes.size} bytes to $ROUTE_PATH sha256=${hash.take(12)}")
        val connection = URL("http://127.0.0.1:${DshHost.PORT}$ROUTE_PATH")
            .openConnection() as HttpURLConnection
        try {
            connection.requestMethod = "POST"
            connection.connectTimeout = CONNECT_TIMEOUT_MS
            connection.readTimeout = READ_TIMEOUT_MS
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", mime)
            connection.setRequestProperty("X-Lw-Ocr-Name", name)
            connection.setRequestProperty("X-Lw-Ocr-Sha256", hash)
            connection.setRequestProperty("X-Lw-Ocr-Ticket", ticket)
            connection.outputStream.use { stream -> stream.write(bytes) }
            val code = connection.responseCode
            if (code !in 200..299) {
                val detail = runCatching {
                    connection.errorStream?.use { stream -> stream.readBytes().decodeToString().take(300) }
                }.getOrNull().orEmpty()
                throw CloudUnavailable(
                    "the host answered $code" + if (detail.isBlank()) "" else ": $detail",
                    kind = when (code) {
                        401 -> "not signed in"
                        403 -> "not admitted"
                        408 -> "upstream timeout"
                        413 -> "too large"
                        429 -> "rate limited"
                        else -> "host answered $code"
                    },
                )
            }
            val body = connection.inputStream.use { readCapped(it) }.decodeToString()
            val answer = runCatching { Json.parseToJsonElement(body).jsonObject }.getOrNull()
                ?: throw CloudUnavailable("the host answer is not JSON", kind = "unreadable answer")
            if (answer["ok"]?.jsonPrimitive?.booleanOrNull == false) {
                throw CloudUnavailable(
                    answer["error"]?.jsonPrimitive?.contentOrNull ?: "the host said it could not read it",
                    kind = "host refused",
                )
            }
            val pages = answer["pages"]?.jsonArray?.mapNotNull { it.jsonPrimitive.contentOrNull }
                ?: emptyList()
            if (pages.isEmpty()) throw CloudUnavailable("the answer has no pages", kind = "empty answer")
            val lines = blocks(pages, width, height)
            val elapsed = (System.nanoTime() - started) / 1_000_000
            return CloudAnswer(
                lines = lines,
                pageCount = answer["pageCount"]?.jsonPrimitive?.intOrNull ?: pages.size,
                deduped = answer["deduped"]?.jsonPrimitive?.booleanOrNull == true,
                elapsedMs = elapsed,
            )
        } catch (error: CloudUnavailable) {
            throw error
        } catch (error: Throwable) {
            throw CloudUnavailable(
                "the host could not be reached: ${error.message ?: error}",
                kind = "unreachable",
            )
        } finally {
            runCatching { connection.disconnect() }
        }
    }

    /** 压成 JPEG; 超过 [CLOUD_MAX_BYTES] 就不发 (回本地, 由调用方兜住) */
    private fun encode(bitmap: Bitmap): ByteArray {
        val out = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out)
        val bytes = out.toByteArray()
        if (bytes.size > CLOUD_MAX_BYTES) {
            throw CloudUnavailable(
                "the picture is ${bytes.size / 1024} KB, over the ${CLOUD_MAX_BYTES / 1024} KB cloud limit",
                kind = "too large",
            )
        }
        return bytes
    }

    /** 读回来但夹住上限 */
    private fun readCapped(stream: InputStream): ByteArray {
        val out = ByteArrayOutputStream()
        val chunk = ByteArray(1 shl 14)
        while (true) {
            val read = stream.read(chunk)
            if (read <= 0) break
            if (out.size() + read > MAX_ANSWER_BYTES) {
                throw CloudUnavailable(
                    "the answer is larger than ${MAX_ANSWER_BYTES / 1024} KB",
                    kind = "unreadable answer",
                )
            }
            out.write(chunk, 0, read)
        }
        return out.toByteArray()
    }

    /**
     * 一页文字里那串定位标记
     *
     * 官方给的是 `<｜ref｜>标题<｜/ref｜><｜box｜>[[52, 40, 948, 96]]<｜/box｜>`, 坐标按页面宽高归一到
     * 0–1000, 所以要乘回这张图的像素 —— 乘完才是 `lw_tap` 用得上的那一套坐标
     */
    private val MARKER = Regex(
        "<｜ref｜>(.*?)<｜/ref｜><｜box｜>\\[\\[(\\d+),\\s*(\\d+),\\s*(\\d+),\\s*(\\d+)\\]\\]<｜/box｜>",
        RegexOption.DOT_MATCHES_ALL,
    )

    /** 剩下的标记 (没跟着框的那些) 一律抹掉, 只留人话 */
    private val ANY_MARKER = Regex("<｜[^｜<>]*｜>|<｜/box｜>|<｜box｜>\\[\\[[^\\]]*\\]\\]")

    /**
     * 把标记拆成行; 一页都没有标记 (直接提取文字的文档) 就按"整页一块"给
     *
     * @param width 那个坐标空间的宽: 图片给它的像素宽; 文档给 [PAGE_UNITS]
     */
    private fun blocks(pages: List<String>, width: Int, height: Int): List<LwOcr.Line> {
        val boxWidth = width.coerceAtLeast(1)
        val boxHeight = height.coerceAtLeast(1)
        val lines = ArrayList<LwOcr.Line>()
        for (page in pages) {
            val found = MARKER.findAll(page).toList()
            if (found.isEmpty()) {
                val said = strip(page).trim()
                if (said.isNotEmpty()) {
                    // 整页一块: 云端没给框 (Word / 纯文字那种), 坐标只能是整页
                    lines.add(LwOcr.Line(said, 0f, 0, 0, boxWidth, boxHeight))
                }
                continue
            }
            for (mark in found) {
                val said = mark.groupValues[1].trim()
                if (said.isEmpty()) continue
                val left = mark.groupValues[2].toInt().coerceIn(0, 1000)
                val top = mark.groupValues[3].toInt().coerceIn(0, 1000)
                val right = mark.groupValues[4].toInt().coerceIn(left, 1000)
                val bottom = mark.groupValues[5].toInt().coerceIn(top, 1000)
                val x1 = left * boxWidth / 1000
                val y1 = top * boxHeight / 1000
                lines.add(
                    LwOcr.Line(
                        said,
                        0f,
                        x1,
                        y1,
                        (right * boxWidth / 1000).coerceAtLeast(x1 + 1),
                        (bottom * boxHeight / 1000).coerceAtLeast(y1 + 1),
                    ),
                )
            }
        }
        return lines
    }

    /** 一页文字去掉所有标记与那一串空白, 只留人话 */
    private fun strip(page: String): String = ANY_MARKER.replace(page, "").trim()

    private fun ByteArray.toHex(): String = joinToString("") { "%02x".format(it) }
}
