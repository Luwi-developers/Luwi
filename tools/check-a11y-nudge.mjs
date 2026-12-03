/**
 * 无障碍「掉线只提醒、不代按」的判据
 *
 * 起因是 PR #211 的那次安全审查 (permissions=concern): `repairIfDropped` 用 `KEY_USER_OFF` 判断
 * 「主人自己关过没有」, 但**从系统设置里关掉不会写这个记号** —— 于是「被 MIUI 摘掉」与「主人自己关掉」
 * 在系统侧长得一模一样, 静默 `setAccessibility(true)` 就是在替主人做一次他没同意的授权放大
 *
 * 现在这条路改成: 判定掉线 → 发一条通知 → 主人点通知回到应用里自己打开。判据要看住的就是这条分界:
 *
 *   1. **`repairIfDropped` 里没有 `setAccessibility(true)`**: 一旦有人顺手加回来, 权限就被偷偷恢复了
 *   2. **它确实发了提醒**: 少了这一句, 掉线又变回"静默失效, 人以为还开着"
 *   3. **提醒只发通知**: [AccessibilityNudge] 里不许出现 `setAccessibility`, 它是"请人按", 不是"替人按"
 *   4. **点通知不另开一页**: 与 `lw_notify` 同一条意图 (CLEAR_TOP + SINGLE_TOP), 否则 WebView 会重建,
 *      正看着的那场会话就没了
 *   5. **两份 strings 都有字**: 键名 `notification_a11y_*` / `notification_channel_a11y`, en 与 zh 都在
 *   6. **判定函数还在用**: `decideRepair` 仍是唯一决定"要不要提醒"的地方, 不许在调用处再写一套 if
 *
 * 不需要设备: 全是拿真源码对着核 (与 `check-ready-card.mjs` 同一个办法)。
 *
 * 用法: node tools/check-a11y-nudge.mjs
 */

import { readFile } from 'node:fs/promises'

const root = new URL('../', import.meta.url)
const read = (path) => readFile(new URL(path, root), 'utf8')

const src = (name) => `app/src/main/java/io/github/yuloong07star/luwi/${name}`
const setting = await read(src('channel/AccessibilitySetting.kt'))
const nudge = await read(src('channel/AccessibilityNudge.kt'))
const channel = await read(src('channel/ChannelSetting.kt'))
const decide = await read(src('channel/AccessibilityDefault.kt'))
const en = await read('app/src/main/res/values/strings.xml')
const zh = await read('app/src/main/res/values-zh/strings.xml')

const failures = []
let checks = 0
const check = (name, ok, detail) => {
  checks += 1
  if (!ok) failures.push(`${name}${detail ? ` (${detail})` : ''}`)
}

/** 去掉注释再看代码: 注释里提到 setAccessibility 是解释, 不算"真的调了" */
const codeOf = (text) => text
  .replace(/\/\*[\s\S]*?\*\//gu, '')
  .replace(/\/\/.*$/gmu, '')

const repairBlock = (() => {
  const start = setting.indexOf('fun repairIfDropped()')
  if (start < 0) return ''
  const end = setting.indexOf('\n    }', start)
  return end < 0 ? setting.slice(start) : setting.slice(start, end + 6)
})()

check(
  'repairIfDropped 里不再静默 setAccessibility(true)',
  repairBlock !== '' && !/setAccessibility\s*\(/u.test(codeOf(repairBlock)),
  '被摘掉与主人自己关掉在系统侧分不出来, 代按就是一次没人同意的权限放大',
)

check(
  'repairIfDropped 发提醒 (AccessibilityNudge.post)',
  /AccessibilityNudge\.post\(/u.test(codeOf(repairBlock)),
  '只判定不提醒的话, 无障碍会静默失效, 人还以为它开着',
)

check(
  '提醒只发通知: AccessibilityNudge 里没有 setAccessibility',
  !/setAccessibility\s*\(/u.test(codeOf(nudge)),
  '这一层是"请人按", 一旦它自己动权限, 上一条就白写了',
)

check(
  '点通知把已在跑的那一页拿到最前面 (CLEAR_TOP + SINGLE_TOP)',
  /FLAG_ACTIVITY_CLEAR_TOP/u.test(nudge) && /FLAG_ACTIVITY_SINGLE_TOP/u.test(nudge),
  '不带这两个 flag 时会另压一个实例, WebView 重建, 屏幕上的会话就丢了',
)

check(
  '通知渠道与文案两份 strings 都有',
  ['notification_a11y_dropped_title', 'notification_a11y_dropped_text', 'notification_channel_a11y']
    .every((key) => en.includes(`name="${key}"`) && zh.includes(`name="${key}"`)),
  '只写一份时另一种语言会显示键名',
)

check(
  '要不要提醒仍由 decideRepair 一处决定, 调用处没有第二套判断',
  /AccessibilityDefault\.decideRepair\(/u.test(repairBlock) && /fun decideRepair\(/u.test(decide)
    && !/KEY_USER_OFF\)/u.test(codeOf(repairBlock)),
  '若在调用处再写 if, 两处口径迟早分叉',
)

check(
  '通道连上时仍会走到这一步 (ChannelSetting 调 repairIfDropped)',
  /repairIfDropped\(\)/u.test(codeOf(channel)),
  '没人调它就等于这条提醒不存在',
)

console.log(`\n${checks - failures.length}/${checks} 条通过`)
if (failures.length > 0) {
  console.error(`失败: ${failures.join(' / ')}`)
  process.exit(1)
}
