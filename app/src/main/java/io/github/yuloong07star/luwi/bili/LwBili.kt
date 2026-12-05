package io.github.yuloong07star.luwi.bili

// 来源: 五个 op 的形状按 bilibili-API-collect (MIT, 只读文档) 核对, 代码自己写

import android.content.Context
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

/**
 * `lw_bili` 的 app 侧实现: 五个只读 op, 每条回执压到 8 行以内
 *
 * 一律只读: 热门 / 首页推荐 / up 主的投稿 / 单视频 / 搜索, 没有任何点赞投币收藏
 */
internal object LwBili {
    private const val MAX_ROWS = 6

    fun run(context: Context, request: JsonObject): JsonObject {
        val op = request.str("op").ifBlank { "hot" }
        val http = BiliHttp(context)
        val cache = BiliCache(context)
        val ps = request.int("ps", 20).coerceIn(1, 50)
        val pn = request.int("pn", 1).coerceIn(1, 50)

        if (http.outOfStrikes()) {
            return answer(op, 0, false, "这一轮不拿了: 连着被挡三次 (-412 风控), 过几分钟再问", ok = false)
        }
        val wait = http.blockedForMs()
        if (wait > 0L) {
            return answer(op, 0, false, "刚被挡了一下, 还要等 ${wait / 1000L} 秒再问", ok = false)
        }

        val key = BiliCache.keyOf(op, listOf(op, ps.toString(), pn.toString(), request.str("mid"), request.str("bvid"), request.str("keyword")))
        val ttl = ttlOf(op)
        cache.get(key, ttl)?.let { return answer(op, countOfText(it), true, it) }

        val text = when (op) {
            "hot" -> hot(http, ps, pn)
            "feed" -> feed(http, ps)
            "up" -> up(http, request.str("mid"), ps, pn)
            "video" -> video(http, request.str("bvid"))
            "search" -> search(http, request.str("keyword"), pn)
            else -> return answer(op, 0, false, "op 只有 hot / feed / up / video / search, 不是 $op", ok = false)
        } ?: return answer(op, 0, false, "这次没拿到: 网络或接口没回, 可以等下再问一次", ok = false)

        // 失败 (FAIL_MARK 前缀) 不缓存、不清退避、ok=false; 成功才缓存 + noteOk + ok=true
        if (text.startsWith(FAIL_MARK)) {
            return answer(op, countOfText(text), false, text.removePrefix(FAIL_MARK), ok = false)
        }
        cache.put(key, text)
        http.noteOk()
        return answer(op, countOfText(text), false, text)
    }

    private fun hot(http: BiliHttp, ps: Int, pn: Int): String? {
        val root = http.plain("/x/web-interface/popular", mapOf("ps" to ps.toString(), "pn" to pn.toString()))
            ?: return blockedOrNull(http)
        val list = runCatching { root["data"]!!.jsonObject["list"]!!.jsonArray }.getOrNull() ?: return null
        val rows = list.mapNotNull { item ->
            val o = runCatching { item.jsonObject }.getOrNull() ?: return@mapNotNull null
            BiliFormat.row(
                index = 0,
                title = o.str("title"),
                author = runCatching { o["owner"]!!.jsonObject.str("name") }.getOrNull().orEmpty(),
                views = runCatching { o["stat"]!!.jsonObject["view"]!!.jsonPrimitive.content.toLong() }.getOrNull() ?: 0L,
                length = runCatching { o["duration"]!!.jsonPrimitive.content.toLong() }.getOrNull() ?: 0L,
                publishedAt = runCatching { o["pubdate"]!!.jsonPrimitive.content.toLong() }.getOrNull() ?: 0L,
                bvid = o.str("bvid"),
            )
        }
        return listOf("热门 ${rows.size} 条").plus(indexed(rows)).plus("要看某条用 lw_bili op=video bvid=…").joinToString("\n")
    }

    private fun feed(http: BiliHttp, ps: Int): String? {
        val root = http.signed(
            "/x/web-interface/wbi/index/top/feed/rcmd",
            mapOf("ps" to ps.toString(), "fresh_type" to "3", "web_location" to "1430650"),
        )
        val code = root?.code()
        if (code == 412) {
            http.noteBlocked()
            http.rotateUserAgent()
            return FAIL_MARK + "首页推荐被风控挡了 (-412), 换个 UA 再试"
        }
        val items = runCatching { root!!["data"]!!.jsonObject["item"]!!.jsonArray }.getOrNull() ?: return null
        val rows = items.mapNotNull { item ->
            val o = runCatching { item.jsonObject }.getOrNull() ?: return@mapNotNull null
            val bvid = o.str("bvid")
            if (bvid.isBlank()) return@mapNotNull null
            BiliFormat.row(
                index = 0,
                title = o.str("title"),
                author = runCatching { o["owner"]!!.jsonObject.str("name") }.getOrNull().orEmpty(),
                views = runCatching { o["stat"]!!.jsonObject["view"]!!.jsonPrimitive.content.toLong() }.getOrNull() ?: 0L,
                length = runCatching { o["duration"]!!.jsonPrimitive.content.toLong() }.getOrNull() ?: 0L,
                publishedAt = runCatching { o["pubdate"]!!.jsonPrimitive.content.toLong() }.getOrNull() ?: 0L,
                bvid = bvid,
            )
        }
        if (rows.isEmpty()) return FAIL_MARK + "首页推荐这次是空的 (未登录时只给登录卡)"
        return listOf("首页推荐 ${rows.size} 条").plus(indexed(rows)).plus("要看某条用 lw_bili op=video bvid=…").joinToString("\n")
    }

    private fun up(http: BiliHttp, mid: String, ps: Int, pn: Int): String? {
        if (mid.isBlank()) return FAIL_MARK + "up 要给 mid (数字的 up 主编号)"
        val root = http.signed(
            "/x/space/wbi/arc/search",
            mapOf("mid" to mid, "ps" to ps.toString(), "pn" to pn.toString(), "order" to "pubdate"),
        )
        if (root?.code() == 412) {
            http.noteBlocked()
            http.rotateUserAgent()
            return FAIL_MARK + "up 主投稿被风控挡了 (-412), 换个 UA 再试"
        }
        val vlist = runCatching {
            root!!["data"]!!.jsonObject["list"]!!.jsonObject["vlist"]!!.jsonArray
        }.getOrNull() ?: return null
        val rows = vlist.mapNotNull { item ->
            val o = runCatching { item.jsonObject }.getOrNull() ?: return@mapNotNull null
            BiliFormat.row(
                index = 0,
                title = o.str("title"),
                author = "",
                views = runCatching { o["play"]!!.jsonPrimitive.content.toLong() }.getOrNull() ?: 0L,
                length = runCatching { o["length"]!!.jsonPrimitive.content.split(":").fold(0L) { acc, p -> acc * 60L + p.toLong() } }.getOrNull() ?: 0L,
                publishedAt = runCatching { o["created"]!!.jsonPrimitive.content.toLong() }.getOrNull() ?: 0L,
                bvid = o.str("bvid"),
            )
        }
        if (rows.isEmpty()) return FAIL_MARK + "这个 up 没有公开投稿, 或者 mid 不对"
        return listOf("up $mid 最新 ${rows.size} 条").plus(indexed(rows)).joinToString("\n")
    }

    private fun video(http: BiliHttp, bvid: String): String? {
        if (bvid.isBlank()) return FAIL_MARK + "video 要给 bvid (形如 BV1xx411c7mD)"
        val root = http.signed("/x/web-interface/wbi/view", mapOf("bvid" to bvid))
        if (root?.code() == 412) {
            http.noteBlocked()
            http.rotateUserAgent()
            return FAIL_MARK + "单视频被风控挡了 (-412), 换个 UA 再试"
        }
        val code = root?.code() ?: return null
        if (code != 0) return FAIL_MARK + "取不到 $bvid: ${root.message()}"
        val data = runCatching { root["data"]!!.jsonObject }.getOrNull() ?: return null
        val stat = runCatching { data["stat"]!!.jsonObject }.getOrNull()
        val line = listOf(
            data.str("title"),
            runCatching { data["owner"]!!.jsonObject.str("name") }.getOrNull().orEmpty(),
            BiliFormat.duration(runCatching { data["duration"]!!.jsonPrimitive.content.toLong() }.getOrNull() ?: 0L),
            BiliFormat.whenText(runCatching { data["pubdate"]!!.jsonPrimitive.content.toLong() }.getOrNull() ?: 0L),
        ).filter { it.isNotBlank() }.joinToString(" · ")
        val numbers = if (stat == null) "" else listOf(
            "播放 ${BiliFormat.count(stat.num("view"))}",
            "赞 ${BiliFormat.count(stat.num("like"))}",
            "币 ${BiliFormat.count(stat.num("coin"))}",
            "藏 ${BiliFormat.count(stat.num("favorite"))}",
            "评 ${BiliFormat.count(stat.num("reply"))}",
        ).joinToString(" · ")
        val desc = runCatching { data["desc"]!!.jsonPrimitive.content }.getOrNull().orEmpty()
            .replace("\n", " ").trim().take(80)
        return listOf(line, numbers, desc.ifBlank { "(没有简介)" }, bvid).filter { it.isNotBlank() }.joinToString("\n")
    }

    private fun search(http: BiliHttp, keyword: String, pn: Int): String? {
        if (keyword.isBlank()) return FAIL_MARK + "search 要给 keyword"
        val root = http.signed(
            "/x/web-interface/wbi/search/type",
            mapOf("search_type" to "video", "keyword" to keyword, "page" to pn.toString()),
        )
        if (root?.code() == 412) {
            http.noteBlocked()
            http.rotateUserAgent()
            return FAIL_MARK + "搜索被风控挡了 (-412), 换个 UA 再试"
        }
        val data = runCatching { root!!["data"]!!.jsonObject }.getOrNull() ?: return null
        val vouched = data.containsKey("v_voucher")
        val list = runCatching { data["result"]!!.jsonArray }.getOrNull()
        if (vouched || list == null) return FAIL_MARK + "搜索被风控要了验证票 (v_voucher), 没登录拿不到名单"
        val rows = list.mapNotNull { item ->
            val o = runCatching { item.jsonObject }.getOrNull() ?: return@mapNotNull null
            BiliFormat.row(
                index = 0,
                title = BiliFormat.stripTags(o.str("title")),
                author = o.str("author"),
                views = runCatching { o["play"]!!.jsonPrimitive.content.toLong() }.getOrNull() ?: 0L,
                length = runCatching { o["duration"]!!.jsonPrimitive.content }.getOrNull()
                    ?.split(":")?.fold(0L) { acc, p -> acc * 60L + (p.toLongOrNull() ?: 0L) } ?: 0L,
                publishedAt = runCatching { o["pubdate"]!!.jsonPrimitive.content.toLong() }.getOrNull() ?: 0L,
                bvid = o.str("bvid"),
            )
        }
        if (rows.isEmpty()) return FAIL_MARK + "「$keyword」没有结果"
        return listOf("搜「$keyword」${rows.size} 条").plus(indexed(rows)).joinToString("\n")
    }

    private fun blockedOrNull(http: BiliHttp): String? {
        http.noteBlocked()
        http.rotateUserAgent()
        return FAIL_MARK + "被风控挡了 (-412), 换个 UA 再试"
    }

    private fun indexed(rows: List<String>): List<String> =
        rows.take(MAX_ROWS).mapIndexed { index, row -> "${index + 1}. ${row.trim()}" }

    private fun answer(op: String, count: Int, cached: Boolean, text: String, ok: Boolean = true): JsonObject = buildJsonObject {
        put("ok", ok)
        put("op", op)
        put("count", count)
        put("cached", cached)
        put("text", text)
    }

    private fun countOfText(text: String): Int =
        if (text.isEmpty()) 0 else text.split("\n").size

    private fun ttlOf(op: String): Long = when (op) {
        "hot" -> 12L * 60L * 1000L
        "feed", "search" -> 5L * 60L * 1000L
        else -> 30L * 60L * 1000L
    }

    private fun JsonObject.str(key: String): String =
        runCatching { this[key]!!.jsonPrimitive.content }.getOrNull().orEmpty()

    private fun JsonObject.int(key: String, fallback: Int): Int =
        runCatching { this[key]!!.jsonPrimitive.content.toInt() }.getOrNull() ?: fallback

    private fun JsonObject.code(): Int =
        runCatching { this["code"]!!.jsonPrimitive.content.toInt() }.getOrNull() ?: 0

    private fun JsonObject.message(): String =
        runCatching { this["message"]!!.jsonPrimitive.content }.getOrNull().orEmpty()

    private fun JsonObject.num(key: String): Long =
        runCatching { this[key]!!.jsonPrimitive.content.toLong() }.getOrNull() ?: 0L

    private const val FAIL_MARK = "\u0000fail\u0000"
}
