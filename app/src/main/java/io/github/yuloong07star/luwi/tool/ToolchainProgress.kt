package io.github.yuloong07star.luwi.tool

import java.util.Locale

/**
 * 工具链下载的进度算术 (2.8.1 #49)
 *
 * 主人那一句是 "点击下载开发工具没有反应, 要求出现下载进度": 113 MB 在真机那条链路上要下几分钟,
 * 中间一声不响 —— 按下去与"没接上"同形. 于是下载那一跳 ( [ToolchainPack] ) 与界面那一侧
 * (设置页那一行 / 门户抽屉) 共用这一份纯函数, 免得"进度条走到 100% 了日志才 40%"
 *
 * 三个数说清一件事: 已下多少字节 / 总共多少字节 / 百分比. 报不报由 [Reporter] 定 ——
 * 每读一块就刷一次 UI 会把主线程压死 (113 MB 按 64 KB 一块是 1800 次), 所以按 **1% 或 256 KB**
 * 节流, 先到先报
 *
 * 全程不碰安卓: 单测 [ToolchainProgressTest] 直接跑
 */
internal object ToolchainProgress {

    /** 一趟从"没开始"到"装完"要经过的几站 */
    enum class Phase { IDLE, DOWNLOADING, UNPACKING, STAGING, READY, FAILED }

    /** 两次回调之间最多差这么多字节 (再密就只是刷屏) */
    const val STEP_BYTES = 256L * 1024

    /** 一份读数; 百分比由它自己算 (不另存一格, 免得两个数打架) */
    data class Snapshot(
        val phase: Phase = Phase.IDLE,
        val downloaded: Long = 0L,
        val total: Long = 0L,
        val note: String = "",
    ) {
        val percent: Int get() = percentOf(downloaded, total)

        /** 还在跑 (设置页那一行据此禁重复点, 门户抽屉据此每 700 ms 问一次) */
        val running: Boolean
            get() = phase == Phase.DOWNLOADING || phase == Phase.UNPACKING || phase == Phase.STAGING
    }

    /**
     * 已下 / 总共 换百分比
     *
     * 拿不到总长 (`Content-Length` 缺, 分块传输) 时回 0 —— 界面上那一档只报已下多少字节,
     * 不假装知道还剩多久; 下超了 (对端把 Content-Length 报小了) 夹回 100
     */
    fun percentOf(downloaded: Long, total: Long): Int {
        if (downloaded <= 0L || total <= 0L) return 0
        return (downloaded.toDouble() * 100.0 / total.toDouble()).toInt().coerceIn(0, 100)
    }

    /** 这一块要不要报: 过了 1% 或过了 [stepBytes] 就报, 两个都不到就咽着 */
    fun shouldReport(
        lastPercent: Int,
        lastBytes: Long,
        downloaded: Long,
        total: Long,
        stepBytes: Long = STEP_BYTES,
    ): Boolean {
        if (downloaded - lastBytes >= stepBytes) return true
        return percentOf(downloaded, total) > lastPercent
    }

    /** 字节换人话 (下载那一行与门户抽屉念的是同一串) */
    fun bytesText(bytes: Long): String = when {
        bytes >= 1024L * 1024 * 1024 -> String.format(Locale.US, "%.2f GB", bytes / 1024.0 / 1024.0 / 1024.0)
        bytes >= 1024L * 1024 -> String.format(Locale.US, "%.1f MB", bytes / 1024.0 / 1024.0)
        bytes >= 1024L -> String.format(Locale.US, "%.0f KB", bytes / 1024.0)
        else -> "$bytes B"
    }

    /**
     * 一路喂字节, 按上面那条规矩决定报不报
     *
     * 只给下载那一跳用: 起点 (已下 0, 或续传时 `.part` 已有那么长) 先喂一次, 于是界面点下去
     * 第一帧就有东西; 最后那一块一定报 (总长到了 → 100%)
     */
    class Reporter(private val onProgress: (downloaded: Long, total: Long) -> Unit) {

        private var lastPercent = -1
        private var lastBytes = -1L

        /** 报一次 [downloaded] / [total] (调用方自己决定喂多密) */
        fun feed(downloaded: Long, total: Long) {
            if (!shouldReport(lastPercent, lastBytes, downloaded, total)) return
            lastPercent = percentOf(downloaded, total)
            lastBytes = downloaded
            onProgress(downloaded, total)
        }
    }
}
