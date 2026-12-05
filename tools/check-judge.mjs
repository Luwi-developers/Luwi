/**
 * 判断层三层过滤（2.8.2 T1）的判据表: 廉价规则 → 三笔账 → 闸门
 *
 * 十四节对应方案里那十四条硬要求: 第一层不许做 IO / 三笔账是乘法 / 随机只在灰色带 /
 * 不可逆不进闸门 / 旧口径一个字都不动 (`check-router` 的 143 条就是那条线)
 *
 * 跑法: `node tools/check-judge.mjs`
 * 退出码: 0 = 十四节全过; 1 = 有 FAIL (每条都印出 got / want)
 */

import { readFile } from 'node:fs/promises'
import { hostSource } from './lib/tool-blocks.mjs'

const root = new URL('../', import.meta.url)
const host = await readFile(new URL('host-plugin/index.mjs', root), 'utf8')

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

/* ── 抽纯函数那一段 (与 check-router 同一刀) ────────────────────────────── */

const at = host.indexOf('const ROUTER_DEFAULTS')
const end = host.indexOf('function ballReplyPolicy', at)
if (at < 0 || end < 0) {
  console.error('FAIL the router block is not in host-plugin/index.mjs any more')
  process.exit(1)
}
const {
  judgeRouter, judgeRouterV2, judgeFirstLayer, scoreOf, cohortOf, gateOf, routerContractV2,
  ROUTER_GATE, IRREVERSIBLE_KINDS, ROUTER_DEFAULTS, routerCostOf, routerChatChance,
  ROUTER_COST_MAX,
} = new Function(
  `${host.slice(at, end)}\nreturn { judgeRouter, judgeRouterV2, judgeFirstLayer, scoreOf, cohortOf,`
    + ' gateOf, routerContractV2, ROUTER_GATE, IRREVERSIBLE_KINDS, ROUTER_DEFAULTS, routerCostOf,'
    + ' routerChatChance, ROUTER_COST_MAX }',
)()

const NOW = new Date(2026, 10, 7, 21, 40, 0).getTime()
const HOUR = 60 * 60 * 1000
const GAME = 'com.tencent.tmgp.sgame'

function base(over = {}) {
  return {
    now: NOW,
    quiet: { enabled: false, from: '23:00', to: '07:00' },
    lastSpokenAt: NOW - 5 * HOUR,
    usage: { today: [], foreground: null },
    wishes: [],
    signals: [],
    checks: [],
    checksSaid: {},
    random: () => 0.99,
    ...over,
  }
}

const restBase = (over = {}) => base({
  usage: { today: [{ pkg: GAME, label: '王者荣耀', ms: 130 * 60 * 1000 }] },
  ...over,
})

/* ── 一、三层顺序 ──────────────────────────────────────────────────────── */

const order = ['const ROUTER_GATE', 'function judgeFirstLayer', 'function scoreOf(',
  'function cohortOf', 'function gateOf', 'function routerContractV2'].map((one) => host.indexOf(one))
check('三层与契约都在, 且顺序是 常数 → 一层 → 二三层 → 契约', order.every((one) => one > 0)
  && order.every((one, index) => index === 0 || order[index - 1] < one), true)

const coreAt = host.indexOf('function judgeCore(input)')
const coreEnd = host.indexOf('function judgeRouter(input)')
const core = host.slice(coreAt, coreEnd)
check('judgeCore 第一句就交给第一层', core.includes('judgeFirstLayer(input)'), true)
// 2026-12-06 T7: 工具定义搬进 lw/*.mjs, 那句 "quiet hours)" 现在住在工具描述里,
// 所以总数要看合并后的源码; judgeCore 的切片仍只看 index.mjs (判据代码没搬)
const hostAll = await hostSource()
check('第一层的闸不再留在 judgeCore 里 (安静时段的解释只出现一次)',
  [core.includes('quiet hours'), hostAll.split('quiet hours').length - 1], [false, 2])

/* ── 二、第一层无 IO、无随机、无模型 ───────────────────────────────────── */

const layerAt = host.indexOf('function judgeFirstLayer')
const layerEnd = host.indexOf('const ROUTER_KIND_VALUE', layerAt)
const layer = host.slice(layerAt, layerEnd)
check('第一层不许 await / 读文件 / 发请求 / 叫模型 / 掷骰子', [
  /\bawait\b/.test(layer), /readFile|readRouterJson/.test(layer), /\bfetch\s*\(/.test(layer),
  /\bmodel\s*\(|callModel/.test(layer), /Math\.random|\.random\s*\(/.test(layer),
], [false, false, false, false, false])

/* ── 三、第一层四道闸 (说法与 2.8.1 逐字一致) ─────────────────────────── */

check('四道硬闸的四种说法都在第一层', ['quiet hours', 'he is still talking', 'spoke ', 'a call is running']
  .every((one) => layer.includes(one)), true)
check('安静时段里不开口', judgeRouter(base({ quiet: { enabled: true, from: '23:00', to: '07:00' },
  now: new Date(2026, 10, 7, 23, 30, 0).getTime() })).why, 'quiet hours (23:00-07:00)')
check('他还在说话时不插嘴', judgeRouter(base({ rules: { preSleepWaitMs: 5 * 60 * 1000 },
  lastUserAt: NOW - 60 * 1000 })).why, 'he is still talking')
check('通话中不开口', judgeRouter(base({
  signals: [{ at: NOW - 60 * 1000, kind: 'call', state: 'start' }] })).why, 'a call is running')

/* ── 四、三笔账 (scoreOf 的真值表) ─────────────────────────────────────── */

check('三笔账: 静默 0 小时时系数 0.5, 成本 0 时系数 1',
  scoreOf({ value: 5, cost: 0, silenceHours: 0 }),
  { value: 5, cost: 0, silence: 0, silenceFactor: 0.5, costFactor: 1, net: 2.5 })
check('三笔账: 成本 3 (顶档) 把系数压到 0.5',
  scoreOf({ value: 5, cost: 3, silenceHours: 12 }),
  { value: 5, cost: 3, silence: 12, silenceFactor: 1, costFactor: 0.5, net: 2.5 })
check('三笔账: 静默封顶 12 小时 (再久也不涨)', scoreOf({ value: 4, cost: 0, silenceHours: 40 }).silence, 12)

/* ── 五、乘法不是加法 ─────────────────────────────────────────────────── */

check('静默从 0 到封顶, 净收益正好翻一倍 (乘法)',
  [scoreOf({ value: 5, cost: 0, silenceHours: 0 }).net, scoreOf({ value: 5, cost: 0, silenceHours: 12 }).net],
  [2.5, 5])
check('成本 1 只削掉六分之一 (1 - 1/6), 不是减一分',
  scoreOf({ value: 5, cost: 1, silenceHours: 12 }).net, 4.1667)
const scoreSrc = host.slice(host.indexOf('function scoreOf(('), host.indexOf('function round4'))
check('净收益里没有加减法相抵的写法', [/\bvalue\s*-\s*cost/.test(scoreSrc), /\bvalue\s*\+\s*cost/.test(scoreSrc)],
  [false, false])
check('成本顶到 3 也压不到 0 (乘法只让它变薄)', scoreOf({ value: 4, cost: 3, silenceHours: 12 }).net, 2)

/* ── 六、灰色带的分档 ─────────────────────────────────────────────────── */

check('阈值上下 15% 是灰的', [cohortOf(3), cohortOf(2.19), cohortOf(2.1), cohortOf(1.6), cohortOf(0)],
  ['clear', 'clear', 'grey', 'drop', 'drop'])
check('阈值带错值时一律当灰 (宁可多算一次)',
  [cohortOf(3, Number.NaN), cohortOf(Number.NaN)], ['grey', 'grey'])

/* ── 七、随机只在灰色带里发生 ─────────────────────────────────────────── */

let rolls = 0
const spy = () => { rolls += 1; return 0.1 }
check('clear 不掷骰子', [gateOf({ net: 3, kind: 'rest', random: spy }).roll, rolls], [null, 0])
check('drop 不掷骰子', [gateOf({ net: 0.5, kind: 'rest', random: spy }).roll, rolls], [null, 0])
const greyRolls = { count: 0 }
const passes = Array.from({ length: 200 }, (_, index) => gateOf({
  net: ROUTER_GATE.threshold,
  kind: 'wish',
  random: () => { greyRolls.count += 1; return index % 2 === 0 ? 0.1 : 0.9 },
}).pass)
check('灰色带里放行率 = system1Prob (200 次折半放行)', [passes.filter(Boolean).length, greyRolls.count],
  [100, 200])

/* ── 八、闸门只会减不会加 ─────────────────────────────────────────────── */

const checkTime = { id: 'c2', what: '出门前问一句', when: { kind: 'time' }, at: '07:40', enabled: true }
const fixtures = [
  restBase(),
  base({ wishes: [{ id: 'cet4', what: '考四级', due: '2026-12-14', said: [] }] }),
  base({ checks: [checkTime] }),
  base({ checks: [checkTime], random: () => 0.1 }),
]
const pairs = fixtures.map((one) => [
  judgeRouter(one).say,
  judgeRouterV2({ ...one, contract: 'v2' }).say,
])
check('v2 说"开口"的地方 v1 一定也说了 (闸门只会减不会加)',
  pairs.every(([v1, v2]) => !v2 || v1), true)
check('灰色带那几拍 v2 会把旧口径放行的压下来 (至少一处)', pairs.some(([v1, v2]) => v1 && !v2), true)

/* ── 九、不可逆不进闸门 ───────────────────────────────────────────────── */

check('不可逆的名单', IRREVERSIBLE_KINDS, ['send', 'spend', 'call', 'delete'])
check('灰色带里不可逆的一律等 clear, 不掷骰子',
  (() => {
    const one = gateOf({ net: ROUTER_GATE.threshold, kind: 'send', random: () => 0 })
    return [one.pass, one.roll, one.why]
  })(),
  [false, null, 'irreversible, waits for a clear score'])
check('gateOf 真的读了那份名单', host.slice(host.indexOf('function gateOf'), host.indexOf('function routerContractV2'))
  .includes('IRREVERSIBLE_KINDS.includes'), true)

/* ── 十、输出契约 ─────────────────────────────────────────────────────── */

check('v1 一个字段都不多 (旧口径逐字)', Object.keys(judgeRouter(restBase())).sort(),
  ['brief', 'kind', 'say', 'tier', 'to', 'why'])
const v2 = judgeRouterV2({ ...restBase(), contract: 'v2' })
check('v2 带 act / score / gate', [v2.act, Object.keys(v2.score), Object.keys(v2.gate)],
  ['say', ['value', 'cost', 'silence', 'silenceFactor', 'costFactor', 'net'],
    ['band', 'motive', 'threshold', 'system1Prob', 'roll', 'pass', 'why']])

/* ── 十一、act 的三档 ─────────────────────────────────────────────────── */

check('只说一句时 act = say', v2.act, 'say')
check('检测项也在这一场里时 act = both',
  judgeRouterV2({ ...base({ checks: [checkTime], random: () => 0.1 }), contract: 'v2' }).act, 'both')
check('不开口时 act = none', judgeRouterV2({
  ...base({ lastSpokenAt: NOW - 12 * 60 * 1000 }), contract: 'v2',
}).act, 'none')

/* ── 十二、mood 只挪阈值, 不动概率 ────────────────────────────────────── */

check('mood 好阈值降 / 心情差阈值升 / 概率不动', [
  gateOf({ net: 1, mood: 1 }).threshold, gateOf({ net: 1, mood: 1 }).system1Prob,
  gateOf({ net: 1, mood: -1 }).threshold, gateOf({ net: 1, mood: -1 }).system1Prob,
], [1.71, 0.5, 2.09, 0.5])

/* ── 十三、legacy 开关 ────────────────────────────────────────────────── */

check('rules.legacy 时连 v2 的会计都不算 (逐字回到旧口径)',
  JSON.stringify(judgeRouterV2({ ...restBase(), contract: 'v2', rules: { legacy: true } })),
  JSON.stringify(judgeRouter(restBase())))

/* ── 十四、冷却可配 ───────────────────────────────────────────────────── */

check('30 分钟档: 29 分不放行 / 31 分放行', [
  judgeRouter(restBase({ lastSpokenAt: NOW - 29 * 60 * 1000 })).why,
  judgeRouter(restBase({ lastSpokenAt: NOW - 31 * 60 * 1000 })).say,
], ['spoke 29 min ago', true])
check('10 分钟档 (设置页下限): 9 分不放行 / 11 分放行', [
  judgeRouter(restBase({ lastSpokenAt: NOW - 9 * 60 * 1000, rules: { cooldownMs: 10 * 60 * 1000 } })).why,
  judgeRouter(restBase({ lastSpokenAt: NOW - 11 * 60 * 1000, rules: { cooldownMs: 10 * 60 * 1000 } })).say,
], ['spoke 9 min ago', true])
check('判断层没有自己的 30 分钟 (只认 rules.cooldownMs)',
  [layer.includes('Math.max(Number(rules.cooldownMs), backoff)'), /cooldown\s*=\s*30\b/.test(layer)],
  [true, false])

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures > 0) process.exit(1)
