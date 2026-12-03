/**
 * lw_tap 的 then 链: 真跑执行体的判据
 *
 * 静态判据 (check-tap-then.mjs) 只证明"接口长对了", 证不了"多步真的在同一趟里跑完, 失败真的停在
 * 那一步, 坏参数真的在按下去之前就被拒". 前后两轮上机已经证明: 这类改动的成败全在行为上, 所以
 * 这里搭一台假设备, 把插件 import 进来直接调 `lw_tap` 的执行体
 *
 *   1. 三步链: 一次调用按 3 下, 回执 3 条, 桥上一共只收到 3 条 tap (没有多送的预读)
 *   2. 第 2 步失败: 停在第 2 步 (stoppedAt=2), 第 3 步一条请求都不发
 *   3. 坏的 then (未知 op): 抛错, **一下都没按** (桥上 0 条请求)
 *   4. 太长的 then (>8): 抛错, 0 条请求
 *   5. 链里套链: 抛错, 0 条请求
 *
 * 用法: node tools/check-tap-then-run.mjs
 * 退出码: 0 = 五条都成立; 1 = 有失败项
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
const home = mkdtempSync(join(mkdtempSync(join(tmpdir(), 'lw-check-bases-')), 'lw-then-'))
mkdirSync(join(home, 'lw'), { recursive: true })
process.env.DSH_HOME = home
process.on('exit', () => {
  try {
    rmSync(home, { recursive: true, force: true })
  } catch {
    // 退的时候删不掉就算了
  }
})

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

/* ── 一台假设备: 只认 tap, x===999 那一下回"没按到" ───────────────────── */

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
        tapped: request.x !== 999,
        via: 'a11y',
        displayId: request.displayId ?? 0,
        holdMs: 0,
        long: false,
      }
    } else if (request.method === 'ui') {
      result = { displayId: request.displayId ?? 0, screen: 'on', lines: [], outcome: 'tree' }
    }
    socket.write(`${JSON.stringify({ ok: true, result })}\n`)
  })
})
await new Promise((listening) => server.listen(0, '127.0.0.1', listening))
process.env.LW_CHANNEL_ENDPOINT = `127.0.0.1:${server.address().port}`
process.env.LW_CHANNEL_TOKEN = 'check-tap-then-run'

const plugin = await import(new URL('../host-plugin/index.mjs', import.meta.url).href)
/** 假 ctx: 真宿主有的那两个入口 (register / guard) 与 on, 少了闸就挂不上 */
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

/** 跑一次 lw_tap, 顺手把桥上收到的 tap 数清一下 */
async function press(args) {
  const before = taps.length
  let answer = ''
  let error = null
  try {
    answer = String(await tapTool.execute(args, ctx) ?? '')
  } catch (caught) {
    error = caught
  }
  return { answer, error, sent: taps.length - before }
}

const quietLog = console.log
const logs = []
console.log = (...parts) => { logs.push(parts.join(' ')) }

let chain = null
let broken = null
let tooLong = null
let nested = null
let plain = null
try {
  chain = await press({
    x: 100,
    y: 200,
    verify: 'off',
    then: [
      { op: 'tap', args: { x: 110, y: 210, verify: 'off' } },
      { op: 'tap', args: { x: 120, y: 220, verify: 'off' } },
    ],
  })
  broken = await press({
    x: 300,
    y: 400,
    verify: 'off',
    then: [
      { op: 'tap', args: { x: 999, y: 410, verify: 'off' } },
      { op: 'tap', args: { x: 310, y: 420, verify: 'off' } },
    ],
  })
  tooLong = await press({
    x: 500,
    y: 600,
    verify: 'off',
    then: Array.from({ length: 9 }, (_unused, index) => ({
      op: 'tap',
      args: { x: 500 + index, y: 600, verify: 'off' },
    })),
  })
  nested = await press({
    x: 700,
    y: 800,
    verify: 'off',
    then: [{ op: 'tap', args: { x: 710, y: 810, verify: 'off', then: [{ op: 'tap', args: {} }] } }],
  })
  plain = await press({ x: 900, y: 1000, verify: 'off' })
} finally {
  console.log = quietLog
  server.close()
  delete process.env.LW_CHANNEL_ENDPOINT
  delete process.env.LW_CHANNEL_TOKEN
}

check.run(
  '三条链一次调用: 按 3 下, 回执 3 条, 桥上正好 3 条 tap',
  chain !== null && chain.error === null && chain.sent === 3
    && /then: the 2 step\(s\) after the press ran in this same call/u.test(chain.answer)
    && (chain.answer.match(/^ {2}\d+\. tap ok:/gmu) ?? []).length === 2,
  `sent=${chain?.sent} error=${chain?.error?.message ?? '-'}\n${chain?.answer ?? ''}`,
)

check.run(
  '第 2 步失败就停: stoppedAt=1, 第 2 步一条请求都不发',
  broken !== null && broken.error === null && broken.sent === 2
    && /stopped at step 1 of 2/u.test(broken.answer)
    && /stoppedAt=1; step\(s\) after it were not run/u.test(broken.answer)
    && !/tap ok/u.test(broken.answer.split('then:')[1] ?? ''),
  `sent=${broken?.sent}\n${broken?.answer ?? ''}`,
)

check.run(
  '太长的 then (>8 步): 抛错, 桥上 0 条请求',
  tooLong !== null && tooLong.error !== null && tooLong.sent === 0
    && /at most 8 steps/u.test(String(tooLong.error?.message ?? '')),
  `sent=${tooLong?.sent} error=${tooLong?.error?.message ?? '-'}`,
)

check.run(
  '链里套链: 抛错, 桥上 0 条请求',
  nested !== null && nested.error !== null && nested.sent === 0
    && /carries its own then/u.test(String(nested.error?.message ?? '')),
  `sent=${nested?.sent} error=${nested?.error?.message ?? '-'}`,
)

check.run(
  '坏 then 的报错里写清"什么都没按"',
  tooLong !== null && /nothing was pressed/u.test(String(tooLong.error?.message ?? '')),
  `error=${tooLong?.error?.message ?? '-'}`,
)

check.run(
  '每一步都写了日志 (真机 logcat 认这一行)',
  logs.some((line) => line.includes('lw_tap: then step 1/2 op=tap')),
  logs.join('\n'),
)

check.run(
  '不带 then 时逐字不变: 只按一下, 回执里没有 then 那一段',
  plain !== null && plain.error === null && plain.sent === 1 && !/then:/u.test(plain.answer),
  `sent=${plain?.sent}\n${plain?.answer ?? ''}`,
)

process.exit(check.done() ? 0 : 1)
