package io.github.yuloong07star.luwi.doctor

/**
 * 启动失败 / 开屏页面停摆时随自检一起带出的现场
 *
 * 纯数据 + 纯函数: Android 那一层只负责读 WebView 与宿主状态, 脱敏与排版在 JVM 单测里钉住.
 * 不读屏幕、聊天、日志正文或任何凭据; 原因一律先脱敏再进报告.
 */
internal enum class FailureStage(val code: String, val label: String) {
    HOST_START("host_start", "宿主启动失败"),
    PAGE_STUCK("page_stuck", "开屏页面加载停摆"),
    PAGE_RENDERER_GAVE_UP("page_renderer_gave_up", "WebView 渲染进程重建额度用尽"),
}

internal data class FailureIncident(
    val stage: FailureStage,
    /** 已脱敏并截断的一句话原因 */
    val reason: String,
    /** WebView 包名 / 版本 / 是否低于最低支持线, 已排成一行 */
    val webView: String,
    /** WebView 是否低于最低支持线 (影响报告里的 OK / FAIL) */
    val webViewOld: Boolean,
    /** 宿主当前状态 (Running 的 token 已打码) */
    val host: String,
) {
    fun checks(): List<DoctorCheck> = listOf(
        DoctorCheck("失败阶段", DoctorStatus.FAIL, "${stage.label} (${stage.code})"),
        DoctorCheck("失败原因", DoctorStatus.FAIL, reason),
        DoctorCheck(
            "WebView",
            when {
                webViewOld -> DoctorStatus.FAIL
                webView.contains("版本未知") -> DoctorStatus.WARN
                else -> DoctorStatus.OK
            },
            webView,
        ),
        DoctorCheck(
            "宿主状态",
            if (host.startsWith("Failed", ignoreCase = true)) DoctorStatus.FAIL else DoctorStatus.OK,
            host,
        ),
    )

    companion object {
        fun of(
            stage: FailureStage,
            rawReason: String,
            webViewLabel: String,
            webViewMajor: Int,
            webViewOld: Boolean,
            rawHost: String,
        ): FailureIncident {
            val label = webViewLabel.trim().ifEmpty { "WebView 版本未知" }
            val major = if (webViewMajor > 0) "Chrome/$webViewMajor" else "主版本未知"
            val support = when {
                webViewMajor <= 0 -> "最低支持线未知"
                webViewOld -> "低于最低支持线"
                else -> "满足最低支持线"
            }
            return FailureIncident(
                stage = stage,
                reason = FailureDiagnostics.sanitizeReason(rawReason),
                webView = "$label · $major · $support",
                webViewOld = webViewOld,
                host = FailureDiagnostics.sanitizeReason(rawHost),
            )
        }
    }
}

internal object FailureDiagnostics {

    /** 报错原因最多留这么长, 免得一整段宿主输出进剪贴板 */
    const val MAX_REASON = 240

    private val whitespace = Regex("""\s+""")
    private val urlUserInfo = Regex("""(?i)(https?://)[^/@\s]+@""")
    private val sensitiveQuery = Regex(
        """(?i)((?:[?&]|\b)(?:token|access_token|refresh_token|api_key|apikey|key|secret|password|passwd|code|state|ls)=)[^&#\s]+""",
    )
    private val bearer = Regex("""(?i)Bearer\s+[A-Za-z0-9._~+/=-]+""")
    private val tokenLike = Regex(
        """(?i)(?:sk|github_pat|ghp|gho|ghu|ghs|ghr)[-_A-Za-z0-9]{8,}""",
    )
    private val localPath = Regex(
        """(?i)(?<![A-Za-z0-9])(?:/data/|/sdcard/|/storage/|[A-Za-z]:\\|~/)[^\s,;)]+""",
    )

    /**
     * 报错原因脱敏: 去换行 / URL 里的账号口令 / 查询串凭据 / Bearer token / 常见令牌 / 本机绝对路径,
     * 空原因写成「未提供」, 超长截到 [MAX_REASON].
     */
    fun sanitizeReason(raw: String): String {
        var text = whitespace.replace(raw, " ").trim()
        text = urlUserInfo.replace(text, "$1***@")
        text = sensitiveQuery.replace(text) { match -> match.groupValues[1] + "***" }
        text = bearer.replace(text, "Bearer ***")
        text = tokenLike.replace(text, "***")
        text = localPath.replace(text, "<path>")
        if (text.isBlank()) return "未提供"
        return if (text.length <= MAX_REASON) text else text.take(MAX_REASON) + "…"
    }
}
