package io.github.yuloong07star.luwi.channel

import android.content.Context
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/**
 * 破坏性操作要不要在这台手机上确认 (2026-12-12 主人: 设置 → 特权通道里能关掉这道闸)
 *
 * 默认**要确认**. 关掉之后 [DeviceBridgeApproval] 直接放行 —— 那是主人自己点的开关, 但每次放行
 * 仍然记一行日志, 事后能说清"这一下是谁开的绿灯"
 *
 * 与 `AccessibilitySetting` 同一个偏好文件 (`luwi`), 键名 `bridge-approval`
 */
object ApprovalGate {

    private const val TAG = "LwBridgeApproval"
    private const val STORE = "luwi"
    private const val KEY = "bridge-approval"

    /** 设置页用的状态 (Compose) */
    var enabled: Boolean by mutableStateOf(true)
        private set

    fun refresh(context: Context) {
        enabled = required(context)
    }

    fun set(context: Context, on: Boolean) {
        enabled = on
        context.getSharedPreferences(STORE, Context.MODE_PRIVATE).edit().putBoolean(KEY, on).apply()
        Log.i(TAG, if (on) "gate on" else "gate off by the owner")
    }

    /**
     * 桥那边每次都现读
     *
     * 不走 Compose 状态: 那道闸的每一次请求都要问真值, 免得设置页没打开过就拿到一个旧值
     */
    fun required(context: Context): Boolean =
        context.getSharedPreferences(STORE, Context.MODE_PRIVATE).getBoolean(KEY, true)

    /** 关着闸时放行一句话, 写日志用 */
    fun waived(context: Context): Boolean {
        if (required(context)) return false
        Log.i(TAG, "gate off: this request runs without device confirmation")
        return true
    }
}
