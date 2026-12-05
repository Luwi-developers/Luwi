package io.github.yuloong07star.luwi.bili

// 来源: 排版口径自己定, 数字写法照站点习惯 (万 / 亿 截断一位)

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 一行一条的排版 (纯函数, 单测直接喂数)
 *
 * 回执要能装进模型的上下文, 所以每条只有一件事: 谁的东西, 多热, 多长, 什么时候, 编号多少
 */
internal object BiliFormat {
    private val DAY = SimpleDateFormat("yyyy-MM-dd", Locale.US)

    fun count(value: Long): String = when {
        value >= 100_000_000L -> tenths(value / 10_000_000L) + "亿"
        value >= 10_000L -> tenths(value / 1_000L) + "万"
        value < 0L -> "0"
        else -> value.toString()
    }

    /** 站上是往下截的, 102.9 万不写成 103 万 */
    private fun tenths(value: Long): String =
        if (value % 10L == 0L) (value / 10L).toString() else "${value / 10L}.${value % 10L}"

    fun duration(seconds: Long): String {
        if (seconds <= 0L) return "-"
        val hours = seconds / 3600L
        val minutes = (seconds % 3600L) / 60L
        val rest = seconds % 60L
        return if (hours > 0L) {
            String.format(Locale.US, "%d:%02d:%02d", hours, minutes, rest)
        } else {
            String.format(Locale.US, "%02d:%02d", minutes, rest)
        }
    }

    fun whenText(publishedAt: Long, now: Long = System.currentTimeMillis() / 1000L): String {
        if (publishedAt <= 0L) return "-"
        val gap = now - publishedAt
        return when {
            gap < 0L -> DAY.format(Date(publishedAt * 1000L))
            gap < 3600L -> "${gap / 60L} 分钟前"
            gap < 86_400L -> "${gap / 3600L} 小时前"
            gap < 30L * 86_400L -> "${gap / 86_400L} 天前"
            else -> DAY.format(Date(publishedAt * 1000L))
        }
    }

    /** 搜索结果标题带 `<em class="keyword">`, 去掉标签留下字 */
    fun stripTags(text: String): String =
        text.replace(Regex("<[^>]+>"), "").replace("&quot;", "\"").trim()

    fun row(
        index: Int,
        title: String,
        author: String,
        views: Long,
        length: Long,
        publishedAt: Long,
        bvid: String,
        now: Long = System.currentTimeMillis() / 1000L,
    ): String {
        val parts = mutableListOf<String>()
        parts += "$index. ${title.ifBlank { "(没有标题)" }}"
        if (author.isNotBlank()) parts += author
        if (views > 0L) parts += "${count(views)}播放"
        if (length > 0L) parts += duration(length)
        parts += whenText(publishedAt, now)
        if (bvid.isNotBlank()) parts += bvid
        return parts.joinToString(" · ")
    }
}
