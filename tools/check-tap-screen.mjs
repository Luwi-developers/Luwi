/**
 * lw_tap 回执里的「现在这一屏」: 真跑执行体的判据
 *
 * 真机上点完一下, 模型的下一步九成是再调一次 lw_ui —— 而那一份树本来就已经在核对时读过一遍了。
 * 这条把读到的树原样写进同一条回执, 让那一次往返消失
 *
 * 判据只认行为, 不认注释:
 *   1. 按完回执里有现在这一屏 (控件名 + 矩形都在)
 *   2. 同一段里明说别再为它调 lw_ui
 *   3. 这次调用在桥上只读两次树 (按之前 / 按之后), 没为这段再多读一次
 *   4. verify=off 时不出现这一段 (那一路本来就不核对)
 *   5. 无障碍关着时不出现这一段 (读不回来就没有清单可写)
 *   6. 屏上没有可读控件时不出现这一段 (自绘界面该走截图)
 *
 * 用法: node tools/check-tap-screen.mjs
 * 退出码: 0 = 六条都成立; 1 = 有失败项
 */

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { register } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/* ── 让 @deepseek-ai/dsh-tools 解得开 (与 check-phone-actions 同一套影子) ── */

const shadow = 'data:text/javascript;base64,' + Buffer.from(`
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

register('data:text/javascript;base64,' + Buffer.from(`
export async function resolve(specifier, context, next) {
  if (specifier === '@deepseek-ai/dsh-tools') {
    return { url: ${JSON.stringify(shadow)}, shortCircuit: true }
  }
  return next(specifier, context)
}
`).toString('base64'))

/* ── 判据自己的 $DSH_HOME ─────────────────────────────────────────────── */

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const home = mkdtempSync(join(mkdtempSync(join(tmpdir(), 'lw-check-bases-')), 'lw-tap-screen-'))
mkdirSync(join(home, 'lw'), { recursive: true })
process.env.DSH_HOME = home
process.on('exit', () => {
  try {
    rmSync(home, { recursive: true, force: true })
  } catch {
    // 退的时候删不掉就算了
  }
})
void repoRoot

const check = (() => {
  let failures = 0
  let checks = 0
  return {
    run(name, okay, detail = '') {
      checks += 1
      if (okay) {
        console.log(`ok   ${name}`)
      } else {
        failures += 1
        console.log(`FAIL ${name}${detail ? `\n     ${detail}` : ''}`)
      }
    },
    done() {
      console.log(`\n${checks - failures}/${checks} 条通过`)
      return failures === 0
    },
  }
})()

/* ── 一台假设备: 树按 uiMode 变, 空树回自绘界面那一份 ─────────────────── */

let uiMode = 'normal'
let uiCalls = 0

/** 一份能读的树: 三个控件, 其中两个能按 */
function readableTree(displayId) {
  return {
    enabled: true,
    ok: true,
    displayId,
    label: '主屏',
    width: 1080,
    height: 2400,
    package: 'com.android.settings',
    nodes: [
      {
        className: 'android.widget.TextView',
        text: '设置',
        bounds: [0, 0, 1080, 120],
        target: [0, 0, 1080, 120],
        clickable: false,
        depth: 0,
      },
      {
        className: 'android.widget.LinearLayout',
        text: 'WLAN',
        bounds: [40, 300, 1040, 400],
        target: [40, 300, 1040, 400],
        clickable: true,
        depth: 1,
      },
      {
        className: 'android.widget.LinearLayout',
        description: '蓝牙',
        bounds: [40, 420, 1040, 520],
        target: [40, 420, 1040, 520],
        clickable: true,
        depth: 1,
      },
    ],
  }
}

/** 一屏只有一块画布: 没有名字可按 */
const drawnTree = {
  enabled: true,
  ok: true,
  displayId: 0,
  label: '主屏',
  width: 1080,
  height: 2400,
  package: 'com.example.game',
  nodes: [
    {
      className: 'android.view.SurfaceView',
      text: '',
      description: '',
      bounds: [0, 0, 1080, 2400],
      target: [0, 0, 1080, 2400],
      clickable: false,
      depth: 0,
    },
  ],
}

const taps = []
const server = createServer((socket) => {
  socket.setEncoding('utf8')
  let buffer = ''
  socket.on('data', (chunk) => {
    buffer += chunk
    const end = buffer.indexOf('\n')
    if (end < 0) return
    const request = JSON.parse(buffer.slice(0, end))
    buffer = buffer.slice(end + 1)
    let result = {}
    if (request.method === 'tap') {
      taps.push({ x: request.x, y: request.y })
      result = {
        tapped: true,
        via: 'a11y',
        displayId: request.displayId ?? 0,
        holdMs: 0,
        long: false,
      }
    } else if (request.method === 'ui') {
      uiCalls += 1
      if (uiMode === 'off') {
        result = { enabled: false, ok: false, displayId: request.displayId ?? 0 }
      } else if (uiMode === 'drawn') {
        result = drawnTree
      } else {
        result = readableTree(request.displayId ?? 0)
      }
    }
    socket.write(`${JSON.stringify({ ok: true, result })}\n`)
  })
})
await new Promise((listening) => server.listen(0, '127.0.0.1', listening))
process.env.LW_CHANNEL_ENDPOINT = `127.0.0.1:${server.address().port}`
process.env.LW_CHANNEL_TOKEN = 'check-tap-screen'

const plugin = await import(new URL('../host-plugin/index.mjs', import.meta.url).href)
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
plugin.apply(ctx)

const tapTool = registered.find((tool) => tool.name === 'lw_tap')
if (tapTool === undefined) {
  console.log('FAIL 插件没注册 lw_tap, 判据跑不起来')
  process.exit(1)
}

/** 跑一次 lw_tap, 顺手记下这一次读了几次树 */
async function press(args) {
  const beforeTaps = taps.length
  const beforeUi = uiCalls
  let answer = ''
  let error = null
  try {
    const raw = await tapTool.execute(args, ctx)
    answer = typeof raw === 'string' ? raw : String(raw?.text ?? raw)
  } catch (caught) {
    error = caught
  }
  return { answer, error, sent: taps.length - beforeTaps, ui: uiCalls - beforeUi }
}

const quietLog = console.log
const logs = []
console.log = (...parts) => { logs.push(parts.join(' ')) }

let normal = null
let off = null
let noA11y = null
let drawn = null

try {
  uiMode = 'normal'
  normal = await press({ x: 540, y: 350 })
  off = await press({ x: 540, y: 350, verify: 'off' })
  uiMode = 'off'
  noA11y = await press({ x: 540, y: 350 })
  uiMode = 'drawn'
  drawn = await press({ x: 540, y: 1200 })
} finally {
  console.log = quietLog
  server.close()
  delete process.env.LW_CHANNEL_ENDPOINT
  delete process.env.LW_CHANNEL_TOKEN
}

const screenPart = (answer) => {
  const at = String(answer ?? '').indexOf('The screen now, in this same receipt')
  return at < 0 ? '' : String(answer).slice(at)
}

check.run(
  '按完回执里有现在这一屏: 控件名与矩形都在',
  normal?.error === null && screenPart(normal.answer) !== ''
    && /"WLAN"/u.test(screenPart(normal.answer))
    && /at \[\s*40,\s*300,\s*1040,\s*400\]/u.test(screenPart(normal.answer)),
  normal?.answer ?? String(normal?.error?.message ?? ''),
)

check.run(
  '同一段里明说别再为它调 lw_ui',
  /do not call lw_ui for it/u.test(screenPart(normal?.answer)),
  screenPart(normal?.answer ?? ''),
)

check.run(
  '这一段没多读一次树: 自动核对那一趟本来就三读 (前置校验 / 按之前 / 按之后), 关核对时零读',
  normal?.ui === 3 && off?.ui === 0,
  `ui=${normal?.ui} off.ui=${off?.ui}`,
)

check.run(
  'verify=off 时不出现这一段',
  off?.error === null && screenPart(off.answer) === '',
  off?.answer ?? String(off?.error?.message ?? ''),
)

check.run(
  '无障碍关着时不出现这一段 (读不回来就没有清单可写)',
  noA11y?.error === null && screenPart(noA11y.answer) === '',
  noA11y?.answer ?? String(noA11y?.error?.message ?? ''),
)

check.run(
  '屏上没有可读控件时不出现这一段 (自绘界面该走截图)',
  drawn?.error === null && screenPart(drawn.answer) === '',
  drawn?.answer ?? String(drawn?.error?.message ?? ''),
)

check.run(
  '读不到树时仍说清是"核不了"而不是"没变化"',
  noA11y !== null && /effect=unknown/u.test(noA11y.answer),
  noA11y?.answer ?? '',
)

process.exit(check.done() ? 0 : 1)
