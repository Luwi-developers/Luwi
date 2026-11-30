package io.github.yuloong07star.luwi.ui

import io.github.yuloong07star.luwi.channel.ScreenState

/**
 * 「虚拟屏」那一层的行 (2026-11-24, 2.8.1 #52)
 *
 * 这一层有两个画法: 门户 `⋯` 抽屉 ([PortalMenu]) 与回到后台之后那颗球的下拉 (HostScreen 的
 * `mainMenu`)。两处的语义必须逐条对齐 —— 少一条就是"前台能办、后台办不了", 所以**行怎么排、叫什么、
 * 哪一行点下去办哪件事**只在这里说一次, 两边照着拼
 *
 * 2026-11-24 之前屏只有一块, 于是这一层只有「触摸控制 / 释放 / 小窗」三行; 屏可以有多块之后, **每块屏
 * 各占两行**: 一行选中它 (预览画那一块), 一行只释放它。第二行是点名的 (`screen-release-<displayId>`),
 * 于是"释放一块"就是释放那一块, 别的照旧在跑
 *
 * 全是纯函数 (不碰 Context / 资源 / Compose), `ScreenMenuTest` 逐条量: 行数随屏数走、选中态跟着
 * [selectedId]、id 里的 displayId 认得回来
 */
internal object ScreenMenu {

    /** 选中一块屏那一行的 id 前缀, 后面接 displayId */
    const val SELECT = "screen-"

    /** 只释放一块屏那一行的 id 前缀, 后面接 displayId */
    const val RELEASE = "screen-release-"

    /**
     * 空态那一行的 id: 点它建一块 (2.8.1 #F6)
     *
     * 名字里带 `screen-` 但接的不是数字, 于是「数块数」那条正则 (`^screen-\d+$`) 不把它算成一块屏
     */
    const val CREATE = "screen-create"

    /** 屏行尾部那枚徽标的档 (页面照它上色): 这块正在看 / 这块闲着 */
    const val BUSY = "busy"
    const val IDLE = "idle"

    /** 一行点下去办的那件事 */
    enum class Act { SELECT, RELEASE }

    /**
     * 一行
     *
     * @param id 点回来时带的那个词
     * @param title 行上那一句 (屏名就是人给它起的那个名字)
     * @param summary 行下面那行小字 (displayId / 形状 / 选没选)
     * @param on 选中态, 页面照它画 `data-on`
     * @param displayId 这一行说的是哪一块屏
     */
    data class Row(
        val id: String,
        val title: String,
        val summary: String,
        val on: Boolean,
        val enabled: Boolean,
        val displayId: Int,
        val act: Act,
    )

    /** 选中那一块的 id */
    fun selectId(displayId: Int): String = "$SELECT$displayId"

    /** 只释放那一块的 id */
    fun releaseId(displayId: Int): String = "$RELEASE$displayId"

    /**
     * 从一行 id 里把 displayId 认回来
     *
     * 认不出 (空态那条 `none` / 触摸 / 小窗 / 别的什么) 就回 null: 调用方于是什么都不做, 而不是拿一个
     * 0 去关屏
     */
    fun displayIdOf(id: String, prefix: String): Int? {
        if (!id.startsWith(prefix)) return null
        val tail = id.substring(prefix.length)
        if (tail.isEmpty() || tail.any { it !in '0'..'9' }) return null
        return tail.toIntOrNull()
    }

    /**
     * 面板头顶那一句: 有几块就说几块
     *
     * 两句文案都由调用方给 (门户读 `R.string`, 球菜单读 `stringResource`): 这一层不碰资源, 于是它是
     * 纯函数, 也就量得动。0 块时用 [plain] (写数字没有意义), 有屏时用 [numbered] 那一份带参的
     */
    fun headline(count: Int, plain: String, numbered: String): String =
        if (count > 0) String.format(numbered, count) else plain

    /** 一块屏现在是什么样: displayId / 形状 / 选没选中 */
    fun summaryOf(screen: ScreenState, selected: Boolean): String =
        "displayId ${screen.displayId} · ${screen.shape} · " + if (selected) "已选中" else "未选中"

    /**
     * 这一层的行, 顺序就是屏建出来的先后
     *
     * @param screens 现在活着的屏
     * @param selectedId 预览正在画的那一块, -1 表示没有
     */
    fun rows(screens: List<ScreenState>, selectedId: Int): List<Row> = buildList {
        for (screen in screens) {
            val chosen = screen.displayId == selectedId
            add(
                Row(
                    id = selectId(screen.displayId),
                    title = screen.label,
                    summary = summaryOf(screen, chosen),
                    on = chosen,
                    enabled = true,
                    displayId = screen.displayId,
                    act = Act.SELECT,
                ),
            )
            add(
                Row(
                    id = releaseId(screen.displayId),
                    title = "释放 ${screen.label}",
                    summary = "displayId ${screen.displayId} · 只收这一块",
                    on = false,
                    enabled = true,
                    displayId = screen.displayId,
                    act = Act.RELEASE,
                ),
            )
        }
    }

    /**
     * 一行尾部那枚状态徽标 (2.8.1 #F6)
     *
     * 只有**选中那一行**带: 它说的是"这块正在看 / 这块闲着", 而释放那一行说的是动作, 再挂一句状态
     * 只会让人以为那两个字也能点。徽标带字, 不只用颜色 —— 色盲与灰度截图里也要读得出来
     * @param row 这一行
     * @param busy 正在看那一块时写的那一句 (`screen_state_busy`)
     * @param idle 闲着那一块时写的那一句 (`screen_state_idle`)
     * @returns 徽标 (文字 + 档), 释放行回 null
     */
    fun badgeOf(row: Row, busy: String, idle: String): Badge? = when {
        row.act != Act.SELECT -> null
        row.on -> Badge(busy, BUSY)
        else -> Badge(idle, IDLE)
    }

    /** 一枚徽标: 写什么字, 哪一档 (页面照档上色) */
    data class Badge(val text: String, val state: String)

    /**
     * 空态那一行 (2.8.1 #F6): 建屏在途时不可点, 字也换成「正在建」
     *
     * 建屏要等特权通道一秒上下, 而这一行在页面那一侧长得一模一样 —— 不在途时它可点, 在途时再点一下
     * 就会排第二个 create, 把刚建好的那块按"又建了一块"的账搅乱
     * @param creating 手上那一趟建屏还没收尾
     * @param hint 可点时那一句 (`screens_create_hint`)
     * @param pending 在途时那一句 (`screens_creating`)
     */
    fun createRow(creating: Boolean, hint: String, pending: String): CreateRow =
        if (creating) CreateRow(pending, false) else CreateRow(hint, true)

    /** 空态那一行: 写什么字, 点不点得动 */
    data class CreateRow(val title: String, val enabled: Boolean)
}
