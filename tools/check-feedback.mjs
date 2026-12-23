/**
 * 2.8.3 #4 反馈地址统一与失败回退的静态判据
 *
 * 用法: node tools/check-feedback.mjs   (不需要设备, 不请求外网; 外网真值只作为本文件里的期望值)
 *
 * 钉住五件事:
 * 1. PublicUrls.kt 是应用里唯一的公开地址真值表, 页面与程序接口分开
 * 2. 代码 / 界面文案里没有旧仓库、旧域名、错误路径残留, 官方地址字面量只在真值表
 * 3. 启动失败 / 开屏停摆都走原生自检与完整诊断, 失败上报会复制完整报告并弹应用内反馈弹窗
 * 4. 普通反馈的公开 / 私密兜底、二维码目标、进群入口都与真值表同源
 * 5. 升级迁移只清旧默认值, 保留用户自定义地址
 */

import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = new URL('../', import.meta.url)
const rootPath = fileURLToPath(root)
const read = (path) => readFile(new URL(path, root), 'utf8')
function between(source, from, to) {
  const start = source.indexOf(from)
  const end = source.indexOf(to, start + from.length)
  if (start < 0 || end < 0) throw new Error(`check-feedback slice failed: ${from}`)
  return source.slice(start, end + to.length)
}

let checks = 0
let failures = 0
function check(name, got, want = true) {
  checks += 1
  const same = JSON.stringify(got) === JSON.stringify(want)
  if (!same) failures += 1
  console.log(
    `${same ? 'ok  ' : 'FAIL'} ${name}`
      + (same ? '' : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`),
  )
}

const P = 'app/src/main/java/io/github/yuloong07star/luwi/'
const publicUrls = await read(`${P}feedback/PublicUrls.kt`)
const feedback = await read(`${P}feedback/Feedback.kt`)
const submit = await read(`${P}feedback/FeedbackSubmit.kt`)
const issue = await read(`${P}feedback/FeedbackIssue.kt`)
const migration = await read(`${P}feedback/AddressMigration.kt`)
const doctor = await read(`${P}doctor/Doctor.kt`)
const incident = await read(`${P}doctor/FailureDiagnostics.kt`)
const doctorDialog = await read(`${P}ui/DoctorDialog.kt`)
const feedbackDialog = await read(`${P}ui/FeedbackDialog.kt`)
const host = await read(`${P}ui/HostScreen.kt`)
const aboutSettings = await read(`${P}update/AboutSettings.kt`)
const aboutDialogs = await read(`${P}ui/AboutDialogs.kt`)
const settings = await read(`${P}ui/SettingsScreen.kt`)
const accountWire = await read(`${P}account/AccountWire.kt`)
const edgeRemote = await read(`${P}tool/EdgeRemote.kt`)
const devTools = await read(`${P}tool/DevTools.kt`)
const portalTerminal = await read(`${P}ui/PortalTerminal.kt`)
const wake = await read(`${P}wake/WakeWordDownload.kt`)
const en = await read('app/src/main/res/values/strings.xml')
const zh = await read('app/src/main/res/values-zh/strings.xml')
const hostPlugin = await read('host-plugin/index.mjs')
const modelCheck = await read('tools/check-model-files.mjs')
const truthDoc = await read('docs/feedback-url-truth.md').catch(() => '')

const EXPECTED = {
  SITE_ORIGIN: 'https://luwi.dpdns.org',
  HOME: 'https://luwi.dpdns.org/',
  FEEDBACK_PAGE: 'https://luwi.dpdns.org/report.html',
  FEEDBACK_ENDPOINT: 'https://luwi.dpdns.org/feedback',
  LOGIN: 'https://luwi.dpdns.org/login',
  GROUP_QQ: 'https://qm.qq.com/q/M76z8csaqG',
  GROUP_FEISHU: 'https://luwi.dpdns.org/g/feishu',
  GROUP_QQ_QR: 'https://luwi.dpdns.org/assets/group-qq.webp',
  GROUP_FEISHU_QR: 'https://luwi.dpdns.org/assets/group-feishu.webp?v=20261104b',
  QQ_GROUP: '1130917719',
  EMAIL: '3021605064@qq.com',
  REPO_SLUG: 'Luwi-developers/Luwi',
  REPOSITORY: 'https://github.com/Luwi-developers/Luwi',
  ISSUE_NEW_PAGE: 'https://github.com/Luwi-developers/Luwi/issues/new',
  ISSUES_PAGE: 'https://github.com/Luwi-developers/Luwi/issues',
  ISSUES_API: 'https://api.github.com/repos/Luwi-developers/Luwi/issues',
  RELEASES_PAGE: 'https://github.com/Luwi-developers/Luwi/releases',
  UPDATE_SOURCE: 'https://api.github.com/repos/Luwi-developers/Luwi/releases/latest',
  WAKE_WORD_RELEASE: 'https://github.com/Luwi-developers/Luwi/releases/download/models-kws-2024-01-01',
  PC_INSTALL: 'https://github.com/Luwi-developers/luwi-dsh-sync',
  EDGE_TOKEN: 'https://luwi.dpdns.org/api/edge-token',
  DEVTOOLS_MIRROR: 'https://luwi.dpdns.org/dl',
}

/* ── 1. 唯一公开地址表 ─────────────────────────────────────────────── */
check('真值表文档写出页面 / 接口 / issue / 邮箱 / 群 / 更新源', [
  truthDoc.includes('report.html'),
  truthDoc.includes('/feedback'),
  truthDoc.includes('/issues/new'),
  truthDoc.includes('3021605064@qq.com'),
  truthDoc.includes('qm.qq.com/q/M76z8csaqG'),
  truthDoc.includes('luwi.dpdns.org/g/feishu'),
  truthDoc.includes('Luwi-developers/Luwi/releases/latest'),
], [true, true, true, true, true, true, true])

for (const [name, want] of Object.entries(EXPECTED)) {
  const match = new RegExp(`const val\\s+${name}\\s*=\\s*"([^"]+)"`).exec(publicUrls)
  check(`PublicUrls.${name} 等于官方真值`, match?.[1] ?? null, want)
}

check('反馈页与程序 POST 接口是两个不同地址', [
  EXPECTED.FEEDBACK_PAGE !== EXPECTED.FEEDBACK_ENDPOINT,
  EXPECTED.FEEDBACK_PAGE.endsWith('/report.html'),
  EXPECTED.FEEDBACK_ENDPOINT.endsWith('/feedback'),
  !EXPECTED.FEEDBACK_ENDPOINT.endsWith('.html'),
], [true, true, true, true])
check('PublicUrls 把反馈接口标注为程序 POST, 不当人类页面', [
  publicUrls.includes('只接受程序 POST JSON'),
  publicUrls.includes('绝不当人类页面打开或展示'),
], [true, true])

async function walk(dir) {
  const out = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const target = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...await walk(target))
    else out.push(target)
  }
  return out
}

const appFiles = await walk(join(rootPath, 'app/src'))
const textFiles = appFiles.filter((p) => /\.(kt|xml)$/.test(p))
const mainTextFiles = textFiles.filter((p) => relative(rootPath, p).replaceAll('\\', '/').startsWith('app/src/main/'))
const officialLiteral = /https:\/\/(?:luwi\.dpdns\.org|github\.com\/Luwi-developers\/|api\.github\.com\/repos\/Luwi-developers\/)/
const publicUrlsPath = join(rootPath, `${P}feedback/PublicUrls.kt`)
const leakedOfficial = []
const leakedContacts = []
const oldRepo = []
for (const file of textFiles) {
  const text = await readFile(file, 'utf8')
  const name = relative(rootPath, file).replaceAll('\\', '/')
  if (mainTextFiles.includes(file) && file !== publicUrlsPath) {
    if (officialLiteral.test(text)) leakedOfficial.push(name)
    if (/1130917719|3021605064@qq\.com/.test(text)) leakedContacts.push(name)
  }
  if (/yuloong07-star\/(?:Luwi|DSH-LW)/.test(text)) oldRepo.push(name)
}
check('主代码与资源里的官方地址字面量只在 PublicUrls.kt', leakedOfficial, [])
check('主代码与资源里的公开群号 / 邮箱字面量只在 PublicUrls.kt', leakedContacts, [])
check('应用源码与测试无旧仓库全名 (迁移用片段拼出)', oldRepo, [])
check('宿主插件不再引用旧应用仓库', /yuloong07-star\/(?:Luwi|DSH-LW)/.test(hostPlugin), false)

/* ── 2. 反馈模块与普通对话 ─────────────────────────────────────────── */
check('Feedback 从真值表取仓库 / 邮箱, 兜底地址统一原反馈窗 QQ 邮箱', [
  feedback.includes('const val REPO = PublicUrls.REPO_SLUG'),
  feedback.includes('const val ISSUE_PAGE = PublicUrls.ISSUE_NEW_PAGE'),
  feedback.includes('const val EMAIL = PublicUrls.EMAIL'),
  feedback.includes('mailto:${PublicUrls.EMAIL}?subject='),
  feedback.includes('fun fallbackUrl(subject: String): String = mailUrl(subject)'),
  feedbackDialog.includes('Feedback.fallbackUrl(mailSubject)'),
  feedbackDialog.includes('Feedback.ISSUE_PAGE') === false,
], [true, true, true, true, true, true, true])
check('FeedbackSubmit 缺省端点同源 + 程序 POST + 读取时迁移', [
  submit.includes('const val DEFAULT_ENDPOINT = PublicUrls.FEEDBACK_ENDPOINT'),
  submit.includes('AddressMigration.keep('),
  submit.includes('StoredAddress.FEEDBACK_ENDPOINT'),
  submit.includes('requestMethod = "POST"'),
  submit.includes('instanceFollowRedirects = false'),
  submit.includes('return kept ?: PublicUrls.FEEDBACK_ENDPOINT'),
], [true, true, true, true, true, true])
check('FeedbackIssue 走真值表 issue API', [
  issue.includes('URL(PublicUrls.ISSUES_API)'),
  issue.includes('requestMethod = "POST"'),
], [true, true])
check('普通反馈兜底复制完整草稿 / 剪贴板异常不崩溃 / 显示地址', [
  feedbackDialog.includes('fun copyAndOpen(text: String, target: String)'),
  between(feedbackDialog, 'fun copyAndOpen(text: String, target: String) {', 'refused = openPage(context, target)')
    .includes('runCatching {'),
  feedbackDialog.includes('copyFailed = !didCopy'),
  feedbackDialog.includes('fallbackUrl = target'),
  feedbackDialog.includes('refused = openPage(context, target)'),
  feedbackDialog.includes('R.string.settings_feedback_copy_failed'),
  feedbackDialog.includes('R.string.settings_feedback_fallback_url'),
  feedbackDialog.includes('if (copied || copyFailed) {'),
  feedbackDialog.includes('PublicUrls.GROUP_QQ'),
  feedbackDialog.includes('PublicUrls.GROUP_FEISHU'),
], [true, true, true, true, true, true, true, true, true, true])
check('普通反馈提交时快照草稿 / 方式 / 去处, 慢请求不被切 Tab 或改文本错配', [
  feedbackDialog.includes('val submittedKind = kind'),
  feedbackDialog.includes('val submittedBody = body'),
  feedbackDialog.includes('val submittedContact = contact'),
  feedbackDialog.includes('val submittedAttachment = attachment'),
  feedbackDialog.includes('val submittedDraft = Feedback.compose('),
  feedbackDialog.includes('val submittedChosen = if (submittedKind == 0) Feedback.Kind.ISSUE else Feedback.Kind.EMAIL'),
  feedbackDialog.includes('onTabSelected = { if (!busy) kind = it }'),
  (feedbackDialog.match(/enabled = !busy/g) ?? []).length,
  feedbackDialog.includes('draftText()'),
], [true, true, true, true, true, true, true, 4, false])
const feedbackRoutes = between(
  feedbackDialog,
  'when (Feedback.route(submittedChosen',
  '// 反馈也是一张"要打字"的窗',
)
const mailBranch = between(feedbackRoutes, 'Feedback.Route.MAIL -> {', 'Feedback.Route.ISSUE -> {')
const issueBranch = between(feedbackRoutes, 'Feedback.Route.ISSUE -> {', 'Feedback.Route.POST -> {')
const postBranch = between(feedbackRoutes, 'Feedback.Route.POST -> {', 'Feedback.Route.COPY_NO_BACKEND -> {')
const noBackendBranch = between(
  feedbackRoutes,
  'Feedback.Route.COPY_NO_BACKEND -> {',
  'Feedback.Route.COPY_WITH_ATTACHMENT -> {',
)
const attachmentBranch = feedbackRoutes.slice(feedbackRoutes.indexOf('Feedback.Route.COPY_WITH_ATTACHMENT -> {'))
check('普通反馈 MAIL 分支: 发送与失败回退共用提交快照和邮件去处', [
  mailBranch.includes('FeedbackMail.send(channel, mailSubject, submittedDraft)'),
  mailBranch.includes('copyAndOpen(submittedDraft, Feedback.mailUrl(mailSubject))'),
  mailBranch.includes('draftText()') || mailBranch.includes('body,') || mailBranch.includes('kind,'),
], [true, true, false])
check('普通反馈 ISSUE 分支: 标题 / 正文 / 失败回退共用提交快照和 issue 页', [
  issueBranch.includes('FeedbackIssue.titleOf(submittedBody, submittedApp)'),
  issueBranch.includes('FeedbackIssue.create(channel.githubToken, title, submittedDraft)'),
  issueBranch.includes('copyAndOpen(submittedDraft, Feedback.fallbackUrl(mailSubject))'),
  issueBranch.includes('draftText()') || issueBranch.includes('titleOf(body'),
], [true, true, true, false])
check('普通反馈 POST 分支: payload 与失败回退都用提交快照与同一去向', [
  postBranch.includes('kind = submittedChosen,'),
  postBranch.includes('body = submittedBody,'),
  postBranch.includes('contact = submittedContact,'),
  postBranch.includes('app = submittedApp,'),
  postBranch.includes('device = submittedDevice,'),
  postBranch.includes('submittedDraft,\n                            Feedback.fallbackUrl(mailSubject),'),
  postBranch.includes('draftText()') || postBranch.includes('kind = chosen') || postBranch.includes('body = body'),
], [true, true, true, true, true, true, false])
check('普通反馈 COPY_NO_BACKEND / COPY_WITH_ATTACHMENT 分支都配对提交快照', [
  noBackendBranch.includes('copyAndOpen(submittedDraft, Feedback.fallbackUrl(mailSubject))'),
  attachmentBranch.includes('copyAndOpen(submittedDraft, Feedback.fallbackUrl(mailSubject))'),
  noBackendBranch.includes('draftText()') || attachmentBranch.includes('draftText()'),
], [true, true, false])
check('反馈地址兜底统一原反馈窗 QQ 邮箱 (未触发反馈窗口也给同一邮箱)', [
  !feedbackDialog.includes('Feedback.ISSUE_PAGE'),
  !feedbackDialog.includes('PublicUrls.FEEDBACK_PAGE'),
  doctorDialog.includes('PublicUrls.EMAIL'),
  host.includes('mailto:${PublicUrls.EMAIL}'),
  zh.includes('未弹出时请发邮件至 %1$s'),
  en.includes('If it does not open, email %1$s'),
], [true, true, true, true, true, true])
check('人类入口不把程序 POST 接口当网页打开', [
  doctorDialog.includes('PublicUrls.FEEDBACK_ENDPOINT'),
  feedbackDialog.includes('PublicUrls.FEEDBACK_ENDPOINT'),
  host.includes('PublicUrls.FEEDBACK_ENDPOINT'),
  aboutDialogs.includes('PublicUrls.FEEDBACK_ENDPOINT'),
  settings.includes('PublicUrls.FEEDBACK_ENDPOINT'),
], [false, false, false, false, false])

/* ── 3. 启动失败 / 页面停摆的原生诊断与回退 ───────────────────────── */
check('Doctor.collect 接收失败现场并在设备行后追加四行', [
  doctor.includes('fun collect(context: Context, incident: FailureIncident? = null): DoctorReport'),
  doctor.includes('if (incident != null) addAll(incident.checks())'),
  doctor.includes('DoctorReport(checks)'),
], [true, true, true])
check('FailureIncident 生成阶段 / 脱敏原因 / WebView / 宿主四行', [
  incident.includes('HOST_START("host_start", "宿主启动失败")'),
  incident.includes('PAGE_STUCK("page_stuck", "开屏页面加载停摆")'),
  incident.includes('PAGE_RENDERER_GAVE_UP("page_renderer_gave_up"'),
  incident.includes('DoctorCheck("失败阶段", DoctorStatus.FAIL'),
  incident.includes('DoctorCheck("失败原因", DoctorStatus.FAIL'),
  incident.includes('DoctorCheck(\n            "WebView"'),
  incident.includes('DoctorCheck(\n            "宿主状态"'),
  incident.includes('FailureDiagnostics.sanitizeReason(rawReason)'),
  incident.includes('FailureDiagnostics.sanitizeReason(rawHost)'),
], [true, true, true, true, true, true, true, true, true])
check('失败原因脱敏覆盖凭据 / 令牌 / 路径 / 长度', [
  incident.includes('sensitiveQuery = Regex'),
  incident.includes('token|access_token|refresh_token|api_key|apikey|key|secret|password|passwd|code|state|ls'),
  incident.includes('urlUserInfo = Regex'),
  incident.includes('bearer = Regex'),
  incident.includes('tokenLike = Regex'),
  incident.includes('localPath = Regex'),
  incident.includes('const val MAX_REASON = 240'),
  incident.includes('return "未提供"'),
], [true, true, true, true, true, true, true, true])
check('自检对话框接收 incident 并展示可手动选字的完整报告', [
  doctorDialog.includes('incident: FailureIncident? = null'),
  doctorDialog.includes('remember(incident) { mutableStateOf(Doctor.collect(context, incident)) }'),
  doctorDialog.includes('PublicUrls.QQ_GROUP'),
  doctorDialog.includes('FeedbackDialog('),
  doctorDialog.includes('PublicUrls.GROUP_QQ'),
  doctorDialog.includes('SelectionContainer {'),
  doctorDialog.includes('fun copyReport(): Boolean = runCatching {'),
  doctorDialog.includes('R.string.doctor_copy_failed'),
], [true, true, true, true, true, true, true, true])
check('自检结果与回退地址放在最上面, 整框可滚且报告区限高防裁切', [
  doctorDialog.includes('private val ReportMaxHeight = 220.dp'),
  doctorDialog.includes('private val DoctorContentMaxHeight = 560.dp'),
  doctorDialog.includes('.heightIn(max = DoctorContentMaxHeight)\n                .overScrollVertical()\n                .verticalScroll(rememberScrollState())'),
  doctorDialog.indexOf('outcome?.let { message ->') < doctorDialog.indexOf('.heightIn(max = ReportMaxHeight)'),
  doctorDialog.indexOf('if (copyFailed)') < doctorDialog.indexOf('.heightIn(max = ReportMaxHeight)'),
  doctorDialog.indexOf('openProblem?.let { problem ->') < doctorDialog.indexOf('.heightIn(max = ReportMaxHeight)'),
  doctorDialog.includes('R.string.doctor_fallback_not_copied'),
], [true, true, true, true, true, true, true])
check('群号复制失败提示可手动记下群号, 不复用报告长按指引', [
  doctorDialog.includes('R.string.doctor_group_copy_failed, PublicUrls.QQ_GROUP'),
  en.includes('Note the QQ group number manually: %1$s'),
  zh.includes('请手动记下 QQ 群号：%1$s'),
], [true, true, true])
check('自检上报失败: 复制完整报告 + 弹应用内反馈弹窗并预填报告 + 不跳浏览器', [
  doctorDialog.includes('clipboard?.setPrimaryClip(ClipData.newPlainText("Luwi doctor", text))'),
  doctorDialog.includes('feedbackSeed = text'),
  doctorDialog.includes('FeedbackDialog('),
  doctorDialog.includes('initialBody = seed'),
  doctorDialog.includes('onDismissRequest = { feedbackSeed = null }'),
  doctorDialog.includes('R.string.doctor_fallback_copied'),
  doctorDialog.includes('R.string.doctor_fallback_not_copied'),
  doctorDialog.includes('outcome = error'),
  doctorDialog.includes('outcome = ""'),
  doctorDialog.includes('copyFailed = !copied'),
  doctorDialog.includes('openPage(context, PublicUrls.FEEDBACK_PAGE)') === false,
  doctorDialog.includes('fallbackUrl = PublicUrls.FEEDBACK_PAGE') === false,
], [true, true, true, true, true, true, true, true, true, true, true, true])
check('开屏失败面板记录页面故障原因并传阶段标记', [
  host.includes('onProblem = { pageReason = it }'),
  host.includes('onProblem: (String) -> Unit = {}'),
  host.includes('PageStage.STUCK -> FailureStage.PAGE_STUCK'),
  host.includes('PageStage.DOWN_GAVE_UP -> FailureStage.PAGE_RENDERER_GAVE_UP'),
  host.includes('WebView renderer 退出 (crashed=${detail.didCrash()})'),
  host.includes('页面加载错误 ${error.errorCode}: ${error.description}'),
  host.includes('页面在 ${STUCK_SECONDS} 秒内没有渲染出 root'),
], [true, true, true, true, true, true, true])
check('原生启动失败页带阶段 / WebView / 宿主状态, 不依赖 WebView', [
  host.includes('private fun rememberFailureIncident('),
  host.includes('stage = (hostStatus as? HostStatus.Failed)?.let { FailureStage.HOST_START }'),
  host.includes('FailureIncident.of('),
  host.includes('webViewLabel = info?.label.orEmpty()'),
  host.includes('rawHost = DshHost.status.toString()'),
  host.includes('rawReason = rawReason.ifBlank { fallbackReason }'),
], [true, true, true, true, true, true])
check('启动失败页复制的是完整脱敏诊断而非裸原因, 剪贴板异常不假报成功', [
  host.includes('Doctor.collect(context, incident).toText('),
  host.includes('FeedbackSubmit.appLine(context)'),
  host.includes('FeedbackSubmit.deviceLine(context)'),
  host.includes('ClipData.newPlainText("Luwi diagnostics", full)'),
  host.includes('if (copied) R.string.doctor_copied else R.string.boot_copy_failed'),
  host.includes('newPlainText("Luwi", failure.reason)') === false,
], [true, true, true, true, true, true])
const bootPanelBody = host.slice(
  host.indexOf('private fun HostBootPanel('),
  host.indexOf('private fun rememberFailureIncident('),
)
check('失败状态与最后非空现场提升到 HostScreen, 单一稳定调用点在状态过渡中保持报告框挂载', [
  host.includes('var bootLogExpanded by remember { mutableStateOf(false) }'),
  host.includes('var bootReportOpen by remember { mutableStateOf(false) }'),
  host.includes('var lastPageIncident by remember { mutableStateOf<FailureIncident?>(null) }'),
  host.includes('var lastHostIncident by remember { mutableStateOf<FailureIncident?>(null) }'),
  host.includes('var pageIncidentLive by remember { mutableStateOf<FailureIncident?>(null) }'),
  host.includes('val hostStatus = DshHost.status'),
  host.includes('val hostIncidentLive = rememberFailureIncident('),
  host.includes('if (hostIncidentLive != null) lastHostIncident = hostIncidentLive'),
  host.includes('val activeIncident = if (hostStatus is HostStatus.Running) {\n        pageIncidentLive ?: lastHostIncident ?: lastPageIncident\n    } else {\n        hostIncidentLive ?: lastHostIncident ?: lastPageIncident\n    }'),
  host.includes('pageIncidentLive = liveIncident'),
  host.includes('if (liveIncident != null) {\n                                lastPageIncident = liveIncident\n                            } else if (pageUp && !bootReportOpen) {'),
  host.includes('LaunchedEffect(hostStatus, pageIncidentLive, activeIncident?.stage)'),
  host.includes('if (hostStatus is HostStatus.Running && pageIncidentLive == null)'),
  host.includes('if (bootReportOpen && activeIncident?.stage == FailureStage.HOST_START) {\n                bootReportOpen = false\n            }'),
  host.includes('lastHostIncident = null'),
  host.includes('if (bootReportOpen && activeIncident != null) {\n                    DoctorDialog(\n                        onDismissRequest = { bootReportOpen = false },\n                        incident = activeIncident,\n                    )\n                }'),
  (host.match(/incident = activeIncident/g) ?? []).length,
  host.includes('if (bootReportOpen && panelIncident != null)') || host.includes('if (bootReportOpen && hostIncident != null)'),
  bootPanelBody.includes('remember(failure') || bootPanelBody.includes('DoctorDialog(') || bootPanelBody.includes('FailureIncident.of('),
], [true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, 1, false, false])
check('启动失败页的按钮指向正确目标并共享提升后的 incident', [
  host.includes('R.string.boot_retry'),
  host.includes('R.string.boot_copy_diag'),
  host.includes('R.string.boot_failed_report'),
  host.includes('R.string.boot_feedback'),
  host.includes('R.string.boot_group'),
  host.includes('onFeedback?.invoke()'),
  host.includes('openPage(context, PublicUrls.GROUP_QQ)'),
  host.includes('incident = activeIncident'),
  host.includes('incident = hostIncidentLive'),
  bootPanelBody.includes('onClick = onReportOpen'),
  bootPanelBody.includes('onCollapse = { onExpandedChange(false) }'),
  bootPanelBody.includes('onExpandedChange(true)'),
], [true, true, true, true, true, true, true, true, true, true, true, true])
check('两种失败现场都走同一组按钮与诊断 (incident 非空才画)', [
  host.includes('if (incident != null) {'),
  host.includes('if (failure != null) {\n                    TextButton(\n                        text = stringResource(R.string.boot_retry)'),
  host.includes('if (onRetry != null) {\n                    TextButton(\n                        text = stringResource(R.string.boot_page_retry)'),
  host.indexOf('if (incident != null) {') < host.indexOf('R.string.boot_copy_diag'),
  host.indexOf('R.string.boot_copy_diag') < host.indexOf('R.string.boot_feedback'),
], [true, true, true, true, true])

/* ── 4. 关于页 / 更新源 / 其余官方地址同源 ────────────────────────── */
check('更新源缺省同源且读取时清理旧默认 / 保留自定义', [
  aboutSettings.includes('const val DEFAULT_SOURCE = PublicUrls.UPDATE_SOURCE'),
  aboutSettings.includes('AddressMigration.keep('),
  aboutSettings.includes('StoredAddress.UPDATE_SOURCE'),
  aboutSettings.includes('if (kept == null) remove(KEY_SOURCE) else putString(KEY_SOURCE, kept)'),
  aboutSettings.includes('return kept ?: PublicUrls.UPDATE_SOURCE'),
  aboutSettings.includes('if (chosen != PublicUrls.UPDATE_SOURCE) return listOf(chosen)'),
], [true, true, true, true, true, true])
check('关于页给发布页入口与地址', [
  aboutDialogs.includes('R.string.settings_release_page'),
  aboutDialogs.includes('PublicUrls.RELEASES_PAGE'),
  aboutDialogs.includes('onClick = { problem = openPage(context, PublicUrls.RELEASES_PAGE) }'),
], [true, true, true])
check('迁移只清旧默认, 空值 / 当前默认 / 旧默认回 null, 自定义原样返回', [
  migration.includes('OLD_OWNER = "yuloong07-star"'),
  migration.includes('oldReleaseApi("DSH-LW")'),
  migration.includes('oldReleaseApi("Luwi")'),
  migration.includes('"https://ghfast.top/" + oldReleaseApi("DSH-LW")'),
  migration.includes('"https://ghfast.top/" + oldReleaseApi("Luwi")'),
  migration.includes('if (text.isEmpty()) return null'),
  migration.includes('if (sameDefault(kind, text, currentDefault)) return null'),
  migration.includes('if (kind == StoredAddress.UPDATE_SOURCE && text in LEGACY_UPDATE_SOURCES) return null'),
  migration.includes('return text'),
  migration.includes('putString') === false,
], [true, true, true, true, true, true, true, true, true, true])
check('账号 / 朗读 / 开发工具 / 同步 / 唤醒词也走同一张表', [
  accountWire.includes('const val SITE_BASE = PublicUrls.SITE_ORIGIN'),
  settings.includes('private val SIGN_IN_URL: String get() = PublicUrls.LOGIN'),
  edgeRemote.includes('private const val URL = PublicUrls.EDGE_TOKEN'),
  devTools.includes('PublicUrls.DEVTOOLS_MIRROR'),
  portalTerminal.includes('const val PC_INSTALL_URL = PublicUrls.PC_INSTALL'),
  wake.includes('private const val RELEASE = PublicUrls.WAKE_WORD_RELEASE'),
  hostPlugin.includes("'https://github.com/Luwi-developers/Luwi/releases/download/models-kws-2024-01-01'"),
  modelCheck.includes('const publicUrls = await read('),
  modelCheck.includes('PublicUrls\\.([A-Za-z0-9_]+)'),
  modelCheck.includes("kotlinConst(publicUrls, wakeSource)"),
], [true, true, true, true, true, true, true, true, true, true])

/* ── 5. 二维码目标与双语文案 ──────────────────────────────────────── */
const qrHashes = {
  'app/src/main/res/drawable-nodpi/feedback_qr_qq.png': '7be18014868069ab16e8eb103aa57f8f7ae77f1b2a2dcd68463fb412e3241f82',
  'app/src/main/res/drawable-nodpi/feedback_qr_feishu.png': '8219c599bf411ee9f1f8784afe23b885483d20d567cdde2e81f95366a10a2fce',
}
for (const [path, want] of Object.entries(qrHashes)) {
  const digest = createHash('sha256').update(await readFile(join(rootPath, path))).digest('hex')
  check(`${path.split('/').pop()} 是官网当前二维码转换的固定版本`, digest, want)
}
check('反馈成功页两张二维码点击打开官方解出的群目标', [
  feedbackDialog.includes('target = PublicUrls.GROUP_QQ'),
  feedbackDialog.includes('target = PublicUrls.GROUP_FEISHU'),
  feedbackDialog.includes('openPage(context, target)'),
  feedbackDialog.includes('R.drawable.feedback_qr_qq'),
  feedbackDialog.includes('R.drawable.feedback_qr_feishu'),
], [true, true, true, true, true])
check('医生页不再自建群号常量', [
  doctorDialog.includes('QQ_GROUP_NUMBER'),
  doctorDialog.includes('1130917719'),
], [false, false])

const newKeys = [
  'boot_retry',
  'boot_copy_diag',
  'boot_feedback',
  'boot_group',
  'settings_release_page',
  'settings_feedback_fallback_url',
  'doctor_feedback_page',
  'doctor_open_qq_group',
  'doctor_fallback_copied',
  'doctor_fallback_not_copied',
  'doctor_copy_failed',
  'boot_copy_failed',
  'doctor_group_copy_failed',
  'settings_feedback_copy_failed',
]
for (const key of newKeys) {
  const pattern = new RegExp(`<string name="${key}">`, 'g')
  check(`英文与中文都有且各一份 ${key}`, [
    (en.match(pattern) ?? []).length,
    (zh.match(pattern) ?? []).length,
  ], [1, 1])
}
check('自检确认文案说明失败现场多带四行', [
  en.includes('after a startup or page failure, four more lines'),
  zh.includes('启动或页面失败时另带四行'),
], [true, true])

console.log(`\n${checks - failures}/${checks} 条通过${failures ? `, ${failures} 条失败` : ''}`)
if (failures) process.exitCode = 1
