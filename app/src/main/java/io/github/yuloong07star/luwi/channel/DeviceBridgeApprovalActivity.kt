package io.github.yuloong07star.luwi.channel

import android.app.Activity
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

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        window.setHideOverlayWindows(true)
        val id = intent.data?.schemeSpecificPart
        val description = id?.let(DeviceBridgeApproval::description)
        if (id == null || description == null || display?.displayId != Display.DEFAULT_DISPLAY) {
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
                            DeviceBridgeApproval.decide(id, true)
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
                        DeviceBridgeApproval.decide(id, false)
                        finish()
                    }
                })
        } catch (_: RuntimeException) {
            DeviceBridgeApproval.decide(id, false)
            finish()
        }
    }

    override fun onDestroy() {
        authentication?.cancel()
        if (!isChangingConfigurations) requestId?.let { DeviceBridgeApproval.decide(it, false) }
        super.onDestroy()
    }
}
