/*
 * 「自检」对话框 (主人 2026-11-08: 先自检; 自检解决不了, 由人自己决定要不要匿名上报)
 *
 * 三条线画在这里:
 * 1. 一打开就**先把报告排出来** (本机读取, 一个字节不出门) —— 多数人照着这张表就能自己修好;
 * 2. 出门只有一条路: 点「匿名上报」→ 弹一次确认 → 发出去的只有这张表 (机型/系统/版本/各层状态),
 *    不带截图、不带输入、不带账号, 也不带宿主日志;
 * 3. 失败只说一句人话, 不把栈丢给用户。
 *
 * 报告怎么排 (纯函数) 在 [io.github.yuloong07star.luwi.doctor.DoctorReport.toText],
 * 这里只负责显示、复制、上报。
 */
package io.github.yuloong07star.luwi.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.clip
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import io.github.yuloong07star.luwi.R
import io.github.yuloong07star.luwi.doctor.Doctor
import io.github.yuloong07star.luwi.doctor.DoctorStatus
import io.github.yuloong07star.luwi.doctor.FailureIncident
import io.github.yuloong07star.luwi.feedback.Feedback
import io.github.yuloong07star.luwi.feedback.FeedbackSubmit
import io.github.yuloong07star.luwi.feedback.PublicUrls
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import top.yukonga.miuix.kmp.basic.ButtonDefaults
import top.yukonga.miuix.kmp.basic.Text
import top.yukonga.miuix.kmp.basic.TextButton
import top.yukonga.miuix.kmp.overlay.OverlayDialog
import top.yukonga.miuix.kmp.theme.MiuixTheme
import top.yukonga.miuix.kmp.theme.MiuixTheme.colorScheme
import top.yukonga.miuix.kmp.utils.overScrollVertical

/** 报告区的最高高度: 整个对话框还能在外层滚动, 这里再限高给结果区与按钮留出可见空间 */
private val ReportMaxHeight = 220.dp

/** 整个自检内容区的最高高度: 小屏或结果文案较长时整框可滚, 不把结果和地址裁出屏外 */
private val DoctorContentMaxHeight = 560.dp

/**
 * 自检与上报对话框
 *
 * 反馈群号与进群 / 反馈页入口全部取自 [PublicUrls]; 启动失败 / 页面停摆时由调用方传入
 * [FailureIncident], 报告里会多出失败阶段、脱敏原因、WebView 与宿主状态.
 */
@Composable
internal fun DoctorDialog(
    onDismissRequest: () -> Unit,
    incident: FailureIncident? = null,
) {
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()

    // 失败阶段切换时只刷新报告内容, 不重置正在看的对话框或发送状态
    var report by remember(incident) { mutableStateOf(Doctor.collect(context, incident)) }
    var askingToSend by remember { mutableStateOf(false) }
    var sending by remember { mutableStateOf(false) }
    // null = 还没报过, "" = 报成功, 其它 = 一句人话
    var outcome by remember { mutableStateOf<String?>(null) }
    // 上报失败后的兜底现场: 完整报告是否已进剪贴板 / 给人打开的正确反馈页地址 / 打开失败原因
    var fallbackCopied by remember { mutableStateOf(false) }
    var fallbackUrl by remember { mutableStateOf<String?>(null) }
    var openProblem by remember { mutableStateOf<String?>(null) }
    // 手动复制是否失败; 报告区始终可长按选字, 失败时给可执行提示而不是假报已复制
    var copyFailed by remember { mutableStateOf(false) }

    val text = remember(report) {
        report.toText(
            app = FeedbackSubmit.appLine(context),
            device = FeedbackSubmit.deviceLine(context),
        )
    }

    fun copyReport(): Boolean = runCatching {
        val clipboard = context.getSystemService(ClipboardManager::class.java)
        clipboard?.setPrimaryClip(ClipData.newPlainText("Luwi doctor", text))
        clipboard != null
    }.getOrDefault(false)

    fun copyOut() {
        val copied = copyReport()
        copyFailed = !copied
        Toast.makeText(
            context,
            if (copied) R.string.doctor_copied else R.string.doctor_copy_failed,
            Toast.LENGTH_SHORT,
        ).show()
    }

    fun copyGroup() {
        val copied = runCatching {
            val clipboard = context.getSystemService(ClipboardManager::class.java)
            clipboard?.setPrimaryClip(ClipData.newPlainText("Luwi group", PublicUrls.QQ_GROUP))
            clipboard != null
        }.getOrDefault(false)
        Toast.makeText(
            context,
            if (copied) {
                context.getString(R.string.doctor_group_copied)
            } else {
                context.getString(R.string.doctor_group_copy_failed, PublicUrls.QQ_GROUP)
            },
            Toast.LENGTH_SHORT,
        ).show()
    }

    OverlayDialog(
        show = true,
        title = stringResource(R.string.doctor_title),
        summary = stringResource(R.string.doctor_summary),
        defaultWindowInsetsPadding = false,
        onDismissRequest = onDismissRequest,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(max = DoctorContentMaxHeight)
                .overScrollVertical()
                .verticalScroll(rememberScrollState()),
        ) {
            // 上报结果 / 回退地址 / 剪贴板失败提示放在最上面: 结果一出现就能看到, 不跟长报告和按钮抢屏高
            outcome?.let { message ->
                Text(
                    text = if (message.isEmpty()) {
                        stringResource(R.string.doctor_send_ok)
                    } else {
                        stringResource(R.string.doctor_send_failed, message)
                    },
                    style = MiuixTheme.textStyles.footnote1,
                    color = if (message.isEmpty()) colorScheme.onSurfaceVariantSummary else colorScheme.error,
                )
                if (message.isNotEmpty()) {
                    fallbackUrl?.let { url ->
                        Spacer(Modifier.height(4.dp))
                        Text(
                            text = stringResource(
                                if (fallbackCopied) {
                                    R.string.doctor_fallback_copied
                                } else {
                                    R.string.doctor_fallback_not_copied
                                },
                                url,
                            ),
                            style = MiuixTheme.textStyles.footnote1,
                            color = colorScheme.onSurfaceVariantSummary,
                        )
                    }
                }
                Spacer(Modifier.height(10.dp))
            }
            if (copyFailed) {
                Text(
                    text = stringResource(R.string.doctor_copy_failed),
                    style = MiuixTheme.textStyles.footnote1,
                    color = colorScheme.error,
                )
                Spacer(Modifier.height(8.dp))
            }
            openProblem?.let { problem ->
                Text(
                    text = problem,
                    style = MiuixTheme.textStyles.footnote1,
                    color = colorScheme.error,
                )
                Spacer(Modifier.height(8.dp))
            }
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = ReportMaxHeight)
                    .overScrollVertical()
                    .verticalScroll(rememberScrollState())
                    .padding(bottom = 12.dp),
            ) {
                // 剪贴板不可用时人还能长按选字复制完整报告 (手动兜底必须真的可执行)
                SelectionContainer {
                    Column(modifier = Modifier.fillMaxWidth()) {
                        text.lineSequence().forEach { line ->
                            // 只有 FAIL 用红: 别的都用次级色, 免得满屏红把人吓一跳
                            val color = if (line.startsWith("[FAIL]")) {
                                colorScheme.error
                            } else {
                                colorScheme.onSurfaceVariantSummary
                            }
                            Text(
                                text = line,
                                style = MiuixTheme.textStyles.footnote1.copy(fontFamily = FontFamily.Monospace),
                                color = color,
                            )
                        }
                    }
                }
            }

            // 先说清「为什么值得上报」 (主人 2026-11-08: 光有自检不够, 得让人知道上报是为了把问题修掉)
            Text(
                text = stringResource(R.string.doctor_why),
                style = MiuixTheme.textStyles.footnote1,
                color = colorScheme.onSurfaceVariantSummary,
            )

            if (PublicUrls.QQ_GROUP.isNotBlank()) {
                // 群号放在按钮上面 (主人: 优先附群号, 加群修得更快, 也是对我们的支持)
                // 整行可点就复制, 不再单独占一个大按钮
                Spacer(Modifier.height(4.dp))
                Text(
                    text = stringResource(R.string.doctor_group_line, PublicUrls.QQ_GROUP),
                    style = MiuixTheme.textStyles.footnote1,
                    color = colorScheme.primary,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(8.dp))
                        .clickable {
                            haptic.contextClick()
                            copyGroup()
                        }
                        .padding(vertical = 4.dp),
                )
            }

            Spacer(Modifier.height(10.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                MiniAction(stringResource(R.string.doctor_copy)) {
                    haptic.contextClick()
                    copyOut()
                }
                MiniAction(stringResource(R.string.doctor_recheck)) {
                    haptic.contextClick()
                    outcome = null
                    fallbackCopied = false
                    fallbackUrl = null
                    openProblem = null
                    copyFailed = false
                    report = Doctor.collect(context, incident)
                }
                if (report.needsAttention) {
                    MiniAction(
                        text = if (sending) stringResource(R.string.doctor_sending) else stringResource(R.string.doctor_send),
                        tint = colorScheme.primary,
                        filled = true,
                        onClick = {
                            if (sending) return@MiniAction
                            haptic.contextClick()
                            askingToSend = true
                        },
                    )
                }
            }

            Spacer(Modifier.height(8.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                MiniAction(stringResource(R.string.doctor_feedback_page)) {
                    haptic.contextClick()
                    openProblem = openPage(context, PublicUrls.FEEDBACK_PAGE)
                }
                MiniAction(stringResource(R.string.doctor_open_qq_group)) {
                    haptic.contextClick()
                    openProblem = openPage(context, PublicUrls.GROUP_QQ)
                }
            }

        }
    }

    if (askingToSend) {
        OverlayDialog(
            show = true,
            title = stringResource(R.string.doctor_send_confirm_title),
            summary = stringResource(R.string.doctor_send_confirm_summary),
            defaultWindowInsetsPadding = false,
            onDismissRequest = { askingToSend = false },
        ) {
            Column(modifier = Modifier.fillMaxWidth()) {
                Row(horizontalArrangement = Arrangement.SpaceBetween) {
                    TextButton(
                        text = stringResource(R.string.button_cancel),
                        onClick = {
                            haptic.contextClick()
                            askingToSend = false
                        },
                        modifier = Modifier.weight(1f),
                    )
                    Spacer(Modifier.width(20.dp))
                    TextButton(
                        text = stringResource(R.string.doctor_send_confirm_send),
                        onClick = {
                            haptic.confirm()
                            askingToSend = false
                            sending = true
                            scope.launch {
                                val error = withContext(Dispatchers.IO) {
                                    FeedbackSubmit.post(
                                        FeedbackSubmit.endpoint(context),
                                        FeedbackSubmit.payload(
                                            Feedback.Kind.ISSUE,
                                            text,
                                            "",
                                            FeedbackSubmit.appLine(context),
                                            FeedbackSubmit.deviceLine(context),
                                        ),
                                    )
                                }
                                if (error == null) {
                                    outcome = ""
                                    fallbackCopied = false
                                    fallbackUrl = null
                                    openProblem = null
                                    copyFailed = false
                                } else {
                                    // 断网 / 接口报错: 先把完整报告放进剪贴板, 再打开官网的人类反馈页
                                    val copied = copyReport()
                                    outcome = error
                                    fallbackCopied = copied
                                    copyFailed = !copied
                                    fallbackUrl = PublicUrls.FEEDBACK_PAGE
                                    openProblem = openPage(context, PublicUrls.FEEDBACK_PAGE)
                                }
                                sending = false
                            }
                        },
                        modifier = Modifier.weight(1f),
                        colors = ButtonDefaults.textButtonColorsPrimary(),
                    )
                }
            }
        }
    }
}

/**
 * 一颗小胶囊按钮
 *
 * 主人 2026-11-08「按键太大号了, 很丑」—— miuix 的 [TextButton] 自带很大的最小高度,
 * 四个排下来像四面墙; 这里自己画一颗 32dp 高的小胶囊, 三个并成一行。
 * 高亮的那颗 (匿名上报) 只多一层淡淡的底色与更实的边, 不用整块主色, 免得抢走报告的注意力。
 */
@Composable
private fun MiniAction(
    text: String,
    tint: androidx.compose.ui.graphics.Color = colorScheme.onSurfaceVariantActions,
    filled: Boolean = false,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(50)
    Box(
        modifier = Modifier
            .clip(shape)
            .then(
                if (filled) {
                    Modifier.background(colorScheme.primary.copy(alpha = 0.13f))
                } else {
                    Modifier
                },
            )
            .border(1.dp, tint.copy(alpha = if (filled) 0.5f else 0.26f), shape)
            .clickable(onClick = onClick)
            .padding(horizontal = 13.dp, vertical = 7.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = text,
            style = MiuixTheme.textStyles.footnote1,
            color = if (filled) colorScheme.primary else tint,
        )
    }
}
