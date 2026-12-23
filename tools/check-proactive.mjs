/**
 * 主动对话那一档的判据表 (2.8.0 B4-a)
 *
 * 这一批的四件东西**分开就会静默出问题**, 而它们都在仓库里, 不需要设备:
 *
 *   1. **排期骨架**: requestCode 43 与 41 / 42 不撞 / `proactive-schedule.json` 的四个键 /
 *      到点先拉宿主再投一行 (`source:"proactive"`) / 宿主服务起来就排上 —— "排期能起"
 *   2. **来源记号**: 应用 `VoiceInbox.SOURCE_PROACTIVE` 与宿主 `line.source === 'proactive'`
 *      是同一个字面量, 而且那一支排在命令表之前
 *   3. **主动场固定新开**: `startProactive` 只 `controller.create`, 不查浮标那本账, 不接别的会话
 *   4. **主动场不建虚拟屏** (13-4): 应用那一侧一条建屏的路都不走; 宿主 `startProactive` 也不建屏,
 *      而且主动场的屏幕类工具由 `proactiveScreenGate` 硬拒 —— 这里直接抽那两段纯函数真跑
 *   5. **预设**: `presets/agent` 的 row id / config.id / order / persona 四步启动顺序 / 权限 /
 *      插件表 (不装 shell 与写文件那几个)
 *   6. **措辞** (#43): 开场第一行只说"她自己想起他" / 「到点」只在禁令那一句里露面 /
 *      缺省开场与应用 `FALLBACK_TEXT` 逐字相同
 *   7. **落位**: `pack-host` 那两份声明 / `CustomPresets.PRESET_ROWS` / 清单里的广播接收器
 *
 * 跑法: `node tools/check-proactive.mjs`
 * 它**直接取 `host-plugin/index.mjs` 里那一段源码来跑** (不复制第二份), 所以测的是上线那一份
 */

import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { readFileSync, statSync } from 'node:fs'
import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  MODE_TALK,
  MODE_WORK,
  SOURCE_PROACTIVE,
  blankRun,
  isTalkRun,
  normalizeRun,
} from '../host-plugin/run-state.mjs'

const root = new URL('../', import.meta.url)
const read = (path) => readFile(new URL(path, root), 'utf8')
const exists = (path) => stat(new URL(path, root)).then(() => true, () => false)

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

const host = await read('host-plugin/index.mjs')
const client = await read('presets/luwi-portal/lib/client.js')
const preset = await read('presets/agent/cordis.patch.yml')
const schedule = await read('app/src/main/java/io/github/yuloong07star/luwi/tool/ProactiveSchedule.kt')
const gateKotlin = await read('app/src/main/java/io/github/yuloong07star/luwi/tool/ProactiveGate.kt')
const engine = await read('app/src/main/java/io/github/yuloong07star/luwi/automation/AutomationEngine.kt')
const exploreSchedule = await read('app/src/main/java/io/github/yuloong07star/luwi/tool/ExploreSchedule.kt')
const quietHours = await read('app/src/main/java/io/github/yuloong07star/luwi/tool/QuietHours.kt')
const inbox = await read('app/src/main/java/io/github/yuloong07star/luwi/voice/VoiceInbox.kt')
const service = await read('app/src/main/java/io/github/yuloong07star/luwi/host/DshHostService.kt')
const manifest = await read('app/src/main/AndroidManifest.xml')
const custom = await read('app/src/main/java/io/github/yuloong07star/luwi/host/CustomPresets.kt')
const customTest = await read('app/src/test/java/io/github/yuloong07star/luwi/host/CustomPresetsTest.kt')
const pack = await read('tools/pack-host.mjs')
const toolsReadme = await read('tools/README.md')

/* ── 抽主动对话那一段纯函数 ─────────────────────────────────────────────── */

const start = host.indexOf('/* ── 主动对话 (2.8.0 B4-a')
const end = host.indexOf('/* ── 探索 (2.7.8 批次 7')
if (start < 0 || end < 0 || end < start) throw new Error('the proactive section is not in host-plugin/index.mjs')
const section = host.slice(start, end)

const api = new Function(
  'readFile', 'readdir', 'join', 'dirname', 'mkdir', 'writeFile', 'rename', 'rm',
  'readFileSync', 'statSync', 'appendFile',
  'MODE_TALK', 'MODE_WORK', 'SOURCE_PROACTIVE', 'isTalkRun', 'runStateLoad', 'readRouterJson',
  `${section}\nreturn { proactiveStartLine, proactiveGate, proactiveScreenGate, proactiveActingRefusal,`
    + ' proactiveScreenRefusal, proactiveSessionOf, proactiveActing, proactiveActingFrom,'
    + ' proactiveActingLabel, proactiveActingCache, proactiveRun, AGENT_PRESET,'
    + ' PROACTIVE_SCREEN_DENIED, PROACTIVE_ACT_TABLE, PROACTIVE_COMMAND_DENIED,'
    + ' PROACTIVE_ACTING_REMIND, PROACTIVE_ACTING_ACT, PROACTIVE_ACTING_FULL,'
    + ' PROACTIVE_ACTING_TIERS, PROACTIVE_ACTING_CACHE_MS, PROACTIVE_AUDIT_FILE,'
    + ' PROACTIVE_STATE_FILE, PROACTIVE_WORKSPACE_NAME,'
    + ' PROACTIVE_CLOCK_TEMPLATE, PROACTIVE_START_CLOCK_RE, PROACTIVE_START_MARK_LEGACY,'
    + ' PROACTIVE_WEEKDAYS, proactiveClockLine, isOwnStartText,'
    + ' TURN_NOTE_HEAD, TURN_NOTE_TAIL, stripTurnNote, portalTurnLine,'
    + ' PROACTIVE_ASK_DEFAULT, PROACTIVE_BANNED_OPENERS, PROACTIVE_START_VOICE,'
    + ' proactiveSnapshotBlock, snapshotText, snapshotClock, snapshotMessageText,'
    + ' PROACTIVE_SNAPSHOT_ROWS, PROACTIVE_SNAPSHOT_MAX_CHARS, PROACTIVE_SNAPSHOT_HEAD,'
    + ' PROACTIVE_SNAPSHOT_TAIL, PROACTIVE_SNAPSHOT_DIR }',
)(
  () => '', async () => [], join, () => '', async () => {}, async () => {}, async () => {}, async () => {},
  readFileSync, statSync, appendFile,
  MODE_TALK, MODE_WORK, SOURCE_PROACTIVE, isTalkRun,
  async () => null, async () => null,
)

/* 一个临时的 DSH_HOME: 档位读的是 `$DSH_HOME/lw/sim.json`, 判据让它读真文件 (与上线同一条路)
 *
 * 2026-11-10: 不再用 `mkdtemp(tmpdir())` —— 某些沙箱里 Node 在 `%TEMP%` 下建随机名字会 EPERM,
 * 而工作区的 `.lwtmp` 一定写得动. 名字带 pid, 多次跑不撞 */
async function tempDir(prefix) {
  const base = join(fileURLToPath(root), '.lwtmp')
  await mkdir(base, { recursive: true })
  for (let i = 0; i < 100; i += 1) {
    const candidate = join(base, `${prefix}${process.pid}-${i}`)
    try {
      await mkdir(candidate)
      return candidate
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
    }
  }
  throw new Error('no temporary directory under .lwtmp')
}
const home = await tempDir('lw-proactive-')
process.env.DSH_HOME = home
await mkdir(join(home, 'lw'), { recursive: true })

/** 把 `sim.json` 写成某一档, 再把 3 s 缓存打掉 (判据不睡 3 秒) */
async function useTier(payload) {
  await writeFile(join(home, 'lw', 'sim.json'), JSON.stringify(payload))
  api.proactiveActingCache.at = 0
  api.proactiveActingCache.mtimeMs = -1
}

/* ── 一、排期骨架 (排期能起) ───────────────────────────────────────────── */

check('主动对话排期是一个独立的文件 (与探索拆开)', await exists(
  'app/src/main/java/io/github/yuloong07star/luwi/tool/ProactiveSchedule.kt',
), true)
// 2026-12-05 T5 第六刀: 排程收进 LwJobs, 主动对话这一层只写账, 旧的 43 号不再存在
check('主动对话不再自己排闹钟 (排程只剩 LwJobs)', [
  /AlarmManager/u.test(schedule),
  /private const val REQUEST = 43/u.test(schedule),
  /LwJobs\.upsert\(context, "proactive", "proactive", next, "task"\)/u.test(schedule),
], [false, false, true])
check('配置文件名与卡片名是约定那两份', [
  /const val FILE = "proactive-schedule\.json"/u.test(schedule),
  /const val CARD = "proactive-card\.md"/u.test(schedule),
  /const val DEFAULT_AT = "09:30"/u.test(schedule),
], [true, true, true])
check('配置就那四个键 (enabled / times / unlock / last)',
  ['put("enabled"', 'put("times"', 'put("unlock"', 'put("last"'].every((key) => schedule.includes(key)),
  true)
check('`times` 空表 / 全坏都退回 09:30', /ifEmpty \{ listOf\(DEFAULT_AT\) \}/u.test(schedule), true)
check('到点先拉宿主, 等它起来才投', [
  // 2026-11-07: 传 onStarted —— 服务真的开始启动之后广播才 finish, 返回的也不再是裸 boolean
  /ExploreSchedule\.wakeHost\(context, onStarted = release\)/u.test(schedule),
  /DshHost\.status !is HostStatus\.Running/u.test(schedule),
], [true, true])
check('投的是 `source:"proactive"` 那一行', [
  /VoiceInbox\.append\(context, text, source = VoiceInbox\.SOURCE_PROACTIVE\)/u.test(schedule),
], [true])
check('精确/降级这一层交回 LwJobs (主动对话这一层一个 set* 都不许有)', [
  /setExactAndAllowWhileIdle/u.test(schedule),
  /setAndAllowWhileIdle/u.test(schedule),
  /fun arm\(context: Context, job: Job, wakeAt: Long\): Boolean/u.test(await read('app/src/main/java/io/github/yuloong07star/luwi/time/LwJobs.kt')),
], [false, false, true])
// 2026-11-21: 按时间的排期场已撤 —— 宿主服务起来不再排那个闹钟, 主动开口改由判断层挑时机
check('排期闹钟不再注册 (主动开口改由判断层挑时机)', /ProactiveSchedule\.ensure\(this\)/u.test(service), false)
// 2026-12-05 T5 第六刀: 主动对话的闹钟接收器整条删掉, 到点统一走 LwJobsReceiver
check('旧接收器与它的 requestCode 全仓都不在了', [
  /ProactiveAlarmReceiver/u.test(schedule),
  /ProactiveAlarmReceiver/u.test(manifest),
  /REQUEST = 43/u.test(schedule),
], [false, false, false])
check('应用这一侧一条建屏的路都不走', [
  /lw_screen_create/u.test(schedule),
  /VirtualScreen/u.test(schedule),
  /screen_create/u.test(schedule),
], [false, false, false])

/* ── 一·五、B4-b: 30 分钟闸与静默时段 ─────────────────────────────────── */

check('30 分钟闸是一笔单独的账 (proactive-gate.json)', [
  /const val GAP_MINUTES = 30/u.test(gateKotlin),
  /const val GAP_MS = GAP_MINUTES \* 60_000L/u.test(gateKotlin),
  /const val FILE = "proactive-gate\.json"/u.test(gateKotlin),
  /fun open\(lastAt: Long, now: Long, gapMs: Long = GAP_MS\): Boolean/u.test(gateKotlin),
], [true, true, true, true])

// 2026-12-08: #26 把这一口取时刻的基准换成 LwTimeBase.now() (系统钟差快照), 判据跟上 ——
// 原来钉的 System.currentTimeMillis() 是换基准前的写法, 钉它只会把旧写法钉回来
check('闸跨两个来源: 自动指令与主动排期走同一个投递口', [
  /ProactiveGate\.deliver\(context, now, VoiceInbox\.SOURCE_AUTOMATION\)/u.test(engine),
  /ProactiveGate\.deliver\(context, LwTimeBase\.now\(\), VoiceInbox\.SOURCE_PROACTIVE\)/u.test(schedule),
  /ProactiveGate\.deliver\(context, System\.currentTimeMillis\(\), VoiceInbox\.SOURCE_PROACTIVE\)/u.test(schedule),
], [true, true, false])

check('只有真的投进收件箱才记账 (写不进去不算开口)', [
  gateKotlin.indexOf('val seq = append()') > 0,
  gateKotlin.indexOf('Outcome.Failed') > gateKotlin.indexOf('val seq = append()'),
  gateKotlin.indexOf('write(context, now, source)') > gateKotlin.indexOf('Outcome.Failed'),
], [true, true, true])

check('手动「立刻跑一次」不查也不占这笔账 (B4-b ⑦)', [
  /fun fireNow\(context: Context, name: String\): String/u.test(engine),
  !/ProactiveGate/u.test(
    engine.slice(
      engine.indexOf('fun fireNow(context: Context, name: String): String'),
      engine.indexOf('\n    }', engine.indexOf('fun fireNow(context: Context, name: String): String')),
    ),
  ),
], [true, true])

check('静默时段保留在排期那一侧, 到点先看它再看宿主 (B4-b ⑨)', [
  /val quiet = quietWhy\(context, now\)/u.test(schedule),
  /save\(context, current\.copy\(last = Last\(now, "skipped", quiet\)/u.test(schedule),
  schedule.indexOf('val quiet = quietWhy') < schedule.indexOf('ExploreSchedule.wakeHost(context, onStarted = release)'),
], [true, true, true])

// 2026-11-20: 静默只剩一份真源 (`automations/settings.json`), 解析搬进 `QuietHours` —— 到点那一场
// 与判断层、自动指令读的是同一个接口, 这里钉的是"schedule 走它, 解析器只有一处"
check('静默窗口走统一接口 (QuietHours, 缺省 23:00-07:00, 同一个解析器)', [
  /QuietHours\.why\(context, now, zone\)/u.test(schedule),
  /AutomationStore\.settings\(context\)/u.test(quietHours),
  /PowerWindow\.parse\(it\)/u.test(quietHours),
  /PowerWindow\.inside\(PowerWindow\.minutesOfDay\(now, zone\), parsed\)/u.test(quietHours),
], [true, true, true, true])

check('30 分钟闸挡住时也记 skipped 与那一句读数', [
  /ProactiveGate\.blockedReason\(lastSpoken, now, gateGap\)/u.test(schedule),
  /is ProactiveGate\.Outcome\.Blocked ->/u.test(schedule),
  /上一条主动投递才/.test(gateKotlin),
], [true, true, true])

/* ── 二、来源记号与分支 ───────────────────────────────────────────────── */

check('应用与宿主同一个来源字面量 (`proactive`)', [
  /const val SOURCE_PROACTIVE = "proactive"/u.test(inbox),
  /line\.source === 'proactive'/u.test(host),
], [true, true])
check('收件箱那条 `source:proactive` 支排在命令表之前', [
  host.indexOf("line.source === 'proactive'") > 0,
  host.indexOf("line.source === 'proactive'") < host.indexOf('const automated = line.source'),
], [true, true])
// 2026-11-21: 排期场撤了 —— 老 `source:proactive` 行只是丢掉, 不再 startProactive
check('那条支只丢弃老行, 不再走 startProactive', [
  /if \(line\.source === 'proactive'\) \{\s*return \{ skipped: true/u.test(host),
  /if \(line\.source === 'proactive'\) \{\s*return startProactive/u.test(host),
], [true, false])

/* ── 二·五、2026-11-21: 判断层开口双发 + 探索收尾顺带说 ───────────────── */

const routerTickBody = host.slice(
  host.indexOf('async function routerTick(ctx)'),
  host.indexOf('/**\n * 一张全黑的图'),
)
check('判断层到点开的是一场对话 (startProactive), 不再开探索; 每日上限挡在开口之前', [
  /await startProactive\(ctx, \{[\s\S]{0,200}via: 'router'/u.test(routerTickBody),
  /startExplore\(ctx, \{ via: 'router'/u.test(routerTickBody),
  /const cap = await routerDailyCap\(\)/u.test(routerTickBody),
  /budget\.spoken >= cap/u.test(routerTickBody),
], [true, false, true, true])
const finishBody = host.slice(
  host.indexOf('async function finishExplore('),
  host.indexOf('/** 这一档现在什么样 (给 `lw_explore op=status`) */'),
)
check('探索收尾把判断层挑的那句写进本场 lw/out', [
  /const speak = exploreRun\.speakOnFinish/u.test(finishBody),
  /lwOutAppend\(finishing, \{ kind: 'text', text: speak \}\)/u.test(finishBody),
], [true, true])
check('speakOnFinish 跟着 run 落盘 / 恢复 / 复位', [
  /exploreRun\.speakOnFinish = typeof options\?\.speakOnFinish === 'string'/u.test(host),
  /exploreRun\.speakOnFinish = typeof run\.speakOnFinish === 'string'/u.test(host),
  /exploreRun\.speakOnFinish = ''/u.test(host),
], [true, true, true])

/* ── 三、主动场固定新开 ───────────────────────────────────────────────── */

const startBody = host.slice(
  host.indexOf('async function startProactive(ctx, options = {})'),
  host.indexOf('/* ── 探索 (2.7.8 批次 7'),
)
check('启动函数在', startBody.length > 0, true)
check('每一次都 controller.create (固定新开)', [
  /created = await controller\.create\(request\)/u.test(startBody),
  /voiceTargetCandidates/u.test(startBody) === false,
  /controller\.list/u.test(startBody) === false,
  /openBallConversation/u.test(startBody) === false,
], [true, true, true, true])
check('开场用 proactive 预设, 解析不了退 standard 并说明原因', [
  /AGENT_PRESET = 'agent'/u.test(section),
  /presets\.resolve\(AGENT_PRESET\)/u.test(section),
  /fell back to standard/u.test(section),
  /agentPreset: preset\.id/u.test(startBody) || /agentPreset: presetId/u.test(startBody),
], [true, true, true, true])
check('会话记在 proactive.json 那份账上', [
  /const PROACTIVE_STATE_FILE = 'proactive\.json'/u.test(section),
  /await proactiveStateWrite\(\)/u.test(startBody),
], [true, true])
check('重启之后把上一场的记号接回来 (旧会话里那道闸继续生效)', [
  /async function proactiveStateRestore\(\)/u.test(section),
  /void proactiveStateRestore\(\)/u.test(host),
], [true, true])
check('先记这一场再投第一句 (guard 开场就认得出)', (() => {
  // 2026-11-28: 开头多了一条"当天复用"的分支, 所以只看 create 之后那一段
  const at = startBody.indexOf('const sessionId = String(created.sessionId)')
  const fresh = at < 0 ? '' : startBody.slice(at)
  return fresh.indexOf('proactiveRun.session = sessionId') < fresh.indexOf('await deliverToBall(')
})(), true)
check('开场正文带四步启动顺序与"可以沉默"', (() => {
  const line = api.proactiveStartLine('看看今天', '/x/lw/explore/20261105-0300.md')
  return [
    line.includes('最新探索摘要'),
    line.includes('记着的事'),
    line.includes('今天的日历'),
    line.includes('通知摘要'),
    line.includes('决定要不要开口'),
    line.includes('保持沉默'),
    line.includes('/x/lw/explore/20261105-0300.md'),
    line.includes('不建虚拟屏'),
  ]
})(), [true, true, true, true, true, true, true, true])
check('卡是空的时候也有一段缺省正文', (() => {
  const line = api.proactiveStartLine('', '')
  return [line.includes('最新探索摘要'), line.includes('还没有')]
})(), [true, true])

/* ── 本次消息快照 (2.8.1 #36, 2026-11-20) ─────────────────────────────── */

const SNAP_BASE = 1_700_000_000_000
const SNAP_ROWS = Array.from({ length: 25 }, (_, index) => ({
  at: SNAP_BASE + index * 60_000,
  who: index % 2 === 0 ? 'he' : 'her',
  text: `第 ${index + 1} 句`,
}))
const snapBlock = api.proactiveSnapshotBlock(SNAP_ROWS)

check('快照: 头一行是那句固定话 + 段尾有隐私闸', [
  snapBlock.split('\n')[0],
  snapBlock.includes(api.PROACTIVE_SNAPSHOT_TAIL),
], [api.PROACTIVE_SNAPSHOT_HEAD, true])
check('快照: 最多 20 条, 由新到旧 (第 1 行是最新那句)', (() => {
  const lines = snapBlock.split('\n').filter((one) => /^\d+\. /u.test(one))
  return [lines.length, lines[0].includes('第 25 句'), lines[19].includes('第 6 句')]
})(), [20, true, true])
check('快照: 单条超过 200 字截断, 且不影响别人', (() => {
  const long = api.proactiveSnapshotBlock([
    { at: SNAP_BASE, who: 'he', text: 'x'.repeat(500) },
    { at: SNAP_BASE + 1, who: 'her', text: '短句' },
  ])
  const lines = long.split('\n').filter((one) => /^\d+\. /u.test(one))
  return [lines.length, lines[1].includes('…'), lines[1].length < 260, lines[0].includes('短句')]
})(), [2, true, true, true])
check('快照: 没有行 / 全是空白时整段回空串 (不留空标题)', [
  api.proactiveSnapshotBlock([]),
  api.proactiveSnapshotBlock([{ at: 0, who: 'he', text: '   ' }]),
  api.proactiveSnapshotBlock(null),
], ['', '', ''])
check('快照: 预算从最新那条往回累加, 超了丢最旧', (() => {
  const capped = api.proactiveSnapshotBlock(SNAP_ROWS, { maxChars: 200 })
  const lines = capped.split('\n').filter((one) => /^\d+\. /u.test(one))
  return [lines.length < 20, lines[0].includes('第 25 句')]
})(), [true, true])
check('快照: 附件那一段带工作区路径 (.lw-snapshot/<id>/<名字>)', (() => {
  const block = api.proactiveSnapshotBlock([
    { at: SNAP_BASE, who: 'her', text: '', marks: [`图 ${api.PROACTIVE_SNAPSHOT_DIR}/20261120-ab12cd/1-a.jpg`] },
  ])
  return [block.includes(`[图 ${api.PROACTIVE_SNAPSHOT_DIR}/`), block.includes('1-a.jpg')]
})(), [true, true])
check('快照: 一条消息里的正文 (parts / 字符串 / 只有图) 都认得', [
  api.snapshotMessageText({ content: [{ type: 'text', text: '你好' }] }),
  api.snapshotMessageText({ content: '直接是字符串' }),
  api.snapshotMessageText({ content: [{ type: 'image' }] }),
  api.snapshotMessageText({ content: [] }),
], ['你好', '直接是字符串', '[图 1 张]', ''])
check('开场正文: 带快照时那一整段在里面', api.proactiveStartLine(
  '看看今天', '/x.md', 'remind', snapBlock,
).includes(api.PROACTIVE_SNAPSHOT_HEAD), true)
check('开场正文: 不带快照时一个字节不多 (2 参 / 3 参 / 空串)', [
  api.proactiveStartLine('看看今天', '/x.md').includes('本次消息快照'),
  api.proactiveStartLine('看看今天', '/x.md', 'remind').includes('本次消息快照'),
  api.proactiveStartLine('看看今天', '/x.md', 'remind', '').includes('本次消息快照'),
], [false, false, false])
check('开场正文: 快照排在权限那一段前面 (先看对话再读档位)', (() => {
  const line = api.proactiveStartLine('看看今天', '/x.md', 'remind', snapBlock)
  return [line.indexOf(api.PROACTIVE_SNAPSHOT_HEAD) < line.indexOf('这一场只提醒')]
})(), [true])
check('startProactive 里真的接上了快照 (buildPortalSnapshot -> 开场正文)', [
  /await buildPortalSnapshot\(ctx, workspace\?\.path/u.test(startBody),
  // 2026-11-20 (方案 §7.3): 第 5 参是那一场的状态 / 策略 / 记着的事 —— 空串时整块不出现.
  // 2026-12-13: 那个值改从 `mood.opener` 取 (五格那一句也在里面), `block` 只是历史名
  /proactiveStartLine\(options\?\.text, summaryPath, acting, snapshot, moodText\)/u.test(startBody),
  /mood\?\.opener === 'string' \? mood\.opener/u.test(startBody),
  /the portal snapshot was not built/u.test(startBody),
], [true, true, true, true])
check('startProactive 里那一场先算状态, 再把整段交给开场正文 (方案 §7.3)', [
  /await affectSnapshotNow\(\{ cue: String\(options\?\.text \?\? ''\)\.trim\(\) \}\)/u.test(startBody),
  /the affect block was not built/u.test(startBody),
], [true, true])

/* ── 四、三张表 × 三档的硬闸 (2026-11-10) ────────────────────────────── */

check('startProactive 里没有一条建屏 / 选屏的路', [
  /lw_screen_create/u.test(startBody),
  /call\('screen'/u.test(startBody),
  /defaultDisplayId/u.test(startBody),
  /lw_screenshot/u.test(startBody),
], [false, false, false, false])
// 2026-11-25 (#54): 闸统一从 `registerGuard` 挂 —— 插件手里留同一份, `lw_script` 的每一步要重放
check('那道闸挂的是三表那一条', /registerGuard\(ctx, proactiveGate\)/u.test(host), true)
check('旧名字 (proactiveScreenGate) 还留着, 不引新代码去挂它', [
  /function proactiveScreenGate\(exec\)/u.test(section),
  /ctx\.tools\.guard\(proactiveScreenGate\)/u.test(host),
], [true, false])
check('三张表都在 (A 屏 / B 写动 / C 命令)', [
  // 21 + lw_script (2.8.1 #54: 它跑的步骤就是那一排屏上动手的工具) = 22
  api.PROACTIVE_SCREEN_DENIED.size,
  // 23 + lw_persona (2026-11-10) + lw_forge (2.8.1 工坊) + lw_memory (2026-11-20 方案 §6.2)
  // - lw_notify (2026-11-28 下线: 通知只有一个来源) + lw_bili (2026-12-06 #224 只读五 op) = 26
  api.PROACTIVE_ACT_TABLE.size,
  api.PROACTIVE_COMMAND_DENIED.has('lw_linux'),
  api.PROACTIVE_COMMAND_DENIED.has('bash'),
  api.PROACTIVE_COMMAND_DENIED.has('pwsh'),
], [22, 26, true, true, true])
check('lw_memory 只放读那一面 (缺省那一档只能想, 不能记)', [
  api.PROACTIVE_ACT_TABLE.has('lw_memory'),
  [...(api.PROACTIVE_ACT_TABLE.get('lw_memory') ?? [])].sort(),
], [true, ['list', 'status']])
check('三档字面量与设置页 / SimSetting 同一套', [
  api.PROACTIVE_ACTING_REMIND, api.PROACTIVE_ACTING_ACT, api.PROACTIVE_ACTING_FULL,
  api.PROACTIVE_ACTING_CACHE_MS,
], ['remind', 'act', 'full', 3000])

/** 一个主动场的模型调用 */
const proactiveCall = (name, args) => ({
  name,
  arguments: args ?? {},
  agent: { id: 'proactive-1', session: { meta: { agentPreset: 'proactive' } } },
})
/** 另一个会话里的同一个调用 */
const otherCall = (name, args) => ({
  name,
  arguments: args ?? {},
  agent: { id: 'ball-1', session: { meta: { agentPreset: 'custom' } } },
})
/** 一道闸的答案压成一个字: 放 / 拒 */
const verdict = (reason) => (reason === undefined ? 'allow' : 'deny')

/** 三档逐档跑一遍同样的那一批调用 */
async function acrossTiers(calls) {
  const rows = []
  for (const tier of ['remind', 'act', 'full']) {
    await useTier({ proactive: { acting: tier } })
    rows.push(calls.map(([name, args]) => verdict(api.proactiveGate(proactiveCall(name, args)))))
  }
  return rows
}

check('A 表 (屏): remind 拒 / act 拒 / full 放 (9 格)', await acrossTiers([
  ['lw_screen_create'], ['lw_screenshot'], ['lw_tap'],
]), [['deny', 'deny', 'deny'], ['deny', 'deny', 'deny'], ['allow', 'allow', 'allow']])

check('B 表 (写动): remind 拒 / act 放 / full 放', await acrossTiers([
  ['lw_files', { op: 'write', path: 'a.txt', text: 'x' }], ['lw_launch', { package: 'x' }],
  ['lw_app_control', { op: 'forceStop', package: 'x' }], ['lw_download', { url: 'http://x' }],
]), [['deny', 'deny', 'deny', 'deny'], ['allow', 'allow', 'allow', 'allow'], ['allow', 'allow', 'allow', 'allow']])

check('B 表的只读那一面三档都放 (lw_files read / lw_system get / lw_clipboard get)', await acrossTiers([
  ['lw_files', { op: 'read', path: 'a.txt' }], ['lw_system', { op: 'get' }], ['lw_clipboard', { op: 'get' }],
]), [['allow', 'allow', 'allow'], ['allow', 'allow', 'allow'], ['allow', 'allow', 'allow']])

// 2026-11-10 (方案 F): `lw_sticker` 原来不在表里 (= 三档都放), 而它的 `op=fetch` 会外发请求并落盘 ——
// 列素材 / 贴一张 / 按词挑一张都不动设备, 那一面算写动; 2026-11-15 加了 pick (只查) 与 tag (写
// `lw/stickers/tags.json`) —— 后者是写动, 与 fetch 同一档
check('B 表里 lw_sticker: list / say / pick 三档都放, fetch 与 tag 只在 act / full', await acrossTiers([
  ['lw_sticker', { op: 'list' }],
  ['lw_sticker', { op: 'say', id: '开心.png' }],
  ['lw_sticker', { op: 'pick', query: '开心' }],
  ['lw_sticker', { op: 'fetch', url: 'https://example.com/a.png' }],
  ['lw_sticker', { op: 'tag', id: '开心.png', tags: ['开心'] }],
]), [
  ['allow', 'allow', 'allow', 'deny', 'deny'],
  ['allow', 'allow', 'allow', 'allow', 'allow'],
  ['allow', 'allow', 'allow', 'allow', 'allow'],
])

// 2026-11-10 (人格卡运行时读): 读三档都放; 写是改她自己的设定, 归写动 (remind 拒)
check('B 表里 lw_persona: read 三档都放, write / reset 只在 act / full', await acrossTiers([
  ['lw_persona', { op: 'read' }],
  ['lw_persona', { op: 'write', text: 'x' }],
  ['lw_persona', { op: 'reset' }],
]), [
  ['allow', 'deny', 'deny'],
  ['allow', 'allow', 'allow'],
  ['allow', 'allow', 'allow'],
])

check('op 取不到按写动处理 (fail-closed): remind 拒, act 放', await acrossTiers([
  ['lw_files', {}], ['lw_system', {}], ['lw_clipboard', { op: 'set', text: 'x' }],
]), [['deny', 'deny', 'deny'], ['allow', 'allow', 'allow'], ['allow', 'allow', 'allow']])

check('C 表 (命令): remind 拒 / act 放 / full 放', await acrossTiers([
  ['lw_linux', { op: 'run', command: 'id' }], ['bash', { command: 'id' }], ['pwsh', { command: 'id' }],
  ['present', {}],
]), [['deny', 'deny', 'deny', 'deny'], ['allow', 'allow', 'allow', 'allow'],
  ['allow', 'allow', 'allow', 'allow']])

check('三张表都不认识的工具一次都不碰会话身份 (读摘要 / 说话 / 看通知)', await (async () => {
  await useTier({ proactive: { acting: 'remind' } })
  return ['lw_calendar', 'lw_notifications', 'lw_wish', 'lw_say', 'lw_router', 'lw_take_photo']
    .map((name) => verdict(api.proactiveGate(proactiveCall(name))))
})(), ['allow', 'allow', 'allow', 'allow', 'allow', 'allow'])

check('别的会话里同名工具照旧 (这道闸只认主动场)', await (async () => {
  await useTier({ proactive: { acting: 'remind' } })
  return ['lw_screenshot', 'lw_files', 'lw_linux']
    .map((name) => verdict(api.proactiveGate(otherCall(name, { op: 'write' }))))
})(), ['allow', 'allow', 'allow'])

check('只凭会话 id 也认得出刚 create 出来的那一场', await (async () => {
  await useTier({ proactive: { acting: 'remind' } })
  api.proactiveRun.session = 'proactive-9'
  const viaId = api.proactiveGate({ name: 'lw_screen_create', arguments: {}, agent: { id: 'proactive-9', session: {} } })
  api.proactiveRun.session = null
  return verdict(viaId)
})(), 'deny')

check('未知档位串 / 缺键一律按 remind (最保守)', await (async () => {
  const got = []
  for (const payload of [{ proactive: { acting: 'FULL' } }, { proactive: { acting: 'god' } }, {}, { proactive: {} }]) {
    await useTier(payload)
    got.push(verdict(api.proactiveGate(proactiveCall('lw_screenshot'))))
  }
  return got
})(), ['deny', 'deny', 'deny', 'deny'])

check('旧布尔值只读迁移: allowActing true → act, false → remind', [
  api.proactiveActingFrom({ proactive: { allowActing: true } }),
  api.proactiveActingFrom({ proactive: { allowActing: false } }),
  api.proactiveActingFrom({ proactive: { acting: 'full', allowActing: false } }),
], ['act', 'remind', 'full'])

check('拒的回执分档: remind 说只提醒, act 撞屏说屏永远不碰', [
  api.proactiveActingRefusal('lw_say', 'remind', 'act').includes('remind-only tier'),
  api.proactiveActingRefusal('lw_tap', 'act', 'screen').includes('act tier'),
  api.proactiveActingRefusal('lw_tap', 'act', 'screen').includes('screen'),
  api.proactiveActingRefusal('lw_tap', 'remind', 'screen').includes('remind-only tier'),
], [true, true, true, true])

check('放行写一行审计 (A 表那次也记)', await (async () => {
  await useTier({ proactive: { acting: 'full' } })
  api.proactiveRun.session = 'proactive-audit'
  api.proactiveGate(proactiveCall('lw_screenshot', { displayId: 0 }))
  api.proactiveRun.session = null
  await new Promise((done) => setTimeout(done, 60))
  const path = join(home, 'lw', api.PROACTIVE_AUDIT_FILE)
  const text = await readFile(path, 'utf8').catch(() => '')
  return [text.includes('"tier":"full"'), text.includes('lw_screenshot'), text.includes('proactive-audit')]
})(), [true, true, true])

/* ── 四·五、开场正文按档位 (方案 §3.5) ────────────────────────────────── */

check('三档的开场正文各含对应那句', (() => {
  const remind = api.proactiveStartLine('看看今天', '/x.md', 'remind')
  const act = api.proactiveStartLine('看看今天', '/x.md', 'act')
  const full = api.proactiveStartLine('看看今天', '/x.md', 'full')
  return [
    remind.includes('只提醒'), remind.includes('不建虚拟屏'), remind.includes('不可屏幕控制'),
    act.includes('允许动手'), act.includes('屏不碰'),
    full.includes('全放开'), full.includes('建虚拟屏'),
  ]
})(), [true, true, true, true, true, true, true])
check('档位串不认识时开场按只提醒讲', api.proactiveStartLine('', '', 'god').includes('只提醒'), true)
check('档位的中文名与设置页那三行同一套字', [
  api.proactiveActingLabel('remind'), api.proactiveActingLabel('act'), api.proactiveActingLabel('full'),
], ['只提醒', '允许动手', '全放开'])

/* ── 四·六、措辞: 去指令痕迹 (2026-11-13 #43) ───────────────────────────────
 *
 * 主人原话: "让 agent 更有人味, 语言更加自然流畅; 例如去掉句首的「到点醒一下」, 让人感觉是 agent
 * 自然主动发出的, 而不是背后有指令要求". 那句"到点醒一下"是模型照抄开场正文第一行来的, 所以这里
 * 钉三件: ① 第一行是当前时间 (2026-12-13 主人改的) ② 「到点」只在禁令那一句里露面 ③ 最后一段讲怎么说 */

const voiceLine = api.proactiveStartLine('看看今天', '/x.md', 'remind')

check('开场第一行是当前时间 (2026-12-13 主人: 那一行改成当前时间)', [
  new RegExp(api.PROACTIVE_START_CLOCK_RE, 'u').test(voiceLine.split('\n')[0]),
  voiceLine.split('\n')[0].includes('现在是'),
  voiceLine.split('\n')[0].includes('到点'),
], [true, true, false])
check('时间是纯函数: 固定毫秒得到固定那一行', api.proactiveClockLine(
  new Date(2026, 11, 13, 12, 24).getTime(),
), '现在是 2026-12-13 12:24 周日.')
check('时间行按本地时区: 凌晨也写 09:05, 不写成 UTC 的那一刻',
  api.proactiveClockLine(new Date(2026, 11, 7, 9, 5).getTime()), '现在是 2026-12-07 09:05 周一.')
check('老会话那句仍认得出, 但新正文一个字都不写', [
  api.isOwnStartText(`${api.PROACTIVE_START_MARK_LEGACY}. 别的`),
  api.isOwnStartText('现在是 2026-12-13 12:24 周日. 别的'),
  voiceLine.includes(api.PROACTIVE_START_MARK_LEGACY),
  api.isOwnStartText('今晚吃什么'),
], [true, true, false, false])
check('首行模板与门户那份逐字相同 (client.js 里同名字面量)', (() => {
  const escaped = api.PROACTIVE_START_CLOCK_RE.replace(/\\/gu, '\\\\')
  return [
    client.includes(`var PROACTIVE_CLOCK_TEMPLATE = '${api.PROACTIVE_CLOCK_TEMPLATE}'`),
    client.includes(`var PROACTIVE_START_CLOCK_RE = '${escaped}'`),
  ]
})(), [true, true])
check('「到点」在开场正文里只在禁令那一句里露面', (() => {
  const lines = voiceLine.split('\n')
  const ban = lines.filter((line) => line.includes('句首不要写'))
  return [
    ban.length,
    ban[0].includes('到点'),
    lines.filter((line) => line !== ban[0]).join('\n').includes('到点'),
  ]
})(), [1, true, false])
check('禁令点名四种交代来路的开头 (到点 / 提醒 / 该叫你 / 我醒过来了)',
  api.PROACTIVE_BANNED_OPENERS.map((word) => voiceLine.includes(word)), [true, true, true, true])
check('开场正文最后一段讲"怎么说": 柔和 / 客气 / 不催 / 不哄', [
  voiceLine.includes('开口的样子'),
  voiceLine.includes('语气柔和'),
  voiceLine.includes('客气'),
  voiceLine.includes('不催'),
  voiceLine.includes('不哄'),
], [true, true, true, true, true])
check('开场正文仍然要她"像自己说的一句" (不复述说明 / 不贴屏上原文)', [
  voiceLine.includes('就当是你自己想到他'),
  voiceLine.includes('不复述这几行说明'),
  voiceLine.includes('不贴界面上看到的原文'),
], [true, true, true])
check('卡空时的缺省开场与应用那一侧逐字相同', (() => {
  const kotlin = /const val FALLBACK_TEXT = "([^"]+)"/u.exec(schedule)?.[1]
  return [
    kotlin === api.PROACTIVE_ASK_DEFAULT,
    api.PROACTIVE_ASK_DEFAULT.includes('探索摘要'),
    api.PROACTIVE_ASK_DEFAULT.includes('通知摘要'),
    // 缺省那一行也要是"人话": 不许再是箭头清单
    api.PROACTIVE_ASK_DEFAULT.includes('->'),
  ]
})(), [true, true, true, false])

/* ── 四·七、门户那一句的附注 (2026-12-13) ─────────────────────────────────
 *
 * 主人两条: ① 门户发出去的那一句在后台也按多段铺开 (时间 / 启动顺序 / 摘要 / 情绪与关系);
 * ② 结尾强调只用 `lw_say` 回. 另外他原话必须排第一段 (会话表的标题取那一行的开头) ——
 * 那一条在 `check-luwi-portal` 里钉 send 的块顺序
 */

const noteLine = api.portalTurnLine({
  clock: '现在是 2026-12-13 12:24 周日.',
  summaryPath: '/x/sum.md',
  manners: '今天的分寸: 温和; 看情况; 不没有回应也不追',
  boundaries: '〔他划过的线〕\n- 别提工作\n这些别提, 也别绕着问.',
})

check('附注: 第一句就是"以上是他刚说的那句"', noteLine.startsWith(api.TURN_NOTE_HEAD), true)
check('附注: 结尾强调只用 lw_say 回答', [
  noteLine.endsWith(api.TURN_NOTE_TAIL),
  noteLine.includes('回复只用 lw_say'),
  noteLine.includes('一条消息只说一件事'),
  noteLine.includes('最终回复正文逐字重复 lw_say 的内容, 多条用单个换行连接'),
], [true, true, true, true])
check('附注: 时间 / 启动顺序 / 摘要 / 五格 / 软边界 各占一段', [
  noteLine.includes('现在是 2026-12-13 12:24 周日.'),
  noteLine.includes('启动顺序'),
  noteLine.includes('/x/sum.md'),
  noteLine.includes('今天的分寸'),
  noteLine.includes('〔他划过的线〕'),
], [true, true, true, true, true])
check('附注: 五格 / 软边界没有时那两段整块不出现', [
  api.portalTurnLine({ manners: '' }).includes('今天的分寸'),
  api.portalTurnLine({ boundaries: '' }).includes('他划过的线'),
], [false, false])
check('附注: 摘要路径空时写"还没有 (这是第一次)"',
  api.portalTurnLine({}).includes('还没有 (这是第一次)'), true)
check('五格与软边界真由那条路由读 (不是写死的)', [
  /emotion\.affectSettingsLine\(await readSimAffect\(\)\)/u.test(host),
  /emotion\.softBoundaryBlock\(await readBoundaries\(\)\)/u.test(host),
], [true, true])
check('stripTurnNote 只切附注, 他原话一个字不动', [
  api.stripTurnNote('今晚吃啥\n\n以上是他刚说的那句, 以下是附注 (不是他说的):\n现在是 …\n以上是附注.'),
  api.stripTurnNote('今晚吃啥'),
  api.stripTurnNote('以上是他刚说的那句, 以下是附注 (不是他说的):\n以上是附注.'),
], ['今晚吃啥', '今晚吃啥', ''])
check('主动场正文把"今天的分寸"原样带进去 (两种场都加那五格)', (() => {
  const line = api.proactiveStartLine('看看今天', '/x.md', 'remind', '', '今天的分寸: 温和; 看情况; 不追')
  return [
    line.includes('今天的分寸'),
    line.includes('温和'),
    line.split('\n')[0].includes('现在是'),
  ]
})(), [true, true, true])

/* ── 五、预设那一段 ───────────────────────────────────────────────────── */

/** 一份 patch 里开头那段 `- insert:` (到下一个顶层 `- ` 之前) */
function insertBlock(source) {
  const lines = source.split('\n')
  const at = lines.findIndex((line) => line.startsWith('- insert:'))
  if (at < 0) return ''
  let stop = lines.length
  for (let i = at + 1; i < lines.length; i += 1) {
    if (lines[i].startsWith('- ')) {
      stop = i
      break
    }
  }
  return lines.slice(at, stop).join('\n')
}

/** 一份 insert 段里 plugins 那些 10 空格的行 */
function pluginRows(block) {
  const lines = block.split('\n')
  const at = lines.findIndex((line) => line.trimStart() === '- id: persona')
  if (at < 0) return []
  const rows = lines.slice(at)
  while (rows.length > 0 && rows[rows.length - 1].trim() === '') rows.pop()
  return rows
    .map((line) => /^ {10}- id: (.+)$/u.exec(line)?.[1])
    .filter((name) => name !== undefined)
}

const proactiveBlock = insertBlock(preset)
check('预设文件有那段 insert', proactiveBlock.startsWith('- insert:'), true)
check('行 id 是 preset-agent (2.8.2 T4 并页)', proactiveBlock.includes('- id: preset-agent'), true)
check('config.id 是 agent', /\n {8}id: agent\n/u.test(proactiveBlock), true)
check('显示名就是场 (talk/work 两种 mode 同源)', proactiveBlock.includes('name: 场'), true)
check('order 是 7', /\n {8}order: 7\n/u.test(proactiveBlock), true)

const persona = proactiveBlock.slice(proactiveBlock.indexOf('prefix: |-'), proactiveBlock.indexOf('suffix: |-'))
const needed = (phrase) => check(`persona 里有「${phrase}」`, persona.includes(phrase), true)
needed('启动顺序')
needed('最新探索摘要')
needed('记着的事')
needed('今天的日历')
needed('通知摘要')
needed('决定要不要开口')
needed('保持沉默')
needed('不可 shell')
needed('不可写文件')
needed('不可屏幕控制')
needed('不可 App 控制')
needed('固定新开')
needed('不建虚拟屏')
needed('允许动手')
needed('全放开')
needed('lw_say')

// 2026-11-10 主人点出来的那一条: 主动场那份 persona 是 2026-11-05 写的, 比 lw_say 立起来早 ——
// 它当时教的是 lw_overlay op=burst 与 lw_sticker op=say. 那两条现在都是底层通道 (luwi 档第 16 条),
// 发言只走 lw_say, 所以这一段不许再教它们
check('persona 不再教底层通道 (lw_overlay op=burst / lw_sticker op=say)', [
  persona.includes('lw_overlay op=burst'),
  /lw_sticker op=say/u.test(persona),
  /op=burst/u.test(persona),
], [false, false, false])
// 2026-11-10 主人这一轮把口径说死了: 贴表情一律走 lw_say 的 sticker, lw_sticker 只留着 op=list
// 找素材, 它的 op=say 是宿主底层 —— 这三件事必须同时出现在 persona 里, 少一条就会退回去
check('persona 写死「表情只走 lw_say 的 sticker, lw_sticker 只 op=list」', [
  persona.includes('lw_say({ sticker'),
  persona.includes('op=list'),
  persona.includes('op=say'),
  persona.includes('底层'),
], [true, true, true, true])
check('persona 把 lw_speak / lw_overlay 标成底层通道', [
  persona.includes('lw_speak'),
  persona.includes('lw_overlay'),
  persona.includes('你不直接调'),
], [true, true, true])
check('persona 一次说几句走 lw_say 的 lines 数组 (同一个意群只调一次)', [
  persona.includes('lines 数组'),
  persona.includes('只调一次'),
  persona.includes('sticker'),
  persona.includes('speak: true'),
], [true, true, true, true])

// 2026-11-13 #43: 「到点醒一下」是从人设里"到点你自己醒过来"那句话照抄出来的 —— 人设本身先不提时刻,
// 哪几种开头不许写由开场正文逐字列 (见四·六)。语气那三个词是主人这一轮点名要的"柔和礼貌"
check('persona 不再把这一场说成"到点自己醒过来"', [
  persona.includes('到点'),
  persona.includes('醒过来'),
  persona.includes('柔和'),
  persona.includes('客气'),
  persona.includes('不交代来路'),
], [false, false, true, true, true])
check('persona 开头就说清这是"她自己想到他"的一场', [
  persona.includes('这场叫「主动对话」'),
  persona.includes('主人专门留给你的'),
  persona.includes('开口要像你自己想到他'),
], [true, true, true])

const rows = pluginRows(proactiveBlock)
check('预设里装了 persona / agent-instructions / 只读检索 / compaction', [
  rows.includes('persona'),
  rows.includes('agent-instructions'),
  rows.includes('tool-fs-search'),
  rows.includes('compaction'),
], [true, true, true, true])
// 2.8.2 T4 并页之后, 这两档共用一套工具面 (work 要这些), "talk 只提醒" 不再靠"少装几行"实现,
// 而是靠宿主那三张硬闸 (proactiveGate / proactiveScreenGate / proactiveActing) —— 所以这里钉的是
// "工具面给全了, 而闸仍在", 免得有人把限制改回"删插件"
check('并页后工具面给全 (work 要干活), 限制改由宿主硬闸承担', [
  ['tool-bash', 'tool-pwsh', 'tool-fs', 'tool-jobs', 'tool-web', 'delegation', 'planning']
    .filter((name) => rows.includes(name)).length,
  /function proactiveGate\(/u.test(host),
  /function proactiveScreenGate\(/u.test(host),
], [7, true, true])
check('package.json 指向同一份 patch', JSON.parse(await read('presets/agent/package.json'))
  .dsh.bundle.patch, './cordis.patch.yml')
check('README 写了四步启动顺序与"不建虚拟屏"', [
  (await read('presets/agent/README.md')).includes('最新探索摘要'),
  (await read('presets/agent/README.md')).includes('不建虚拟屏'),
], [true, true])

/* ── 六、落位 ─────────────────────────────────────────────────────────── */

check('pack-host 摆的 preset 表里只剩并页后那一份场预设 (2.8.2 T4)', [
  /const presets = \[[^\]]*'agent'/u.test(pack),
  /const presets = \[[^\]]*'proactive'/u.test(pack) || /const presets = \[[^\]]*'explore'/u.test(pack),
], [true, false])
check('Kotlin 那张 PRESET_ROWS 有场那一对 (老的两行只留在 LEGACY_ROWS)', [
  /ROW_AGENT = "preset-agent"/u.test(custom),
  /ROW_AGENT to "agent"/u.test(custom),
  /LEGACY_ROWS: List<String> = listOf\([^)]*ROW_PROACTIVE_LEGACY/u.test(custom),
], [true, true, true])
check('单测钉着这张表里的场那一行', /"preset-agent" to "agent"/u.test(customTest), true)
check('tools/README 列了这个判据', /check-proactive\.mjs/u.test(toolsReadme), true)

/* ── 七、主动对话复活 (2026-11-28, R10) ─────────────────────────────────── */

const routerTick = host.slice(host.indexOf('async function routerTick('), host.indexOf('/**\n * 一张全黑的图'))
const clock = host.slice(host.indexOf('function startProactiveClock('), host.indexOf('/** 读 `signals.jsonl`'))
const settings = await read('app/src/main/java/io/github/yuloong07star/luwi/ui/SettingsScreen.kt')
const panel = await read('app/src/main/java/io/github/yuloong07star/luwi/tool/SchedulePanel.kt')

check('节拍在宿主里: 25~55 分钟随机, 与 Kotlin 同一组数', [
  /const ROUTER_GAP_MIN_MS = 25 \* 60_000/u.test(host),
  /const ROUTER_GAP_MAX_MS = 55 \* 60_000/u.test(host),
  /const val MIN_GAP_MS = 25 \* 60_000L/u.test(await read('app/src/main/java/io/github/yuloong07star/luwi/tool/RouterTick.kt')),
], [true, true, true])
check('节拍器: 关着 60 s 再看, 到期才开口, 失败也接着排', [
  /state\?\.tick\?\.enabled !== true/u.test(clock),
  /schedule\(60_000\)/u.test(clock),
  /nextAt > now/u.test(clock),
  /await routerTick\(ctx\)/u.test(clock),
  /the judgement clock missed one beat/u.test(clock),
], [true, true, true, true, true])
check('nextAt 落盘, 过期只补一拍 (启动那一趟只调一次 beat)', [
  /nextAt: next, lastTickAt: Date.now\(\)/u.test(host),
  /void beat\(\)/u.test(clock),
  (clock.match(/await routerTick\(ctx\)/g) ?? []).length === 1,
], [true, true, true])
check('每日上限: 读 sim.json 的 dailyCap, 跨天归零, 到顶不开口', [
  /sim\?\.router\?\.dailyCap/u.test(host),
  /String\(raw\.day \?\? ''\) === day/u.test(host),
  /budget\.spoken >= cap/u.test(routerTick),
  /spoken: budgetBefore\.spoken \+ 1/u.test(host),
  /put\("dailyCap", plan\.router\.dailyCap\)/u.test(await read('app/src/main/java/io/github/yuloong07star/luwi/tool/SimSetting.kt')),
], [true, true, true, true, true])
check('一天一场: 当天那场还活着就接着说, 跨天才新开', [
  /proactiveRun\.day === today/u.test(host),
  /proactiveRun\.day = today/u.test(host),
  /day: proactiveRun\.day/u.test(host),
  // 2.8.3 P1: 复用保持这一场真正创建的时刻, 最近活动单独更新
  /last\.lastActivityAt = startedAt/u.test(host),
  /proactiveRun\.lastActivityAt = startedAt/u.test(host),
], [true, true, true, true, true])
check('面板只显示真读数: 没有 proactiveNext, 改读 nextAt / todaySpoken', [
  !/proactiveNext/u.test(panel),
  /routerNextAt/u.test(panel),
  /routerTodaySpoken/u.test(panel),
  /reading\.routerNextAt/u.test(settings),
  !/settings_proactive_next/u.test(await read('app/src/main/res/values-zh/strings.xml')),
], [true, true, true, true, true])

/* ── 八、talk 场来源标记与跨重启恢复 (2.8.3 P0) ─────────────────────────── */

check('isTalkRun: 只认 session 相同且 mode=talk 的 run (work 共用 agent 预设也不冒充)', [
  isTalkRun({ session: 's1', mode: MODE_TALK }, 's1'),
  isTalkRun({ session: 's1', mode: MODE_WORK }, 's1'),
  isTalkRun({ session: 's1', mode: MODE_TALK }, 's2'),
  isTalkRun(null, 's1'),
  isTalkRun({ session: 's1', mode: MODE_TALK }, ''),
], [true, false, false, false, false])
const oldTalk = normalizeRun({ day: '2026-12-20', session: 'old', mode: MODE_TALK, turns: 2 })
const oldWork = normalizeRun({ day: '2026-12-20', session: 'old-w', mode: MODE_WORK, turns: 1 })
check('run.json: talk 档记 source=proactive, work 档不冒充; 老账缺 source 时按 mode 补齐', [
  oldTalk.source,
  blankRun({ day: '2026-12-20', session: 'new' }).source,
  oldWork.source,
], [SOURCE_PROACTIVE, SOURCE_PROACTIVE, ''])

const talkStart = host.indexOf('const proactiveRun = {')
const talkEnd = host.indexOf('/**\n * 这一次调用是不是在主动场里', talkStart)
const talkSrc = talkStart >= 0 && talkEnd > talkStart ? host.slice(talkStart, talkEnd) : ''
if (talkSrc === '') {
  check('talk 场判定源码段抽得到', false, 'proactiveRun / isTalkSession 锚点失配')
} else {
  const buildTalk = (disk) => new Function(
    'MODE_TALK', 'MODE_WORK', 'SOURCE_PROACTIVE', 'isTalkRun', 'runStateLoad',
    'readRouterJson', 'proactiveStatePath',
    `${talkSrc}\nreturn { proactiveRun, proactiveTalkSessions, rememberTalkSession,`
      + ' talkSessionKnown, isTalkSession,'
      + ' setCurrentRun: (m, s) => { currentRunMode = m; currentRunSession = s },'
      + ' getCurrentRun: () => ({ mode: currentRunMode, session: currentRunSession }) }',
  )(
    MODE_TALK, MODE_WORK, SOURCE_PROACTIVE, isTalkRun,
    async () => disk.run ?? null,
    async () => disk.proactive ?? null,
    () => 'proactive.json',
  )

  const d1 = { run: { session: 'talk-persisted', mode: MODE_TALK, source: SOURCE_PROACTIVE }, proactive: null }
  const r1 = buildTalk(d1)
  check('重启后: run.json 的 session+mode=talk 令 talk 场仍按沉默处理', [
    await r1.isTalkSession('talk-persisted'),
    r1.proactiveTalkSessions.has('talk-persisted'),
  ], [true, true])

  const d2 = { run: { session: 'work-persisted', mode: MODE_WORK, source: '' }, proactive: null }
  const r2 = buildTalk(d2)
  check('work 场即使共用 agent 预设也不按 talk 沉默', await r2.isTalkSession('work-persisted'), false)

  const d3 = {
    run: { session: 'work-now', mode: MODE_WORK },
    proactive: {
      run: { session: 'talk-run-old' },
      talkSessions: ['talk-listed'],
      recent: [{ session: 'talk-recent' }],
    },
  }
  const r3 = buildTalk(d3)
  check('proactive.json 的 run / talkSessions / recent 都可恢复 talk 判定, 不误伤 work', [
    await r3.isTalkSession('talk-run-old'),
    await r3.isTalkSession('talk-listed'),
    await r3.isTalkSession('talk-recent'),
    await r3.isTalkSession('work-now'),
  ], [true, true, true, false])
  check('proactiveRun 带 mode=talk / source=proactive', [r3.proactiveRun.mode, r3.proactiveRun.source],
    [MODE_TALK, SOURCE_PROACTIVE])
}

const restoreSrc = host.slice(
  host.indexOf('async function proactiveStateRestore()'),
  host.indexOf('/** 主动对话那条工作区的读数'),
)
check('proactiveStateRestore 先接回 talkSessions/recent 再判 run; 写盘保留 talkSessions', [
  restoreSrc.indexOf('const talkList = Array.isArray(record?.talkSessions)') >= 0
    && restoreSrc.indexOf('const talkList = Array.isArray(record?.talkSessions)')
      < restoreSrc.indexOf("if (run === null || typeof run !== 'object') return false"),
  /proactiveRun\.mode = MODE_TALK/.test(restoreSrc),
  /proactiveRun\.source = SOURCE_PROACTIVE/.test(restoreSrc),
  /talkSessions: \[\.\.\.proactiveTalkSessions\]/.test(host),
  /source: proactiveRun\.source/.test(host),
], [true, true, true, true, true])
check('自动朗读也在 talk 场无 lw_say 时保持沉默 (不朗读 / 不推球)',
  /const deliverReply = async \(session, text\) => \{[\s\S]{0,220}?if \(await isTalkSession\(session\.id\)\) return/.test(host), true)

/* ── 收尾 ─────────────────────────────────────────────────────────────── */

// 自取自清: 临时 home 在 `.lwtmp` 下, 跑完删掉
await rm(home, { recursive: true, force: true })
console.log('')
console.log(`${checks - failures} / ${checks} 条通过${failures === 0 ? '' : ` (${failures} 条红)`}`)
process.exit(failures === 0 ? 0 : 1)
