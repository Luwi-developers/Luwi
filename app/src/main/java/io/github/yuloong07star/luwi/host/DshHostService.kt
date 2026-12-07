package io.github.yuloong07star.luwi.host

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import io.github.yuloong07star.luwi.MainActivity
import io.github.yuloong07star.luwi.R
import io.github.yuloong07star.luwi.automation.AutomationEngine
import io.github.yuloong07star.luwi.channel.AccessibilitySetting
import io.github.yuloong07star.luwi.channel.LwModes
import io.github.yuloong07star.luwi.channel.PrivilegedBridge
import io.github.yuloong07star.luwi.channel.PrivilegedChannel
import io.github.yuloong07star.luwi.channel.VirtualScreen
import io.github.yuloong07star.luwi.plugin.PluginManager
import io.github.yuloong07star.luwi.tool.ExploreTask
import io.github.yuloong07star.luwi.tool.IconTheme
import io.github.yuloong07star.luwi.tool.LwSessionLock
import io.github.yuloong07star.luwi.tool.LwWakeWord
import io.github.yuloong07star.luwi.tool.OutNotify
import io.github.yuloong07star.luwi.tool.QuietHours
import io.github.yuloong07star.luwi.tool.RouterTick
import io.github.yuloong07star.luwi.tool.UsageLedger
import io.github.yuloong07star.luwi.tool.withLuwiIcon

/**
 * Keeps the host process alive while the app is not in front
 *
 * Android reclaims a backgrounded app process, and the host is meant to keep answering the
 * browser GUI (and later the model's tools) whether or not the activity is visible, so the
 * process rides a special-use foreground service
 */
class DshHostService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    /** 换套时摘掉那个听众 ([IconTheme.watch]) —— 服务没了不该还挂着一个会去碰通知的回调 */
    private var unwatchIcon: (() -> Unit)? = null

    /** 重投通知要回主线程 (回调从设置页的 IO 上来的) */
    private val main = Handler(Looper.getMainLooper())

    override fun onCreate() {
        super.onCreate()
        createChannel()
        ServiceCompat.startForeground(
            this,
            NOTIFICATION_ID,
            notification(),
            ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE,
        )
        // **换图标要重投这一条** (2026-11-22 主人: "通知图标没有随图标变化"): 常驻通知是起服务
        // 那一刻 build 一次的, 切图标只重画球的话, 状态栏里会一直是旧那套的鲸尾
        unwatchIcon = IconTheme.watch {
            main.post { repostNotification() }
        }
        // The privileged channel belongs to the app process, which outlives any activity, and the
        // socket the host's tools call it through is opened here so that whoever starts the host
        // finds it already there
        PrivilegedChannel.initialize(this)
        warmUpChannel()
        // 模式: 首启把默认那份 (手机模式) 落到那个助手的提示词上, 也让主人有文件可改
        LwModes.ensureDefault(this)
        // 随包那六项 (四份技能 + 两条样例快捷指令): 技能缺什么补什么, 样例只发一次
        LwSeed.ensure(this)
        // 开放接口那份文档 (2026-10-25): 跟"应用又活了"走同一个钩子 —— agent 不用等谁打开设置页,
        // 也不用等开屏画出来, 进程一起来 `$DSH_HOME/lw/interfaces.md` 就在那儿了 (内容一致不重写)
        LwInterfaces.seed(this)
        // 探索那张任务卡 (2.7.8 批次 8): 首启/升级后第一次把初始卡抄进来 (已经有就一个字节不动).
        // 2026-11-21 起探索与主动开口都不再按时间排闹钟: 探索改由判断层挑时机开, 排期 ensure 不再调
        ExploreTask.ensure(this)
        // 老配置的一次性搬家 (2026-11-20): `sim.json` 的 `mode = active` → `router.json` 的
        // `tick.enabled`; `sim.json` 的 `wake.quiet*` → `automations/settings.json` 的 `quiet` 段。
        // 两件都幂等, 宿主起来这一下跑一次就够 —— 界面那一侧删掉的格子不能"删了连行为一起没了"
        runCatching {
            if (RouterTick.migrateMode(this)) Log.i(TAG, "the old sim mode became router.json tick.enabled")
            if (QuietHours.migrateLegacy(this)) Log.i(TAG, "the old sim quiet hours moved to automations/settings.json")
        }.onFailure { Log.w(TAG, "the old sim settings were not migrated: ${it.message}") }
        // 2026-11-21: 按时间的主动对话排期 (ProactiveSchedule) 已撤 —— 主动开口改由判断层挑时机,
        // 不再有到点投 `source:"proactive"` 那一行
        // 判断层的唤醒 (2026-11-07): 缺省关着 —— 主人打开 `lw/router.json` 的 `tick.enabled` 之后
        // 才按 25~55 分钟不定时唤醒一次 "该看一眼了"
        RouterTick.ensure(this)
        // 她说的话弹到通知栏 (2.8.1 #7): 与门户、浮球同一个 observer 的第三个听众 —— 应用不在前台时
        // 每句可读的话弹一条, 于是主人不打开应用也知道她说了一句。水位从这一刻起算, 历史一条不补
        runCatching { OutNotify.ensure(this) }
            .onFailure { Log.w(TAG, "the watch on her words did not start: ${it.message}") }
        // 「今天用了多久」先算一次 (2026-11-07): 判断层的唤醒随时可能来, 而第一拍心跳还要等 60 秒
        runCatching { UsageLedger.maybeRefresh(this, System.currentTimeMillis()) }
        // **唤醒词自愈** (2026-10-10 主人: "让它自愈"): 那个开关开着、又不在省电模式, 就把监听拉起来
        //
        // 原来只有设置页那几处会 `LwWakeWord.listen` —— 于是**重装 APK / 进程被杀之后没人再拉它**,
        // 而视频模式那个记号还在, 球上就写着「正在听」而麦克风一动不动 (2026-10-10 当场量到的那次:
        // `listening: false` / `hits: 0` / `segments: 0`)。宿主起来这一下是"应用又活了"最早的钩子
        if (runCatching { LwWakeWord.allow(this) && !LwWakeWord.powerSave(this) }.getOrDefault(false)) {
            runCatching { LwWakeWord.listen(this) }
                .onFailure { Log.w(TAG, "the wake word listener did not come back: ${it.message}") }
        }
        // 内置的 dsh-custom-mode 与它那个助手的五个文件: 新机开箱就有那个 `custom` 预设, 语音才能
        // 开新会话 (主人 2026-10-09); profile 那一半在 host spawn 之前做 (见 CustomPresets)
        CustomPresets.ensure(this)
        // 自动指令: 六个监测器按"有没有启用的规则"起落, 而这一句只是把引擎挂上 (一条规则都没有时
        // 它什么都不注册, 只留一拍 60 秒的心跳)
        AutomationEngine.ensure(this)
        // LW 插件: 启用着的伴侣重新接上 (协议第 7 节的"状态恢复")。绑 Service 是异步的, 所以它
        // 在自己的线程上走, 与特权通道那一句同一个理由 —— 谁在等它, 谁就要多等几秒
        restorePlugins()
        VirtualScreen.initialize(this)
        PrivilegedBridge.start()
        DshHost.start(this)
    }

    /**
     * Connect the privileged channel now rather than when something first needs it
     *
     * Connecting means starting an `app_process` and waiting for its binder, which is seconds - and
     * without this the bill would land on whichever call comes first, which is the model's first
     * screenshot. Doing it in the background at startup moves that cost to where nobody is waiting,
     * and it is also what lets the settings page show a real state the moment it is opened
     *
     * What it may ask for: `su` (a root manager decides whether that is a prompt or nothing at all)
     * and Shizuku's own permission dialog when Shizuku is running but this app is not allowed yet.
     * Both appear while the user is opening the app, which is the moment they can answer
     */
    private fun warmUpChannel() {
        Thread({
            try {
                if (PrivilegedChannel.ensure() != null) {
                    // 首次拿到通道之后替主人开一次无障碍 (2.7.9 第 7 条): 两档记号在 AccessibilitySetting
                    // 里, 替他开过之后他自己关掉就不再开 —— 这里只是"第一次连上"那个时机
                    AccessibilitySetting.autoEnableOnce()
                }
            } catch (error: Throwable) {
                Log.w(TAG, "the warm-up connection failed", error)
            }
        }, "lw-channel-warmup").apply { isDaemon = true }.start()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // 起服务这一条也挂引擎 (幂等): onCreate 里任何一句抛了, 它后面那些就整段没跑, 而
        // 宿主仍会从这里起来 —— 引擎于是"静悄悄地没起" (2026-12-07 真机: jobs.json 无 row、LwJobs 零日志)
        runCatching { AutomationEngine.ensure(this) }
            .onFailure { Log.w(TAG, "the automation engine was not ensured: ${it.message}") }
        DshHost.start(this)
        return START_STICKY
    }

    /**
     * 主人从最近任务里划掉这个应用 (2026-11-07)
     *
     * 划掉不等于"别再定时": 判断层那个闹钟还挂在系统上, 这里按现在的配置校一遍 —— 有些 ROM
     * 清后台时连闹钟一起清, 这是最后一次机会。**不重启服务**: Android 12 起从后台启动前台服务
     * 需要豁免, 划任务这一下没有。探索 / 主动对话的 42 / 43 闹钟 2026-11-21 起都不再排
     */
    override fun onTaskRemoved(rootIntent: Intent?) {
        runCatching {
            RouterTick.ensure(this)
        }.onFailure { Log.w(TAG, "the schedules could not be re-armed after the task was removed", it) }
        super.onTaskRemoved(rootIntent)
    }

    /**
     * 启用着的插件重新接上 (协议第 7 节的"状态恢复")
     *
     * 绑一个伴侣的 Service 是异步的, 而整个恢复过程要做完"绑上 → 对照 describe → attach → enable"
     * 四步, 所以它只能在自己的线程上走: 放在 `onCreate` 里同步做, 主线程要等它几秒
     */
    private fun restorePlugins() {
        val alone = applicationContext
        Thread({
            try {
                // 随包那个浮标外观 (2026-10-25 主人: "将鲸鱼娘插件入包, 不用用户自己安装"): 与"从链接
                // 装入"同一条链, 装完首启替主人挑上它。**排在 restore 前面** —— 它要先把包装进盘里,
                // restore 才有得恢复; 而且两者都在这一条线程上, 不会一边装一边恢复
                LwPluginSeed.ensure(alone)
                PluginManager.restore(alone)
            } catch (error: Throwable) {
                Log.w(TAG, "restoring the enabled plugins failed", error)
            }
        }, "lw-plugin-restore").apply { isDaemon = true }.start()
    }

    override fun onDestroy() {
        unwatchIcon?.invoke()
        unwatchIcon = null
        // 会话锁先放: 它是这个进程按住的那一把, 进程要走了留着没人能放 (2026-11-07)
        LwSessionLock.releaseAll()
        DshHost.stop()
        AutomationEngine.stop()
        PrivilegedBridge.stop()
        // The privileged process would exit on its own once this one dies, but releasing root
        // explicitly is the difference between a service restart and a root process left running
        // on a thread of its own, because the call is a binder round trip and this is not
        Thread({ PrivilegedChannel.close() }, "lw-channel-close").apply { isDaemon = true }.start()
        super.onDestroy()
    }

    /** Notification channel for the host, low importance because the host is not an event */
    private fun createChannel() {
        val manager = getSystemService(NotificationManager::class.java)
        val channel = NotificationChannel(
            CHANNEL_ID,
            getString(R.string.host_channel_name),
            NotificationManager.IMPORTANCE_LOW,
        ).apply { description = getString(R.string.host_channel_description) }
        manager.createNotificationChannel(channel)
    }

    /** Persistent notification that is also the way back into the GUI */
    private fun notification(): Notification {
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(getString(R.string.host_notification_title))
            .setContentText(getString(R.string.host_notification_text))
            // 通知的图标是两枚一起上 (`withLuwiIcon`): small icon 是每套那份纯白剪影, 系统按模板染色;
            // MIUI / HyperOS 另外还在 extras 里读 `miui.appIcon` 画状态栏与卡片左侧那一枚 ——
            // 不塞它, 那里回落成清单里静态的 `@mipmap/ic_launcher` (永远是内置那套), 就是
            // 2026-11-22 主人报的"通知栏和桌面图标不一致"
            .withLuwiIcon(this)
            .setContentIntent(open)
            .setOngoing(true)
            // 重投只换图, 不该再响一声 (这条是 LOW 档常驻, 但别让 ROM 把它当新通知动一遍)
            .setOnlyAlertOnce(true)
            .build()
    }

    /**
     * 换了图标套之后把这一条重投一次 (2026-11-22)
     *
     * 先按"再进一次前台"走 (`startForeground` 同类型常量): 那是系统认的那条路; 极少数 ROM 从后台
     * 拒掉这一下 (API 34+ 的 while-in-use 限制那一类), 就退成普通 `notify` —— 同一个 id, 同一条
     * 通知就地换图, 不叠第二条。两条都失败只留日志, 不把服务带崩
     */
    private fun repostNotification() {
        runCatching {
            ServiceCompat.startForeground(
                this,
                NOTIFICATION_ID,
                notification(),
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE,
            )
        }.onFailure { refused ->
            Log.w(TAG, "re-posting the host notification with the new icon failed: ${refused.message}")
            runCatching {
                getSystemService(NotificationManager::class.java)?.notify(NOTIFICATION_ID, notification())
            }.onFailure { Log.w(TAG, "the host notification could not be re-posted", it) }
        }
    }

    companion object {
        private const val TAG = "DshHostService"

        private const val CHANNEL_ID = "dsh-host"
        private const val NOTIFICATION_ID = 1

        /** Bring the host service up, from an activity or a receiver */
        fun start(context: Context) {
            context.startForegroundService(Intent(context, DshHostService::class.java))
        }
    }
}
