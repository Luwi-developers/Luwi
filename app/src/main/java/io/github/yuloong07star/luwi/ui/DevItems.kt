package io.github.yuloong07star.luwi.ui

import android.content.Context
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import io.github.yuloong07star.luwi.R
import io.github.yuloong07star.luwi.constants.UiSpacing
import io.github.yuloong07star.luwi.tool.DevToolchain
import io.github.yuloong07star.luwi.tool.DevTools
import io.github.yuloong07star.luwi.tool.LwForge
import io.github.yuloong07star.luwi.tool.ToolchainPack
import io.github.yuloong07star.luwi.tool.ToolchainProgress
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import top.yukonga.miuix.kmp.basic.Card
import top.yukonga.miuix.kmp.basic.Text
import top.yukonga.miuix.kmp.preference.ArrowPreference
import top.yukonga.miuix.kmp.theme.MiuixTheme.colorScheme

/**
 * 设置页那一段「开发」 (2.8.1 #16; 2026-11-17 按主人口径改成「一个应用 + 一份数据包」)
 *
 * 一段话 + 四行:
 *
 * | 行 | 做什么 |
 * | :-- | :-- |
 * | Luwi 开发台 | 下那一件伴侣 APK, 再交给系统安装器 (它有界面, 只能装成应用) |
 * | 开发工具链 | 把 `luwi-toolchain.zip` 下到 Luwi 自己的目录, 再交给特权进程 — **不装第二个应用** |
 * | 连接开发台 | 绑上开发台, 读出它当前打开的项目 |
 * | 打开开发台 (虚拟屏) | 建屏并把开发台拉上去, 构建时在上面看进度 |
 * | 打开下载页 | 直链下不动时, 把人送到那一页自己挑 |
 *
 * **"自行下载" 在这一段是这个意思**: 应用只把包下下来, 装不装由人在系统安装器那一页点的那一下定
 * ([DevTools.download] 里没有一处替谁按那个安装键). 所以小字只报状态 (没装 / 正在下 / 已装 vX)
 */
@Composable
internal fun DevItems() {
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    // 正在下的是哪一件 (同一刻只让一件在跑: 两条一起往下冲只会两个都慢)
    var busy by remember { mutableStateOf<String?>(null) }
    // 上一趟的结果 (成了 / 为什么没成), 一句话
    var said by remember { mutableStateOf<String?>(null) }
    // 装没装要重读一次: 从安装器回来时界面还在, 只有这个记号变了才会再看一遍系统那一份
    var revision by remember { mutableIntStateOf(0) }
    // 工具链那一行的下载进度 (2.8.1 #49): 按下去当场看得见东西 —— 113 MB 中间那几分钟不再一声不响
    var stage by remember { mutableStateOf(ToolchainProgress.Phase.IDLE) }
    var got by remember { mutableStateOf(0L) }
    var size by remember { mutableStateOf(0L) }
    // 一行里那句人话: 下载中是百分比, 摊开 / 搬运是换站; 收工之后那一格回到平时的说明
    // (结果那一句仍交给 `said`, 两处念同一句话只是重复)
    val snapshot = ToolchainProgress.Snapshot(stage, got, size)
    val progressText = toolchainProgressText(context, snapshot)

    // 「从文件导入工具链」: 这台网络下 113 MB 常被掐断, 人在电脑上下好再选进来的一条
    val importLauncher = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri: Uri? ->
        if (uri != null) {
            haptic.confirm()
            scope.launch {
                said = withContext(Dispatchers.IO) { importToolchain(context, uri) }
                revision += 1
            }
        }
    }


    DevLines(said ?: stringResource(R.string.settings_dev_note))

    // 2026-11-17 起这一段是四件事: 新建应用 / 下工具链 / 从文件导入 / 打开开发台.
    // 开发台已经在本应用里, 所以既没有「下载开发台」也没有「连接开发台」两行
    Card {
        ArrowPreference(
            title = stringResource(R.string.settings_dev_new_title),
            summary = stringResource(R.string.settings_dev_new_summary),
            onClick = {
                haptic.contextClick()
                askProjectName(context) { name ->
                    if (name != null) {
                        scope.launch {
                            said = withContext(Dispatchers.IO) { LwForge.newProject(context, name) }
                            revision += 1
                        }
                    }
                }
            },
        )
        ArrowPreference(
            title = stringResource(R.string.settings_dev_toolchain_title),
            // 下载中那一行写「下载中 42% (47.3 MB / 113.0 MB)」; 平时还是那句说明
            summary = if (snapshot.running) progressText else stringResource(R.string.settings_dev_toolchain_summary),
            onClick = {
                // 同一条链上只许跑一趟: 113 MB 两趟一起冲只会两个都慢。
                // 本页的 stage 只看得见自己点的那一趟 —— 门户 worker 正在下时本页 stage 还是 IDLE,
                // 所以还要看进程里那一份读数 (2026-11-25 审查: 跨入口互斥)
                if (snapshot.running || ToolchainPack.progress.running) {
                    haptic.contextClick()
                    said = context.getString(R.string.settings_dev_toolchain_wait)
                } else {
                    haptic.confirm()
                    stage = ToolchainProgress.Phase.DOWNLOADING
                    got = 0L
                    size = 0L
                    scope.launch {
                        // 兜底 (2026-11-24 审查): install 自己会把读数收成 FAILED, 这一层再挡一次 ——
                        // 协程里抛出去就是一场没人报的失败, 那一行会永远停在"正在装"
                        //
                        // **取消要原样抛回去** (2026-11-25 审查): 人离开这一页时 scope 被取消,
                        // 那不是"没装成" —— 接住它会往已取消的协程写 said / stage, 屏幕上闪一句假失败
                        said = try {
                            withContext(Dispatchers.IO) {
                                DevToolchain.install(context) { downloaded, total ->
                                    // 回调在下载线程上: 只搬数, 阶段跟着 ToolchainPack 那一份走
                                    got = downloaded
                                    size = total
                                    stage = ToolchainPack.progress.phase
                                }
                            }
                        } catch (cancel: CancellationException) {
                            throw cancel
                        } catch (error: Throwable) {
                            "工具链没装成: ${error.message ?: error.javaClass.simpleName}"
                        }
                        // 读数收尾: 还在"在跑"就不许留在那一档 (否则这一行永远点不动)
                        val settled = ToolchainPack.progress
                        stage = if (settled.running) ToolchainProgress.Phase.FAILED else settled.phase
                        got = settled.downloaded
                        size = settled.total
                        revision += 1
                    }
                }
            },
        )
        // 进度条紧贴那一行下面 (只在跑的时候画): 4 dp 圆角条, 宽度就是百分比
        if (snapshot.running) {
            ToolchainBar(percent = snapshot.percent)
        }
        ArrowPreference(
            title = stringResource(R.string.settings_dev_import_title),
            summary = stringResource(R.string.settings_dev_import_summary),
            onClick = {
                haptic.contextClick()
                importLauncher.launch("application/zip")
            },
        )
        ArrowPreference(
            title = stringResource(R.string.settings_dev_open_title),
            summary = stringResource(R.string.settings_dev_open_summary),
            onClick = {
                haptic.contextClick()
                scope.launch {
                    said = withContext(Dispatchers.IO) { LwForge.openConsole(context) }
                }
            },
        )
    }

    Card {
        ArrowPreference(
            title = stringResource(R.string.settings_dev_page),
            summary = stringResource(R.string.settings_dev_page_summary),
            onClick = {
                haptic.contextClick()
                openPage(context, DevTools.PAGE)?.let { said = it }
            },
        )
    }
}

/** 段里那一句话 (与 [PlaceholderItems] 同一种排法: 不进卡片, 一行小字) */
@Composable
private fun DevLines(text: String) {
    Column(modifier = Modifier.fillMaxWidth().padding(UiSpacing.Large)) {
        Text(text = text, color = colorScheme.onSurfaceVariantActions)
    }
}

/**
 * 工具链那一行下面的进度条 (2.8.1 #49)
 *
 * 自己画 (不在 material3 那边找): 本项目不依赖 material3, miuix 那套里也没有这一档, 而这一条
 * 只要「底 + 填充」两块 —— 4 dp 高、2 dp 圆角, 填充宽度就是百分比
 *
 * @param percent 0..100; 拿不到总长时是 0, 于是条是空的但那一行仍报"已下多少"
 */
@Composable
private fun ToolchainBar(percent: Int) {
    val fraction = (percent.coerceIn(0, 100) / 100f)
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = UiSpacing.Large, end = UiSpacing.Large, bottom = UiSpacing.Medium)
            .height(4.dp)
            .clip(RoundedCornerShape(2.dp))
            .background(colorScheme.onSurfaceVariantSummary.copy(alpha = 0.16f)),
    ) {
        Box(
            modifier = Modifier
                .fillMaxHeight()
                .fillMaxWidth(fraction)
                .clip(RoundedCornerShape(2.dp))
                .background(colorScheme.primary),
        )
    }
}

/**
 * 进度那一句人话 (设置页那一行与门户抽屉念的是同一份)
 *
 * 三个数说清一件事: 百分比 + 已下 / 总字节. 拿不到总长时只报已下多少 (不假装知道还剩多久);
 * 解包与搬运那两站没有可数的字节, 就直说"在解包 / 在交给特权进程"; 收尾那两档念的是结论
 * (`ready` 与 `failed` 的 note 由 [ToolchainPack] 写进去)
 */
internal fun toolchainProgressText(context: Context, progress: ToolchainProgress.Snapshot): String =
    when (progress.phase) {
        ToolchainProgress.Phase.DOWNLOADING -> if (progress.total > 0L) {
            context.getString(
                R.string.settings_dev_toolchain_progress,
                progress.percent,
                ToolchainProgress.bytesText(progress.downloaded),
                ToolchainProgress.bytesText(progress.total),
            )
        } else {
            context.getString(
                R.string.settings_dev_toolchain_got,
                ToolchainProgress.bytesText(progress.downloaded),
            )
        }
        ToolchainProgress.Phase.UNPACKING -> context.getString(R.string.settings_dev_toolchain_unpacking)
        ToolchainProgress.Phase.STAGING -> context.getString(R.string.settings_dev_toolchain_staging)
        ToolchainProgress.Phase.READY, ToolchainProgress.Phase.FAILED -> progress.note
        ToolchainProgress.Phase.IDLE -> ""
    }

/**
 * 问一个应用名 (系统输入框那一层, 少一层 Compose 依赖)
 *
 * 只收一个名字; slug 与包名由 [LwForge.newProject] 按规则生成
 */
internal fun askProjectName(context: Context, onName: (String?) -> Unit) {
    val input = android.widget.EditText(context).apply {
        hint = "比如 记账本"
        setSingleLine(true)
    }
    android.app.AlertDialog.Builder(context)
        .setTitle(R.string.settings_dev_new_title)
        .setView(input)
        .setPositiveButton(android.R.string.ok) { _, _ -> onName(input.text?.toString().orEmpty()) }
        .setNegativeButton(android.R.string.cancel) { _, _ -> onName(null) }
        .show()
}

/**
 * 把人选的那份 zip 抄进 Luwi 自己的目录, 再交给 [ToolchainPack.installFromZip]
 *
 * 选进来的东西只当**一份数据**看: 抄完先验整包 sha256, 不对就一句话回绝
 */
internal fun importToolchain(context: Context, uri: Uri): String {
    val root = context.getExternalFilesDir("toolchain-pack") ?: return "这块设备上没有外部目录"
    root.mkdirs()
    val target = java.io.File(root, DevTools.TOOLCHAIN_ASSET)
    runCatching {
        context.contentResolver.openInputStream(uri)?.use { input ->
            target.outputStream().use { sink -> input.copyTo(sink) }
        } ?: error("这个 URI 打不开")
    }.getOrElse { return "文件读不动: ${it.message ?: it.javaClass.simpleName}" }
    return ToolchainPack.installFromZip(context, target)
}
