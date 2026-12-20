package io.github.yuloong07star.luwi.ui

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.widget.Toast
import io.github.yuloong07star.luwi.R
import io.github.yuloong07star.luwi.channel.PreviewControl
import io.github.yuloong07star.luwi.channel.ScreenRoster
import io.github.yuloong07star.luwi.channel.ScreenState
import io.github.yuloong07star.luwi.channel.VirtualScreen
import io.github.yuloong07star.luwi.sync.SyncSetting
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 前台那一层要的那一份菜单 (2026-11-14 主人: "把 luwi 设置浮标菜单内容都塞到 ··· 即可")
 *
 * 门户盖着的时候浮球不画 (它挡着 dsh 的界面, 而右上角已经有一扇门 —— 页面头栏那颗 `⋯`), 于是球菜单里
 * 那几件**必须原样搬进抽屉**: 虚拟屏 / 虚拟屏触摸控制 / 同步 / 酒馆 / 回到后台 / 反馈 / 设置。少一条就是
 * 少一个入口, 而"前台出不去"这种缺口页面自己补不上
 *
 * 三条分寸:
 *
 * 1. **清单一处出**: 页面只画它收到的东西, 不抄第二份中文与第二份状态 —— 开关态 (`on`) 与当前屏名都由
 *    这里现算, 于是抽屉里那几行与 dsh 里看到的是同一件事
 * 2. **动作一处执行**: 点一行回来的是 id (`pick`), 执行的仍是 app 这一侧的真函数
 *    (`VirtualScreen.toggle` / `SyncSetting.setSyncOn` / `PortalState.run` …) —— 页面一个字节不碰设备
 * 3. **跨到界面那三件走 [PortalAsk]**: 开设置页 / 进酒馆 / 弹反馈窗都要 navigator 或这一页的状态, 而
 *    object 拿不到 CompositionLocal, 于是只落一个掷标由 `HostScreen` 消费
 *
 * 球菜单 (`HostScreen` 的 `mainMenu`) **没有撤**: 回到 dsh 后台之后门户不在了, 那时只有球能开门,
 * 两份的语义必须逐条对齐 (判据 `check-luwi-portal.mjs`)
 */
internal object PortalMenu {

    /**
     * 一行 (或一组) 菜单
     *
     * @param id `pick` 回来的那个词; 只有容器的那个 id 点了也不执行
     * @param on 开关态 / 选中态, 页面照它画 `data-on`
     * @param children 二级项 (只有「虚拟屏」有)
     * @param badge 尾部徽标 (2.8.1 #F6): 屏那一行写「使用中 / 空闲」, 空串 = 这一行不画徽标
     * @param state 徽标那一档 (`busy` / `idle`), 页面照它上色; 与 [badge] 同进退
     * @param thumb 前导 32 dp 缩略: 选中那一行才有, 是 `data:image/png;base64,…`, 空串 = 先画个空框
     */
    data class Item(
        val id: String,
        val title: String,
        val summary: String = "",
        val on: Boolean = false,
        val enabled: Boolean = true,
        val children: List<Item> = emptyList(),
        val badge: String = "",
        val state: String = "",
        val thumb: String = "",
    )

    /** 抽屉里那一份现算的清单; 顺带写进回执 */
    fun json(context: Context): String = encode(items(context))

    /**
     * 点了一行: 执行, 并且回一份**最新**清单
     *
     * 执行走主线程 (它写的是 Compose 状态与偏好), 回执却是当场算的 —— 于是页面拿到的那一份可能还差
     * 一拍。页面在收到回执后 120 ms 再拉一次 `portalMenu()` 就对上了 (见 `client.js`), 这里不做等待
     */
    fun pick(context: Context, id: String): String {
        onMain { run(context, id) }
        return json(context)
    }

    private fun items(context: Context): List<Item> {
        // 2026-11-26 审查 blocker: 面板自己也要对一次账 —— 以前只有桥的 `screen`（lw_screen）会
        // reconcile, 于是特权进程重启之后, 抽屉里那几行还是死的 (点「释放」什么都不发生)
        VirtualScreen.reconcile()
        val selected = VirtualScreen.selected
        val screens = VirtualScreen.screens
        val sync = SyncSetting.snapshot(context)
        val windowToggle = context.getString(
            if (ScreenWindow.hidden) R.string.screen_window_show else R.string.screen_window_hide,
        )
        val screensItem = Item(
            id = "screens",
            // 2026-11-24 (2.8.1 #52): 头顶那一行带块数 —— 屏可以有多块之后, "现在几块"本身就是读数
            title = ScreenMenu.headline(
                screens.size,
                context.getString(R.string.screen_menu_title),
                context.getString(R.string.screen_menu_count),
            ),
            // 2026-11-17 主人: 触摸控制收进这一层; 2026-11-24 每块屏各两行 (选中 / 释放)
            children = buildList {
                // 2.8.1 #F6: 建屏那一行 —— 空态就是它一行; 还有额度时也留着 (4 块上限之内可以再加一块,
                // 满了就不画). 在途时不可点且写「正在建」, 失败/卡死之后又变回可点
                if (screens.size < ScreenRoster.MAX_SCREENS) {
                    val create = ScreenMenu.createRow(
                        createPending(),
                        context.getString(R.string.screens_create_hint),
                        context.getString(R.string.screens_creating),
                    )
                    add(Item(id = ScreenMenu.CREATE, title = create.title, enabled = create.enabled))
                }
                // 2.8.1 #F6: 缩略只在选中那一行给 (它画的是"这一块现在什么样"), 释放行不带.
                // 按 displayId 取那一格 —— 不按顺序取: 几块屏默认尺寸相同, 缩略是唯一能分辨的东西
                val thumbs = ScreenThumb.peek(screens)
                ScreenThumb.warm(screens)
                ScreenMenu.rows(screens, selected?.displayId ?: -1).forEach { row ->
                    val badge = ScreenMenu.badgeOf(
                        row,
                        context.getString(R.string.screen_state_busy),
                        context.getString(R.string.screen_state_idle),
                    )
                    add(
                        Item(
                            id = row.id,
                            title = row.title,
                            summary = row.summary,
                            on = row.on,
                            enabled = row.enabled,
                            badge = badge?.text.orEmpty(),
                            state = badge?.state.orEmpty(),
                            thumb = if (row.act == ScreenMenu.Act.SELECT) {
                                thumbs[row.displayId].orEmpty()
                            } else {
                                ""
                            },
                        ),
                    )
                }
                // "现在这块画面能不能摸"要边看边切, 所以放在这一层 (屏那几行之后)
                add(
                    Item(
                        id = "touch",
                        title = "虚拟屏触摸控制",
                        summary = "禁用以避免误操作",
                        on = PreviewControl.allowed,
                    ),
                )
                // 减号收掉的窗从这里叫回来 (窗收得干净, 界面上不留把手)
                add(
                    Item(
                        id = "screen-window",
                        title = windowToggle,
                        enabled = selected != null,
                    ),
                )
            },
        )
        return listOf(
            screensItem,
            Item(
                id = "sync",
                title = context.getString(R.string.menu_sync),
                // 2026-11-21: 这一行不再翻开关, 点进去是**终端那一页** (手机管电脑); 开关仍归设置页
                summary = if (sync.paired) {
                    context.getString(R.string.menu_sync_paired, sync.pairedFrom.ifBlank { "PC" })
                } else {
                    context.getString(R.string.menu_sync_need_remote)
                },
                on = false,
            ),
            // 公开构建 (LuwiTavern.enabled = false) 就没有这一行, 与球菜单同一个口径
            Item(
                id = "tavern",
                title = "酒馆",
                enabled = LuwiTavern.enabled,
            ),
            Item(
                id = "portal",
                title = if (PortalState.open) "回到后台" else "回到前台",
            ),
            Item(
                id = "ready",
                title = context.getString(R.string.ready_check),
            ),
            Item(
                id = "feedback",
                title = "意见反馈",
            ),
            Item(
                id = "settings",
                title = "设置",
            ),
        ).filter { it.enabled }
    }

    /**
     * 点了一行: 执行
     *
     * 2026-11-24 审查 blocker: 屏那两行是按前缀认的 (`screen-` / `screen-release-`), 而
     * `screen-window` 也以 `screen-` 开头 —— 前缀那条 `when` 排前面时, 小窗那一行会被它接住,
     * `displayIdOf` 认不出「window」于是静默什么都不做 (小窗开关像是死的)。所以**先按整串认**(空态 /
     * 小窗 / 触摸 / 菜单那几件), 剩下的才当屏那两行: 一条 id 只可能落到一处
     */
    private fun run(context: Context, id: String) {
        when (id) {
            "screens", "none" -> Unit
            // 2.8.1 #F6: 空态那一行 —— 建一块 (在途时第二轮直接不排)
            ScreenMenu.CREATE -> create(context)
            "screen-window" -> ScreenWindow.hidden = !ScreenWindow.hidden
            "touch" -> PreviewControl.set(context, !PreviewControl.allowed)
            // 页面那一行「开发」(排在探索下面) 走这里: 落一个掷标, 由 HostScreen 弹原生面板
            "dev" -> PortalAsk.ask(PortalAsk.Target.DEV)
            "sync" -> PortalTerminal.open(context)
            "tavern" -> PortalAsk.ask(PortalAsk.Target.TAVERN)
            // 与球菜单那一条同一句: 方向由页面报上来的 `PortalState.open` 决定
            "portal" -> PortalState.run?.invoke(
                if (PortalState.open) {
                    "window.__LUWI_PORTAL__ && window.__LUWI_PORTAL__.hide()"
                } else {
                    "window.__LUWI_PORTAL__ && window.__LUWI_PORTAL__.show()"
                },
            )
            "feedback" -> PortalAsk.ask(PortalAsk.Target.FEEDBACK)
            "dot-wake" -> PortalAsk.ask(PortalAsk.Target.WAKE_SETTINGS)
            "dot-look" -> PortalAsk.ask(PortalAsk.Target.VIDEO_SETTINGS)
            "dot-avatar" -> PortalAsk.ask(PortalAsk.Target.AVATAR)
            "dot-automation" -> PortalAsk.ask(PortalAsk.Target.AUTOMATION)
            "dot-quick" -> PortalAsk.ask(PortalAsk.Target.QUICK)
            "dot-plugin" -> PortalAsk.ask(PortalAsk.Target.PLUGINS)
            "dot-skills" -> PortalAsk.ask(PortalAsk.Target.SKILLS)
            "dot-linux" -> PortalAsk.ask(PortalAsk.Target.LINUX)
            "dot-sync" -> PortalAsk.ask(PortalAsk.Target.PAIRING)
            "dot-channel" -> PortalAsk.ask(PortalAsk.Target.CHANNEL)
            "settings" -> PortalAsk.ask(PortalAsk.Target.SETTINGS)
            "ready" -> PortalAsk.ask(PortalAsk.Target.READY)
            // 2026-11-24 (2.8.1 #52): 屏那几行按 displayId 点名 —— 释放只掉那一块, 选中只换预览
            else -> {
                val released = ScreenMenu.displayIdOf(id, ScreenMenu.RELEASE)
                val chosen = ScreenMenu.displayIdOf(id, ScreenMenu.SELECT)
                when {
                    released != null -> onScreen(released) { screen ->
                        VirtualScreen.release(screen, byUser = true)
                    }
                    chosen != null -> onScreen(chosen) { screen -> VirtualScreen.toggle(screen) }
                }
            }
        }
    }

    // 2026-11-21: 这里原来那个 `toggleSync` 撤了 —— 终端那一行改成"打开终端那一页",
    // 开关本身只在设置页那一段翻 (改完仍要重启 host 才生效, 那一段自己会做)

    /**
     * 屏那两行 (按 displayId 认出来的那个数) 里的一行动作: 找到那一块, 交给 [block]
     *
     * 那一块已经不在 (别处刚关掉) 就什么都不做 —— 面板下一拍会画新清单, 不能拿一个过期的号去关屏
     */
    private fun onScreen(displayId: Int, block: (ScreenState) -> Unit) {
        VirtualScreen.screens.firstOrNull { it.displayId == displayId }?.let(block)
    }

    /**
     * 空态 / 还有额度时那一行点下去: 建一块屏 (2.8.1 #F6)
     *
     * 三件事: ① **在途闸** —— 建屏要等特权通道一秒上下, 这期间那一行还画在屏上, 再点一下就会排第二个
     * create (第二块是"又建了一块", 用户看到屏闪一下换 displayId, 工具手里的号也失效); 于是这道
     * compareAndSet 落在**排进队列之前**, 只有第一下进得去, 那一行同时改画「正在建…」且不可点
     * ② **不占 JavaBridge 线程** —— 调用方是 WebView 的桥线程, 在那里等就是整页卡住
     * ③ **失败有恢复路径** —— 失败弹一句原因, 在途标记在 finally 里放掉, 那一行于是变回可点;
     * 万一那一趟彻底卡住 (通道挂死), [createPending] 过 [CREATE_STUCK_MS] 自己松手, 面板不会永久停在
     * 「正在建…」那张死牌上
     */
    fun create(context: Context) {
        if (!creating.compareAndSet(false, true)) return
        createStartedAt = SystemClock.uptimeMillis()
        val app = context.applicationContext
        worker.execute {
            try {
                if (VirtualScreen.create() == null) {
                    val reason = VirtualScreen.lastError.orEmpty().ifEmpty { "建屏失败, 再点一次" }
                    main.post { Toast.makeText(app, reason, Toast.LENGTH_LONG).show() }
                }
            } finally {
                createStartedAt = 0L
                creating.set(false)
            }
        }
    }

    /**
     * 现在是不是有一趟建屏还没收尾 (那一行据此画「正在建」并不可点)
     *
     * 卡死那一档在这里松手: 建屏自己最多等 `CREATE_TIMEOUT_MS` (30 s), 过了 [CREATE_STUCK_MS] 还没回来
     * 就是那一趟出了问题 —— 放掉标记, 让那一行重新可点, 而不是等关抽屉
     */
    fun createPending(): Boolean {
        if (!creating.get()) return false
        val at = createStartedAt
        if (at != 0L && SystemClock.uptimeMillis() - at > CREATE_STUCK_MS) {
            createStartedAt = 0L
            creating.set(false)
            return false
        }
        return true
    }

    private fun encode(items: List<Item>): String {
        val array = JSONArray()
        items.forEach { array.put(encodeItem(it)) }
        return array.toString()
    }

    private fun encodeItem(item: Item): JSONObject = JSONObject().apply {
        put("id", item.id)
        put("title", item.title)
        put("summary", item.summary)
        put("on", item.on)
        put("enabled", item.enabled)
        // 2.8.1 #F6: 尾部徽标 / 前导缩略. 空串照发 —— 页面认的是"有没有这一格", 少一个键它就得多猜一次
        put("badge", item.badge)
        put("state", item.state)
        put("thumb", item.thumb)
        if (item.children.isNotEmpty()) put("children", JSONArray().also { kids ->
            item.children.forEach { kids.put(encodeItem(it)) }
        })
    }

    // 建屏那一趟 (含等特权通道) 排在它上面, 主线程一次都不占; 两个都懒建, 于是这一层那几条纯函数
    // (ScreenMenu / 徽标映射) 能在 JVM 单测里真跑 —— 类一初始化就摸 `Looper` 的话, 那几条跑不起来
    private val worker by lazy {
        Executors.newSingleThreadExecutor { runnable ->
            Thread(runnable, "lw-menu-screen").apply { isDaemon = true }
        }
    }

    private val main by lazy { Handler(Looper.getMainLooper()) }

    /** 建屏在途 (那一行据此画「正在建」并不可点, 第二轮点不进来); 初值必须是 false —— 判据钉着 */
    private val creating = AtomicBoolean(false)

    /** 这一趟建屏什么时候开始的; 0 = 没有在途的那一趟 */
    @Volatile
    private var createStartedAt = 0L

    /**
     * 在途多久还不算"卡死"
     *
     * 建屏自己最多等 `VirtualScreen.CREATE_TIMEOUT_MS` (30 s, 含起特权进程), 过了这个数就是那一趟出了
     * 问题: 标记放掉, 那一行变回可点, 不然面板永久停在「正在建…」那张死牌上
     */
    private const val CREATE_STUCK_MS = 60_000L

    /** 桥回调在 WebView 的 JavaBridge 线程上: 写状态与弹 Toast 都要回主线程 */
    private fun onMain(block: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) block()
        else Handler(Looper.getMainLooper()).post(block)
    }
}
