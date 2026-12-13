/**
 * 「上次会话回顾」那一档的判据表 (2026-12-13)
 *
 * 新开一场时她看不到上一场说过什么, 于是开场先垫一段"上次会话" (她的话 + 他的话). 同一段有三个
 * 听众, 少一处就变成"一条路记得、另一条路失忆":
 *
 *   1. **取数**: 账本那场优先 -> 会话表里 `updatedAt` 最大的那一场; 子代理 / 空白场 / 自己都不算
 *   2. **拼装**: 同一份 [proactiveSnapshotBlock] 换头尾, 主动场那一套措辞一个字都不许漂
 *   3. **剥除**: [stripRecall] 幂等、没命中原样回、前后两段都留 (门户靠它把那段藏起来)
 *   4. **三个注入点**: 主动场开场 / 浮标新开一场的第一句 / 门户首句 (`GET /lw-recall`)
 *   5. **契约**: 只读路由只认回环与 `GET|HEAD`; 宿主与门户那两对常量逐字相同; `lw/out` 行格式不动
 *
 * 跑法: `node tools/check-recall.mjs`
 * 它**直接取 `host-plugin/index.mjs` 里那一段源码来跑** (不复制第二份), 所以测的是上线那一份
 */

import { readFile } from 'node:fs/promises'

const root = new URL('../', import.meta.url)
const read = (path) => readFile(new URL(path, root), 'utf8')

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
const readme = await read('tools/README.md')

/**
 * 去掉注释再比 (`check-judge-hygiene` 那条棘轮: 读源码的 `includes` 不许"注释掉也算过")
 *
 * `//` 前面紧跟冒号的那一处留给 `http://` (路由就写在那几个字面量里), 不剥
 * @param text 源码正文
 * @returns 去掉注释之后的正文
 */
function withoutComments(text) {
  return String(text)
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .replace(/(^|[^:])\/\/[^\n]*/gu, '$1')
}

const hostClean = withoutComments(host)
const clientClean = withoutComments(client)

/* ── 抽那一段纯函数 (与上线同一份源码) ───────────────────────────────────── */

const start = host.indexOf('const PROACTIVE_SNAPSHOT_ROWS = 20')
const end = host.indexOf('/**\n * 主动对话的开场正文')
if (start < 0 || end < 0 || end < start) throw new Error('the recall section is not in host-plugin/index.mjs')
const section = host.slice(start, end)

const api = new Function(
  `${section}\nreturn { proactiveSnapshotBlock, snapshotText, snapshotMessageText, snapshotClock,`
    + ' PROACTIVE_SNAPSHOT_HEAD, PROACTIVE_SNAPSHOT_TAIL, PROACTIVE_SNAPSHOT_ROWS, PROACTIVE_SNAPSHOT_MAX_CHARS,'
    + ' RECALL_HEAD, RECALL_TAIL, RECALL_INLINE_ROWS, RECALL_INLINE_MAX_CHARS,'
    + ' stripRecall, summarySaid, pickRecallTarget }',
)()

/* ── 1. 拼装: 主动场那一套措辞不许漂 ────────────────────────────────────── */

const rows = [
  { at: 1, who: 'he', text: '今天想早点睡' },
  { at: 2, who: 'her', text: '那我十点提醒你' },
  { at: 3, who: 'he', text: '好' },
]
const plain = api.proactiveSnapshotBlock(rows)
check('主动场那一段的头尾仍是老那两句 (措辞不漂)',
  [plain.includes(api.PROACTIVE_SNAPSHOT_HEAD), plain.includes(api.PROACTIVE_SNAPSHOT_TAIL)], [true, true])
// 时间是本机时钟 (`[HH:MM]`), 这里只钉顺序与"谁说的": 新的在前, 她的话是「你」
const plainLines = plain.split('\n').slice(1, 4)
check('默认头尾之下 3 条照旧 (新的在前, 谁说的不错位)', [
  plainLines[0].includes('他: 好'),
  plainLines[1].includes('你: 那我十点提醒你'),
  plainLines[2].includes('他: 今天想早点睡'),
], [true, true, true])

const recalled = api.proactiveSnapshotBlock(rows, { head: api.RECALL_HEAD, tail: api.RECALL_TAIL })
check('换头尾之后就是回顾那一段',
  [recalled.split('\n')[0], recalled.split('\n').at(-1)], [api.RECALL_HEAD, api.RECALL_TAIL])
check('换头尾不改条数', recalled.split('\n').length, plain.split('\n').length)

const many = Array.from({ length: 30 }, (_, index) => ({ at: index + 1, who: 'he', text: `第 ${index + 1} 句` }))
const capped = api.proactiveSnapshotBlock(many, { rows: 12, maxChars: 4000, head: api.RECALL_HEAD, tail: api.RECALL_TAIL })
check('条数上限真的收到 12 条', capped.split('\n').length - 2, 12)
check('收到的是最新的那 12 条 (第 1 条是最后那句)', capped.split('\n')[1].endsWith('第 30 句'), true)
check('没有可说的就回空串 (整段不出现)', [
  api.proactiveSnapshotBlock([]), api.proactiveSnapshotBlock(null),
], ['', ''])

// 一条 1500 字的历史消息: 默认压到 200 字 (给快照看), 但"先取全文再切记号"那一档必须拿到整段 ——
// 否则上次那段回顾被截断, 记号就找不全, 回顾里会再套一层回顾
const longMessage = { content: [{ type: 'text', text: `${'啊'.repeat(1400)}${api.RECALL_TAIL}` }] }
check('历史消息默认截到 200 字 (快照那一档)', Array.from(api.snapshotMessageText(longMessage)).length, 201)
check('要切记号时能拿到整段 (truncate:false)',
  Array.from(api.snapshotMessageText(longMessage, { truncate: false })).length,
  1400 + Array.from(api.RECALL_TAIL).length)

/* ── 2. 剥除 ────────────────────────────────────────────────────────────── */

const block = api.proactiveSnapshotBlock(rows, { head: api.RECALL_HEAD, tail: api.RECALL_TAIL })
check('剥掉之后只剩他自己那句', api.stripRecall(`${block}\n\n帮我看着点`), '帮我看着点')
check('剥除幂等 (第二遍什么都不改)', api.stripRecall(api.stripRecall(`${block}\n\n帮我看着点`)), '帮我看着点')
check('没命中就原样回一个字不改', api.stripRecall('今天想早点睡'), '今天想早点睡')
check('只有头没有尾时不动 (半截不猜)', api.stripRecall(api.RECALL_HEAD + '\n中间'), api.RECALL_HEAD + '\n中间')
check('回顾后面还有正文时两段都留', api.stripRecall(`我说一句\n\n${block}\n\n帮我看着点`), '我说一句\n\n帮我看着点')

/* ── 3. 取数 ────────────────────────────────────────────────────────────── */

const summaries = [
  { sessionId: 'a', updatedAt: 100, blank: false },
  { sessionId: 'b', updatedAt: 300, blank: false },
  { sessionId: 'blank-new', updatedAt: 400, blank: true },
  { sessionId: 'sub', updatedAt: 500, blank: false, origin: 'subagent' },
  { sessionId: 'child', updatedAt: 600, blank: false, parentSessionId: 'a' },
]
check('账本那场优先 (哪怕它不是最近)', api.pickRecallTarget(summaries, { ledger: 'a' }), 'a')
check('账本是空白场时不认它, 退到最近一场', api.pickRecallTarget(summaries, { ledger: 'blank-new' }), 'b')
check('账本就是自己时不算', api.pickRecallTarget(summaries, { ledger: 'a', exclude: 'a' }), 'b')
check('子代理 / 子会话 / 空白场都不进候选', api.pickRecallTarget(summaries, {}), 'b')
check('一场可用的都没有就是 null', api.pickRecallTarget([{ sessionId: 'x', blank: true }], {}), null)
check('会话表读不动 (空表) 也是 null', [api.pickRecallTarget([], {}), api.pickRecallTarget(null, {})], [null, null])
check('账本不在会话表里也认它 (过期也认一次)', api.pickRecallTarget(summaries, { ledger: 'gone' }), 'gone')
check('summarySaid: 空白场算是没说过', [
  api.summarySaid(summaries, 'blank-new'), api.summarySaid(summaries, 'a'), api.summarySaid(summaries, 'nope'),
], [false, true, true])

/* ── 4. 三个注入点都在 ──────────────────────────────────────────────────── */

check('主动场: 开场那一条带上回顾 (exclude 自己)',
  /await buildPortalSnapshot\(ctx, workspace\?\.path \?\? '', \{\n\s+exclude:/.test(host), true)
check('主动场: 开场正文里那段就是回顾 (buildPortalSnapshot -> sessionRecallBlock)',
  /async function buildPortalSnapshot\(ctx, workspacePath, options = \{\}\) \{\n\s+return sessionRecallBlock\(ctx, \{/.test(host), true)
check('浮标: 新开一场的第一句才垫 (opened 分支里那一段)',
  /if \(!automated\) \{\n\s+const recall = await sessionRecallBlock\(ctx, \{ exclude: sessionId, stageAssets: false \}\)/.test(host), true)
check('浮标: 垫的是 `回顾 + 空行 + 他说的那句`, 且不就地改 line',
  [hostClean.includes('openedLine = { ...line, text: `${recall}\\n\\n${line.text}` }'), hostClean.includes('deliverToBall(ctx, controller, sessionId, openedLine, auto)')],
  [true, true])
check('浮标: 读数记到 voiceDelivery.recall (与 opened 分开)', [
  hostClean.includes('recall: null,'),
  hostClean.includes('voiceDelivery.recall = {'),
], [true, true])
// 2026-12-13: 回顾改成**追加在原话之后** (会话表标题要显示他说的话), 与附注同一条 append 纪律
check('门户: 发送前问一句, 拿到就追加在原话之后',
  [clientClean.includes("RECALL_ROUTE + '?fresh=1&exclude='"), clientClean.includes("if (recall !== '') blocks.push({ type: 'text', text: recall })")],
  [true, true])
check('门户: 气泡里按记号剥掉那一段',
  clientClean.includes('splitAttach(stripTurnNote(stripRecall(textOf(node.content))))'), true)
check('门户: 终端那一场不问 (电脑那头没有 lw/out)',
  /function recallFor\(id, from\) \{\n\s+if \(terminalMode === true\) return Promise\.resolve\(''\)/.test(client), true)
check('门户: "刚才那一场"取自 portalBind 之前 (账本一写就变成本场)',
  [clientClean.includes("var ledgerNow = call('portalSession')"), /recallFor\(sessionId, prevSession\)/u.test(client)], [true, true])

/* ── 5. 契约 ────────────────────────────────────────────────────────────── */

const recallRoute = host.match(/const LW_RECALL_ROUTE = '([^']+)'/u)
const pageRoute = client.match(/var RECALL_ROUTE = '([^']+)'/u)
check('路由名两侧逐字相同', [recallRoute?.[1] ?? '', pageRoute?.[1] ?? ''], ['/lw-recall', '/lw-recall'])
check('头尾两句两侧逐字相同', [
  clientClean.includes(`var RECALL_HEAD = '${api.RECALL_HEAD}'`),
  clientClean.includes(`var RECALL_TAIL = '${api.RECALL_TAIL}'`),
], [true, true])

const serveClean = withoutComments(
  host.slice(host.indexOf('async function serveLwRecall'), host.indexOf('/* ── 她会占多少地方')),
)
check('路由只认 GET / HEAD', serveClean.includes("req.method !== 'GET' && req.method !== 'HEAD'"), true)
check('路由的两道回环判据都在', [
  serveClean.includes('lwLoopback(req.socket?.remoteAddress)'),
  serveClean.includes('lwLoopback(req.socket?.localAddress)'),
  serveClean.includes('lwLocalHost(req)'),
], [true, true, true])
check('路由失败一律回空段 (不抛到页面)',
  serveClean.includes("catch (error) {") && serveClean.includes("reply(200, { block: '', rows: 0 })"), true)
check('路由不写盘 (附件只留一句说明)', serveClean.includes('stageAssets: false'), true)
check('历史里那几条"我们替她写的开场"不进回顾',
  hostClean.includes("if (via === 'proactive' || via === 'wake' || via === 'explore') continue"), true)
check('注入的上下文也不进回顾 (source.kind 非 user, 以及那几个开头)',
  [hostClean.includes("if (kind !== '' && kind !== 'user') continue"),
    hostClean.includes('RECALL_INJECTED_HEADINGS.some((head) => body.startsWith(head))')], [true, true])
check('历史消息先切记号再压行截断 (否则回顾里会再套一层)',
  hostClean.includes('snapshotText(stripTurnNote(stripRecall(snapshotMessageText(message, { truncate: false }))))'), true)

const appendClean = withoutComments(
  host.slice(host.indexOf('async function lwOutAppend'), host.indexOf('async function lwOutAppend') + 1200),
)
check('lw/out 的行格式一个字没动 (回顾不进 jsonl)', [
  appendClean.includes('const row = { seq, at, gapMs,'),
  appendClean.includes('...fields'),
], [true, true])

/* ── 6. 附注那条 (`GET /lw-turn`) 同一套契约 (2026-12-13) ─────────────────── */

// 附注与回顾是同一类东西: 回的是"今天的分寸"与他划过的线, 一份都不许递到非回环来源上去。
// 上面第 5 节把 `/lw-recall` 的六条钉住了, 这一节给 `/lw-turn` 同一份 (少一处就等于少一道闸)
const turnHead = (host.match(/const TURN_NOTE_HEAD = '([^']*)'/u) ?? [])[1] ?? ''
const turnTail = (host.match(/const TURN_NOTE_TAIL = '([^']*)'/u) ?? [])[1] ?? ''
check('附注头尾两句在宿主里各有一份字面量', [turnHead !== '', turnTail !== ''], [true, true])
check('附注头尾两句两侧逐字相同', [
  clientClean.includes(`var TURN_NOTE_HEAD = '${turnHead}'`),
  clientClean.includes(`var TURN_NOTE_TAIL = '${turnTail}'`),
], [true, true])
const turnRouteHost = (host.match(/const LW_TURN_ROUTE = '([^']+)'/u) ?? [])[1] ?? ''
const turnRoutePage = (client.match(/var TURN_ROUTE = '([^']+)'/u) ?? [])[1] ?? ''
check('附注路由名两侧逐字相同', [turnRouteHost, turnRoutePage], ['/lw-turn', '/lw-turn'])

const turnStart = host.indexOf('async function serveLwTurn')
const turnEnd = host.indexOf('\nasync function ', turnStart + 1)
const turnServeClean = withoutComments(
  host.slice(turnStart, turnEnd > turnStart ? turnEnd : turnStart + 6000),
)
check('附注路由只认 GET / HEAD', turnServeClean.includes("req.method !== 'GET' && req.method !== 'HEAD'"), true)
check('附注路由的三道回环判据都在', [
  turnServeClean.includes('lwLoopback(req.socket?.remoteAddress)'),
  turnServeClean.includes('lwLoopback(req.socket?.localAddress)'),
  turnServeClean.includes('lwLocalHost(req)'),
], [true, true, true])
check('附注路由不写盘', /(writeFile|appendFile|mkdir|copyFile|rm\()/u.test(turnServeClean), false)
check('附注路由失败一律回空段 (不抛到页面)', turnServeClean.includes("reply(200, { block: '' })"), true)

check('tools/README 列了这个判据', readme.includes('check-recall.mjs'), true)

if (failures > 0) {
  console.log(`\ncheck-recall: FAIL (${failures} / ${checks})`)
  process.exit(1)
}
console.log(`\ncheck-recall: PASS (${checks})`)
