package io.github.yuloong07star.luwi.bili

// 来源: 无, 纯本地文件缓存

import android.content.Context
import android.util.Log
import java.io.File

/**
 * 同一次问的答案别反复取: 落 `$DSH_HOME/lw/bili/cache/`
 *
 * ttl 三档: 热门 12 分钟, 首页推荐与搜索 5 分钟, up 主与单视频 30 分钟
 */
internal class BiliCache(private val context: Context) {
    private fun cacheDir(): File =
        File(File(File(context.filesDir, "dsh-home"), "lw"), "bili/cache")

    private fun fileOf(key: String): File = File(cacheDir(), "$key.json")

    fun get(key: String, ttlMs: Long): String? {
        val file = fileOf(key)
        if (!file.isFile) return null
        val age = System.currentTimeMillis() - file.lastModified()
        if (age < 0L || age > ttlMs) return null
        return runCatching { file.readText(Charsets.UTF_8) }.getOrNull()?.takeIf { it.isNotBlank() }
    }

    fun put(key: String, text: String) {
        runCatching {
            val dir = cacheDir()
            if (!dir.isDirectory && !dir.mkdirs()) return
            fileOf(key).writeText(text, Charsets.UTF_8)
        }.onFailure { Log.w("LwBili", "缓存写失败: ${it.message}") }
    }

    companion object {
        fun keyOf(op: String, parts: List<String>): String {
            val raw = (listOf(op) + parts).joinToString("|")
            val digest = java.security.MessageDigest.getInstance("SHA-1")
                .digest(raw.toByteArray(Charsets.UTF_8))
            return digest.take(8).joinToString("") { (it.toInt() and 0xFF).toString(16).padStart(2, '0') }
        }
    }
}
