package io.github.yuloong07star.luwi.channel

/**
 * 虚拟屏的名单规矩 (2026-11-24, 2.8.1 #52)
 *
 * 2026-10-28 起这一层是**单槽**: 建新的先把旧的那块就地关掉, 两层各钉一道闸。2026-11-24 主人要
 * "luwi 能用多个虚拟屏, 数量与名字显示在虚拟屏面板上", 单槽于是撤掉, 换成"追加 + 一个上限" ——
 * 上限只防失控 (一块屏就是一块全屏 buffer 加一组 reader 回调线程), 不再是一
 *
 * 三条算术都在这儿, 都是纯函数: 建屏追加 (不挤旧的)、释放只掉点名那一块、到顶了说一句能照做的
 * 话。[VirtualScreen] 只把它们接到 binder 与状态上, `ScreenRosterTest` 逐条量这三条 —— 它们正是
 * 2.8.1 #52 的验收判据 ("建两块 screens 长度为 2"、"按 displayId 释放只掉一块")
 */
internal object ScreenRoster {

    /**
     * 同时最多几块
     *
     * 4 块 1080p 的屏约 40 MB 的 reader buffer, 再加每块一档取帧线程; 再多就不是"顺手开一块"了,
     * 而那时候该由人来决定关哪一块
     */
    const val MAX_SCREENS = 4

    /** 建好一块之后的名册: 旧的原地留着, 新的一块排在最后 (面板与预览都照这个先后画) */
    fun withAdded(current: List<ScreenState>, added: ScreenState): List<ScreenState> = current + added

    /** 放掉一块之后的名册: 只有 displayId 对得上的那一块走, 别的原样留着 */
    fun without(current: List<ScreenState>, displayId: Int): List<ScreenState> =
        current.filterNot { it.displayId == displayId }

    /**
     * 没给名字的那块叫什么: 「虚拟屏 1」「虚拟屏 2」…, 取第一个**现在没人用**的号
     *
     * 按"第几块"算是不行的: 关掉 2 号再建一块, 按块数又会得到「虚拟屏 2」—— 面板上两行同名, 人分不出
     * 谁是谁。所以按"哪个号空着"挑
     */
    fun defaultLabel(current: List<ScreenState>): String {
        for (index in 1..(MAX_SCREENS + 1)) {
            val candidate = "虚拟屏 $index"
            if (current.none { it.label == candidate }) return candidate
        }
        return "虚拟屏 ${current.size + 1}"
    }

    /**
     * 还能不能再建一块; 不能时给的是那一句**给模型看的话**
     *
     * 说的是"去关一块再回来", 不是"我先关掉最老的" —— 关哪一块是人的事: 屏上可能正跑着他要的东西,
     * 而单槽时代"建新的就把旧的一起带走"正是这一版要撤掉的
     *
     * @param building 已经交给特权进程、还没拿到 id 的那几块 (同时两次建屏时, 只数名单会放进第五块)
     */
    fun capacityProblem(current: List<ScreenState>, building: Int = 0): String? {
        val held = current.size + building
        if (held < MAX_SCREENS) return null
        val names = current.joinToString(", ") { "\"${it.label}\" (displayId ${it.displayId})" }
        val others = if (building > 0) " and $building more being built" else ""
        return "this device already hosts ${current.size} virtual screens$others, which is as many as it" +
            " holds at once ($names) - release the one you are done with (lw_screen_release) and ask" +
            " again, rather than trying to build one more"
    }
}
