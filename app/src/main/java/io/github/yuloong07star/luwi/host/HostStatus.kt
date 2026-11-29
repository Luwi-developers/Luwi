package io.github.yuloong07star.luwi.host

/** Where the host process currently stands */
sealed interface HostStatus {
    /** Nothing spawned yet, or the host was stopped on purpose */
    data object Idle : HostStatus

    /** Unpacking the host tree the APK carries, before there is anything to spawn */
    data class Installing(val done: Int, val total: Int) : HostStatus

    /** Spawned, still waiting for the readiness line */
    data object Starting : HostStatus

    /** The host reported its GUI URL, connection token included */
    data class Running(val url: String) : HostStatus {
        /**
         * 日志里打的就是这一句, 所以 token 必须在这里打码 (2026-11-28, R7-②)
         *
         * `MainActivity` 每回一次前台就 `Log.i("resumed with host ${DshHost.status}")`, 而 url 里
         * 带着 dsh 的启动 token —— 原样打出去等于把凭据复写进 logcat, `adb` 一插就能读全. 只留前 4 位
         * 给人认"还是那一颗", 其余打星.
         */
        override fun toString(): String = "Running(${maskRunningToken(url)})"
    }

    /** Boot failed, the reason is what the operator needs to see */
    data class Failed(val reason: String) : HostStatus
}

/**
 * 把 url 里的 `token=…` 打码 (前 4 位 + 星号)
 *
 * 只认查询串里的 `token=`; 没有就原样回 —— 这个函数只服务日志, 不碰真正的 url
 */
internal fun maskRunningToken(url: String): String =
    Regex("(token=)([^&\\s]+)").replace(url) { match ->
        val value = match.groupValues[2]
        val head = if (value.length > 4) value.substring(0, 4) else value
        "${match.groupValues[1]}$head***"
    }
