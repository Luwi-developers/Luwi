/**
 * 截图与图同一条回执出门的判据 (成本护栏, issue #207 的往返那条)
 *
 * `lw_screenshot` 原来只交路径: 模型想看图就得再调一次 `read_image`, 于是**拍一张截图 = 两次往返**。
 * A 组实测里 16 步有 3 张截图、3 次 read_image —— 那 3 步是纯开销, 图早就在盘上了
 *
 * 这条钉住三件事:
 *
 *   1. **图跟着回执一起出门**: execute 返回 `{ text, images }`, images 里是一条真的附件
 *   2. **文本明说图已在手上**: 不这么说, 模型照样会去 read_image (提示不写, 它就按老规矩做)
 *   3. **不重复交图**: 同一帧第二次回 "has not changed" 时, images 必须为空
 *
 * 跑法: `node tools/check-shot-inline.mjs`
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { register } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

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
})()) ?? await loadable((() => {
  try {
    return pathToFileURL(vendoredDshTools).href
  } catch {
    return null
  }
})())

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
  console.log((okay ? 'ok   ' : 'FAIL ') + name + (okay || !detail ? '' : '\n     ' + detail))
  if (!okay) failures.push(name)
}

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')

/* ── 自己的 $DSH_HOME 与自己的图: 插件一 apply 就写东西, 不许写进真的家 ───── */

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
], 'lw-inline-')
if (checkHome === null) throw new Error('this check needs one writable directory for DSH_HOME')
process.env.DSH_HOME = checkHome

// 一张真的 PNG 头 (附件库按字节认类型, 头四个字节不对就 IMAGE_TYPE_MISMATCH)
const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const pngAt = (name) => {
  const path = join(checkHome, name)
  writeFileSync(path, Buffer.concat([PNG_HEAD, Buffer.alloc(64, 7)]))
  return path
}
process.on('exit', () => {
  try {
    rmSync(checkHome, { recursive: true, force: true })
  } catch {
    // 进程正在退, 删不掉就算了
  }
})

/* ── 一台假设备: 只回答 screenshot, 指纹与路径由本判据拨 ──────────────────── */

let frame = { digest: 'aaaaaaaaaaaaaaaa', path: pngAt('lw-screen-1.png'), shots: null }

const answerFor = (request) => {
  if (request.method !== 'screenshot') return { displayId: 0, screen: 'off', lines: [] }
  const base = {
    displayId: request.displayId ?? 0,
    label: 'Settings',
    path: frame.path,
    bytes: 72,
    fullPath: frame.path,
    digest: frame.digest,
    picture: { width: 536, height: 1192, scale: 2.015, left: 0, top: 0 },
  }
  return frame.shots === null ? base : { ...base, shots: frame.shots, spanMs: 900, intervalMs: 300 }
}

const server = createServer((socket) => {
  socket.setEncoding('utf8')
  let buffer = ''
  socket.on('data', (chunk) => {
    buffer += chunk
    const end = buffer.indexOf('\n')
    if (end < 0) return
    const request = JSON.parse(buffer.slice(0, end))
    socket.write(JSON.stringify({ ok: true, result: answerFor(request) }) + '\n')
  })
})
await new Promise((listening) => server.listen(0, '127.0.0.1', listening))
process.env.LW_CHANNEL_ENDPOINT = '127.0.0.1:' + server.address().port
process.env.LW_CHANNEL_TOKEN = 'check-shot-inline'

/* ── 附件库: 只记它收到了什么, 好让判据数得清 ────────────────────────────── */

const saved = []
const attachments = {
  async saveImage({ data, mediaType, name }) {
    saved.push({ mediaType, name, bytes: data.length })
    return {
      attachmentId: 'sha256:' + 'e'.repeat(64),
      mediaType,
      bytes: data.length,
      name,
    }
  },
}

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
  get(name) {
    return name === 'attachments' ? attachments : undefined
  },
}

const plugin = await import(pathToFileURL(resolve('host-plugin/index.mjs')).href)
plugin.apply(ctx)

const screenshot = registered.find((tool) => tool.name === 'lw_screenshot')
if (!screenshot) throw new Error('lw_screenshot is not registered')

async function shoot(args) {
  const keep = console.log
  try {
    console.log = () => {}
    return await screenshot.execute({ note: 'check-shot-inline', ...args })
  } finally {
    console.log = keep
  }
}

/* ── 一、图跟着回执一起出门 ──────────────────────────────────────────────── */

saved.length = 0
frame = { digest: 'aaaaaaaaaaaaaaaa', path: pngAt('lw-screen-1.png'), shots: null }
const one = await shoot({ displayId: 0 })
check(
  '拍一张: 回执里就带着那张图 (images 里一条真附件)',
  Array.isArray(one?.images) && one.images.length === 1,
  JSON.stringify(one?.images),
)
check(
  '那条附件的类型是 image/png (按字节认, 不写死)',
  one?.images?.[0]?.mediaType === 'image/png',
  JSON.stringify(one?.images?.[0]),
)
check('附件库真的收到了那份字节 (不是凭空编一条 ref)', saved.length === 1, JSON.stringify(saved))

/* ── 二、文本明说图已在手上 ─────────────────────────────────────────────── */

check(
  '回执文本明说图就在这一条回执里, 别再去 read_image',
  /attached to this result/u.test(String(one?.text)) && /do not call read_image/u.test(String(one?.text)),
  String(one?.text).slice(0, 400),
)
check(
  '回执文本仍然带着路径与坐标换算 (人要看那张原图时还找得到)',
  String(one?.text).includes(frame.path) && /multiply a coordinate/u.test(String(one?.text)),
  String(one?.text).slice(0, 400),
)

/* ── 三、同一帧第二次: 不再交图 ─────────────────────────────────────────── */

const again = await shoot({ displayId: 0 })
check(
  '同一帧第二次: 回 "has not changed" 且不再交图',
  /the screen has not changed/u.test(String(again?.text))
    && Array.isArray(again?.images) && again.images.length === 0,
  JSON.stringify(again?.images),
)

/* ── 四、连拍与网格: 每一张都交出去 ─────────────────────────────────────── */

const a = pngAt('lw-screen-2a.png')
const b = pngAt('lw-screen-2b.png')
const sheet = pngAt('lw-screen-2sheet.png')
frame = {
  digest: 'bbbbbbbbbbbbbbbb',
  path: a,
  shots: [
    { path: a, bytes: 72, picture: { width: 536, height: 1192, scale: 2.015, left: 0, top: 0 } },
    { path: b, bytes: 72, picture: { width: 536, height: 1192, scale: 2.015, left: 0, top: 0 } },
  ],
  sheet: { path: sheet, bytes: 72 },
}
const burst = await shoot({ displayId: 0, count: 2 })
check(
  '连拍: 两张帧都交出去 (同一帧不重发那条不挡它)',
  Array.isArray(burst?.images) && burst.images.length >= 2,
  JSON.stringify(burst?.images?.length),
)

/* ── 五、盘上那张不见了: 工具不炸, 退回路径 ─────────────────────────────── */

const ghost = join(checkHome, 'gone.png')
frame = { digest: 'cccccccccccccccc', path: ghost, shots: null }
const missing = await shoot({ displayId: 0 })
check(
  '图读不到时工具照常回话, 只是把路径交出去',
  typeof missing?.text === 'string'
    && missing.text.includes('did not come along')
    && Array.isArray(missing?.images) && missing.images.length === 0,
  String(missing?.text).slice(0, 300),
)

/* ── 六、声明的那一层: schema 与 render 都认图 ──────────────────────────── */

check(
  'output schema 声明了 images (否则图块交不出去)',
  screenshot?.output?.schema?.properties?.images?.type === 'array',
  JSON.stringify(screenshot?.output?.schema),
)
const blocks = screenshot.output.render({}, { text: 'two', images: [{ attachmentId: 'x' }, { attachmentId: 'y' }] })
check(
  'render 把文字与每张图按顺序包成 blocks',
  Array.isArray(blocks) && blocks[0]?.type === 'text'
    && blocks.filter((block) => block.type === 'image').length === 2,
  JSON.stringify(blocks),
)
check(
  '描述里不再让模型为了看图再调一次 read_image',
  !/read the file back with the read_image tool/u.test(screenshot.description ?? '')
    && /comes back with this very result/u.test(screenshot.description ?? ''),
  String(screenshot.description ?? '').slice(0, 200),
)

/* ── 七、纪律那一条: 两条命令都别把 read_image 当常规步骤 ─────────────────── */

const phone = source('../app/src/main/assets/modes/phone.md')
check(
  'phone.md 没有把 read_image 写成截图的常规下一步',
  !/lw_screenshot \+ read_image/u.test(phone)
    && /不用再调 read_image/u.test(phone),
  phone.split('\n').filter((line) => line.includes('read_image')).join('\n'),
)

server.close()
delete process.env.LW_CHANNEL_ENDPOINT
delete process.env.LW_CHANNEL_TOKEN

console.log('\n' + (checks - failures.length) + '/' + checks + ' 条通过')
if (failures.length > 0) {
  console.error('失败: ' + failures.join(' / '))
  process.exit(1)
}
