package io.github.yuloong07star.luwi.ui

import android.Manifest
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import io.github.yuloong07star.luwi.R
import io.github.yuloong07star.luwi.scaffolds.InputDialog
import io.github.yuloong07star.luwi.automation.AutomationRule
import io.github.yuloong07star.luwi.constants.UiSpacing
import io.github.yuloong07star.luwi.scaffolds.ArrowSlider
import io.github.yuloong07star.luwi.scaffolds.LazyColumn
import io.github.yuloong07star.luwi.scaffolds.SectionSmallTitle
import io.github.yuloong07star.luwi.scaffolds.SuperTextField
import io.github.yuloong07star.luwi.tool.QuietHours
import io.github.yuloong07star.luwi.tool.RouterChecks
import io.github.yuloong07star.luwi.tool.SimSetting
import io.github.yuloong07star.luwi.util.Capability
import io.github.yuloong07star.luwi.util.PermissionGate
import kotlin.math.roundToInt
import top.yukonga.miuix.kmp.basic.ButtonDefaults
import top.yukonga.miuix.kmp.basic.Card
import top.yukonga.miuix.kmp.basic.Text
import top.yukonga.miuix.kmp.basic.TextButton
import top.yukonga.miuix.kmp.overlay.OverlayDialog
import top.yukonga.miuix.kmp.preference.ArrowPreference
import top.yukonga.miuix.kmp.preference.OverlayDropdownPreference
import top.yukonga.miuix.kmp.preference.SwitchPreference
import top.yukonga.miuix.kmp.theme.MiuixTheme.colorScheme
import top.yukonga.miuix.kmp.theme.MiuixTheme.textStyles

/** 设置页那四个入口的顺序 (一组 = 小标题 + 卡片, 两个 item) */
private val SIM_GROUPS = listOf("wake", "send", "router", "sticker")

/**
 * 门户那两颗「设置」多出来的三组, 加组只改这两张表, 别在 item 里数魔法数
 *
 * `affect` (情绪与关系, 2026-11-21 主人拍板第 ③ 条) 只摆在这里, **不进 `SIM_GROUPS`**:
 * 设置 → 活动 → 更多设置 仍是原来四组, 一个字节不改
 */
private val ACTIVITY_GROUPS = listOf("explore", "proactive") + SIM_GROUPS + listOf("affect")

/**
 * 门户面板进来的**可见组** (2026-11-14 主人: "活动板块除探索和判断里已有的, 剩下缺少的都加到判断的设置里, 包括表情包数量")
 *
 * - 探索面板: 只有 `explore` 一组 (她每天自己看手机那一摊)
 * - 判断面板: **活动里除探索之外的全归它** —— 主动对话 / 主动程度 / 开口节奏与分条 / 判断层 / 表情 /
 *   情绪与关系 (六组; 最后那一组 2026-11-21 起才有, 面板上那六行读数在 `wake` + `router` 里,
 *   而"说几条、一张表情多大、她多热络"也是她开口那套的一部分)
 * - 设置页 (`withActivity = false`): 仍是原来四组, 一个字节不改
 * - 认不出来的词: 也退"活动里除探索"这一份 —— 门户只有那两颗按钮, 不必处理失败分支
 */
private fun visibleGroups(focus: String, withActivity: Boolean): List<String> = when {
    !withActivity -> SIM_GROUPS
    focus.trim() == "explore" -> listOf("explore")
    else -> ACTIVITY_GROUPS.filter { it != "explore" }
}

/**
 * 「更多设置」那个弹窗 (2026-11-07 晚, 活动段末尾那一行点开的)
 *
 * 主人这一条要的是"功能与 QQ 桥接里的二代仿真一致" —— 所以这里把 `socialV2` 里那些**时机与
 * 节奏**搬了过来 (多久唤醒一次 / 沉睡前等多久 / 一次说几条 / 条间多长 / 判断层那几个阈值)。
 * **2026-11-10 去群味**: Luwi 只有单聊, 群里那 14 项 (什么算一次唤醒 / 等多久 / 带多少历史)
 * 在单聊里没有语义, 已整段撤掉 (方案 `docs/Luwi-更多设置去群味-方案-2026-11-10.md`), 这一页只剩
 * 真有读者的四段 —— 主动程度 / 开口节奏与分条 / 判断层 / 表情
 *
 * 而**唤醒之后看什么**不在这里写: 那是探索每天自己加进 `router.json` 的 `checks`
 * (主人: "检测的内容应由探索时加上"), 这一坨只把它们列出来、给一个开关与一个「忘掉」
 *
 * **形状是弹窗** (主人 2026-11-07 晚: "改成像选择权限那样的弹窗"): 一页参数不值得占一次跳转,
 * 与插件能力那张同一个壳 —— `OverlayDialog` + 一坨可滚动的 + 底部一个按钮
 *
 * 落 `$DSH_HOME/lw/sim.json` (见 [SimSetting]); 改完立刻生效, 宿主下一次判断就按新的来
 *
 * **2026-11-13: 一份实现, 三个入口** (主人: "判断和探索面板的设置按钮…加在打开唤醒/刷新 的右侧")
 * —— 门户判断面板 / 门户探索面板 / 设置 → 活动 → 更多设置 都调这里。**不另开第二个弹窗壳**:
 * 抄第二份参数页就是灾难
 *
 * **2026-11-14: 门户那两颗各管半边** —— 探索面板只摆 `explore`; 判断面板摆活动里剩下的全部
 * (主动对话 / 主动程度 / 开口节奏与分条 / 判断层 / 表情); 不再按 [focus] 滚到某一组, 从头看
 * @param focus 门户那两颗按钮给的词 (`explore` / `router`; 设置页是 `top`), 决定摆哪半边
 * @param withActivity 门户进来时为真: 摆活动板块 (探索 / 主动对话 两组本来只在门户侧出现)
 * @param onDismiss 关窗
 */
@Composable
fun SimSettingsDialog(
    onDismiss: () -> Unit,
    focus: String = "top",
    withActivity: Boolean = false,
) {
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    // 老配置搬家 (2026-11-20): 第一次进这一页就顺带搬一次 —— 宿主起来那一路也会搬, 谁先到都行,
    // 两处都是幂等的 (搬完 `sim.json` 里就没有那几个键了)
    remember { QuietHours.migrateLegacy(context) }
    var plan by remember { mutableStateOf(SimSetting.plan(context)) }
    // 静默三行 (2026-11-20): 与「自动指令」段是同一份 (`automations/settings.json`), 所以不在
    // `SimSetting.Plan` 里, 单独一处 state 与一处写入口
    var quiet by remember { mutableStateOf(QuietHours.read(context)) }
    var checks by remember { mutableStateOf(RouterChecks.list(context)) }
    var message by remember { mutableStateOf<String?>(null) }
    var editingFrom by remember { mutableStateOf(false) }
    var editingTo by remember { mutableStateOf(false) }
    // 可见组由 focus 决定 (2026-11-14): 探索面板只看探索, 判断面板看活动里剩下的全部
    val visible = visibleGroups(focus, withActivity)
    // 2026-11-14: 不再按 focus 滚到某一组 —— 判断面板现在有六组, 一进来就滚到最后那组
    // ("情绪与关系") 会让人以为只剩一组; 从头看, 顺序就是"主动对话 -> 主动程度 -> 分条 ->
    // 判断层 -> 表情 -> 情绪与关系"
    val listState = rememberLazyListState()

    fun commit(next: SimSetting.Plan = plan) {
        plan = next
        message = if (SimSetting.save(context, next)) {
            context.getString(R.string.settings_sim_saved)
        } else {
            context.getString(R.string.settings_sim_failed)
        }
    }

    /** 静默三行的写入口: 失败 (时间认不出来 / 写盘失败) 就原样留着, 由那一句解释 */
    fun saveQuiet(next: QuietHours.Plan) {
        if (QuietHours.save(context, next)) {
            quiet = next
            message = context.getString(R.string.settings_sim_saved)
        } else {
            message = context.getString(R.string.settings_sim_quiet_bad)
        }
    }

    // 形状照页面上那几个"选一选"的弹窗 (插件能力那一张): 标题 + 一句说明 + 可滚动的那一坨 + 底部按钮
    // 2026-11-07 晚主人: "更多设置, 改成像选择权限那样的弹窗" —— 它是一页参数, 不值得占一次跳转
    OverlayDialog(
        show = true,
        title = stringResource(R.string.settings_sim_title),
        summary = stringResource(R.string.settings_sim_note),
        defaultWindowInsetsPadding = false,
        onDismissRequest = onDismiss,
    ) {
        val screenHeight = LocalConfiguration.current.screenHeightDp
        Column(
            modifier = Modifier
                .fillMaxWidth()
                // 那一句说明已经在弹窗的 summary 上, 所以这一坨只放条目; 高度留出底部按钮与它的间距,
                // 0.72 屏会把按钮挤到内容上去 (2026-11-07 真机上量到)
                //
                // 2026-11-13: 门户进来时多两组 (探索 / 主动对话), 五个小标题 + 六张卡在原高度里太挤,
                // 那一侧给 0.66 屏 (设置页那四个入口仍是 0.58, 一个像素没动)
                // 2026-11-14: 门户那两颗「设置」各自只看自己那半 (1~2 组), 高度跟着收
                // 2026-11-21: 判断面板收到第六组 (情绪与关系) 之后, 0.66 屏要滚两屏才看得完, 于是再多一档
                .height((screenHeight * when {
                    !withActivity -> 0.58f
                    visible.size <= 2 -> 0.52f
                    visible.size >= 6 -> 0.72f
                    else -> 0.66f
                }).dp),
        ) {
            LazyColumn(
                contentPadding = PaddingValues(0.dp),
                limitLandscapeWidth = false,
                state = listState,
            ) {

            // 门户那两个入口多出来的两组 (2026-11-13): **搬的是设置页那一份 composable**, 不复制
            // —— `ExploreItems` / `ProactiveItems` 本来就只写各自的文件, 这里只是把它们换个壳摆出来
            // 可见性由 `visible` 决定 (2026-11-14): 组内缩进没跟着挪 —— 这几百行 whitespace
            // 会把这次 review 淹掉, 而 `if` 不改变 LazyListScope 接收者, `item` 照样解析得到
            if (visible.contains("explore")) {
                item { SectionSmallTitle(stringResource(R.string.settings_activity_daily)) }
                item {
                    Card {
                        Column {
                            ExploreItems()
                        }
                    }
                }
            }
            if (visible.contains("proactive")) {
                item { SectionSmallTitle(stringResource(R.string.settings_activity_speak)) }
                item {
                    Card {
                        Column {
                            ProactiveItems()
                        }
                    }
                }
            }

            /* ── 一、主动程度 ───────────────────────────────────────────── */
            if (visible.contains("wake")) {
            item { SectionSmallTitle(stringResource(R.string.settings_sim_wake_group)) }
            item {
                Card {
                    Column {
                        NumberRow(
                            title = stringResource(R.string.settings_sim_gap_min),
                            summary = stringResource(R.string.settings_sim_gap_min_summary, plan.wake.gapMinMs / 60_000),
                            value = (plan.wake.gapMinMs / 60_000).toInt(),
                            range = 1..360,
                            unit = stringResource(R.string.settings_sim_unit_minutes),
                            onChange = { plan = plan.copy(wake = plan.wake.copy(gapMinMs = it * 60_000L)) },
                            onCommit = { commit() },
                        )
                        NumberRow(
                            title = stringResource(R.string.settings_sim_gap_max),
                            summary = stringResource(R.string.settings_sim_gap_max_summary, plan.wake.gapMaxMs / 60_000),
                            value = (plan.wake.gapMaxMs / 60_000).toInt(),
                            range = 1..360,
                            unit = stringResource(R.string.settings_sim_unit_minutes),
                            onChange = { plan = plan.copy(wake = plan.wake.copy(gapMaxMs = it * 60_000L)) },
                            onCommit = { commit() },
                        )
                        NumberRow(
                            title = stringResource(R.string.settings_sim_pre_sleep),
                            summary = stringResource(
                                R.string.settings_sim_pre_sleep_summary,
                                plan.wake.preSleepWaitMs / 60_000,
                            ),
                            value = (plan.wake.preSleepWaitMs / 60_000).toInt(),
                            range = 0..60,
                            unit = stringResource(R.string.settings_sim_unit_minutes),
                            onChange = { plan = plan.copy(wake = plan.wake.copy(preSleepWaitMs = it * 60_000L)) },
                            onCommit = { commit() },
                        )
                        // 静默那三行 (2026-11-20): 读写的是 `automations/settings.json` 那一份 ——
                        // 与「自动指令」段同一个文件同一个键, 于是到点主动场 / 判断层 / 自动指令
                        // 三处认得的是同一段窗口
                        SwitchPreference(
                            title = stringResource(R.string.settings_sim_quiet),
                            summary = stringResource(R.string.settings_sim_quiet_summary),
                            checked = quiet.enabled,
                            onCheckedChange = { on -> saveQuiet(quiet.copy(enabled = on)) },
                        )
                        TwoTimes(
                            from = quiet.from,
                            to = quiet.to,
                            onFrom = {
                                haptic.contextClick()
                                editingFrom = true
                            },
                            onTo = {
                                haptic.contextClick()
                                editingTo = true
                            },
                        )
                    }
                }
            }

            }
            /* ── 二、开口节奏与分条 ─────────────────────────────────────── */
            if (visible.contains("send")) {
            item { SectionSmallTitle(stringResource(R.string.settings_sim_send_group)) }
            item {
                Card {
                    Column {
                        SwitchPreference(
                            title = stringResource(R.string.settings_sim_burst),
                            summary = stringResource(R.string.settings_sim_burst_summary),
                            checked = plan.send.burstEnabled,
                            onCheckedChange = { on ->
                                commit(plan.copy(send = plan.send.copy(burstEnabled = on)))
                            },
                        )
                        NumberRow(
                            title = stringResource(R.string.settings_sim_burst_max),
                            summary = stringResource(R.string.settings_sim_burst_max_summary, plan.send.burstMaxMessages),
                            value = plan.send.burstMaxMessages,
                            range = 1..6,
                            unit = stringResource(R.string.settings_sim_unit_messages),
                            onChange = { plan = plan.copy(send = plan.send.copy(burstMaxMessages = it)) },
                            onCommit = { commit() },
                        )
                        NumberRow(
                            title = stringResource(R.string.settings_sim_send_gap_min),
                            summary = stringResource(
                                R.string.settings_sim_send_gap_min_summary,
                                plan.send.gapMinMs / 1000f,
                            ),
                            value = (plan.send.gapMinMs / 100).toInt(),
                            range = 2..600,
                            step = 5,
                            display = { it / 10f },
                            unit = stringResource(R.string.settings_sim_unit_seconds),
                            onChange = { plan = plan.copy(send = plan.send.copy(gapMinMs = it * 100L)) },
                            onCommit = { commit() },
                        )
                        NumberRow(
                            title = stringResource(R.string.settings_sim_send_gap_max),
                            summary = stringResource(
                                R.string.settings_sim_send_gap_max_summary,
                                plan.send.gapMaxMs / 1000f,
                            ),
                            value = (plan.send.gapMaxMs / 100).toInt(),
                            range = 2..600,
                            step = 5,
                            display = { it / 10f },
                            unit = stringResource(R.string.settings_sim_unit_seconds),
                            onChange = { plan = plan.copy(send = plan.send.copy(gapMaxMs = it * 100L)) },
                            onCommit = { commit() },
                        )
                        NumberRow(
                            title = stringResource(R.string.settings_sim_per_char),
                            summary = stringResource(R.string.settings_sim_per_char_summary, plan.send.perCharMs),
                            value = plan.send.perCharMs.toInt(),
                            range = 0..200,
                            step = 5,
                            unit = stringResource(R.string.settings_sim_unit_ms),
                            onChange = { plan = plan.copy(send = plan.send.copy(perCharMs = it.toLong())) },
                            onCommit = { commit() },
                        )
                        NumberRow(
                            title = stringResource(R.string.settings_sim_long_gap),
                            summary = stringResource(
                                R.string.settings_sim_long_gap_summary,
                                (plan.send.longGapProbability * 100).roundToInt(),
                            ),
                            value = (plan.send.longGapProbability * 100).roundToInt(),
                            range = 0..100,
                            unit = "%",
                            onChange = { plan = plan.copy(send = plan.send.copy(longGapProbability = it / 100f)) },
                            onCommit = { commit() },
                        )
                        NumberRow(
                            title = stringResource(R.string.settings_sim_long_gap_min),
                            summary = stringResource(
                                R.string.settings_sim_long_gap_min_summary,
                                plan.send.longGapMinMs / 1000f,
                            ),
                            value = (plan.send.longGapMinMs / 100).toInt(),
                            range = 2..600,
                            step = 5,
                            display = { it / 10f },
                            unit = stringResource(R.string.settings_sim_unit_seconds),
                            onChange = { plan = plan.copy(send = plan.send.copy(longGapMinMs = it * 100L)) },
                            onCommit = { commit() },
                        )
                        NumberRow(
                            title = stringResource(R.string.settings_sim_long_gap_max),
                            summary = stringResource(
                                R.string.settings_sim_long_gap_max_summary,
                                plan.send.longGapMaxMs / 1000f,
                            ),
                            value = (plan.send.longGapMaxMs / 100).toInt(),
                            range = 2..600,
                            step = 5,
                            display = { it / 10f },
                            unit = stringResource(R.string.settings_sim_unit_seconds),
                            onChange = { plan = plan.copy(send = plan.send.copy(longGapMaxMs = it * 100L)) },
                            onCommit = { commit() },
                        )
                    }
                }
            }

            }
            /* ── 三、判断层: 阈值这一半归这里, 盯什么归探索 ──────────────── */
            if (visible.contains("router")) {
            item { SectionSmallTitle(stringResource(R.string.settings_sim_router_group)) }
            item {
                Card {
                    Column {
                        // 游戏多久算久 / 记着的事提前几天提 (2026-11-10 主人: "那两个设置应该由探索或主动对话时
                        // 自己决定, 而不需要加在设置里"): 那两把尺子已经不在这里, 她走 `lw_router op=rules` 或
                        // 探索收尾的 `rules` 自己定 —— 这一页只剩"多久问一次"这一类由人拍的数
                        NumberRow(
                            title = stringResource(R.string.settings_sim_router_cooldown),
                            summary = stringResource(
                                R.string.settings_sim_router_cooldown_summary,
                                plan.router.cooldownMs / 60_000,
                            ),
                            value = (plan.router.cooldownMs / 60_000).toInt(),
                            range = 1..1440,
                            unit = stringResource(R.string.settings_sim_unit_minutes),
                            onChange = { plan = plan.copy(router = plan.router.copy(cooldownMs = it * 60_000L)) },
                            onCommit = { commit() },
                        )
                        NumberRow(
                            title = stringResource(R.string.settings_sim_router_chance),
                            summary = stringResource(
                                R.string.settings_sim_router_chance_summary,
                                (plan.router.chatChance * 100).roundToInt(),
                            ),
                            value = (plan.router.chatChance * 100).roundToInt(),
                            range = 0..100,
                            unit = "%",
                            onChange = { plan = plan.copy(router = plan.router.copy(chatChance = it / 100f)) },
                            onCommit = { commit() },
                        )
                        // 每一拍没说出来就往上加一档 (2.8.1 #11, 主人: "每错过一次唤醒 chatChance 加 20%")
                        NumberRow(
                            title = stringResource(R.string.settings_sim_router_chance_step),
                            summary = stringResource(
                                R.string.settings_sim_router_chance_step_summary,
                                (plan.router.chatChanceStep * 100).roundToInt(),
                            ),
                            value = (plan.router.chatChanceStep * 100).roundToInt(),
                            range = 0..100,
                            unit = "%",
                            onChange = {
                                plan = plan.copy(router = plan.router.copy(chatChanceStep = it / 100f))
                            },
                            onCommit = { commit() },
                        )
                        NumberRow(
                            title = stringResource(R.string.settings_sim_router_chat_after),
                            summary = stringResource(
                                R.string.settings_sim_router_chat_after_summary,
                                plan.router.chatAfterMs / 3_600_000,
                            ),
                            value = (plan.router.chatAfterMs / 3_600_000).toInt(),
                            range = 1..48,
                            unit = stringResource(R.string.settings_sim_unit_hours),
                            onChange = { plan = plan.copy(router = plan.router.copy(chatAfterMs = it * 3_600_000L)) },
                            onCommit = { commit() },
                        )
                        NumberRow(
                            title = stringResource(R.string.settings_sim_router_ignored),
                            summary = stringResource(
                                R.string.settings_sim_router_ignored_summary,
                                plan.router.ignoredCooldownMs / 3_600_000,
                            ),
                            value = (plan.router.ignoredCooldownMs / 3_600_000).toInt(),
                            range = 1..168,
                            unit = stringResource(R.string.settings_sim_unit_hours),
                            onChange = {
                                plan = plan.copy(router = plan.router.copy(ignoredCooldownMs = it * 3_600_000L))
                            },
                            onCommit = { commit() },
                        )
                        // 打扰成本那三档 (2.8.1 #29, 主人: "压得住的事不必这一刻说") —— 与上面那几个
                        // 阈值同属判断层, 所以摆在同一张卡里 (这一页仍是四段, 不另起一组)
                        Note(stringResource(R.string.settings_sim_interrupt_note))
                        NumberRow(
                            title = stringResource(R.string.settings_sim_interrupt_game),
                            summary = stringResource(
                                R.string.settings_sim_interrupt_game_summary,
                                plan.interrupt.gameCost,
                            ),
                            value = plan.interrupt.gameCost,
                            range = SimSetting.INTERRUPT_COST_RANGE,
                            unit = stringResource(R.string.settings_sim_unit_points),
                            onChange = {
                                plan = plan.copy(interrupt = plan.interrupt.copy(gameCost = it))
                            },
                            onCommit = { commit() },
                        )
                        NumberRow(
                            title = stringResource(R.string.settings_sim_interrupt_call),
                            summary = stringResource(
                                R.string.settings_sim_interrupt_call_summary,
                                plan.interrupt.callCost,
                            ),
                            value = plan.interrupt.callCost,
                            range = SimSetting.INTERRUPT_COST_RANGE,
                            unit = stringResource(R.string.settings_sim_unit_points),
                            onChange = {
                                plan = plan.copy(interrupt = plan.interrupt.copy(callCost = it))
                            },
                            onCommit = { commit() },
                        )
                        NumberRow(
                            title = stringResource(R.string.settings_sim_interrupt_recent),
                            summary = stringResource(
                                R.string.settings_sim_interrupt_recent_summary,
                                plan.interrupt.recentCost,
                            ),
                            value = plan.interrupt.recentCost,
                            range = SimSetting.INTERRUPT_COST_RANGE,
                            unit = stringResource(R.string.settings_sim_unit_points),
                            onChange = {
                                plan = plan.copy(interrupt = plan.interrupt.copy(recentCost = it))
                            },
                            onCommit = { commit() },
                        )
                    }
                }
            }
            item {
                Card {
                    Column {
                        Note(stringResource(R.string.settings_sim_checks_note))
                        // 事件型检测项要日历 (2026-11-10): 读不到时那几条永远不会命中, 而"到点没响"与
                        // "压根没有这一条"在界面上长得一样 —— 所以这里明说一句, 不猜
                        if (checks.any { it.kind == "event" }) {
                            val noCalendar = remember(checks) {
                                PermissionGate.refusal(
                                    context,
                                    Capability(
                                        name = "日历",
                                        why = "事件型检测项",
                                        permissions = listOf(Manifest.permission.READ_CALENDAR),
                                    ),
                                ) != null
                            }
                            if (noCalendar) Note(stringResource(R.string.settings_sim_checks_calendar))
                        }
                        if (checks.isEmpty()) {
                            Note(stringResource(R.string.settings_sim_checks_empty))
                        } else {
                            checks.forEach { one ->
                                SwitchPreference(
                                    title = one.what,
                                    summary = stringResource(
                                        R.string.settings_sim_checks_how,
                                        one.how,
                                        one.from ?: "—",
                                    ),
                                    checked = one.enabled,
                                    onCheckedChange = { on ->
                                        if (RouterChecks.setEnabled(context, one.id, on)) {
                                            checks = RouterChecks.list(context)
                                        } else {
                                            message = context.getString(R.string.settings_sim_failed)
                                        }
                                    },
                                )
                            }
                            checks.forEach { one ->
                                ArrowPreference(
                                    title = stringResource(R.string.settings_sim_checks_drop, one.what),
                                    summary = stringResource(R.string.settings_sim_checks_from, one.from ?: "—"),
                                    onClick = {
                                        haptic.contextClick()
                                        if (RouterChecks.drop(context, one.id)) {
                                            checks = RouterChecks.list(context)
                                            message = context.getString(R.string.settings_sim_checks_dropped)
                                        } else {
                                            message = context.getString(R.string.settings_sim_failed)
                                        }
                                    },
                                )
                            }
                        }
                    }
                }
            }

            }
            /* ── 四、表情 (2026-11-10, 主人: "加表情包图片上限设置") ──────── */
            if (visible.contains("sticker")) {
            item { SectionSmallTitle(stringResource(R.string.settings_sim_sticker_group)) }
            item {
                Card {
                    Column {
                        NumberRow(
                            title = stringResource(R.string.settings_sim_sticker_max),
                            summary = stringResource(
                                R.string.settings_sim_sticker_max_summary,
                                plan.sticker.maxMb,
                            ),
                            value = plan.sticker.maxMb,
                            range = SimSetting.STICKER_MB_RANGE,
                            unit = stringResource(R.string.settings_sim_unit_mb),
                            onChange = { plan = plan.copy(sticker = plan.sticker.copy(maxMb = it)) },
                            onCommit = { commit() },
                        )
                        // 张数那一条 (2026-11-10 主人: "表情包加上数量限制"): 两个写入方都按它拦
                        NumberRow(
                            title = stringResource(R.string.settings_sim_sticker_count),
                            summary = stringResource(
                                R.string.settings_sim_sticker_count_summary,
                                plan.sticker.maxCount,
                            ),
                            value = plan.sticker.maxCount,
                            range = SimSetting.STICKER_COUNT_RANGE,
                            step = 10,
                            unit = stringResource(R.string.settings_sim_unit_sheets),
                            onChange = { plan = plan.copy(sticker = plan.sticker.copy(maxCount = it)) },
                            onCommit = { commit() },
                        )
                        // 多久贴一张 (2026-11-15 主人: "当前发送表情包的概率太小"): 0 = 不贴;
                        // 宿主每一步把它换成提示词里的一句密度, 所以这一格拨完下一句就生效
                        NumberRow(
                            title = stringResource(R.string.settings_sim_sticker_every),
                            summary = stringResource(
                                R.string.settings_sim_sticker_every_summary,
                                plan.sticker.everyN,
                            ),
                            value = plan.sticker.everyN,
                            range = SimSetting.STICKER_EVERY_RANGE,
                            unit = stringResource(R.string.settings_sim_unit_messages),
                            onChange = { plan = plan.copy(sticker = plan.sticker.copy(everyN = it)) },
                            onCommit = { commit() },
                        )
                        Note(stringResource(R.string.settings_sim_sticker_note))
                    }
                }
            }
            }

            /* ── 五、情绪与关系 (2026-11-20, 方案 §9) ─────────────────────── */
            if (visible.contains("affect")) {
            item { SectionSmallTitle(stringResource(R.string.settings_sim_affect_group)) }
            item {
                Card {
                    Column {
                        // 2.8.1 #F12: 改过的那一格右边留一颗圆点 —— 判差异只跟 `Affect()` 这份缺省比,
                        // 不写死 1 / 0 / 1 / 2 / 1 那几个数 (判据 `check-sim.mjs` 钉着这一条)
                        val affectDefault = remember { SimSetting.Affect() }
                        // 五格一起决定"她下一场大概怎么开口": 组合没变就不重算 (纯函数, 见 `affectSample`)
                        val sample = remember(plan.affect) { SimSetting.affectSample(plan.affect) }
                        // 五格都用下拉档, 不用方案 §9.4 里那个滑块 —— 对 §9.4 的有意偏差:
                        // 五格都是"有名字的档" (冷静 / 温和 / 偏暖), 滑块上只有 0/1/2 说不清是哪一档
                        ChangedMark(changed = plan.affect.baseline != affectDefault.baseline) {
                            OverlayDropdownPreference(
                                title = stringResource(R.string.settings_sim_affect_baseline),
                                summary = stringResource(R.string.settings_sim_affect_baseline_summary),
                                items = listOf(
                                    stringResource(R.string.settings_sim_affect_baseline_l0),
                                    stringResource(R.string.settings_sim_affect_baseline_l1),
                                    stringResource(R.string.settings_sim_affect_baseline_l2),
                                ),
                                selectedIndex = plan.affect.baseline,
                                onSelectedIndexChange = { index ->
                                    commit(plan.copy(affect = plan.affect.copy(baseline = index)))
                                },
                            )
                        }
                        ChangedMark(changed = plan.affect.empathy != affectDefault.empathy) {
                            OverlayDropdownPreference(
                                title = stringResource(R.string.settings_sim_affect_empathy),
                                summary = stringResource(R.string.settings_sim_affect_empathy_summary),
                                items = listOf(
                                    stringResource(R.string.settings_sim_affect_empathy_l0),
                                    stringResource(R.string.settings_sim_affect_empathy_l1),
                                    stringResource(R.string.settings_sim_affect_empathy_l2),
                                ),
                                selectedIndex = plan.affect.empathy,
                                onSelectedIndexChange = { index ->
                                    commit(plan.copy(affect = plan.affect.copy(empathy = index)))
                                },
                            )
                        }
                        ChangedMark(changed = plan.affect.boundary != affectDefault.boundary) {
                            OverlayDropdownPreference(
                                title = stringResource(R.string.settings_sim_affect_boundary),
                                summary = stringResource(R.string.settings_sim_affect_boundary_summary),
                                items = listOf(
                                    stringResource(R.string.settings_sim_affect_boundary_l0),
                                    stringResource(R.string.settings_sim_affect_boundary_l1),
                                    stringResource(R.string.settings_sim_affect_boundary_l2),
                                ),
                                selectedIndex = plan.affect.boundary,
                                onSelectedIndexChange = { index ->
                                    commit(plan.copy(affect = plan.affect.copy(boundary = index)))
                                },
                            )
                        }
                        ChangedMark(changed = plan.affect.recall != affectDefault.recall) {
                            OverlayDropdownPreference(
                                title = stringResource(R.string.settings_sim_affect_recall),
                                summary = stringResource(R.string.settings_sim_affect_recall_summary),
                                items = listOf(
                                    stringResource(R.string.settings_sim_affect_recall_l0),
                                    stringResource(R.string.settings_sim_affect_recall_l1),
                                    stringResource(R.string.settings_sim_affect_recall_l2),
                                    stringResource(R.string.settings_sim_affect_recall_l3),
                                ),
                                selectedIndex = plan.affect.recall,
                                onSelectedIndexChange = { index ->
                                    commit(plan.copy(affect = plan.affect.copy(recall = index)))
                                },
                            )
                        }
                        // 提旧事关掉了 (recall = 0) 时透明程度这一格没有落点 (主人 2026-11-21 定: 置灰),
                        // 摆一行灰字而不给下拉 —— 拨了不生效的格子比不摆更糟
                        if (plan.affect.recall == 0) {
                            MutedRow(
                                title = stringResource(R.string.settings_sim_affect_honesty),
                                summary = stringResource(R.string.settings_sim_affect_honesty_muted),
                            )
                        } else {
                            ChangedMark(changed = plan.affect.honesty != affectDefault.honesty) {
                                OverlayDropdownPreference(
                                    title = stringResource(R.string.settings_sim_affect_honesty),
                                    summary = stringResource(R.string.settings_sim_affect_honesty_summary),
                                    items = listOf(
                                        stringResource(R.string.settings_sim_affect_honesty_l0),
                                        stringResource(R.string.settings_sim_affect_honesty_l1),
                                        stringResource(R.string.settings_sim_affect_honesty_l2),
                                    ),
                                    selectedIndex = plan.affect.honesty,
                                    onSelectedIndexChange = { index ->
                                        commit(plan.copy(affect = plan.affect.copy(honesty = index)))
                                    },
                                )
                            }
                        }
                        // 2.8.1 #F12: 五格下面那一行 —— 拨一下就看见她接下来大概怎么开口
                        // (前缀与正文合成一行, 组合不变就不重算)
                        Text(
                            text = stringResource(R.string.settings_sim_affect_sample_prefix) + sample,
                            style = textStyles.footnote1,
                            color = colorScheme.onSurfaceVariantActions,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = UiSpacing.Large, vertical = UiSpacing.Small),
                        )
                        Note(stringResource(R.string.settings_sim_affect_note))
                        // 2.8.1 #F12: 五格一次拨回缺省 (1 / 0 / 1 / 2 / 1), 拨完说一句
                        TextButton(
                            text = stringResource(R.string.settings_sim_affect_reset),
                            onClick = {
                                haptic.contextClick()
                                commit(plan.copy(affect = SimSetting.Affect()))
                                Toast.makeText(
                                    context,
                                    R.string.settings_sim_affect_reset_done,
                                    Toast.LENGTH_SHORT,
                                ).show()
                            },
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = UiSpacing.Large, vertical = UiSpacing.Small),
                            colors = ButtonDefaults.textButtonColorsPrimary(),
                        )
                    }
                }
            }
            }

            message?.let { one ->
                item { Note(one) }
            }
        }
    }
    TextButton(
        text = stringResource(R.string.settings_sim_close),
        onClick = onDismiss,
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = UiSpacing.Medium),
        colors = ButtonDefaults.textButtonColorsPrimary(),
    )
    }

    if (editingFrom) {
        TimeTextDialog(
            title = stringResource(R.string.settings_sim_quiet_from),
            initial = quiet.from,
            onDismiss = { editingFrom = false },
            onSave = { text ->
                editingFrom = false
                if (AutomationRule.minutesOf(text) == null) {
                    message = context.getString(R.string.settings_sim_quiet_bad)
                } else {
                    saveQuiet(quiet.copy(from = text.trim()))
                }
            },
        )
    }
    if (editingTo) {
        TimeTextDialog(
            title = stringResource(R.string.settings_sim_quiet_to),
            initial = quiet.to,
            onDismiss = { editingTo = false },
            onSave = { text ->
                editingTo = false
                if (AutomationRule.minutesOf(text) == null) {
                    message = context.getString(R.string.settings_sim_quiet_bad)
                } else {
                    saveQuiet(quiet.copy(to = text.trim()))
                }
            },
        )
    }
}

/**
 * 一个数字项: 滑块 + 手打 (照 `ExploreItems` 那一套)
 *
 * 拖动只改内存里的那一份, **松手才落盘** (见 [onCommit]) —— 每一帧写一次 `sim.json` 没有必要
 */
@Composable
private fun NumberRow(
    title: String,
    summary: String,
    value: Int,
    range: IntRange,
    onChange: (Int) -> Unit,
    onCommit: () -> Unit,
    unit: String = "",
    step: Int = 1,
    display: (Int) -> Float = { it.toFloat() },
) {
    ArrowSlider(
        title = title,
        summary = summary,
        value = display(value),
        onValueChange = { raw -> onChange(raw.roundToInt()) },
        valueRange = display(range.first)..display(range.last),
        // 档位只在小范围里画 (60 档以内), 大范围一律连续 —— 否则滑块上全是点, 一格一格的反而不好滑
        steps = run {
            val span = range.last - range.first
            if (step <= 1 || span / step > 40) 0 else (span / step) - 1
        },
        unit = unit,
        onValueChangeFinished = { onCommit() },
        // 手打那一档也得落盘 (2026-11-13 真机上量到: 只调 `onChange` 就只是改了内存里的那一份,
        // 关掉弹窗再打开又回到 30 —— 滑块"松手才落盘"那条对它不成立, 这一档没有"松手"这个动作)
        onInputConfirm = { text ->
            text.trim().toFloatOrNull()?.let {
                onChange(it.roundToInt())
                onCommit()
            }
        },
    )
}

/** 静默时段那两行 (起 / 止各一个可点的行) */
@Composable
private fun TwoTimes(from: String, to: String, onFrom: () -> Unit, onTo: () -> Unit) {
    ArrowPreference(
        title = stringResource(R.string.settings_sim_quiet_from),
        summary = from,
        onClick = onFrom,
    )
    ArrowPreference(
        title = stringResource(R.string.settings_sim_quiet_to),
        summary = to,
        onClick = onTo,
    )
}

/**
 * 改过的那一格右边那颗 6dp 圆点 (2.8.1 #F12)
 *
 * **叠着画, 不参与排版**: 圆点只在拨动前后出现 / 消失, 行里的标题、档位与箭头一个像素都不动
 * (塞进 Row 会把有圆点的那几行整行右移 12dp). 圆点本身没有指针输入, 点它照样落到下面那一行上
 *
 * `end = 44.dp` 是给右侧那颗箭头让位 —— 与 `OverlayDropdownPreference` 自己的内边距同档
 */
@Composable
private fun ChangedMark(changed: Boolean, row: @Composable () -> Unit) {
    Box {
        row()
        if (changed) {
            Box(
                modifier = Modifier
                    .align(Alignment.CenterEnd)
                    .padding(end = 44.dp)
                    .size(6.dp)
                    .background(colorScheme.primary, CircleShape),
            )
        }
    }
}

/** 一行灰掉的设置 (拨了不生效时用): 只有标题与说明, 不给交互 (2026-11-21, recall=0 时的透明程度) */
@Composable
private fun MutedRow(title: String, summary: String) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .alpha(0.4f)
            // 2.8.1 #F12: 视觉不变, 但读屏要能读出"不可用" —— 置灰行以前是两段各自能被聚焦的普通
            // 文本, 盲操作时以为它能点; 合成一个节点 (标题 + 说明) 再标 disabled, 读屏才会念
            // 「提旧事的频率, …, 不可用」
            .semantics(mergeDescendants = true) { disabled() }
            .padding(horizontal = UiSpacing.Large, vertical = UiSpacing.Small),
    ) {
        Text(text = title, style = textStyles.body1, color = colorScheme.onSurfaceVariantActions)
        Text(text = summary, style = textStyles.footnote1, color = colorScheme.onSurfaceVariantActions)
    }
}

/** 一段灰字 (页首说明、空态、落盘回执都走它) */
@Composable
private fun Note(text: String) {
    Column(modifier = Modifier.fillMaxWidth().padding(horizontal = UiSpacing.Large, vertical = UiSpacing.Small)) {
        Text(text = text, style = textStyles.footnote1, color = colorScheme.onSurfaceVariantActions)
    }
}

/** 一个小输入窗 (静默起止用): 只收 `HH:mm` 那种写法, 认不出来由调用方说一句 */
@Composable
private fun TimeTextDialog(
    title: String,
    initial: String,
    onDismiss: () -> Unit,
    onSave: (String) -> Unit,
) {
    val haptic = LocalHapticFeedback.current
    InputDialog(
        show = true,
        title = title,
        summary = stringResource(R.string.settings_sim_quiet_hint),
        onDismissRequest = onDismiss,
    ) {
        var text by remember { mutableStateOf(initial) }
        SuperTextField(
            modifier = Modifier.padding(bottom = 16.dp),
            value = text,
            onValueChange = { text = it },
            label = "23:00",
        )
        Row(horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(
                text = stringResource(R.string.button_cancel),
                onClick = {
                    haptic.contextClick()
                    onDismiss()
                },
                modifier = Modifier.weight(1f),
            )
            Spacer(Modifier.width(20.dp))
            TextButton(
                text = stringResource(R.string.settings_sim_save),
                onClick = {
                    haptic.confirm()
                    onSave(text)
                },
                modifier = Modifier.weight(1f),
            )
        }
    }
}
