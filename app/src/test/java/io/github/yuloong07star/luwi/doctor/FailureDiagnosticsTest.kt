package io.github.yuloong07star.luwi.doctor

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 2.8.3 #4: 启动失败 / 开屏停摆报告里的阶段、脱敏原因、版本、WebView 与宿主状态 */
class FailureDiagnosticsTest {

    @Test
    fun `失败原因脱敏掉查询凭据与令牌`() {
        val raw = "open http://127.0.0.1:3080/?token=abcd1234&x=1 failed; Authorization: Bearer sk-secret123456789"
        val clean = FailureDiagnostics.sanitizeReason(raw)
        assertFalse(clean.contains("abcd1234"))
        assertTrue(clean.contains("token=***"))
        assertFalse(clean.contains("sk-secret123456789"))
        assertTrue(clean.contains("Bearer ***"))
    }

    @Test
    fun `失败原因脱敏掉 URL 账号口令与绝对路径`() {
        val raw = "https://user:pass@example.com/a at /data/user/0/io.github.yuloong07star.luwi/files/host and C:\\Users\\me\\secret.txt"
        val clean = FailureDiagnostics.sanitizeReason(raw)
        assertFalse(clean.contains("user:pass"))
        assertTrue(clean.contains("https://***@example.com/a"))
        assertFalse(clean.contains("io.github.yuloong07star.luwi"))
        assertFalse(clean.contains("Users\\me"))
        assertTrue(clean.contains("<path>"))
    }

    @Test
    fun `空白原因给占位且长原因截断`() {
        assertEquals("未提供", FailureDiagnostics.sanitizeReason("  \n\t "))
        val long = FailureDiagnostics.sanitizeReason("字".repeat(500))
        assertEquals(FailureDiagnostics.MAX_REASON + 1, long.length)
        assertTrue(long.endsWith("…"))
    }

    @Test
    fun `启动失败现场生成四行诊断`() {
        val incident = FailureIncident.of(
            stage = FailureStage.HOST_START,
            rawReason = "host exited with code 1 token=secret123",
            webViewLabel = "com.google.android.webview 120.0.6099.144",
            webViewMajor = 120,
            webViewOld = false,
            rawHost = "Failed(reason=host exited)",
        )
        val report = DoctorReport(incident.checks())
        val text = report.toText("2.8.3 (20)", "Xiaomi 14 · Android 16")
        assertTrue(text.contains("应用: 2.8.3 (20)"))
        assertTrue(text.contains("[FAIL] 失败阶段: 宿主启动失败 (host_start)"))
        assertTrue(text.contains("[FAIL] 失败原因: host exited with code 1 token=***"))
        assertFalse(text.contains("secret123"))
        assertTrue(text.contains("[OK] WebView: com.google.android.webview 120.0.6099.144 · Chrome/120 · 满足最低支持线"))
        assertTrue(text.contains("[FAIL] 宿主状态: Failed(reason=host exited)"))
    }

    @Test
    fun `页面停摆且旧 WebView 时标出阶段与旧版本`() {
        val incident = FailureIncident.of(
            stage = FailureStage.PAGE_STUCK,
            rawReason = "页面在 12 秒内没有渲染出 root",
            webViewLabel = "com.android.webview 108.0.5359.128",
            webViewMajor = 108,
            webViewOld = true,
            rawHost = "Running(http://127.0.0.1:3080/?token=abcd1234)",
        )
        val checks = incident.checks()
        assertEquals("开屏页面加载停摆 (page_stuck)", checks[0].detail)
        assertEquals(DoctorStatus.FAIL, checks[2].status)
        assertTrue(checks[2].detail.contains("低于最低支持线"))
        assertFalse(checks[3].detail.contains("abcd1234"))
        assertEquals(DoctorStatus.OK, checks[3].status)
    }
}
