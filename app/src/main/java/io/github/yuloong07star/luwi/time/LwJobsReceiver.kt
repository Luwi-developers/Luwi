package io.github.yuloong07star.luwi.time

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.SystemClock

/**
 * 闹钟到点的唯一入口: 先叫各自的执行者干活, 再按账本把下一响排上
 *
 * 执行者自己会把新的"下次几点"写回账本, 所以顺序必须是"先干活、后对账":
 * 反过来的话, 账上那条已经过点, 对账会按过期处理把它撤掉
 *
 * 到点记两笔 (2026-12-06 刀三): `late` 是业务晚了多少 (含补发), `wake` 是系统唤醒晚了多少 ——
 * `wake` 大 = 系统 / Doze / 配额的问题; `late` 大而 `wake` 小 = 账本本身过期, 排查时不会互相甩锅
 */
internal class LwJobsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val source = intent.getStringExtra(EXTRA_SOURCE).orEmpty()
        val id = intent.getStringExtra(EXTRA_ID).orEmpty()
        val channel = intent.getIntExtra(EXTRA_CHANNEL, LwClock.RC_REGULAR)
        val target = intent.getLongExtra(EXTRA_TARGET, 0L)
        val armed = intent.getLongExtra(EXTRA_ARMED, 0L)
        val goAsync = goAsync()
        Thread({
            try {
                LwTimeBase.ensure(context)
                val lateByBusiness = if (target > 0L) LwTimeBase.now() - target else 0L
                val lateBySystem = if (armed > 0L) SystemClock.elapsedRealtime() - armed else 0L
                runCatching { LwTimeBase.recordLate(context, lateByBusiness, lateBySystem, source) }
                    .onFailure { android.util.Log.w(TAG, "could not record the lateness: $source/$id", it) }
                // 先记"这一版 nextAt 已经送出去过": 执行者万一没改写账, 对账也不会拿同一个过去的时间再排一次
                runCatching { LwJobs.markFired(context, source, id, lateByBusiness) }
                    .onFailure { android.util.Log.w(TAG, "could not mark fired: $source/$id", it) }
                runCatching { dispatch(context, source, id) }
                    .onFailure { android.util.Log.w(TAG, "fired action failed: $source/$id", it) }
                // 到点这一口: 先让执行者干活 (上面), 再按账本对一次账
                LwJobs.poke(context, "alarm")
                android.util.Log.i(
                    TAG,
                    "fired source=" + source + " id=" + id + " channel=" + LwJobs.channelName(channel) +
                        " late=" + lateByBusiness + "ms wake=" + lateBySystem + "ms",
                )
            } finally {
                goAsync.finish()
            }
        }, "lw-jobs").start()
    }

    /** 到点谁来干活: 账本里只有三种来源 */
    private fun dispatch(context: Context, source: String, id: String) {
        val app = context.applicationContext
        when (source) {
            // 自动化: 时间条与一次性共用一条闹钟, 两边各判各的 (按 kind 过滤)
            "automation" -> {
                io.github.yuloong07star.luwi.automation.AutomationEngine.ensure(app)
                io.github.yuloong07star.luwi.automation.AutomationEngine.onTime(app)
                io.github.yuloong07star.luwi.automation.AutomationEngine.onOnce(app)
                io.github.yuloong07star.luwi.automation.AutomationEngine.invalidate()
            }
            "proactive" -> io.github.yuloong07star.luwi.tool.ProactiveSchedule.fireAsync(app) {}
            "router" -> io.github.yuloong07star.luwi.tool.RouterTick.fireAsync(app) {}
            else -> android.util.Log.w(TAG, "unknown job source=$source id=$id")
        }
    }

    companion object {
        const val ACTION = "io.github.yuloong07star.luwi.LW_JOBS"
        const val EXTRA_SOURCE = "source"
        const val EXTRA_ID = "id"
        const val EXTRA_CHANNEL = "channel"

        /** 业务目标时刻 (UTC): 到点算 `late` 用 */
        const val EXTRA_TARGET = "target"

        /** 实际排给系统的那一刻 (elapsed): 到点算 `wake` 用 */
        const val EXTRA_ARMED = "armed"
        private const val TAG = "LwJobs"
    }
}
