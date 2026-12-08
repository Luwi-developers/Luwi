/**
 * #11 闹钟真机读数（T5b）—— 一条命令把七项取全
 *
 * 用法:
 *   `node tools/lw-alarm-readings.mjs [--serial S] [--out DIR] [--since-min N] [--target EPOCH_MS] [--keep-shade]`
 *   - `--serial`    不给就按 `ANDROID_SERIAL` -> 唯一在线设备 解析
 *   - `--out`       不给就落 `<仓库根>/.lwtmp/alarm-readings/<stamp>/`（**不往工作树里造未跟踪目录**）
 *   - `--since-min` logcat 只认最近 N 分钟（缺省 30）：整段缓冲区里几小时前、甚至旧版本的行不算本次读数
 *   - `--target`    某一响的目标时刻（epoch ms）：给了才算 ① 的偏差，不给就只报条数
 *   - `--keep-shade` 拉开的通知栏不收起（默认收起）
 *
 * 退出码: `0` 七项都取到 · `2` 有项读不到（JSON 里标 unreachable，**不许当通过**）· `3` 找不到 adb
 *
 * 为什么要有这个脚本（2026-12-08 定）：这七项以前靠人一条条敲 adb，取没取到、取到的是哪一版包，
 * 全靠记忆；判据红的时候分不清"没响"与"没人看"。现在读数只从这一份 JSON 与它的退出码里出
 *
 * 七项与判定口径
 *   ① fired       `fired source=automation id=time channel=…` 的行；给了 `--target` 才算偏差
 *   ② 可见面      拉一次通知栏 + uiautomator dump，**只认 systemui 的闹钟图标**（时钟容器不算）；
 *                 HyperOS 把"下一个闹钟"收起来时记 unreachable 并写原因，不判失败
 *   ③ AlarmClock  luwi 那条是否落在自己的 `Alarm clock:` 段（按 PendingIntent 去重，不数日历的）
 *   ④ 降级        appop 明确是 deny 时，**最近一次** arm / fired 的 channel 仍是硬档
 *   ⑤ 冻结        这台 ROM 能不能真冻上（`am get-inactive` + `mState=IDLE`）；取不到记 unreachable
 *   ⑥ 过期跳过    只认 `· 跳过` 那一行
 *   ⑦ 五口        `reconcile after service|unlock|alarm|task-done|heartbeat` 各自出现几次
 */

import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PKG = 'io.github.yuloong07star.luwi'
const TAG = 'LwJobs'
const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = join(here, '..')

function argOf(name, fallback = null) {
  const at = process.argv.indexOf(name)
  return at > 0 && process.argv[at + 1] ? process.argv[at + 1] : fallback
}

/** adb 在哪: LW_ADB -> ANDROID_HOME/platform-tools -> ANDROID_SDK_ROOT/platform-tools -> PATH */
function adbPath() {
  const asked = process.env.LW_ADB
  if (asked && existsSync(asked)) return asked
  for (const home of [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT]) {
    if (!home) continue
    const full = join(home, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb')
    if (existsSync(full)) return full
  }
  return 'adb'
}

const ADB = adbPath()
let adbMissing = false

/** adb 一行（失败回 null —— 与"读到空"分开，调用方据此标 unreachable） */
function adb(serial, args) {
  try {
    return execFileSync(ADB, ['-s', serial, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (error) {
    if (error?.code === 'ENOENT') {
      adbMissing = true
      return null
    }
    // adb 自己非 0 时它仍可能有可用输出（比如 grep 没命中）
    const out = String(error?.stdout ?? '')
    if (out) return out
    return null
  }
}

function pickSerial() {
  const asked = argOf('--serial') ?? process.env.ANDROID_SERIAL ?? ''
  if (asked) return asked
  const listed = adb('', ['devices'])
  if (listed === null) return ''

  const rows = listed.split('\n').map((one) => one.trim()).filter((one) => one && !one.startsWith('List'))
    .map((one) => one.split(/\s+/)).filter((cols) => cols[1] === 'device')
  if (rows.length === 1) return rows[0][0]
  if (rows.length === 0) throw new Error('没有在线设备（adb devices 里没有 state=device 的行）')
  throw new Error(`有 ${rows.length} 台在线设备，用 --serial 指定一台：${rows.map((c) => c[0]).join(' / ')}`)
}

/** logcat 的时间戳前缀 -> 毫秒（`12-08 20:25:00.142`，年份从设备取） */
function stampOf(line) {
  const hit = line.match(/^(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})\.(\d{3})/u)
  if (!hit) return null
  const [, mo, day, hh, mm, ss, ms] = hit
  return new Date(new Date().getFullYear(), Number(mo) - 1, Number(day), Number(hh), Number(mm), Number(ss), Number(ms)).getTime()
}

const HARD_ID = String(argOf('--id', 'time'))
const SINCE_MIN = Number(argOf('--since-min', '30')) || 30
const TARGET = Number(argOf('--target', '0')) || 0
const serial = pickSerial() || '(no-device)'
const stamp = new Date().toISOString().replace(/[:.]/gu, '-').slice(0, 19)
const outDir = argOf('--out') ?? join(repoRoot, '.lwtmp', 'alarm-readings', stamp)

const readings = {
  at: new Date().toISOString(),
  serial,
  sinceMinutes: SINCE_MIN,
  target: TARGET || null,
  adb: ADB,
  pkg: { versionName: '', versionCode: null, lastUpdateTime: '' },
  jobs: null,
  alarmPending: { luwiLines: 0, alarmClockBlock: false, block: [] },
  appop: '',
  logcat: { arm: [], fired: [], reconcile: {}, skipped: [], channel: [], window: [] },
  freeze: { inactive: '', deepState: '' },
  visible: { visible: false, hits: [], note: '' },
  criteria: {},
  unreachable: [],
}

/* ── 包与账本 ───────────────────────────────────────────────────────────── */

const pkgDump = adb(serial, ['shell', `dumpsys package ${PKG}`])
if (pkgDump) {
  readings.pkg.versionName = (pkgDump.match(/versionName=(\S+)/u) ?? [])[1] ?? ''
  readings.pkg.versionCode = Number((pkgDump.match(/versionCode=(\d+)/u) ?? [])[1] ?? 0) || null
  readings.pkg.lastUpdateTime = (pkgDump.match(/lastUpdateTime=([^\n]+)/u) ?? [])[1]?.trim() ?? ''
} else {
  readings.unreachable.push('包信息（dumpsys package 没输出）')
}

const jobsRaw = adb(serial, ['shell', `run-as ${PKG} cat files/dsh-home/lw/jobs.json 2>/dev/null`])
if (jobsRaw) {
  try {
    readings.jobs = JSON.parse(jobsRaw)
  } catch {
    readings.unreachable.push('账本 jobs.json（读到了但不是合法 JSON）')
  }
} else {
  readings.unreachable.push('账本 jobs.json（run-as 读不到）')
}

/* ── ③ dumpsys alarm：按 PendingIntent 去重，只认 luwi 自己那条 ────────── */

const alarmDump = adb(serial, ['shell', 'dumpsys alarm']) ?? ''
if (!alarmDump) {
  readings.unreachable.push('dumpsys alarm（没输出）')
}
const alarmLines = alarmDump.split('\n')
const owners = alarmLines
  .map((one, at) => (one.includes(`packageName =${PKG} `) ? at : -1))
  .filter((at) => at >= 0)
// 同一条闹钟会在 pending 列表与 idle 段各出现一次：按 PendingIntent 号去重
const seenIntents = new Set()
for (const at of owners) {
  const block = alarmLines.slice(at, at + 10)
  const intent = (alarmLines[at].match(/PendingIntent\{(\w+):/u) ?? [])[1] ?? `line-${at}`
  if (seenIntents.has(intent)) continue
  seenIntents.add(intent)
  if (block.some((one) => one.includes('Alarm clock:'))) {
    readings.alarmPending.alarmClockBlock = true
    readings.alarmPending.block = block.map((one) => one.trim()).filter(Boolean)
  }
}
readings.alarmPending.luwiLines = seenIntents.size

/* ── ④ 降级：appop 明确写了 deny 才判 ─────────────────────────────────── */

readings.appop = (adb(serial, ['shell', `appops get ${PKG} SCHEDULE_EXACT_ALARM`]) ?? '').trim()
if (!readings.appop) readings.unreachable.push('appop SCHEDULE_EXACT_ALARM（没输出）')

/* ── ⑤ 冻结：这台 ROM 到底能不能冻 ────────────────────────────────────── */

readings.freeze.inactive = (adb(serial, ['shell', `am get-inactive ${PKG}`]) ?? '').trim()
readings.freeze.deepState = ((adb(serial, ['shell', 'dumpsys deviceidle']) ?? '').match(/mState=(\S+)/u) ?? [])[1] ?? ''
if (!readings.freeze.inactive || !readings.freeze.deepState) {
  readings.unreachable.push('冻结状态（am get-inactive / deviceidle 没输出）')
}

/* ── ① ⑥ ⑦ logcat：只认时间窗内的行 ──────────────────────────────────── */

const log = adb(serial, ['logcat', '-d', '-v', 'time', '-s', `${TAG}:I`]) ?? ''
if (!log) readings.unreachable.push('logcat（没输出）')
const floor = Date.now() - SINCE_MIN * 60_000
for (const line of log.split('\n')) {
  if (!line.trim()) continue
  const at = stampOf(line)
  // 没有时间戳的行（分隔线之类）不算，解析不出时间的也丢掉 —— 宁可少算，不许把旧行算进来
  if (at === null || at < floor) continue
  readings.logcat.window.push(line.trim())
  if (line.includes('arm nearest') || line.includes('arm none')) readings.logcat.arm.push(line.trim())
  if (line.includes('fired ')) readings.logcat.fired.push(line.trim())
  if (line.includes('· 跳过')) readings.logcat.skipped.push(line.trim())
  const channel = line.match(/channel=(\S+)/u)
  if (channel) readings.logcat.channel.push(channel[1])
  const after = line.match(/reconcile after ([a-z-]+):/u)
  if (after) readings.logcat.reconcile[after[1]] = (readings.logcat.reconcile[after[1]] ?? 0) + 1
}

/* ── ② 可见面：只认 systemui 的闹钟图标 / 描述 ────────────────────────── */

let shadeOk = true
adb(serial, ['shell', 'cmd statusbar expand-notifications'])
const ui = adb(serial, ['shell', 'uiautomator dump /sdcard/lw-alarm-ui.xml >/dev/null 2>&1 && cat /sdcard/lw-alarm-ui.xml'])
if (!ui) {
  shadeOk = false
  readings.visible.note = '拉栏后 uiautomator dump 失败（读不到界面树，不是"没有闹钟"）'
} else {
  // 时钟容器 (notification_header_clock_container) 与别的应用通知里出现 alarm 字样都**不算**闹钟图标
  for (const hit of ui.matchAll(/(?:content-desc|resource-id)="([^"]*(?:alarm|闹钟)[^"]*)"/giu)) {
    if (/clock_container/iu.test(hit[1])) continue
    if (!/systemui/iu.test(ui.slice(Math.max(0, hit.index - 400), hit.index))) continue
    readings.visible.hits.push(hit[1])
  }
  readings.visible.visible = readings.visible.hits.length > 0
  readings.visible.note = readings.visible.visible
    ? '通知栏里读到了 systemui 的闹钟痕迹'
    : readings.alarmPending.alarmClockBlock
      ? '这一拉没读到闹钟图标（HyperOS 把"下一个闹钟"收进溢出区时不渲染，按 ③ 的 Alarm clock 段判）'
      : '这一拉没读到闹钟图标，而且当前根本没有在排的硬档闹钟 —— 先设一条再来读'
}
if (!process.argv.includes('--keep-shade')) adb(serial, ['shell', 'cmd statusbar collapse'])

/* ── 七项判据：只报"这一份读数里有什么"，不替人下结论 ─────────────────── */

const lastChannelArm = [...readings.logcat.arm, ...readings.logcat.fired]
  .filter((one) => HARD_ID === '' || new RegExp(`id=${HARD_ID}\\b|then=remind`, 'u').test(one))
  .map((one) => (one.match(/channel=(\S+)/u) ?? [])[1] ?? (one.match(/·\s*(硬档|常规)/u) ?? [])[1] ?? '')
  .filter(Boolean)
  .pop() ?? ''
// 硬档那条的身份: 默认 `time` (自动指令的提醒)。混着主动场那一响算偏差与 channel 都会串味
const hardFired = readings.logcat.fired
  .filter((one) => HARD_ID === '' || new RegExp(`id=${HARD_ID}\\b`, 'u').test(one))
const appopDeny = /deny/iu.test(readings.appop)
const freezeIdle = /Idle=true/iu.test(readings.freeze.inactive) && /mState=IDLE\b/u.test(readings.freeze.deepState)
const deviationMs = TARGET > 0 && hardFired.length > 0
  ? hardFired.map((one) => (stampOf(one) ?? 0) - TARGET).filter((one) => one !== 0)
  : []

readings.criteria = {
  '① 准点': hardFired.length === 0
    ? { value: 0, note: `时间窗 ${SINCE_MIN} 分钟内没有 id=${HARD_ID} 的 fired 行` }
    : { value: hardFired.length, deviationMs, note: deviationMs.length ? '按 --target 算出的偏差' : '没给 --target，只报条数' },
  '② 可见面': shadeOk
    ? (readings.visible.visible ? { value: true, hits: readings.visible.hits } : { value: 'unreachable', note: readings.visible.note })
    : { value: 'unreachable', note: readings.visible.note },
  '③ AlarmClock 段': { value: readings.alarmPending.alarmClockBlock, luwiPending: readings.alarmPending.luwiLines },
  '④ 降级仍硬档': { value: appopDeny ? lastChannelArm === '硬档' : 'unreachable', appop: readings.appop.split('\n')[0], channel: lastChannelArm,
    note: appopDeny ? 'appop 是 deny，判最近一次 arm/fired 的 channel' : 'appop 不是 deny，这一档没在测（先把它置成 deny 再来读）' },
  '⑤ 冻结可造': readings.freeze.inactive && readings.freeze.deepState
    ? { value: freezeIdle, inactive: readings.freeze.inactive, state: readings.freeze.deepState }
    : { value: 'unreachable', note: '读不到冻结状态' },
  '⑥ 过期跳过': { value: readings.logcat.skipped.length },
  '⑦ 五口': {
    value: ['service', 'unlock', 'alarm', 'task-done', 'heartbeat'].filter((one) => readings.logcat.reconcile[one] > 0).length,
    seen: readings.logcat.reconcile,
  },
}

const unreachable = Object.entries(readings.criteria)
  .filter(([, one]) => one?.value === 'unreachable')
  .map(([name]) => name)
readings.unreachable = [...new Set([...readings.unreachable, ...unreachable])]

mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, 'readings.json'), `${JSON.stringify(readings, null, 1)}\n`)
writeFileSync(join(outDir, 'alarm-dump.txt'), alarmDump)
writeFileSync(join(outDir, 'logcat-LwJobs.txt'), readings.logcat.window.join('\n'))

const ok = !adbMissing && readings.unreachable.length === 0
console.log(JSON.stringify({
  ok,
  serial,
  version: `${readings.pkg.versionName}(${readings.pkg.versionCode})`,
  out: outDir,
  adb: ADB,
  window: `${SINCE_MIN} 分钟`,
  criteria: readings.criteria,
  unreachable: readings.unreachable,
}, null, 1))

if (adbMissing) process.exit(3)
process.exit(ok ? 0 : 2)
