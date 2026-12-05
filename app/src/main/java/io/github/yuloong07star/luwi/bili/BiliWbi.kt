package io.github.yuloong07star.luwi.bili

// 来源: wbi 签名算法按 bilibili-API-collect (MIT, 只读文档) 的步骤自己实现

import java.net.URLEncoder
import java.security.MessageDigest

/**
 * wbi 签名
 *
 * 算法来自 bilibili-API-collect (MIT), 只重写不照抄: 把参数按名字排好拼成 query 再拼 wts,
 * 取 md5(query + mixinKey) 就是 w_rid
 *
 * 两个 key 从 nav 接口的 wbi_img 里取 (文件名去掉后缀), 拼起来按下面这张表重排再截 32 位
 */
internal object BiliWbi {
    private val TAB = intArrayOf(
        46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
        27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
        37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
        22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
    )

    /** 从 `https://i0.hdslb.com/bfs/wbi/7cd0...c.png` 里取出 `7cd0...c` */
    fun stemOf(url: String): String {
        val tail = url.substringAfterLast('/', url)
        return tail.substringBefore('.')
    }

    fun mixinKey(imgUrl: String, subUrl: String): String {
        val orig = stemOf(imgUrl) + stemOf(subUrl)
        val out = StringBuilder(32)
        for (index in TAB) {
            if (index < orig.length) out.append(orig[index])
            if (out.length == 32) break
        }
        return out.toString()
    }

    /** 回的是可以直接拼在 `?` 后面的整段 query, 含 wts 与 w_rid */
    fun sign(
        params: Map<String, String>,
        key: String,
        nowSeconds: Long = System.currentTimeMillis() / 1000L,
    ): String {
        val all = LinkedHashMap<String, String>(params.size + 1)
        for ((k, v) in params) all[k] = v
        all["wts"] = nowSeconds.toString()
        val query = all.keys.sorted().joinToString("&") { name ->
            val value = all[name].orEmpty().filterNot { it in "!'()*" }
            "${encode(name)}=${encode(value)}"
        }
        return "$query&w_rid=${md5Hex(query + key)}"
    }

    private fun encode(text: String): String =
        URLEncoder.encode(text, "UTF-8").replace("+", "%20")

    private fun md5Hex(text: String): String {
        val digest = MessageDigest.getInstance("MD5").digest(text.toByteArray(Charsets.UTF_8))
        val out = StringBuilder(32)
        for (byte in digest) out.append((byte.toInt() and 0xFF).toString(16).padStart(2, '0'))
        return out.toString()
    }
}
