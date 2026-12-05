package io.github.yuloong07star.luwi.time

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * 闹钟到点的唯一入口: 只做一件事 —— 对账, 然后交给各自的执行者
 *
 * 这一刀先只把账对一遍并把读数写进日志; 具体"谁来干活"在下一刀接
 */
internal class LwJobsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val source = intent.getStringExtra(EXTRA_SOURCE).orEmpty()
        val id = intent.getStringExtra(EXTRA_ID).orEmpty()
        val channel = intent.getIntExtra(EXTRA_CHANNEL, LwClock.RC_REGULAR)
        val goAsync = goAsync()
        Thread({
            try {
                val line = LwJobs.reconcile(context)
                android.util.Log.i(
                    TAG,
                    "fired source=" + source + " id=" + id + " channel=" + LwJobs.channelName(channel) +
                        " next=" + (line ?: "none"),
                )
            } finally {
                goAsync.finish()
            }
        }, "lw-jobs").start()
    }

    companion object {
        const val ACTION = "io.github.yuloong07star.luwi.LW_JOBS"
        const val EXTRA_SOURCE = "source"
        const val EXTRA_ID = "id"
        const val EXTRA_CHANNEL = "channel"
        private const val TAG = "LwJobs"
    }
}
