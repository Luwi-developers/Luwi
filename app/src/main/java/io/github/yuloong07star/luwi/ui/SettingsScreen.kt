package io.github.yuloong07star.luwi.ui

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import androidx.activity.compose.BackHandler
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.speech.tts.Voice
import android.widget.Toast
import androidx.activity.compose.LocalActivity
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.foundation.clickable
import androidx.compose.foundation.Image
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Alignment
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import io.github.yuloong07star.luwi.tool.IconSet
import io.github.yuloong07star.luwi.tool.IconTheme
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.core.net.toUri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import io.github.yuloong07star.luwi.R
import io.github.yuloong07star.luwi.scaffolds.InputDialog
import io.github.yuloong07star.luwi.automation.AutomationEngine
import io.github.yuloong07star.luwi.automation.AutomationRule
import io.github.yuloong07star.luwi.automation.AutomationStore
import io.github.yuloong07star.luwi.channel.AccessibilitySetting
import io.github.yuloong07star.luwi.channel.ApprovalGate
import io.github.yuloong07star.luwi.channel.CameraOwner
import io.github.yuloong07star.luwi.channel.ChannelSetting
import io.github.yuloong07star.luwi.channel.Funnel
import io.github.yuloong07star.luwi.channel.LwOcr
import io.github.yuloong07star.luwi.channel.NotificationSetting
import io.github.yuloong07star.luwi.channel.OcrConfig
import io.github.yuloong07star.luwi.channel.PrivilegedChannel
import io.github.yuloong07star.luwi.channel.RemoteBackend
import io.github.yuloong07star.luwi.channel.RouteState
import io.github.yuloong07star.luwi.channel.ScreenshotBudget
import io.github.yuloong07star.luwi.lock.LockRecord
import io.github.yuloong07star.luwi.lock.LockReplay
import io.github.yuloong07star.luwi.lock.LockScript
import io.github.yuloong07star.luwi.lock.LockSecret
import io.github.yuloong07star.luwi.lock.LockSecretData
import io.github.yuloong07star.luwi.lock.LockSetting
import io.github.yuloong07star.luwi.tool.ExploreSchedule
import io.github.yuloong07star.luwi.tool.ExploreStatus
import io.github.yuloong07star.luwi.tool.RunState
import io.github.yuloong07star.luwi.tool.ExploreTask
import io.github.yuloong07star.luwi.tool.ProactiveGate
import io.github.yuloong07star.luwi.tool.RouterChecks
import io.github.yuloong07star.luwi.tool.RouterTick
import io.github.yuloong07star.luwi.tool.Wishes
import io.github.yuloong07star.luwi.tool.SchedulePanel
import io.github.yuloong07star.luwi.tool.SimSetting
import io.github.yuloong07star.luwi.tool.LwApiVoices
import io.github.yuloong07star.luwi.tool.LwCamera
import io.github.yuloong07star.luwi.tool.LwAutomation
import io.github.yuloong07star.luwi.tool.LwLinux
import io.github.yuloong07star.luwi.tool.LwModel
import io.github.yuloong07star.luwi.tool.LwQuick
import io.github.yuloong07star.luwi.tool.bool
import io.github.yuloong07star.luwi.tool.int
import io.github.yuloong07star.luwi.tool.stringOrNull
import io.github.yuloong07star.luwi.tool.VideoLooks
import io.github.yuloong07star.luwi.tool.bytes
import java.io.File
import io.github.yuloong07star.luwi.voice.VoiceInbox
import io.github.yuloong07star.luwi.voice.VoiceSettings
import io.github.yuloong07star.luwi.voice.SpeechModelDownload
import io.github.yuloong07star.luwi.voice.VoiceSource
import io.github.yuloong07star.luwi.constants.UiSpacing
import io.github.yuloong07star.luwi.host.AppSkills
import io.github.yuloong07star.luwi.host.DshHost
import io.github.yuloong07star.luwi.host.HostStatus
import io.github.yuloong07star.luwi.plugin.CompanionApk
import io.github.yuloong07star.luwi.plugin.PluginDownload
import io.github.yuloong07star.luwi.plugin.PluginIndex
import io.github.yuloong07star.luwi.overlay.BallGeometry
import io.github.yuloong07star.luwi.overlay.BallSize
import io.github.yuloong07star.luwi.overlay.BallSpot
import io.github.yuloong07star.luwi.overlay.BallSwitch
import io.github.yuloong07star.luwi.overlay.OverlayState
import io.github.yuloong07star.luwi.plugin.PluginAudit
import io.github.yuloong07star.luwi.plugin.PluginCapabilities
import io.github.yuloong07star.luwi.plugin.PluginCompanion
import io.github.yuloong07star.luwi.plugin.PluginInstaller
import io.github.yuloong07star.luwi.plugin.PluginManager
import io.github.yuloong07star.luwi.plugin.PluginManifest
import io.github.yuloong07star.luwi.plugin.PluginStore
import io.github.yuloong07star.luwi.plugin.PluginUi
import io.github.yuloong07star.luwi.plugin.PluginSignature
import io.github.yuloong07star.luwi.plugin.PluginTrust
import io.github.yuloong07star.luwi.plugin.widget.WidgetHost
import io.github.yuloong07star.luwi.plugin.widget.WidgetPin
import io.github.yuloong07star.luwi.plugin.widget.WidgetSlot
import io.github.yuloong07star.luwi.plugin.widget.WidgetSlots
import io.github.yuloong07star.luwi.plugin.theme.BallTheme
import io.github.yuloong07star.luwi.scaffolds.ArrowSlider
import io.github.yuloong07star.luwi.scaffolds.LazyColumn
import io.github.yuloong07star.luwi.scaffolds.SectionSmallTitle
import io.github.yuloong07star.luwi.scaffolds.SectionTitle
import io.github.yuloong07star.luwi.scaffolds.SuperTextField
import io.github.yuloong07star.luwi.scaffolds.settings.SettingsHairline
import io.github.yuloong07star.luwi.scaffolds.settings.SettingsNote
import io.github.yuloong07star.luwi.scaffolds.settings.SettingsPanel
import io.github.yuloong07star.luwi.scaffolds.settings.SettingsSpace
import io.github.yuloong07star.luwi.scaffolds.settings.SettingsTabs
import io.github.yuloong07star.luwi.sync.ModeModel
import io.github.yuloong07star.luwi.sync.PairPayload
import io.github.yuloong07star.luwi.sync.SyncSetting
import io.github.yuloong07star.luwi.theme.ThemeSettings
import io.github.yuloong07star.luwi.theme.ThemeStore
import io.github.yuloong07star.luwi.tool.LwEdgeSpeech
import io.github.yuloong07star.luwi.tool.LwDeepseekSpeech
import io.github.yuloong07star.luwi.tool.LwOverlay
import io.github.yuloong07star.luwi.tool.LwPlugin
import io.github.yuloong07star.luwi.tool.LwPower
import io.github.yuloong07star.luwi.tool.LwSpeak
import io.github.yuloong07star.luwi.tool.PortalCrop
import io.github.yuloong07star.luwi.tool.PortalFace
import io.github.yuloong07star.luwi.tool.LwTts
import io.github.yuloong07star.luwi.tool.LwWakeWord
import io.github.yuloong07star.luwi.tool.SpeakSettings
import io.github.yuloong07star.luwi.update.AboutSettings
import io.github.yuloong07star.luwi.update.UpdateCheck
import io.github.yuloong07star.luwi.util.BatteryWhitelist
import io.github.yuloong07star.luwi.util.Grant
import io.github.yuloong07star.luwi.util.PermissionCatalog
import io.github.yuloong07star.luwi.util.PermissionGate
import io.github.yuloong07star.luwi.util.PermissionRequests
import io.github.yuloong07star.luwi.wake.WakeWordDownload
import io.github.yuloong07star.luwi.wake.PowerWindow
import io.github.yuloong07star.luwi.wake.WakeWordState
import io.github.yuloong07star.luwi.wake.WakeWordWords
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt
import top.yukonga.miuix.kmp.basic.Button
import top.yukonga.miuix.kmp.basic.ButtonDefaults
import top.yukonga.miuix.kmp.basic.Card
import top.yukonga.miuix.kmp.basic.DropdownEntry
import top.yukonga.miuix.kmp.basic.DropdownItem
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.IconButton
import top.yukonga.miuix.kmp.basic.MiuixScrollBehavior
import top.yukonga.miuix.kmp.basic.Scaffold
import top.yukonga.miuix.kmp.basic.Text
import top.yukonga.miuix.kmp.basic.TextButton
import top.yukonga.miuix.kmp.basic.TopAppBar
import top.yukonga.miuix.kmp.icon.MiuixIcons
import top.yukonga.miuix.kmp.icon.extended.Back
import top.yukonga.miuix.kmp.icon.extended.More
import top.yukonga.miuix.kmp.icon.extended.Refresh
import top.yukonga.miuix.kmp.menu.OverlayIconDropdownMenu
import top.yukonga.miuix.kmp.overlay.OverlayDialog
import top.yukonga.miuix.kmp.preference.ArrowPreference
import top.yukonga.miuix.kmp.preference.OverlayDropdownPreference
import top.yukonga.miuix.kmp.preference.SwitchPreference
import top.yukonga.miuix.kmp.theme.MiuixTheme
import top.yukonga.miuix.kmp.theme.MiuixTheme.colorScheme

/**
 * 设置页的字符串都在 `strings.xml` 里 (en 与 zh 各一份), 名字以 `settings_` 开头, 措辞照 SFA 的
 * `values-zh/strings.xml` - 名字对齐了才不用记两套说法
 *
 * 这一页原来硬编码中文 (2026-09-21 定的"不做多语言"), 2026-09-22 改成跟着资源走
 */

/** 外观模式, 与 `ThemeSettings.mode` 的下标一一对应 (SFA 的 theme_follow_system / light / dark) */
private val themeModes = listOf(
    R.string.settings_theme_follow_system,
    R.string.settings_theme_light,
    R.string.settings_theme_dark,
)



/**
 * 收起来的那几段怎么存 (见 [SettingsScreen] 里的 `collapsed`)
 *
 * 直接 `rememberSaveable` 一个 `Set<String>` 不行 (它不是可保存类型), 于是过一趟 List —— `listSaver`
 * 就是给这种"几步就能还原"的形状准备的。**它不是偏好**: 收起来的那几段是"这一眼怎么看", 与这台
 * 设备的配置无关, 所以它只活在这一次界面里 (转屏与进程被回收时由 saved instance state 兜住)
 */
private val CollapsedSections = listSaver<Set<String>, String>(
    save = { it.toList() },
    restore = { it.toSet() },
)

/**
 * 官网的登录页 (2026-10-25 主人: ⋮ 里那一行改成「账号」, 仍然跳到登录界面)
 *
 * 2026-10-19 定的是"签到页不进包, 那个按钮跳转官网的签到页"; 2026-10-24 改成跳 `login`;
 * 签到 2026-10-26 已在官网恢复, 这一行只负责把人送到官网账号页: 没有会话的浏览器进 login 会被它自己送去账号页,
 * 已登录的则直接落在账号页, 从那里进酒馆页签到或购买。**只有一个入口**: ⋮ 里那一行;
 * 「关于」里不放第二个。账号与付费都在 `luwi.dpdns.org` 上, 应用不随包、也不带任何账号数据面
 */
private const val SIGN_IN_URL = "https://luwi.dpdns.org/login"

/**
 * 电脑上装的那份终端插件 (2026-10-24 主人: 同步板块后加上 dsh 的同步插件地址; 2026-11-22 收成一份)
 *
 * 手机这一端只负责扫码配对, 真正跑镜像与面板的是电脑 dsh 里这个插件; 这里只给一个可点开的地址,
 * 不做"一键安装" —— 装插件要在电脑上走 dsh 自己的插件安装。地址的正本在 [PortalTerminal.PC_INSTALL_URL]
 * (门户那张未配对卡片上的「去给 PC 装 luwi终端」也是它), 这里只是同一个值的老名字
 */
private const val SYNC_PLUGIN_URL = PortalTerminal.PC_INSTALL_URL

/**
 * 缺省展开的白名单 (D1, 2026-10-17 主人拍板): 省电那一段 + 「常用」一级分组下那六段
 *
 * 省电为什么也算: 它排在页面上第一个、只有三行, 是"现在别听我说话"那一下子, 属于天天要碰的
 * (主人 2026-10-08: "省电模式单独拿出来放第一排")
 */
internal val SettingsSectionsAlwaysOpenKeys = listOf(
    "power", "appearance", "channel", "ball", "wake", "speak",
)

/** 白名单的集合形态, 给 [defaultCollapsed] 算差集用 */
internal val SettingsSectionsAlwaysOpen: Set<String> = SettingsSectionsAlwaysOpenKeys.toSet()

/**
 * 「能力」那一组的 15 段, 缺省全收着 (接口那一段 2026-10-25 加在最末; 酒馆那一段 2026-10-29 归 LuwiTavern;
 * 活动那一段 2026-11-07 由「探索」与「定时对话」合成 —— 她的日程、她开口的时机都在同一个入口里;
 * 开发那一段 2026-11-16 加在接口后面 —— 两件伴侣软件由用户自己下)
 */
private val AbilitySectionKeys = listOf(
    "notifications", "screenshot", "look", "lock",
    "activity", "automation", "quick", "plugin", "skills", "linux", "sync", "tavern", "permissions", "api", "dev",
)

/**
 * 页面上那 20 段的段名, **顺序就是从上到下**
 *
 * 它只为一件事存在: 算"缺省收起来的那几段" ([defaultCollapsed])。**新加一段时必须同时加到这里** ——
 * 漏掉它不会报错, 只是那一段会恰好展开着 (与 D2 那条"新加的段就收着"相反), 界面上一点异常都看不出来,
 * 所以 `tools/check-settings-sections.mjs` 把这一份与下面那些 `settingsSection(key = …)` 逐个对齐 (顺序也管)
 */
internal val SettingsSectionKeys: List<String> = (SettingsSectionsAlwaysOpenKeys + AbilitySectionKeys)
    .filter { it != "tavern" || LuwiTavern.enabled }

/**
 * 顶部段名索引条用的段名 (2026-11-14 主人: "在 luwi 设置界面顶部加上可选的版块名, 点击后跳转到对应板块")
 *
 * 键与顺序必须与 [SettingsSectionKeys] 一致 —— 那一份管"页面上有哪些段", 这一份只负责段名资源,
 * 两份走岔了就是"点某一段跳到另一段", 界面上一点异常都看不出来, 所以
 * `tools/check-settings-sections.mjs` 逐个对齐 (顺序也管)
 *
 * 酒馆那一段的段名不叫 `settings_section_tavern` (它是 `settings_tavern_title`, 与它自己那一页同键),
 * 两把键都在共享的 `strings.xml` 里, 所以这里不必碰 `LuwiTavern`
 */
internal val SettingsSectionTitleRes: Map<String, Int> = linkedMapOf(
    "power" to R.string.settings_section_power,
    "appearance" to R.string.settings_section_appearance,
    "channel" to R.string.settings_section_channel,
    "ball" to R.string.settings_section_ball,
    "wake" to R.string.settings_section_wake,
    "speak" to R.string.settings_section_speak,
    "notifications" to R.string.settings_section_notifications,
    "screenshot" to R.string.settings_section_screenshot,
    "look" to R.string.settings_section_look,
    "lock" to R.string.settings_section_lock,
    "activity" to R.string.settings_section_activity,
    "automation" to R.string.settings_section_automation,
    "quick" to R.string.settings_section_quick,
    "plugin" to R.string.settings_section_plugin,
    "skills" to R.string.settings_section_skills,
    "linux" to R.string.settings_section_linux,
    "sync" to R.string.settings_section_sync,
    "tavern" to R.string.settings_tavern_title,
    "permissions" to R.string.settings_section_permissions,
    "api" to R.string.settings_section_api,
    "dev" to R.string.settings_section_dev,
)

/**
 * 列表顶上那条「检查所需依赖」占掉的下标数
 *
 * 索引条要把"段名"翻成 [androidx.compose.foundation.lazy.LazyListState] 的 item 下标, 而那一条不是
 * 段落, 于是它先吃掉一个下标 (见 [settingsSectionRowIndex])
 */
internal const val SettingsListLeadingItems = 1

/**
 * 组标题站在哪两段之前: 它们各占一个 item, 于是段的下标要为此多挪一格
 *
 * 页面上的 `GroupTitle` 只有「常用」与「能力」两处 (分别在 `appearance` 与 `notifications` 之前),
 * 这一份与页面实况由 `tools/check-settings-sections.mjs` 对齐 —— 页面新插一处组标题而这里忘了写,
 * 索引条就会整体偏一格
 */
internal val SettingsGroupTitleBefore: Set<String> = setOf("appearance", "notifications")

/**
 * 段名 → 它在列表里的下标; 不认识的段名回 null
 *
 * 纯算术: 前面每多一段就多一个 item, 遇到 [SettingsGroupTitleBefore] 里的段再多一个 (组标题自己)
 */
internal fun settingsSectionRowIndex(keys: List<String>, key: String): Int? {
    var row = SettingsListLeadingItems
    for (each in keys) {
        if (each in SettingsGroupTitleBefore) row += 1
        if (each == key) return row
        row += 1
    }
    return null
}

/**
 * 下标 → 那一段的段名: 索引条的高亮跟着纵向滚动走
 *
 * 组标题那一行算它上面那一段 (看的是"我现在正读到哪一段"), 顶上那条提示 (下标 0) 回 null
 */
internal fun settingsSectionAtRow(keys: List<String>, row: Int): String? {
    if (row < SettingsListLeadingItems) return null
    var at = SettingsListLeadingItems
    var found: String? = null
    for (each in keys) {
        if (each in SettingsGroupTitleBefore) at += 1
        if (at > row) break
        found = each
        at += 1
    }
    return found
}

/**
 * 缺省收起来的那几段 = 页面上所有段 - 白名单
 *
 * **D2**: 按"不在白名单里就收着"算, 于是以后新加的一段天然是收起来的。2026-10-08 那条注释写的是
 * 反过来 ("存的是收起来的那几段, 于是新加一段时它自己就是展开的") —— 2026-10-16 第 1 条把这条账翻了个面,
 * 那位主人要的就是"进设置页先看见常用那几段"
 */
internal fun defaultCollapsed(
    all: List<String>,
    expanded: Set<String> = SettingsSectionsAlwaysOpen,
): Set<String> = (all - expanded).toSet()


/**
 * 进页面时该用那一份 `collapsed`: 主人这一次调过就照他调的, 没调过就是缺省那一份
 *
 * 抽成纯函数是为了那条"退出再进"的判据能在单测里量 ([SettingsSectionsTest]),
 * 不必真的去点界面
 */
internal fun initialCollapsed(
    session: Set<String>?,
    all: List<String> = SettingsSectionKeys,
): Set<String> = session ?: defaultCollapsed(all)

/**
 * 页面上的一段: 可收起的标题 + 展开时那一坨内容
 *
 * **标题那两句话在这一层取**: [LazyListScope] 的 lambda 不是组合上下文 (它画的是"有哪些 item"),
 * 所以 `stringResource` 只能在 item 里面调 —— 传进来的是资源 id 而不是取好的字符串
 *
 * 内容整块包在 [AnimatedVisibility] 里, 而不是只把 `Card` 藏起来: 段里除了卡片还有 TabRow 与提示
 * (见外观那一段), 那些也要跟着一起收, 否则收起来之后页面上会留下半截东西
 */
private fun LazyListScope.settingsSection(
    key: String,
    title: Int,
    summary: Int,
    collapsed: Set<String>,
    onToggle: (String) -> Unit,
    content: @Composable () -> Unit,
) {
    settingsSection(key, title, { stringResource(summary) }, collapsed, onToggle, content)
}

/**
 * 同一段, 但那一句摘要要按状态算 (酒馆那一段: 未绑定 / 已绑定 / 不匹配 / 关着)
 *
 * 摘要只能**在 item 里面**取: 调用点那一层是 [LazyListScope], 不是组合上下文, 所以这里收的是
 * 一个 composable 的 lambda 而不是一个值
 */
internal fun LazyListScope.settingsSection(
    key: String,
    title: Int,
    summary: @Composable () -> String,
    collapsed: Set<String>,
    onToggle: (String) -> Unit,
    content: @Composable () -> Unit,
) {
    item {
        if (collapsed.isEmpty()) {
            content()
            return@item
        }
        val closed = key in collapsed
        Column {
            SectionTitle(
                title = stringResource(title),
                summary = summary(),
                collapsed = closed,
                onToggle = { onToggle(key) },
            )
            AnimatedVisibility(!closed) {
                // 展开那一段: 标题与面板之间 10dp, 面板之后 20dp 才到细线 - 于是"打开的一页"
                // 自己有一块呼吸, 收起的那几行则紧贴着排 (2026-11-08)
                Column(
                    modifier = Modifier.padding(
                        top = SettingsSpace.PanelGap,
                        bottom = SettingsSpace.SectionGap,
                    ),
                ) { content() }
            }
            // 每一段底下一条细线: 二十段因此是一份目录而不是一堵字墙
            SettingsHairline()
        }
    }
}

/**
 * 设置页
 *
 * 它自己是滚动的, 顶栏跟着滚; 缩进与段间距都由 [LazyColumn] 那个脚手架统一给, 一段一个 item,
 * Card 自己不写外边距 - 这是照 SFA 的排法, 免得每段各缩各的
 *
 * 外观那几项改完立刻作用到整个应用, 因为主题是 [LuwiTheme] 外面那一层在管; 工作区与网络从
 * 原来的两个面板搬到这里, 平铺成两段, 它们要重启 host 才生效
 */
@Composable
fun SettingsScreen(section: String? = null) {
    val navigator = LocalRootNavigator.current
    val context = LocalContext.current
    val settings = ThemeStore.current
    val scrollBehavior = MiuixScrollBehavior()
    // 右上角那个刷新按钮**2026-11-04 撤了** (主人 #4): 它原来是「重读这一页」的唯一入口, 现在
    // 各段自己在进页面 / ON_RESUME 时读一次, 而「检查所需依赖」那一行随时打得开 —— 一个只在
    // "我觉得没读对"时才按的按钮, 位置比它的用处大
    // ⋮ 里那几件事 (反馈 / 检测更新 / 关于 …) 共用这一个"现在开着哪一页"的记号, null = 都没开
    // 同一刻只画一个对话框, 见 AboutDialogs 的文件头
    var about by remember { mutableStateOf<AboutPage?>(null) }
    // 自检与上报 (2026-11-08 主人: 出事先自检, 修不了再由他自己决定要不要发)
    var doctor by remember { mutableStateOf(false) }
    var group by rememberSaveable { mutableStateOf(if(section==null) -1 else dotChildren[section] ?: dotKeys.indexOfFirst { section in it }) }
    var collapsed by rememberSaveable(stateSaver = CollapsedSections) {
        mutableStateOf(if(section == null) SettingsSectionKeys.toSet() else emptySet<String>())
    }
    val toggleSection: (String) -> Unit = { key ->
        collapsed = if (key in collapsed) collapsed - key else collapsed + key
    }

    val goBack: () -> Unit = { if (group < 0 || section != null) navigator.pop() else group = -1 }
    BackHandler(enabled = group >= 0 && section == null) { goBack() }
    var indexQuery by rememberSaveable { mutableStateOf("") }
    val menu: @Composable () -> Unit = {
        OverlayIconDropdownMenu(
            entry = DropdownEntry(
                items = listOf(
                    DropdownItem(
                        // 2026-11-08 主人: 自检排第一条 —— 它答的是"我这一层对不对",
                        // 而反馈答的是"我要说点什么", 先有读数再说话
                        text = stringResource(R.string.doctor_menu),
                        summary = stringResource(R.string.doctor_menu_summary),
                        onClick = { doctor = true },
                    ),
                    DropdownItem(
                        // 2.7.9 第 10 条 (2026-10-19 主人: 反馈入口放 ⋮ 的第一条):
                        // 后端还没就绪, 这一条走"复制 + 打开 New Issue 页"的本地兜底
                        text = stringResource(R.string.settings_menu_feedback),
                        summary = stringResource(R.string.settings_menu_feedback_summary),
                        onClick = { about = AboutPage.FEEDBACK },
                    ),
                    DropdownItem(
                        text = stringResource(R.string.settings_menu_funnel),
                        summary = stringResource(R.string.settings_menu_funnel_summary),
                        // 只复制, 不上报: 这是给人回答"我到底卡在哪一步"用的那张表
                        onClick = {
                            context.getSystemService(ClipboardManager::class.java)
                                ?.setPrimaryClip(
                                    ClipData.newPlainText(
                                        "Luwi funnel",
                                        Funnel.report(context),
                                    ),
                                )
                            Toast.makeText(
                                context,
                                R.string.settings_api_copied,
                                Toast.LENGTH_SHORT,
                            ).show()
                        },
                    ),
                    DropdownItem(
                        text = stringResource(R.string.settings_menu_account),
                        summary = stringResource(R.string.settings_menu_account_summary),
                        // 2026-10-25: 文案改成「账号」—— 打开的是官网登录页,
                        // 未登录先登录, 已登录会被那一页送去账号页, 从那里进酒馆签到或购买
                        onClick = {
                            openPage(context, SIGN_IN_URL)?.let { problem ->
                                Toast.makeText(context, problem, Toast.LENGTH_SHORT).show()
                            }
                        },
                    ),
                    DropdownItem(
                        // 2026-12-06 (F16): 原来「检测更新」与「关于」是两条, 说的却是同一件事
                        // —— 现在并成一条, 点开就是那一张版本卡 (徽标说有没有新的)
                        text = stringResource(R.string.settings_version_menu),
                        summary = stringResource(
                            R.string.settings_version_menu_summary,
                            UpdateCheck.localVersionOf(context),
                            UpdateCheck.localCodeOf(context),
                        ),
                        onClick = {
                            UpdateCheck.reset()
                            about = AboutPage.VERSION
                        },
                    ),
                    DropdownItem(
                        text = stringResource(R.string.settings_restart_host),
                        summary = stringResource(R.string.settings_restart_host_summary),
                        onClick = { DshHost.restart(context) },
                    ),
                ),
            ),
        ) {
            Icon(
                imageVector = MiuixIcons.More,
                contentDescription = stringResource(R.string.settings_more),
            )
        }
    }
    var readyOpen by remember { mutableStateOf(false) }

    // 「酒馆」那一段的摘要要**在收起时就对** (未绑定 / 已绑定 / 不匹配 / 关着), 所以读一次读数这件事
    val openSetting: (String) -> Unit = { target ->
        when(target) {
            "account" -> openPage(context, SIGN_IN_URL)
            "version" -> { UpdateCheck.reset(); about = AboutPage.VERSION }
            "feedback" -> about = AboutPage.FEEDBACK
            "doctor" -> doctor = true
            "ready" -> readyOpen = true
            "language" -> {
                runCatching { context.startActivity(android.content.Intent(android.provider.Settings.ACTION_LOCALE_SETTINGS)) }
                    .onFailure { Toast.makeText(context,"请在系统设置中更改语言",Toast.LENGTH_SHORT).show() }
            }
            else -> navigator.push(Screen.SettingDetail(target))
        }
    }
    DotGroupPage(group) { page ->
    if (page < 0) {
        DotIndex(goBack, menu, indexQuery, { indexQuery = it }) { next, focus ->
            if(focus==null) group=next else openSetting(focus)
        }
    } else {
        // 页面内的 lambda 捕获 composition 当次的组号；不要把 state 的 group 留到 LazyColumn/topBar 里读，
        // 否则 group 回到 -1 时旧 lambda 重新执行会 dotKeys[-1]
        val currentGroup = page
        val listState = rememberLazyListState()
        // 挂在这一层, 不挂在段里 —— 段里的 LaunchedEffect 只有展开之后才会跑
        // 参数是"重读的计数", 原来由右上角那个刷新按钮 +1 (2026-11-04 去掉); 现在恒为 0, 只读一次
        LuwiTavern.summaryEffect(0)

        Scaffold(
            modifier = Modifier.fillMaxSize(),
            topBar = {
                Column {
                    TopAppBar(
                        title = section?.let { dotTitle(context,it) } ?: dotNames.getOrElse(currentGroup) { "" },
                        scrollBehavior = scrollBehavior,
                        navigationIcon = {
                            IconButton(onClick = goBack) {
                                Icon(
                                    imageVector = MiuixIcons.Back,
                                    contentDescription = stringResource(R.string.settings_back),
                                )
                            }
                        },
                        actions = { menu() },
                    )
                }
            },
        ) { innerPadding ->
            LazyColumn(
                contentPadding = innerPadding,
                scrollBehavior = scrollBehavior,
                // 顶栏那条段名索引条要能把这一页滚过去, 所以滚动位置提到外面那一层 (jumpToSection)
                state = listState,
                // 2026-11-08 重做排版: 段与段之间的距离改由每一段自己给 (一条细线 + 展开态那 20dp),
                // 骨架这一层不再统一加 12dp - 否则收起态那二十行会被拉开, 一页装不下几个段, "目录"
                // 这个形态就没了。左右缩进也从全局那 12dp 收到本页自己的 16dp (SettingsSpace.Inset)
                itemSpacing = 0.dp,
                horizontalPadding = SettingsSpace.Inset,
            ) {
                // **「检查所需依赖」放在「省电」那一段上方** (2026-11-04 主人 #1②): 一行, 点一下把那张体检表
                // 居中弹出来 —— 与首启自动弹的那一次是同一个对话框 ([ReadyCardDialog]), 所以想再看一遍
                // "还差什么没开"不必等下一次冷启动。它自己一条提示, 不归哪一段 (没有可收起的标题)
                val keys = listOfNotNull(section)
                if(section == null) {
                    dotKeys.getOrElse(currentGroup) { emptyList() }.filter { it in SettingsSectionKeys || it in extraTitles }.forEach { target ->
                        item {
                            DotEntry(
                                title = dotTitle(context,target),
                                hint = when (target) {
                                    "avatar" -> "助手形象、昵称、应用图标"
                                    "channel" -> "Shizuku、Root 与无障碍服务"
                                    "permissions" -> "查看应用授权状态"
                                    "activity" -> "查看屏幕与主动对话"
                                    "automation" -> "满足条件时自动执行"
                                    "quick" -> "手动运行常用操作"
                                    "sync" -> "在手机上继续电脑上的对话"
                                    "doctor" -> "检查服务状态，查看诊断信息"
                                    else -> null
                                },
                                action = { openSetting(target) },
                            )
                        }
                    }
                }
                if(section == "avatar" || section == "wall") item { SettingsPanel { PortalFaceItems(section=="wall") } }
                if(section == "ocr") item { OcrRows() }
                if(section == "monitor" || section == "history") item { AutomationItems(section) }
                if(section == "explore") item { ExploreOverview(); SettingsPanel { ExploreItems() } }
                if(section == "proactive") item { SettingsPanel { ProactiveItems() } }
                if(section == "memory") item { SettingsPanel { KnowsItems() } }
                if ("power" in keys) settingsSection(
                    key = "power",
                    title = R.string.settings_section_power,
                    summary = R.string.settings_section_power_summary,
                    collapsed = collapsed,
                    onToggle = toggleSection,
                ) {
                    SettingsPanel { PowerItems() }
                }

                // 两层分组的第一层 (2026-10-08 主人: "优化设置页排版"): 上面这一组是"天天要碰的",
                // 下面那一组是"装完之后偶尔来调一次的能力", 而权限那一段仍然单独放在最后


                if ("appearance" in keys) settingsSection(
                    key = "appearance",
                    title = R.string.settings_section_appearance,
                    summary = R.string.settings_section_appearance_summary,
                    collapsed = collapsed,
                    onToggle = toggleSection,
                ) {
                    Column {
                        // 只剩深浅色 (2026-11-07 主人: "外观只留深浅色, 其它默认关闭并删除选项") ——
                        // Monet 动态配色 (连同键色 / 调色板风格 / 色彩规范三个下拉) 与「圆角矩形」那两栏
                        // 一起撤掉了: 这一页不再给第二个旋钮, 主题色与圆角跟着 Miuix 自己的默认走
                        //
                        // 2026-11-08 主人: "有的有蓝底, 有的没有, 取消这个蓝底" —— Miuix 的 TabRow 会给选中
                        // 那一格铺淡底, 而这一页别的选中态都不铺底。换成 SettingsTabs: 选中只靠主色文字
                        // 与底下那根 18dp 短线, 与整页的"线和颜色说层级"同一个语言
                        SettingsTabs(
                            options = themeModes.map { stringResource(it) },
                            selected = settings.mode.coerceIn(0, themeModes.lastIndex),
                            onSelect = {
                                ThemeStore.update(settings.copy(mode = it))
                                PortalState.run?.invoke("window.__LUWI_PORTAL__ && window.__LUWI_PORTAL__.reloadLook()")
                            },
                        )

                    }
                }

                if ("channel" in keys) settingsSection(
                    key = "channel",
                    title = R.string.settings_section_channel,
                    summary = R.string.settings_section_channel_summary,
                    collapsed = collapsed,
                    onToggle = toggleSection,
                ) {
                    SettingsPanel { ChannelItems() }
                }

                // 浮标 / 唤醒词 / 说话 三段的顺序 (2026-10-08 一起排的): 先"球在不在", 再"喊一声", 最后
                // "回答怎么念" —— 这正是第一次用的时候会依次碰到的三件事
                if ("ball" in keys) settingsSection(
                    key = "ball",
                    title = R.string.settings_section_ball,
                    summary = R.string.settings_section_ball_summary,
                    collapsed = collapsed,
                    onToggle = toggleSection,
                ) {
                    SettingsPanel { BallItems() }
                }

                if ("wake" in keys) settingsSection(
                    key = "wake",
                    title = R.string.settings_section_wake,
                    summary = R.string.settings_section_wake_summary,
                    collapsed = collapsed,
                    onToggle = toggleSection,
                ) {
                    SettingsPanel { WakeItems() }
                }

                if ("speak" in keys) settingsSection(
                    key = "speak",
                    title = R.string.settings_section_speak,
                    summary = R.string.settings_section_speak_summary,
                    collapsed = collapsed,
                    onToggle = toggleSection,
                ) {
                    SettingsPanel { SpeakItems() }
                }

                // 「模式与模型」那一段 (3.0.2 需求 2) 已并进「视频模式」那一段 (2026-10-16): 视频模式用
                // 哪一个模型、走哪个端点, 与那台相机的参数是同一件事的两个面, 分两段反而要人两头找



                // 无障碍与 OCR 那两段 2026-10-19 并进了「特权通道」(第 7 条): 开关与后端都是"通道连上
                // 之后才有得可开"的东西, 各占一段反而要人两头找 (见 [ChannelItems])

                if ("notifications" in keys) settingsSection(
                    key = "notifications",
                    title = R.string.settings_section_notifications,
                    summary = R.string.settings_section_notifications_summary,
                    collapsed = collapsed,
                    onToggle = toggleSection,
                ) {
                    SettingsPanel { NotificationItems() }
                }

                if ("screenshot" in keys) settingsSection(
                    key = "screenshot",
                    title = R.string.settings_section_screenshot,
                    summary = R.string.settings_section_screenshot_summary,
                    collapsed = collapsed,
                    onToggle = toggleSection,
                ) {
                    SettingsPanel { ScreenshotItems() }
                }

                if ("look" in keys) settingsSection(
                    key = "look",
                    title = R.string.settings_section_look,
                    summary = R.string.settings_section_look_summary,
                    collapsed = collapsed,
                    onToggle = toggleSection,
                ) {
                    // 视频模式那几件事都住这一段 (2026-10-16 主人: "视频模式选择的 llm 的 url, api 等放
                    // 到 luwi 的视频模式设置里"): **用哪一个模型说话**在最上面 (它原来是单独一段
                    // 「模式与模型」, 归并过来是因为"视频模式用哪个模型"就是这一段的事), 后面才是那台
                    // 相机自己的参数 (抓几张 / 隔多久 / 多大 / 要不要拼网格)
                    SettingsPanel {
                        Column {
                            ModeItems()
                            LookItems()
                        }
                    }
                }

                // 锁屏这一段是批次 5 的落点 (点亮屏幕 + 按主人自己录的那一条解锁); 自动指令那一段仍是
                // 批次 8 留下的占位 —— "先有那一段"比"功能做完了再多插一段"更不容易漏
                if ("lock" in keys) settingsSection(
                    key = "lock",
                    title = R.string.settings_section_lock,
                    summary = R.string.settings_section_lock_summary,
                    collapsed = collapsed,
                    onToggle = toggleSection,
                ) {
                    SettingsPanel { LockItems() }
                }

                // 活动 (2026-11-07 主人): 原「探索」与「定时对话」合成一段 —— 她的日程、她开口的时机、
                // 她记着的事都在同一个入口里, 不用在两段之间来回找。三段小标题分开, 各自的条目一行没改
                //
                // 2026-11-07 晚: 每组那一句段首读数**挪到卡片外面** (主人: "活动里第一个选项被小字挡住了"),
                // 三个小标题与三张卡片之间由这一层的 spacedBy 统一给 8 dp
                if ("activity" in keys) settingsSection(
                    key = "activity",
                    title = R.string.settings_section_activity,
                    summary = R.string.settings_section_activity_summary,
                    collapsed = collapsed,
                    onToggle = toggleSection,
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(UiSpacing.Medium)) {
                        DotEntry(dotTitle(context,"explore")) { openSetting("explore") }
                        DotEntry(dotTitle(context,"proactive")) { openSetting("proactive") }
                        DotEntry(dotTitle(context,"memory")) { openSetting("memory") }
                        // 更多设置 (2026-11-07 晚): 潜水与唤醒 / 开口节奏 / 判断层那一套参数 —— 与 QQ 桥接
                        // 的二代仿真同一个口径; 唤醒之后"看什么"由探索自己加, 这一行只把入口摆出来
                        //
                        // 弹窗而不是二级页 (主人当天: "改成像选择权限那样的弹窗"): 它是一页参数, 不值得
                        // 占一次跳转; 状态记在段内, 收起这一段就等于把它关掉
                        var simOpen by remember { mutableStateOf(false) }
                        val activityHaptic = LocalHapticFeedback.current
                        ArrowPreference(
                            title = stringResource(R.string.settings_activity_more),
                            summary = stringResource(R.string.settings_activity_more_summary),
                            onClick = {
                                activityHaptic.contextClick()
                                simOpen = true
                            },
                        )
                        if (simOpen) {
                            SimSettingsDialog(onDismiss = { simOpen = false })
                        }
                    }
                }

                if ("automation" in keys) settingsSection(
                    key = "automation",
                    title = R.string.settings_section_automation,
                    summary = R.string.settings_section_automation_summary,
                    collapsed = collapsed,
                    onToggle = toggleSection,
                ) {
                    SettingsPanel { AutomationItems() }
                }

                // 快捷指令那一段 (批次 7): 与「自动指令」挨着, 因为两段都是"主人自己定的那几件事",
                // 而这一段先做 (自动指令是批次 8)
                if ("quick" in keys) settingsSection(
                    key = "quick",
                    title = R.string.settings_section_quick,
                    summary = R.string.settings_section_quick_summary,
                    collapsed = collapsed,
                    onToggle = toggleSection,
                ) {
                    SettingsPanel { QuickItems() }
                }

                // 插件那一段 (2.5.1 批次 9 的 P0 / P1): 这一段是生态的入口 —— 装 / 启用 / 停用 / 卸 /
                // 勾能力 / 看审计都在这里, 而"能力勾了才给"这一条只有这一页能答应
                if ("plugin" in keys) settingsSection(
                    key = "plugin",
                    title = R.string.settings_section_plugin,
                    summary = R.string.settings_section_plugin_summary,
                    collapsed = collapsed,
                    onToggle = toggleSection,
                ) {
                    BundledPluginNoticePrompt()
                    SettingsPanel { PluginItems() }
                }

                // 技能那一段 (2.7.0): 与插件挨着 —— 两段都是"给这台机器加东西", 区别是技能只加提示词与
                // 作业流程, 插件才碰得到能力。这一段的活儿只有一件: 按已安装的应用把对应技能装进 dsh
                if ("skills" in keys) settingsSection(
                    key = "skills",
                    title = R.string.settings_section_skills,
                    summary = R.string.settings_section_skills_summary,
                    collapsed = collapsed,
                    onToggle = toggleSection,
                ) {
                    SettingsPanel { SkillItems() }
                }

                // Linux 沙盒那一段 (2.7.7): 也是"给这台机器加东西", 加的是一个能装包能编译的用户空间。
                // 活儿有三件: 看状态与占用 / 装入 (或重装) / 删掉它 —— 第三件是这一页上唯二不可逆的动作
                // (另一件是删技能), 所以走的也是"点一下先问一句"那条路
                if ("linux" in keys) settingsSection(
                    key = "linux",
                    title = R.string.settings_section_linux,
                    summary = R.string.settings_section_linux_summary,
                    collapsed = collapsed,
                    onToggle = toggleSection,
                ) {
                    SettingsPanel { LinuxItems() }
                }

                // Luwi-dsh-sync 那一段 (G1-2): 两台机器怎么连上这件事全在这里 —— 会话仓库 / 工作区仓库 /
                // 设备名 / 本机地址 / 对端地址与连接口令。写的是 `$DSH_HOME/lw/session-sync.json`,
                // 改完要重启 host, 所以段首把那句话摆在人眼前 (重启那一条在右上角 ⋮ 里)
                if ("sync" in keys) settingsSection(
                    key = "sync",
                    title = R.string.settings_section_sync,
                    summary = R.string.settings_section_sync_summary,
                    collapsed = collapsed,
                    onToggle = toggleSection,
                ) {
                    SettingsPanel { SyncItems() }
                }

                // 酒馆那一段 (P1, 2026-10-24): 一场多人对谈, 一轮一个人说话。它不建 DSH 会话、不碰
                // 记忆, 数据只写 `$DSH_HOME/lw/tavern` —— 所以这一段只有开关 / 绑定 / 两个入口,
                // 角色卡与会话都在它自己那一页 (TavernManageScreen) 里; 段本身归 LuwiTavern
                // (公开构建换成 stub 就不画)
                if ("tavern" in keys) LuwiTavern.tavernSection(this, collapsed, toggleSection)

                // 工作区与网络这两段已经从这里撤掉 (主人 2026-10-06): 工作区落在哪是 host 启动时按
                // Workspace.resolve 那三档自己挑的, 网络那个开关改完也要重启 host —— 两件事都是"平时
                // 不用动"的, 留在这里只把下面那些常用的段推得更远。**能力一个都没删**: 三档解析、
                // Workspace.requestAllFilesAccess、HostSettings.lanAccess 与上面 ⋮ 里那条重启 host 照旧,
                // 只是不再有这两个设置入口 (要改是 `tools/lw-install.ps1` 与重启那一步的事)

                // 权限这一段放最后: 它是这一页最长的一段 (十七个能力), 放中间会把后面每一段都推到很远,
                // 而这些权限本来就是装完之后偶尔来调一次的东西
                if ("permissions" in keys) settingsSection(
                    key = "permissions",
                    title = R.string.settings_section_permissions,
                    summary = R.string.settings_section_permissions_summary,
                    collapsed = collapsed,
                    onToggle = toggleSection,
                ) {
                    SettingsPanel { PermissionsItems() }
                }

                // 开屏接口文档 (2026-10-25 主人: "不要加这个版块，你在设置末尾加个接口文档，能让用户用
                // agent 自行设计开屏动画"): 不给一组开关, 只在最末放一份**文档** + 三个动作 (见 [ApiItems])
                if ("api" in keys) settingsSection(
                    key = "api",
                    title = R.string.settings_section_api,
                    summary = R.string.settings_section_api_summary,
                    collapsed = collapsed,
                    onToggle = toggleSection,
                ) {
                    ApiItems()
                }

                // 开发那一段 (2.8.1 #16, 主人 2026-11-16: "在 luwi 设置里加个开发板块, 上面加上可以让
                // 用户自行下载'安卓开发工具'和'luwi 开发台'伴侣软件"): 两行下载入口, **不代装** —— 包下
                // 下来交给系统安装器, 装不装由人在那一页点的那一下定 (见 [DevItems] 与 [DevTools])
                if ("dev" in keys) settingsSection(
                    key = "dev",
                    title = R.string.settings_section_dev,
                    summary = R.string.settings_section_dev_summary,
                    collapsed = collapsed,
                    onToggle = toggleSection,
                ) {
                    DevItems()
                }
            }
        }
    }
    }
    if (readyOpen) {
        ReadyCardDialog(
            onDismiss = { readyOpen = false },
            onReport = {
                readyOpen = false
                doctor = true
            },
        )
    }

    // ⋮ 第一条那颗自检: 八项读数全在本机, 点上报才发
    if (doctor) DoctorDialog(onDismissRequest = { doctor = false })

    // ⋮ 里那几件事的对话框: 同一刻只画一个, 由那一个 [about] 记号决定是哪一页 (见 AboutDialogs)
    when (about) {
        AboutPage.FEEDBACK -> FeedbackDialog(onDismissRequest = { about = null })

        AboutPage.VERSION -> VersionDialog(
            onDismissRequest = { about = null },
            onOpen = { about = it },
        )

        AboutPage.SOURCE -> SourceDialog(onDismissRequest = { about = null })

        null -> Unit
    }
}

/**
 * 对话层那张脸: 背景图与背景的不透明度 (2026-11-08 主人)
 *
 * 这几行只作用在门户那一层 (`presets/luwi-portal`), 与上面那一排深浅色是两笔账: 主题归整个应用,
 * 背景与透明度归这一层
 *
 * **改完立刻推给页面**: 门户是 WebView 里的一层 DOM, 它的 CSS 变量由 `PortalBridge.portalLook()`
 * 交过去; 所以这里写完文件还要叫一声 `reloadLook()` —— 门户收着时那一句只更新它的模块态, 下次挂载
 * 自然用上新的
 */
@Composable
private fun PortalFaceItems(wallOnly:Boolean) {
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    var revision by remember { mutableIntStateOf(0) }
    var message by remember { mutableStateOf<String?>(null) }
    val face = remember(revision) { PortalFace.face(context) }
    var alphaDraft by remember(revision) {
        mutableIntStateOf((face.alpha * 100f).roundToInt().coerceIn(0, 100))
    }

    fun pushLook() {
        PortalState.run?.invoke("window.__LUWI_PORTAL__ && window.__LUWI_PORTAL__.reloadLook()")
    }

    // 选完图先解码, 再进裁剪窗 (2026-11-15 主人: "头像选择时没有选择裁剪尺寸的弹窗, 背景应当也加上")
    // 两条路只在"落到哪一格"上不同, 解码 / 裁剪 / 落盘是同一套
    var cropKind by remember { mutableStateOf<PortalCropKind?>(null) }
    var cropSource by remember { mutableStateOf<Bitmap?>(null) }

    fun failureOf(kind: PortalCropKind): String = context.getString(
        if (kind == PortalCropKind.AVATAR) {
            R.string.settings_portal_avatar_failed
        } else {
            R.string.settings_portal_wall_failed
        },
    )

    fun startCrop(kind: PortalCropKind, uri: Uri) {
        scope.launch {
            val decoded = withContext(Dispatchers.IO) { PortalFace.decodeBounded(context, uri) }
            if (decoded == null) {
                message = failureOf(kind)
                return@launch
            }
            cropSource = decoded
            cropKind = kind
        }
    }

    fun commitCrop(kind: PortalCropKind, source: Bitmap, rect: PortalCrop.Rect) {
        scope.launch {
            val next = withContext(Dispatchers.IO) {
                val piece = PortalFace.cut(source, rect) ?: return@withContext null
                try {
                    if (kind == PortalCropKind.AVATAR) {
                        PortalFace.setAvatar(context, piece)
                    } else {
                        PortalFace.setWall(context, piece)
                    }
                } finally {
                    runCatching { piece.recycle() }
                }
            }
            // 那份预览图只在裁剪窗活着的时候有用: 关窗之后它就是一整张几 MB 的位图
            runCatching { source.recycle() }
            if (next == null) {
                message = failureOf(kind)
            } else {
                message = null
                revision += 1
                pushLook()
            }
        }
    }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) startCrop(PortalCropKind.WALL, uri)
    }
    // 头像走同一个选择器 (2026-11-10): 它与背景是两笔账, 换一样不该动另一样
    val avatarPicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) startCrop(PortalCropKind.AVATAR, uri)
    }
    val croppingKind = cropKind
    val croppingSource = cropSource
    if (croppingKind != null && croppingSource != null) {
        PortalCropDialog(
            kind = croppingKind,
            source = croppingSource,
            onDismiss = {
                cropKind = null
                cropSource = null
                runCatching { croppingSource.recycle() }
            },
            onDone = { rect ->
                cropKind = null
                cropSource = null
                commitCrop(croppingKind, croppingSource, rect)
            },
        )
    }
    var editingName by rememberSaveable { mutableStateOf(false) }

    if (!wallOnly) {
    Row(Modifier.fillMaxWidth().padding(vertical=20.dp), horizontalArrangement=Arrangement.Center) {
        Column(Modifier.clickable(onClickLabel="从相册选择头像") { avatarPicker.launch("image/*") }) {
            DotPortrait(144,revision)
        }
    }
    // 头像与昵称 (2026-11-10 主人: "对话层的 luwi 图标和 luwi 名可在外观设置中修改")
    ArrowPreference(
        title = stringResource(R.string.settings_portal_avatar),
        summary = if (face.avatar.isEmpty()) {
            stringResource(R.string.settings_portal_avatar_none)
        } else {
            stringResource(R.string.settings_portal_avatar_ready)
        },
        onClick = {
            haptic.contextClick()
            avatarPicker.launch("image/*")
        },
    )
    if (face.avatar.isNotEmpty()) {
        ArrowPreference(
            title = stringResource(R.string.settings_portal_avatar_clear),
            summary = null,
            onClick = {
                haptic.contextClick()
                val next = PortalFace.clearAvatar(context)
                message = if (next == null) context.getString(R.string.settings_portal_avatar_failed) else null
                revision += 1
                pushLook()
            },
        )
    }
    val dotPrefs = remember(context) { context.getSharedPreferences("dotAppearance", 0) }
    var showAvatar by remember { mutableStateOf(dotPrefs.getBoolean("hero",true)) }
    SwitchPreference(
        title = "主页显示头像",
        checked = showAvatar,
        onCheckedChange = {
            showAvatar = it
            dotPrefs.edit().putBoolean("hero", it).apply()
            pushLook()
        },
    )
    // Luwi 图标 (2026-11-22 主人: "在设置的外观里加上切换 luwi 图标的选项"): 桌面图标 / 球 / 开屏 /
    // 桌面组件 / 门户头像五类位置一起换。桌面那一条靠 activity-alias (见 [IconTheme.apply]), 所以
    // 切完不必重启 —— 球与开屏各自在心跳里读 `icon.json` 的 stamp
    val iconSet = remember(revision) { IconTheme.current(context) }
    var iconPickerOpen by remember { mutableStateOf(false) }
    ArrowPreference(
        title = stringResource(R.string.settings_luwi_icon),
        summary = stringResource(R.string.settings_luwi_icon_summary, stringResource(iconSet.labelRes)),
        onClick = {
            haptic.contextClick()
            iconPickerOpen = true
        },
    )
    if (iconPickerOpen) {
        IconPickerDialog(
            current = iconSet,
            onDismiss = { iconPickerOpen = false },
            onPick = { picked ->
                iconPickerOpen = false
                scope.launch {
                    val applied = withContext(Dispatchers.IO) { IconTheme.apply(context, picked) }
                    message = if (applied) {
                        context.getString(R.string.settings_luwi_icon_switched, context.getString(picked.labelRes))
                    } else {
                        context.getString(R.string.settings_luwi_icon_failed)
                    }
                    if (applied) {
                        revision += 1
                        // 门户缺省头像也吃这一套 (`portalLook` 的 `mark`): 推一次页面就换
                        pushLook()
                    }
                }
            },
        )
    }

    ArrowPreference(
        title = stringResource(R.string.settings_portal_name),
        summary = stringResource(
            R.string.settings_portal_name_summary,
            face.name.ifEmpty { "Luwi" },
        ),
        onClick = {
            haptic.contextClick()
            editingName = true
        },
    )
    if (editingName) {
        PortalNameDialog(
            current = face.name,
            onDismiss = { editingName = false },
            onSave = { typed ->
                editingName = false
                val next = PortalFace.setName(context, typed)
                if (next == null) {
                    message = context.getString(R.string.settings_portal_avatar_failed)
                } else {
                    message = null
                    revision += 1
                    pushLook()
                }
            },
        )
    }

    } else {
    ArrowPreference(
        title = stringResource(R.string.settings_portal_wall),
        summary = if (face.wall.isEmpty()) {
            stringResource(R.string.settings_portal_wall_none)
        } else {
            stringResource(R.string.settings_portal_wall_ready)
        },
        onClick = {
            haptic.contextClick()
            picker.launch("image/*")
        },
    )
    // 清除那一行只在真有背景时出现: 没有背景时它是"点了什么都不会发生"的一行
    if (face.wall.isNotEmpty()) {
        ArrowPreference(
            title = stringResource(R.string.settings_portal_wall_clear),
            summary = null,
            onClick = {
                haptic.contextClick()
                val next = PortalFace.clearWall(context)
                message = if (next == null) context.getString(R.string.settings_portal_wall_failed) else null
                revision += 1
                pushLook()
            },
        )
    }
    // 拖动只改草稿, 手抬起才落盘 (与探索那两条同一个口径), 落完推一次页面
    ArrowSlider(
        title = stringResource(R.string.settings_portal_alpha),
        summary = stringResource(R.string.settings_portal_alpha_summary, alphaDraft),
        value = alphaDraft.toFloat(),
        onValueChange = { raw -> alphaDraft = raw.roundToInt().coerceIn(0, 100) },
        valueRange = 0f..100f,
        steps = 0,
        unit = "%",
        onValueChangeFinished = {
            PortalFace.save(context, face.copy(alpha = alphaDraft / 100f))
            pushLook()
        },
        onInputConfirm = { text ->
            val typed = text.trim().toFloatOrNull()?.roundToInt()
            if (typed != null) {
                alphaDraft = typed.coerceIn(0, 100)
                PortalFace.save(context, face.copy(alpha = alphaDraft / 100f))
                pushLook()
            }
        },
    )
    }
    message?.let { PlaceholderItems(it) }
}

/**
 * 「Luwi 图标」那个对话框 (2026-11-22)
 *
 * 两套并排, 选中那格描边用主色 —— **点一下就切** (不设确认键): 切图标是能回退的一步, 而且桌面图标
 * 会重排一次; 那件事在下面的小字里已经说过, 再问一次"确定要改桌面吗"只是多按一下
 *
 * 缩略图走 [IconTheme.markTightBitmap] (与门户那张缺省头像同一份, 紧裁填满), 于是两套并排一样大
 */
@Composable
private fun IconPickerDialog(
    current: IconSet,
    onDismiss: () -> Unit,
    onPick: (IconSet) -> Unit,
) {
    val haptic = LocalHapticFeedback.current
    val context = LocalContext.current
    val colors = MiuixTheme.colorScheme
    InputDialog(
        show = true,
        title = stringResource(R.string.settings_luwi_icon),
        summary = stringResource(R.string.settings_luwi_icon_dialog),
        onDismissRequest = onDismiss,
    ) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier
                .fillMaxWidth()
                .padding(bottom = 12.dp),
        ) {
            IconSet.values().forEach { set ->
                val picked = set == current
                val shape = RoundedCornerShape(16.dp)
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    modifier = Modifier
                        .weight(1f)
                        .clip(shape)
                        .then(
                            if (picked) {
                                Modifier.border(2.dp, colors.primary, shape)
                            } else {
                                Modifier
                            },
                        )
                        .clickable {
                            haptic.contextClick()
                            onPick(set)
                        }
                        .padding(vertical = 12.dp),
                ) {
                    // 与门户同一份"紧裁填满"的图 (2026-11-22): 内置那套的鲸尾只占画布 0.46, 拿
                    // `markBitmap` 那画布原样的一份, 两格缩略图一大一小; 球与开屏按比值换算, 不吃这份
                    val mark = remember(set) { IconTheme.markTightBitmap(context, set, 192) }
                    if (mark != null) {
                        Image(
                            bitmap = mark.asImageBitmap(),
                            contentDescription = null,
                            contentScale = ContentScale.Fit,
                            modifier = Modifier.size(56.dp),
                        )
                    }
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = stringResource(set.labelRes),
                        style = MiuixTheme.textStyles.body2,
                        color = if (picked) colors.primary else colors.onSurface,
                    )
                }
            }
        }
        PlaceholderItems(stringResource(R.string.settings_luwi_icon_desktop_note))
        TextButton(
            text = stringResource(R.string.button_cancel),
            onClick = {
                haptic.contextClick()
                onDismiss()
            },
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

/**
 * 「修改昵称」那一下 (2026-11-10)
 *
 * 一个文本框就够: 名字是短的一行字, 不值得再占一页。**留空 = 回到 `Luwi`** —— 那句话写在
 * summary 里, 于是"清空是不是就没了"这件事不用猜
 */
@Composable
private fun PortalNameDialog(current: String, onDismiss: () -> Unit, onSave: (String) -> Unit) {
    val haptic = LocalHapticFeedback.current
    InputDialog(
        show = true,
        title = stringResource(R.string.settings_portal_name),
        summary = stringResource(R.string.settings_portal_name_dialog),
        onDismissRequest = onDismiss,
    ) {
        var text by rememberSaveable { mutableStateOf(current) }
        SuperTextField(
            modifier = Modifier.padding(bottom = 16.dp),
            value = text,
            onValueChange = { typed -> text = typed.take(PortalFace.MAX_NAME_CHARS) },
            label = stringResource(R.string.settings_portal_name_hint),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
        )
        PlaceholderItems(stringResource(R.string.settings_portal_name_limit))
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
                text = stringResource(R.string.button_confirm),
                onClick = {
                    haptic.confirm()
                    onSave(text)
                },
                modifier = Modifier.weight(1f),
                colors = ButtonDefaults.textButtonColorsPrimary(),
            )
        }
    }
}

/**
 * 特权通道: 动屏幕的能力都要先有它, 而它要么经 root 要么经 Shizuku
 *
 * 连接本身**不在这里发起**: 应用启动时 `DshHostService` 就在后台连了一次 (连一次要起一个
 * app_process, 是秒级的, 不该落在模型第一次截图上), 所以这一页通常进来就是"已连接"。按钮只在
 * 没连上时出现, 它是**重试** —— 真正的用处是"刚在 KernelSU 里给完授权, 不想重启应用"
 *
 * 只列状态, 不解释: 两条路各自在哪一档一眼能看完。**root 那行可能是"未检测"**, 这不是偷懒 ——
 * 有没有 root 在应用侧查不到 (KernelSU 对没在名单上的应用把 `su` 整个收走, 而不是拿出来问一句),
 * 所以"没授权"与"还没试过"在试之前是同一件事
 *
 * **2026-10-19 第 7 条把「无障碍」与「OCR」两段并了进来** (能力组 14 → 12 段): 那两件事都是"通道
 * 连上之后才有得可开"的东西, 各占一段反而要人两头找; 顺序是 连接读数 → 无障碍 → OCR → 连接 (没连
 * 上时) → 允许自启动 (只跳转)
 */
@Composable
private fun ChannelItems() {
    val context = LocalContext.current
    val state = ChannelSetting.state
    val routes = ChannelSetting.routes
    LaunchedEffect(Unit) { ChannelSetting.refresh() }
    // fillMaxWidth 是必要的: 这一段的子项里有纯文字, 撑不满宽度, 而 Miuix 的 Card 是包着内容的 ——
    // 不填满, 卡片就比这一页别的卡片窄一截 (设置项自己会撑开, 所以别处不用管)。
    // **这一列不能加整体内边距**: 设置项自带 16dp, 再套一层就是 32dp; 纯文字与按钮各自缩进
    val navigator = LocalRootNavigator.current
    val connected = state?.connected == true
    Column(modifier = Modifier.fillMaxWidth()) {
        DotStatus(
            stringResource(if (state == null) R.string.dot_pending else if(connected) R.string.dot_online else R.string.dot_offline),
            if (connected) state?.backend.orEmpty() else if (state == null) "" else stringResource(R.string.ready_channel_off),
        )
        if (!connected) RefreshRow()
        AccessibilityRows()
        ApprovalGateRow()
        DotEntry(dotTitle(context,"ocr")) { navigator.push(Screen.SettingDetail("ocr")) }
        DotEntry(dotTitle(context,"screenshot")) { navigator.push(Screen.SettingDetail("screenshot")) }
        DotEntry(dotTitle(context,"power")) { navigator.push(Screen.SettingDetail("power")) }
        DotFold(stringResource(R.string.dot_diagnostics)) {
            state?.uid?.let { PlaceholderItems("UID $it") }
            routes.forEach { route ->
                PlaceholderItems(stringResource(R.string.settings_channel_route,route.backend.label,stringResource(routeState(route))))
            }
            state?.error?.takeIf { it.isNotBlank() }?.let { PlaceholderItems(it) }
            if (connected) RefreshRow()
        }
    }
}

@Composable
private fun BackgroundItems() {
    val context = LocalContext.current
    Column {
        ArrowPreference(
            title = stringResource(R.string.settings_channel_autostart),
            summary = stringResource(R.string.settings_channel_autostart_summary),
            onClick = {
                if (!openAutostartSettings(context)) {
                    Toast.makeText(context, R.string.settings_channel_autostart_failed, Toast.LENGTH_SHORT).show()
                }
            },
        )
        // 后台保活 (2026-10-28 主人: "把后台保活放到允许luwi自启动下方"): 从「省电」段挪到这里 ——
        // 两行都是"要人去系统页点一下"的入口, 挨着比夹在省电那几档中间好找
        KeepAliveRow()
    }
}

/**
 * 「后台保活」那一行 (`BatteryWhitelist`): 不是"现在别听", 而是"别让系统把 host 冻住" —— 不在名单里
 * 时, 息屏之后网络与后台都会被收, 回来就得重载。从系统页回来要重读 (ON_RESUME)
 *
 * 2026-10-26 加的这一条, 2026-10-28 从「省电」段挪到「连接」段「允许 Luwi 自启动」下方
 */
@Composable
private fun KeepAliveRow() {
    val context = LocalContext.current
    var whitelisted by remember { mutableStateOf(BatteryWhitelist.ignored(context)) }
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) whitelisted = BatteryWhitelist.ignored(context)
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    ArrowPreference(
        title = stringResource(R.string.settings_power_keepalive),
        summary = if (whitelisted) {
            stringResource(R.string.settings_power_keepalive_granted)
        } else {
            stringResource(R.string.settings_power_keepalive_missing)
        },
        onClick = {
            // 系统框是异步的, 这一下只把"可能已经变了"读一次; 真正的答案在 ON_RESUME 那一次
            if (BatteryWhitelist.request(context) == null) {
                Toast.makeText(context, R.string.settings_power_keepalive_failed, Toast.LENGTH_LONG).show()
            }
            whitelisted = BatteryWhitelist.ignored(context)
        },
    )
}

/**
 * 「刷新状态」那一颗按钮 (2.8.1 #30 改口径, 2026-11-19 主人定)
 *
 * 主人: "最好不用加这个用 root 的按钮, 而是在『允许…内容』上方加一个刷新状态按钮, 点击后确认 root 和
 * shizuku 的可用状态, 优先 shizuku" —— 于是原来那个「用 root 连接」开关整行撤掉: "要不要去问 root"
 * 这件事改由**点这一下**表态, 问完就收回, 不落盘 (见 [ChannelSetting.reprobe])
 *
 * 位置就是读数块与无障碍那一行之间: 读数在上、按钮居中、两条路各自的状态同时在上面那几行里看得见
 *
 * 上一次刷新里 root 被拒时, 按钮下面留一句去哪儿办 (那件事只能在 root 管理器里做) —— 这里不放开关,
 * 也就没必要把"被拒"藏进任何一行 Setting 的副标题里
 */
@Composable
private fun RefreshRow() {
    val working = ChannelSetting.working
    val refused = ChannelSetting.rootRefused
    Column(modifier = Modifier.fillMaxWidth()) {
        Button(
            onClick = { ChannelSetting.reprobe() },
            enabled = !working,
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = UiSpacing.Large, vertical = UiSpacing.Medium),
        ) {
            Text(
                text = stringResource(
                    if (working) R.string.settings_channel_refreshing else R.string.settings_channel_refresh,
                ),
            )
        }
        if (refused) {
            Text(
                text = stringResource(R.string.settings_channel_refresh_refused),
                modifier = Modifier.padding(
                    start = UiSpacing.Large,
                    end = UiSpacing.Large,
                    bottom = UiSpacing.Medium,
                ),
            )
        }
    }
}

/**
 * 「允许 Luwi 自启动」那一行: **只跳转, 不改任何东西** (2.7.9 第 7 条)
 *
 * 三级回退: MIUI / HyperOS 那一页 → 应用详情页 (带包名) → 不带任何附加信息的应用详情页。后两个是同一
 * 页的两种写法, 带包名的那个在个别 ROM 上会被拒, 不带包名的那一个系统一定接。
 *
 * **清单里那条 `RECEIVE_BOOT_COMPLETED` 仍只给桌面组件补授权用**, 这一行不改任何开关, 也不新增开机
 * 自启 —— 这一版不做开机自启 (见 AGENTS.md 与清单里那条注释)
 */
private fun openAutostartSettings(context: Context): Boolean {
    val attempts = listOf(
        Intent().setComponent(
            ComponentName(
                "com.miui.securitycenter",
                "com.miui.permcenter.autostart.AutoStartManagementActivity",
            ),
        ),
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, "package:${context.packageName}".toUri()),
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS),
    )
    return attempts.any { intent ->
        runCatching {
            context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }.isSuccess
    }
}

/** 一条路在哪一档, 只有 root 会有"未检测": 别的那两个问题不用试就能答 */
private fun routeState(route: RouteState): Int = when (route.backend) {
    RemoteBackend.ROOT -> when (route.granted) {
        true -> R.string.settings_channel_state_allowed
        false -> R.string.settings_channel_state_denied
        null -> R.string.settings_channel_state_unknown
    }

    RemoteBackend.SHIZUKU -> when {
        !route.available -> R.string.settings_channel_state_stopped
        route.granted == true -> R.string.settings_channel_state_allowed
        else -> R.string.settings_channel_state_denied
    }
}

/**
 * 「锁屏」那一段 (批次 5): 叫醒时点亮屏幕, 以及按主人自己录的那一条解锁
 *
 * 三件事在这一段里一眼看完: **两条开关** / **录了什么** / **上一次重放成不成**。最后那一条最要紧 ——
 * 解锁失败不弹任何东西, 只留一行通知, 所以页面上也得看得见
 *
 * [LockSetting.revision] 是刷新信号: 拨开关、录完、清掉都会让它 +1, 它当 remember 的键用, 于是改完
 * 当场重画
 */
@Composable
private fun LockItems() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var dialog by remember { mutableStateOf(false) }
    var script by remember { mutableStateOf(false) }
    var password by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    var testing by remember { mutableStateOf(false) }
    val snapshot = remember(LockSetting.revision) {
        val (secret, problem) = LockSecret.load(context)
        LockSummary(
            wakeScreen = LockSetting.wakeScreen(context),
            autoUnlock = LockSetting.autoUnlock(context),
            injectUnlock = LockSetting.injectUnlock(context),
            steps = LockSetting.steps(context).size,
            recordedAt = LockSetting.recordedAt(context),
            secretKind = secret?.kind,
            secretLength = secret?.let { if (it.kind == LockSecretData.PATH) it.points.size else it.text.length }
                ?: 0,
            problem = problem,
        )
    }
    val recording = LockRecord.recording
    // 密码格现在是什么样的: 这一句同时给「录制解锁」与「注入密码」两行用, 所以只说"存了没有、多少位"
    val secretLabel = when {
        snapshot.secretKind == null -> stringResource(R.string.settings_lock_secret_none)
        snapshot.secretKind == LockSecretData.PATH ->
            stringResource(R.string.settings_lock_secret_pattern, snapshot.secretLength)

        else -> stringResource(R.string.settings_lock_secret_password, snapshot.secretLength)
    }

    SwitchPreference(
        title = stringResource(R.string.settings_lock_wake_screen),
        summary = stringResource(R.string.settings_lock_wake_screen_summary),
        checked = snapshot.wakeScreen,
        onCheckedChange = { LockSetting.setWakeScreen(context, it) },
    )
    SwitchPreference(
        title = stringResource(R.string.settings_lock_auto_unlock),
        summary = stringResource(R.string.settings_lock_auto_unlock_summary),
        checked = snapshot.autoUnlock,
        // 没录过就不许打开: 打开了只会"喊了没反应", 那是这一批最难查的一档
        onCheckedChange = { on -> message = LockSetting.setAutoUnlock(context, on) },
    )
    // 注入解锁: 开着时解锁只做"注入密码再回车", 不走录制的那条序列, 所以快得多
    SwitchPreference(
        title = stringResource(R.string.settings_lock_inject_unlock),
        summary = stringResource(R.string.settings_lock_inject_unlock_summary),
        checked = snapshot.injectUnlock,
        // 图案锁与"还没存过密码"这两档开不起来, 理由由 LockSetting 那句话给
        onCheckedChange = { on -> message = LockSetting.setInjectUnlock(context, on) },
    )
    // 注入密码: 不录手势也能有一段可注入的密码 —— 落在 LockSecret 那唯一一处加密的存法里
    ArrowPreference(
        title = stringResource(R.string.settings_lock_inject_password),
        summary = if (snapshot.secretKind == LockSecretData.TEXT && snapshot.secretLength > 0) {
            stringResource(R.string.settings_lock_inject_password_set, snapshot.secretLength)
        } else {
            stringResource(R.string.settings_lock_inject_password_none)
        },
        onClick = { password = true },
    )
    ArrowPreference(
        title = stringResource(R.string.settings_lock_record),
        summary = when {
            recording -> stringResource(R.string.settings_lock_record_running, LockRecord.collected)
            snapshot.steps > 0 -> stringResource(
                // 注入开着时这一行顺带说清"它一直留着, 是退路" (主人 2026-10-09 点名的口径)
                if (snapshot.injectUnlock) {
                    R.string.settings_lock_record_done_inject
                } else {
                    R.string.settings_lock_record_done
                },
                snapshot.steps,
                LockSetting.recordedSentence(snapshot.recordedAt),
                secretLabel,
            )

            else -> stringResource(R.string.settings_lock_record_none)
        },
        onClick = { dialog = true },
    )
    ArrowPreference(
        title = stringResource(R.string.settings_lock_replay),
        summary = if (testing) {
            stringResource(R.string.settings_lock_replay_running)
        } else {
            stringResource(R.string.settings_lock_replay_summary)
        },
        onClick = {
            if (!testing) {
                testing = true
                message = null
                scope.launch {
                    // **先锁上再测**: 手机正开着锁的时候, 这一趟一步都走不到, 那个"成功"是假的
                    // (锁屏、亮屏、重放三件都不该落在主线程上, 所以整段在 IO 线程里等结果)
                    val report = withContext(Dispatchers.IO) {
                        runCatching {
                            LwPower.dispatch(context, buildJsonObject { put("op", "lock") })
                            Thread.sleep(LOCK_BEFORE_TEST_MS)
                            LockReplay.wakeScreen(context, allowConnecting = true)
                            LockReplay.replayNow(context, "the settings page")
                        }.getOrNull()
                    }
                    testing = false
                    message = report?.detail
                }
            }
        },
    )
    // 批次 5 追加: 不想走一遍 (或者录完之后想改两处) 就用一份脚本替掉现在这一条
    ArrowPreference(
        title = stringResource(R.string.settings_lock_script),
        summary = if (snapshot.steps > 0) {
            stringResource(R.string.settings_lock_script_done, snapshot.steps)
        } else {
            stringResource(R.string.settings_lock_script_none)
        },
        onClick = { script = true },
    )
    ArrowPreference(
        title = stringResource(R.string.settings_lock_clear),
        summary = stringResource(R.string.settings_lock_clear_summary),
        onClick = {
            LockSetting.clearSteps(context)
            LockReplay.forgetWarnings()
            message = context.getString(R.string.settings_lock_cleared)
        },
    )

    // 最后一行: 上一次重放的结果 (或者刚拨开关时说的一句), 没有就写"还没试过"
    PlaceholderItems(
        message
            ?: LockReplay.lastReport
            ?: LockRecord.lastResult
            ?: stringResource(R.string.settings_lock_note_none),
    )
    if (snapshot.problem != null) PlaceholderItems(snapshot.problem)

    if (dialog) {
        LockRecordDialog(
            onDismissRequest = { dialog = false },
            onStart = { password ->
                dialog = false
                message = null
                scope.launch {
                    // 起录要先连特权通道、再把屏锁上, 两件都不该落在主线程上
                    val problem = withContext(Dispatchers.IO) {
                        runCatching { LockRecord.start(context, password) }.getOrNull()
                    }
                    message = problem
                        ?: context.getString(R.string.settings_lock_record_running, 0)
                }
            },
        )
    }
    if (password) {
        LockPasswordDialog(
            onDismissRequest = { password = false },
            onSave = { text ->
                password = false
                message = if (text.isEmpty()) {
                    // 留空保存 = 清除那一格 (密文与那把 Keystore 密钥一起删)
                    LockSetting.setPassword(context, "")
                    context.getString(R.string.settings_lock_inject_password_cleared)
                } else {
                    LockSetting.setPassword(context, text)
                        ?: context.getString(R.string.settings_lock_inject_password_saved)
                }
            },
        )
    }
    if (script) {
        // 草稿 = 现在这一条 (有就编辑它, 没有就给模板): 主人一眼看得到"现在是什么样"
        val draft = remember(script) {
            val current = LockSetting.steps(context)
            if (current.isEmpty()) LockScript.template() else LockScript.format(current)
        }
        LockScriptDialog(
            initial = draft,
            onDismissRequest = { script = false },
            onImport = { text, password ->
                script = false
                message = null
                val parsed = LockScript.parse(text)
                if (parsed.problem != null) {
                    message = context.getString(R.string.settings_lock_import_failed, parsed.problem)
                } else if (parsed.steps.isEmpty()) {
                    message = context.getString(
                        R.string.settings_lock_import_failed,
                        "that script has no steps",
                    )
                } else {
                    scope.launch {
                        // 加密那一份要碰 Keystore, 放 IO 上做
                        val trouble = withContext(Dispatchers.IO) {
                            if (password.isEmpty()) {
                                null
                            } else {
                                LockSecret.save(
                                    context,
                                    LockSecretData(kind = LockSecretData.TEXT, text = password),
                                )
                            }
                        }
                        LockSetting.saveSteps(context, parsed.steps)
                        LockSetting.setTries(context, 0)
                        LockReplay.forgetWarnings()
                        message = trouble ?: context.getString(
                            R.string.settings_lock_imported,
                            parsed.steps.size,
                            LockSetting.describe(parsed.steps).joinToString(" then "),
                        )
                    }
                }
            },
        )
    }
}

/** 这一段要显示的几件事, 一次读齐 (见 [LockItems] 那个 remember) */
private data class LockSummary(
    val wakeScreen: Boolean,
    val autoUnlock: Boolean,
    val injectUnlock: Boolean,
    val steps: Int,
    val recordedAt: Long,
    /** 密码格里放的是什么: `null` 是空的, 其余是 [LockSecretData] 的 kind */
    val secretKind: String?,
    /** 密码的位数, 或者图案的点数 (给"已保存 N 位"那一句用) */
    val secretLength: Int,
    val problem: String?,
)

/**
 * 「测试一次」按下之后, 先锁屏再等这么久才叫醒它
 *
 * 锁屏那一屏画出来要一点时间 (与 [LockReplay] 那条 `GUARD_READY_MS` 是同一个理由), 而这一条是给人
 * 按的, 多等这一下换"测出来的结果是真的"
 */
private const val LOCK_BEFORE_TEST_MS = 400L

/**
 * 「注入密码」那一个对话框: 只写密码格, 不录任何手势 (2026-10-09)
 *
 * 与「录制解锁」那个对话框同一副样子 (密码样式, 点一下可以看明文), 而它只在内存里过一手 —— 存下去走
 * [LockSetting.setPassword], 也就是 [LockSecret] 那唯一一处加密的存法。留空保存 = 清除
 */
@Composable
private fun LockPasswordDialog(
    onDismissRequest: () -> Unit,
    onSave: (String) -> Unit,
) {
    val haptic = LocalHapticFeedback.current
    InputDialog(
        show = true,
        title = stringResource(R.string.settings_lock_inject_password_dialog),
        summary = stringResource(R.string.settings_lock_inject_password_dialog_summary),
        onDismissRequest = onDismissRequest,
    ) {
        var text by rememberSaveable { mutableStateOf("") }
        SuperTextField(
            modifier = Modifier.padding(bottom = 16.dp),
            value = text,
            onValueChange = { text = it },
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(
                keyboardType = KeyboardType.NumberPassword,
                imeAction = ImeAction.Done,
            ),
        )
        Row(horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(
                text = stringResource(R.string.button_cancel),
                onClick = {
                    haptic.contextClick()
                    onDismissRequest()
                },
                modifier = Modifier.weight(1f),
            )
            Spacer(Modifier.width(20.dp))
            TextButton(
                text = stringResource(R.string.settings_lock_inject_password_confirm),
                onClick = {
                    haptic.confirm()
                    onSave(text)
                },
                modifier = Modifier.weight(1f),
                colors = ButtonDefaults.textButtonColorsPrimary(),
            )
        }
    }
}

/**
 * 「导入解锁脚本」那一个对话框 (批次 5 追加): 脚本正文 + 密码 (可留空) + 导入
 *
 * **框里先放着现在这一条** (没有就是模板): 所以它同时是一份"看得见的导出" —— 主人想改两处坐标, 打开
 * 这个框改一下再导入即可, 不必先删掉重录
 *
 * 校验在 [LockScript.parse] 那一份纯函数里 (第几行、差在哪儿), 这里只负责把那一句念出来
 */
@Composable
private fun LockScriptDialog(
    initial: String,
    onDismissRequest: () -> Unit,
    onImport: (String, String) -> Unit,
) {
    val haptic = LocalHapticFeedback.current
    InputDialog(
        show = true,
        title = stringResource(R.string.settings_lock_script_dialog),
        summary = stringResource(R.string.settings_lock_script_dialog_summary),
        onDismissRequest = onDismissRequest,
    ) {
        var text by rememberSaveable(initial) { mutableStateOf(initial) }
        var password by rememberSaveable { mutableStateOf("") }
        SuperTextField(
            modifier = Modifier.padding(bottom = 12.dp),
            value = text,
            onValueChange = { text = it },
            maxLines = 10,
            minLines = 6,
        )
        SuperTextField(
            modifier = Modifier.padding(bottom = 16.dp),
            value = password,
            onValueChange = { password = it },
            singleLine = true,
            label = stringResource(R.string.settings_lock_script_password),
            useLabelAsPlaceholder = true,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(
                keyboardType = KeyboardType.NumberPassword,
                imeAction = ImeAction.Done,
            ),
        )
        Row(horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(
                text = stringResource(R.string.button_cancel),
                onClick = {
                    haptic.contextClick()
                    onDismissRequest()
                },
                modifier = Modifier.weight(1f),
            )
            Spacer(Modifier.width(20.dp))
            TextButton(
                text = stringResource(R.string.settings_lock_script_confirm),
                onClick = {
                    haptic.confirm()
                    onImport(text, password)
                },
                modifier = Modifier.weight(1f),
                colors = ButtonDefaults.textButtonColorsPrimary(),
            )
        }
    }
}

/**
 * 「录制解锁」那一个对话框: 密码 (可留空) + 开始
 *
 * **密码框是密码样式的** (点一下就显示明文), 而它只在内存里过一手: 按开始之后加密存, 明文跟着这一次
 * 录制一起消失
 */
@Composable
private fun LockRecordDialog(
    onDismissRequest: () -> Unit,
    onStart: (String) -> Unit,
) {
    val haptic = LocalHapticFeedback.current
    InputDialog(
        show = true,
        title = stringResource(R.string.settings_lock_record_dialog),
        summary = stringResource(R.string.settings_lock_record_dialog_summary),
        onDismissRequest = onDismissRequest,
    ) {
        var text by rememberSaveable { mutableStateOf("") }
        SuperTextField(
            modifier = Modifier.padding(bottom = 16.dp),
            value = text,
            onValueChange = { text = it },
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(
                keyboardType = KeyboardType.NumberPassword,
                imeAction = ImeAction.Done,
            ),
        )
        Row(horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(
                text = stringResource(R.string.button_cancel),
                onClick = {
                    haptic.contextClick()
                    onDismissRequest()
                },
                modifier = Modifier.weight(1f),
            )
            Spacer(Modifier.width(20.dp))
            TextButton(
                text = stringResource(R.string.settings_lock_record_start),
                onClick = {
                    haptic.confirm()
                    onStart(text)
                },
                modifier = Modifier.weight(1f),
                colors = ButtonDefaults.textButtonColorsPrimary(),
            )
        }
    }
}

/**
 * 占位那一行 (2026-10-08 批次 2 留下的写法)
 *
 * 它是**故意做出来的东西**: 先摆一行"还没做, 哪一批做"比"功能做完再插一段"更不容易漏 —— 顺序已经
 * 写在开发计划那一张表里了 (批次 5 的「锁屏」段已经从占位换成真东西, 现在只剩「自动指令」那一段).
 * 字用**次级色**画, 于是它一眼看得出是"还不能动的"; 不用一个 `enabled = false` 的开关, 是因为那样
 * 看起来像"这条功能只是被关掉了"。锁屏那一段的最后一行也用它, 那里是"上一次重放成不成"的读数
 */
/**
 * 应用对应的技能 (2.7.0 那一批)
 *
 * 一段话说完它做什么: **这台机器上装了哪个应用, 就把那个应用的技能装进 dsh 的技能目录**。目录随包
 * 发 (`app-skills/catalog.json`, 源在仓库的 `app-skills/`), 技能落在 `$DSH_HOME/skills/`, 装完 dsh
 * 下一轮就看得见 —— 不用重启 host, 也不用去动技能文件
 *
 * **只加不改**: 已经在的那一份一个字节都不动, 这一条与随包技能那一摊 ([io.github.yuloong07star.luwi.host.LwSeed])
 * 是同一条规矩 —— "一键"这个词最招人烦的地方就是把人自己改过的东西盖回去
 */
@Composable
private fun SkillItems() {
    val navigator = LocalRootNavigator.current
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    // 这一页不再直接把技能摆出来 (2.7.8 批次 5, 主人 2026-10-17): 技能分两页 —— 已装的进第一页
    // (检测更新 / 一键升级 / 卸载), 可用的进第二页 (刷新技能 / 全部安装 / 挑一条装)。这里只报个数
    var revision by remember { mutableIntStateOf(0) }
    val installed: List<AppSkills.Installed> = remember(revision) { AppSkills.installed(context) }
    // 「浏览 app-skill 仓库」这一颗是原来那份**弹窗** (主人 2026-10-17: 保留原来的), 与第二页是同一份
    // 数据的两种走法: 弹窗里点行只选中, 底下那颗按钮随选中项变话
    var browsing by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf("") }
    ArrowPreference(
        title = stringResource(R.string.settings_skills_installed),
        summary = stringResource(R.string.settings_skills_installed_summary, installed.size),
        onClick = {
            haptic.contextClick()
            navigator.push(Screen.SkillsInstalled)
        },
    )
    ArrowPreference(
        title = stringResource(R.string.settings_skills_available),
        summary = stringResource(R.string.settings_skills_available_summary, AppSkills.REPO),
        onClick = {
            haptic.contextClick()
            navigator.push(Screen.SkillsAvailable)
        },
    )
    ArrowPreference(
        title = stringResource(R.string.settings_skills_browse),
        summary = stringResource(R.string.settings_skills_browse_summary, AppSkills.REPO),
        onClick = {
            haptic.contextClick()
            browsing = true
        },
    )
    if (message.isNotBlank()) PlaceholderItems(message)
    else PlaceholderItems(stringResource(R.string.settings_skills_note))
    if (browsing) {
        SkillBrowseDialog(
            onDismiss = { browsing = false },
            onMessage = { message = it },
            onChanged = { revision += 1 },
        )
    }
}
@Composable
private fun PlaceholderItems(text: String) {
    Column(modifier = Modifier.fillMaxWidth().padding(UiSpacing.Large)) {
        Text(text = text, color = colorScheme.onSurfaceVariantActions)
    }
}

/**
 * 「她记着你哪些事」那一节 (2026-11-07, 球是门户)
 *
 * 只做两件事: 把 `wishes.json` 里那几条按**人话**列出来 (她记的是"考四级", 不是 `w4x1` —— 那串
 * 只是它自己的记号), 点一下忘掉。**这里不新增** —— 新增是聊天里她自己记下来的 (见 host-plugin 的
 * `lw_wish`), 这一页只负责"我记着的东西你看得见、也删得掉"
 */
@Composable
private fun KnowsItems() {
    val context = LocalContext.current
    var items by remember { mutableStateOf(Wishes.list(context)) }
    if (items.isEmpty()) {
        PlaceholderItems(stringResource(R.string.settings_activity_knows_empty))
        return
    }
    PlaceholderItems(stringResource(R.string.settings_activity_knows_count, items.size))
    items.forEach { one ->
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clickable {
                    if (Wishes.remove(context, one.id)) items = Wishes.list(context)
                }
                .padding(UiSpacing.Large),
        ) {
            Text(text = one.what, color = colorScheme.onSurfaceVariantActions)
            Text(
                text = if (one.due.isEmpty()) {
                    stringResource(R.string.settings_activity_knows_detail_none)
                } else {
                    stringResource(R.string.settings_activity_knows_detail, one.due)
                },
                color = colorScheme.onSurfaceVariantActions,
            )
        }
    }
}

/**
 * 「Linux 沙盒」那一段 (2.7.7)
 *
 * 状态这一行是这一段的重点: 未安装 / 已安装 (版本·占用) / 有几条命令在跑 / 通道连没连 —— 四种事实
 * 各说各的, 通道不在线时也把读得到的那一半照实读出来 (见 [LinuxSetting] 的文件头)
 *
 * **"删掉它"是这一页上不可逆的两件事之一**: 删掉的是 `/data/local/tmp/lwlinux` 下的整棵 rootfs,
 * 里面 `apk add` 装的一切一起没, 所以点它先弹那一问; 而那一问里也要说清另一件事 —— 通道断开之后
 * 那个目录连删除按钮都够不着 (残留只能走 adb 或重装应用清)
 */
/**
 * 设置页「Luwi-dsh-sync」那一段 (2026-10-20 起是扫码配对)
 *
 * 这一段写的是 `$DSH_HOME/lw/session-sync.json` —— **手机侧唯一的配置面**, 手机上现在只做三件事:
 * **扫码配对** / 「同步」总开关 / 周期拉取, **仓库地址只在 PC 面板上填** (主人 2026-10-20 的口径):
 * 那张二维码把仓库 / 分支 / 对端地址与口令 / 配对 id 一次带过来 (见 [PairPayload] 与
 * [SyncSetting.applyPairing]), 手机侧不再有一排"自己填地址"的输入框
 *
 * 三条口径:
 * - **改完要重启 host**: 插件是**挂载时**读配置的, 所以总开关与配对这两条都当场 [DshHost.restart]
 * - **令牌与地址不回显原文**: 「看当前配置」那一页也是打码的, 只有文件里才有真的
 * - **相机权限没给 / 相机被视频模式占着, 都只说一句人话**: 权限那一条走 [PermissionRequests], 相机的
 *   那一条写在窗里 (见 [QrScanDialog]), 两处都不崩
 */
@Composable
private fun SyncItems() {
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    // 存完由 SyncSetting.revision 叫醒这一段 (与锁屏那一段同一个做法)
    val snapshot = remember(SyncSetting.revision) { SyncSetting.snapshot(context) }
    var scanning by remember { mutableStateOf(false) }
    var showRaw by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf<String?>(null) }
    // 换了一台机器再扫时先问一句: 重新配对会重置同步基线, 确认之后才写
    var pending by remember { mutableStateOf<PairPayload?>(null) }
    // 取消配对那一问 (2026-11-22): 说清会断开什么、不会删什么, 确认之后才写
    var unpairing by remember { mutableStateOf(false) }
    // 「现在重启 dsh 吗」那一问 (2026-11-22 主人: "成功配对或关闭终端等需要重新启动的情况, 要弹出
    // 重启 dsh 启动终端的弹窗"): 非空时就是开着那一扇 [RestartHostDialog], 标题按场景换 ——
    // 配对成功 / 终端已打开 / 终端已关闭 / 已取消配对这四件都是"写完要重启才生效"的
    var restartAsk by remember { mutableStateOf<String?>(null) }
    var interval by remember(snapshot.pullInterval) { mutableIntStateOf(snapshot.pullInterval) }

    val pairDone = stringResource(R.string.settings_sync_pair_done)
    val unpairDone = stringResource(R.string.settings_sync_unpair_done)
    val switchedOn = stringResource(R.string.settings_sync_switched_on)
    val switchedOff = stringResource(R.string.settings_sync_switched_off)
    // 已配对那台机器的名字 (配对码里 from 是空的就按 PC 说)
    val pairedName = snapshot.pairedFrom.ifBlank { "PC" }
    // 状态那一句里的"仓库在哪": 有主机名就报主机名, 本机路径就报那一段路径
    val repoWhere = snapshot.repoHost.ifBlank { snapshot.sessionRemote }

    /** 一张合法配对码落到配置里: 写 → 问一句要不要现在重启 → 关窗 (重启那一问见文件末尾那扇窗) */
    fun applyPairing(payload: PairPayload) {
        val problem = SyncSetting.applyPairing(context, payload)
        if (problem != null) {
            notice = problem
            return
        }
        notice = null
        pending = null
        scanning = false
        restartAsk = pairDone
    }

    DotFold(stringResource(R.string.dot_sync_info)) { PlaceholderItems(stringResource(R.string.settings_sync_note)) }

    // ---- 「同步」总开关: **默认关** (没有仓库地址 = 关), 打开与关掉都当场重启 host ----
    SwitchPreference(
        title = stringResource(R.string.settings_sync_master),
        summary = when {
            // 还没配对时这一行只指路: 仓库地址在 PC 面板上, 这个开关本身替代不了那张二维码
            !snapshot.paired -> stringResource(R.string.settings_sync_master_need_pair)
            snapshot.syncOn -> stringResource(R.string.settings_sync_master_on)
            else -> stringResource(R.string.settings_sync_master_off)
        },
        checked = snapshot.syncOn,
        onCheckedChange = { wanted ->
            val problem = SyncSetting.setSyncOn(context, wanted)
            if (problem == null) {
                // 开与关都要重启 host 才生效 (插件挂载时读配置): 问一句, 不替人掀页面
                restartAsk = if (wanted) switchedOn else switchedOff
            } else {
                // 没有仓库地址可开: 把那句原因照实说 (它同时是一条"先去配对"的指路)
                Toast.makeText(context, problem, Toast.LENGTH_LONG).show()
            }
        },
    )

    // ---- 扫码配对: 这一段唯一需要人的动作 (仓库地址不再手填) ----
    ArrowPreference(
        title = stringResource(R.string.settings_sync_pair),
        summary = if (snapshot.paired) {
            stringResource(R.string.settings_sync_pair_paired, pairedName)
        } else {
            stringResource(R.string.settings_sync_pair_unpaired)
        },
        onClick = {
            haptic.contextClick()
            notice = null
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                scanning = true
            } else {
                // 权限只能由 Activity 发起: 这一次点击只把要什么写进队列, 拿到答案再开窗
                PermissionRequests.request(listOf(Manifest.permission.CAMERA)) {
                    if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) ==
                        PackageManager.PERMISSION_GRANTED
                    ) {
                        scanning = true
                    } else {
                        notice = context.getString(R.string.settings_sync_pair_error_camera)
                    }
                }
            }
        },
    )

    // ---- 周期拉取: 滑块与手打都留着 (0 = 关, 与插件那一侧同一个口径) ----
    ArrowSlider(
        title = stringResource(R.string.settings_sync_interval),
        summary = stringResource(R.string.settings_sync_interval_summary, interval),
        value = interval.toFloat(),
        onValueChange = { raw ->
            val next = raw.roundToInt().coerceIn(0, 60)
            // 拖动时每一帧都写一次文件没有必要: 取整之后变了才存
            if (next != interval) {
                interval = next
                SyncSetting.setPullInterval(context, next)
            }
        },
        valueRange = 0f..60f,
        steps = 0,
        showKeyPoints = true,
        keyPoints = listOf(0f, 1f, 5f, 15f, 30f, 60f),
        unit = "min",
        inputSummary = stringResource(R.string.settings_sync_interval_dialog),
        inputLabel = "min",
        inputInitialValue = interval.toString(),
        inputFilter = { text -> text.filter(Char::isDigit) },
        inputValueRange = 0f..60f,
        onInputConfirm = { raw ->
            raw.toIntOrNull()?.let { typed ->
                val next = typed.coerceIn(0, 60)
                interval = next
                SyncSetting.setPullInterval(context, next)
            }
        },
    )

    // ---- 看当前配置: 只读, 令牌打码 (与那一段别处同一个打码实现) ----
    ArrowPreference(
        title = stringResource(R.string.settings_sync_show),
        summary = stringResource(R.string.settings_sync_show_summary),
        onClick = { showRaw = true },
    )

    // ---- 电脑上的那个插件 (2026-10-24): 地址就是仓库, 点开用系统浏览器看 ----
    // 2026-11-22: 未配对时这一行让位给下面那颗「去给 PC 装 luwi终端」—— 同一个地址, 但那一句是
    // 照着"现在该干什么"说的 (当前这一行在配好之后当参考文档看)
    if (snapshot.paired) {
        ArrowPreference(
            title = stringResource(R.string.settings_sync_plugin),
            summary = stringResource(R.string.settings_sync_plugin_summary, SYNC_PLUGIN_URL),
            onClick = {
                openPage(context, SYNC_PLUGIN_URL)?.let { problem ->
                    Toast.makeText(context, problem, Toast.LENGTH_SHORT).show()
                }
            },
        )
    } else {
        // 2026-11-22 (主人: "在没有配对时扫码配对下加一个「去给PC装luwi终端」")
        ArrowPreference(
            title = stringResource(R.string.settings_sync_install_pc),
            summary = stringResource(R.string.settings_sync_install_pc_summary),
            onClick = {
                openPage(context, SYNC_PLUGIN_URL)?.let { problem ->
                    Toast.makeText(context, problem, Toast.LENGTH_SHORT).show()
                }
            },
        )
    }

    // ---- 取消配对 (2026-11-22 主人: "设置里要有取消配对功能"): 只配对过的那一台才有这一行 ----
    if (snapshot.paired) {
        ArrowPreference(
            title = stringResource(R.string.settings_sync_unpair),
            summary = stringResource(R.string.settings_sync_unpair_summary, pairedName),
            onClick = {
                haptic.contextClick()
                notice = null
                unpairing = true
            },
        )
    }

    // ---- 一句状态: 关着 / 已配对 / 没配对 ----
    if (!snapshot.syncOn) {
        PlaceholderItems(stringResource(R.string.settings_sync_status_off))
    } else if (snapshot.paired) {
    DotFold(stringResource(R.string.dot_sync_details)) {
            PlaceholderItems(
                stringResource(
                    R.string.settings_sync_status_paired,
                    pairedName,
                    repoWhere.ifBlank { "?" },
                    snapshot.branch.ifBlank { "main" },
                    interval,
                ),
            )
    }
    } else {
        PlaceholderItems(stringResource(R.string.settings_sync_status_unpaired))
    }

    notice?.let { said -> PlaceholderItems(said) }
    SyncSetting.message?.let { said -> PlaceholderItems(said) }

    // 扫码窗: 解出第一张合法的码就交给 applyPairing (它自己关窗); 换了一台机器则先问一句
    if (scanning) {
        QrScanDialog(
            onDismissRequest = { scanning = false },
            onPayload = { payload ->
                if (snapshot.paired && snapshot.pairedId.isNotBlank() && snapshot.pairedId != payload.id) {
                    scanning = false
                    pending = payload
                } else {
                    applyPairing(payload)
                }
            },
        )
    }

    // 重新配对那一问: 说清它会重置什么, 确认之后才写 (取消就什么都不动)
    pending?.let { payload ->
        OverlayDialog(
            show = true,
            title = stringResource(R.string.settings_sync_pair_reconfirm_title),
            summary = stringResource(
                R.string.settings_sync_pair_reconfirm_body,
                pairedName,
                payload.from.ifBlank { "PC" },
            ),
            defaultWindowInsetsPadding = false,
            onDismissRequest = { pending = null },
        ) {
            Row(horizontalArrangement = Arrangement.SpaceBetween) {
                TextButton(
                    text = stringResource(R.string.button_cancel),
                    onClick = {
                        haptic.contextClick()
                        pending = null
                    },
                    modifier = Modifier.weight(1f),
                )
                TextButton(
                    text = stringResource(R.string.settings_sync_pair_reconfirm_ok),
                    onClick = {
                        haptic.confirm()
                        applyPairing(payload)
                    },
                    modifier = Modifier.weight(1f),
                    colors = ButtonDefaults.textButtonColorsPrimary(),
                )
            }
        }
    }

    // 取消配对那一问 (2026-11-22): 说清断开什么、不删什么; 确认之后才写并重启 host
    if (unpairing) {
        OverlayDialog(
            show = true,
            title = stringResource(R.string.settings_sync_unpair_confirm_title),
            summary = stringResource(R.string.settings_sync_unpair_confirm_body, pairedName),
            defaultWindowInsetsPadding = false,
            onDismissRequest = { unpairing = false },
        ) {
            Row(horizontalArrangement = Arrangement.SpaceBetween) {
                TextButton(
                    text = stringResource(R.string.button_cancel),
                    onClick = {
                        haptic.contextClick()
                        unpairing = false
                    },
                    modifier = Modifier.weight(1f),
                )
                TextButton(
                    text = stringResource(R.string.settings_sync_unpair_ok),
                    onClick = {
                        haptic.confirm()
                        val problem = SyncSetting.unpair(context)
                        unpairing = false
                        if (problem == null) {
                            restartAsk = unpairDone
                        } else {
                            notice = problem
                        }
                    },
                    modifier = Modifier.weight(1f),
                    colors = ButtonDefaults.textButtonColorsPrimary(),
                )
            }
        }
    }

    if (showRaw) {
        OverlayDialog(
            show = true,
            title = stringResource(R.string.settings_sync_show),
            summary = stringResource(R.string.settings_sync_show_dialog),
            defaultWindowInsetsPadding = false,
            onDismissRequest = { showRaw = false },
        ) {
            Column(modifier = Modifier.heightIn(max = 360.dp).verticalScroll(rememberScrollState())) {
                Text(text = SyncSetting.pretty(context), style = MiuixTheme.textStyles.footnote1)
            }
            Spacer(modifier = Modifier.height(16.dp))
            Row(horizontalArrangement = Arrangement.SpaceBetween) {
                TextButton(
                    text = stringResource(R.string.settings_sync_close),
                    onClick = {
                        haptic.confirm()
                        showRaw = false
                    },
                    modifier = Modifier.weight(1f),
                    colors = ButtonDefaults.textButtonColorsPrimary(),
                )
            }
        }
    }

    // 「现在重启 dsh 吗」(2026-11-22): 上面四个写入点 (配对 / 总开关开 / 总开关关 / 取消配对)
    // 写完都落到这一扇窗 —— 终端是 dsh 插件, 挂载时读配置, 不重启就什么都不变
    restartAsk?.let { said ->
        RestartHostDialog(
            title = said,
            onDismissRequest = { restartAsk = null },
            onRestart = {
                restartAsk = null
                DshHost.restart(context)
            },
        )
    }
}

@Composable
private fun LinuxItems() {
    val haptic = LocalHapticFeedback.current
    val state = LinuxSetting.state
    // 只在这个进程里读过一次的状态: 每次进这一页读一次, 装/删完由 LinuxSetting 自己再读
    LaunchedEffect(Unit) { LinuxSetting.refresh() }
    var asking by remember { mutableStateOf(false) }

    Column(modifier = Modifier.fillMaxWidth().padding(UiSpacing.Large)) {
        Text(text = linuxStateSentence(state))
        state?.let { current ->
            if (current.installed && current.sizeKb != null) {
                Text(
                    text = stringResource(
                        R.string.settings_linux_size,
                        bytes(current.sizeKb * 1024),
                    ),
                    modifier = Modifier.padding(top = UiSpacing.Small),
                )
            }
            Text(
                text = if (current.channelConnected) {
                    stringResource(R.string.settings_linux_running, current.running)
                } else {
                    stringResource(R.string.settings_linux_no_channel, current.error.orEmpty())
                },
                modifier = Modifier.padding(top = UiSpacing.Small),
                color = colorScheme.onSurfaceVariantActions,
            )
        }
    }

    // 诚实那一条: 三个"弱"写在界面上, 免得"沙盒"这两个字给人一个它兑现不了的承诺
    PlaceholderItems(stringResource(R.string.settings_linux_note))

    ArrowPreference(
        title = stringResource(if (state?.installed == true) R.string.settings_linux_reinstall else R.string.settings_linux_install),
        summary = stringResource(R.string.settings_linux_install_summary),
        onClick = {
            // 通道不在线也放进 [LinuxSetting.install]: 那边会先试着接一次, 接不上才如实拒 ——
            // 在这里静默 return 的话, 通道掉着时这颗按钮点了没反应, 用户不知道发生了什么
            if (LinuxSetting.working) return@ArrowPreference
            haptic.contextClick()
            LinuxSetting.install()
        },
    )
    if (state?.installed == true) {
        ArrowPreference(
            title = stringResource(R.string.settings_linux_remove),
            summary = stringResource(R.string.settings_linux_remove_summary),
            onClick = {
                if (LinuxSetting.working) return@ArrowPreference
                haptic.contextClick()
                asking = true
            },
        )
    }
    LinuxSetting.message?.let { said -> PlaceholderItems(said) }

    if (asking) {
        LinuxRemoveDialog(
            onDismiss = { asking = false },
            onDelete = {
                asking = false
                LinuxSetting.remove()
            },
        )
    }
}

/** 状态那一行的一句话 */
@Composable
private fun linuxStateSentence(state: LwLinux.State?): String = when {
    state == null -> stringResource(R.string.settings_linux_reading)
    !state.installed -> stringResource(R.string.settings_linux_absent)
    state.version.isNullOrBlank() -> stringResource(R.string.settings_linux_installed_unknown)
    else -> stringResource(R.string.settings_linux_installed, state.version)
}

/**
 * 删掉整个沙盒之前那一问
 *
 * 与删技能那一问是同一件事的另一个名字: 这里没有回收站, 而"再装回来"能拿回来的只有随包那一份
 * —— 沙盒里自己 `apk add` 装的全都没了
 */
@Composable
private fun LinuxRemoveDialog(
    onDismiss: () -> Unit,
    onDelete: () -> Unit,
) {
    val haptic = LocalHapticFeedback.current
    OverlayDialog(
        show = true,
        title = stringResource(R.string.settings_linux_remove_dialog_title),
        summary = stringResource(R.string.settings_linux_remove_dialog_summary),
        defaultWindowInsetsPadding = false,
        onDismissRequest = onDismiss,
    ) {
        TextButton(
            text = stringResource(R.string.settings_linux_remove_dialog_ok),
            onClick = {
                haptic.confirm()
                onDelete()
            },
            modifier = Modifier.fillMaxWidth(),
        )
        TextButton(
            text = stringResource(R.string.button_cancel),
            onClick = {
                haptic.contextClick()
                onDismiss()
            },
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

/**
 * 「快捷指令」那一段 (2.5.0 批次 7)
 *
 * 列表与 `lw_quick op=list` 读的是同一份 ([LwQuick.entries]), 所以"界面上看得见而模型读不到"这种
 * 分裂不会发生
 *
 * **点一下做的事不是在这里执行那条工作流**, 而是把它投进会话: 投递走语音那条老路 ([VoiceInbox] 的
 * `quick` 来源), 于是"当前会话没有就新建 / 10 分钟内接同一场 / 正在跑就插进当前轮"三条语义自动成立,
 * 而"主人说的是什么"这句话也原封不动地出现在会话里
 *
 * **新建不弹表单**: 只要一行"这条快捷指令要做什么", 正文交给模型写 (工作流这件事它写得比界面里拼
 * 字符串稳), 它用 `lw_quick op=write` 落盘, 再回到这一页时列表里就有了
 *
 * 删除在这页上做 (模型侧没有 delete): 点一条先问"运行还是删除", 那一个对话框本身就是那道确认
 */
@Composable
private fun QuickItems() {
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    var revision by remember { mutableIntStateOf(0) }
    var creating by rememberSaveable { mutableStateOf(false) }
    var acting by remember { mutableStateOf<String?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    // 新建与删除都发生在这一页上, 所以列表读一次就够; 变一次重读一次
    val entries = remember(revision) { LwQuick.entries(context) }

    if (entries.isEmpty()) {
        PlaceholderItems(
            stringResource(R.string.dot_no_quick),
        )
    } else {
        entries.forEach { entry ->
            ArrowPreference(
                title = entry.name,
                summary = entry.summary.ifEmpty { stringResource(R.string.settings_quick_no_summary) },
                onClick = {
                    haptic.contextClick()
                    acting = entry.name
                },
            )
        }
    }
    ArrowPreference(
        title = stringResource(R.string.settings_quick_new),
        summary = stringResource(R.string.settings_quick_new_summary),
        onClick = {
            haptic.contextClick()
            creating = true
        },
    )
    message?.let { PlaceholderItems(it) }

    acting?.let { name ->
        QuickActionDialog(
            name = name,
            onDismiss = { acting = null },
            onRun = {
                acting = null
                message = sendQuickCommand(context, context.getString(R.string.settings_quick_run_sentence, name))
            },
            onDelete = {
                acting = null
                message = deleteQuickCommand(context, name)
                revision += 1
            },
        )
    }

    if (creating) {
        QuickCreateDialog(
            onDismiss = { creating = false },
            onCreate = { said ->
                creating = false
                message = sendQuickCommand(
                    context,
                    context.getString(R.string.settings_quick_create_prompt, said),
                )
            },
        )
    }
}

/**
 * 「插件」那一段 (2.5.1 批次 9 的 P0 / P1)
 *
 * 这一页是**生态的入口**, 也是"能力勾了才给"那句话唯一能答应的地方: 装进来的包默认什么都拿不到,
 * 敏感档默认不勾。列表与 `lw_plugin op=list` 读的是同一份 ([PluginManager.entries]), 所以"界面上
 * 看得见而模型读不到"这种事不会发生
 *
 * 三条与别处不同的口径:
 *
 * - **装一份包不等于启用它**: 装完还要勾能力再点启用, 而启用的那一步才真去绑伴侣的 Service
 * - **卸载要问那一句**: 它自己那份数据删不删, 两个按钮各是一个答案 (协议第 7 节)
 * - **未签名的包只在开发者模式里进得来**: 那一个开关开着时, 上面常驻一句红字提示
 */
@Composable
private fun PluginItems() {
    val context = LocalContext.current
    val navigator = LocalRootNavigator.current
    val haptic = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    var revision by remember { mutableIntStateOf(0) }
    var developer by remember { mutableStateOf(LwPlugin.developerMode(context)) }
    var acting by remember { mutableStateOf<String?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    // 从链接装那一档: 粘贴框开着没有 / 正在下
    var linking by remember { mutableStateOf(false) }
    var downloading by remember { mutableStateOf(false) }
    // 浏览插件仓库那一档 (2026-10-16): 官方索引的搜索/安装弹窗开着没有
    var browsing by remember { mutableStateOf(false) }
    // 一次确认那一档 (2026-10-11): 包声明了能力就先摆出来问一次, 答完才装 —— 这是"输入地址,
    // 装完即可用"里唯一的一次问答 (零能力插件连这一次都没有)
    var confirming by remember { mutableStateOf<PendingInstall?>(null) }
    var confirmingBusy by remember { mutableStateOf(false) }
    // 桌面组件那两个槽 (方案 3.1): 点一行打开"挂哪一只 / 空着 / 放到桌面"
    var slotDialog by remember { mutableStateOf<String?>(null) }
    // 浮标外观 (协议 10.1): 挑一个主题插件, 或者换回内置画法
    var themeDialog by remember { mutableStateOf(false) }
    // 条目要读磁盘 (清单 / 授权 / 宿主状态): 放到 IO 线程读, 插件多了也不卡首帧 (2026-12-07)
    var loaded by remember { mutableStateOf(false) }
    var pluginEntries by remember { mutableStateOf<List<PluginManager.Entry>>(emptyList()) }
    LaunchedEffect(revision, PluginUi.revision) {
        pluginEntries = withContext(Dispatchers.IO) { PluginManager.entries(context) }
        loaded = true
    }
    val entries = pluginEntries

    // 从别处回来 (例如去特权通道那边重连) 就重读一次: 上一次的徽标可能已经过期 (2026-12-07)
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) revision += 1
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) {
            scope.launch {
                val started = withContext(Dispatchers.IO) { startPickedInstall(context, uri) }
                when (started) {
                    is StartedInstall.Done -> message = started.text
                    is StartedInstall.Ask -> confirming = started.pending
                }
                revision += 1
            }
        }
    }

    if (!loaded) {
        // 读磁盘那一下还没回来: 先什么都不摆, 免得闪一句 "还没有装任何插件" (2026-12-07)
    } else if (entries.isEmpty()) {
        // 空态拆两句 (2026-12-06): 一句说"没有", 一句说"从哪来" —— 原来一句太长, 半行折断看不出重点
        PlaceholderItems(stringResource(R.string.settings_plugin_empty))

    } else {
        val states = entries.map { pluginStateOf(it) }
        // 段顶先给一行汇总: 四种状态各有几个 —— 列表长了也能一眼看出"有几个在岗"
        PluginTally(states)
        entries.forEachIndexed { index, entry ->
            ArrowPreference(
                title = listOf(entry.name, entry.version).filter { it.isNotBlank() }.joinToString(" "),
                summary = pluginSummary(context, entry),
                endActions = { PluginBadge(states[index]) },
                onClick = {
                    haptic.contextClick()
                    navigator.push(Screen.PluginDetail(entry.id))
                },
            )
        }
    }

    // 桌面那几个槽里**由插件填内容**的那两个 (方案 3.1): 一个槽一行 —— 它现在挂着谁, 点开可以换 /
    // 清空 / 直接放到桌面。同槽互斥那一件事在这里看得见: 换一只只重画, 另一只仍然留在上面那份列表里
    //
    // 对话槽不在这里 (2.7.8 批次 6): 它不由插件填内容, 于是"挂哪一只"对它没有意义 —— 它那一行在
    // 「浮标」段末尾 (见 [BallItems])
    PlaceholderItems(
        stringResource(R.string.settings_widget_section) + " · " + stringResource(R.string.settings_widget_section_summary),
    )
    WidgetSlot.PLUGIN_FILLED.forEach { slot ->
        val holder = remember(revision, PluginUi.revision) { WidgetSlots.holder(context, slot) }
        val holderName = holder?.let { id ->
            entries.firstOrNull { it.id == id }?.name ?: id
        }
        ArrowPreference(
            title = WidgetPin.slotLabel(context, slot),
            summary = holderName ?: stringResource(R.string.settings_widget_vacant_choice),
            onClick = {
                haptic.contextClick()
                slotDialog = slot
            },
        )
    }

    // 浮标外观那一条 (协议 10.1 / 方案 3.2): 多个主题插件可以同时装着, 同一时刻只生效一个
    val themeId = remember(revision, PluginUi.revision) { BallTheme.currentId(context) }
    val themeName = themeId.takeIf { it.isNotBlank() }?.let { id ->
        entries.firstOrNull { it.id == id }?.name ?: id
    } ?: stringResource(R.string.settings_theme_builtin)
    ArrowPreference(
        title = stringResource(R.string.settings_theme_row),
        summary = themeName,
        onClick = {
            haptic.contextClick()
            themeDialog = true
        },
    )

    ArrowPreference(
        title = stringResource(R.string.settings_plugin_install),
        summary = stringResource(R.string.settings_plugin_install_summary),
        onClick = {
            haptic.contextClick()
            // 不写死 mime: `.lwp` 就是一个 zip, 而各家文件管理给的 type 并不统一
            picker.launch(arrayOf("*/*"))
        },
    )
    // 协议第 13 节那条"从 URL 安装": 粘一个 https 链接进来, 验与装与本地那份走同一条链
    ArrowPreference(
        title = stringResource(R.string.settings_plugin_link),
        summary = stringResource(R.string.settings_plugin_link_summary),
        onClick = {
            haptic.contextClick()
            linking = true
        },
    )
    // 官方索引那一档 (2026-10-16): 读索引、在里头搜、点一下下下来装 —— 装走的是同一条链, 索引只多
    // 做"装之前核整包 sha256 与大小"这一件
    ArrowPreference(
        title = stringResource(R.string.settings_plugin_browse),
        summary = stringResource(R.string.settings_plugin_browse_summary),
        onClick = {
            haptic.contextClick()
            browsing = true
        },
    )
    DotFold(stringResource(R.string.dot_advanced_plugin), if (developer) stringResource(R.string.dot_unsigned_on) else null) {
        SwitchPreference(
            title = stringResource(R.string.settings_plugin_developer),
            summary = stringResource(R.string.settings_plugin_developer_summary),
            checked = developer,
            onCheckedChange = { on ->
                developer = on
                LwPlugin.setDeveloperMode(context, on)
                revision += 1
            },
        )
    }
    message?.let { PlaceholderItems(it) }
    PlaceholderItems(stringResource(R.string.settings_plugin_note))

    if (linking) {
        PluginLinkDialog(
            busy = downloading,
            title = stringResource(R.string.settings_plugin_link_title),
            summary = stringResource(R.string.settings_plugin_link_dialog_summary),
            hint = stringResource(R.string.settings_plugin_link_hint),
            action = stringResource(R.string.settings_plugin_link_install),
            busyText = stringResource(R.string.settings_plugin_link_busy),
            onDismiss = { if (!downloading) linking = false },
            onInstall = { url ->
                downloading = true
                scope.launch {
                    // 下与验都在 IO 上做: 一份几十 KB 的包也要过一次网, 而这一句可能等好几秒
                    val started = withContext(Dispatchers.IO) { startLinkedInstall(context, url) }
                    downloading = false
                    linking = false
                    when (started) {
                        is StartedInstall.Done -> message = started.text
                        is StartedInstall.Ask -> confirming = started.pending
                    }
                    revision += 1
                }
            },
        )
    }

    if (browsing) {
        PluginIndexDialog(
            installed = entries,
            onDismiss = { browsing = false },
            onMessage = { said ->
                message = said
                revision += 1
            },
            onAsk = { pending ->
                confirming = pending
                browsing = false
            },
        )
    }

    // 装之前那一问 (2026-10-11): 只有这个包声明了能力才走到这里, 零能力插件一路直通
    confirming?.let { asking ->        PluginCapabilityDialog(
            manifest = asking.manifest,
            busy = confirmingBusy,
            onDismiss = {
                if (!confirmingBusy) {
                    asking.file.delete()
                    confirming = null
                }
            },
            onConfirm = { chosen ->
                confirmingBusy = true
                scope.launch {
                    val said = withContext(Dispatchers.IO) {
                        finishInstall(context, asking.file, chosen, allowSystemInstaller = true)
                    }
                    confirmingBusy = false
                    confirming = null
                    message = said
                    revision += 1
                }
            },
        )
    }


    slotDialog?.let { slot ->
        WidgetSlotDialog(
            slot = slot,
            revision = revision,
            onDismiss = { slotDialog = null },
            onChanged = { said ->
                message = said
                revision += 1
            },
        )
    }

    if (themeDialog) {
        BallThemeDialog(
            revision = revision,
            onDismiss = { themeDialog = false },
            onChanged = { said ->
                message = said
                revision += 1
            },
        )
    }
}

/** 插件那一行的四种状态 (2026-12-06 F17): 与 [pluginSummary] 分开, 状态交给行尾那枚徽标 */
private enum class PluginState { BROKEN, UNLINKED, ENABLED, STOPPED }

private fun pluginStateOf(entry: PluginManager.Entry): PluginState = when {
    entry.problem != null -> PluginState.BROKEN
    entry.enabled && entry.hostProblem == null -> PluginState.ENABLED
    entry.enabled -> PluginState.UNLINKED
    else -> PluginState.STOPPED
}

/**
 * 行尾那枚徽标: **形状符号 + 短词**, 颜色只是辅助 (绿色弱也分得清) ——
 * ⚠ 需修复 / ◑ 没接通 / ● 在岗 / ○ 停着。为什么不用色块区分: 主人是绿色弱, 绿黄难分
 */
@Composable
private fun PluginBadge(state: PluginState) {
    val text = when (state) {
        PluginState.BROKEN -> "⚠ " + stringResource(R.string.settings_plugin_state_broken)
        PluginState.UNLINKED -> "◑ " + stringResource(R.string.settings_plugin_badge_unlinked)
        PluginState.ENABLED -> "● " + stringResource(R.string.settings_plugin_state_enabled)
        PluginState.STOPPED -> "○ " + stringResource(R.string.settings_plugin_state_stopped)
    }
    val fill = when (state) {
        PluginState.BROKEN,
        PluginState.UNLINKED,
        -> colorScheme.error.copy(alpha = 0.16f)

        PluginState.ENABLED -> colorScheme.primary.copy(alpha = 0.16f)
        PluginState.STOPPED -> colorScheme.onSurfaceVariantSummary.copy(alpha = 0.14f)
    }
    val ink = when (state) {
        PluginState.BROKEN,
        PluginState.UNLINKED,
        -> colorScheme.error

        PluginState.ENABLED -> colorScheme.primary
        PluginState.STOPPED -> colorScheme.onSurfaceVariantSummary
    }
    // 形状符号只是给人看的形状: 朗读只念短词, 不念那个符号 (2026-12-07)
    val spoken = text.drop(2)
    Text(
        text = text,
        style = MiuixTheme.textStyles.footnote1,
        color = ink,
        maxLines = 1,
        softWrap = false,
        modifier = Modifier
            .background(fill, RoundedCornerShape(8.dp))
            .padding(horizontal = 8.dp, vertical = 2.dp)
            .clearAndSetSemantics { contentDescription = spoken },
    )
}

/** 段顶那一行: 四种状态各有几个 (只在有插件时出现) */
@Composable
private fun PluginTally(states: List<PluginState>) {
    Text(
        text = stringResource(
            R.string.settings_plugin_tally,
            states.count { it == PluginState.ENABLED },
            states.count { it == PluginState.UNLINKED },
            states.count { it == PluginState.STOPPED },
            states.count { it == PluginState.BROKEN },
        ),
        style = MiuixTheme.textStyles.footnote1,
        color = colorScheme.onSurfaceVariantActions,
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = UiSpacing.Large, vertical = UiSpacing.Small),
    )
}

/** 一行里除状态之外的读数: 谁发的 · 授权几条 (状态已经在行尾那枚徽标上) */
private fun pluginSummary(context: Context, entry: PluginManager.Entry): String {
    val trust = when (entry.trust) {
        PluginManager.Trust.OFFICIAL -> context.getString(R.string.settings_plugin_trust_official)
        PluginManager.Trust.SIGNED -> context.getString(R.string.settings_plugin_trust_signed)
        PluginManager.Trust.NEW_PUBLISHER -> context.getString(R.string.settings_plugin_trust_new)
        PluginManager.Trust.UNSIGNED -> context.getString(R.string.settings_plugin_trust_unsigned)
    }
    val publisher = entry.manifest?.publisherName?.takeIf { it.isNotBlank() } ?: trust
    val declared = entry.manifest?.declared?.size ?: 0
    return context.getString(R.string.settings_plugin_summary_line, publisher, entry.granted.size, declared)
}

/** 一份正要装的包: 已经下到 (或拷到) 本地, 还没落地 */
private class PendingInstall(val file: java.io.File, val manifest: PluginManifest)

/** 「开始装」的结果: 要么装完了, 要么得先把该给的能力摆出来问一次 */
private sealed interface StartedInstall {
    data class Done(val text: String) : StartedInstall
    data class Ask(val pending: PendingInstall) : StartedInstall
}

/**
 * 装之前那半段: 先看一眼这份包声明了什么
 *
 * 声明了能力 → 交给 [StartedInstall.Ask], 由界面摆出来问一次 (协议第 5 节那句"普通档安装时列出,
 * 一次确认"); 一条都不要 (鲸鱼娘那一档) → 没有要问的, 一口气做完
 */
private fun startInstall(context: Context, file: java.io.File): StartedInstall {
    val manifest = try {
        PluginInstaller.preview(context, file)
    } catch (error: Throwable) {
        file.delete()
        return StartedInstall.Done("装不上: ${error.message ?: error.javaClass.simpleName}")
    }
    if (manifest.declared.isNotEmpty()) return StartedInstall.Ask(PendingInstall(file, manifest))
    return StartedInstall.Done(finishInstall(context, file, emptySet(), allowSystemInstaller = true))
}

/** 系统选择器给的是一个 uri, 而这一条链要的是文件: 先拷进 cache 再走同一条 */
private fun startPickedInstall(context: Context, uri: Uri): StartedInstall {
    val picked = java.io.File(context.cacheDir, "picked-plugin-${System.currentTimeMillis()}")
    return try {
        context.contentResolver.openInputStream(uri)?.use { input ->
            picked.outputStream().use { output -> input.copyTo(output) }
        } ?: return StartedInstall.Done("读不到你选的那一份")
        startInstall(context, picked)
    } catch (error: Throwable) {
        picked.delete()
        StartedInstall.Done("装不上: ${error.message ?: error.javaClass.simpleName}")
    }
}

/**
 * 从链接装一份 (协议第 13 节): 下到 cache → 走同一条链
 *
 * "只许 https / 不许跳到 http / 大小上限 / 是不是一份 zip" 这几条都是 [PluginDownload] 那一侧说的,
 * 这里只把它的那句错话原样交出去
 */
private fun startLinkedInstall(context: Context, url: String): StartedInstall = try {
    startInstall(context, PluginDownload.fetch(context, url))
} catch (error: Throwable) {
    StartedInstall.Done("装不上: ${error.message ?: error.javaClass.simpleName}")
}

/**
 * 从索引装一份 (2026-10-16): 比「从链接装入」多两道它才有资格做的闸, 其余同一条链
 *
 * - **装之前核整包**: 下下来的字节算 sha256, 与索引里那一个对上、大小也对上才往下走 —— 这是"索引被
 *   替换成同名不同发布者的包"那一洞的封条 (协议第 14 节第 3 条)
 * - **核发布者指纹**: 预览那份清单算出来的指纹要与索引里说的一致 (发布者换钥匙 = 换了一个人)
 * - 之后再走 [startInstall]: 能力问答 / 伴侣 APK / 桌面槽 / 启用, 一个字都不省
 */
private fun startIndexInstall(context: Context, entry: PluginIndex.Entry): StartedInstall {
    val file = try {
        // 主址 + 镜像逐条试 (2026-10-15): 主址 cdn.jsdelivr.net 在有些网络里连不上, 而能通的
        // 那几条都在索引的 mirrors 里 —— 只试主址就是"点安装装不上"
        PluginDownload.fetchAny(context, entry.packageUrls())
    } catch (error: Throwable) {
        return StartedInstall.Done("装不上: ${error.message ?: error.javaClass.simpleName}")
    }
    val digest = PluginIndex.digestOf(file)
    if (entry.sha256.isNotBlank() && digest != entry.sha256) {
        file.delete()
        return StartedInstall.Done("装不上: 这份包与索引对不上 (整包摘要 ${digest ?: "算不出来"} ≠ 索引里那一个)")
    }
    if (entry.size > 0 && file.length() != entry.size) {
        file.delete()
        return StartedInstall.Done("装不上: 这份包 ${file.length()} 字节, 索引里说的是 ${entry.size}")
    }
    val manifest = try {
        PluginInstaller.preview(context, file)
    } catch (error: Throwable) {
        file.delete()
        return StartedInstall.Done("装不上: ${error.message ?: error.javaClass.simpleName}")
    }
    if (manifest.signed && entry.publisher.fingerprint.isNotBlank()) {
        val seen = PluginSignature.fingerprint(manifest.publisherKey)
        if (seen != entry.publisher.fingerprint) {
            file.delete()
            return StartedInstall.Done(
                "装不上: 这份包的发布者指纹 (${seen.take(20)}…) 与索引里说的 " +
                    "(${entry.publisher.fingerprint.take(20)}…) 不是同一把钥匙",
            )
        }
    }
    return startInstall(context, file)
}

/**
 * 装的后半段: 落地 → 按勾选授权 → 把伴侣那一半也装上 → 启用
 *
 * "输入地址, 装完即可用"就是这一串。唯一一处不自动启用的是**伴侣交到了系统安装器手里**那一支 ——
 * 人还在安装器那一页, 什么时候回来不由我们定, 启了也白启
 */
private fun finishInstall(
    context: Context,
    file: java.io.File,
    chosen: Set<String>,
    allowSystemInstaller: Boolean,
): String {
    val outcome = try {
        LwPlugin.installPackage(context, file)
    } catch (error: Throwable) {
        return "装不上: ${error.message ?: error.javaClass.simpleName}"
    } finally {
        file.delete()
    }
    chosen.forEach { capability -> runCatching { PluginManager.grant(context, outcome.id, capability, true) } }
    val granted = PluginManager.granted(context, outcome.id)
    // 自动启用那一条 (方案第 4 节): 能力为空, 或者声明的每一条都已经勾上了 —— 才自动启用;
    // 敏感档留着没勾的那一种不自动启用, 让主人自己勾完再点
    val ready = outcome.declared.all { it in granted }
    return buildString {
        append(LwPlugin.describe(outcome))
        val companion = PluginCompanion.ensure(
            context,
            outcome.entryPackage,
            outcome.entryApk,
            allowSystemInstaller = allowSystemInstaller,
        )
        if (companion.text.isNotBlank()) append("。").append(companion.text)
        // 桌面那一格 (方案 3.1): 它声明了 widget、而那个槽正好空着, 就顺手挂上, 再问一句"要放到桌面吗"
        outcome.widgetSlot?.let { slot ->
            when (WidgetSlots.holder(context, slot)) {
                null -> {
                    WidgetSlots.assign(context, slot, outcome.id)
                    WidgetHost.refresh(context, slot)
                    append("。它已经挂到「").append(WidgetPin.slotLabel(context, slot)).append("」—— ")
                    append(WidgetPin.request(context, slot))
                }
                outcome.id -> Unit
                else -> {
                    append("。它声明的是「").append(WidgetPin.slotLabel(context, slot))
                    append("」, 而那个槽现在挂着别的插件 —— 要换成它就去插件列表里点那两行「桌面组件」")
                }
            }
        }
        when {
            companion.waitingForUser -> append("。装完回到这一页点一下这个插件的「启用」")
            !ready -> append("。它还有能力没勾上, 所以先不自动启用 —— 进它的详情勾上再点「启用」")
            else -> append("。").append(PluginManager.enable(context, outcome.id))
        }
    }
}

/**
 * 装之前那一问 (2026-10-11): 这个包要哪几条能力
 *
 * 普通档默认勾上、敏感档默认不勾 (协议第 5 节)。**只有声明了能力才走到这里** —— 零能力插件装完
 * 即可用, 连这一次问答都没有
 *
 * 正文与插件详情那一个同一条规矩: 自己封一个屏高六成的上限并挂 `verticalScroll`。Miuix 的
 * `OverlayDialog` 自己不滚也没有 `maxHeight`, 22 条能力全列出来会顶穿一屏, 底下那颗按钮就点不到
 */
@Composable
private fun PluginCapabilityDialog(
    manifest: PluginManifest,
    busy: Boolean,
    onDismiss: () -> Unit,
    onConfirm: (Set<String>) -> Unit,
) {
    val haptic = LocalHapticFeedback.current
    val chosen = remember(manifest.id) {
        mutableStateMapOf<String, Boolean>().apply {
            manifest.declared.forEach { capability -> put(capability, !PluginCapabilities.isDangerous(capability)) }
        }
    }
    OverlayDialog(
        show = true,
        title = manifest.name,
        summary = stringResource(R.string.settings_plugin_capabilities_summary),
        defaultWindowInsetsPadding = false,
        onDismissRequest = { if (!busy) onDismiss() },
    ) {
        val screenHeight = LocalConfiguration.current.screenHeightDp
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(max = (screenHeight * 0.6f).dp)
                .verticalScroll(rememberScrollState()),
        ) {
            manifest.declared.forEach { capability ->
                SwitchPreference(
                    title = (if (PluginCapabilities.isDangerous(capability)) "★ " else "") + capability,
                    summary = PluginCapabilities.summaryOf(capability) +
                        if (PluginCapabilities.isWired(capability)) {
                            ""
                        } else {
                            " · " + stringResource(R.string.settings_plugin_not_wired)
                        },
                    checked = chosen[capability] == true,
                    onCheckedChange = { on -> chosen[capability] = on },
                )
            }
        }
        TextButton(
            text = stringResource(
                if (busy) R.string.settings_plugin_capabilities_busy else R.string.settings_plugin_capabilities_action,
            ),
            onClick = {
                if (busy) return@TextButton
                haptic.confirm()
                onConfirm(manifest.declared.filter { chosen[it] == true }.toSet())
            },
            modifier = Modifier.fillMaxWidth(),
            colors = ButtonDefaults.textButtonColorsPrimary(),
        )
        TextButton(
            text = stringResource(R.string.button_cancel),
            onClick = {
                if (busy) return@TextButton
                haptic.contextClick()
                onDismiss()
            },
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

/**
 * 粘一个链接进来 (协议第 13 节那条路)
 *
 * 这一页只管把链接收下来: 真正的门槛在下下来之后那一整条链上 (签名 / 逐文件哈希 / 版本 / 前缀 /
 * 未知能力), 所以这里不替它预判什么
 */
@Composable
private fun PluginLinkDialog(
    busy: Boolean,
    title: String,
    summary: String,
    hint: String,
    action: String,
    busyText: String,
    onDismiss: () -> Unit,
    onInstall: (String) -> Unit,
) {
    val haptic = LocalHapticFeedback.current
    InputDialog(
        show = true,
        title = title,
        summary = summary,
        onDismissRequest = onDismiss,
    ) {
        var text by rememberSaveable { mutableStateOf("") }
        SuperTextField(
            modifier = Modifier.padding(bottom = 16.dp),
            value = text,
            onValueChange = { text = it },
            label = hint,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done, keyboardType = KeyboardType.Uri),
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
                text = if (busy) busyText else action,
                onClick = {
                    if (!busy && text.isNotBlank()) {
                        haptic.confirm()
                        onInstall(text.trim())
                    }
                },
                modifier = Modifier.weight(1f),
                colors = ButtonDefaults.textButtonColorsPrimary(),
            )
        }
    }
}

/**
 * 官方索引的搜索与安装 (2026-10-16): 读一份 `lw-plugin-index/1`, 在里头搜, 点一下下下来装
 *
 * - **平时只读缓存** ([PluginIndex.cached]), 只有那颗「刷新索引」才联网 —— 与技能目录那条路同一个
 *   分工, 设置页不该被一次慢网卡住
 * - 装之前核整包 sha256 与大小、核发布者指纹 (见 [startIndexInstall]), 其余走与「从链接装入」完全
 *   同一条链 (能力问答 / 伴侣 APK / 桌面槽 / 启用)
 * - 列表把三种"点了也不会装"的状态标在行上: 本机已装 / 需要 Luwi ≥ x / (敏感能力那条只标不拦, 装的
 *   时候那道问答会再问一次)
 */
@Composable
private fun PluginIndexDialog(
    installed: List<PluginManager.Entry>,
    onDismiss: () -> Unit,
    onMessage: (String) -> Unit,
    onAsk: (PendingInstall) -> Unit,
) {
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    var index by remember { mutableStateOf<PluginIndex.Index?>(null) }
    var loading by remember { mutableStateOf(true) }
    var refreshing by remember { mutableStateOf(false) }
    var installingId by remember { mutableStateOf<String?>(null) }
    // 选中哪一条 (2026-10-15 主人: "点击插件没有反应...改成选择某插件后「完成」按钮变成「安装」"):
    // 点行只做选中, 装不装由底部那颗按钮决定 —— 原来点行就直接开装, 而不可装的行只弹一句, 看着像坏了
    var selected by remember { mutableStateOf<PluginIndex.Entry?>(null) }
    var query by rememberSaveable { mutableStateOf("") }
    val luwi = remember { PluginIndex.luwiVersion(context) }

    // 进来先读缓存 (一次文件读, 不联网); 只有那颗「刷新」才出网
    LaunchedEffect(Unit) {
        index = withContext(Dispatchers.IO) { PluginIndex.cached(context) }
        loading = false
    }
    val refresh: () -> Unit = {
        if (!refreshing) {
            refreshing = true
            scope.launch {
                val said = withContext(Dispatchers.IO) { PluginIndex.refresh(context) }
                index = withContext(Dispatchers.IO) { PluginIndex.cached(context) }
                refreshing = false
                onMessage(said)
            }
        }
    }
    val install: (PluginIndex.Entry) -> Unit = { entry ->
        if (installingId == null) {
            haptic.confirm()
            installingId = entry.id
            scope.launch {
                val started = withContext(Dispatchers.IO) { startIndexInstall(context, entry) }
                installingId = null
                when (started) {
                    is StartedInstall.Done -> onMessage(started.text)
                    is StartedInstall.Ask -> onAsk(started.pending)
                }
            }
        }
    }
    InputDialog(
        show = true,
        title = stringResource(R.string.settings_plugin_browse),
        summary = stringResource(R.string.settings_plugin_browse_summary),
        onDismissRequest = onDismiss,
    ) {
        SuperTextField(
            modifier = Modifier.padding(bottom = 12.dp),
            value = query,
            onValueChange = { query = it },
            label = stringResource(R.string.settings_plugin_index_query),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
        )
        val screenHeight = LocalConfiguration.current.screenHeightDp
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(max = (screenHeight * 0.5f).dp)
                .verticalScroll(rememberScrollState()),
        ) {
            val candidates = remember(index, query) { index?.let { PluginIndex.search(it, query) } }
            when {
                loading -> PlaceholderItems(stringResource(R.string.settings_plugin_index_loading))
                index == null -> PlaceholderItems(stringResource(R.string.settings_plugin_index_empty))
                candidates.isNullOrEmpty() -> PlaceholderItems(stringResource(R.string.settings_plugin_index_none, query))
            }
            candidates.orEmpty().forEach { entry ->
                val have = installed.firstOrNull { it.id == entry.id }?.version.orEmpty()
                val sameOrNewer = have.isNotBlank() && PluginIndex.compareVersion(have, entry.version) >= 0
                val tooNew = entry.minLw.isNotBlank() && luwi.isNotBlank() &&
                    PluginIndex.compareVersion(luwi, entry.minLw) < 0
                // 这些行要在 composable 作用域里先拼好 (onClick 不是 composable, stringResource 进不去)
                val installedLine = stringResource(R.string.settings_plugin_index_installed, have)
                val minLwLine = stringResource(R.string.settings_plugin_index_minlw, entry.minLw, luwi)
                val meta = stringResource(
                    R.string.settings_plugin_index_meta,
                    entry.kind,
                    entry.publisher.name.ifBlank { "?" },
                    entry.requested.size + entry.dangerous.size,
                ) + if (entry.dangerous.isNotEmpty()) {
                    " · " + stringResource(R.string.settings_plugin_index_danger, entry.dangerous.size)
                } else {
                    ""
                }
                val summary = listOf(meta, entry.description, when {
                    sameOrNewer -> installedLine
                    tooNew -> minLwLine
                    else -> ""
                }).filter { it.isNotBlank() }.joinToString("\n")
                // 选中态: 前面打一个勾 (Miuix 那一层没有"选中"这个参数, 而勾是最省事又看得见的说法)
                val shown = if (selected?.id == entry.id) "\u2713 " else ""
                ArrowPreference(
                    title = shown + listOf(entry.name, entry.version)
                        .filter { it.isNotBlank() }.joinToString(" "),
                    summary = summary,
                    onClick = {
                        haptic.contextClick()
                        // 点一下只是选中; 再点同一条就取消 (2026-10-28 主人: 选中后再点一次要能取消),
                        // 于是底部按钮从「安装」回到「完成」。不能装的那两条当场把原因说出来
                        when {
                            sameOrNewer -> onMessage(installedLine)
                            tooNew -> onMessage(minLwLine)
                            else -> {
                                selected = if (selected?.id == entry.id) null else entry
                                onMessage("")
                            }
                        }
                    },
                )
            }
        }
        Row(horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.padding(top = 12.dp)) {
            TextButton(
                text = if (refreshing) {
                    stringResource(R.string.settings_plugin_index_refreshing)
                } else {
                    stringResource(R.string.settings_plugin_index_refresh)
                },
                onClick = refresh,
                modifier = Modifier.weight(1f),
            )
            Spacer(Modifier.width(20.dp))
            // 这一颗按选中项说话: 选了能装的 -> 「安装」, 否则 -> 「完成」(关掉)
            val picked = selected
            val busy = installingId != null
            val action = when {
                busy -> stringResource(R.string.settings_plugin_index_installing)
                picked != null -> stringResource(R.string.settings_plugin_index_install)
                else -> stringResource(R.string.settings_plugin_index_close)
            }
            TextButton(
                text = action,
                onClick = {
                    haptic.contextClick()
                    if (!busy) {
                        if (picked != null) install(picked) else onDismiss()
                    }
                },
                modifier = Modifier.weight(1f),
                colors = ButtonDefaults.textButtonColorsPrimary(),
            )
        }
    }
}

/**
 * 一条插件的详情: 能力逐条开关 + 启用停用 + 打开它的界面 + 卸载 (问那一句) + 最近的审计
 *
 * `revision` 传进来是为了"勾一条能力, 这一页上的读数立刻跟着变" —— 每一次改动都由外面把 revision
 * 加一, 于是这里读到的永远是最新那一份
 */
@Composable
private fun PluginDialog(
    id: String,
    revision: Int,
    onDismiss: () -> Unit,
    onChanged: (String) -> Unit,
) {
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    // 伴侣那一半 (协议第 8.1 节): 清单里带了地址就能在这一页直接补上, 不用再去找那条链接
    var companionSaid by remember { mutableStateOf<String?>(null) }
    var companionBusy by remember { mutableStateOf(false) }
    val entry = remember(revision) { PluginManager.entries(context).firstOrNull { it.id == id } }
    val audit = remember(revision) { PluginAudit.tail(context, id, 5) }

    if (entry == null) {
        onDismiss()
        return
    }

    OverlayDialog(
        show = true,
        title = entry.name,
        summary = entry.manifest?.let { "${it.id} · ${it.version}" } ?: entry.id,
        defaultWindowInsetsPadding = false,
        onDismissRequest = onDismiss,
    ) {
        // **正文要自己能滚, 而且得封一个上限** (2026-10-08 在设备上量到的那条毛病): 这一份内容会
        // 长过一屏 —— 22 条能力全勾上就是 22 行开关, 底下还压着审计与五个按钮 —— 而 Miuix 的
        // `OverlayDialog` 自己不滚、也没有 maxHeight 那个口子 (参数只有 maxWidth)。不封顶时它按
        // 内容量高度, 超出去的那一截被窗裁掉: 这台 1080x2400 的模拟器上「卸载 (连数据一起删)」与
        // 「卸载 (留下数据)」两个按钮就在屏幕外面, **点都点不到**, 而"卸载要问那一句"是这一段的
        // 验收判据。上限取屏高的六成, 剩下的留给标题、那一行摘要与对话框自己的上下边距
        val screenHeight = LocalConfiguration.current.screenHeightDp
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(max = (screenHeight * 0.6f).dp)
                .verticalScroll(rememberScrollState()),
        ) {
            if (entry.problem != null) {
                PlaceholderItems("${entry.problem}")
            }
            // 伴侣 APK 那一半 (协议第 8.1 节): 工具 / 桌面组件 / 它自己的界面都在那个包里, 而插件包
            // 只说"绑谁" —— 于是"启用着却接不上宿主"最常见的原因就是这一行说的那件事。
            // **清单里带了地址时这一页能直接把它补上** (协议第 4 节的 `entry.apk`): 老包没带地址,
            // 这一行还是只报状态, 去插件那一段粘一个链接
            val manifestHere = entry.manifest
            manifestHere?.entryPackage?.takeIf { it.isNotBlank() }?.let { companion ->
                val version = CompanionApk.installed(context, companion)
                PlaceholderItems(
                    companionSaid ?: if (version == null) {
                        context.getString(R.string.settings_plugin_companion_missing, companion)
                    } else {
                        context.getString(R.string.settings_plugin_companion_installed, companion, version)
                    },
                )
                val apkUrl = manifestHere.entryApk
                if (version == null && apkUrl.isNotBlank()) {
                    TextButton(
                        text = stringResource(
                            if (companionBusy) R.string.settings_plugin_companion_busy
                            else R.string.settings_plugin_companion_install,
                        ),
                        onClick = {
                            if (companionBusy) return@TextButton
                            haptic.confirm()
                            companionBusy = true
                            scope.launch {
                                val said = withContext(Dispatchers.IO) {
                                    val done = PluginCompanion.ensure(
                                        context,
                                        companion,
                                        apkUrl,
                                        allowSystemInstaller = true,
                                    )
                                    done.text.ifBlank {
                                        context.getString(
                                            R.string.settings_plugin_companion_installed,
                                            companion,
                                            CompanionApk.installed(context, companion).orEmpty(),
                                        )
                                    }
                                }
                                companionBusy = false
                                companionSaid = said
                                onChanged(said)
                            }
                        },
                        modifier = Modifier.fillMaxWidth(),
                        colors = ButtonDefaults.textButtonColorsPrimary(),
                    )
                }
            }
            entry.manifest?.let { manifest ->
                manifest.declared.forEach { declared ->
                    val wired = PluginCapabilities.isWired(declared)
                    val dangerous = PluginCapabilities.isDangerous(declared)
                    SwitchPreference(
                        title = (if (dangerous) "★ " else "") + declared,
                        summary = buildString {
                            append(PluginCapabilities.summaryOf(declared))
                            if (!wired) append(" · ").append(context.getString(R.string.settings_plugin_not_wired))
                        },
                        checked = declared in entry.granted,
                        onCheckedChange = { on ->
                            onChanged(PluginManager.grant(context, id, declared, on))
                        },
                    )
                }
            }

            // `inline` 域那两行 (方案 3.3): "它与 Luwi 同权限"与"它的作者在白名单里"**分两行写**,
            // 不合成一句 —— 第一行是告知, 第二行才是那条真正的闸
            manifestHere?.takeIf { it.kind == "inline" }?.let { manifest ->
                PlaceholderItems(context.getString(R.string.settings_plugin_inline_same_uid))
                val identity = if (manifest.signed) PluginSignature.fingerprint(manifest.publisherKey) else ""
                PlaceholderItems(
                    if (identity.isNotBlank() && PluginTrust.allowed(context, identity)) {
                        context.getString(R.string.settings_plugin_inline_whitelisted, identity)
                    } else {
                        "它的作者不在白名单里 —— 这一份是开发者模式下装进来的本地包"
                    },
                )
            }

            // 迁移那一条 (方案第 6 节): 它以前那个伴侣 APK 现在用不上了 —— 只说不做, 卸不卸由主人定
            PluginStore.leftover(context, id)?.let { old ->
                PlaceholderItems("它以前那个伴侣应用 $old 已经用不上了, 可以卸掉 (这一页不会自动动它)")
            }

            TextButton(
                text = stringResource(
                    if (entry.enabled) R.string.settings_plugin_disable else R.string.settings_plugin_enable,
                ),
                onClick = {
                    haptic.confirm()
                    // 绑宿主那一步是阻塞的 (绑 Service / 等 :plugin 进程回话), 而这里是主线程 ——
                    // 放 IO 上做, 不然 onServiceConnected 那个回调排不进来, 每一次都白等五秒
                    scope.launch {
                        val said = withContext(Dispatchers.IO) {
                            if (entry.enabled) {
                                PluginManager.disable(context, id)
                            } else {
                                PluginManager.enable(context, id)
                            }
                        }
                        onChanged(said)
                    }
                },
                modifier = Modifier.fillMaxWidth(),
                colors = ButtonDefaults.textButtonColorsPrimary(),
            )
            // 「打开它自带的界面」只对 companion 画 (方案 3.4: 只有伴侣是"另一个应用") ——
            // 以前它对每一档都画, art / inline 点下去只回一句"这一档没有自带的界面", 那是个空按钮
            if (manifestHere?.kind == "companion") {
                TextButton(
                    text = stringResource(R.string.settings_plugin_open),
                    onClick = {
                        haptic.confirm()
                        scope.launch {
                            onChanged(withContext(Dispatchers.IO) { PluginManager.open(context, id) })
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            PlaceholderItems(
                stringResource(R.string.settings_plugin_audit) + "\n" +
                    audit.joinToString("\n").ifBlank { stringResource(R.string.settings_plugin_audit_empty) },
            )
            TextButton(
                text = stringResource(R.string.settings_plugin_uninstall),
                onClick = {
                    haptic.confirm()
                    scope.launch {
                        onChanged(withContext(Dispatchers.IO) { PluginManager.uninstall(context, id) })
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            )
            TextButton(
                text = stringResource(R.string.button_cancel),
                onClick = {
                    haptic.contextClick()
                    onDismiss()
                },
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}

/**
 * 一个宿主槽的对话框 (方案 3.1): 挂哪一只插件 / 清空 / 直接把它放到桌面
 *
 * **同槽互斥**在这里看得见: 候选是"声明了这个槽的每一只插件", 而同一时刻只有一只在槽上 ——
 * 换一只只重画, 另一只仍然留在插件列表里, 这是设计不是缺陷
 */
@Composable
private fun WidgetSlotDialog(
    slot: String,
    revision: Int,
    onDismiss: () -> Unit,
    onChanged: (String) -> Unit,
) {
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    val entries = remember(revision) { PluginManager.entries(context) }
    val holder = remember(revision) { WidgetSlots.holder(context, slot) }
    // 候选 = 声明了这个槽的插件; 现在挂着的那一份无论如何都留着, 免得"挂着谁"与列表对不上
    val candidates = entries.filter { it.manifest?.widget?.slot == slot || it.id == holder }
    OverlayDialog(
        show = true,
        title = WidgetPin.slotLabel(context, slot),
        summary = stringResource(R.string.settings_widget_section_summary),
        defaultWindowInsetsPadding = false,
        onDismissRequest = onDismiss,
    ) {
        val screenHeight = LocalConfiguration.current.screenHeightDp
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(max = (screenHeight * 0.5f).dp)
                .verticalScroll(rememberScrollState()),
        ) {
            ArrowPreference(
                title = stringResource(R.string.settings_widget_vacant_choice),
                summary = if (holder == null) "现在就是空着" else "把这一格清空",
                onClick = {
                    haptic.contextClick()
                    val said = WidgetSlots.assign(context, slot, null)
                    WidgetHost.refresh(context, slot)
                    onChanged(said)
                },
            )
            if (candidates.isEmpty()) {
                PlaceholderItems("还没有插件声明这个槽 —— 装一只带 widget 的插件 (art 域最省事), 它就会出现在这一行")
            }
            candidates.forEach { entry ->
                val assigned = entry.id == holder
                ArrowPreference(
                    title = entry.name,
                    summary = buildList {
                        add(if (assigned) "现在挂着它" else "挂到这一格")
                        add(if (entry.enabled) "在岗" else "停着")
                    }.joinToString(" · "),
                    onClick = {
                        haptic.confirm()
                        val said = WidgetSlots.assign(context, slot, entry.id)
                        WidgetHost.refresh(context, slot)
                        onChanged(said)
                    },
                )
            }
        }
        TextButton(
            text = stringResource(R.string.settings_widget_pin),
            onClick = {
                haptic.confirm()
                onChanged(WidgetPin.request(context, slot))
            },
            modifier = Modifier.fillMaxWidth(),
            colors = ButtonDefaults.textButtonColorsPrimary(),
        )
        TextButton(
            text = stringResource(R.string.button_cancel),
            onClick = {
                haptic.contextClick()
                onDismiss()
            },
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

/**
 * 浮标外观那个对话框 (协议 10.1 / 方案 3.2)
 *
 * 候选 = 装着 `theme/ball.json` 的那几份插件。**多个可以同时装着, 同一时刻只生效一个**;
 * 读不到就回内置画法 —— 那一句写在摘要里, 因为它是这一档最容易让人误以为坏了的地方
 */
@Composable
private fun BallThemeDialog(
    revision: Int,
    onDismiss: () -> Unit,
    onChanged: (String) -> Unit,
) {
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    val current = remember(revision) { BallTheme.currentId(context) }
    // 候选那一份口径住在 [BallTheme.choices] 里 (2026-10-16 起球菜单那行「换个形象」与这里是同一份):
    // 第 0 位是内置画法, 它在下面有自己单独的一行, 所以这里丢掉它
    val candidates = remember(revision) { BallTheme.choices(context).drop(1) }
    OverlayDialog(
        show = true,
        title = stringResource(R.string.settings_theme_row),
        summary = stringResource(R.string.settings_theme_summary),
        defaultWindowInsetsPadding = false,
        onDismissRequest = onDismiss,
    ) {
        val screenHeight = LocalConfiguration.current.screenHeightDp
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(max = (screenHeight * 0.5f).dp)
                .verticalScroll(rememberScrollState()),
        ) {
            ArrowPreference(
                title = stringResource(R.string.settings_theme_builtin),
                summary = if (current.isBlank()) {
                    stringResource(R.string.settings_theme_now)
                } else {
                    stringResource(R.string.settings_theme_use)
                },
                onClick = {
                    haptic.contextClick()
                    BallTheme.choose(context, null)
                    onChanged("已经换回内置画法")
                },
            )
            if (candidates.isEmpty()) {
                PlaceholderItems(stringResource(R.string.settings_theme_empty))
            }
            candidates.forEach { entry ->
                ArrowPreference(
                    title = entry.name,
                    summary = if (entry.id == current) {
                        stringResource(R.string.settings_theme_now)
                    } else {
                        stringResource(R.string.settings_theme_use)
                    },
                    onClick = {
                        haptic.confirm()
                        BallTheme.choose(context, entry.id)
                        onChanged("已经把浮标外观换成「${entry.name}」")
                    },
                )
            }
        }
        TextButton(
            text = stringResource(R.string.button_cancel),
            onClick = {
                haptic.contextClick()
                onDismiss()
            },
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

/**
 * 把一句话投给会话
 *
 * 回的是**给人看的那一句**: 投出去了 (给了序号) 与没投出去 (磁盘满 / 目录建不出来) 是两件事, 这一页
 * 上要一眼看得出是哪一件
 */
private fun sendQuickCommand(context: Context, line: String): String {
    val seq = VoiceInbox.append(context, line, source = VoiceInbox.SOURCE_QUICK)
    return if (seq == null) {
        context.getString(R.string.settings_quick_send_failed)
    } else {
        context.getString(R.string.settings_quick_sent)
    }
}

/** 删掉一条 (名字是从这一页列出来的, 所以已经是规范化的那一个) */
private fun deleteQuickCommand(context: Context, name: String): String = try {
    val file = java.io.File(LwQuick.directory(context), "$name.md")
    if (file.delete()) {
        context.getString(R.string.settings_quick_deleted, name)
    } else {
        context.getString(R.string.settings_quick_delete_failed, name)
    }
} catch (problem: Throwable) {
    context.getString(R.string.settings_quick_delete_failed, name)
}

/** 点一条快捷指令之后那一问: 运行它, 还是把它删掉 */
@Composable
private fun QuickActionDialog(
    name: String,
    onDismiss: () -> Unit,
    onRun: () -> Unit,
    onDelete: () -> Unit,
) {
    val haptic = LocalHapticFeedback.current
    OverlayDialog(
        show = true,
        title = name,
        summary = stringResource(R.string.settings_quick_action_summary),
        defaultWindowInsetsPadding = false,
        onDismissRequest = onDismiss,
    ) {
        TextButton(
            text = stringResource(R.string.settings_quick_run),
            onClick = {
                haptic.confirm()
                onRun()
            },
            modifier = Modifier.fillMaxWidth(),
            colors = ButtonDefaults.textButtonColorsPrimary(),
        )
        TextButton(
            text = stringResource(R.string.settings_quick_delete),
            onClick = {
                haptic.confirm()
                onDelete()
            },
            modifier = Modifier.fillMaxWidth(),
        )
        TextButton(
            text = stringResource(R.string.button_cancel),
            onClick = {
                haptic.contextClick()
                onDismiss()
            },
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

/** 新建那一问: 只要一行"这条快捷指令要做什么" */
@Composable
private fun QuickCreateDialog(
    onDismiss: () -> Unit,
    onCreate: (String) -> Unit,
) {
    val haptic = LocalHapticFeedback.current
    InputDialog(
        show = true,
        title = stringResource(R.string.settings_quick_new_title),
        summary = stringResource(R.string.settings_quick_new_dialog_summary),
        onDismissRequest = onDismiss,
    ) {
        var text by rememberSaveable { mutableStateOf("") }
        SuperTextField(
            modifier = Modifier.padding(bottom = 16.dp),
            value = text,
            onValueChange = { text = it },
            label = stringResource(R.string.settings_quick_new_hint),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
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
                text = stringResource(R.string.settings_quick_create),
                onClick = {
                    // 空的一行什么都不做: 投出去也只是一句"请把这件事做成快捷指令:" —— 没有内容
                    if (text.isNotBlank()) {
                        haptic.confirm()
                        onCreate(text)
                    }
                },
                modifier = Modifier.weight(1f),
                colors = ButtonDefaults.textButtonColorsPrimary(),
            )
        }
    }
}

/** 十二个监测器的名字: 与 `AutomationRule.WATCH_KINDS` 一对一 (顺序就是那一份的顺序) */
private val AutomationMonitorTitles = linkedMapOf(
    "notice" to R.string.settings_automation_monitor_notice,
    "foreground" to R.string.settings_automation_monitor_foreground,
    "light" to R.string.settings_automation_monitor_light,
    "time" to R.string.settings_automation_monitor_time,
    "place" to R.string.settings_automation_monitor_place,
    "weather" to R.string.settings_automation_monitor_weather,
    "unlock" to R.string.settings_automation_monitor_unlock,
    "activity" to R.string.settings_automation_monitor_activity,
    "calendarSoon" to R.string.settings_automation_monitor_calendar,
    "battery" to R.string.settings_automation_monitor_battery,
    "noticeDigest" to R.string.settings_automation_monitor_notice_digest,
    "once" to R.string.settings_automation_monitor_once,
)

/** 排期读数里那个时刻: `MM-dd HH:mm`; 0 就是 `—` */
private fun scheduleStamp(at: Long): String =
    if (at <= 0L) "—" else SimpleDateFormat("MM-dd HH:mm", Locale.US).format(Date(at))

/** 排期读数里"到几点结束": 只给时分 */
private fun clockStamp(at: Long): String =
    if (at <= 0L) "—" else SimpleDateFormat("HH:mm", Locale.US).format(Date(at))

/**
 * 「探索」那一段 (2.7.8 批次 8; 2026-11-21 起只由判断层触发)
 *
 * 主人 2026-10-17 的口径是"定时由用户决定开始时间", 2026-11-21 改成"由判断层挑时机开": 于是这一段
 * **既没有手动入口, 也没有开关与时刻** —— 只剩她真正会用到的两格 (每场多少步 / 到锁屏时允不允许解)
 * 与下一场那张任务卡 (可手改)。卡不在这里改写; 每次收尾由宿主按 `nextTask` 覆盖 (见 [ExploreTask]),
 * 下一场开场前由宿主 `readExploreTask` 读回来当正文
 */
/**
 * 「日常」那一组的段首读数 (2026-11-07 晚, 主人: "活动里第一个选项被小字挡住了")
 *
 * 这一句原来住在 `Card` 里的第一行, 紧贴上面那个小标题 —— 小字与第一个开关的标题挤在一起,
 * 看着像被压住。现在它**挪到卡片外面**, 与 [SectionSmallTitle] 同一层、同一缩进, 卡片里
 * 第一行就是开关本身
 */
/**
 * 今天这一场 (2.8.2 T2): 几轮、聊天还是干活
 *
 * 账在宿主的 `lw/run.json` 里 (只读); 没有这一本 (2.8.1 及更早) 就不画这一行 —— 不是错,
 * 只是那一天之前还没有这个读数
 */
@Composable
private fun TodayRunLine() {
    val context = LocalContext.current
    val run = remember { RunState.read(context) }
    if (run == null || (run.session.isEmpty() && run.turns <= 0)) return
    val text = context.getString(
        R.string.settings_activity_run_today,
        run.turns,
        context.getString(
            if (run.acts) R.string.settings_activity_run_work else R.string.settings_activity_run_talk,
        ),
    )
    Text(
        text = text,
        color = colorScheme.onSurfaceVariantActions,
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = UiSpacing.Large, vertical = UiSpacing.Small),
    )
}

@Composable
private fun ExploreOverview() {
    val context = LocalContext.current
    val plan = remember { ExploreSchedule.plan(context) }
    val running = remember { ExploreTask.running(context) }
    val overview = buildString {
        // 2026-11-21: 探索不再按时间排闹钟, 改由判断层挑时机开 —— 不再有"下一次几点"
        append(context.getString(R.string.settings_explore_by_router))
        // 预算只按步数 (时间预算那一路已撤, 宿主内部 deadline 只是看门狗)
        append(" · ")
        append(context.getString(R.string.settings_explore_steps_summary, plan.steps))
        running?.let {
            append(" · ")
            append(context.getString(R.string.settings_explore_running, clockStamp(it.deadline)))
        }
    }
    // 检测项那一行 (2026-11-10, 方案 B): "偶尔没交"与"根本没在想"要能分开, 所以这一行说三件事 ——
    // 现在盯着几件 / 上一场交了几条 / 连着几场没交. 一场都还没收尾时不画 (没有"上一场"可说)
    val watched = remember { RouterChecks.count(context) }
    val checksLine = remember {
        ExploreStatus.read(context)
            ?.takeIf { it.lastFinishAt > 0L }
            ?.let { reading ->
                val first = context.getString(
                    R.string.settings_explore_checks,
                    watched,
                    reading.checksWritten ?: 0,
                    scheduleStamp(reading.lastFinishAt),
                )
                if (reading.checksStreak > 0) {
                    "$first · " + context.getString(
                        R.string.settings_explore_checks_streak,
                        reading.checksStreak,
                    )
                } else {
                    first
                }
            }
    }
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = UiSpacing.Large, vertical = UiSpacing.Small),
    ) {
        Text(text = overview, color = colorScheme.onSurfaceVariantActions)
        checksLine?.let {
            Text(text = it, color = colorScheme.onSurfaceVariantActions)
        }
    }
}

@Composable
// internal 而不是 private: 门户判断/探索面板那颗「设置」弹的窗里也要这两段 (2026-11-13),
// 而**同一份 composable 只许一处定义** —— 搬出去复制一份就是两个参数页
internal fun ExploreItems() {
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    var revision by remember { mutableIntStateOf(0) }
    var editingCard by rememberSaveable { mutableStateOf(false) }
    var editingSummary by rememberSaveable { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }

    val plan = remember(revision) { ExploreSchedule.plan(context) }
    val cardText = remember(revision) { ExploreTask.read(context) }
    val cardSummary = remember(revision) { ExploreTask.summary(context) }

    fun save(next: ExploreSchedule.Plan) {
        ExploreSchedule.save(context, next)
        revision += 1
    }

    // 2026-11-21: 「每天几点」「启用探索」两行都撤了 —— 探索由判断层挑时机开, 这里没有总闸可拨;
    // 留下的是她真正会用到的两格 (步数 / 到锁屏时允不允许解) 与那张卡
    // 允许锁屏解锁 (2.7.10, 主人 2026-10-25): 探索里手机多半是锁着的, 这一条让 `lw_lock op=unlock`
    // 放行 —— 与「锁屏」那段里的「唤醒时自动解锁」是两个开关, 各管一条路 (探索里那一次 / 喊一声)
    SwitchPreference(
        title = stringResource(R.string.settings_explore_unlock),
        summary = stringResource(R.string.settings_explore_unlock_summary),
        checked = plan.unlock,
        onCheckedChange = { on ->
            save(plan.copy(unlock = on))
            // 开着但还没录过时不拦 (它至少会点亮一次屏), 只是把"现在只能做到哪一步"说清
            message = if (on && !LockSetting.unlockable(context)) {
                context.getString(R.string.settings_explore_unlock_missing)
            } else {
                null
            }
        },
    )
    // 每场预算 (2026-11-21): 时间预算那一路已撤, 只留步数 —— 探索跑到步数上限就收尾.
    // **这一格判断层那条路真的读**: 宿主 `readExploreSchedule` 每场开场前现读, 拨 10 步就只跑 10 步
    // 步数用滑块 + 手打 (档位只当吸附点): 验收那条要的是"10 步"能真的设出来, 只给四个档位
    // 就做不到 —— 10 步不在 30 / 60 / 120 / 200 里
    var stepsDraft by remember(revision) { mutableIntStateOf(plan.steps) }
    ArrowSlider(
        title = stringResource(R.string.settings_explore_steps),
        summary = stringResource(R.string.settings_explore_steps_summary, stepsDraft),
        value = stepsDraft.toFloat(),
        onValueChange = { raw ->
            stepsDraft = ExploreSchedule.clamp(raw.roundToInt(), ExploreSchedule.STEPS_RANGE)
        },
        valueRange = 1f..1000f,
        steps = 0,
        showKeyPoints = true,
        keyPoints = listOf(30f, 60f, 120f, 200f),
        unit = "步",
        onValueChangeFinished = {
            if (stepsDraft != plan.steps) save(plan.copy(steps = stepsDraft))
        },
        onInputConfirm = { text ->
            val typed = text.trim().toFloatOrNull()?.roundToInt()
            if (typed != null) {
                stepsDraft = ExploreSchedule.clamp(typed, ExploreSchedule.STEPS_RANGE)
                save(plan.copy(steps = stepsDraft))
            }
        },
    )
    ArrowPreference(
        title = stringResource(R.string.settings_explore_card),
        summary = cardSummary.ifEmpty { stringResource(R.string.settings_explore_card_empty) },
        onClick = {
            haptic.contextClick()
            editingCard = true
        },
    )
    // 2026-11-21 起这里不再有「上一次」那一行: 那个读数只有到点那一趟 (`fire`) 会写, 而排期已经撤了;
    // 想知道上一场干了什么, 看下面那份摘要
    // 宿主那四项读数 (2.7.9 T5): 预设 / 为什么是它 / 省电探针读没读到 / 上一次出错 —— 它们原来只在
    // `lw_explore op=status` 里, 现在宿主每次落盘都写进 `lw/explore.json` 的 `status` 段
    val status = remember(revision) { ExploreStatus.read(context) }
    DotFold(stringResource(R.string.dot_diagnostics)) {
        status?.let { reading ->
            reading.preset?.let { PlaceholderItems(context.getString(R.string.settings_explore_preset, it)) }
            reading.presetWhy?.let { PlaceholderItems(context.getString(R.string.settings_explore_preset_why, it)) }
            if (reading.powerSaveUnknown) {
                PlaceholderItems(context.getString(R.string.settings_explore_power_unknown))
            }
            reading.lastError?.let { PlaceholderItems(context.getString(R.string.settings_explore_reading_error, it)) }
        }
    }
    // 最近一份摘要 (轻量档, 施工单 §2.6 T4): 摘要在 `lw/explore/<yyyyMMdd-HHmm>.md`, 这里只读最新那份
    val summaryFile = remember(revision) { ExploreStatus.latestSummary(context) }
    ArrowPreference(
        title = stringResource(R.string.settings_explore_summary_open),
        summary = summaryFile?.name ?: stringResource(R.string.settings_explore_summary_missing),
        onClick = {
            haptic.contextClick()
            if (summaryFile != null) editingSummary = true
        },
    )
    message?.let { PlaceholderItems(it) }


    if (editingCard) {
        ExploreCardDialog(
            initial = cardText,
            onDismiss = { editingCard = false },
            onSave = { text ->
                editingCard = false
                message = if (ExploreTask.write(context, text)) {
                    context.getString(R.string.settings_explore_card_saved)
                } else {
                    context.getString(R.string.settings_explore_card_save_failed)
                }
                revision += 1
            },
        )
    }
    if (editingSummary && summaryFile != null) {
        ExploreSummaryDialog(file = summaryFile, onDismiss = { editingSummary = false })
    }
}

/**
 * 最近那份摘要的窗 (2.7.9 T5 轻量档): 只是把文件读出来给人看
 *
 * 不做 markdown 渲染: 应用里没有一条现成的渲染路 (dsh 那个右栏预览在网页那一侧), 而这一行要的只是
 * "这一场留下了什么"; 全文就在那个文件里, 标题底下写着它的名字
 */
@Composable
private fun ExploreSummaryDialog(file: File, onDismiss: () -> Unit) {
    val body = remember(file.path) {
        runCatching { file.readText() }.getOrNull()
    }
    OverlayDialog(
        show = true,
        title = stringResource(R.string.settings_explore_summary_title),
        summary = stringResource(R.string.settings_explore_summary_note, file.name),
        defaultWindowInsetsPadding = false,
        onDismissRequest = onDismiss,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(max = 420.dp)
                .verticalScroll(rememberScrollState()),
        ) {
            Text(
                text = body ?: stringResource(
                    R.string.settings_explore_summary_failed,
                    "这份文件读不出来",
                ),
                style = MiuixTheme.textStyles.footnote1,
                color = if (body == null) colorScheme.error else colorScheme.onSurfaceVariantSummary,
            )
        }
        Button(
            onClick = onDismiss,
            modifier = Modifier.fillMaxWidth().padding(top = 16.dp),
        ) {
            Text(text = stringResource(R.string.settings_close))
        }
    }
}

/** 下一场那张任务卡: 多行编辑框 (留空 = 自由探索) */
@Composable
private fun ExploreCardDialog(initial: String, onDismiss: () -> Unit, onSave: (String) -> Unit) {
    val haptic = LocalHapticFeedback.current
    InputDialog(
        show = true,
        title = stringResource(R.string.settings_explore_card),
        summary = stringResource(R.string.settings_explore_card_dialog_summary),
        onDismissRequest = onDismiss,
    ) {
        var text by rememberSaveable(initial) { mutableStateOf(initial) }
        SuperTextField(
            modifier = Modifier.padding(bottom = 16.dp),
            value = text,
            onValueChange = { text = it },
            minLines = 8,
            maxLines = 14,
            label = stringResource(R.string.settings_explore_card_hint),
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
                text = stringResource(R.string.button_confirm),
                onClick = {
                    haptic.confirm()
                    onSave(text)
                },
                modifier = Modifier.weight(1f),
                colors = ButtonDefaults.textButtonColorsPrimary(),
            )
        }
    }
}

/**
 * 「她什么时候开口」那一段 (2026-11-21 起只有判断层挑时机)
 *
 * 按时间的主动对话排期已撤: 这一段只剩判断层开关 / 主动场能做什么 / 30 分钟闸 / 自动指令读数.
 * 30 s 内再进设置页只刷新一次 UI, 读数与日志都在 [SchedulePanel] 那一层, 这一段只画它
 */
@Composable
// internal 同上: 门户那颗「设置」弹的窗里也要这一段, 一份定义两个入口
internal fun ProactiveItems() {
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    var revision by remember { mutableIntStateOf(0) }
    var confirmingFull by rememberSaveable { mutableStateOf(false) }
    // 「能做什么」那三档: 一行 + 一个弹窗 (2026-11-10 主人)
    var pickingActing by rememberSaveable { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    // 她自己挑时机那一条 (2026-11-07): 缺省关着, 所以每次进这一页都现读一次 `router.json`
    var tickOn by remember { mutableStateOf(RouterTick.enabled(context)) }

    val reading = remember(revision) { SchedulePanel.read(context) }

    // 按时间的主动对话排期 2026-11-21 已撤: 不再有排期开关 / 时刻 / 解锁那几行,
    // 主动开口只由下面这道判断层开关挑时机; 排期场那一路不再存在
    // 记住自己挑时机 (2026-11-07): 打开之后每 25~55 分钟看一眼"该不该开口" —— 说不说、说什么由
    // 宿主那侧的判断层定 (打游戏久了 / 记着的事到点 / 太久没说话)。**缺省关着**: 一个"会自己开口"
    // 的东西, 装上就开始说比装上不说话糟得多
    SwitchPreference(
        title = stringResource(R.string.settings_router_tick),
        summary = stringResource(R.string.settings_router_tick_summary),
        checked = tickOn,
        onCheckedChange = { on ->
            if (RouterTick.setEnabled(context, on)) {
                tickOn = on
            } else {
                message = context.getString(R.string.settings_router_tick_failed)
            }
        },
    )
    // 真读数 (2026-11-28, R7/#7 + R10): 下一拍与今日开口都读宿主写的 `router.json` ——
    // 界面只许显示真的会发生的那一拍, 不再算一个"本可以"的时刻
    PlaceholderItems(
        when {
            !tickOn -> stringResource(R.string.settings_router_tick_off)
            reading.routerNextAt <= 0L -> stringResource(R.string.settings_router_tick_waiting)
            else -> stringResource(
                R.string.settings_router_tick_state,
                reading.routerTodaySpoken,
                reading.routerCap,
                clockStamp(reading.routerNextAt),
            )
        },
    )
    // 主动场能做什么 (2026-11-10, 方案 `docs/Luwi-主动场硬闸与解闸开关-方案-2026-11-10.md` §4):
    // 落 `sim.json` 的 `proactive.acting`, 宿主那道三表硬闸读它, 改完 3 秒内生效.
    // **三档并成一行** (主人 2026-11-10: "三权限合成一行, 点击那行后弹出弹窗选择"):
    // 行上只报当前那一档, 三个选项在弹窗里 —— 一天不会改两次的东西不该占三行
    val actingPlan = remember(revision) { SimSetting.plan(context).proactive }
    val actingLabel = when {
        actingPlan.act -> stringResource(R.string.settings_proactive_acting_act)
        actingPlan.full -> stringResource(R.string.settings_proactive_acting_full)
        else -> stringResource(R.string.settings_proactive_acting_remind)
    }

    fun saveActing(next: String) {
        val current = SimSetting.plan(context)
        if (SimSetting.save(context, current.copy(proactive = SimSetting.Acting(next)))) {
            message = null
        } else {
            message = context.getString(R.string.settings_router_tick_failed)
        }
        revision += 1
    }

    ArrowPreference(
        title = stringResource(R.string.settings_proactive_acting),
        summary = stringResource(R.string.settings_proactive_acting_summary, actingLabel),
        onClick = {
            haptic.contextClick()
            pickingActing = true
        },
    )


    if (pickingActing) {
        ProactiveActingPicker(
            current = actingPlan.tier,
            onDismiss = { pickingActing = false },
            onPick = { next ->
                pickingActing = false
                // 全放开还要再过一道确认: 她会自己建虚拟屏并点屏, 点错就点错了
                if (next == SimSetting.ACTING_FULL) {
                    confirmingFull = true
                } else if (next != actingPlan.tier) {
                    saveActing(next)
                }
            },
        )
    }

    if (confirmingFull) {
        ProactiveActingConfirm(
            onDismiss = { confirmingFull = false },
            onConfirm = {
                confirmingFull = false
                saveActing(SimSetting.ACTING_FULL)
            },
        )
    }

    DotFold(stringResource(R.string.dot_delivery)) {
        // 最近一次被拦 (⑪): 排期那一路已撤, 现在只看自动指令从历史上取的那一笔
        val autoBlock = reading.autoBlocked
        if (autoBlock == null) {
            PlaceholderItems(stringResource(R.string.settings_proactive_blocked_none))
        } else {
            PlaceholderItems(
                context.getString(R.string.settings_proactive_rules_blocked, scheduleStamp(autoBlock.at), autoBlock.reason),
            )
        }

        // 30 分钟闸此刻开没开 (与自动指令共用的那一笔账)
        when {
            reading.gateLastAt <= 0L -> PlaceholderItems(stringResource(R.string.settings_proactive_gate_none))
            ProactiveGate.open(reading.gateLastAt, reading.at) -> PlaceholderItems(
                context.getString(R.string.settings_proactive_gate_open, scheduleStamp(reading.gateLastAt)),
            )

            else -> PlaceholderItems(
                context.getString(R.string.settings_proactive_gate_closed, scheduleStamp(reading.gateLastAt)),
            )
        }
    }

    // 规则那一半: 名字与开关就够看"它会不会开口", 正文仍在「自动指令」那一段
    DotFold(stringResource(R.string.settings_proactive_rules), reading.rules.size.toString()) {
        if (reading.rules.isEmpty()) {
            PlaceholderItems(stringResource(R.string.settings_proactive_rules_empty))
        } else {
            PlaceholderItems(
                context.getString(
                    R.string.settings_proactive_rules_count,
                    reading.rules.size,
                    reading.rules.count { it.enabled },
                ),
            )
            reading.rules.forEach { rule ->
                PlaceholderItems(
                    rule.name + " · " + rule.summary + " · " + context.getString(
                        if (rule.enabled) R.string.settings_proactive_rule_on else R.string.settings_proactive_rule_off,
                    ),
                )
            }
        }
    }

    message?.let { PlaceholderItems(it) }
}

/**
 * 「主动对话能做什么」那三档的选择窗 (2026-11-10 主人: "三权限合成一行, 点击那行后弹出弹窗选择")
 *
 * 三行都是一样的设置项: 上面是档名, 下面是这一档能做什么。**点哪一档就是选哪一档** —— 弹窗不另设
 * 「确定」, 少一次点; 选中「全放开」时由外面再接一道确认 (见 [ProactiveActingConfirm])
 */
@Composable
private fun ProactiveActingPicker(current: String, onDismiss: () -> Unit, onPick: (String) -> Unit) {
    val haptic = LocalHapticFeedback.current
    val tiers = listOf(
        SimSetting.ACTING_REMIND to Pair(
            R.string.settings_proactive_acting_remind,
            R.string.settings_proactive_acting_remind_summary,
        ),
        SimSetting.ACTING_ACT to Pair(
            R.string.settings_proactive_acting_act,
            R.string.settings_proactive_acting_act_summary,
        ),
        SimSetting.ACTING_FULL to Pair(
            R.string.settings_proactive_acting_full,
            R.string.settings_proactive_acting_full_summary,
        ),
    )
    OverlayDialog(
        show = true,
        title = stringResource(R.string.settings_proactive_acting),
        summary = stringResource(R.string.settings_proactive_acting_dialog),
        defaultWindowInsetsPadding = false,
        onDismissRequest = onDismiss,
    ) {
        Column {
            tiers.forEach { (tier, text) ->
                val picked = tier == current
                ArrowPreference(
                    title = stringResource(text.first) + if (picked) " · 现在" else "",
                    summary = stringResource(text.second),
                    onClick = {
                        haptic.confirm()
                        onPick(tier)
                    },
                )
            }
        }
        Spacer(Modifier.height(12.dp))
        TextButton(
            text = stringResource(R.string.button_cancel),
            onClick = {
                haptic.contextClick()
                onDismiss()
            },
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

/**
 * 「全放开」那一下的确认 (方案 §4: 选 `full` 时弹一次, **默认按钮是取消**)
 *
 * 与别的确认弹窗同一套壳; 两个按钮位置反过来 (取消在前, 在左边那一位), 于是"手快按一下"
 * 落在取消上, 不是落在"她会自己点屏"上
 */
@Composable
private fun ProactiveActingConfirm(onDismiss: () -> Unit, onConfirm: () -> Unit) {
    val haptic = LocalHapticFeedback.current
    OverlayDialog(
        show = true,
        title = stringResource(R.string.settings_proactive_acting_full),
        summary = stringResource(R.string.settings_proactive_acting_full_dialog),
        defaultWindowInsetsPadding = false,
        onDismissRequest = onDismiss,
    ) {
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
                text = stringResource(R.string.button_confirm),
                onClick = {
                    haptic.confirm()
                    onConfirm()
                },
                modifier = Modifier.weight(1f),
                colors = ButtonDefaults.textButtonColorsPrimary(),
            )
        }
    }
}

/**
 * 「自动指令」那一段 (2.5.0 批次 8)
 *
 * 这一页**只读规则、只动开关**: 正文是模型写的 JSON, 所以"新建"与"改一改"都是往会话里投一句话
 * (与批次 7 的快捷指令同形), 界面里不做条件/参数表单
 *
 * 三行读数在这一页上最要紧, 因为"它怎么没响"是一个没有读数就答不出来的问题:
 *
 * - 最上面那一行总账: 几条规则、今天响了几次、此刻什么拦着它 (省电 / 静默 / 无障碍 / 精确闹钟)
 * - 每一行规则: 条件 → 动作, 今天几次、上限几次, 上次什么时候响的
 * - 六个监测器逐行: 此刻能不能用 (缺哪条权限、这台设备有没有光感、无障碍关着)
 *
 * 规则删掉或关掉, 下一拍监测器就跟着摘 —— "没启用的规则一个都不注册"那句口径的落点就在这里
 */
@Composable
private fun AutomationItems(page:String="automation") {
    val nav = LocalRootNavigator.current
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    var revision by remember { mutableIntStateOf(0) }
    var creating by rememberSaveable { mutableStateOf(false) }
    var deleting by remember { mutableStateOf<String?>(null) }
    var editingQuiet by rememberSaveable { mutableStateOf(false) }
    var acting by remember { mutableStateOf<String?>(null) }
    var editing by remember { mutableStateOf<String?>(null) }
    // 那条"直接改冷却"的路 (2026-10-09 主人: 由用户决定冷却闸多少时间)
    var cooling by remember { mutableStateOf<String?>(null) }
    // 一条读不出来的规则: 点一下能删 (2.8.0 #25, 原件与 rejected/ 里的副本一起删)
    var broken by remember { mutableStateOf<String?>(null) }
    var message by remember { mutableStateOf<String?>(null) }

    // 这一页上的每一次改动都让 revision 变一下, 上面那几份读出来时自然就重读了
    val entries = remember(revision) { LwAutomation.entries(context) }
    val rules = entries.mapNotNull { it.rule }
    val settings = remember(revision) { LwAutomation.settings(context) }

    val monitors = remember(revision) { LwAutomation.monitorStates(context) }
    val history = remember(revision) { LwAutomation.history(context, 10) }

    fun save(next: AutomationStore.Settings) {
        LwAutomation.saveSettings(context, next)
        revision += 1
    }

    if (page == "automation") {
        TextButton(
            text = stringResource(R.string.settings_automation_new),
            onClick = { creating = true },
            colors = ButtonDefaults.textButtonColorsPrimary(),
            modifier = Modifier.fillMaxWidth().padding(vertical=12.dp),
        )
        if (entries.isEmpty()) {
            PlaceholderItems(stringResource(R.string.dot_no_tasks))
        }
        entries.forEach { entry ->
            val rule = entry.rule
            if (rule == null) {
                // 坏规则不藏: 名字与原因都摆在页上, 点一下就能删 (原件 + rejected/ 里的副本)
                ArrowPreference(
                    title = entry.name,
                    summary = stringResource(R.string.settings_automation_broken, entry.problem.orEmpty()),
                    onClick = {
                        haptic.contextClick()
                        broken = entry.name
                    },
                )
            } else {
                DotEntry(entry.name, rule.summary(),
                    stringResource(if (rule.enabled) R.string.dot_enabled else R.string.dot_disabled)) { acting = entry.name }
            }
        }
        DotEntry(dotTitle(context,"monitor")) { nav.push(Screen.SettingDetail("monitor")) }
        DotEntry(dotTitle(context,"history")) { nav.push(Screen.SettingDetail("history")) }
    }
    if (page == "monitor") {
    SwitchPreference(
        title = stringResource(R.string.settings_automation_quiet),
        summary = stringResource(R.string.settings_automation_quiet_summary),
        checked = settings.quietEnabled,
        onCheckedChange = { save(settings.copy(quietEnabled = it)) },
    )
    ArrowPreference(
        title = stringResource(R.string.settings_automation_quiet_title),
        summary = settings.quietWindow,
        onClick = {
            haptic.contextClick()
            editingQuiet = true
        },
    )
    val counts = rules.filter { it.enabled }.flatMap { rule ->
            if (rule.whenKind in AutomationRule.COMBO_KINDS) rule.subKinds.distinct() else listOf(rule.whenKind)
        }.groupingBy { it }.eachCount()
    DotFold(stringResource(R.string.dot_conditions)) {
        PlaceholderItems(stringResource(R.string.settings_automation_monitors))
        val readings = monitors.toMap()
        AutomationMonitorTitles.forEach { (kind, title) ->
            val count = counts[kind] ?: 0
            val note = readings[kind].orEmpty()
            // Preserve raw engine output in diagnostics, including unfamiliar errors.
            val hint = when {
                count == 0 -> null
                !settings.monitor(kind) -> stringResource(R.string.dot_monitor_disabled, count)
                note.startsWith("缺通知使用权") -> stringResource(R.string.dot_need_notice)
                note.startsWith("缺日历权限") -> stringResource(R.string.dot_need_calendar)
                "无障碍关着" in note -> stringResource(R.string.dot_need_access)
                note.startsWith("省电中") -> stringResource(R.string.dot_monitor_paused)
                "挂不上" in note || "没挂上" in note || "没有光感" in note -> stringResource(R.string.dot_monitor_failed)
                kind == "place" && !note.startsWith("每 ") -> stringResource(R.string.dot_need_location)
                else -> stringResource(R.string.dot_monitor_count, count)
            }
            SwitchPreference(
                title = stringResource(title),
                summary = hint,
                checked = settings.monitor(kind),
                onCheckedChange = { on ->
                    save(settings.copy(monitors = settings.monitors + (kind to on)))
                },
            )
        }
    }
    DotFold(stringResource(R.string.dot_frequency)) {
        // 频率那三个数都能改: 它们是"低功耗"与"及时"之间那根绳子, 而主人自己知道要哪一头
        OverlayDropdownPreference(
            title = stringResource(R.string.settings_automation_weather_every),
            summary = stringResource(R.string.settings_automation_weather_every_summary),
            items = AutomationStore.WEATHER_CHOICES.map {
                context.getString(R.string.settings_automation_every_minutes, it)
            },
            selectedIndex = AutomationStore.WEATHER_CHOICES.indexOf(settings.weatherMinutes)
                .coerceAtLeast(0),
            onSelectedIndexChange = { index ->
                save(settings.copy(weatherMinutes = AutomationStore.WEATHER_CHOICES[index]))
            },
        )
        OverlayDropdownPreference(
            title = stringResource(R.string.settings_automation_place_every),
            summary = stringResource(R.string.settings_automation_place_every_summary),
            items = AutomationStore.PLACE_MINUTE_CHOICES.map {
                context.getString(R.string.settings_automation_every_minutes, it)
            },
            selectedIndex = AutomationStore.PLACE_MINUTE_CHOICES.indexOf(settings.placeMinutes)
                .coerceAtLeast(0),
            onSelectedIndexChange = { index ->
                save(settings.copy(placeMinutes = AutomationStore.PLACE_MINUTE_CHOICES[index]))
            },
        )
        OverlayDropdownPreference(
            title = stringResource(R.string.settings_automation_place_meters),
            summary = stringResource(R.string.settings_automation_place_meters_summary),
            items = AutomationStore.PLACE_METER_CHOICES.map {
                context.getString(R.string.settings_automation_every_meters, it)
            },
            selectedIndex = AutomationStore.PLACE_METER_CHOICES.indexOf(settings.placeMeters)
                .coerceAtLeast(0),
            onSelectedIndexChange = { index ->
                save(settings.copy(placeMeters = AutomationStore.PLACE_METER_CHOICES[index]))
            },
        )
    }


    val active = AutomationMonitorTitles.filter { (kind, _) -> kind in counts }
    if (active.isNotEmpty()) DotFold(stringResource(R.string.dot_diagnostics)) {
        active.forEach { (kind, title) ->
            val detail = monitors.firstOrNull { it.first == kind }?.second
            if (!detail.isNullOrBlank()) PlaceholderItems(stringResource(title) + " · " + detail)
        }
    }
    }
    if (page == "history") {
    if (history.isEmpty()) {
        PlaceholderItems(stringResource(R.string.settings_automation_history_empty))
    } else {
        history.forEach { event ->
            val stamp = java.text.SimpleDateFormat("MM-dd HH:mm", java.util.Locale.US).format(java.util.Date(event.at))
            val outcome = when {
                !event.hit -> R.string.dot_missed
                event.blocked != null -> R.string.dot_blocked
                else -> R.string.dot_triggered
            }
            val source = if (event.manual) stringResource(R.string.dot_manual) else ""
            DotFold(event.rule, "$stamp · " + stringResource(outcome) + source) {
                PlaceholderItems(listOfNotNull(event.blocked, event.reason).filter { it.isNotBlank() }
                    .distinct().joinToString(" · ").ifBlank { stringResource(outcome) })
            }
        }
    }
    }
    message?.let { PlaceholderItems(it) }

    if (creating) {
        AutomationCreateDialog(
            onDismiss = { creating = false },
            onCreate = { said, cooldownMinutes ->
                creating = false
                message = sendAutomationSetup(
                    context,
                    context.getString(R.string.settings_automation_create_prompt, said, cooldownMinutes),
                )
            },
        )
    }

    acting?.let { name ->
        val rule = rules.firstOrNull { it.name == name }
        AutomationActionDialog(
            name = name,
            status = rule?.let {
                listOfNotNull(
                    stringResource(R.string.settings_automation_rule_state, AutomationEngine.firedTodayCount(name), it.dailyLimit),
                    if(it.cooldownMinutes > 0) stringResource(R.string.settings_automation_rule_cooldown,it.cooldownMinutes) else stringResource(R.string.settings_automation_rule_no_cooldown),
                    AutomationEngine.lastFiredAt(name)?.let { at -> stringResource(R.string.settings_automation_last,SimpleDateFormat("MM-dd HH:mm",Locale.US).format(Date(at))) }
                ).joinToString(" · ")
            }.orEmpty(),
            enabled = rule?.enabled == true,
            toggle = { on -> LwAutomation.setEnabled(context,name,on); revision += 1 },
            onDismiss = { acting = null },
            onRun = {
                acting = null
                message = LwAutomation.fireNow(context, name)
                revision += 1
            },
            onEdit = {
                acting = null
                editing = name
            },
            onCooldown = {
                acting = null
                cooling = name
            },
            onDelete = { acting = null; deleting = name },
        )
    }
    deleting?.let { name ->
        OverlayDialog(show = true, title = stringResource(R.string.settings_automation_delete),
            summary = stringResource(R.string.settings_automation_delete_summary,name),
            defaultWindowInsetsPadding = false, onDismissRequest = { deleting=null }) {
            TextButton(text=stringResource(R.string.button_cancel),onClick={ deleting=null },modifier=Modifier.fillMaxWidth())
            TextButton(text=stringResource(R.string.settings_automation_delete),onClick={
                deleting=null
                val ok=LwAutomation.delete(context,name)
                message=context.getString(if(ok) R.string.settings_automation_deleted else R.string.settings_automation_delete_failed,name)
                revision += 1
            },modifier=Modifier.fillMaxWidth())
        }
    }
    broken?.let { name ->
        AutomationBrokenDialog(
            name = name,
            problem = entries.firstOrNull { it.name == name }?.problem.orEmpty(),
            onDismiss = { broken = null },
            onDelete = {
                broken = null
                message = if (LwAutomation.delete(context, name)) {
                    context.getString(R.string.settings_automation_deleted, name)
                } else {
                    context.getString(R.string.settings_automation_delete_failed, name)
                }
                revision += 1
            },
        )
    }

    editing?.let { name ->
        AutomationEditDialog(
            name = name,
            onDismiss = { editing = null },
            onEdit = { said ->
                editing = null
                message = sendAutomationSetup(
                    context,
                    context.getString(R.string.settings_automation_edit_prompt, name, said),
                )
            },
        )
    }

    cooling?.let { name ->
        val current = rules.firstOrNull { it.name == name }?.cooldownMinutes
            ?: AutomationRule.DEFAULT_COOLDOWN_MINUTES
        AutomationCooldownDialog(
            current = current,
            onDismiss = { cooling = null },
            onSave = { minutes ->
                cooling = null
                message = if (LwAutomation.setCooldown(context, name, minutes)) {
                    context.getString(R.string.settings_automation_cooldown_saved, minutes)
                } else {
                    context.getString(R.string.settings_automation_cooldown_failed)
                }
                revision += 1
            },
        )
    }

    if (editingQuiet) {
        AutomationQuietDialog(
            current = settings.quietWindow,
            onDismiss = { editingQuiet = false },
            onSave = { text ->
                editingQuiet = false
                if (PowerWindow.parse(text) == null) {
                    message = context.getString(R.string.settings_automation_quiet_bad)
                } else {
                    save(settings.copy(quietWindow = text.trim()))
                    message = null
                }
            },
        )
    }
}

/**
 * 新建 / 改一改投出去的那一句: 与自动指令自己响的那条路**分开一个来源**
 *
 * 响的那一条 (`SOURCE_AUTOMATION`) 宿主会新开一场会话; 而"帮我写一条规则"这件事要和批次 7 的快捷
 * 指令一样落在主人此刻看着的那一场里 —— 写规则的过程主人要看得见
 */
private fun sendAutomationSetup(context: Context, line: String): String {
    val seq = VoiceInbox.append(context, line, source = VoiceInbox.SOURCE_AUTOMATION_SETUP)
    return if (seq == null) {
        context.getString(R.string.settings_automation_send_failed)
    } else {
        context.getString(R.string.settings_automation_sent)
    }
}

/**
 * 新建那一问: 一行"什么时候、要做什么", 加上主人自己定的冷却
 *
 * 冷却那一个数是 2026-10-09 主人加进来的 ("由用户决定冷却闸多少时间后再次触发") —— 它随那一句话一起
 * 交给模型 (提示词里点名 `cooldownMinutes: N`), 而写完之后还能在「删掉或改一改一条」里直接改,
 * 所以模型万一没照写, 主人也不必再说一遍
 */
@Composable
private fun AutomationCreateDialog(onDismiss: () -> Unit, onCreate: (String, Int) -> Unit) {
    val haptic = LocalHapticFeedback.current
    InputDialog(
        show = true,
        title = stringResource(R.string.settings_automation_new_title),
        summary = stringResource(R.string.settings_automation_new_dialog_summary),
        onDismissRequest = onDismiss,
    ) {
        var text by rememberSaveable { mutableStateOf("") }
        var cooldown by rememberSaveable { mutableStateOf(AutomationRule.DEFAULT_COOLDOWN_MINUTES.toString()) }
        val minutes = AutomationRule.coerceCooldown(
            cooldown.trim().toIntOrNull() ?: AutomationRule.DEFAULT_COOLDOWN_MINUTES,
        )
        SuperTextField(
            modifier = Modifier.padding(bottom = 16.dp),
            value = text,
            onValueChange = { text = it },
            label = stringResource(R.string.settings_automation_new_hint),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
        )
        // 冷却: 只收数字, 最多四位 (1440 就是上限), 空着或超出范围都收到那一份边界里
        SuperTextField(
            modifier = Modifier.padding(bottom = 16.dp),
            value = cooldown,
            onValueChange = { typed -> cooldown = typed.filter { it.isDigit() }.take(4) },
            label = stringResource(R.string.settings_automation_cooldown_label),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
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
                text = stringResource(R.string.settings_automation_create),
                onClick = {
                    // 空的一行什么都不做: 投出去也只是一句"请把这件事做成自动指令:" —— 没有内容
                    if (text.isNotBlank()) {
                        haptic.confirm()
                        onCreate(text, minutes)
                    }
                },
                modifier = Modifier.weight(1f),
                colors = ButtonDefaults.textButtonColorsPrimary(),
            )
        }
    }
}

/** 先选一条: 规则多了之后, 一行一行摆四个动作会把这一段撑得很长 */
@Composable
private fun AutomationPickDialog(
    names: List<String>,
    onDismiss: () -> Unit,
    onPick: (String) -> Unit,
) {
    val haptic = LocalHapticFeedback.current
    OverlayDialog(
        show = true,
        title = stringResource(R.string.settings_automation_manage_title),
        summary = stringResource(R.string.settings_automation_pick_summary),
        defaultWindowInsetsPadding = false,
        onDismissRequest = onDismiss,
    ) {
        names.take(MAX_PICKED_RULES).forEach { name ->
            TextButton(
                text = name,
                onClick = {
                    haptic.confirm()
                    onPick(name)
                },
                modifier = Modifier.fillMaxWidth(),
            )
        }
        TextButton(
            text = stringResource(R.string.button_cancel),
            onClick = {
                haptic.contextClick()
                onDismiss()
            },
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

/** 一条规则能做什么: 立刻跑一次 / 改冷却 / 改一改 / 删掉 */
@Composable
private fun AutomationActionDialog(
    name: String,
    status: String,
    enabled: Boolean,
    toggle: (Boolean) -> Unit,
    onDismiss: () -> Unit,
    onRun: () -> Unit,
    onEdit: () -> Unit,
    onCooldown: () -> Unit,
    onDelete: () -> Unit,
) {
    val haptic = LocalHapticFeedback.current
    OverlayDialog(
        show = true,
        title = name,
        summary = status,
        defaultWindowInsetsPadding = false,
        onDismissRequest = onDismiss,
    ) {
        SwitchPreference(title = stringResource(R.string.dot_enable_task), checked = enabled, onCheckedChange = toggle)
        TextButton(
            text = stringResource(R.string.settings_automation_run),
            onClick = {
                haptic.confirm()
                onRun()
            },
            modifier = Modifier.fillMaxWidth(),
            colors = ButtonDefaults.textButtonColorsPrimary(),
        )
        TextButton(
            text = stringResource(R.string.settings_automation_edit),
            onClick = {
                haptic.confirm()
                onEdit()
            },
            modifier = Modifier.fillMaxWidth(),
        )
        TextButton(
            text = stringResource(R.string.settings_automation_cooldown),
            onClick = {
                haptic.confirm()
                onCooldown()
            },
            modifier = Modifier.fillMaxWidth(),
        )
        TextButton(
            text = stringResource(R.string.settings_automation_delete),
            onClick = {
                haptic.confirm()
                onDelete()
            },
            modifier = Modifier.fillMaxWidth(),
        )
        TextButton(
            text = stringResource(R.string.button_cancel),
            onClick = {
                haptic.contextClick()
                onDismiss()
            },
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

/**
 * 一条读不出来的规则: 原因 + 删掉那一条
 *
 * 坏规则在页上是**能点的一行**而不是一句说明 (2.8.0 #25): `rejected/` 里的副本与原件一起删,
 * 否则原件留在那, 这一行永远删不掉
 */
@Composable
private fun AutomationBrokenDialog(
    name: String,
    problem: String,
    onDismiss: () -> Unit,
    onDelete: () -> Unit,
) {
    val haptic = LocalHapticFeedback.current
    OverlayDialog(
        show = true,
        title = name,
        summary = stringResource(R.string.settings_automation_broken_delete_summary, problem),
        defaultWindowInsetsPadding = false,
        onDismissRequest = onDismiss,
    ) {
        TextButton(
            text = stringResource(R.string.settings_automation_delete),
            onClick = {
                haptic.confirm()
                onDelete()
            },
            modifier = Modifier.fillMaxWidth(),
        )
        TextButton(
            text = stringResource(R.string.button_cancel),
            onClick = {
                haptic.contextClick()
                onDismiss()
            },
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

/** 改一改那一问: 只要一行"要怎么改" */
@Composable
private fun AutomationEditDialog(name: String, onDismiss: () -> Unit, onEdit: (String) -> Unit) {
    val haptic = LocalHapticFeedback.current
    InputDialog(
        show = true,
        title = stringResource(R.string.settings_automation_edit_title),
        summary = stringResource(R.string.settings_automation_edit_summary),
        onDismissRequest = onDismiss,
    ) {
        var text by rememberSaveable { mutableStateOf("") }
        SuperTextField(
            modifier = Modifier.padding(bottom = 16.dp),
            value = text,
            onValueChange = { text = it },
            label = stringResource(R.string.settings_automation_edit_hint),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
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
                text = stringResource(R.string.settings_automation_edit),
                onClick = {
                    if (text.isNotBlank()) {
                        haptic.confirm()
                        onEdit(text)
                    }
                },
                modifier = Modifier.weight(1f),
                colors = ButtonDefaults.textButtonColorsPrimary(),
            )
        }
    }
}

/**
 * 改冷却那一问: **不经过模型的直改** (2026-10-09 主人)
 *
 * 同一条规则两次触发之间至少隔这么久, 数是主人当场按的, 所以它落盘就是最终值 —— 模型那条路只在
 * **新建**时用一次 (把数写进提示词), 而这里读出现有那份 JSON 只换 `cooldownMinutes` 一个键
 */
@Composable
private fun AutomationCooldownDialog(current: Int, onDismiss: () -> Unit, onSave: (Int) -> Unit) {
    val haptic = LocalHapticFeedback.current
    InputDialog(
        show = true,
        title = stringResource(R.string.settings_automation_cooldown_title),
        summary = stringResource(R.string.settings_automation_cooldown_dialog_summary),
        onDismissRequest = onDismiss,
    ) {
        var text by rememberSaveable { mutableStateOf(current.toString()) }
        val minutes = AutomationRule.coerceCooldown(text.trim().toIntOrNull() ?: current)
        SuperTextField(
            modifier = Modifier.padding(bottom = 16.dp),
            value = text,
            onValueChange = { typed -> text = typed.filter { it.isDigit() }.take(4) },
            label = stringResource(R.string.settings_automation_cooldown_label),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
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
                text = stringResource(R.string.settings_automation_edit),
                onClick = {
                    haptic.confirm()
                    onSave(minutes)
                },
                modifier = Modifier.weight(1f),
                colors = ButtonDefaults.textButtonColorsPrimary(),
            )
        }
    }
}

/** 静默时段那一问: 与省电时段同一个写法 (纯文本, 解析是 `PowerWindow` 的事) */
@Composable
private fun AutomationQuietDialog(current: String, onDismiss: () -> Unit, onSave: (String) -> Unit) {
    val haptic = LocalHapticFeedback.current
    InputDialog(
        show = true,
        title = stringResource(R.string.settings_automation_quiet_title),
        summary = stringResource(R.string.settings_automation_quiet_dialog_summary),
        onDismissRequest = onDismiss,
    ) {
        var text by rememberSaveable { mutableStateOf(current) }
        SuperTextField(
            modifier = Modifier.padding(bottom = 16.dp),
            value = text,
            onValueChange = { text = it },
            label = stringResource(R.string.settings_automation_quiet_hint),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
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
                text = stringResource(R.string.button_confirm),
                onClick = {
                    haptic.confirm()
                    onSave(text)
                },
                modifier = Modifier.weight(1f),
                colors = ButtonDefaults.textButtonColorsPrimary(),
            )
        }
    }
}

/** 一次最多列出几条规则 (再多就该去会话里让模型删了) */
private const val MAX_PICKED_RULES = 12

/**
 * 权限那一段
 *
 * 每一条是一个能力, 不是一个权限名: 模型问的是"能不能发通知", 而不是"有没有 POST_NOTIFICATIONS"。
 * 状态每次重进这一页现读 (用户可能在系统设置页里改过), 所以 [PermissionCatalog] 的答案不缓存
 *
 * 两条路: 能点名要的直接弹系统框 (`PermissionRequests` -> MainActivity 里的 launcher), 只能去系
 * 统页点的就开那一页。**没有第三步** —— 这里不做"假装已授权"
 */
@Composable
internal fun PermissionsItems() {
    val context = LocalContext.current
    val activity = LocalActivity.current
    // 申请的结果回来要重画, 所以留一个能变的记号
    var revision by remember { mutableStateOf(0) }
    val runtime = PermissionCatalog.runtime
    val special = PermissionCatalog.special

    // 从系统设置页回来时把每一条重读一遍
    //
    // 这一步是给「修改系统设置」「精确闹钟」那类只能去系统页点的权限用的: 它们的开关在系统那一页上,
    // 而应用这边只在重组时读 —— 用户去那一页把开关打开再回来, 页面不重组, 显示的还是旧状态。
    // ON_RESUME 正好是"从别处回来"的那一刻。2026-10-19 第 7 条把「安装未知应用」从这一列摘掉之后,
    // 这一段不再是为某一条写的了
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) revision++
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    // 这一段自己是纯文本, 不像设置项那样自带内边距, 所以**自己缩进**:
    //   左 16dp 与设置项的标题对齐, 上 16dp 让第一行离开卡片的圆角 —— 圆角是按卡片边裁的, 文字贴着
    //   左上角时前几个字会被那道弧切掉 (实测就是这样)
    // 颜色用主题里的次要文本档, 不写死灰度: 它在浅色与深色下各自是对的那一支
    Text(
        text = stringResource(R.string.settings_permissions_summary),
        color = colorScheme.onSurfaceVariantSummary,
        modifier = Modifier.padding(
            start = UiSpacing.Large,
            end = UiSpacing.Large,
            top = UiSpacing.Large,
            bottom = UiSpacing.Medium,
        ),
    )
    (runtime + special).forEach { capability ->
        // revision 变了就重算: 这是"授权之后状态要跟着变"的那一处
        val state = remember(revision, capability) { PermissionCatalog.state(context, capability) }
        ArrowPreference(
            title = capability.name,
            // 副标题是"状态 · 它是干什么的"; 2026-10-19 起每一行都是这个形状 —— 「安装未知应用」
            // 那一条例外随那一条一起摘掉了 (它的入口也一并没了)
            summary = buildString {
                append(
                    when (state) {
                        Grant.GRANTED -> stringResource(R.string.settings_permission_granted)
                        Grant.DENIED -> stringResource(R.string.settings_permission_denied)
                        Grant.MISSING -> stringResource(R.string.settings_permission_missing)
                    },
                )
                append(" · ")
                append(capability.note ?: capability.why)
            },
            onClick = {
                // 特殊访问只能开系统页; 能点名的才弹框。`ask` 返回 false 有两种情况 —— 特殊访问,
                // 或者用户已经"拒绝且不再问", 两种都只能让它去设置页
                //
                // 三级回退在 `openSettings` 里: 它自己那页 → 应用详情页 → 都没有就返回 false。
                // 最后那一种**不再弹提示**: 一句解释性文案换不来一次跳转, 而它已经删掉了
                if (!(activity != null && PermissionGate.ask(activity, capability))) {
                    PermissionGate.openSettings(context, capability)
                }
                // 系统框是异步的, 这一下是把"点了之后可能已经变了"重算一次; 真正的答案回来时
                // PermissionRequests.pending 会变, 那时再重算一次
                revision++
            },
        )
    }
}

/**
 * 无障碍读屏: 模型按名字操作, 而不是在缩过的截图上量坐标
 *
 * 2026-10-19 起住在「特权通道」那一张卡里 (第 7 条): 它要的那条设置只能由通道写, 所以两件事在同一段
 * 里看着最顺; 开关下面的跳转是"万一通道写不进去还有一个能手动开的地方"
 */
/**
 * 「破坏性操作要确认」那道闸 (2026-12-12 主人: 加在特权通道里)
 *
 * 关掉之后强停 / 清数据 / 卸载 / 停用 / 换桌面 / intent 都不再弹浮窗与身份验证, **直接执行** ——
 * 这是主人自己点的开关, 桥那边每次仍会记一行 `gate off`, 事后能追
 */
@Composable
private fun ApprovalGateRow() {
    val context = LocalContext.current
    var on by remember { mutableStateOf(ApprovalGate.required(context)) }
    LaunchedEffect(Unit) { ApprovalGate.refresh(context) }
    SwitchPreference(
        title = stringResource(R.string.settings_channel_approval),
        summary = stringResource(
            if (on) R.string.settings_channel_approval_on else R.string.settings_channel_approval_off,
        ),
        checked = on,
        onCheckedChange = {
            on = it
            ApprovalGate.set(context, it)
        },
    )
}

@Composable
private fun AccessibilityRows() {
    val context = LocalContext.current
    val working = AccessibilitySetting.working
    LaunchedEffect(Unit) { AccessibilitySetting.refresh() }
    SwitchPreference(
        title = stringResource(R.string.settings_accessibility),
        summary = stringResource(R.string.settings_accessibility_summary),
        checked = AccessibilitySetting.enabled,
        enabled = !working,
        onCheckedChange = { AccessibilitySetting.set(it) },
    )
    ArrowPreference(
        title = stringResource(R.string.settings_accessibility_manual),
        onClick = {
            context.startActivity(accessibilitySettingsIntent())
        },
    )
}

/** 系统那页, 万一特权通道写不进去还有一个能手动开的地方 */
private fun accessibilitySettingsIntent(): Intent =
    Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

/**
 * 通知栏的读数: 与无障碍那一段同一个形状
 *
 * 这一段还兼着一件事: **横幅 (全屏通知) 的授权也是在这一页说明的**。从 Android 14 起它不是装完就有
 * 的 —— 非闹钟/通话类的应用要人去「特殊应用权限」里手动开 —— 所以那件事的状态跟着这一段一起显示,
 * 而 `lw_notify` 也会自己说一遍它现在到底会不会弹成横幅
 */
@Composable
private fun NotificationItems() {
    val context = LocalContext.current
    val working = NotificationSetting.working
    LaunchedEffect(Unit) { NotificationSetting.refresh() }
    SwitchPreference(
        title = stringResource(R.string.settings_notifications),
        summary = stringResource(R.string.settings_notifications_summary),
        checked = NotificationSetting.enabled,
        enabled = !working,
        onCheckedChange = { NotificationSetting.set(it) },
    )
    ArrowPreference(
        title = stringResource(R.string.settings_notifications_manual),
        onClick = {
            val packageUri = Uri.fromParts("package", context.packageName, null)
            // 那一页在个别 ROM 上没有接收者 (`startActivity` 会抛, 而这是一个点击换来的崩溃), 所以
            // 与横幅那条一样退到应用详情页
            val opened = runCatching {
                context.startActivity(
                    Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            }.isSuccess
            if (!opened) {
                context.startActivity(
                    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            }
        },
    )
    // 横幅是另一道授权, 而且系统把它藏在「特殊应用权限」里, 从这一页直接跳过去省得找
    ArrowPreference(
        title = stringResource(R.string.settings_notifications_banner),
        onClick = {
            val packageUri = Uri.fromParts("package", context.packageName, null)
            val opened = runCatching {
                context.startActivity(
                    Intent(FULL_SCREEN_INTENT_SETTINGS, packageUri)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            }.isSuccess
            // 那一页要 API 34 才有, 低版本或没有它的 ROM 退到应用详情页 (权限开关都在上面)
            if (!opened) {
                context.startActivity(
                    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            }
        },
    )
}

/** 全屏通知 (横幅) 那一页, API 34 起才有 */
private const val FULL_SCREEN_INTENT_SETTINGS = "android.settings.MANAGE_APP_USE_FULL_SCREEN_INTENT"

/**
 * 相机占用表那一行多久重读一次 (毫秒)
 *
 * 它只在「视频识别」那一段**展开着**的时候跑 (收起 / 离开这一页, effect 就跟着取消), 所以这不是一条
 * 常驻轮询; 两秒是"人点完释放之后那一行立刻跟着变"与"读一个几十字节的文件"之间的折中
 */
private const val OWNER_POLL_MS = 2_000L

/**
 * 视频模式取景那三条: 每张间隔、截图张数、截图清晰度
 *
 * 与上面「截图」那两条是**两笔账**: 那两条管的是 `lw_screenshot` 那条路 (整屏画面缩到多少像素),
 * 而这三条管的是视频模式那一台**自己开的相机** (见 `LwCamera` 与 `VideoLooks`): 抓几张 JPEG 帧、
 * 两张之间隔多久、抓帧按多大挑尺寸
 *
 * 三条的形状各不相同, 理由是它们要对的数字性质不一样:
 *
 * - **间隔**连着滑 (中间那些值都能用), 吸附点只是帮着停到好看的几个数上; 它说的是"墙钟上两张之间
 *   隔多久", 所以摘要里写着"这是要的那个数, 不是做到的那个数" —— 抓一张本身就要两三百毫秒
 * - **张数**是整数档 (1..12), 与 `lw_look` 那个 `frames` 参数同一个上限; 它就是"缺省"这个意思
 * - **清晰度**是三档 (与上面像素那条同一个道理): 每一档要对的是一张图交出去之后的处理预算, 中间的
 *   值没有对应的预算可言。它要**重开相机**才生效, 所以拖完立刻让相机重开一次 (`camera op=rule`) ——
 *   不然"我改了清晰度而它还是老样子"会是一个说不清的中间态
 */
@Composable
private fun LookItems() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val levels = VideoLooks.levels
    val last = levels.lastIndex
    val levelNames = levels.map { stringResource(it.first, it.second) }
    // 相机占用表 (批次 3 的需求 3): 现在哪一场会话占着视频模式那台相机。判据在宿主插件那一侧 (它才
    // 拿得到会话 id), 这里只显示它 —— 外加**手动强制释放**这条出口: 表卡住时 (一场崩了而它的
    // `turn/end` 没来) 这是唯一能让相机回到手里的地方
    //
    // 表是一个文件, 没法用 Compose 状态观察, 所以这一段**展开着的时候**每两秒读一次, 收起或离开这一页
    // 就停 (effect 跟着 composable 一起取消)。这一行说的必须与闸判的是同一件事, 否则会出现"界面上说
    // 有人占着而取景根本不拦"这种最费解的状态
    var owner by remember { mutableStateOf(CameraOwner.read(context)) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(OWNER_POLL_MS)
            owner = CameraOwner.read(context)
        }
    }
    ArrowPreference(
        title = stringResource(R.string.settings_look_owner),
        summary = owner?.let {
            stringResource(
                R.string.settings_look_owner_busy,
                CameraOwner.short(it.sessionId),
                CameraOwner.clock(it.since),
            )
        } ?: stringResource(R.string.settings_look_owner_free),
        onClick = {
            CameraOwner.release(context)
            owner = CameraOwner.read(context)
        },
    )
    SwitchPreference(
        title = stringResource(R.string.settings_look_sheet),
        summary = stringResource(R.string.settings_look_sheet_summary),
        checked = VideoLooks.sheet,
        onCheckedChange = { VideoLooks.setSheet(context, it) },
    )
    ArrowSlider(
        title = stringResource(R.string.settings_look_interval),
        summary = stringResource(R.string.settings_look_interval_summary, VideoLooks.intervalMs),
        value = VideoLooks.intervalMs.toFloat(),
        onValueChange = { VideoLooks.setInterval(context, it.roundToInt()) },
        valueRange = VideoLooks.intervalRange,
        // 连续滑动: 吸附点只帮着停到常见的那几个数上, 中间的值照样给
        steps = 0,
        showKeyPoints = true,
        keyPoints = VideoLooks.intervalKeyPoints,
        magnetThreshold = VideoLooks.INTERVAL_MAGNET,
        unit = "ms",
        inputSummary = stringResource(
            R.string.settings_look_interval_dialog,
            VideoLooks.intervalRange.start.toInt(),
            VideoLooks.intervalRange.endInclusive.toInt(),
        ),
        inputLabel = "ms",
        inputFilter = { text -> text.filter(Char::isDigit) },
        inputValueRange = VideoLooks.intervalRange,
        onInputConfirm = { raw -> raw.toIntOrNull()?.let { VideoLooks.setInterval(context, it) } },
    )
    ArrowSlider(
        title = stringResource(R.string.settings_look_count),
        summary = stringResource(R.string.settings_look_count_summary, VideoLooks.count),
        value = VideoLooks.count.toFloat(),
        onValueChange = { VideoLooks.setCount(context, it.roundToInt()) },
        valueRange = VideoLooks.countRange,
        // 整数: 两端之间每一个数都是一个可选值 (Compose 那个 steps 的算法)
        steps = (VideoLooks.countRange.endInclusive.toInt() - 2).coerceAtLeast(0),
        showKeyPoints = false,
        inputLabel = "frames",
        inputFilter = { text -> text.filter(Char::isDigit) },
        inputValueRange = VideoLooks.countRange,
        onInputConfirm = { raw -> raw.toIntOrNull()?.let { VideoLooks.setCount(context, it) } },
    )
    ArrowSlider(
        title = stringResource(R.string.settings_look_quality),
        summary = stringResource(R.string.settings_look_quality_summary, VideoLooks.pixels),
        value = VideoLooks.level.toFloat(),
        onValueChange = { VideoLooks.setLevel(context, it.roundToInt().coerceIn(0, last)) },
        valueRange = 0f..last.toFloat(),
        steps = (levels.size - 2).coerceAtLeast(0),
        showKeyPoints = true,
        keyPoints = levels.indices.map { it.toFloat() },
        displayFormatter = { levelNames[it.roundToInt().coerceIn(0, last)] },
        inputSummary = levelNames.joinToString(" / "),
        inputLabel = "px",
        inputInitialValue = VideoLooks.pixels.toString(),
        inputFilter = { text -> text.filter(Char::isDigit) },
        inputValueRange = levels.first().second.toFloat()..levels.last().second.toFloat(),
        onInputConfirm = { raw ->
            val typed = raw.toIntOrNull() ?: 0
            VideoLooks.setLevel(context, levels.indices.minBy { abs(levels[it].second - typed) })
        },
        // 改完立刻让相机按新的一档重开: 抓帧的尺寸是开相机那一刻定死的, 不重开就要等下一次
        onValueChangeFinished = { scope.launch { LwCamera.reapply(context) } },
    )
    // 一段话说明这一半与那一半: 与上面截图那两条同一个口径 (超预算的图会在 host 那边重编码一次)
    Column(modifier = Modifier.fillMaxWidth().padding(UiSpacing.Large)) {
        Text(
            text = stringResource(R.string.settings_look_note),
            style = MiuixTheme.textStyles.footnote1,
            color = colorScheme.onSurfaceVariantSummary,
        )
    }
}

/**
 * 一屏画面交给模型之前要过的两条预算: 先按**像素**缩到一个尺寸, 再按**字节**缩到装得下
 *
 * 两条都用滑块而不是下拉, 但形状不一样, 因为它们要对的数字性质不一样:
 *
 * - **像素那条是三档**, 滑块就只有三个位置。那三个数分别对应 dsh 的 `low` / 缺省 / DeepSeek 那头
 *   处理图片的预算, 中间的值没有对应的预算可言, 而越过那条路由的预算会让整个模型请求失败 (设备上
 *   编不了图) —— 所以打字也只会落到最接近的一档
 * - **字节那条是连续的**, 中间那几个吸附点把 256 KiB 到 1 MiB 三等分。它是连续的是因为要对齐的数字
 *   在 `settings.yaml` 里, 那个数可以是任何一个, 而滑块只负责给常见的几个, 真要对上就点标题那一行打字
 *
 * **一句话分清楚两半账**: 这两条给的都是 **app 这一半** —— 截图在产生时缩到多少, 而路由那一半
 * (`imagePixelBudget` / `imageMaxBytes`) 在 dsh 自己的 `settings.yaml` 里, app 读不到也写不到。app 这一半
 * 高于路由那一半不但没用, 还会把注定被拒的图交出去, 所以**两条滑块的上端都停在路由缺省那个数**
 * (像素那条的"高"档是唯一的例外, 见上), 而**打字**能给的更宽 —— 那是给"路由也一起调高了"的人留的口子
 *
 * 两条都写着那句"超了会失败": 这不是吓唬, 是这台设备上真实的下场 (见 `Picture` 的注释)
 */
@Composable
private fun ScreenshotItems() {
    val context = LocalContext.current
    val levels = ScreenshotBudget.levels
    val last = levels.lastIndex
    val levelNames = levels.map { stringResource(it.first, it.second) }
    // 指代不明时自动附图 (批次 4 的需求 9): 这一条要**排在两条预算前面**, 因为它管的是"要不要截图",
    // 而下面两条管的是"截图产生时缩到多大"。开关的值由宿主插件在投递一句话之前问一次 (它读不到应用
    // 这一侧的偏好, 走的是 `screenshot op=status`)
    SwitchPreference(
        title = stringResource(R.string.settings_screenshot_auto),
        summary = stringResource(R.string.settings_screenshot_auto_summary),
        checked = ScreenshotBudget.autoShot,
        onCheckedChange = { ScreenshotBudget.setAutoShot(context, it) },
    )
    ArrowSlider(
        title = stringResource(R.string.settings_screenshot_budget),
        summary = stringResource(R.string.settings_screenshot_budget_summary),
        value = ScreenshotBudget.index.toFloat(),
        onValueChange = { ScreenshotBudget.set(context, it.roundToInt().coerceIn(0, last)) },
        valueRange = 0f..last.toFloat(),
        // 三档 = 端点之间只有一个离散点, 这是 Compose 那个 steps 的算法
        steps = (levels.size - 2).coerceAtLeast(0),
        showKeyPoints = true,
        keyPoints = levels.indices.map { it.toFloat() },
        displayFormatter = { levelNames[it.roundToInt().coerceIn(0, last)] },
        // 打字给的是像素数, 但只落到最接近的一档, 所以对话框里把那三档列出来
        inputSummary = levelNames.joinToString(" / "),
        inputLabel = "px",
        inputInitialValue = ScreenshotBudget.pixels.toString(),
        inputFilter = { text -> text.filter(Char::isDigit) },
        inputValueRange = levels.first().second.toFloat()..levels.last().second.toFloat(),
        onInputConfirm = { raw ->
            val typed = raw.toIntOrNull() ?: 0
            ScreenshotBudget.set(
                context,
                levels.indices.minBy { abs(levels[it].second - typed) },
            )
        },
    )
    ArrowSlider(
        title = stringResource(R.string.settings_screenshot_bytes),
        summary = stringResource(R.string.settings_screenshot_bytes_summary, ScreenshotBudget.bytes),
        value = ScreenshotBudget.kib,
        onValueChange = { ScreenshotBudget.setBytes(context, it.roundToInt()) },
        valueRange = ScreenshotBudget.byteRange,
        // 连续滑动: 吸附交给 keyPoints 与 magnetThreshold, 设了 steps 反而滑不到中间的值
        steps = 0,
        showKeyPoints = true,
        keyPoints = ScreenshotBudget.byteKeyPoints,
        magnetThreshold = ScreenshotBudget.BYTE_MAGNET,
        unit = "KiB",
        // 打字能给的比滑块宽: 滑块上的每个值都该是能过那条路由的, 而打字是配另一条路由用的
        inputSummary = stringResource(
            R.string.settings_screenshot_bytes_dialog,
            ScreenshotBudget.byteRange.endInclusive.toInt(),
            ScreenshotBudget.byteInputRange.endInclusive.toInt(),
        ),
        inputLabel = "KiB",
        inputFilter = { text -> text.filter(Char::isDigit) },
        inputValueRange = ScreenshotBudget.byteInputRange,
        onInputConfirm = { raw ->
            raw.toIntOrNull()?.let { ScreenshotBudget.setBytes(context, it) }
        },
    )
}

/**
 * 「模式与模型」那一行 (3.0.2 需求 2)
 *
 * 只有一行: 视频模式用哪一个模型。点开是候选列表 (宿主写的 model-catalog.json, 与
 * `lw.ps1 -Method model` 量到的是同一份), 目录取不到就退化为两个文本框 —— 不假装有列表
 */
@Composable
private fun ModeItems() {
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    var dialog by remember { mutableStateOf(false) }
    var endpoint by remember { mutableStateOf(false) }
    // 存完重画那一段 (与 SyncSetting.revision 同一个做法)
    val snapshot = remember(ModeModel.revision) { ModeModel.snapshot(context) }
    ArrowPreference(
        title = stringResource(R.string.settings_mode_model),
        // 配了自建端点时这一行说的是它 —— 那一档下"从目录里挑的那一对"不生效, 遮着不说才是骗人
        summary = if (snapshot.endpointSet) {
            stringResource(R.string.settings_mode_endpoint_using, snapshot.endpointModel)
        } else {
            stringResource(
                R.string.settings_mode_model_summary,
                if (snapshot.followsCurrent) {
                    stringResource(R.string.settings_mode_model_follow)
                } else {
                    "${snapshot.videoProvider} / ${snapshot.videoModel}"
                },
            )
        },
        onClick = {
            haptic.contextClick()
            dialog = true
        },
    )
    // 「添加模型」那一行 (2026-10-16 主人: "视频模式选择的 llm 的 url, api 等放到视频模式的设置里";
    // 2026-10-16 主人后来把这一行的名字从「自建端点」改成「添加模型」)
    ArrowPreference(
        title = stringResource(R.string.settings_mode_endpoint),
        summary = if (snapshot.endpointKeySet) {
            stringResource(
                R.string.settings_mode_endpoint_summary,
                snapshot.endpointUrl.ifEmpty { "<unset>" },
                snapshot.endpointModel.ifEmpty { "<unset>" },
                ModeModel.maskedKey(snapshot.endpointSecret),
            )
        } else {
            stringResource(R.string.settings_mode_endpoint_none)
        },
        onClick = {
            haptic.contextClick()
            endpoint = true
        },
    )
    if (dialog) ModeModelDialog(onDismiss = { dialog = false })
    if (endpoint) ModeEndpointDialog(onDismiss = { endpoint = false })
}

/**
 * 「添加模型」的对话框: 接口地址 / API Key / 模型名 (三个文本框, 骨架照 [SpeakTextFieldDialog])
 *
 * **每个框上面那一行小字说清填什么** (主人 2026-10-16: "说清楚哪一空填什么信息"): 接口地址是
 * http(s) 地址 (一般带 /v1), API Key 可以留空, 模型名是接口那边认的 id —— 三个框原来没有标题,
 * 只靠对话框那一句说明去猜哪一行是哪一个
 *
 * 它写进 `lw/mode-model.json` 的 `endpoint` 段; 宿主那一侧把这一段**挂成 pi-ai 的一条真路由**
 * (`luwi-video`, 见 3.0.3 施工单), 于是视频模式那一次请求就走这个端点。两条要说清的:
 * 那条路由**也出现在 dsh 自己的模型选择器里** (名字带「Luwi 视频模式」), 以及 API Key 存在这一份
 * 文件里 (0600, 与对端口令同一个存法) —— 界面只出打码形态
 */
@Composable
private fun ModeEndpointDialog(onDismiss: () -> Unit) {
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    val snapshot = remember(ModeModel.revision) { ModeModel.snapshot(context) }
    InputDialog(
        show = true,
        title = stringResource(R.string.settings_mode_endpoint),
        summary = stringResource(R.string.settings_mode_endpoint_note),
        onDismissRequest = onDismiss,
    ) {
        val screenHeight = LocalConfiguration.current.screenHeightDp
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(max = (screenHeight * 0.5f).dp)
                .verticalScroll(rememberScrollState()),
        ) {
            var url by rememberSaveable(ModeModel.revision) { mutableStateOf(snapshot.endpointUrl) }
            var secret by rememberSaveable(ModeModel.revision) { mutableStateOf(snapshot.endpointSecret) }
            var model by rememberSaveable(ModeModel.revision) { mutableStateOf(snapshot.endpointModel) }
            SuperTextField(
                label = stringResource(R.string.settings_mode_endpoint_url_note),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 4.dp),
                value = url,
                onValueChange = { url = it },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Next),
            )
            SuperTextField(
                label = stringResource(R.string.settings_mode_endpoint_key_note),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 4.dp),
                value = secret,
                onValueChange = { secret = it },
                singleLine = true,
                // 与「说话」那一段的 API Key 同一个做法: 界面上是圆点, 明文只在文件里
                visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
            )
            SuperTextField(
                label = stringResource(R.string.settings_mode_endpoint_model_note),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = 8.dp),
                value = model,
                onValueChange = { model = it },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
            )
            TextButton(
                text = stringResource(R.string.button_confirm),
                onClick = {
                    haptic.confirm()
                    val problem = ModeModel.setEndpoint(context, url, secret, model)
                    if (problem != null) Toast.makeText(context, problem, Toast.LENGTH_SHORT).show()
                },
                modifier = Modifier.fillMaxWidth(),
                colors = ButtonDefaults.textButtonColorsPrimary(),
            )
            if (snapshot.endpointSet) {
                ArrowPreference(
                    title = stringResource(R.string.settings_mode_endpoint_off),
                    summary = stringResource(R.string.settings_mode_endpoint_off_summary),
                    onClick = {
                        haptic.contextClick()
                        ModeModel.clearEndpoint(context)
                    },
                )
            }
        }
        TextButton(
            text = stringResource(R.string.button_cancel),
            onClick = {
                haptic.contextClick()
                onDismiss()
            },
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

/**
 * 「视频模式使用的模型」的对话框 (骨架照 [WidgetSlotDialog]: 半屏上限 + 竖向滚动)
 *
 * 第一条永远是「跟随当前模型」, 其后是宿主目录里的候选; 打开那一下写一个"现在刷一次"的记号
 * (与余额那条同一个形状), 宿主本来就有的那条 3 s 轮询看见就刷。目录取不到 (宿主没写过 /
 * 还没刷出来 / items 为空) 就退化为两个文本框, **不假装有列表**
 */
@Composable
private fun ModeModelDialog(onDismiss: () -> Unit) {
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    var catalog by remember { mutableStateOf<LwModel.Catalog?>(null) }
    LaunchedEffect(Unit) {
        catalog = withContext(Dispatchers.IO) {
            LwModel.request(context)
            // 记号要等宿主的一个轮询才变成新目录: 最多等 3 s, 每 500 ms 读一次
            repeat(6) {
                LwModel.snapshot(context)?.takeIf { it.ok && it.items.isNotEmpty() }
                    ?.let { found -> return@withContext found }
                delay(500)
            }
            LwModel.snapshot(context)
        }
    }
    val snapshot = remember(ModeModel.revision) { ModeModel.snapshot(context) }
    // 目录要么整份可用 (有候选), 要么整个退回手填 —— "半份目录"不拿来假装是列表
    val listed = catalog?.takeIf { it.ok && it.items.isNotEmpty() }
    InputDialog(
        show = true,
        title = stringResource(R.string.settings_mode_model),
        summary = stringResource(R.string.settings_section_look_summary),
        onDismissRequest = onDismiss,
    ) {
        val screenHeight = LocalConfiguration.current.screenHeightDp
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(max = (screenHeight * 0.5f).dp)
                .verticalScroll(rememberScrollState()),
        ) {
            val follow = snapshot.followsCurrent
            ArrowPreference(
                title = stringResource(R.string.settings_mode_model_follow),
                summary = if (follow) "现在就是它" else "退出视频模式后与平时用同一个模型",
                onClick = {
                    haptic.confirm()
                    ModeModel.setVideo(context, "", "")
                },
            )
            if (listed == null) {
                ArrowPreference(
                    title = stringResource(R.string.settings_mode_model_none),
                    summary = if (catalog == null) "宿主还没写过目录" else "宿主这一次没取到目录",
                )
                // 两个文本框: 提供方与模型名, 与文件里那两个键一一对应
                var provider by rememberSaveable(ModeModel.revision) { mutableStateOf(snapshot.videoProvider) }
                var model by rememberSaveable(ModeModel.revision) { mutableStateOf(snapshot.videoModel) }
                SuperTextField(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 4.dp),
                    value = provider,
                    onValueChange = { provider = it },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
                )
                SuperTextField(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(bottom = 8.dp),
                    value = model,
                    onValueChange = { model = it },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                )
                TextButton(
                    text = stringResource(R.string.button_confirm),
                    onClick = {
                        haptic.confirm()
                        val problem = ModeModel.setVideo(context, provider, model)
                        if (problem != null) Toast.makeText(context, problem, Toast.LENGTH_SHORT).show()
                    },
                    modifier = Modifier.fillMaxWidth(),
                    colors = ButtonDefaults.textButtonColorsPrimary(),
                )
            } else {
                listed.items.forEach { item ->
                    val chosen = !snapshot.followsCurrent &&
                        snapshot.videoProvider == item.provider &&
                        snapshot.videoModel == item.model
                    ArrowPreference(
                        title = item.label,
                        summary = if (chosen) {
                            "现在用它"
                        } else {
                            "${item.provider} / ${item.model}"
                        },
                        onClick = {
                            haptic.confirm()
                            ModeModel.setVideo(context, item.provider, item.model)
                        },
                    )
                }
            }
        }
        TextButton(
            text = stringResource(R.string.button_cancel),
            onClick = {
                haptic.contextClick()
                onDismiss()
            },
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

/**
 * 朗读: 音色与语速
 *
 * 这两件事与"引擎是谁、要不要下语音包"是两半账: **引擎与语音包只能去系统的「文字转语音输出」那
 * 一页换** (应用改不了别人家的引擎), 而"用这条引擎的哪个中文音色"与"多快"应用这一侧就能定 ——
 * 于是这里直接调, 那一页留一个跳转
 *
 * 音色那一串是**引擎报上来的**, 不是这一页写死的字符串, 所以名字跟着引擎走; 引擎还没起来时
 * 只显示一句"还没就绪", 不假装列了一张空表
 *
 * 语速默认**跟随系统**: 跟随的时候我们一个数都不设, 系统里调的就是生效的。拖一下滑块 = 要一个
 * 具体的数, 于是自动改成不跟随 (拖动这个动作本身就是"我要自己定")
 */
@Composable
private fun SpeakItems() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var voices by remember { mutableStateOf<List<Voice>?>(null) }
    var speaking by remember { mutableStateOf(false) }
    // 要打字的那几行 (API 四项 + Edge 的自定义音色): 一次开一个
    var editing by remember { mutableStateOf<SpeakText?>(null) }
    // 引擎初始化要几百毫秒, 不能在组合里做: 放到 IO 上, 回来了再画音色那一段
    LaunchedEffect(Unit) {
        voices = withContext(Dispatchers.IO) { LwSpeak.chineseVoices(context) }
    }
    // 关掉朗读: 只关"回答落定就自动念"那条链, 手动让模型念 (lw_speak) 与下面那个试听不受影响 ——
    // 有时就是不想要它出声, 而"要它念一句"仍然该是能做到的
    SwitchPreference(
        title = stringResource(R.string.settings_speak_auto),
        summary = stringResource(R.string.settings_speak_auto_summary),
        checked = SpeakSettings.readAloud,
        onCheckedChange = { SpeakSettings.setReadAloud(context, it) },
    )
    SwitchPreference(
        title = stringResource(R.string.settings_speak_follow),
        summary = stringResource(R.string.settings_speak_follow_summary),
        checked = SpeakSettings.followsSystem,
        onCheckedChange = { SpeakSettings.setFollowsSystem(context, it) },
    )
    ArrowSlider(
        title = stringResource(R.string.settings_speak_rate),
        summary = if (SpeakSettings.followsSystem) {
            stringResource(R.string.settings_speak_rate_following)
        } else {
            stringResource(R.string.settings_speak_rate_summary, SpeakSettings.rate)
        },
        value = SpeakSettings.rate,
        onValueChange = { SpeakSettings.setRate(context, it) },
        valueRange = SpeakSettings.range,
        // 连续滑动: 吸附点只帮着停到好看的那几个数上, 中间的值照样给
        steps = 0,
        showKeyPoints = true,
        keyPoints = SpeakSettings.keyPoints,
        magnetThreshold = SpeakSettings.MAGNET,
        displayFormatter = { "%.2f x".format(it) },
        // 打字给的是精确倍数: 耳朵认的那个数常常落在两个吸附点之间
        inputSummary = stringResource(
            R.string.settings_speak_rate_dialog,
            SpeakSettings.range.start,
            SpeakSettings.range.endInclusive,
        ),
        inputLabel = "x",
        inputInitialValue = "%.2f".format(SpeakSettings.rate),
        inputValueRange = SpeakSettings.range,
        onInputConfirm = { raw -> raw.toFloatOrNull()?.let { SpeakSettings.setRate(context, it) } },
    )

    // 引擎四条: 系统那条即时但只有它自己的音色; 自带那条能换音色 (主人自己放模型) 但慢一截;
    // Edge 那条免费、在线、不要密钥; API 那条要自己填地址与密钥
    val onDevice = SpeakSettings.engine == SpeakSettings.Engine.ON_DEVICE
    val edge = SpeakSettings.usesEdge()
    val api = SpeakSettings.engine == SpeakSettings.Engine.API
    // 第五条 (2026-11-15, 2.8.1 #5): DeepSeek 官方 TTS —— **登录即可用**, 不填地址也不填密钥
    val deepseek = SpeakSettings.usesDeepseek()
    ArrowPreference(
        title = stringResource(R.string.settings_speak_engine_system),
        summary = stringResource(
            if (!onDevice) R.string.settings_speak_voice_current else R.string.settings_speak_voice_pick,
        ),
        onClick = { SpeakSettings.setEngine(context, SpeakSettings.Engine.SYSTEM) },
    )
    ArrowPreference(
        title = stringResource(R.string.settings_speak_engine_on_device),
        summary = when {
            onDevice && SpeakSettings.model != null -> stringResource(
                R.string.settings_speak_engine_on_device_using,
                SpeakSettings.model.orEmpty(),
            )

            onDevice -> stringResource(R.string.settings_speak_engine_on_device_pick)

            else -> stringResource(R.string.settings_speak_engine_on_device_summary)
        },
        onClick = { SpeakSettings.setEngine(context, SpeakSettings.Engine.ON_DEVICE) },
    )
    ArrowPreference(
        title = stringResource(R.string.settings_speak_engine_edge),
        summary = if (edge) {
            stringResource(R.string.settings_speak_engine_edge_using, SpeakSettings.edgeVoice)
        } else {
            stringResource(R.string.settings_speak_engine_edge_summary)
        },
        onClick = { SpeakSettings.setEngine(context, SpeakSettings.Engine.EDGE) },
    )
    ArrowPreference(
        title = stringResource(R.string.settings_speak_engine_api),
        summary = when {
            api && SpeakSettings.apiUrl.isNotBlank() ->
                stringResource(R.string.settings_speak_engine_api_using, SpeakSettings.apiModel)

            api -> stringResource(R.string.settings_speak_engine_api_pick)

            else -> stringResource(R.string.settings_speak_engine_api_summary)
        },
        onClick = { SpeakSettings.setEngine(context, SpeakSettings.Engine.API) },
    )
    ArrowPreference(
        title = stringResource(R.string.settings_speak_engine_deepseek),
        summary = if (deepseek) {
            val label = LwDeepseekSpeech.VOICES
                .firstOrNull { it.first == SpeakSettings.deepseekVoice }
                ?.second
                ?: SpeakSettings.deepseekVoice
            stringResource(R.string.settings_speak_engine_deepseek_using, label)
        } else {
            stringResource(R.string.settings_speak_engine_deepseek_summary)
        },
        onClick = { SpeakSettings.setEngine(context, SpeakSettings.Engine.DEEPSEEK) },
    )

    if (onDevice) {
        // 自己放进来的音色: 目录里有什么就列什么, 用不了的连原因一起列出来
        var models by remember { mutableStateOf<List<LwTts.Voice>?>(null) }
        val rescan: () -> Unit = {
            scope.launch { models = withContext(Dispatchers.IO) { LwTts.list(context) } }
        }
        LaunchedEffect(Unit) { rescan() }
        val listed = models
        when {
            listed == null -> ArrowPreference(
                title = stringResource(R.string.settings_speak_models),
                summary = stringResource(R.string.settings_speak_models_scanning),
                onClick = rescan,
            )

            listed.isEmpty() -> ArrowPreference(
                title = stringResource(R.string.settings_speak_models),
                summary = stringResource(R.string.settings_speak_models_none, LwTts.root(context).absolutePath),
                onClick = rescan,
            )

            else -> listed.forEach { voice ->
                ArrowPreference(
                    title = voice.name,
                    summary = when {
                        !voice.usable -> voice.problem.orEmpty()
                        SpeakSettings.model == voice.name -> stringResource(R.string.settings_speak_voice_current)
                        else -> stringResource(
                            R.string.settings_speak_models_usable,
                            voice.family?.label.orEmpty(),
                        )
                    },
                    onClick = { if (voice.usable) SpeakSettings.setModel(context, voice.name) },
                )
            }
        }
        // 目录路径要显示出来: 不然没人知道该把模型拷到哪, 也没法自己核对
        ArrowPreference(
            title = stringResource(R.string.settings_speak_models_directory),
            summary = stringResource(R.string.settings_speak_models_directory_summary, LwTts.root(context).absolutePath),
            onClick = rescan,
        )
        // 音量: 放在这一段里, 因为它只对自带这条引擎有意义 —— 系统那条的增益在引擎自己手里, 应用
        // 这一侧没有 API 能碰, 所以换到上面那条引擎时这一行干脆不出现, 而不是留个拖了没反应的滑块
        //
        // 基准是**这条音色本来的电平**: 100% 一个增益都不加, 100 往上才是加。这不是拍脑袋的刻度,
        // 是 2026-10-06 在开发机上量出来的 (见 SpeakSettings 那一段注释)
        val hint = stringResource(
            when {
                SpeakSettings.volume <= 0f -> R.string.settings_speak_volume_hint_muted
                SpeakSettings.volume <= SpeakSettings.VOLUME_UNITY ->
                    R.string.settings_speak_volume_hint_unity

                else -> R.string.settings_speak_volume_hint_boosted
            },
        )
        ArrowSlider(
            title = stringResource(R.string.settings_speak_volume),
            summary = stringResource(R.string.settings_speak_volume_summary, SpeakSettings.volume.toInt(), hint),
            value = SpeakSettings.volume,
            onValueChange = { SpeakSettings.setVolume(context, it) },
            valueRange = SpeakSettings.volumeRange,
            // 连续滑动: 吸附点只帮着停到好看的那几个数上 (100% 与 300% 都在里面)
            steps = 0,
            showKeyPoints = true,
            keyPoints = SpeakSettings.volumeKeyPoints,
            magnetThreshold = SpeakSettings.MAGNET,
            displayFormatter = { "${it.toInt()}%" },
            inputSummary = stringResource(
                R.string.settings_speak_volume_dialog,
                SpeakSettings.volumeRange.start.toInt(),
                SpeakSettings.volumeRange.endInclusive.toInt(),
            ),
            inputLabel = "%",
            inputInitialValue = SpeakSettings.volume.toInt().toString(),
            inputValueRange = SpeakSettings.volumeRange,
            onInputConfirm = { raw -> raw.toFloatOrNull()?.let { SpeakSettings.setVolume(context, it) } },
        )
    } else if (edge) {
        // Edge 那条: 音色是它在线的那几个, 点一个就用; 还能自己填名字 (它那边有几百条)
        LwEdgeSpeech.VOICES.forEach { (name, label) ->
            ArrowPreference(
                title = label,
                summary = stringResource(
                    if (SpeakSettings.edgeVoice == name) R.string.settings_speak_voice_current
                    else R.string.settings_speak_voice_pick,
                ),
                onClick = { SpeakSettings.setEdgeVoice(context, name) },
            )
        }
        ArrowPreference(
            title = stringResource(R.string.settings_speak_edge_custom),
            summary = SpeakSettings.edgeVoice,
            onClick = { editing = SpeakText.EDGE_VOICE },
        )
        // 响度不在应用手里: 这一行说实话, 点它去系统声音设置 (媒体音量在那里)
        ArrowPreference(
            title = stringResource(R.string.settings_speak_volume),
            summary = stringResource(R.string.settings_speak_online_volume),
            onClick = { openSoundSettings(context) },
        )
        // 检测那一条 (2026-10-20): 微软换令牌算法时这条链会静默失效, 所以给一个当场能问的地方 ——
        // 它走完整握手 + 合成一句短话 (只收不播), 回执说清用的是本地还是远端令牌
        var checking by remember { mutableStateOf(false) }
        ArrowPreference(
            title = stringResource(R.string.settings_speak_edge_probe),
            summary = stringResource(R.string.settings_speak_edge_probe_summary),
            onClick = {
                if (checking) return@ArrowPreference
                checking = true
                scope.launch {
                    val answer = withContext(Dispatchers.IO) { runCatching { LwSpeak.probeEdge() } }
                    checking = false
                    val line = answer.fold(
                        onSuccess = { probe ->
                            if (probe.bool("ok", false)) {
                                context.getString(
                                    R.string.settings_speak_edge_probe_ok,
                                    probe.int("ms", 0),
                                    probe.stringOrNull("token") ?: "local",
                                )
                            } else {
                                context.getString(
                                    R.string.settings_speak_edge_probe_failed,
                                    probe.stringOrNull("detail") ?: "no detail",
                                )
                            }
                        },
                        onFailure = { it.message ?: it.toString() },
                    )
                    Toast.makeText(context, line, Toast.LENGTH_LONG).show()
                }
            },
        )
    } else if (api) {
        // API 那条: 地址与密钥是钥匙, 模型与音色是给服务看的
        ArrowPreference(
            title = stringResource(R.string.settings_speak_api_url),
            summary = if (SpeakSettings.apiUrl.isBlank()) {
                stringResource(R.string.settings_speak_api_url_empty)
            } else {
                stringResource(R.string.settings_speak_api_url_value, SpeakSettings.apiUrl)
            },
            onClick = { editing = SpeakText.API_URL },
        )
        ArrowPreference(
            title = stringResource(R.string.settings_speak_api_key),
            summary = stringResource(
                if (SpeakSettings.apiKey.isBlank()) R.string.settings_speak_api_key_empty
                else R.string.settings_speak_api_key_set,
            ),
            onClick = { editing = SpeakText.API_KEY },
        )
        ArrowPreference(
            title = stringResource(R.string.settings_speak_api_model),
            summary = SpeakSettings.apiModel,
            onClick = { editing = SpeakText.API_MODEL },
        )
        // 音色库 (2026-10-25): 设计出来的音色登记在 `$DSH_HOME/lw/tts-voices.json`, **agent 写、应用只读**
        // (见 LwApiVoices)。这里读出来逐个列出, 文件一改就自动重读 —— 不用重启 host, 也不用退回上一页
        var library by remember { mutableStateOf<LwApiVoices.Snapshot?>(null) }
        val rescan: () -> Unit = {
            scope.launch { library = withContext(Dispatchers.IO) { LwApiVoices.read(context) } }
        }
        LaunchedEffect(Unit) { rescan() }
        DisposableEffect(Unit) {
            val watch = LwApiVoices.Watch { rescan() }
            watch.start(context)
            onDispose { watch.stop() }
        }
        val listed = library
        when {
            listed == null -> ArrowPreference(
                title = stringResource(R.string.settings_speak_api_voices),
                summary = stringResource(R.string.settings_speak_api_voices_scanning),
                onClick = rescan,
            )

            listed.entries.isEmpty() -> ArrowPreference(
                title = stringResource(R.string.settings_speak_api_voices),
                summary = if (listed.note.isBlank()) {
                    stringResource(R.string.settings_speak_api_voices_none)
                } else {
                    stringResource(R.string.settings_speak_api_voices_broken, listed.note)
                },
                onClick = rescan,
            )

            else -> {
                listed.entries.forEach { entry ->
                    val suffix = buildString {
                        if (entry.model.isNotBlank()) {
                            append(" · ")
                            append(context.getString(R.string.settings_speak_api_voice_model, entry.model))
                        }
                        if (SpeakSettings.apiVoice == entry.id) {
                            append(" · ")
                            append(context.getString(R.string.settings_speak_voice_current))
                        }
                    }
                    ArrowPreference(
                        title = entry.display,
                        summary = entry.id + suffix,
                        onClick = { SpeakSettings.setApiVoice(context, entry.id) },
                    )
                }
                // 路径与条数也得露出来: 不然没人知道该把登记表放哪, 也看不出"只读到了几条"
                ArrowPreference(
                    title = stringResource(R.string.settings_speak_api_voices),
                    summary = stringResource(
                        R.string.settings_speak_api_voices_summary,
                        LwApiVoices.file(context).absolutePath,
                        listed.entries.size,
                    ) + if (listed.note.isBlank()) "" else "\n${listed.note}",
                    onClick = rescan,
                )
            }
        }
        ArrowPreference(
            title = stringResource(R.string.settings_speak_api_voice),
            summary = SpeakSettings.apiVoice,
            onClick = { editing = SpeakText.API_VOICE },
        )
        ArrowPreference(
            title = stringResource(R.string.settings_speak_volume),
            summary = stringResource(R.string.settings_speak_online_volume),
            onClick = { openSoundSettings(context) },
        )
    } else if (deepseek) {
        // DeepSeek 官方那条 (2026-11-15, 2.8.1 #5): 这一页只定音色 —— 地址与密钥都在宿主那边 (账号那枚
        // 令牌不出宿主进程), 所以这里没有输入框, 只有"登录着没有"与两个官方音色。没登录不是死路:
        // 念的时候宿主会回一句"还没登录", 与本段第一行说的是同一件事
        val signedIn = PortalAccount.phase == AccountPhase.SIGNED_IN
        ArrowPreference(
            title = stringResource(R.string.settings_speak_deepseek_account),
            summary = when (PortalAccount.phase) {
                AccountPhase.SIGNED_IN -> stringResource(
                    R.string.settings_speak_deepseek_signed_in,
                    PortalAccount.label.ifBlank { "DeepSeek" },
                )

                AccountPhase.SIGNED_OUT -> stringResource(R.string.settings_speak_deepseek_signed_out)
                else -> stringResource(R.string.settings_speak_deepseek_login_unknown)
            },
            // 点一下现问一次 (页面在就答; 页面还没起来时它自己也有一句"界面还没起来")
            onClick = { PortalAccount.refresh() },
        )
        if (!signedIn) {
            // 没登录时把话说全: 这条引擎的音源在官方那侧, 没有本地兜底
            ArrowPreference(
                title = stringResource(R.string.settings_speak_deepseek_where),
                summary = stringResource(R.string.settings_speak_deepseek_where_summary),
                onClick = { PortalAccount.refresh() },
            )
        }
        LwDeepseekSpeech.VOICES.forEach { (id, label) ->
            ArrowPreference(
                title = label,
                summary = if (SpeakSettings.deepseekVoice == id) {
                    stringResource(R.string.settings_speak_voice_current)
                } else {
                    stringResource(R.string.settings_speak_voice_pick)
                },
                onClick = { SpeakSettings.setDeepseekVoice(context, id) },
            )
        }
        // 响度与节奏都不在应用手里: 这一行说实话, 点它去系统声音设置 (媒体音量在那里)
        ArrowPreference(
            title = stringResource(R.string.settings_speak_volume),
            summary = stringResource(R.string.settings_speak_deepseek_volume),
            onClick = { openSoundSettings(context) },
        )
    } else {
        // 系统那条也有音量这回事, 只是它不由应用定: 给一句实话, 而不是一个拖不动的控件
        ArrowPreference(
            title = stringResource(R.string.settings_speak_volume),
            summary = stringResource(R.string.settings_speak_volume_system),
            onClick = { openTtsSettings(context) },
        )
        val listed = voices
        when {
            listed == null -> ArrowPreference(
                title = stringResource(R.string.settings_speak_voice),
                summary = stringResource(R.string.settings_speak_voice_unknown),
                onClick = {
                    scope.launch {
                        voices = withContext(Dispatchers.IO) { LwSpeak.chineseVoices(context) }
                    }
                },
            )

            listed.isEmpty() -> ArrowPreference(
                title = stringResource(R.string.settings_speak_voice),
                summary = stringResource(R.string.settings_speak_voice_none),
                onClick = { openTtsSettings(context) },
            )

            else -> {
                // 引擎自带的那个也列出来: 选过别的之后要能回到它
                ArrowPreference(
                    title = stringResource(R.string.settings_speak_voice_default),
                    summary = stringResource(
                        if (SpeakSettings.voice == null) R.string.settings_speak_voice_current
                        else R.string.settings_speak_voice_pick,
                    ),
                    onClick = { SpeakSettings.setVoice(context, null) },
                )
                listed.forEach { voice ->
                    ArrowPreference(
                        title = voiceLabel(voice),
                        summary = stringResource(
                            if (SpeakSettings.voice == LwSpeak.voiceKey(voice)) R.string.settings_speak_voice_current
                            else R.string.settings_speak_voice_pick,
                        ),
                        onClick = { SpeakSettings.setVoice(context, LwSpeak.voiceKey(voice)) },
                    )
                }
            }
        }
    }
    // 引擎与语音包只能去系统那一页: 这里给的是跳转, 而不是一个做不到的下拉 (那两条在线引擎与
    // 那一页无关, 所以选着它们时不摆这一行)
    if (!edge && !api) {
        ArrowPreference(
            title = stringResource(R.string.settings_speak_system),
            summary = stringResource(R.string.settings_speak_system_summary),
            onClick = { openTtsSettings(context) },
        )
    }
    // 试听: 音色与语速是耳朵判断的东西, 看一眼数字没有意义 —— 而**正在念的时候这一行就是停止**,
    // 不然一段长回答只能等它念完 (两条引擎都停得下来, 见 LwSpeak.stop)
    ArrowPreference(
        title = stringResource(if (speaking) R.string.settings_speak_stop else R.string.settings_speak_preview),
        summary = stringResource(
            if (speaking) R.string.settings_speak_previewing else R.string.settings_speak_preview_summary,
        ),
        onClick = {
            if (speaking) {
                scope.launch { withContext(Dispatchers.IO) { runCatching { LwSpeak.stop() } } }
                return@ArrowPreference
            }
            speaking = true
            scope.launch {
                val answer = withContext(Dispatchers.IO) { runCatching { LwSpeak.preview(context) } }
                speaking = false
                // 没念出来必须当场说一句: 在线那两条的失败只写在回执的 detail 里 (服务端会因为它不认的
                // 那个音色当场关掉这条 WebSocket), 原来这里把回执整个丢掉 —— 于是现象是"点了试听没声音,
                // 屏幕上什么也没有, 那行字 60 秒后才变回试听" (2026-10-09 真机上报的那一次)
                val problem = answer.fold(
                    onSuccess = { LwSpeak.spokenProblem(it) },
                    onFailure = { it.message ?: it.toString() },
                )
                if (problem != null) {
                    Toast.makeText(
                        context,
                        context.getString(R.string.settings_speak_preview_failed, problem),
                        Toast.LENGTH_LONG,
                    ).show()
                }
            }
        },
    )
    editing?.let { field ->
        SpeakTextFieldDialog(
            field = field,
            onDismissRequest = { editing = null },
            onConfirm = { value ->
                when (field) {
                    SpeakText.API_URL -> SpeakSettings.setApiUrl(context, value)
                    SpeakText.API_KEY -> SpeakSettings.setApiKey(context, value)
                    SpeakText.API_MODEL -> SpeakSettings.setApiModel(context, value)
                    SpeakText.API_VOICE -> SpeakSettings.setApiVoice(context, value)
                    SpeakText.EDGE_VOICE -> SpeakSettings.setEdgeVoice(context, value)
                }
                editing = null
            },
        )
    }
}

/** 音色在列表里的样子: 名字加地区, 因为同一个引擎常有 zh-CN 与 zh-TW 两条 */
private fun voiceLabel(voice: Voice): String = "${voice.name} (${voice.locale.toLanguageTag()})"

/**
 * 断句的静音长度 (2.7.9 批次 9 T15): 一条滑块, 放在「唤醒词」那一段末尾
 *
 * 0.5~1.5 s, 缺省 0.8 不动 (量过的数)。调小发得更早, 而正常的停顿可能被切成两句 —— 这一句必须
 * 写在说明里, 它是这个旋钮的真实代价
 *
 * **没有单独一段** (主人 2026-10-20: "不用多余增加设置段"): 它是"语音输入"的一个参数, 与许可、
 * 词表同住一段; 语音状态的只读出口默认就是开的, 一条设置都不需要
 */
@Composable
private fun VoiceSilenceItem() {
    val context = LocalContext.current
    var silence by remember { mutableStateOf(VoiceSettings.silence(context)) }
    ArrowSlider(
        title = stringResource(R.string.settings_voice_silence),
        summary = stringResource(R.string.settings_voice_silence_summary, "%.1f".format(silence)),
        value = silence,
        onValueChange = { value ->
            silence = value
            VoiceSettings.setSilence(context, value)
        },
        valueRange = VoiceSettings.silenceRange,
        // 连续滑动: 吸附点 (0.5 / 0.8 / 1.0 / 1.2 / 1.5) 只帮着停到好看的那几个数上
        steps = 0,
        showKeyPoints = true,
        keyPoints = VoiceSettings.silenceKeyPoints,
        magnetThreshold = VoiceSettings.MAGNET,
        displayFormatter = { "%.1f s".format(it) },
        inputSummary = stringResource(
            R.string.settings_voice_silence_dialog,
            "%.1f".format(VoiceSettings.silenceRange.start),
            "%.1f".format(VoiceSettings.silenceRange.endInclusive),
        ),
        inputLabel = "s",
        inputInitialValue = "%.1f".format(silence),
        inputValueRange = VoiceSettings.silenceRange,
        onInputConfirm = { raw ->
            raw.toFloatOrNull()?.let { typed ->
                silence = VoiceSettings.clamped(typed)
                VoiceSettings.setSilence(context, typed)
            }
        },
    )
}

/**
 * 浮标: 一颗球, 点一下说话
 *
 * 这一段的落点是**一颗球在不在屏幕上**, 而不是"那段代码跑没跑": 球是那块常驻的 overlay 窗, 而它的
 * 开关是存盘的 ([BallSpot.on]) —— 开关管"下一次应用起来要不要把它放出来", 服务管"它现在在不在",
 * 所以状态那一行必须说三件事: 缺权限 / 球在(停在哪边) / 球不在
 *
 * 缺权限时**不替人打开开关**: 屏幕上什么都不会出现, 而状态那一行直说缺哪一条 (与别的段同一条纪律)
 *
 * 每秒看一眼: 球的位置是拖动那一侧写进偏好的, 而权限可能在系统设置里被改掉, 不轮询界面就是死的
 */
@Composable
private fun BallItems() {
    val context = LocalContext.current
    var on by remember { mutableStateOf(BallSpot.on(context)) }
    var permission by remember { mutableStateOf(Settings.canDrawOverlays(context)) }
    var showing by remember { mutableStateOf(OverlayState.showing) }
    var edge by remember { mutableStateOf(BallSpot.read(context)?.first ?: BallGeometry.EDGE_RIGHT) }
    var hostUp by remember { mutableStateOf(DshHost.status is HostStatus.Running) }
    var hideProblem by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        while (true) {
            permission = Settings.canDrawOverlays(context)
            showing = OverlayState.showing
            edge = BallSpot.read(context)?.first ?: BallGeometry.EDGE_RIGHT
            hostUp = DshHost.status is HostStatus.Running
            // **开关跟的是球的真实存在, 不是"上一次点了什么"** (2026-10-06): 菜单里、通知栏上、
            // 或者服务自己那边都能把球收掉, 那几条路都不会回来改这个页面里的记忆值 —— 只认本地那一个
            // 记号的话, 球被菜单关掉之后这个开关会一直画着"开", 而屏幕上什么都没有。
            // 判据本身在 [BallSwitch] 里 (纯函数, 见 BallSwitchTest)
            on = BallSwitch.onFor(showing = OverlayState.showing, remembered = BallSpot.on(context))
            OverlayState.hideFailed?.let { hideProblem = it }
            delay(POLL_MS)
        }
    }
    Column(modifier = Modifier.fillMaxWidth().padding(UiSpacing.Large)) {
        Text(
            text = if (showing) {
                stringResource(
                    R.string.settings_ball_state_up,
                    stringResource(
                        if (edge == BallGeometry.EDGE_LEFT) R.string.ball_dock_left else R.string.ball_dock_right,
                    ),
                )
            } else {
                stringResource(R.string.settings_ball_state_down)
            },
        )
        if (showing && !hostUp) {
            Text(
                text = stringResource(R.string.settings_ball_missing_host),
                modifier = Modifier.padding(top = UiSpacing.Medium),
            )
        }
        // 球没起来时把上一次的原因摊开说 (系统拒了那块窗 / 没有窗口管理器): 失败不许静默
        if (!showing) {
            OverlayState.lastError?.let { reason ->
                Text(text = reason, modifier = Modifier.padding(top = UiSpacing.Medium))
            }
        }
        // **关不掉不许假装关掉了** (2026-10-06): 那一次的毛病正是"开关画成关、而球还在屏幕上",
        // 所以服务那边读回发现窗没摘下来时, 这里要把原因说出来
        hideProblem?.let { reason ->
            Text(
                text = stringResource(R.string.settings_ball_hide_failed, reason),
                modifier = Modifier.padding(top = UiSpacing.Medium),
            )
        }
    }
    // 悬浮窗权限那一行 (2026-10-28 主人: "把悬浮窗的权限申请放浮标一直在的上方"): 先看得见缺哪一条,
    // 再谈开不开球 —— 从前这条只写在那三行状态文字里, 要往上翻才知道缺什么。
    // 点法与「权限」段同一条链 (PermissionGate: 能弹框就弹, 特殊访问退系统页), 状态跟着上面那秒级轮询走
    val activity = LocalActivity.current
    val overlayCapability = remember {
        PermissionCatalog.special.firstOrNull {
            it.settings?.action == Settings.ACTION_MANAGE_OVERLAY_PERMISSION
        }
    }
    ArrowPreference(
        title = stringResource(R.string.settings_ball_overlay),
        summary = buildString {
            append(
                stringResource(
                    if (permission) R.string.settings_permission_granted else R.string.settings_permission_denied,
                ),
            )
            append(" · ")
            append(stringResource(R.string.settings_ball_overlay_summary))
        },
        onClick = {
            val capability = overlayCapability
            if (capability != null) {
                if (!(activity != null && PermissionGate.ask(activity, capability))) {
                    PermissionGate.openSettings(context, capability)
                }
            } else {
                // 兜底: 目录里那一条被改名/挪走时仍然摸得到系统页
                runCatching {
                    context.startActivity(
                        Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, "package:${context.packageName}".toUri()),
                    )
                }
            }
            // 系统页是另一个界面, 回来时这一秒的轮询会跟上; 这里先读一遍, 免得那一秒里显示旧的
            permission = Settings.canDrawOverlays(context)
        },
    )
    SwitchPreference(
        title = stringResource(R.string.settings_ball_on),
        summary = stringResource(R.string.settings_ball_on_summary),
        checked = on,
        onCheckedChange = { wanted ->
            on = wanted
            hideProblem = null
            LwOverlay.setOn(context, wanted)
            showing = OverlayState.showing
        },
    )
    // 手势灵敏度那一行 2026-10-28 撤掉了 (主人: "去掉手势灵敏度, 只使用防误触"): 门槛固定走
    // [BallFeel.GUARD], 见 BallSpot.feel —— 那一档本来就是"更不容易误触"的那一支
    // 球多大 (主人 2026-10-15: "在 luwi 浮标设置里, 增加 ball 尺寸大小")
    //
    // **两个来源取大的那个** (见 [BallSize.resolve]): 这一档是主人设的基准, 而外观插件可以声明
    // 它自己至少要多大 (鲸鱼娘那份是 72 —— 全身立绘缩到 48 时五官糊成一团)。所以挑了插件之后
    // 这一行会把插件那个数**一并说出来**, 免得"我明明设了 48, 它却是 72"看着像坏了
    BallSizeSlider()
    // 休闲那两个开关 (2026-10-15 主人: "在浮标设置里加上半透明和半隐藏开关"; 2026-10-17 主人把叫法
    // 定成: **「半隐」= 淡下去那一档, 「半藏」= 挪一半到屏幕外那一档**): 两档**同一个 5 秒到点**
    // (主人 2026-10-25: "半隐改为一半透明度" —— 数值 0.5), 上一行是半隐 (淡到一半), 下一行是半藏
    // (把球挪出去一半) —— 各管一个状态, 判据仍旧只有 `BallRest.wait` 那一处
    //
    // **不必重启**: 那个 alpha 是 `OverlayService.waitNow()` 每一拍 (400 ms) 校正的, 改完当场看得见
    var translucentNow by remember { mutableStateOf(BallSpot.translucent(context)) }
    SwitchPreference(
        title = stringResource(R.string.settings_ball_translucent),
        summary = stringResource(R.string.settings_ball_translucent_summary),
        checked = translucentNow,
        onCheckedChange = { wanted ->
            translucentNow = wanted
            BallSpot.setTranslucent(context, wanted)
        },
    )
    // 「半藏」: 闲置之后自动贴边收起一半。**关掉不是"不能收边"**, 只是不再自动收 —— 碰一下照旧
    // 滑回来。它独立于上面那一行: 半隐关着时这一档到点仍然收, 而且球是**全不透明**的
    var autoPeekNow by remember { mutableStateOf(BallSpot.autoPeek(context)) }
    SwitchPreference(
        title = stringResource(R.string.settings_ball_peek),
        summary = stringResource(R.string.settings_ball_peek_summary),
        checked = autoPeekNow,
        onCheckedChange = { wanted ->
            autoPeekNow = wanted
            BallSpot.setAutoPeek(context, wanted)
        },
    )
    // 「点击语音输入」那一档 (落实表 #33, 主人 2026-11-04: "浮标加一个点击语音输入的开关, 默认开"):
    // **只关"点一下进语音"这一条路** —— 长按菜单、拖动、召出滑回来都照旧 (菜单走的是另一条手势,
    // 关这一行不该顺手把菜单也关掉)。服务每一拍现读这个偏好, 所以改完当场算数, 不必重启浮标
    var tapVoiceNow by remember { mutableStateOf(BallSpot.tapVoice(context)) }
    SwitchPreference(
        title = stringResource(R.string.settings_ball_tap_voice),
        summary = stringResource(R.string.settings_ball_tap_voice_summary),
        checked = tapVoiceNow,
        onCheckedChange = { wanted ->
            tapVoiceNow = wanted
            BallSpot.setTapVoice(context, wanted)
        },
    )
    // 2026-10-24 主人: 「桌面对话组件」那一行从 ball 段去掉 —— 桌面组件本身还在 (已经放到桌面上的
    // 那一格照旧能说、能看气泡), 只是设置里不再有"再放一个上去"的入口。要恢复就把它加回来:
    //   ArrowPreference(title = settings_widget_chat_row, summary = settings_widget_chat_summary,
    //     onClick = { WidgetPin.request(context, WidgetSlot.CHAT) })
    // 拖球那条经验 (主人 2026-10-06 让写在这儿): 球贴在屏幕最左/最右时, 直接往中间拖会先经过系统的
    // **返回手势区** (屏幕左右边缘那一条竖带) —— 那一下被系统吃掉, 表现是"球没挪动, 反而退出了当前
    // 应用"。先往上拖一点, 离开那条竖带再横着挪, 就不会撞上它
    //
    // 样子按主人点的来: **灰色小字**, 而且**上面空一行** —— 紧贴着上面那张卡片时, 最后一行会被卡片的
    // 圆角与描边压住看着像被切掉; 左右缩进跟页面一致 (卡片没有水平缩进, 这一行是页面级文字)
    Spacer(modifier = Modifier.height(UiSpacing.PageItem))
    Text(
        text = stringResource(R.string.settings_ball_drag_tip),
        color = colorScheme.onSurfaceVariantActions,
        style = MiuixTheme.textStyles.footnote1,
        modifier = Modifier.padding(horizontal = UiSpacing.PageHorizontal),
    )
}

/**
 * 「球大小」那一档
 *
 * 球多大原来是个常量 (D16 定的 48 dp), 换人物立绘时又被写死成 72 dp —— 两件事都不对, 这个取舍
 * 只有主人自己知道 (球小不挡屏, 球大人物五官看得清), 于是它成了一档设置。
 *
 * **换了当场生效**: 尺寸是球每次 `onMeasure` 现算的 (与手势灵敏度同一个做法), 不必重开服务 ——
 * 服务那边收到尺寸变化会把贴边 / 半隐 / 回复框一起重摆 (见 `OverlayService.ballListener`)
 *
 * 摘要里那句"插件要多大"只在挑了带 `minDp` 的外观时才有意义, 所以两者都列出来
 */
@Composable
private fun BallSizeSlider() {
    val context = LocalContext.current
    val themeMin = remember { runCatching { BallTheme.active(context)?.spec?.minDp ?: 0 }.getOrDefault(0) }
    val lower = themeMin.coerceIn(BallSize.range.start.toInt(), BallSize.range.endInclusive.toInt())
    var showing by remember(themeMin) { mutableStateOf(BallSize.resolve(context, themeMin)) }
    if (lower == BallSize.range.endInclusive.toInt()) {
        Text(text = stringResource(R.string.settings_ball_size) + " · " + showing + " dp")
        return
    }
    fun setSize(dp: Int) {
        BallSize.set(context, dp.coerceAtLeast(lower))
        showing = BallSize.resolve(context, themeMin)
    }
    val summary = if (lower > BallSize.range.start) "当前外观最小尺寸为 $lower dp" else "调整浮标直径"
    ArrowSlider(
        title = stringResource(R.string.settings_ball_size),
        summary = summary,
        value = showing.toFloat(),
        onValueChange = { setSize(it.roundToInt()) },
        valueRange = lower.toFloat()..BallSize.range.endInclusive,
        // 连续滑动: 吸附交给 keyPoints 与 magnetThreshold (设了 steps 反而滑不到中间那些值)
        steps = 0,
        showKeyPoints = true,
        keyPoints = BallSize.keyPoints.filter { it >= lower },
        magnetThreshold = BallSize.MAGNET,
        unit = "dp",
        inputSummary = stringResource(
            R.string.settings_ball_size_dialog,
            lower,
            BallSize.range.endInclusive.toInt(),
        ),
        inputLabel = "dp",
        // 打字按 dp 收, 范围与滑块同一份 —— 越界的值由 BallSize.set 自己夹回范围内
        onInputConfirm = { raw -> raw.toIntOrNull()?.let { setSize(it) } },
    )
}

/**
 * 「省电」那一段 (主人 2026-10-08: "省电模式单独拿出来放第一排")
 *
 * 它原来是「唤醒词」里的三行 (手动开关 / 定时那一段 / 省电时停自动指令), 而这三件事与"许可不允许
 * 唤醒"是两笔账: 那一段管的是**我许可你一直听着**, 这一段管的是**现在别听 / 到点再听**, 以及省电
 * 的时候连自动指令那几个费电的监测一起停。分开之后"现在静音一次"不必先展开唤醒词那一段
 *
 * 三行的口径 (都写在各自的说明里):
 *
 * - **省电模式**: 只停唤醒词监听 (麦克风整个关掉, 喊不醒), 而 host / 浮标 / 通知都留着、点球照样
 *   能说一句 —— 关掉它时**顺手把监听拉回来**, 但许可、麦克风权限与模型三者都对得上才做
 * - **定时那一段**: `23:00-07:00` 这种一段, 到点自己进省电、出了时段自己回来 (解析在 [PowerWindow])
 * - **省电时停自动指令**: 第 15 条那一条, 此刻只记选择 (自动指令在批次 8 才落地)
 *
 * 2026-10-26 多一行**后台保活** (`BatteryWhitelist`): 它不是"现在别听", 而是"别让系统把 host 冻住"
 * —— 不在电池优化名单里时, 息屏之后网络与后台都会被收, 切回来就得重载。它与「权限」段那条是同一份
 * 系统页, 只是这里点一下直接弹确认框, 更少两步
 *
 * 每秒看一眼: 三个偏好都可能被别的入口改 (定时那一段是到点自己生效的), 不轮询界面就是死的;
 * 白名单那一条只在回前台时重读一次 (系统页是另一块界面, 它不会发通知回来)
 */
@Composable
private fun PowerItems() {
    BackgroundItems()
    val context = LocalContext.current
    var manual by remember { mutableStateOf(LwWakeWord.powerSaveManual(context)) }
    var active by remember { mutableStateOf(LwWakeWord.powerSave(context)) }
    var automation by remember { mutableStateOf(LwWakeWord.powerSaveAutomation(context)) }
    var window by remember { mutableStateOf(LwWakeWord.powerWindowText(context)) }
    var editingWindow by remember { mutableStateOf(false) }
    var note by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        while (true) {
            manual = LwWakeWord.powerSaveManual(context)
            active = LwWakeWord.powerSave(context)
            automation = LwWakeWord.powerSaveAutomation(context)
            window = LwWakeWord.powerWindowText(context)
            delay(POLL_MS)
        }
    }
    /**
     * 省电关掉之后把监听拉回来 —— 许可、麦克风权限与模型三者都对得上才做
     *
     * 缺哪一条都**不在这里报错**: 缺什么由「唤醒词」那一段的状态行说清, 这里插一句只会指向别处
     */
    fun resumeListening(): String? {
        if (active) return null
        if (!LwWakeWord.allow(context)) return null
        val mic = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO)
        if (mic != PackageManager.PERMISSION_GRANTED) return null
        if (WakeWordDownload.readyCount(context) < WakeWordDownload.files.size) return null
        if (WakeWordState.listening) return null
        return runCatching { LwWakeWord.listen(context) }.exceptionOrNull()
            ?.let { throwable -> throwable.message ?: throwable.toString() }
    }
    Column(modifier = Modifier.fillMaxWidth().padding(UiSpacing.Large)) {
        Text(
            text = when {
                // 手动那个开关开着: 说清"喊不醒, 但点球还能说一句"
                manual -> stringResource(R.string.settings_wake_state_power_save)
                // 手动关着而定时那一段正生效: 说清"是定时让它省电的"
                active -> stringResource(R.string.settings_wake_power_window_now, window)
                else -> stringResource(R.string.settings_power_state_idle)
            },
        )
        note?.let { problem ->
            Text(text = problem, modifier = Modifier.padding(top = UiSpacing.Medium))
        }
    }
    SwitchPreference(
        title = stringResource(R.string.settings_wake_power_save),
        summary = stringResource(R.string.settings_wake_power_save_summary),
        checked = manual,
        onCheckedChange = { wanted ->
            manual = wanted
            LwWakeWord.setPowerSave(context, wanted)
            active = LwWakeWord.powerSave(context)
            note = resumeListening()
        },
    )
    ArrowPreference(
        title = stringResource(R.string.settings_wake_power_window),
        summary = when {
            window.isEmpty() -> stringResource(
                R.string.settings_wake_power_window_none,
                stringResource(R.string.settings_wake_power_window_hint),
            )

            // 现在生效的是定时那一段 (手动开关关着): 说清"此刻在省电"
            LwWakeWord.powerWindowActive(context) -> stringResource(
                R.string.settings_wake_power_window_now,
                window,
            )

            else -> stringResource(R.string.settings_wake_power_window_set, window)
        },
        onClick = { editingWindow = true },
    )
    // 第 15 条那一条: 省电时连自动指令里那几个**费电的**监测一起停 —— 停哪些、为什么保留通知与时间,
    // 写在那一句说明里 (那正是主人要看的口径)。**这一行此刻只记选择**: 自动指令在批次 8 才落地
    SwitchPreference(
        title = stringResource(R.string.settings_wake_power_save_automation),
        summary = stringResource(R.string.settings_wake_power_save_automation_summary),
        checked = automation,
        onCheckedChange = { wanted ->
            automation = wanted
            LwWakeWord.setPowerSaveAutomation(context, wanted)
        },
    )
    // 后台保活那一行 2026-10-28 挪到「连接」段「允许 Luwi 自启动」下面了 (见 [KeepAliveRow]):
    // 两行都是"去系统页点一下"的入口, 夹在省电这几档中间不好找
    if (editingWindow) {
        PowerWindowDialog(
            initial = window,
            onDismissRequest = { editingWindow = false },
            onConfirm = { text ->
                editingWindow = false
                // 看不懂的那一段由 setPowerWindow 拒绝 (它回一句人话), 拒绝时什么都不写 —— 那时
                // 不必再试"把监听拉回来" (省电状态一个字节都没动)
                val problem = runCatching { LwWakeWord.setPowerWindow(context, text) }
                    .getOrElse { throwable -> throwable.message ?: throwable.toString() }
                window = LwWakeWord.powerWindowText(context)
                active = LwWakeWord.powerSave(context)
                // 定时那一段刚关掉 (或者改成"现在不在里面") 而监听没起: 让它照许可回来
                note = problem ?: resumeListening()
            },
        )
    }
}

/**
 * 唤醒词: 词表、模型与那个许可
 *
 * 三件事分三段说清, 因为它们的处置完全不同: **词表**是用户自己写的 (写错时 sherpa-onnx 会把整行
 * 静默丢掉, 所以这里逐 token 核对后才写), **模型**是那 5.3 MB 的下载 (装完才对得上符号表), 而
 * **那个开关是许可、不是"现在就常驻"**:
 *
 * - 「允许唤醒」= 允不允许这个应用听着唤醒词 (缺省开), 它只决定服务起不起来
 * - ~~「允许常驻语音」~~ = **已经删掉了** (2026-10-06): 那个许可开着时识别链一直不收, 对话会一直
 *   进行下去。现在命中 (或球上点一下) 只买一句话, 闲置 10 s 由服务自己收回来, 没有开关可给
 *
 * 改动之前这里只有一个开关, 而它直接等于常驻监听 (`checked = WakeWordState.listening`) —— 主人
 * 2026-10-05 判定的那个错就落在这一行: 打开"允许唤醒"顺手把常驻麦克风也打开了, 现在这个许可
 * **只写偏好、什么都不启动**, 运行时状态另外如实显示 (状态那一行说三件事: 唤醒词在守着哪几个词 /
 * 许可开着而服务没起 / 服务在跑而这一句的窗口也开着)
 *
 * 每秒看一眼: 下载进度、那个状态、命中数都是别处改的 (服务在另一个进程状态里跑), 不轮询界面就是
 * 死的 —— 这几条读的都是内存、两份偏好与四次 `File.length()`, 一秒一次的花销可以忽略
 */
@Composable
private fun WakeItems() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    // 编辑框的初值: 人存过就是那一份, **没存过就是真正的缺省那张词表** —— 不能给空
    // (空框会让人以为"没有词", 而把敲进去的那一句当成"新增"), 也不能给另一份缺省
    var words by remember {
        mutableStateOf(LwWakeWord.words(context).ifEmpty { WakeWordWords.defaultText() })
    }
    var names by remember { mutableStateOf(LwWakeWord.names(context)) }
    var allowWake by remember { mutableStateOf(LwWakeWord.allow(context)) }
    var onHit by remember { mutableStateOf(LwWakeWord.onHit(context)) }
    var vibrate by remember { mutableStateOf(LwWakeWord.vibrate(context)) }
    var listening by remember { mutableStateOf(WakeWordState.listening) }
    var resident by remember { mutableStateOf(WakeWordState.voiceActive) }
    var hits by remember { mutableStateOf(WakeWordState.hits) }
    // 省电模式此刻生不生效: 那三行搬去 [PowerItems] 了, 而状态那一行还要拿它说"为什么没在听"
    var powerSave by remember { mutableStateOf(LwWakeWord.powerSave(context)) }
    var ready by remember { mutableStateOf(WakeWordDownload.readyCount(context)) }
    // 语音模型 (SenseVoice + VAD) 的下载状态: 与唤醒词那一行各一套, 但同一个段里
    var speechReady by remember { mutableStateOf(SpeechModelDownload.readyCount(context)) }
    // 语音输入用哪一条 (2026-11-15, 2.8.1 #6): 引导里选过一次, 这里随时能换 —— 换的是
    // `lw/voice-source.json`, 页面那颗麦克风与常驻链都认它
    var voiceSource by remember { mutableStateOf(VoiceSource.read(context)) }
    var note by remember { mutableStateOf<String?>(null) }
    var editing by remember { mutableStateOf(false) }
    val total = WakeWordDownload.files.size
    val speechTotal = SpeechModelDownload.files.size + 1
    val speechBytes = SpeechModelDownload.files.sumOf { it.bytes } + SpeechModelDownload.vad.bytes
    val microphone = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
        PackageManager.PERMISSION_GRANTED
    // 这几句是给开关那些分支念的, 而 stringResource 不能进 when 的 lambda 里之后再取, 所以先取出来
    val needModel = stringResource(R.string.settings_wake_need_model)
    val micMissing = stringResource(R.string.settings_wake_mic_missing)
    LaunchedEffect(Unit) {
        WakeWordDownload.refresh(context)
        SpeechModelDownload.refresh(context)
        while (true) {
            allowWake = LwWakeWord.allow(context)
            onHit = LwWakeWord.onHit(context)
            vibrate = LwWakeWord.vibrate(context)
            listening = WakeWordState.listening
            resident = WakeWordState.voiceActive
            hits = WakeWordState.hits
            powerSave = LwWakeWord.powerSave(context)
            ready = WakeWordDownload.readyCount(context)
            speechReady = SpeechModelDownload.readyCount(context)
            voiceSource = VoiceSource.read(context)
            names = LwWakeWord.names(context)
            delay(POLL_MS)
        }
    }
    // fillMaxWidth 是必要的: 这一段的子项是纯文字, 撑不满宽度, 而 Miuix 的 Card 是包着内容的
    Column(modifier = Modifier.fillMaxWidth().padding(UiSpacing.Large)) {
        Text(
            text = when {
                // 省电模式开着时, 下面那两句说的都不是真相 (服务活着而麦克风是关着的) —— 这一档最先说
                powerSave -> stringResource(R.string.settings_wake_state_power_save)
                // 常驻那一档只会在视频模式里出现 (识别链留着 = 常驻语音在跑)
                listening && resident -> stringResource(R.string.settings_wake_state_voice,names.joinToString("、").ifEmpty { WakeWordWords.displayName(WakeWordWords.DEFAULT) })
                listening -> stringResource(
                    R.string.settings_wake_state_listening,
                    // **念的是 `keywords.txt` 里那几个词** (真正在守的那一份), 不是偏好里那一份:
                    // 2026-10-06 主人报的"设置说明的唤醒词和真实的不一致"就是这里念错了来源
                    names.joinToString("、").ifEmpty { WakeWordWords.displayName(WakeWordWords.DEFAULT) },
                )
                // 许可开着而服务没起: 这一句与"许可关着"必须分得开, 否则人不知道是许可没给还是没起来
                allowWake && microphone && ready == total ->
                    stringResource(R.string.settings_wake_state_allowed)
                else -> stringResource(R.string.settings_wake_state_idle)
            },
        )
        var expanded by rememberSaveable { mutableStateOf(false) }
        if (hits > 0 || WakeWordState.lastError != null || note != null) {
            DotEntry(stringResource(if(expanded) R.string.dot_less else R.string.dot_diagnostics)) { expanded = !expanded }
        }
        DotReveal(hits > 0 && expanded) {
            Text(
                text = stringResource(R.string.settings_wake_hits, hits),
                modifier = Modifier.padding(top = UiSpacing.Medium),
            )
        }
        if (!microphone) {
            Text(text = micMissing, modifier = Modifier.padding(top = UiSpacing.Medium))
        }
        val problem = WakeWordState.lastError ?: note
        if (problem != null) {
            Text(text = if(expanded) problem else stringResource(R.string.dot_wake_error), modifier = Modifier.padding(top = UiSpacing.Medium))
        }
    }
    // 第一个开关是**许可**, 不是"现在就常驻": 它只决定服务起不起来听唤醒词
    SwitchPreference(
        title = stringResource(R.string.settings_wake_allow),
        summary = stringResource(R.string.settings_wake_allow_summary),
        checked = allowWake,
        onCheckedChange = { wanted ->
            LwWakeWord.setAllow(context, wanted)
            allowWake = wanted
            note = if (wanted) {
                when {
                    // 缺什么先说什么, 不去替人按下那个 5 MB 的下载 (开关不该是一个下载按钮)
                    !microphone -> micMissing
                    ready < total -> needModel
                    // 起不来时把原因原样说出来 (缺模型 / 缺词表各有各的说法), 不装作打开了
                    else -> runCatching { LwWakeWord.listen(context) }.exceptionOrNull()?.let { throwable ->
                        throwable.message ?: throwable.toString()
                    }
                }
            } else {
                LwWakeWord.hush(context)
                null
            }
        },
    )
    // **第二个开关 (「允许常驻语音」) 拿掉了, 而常驻语音本身留着** (主人 2026-10-06 定的口径):
    // 那个开关能在手机模式下把识别链打开, 结果就是对话一直进行下去 —— 主人判定多余的是那两个入口
    // (它和浮标菜单里那行「一直听」), 不是这条链。现在**只有视频模式能要求它留着** (切模式那一步写
    // `modes/voice-resident.on` 那个记号), 所以这里没有开关可给, 但状态那一行照旧如实说
    //
    // **原来在这里的省电三行搬走了** (主人 2026-10-08: "省电模式单独拿出来放第一排"): 手动开关 /
    // 定时那一段 / 省电时停自动指令, 三条现在都在页面最上面那一段 ([PowerItems])。它留在这一段时
    // 有个说不通的地方 —— "现在别听我说话"与"我许可你听"是两笔账, 而后者才是这一段管的事
    // 第三个设置: **命中之后干什么** (批次 4.4)。两条"切模式"走的是与说出来一样的那条命令路 ——
    // 命令词表只有一份, 在宿主插件里 (可行性稿 2.7), 这里再写一遍就成了第二份实现
    val hitActions = listOf(LwWakeWord.HIT_WAKE, LwWakeWord.HIT_VIDEO, LwWakeWord.HIT_PHONE)
    OverlayDropdownPreference(
        title = stringResource(R.string.settings_wake_action),
        summary = stringResource(R.string.settings_wake_action_summary),
        items = listOf(
            stringResource(R.string.settings_wake_action_wake),
            stringResource(R.string.settings_wake_action_video),
            stringResource(R.string.settings_wake_action_phone),
        ),
        selectedIndex = hitActions.indexOf(onHit).coerceAtLeast(0),
        onSelectedIndexChange = { index ->
            onHit = hitActions[index.coerceIn(0, hitActions.lastIndex)]
            LwWakeWord.setHit(context, onHit, vibrate)
            LwWakeWord.refresh(context)
        },
    )
    SwitchPreference(
        title = stringResource(R.string.settings_wake_vibrate),
        summary = stringResource(R.string.settings_wake_vibrate_summary),
        checked = vibrate,
        onCheckedChange = { wanted ->
            vibrate = wanted
            LwWakeWord.setHit(context, onHit, wanted)
            LwWakeWord.refresh(context)
        },
    )
    // 下载那一条: 装完把缺省词表写上, 并**只把唤醒词起起来** —— 常驻语音那半条不跟着开
    // (改动之前这里顺手 listen() 等于把常驻也打开, 是同一个错的第二个入口)
    ArrowPreference(
        title = stringResource(R.string.settings_wake_download),
        summary = when {
            WakeWordDownload.phase == WakeWordDownload.Phase.DOWNLOADING -> stringResource(
                R.string.settings_wake_downloading,
                "%.1f MB".format(WakeWordDownload.received / 1024.0 / 1024.0),
                "%.1f MB".format(WakeWordDownload.total / 1024.0 / 1024.0),
            )

            WakeWordDownload.phase == WakeWordDownload.Phase.FAILED ->
                stringResource(R.string.settings_wake_failed, WakeWordDownload.detail)

            // 暂停 (2026-11-15): 与体检卡那行同一句话 —— 再按一下就从断点接着下
            WakeWordDownload.phase == WakeWordDownload.Phase.PAUSED ->
                stringResource(R.string.ready_paused)

            ready == total -> stringResource(R.string.settings_wake_model_ready, total)
            ready == 0 -> stringResource(
                R.string.settings_wake_model_missing,
                "%.1f MB".format(WakeWordDownload.files.sumOf { it.bytes } / 1024.0 / 1024.0),
            )

            else -> stringResource(R.string.settings_wake_model_partial, ready, total)
        },
        onClick = {
            // 下载中再按一下不该开第二趟: 两个线程往同一个 .part 上写就是坏文件
            if (WakeWordDownload.phase == WakeWordDownload.Phase.DOWNLOADING) return@ArrowPreference
            scope.launch {
                note = withContext(Dispatchers.IO) {
                    runCatching {
                        val said = WakeWordDownload.download(context)
                        // 模型没下过时 keywords.txt 也还没写过: 补上**缺省那张词表** (不是偏好里那一份)
                        if (LwWakeWord.names(context).isEmpty()) {
                            LwWakeWord.setWords(context, WakeWordWords.defaultText())
                        }
                        // **许可是前提**: 没允许唤醒就只把模型放好, 不替人把监听起起来
                        // (改动之前这里无条件 listen(), 那是"开关 = 常驻监听"那个错的第二个入口)
                        if (!LwWakeWord.allow(context)) {
                            "$said, 模型已就位; 上面那个「允许唤醒」开着才会开始听"
                        } else if (!WakeWordState.listening) {
                            runCatching { LwWakeWord.listen(context) }
                                .exceptionOrNull()
                                ?.let { "$said, 但是没能开始听: ${it.message ?: it}" }
                                ?: "$said, 已经开始听唤醒词"
                        } else {
                            // 换了模型文件时正在跑的那一份要重新读: 停一下再起
                            LwWakeWord.hush(context)
                            runCatching { LwWakeWord.listen(context) }
                                .exceptionOrNull()
                                ?.let { "$said, 但是没能重新开始听: ${it.message ?: it}" }
                                ?: "$said, 已重新开始听唤醒词"
                        }
                    }.getOrElse { it.message ?: it.toString() }
                }
            }
        },
    )
    // 语音模型 (SenseVoice + VAD): 唤醒词只负责"叫醒", 出字与切句靠它; 首启弹窗错过的在这里补
    ArrowPreference(
        title = stringResource(R.string.settings_wake_speech),
        summary = when {
            SpeechModelDownload.phase == SpeechModelDownload.Phase.DOWNLOADING -> stringResource(
                R.string.settings_wake_downloading,
                "%.1f MB".format(SpeechModelDownload.received / 1024.0 / 1024.0),
                "%.1f MB".format(SpeechModelDownload.total / 1024.0 / 1024.0),
            )

            SpeechModelDownload.phase == SpeechModelDownload.Phase.FAILED ->
                stringResource(R.string.settings_wake_failed, SpeechModelDownload.detail)

            // 暂停 (2026-11-15): 同上一行那一条
            SpeechModelDownload.phase == SpeechModelDownload.Phase.PAUSED ->
                stringResource(R.string.ready_paused)

            speechReady == speechTotal -> stringResource(
                R.string.settings_wake_speech_ready,
                "%.1f MB".format(speechBytes / 1024.0 / 1024.0),
            )

            speechReady == 0 -> stringResource(
                R.string.settings_wake_speech_missing,
                "%.1f MB".format(speechBytes / 1024.0 / 1024.0),
            )

            else -> stringResource(R.string.settings_wake_speech_partial, speechReady, speechTotal)
        },
        onClick = {
            if (SpeechModelDownload.phase == SpeechModelDownload.Phase.DOWNLOADING) return@ArrowPreference
            scope.launch {
                note = withContext(Dispatchers.IO) {
                    runCatching { SpeechModelDownload.download(context) }
                        .getOrElse { it.message ?: it.toString() }
                }
            }
        },
    )
    // 语音输入用哪一条 (2026-11-15, 2.8.1 #6): 两行并排, 一行是本地模型, 一行是官方那一档 —— 与
    // 「说话」那五条引擎同一个手感 (点一下就是选它), 换的就是引导里那一份 `lw/voice-source.json`
    val accountVoice = voiceSource == VoiceSource.DEEPSEEK
    ArrowPreference(
        title = stringResource(R.string.settings_voice_source_local),
        summary = stringResource(
            if (accountVoice) R.string.settings_voice_source_local_pick
            else R.string.settings_voice_source_local_using,
        ),
        onClick = {
            voiceSource = VoiceSource.choose(context, VoiceSource.LOCAL)
            note = "语音输入改用本地模型了; 下一次说话就按它认"
        },
    )
    ArrowPreference(
        title = stringResource(R.string.settings_voice_source_deepseek),
        summary = stringResource(
            if (accountVoice) R.string.settings_voice_source_deepseek_using
            else R.string.settings_voice_source_deepseek_pick,
        ),
        onClick = {
            voiceSource = VoiceSource.choose(context, VoiceSource.DEEPSEEK)
            note = "语音输入改用 DeepSeek 官方了; 账号登录着就能出字, 那段录音会交给 DeepSeek"
        },
    )
    ArrowPreference(
        title = stringResource(R.string.settings_wake_words),
        summary = if (names.isEmpty()) {
            stringResource(R.string.settings_wake_words_none, WakeWordWords.displayName(WakeWordWords.DEFAULT))
        } else {
            stringResource(R.string.settings_wake_words_now, names.joinToString(", "))
        },
        onClick = { editing = true },
    )
    // 断句的静音长度 (2.7.9 批次 9 T15): 它是"这一句话什么时候算说完"的参数, 与许可、词表同属
    // 语音输入这一段; **不单独开一段** (主人 2026-10-20). 语音状态的出口不再有开关, 缺省就是开的
    VoiceSilenceItem()
    if (editing) {
        // stringResource 不能在 runCatching 里调 (它不是组合上下文), 先把要念的两句取出来
        val savedText = stringResource(R.string.settings_wake_words_saved, "")
        val unsavedText = stringResource(R.string.settings_wake_words_unsaved, "")
        WakeWordDialog(
            initial = words,
            onDismissRequest = { editing = false },
            onConfirm = { text ->
                editing = false
                note = runCatching {
                    val saved = LwWakeWord.setWords(context, text)
                    words = text
                    names = saved
                    val said = savedText + saved.joinToString(", ")
                    // 词表换了正在跑的那一份要重新读: 停一下再起才算真的换上了
                    if (WakeWordState.listening) {
                        LwWakeWord.hush(context)
                        runCatching { LwWakeWord.listen(context) }
                            .exceptionOrNull()
                            ?.let { "$said, 但是重启监听失败: ${it.message ?: it}" }
                            ?: said
                    } else {
                        said
                    }
                }.getOrElse { throwable ->
                    unsavedText + (throwable.message ?: throwable.toString())
                }
            },
        )
    }
}

/**
 * 词表那个编辑框
 *
 * 显示的是**人写的那种格式** (`词=带音调数字的拼音`), 不是 keywords.txt 里的 token 序列 —— 后者是
 * 给 sherpa-onnx 看的, 让人编辑等于让人手算声调符号。两种写法由 [LwWakeWord.setWords] 翻译, 翻不
 * 过去时它会说清是哪一个 token 对不上
 */
@Composable
private fun WakeWordDialog(
    initial: String,
    onDismissRequest: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    val haptic = LocalHapticFeedback.current
    InputDialog(
        show = true,
        title = stringResource(R.string.settings_wake_words),
        summary = stringResource(R.string.settings_wake_words_summary),
        onDismissRequest = onDismissRequest,
    ) {
        var text by rememberSaveable(initial) { mutableStateOf(initial) }
        SuperTextField(
            modifier = Modifier.padding(bottom = 16.dp),
            value = text,
            onValueChange = { text = it },
            maxLines = 3,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
        )
        Row(horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(
                text = stringResource(R.string.button_cancel),
                onClick = {
                    haptic.contextClick()
                    onDismissRequest()
                },
                modifier = Modifier.weight(1f),
            )
            Spacer(Modifier.width(20.dp))
            TextButton(
                text = stringResource(R.string.button_confirm),
                onClick = {
                    haptic.confirm()
                    onConfirm(text)
                },
                modifier = Modifier.weight(1f),
                colors = ButtonDefaults.textButtonColorsPrimary(),
            )
        }
    }
}

/**
 * 省电时段那个编辑框 (主人 2026-10-07: "定时开关…由用户自己定时间")
 *
 * 形状与词表那个一样: 一个文本框 + 取消/确定。**看不懂的写法不写** —— 由
 * [io.github.yuloong07star.luwi.tool.LwWakeWord.setPowerWindow] 拒绝, 拒绝的那一句由调用方念在
 * 状态那一行上, 所以填错了这里什么都不变 (而不是存下一句谁也不认识的时间)
 */
@Composable
private fun PowerWindowDialog(
    initial: String,
    onDismissRequest: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    val haptic = LocalHapticFeedback.current
    InputDialog(
        show = true,
        title = stringResource(R.string.settings_wake_power_window),
        summary = stringResource(R.string.settings_wake_power_window_summary),
        onDismissRequest = onDismissRequest,
    ) {
        var text by rememberSaveable(initial) { mutableStateOf(initial) }
        SuperTextField(
            modifier = Modifier.padding(bottom = 16.dp),
            value = text,
            onValueChange = { text = it },
            label = stringResource(R.string.settings_wake_power_window_hint),
            // 空着时那行提示就是"该长什么样" (这一行本来就允许空 = 关掉定时)
            useLabelAsPlaceholder = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
        )
        Row(horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(
                text = stringResource(R.string.button_cancel),
                onClick = {
                    haptic.contextClick()
                    onDismissRequest()
                },
                modifier = Modifier.weight(1f),
            )
            Spacer(Modifier.width(20.dp))
            TextButton(
                text = stringResource(R.string.button_confirm),
                onClick = {
                    haptic.confirm()
                    onConfirm(text)
                },
                modifier = Modifier.weight(1f),
                colors = ButtonDefaults.textButtonColorsPrimary(),
            )
        }
    }
}

/** 「说话」那一段里要打字的几行: API 的四项 + Edge 的自定义音色 */
private enum class SpeakText { API_URL, API_KEY, API_MODEL, API_VOICE, EDGE_VOICE }

/**
 * 那几行的编辑框
 *
 * 标题与说明按 [field] 取; **密钥那一行用密码变换** —— 它不该明文躺在屏幕上 (存也只存在本应用的
 * 偏好文件里, 回执与日志里只报"有没有", 见 LwSpeak.status)
 */
@Composable
private fun SpeakTextFieldDialog(
    field: SpeakText,
    onDismissRequest: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    val title = stringResource(
        when (field) {
            SpeakText.API_URL -> R.string.settings_speak_api_url
            SpeakText.API_KEY -> R.string.settings_speak_api_key
            SpeakText.API_MODEL -> R.string.settings_speak_api_model
            SpeakText.API_VOICE -> R.string.settings_speak_api_voice
            SpeakText.EDGE_VOICE -> R.string.settings_speak_edge_custom
        },
    )
    val summary = stringResource(
        when (field) {
            SpeakText.API_URL -> R.string.settings_speak_api_url_dialog
            SpeakText.API_KEY -> R.string.settings_speak_api_key_dialog
            SpeakText.API_MODEL -> R.string.settings_speak_api_model_dialog
            SpeakText.API_VOICE -> R.string.settings_speak_api_voice_dialog
            SpeakText.EDGE_VOICE -> R.string.settings_speak_edge_custom_dialog
        },
    )
    val initial = when (field) {
        SpeakText.API_URL -> SpeakSettings.apiUrl
        SpeakText.API_KEY -> SpeakSettings.apiKey
        SpeakText.API_MODEL -> SpeakSettings.apiModel
        SpeakText.API_VOICE -> SpeakSettings.apiVoice
        SpeakText.EDGE_VOICE -> SpeakSettings.edgeVoice
    }
    val haptic = LocalHapticFeedback.current
    InputDialog(
        show = true,
        title = title,
        summary = summary,
        onDismissRequest = onDismissRequest,
    ) {
        var text by rememberSaveable(initial) { mutableStateOf(initial) }
        SuperTextField(
            modifier = Modifier.padding(bottom = 16.dp),
            value = text,
            onValueChange = { text = it },
            singleLine = true,
            visualTransformation = if (field == SpeakText.API_KEY) {
                PasswordVisualTransformation()
            } else {
                VisualTransformation.None
            },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
        )
        Row(horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(
                text = stringResource(R.string.button_cancel),
                onClick = {
                    haptic.contextClick()
                    onDismissRequest()
                },
                modifier = Modifier.weight(1f),
            )
            Spacer(Modifier.width(20.dp))
            TextButton(
                text = stringResource(R.string.button_confirm),
                onClick = {
                    haptic.confirm()
                    onConfirm(text)
                },
                modifier = Modifier.weight(1f),
                colors = ButtonDefaults.textButtonColorsPrimary(),
            )
        }
    }
}

/** 设置页那一段的轮询间隔: 只喂状态文字, 不用更快 */
private const val POLL_MS = 1000L

/**
 * 系统那个「文字转语音输出」页
 *
 * 用字面值而不是 `Settings.ACTION_TTS_SETTINGS`: 与全屏通知那一页同一个理由 —— 那个常量在某些
 * 编译 SDK 上取不到, 而这一页本身是各 ROM 都有的
 */
private const val TTS_SETTINGS = "com.android.settings.TTS_SETTINGS"

/**
 * 跳去系统的「文字转语音输出」
 *
 * 与通知那两条同一个写法: 个别 ROM 上这一页没有接收者 (`startActivity` 会抛, 而这是点击换来的
 * 崩溃), 所以退到应用详情页
 */
private fun openTtsSettings(context: Context) {
    val opened = runCatching {
        context.startActivity(
            Intent(TTS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }.isSuccess
    if (!opened) {
        context.startActivity(
            Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", context.packageName, null),
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }
}

/** 系统的「声音」页: 响度不在应用手里时那一行点它去这里 (媒体音量在那里) */
private fun openSoundSettings(context: Context) {
    runCatching {
        context.startActivity(
            Intent(Settings.ACTION_SOUND_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }
}

/**
 * 端侧 OCR: 自绘界面上的字只能从像素里读
 *
 * 状态是**懒加载**来的: 模型要等第一次用到才建 session (NPU 那边第一次还要现场编译图, 约 2 秒),
 * 所以这里平时显示"未加载", 那个按钮既是自检也是预热
 *
 * 2026-10-19 起住在「特权通道」那一张卡里 (第 7 条), 与无障碍同一个理由
 */
@Composable
private fun OcrRows() {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var working by remember { mutableStateOf(false) }
    // 云端那一档的开关 (2.8.1 #55): 落 `$DSH_HOME/lw/ocr.json`, 缺省关
    var cloud by remember { mutableStateOf(OcrConfig.cloudOn(context)) }
    val backend = LwOcr.backend
    // label 与 note 来自模型那一侧 (桥也把它们交给工具), 所以它们不是这一页的字符串, 只有那一圈
    // 说明文字跟着资源走
    val unit = if (backend == LwOcr.Backend.NPU) {
        // strict 建成功才是"每个算子都在 HTP 上"; 只能混跑时必须说出来, 否则又是一个"标着 NPU
        // 其实一半在 CPU"的假标签
        "${backend.label} (${Build.SOC_MODEL})" +
            if (LwOcr.isStrictNpu()) "" else " " + stringResource(R.string.settings_ocr_mixed)
    } else {
        backend.label
    }
    // 它在这张卡里, 所以自己缩进 (标题与按钮) 而不是靠外层那一层内边距
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = UiSpacing.Large, vertical = UiSpacing.Medium),
    ) {

        // 云 OCR (2.8.1 #55): 一行说明 + 一颗开关。缺省关, 打开之后**只有主人自己挑过的那一份**
        // (那个 `+` 落进 `lw-in/` 的文件) 才可能被送到云端; 读屏那三档无论开关如何都留在本机
        SwitchPreference(
            title = stringResource(R.string.settings_ocr_cloud),
            summary = stringResource(R.string.settings_ocr_cloud_summary),
            checked = cloud,
            onCheckedChange = { on ->
                cloud = OcrConfig.choose(context, on).cloud
                // 开关同时推给特权进程 (2.8.1 #56): 那边自己持这一格, 不推过去就一直是关。只推已经连着的
                // 那一份 (`current`, 不 `ensure`) —— 翻一下设置不该顺手起一个特权进程; 起不来也不吵,
                // 下一次连接建立时 `PrivilegedChannel` 会再推一次
                PrivilegedChannel.current()?.let { service ->
                    runCatching { service.setCloudSwitch(cloud) }
                }
                Toast.makeText(
                    context,
                    context.getString(
                        if (cloud) R.string.settings_ocr_cloud_on else R.string.settings_ocr_cloud_off,
                    ),
                    Toast.LENGTH_SHORT,
                ).show()
            },
        )
        var details by rememberSaveable { mutableStateOf(false) }
        DotEntry(stringResource(if(details) R.string.dot_less else R.string.dot_diagnostics)) { details = !details }
        DotReveal(details) {
            Text(text = stringResource(R.string.settings_ocr_backend, unit))
            if (LwOcr.note.isNotEmpty()) Text(text = LwOcr.note, modifier = Modifier.padding(top = UiSpacing.Medium))
        }
        Button(
            onClick = {
                working = true
                scope.launch {
                    try {
                        withContext(Dispatchers.IO) { LwOcr.probe(3, null, false, "burst") }
                        details = true
                    } finally { working = false }
                }
            },
            enabled = !working,
            modifier = Modifier.fillMaxWidth().padding(top = UiSpacing.Medium),
        ) {
            Text(
                text = stringResource(
                    if (working) R.string.settings_ocr_probe_busy else R.string.settings_ocr_probe,
                ),
            )
        }
    }
}
