/**
 * #11 闹钟真机读数（T5b）—— 一条命令把七项取全
 *
 * 用法: `node tools/lw-alarm-readings.mjs [--serial S] [--out DIR] [--keep-shade]`
 *   - 不带 --serial 时按 `ANDROID_SERIAL` -> 唯一在线设备 解析
 *   - 默认落 `logs/device/<stamp>-<serial>-alarm-T5b/`（readings.json + 各段原文）
 *   - 屏幕上的读数只取不造：本脚本**不设闹钟、不改 appop、不写 jobs.json**，只读当前状态
 *
 * 为什么要有这个脚本（2026-12-08 定）：这七项以前靠人一条条敲 adb，取没取到、取到的是哪一版
 * 包，全靠记忆；判据红的时候分不清"没响"与"没人看"。现在读数只从这一份 JSON 里出
 *
 * 七项与判定口径
 *   ① fired       `fired source=automation id=time channel=硬档` 的行 + 与目标时刻的偏差
 *   ② 可见面      拉一次通知栏 + uiautomator dump，查 content-desc / resource-id 里的 alarm 痕迹；
 *                 HyperOS 会把"下一个闹钟"收起来，所以读不到时记 `visible:false` 而**不是**失败
 *   ③ AlarmClock  dumpsys alarm 里那条 luwi 是否落在 `Alarm clock:` 段（showIntent 指门户）
 *   ④ 降级        appop `SCHEDULE_EXACT_ALARM` 的状态 + 最近一拍 reconcile 走的 channel
 *   ⑤ 冻结        ROM 能不能把应用真的冻上（`am get-inactive` / `dumpsys deviceidle` 的 mState）
 *   ⑥ 过期跳过    logcat 里的 `· 跳过` 行
 *   ⑦ 五口        `reconcile after service|unlock|alarm|task-done|heartbeat` 各自出现几次
 */

import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const PKG = 'io.github.yuloong07star.luwi'
const TAG = 'LwJobs'

/** adb 一行（失败回 ''，不抛 —— 读数脚本缺一项不该整份崩） */
function adb(serial, args) {
  try {
    return execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (error) {
    const out = String(error?.stdout ?? '')
    return out
  }
}

function argOf(name, fallback = null) {
  const at = process.argv.indexOf(name)
  return at > 0 && process.argv[at + 1] ? process.argv[at + 1] : fallback
}

function pickSerial() {
  const asked = argOf('--serial') ?? process.env.ANDROID_SERIAL ?? ''
  if (asked) return asked
  const list = execFileSync('adb', ['devices'], { encoding: 'utf8' })
    .split('\n').map((one) => one.trim()).filter((one) => one && !one.startsWith('List'))
    .map((one) => one.split(/\s+/)).filter((cols) => cols[1] === 'device')
  if (list.length === 1) return list[0][0]
  if (list.length === 0) throw new Error('没有在线设备（adb devices 里没有 state=device 的行）')
  throw new Error(`有 ${list.length} 台在线设备，用 --serial 指定一台：${list.map((c) => c[0]).join(' / ')}`)
}

/** run-as 读一个运行时文件（调试包才读得到；读不到回 ''） */
function readAs(serial, path) {
  return adb(serial, ['shell', `run-as ${PKG} cat ${path} 2>/dev/null`])
}

const serial = pickSerial()
const stamp = new Date().toISOString().replace(/[:.]/gu, '-').slice(0, 19)
const outDir = argOf('--out') ?? join('logs', 'device', `${stamp}-${serial}-alarm-T5b`)

const readings = {
  at: new Date().toISOString(),
  serial,
  pkg: { versionName: '', versionCode: null, lastUpdateTime: '' },
  jobs: null,
  alarmPending: { luwiLines: 0, alarmClockBlock: false, block: [] },
  appop: '',
  logcat: { arm: [], fired: [], reconcile: {}, skipped: [], channel: [] },
  freeze: { inactive: '', deepState: '' },
  visible: { visible: false, hits: [], note: '' },
  criteria: {},
}

/* ── 包与账本 ───────────────────────────────────────────────────────────── */

const pkgDump = adb(serial, ['shell', `dumpsys package ${PKG}`])
readings.pkg.versionName = (pkgDump.match(/versionName=(\S+)/u) ?? [])[1] ?? ''
readings.pkg.versionCode = Number((pkgDump.match(/versionCode=(\d+)/u) ?? [])[1] ?? 0) || null
readings.pkg.lastUpdateTime = (pkgDump.match(/lastUpdateTime=([^\n]+)/u) ?? [])[1]?.trim() ?? ''

const jobsRaw = readAs(serial, 'files/dsh-home/lw/jobs.json')
try {
  readings.jobs = JSON.parse(jobsRaw)
} catch {
  readings.jobs = null
}

/* ── ③ dumpsys alarm：待排条数 + AlarmClock 段 ────────────────────────── */

// ③ 只认 luwi 自己那条: dumpsys 里每个 setAlarmClock 的闹钟都带一段 `Alarm clock:`,
// 日历 / 时钟的排在前面, 全文找第一个必然是别人的 —— 按"luwi 那一条的后面几行"找
const alarmDump = adb(serial, ['shell', 'dumpsys alarm'])
const alarmLines = alarmDump.split('\n')
readings.alarmPending.luwiLines = alarmLines.filter((one) => one.includes(`packageName =${PKG} `)).length
const owners = alarmLines
  .map((one, at) => (one.includes(`packageName =${PKG} `) ? at : -1))
  .filter((at) => at >= 0)
for (const at of owners) {
  const block = alarmLines.slice(at, at + 10)
  if (block.some((one) => one.includes('Alarm clock:'))) {
    readings.alarmPending.alarmClockBlock = true
    readings.alarmPending.block = block.map((one) => one.trim()).filter(Boolean)
  }
}

/* ── ④ 降级：appop 状态 ───────────────────────────────────────────────── */

readings.appop = adb(serial, ['shell', `appops get ${PKG} SCHEDULE_EXACT_ALARM`]).trim()

/* ── ⑤ 冻结：这台 ROM 到底能不能冻 ────────────────────────────────────── */

readings.freeze.inactive = adb(serial, ['shell', `am get-inactive ${PKG}`]).trim()
readings.freeze.deepState = (adb(serial, ['shell', 'dumpsys deviceidle'])
  .match(/mState=(\S+)/u) ?? [])[1] ?? ''

/* ── ① ⑥ ⑦ logcat ────────────────────────────────────────────────────── */

const log = adb(serial, ['logcat', '-d', '-v', 'time', '-s', `${TAG}:I`])
for (const line of log.split('\n')) {
  if (!line.trim()) continue
  if (line.includes('arm nearest') || line.includes('arm none')) readings.logcat.arm.push(line.trim())
  if (line.includes('fired ')) readings.logcat.fired.push(line.trim())
  if (line.includes('· 跳过') || line.includes('skip')) readings.logcat.skipped.push(line.trim())
  const channel = line.match(/channel=(\S+)/u)
  if (channel) readings.logcat.channel.push(channel[1])
  const after = line.match(/reconcile after ([a-z-]+):/u)
  if (after) readings.logcat.reconcile[after[1]] = (readings.logcat.reconcile[after[1]] ?? 0) + 1
}

/* ── ② 可见面：拉一次通知栏再 dump（读不到不算失败） ───────────────────── */

adb(serial, ['shell', 'cmd statusbar expand-notifications'])
const ui = adb(serial, ['shell', 'uiautomator dump /sdcard/lw-alarm-ui.xml >/dev/null 2>&1 && cat /sdcard/lw-alarm-ui.xml'])
// 只认"闹钟"本身: `notification_header_clock_container` 是通知栏那个时钟, 拿它当闹钟图标就是假绿
for (const hit of ui.matchAll(/(?:content-desc|resource-id)="([^"]*(?:alarm|闹钟)[^"]*)"/giu)) {
  readings.visible.hits.push(hit[1])
}
readings.visible.visible = readings.visible.hits.length > 0
readings.visible.note = readings.visible.visible
  ? '通知栏 / 状态栏读到了闹钟痕迹'
  : '这一拉没读到闹钟痕迹（HyperOS 把"下一个闹钟"收进溢出区时不渲染，属已知形态，按 dumpsys 的 Alarm clock 段判）'
if (!process.argv.includes('--keep-shade')) adb(serial, ['shell', 'cmd statusbar collapse'])

/* ── 七项判据：只报"这一份读数里有什么"，不替人下结论 ─────────────────── */

readings.criteria = {
  '① 准点': readings.logcat.fired.length,
  '② 可见面': readings.visible.visible ? 'visible' : 'unreachable（ROM 不渲染，见 note）',
  '③ AlarmClock 段': readings.alarmPending.alarmClockBlock,
  '④ 降级仍硬档': readings.logcat.channel.includes('硬档'),
  '⑤ 冻结可造': /Idle=true/u.test(readings.freeze.inactive) && /IDLE/u.test(readings.freeze.deepState),
  '⑥ 过期跳过': readings.logcat.skipped.length,
  '⑦ 五口': ['service', 'unlock', 'alarm', 'task-done', 'heartbeat']
    .filter((one) => readings.logcat.reconcile[one] > 0).length,
}

mkdirSync(dirname(join(outDir, 'readings.json')), { recursive: true })
writeFileSync(join(outDir, 'readings.json'), `${JSON.stringify(readings, null, 1)}\n`)
writeFileSync(join(outDir, 'alarm-dump.txt'), alarmDump)
writeFileSync(join(outDir, 'logcat-LwJobs.txt'), log)

console.log(JSON.stringify({
  ok: true,
  serial,
  version: `${readings.pkg.versionName}(${readings.pkg.versionCode})`,
  out: outDir,
  criteria: readings.criteria,
}, null, 1))
