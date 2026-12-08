package io.github.yuloong07star.luwi.channel

import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import io.github.yuloong07star.luwi.R
import java.util.UUID
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull

/** The device decides one in-flight bridge request. The caller receives no reusable grant. */
internal object DeviceBridgeApproval {
    private const val CHANNEL = "lw-bridge-approval"
    private const val NOTIFICATION_ID = 0x1104
    private const val TIMEOUT_MS = 120_000L
    private const val RETRY_COOLDOWN_MS = 30_000L
    private const val MAX_RECENT_REQUESTS = 64

    private data class Request(
        val id: String,
        val description: String,
        val answer: CompletableDeferred<Boolean> = CompletableDeferred(),
    )

    private val pending = AtomicReference<Request?>(null)
    private val recent = LinkedHashMap<String, Long>()

    suspend fun await(context: Context, description: String): Boolean {
        check(context.getSystemService(KeyguardManager::class.java)?.isDeviceSecure == true) {
            "Set a device screen lock before using Luwi device confirmation."
        }
        val manager = checkNotNull(context.getSystemService(NotificationManager::class.java))
        manager.createNotificationChannel(
            NotificationChannel(
                CHANNEL, context.getString(R.string.bridge_approval_title), NotificationManager.IMPORTANCE_HIGH,
            ),
        )
        check(manager.areNotificationsEnabled() && manager.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE) {
            "Enable Luwi device confirmation notifications and try again."
        }
        val request = Request(UUID.randomUUID().toString(), description)
        synchronized(recent) {
            val now = SystemClock.elapsedRealtime()
            recent.entries.removeAll { it.value <= now }
            check(description !in recent) {
                "A confirmation for this operation was shown recently. Do not retry immediately; ask the user to be ready."
            }
            check(pending.compareAndSet(null, request)) { "Another operation is already waiting for device confirmation." }
        }
        var open: PendingIntent? = null
        var posted = false
        try {
            open = PendingIntent.getActivity(
                context,
                0,
                Intent(context, DeviceBridgeApprovalActivity::class.java)
                    .setData(Uri.fromParts("luwi-bridge-approval", request.id, null))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_ONE_SHOT,
            )
            manager.notify(
                NOTIFICATION_ID,
                Notification.Builder(context, CHANNEL)
                    .setSmallIcon(android.R.drawable.ic_lock_lock)
                    .setContentTitle(context.getString(R.string.bridge_approval_title))
                    .setContentText(context.getString(R.string.bridge_approval_notification))
                    .setVisibility(Notification.VISIBILITY_PRIVATE)
                    .setContentIntent(open)
                    .setAutoCancel(true)
                    .setTimeoutAfter(TIMEOUT_MS)
                    .build(),
            )
            posted = true
            return withTimeoutOrNull(TIMEOUT_MS) { request.answer.await() } == true
        } finally {
            try {
                manager.cancel(NOTIFICATION_ID)
                open?.cancel()
            } finally {
                synchronized(recent) {
                    if (posted) {
                        if (recent.size >= MAX_RECENT_REQUESTS) recent.remove(recent.keys.first())
                        recent[description] = SystemClock.elapsedRealtime() + RETRY_COOLDOWN_MS
                    }
                    pending.compareAndSet(request, null)
                }
            }
        }
    }

    fun description(id: String): String? =
        pending.get()?.takeIf { it.id == id && it.answer.isActive }?.description

    fun decide(id: String, approved: Boolean) {
        pending.get()?.takeIf { it.id == id }?.answer?.complete(approved)
    }

    fun cancel() {
        pending.get()?.answer?.complete(false)
    }
}
