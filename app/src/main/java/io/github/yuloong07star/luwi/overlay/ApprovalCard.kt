package io.github.yuloong07star.luwi.overlay

import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import io.github.yuloong07star.luwi.R
import io.github.yuloong07star.luwi.channel.DeviceBridgeApproval

/**
 * 设备确认的浮窗卡片: 左上角停着, 可拖, 8 s 后转半透明, 到工具等待超时同刻自己收
 *
 * 两颗钮**都不执行破坏性动作**: 「去确认」只是把确认页叫起来 (那边会立刻弹指纹),
 * 「拒绝」直接结掉这次请求. 卡片自己不知道桥的任何细节, 收尾全交给 [DeviceBridgeApproval]
 */
internal class ApprovalCard(
    context: Context,
    private val id: String,
    description: String,
    private val deadlineElapsedMs: Long,
    private val onConfirm: () -> Unit,
    private val onDeny: () -> Unit,
    private val onDrag: (dx: Int, dy: Int) -> Unit,
) : LinearLayout(context) {

    private val handler = Handler(Looper.getMainLooper())
    private val countdown: TextView
    private var lastTouchX = 0f
    private var lastTouchY = 0f
    private var dragX = 0
    private var dragY = 0

    init {
        orientation = VERTICAL
        setPadding(dp(14), dp(12), dp(14), dp(12))
        background = GradientDrawable().apply {
            cornerRadius = dp(16).toFloat()
            setColor(Color.argb(242, 255, 255, 255))
            setStroke(dp(1), Color.argb(40, 0, 0, 0))
        }
        elevation = dp(8).toFloat()

        addView(TextView(context).apply {
            text = context.getString(R.string.bridge_approval_title)
            textSize = 14f
            setTextColor(Color.argb(255, 24, 28, 36))
            gravity = Gravity.START
        })
        addView(TextView(context).apply {
            text = description
            textSize = 13f
            maxLines = 2
            ellipsize = android.text.TextUtils.TruncateAt.END
            setTextColor(Color.argb(210, 24, 28, 36))
            setPadding(0, dp(4), 0, 0)
            contentDescription = description
        })
        countdown = TextView(context).apply {
            textSize = 12f
            setTextColor(Color.argb(170, 24, 28, 36))
            setPadding(0, dp(4), 0, dp(6))
        }
        addView(countdown)

        val buttons = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.END
        }
        buttons.addView(Button(context).apply {
            text = context.getString(R.string.bridge_approval_card_go)
            textSize = 13f
            isAllCaps = false
            contentDescription = context.getString(R.string.bridge_approval_card_go) + ": " + description
            setOnClickListener {
                onConfirm()
            }
        })
        buttons.addView(Button(context).apply {
            text = context.getString(R.string.bridge_approval_card_deny)
            textSize = 13f
            isAllCaps = false
            contentDescription = context.getString(R.string.bridge_approval_card_deny) + ": " + description
            setOnClickListener {
                onDeny()
            }
        })
        addView(buttons)

        // 拖: 只把位移交给服务改窗口参数, 卡片自己不猜屏幕边界
        setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    lastTouchX = event.rawX
                    lastTouchY = event.rawY
                    dragX = 0
                    dragY = 0
                    true
                }

                MotionEvent.ACTION_MOVE -> {
                    val dx = (event.rawX - lastTouchX).toInt() - dragX
                    val dy = (event.rawY - lastTouchY).toInt() - dragY
                    if (dx != 0 || dy != 0) {
                        dragX += dx
                        dragY += dy
                        onDrag(dx, dy)
                    }
                    true
                }

                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> true
                else -> false
            }
        }

        // 先让人看清落在哪儿, 8 s 之后转半透明 (不消失), 到截止时刻一起收
        // **0.75 而不是 0.5** (2026-12-12 真机读数): 0.5 时白底卡片压在白页面上, 字几乎看不清,
        // 而它的作用只是"别抢注意力", 不是"藏起来"
        handler.postDelayed({ alpha = 0.75f }, SEMI_TRANSPARENT_AFTER_MS)
        handler.post { tickOnce() }
    }

    /** 每秒把剩下的秒数写一次, 到 0 就停 (卡片本身由服务端按同一个 deadline 收) */
    private fun tickOnce() {
        val left = deadlineElapsedMs - SystemClock.elapsedRealtime()
        if (left <= 0L) {
            countdown.text = ""
            return
        }
        countdown.text = context.getString(R.string.bridge_approval_card_left, (left / 1000).toInt())
        handler.postDelayed({ tickOnce() }, 1000)
    }

    fun release() {
        handler.removeCallbacksAndMessages(null)
    }

    override fun onDetachedFromWindow() {
        release()
        super.onDetachedFromWindow()
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    companion object {
        /** 8 s 之后转半透明, 卡片留着等用户点 */
        const val SEMI_TRANSPARENT_AFTER_MS = 8_000L
        const val CARD_WIDTH_DP = 320

        fun params(context: Context): android.view.WindowManager.LayoutParams {
            val width = (CARD_WIDTH_DP * context.resources.displayMetrics.density).toInt()
            return android.view.WindowManager.LayoutParams(
                width,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                android.view.WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                android.view.WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                    or android.view.WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
                android.graphics.PixelFormat.TRANSLUCENT,
            ).apply {
                gravity = Gravity.TOP or Gravity.START
                // 左上角: 贴着安全边距, 不压头栏那几颗钮
                x = (16 * context.resources.displayMetrics.density).toInt()
                y = (140 * context.resources.displayMetrics.density).toInt()
            }
        }
    }
}
