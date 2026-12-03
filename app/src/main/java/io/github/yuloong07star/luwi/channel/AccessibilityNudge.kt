package io.github.yuloong07star.luwi.channel

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import io.github.yuloong07star.luwi.MainActivity
import io.github.yuloong07star.luwi.R
import io.github.yuloong07star.luwi.tool.withLuwiIcon

/**
 * 无障碍被系统摘掉之后只提醒, 不代按
 *
 * 为什么不是静默接回来: 「被 MIUI 摘掉」与「主人在系统设置里自己关掉」在系统侧看起来是同一种样子,
 * 都是组件从 enabled_accessibility_services 里消失。程序分不出这两件事, 就不该替主人做决定 ——
 * 他能自己按一下, 而一旦被误恢复, 那是一次没人同意的权限放大
 *
 * 所以这条路只发一条通知: 点它回到应用里, 开关在那一页, 由主人自己打开
 */
internal object AccessibilityNudge {

    private const val TAG = "LwA11yNudge"

    private const val CHANNEL_ID = "lw-a11y"

    /** 固定 id: 同一条提醒只留最新的一份, 不会攒成一列 */
    private const val NOTIFICATION_ID = 0x1101

    /** 发一条「无障碍被摘掉了」的通知; 通知权限没给时只记一行日志, 不抛异常打断通道 */
    fun post(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        if (manager == null) {
            Log.w(TAG, "this device has no notification manager, so the reminder was skipped")
            return
        }
        // 通知权限没给时 notify 是被系统**静默丢掉**的, 不抛 SecurityException —— 先查一次, 至少留一行日志
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) {
            Log.w(TAG, "notifications are not granted, the accessibility drop was only logged")
            return
        }
        runCatching {
            manager.createNotificationChannel(
                NotificationChannel(
                    CHANNEL_ID,
                    context.getString(R.string.notification_channel_a11y),
                    NotificationManager.IMPORTANCE_DEFAULT,
                ).apply {
                    description = context.getString(R.string.notification_a11y_dropped_text)
                },
            )
        }.onFailure { Log.w(TAG, "could not create the accessibility channel", it) }

        // 点通知把已经在跑的界面拿到最前面, 与 lw_notify 同一个意图: 不另开一页, 不重建 WebView
        val open = PendingIntent.getActivity(
            context,
            0,
            Intent(context, MainActivity::class.java).apply {
                addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK
                        or Intent.FLAG_ACTIVITY_CLEAR_TOP
                        or Intent.FLAG_ACTIVITY_SINGLE_TOP,
                )
            },
            PendingIntent.FLAG_IMMUTABLE,
        )
        val text = context.getString(R.string.notification_a11y_dropped_text)
        val note = NotificationCompat.Builder(context, CHANNEL_ID)
            .setContentTitle(context.getString(R.string.notification_a11y_dropped_title))
            .setContentText(text)
            .withLuwiIcon(context)
            .setContentIntent(open)
            .setAutoCancel(true)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .build()
        try {
            manager.notify(NOTIFICATION_ID, note)
            Log.i(TAG, "the accessibility service was dropped, the owner was asked to turn it back on")
        } catch (error: SecurityException) {
            Log.w(TAG, "the reminder was refused, notifications are not granted", error)
        }
    }
}
