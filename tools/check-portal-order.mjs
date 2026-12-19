/**
 * 门户那套「按轮排」的判据 (2026-11-10)
 *
 * `nodesOf` 把两路流 (dsh 的 user 节点 / 她的话那份 jsonl) 收成 `users` / `rows` / `extras` 三份,
 * 再交给 `orderTimeline` 排。这个函数是纯的, 但从源码里**原样截出来真跑** (与
 * `check-portal-sections.mjs` 同一个做法): 抄一份就成了第二份实现, 源码改了测试还绿, 那比没有测试更糟
 *
 * 钉的是这四件 (2026-11-10 主人: "当前的排序乱了, 查一下根因, 彻底修复"):
 *
 * 1. 轮内: user -> 她的行 (按 seq) -> turn-error -> 兜底
 * 2. 轮边界: 她的行按 `at` 归轮, 同一毫秒算上一轮 (宿主的 turn end 补句贴在轮尾)
 * 3. 缺时间: user 缺时间沉到最后 (不能排到她上一句回复上面), 她的行缺时间排最后
 * 4. 确定: 同毫秒 / 同 seq 也有确定顺序, 不再靠插入顺序
 *
 * usage: node tools/check-portal-order.mjs
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const source = readFileSync(new URL('presets/luwi-portal/lib/client.js', `file://${root}/`), 'utf8')

const failures = []
const notes = []

/**
 * 从源码里截一个具名函数的整段文本 (按大括号配对)
 * @param name - 函数名
 * @returns 从 `function name(` 到配对的 `}` 那一整段
 */
function sliceFunction(name) {
  const start = source.indexOf(`function ${name}(`)
  if (start < 0) throw new Error(`client.js: missing function ${name}`)
  let depth = 0
  let index = source.indexOf('{', start)
  for (; index < source.length; index += 1) {
    const char = source[index]
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return source.slice(start, index + 1)
    }
  }
  throw new Error(`client.js: unbalanced braces after ${name}`)
}

const orderSource = sliceFunction('orderTimeline')
// eslint-disable-next-line no-new-func -- 这一份就是"跑源码里那个函数", 不是模板
const orderTimeline = new Function(`${orderSource}\nreturn orderTimeline`)()

/**
 * 造一条流里的一项 (只带这个函数会读的字段)
 * @param label - 断言里用的短名
 * @param who - user / assistant / error
 * @param time - 那一项的时间 (0 表示读不到)
 * @param seq - 顺序号 (她的行是 jsonl 的 seq, user 是 dsh 的 seq)
 * @param extra - 另外几笔 (fallback / pinnedTo)
 * @returns 那一项
 */
function item(label, who, time, seq, extra) {
  return { label, who, time, seq, ...(extra ?? {}) }
}

/**
 * 跑一条用例并比对顺序
 * @param name - 用例名
 * @param users - user 节点 (按节点顺序)
 * @param rows - 她的行 (按 seq)
 * @param extras - 兜底 / turn-error
 * @param expected - 期望的 label 序列
 */
function check(name, users, rows, extras, expected) {
  const got = orderTimeline(users, rows, extras).map(one => one.label)
  if (got.join(',') === expected.join(',')) {
    notes.push(`ok   ${name}: ${got.join(' -> ')}`)
  } else {
    failures.push(`${name}: expected ${expected.join(' -> ')}, got ${got.join(' -> ')}`)
  }
}

// ── 一、轮内与轮边界 ─────────────────────────────────────────────────────────

check(
  '基本: user 之后是她的行, 按 seq',
  [item('u1', 'user', 1000, 8)],
  [item('r1', 'assistant', 1001, 1), item('r2', 'assistant', 1002, 2)],
  [],
  ['u1', 'r1', 'r2'],
)

check(
  '跨轮: 第二轮的行排在自己的 user 之后',
  [item('u1', 'user', 1000, 8), item('u2', 'user', 2000, 20)],
  [item('r1', 'assistant', 1500, 1), item('r2', 'assistant', 2100, 2)],
  [],
  ['u1', 'r1', 'u2', 'r2'],
)

check(
  '轮尾补句 (at 落在两轮之间) 留在上一轮',
  [item('u1', 'user', 1000, 8), item('u2', 'user', 3000, 20)],
  [item('r1', 'assistant', 1001, 1), item('r2', 'assistant', 2999, 2)],
  [],
  ['u1', 'r1', 'r2', 'u2'],
)

check(
  '她的行按 seq, 不看 at (同一轮里 at 回卷也不翻)',
  [item('u1', 'user', 1000, 8)],
  [item('r1', 'assistant', 2001, 1), item('r2', 'assistant', 2000, 2)],
  [],
  ['u1', 'r1', 'r2'],
)

check(
  '第一轮那一刻的行归第一轮 (不沉到前奏)',
  [item('u1', 'user', 1000, 8), item('u2', 'user', 3000, 20)],
  [item('r1', 'assistant', 1000, 1)],
  [],
  ['u1', 'r1', 'u2'],
)

check(
  '正好落在下一轮那一刻的行算上一轮 (轮尾补句贴边)',
  [item('u1', 'user', 1000, 8), item('u2', 'user', 2000, 20)],
  [item('r1', 'assistant', 2000, 1)],
  [],
  ['u1', 'r1', 'u2'],
)

// ── 二、缺时间 (2026-11-09 那条没修干净的) ────────────────────────────────────

check(
  'user 缺时间: 沉到最后, 不能排到她上一句回复上面',
  [item('u1', 'user', 1000, 8), item('u2', 'user', 0, 20)],
  [item('r1', 'assistant', 1001, 1)],
  [],
  ['u1', 'r1', 'u2'],
)

check(
  '她的行缺时间: 归最后一轮, 排到已知行后面 (按 seq)',
  [item('u1', 'user', 1000, 8)],
  [item('r1', 'assistant', 0, 3), item('r2', 'assistant', 0, 2)],
  [],
  ['u1', 'r2', 'r1'],
)

// ── 三、时钟回卷 / 没有 user ─────────────────────────────────────────────────

check(
  '时钟回卷: user 相对顺序不翻, 早于第一轮的行走前奏桶',
  [item('u1', 'user', 2000, 8), item('u2', 'user', 1000, 20)],
  [item('r1', 'assistant', 1500, 1)],
  [],
  ['r1', 'u1', 'u2'],
)

check(
  '主动场 (没有 user): 她的行按 seq',
  [],
  [item('r1', 'assistant', 1001, 1), item('r2', 'assistant', 1002, 2)],
  [],
  ['r1', 'r2'],
)

// ── 四、兜底行钉在自己那一轮 (2026-11-10 不再改嫁) ───────────────────────────

check(
  '兜底行钉在它自己那一轮, 新消息进来不跟着走',
  [item('u1', 'user', 1000, 8), item('u2', 'user', 2000, 20)],
  [],
  [item('f1', 'assistant', 1000, 0, { fallback: true, pinnedTo: 0 })],
  ['u1', 'f1', 'u2'],
)

check(
  'turn-error 排在它的行后面',
  [item('u1', 'user', 1000, 8)],
  [item('r1', 'assistant', 1001, 1)],
  [item('e1', 'error', 1002, 15)],
  ['u1', 'r1', 'e1'],
)

// ── 五、源码结构 (这几条是"根因已经拆掉"的事实) ─────────────────────────────

if (!source.includes('sortAt') && !source.includes('sortFloor')) {
  notes.push('ok   client.js: 旧的 sortAt / running max 已经拆掉')
} else {
  failures.push('client.js: sortAt / sortFloor 还在 —— 缺时间的键仍可能排到已知时间前面')
}

// 2026-11-14: 排好的那一串**不再** `appendRecord` 盲接在记录前面 —— 按时间合并 (`mergeTimeline`)
if (source.includes('return mergeTimeline(carried, orderTimeline(users, rows, extras))') || /var live = orderTimeline\(users, rows, extras\)[\s\S]{0,1500}return mergeTimeline\(carried, live\)/u.test(source)) {
  notes.push('ok   nodesOf: 交给 orderTimeline 按轮排, 再与门户记录按时间合并')
} else {
  failures.push('client.js: nodesOf 没走 mergeTimeline (记录那一段会整组压在她的消息上面)')
}

// 2026-11-28 口径: 正文兜底整段撤掉 —— 没开口的轮只出一行 `note`, 钉在它自己那一轮 (`pinnedTo`)
if (source.includes('who: \'note\'') && !source.includes('var assistantFallback')) {
  notes.push('ok   没开口的轮只出一行 note (正文不再兜底)')
} else {
  failures.push('client.js: 又出现了正文兜底, 或缺了 note 那一支')
}

if (source.includes('pinnedTo: repliedOwner')) {
  notes.push('ok   note 钉在它自己那一轮 (不再挂到最后一条 user 上)')
} else {
  failures.push('client.js: note 那一行仍会改嫁到新消息')
}

// ── 六、门户记录与本场那条线按时间合并 (2026-11-14) ─────────────────────────
//
// 主人 2026-11-14 的截图: 「她的话」整组压在自己的消息上面 (12:18 嗯收到 / 12:30 在什么事 在上,
// 12:18 －－ / 12:30 你好 在下)。根因是 `appendRecord(carried, …)` 把记录那一段盲接在头上:
// 冷启 / 自动换场那一拍 user 节点还在加载, `nodesOf()` 只排得出她的行, 这条半截线被 `carryRecord()`
// 冻进记录之后, 顺序就再也不会自己好。`mergeTimeline` 让两段**按时间**合成一条。
//
// 用例里的时刻是真机那一场 (`session-caa61eb2…`, 2026-11-14 12:18 / 12:30) 上读到的原值 ——
// `user/message` 的 `time` 与 `lw/out/<会话>.jsonl` 的 `at`, 留着当回归样本

const MERGE_U1 = 1794629931284
const MERGE_R1 = 1794629935111
const MERGE_U2 = 1794630638306
const MERGE_R2 = 1794630639882

/**
 * 造一条时间线上的一项 (带身份, `mergeTimeline` 按 `id` 去重)
 * @param label - 断言里用的短名
 * @param who - user / assistant
 * @param time - 那一项的时刻 (0 = 读不到)
 * @param seq - 顺序号
 * @param id - 稳定身份 (同身份只留一条)
 * @returns 那一项
 */
function row(label, who, time, seq, id) {
  return { label, who, time, seq, id }
}

const appendSource = sliceFunction('appendRecord')
const mergeSource = sliceFunction('mergeTimeline')
// eslint-disable-next-line no-new-func -- 这一份就是"跑源码里那两个函数", 不是模板
const recordOf = new Function('RECORD_MAX', `${appendSource}\nreturn appendRecord`)(240)
// eslint-disable-next-line no-new-func -- 同上
const mergeTimeline = new Function('RECORD_MAX', 'appendRecord', `${mergeSource}\nreturn mergeTimeline`)(240, recordOf)

/**
 * 跑一条合并用例并比对顺序
 * @param name - 用例名
 * @param record - 门户记录那一段
 * @param live - 本场那条线 (已经过 orderTimeline)
 * @param expected - 期望的 label 序列
 */
function checkMerge(name, record, live, expected) {
  const got = mergeTimeline(record, live).map(one => one.label)
  if (got.join(',') === expected.join(',')) {
    notes.push(`ok   ${name}: ${got.join(' -> ')}`)
  } else {
    failures.push(`${name}: expected ${expected.join(' -> ')}, got ${got.join(' -> ')}`)
  }
}

const liveReal = [
  row('u1', 'user', MERGE_U1, 16, 'user\u0001m1'),
  row('r1', 'assistant', MERGE_R1, 1, 'out\u00011'),
  row('u2', 'user', MERGE_U2, 39, 'user\u0001m2'),
  row('r2', 'assistant', MERGE_R2, 2, 'out\u00012'),
]

checkMerge(
  '回归: 记录里只有她的两行, 合并后按时间交错 (主人 2026-11-14 那一屏)',
  [liveReal[1], liveReal[3]],
  liveReal,
  ['u1', 'r1', 'u2', 'r2'],
)

checkMerge(
  '跨场历史 (记录那一段更早) 排在前面, 条数只增不减',
  [row('h1', 'user', 1000, 3, 'user\u0001h1'), row('h2', 'assistant', 1200, 4, 'out\u0001h2')],
  liveReal,
  ['h1', 'h2', 'u1', 'r1', 'u2', 'r2'],
)

checkMerge(
  '同刻稳定: 记录里那条与本场那条同一毫秒, 本场那条在前 (live 在前, 同刻不翻)',
  [row('h1', 'user', MERGE_U2, 3, 'user\u0001h1')],
  liveReal,
  ['u1', 'r1', 'u2', 'h1', 'r2'],
)

checkMerge(
  '缺时间的那条沉到最后 (不插到有时间的那几条中间)',
  [row('n1', 'assistant', 0, 9, 'out\u00019')],
  [row('u1', 'user', MERGE_U1, 16, 'user\u0001m1'), row('r1', 'assistant', MERGE_R1, 1, 'out\u00011')],
  ['u1', 'r1', 'n1'],
)

const deduped = mergeTimeline(
  [row('old-r1', 'assistant', MERGE_R1, 1, 'out\u00011')],
  [row('r1', 'assistant', MERGE_R1, 1, 'out\u00011')],
)
if (deduped.length === 1 && deduped[0].label === 'r1') {
  notes.push('ok   同一身份只留一条, 且留本场那份 (记录里的是旧拷贝)')
} else {
  failures.push(`同身份去重错了: ${JSON.stringify(deduped.map(one => one.label))}`)
}

const manyRecord = []
for (let i = 0; i < 300; i += 1) manyRecord.push(row(`m${String(i)}`, 'user', 1000 + i, i, `user\u0001m${String(i)}`))
const cappedMerge = mergeTimeline(manyRecord, [])
if (cappedMerge.length === 240 && cappedMerge[cappedMerge.length - 1].label === 'm299') {
  notes.push('ok   合并后仍按 240 条上限截尾 (留下的是最新的那一段)')
} else {
  failures.push(`合并后的上限/截尾不对: ${String(cappedMerge.length)} 条`)
}

// 记录的闸门: 那一拍没有 user 节点就不抄 (抄进去是半截线)
const carrySource = sliceFunction('carryRecord')
if (carrySource.includes('lastUsers === 0') && carrySource.includes('mergeTimeline(carried, keep)')) {
  notes.push('ok   carryRecord: 没有 user 节点就不抄记录, 抄的时候也按时间合并')
} else {
  failures.push('client.js: carryRecord 还会把半截线抄进记录 (她的行会整组压在自己的消息上面)')
}

// 本机画的那几行不许被抄进记录 (2.8.1 #33 审查): 占位行 / 图片失败 / 「这句没发出去」都不是 dsh 账里的东西,
// 抄进去就撤不掉 —— 换回来多一条永远淡着的气泡, 或者把上一场的失败捎到这一场
if (carrySource.includes('one.pending === true') && carrySource.includes('one.fail === true')
  && carrySource.includes("sendfail\\u0001")) {
  notes.push('ok   carryRecord: 本机占位行与两条本机失败行不抄 (只抄 dsh 落盘的东西)')
} else {
  failures.push('client.js: carryRecord 会把本机占位行 / 本机失败行抄进记录 (换场后撤不掉)')
}

for (const note of notes) console.log(note)
if (failures.length > 0) {
  console.error('')
  for (const failure of failures) console.error(`FAIL ${failure}`)
  console.error(`\ncheck-portal-order: ${String(failures.length)} 条不成立`)
  process.exit(1)
}
console.log(`\ncheck-portal-order: 全部通过 (${String(notes.length)} 条)`)
