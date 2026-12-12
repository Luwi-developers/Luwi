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
]
assert.ok(tests.length >= 7)
for (const check of tests) check()
console.log(`ok - ${tests.length} device approval checks passed`)
