#!/usr/bin/env node
// T2 场层的面板那一行 (2.8.2)
//
// 查五件事:
//   ① `tool/RunState.kt` 存在, 而且读的正是 `lw/run.json` (宿主单写者, 应用只读)
//   ② 那一行在 设置 › 活动 里头一次出现 (TodayRunLine), 而且排在第一组之前
//   ③ 两份 strings 都有那三个键, 带参的那个用 %1$d
//   ④ 应用这一侧**只读**: RunState.kt 里不许出现写盘 (写盘归宿主)
//   ⑤ 没这一本账时不画 (return), 不是报错
//
// 用法: node D:\apk\Luwi\tools\check-run-panel.mjs

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const failures = []

function read(rel) {
  const path = join(root, rel)
  return existsSync(path) ? readFileSync(path, 'utf8') : ''
}

function expect(ok, message) {
  if (!ok) failures.push(message)
}

const state = read('app/src/main/java/io/github/yuloong07star/luwi/tool/RunState.kt')
const screen = read('app/src/main/java/io/github/yuloong07star/luwi/ui/SettingsScreen.kt')
const en = read('app/src/main/res/values/strings.xml')
const zh = read('app/src/main/res/values-zh/strings.xml')

/* ① 读的是那一本 */

expect(state !== '', '① 缺少 tool/RunState.kt')
expect(state.includes('import io.github.yuloong07star.luwi.host.DshHost'), '① 没有从 DshHost 取家目录')
expect(state.includes('const val FILE = "run.json"'), '① 文件名不是 run.json')
expect(state.includes('DshHost.HOME_DIR'), '① 家目录不是 DshHost.HOME_DIR')
expect(state.includes('"lw"'), '① 没有拼到 lw/ 那一层')
expect(state.includes('data class Snapshot('), '① 没有 Snapshot')
for (const field of ['day', 'session', 'mode', 'turns', 'recent']) {
  expect(state.includes(field), `① Snapshot 少了 ${field}`)
}
expect(state.includes('MODE_WORK'), '① 没有 work 那一档')
expect(state.includes('MODE_TALK'), '① 没有 talk 那一档')

/* ② 那一行在活动段里头一次 */

expect(screen.includes('private fun TodayRunLine()'), '② 没有 TodayRunLine 这个组件')
const call = screen.indexOf('TodayRunLine()\n')
expect(call > 0, '② 活动段里没有调它')
if (call > 0) {
  const section = screen.indexOf('key = "activity"')
  expect(section > 0 && section < call, '② 那一行不在「活动」段里')
  const firstGroup = screen.indexOf('SectionSmallTitle(stringResource(R.string.settings_activity_daily))', section)
  expect(firstGroup > call, '② 那一行应该排在「她自己看看手机」那一组之前')
}

/* ③ 两份 strings */

for (const key of ['settings_activity_run_today', 'settings_activity_run_talk', 'settings_activity_run_work']) {
  expect(en.includes(`name="${key}"`), `③ values/strings.xml 缺 ${key}`)
  expect(zh.includes(`name="${key}"`), `③ values-zh/strings.xml 缺 ${key}`)
}
expect(
  /settings_activity_run_today">[^<]*%1\$d/.test(en),
  '③ 英文那条没有 %1$d',
)
expect(
  /settings_activity_run_today">[^<]*%1\$d/.test(zh),
  '③ 中文那条没有 %1$d',
)

/* ④ 只读 */

for (const bad of ['writeText(', 'FileOutputStream', 'appendText(', 'delete()']) {
  expect(!state.includes(bad), `④ 应用这一侧不该写盘 (发现 ${bad})`)
}

/* ⑤ 没有账本时不画 */

expect(state.includes('if (!file.isFile) return null'), '⑤ 账本不存在时应当回 null')
expect(screen.includes('if (run == null ||'), '⑤ 没有账本时应当不画那一行')

/* 收尾 */

if (failures.length === 0) {
  console.log('- 五节都过: 读的是 lw/run.json / 那一行在活动段 / 两份 strings / 只读 / 没有就不画')
  process.exit(0)
}
console.log(failures.map((line) => `- ${line}`).join('\n'))
process.exit(1)
