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
 *
 * 两笔各用一把尺子 (#26): `late` 按**系统钟** (目标时刻也是系统钟解析的墙上时刻), `wake` 按**单调钟**
 * (`elapsedRealtime - armed`). #25 那版 `late` 用了可信时间, 而目标按系统钟解析, 985 ms 的系统钟差就
 * 全记进 late 里 —— 读数假, 修起来也跟着找错方向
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
                val lateByBusiness = LwTimeBase.lateOf(target)
                val lateBySystem = if (armed > 0L) SystemClock.elapsedRealtime() - armed else 0L
                if (!LwJobs.markFired(context, source, id, target, lateByBusiness)) {
                    android.util.Log.w(TAG, "alarm delivery was not claimed: $source/$id target=$target")
                    LwJobs.poke(context, "unclaimed alarm")
                    return@Thread
                }
                runCatching { LwTimeBase.recordLate(context, lateByBusiness, lateBySystem, source) }
                    .onFailure { android.util.Log.w(TAG, "could not record the lateness: $source/$id", it) }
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
