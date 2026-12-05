package io.github.yuloong07star.luwi.bili

// 来源: 接口形状按 bilibili-API-collect (MIT, 只读文档) 核对, 代码自己写

import android.content.Context
import android.content.SharedPreferences
import android.util.Log
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.OkHttpClient
import okhttp3.Request
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

/**
 * 只读的 b 站取数 (没有任何写操作)
 *
 * 三条规矩来自计划:
 * 1. 一律报移动端 UA + 站点 Referer, 三个 UA 换着用
 * 2. 连 5 s / 读 8 s, 超时就是没拿到
 * 3. -412 是风控, 30 s / 2 min / 5 min 三档退避, 三档用完这一轮就不拿了
 */
internal class BiliHttp(private val context: Context) {
    private val client = OkHttpClient.Builder()
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(8, TimeUnit.SECONDS)
        .callTimeout(20, TimeUnit.SECONDS)
        .build()

    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    private fun prefs(): SharedPreferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** 指纹 cookie: 没有它连热门都会被拦, 取一次存下来 */
    private fun buvid(): String {
        val stored = prefs().getString(KEY_BUVID, "").orEmpty()
        if (stored.isNotEmpty()) return stored
        val answer = raw("https://api.bilibili.com/x/frontend/finger/spi", withCookie = false)
        val data = runCatching { answer?.get("data")?.jsonObject }.getOrNull()
        val b3 = runCatching { data?.get("b_3")?.jsonPrimitive?.content }.getOrNull().orEmpty()
        val b4 = runCatching { data?.get("b_4")?.jsonPrimitive?.content }.getOrNull().orEmpty()
        val cookie = buildString {
            if (b3.isNotEmpty()) append("buvid3=").append(b3)
            if (b4.isNotEmpty()) {
                if (isNotEmpty()) append("; ")
                append("buvid4=").append(b4)
            }
        }
        if (cookie.isNotEmpty()) prefs().edit().putString(KEY_BUVID, cookie).apply()
        return cookie
    }

    /** wbi 的两个 key 两小时换一次, 存下来别每次 nav */
    fun wbiKey(force: Boolean = false): String {
        val now = System.currentTimeMillis()
        val savedAt = prefs().getLong(KEY_WBI_AT, 0L)
        val saved = prefs().getString(KEY_WBI, "").orEmpty()
        if (!force && saved.isNotEmpty() && now - savedAt < WBI_TTL_MS) return saved
        val nav = raw("https://api.bilibili.com/x/web-interface/nav", withCookie = true)
        val img = runCatching { nav?.get("data")?.jsonObject?.get("wbi_img")?.jsonObject }.getOrNull()
        val imgUrl = runCatching { img?.get("img_url")?.jsonPrimitive?.content }.getOrNull().orEmpty()
        val subUrl = runCatching { img?.get("sub_url")?.jsonPrimitive?.content }.getOrNull().orEmpty()
        if (imgUrl.isEmpty() || subUrl.isEmpty()) return saved
        val key = BiliWbi.mixinKey(imgUrl, subUrl)
        prefs().edit().putString(KEY_WBI, key).putLong(KEY_WBI_AT, now).apply()
        return key
    }

    /** 带签名的 GET */
    fun signed(path: String, params: Map<String, String>): JsonObject? {
        val key = wbiKey()
        if (key.isEmpty()) return null
        val query = BiliWbi.sign(params, key)
        return raw("https://api.bilibili.com$path?$query", withCookie = true)
    }

    /** 不带签名的 GET (热门这类公开接口) */
    fun plain(path: String, params: Map<String, String>): JsonObject? {
        val query = params.entries.joinToString("&") { (k, v) -> "$k=${encode(v)}" }
        val url = if (query.isEmpty()) "https://api.bilibili.com$path"
        else "https://api.bilibili.com$path?$query"
        return raw(url, withCookie = true)
    }

    private fun raw(url: String, withCookie: Boolean): JsonObject? {
        val cookie = if (withCookie) buvid() else ""
        val request = Request.Builder()
            .url(url)
            .header("User-Agent", currentUserAgent())
            .header("Referer", REFERER)
            .header("Accept", "application/json, text/plain, */*")
            .apply { if (cookie.isNotEmpty()) header("Cookie", cookie) }
            .get()
            .build()
        return try {
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    noteStatus(response.code)
                    null
                } else {
                    val body = response.body?.string().orEmpty()
                    if (body.isEmpty()) null else json.parseToJsonElement(body).jsonObject
                }
            }
        } catch (error: Throwable) {
            Log.w(TAG, "取数失败: ${error.message}")
            null
        }
    }

    private fun noteStatus(code: Int) {
        if (code == 412) noteBlocked() else Log.w(TAG, "http $code")
    }

    /** 还能不能再试: 0 表示现在就可以 */
    fun blockedForMs(): Long {
        val at = prefs().getLong(KEY_BLOCK_AT, 0L)
        if (at <= 0L) return 0L
        val strikes = prefs().getInt(KEY_STRIKES, 0).coerceIn(1, BACKOFF_MS.size)
        val left = at + BACKOFF_MS[strikes - 1] - System.currentTimeMillis()
        return if (left > 0) left else 0L
    }

    fun strikes(): Int = prefs().getInt(KEY_STRIKES, 0)

    /** 三档都吃过一轮, 这一轮不再拿 */
    fun outOfStrikes(): Boolean = strikes() >= BACKOFF_MS.size

    fun noteBlocked() {
        val next = (prefs().getInt(KEY_STRIKES, 0) + 1).coerceAtMost(BACKOFF_MS.size)
        prefs().edit().putInt(KEY_STRIKES, next).putLong(KEY_BLOCK_AT, System.currentTimeMillis()).apply()
    }

    fun noteOk() {
        if (prefs().getInt(KEY_STRIKES, 0) == 0 && prefs().getLong(KEY_BLOCK_AT, 0L) == 0L) return
        prefs().edit().remove(KEY_STRIKES).remove(KEY_BLOCK_AT).apply()
    }

    fun rotateUserAgent() {
        val next = (prefs().getInt(KEY_UA, 0) + 1) % USER_AGENTS.size
        prefs().edit().putInt(KEY_UA, next).apply()
    }

    private fun currentUserAgent(): String {
        val index = prefs().getInt(KEY_UA, 0).coerceIn(0, USER_AGENTS.size - 1)
        return USER_AGENTS[index]
    }

    private fun encode(text: String): String = URLEncoder.encode(text, "UTF-8").replace("+", "%20")

    companion object {
        private const val TAG = "LwBili"
        private const val PREFS = "lw_bili"
        private const val KEY_BUVID = "buvid_cookie"
        private const val KEY_WBI = "wbi_key"
        private const val KEY_WBI_AT = "wbi_at"
        private const val KEY_UA = "ua_index"
        private const val KEY_STRIKES = "strikes"
        private const val KEY_BLOCK_AT = "block_at"
        private const val WBI_TTL_MS = 2L * 60L * 60L * 1000L
        private const val REFERER = "https://www.bilibili.com/"

        private val BACKOFF_MS = longArrayOf(30_000L, 120_000L, 300_000L)

        private val USER_AGENTS = arrayOf(
            "Mozilla/5.0 (Linux; Android 13; 23127PN0CC) AppleWebKit/537.36 (KHTML, like Gecko) " +
                "Chrome/120.0.0.0 Mobile Safari/537.36",
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) " +
                "Chrome/122.0.0.0 Mobile Safari/537.36",
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 " +
                "(KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1",
        )
    }
}
