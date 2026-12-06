package io.github.yuloong07star.luwi.time

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import io.github.yuloong07star.luwi.automation.AutomationEngine
import io.github.yuloong07star.luwi.tool.ProactiveSchedule
import io.github.yuloong07star.luwi.tool.RouterTick
import java.util.TimeZone

/**
 * 系统时间 / 时区变了: 账本里存的是绝对 nextAt, "每天 8 点" 要按新的本地时间重算 (T5c 卡二)
 *
 * 顺序: 先让三个写者按新口径改写自己那一行, 再统一对账 —— 反过来的话, 对账会把旧账重新 arm 上
 * 什么都没配置时 (账本空) 这里什么也不做: 写者的 arm 会自己 drop, 对账见空账就 cancel
 *
 * 边界: 只重算**未来**的账; 过期的仍按 catch-up (<=20 分钟) 或 skip (>20 分钟) 处理, 语义不变
 * `router` 是相对时间, 改时钟后交给 catch-up 补一拍即可, 这里只把它的 nextAt 按新口径挪一下
 *
 * 它只是"补救": 常规档已经钉在 elapsedRealtime 上, 改时间本来就不会平移; 硬档按 RTC 排,
 * 才需要这一口 + 60 秒心跳看门狗两道
 */
internal class TimeChangeReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext
        val goAsync = goAsync()
        Thread({
            try {
                Log.i(TAG, "time changed (" + intent.action + ", zone=" + TimeZone.getDefault().id + ")")
                // 三个写者: 自动指令 / 主动对话 / 判断层
                runCatching { AutomationEngine.invalidate() }
                    .onFailure { Log.w(TAG, "automation re-arm failed", it) }
                runCatching { ProactiveSchedule.arm(app) }
                    .onFailure { Log.w(TAG, "proactive re-arm failed", it) }
                runCatching { RouterTick.arm(app) }
                    .onFailure { Log.w(TAG, "router re-arm failed", it) }
                // 可信时间轴不回拨, 这里只记一笔跳变并按需重取锚点
                runCatching { LwTimeBase.onWallChanged(app) }
                    .onFailure { Log.w(TAG, "clock bookkeeping failed", it) }
                // 最后才对账: 前面三条已经把自己的那一行写成新口径
                LwJobs.poke(app, "time-changed")
            } finally {
                goAsync.finish()
            }
        }, "lw-time-change").start()
    }

    private companion object {
        const val TAG = "LwJobs"
    }
}
