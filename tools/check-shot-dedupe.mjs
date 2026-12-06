/**
 * 同一帧不重发的判据 (成本护栏第 1 步, issue #207)
 *
 * 这一条只证一件事: 屏幕上什么都没有变的时候, 第二张图**不再进对话**. 图还是照拍了 (那一拍几
 * 百毫秒, 不值钱), 贵的是同一张图第二次变成一条 image 消息 —— 1080x2400 缩到 536x1192 之后仍有
 * 一千多个 image token, 而它一个字节的新信息都没有
 *
 * 三层, 真跑:
 *
 *   1. **桥上的指纹**: `shotJson` 把 `digest` 交给宿主, 连拍走 `shots[]` 也带着
 *   2. **工具里的账**: `lw_screenshot` 按 (displayId, 那一块) 记账, 同一指纹第二次回一句
 *      "the screen has not changed", 不再交文件; 换了一块屏 / 换了同一块屏的另一块 / 指纹变了 /
 *      连拍, 四种情形都必须照常交图 —— 误判成"没变"会让模型停在一个已经不动的画面上
 *   3. **纪律**: `phone.md` 写的是"截图是兜底", 不是"每个动作之后都拍一张"
 *
 * 跑法: `node tools/check-shot-dedupe.mjs`
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
/** T7: 工具定义搬到 host-plugin/lw/*.mjs, 查说明文字时要一起看 */
const LW_GROUPS = ['core', 'screen', 'media', 'feed']
const lwText = () => {
  try { return LW_GROUPS.map((g) => readFileSync(new URL(`../host-plugin/lw/${g}.mjs`, import.meta.url), 'utf8')).join('\n') } catch { return '' }
}

import { register } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** 让 `@deepseek-ai/dsh-tools` 解得开: 真包优先, 都没有时补一个最小影子 */
const vendoredDshTools = resolve('third_party/deepseek-harness/node_modules/@deepseek-ai/dsh-tools/lib/index.js')

const loadable = async (url) => {
  if (!url) return null
  try {
    const module = await import(url)
    return typeof module.defineTool === 'function' ? url : null
  } catch {
    return null
  }
}

let realDshTools = await loadable((() => {
  try {
    return import.meta.resolve('@deepseek-ai/dsh-tools')
  } catch {
    return null
  }
})()) ?? await loadable(existsSync(vendoredDshTools) ? pathToFileURL(vendoredDshTools).href : null)

if (!realDshTools) {
  realDshTools = 'data:text/javascript;base64,' + Buffer.from(`
export function defineTool(definition) {
  const table = definition.parameters ?? {}
  const properties = {}
  for (const [key, spec] of Object.entries(table)) {
    const { required: _required, ...rest } = spec ?? {}
    properties[key] = rest
  }
  return {
    ...definition,
    parameters: Object.keys(properties).length > 0 ? { type: 'object', properties } : {},
  }
}
`).toString('base64')
}

register('data:text/javascript;base64,' + Buffer.from(`
export async function resolve(specifier, context, next) {
  if (specifier === '@deepseek-ai/dsh-tools') {
    return { url: ${JSON.stringify(realDshTools)}, shortCircuit: true }
  }
  return next(specifier, context)
}
`).toString('base64'))

const failures = []
let checks = 0
function check(name, okay, detail = '') {
  checks += 1
  console.log(`${okay ? 'ok  ' : 'FAIL'} ${name}${okay || !detail ? '' : `\n     ${detail}`}`)
  if (!okay) failures.push(name)
}

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')

/* ── 判据自己的 `$DSH_HOME`: 插件一 apply 就会写东西, 不许写进真的家 ─────── */

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
function mkdtempPreferring(bases, prefix) {
  for (const base of bases) {
    if (typeof base !== 'string' || base.trim() === '') continue
    try {
      mkdirSync(base, { recursive: true })
      return mkdtempSync(join(base, prefix))
    } catch {
      // 这一档写不了就换下一档
    }
  }
  return null
}

const checkHome = mkdtempPreferring([
  tmpdir(), process.env.TMPDIR, process.env.TEMP, process.env.TMP,
  join(repoRoot, '.lwtmp'), join(repoRoot, '.tmp'), repoRoot,
], 'lw-shot-')
if (checkHome === null) throw new Error('this check needs one writable directory for DSH_HOME')
process.env.DSH_HOME = checkHome
process.on('exit', () => {
  try {
    rmSync(checkHome, { recursive: true, force: true })
  } catch {
    // 进程正在退, 删不掉就算了
  }
})

/* ── 一台假设备: 只回答 screenshot, 图是同一个路径, 指纹由本判据拨 ──────── */

let frame = {
  digest: 'aaaaaaaaaaaaaaaa',
  path: '/tmp/lw-shot/lw-screen-1.png',
  shots: null,
  topDigest: false,
}

/**
 * 桥的真实回执长这样: 顶层是"第一张"的 path/bytes/picture, 指纹在 `shots[]` 每一张里
 *
 * 顶层那一份 digest 是新补的 (与 path 同义); `topDigest = false` 演的是老桥, 只能从 shots[] 里翻
 */
const answerFor = (request) => {
  if (request.method !== 'screenshot') return { displayId: 0, screen: 'off', lines: [] }
  const shotOf = (path, digest) => ({
    path,
    bytes: 40_960,
    fullPath: path,
    digest,
    picture: { width: 536, height: 1192, scale: 2.015, left: 0, top: 0 },
  })
  const shots = frame.shots === null ? [shotOf(frame.path, frame.digest)] : frame.shots
  const base = {
    displayId: request.displayId ?? 0,
    label: 'Settings',
    path: frame.path,
    bytes: 40_960,
    fullPath: frame.path,
    picture: { width: 536, height: 1192, scale: 2.015, left: 0, top: 0 },
    count: shots.length,
    intervalMs: 0,
    spanMs: 0,
    offsets: shots.map((_shot, index) => index * 300),
    shots,
  }
  return frame.topDigest ? { ...base, digest: frame.digest } : base
}

const server = createServer((socket) => {
  socket.setEncoding('utf8')
  let buffer = ''
  socket.on('data', (chunk) => {
    buffer += chunk
    const end = buffer.indexOf('\n')
    if (end < 0) return
    const request = JSON.parse(buffer.slice(0, end))
    socket.write(`${JSON.stringify({ ok: true, result: answerFor(request) })}\n`)
  })
})
await new Promise((listening) => server.listen(0, '127.0.0.1', listening))
process.env.LW_CHANNEL_ENDPOINT = `127.0.0.1:${server.address().port}`
process.env.LW_CHANNEL_TOKEN = 'check-shot-dedupe'

const registered = []
const ctx = {
  tools: {
    register(definition) {
      registered.push(definition)
      return () => {}
    },
    guard() {
      return () => {}
    },
  },
  on() {},
}

const plugin = await import(pathToFileURL(resolve('host-plugin/index.mjs')).href)
plugin.apply(ctx)

const screenshot = registered.find((tool) => tool.name === 'lw_screenshot')
if (!screenshot) throw new Error('lw_screenshot is not registered')

/** 拍一张, 顺手把这一次的 stdout 收下来 (插件会在那里写读数) */
async function shoot(args) {
  const lines = []
  const keep = console.log
  try {
    console.log = (...parts) => { lines.push(parts.join(' ')) }
    const answer = await screenshot.execute({ note: 'check-shot-dedupe', ...args })
    return { answer, logged: lines }
  } finally {
    console.log = keep
  }
}

/** 回执现在是一条 `{ text, images }` —— 这里只看文字那一半 */
const textOf = (answer) => (typeof answer === 'string' ? answer : String(answer?.text ?? ''))
const unchanged = (answer) => /the screen has not changed/u.test(textOf(answer))
const handedOver = (answer) => textOf(answer).includes(frame.path) && !unchanged(answer)

/* ── 一、同一帧第二次: 不再交图 ──────────────────────────────────────────── */

frame = { digest: 'aaaaaaaaaaaaaaaa', path: '/tmp/lw-shot/lw-screen-1.png', shots: null }
const first = await shoot({ displayId: 0 })
check('同一帧第一张照常交图 (带上文件与坐标换算)', handedOver(first.answer), textOf(first.answer))
const second = await shoot({ displayId: 0 })
check('同一帧第二张回 "the screen has not changed", 不再交图', unchanged(second.answer), second.answer)
check(
  '那一句里点着上一次那张图的路径, 与它的指纹',
  textOf(second.answer).includes('/tmp/lw-shot/lw-screen-1.png')
    && textOf(second.answer).includes('aaaaaaaaaaaaaaaa'),
  textOf(second.answer),
)
check(
  '那一句告诉模型下一步该做什么, 而不是只说"没变"',
  /act on the screen/u.test(textOf(second.answer)) && /lw_tap \/ lw_type \/ lw_launch/u.test(textOf(second.answer)),
  textOf(second.answer),
)

/* ── 二、画面变了: 照常交图 ─────────────────────────────────────────────── */

frame = { digest: 'bbbbbbbbbbbbbbbb', path: '/tmp/lw-shot/lw-screen-2.png', shots: null }
const moved = await shoot({ displayId: 0 })
check('指纹变了就照常交图 (换了一张文件)', handedOver(moved.answer), moved.answer)

/* ── 三、同一块屏的另一块: 照常交图 ─────────────────────────────────────── */

frame = { digest: 'cccccccccccccccc', path: '/tmp/lw-shot/lw-screen-3.png', shots: null }
const whole = await shoot({ displayId: 0 })
const part = await shoot({ displayId: 0, x: 0, y: 0, width: 540, height: 600 })
check(
  '指纹相同但换了一块 (x/y/width/height 不同) 就不算同一帧',
  handedOver(whole.answer) && handedOver(part.answer),
  `${textOf(whole.answer)}\n---\n${textOf(part.answer)}`,
)

/* ── 四、连拍与没指纹: 都不去重 ─────────────────────────────────────────── */

frame = {
  digest: 'dddddddddddddddd',
  path: '/tmp/lw-shot/lw-screen-4.png',
  shots: [
    { path: '/tmp/lw-shot/lw-screen-4a.png', bytes: 40_960, digest: 'dddddddddddddddd', picture: { width: 536, height: 1192, scale: 2.015, left: 0, top: 0 } },
    { path: '/tmp/lw-shot/lw-screen-4b.png', bytes: 40_960, digest: 'eeeeeeeeeeeeeeee', picture: { width: 536, height: 1192, scale: 2.015, left: 0, top: 0 } },
  ],
  topDigest: false,
}
const burstFirst = await shoot({ displayId: 0, count: 2 })
const burstSecond = await shoot({ displayId: 0, count: 2 })
check(
  '连拍两次都照常交图 (连拍本身就是一段过程, 里面的帧不是同一张)',
  !unchanged(burstFirst.answer) && !unchanged(burstSecond.answer),
  `${textOf(burstFirst.answer)}\n---\n${textOf(burstSecond.answer)}`,
)

frame = { digest: '', path: '/tmp/lw-shot/lw-screen-5.png', shots: null }
const noDigestFirst = await shoot({ displayId: 0 })
const noDigestSecond = await shoot({ displayId: 0 })
check(
  '设备没给指纹时不去重 (不猜)',
  handedOver(noDigestFirst.answer) && handedOver(noDigestSecond.answer),
  `${textOf(noDigestFirst.answer)}\n---\n${textOf(noDigestSecond.answer)}`,
)

/* ── 四之二、老桥的形状: 指纹只在 shots[] 里 ────────────────────────────── */

frame = { digest: 'ffffffffffffffff', path: '/tmp/lw-shot/lw-screen-6.png', shots: null, topDigest: false }
const legacyFirst = await shoot({ displayId: 0 })
const legacySecond = await shoot({ displayId: 0 })
check(
  '顶层不给 digest、只在 shots[] 里带时也认得出同一帧 (老桥不丢功能)',
  handedOver(legacyFirst.answer) && unchanged(legacySecond.answer),
  `${textOf(legacyFirst.answer)}\n---\n${textOf(legacySecond.answer)}`,
)

/* ── 五、两端的接线: 指纹从哪来, 到哪去 ────────────────────────────────── */

const bridge = source('../app/src/main/java/io/github/yuloong07star/luwi/channel/PrivilegedBridge.kt')
check(
  '桥把 digest 交出去 (shotJson 里 put("digest", shot.digest))',
  /put\("digest",\s*shot\.digest\)/u.test(bridge),
  '连拍走 shots[] 时同一个 shotJson 也带上, 不必另写一条',
)
check(
  '桥的顶层也带第一张的指纹 (put("digest", first?.digest ...))',
  /put\("digest",\s*first\?\.digest/u.test(bridge),
  '顶层没有它时, 工具侧读 answer.digest 恒为 undefined —— 去重一次都不触发, 这一条就是那次 review 抓到的地方',
)

const picture = source('../app/src/main/java/io/github/yuloong07star/luwi/channel/Picture.kt')
check(
  'Picture.digestOf 算的是"交出去的那张图"的 SHA-256 前 8 字节',
  /fun digestOf\(file: File\): String/u.test(picture)
    && /MessageDigest\.getInstance\("SHA-256"\)/u.test(picture)
    && /take\(8\)/u.test(picture),
  '算原图会漏掉"同一屏两个不同的预算"; 算交出去的那张才是模型真正看到的那一份',
)

const screen = source('../app/src/main/java/io/github/yuloong07star/luwi/channel/VirtualScreen.kt')
check(
  'Shot 带着指纹 (fitted 那份的, 不是原图的)',
  /data class Shot\([^)]*val digest: String/u.test(screen)
    && /Picture\.digestOf\(fitted\.file\)/u.test(screen),
  screen.split('\n').filter((line) => line.includes('data class Shot')).join('\n'),
)

const phone = source('../app/src/main/assets/modes/phone.md')
check(
  'phone.md 把截图写成兜底, 并要求两次之间必须有改变界面的动作',
  /frame unchanged/u.test(phone) && /lw_ui/u.test(phone),
  '纪律反着写的时候, 模型会每个动作之后都拍一张 —— 那才是钱花掉的地方',
)

const hostIndex = source('../host-plugin/index.mjs') + lwText()
check(
  '工具侧两处都读: 顶层 digest 优先, 退回 shots[0].digest',
  /const digestOfAnswer/u.test(hostIndex)
    && /Array\.isArray\(value\?\.shots\) \? value\.shots\[0\] : null/u.test(hostIndex),
  '只认顶层的话, 老桥一次都去不掉; 只认 shots[] 的话, 顶层语义将来变了又得改一遍',
)

server.close()
delete process.env.LW_CHANNEL_ENDPOINT
delete process.env.LW_CHANNEL_TOKEN

console.log(`\n${checks - failures.length}/${checks} 条通过`)
if (failures.length > 0) {
  console.error(`失败: ${failures.join(' / ')}`)
  process.exit(1)
}
