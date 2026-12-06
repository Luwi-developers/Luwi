/**
 * 版本卡那一刀的判据 (F16, 2026-12-06)
 *
 * 那一刀做的事是**把两条 menu 并成一张卡**: 从前 ⋮ 里「检测更新」与「关于」是两条, 说的却是同一件事
 * —— 人得先猜哪一条才是"我的版本"。并完之后这条判据量四件事, 每一件都是"并了一半"会静默留下的样子:
 *
 *   1. **enum 里还剩旧页** —— `ABOUT`/`UPDATE` 只要还挂在 [AboutPage] 上, 就总有人把它画回去
 *   2. **menu 里还剩旧项** —— 一条死项点开是空窗, 比没有这一项更糟
 *   3. **徽标只画一种颜色** —— 三态 (没结论 / 查到了 / 没查到) 若都落同一种底色, 徽标就退化成装饰
 *   4. **两份 strings 漂了** —— 中文有、英文没有, 或者顺序不同 (这个应用按段比对两份 strings)
 *
 * 跑法: node tools/check-version-card.mjs
 */

import { readFile } from 'node:fs/promises'

const root = new URL('../', import.meta.url)
const read = (path) => readFile(new URL(path, root), 'utf8')

let failures = 0
let checks = 0
function check(name, got, want) {
  checks += 1
  const same = JSON.stringify(got) === JSON.stringify(want)
  if (!same) failures += 1
  console.log(
    `${same ? 'ok  ' : 'FAIL'} ${name}`
      + (same ? '' : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`),
  )
}

const dialogs = await read('app/src/main/java/io/github/yuloong07star/luwi/ui/AboutDialogs.kt')
const settings = await read('app/src/main/java/io/github/yuloong07star/luwi/ui/SettingsScreen.kt')
const en = await read('app/src/main/res/values/strings.xml')
const zh = await read('app/src/main/res/values-zh/strings.xml')

/* ── 一、一页 ─────────────────────────────────────────────────────────── */

const enumBody = dialogs.slice(dialogs.indexOf('internal enum class AboutPage {'), dialogs.indexOf('internal fun VersionDialog'))
check('AboutPage 只留三页 (反馈 / 版本 / 更新源)', [
  enumBody.includes('    FEEDBACK,'),
  enumBody.includes('    VERSION,'),
  enumBody.includes('    SOURCE,'),
  enumBody.includes('ABOUT,'),
  enumBody.includes('UPDATE,'),
], [true, true, true, false, false])

check('旧的「关于」「检测更新」两页与它们的 composable 都没了', [
  dialogs.includes('internal fun AboutDialog('),
  dialogs.includes('internal fun UpdateDialog('),
  dialogs.includes('internal fun VersionDialog('),
], [false, false, true])

/* ── 二、menu 一条 ────────────────────────────────────────────────────── */

check('⋮ 里只剩一条「版本与更新」', [
  settings.includes('R.string.settings_version_menu'),
  settings.includes('about = AboutPage.VERSION'),
  settings.includes('R.string.settings_menu_update'),
  settings.includes('R.string.settings_menu_about'),
  settings.includes('AboutPage.UPDATE'),
  settings.includes('AboutPage.ABOUT'),
], [true, true, false, false, false, false])

check('打开前先把上一趟的结果清掉 (不然看到的是旧结论)', [
  settings.indexOf('UpdateCheck.reset()') > 0,
  settings.indexOf('UpdateCheck.reset()') < settings.indexOf('about = AboutPage.VERSION'),
], [true, true])

/* ── 三、徽标三态 ─────────────────────────────────────────────────────── */

const badge = dialogs.slice(dialogs.indexOf('private fun VersionBadge'))
check('徽标有三种底色: 灰 / 主色 / 错误色', [
  badge.includes('colorScheme.primary.copy(alpha = 0.16f)'),
  badge.includes('colorScheme.error.copy(alpha = 0.16f)'),
  badge.includes('colorScheme.onSurfaceVariantSummary.copy(alpha = 0.14f)'),
], [true, true, true])
check('五个 Phase 各有自己的字', [
  ['settings_version_badge_idle', 'settings_version_badge_checking', 'settings_version_badge_latest',
    'settings_version_badge_newer', 'settings_version_badge_failed']
    .filter((key) => badge.includes(key)).length,
], [5])
check('卡片里还能改更新源 (并完之后那条路没断)', [
  dialogs.includes('onClick = { onOpen(AboutPage.SOURCE) }'),
  settings.includes('AboutPage.SOURCE -> SourceDialog(onDismissRequest = { about = null })'),
], [true, true])

/* ── 四、两份 strings ─────────────────────────────────────────────────── */

const versionKeys = (xml) => [...xml.matchAll(/<string name="(settings_version_[^"]+)"/gu)].map((one) => one[1])
check('两份 strings 里 settings_version_* 的键与顺序一致', versionKeys(en), versionKeys(zh))
check('那八个键两份都齐', [
  versionKeys(en).length,
  ['settings_version_title', 'settings_version_menu', 'settings_version_menu_summary',
    'settings_version_badge_idle', 'settings_version_badge_checking', 'settings_version_badge_latest',
    'settings_version_badge_newer', 'settings_version_badge_failed']
    .filter((key) => versionKeys(en).includes(key)).length,
], [8, 8])
check('旧的 settings_menu_update / settings_menu_about / settings_about_title 都撤了', [
  en.includes('name="settings_menu_update"'),
  zh.includes('name="settings_menu_update"'),
  en.includes('name="settings_menu_about"'),
  zh.includes('name="settings_menu_about"'),
  en.includes('name="settings_about_title"'),
  zh.includes('name="settings_about_title"'),
], [false, false, false, false, false, false])

console.log(`\n${checks - failures} / ${checks} 通过`)
if (failures > 0) process.exit(1)
