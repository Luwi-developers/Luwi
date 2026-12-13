package io.github.yuloong07star.luwi.channel

import android.app.Activity
import android.content.Intent
import android.hardware.biometrics.BiometricManager.Authenticators
import android.hardware.biometrics.BiometricPrompt
import android.os.Bundle
import android.os.CancellationSignal
import android.view.Display
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import io.github.yuloong07star.luwi.R

/** Only the system authentication callback can approve the request shown on this activity. */
class DeviceBridgeApprovalActivity : Activity() {
    private var requestId: String? = null
    private var authentication: CancellationSignal? = null
    private var decided = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        window.setHideOverlayWindows(true)
        val id = intent.data?.schemeSpecificPart
        val description = id?.let(DeviceBridgeApproval::description)
        val screen = display
        if (id == null || description == null || screen?.displayId != Display.DEFAULT_DISPLAY) {
            if (screen != null && screen.displayId != Display.DEFAULT_DISPLAY) {
                Toast.makeText(this, R.string.bridge_approval_default_screen, Toast.LENGTH_LONG).show()
            }
            finish()
            return
        }
        requestId = id
        title = getString(R.string.bridge_approval_title)
        val padding = (20 * resources.displayMetrics.density).toInt()
        val controls = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(padding, padding, padding, padding)
            addView(TextView(context).apply { text = description; textSize = 18f })
            addView(Button(context).apply {
                setText(R.string.bridge_approval_authenticate)
                filterTouchesWhenObscured = true
                setOnClickListener { authenticate(id) }
            })
            addView(Button(context).apply {
                setText(R.string.button_cancel)
                setOnClickListener { finish() }
            })
        }
        setContentView(ScrollView(this).apply { addView(controls) })
        // 浮窗上「去确认」那一下进来的人**只点过一次**: 到这里直接把指纹弹出来, 不再要他点第二下
        if (intent.getBooleanExtra(EXTRA_AUTO_AUTH, false)) {
            window.decorView.post { authenticate(id) }
        }
    }

    /** 一个请求只结一次: 认证回调、onDestroy 与重复点通知可能同时到达 */
    private fun decide(id: String, approved: Boolean) {
        if (decided) return
        decided = true
        DeviceBridgeApproval.decide(id, approved)
    }

    private fun authenticate(id: String) {
        if (authentication != null) return
        if (DeviceBridgeApproval.description(id) == null) {
            finish()
            return
        }
        val signal = CancellationSignal()
        authentication = signal
        try {
            BiometricPrompt.Builder(this)
                .setTitle(getString(R.string.bridge_approval_title))
                .setAllowedAuthenticators(Authenticators.BIOMETRIC_STRONG or Authenticators.DEVICE_CREDENTIAL)
                .setConfirmationRequired(true)
                .build()
                .authenticate(signal, mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                        if (authentication !== signal) return
                        if (!isFinishing && !isDestroyed && !signal.isCanceled && display?.displayId == Display.DEFAULT_DISPLAY) {
                            decide(id, true)
                        }
                        finish()
                    }

                    override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                        if (authentication !== signal || signal.isCanceled || isChangingConfigurations) return
                        if (errorCode == BiometricPrompt.BIOMETRIC_ERROR_CANCELED ||
                            errorCode == BiometricPrompt.BIOMETRIC_ERROR_TIMEOUT
                        ) {
                            authentication = null
                            if (!isFinishing && !isDestroyed) {
                                Toast.makeText(this@DeviceBridgeApprovalActivity, errString, Toast.LENGTH_SHORT).show()
                            }
                            return
                        }
                        decide(id, false)
                        finish()
                    }
                })
        } catch (_: RuntimeException) {
            decide(id, false)
            finish()
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val id = intent.data?.schemeSpecificPart
        if (id == null || id != requestId || DeviceBridgeApproval.description(id) == null) finish()
    }

    override fun onDestroy() {
        authentication?.cancel()
        if (!decided && !isChangingConfigurations) requestId?.let { decide(it, false) }
        super.onDestroy()
    }

    companion object {
        /** 由浮窗投递时置 true: 进页面立刻认证, 省掉「验证身份并允许本次操作」那一下 */
        const val EXTRA_AUTO_AUTH = "auto-auth"
    }
}
