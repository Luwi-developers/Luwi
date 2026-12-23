/**
 * 2.8.3 P0 主动对话门户修复的判据表
 *
 * 覆盖三块:
 * ① talk 场沉默语义: 无 lw_say 不补后台正文; 开口记账等 lw_say 写盘后确认
 * ② 不再预写固定开场行; 同日复用保持 startedAt, 新增 lastActivityAt 并附带已说过的话
 * ③ rest 提醒按使用事件 (日期 + tier + 应用 + 使用时段) 去重, 用户回应后重新计时
 * ④ 门户渲染侧不展示 talk 场 / 主动场 echo 的 origin:'backend' / 'internal' 行
 *
 * 跑法: node tools/check-portal-283.mjs
 */

import { readFile } from 'node:fs/promises'

const root = new URL('../', import.meta.url)
const host = await readFile(new URL('host-plugin/index.mjs', root), 'utf8')
const media = await readFile(new URL('host-plugin/lw/media.mjs', root), 'utf8')
const client = await readFile(new URL('presets/luwi-portal/lib/client.js', root), 'utf8')
const bridge = await readFile(new URL('app/src/main/java/io/github/yuloong07star/luwi/ui/PortalBridge.kt', root), 'utf8')

let failures = 0
let checks = 0
function check(name, got, want) {
  checks += 1
  const same = JSON.stringify(got) === JSON.stringify(want)
  if (!same) failures += 1
  console.log(`${same ? 'ok  ' : 'FAIL'} ${name}`
    + (same ? '' : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`))
}

/* ── 一、判断层 rest 事件去重 (抽源码真跑) ─────────────────────────────── */

const at = host.indexOf('const ROUTER_DEFAULTS')
const end = host.indexOf('function ballReplyPolicy', at)
if (at < 0 || end < 0) {
  console.error('FAIL the router block is not in host-plugin/index.mjs any more')
  process.exit(1)
}
const { judgeRouter, judgeRouterV2 } = new Function(
  `${host.slice(at, end)}\nreturn { judgeRouter, judgeRouterV2 }`,
)()

const NOW = new Date(2026, 11, 20, 21, 40, 0).getTime()
const MIN = 60 * 1000
const HOUR = 60 * MIN
const SOCIAL = 'com.ss.android.ugc.aweme'
const row = { pkg: SOCIAL, label: '抖音', ms: 300 * MIN, social: true }
const base = (over = {}) => ({
  now: NOW,
  contract: 'v2',
  quiet: { enabled: false, from: '23:00', to: '07:00' },
  lastSpokenAt: NOW - 5 * HOUR,
  lastUserAt: 0,
  usage: { today: [row], foreground: { pkg: SOCIAL, since: NOW - 6 * MIN } },
  wishes: [],
  signals: [],
  checks: [],
  checksSaid: {},
  random: () => 0.99,
  rules: { appMinutes: 5 },
  ...over,
})

const once = judgeRouterV2(base())
check('持续使用超过 appMinutes -> 出 rest 候选并带事件键', (() => {
  const ev = once.restEvent || {}
  return [once.say, once.kind, ev.pkg, ev.tier, ev.key.includes('|' + SOCIAL + '|')]
})(), [true, 'rest', SOCIAL, 'social', true])

const guard = { key: once.restEvent.key, at: NOW - MIN }
check('同一使用事件已提醒过 (同 since, 用户未回应) -> 不再生成 rest 候选',
  judgeRouterV2(base({ restGuard: guard })).kind, undefined)

check('离开应用一段时间后再回来 (新使用时段 since 变新, 时长未到线) -> 不提醒',
  judgeRouterV2(base({
    usage: { today: [row], foreground: { pkg: SOCIAL, since: NOW - 2 * MIN } },
    restGuard: guard,
  })).kind, undefined)

check('回来后新的使用时段再次用满 -> 允许重新提醒', (() => {
  const next = judgeRouterV2(base({
    usage: { today: [row], foreground: { pkg: SOCIAL, since: NOW - 6 * MIN - 1 } },
    restGuard: guard,
  }))
  return [next.kind, next.restEvent.key !== guard.key]
})(), ['rest', true])

check('用户回应后从回应时刻重新计时 (刚回应 1 分钟) -> 暂时不提醒',
  judgeRouterV2(base({
    lastUserAt: NOW - MIN,
    restGuard: guard,
  })).kind, undefined)

check('用户回应后重新计时满线 (回应后 6 分钟) -> 允许再次提醒',
  judgeRouterV2(base({
    usage: { today: [row], foreground: { pkg: SOCIAL, since: NOW - 20 * MIN } },
    lastUserAt: NOW - 6 * MIN,
    restGuard: guard,
  })).kind, 'rest')

check('真实 usage.json 的 foreground=null (息屏) 时, 当天累计再久也不生成 rest 候选',
  judgeRouterV2(base({ usage: { today: [row], foreground: null } })).kind, undefined)

check('老版应用没有 foreground 这一格 -> 仍按今天累计口径并带事件键', (() => {
  const old = judgeRouterV2(base({ usage: { today: [row] } }))
  return [old.kind, Boolean(old.restEvent && old.restEvent.key.includes('|today'))]
})(), ['rest', true])

check('v1 旧口径字段不多不少 (restEvent 只进 v2)', Object.keys(judgeRouter(base({ contract: undefined }))).sort(),
  ['brief', 'kind', 'restEvent', 'say', 'tier', 'to', 'why'].filter((k) => k !== 'restEvent'))

/* ── 二、host 沉默语义 / 开口记账 / 不预写开场行 ───────────────────────── */

const startProactiveAt = host.indexOf('async function startProactive(ctx, options = {})')
const startProactiveEnd = host.indexOf('/* ── 探索', startProactiveAt)
const startProactiveSrc = startProactiveAt >= 0 ? host.slice(startProactiveAt, startProactiveEnd) : ''
check('startProactive 不再预写固定开场行 / topicSource',
  [host.includes('writeOpenLine'), startProactiveSrc.includes('openLine'), startProactiveSrc.includes('topicSource')],
  [false, false, false])

const reuseAt = startProactiveSrc.indexOf('if (proactiveRun.session !== null && proactiveRun.day === today)')
const reuseSrc = reuseAt >= 0 ? startProactiveSrc.slice(reuseAt, startProactiveSrc.indexOf('// 策略分布那本账', reuseAt)) : ''
check('同日复用保持 startedAt 不变, 只更新 lastActivityAt', [
  reuseSrc.includes('proactiveRun.startedAt = startedAt'),
  reuseSrc.includes('proactiveRun.lastActivityAt = startedAt'),
], [false, true])
check('复用前把本场已说过的话交给模型作上下文', reuseSrc.includes('await proactiveSaidContext(sessionId)'), true)

check('talk 场 turn/end 没 lw_say 一律按沉默处理, 不补后台正文', [
  host.includes('await isTalkSession(sessionId)'),
  host.includes('action=silent source=talk'),
  host.includes('await routerDiscardPending(sessionId'),
], [true, true, true])
check('lw_say 写盘后才确认开口记账 (media -> replyConfirmSaid -> routerConfirmSaid)',
  media.includes('await replyConfirmSaid(session, texts.join'),
  true)
check('replyConfirmSaid 才会调 routerMarkSaid (turn/end 不提前记开口)', (() => {
  const syncStart = host.indexOf('function startReplySync(ctx)')
  const syncEnd = host.indexOf('function replySayContext(', syncStart)
  const syncBody = syncStart >= 0 ? host.slice(syncStart, syncEnd) : ''
  const tickStart = host.indexOf('async function routerTick(ctx)')
  const tickEnd = host.indexOf('/**\n * 一张全黑的图', tickStart)
  const tickBody = tickStart >= 0 ? host.slice(tickStart, tickEnd) : ''
  return [
    (tickBody.match(/routerMarkSaid\(/g) || []).length,
    tickBody.includes('pendingRouterSaid = {'),
    /routerConfirmSaid\(id\)[\s\S]*?await routerMarkSaid\(pending\.decision/.test(host),
    syncBody.includes('void routerConfirmSaid(sessionId)'),
  ]
})(), [0, true, true, true])

check('静默轮次不 bumpTurns / appendRecent (startProactive 里没有)',
  [startProactiveSrc.includes('bumpTurns('), startProactiveSrc.includes('appendRecent(')], [false, false])
check('run.json 的 turns / recent 只在 lw_say 确认后串行更新',
  /let talkBookingQueue = Promise\.resolve\(\)/.test(host)
    && /if \(await isTalkSession\(id\)\)[\s\S]{0,800}?await queueTalkBooking\(async \(\) => \{[\s\S]{0,500}?if \(!isTalkRun\(run, id\)\) return[\s\S]{0,500}?\{ \.\.\.run, mode: MODE_TALK, source: SOURCE_PROACTIVE \}[\s\S]{0,200}?bumpTurns\(next\)/.test(host), true)
check('talk 场 session 列表跨宿主重启持久化',
  host.includes('talkSessions: [...proactiveTalkSessions]') && host.includes('record?.talkSessions'), true)
check('rest 事件键写进 restGuard',
  host.includes('restGuard: {') && host.includes('readRouterInputs') && host.includes('restGuard: state?.restGuard'), true)
check('PortalBridge 透传 lastActivityAt',
  bridge.includes('put("lastActivityAt", run?.optLong("lastActivityAt", 0L) ?: 0L)'), true)
check('PortalBridge 透传 talkSessions 给门户做展示防御',
  bridge.includes('optJSONArray("talkSessions")') && bridge.includes('put("talkSessions", JSONArray().apply {'), true)

/* ── 三、门户渲染防御 ───────────────────────────────────────────────────── */

function takeFunction(name) {
  const sig = 'function ' + name + '('
  const start = client.indexOf(sig)
  if (start < 0) return ''
  let depth = 0
  let seen = false
  for (let i = start; i < client.length; i += 1) {
    const ch = client[i]
    if (ch === '{') { depth += 1; seen = true } else if (ch === '}') {
      depth -= 1
      if (seen && depth === 0) return client.slice(start, i + 1)
    }
  }
  return ''
}

const itemSrc = takeFunction('outItemOf')
const echoSrc = takeFunction('echoItemOf')
check('echoItemOf / outItemOf 抽得到', itemSrc.length > 0 && echoSrc.length > 0, true)
if (itemSrc.length > 0 && echoSrc.length > 0) {
  const outItemOf = new Function(`${itemSrc}\nreturn outItemOf`)()
  const echoItemOf = new Function('outItemOf', 'ECHO_SEQ_BASE', `${echoSrc}\nreturn echoItemOf`)(outItemOf, 1000000)
  check('主动场 echo 不展示 origin:backend 的补行', echoItemOf('s1', { seq: 1, at: 1, kind: 'text', text: 'x', origin: 'backend' }), null)
  check('主动场 echo 不展示 origin:internal 的开场行', echoItemOf('s1', { seq: 2, at: 2, kind: 'text', text: 'x', origin: 'internal' }), null)
  check('主动场 echo 正常显示 lw_say 的行', (() => {
    const one = echoItemOf('s1', { seq: 3, at: 3, kind: 'text', text: '早', origin: 'say' })
    return Boolean(one && one.text === '早' && one.echo === true)
  })(), true)
}

const internalSrc = takeFunction('isInternalOutLine')
check('isInternalOutLine 只认 backend / internal', (() => {
  const fn = new Function(`${internalSrc}\nreturn isInternalOutLine`)()
  return [fn({ origin: 'backend' }), fn({ origin: 'internal' }), fn({ origin: 'say' }), fn({})]
})(), [true, true, false, false])

check('门户记录 talk 场并过滤其后台补行', [
  client.includes('var talkSessions = {}'),
  client.includes('rememberTalkSessions(status && status.proactive)'),
  /if \(talkNow && isInternalOutLine\(rawLines\[i\]\)\) continue/.test(client),
  /if \(talkTail && isInternalOutLine\(one\)\) continue/.test(client),
  /if \(peerRows\.length > 0 && !isTalkSession\(sessionId\)\)/.test(client),
], [true, true, true, true, true])

/* ── 四、同日复用: startedAt 不变, lastActivityAt 代它判新旧 ─────────────── */

const proactiveNewSrc = takeFunction('proactiveNew')
check('proactiveNew 认 lastActivityAt 变化 (同日复用不刷新 startedAt 也能接上)', (() => {
  if (proactiveNewSrc === '') return 'missing'
  const proactiveNew = new Function(`${proactiveNewSrc}\nreturn proactiveNew`)()
  return [
    proactiveNew({ session: 's1', startedAt: 2000 }, 1000),
    proactiveNew({ session: 's1', startedAt: 2000, lastActivityAt: 3000 }, 2000),
    proactiveNew({ session: 's1', startedAt: 2000, lastActivityAt: 3000 }, 3000),
    proactiveNew({ session: 's1', startedAt: 2000 }, 2000),
  ]
})(), [true, true, false, false])

check('host 同日复用: startedAt 不刷新, lastActivityAt / startedAt 分字段落盘', [
  host.includes('proactiveRun.lastActivityAt = startedAt'),
  host.includes('last.lastActivityAt = startedAt'),
  host.includes('rememberRecent(sessionId, proactiveRun.startedAt)'),
  !reuseSrc.includes('proactiveRun.startedAt = startedAt'),
], [true, true, true, true])

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures > 0) process.exit(1)
