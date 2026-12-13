#!/usr/bin/env node
// 用法: node tools/check-device-bridge-approval.mjs
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const sourceRoot = join(root, 'app/src/main/java/io/github/yuloong07star/luwi')
const read = (path) => readFileSync(join(sourceRoot, path), 'utf8')
const readRoot = (path) => readFileSync(join(root, path), 'utf8')
const callers = { run: [], dispatch: [], systemCommand: [] }
for (const file of readdirSync(sourceRoot, { recursive: true }).filter((name) => name.endsWith('.kt'))) {
  const path = file.replaceAll('\\', '/')
  const code = read(path)
  for (const match of code.matchAll(/\bLwSystemCommand\s*(?:\.|::)\s*(run|dispatch)\b\s*(?:\(\s*(?:operation\s*=\s*)?"([^"]+)")?/gu)) {
    callers[match[1]].push(match[2] ? `${path}:${match[2]}` : path)
  }
  if (/\.systemCommand\s*\(/u.test(code)) callers.systemCommand.push(path)
}
const gate = read('channel/BridgeRiskGate.kt')
const approval = read('channel/DeviceBridgeApproval.kt')
const activity = read('channel/DeviceBridgeApprovalActivity.kt')
const bridge = read('channel/PrivilegedBridge.kt')
const systemCommand = read('tool/LwSystemCommand.kt')
const table = read('channel/LwSystemCommandTable.kt')
const stringsEn = readRoot('app/src/main/res/values/strings.xml')
const stringsZh = readRoot('app/src/main/res/values-zh/strings.xml')
const host = readRoot('host-plugin/index.mjs')
const manifest = readRoot('app/src/main/AndroidManifest.xml')
const activityTag = manifest.match(/<activity\s+android:name="\.channel\.DeviceBridgeApprovalActivity"[\s\S]*?\/>/u)?.[0] ?? ''
const interval = (code, name) => Number(code.match(new RegExp(`\\b${name} = ([\\d_]+)`))?.[1]?.replaceAll('_', ''))
const quoted = (code, name) => {
  const declaration = code.match(new RegExp(`\\b${name} = (?:setOf\\(|new Set\\(\\[)([^\\n]+)`))?.[1] ?? ''
  return [...declaration.matchAll(/["']([\w]+)["']/gu)].map((item) => item[1])
}

const tests = [
  () => {
    assert.deepEqual(callers.run.sort(), [
      'lock/LockReplay.kt:wake', 'plugin/PluginCompanion.kt:installStaged', 'tool/LwForge.kt:installStaged',
    ])
    assert.deepEqual(quoted(systemCommand, 'internalOperations').sort(), ['installStaged', 'wake'])
  },
  () => {
    assert.deepEqual(callers.dispatch, ['channel/PrivilegedBridge.kt'])
    assert.deepEqual(callers.systemCommand, ['tool/LwSystemCommand.kt'])
  },
  () => {
    assert.match(activityTag, /android:exported="false"/u)
    const config = activityTag.match(/android:configChanges="([^"]+)"/u)?.[1]?.split('|') ?? []
    for (const item of ['orientation', 'screenSize', 'screenLayout', 'keyboardHidden', 'uiMode', 'smallestScreenSize']) {
      assert.ok(config.includes(item), `missing activity config change: ${item}`)
    }
    assert.match(activity, /if \(!decided && !isChangingConfigurations\) requestId\?\.let/u)
  },
  () => {
    const deviceTimeout = interval(approval, 'TIMEOUT_MS')
    assert.ok(deviceTimeout >= 120_000)
    assert.ok(interval(approval, 'RETRY_COOLDOWN_MS') >= 30_000)
    assert.ok(interval(host, 'APPROVAL_REQUEST_TIMEOUT_MS') > deviceTimeout + interval(systemCommand, 'DEFAULT_TIMEOUT_MS'))
    assert.deepEqual(quoted(host, 'DEVICE_APPROVAL_OPS').sort(), quoted(gate, 'packageOperations').sort())
    assert.match(bridge, /client\.soTimeout = 0/u)
  },
  () => {
    assert.match(activity, /override fun onNewIntent\(intent: Intent\)/u)
    assert.match(activity, /private fun decide\(id: String, approved: Boolean\)/u)
    assert.match(activity, /if \(!decided && !isChangingConfigurations\) requestId\?\.let/u)
    assert.doesNotMatch(approval, /recent\.remove\(recent\.keys\.first\(\)\)/u)
  },
  () => {
    // 2026-12-12 主人: intent 能执行, 但**不需要确认** —— 表里要有它, 闸里不能有它
    assert.match(table, /"intent" to Entry/u)
    assert.doesNotMatch(gate, /intentOf/u)
    assert.doesNotMatch(gate, /\["(?:approved|confirmed)"\]/u)
    const confirmation = bridge.indexOf('if (!awaitDeviceApproval(')
    const dispatch = bridge.indexOf('put("result", dispatch(method, parsed))')
    assert.ok(confirmation >= 0 && dispatch > confirmation)
    assert.match(bridge.slice(confirmation, dispatch), /return@runBlocking failure/u)
  },
  () => {
    assert.match(table, /readable\(command\)/u)
    assert.match(table, /<data>/u)
    assert.doesNotMatch(table, /running \$operation as \$\{command\.joinToString/u)
    assert.match(activity, /R\.string\.bridge_approval_default_screen/u)
    for (const text of [stringsEn, stringsZh]) assert.match(text, /name="bridge_approval_default_screen"/u)
  },
  () => {
    // 破坏性操作那道闸的开关 (2026-12-12): **缺省必须是要确认** —— 偏好缺省 true、开关开着就不放行、
    // 放行必须留一行日志; 桥那一侧先问闸再问设备锁 (顺序反了会在没设锁屏的机器上先抛错)
    const switchGate = read('channel/ApprovalGate.kt')
    assert.match(switchGate, /getBoolean\(KEY, true\)/u)
    assert.match(switchGate, /if \(required\(context\)\) return false/u)
    assert.match(switchGate, /gate off: this request runs without device confirmation/u)
    const asked = approval.indexOf('ApprovalGate.waived(context)')
    assert.ok(asked >= 0, 'the bridge must ask the switch before anything else')
    assert.ok(asked < approval.indexOf('isDeviceSecure'), 'the switch comes before the screen-lock check')
  },
  () => {
    // 浮窗确认卡 (2026-12-12): 卡片与工具等待同一个 deadline; 服务停掉必须把卡摘掉 (否则是一张点不动的
    // 死卡); 「去确认」只叫起确认页并立刻弹指纹 —— 卡片自己不许直接放行
    const overlay = read('overlay/OverlayService.kt')
    const card = read('overlay/ApprovalCard.kt')
    assert.match(approval, /OverlayService\.postApproval\(context, request\.id, description, deadline\)/u)
    assert.match(approval, /OverlayService\.dropApproval\(context\)/u)
    const destroyAt = overlay.indexOf('override fun onDestroy()')
    assert.ok(destroyAt >= 0, 'the overlay service must have an onDestroy')
    assert.match(overlay.slice(destroyAt, destroyAt + 4000), /hideApproval\(\)/u)
    assert.match(card, /SEMI_TRANSPARENT_AFTER_MS = 8_000L/u)
    assert.match(card, /alpha = 0\.75f/u)
    assert.match(card, /TYPE_APPLICATION_OVERLAY/u)
    assert.match(card, /y = \(140 \* context\.resources\.displayMetrics\.density\)\.toInt\(\)/u)
    assert.doesNotMatch(card, /DeviceBridgeApproval\.decide\([^)]*true/u)
    assert.match(activity, /EXTRA_AUTO_AUTH/u)
  },
]
assert.ok(tests.length >= 7)
for (const check of tests) check()
console.log(`ok - ${tests.length} device approval checks passed`)
