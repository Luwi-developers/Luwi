/**
 * 手机直连那一条的判据表 (2.8.0 B3-c, `12-2` / `12-3`)
 *
 * 快应用有两种结局, 而且两种都不能建屏: 设备上注册了 runtime 就直接把 deep link 交给它; 没有就
 * 明确回 unsupported. 这一条链从提示词一路到桥, 任何一处写成"失败就建一块屏再试"都会把一个
 * 简单的能力问题变成长时间占着一块屏, 而真机上快应用 runtime 有就有、没有也没有 (模拟器上通常
 * 没有), 所以这些边界必须在不接设备的时候也量得到
 *
 * 这里量的是源码与工具定义, 不需要设备:
 *
 *   1. `QuickAppCapability.kt` 存在, 链接按官方三种写法拼, 包名不像包名就不发
 *   2. 那条路上**没有任何建屏调用** (⑫ 静态判据)
 *   3. 不可用时那句答案明确是 unsupported, 且点名建屏不会让快应用开起来 (⑩)
 *   4. action 表里 quick_app 只走 deep link, 失败原因是 unsupported, 从不含虚拟屏 (⑩)
 *   5. 桥上有 capabilities / quickapp 两条方法, quickapp 分支不读屏也不建屏
 *   6. 插件注册了 `lw_capabilities` 与 `lw_quickapp`, 参数里没有 displayId, 说明里写明不建屏
 *   7. `lw_quickapp` 的执行只调 quickapp 这一条桥方法 (⑫ 的另一半)
 *   8. phone.md 的固定优先级按 native -> intent / deep link -> 无障碍 -> 虚拟屏 -> unsupported
 *      的顺序写着, 且点名两条新工具 (⑪)
 *
 * 用法: node tools/check-phone-actions.mjs
 * 退出码: 0 = 每一条都成立; 1 = 有失败项 (逐条印出哪一条与它的判据)
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
/** T7: 工具定义搬到 host-plugin/lw/*.mjs, 查说明文字时要一起看 */
const LW_GROUPS = ['core', 'screen', 'media', 'feed']
const lwText = () => {
  try { return LW_GROUPS.map((g) => readFileSync(new URL(`../host-plugin/lw/${g}.mjs`, import.meta.url), 'utf8')).join('\n') } catch { return '' }
}

import { register } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/**
 * 让 `@deepseek-ai/dsh-tools` 解得开 —— 插件模块一被 import 就要它
 *
 * 第六节要真跑 `lw_tap` 的执行体, 所以这一次不再只对源码做静态断言. 三种情形按顺序:
 * ① 普通安装 (node_modules 里有) 就用真的; ② 工位里通常只有 fork 检出那一份 (junction), 从
 * `third_party/deepseek-harness/node_modules` 取真的; ③ 都没有时补一个最小影子 —— 只补
 * `defineTool` 在这里唯一要做的两件事 (参数表收成 `{type:'object', properties}`, 定义原样交回),
 * 于是插件走的还是它自己那条执行路径, 而第四节对 `parameters.properties.*` 的断言两种情形都成立
 */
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

/** 插件里的裸名一律走上面那一份: 真包与影子都从同一个入口进, 不各写一条路 */
register('data:text/javascript;base64,' + Buffer.from(`
export async function resolve(specifier, context, next) {
  if (specifier === '@deepseek-ai/dsh-tools') {
    return { url: ${JSON.stringify(realDshTools)}, shortCircuit: true }
  }
  return next(specifier, context)
}
`).toString('base64'))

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

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')

/** 一段源码里从 [from] 到 [to] 的那一截 (找不到端点就取到结尾) */
function between(text, from, to) {
  const start = text.indexOf(from)
  if (start < 0) return ''
  const end = text.indexOf(to, start + from.length)
  return text.slice(start, end < 0 ? text.length : end)
}

/* ── 判据自己的 `$DSH_HOME`: 插件一 `apply` 就会写的那几份 ────────────────
 *
 * 2026-11-26 编排侧 accept 的判据红 (`verify-red`): 那个会话里 `DSH_HOME` 指着只读的 `~/.dsh`,
 * 插件起来时写的 ball-phase / 探索账 / 模型目录那九份全 EPERM, 落在判据输出尾巴上, accept 判成
 * "判据跑不动" (checks 0/1), 于是工位里的 100/100 不被采信
 *
 * 所以判据**自己带一个能写的家**: import 插件之前就把 `DSH_HOME` 设过去, 整份跑完由 exit 钩子
 * 整棵删掉 —— 这些写从此既不碰 `~/.dsh`, 也不进仓库
 */

/** 本目录的上一级 (仓库根): 临时目录链里最后几档候选 */
const repoRoot = fileURLToPath(new URL('..', import.meta.url))

/**
 * 一个能写的临时目录: 候选挨个试, 第一个写不了就换下一个
 *
 * 本机 `%TEMP%` 不可写时整份判据不许跟着崩 (同一条审查), 仓库那头 `.lwtmp` 是最后一档
 */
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
], 'lw-check-')
if (checkHome === null) {
  throw new Error('this check needs one writable directory for DSH_HOME: TMPDIR, TEMP, TMP,'
    + ' .lwtmp and the repo root all refused')
}
process.env.DSH_HOME = checkHome
process.on('exit', () => {
  try {
    rmSync(checkHome, { recursive: true, force: true })
  } catch {
    // 进程正在退, 删不掉就算了
  }
})

/* ── 一、快应用自己那一条路: 拼链接、认链接、不建屏 ─────────────────────── */

const quick = source('../app/src/main/java/io/github/yuloong07star/luwi/channel/QuickAppCapability.kt')

check.run(
  '快应用的能力实现在 QuickAppCapability.kt (probe 与 open 两档)',
  quick.includes('internal object QuickAppCapability')
    && quick.includes('fun probe(')
    && quick.includes('fun open('),
  '这一份是 12-2 / 12-3 的唯一落点, probe 只问不打开, open 才发链接',
)
check.run(
  '标准链接按官方三种写法: hap://app/ 与 http(s)://hapjs.org/app/',
  quick.includes('const val SCHEME = "hap"')
    && quick.includes('const val HOST = "app"')
    && quick.includes('const val WEB_HOST = "hapjs.org"')
    && quick.includes('const val WEB_PREFIX = "/app/"')
    && quick.includes('fun linkProblem(')
    && quick.includes('fun candidatesFor('),
  '快应用只认 hap://app/<package> 与 hapjs.org 那两条网页形态; 别的链接发出去会打开别的东西',
)
check.run(
  '包名不像包名时直接拒绝, 不拼一条会失败的链接',
  quick.includes('fun linkFor(')
    && quick.includes('if (!PACKAGE.matches(name)) return null')
    && quick.includes('is not a package name'),
  '拿中文名或网页地址进 runtime 只会得到"应用不存在", 看起来像设备不支持',
)
check.run(
  '快应用这一条不建屏: 源码里没有任何建屏调用 (⑫)',
  !/VirtualScreen|createDisplay|DISPLAY_CREATE|screenCreate|lw_screen_create/.test(quick),
  'QuickAppCapability 只许问 PackageManager 与发 Intent; 建屏调用一处都不许出现',
)
check.run(
  '不可用时的答案是 unsupported, 并且点名建屏没用 (⑩)',
  quick.includes('const val UNSUPPORTED = "unsupported"')
    && quick.includes('fun noRuntimeReason(')
    && quick.includes('a virtual screen cannot make a quick app open'),
  '没有 runtime 时不能只说"没打开": 要说清这不是换条路能解决的',
)
check.run(
  '探测与打开都只读一次包表 / 发 Intent, 不走特权通道',
  quick.includes('queryIntentActivities(')
    && quick.includes('context.startActivity(')
    && !quick.includes('PrivilegedChannel'),
  '快应用 runtime 是别的应用, 本应用只需要 ACTION_VIEW; 借特权 am 或建屏都是走错路',
)

/* ── 二、动作表: quick_app 只有 deep link, 终态是 unsupported ────────────── */

const registry = source('../app/src/main/java/io/github/yuloong07star/luwi/channel/DeviceActionRegistry.kt')
const brokerTest = source(
  '../app/src/test/java/io/github/yuloong07star/luwi/channel/DeviceActionBrokerTest.kt',
)
const quickAction = between(registry, 'name = "quick_app"', 'name = "calendar"')

check.run(
  'quick_app 的首选通道是 deep link, 权限与失败原因都写出来 (12-4)',
  quickAction.includes('via = DeviceRoute.DEEP_LINK')
    && quickAction.includes('permission = ')
    && quickAction.includes('failureReason = ')
    && quickAction.includes('fallbacks = listOf(DeviceRoute.UNSUPPORTED)'),
  'quick_app 这一条要能说清"走哪条路 / 要什么权限 / 不行时说什么"',
)
check.run(
  'quick_app 的通道表里没有虚拟屏 (⑩)',
  quickAction.length > 0 && !quickAction.includes('VIRTUAL_SCREEN'),
  '注册表里写进虚拟屏, 主屏那一条就迟早会为快应用建一块屏',
)
check.run(
  '路由测试钉住"快应用失败也不建屏"',
  brokerTest.includes('快应用只走 deep link, 失败也不建屏')
    && brokerTest.includes('DeviceRoute.VIRTUAL_SCREEN !in broker.routes("quick_app", 0)')
    && brokerTest.includes('DeviceRoute.VIRTUAL_SCREEN !in broker.routes("quick_app", 7)'),
  'DeviceActionBrokerTest 里那一条是行为层的判据, 不许删',
)

/* ── 三、桥: capabilities / quickapp 两条方法 ────────────────────────────── */

const bridge = source('../app/src/main/java/io/github/yuloong07star/luwi/channel/PrivilegedBridge.kt')
const quickBranch = between(bridge, '"quickapp" -> appContext', '// Start an app onto one screen')

check.run(
  '桥上有 capabilities 方法, 读的是动作表与路由, 不另存一份',
  bridge.includes('"capabilities" -> appContext')
    && bridge.includes('DeviceActionRegistry.actions.forEach')
    && bridge.includes('actions.routes(action, LwServiceProtocol.MAIN_DISPLAY)')
    && bridge.includes('put("failureReason", action.failureReason)'),
  'lw_capabilities 的每一行都要来自 DeviceActionRegistry / DeviceActionBroker',
)
check.run(
  '桥上有 quickapp 的 probe 与 open 两档, 只转给 QuickAppCapability',
  bridge.includes('"quickapp" -> appContext')
    && bridge.includes('QuickAppCapability.probe(context)')
    && bridge.includes('QuickAppCapability.open(')
    && /quickapp has to be probe or open/.test(bridge),
  '桥这一层不自己拼链接, 也不自己判断可用性',
)
check.run(
  'quickapp 分支不读屏、不建屏 (⑩)',
  quickBranch.length > 0
    && !/namedScreen|VirtualScreen|screen_create|createDisplay/.test(quickBranch),
  '这一条分支只许有 probe / open 两条路; 出现一个读屏或建屏的调用就说明走歪了',
)
check.run(
  'capabilities 是只读的: 不发 Intent, 不建屏',
  between(bridge, '"capabilities" -> appContext', '"quickapp" -> appContext').length > 0
    && !/startActivity|VirtualScreen|screen_create/.test(
      between(bridge, '"capabilities" -> appContext', '"quickapp" -> appContext'),
    ),
  '这一条是给模型"先看一眼"的, 不是一次动作',
)

/* ── 四、插件: 两个新工具与它们的参数 ────────────────────────────────────── */

const registered = []
/** 挂到 dsh 派发层的那几道闸: 真宿主有这个入口, 假 ctx 也得有 —— 不然闸挂不上, 逐步重放是空的 */
const attachedGuards = []
const ctx = {
  tools: {
    register(definition) {
      registered.push(definition)
      return () => {}
    },
    guard(definition) {
      attachedGuards.push(definition)
      return () => {}
    },
  },
  on() {},
}

const plugin = await import(pathToFileURL(resolve('host-plugin/index.mjs')).href)
plugin.apply(ctx)

const capabilities = registered.find((tool) => tool.name === 'lw_capabilities')
const quickApp = registered.find((tool) => tool.name === 'lw_quickapp')
const pluginSource = source('../host-plugin/index.mjs') + lwText()
const quickToolSource = between(pluginSource, "name: 'lw_quickapp'", "name: 'lw_launch'")

check.run('插件: 有 lw_capabilities 与 lw_quickapp', capabilities !== undefined && quickApp !== undefined)
check.run(
  '插件: lw_capabilities 说明里念到 via / permission / risk / 失败原因, 且不建屏',
  typeof capabilities?.description === 'string'
    && /route/i.test(capabilities.description)
    && /permission/i.test(capabilities.description)
    && /risk/i.test(capabilities.description)
    && /when every route fails/i.test(capabilities.description)
    && /creates no virtual screen/i.test(capabilities.description),
  '模型得先知道这条动作走哪条路、要什么权限、不行时说什么, 才不会直接去建屏',
)
check.run(
  '插件: lw_capabilities 不是一条动作 (没有 displayId)',
  capabilities !== undefined
    && capabilities.parameters?.properties?.displayId === undefined,
  '能力是读出来的, 与哪块屏无关',
)
check.run(
  '插件: lw_quickapp 的 op 只有 probe / open',
  JSON.stringify(quickApp?.parameters?.properties?.op?.enum) === JSON.stringify(['probe', 'open']),
  `got ${JSON.stringify(quickApp?.parameters?.properties?.op?.enum)}`,
)
check.run(
  '插件: lw_quickapp 没有 displayId (快应用不落在虚拟屏上)',
  quickApp !== undefined && quickApp.parameters?.properties?.displayId === undefined,
  '给这条工具一个 displayId, 模型下一步就会拿它去建屏',
)
check.run(
  '插件: lw_quickapp 说明里写明 unsupported 与不建屏',
  typeof quickApp?.description === 'string'
    && /unsupported/i.test(quickApp.description)
    && /no virtual screen/i.test(quickApp.description),
  '说明里不写清, 模型遇到失败就会退到虚拟屏那一档',
)
check.run(
  '插件: lw_quickapp 的执行只调 quickapp 这一条桥方法 (⑫)',
  quickToolSource.includes("call('quickapp'")
    && !/call\('(?:screen|create|display|launch)'/.test(quickToolSource),
  '快应用这一条与建屏之间不该有任何代码路径',
)
check.run(
  '插件: 两条工具都有能念给模型的格式 (答出结果, 不是裸 JSON)',
  pluginSource.includes('function formatCapabilities')
    && pluginSource.includes('function formatQuickProbe')
    && pluginSource.includes('function formatQuickOpened')
    && pluginSource.includes("No virtual screen was created.")
    && pluginSource.includes('do not create a virtual screen'),
  'formatter 是把桥答案变成模型能执行的那句话的地方',
)

/* ── 五、提示词: 固定优先级 (⑪) ─────────────────────────────────────────── */

const phone = source('../app/src/main/assets/modes/phone.md')
/**
 * 只看"手机直连的固定优先级"那一节: 别处的行内工具清单不算优先级
 *
 * 锚点只认那半句标题, **不认前面的序号** —— 2026-11-17 插进「手机应用工坊」之后它从十二变成
 * 十三, 认序号的写法当场把这一条判红而正文一个字没动
 */
const priority = phone.slice(phone.indexOf('手机直连的固定优先级'))
const order = ['原生 API', 'Intent / deep link', '无障碍树', '虚拟屏', 'unsupported']
const positions = order.map((word) => priority.indexOf(word))

check.run(
  'phone.md 的固定优先级按 native -> intent / deep link -> 无障碍 -> 虚拟屏 -> unsupported 排',
  priority.length > 0
    && positions.every((at) => at >= 0)
    && positions.every((at, i) => i === 0 || at > positions[i - 1]),
  `positions ${JSON.stringify(positions)}`,
)
check.run(
  'phone.md 点名 lw_capabilities 与 lw_quickapp, 并写明快应用失败不建屏',
  phone.includes('lw_capabilities')
    && phone.includes('lw_quickapp')
    && /不为快应用建虚拟屏/.test(phone)
    && /不建屏/.test(phone),
  '提示词是最后一道拦"失败就建屏"的地方',
)
check.run(
  'phone.md 的主屏例外里没有"快应用要建屏"的说法',
  !/快应用[\s\S]{0,40}lw_screen_create/.test(phone),
  '建屏只留给"任务真的需要一块自己控制的屏"那一档',
)

/* ── 六、点按找不到名字: 回三个最像的候选 (#27) ─────────────────────────── */

/**
 * 一棵没有"设置"这个名字的树, 加一份三行读屏
 *
 * 三行都与输入顺序、分数都岔开: 一眼看得出候选是真的排过序, 而不是把读到的原样倒回去
 */
const treeSaysNothing = {
  outcome: 'none',
  clicked: false,
  via: 'a11y',
  displayId: 0,
  holdMs: 0,
  long: false,
  error: 'nothing on this screen says that',
  matches: [],
}
const readLines = [
  { text: '蓝牙', score: 0.95, box: [100, 300, 300, 360], center: [200, 330] },
  { text: '位置信息', score: 0.80, box: [100, 500, 420, 560], center: [260, 530] },
  { text: '设备连接', score: 0.90, box: [100, 700, 460, 760], center: [280, 730] },
]

/** 一台只回答 tapText / ocr 的假设备: 一条连接一请求一行 JSON, 与真桥同一套协议 */
const answerFor = (request) => (request.method === 'tapText'
  ? treeSaysNothing
  : { displayId: 0, screen: 'on', lines: readLines, backend: 'cpu', engine: 'local' })

const channel = createServer((socket) => {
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
await new Promise((listening) => channel.listen(0, '127.0.0.1', listening))
process.env.LW_CHANNEL_ENDPOINT = `127.0.0.1:${channel.address().port}`
process.env.LW_CHANNEL_TOKEN = 'check-phone-actions'

const tapTool = registered.find((tool) => tool.name === 'lw_tap')
const logged = []
const realLog = console.log
let tapAnswer = ''
try {
  console.log = (...parts) => { logged.push(parts.join(' ')) }
  tapAnswer = await tapTool.execute({ text: '设置', displayId: 0, note: 'check-phone-actions' })
} finally {
  console.log = realLog
  channel.close()
  delete process.env.LW_CHANNEL_ENDPOINT
  delete process.env.LW_CHANNEL_TOKEN
}

/** 答案尾巴上那段机器可读的 JSON, 与 lw_ocr 一样放在人读的那几句后面 */
const tapReply = (() => {
  const start = tapAnswer.indexOf('\n{\n')
  return start < 0 ? {} : JSON.parse(tapAnswer.slice(start + 1))
})()
const candidates = Array.isArray(tapReply.candidates) ? tapReply.candidates : []

check.run(
  'lw_tap 找不到名字时回三个候选, 每项带 text / score / bbox (树里没有 + 读屏也没有)',
  candidates.length === 3
    && candidates.every((item) => typeof item.text === 'string' && item.text.length > 0
      && typeof item.score === 'number'
      && Array.isArray(item.bbox) && item.bbox.length === 4
      && item.bbox.every((value) => typeof value === 'number')),
  `got ${JSON.stringify(candidates)}`,
)
check.run(
  'lw_tap 的候选按 score 降序, 而不是把读到的顺序原样倒回去',
  candidates.length === 3
    && candidates.every((item, index) => index === 0 || item.score <= candidates[index - 1].score)
    && candidates.map((item) => item.text).join('|') !== readLines.map((line) => line.text).join('|'),
  `order ${candidates.map((item) => `${item.text}=${item.score}`).join(', ')}`,
)
check.run(
  'lw_tap 的答案把「没找到」换成「最像的这几个」, 并说清一个都没按',
  /closest lines on the screen/.test(tapAnswer)
    && /nothing was pressed/.test(tapAnswer)
    && /lw_tap\(x=\.\.\., y=\.\.\.\)/.test(tapAnswer),
  tapAnswer.split('\n').slice(0, 3).join(' / '),
)
check.run(
  'lw_tap 把候选条数写进日志 (真机 logcat 认这一行)',
  logged.some((line) => line.includes('lw_tap: candidates=3')),
  `logged ${JSON.stringify(logged.slice(-3))}`,
)
check.run(
  'lw_tap 的说明里写明找不到名字会给最像的几行 (#27 的 op 描述)',
  typeof tapTool?.description === 'string'
    && /closest/i.test(tapTool.description)
    && /three/i.test(tapTool.description)
    && /score/i.test(tapTool.description),
  '说明里不写, 模型下一次还是只会重读整屏',
)

/* ── 七、按完这一下先验一次 (2.8.1 落实表 #32) ───────────────────────────── */

/**
 * 这一节量的是 `lw_tap` 的**动作效果核对**: 按下前后各读一次树, 比文本集合与目标那一格的位置
 *
 * 三条真值三种性格, 都要在不接设备的时候量得到:
 *   ① 树一动不动 → `effect=unchanged` 且带三个候选 (刚按过的那一格排掉)
 *   ② 树多了一行   → `effect=changed`, 差额里就是那一行
 *   ③ `verify:"off"` → 与今天**逐字相同** (一个字都不多, 也没有 effect 那一段)
 * 外加那一脚刹车: 同一屏连着两下没变之后, 第三下**不发出去** (设备的 tapText 调用数不涨)
 */

/** 一块"设置"屏: 四行字, 按的是第一行 */
const SETTINGS_SCREEN = [
  { className: 'android.widget.TextView', text: '设置', bounds: [40, 300, 900, 380], clickable: true },
  { className: 'android.widget.TextView', text: '蓝牙', bounds: [40, 400, 900, 480], clickable: true },
  { className: 'android.widget.TextView', text: '位置信息', bounds: [40, 500, 900, 580], clickable: true },
  { className: 'android.widget.TextView', text: '设备连接', bounds: [40, 600, 900, 680], clickable: true },
]

/** 假设备的屏: 这一节按顺序改它, 改完再按一次就是那几种结局 */
let effectScreen = SETTINGS_SCREEN
let effectTaps = 0

/** 按下那一拍屏幕会变成什么 (null = 一动不动): 只有"按下之后才变"才算 changed */
let onPress = null

const effectAnswer = (request) => {
  if (request.method === 'tapText') {
    effectTaps += 1
    const hit = effectScreen.find((node) => node.text === request.text)
    const answer = {
      clicked: true,
      outcome: 'clicked',
      via: 'a11y',
      displayId: 0,
      holdMs: request.holdMs ?? 0,
      long: false,
      matches: hit === undefined ? [] : [{ ...hit, target: hit.bounds }],
    }
    const change = onPress
    onPress = null
    if (typeof change === 'function') change()
    return answer
  }
  if (request.method === 'ui') {
    return {
      enabled: true,
      displayId: 0,
      label: 'Settings',
      package: 'com.android.settings',
      width: 1080,
      height: 2400,
      nodes: effectScreen.map((node, depth) => ({ ...node, target: node.bounds, depth })),
    }
  }
  return { displayId: 0, screen: 'on', lines: [] }
}

const effectChannel = createServer((socket) => {
  socket.setEncoding('utf8')
  let buffer = ''
  socket.on('data', (chunk) => {
    buffer += chunk
    const end = buffer.indexOf('\n')
    if (end < 0) return
    const request = JSON.parse(buffer.slice(0, end))
    socket.write(`${JSON.stringify({ ok: true, result: effectAnswer(request) })}\n`)
  })
})
await new Promise((listening) => effectChannel.listen(0, '127.0.0.1', listening))
process.env.LW_CHANNEL_ENDPOINT = `127.0.0.1:${effectChannel.address().port}`
process.env.LW_CHANNEL_TOKEN = 'check-phone-actions'

/**
 * 按一下, 顺手把这一次的 stdout 收下来 (读数那一行认它)
 *
 * 给了 `session` 就以那一场会话的身份按: 效果那本账按场次分开记, 那一脚刹车只数同一场里连着没
 * 变的那几下, 于是各节各条互不串账
 */
async function press(args, options = {}) {
  const lines = []
  const keep = console.log
  const context = options.session === undefined ? undefined : { agent: { id: options.session } }
  try {
    console.log = (...parts) => { lines.push(parts.join(' ')) }
    const answer = await tapTool.execute({ note: 'check-phone-actions', ...args }, context)
    return { answer, logged: lines }
  } finally {
    console.log = keep
  }
}

/** 答案里 `effect=` 那一段之后的三行候选 (中心可有可无: #37 起一律带上, 旧的写法也认) */
const candidatesOf = (answer) => answer.split('\n')
  .map((line) => /^- "(.+)" at \[(-?\d+,-?\d+,-?\d+,-?\d+)\](?: centre (\d+),(\d+))? score (\d+\.\d+)$/u.exec(line))
  .filter((hit) => hit !== null)
  .map((hit) => ({
    text: hit[1],
    bbox: hit[2],
    score: Number(hit[5]),
    centre: hit[3] === undefined ? null : { x: Number(hit[3]), y: Number(hit[4]) },
  }))

/**
 * 候选的中心必须是它自己 bbox 的中心 (值断言): 只断言"是有限数"时, 中心算错一格照样绿 ——
 * 而回执里那句"下一次按这个点"靠的就是这个数
 */
const centresMatchBoxes = (answer) => {
  const list = candidatesOf(answer)
  return list.length > 0 && list.every((item) => {
    if (item.centre === null) return false
    const [left, top, right, bottom] = item.bbox.split(',').map(Number)
    return Math.abs(item.centre.x - Math.round((left + right) / 2)) <= 1
      && Math.abs(item.centre.y - Math.round((top + bottom) / 2)) <= 1
  })
}

check.run(
  '插件: lw_tap 有 verify 参数, 只有 auto / off 两档 (缺省 auto)',
  JSON.stringify(tapTool?.parameters?.properties?.verify?.enum) === JSON.stringify(['auto', 'off']),
  `got ${JSON.stringify(tapTool?.parameters?.properties?.verify?.enum)}`,
)
check.run(
  '插件: lw_tap 的说明里念到 effect=unchanged 与那一脚刹车 (两件都不许静默)',
  typeof tapTool?.description === 'string'
    && /effect=unchanged/u.test(tapTool.description)
    && /effect=changed/u.test(tapTool.description)
    && /reason=effect-missing/u.test(tapTool.description),
  '说明里不写, 模型读到 unchanged 也不知道该换一条路',
)

// ① 树一动不动: 按出去的那一刻与回读那一刻屏幕一样
const still = await press({ text: '设置', displayId: 0 })
check.run(
  'lw_tap: 树不变 → effect=unchanged, 并且说了"别按同一个地方"',
  /effect=unchanged/u.test(still.answer) && /exactly as it was/u.test(still.answer),
  still.answer.split('\n').slice(-4).join(' / '),
)
check.run(
  'lw_tap: unchanged 时带三个候选, 每项 text / score / bbox, 按分数降序',
  candidatesOf(still.answer).length === 3
    && candidatesOf(still.answer).every((item, index) => index === 0
      || item.score <= candidatesOf(still.answer)[index - 1].score)
    && candidatesOf(still.answer).every((item) => item.bbox.split(',').length === 4),
  `got ${JSON.stringify(candidatesOf(still.answer))}`,
)
check.run(
  'lw_tap: 候选里没有刚按过的那一格 (再按同一个地方正是要治的病)',
  candidatesOf(still.answer).every((item) => item.text !== '设置'),
  `got ${JSON.stringify(candidatesOf(still.answer).map((item) => item.text))}`,
)
check.run(
  'lw_tap: unchanged 与刹车那两处的候选也带中心 (值断言: 中心 = 自己 bbox 的中心, backlog)',
  candidatesOf(still.answer).length === 3 && centresMatchBoxes(still.answer),
  `got ${JSON.stringify(candidatesOf(still.answer))}`,
)
check.run(
  'lw_tap 把核对结果写进日志 (真机 stdout 认这一行)',
  still.logged.some((line) => line.includes('lw_tap: effect=unchanged candidates=3')),
  `logged ${JSON.stringify(still.logged)}`,
)

// ② 树多了一行: 差额里出现的就是那一行 (变化发生在按下那一拍, 不是按之前)
effectScreen = SETTINGS_SCREEN
onPress = () => {
  effectScreen = [...SETTINGS_SCREEN, {
    className: 'android.widget.TextView', text: '已连接', bounds: [40, 700, 900, 780], clickable: false,
  }]
}
const moved = await press({ text: '设置', displayId: 0 })
check.run(
  'lw_tap: 树变一行 → effect=changed, 差额里就是那一行',
  /effect=changed/u.test(moved.answer)
    && moved.answer.split('\n').filter((line) => /^ {2}\+ /u.test(line)).length === 1
    && /^ {2}\+ "已连接"$/mu.test(moved.answer),
  moved.answer.split('\n').slice(-3).join(' / '),
)

// ③ verify=off: 与今天逐字相同 (回执一个 effect 字都没有)
effectScreen = SETTINGS_SCREEN
const plain = await press({ text: '设置', displayId: 0, verify: 'off' })
check.run(
  'lw_tap: verify=off 与今天逐字相同 (一个字都不多)',
  plain.answer === 'pressed android.widget.TextView "设置" on displayId 0 by its own click action'
    + ' - "check-phone-actions"',
  `got ${JSON.stringify(plain.answer)}`,
)
check.run(
  'lw_tap: verify=off 不记那一笔账 (日志里没有 effect=)',
  plain.logged.every((line) => !line.includes('lw_tap: effect=')),
  `logged ${JSON.stringify(plain.logged)}`,
)

// ④ 那一脚刹车: 同一屏连着两下没变, 第三下不发出去
effectScreen = SETTINGS_SCREEN
onPress = null
const tapsBefore = effectTaps
const first = await press({ text: '设置', displayId: 0 })
const second = await press({ text: '设置', displayId: 0 })
const third = await press({ text: '设置', displayId: 0 })
check.run(
  'lw_tap: 连着两下 unchanged 之后第三下不发 (设备那一侧 tapText 调用数只涨 2)',
  effectTaps - tapsBefore === 2
    && /effect=unchanged/u.test(first.answer)
    && /effect=unchanged/u.test(second.answer),
  `got ${effectTaps - tapsBefore} press(es)`,
)
check.run(
  'lw_tap: 第三下回 reason=effect-missing, 并给出换一条路的那三个候选',
  /reason=effect-missing/u.test(third.answer)
    && /not pressed/u.test(third.answer)
    && candidatesOf(third.answer).length === 3,
  third.answer.split('\n').slice(0, 2).join(' / '),
)
check.run(
  'lw_tap: 刹车那三个候选也带中心 (与 unchanged 那一路同一个格式, backlog)',
  candidatesOf(third.answer).length === 3 && centresMatchBoxes(third.answer),
  `got ${JSON.stringify(candidatesOf(third.answer))}`,
)
check.run(
  'lw_tap: 屏真的变了就放行 (刹车不会把一场探索关死)',
  await (async () => {
    // 屏幕先换一屏 (应用自己更新了), 再按下时又变了一次
    effectScreen = [...SETTINGS_SCREEN, {
      className: 'android.widget.TextView', text: '好了', bounds: [40, 800, 900, 880], clickable: true,
    }]
    onPress = () => {
      effectScreen = [...effectScreen, {
        className: 'android.widget.TextView', text: '已同步', bounds: [40, 900, 900, 980], clickable: false,
      }]
    }
    const answer = await press({ text: '设置', displayId: 0 })
    return /effect=changed/u.test(answer.answer) && !/reason=effect-missing/u.test(answer.answer)
  })(),
  '屏幕换了一屏之后, 下一次按就照常发出去并核对',
)

effectChannel.close()
delete process.env.LW_CHANNEL_ENDPOINT
delete process.env.LW_CHANNEL_TOKEN

/* ── 八、按下去之前先证明按的是对的那个 (2.8.1 落实表 #37) ─────────────────── */

/**
 * 这一节量的是 `lw_tap` 的**动作前置校验**与**定点恢复**, 一条都不需要设备
 *
 * 六条真值:
 *   ① 按点按带 expect, 点上却是别的控件 → 一次触摸都不发 (anchor-mismatch + 实测标签 + 最近控件的中心)
 *   ② 同一个点 expect 对得上 → 恰好一次触摸, 回 anchor=confirmed
 *   ③ `verify:"off"` → 即使 expect 对不上也照发 (与 #32 那档"逐字退回"同一条)
 *   ④ 按名字同名分不开 → 回候选, 一次触摸都不发 (skip=ambiguous)
 *   ⑤ 命中区短边 < 48px → skip=small; 被别的控件盖住 → skip=occluded, 两次都不发触摸
 *   ⑥ 失败后的三档恢复: `recover=reread|reanchor|giveup` 各一行读数, 而且**只按过一次**
 */

/** 一棵树 (只有这几格有名字, 都画在 1080x2400 上); `target` 是"按下去落在哪一格", 缺省就是它自己 */
const treeOf = (rows) => rows.map((row) => ({
  className: 'android.widget.TextView',
  text: row.text,
  bounds: row.bounds,
  clickable: row.clickable !== false,
  ...(Array.isArray(row.target) ? { target: row.target } : {}),
}))

const SETTINGS_ROWS = [
  { text: '设置', bounds: [40, 300, 900, 380] },
  { text: '蓝牙', bounds: [40, 400, 900, 480] },
  { text: '位置信息', bounds: [40, 500, 900, 580] },
]

/** 假设备的屏: 这一节按顺序改它 */
let preRows = SETTINGS_ROWS
let preLines = []
/** 树读不回来那一档 (恢复的 giveup 用) */
let preTreeReadable = true
/** 设备的触摸次数: `tap` 一定算, `tapText` 只有真的按下去 (clicked) 才算 */
let preTouches = 0
/** 按下那一拍设备会顺手做的事 (改屏 / 约一个晚到的变化) */
let preOnPress = null

const preAnswer = (request) => {
  if (request.method === 'ui') {
    if (!preTreeReadable) return { enabled: false, error: 'the accessibility service went away' }
    return {
      enabled: true,
      displayId: 0,
      label: 'Settings',
      width: 1080,
      height: 2400,
      nodes: treeOf(preRows).map((node, depth) => ({ ...node, target: node.target ?? node.bounds, depth })),
    }
  }
  if (request.method === 'ocr') {
    return { displayId: 0, screen: 'on', lines: preLines, backend: 'cpu', engine: 'local' }
  }
  const runPress = () => {
    const change = preOnPress
    preOnPress = null
    if (typeof change === 'function') change()
  }
  if (request.method === 'tapText') {
    const hit = preRows.find((row) => row.text === request.text)
    if (hit === undefined) {
      runPress()
      return { clicked: false, outcome: 'none', via: 'a11y', displayId: 0, matches: [] }
    }
    preTouches += 1
    runPress()
    return {
      clicked: true,
      outcome: 'clicked',
      via: 'a11y',
      displayId: 0,
      holdMs: request.holdMs ?? 0,
      long: false,
      matches: [{ ...hit, target: hit.target ?? hit.bounds }],
    }
  }
  if (request.method === 'tap') {
    preTouches += 1
    runPress()
    return { tapped: true, displayId: 0, x: request.x, y: request.y, screen: 'on' }
  }
  return { displayId: 0, screen: 'on', lines: [] }
}

const preChannel = createServer((socket) => {
  socket.setEncoding('utf8')
  let buffer = ''
  socket.on('data', (chunk) => {
    buffer += chunk
    const end = buffer.indexOf('\n')
    if (end < 0) return
    const request = JSON.parse(buffer.slice(0, end))
    socket.write(`${JSON.stringify({ ok: true, result: preAnswer(request) })}\n`)
  })
})
await new Promise((listening) => preChannel.listen(0, '127.0.0.1', listening))
process.env.LW_CHANNEL_ENDPOINT = `127.0.0.1:${preChannel.address().port}`
process.env.LW_CHANNEL_TOKEN = 'check-phone-actions'

/** 答案尾巴上那段机器可读的 JSON (与前面几节同一个认法) */
const replyOf = (answer) => {
  const start = answer.indexOf('\n{\n')
  if (start < 0) return {}
  try {
    return JSON.parse(answer.slice(start + 1))
  } catch {
    return {}
  }
}

// ① 按点按带 expect, 点上却是"设置"
preRows = SETTINGS_ROWS
preLines = []
preTouches = 0
const mismatch = await press({ displayId: 0, x: 500, y: 340, expect: '蓝牙' }, { session: 'pre-mismatch' })
check.run(
  '前置校验: 按点按带 expect 而点上是别的控件 → 一次触摸都不发',
  preTouches === 0,
  `got ${preTouches} touch(es) for ${JSON.stringify(mismatch.answer.split('\n')[0])}`,
)
check.run(
  '前置校验: 对不上时报 reason=anchor-mismatch, 并说清点上实际是什么',
  /reason=anchor-mismatch/u.test(mismatch.answer) && /"设置"/u.test(mismatch.answer),
  mismatch.answer.split('\n').slice(0, 2).join(' / '),
)
check.run(
  '前置校验: 答案带最近控件的 bbox 中心 (下一次按落在那里), JSON 里也有一份',
  /centre 470,440/u.test(mismatch.answer)
    && replyOf(mismatch.answer).reason === 'anchor-mismatch'
    && replyOf(mismatch.answer).found === '设置'
    && JSON.stringify(replyOf(mismatch.answer).closest?.center) === JSON.stringify({ x: 470, y: 440 }),
  `json ${JSON.stringify(replyOf(mismatch.answer).closest ?? null)}`,
)

// ② 同一个点, expect 对得上
preTouches = 0
const confirmed = await press({ displayId: 0, x: 500, y: 340, expect: '设置' }, { session: 'pre-confirmed' })
check.run(
  '前置校验: expect 对得上时恰好一次触摸, 回 anchor=confirmed',
  preTouches === 1 && /anchor=confirmed/u.test(confirmed.answer),
  `got ${preTouches} touch(es), ${JSON.stringify(confirmed.answer.split('\n')[0])}`,
)

// ③ verify=off: 与今天逐字相同的那条路, expect 不参与
preTouches = 0
const off = await press({ displayId: 0, x: 500, y: 340, expect: '蓝牙', verify: 'off' }, { session: 'pre-off' })
check.run(
  '前置校验: verify=off 时 expect 对不上也照发 (逐字退回 #32 之前那条路)',
  preTouches === 1 && !/anchor=/u.test(off.answer) && !/reason=anchor-mismatch/u.test(off.answer),
  `got ${preTouches} touch(es), ${JSON.stringify(off.answer.split('\n')[0])}`,
)

// ④ 按名字: 同名三行、分数分不开 → 回候选, 不点
preRows = []
preLines = [
  { text: '设置', score: 0.90, box: [100, 300, 460, 360], center: [280, 330] },
  { text: '设置', score: 0.88, box: [100, 500, 460, 560], center: [280, 530] },
  { text: '设置', score: 0.86, box: [100, 700, 460, 760], center: [280, 730] },
]
preTouches = 0
const ambiguous = await press({ source: 'ocr', text: '设置', displayId: 0 }, { session: 'pre-ambiguous' })
check.run(
  '前置校验: 同名分不开时一次触摸都不发, 答案说清 skip=ambiguous',
  preTouches === 0 && /skip=ambiguous/u.test(ambiguous.answer),
  `got ${preTouches} touch(es), ${JSON.stringify(ambiguous.answer.split('\n')[0])}`,
)
check.run(
  '前置校验: 分不开时按 #27 的三候选格式回三条, 每项 text / score / bbox / center',
  (() => {
    const candidates = replyOf(ambiguous.answer).candidates ?? []
    return candidates.length === 3 && candidates.every((one) => typeof one.text === 'string'
      && typeof one.score === 'number'
      && Array.isArray(one.bbox) && one.bbox.length === 4
      && typeof one.center?.x === 'number' && typeof one.center?.y === 'number')
  })(),
  `got ${JSON.stringify(replyOf(ambiguous.answer).candidates ?? null)}`,
)

// ⑤ 命中区短边 < 48 → skip=small (小图标那一档); 被别的控件盖住 → skip=occluded
preRows = [{ text: '设置', bounds: [40, 300, 80, 340] }]
preLines = []
preTouches = 0
const small = await press({ text: '设置', displayId: 0 }, { session: 'pre-small' })
check.run(
  '前置校验: 命中区 40x40 < TAP_MIN_SIDE → skip=small, 不发触摸',
  preTouches === 0 && /skip=small/u.test(small.answer) && replyOf(small.answer).skip === 'small',
  `got ${preTouches} touch(es), ${JSON.stringify(small.answer.split('\n')[0])}`,
)

preRows = [...SETTINGS_ROWS, { text: '广告弹窗', bounds: [200, 320, 600, 360] }]
preLines = []
preTouches = 0
const covered = await press({ text: '设置', displayId: 0 }, { session: 'pre-covered' })
check.run(
  '前置校验: 要按的那一点上盖着别的控件 → skip=occluded, 不发触摸',
  preTouches === 0 && /skip=occluded/u.test(covered.answer)
    && /"广告弹窗"/u.test(covered.answer)
    && replyOf(covered.answer).skip === 'occluded',
  `got ${preTouches} touch(es), ${JSON.stringify(covered.answer.split('\n')[0])}`,
)

// ⑥ 失败后的三档恢复: reread / reanchor / giveup, 每档一行 `LwTap: recover=`, 而且只按过一次
preRows = SETTINGS_ROWS
preLines = []
preTreeReadable = true
preTouches = 0
preOnPress = () => {
  // 晚到的一拍: 按下 300ms 那一刻还没变, 恢复的重读 (600ms) 才看得见
  setTimeout(() => { preRows = [...SETTINGS_ROWS, { text: '已连接', bounds: [40, 700, 900, 780] }] }, 400)
}
const reread = await press({ text: '设置', displayId: 0 }, { session: 'pre-reread' })
check.run(
  '恢复 ①: 慢一拍的界面 → recover=reread (再看一眼就认了), 没有第二次触摸',
  /recover=reread/u.test(reread.answer)
    && reread.logged.some((line) => line.includes('LwTap: recover=reread'))
    && preTouches === 1,
  `got ${preTouches} touch(es), ${JSON.stringify(reread.logged.slice(-3))}`,
)

// backlog (第三轮): recover=reread 是"慢一拍的成功", 账上必须记成 changed —— 点按层的 streak 与
// lw_explore 的停判看的是同一个 effect。没这一格时, 前一下 reread + 一下 really-unchanged 就凑够 2,
// 第三下会被刹车拦掉 (这一条在修复前必红: preTouches 只到 2)
preRows = SETTINGS_ROWS
preOnPress = () => {
  setTimeout(() => { preRows = [...SETTINGS_ROWS, { text: '已连接', bounds: [40, 700, 900, 780] }] }, 400)
  setTimeout(() => { preRows = SETTINGS_ROWS }, 1300)
}
preTouches = 0
const lateFirst = await press({ text: '设置', displayId: 0 }, { session: 'pre-reread-account' })
await new Promise((resume) => setTimeout(resume, 1100))
const plainSecond = await press({ text: '设置', displayId: 0 }, { session: 'pre-reread-account' })
const plainThird = await press({ text: '设置', displayId: 0 }, { session: 'pre-reread-account' })
check.run(
  'backlog: 前一下是 recover=reread 不算「没变」—— 再来一下 unchanged, 第三下照发',
  /recover=reread/u.test(lateFirst.answer)
    && /effect=unchanged/u.test(plainSecond.answer)
    && preTouches === 3
    && !/reason=effect-missing/u.test(plainThird.answer),
  `got ${preTouches} touch(es), ${JSON.stringify(plainThird.answer.split('\n')[0])}`,
)
preOnPress = null
preRows = SETTINGS_ROWS

preRows = SETTINGS_ROWS
preOnPress = null
preTouches = 0
const reanchor = await press({ text: '设置', displayId: 0 }, { session: 'pre-reanchor' })
check.run(
  '恢复 ②: 屏没变但目标还在 → recover=reanchor, 交回它现在的中心, 不重放',
  /recover=reanchor/u.test(reanchor.answer)
    && /centre 470,340/u.test(reanchor.answer)
    && reanchor.logged.some((line) => line.includes('LwTap: recover=reanchor'))
    && preTouches === 1,
  `got ${preTouches} touch(es), ${JSON.stringify(reanchor.logged.slice(-3))}`,
)

preRows = SETTINGS_ROWS
preOnPress = null
preTouches = 0
const giveup = await press({ displayId: 0, x: 540, y: 1600 }, { session: 'pre-giveup' })
check.run(
  '恢复 ③: 空白处按了一下、屏没变也没有可重锚的目标 → recover=giveup',
  /recover=giveup/u.test(giveup.answer)
    && giveup.logged.some((line) => line.includes('LwTap: recover=giveup'))
    && preTouches === 1,
  `got ${preTouches} touch(es), ${JSON.stringify(giveup.logged.slice(-3))}`,
)

/* ── 八之二、轮内审查那几条必修的端到端读数 (2.8.1 #37 重派) ───────────────── */

/**
 * 上一轮审查判 request-changes, 七条 major + 一条 minor; 这一节钉其中能在假设备上量的那几条:
 *   必修 1: expect 对得上就不许被短边闸拦掉 (一行 14sp 的字短边只有 40px)
 *   必修 2: 同名两处时重锚交回"按过的那一处"
 *   必修 3: 树读不回来 (effect=unknown) 不跑恢复, 也不出 `LwTap: recover=`
 *   必修 5: verify=off 同名多行仍是 0 次触摸, 文案逐字照旧
 *   必修 6: 分数差看 closenessScore, 不是 OCR 置信
 *   必修 7: 点在行内子文本上而 expect 是整行名字 → 对得上
 *   归档: 回执里不写 displayId undefined
 *   契约闭环: anchor-mismatch 交回的最近控件中心再按一次 → anchor=confirmed
 */

// 必修 1: 命中区短边 40px < 48, 但 expect 对得上 → 照按一次
preRows = [{ text: '设置', bounds: [40, 300, 900, 340] }]
preLines = []
preTouches = 0
const thin = await press({ displayId: 0, x: 500, y: 320, expect: '设置' }, { session: 'pre-thin' })
check.run(
  '必修 1: expect 对得上而那一格只有 40px 高 → 照按一次 (按点按不量短边)',
  preTouches === 1 && /anchor=confirmed/u.test(thin.answer) && !/skip=small/u.test(thin.answer),
  `got ${preTouches} touch(es), ${JSON.stringify(thin.answer.split('\n')[0])}`,
)

// 必修 5: verify=off 同名多行 —— 副作用与文案都逐字退回 #37 之前
preRows = []
preLines = [
  { text: '设置', score: 0.90, box: [100, 300, 460, 360] },
  { text: '设置', score: 0.88, box: [100, 500, 460, 560] },
]
preTouches = 0
const offRows = await press({ source: 'ocr', text: '设置', displayId: 0, verify: 'off' }, { session: 'pre-off-rows' })
check.run(
  '必修 5: verify=off 时同名多行 0 次触摸, 文案逐字照旧 (没有 skip=ambiguous 这一档)',
  preTouches === 0
    && !/skip=/u.test(offRows.answer)
    && offRows.answer.startsWith('2 lines on the screen say that, so nothing was pressed: "设置"'
      + ' at [100,300,460,360], "设置" at [100,500,460,560]. Press the one you meant with'
      + ' lw_tap(x=..., y=...) at its centre.'),
  `got ${preTouches} touch(es), ${JSON.stringify(offRows.answer.slice(0, 80))}`,
)

// 必修 6: 一行糊的与一行清楚的都含这个名字 —— 分数差量的是像不像, 不是识别置信
preRows = []
preLines = [
  { text: '已连接', score: 0.40, box: [100, 300, 460, 360] },
  { text: '连接 与共享', score: 0.95, box: [100, 500, 460, 560] },
]
preTouches = 0
const blurred = await press({ source: 'ocr', text: '连接', displayId: 0 }, { session: 'pre-blurred' })
check.run(
  '必修 6: 置信差 0.55 但两行都只是"含这个名字" → 分不开, 0 次触摸 (不按最清楚那行猜)',
  preTouches === 0 && /skip=ambiguous/u.test(blurred.answer),
  `got ${preTouches} touch(es), ${JSON.stringify(blurred.answer.split('\n')[0])}`,
)

// 必修 3: 树读不回来 —— effect=unknown 既不判停也不跑恢复
preRows = SETTINGS_ROWS
preLines = []
preTreeReadable = false
preTouches = 0
const unread = await press({ displayId: 0, x: 540, y: 1600 }, { session: 'pre-unread' })
check.run(
  '必修 3: 树读不回来 → effect=unknown, 不跑恢复 (没有 recover= 那一行), 只按过一次',
  preTouches === 1
    && /effect=unknown/u.test(unread.answer)
    && !/recover=/u.test(unread.answer)
    && unread.logged.every((line) => !line.includes('LwTap: recover=')),
  `got ${preTouches} touch(es), ${JSON.stringify(unread.logged.slice(-3))}`,
)
preTreeReadable = true

// 必修 2: 屏上两处同名, 按的是下面那一处 → 重锚要交回下面那一处的中心
preRows = [
  { text: '设置', bounds: [40, 300, 900, 380] },
  { text: '设置', bounds: [40, 1200, 900, 1280] },
]
preLines = []
preTouches = 0
const lower = await press({ displayId: 0, x: 500, y: 1240 }, { session: 'pre-lower' })
check.run(
  '必修 2: 同名两处按的是下面那处 → recover=reanchor 交回 470,1240 (不是最上面那处)',
  preTouches === 1
    && /recover=reanchor/u.test(lower.answer)
    && /centre 470,1240/u.test(lower.answer)
    && lower.logged.some((line) => line.includes('LwTap: recover=reanchor anchor=470,1240')),
  `got ${preTouches} touch(es), ${JSON.stringify(lower.logged.slice(-3))}`,
)

// 必修 7: 点在一行里的子文本上, expect 给的是整行名字 (行名的文字框比命中区窄 —— 真机列表行就是这样)
preRows = [
  { text: '蓝牙', bounds: [40, 400, 460, 480], target: [40, 400, 900, 480] },
  { text: '已连接', bounds: [700, 410, 880, 470], target: [40, 400, 900, 480] },
]
preLines = []
preTouches = 0
const inline = await press({ displayId: 0, x: 750, y: 440, expect: '蓝牙' }, { session: 'pre-inline' })
check.run(
  '必修 7: 点在行内子文本上而 expect 是整行名字 → anchor=confirmed, 照按一次',
  preTouches === 1 && /anchor=confirmed/u.test(inline.answer) && !/anchor-mismatch/u.test(inline.answer),
  `got ${preTouches} touch(es), ${JSON.stringify(inline.answer.split('\n')[0])}`,
)

// 归档: 回执里不写 displayId undefined (调用方省掉 displayId 那条路)
preRows = [{ text: '设置', bounds: [40, 300, 80, 340] }]
preLines = []
preTouches = 0
const bare = await press({ text: '设置' }, { session: 'pre-bare' })
check.run(
  '归档: 回执里那块屏写成读数 (displayId 0), 不是 undefined',
  preTouches === 0 && /displayId 0/u.test(bare.answer) && !/undefined/u.test(bare.answer),
  `got ${JSON.stringify(bare.answer.split('\n')[0])}`,
)

// 契约闭环: 把 anchor-mismatch 交回的最像控件中心再传回 lw_tap 一次, 读出 anchor=confirmed
preRows = SETTINGS_ROWS
preLines = []
preTouches = 0
const again = await press({ displayId: 0, x: 500, y: 340, expect: '蓝牙' }, { session: 'pre-loop-1' })
const loopCentre = replyOf(again.answer).closest?.center ?? null
preTouches = 0
const looped = await press({
  displayId: 0, x: loopCentre?.x, y: loopCentre?.y, expect: '蓝牙',
}, { session: 'pre-loop-2' })
check.run(
  '契约闭环: mismatch 交回的 centre 再按一次 → anchor=confirmed (0→1 次触摸)',
  replyOf(again.answer).reason === 'anchor-mismatch'
    && JSON.stringify(loopCentre) === JSON.stringify({ x: 470, y: 440 })
    && preTouches === 1
    && /anchor=confirmed/u.test(looped.answer),
  `centre ${JSON.stringify(loopCentre)}, got ${preTouches} touch(es),`
    + ` ${JSON.stringify(looped.answer.split('\n')[0])}`,
)

// 第二轮必修 B: 两行文本逐字相同、置信 0.15 vs 0.95 → 仍分不开 (gap 只比"像不像")
preRows = []
preLines = [
  { text: '设置', score: 0.15, box: [100, 300, 460, 360] },
  { text: '设置', score: 0.95, box: [100, 500, 460, 560] },
]
preTouches = 0
const sameText = await press({ source: 'ocr', text: '设置', displayId: 0 }, { session: 'pre-same-text' })
check.run(
  '必修 B: 同名两行文本相同时, 置信 0.15 vs 0.95 也 0 次触摸 (gap 只比像不像)',
  preTouches === 0 && /skip=ambiguous/u.test(sameText.answer),
  `got ${preTouches} touch(es), ${JSON.stringify(sameText.answer.split('\n')[0])}`,
)

// 第二轮必修 C: 容器的 target 盖住子按钮, expect 写容器名 → 不按
preRows = [
  { text: '更多设置', bounds: [0, 100, 1080, 200], target: [0, 100, 1080, 200] },
  { text: '更多', bounds: [880, 110, 1060, 190], target: [880, 110, 1060, 190] },
]
preLines = []
preTouches = 0
const coveredExpect = await press({ displayId: 0, x: 950, y: 150, expect: '更多设置' }, { session: 'pre-more' })
check.run(
  '必修 C: 容器 target 盖住子按钮时 expect 写容器名 → anchor-mismatch, 0 次触摸',
  preTouches === 0
    && /reason=anchor-mismatch/u.test(coveredExpect.answer)
    && replyOf(coveredExpect.answer).found === '更多',
  `got ${preTouches} touch(es), found=${JSON.stringify(replyOf(coveredExpect.answer).found)}`,
)

// 降验收 (2026-11-22): 列表行 —— 行名的文字框很小而 target 是整行, 行内子文本的 target 也是整行
preRows = [
  { text: '蓝牙', bounds: [40, 400, 460, 480], target: [40, 400, 900, 480] },
  { text: '已连接', bounds: [700, 410, 880, 470], target: [40, 400, 900, 480] },
]
preLines = []
preTouches = 0
const inRow = await press({ displayId: 0, x: 750, y: 440, expect: '蓝牙' }, { session: 'pre-in-row' })
check.run(
  '降验收: 行名 + 行内具名子文本 (两者 target 都是整行) → anchor=confirmed, 按一次',
  preTouches === 1 && /anchor=confirmed/u.test(inRow.answer) && !/anchor-mismatch/u.test(inRow.answer),
  `got ${preTouches} touch(es), ${JSON.stringify(inRow.answer.split('\n')[0])}`,
)

// backlog (第三轮): namedAt 已删 —— 按名字那条路只在唯一命中时才按, 恢复那一屏与按之前是同一份树,
// 同一个名字挑不出第二处。所以这里量的是"唯一命中时重锚交回的就是它", 另加一条反向: 两格同名而
// target 不同时一次都不按 (否则删掉 namedAt 等于放宽了"同名不猜")
preRows = [
  { text: '设置', bounds: [40, 300, 500, 380], target: [40, 300, 900, 380] },
  { text: '设置', bounds: [520, 300, 880, 380], target: [40, 300, 900, 380] },
]
preLines = []
preTouches = 0
const namedShared = await press({ text: '设置', displayId: 0 }, { session: 'pre-named-shared' })
check.run(
  'backlog: 按名字唯一命中 → 按一次, 重锚交回那颗 target 的中心 470,340 (namedAt 已删)',
  preTouches === 1
    && /recover=reanchor/u.test(namedShared.answer)
    && /centre 470,340/u.test(namedShared.answer)
    && namedShared.logged.some((line) => line.includes('LwTap: recover=reanchor anchor=470,340')),
  `got ${preTouches} touch(es), ${JSON.stringify(namedShared.logged.slice(-3))}`,
)

preRows = [
  { text: '设置', bounds: [40, 300, 500, 380], target: [40, 300, 500, 380] },
  { text: '设置', bounds: [40, 600, 900, 680], target: [40, 600, 900, 680] },
]
preLines = []
preTouches = 0
const namedSplit = await press({ text: '设置', displayId: 0 }, { session: 'pre-named-split' })
check.run(
  'backlog: 两格同名而 target 不同 → 0 次触摸 + skip=ambiguous (静默不猜)',
  preTouches === 0 && /skip=ambiguous/u.test(namedSplit.answer),
  `got ${preTouches} touch(es), ${JSON.stringify(namedSplit.answer.split('\n')[0])}`,
)

// backlog 2: 同时给 text 与 expect 不再静默丢掉那份期望
preRows = SETTINGS_ROWS
preLines = []
preTouches = 0
let refused = ''
try {
  await press({ text: '设置', expect: '蓝牙', displayId: 0 }, { session: 'pre-both' })
} catch (error) {
  refused = String(error?.message ?? error)
}
check.run(
  'backlog: 同时给 text 与 expect 时报错, 一次触摸都不发',
  /expect belongs to a press by point/u.test(refused) && preTouches === 0,
  `got ${JSON.stringify(refused)} / ${preTouches} touch(es)`,
)

preChannel.close()
delete process.env.LW_CHANNEL_ENDPOINT
delete process.env.LW_CHANNEL_TOKEN

/* ── 九、触摸脚本: 建 / 列 / 跑 / 删 (2.8.1 落实表 #54) ──────────────────────── */

/**
 * 这一节量的是 `lw_script` 那张真值表, 不接设备也全部成立:
 *
 *   ① 建两份各自独立 (两个文件, 名字不串)
 *   ② 跑一份 3 步 → 顺序全绿, 3 条逐步回执, 设备按 tap / swipe / key 的顺序收到
 *   ③ 第 2 步失败 → `stoppedAt=2`, 第 3 步一次都没发
 *   ④ 按了个没反应的地方 (错误坐标那一档) → `stoppedAt=1`, 后续步骤没跑
 *   ⑤ dryrun 一步都不调 (零次桥请求), 32 步边界也在这里
 *   ⑥ 超 32 步被拒, 正好 32 步可以
 *   ⑦ list 列全, delete 只删一份, 另一份还能跑
 *   ⑧ 一次 run 只碰被点名的那一份
 *
 * 轮内审查 (2026-11-25) 那几条也各有一条真值:
 *   ⑨ 每一步都过派发层那几道闸 —— 主动场 full 档跑 3 步 → 审计 3 行 (lw_tap / lw_swipe / lw_key)
 *   ⑩ 主动场 remind 档 → 第 1 步就被拒, 一次桥调用都不发 (不是"整份只算 1 步就绕过去")
 *   ⑪ 屏睡着 (screen=off) → 那一步算没成, 后面的不跑 (swipe 与 verify:off 的点按都量)
 *   ⑫ 一次只跑一份: 第一份还在跑时第二份当场被拒
 *   ⑬ 预算到点不再等这一步 (硬闸, 不是每步之间才核一次)
 *   ⑭ 凭据形状的 type 文字不许落盘 (脚本是明文 JSON)
 *   ⑮ 屏上写的字 / 输入框里回显的字正好带着 effect=unchanged / skip= 不算失败
 *   ⑯ 本机 %TEMP% 不可写时整份判据不许跟着崩: 临时目录按候选链找
 *
 * 脚本目录落在 [`checkHome`] 里 (整个进程共用一份 DSH_HOME), 由 exit 钩子整棵删掉 —— 这一节不留产物
 */

const scriptTool = registered.find((tool) => tool.name === 'lw_script')

// ⑯ 候选链本身也量一遍: 第一档是一个"建不了"的路径 (父级是文件), 第二档才写得进去
const lwtmpBase = join(repoRoot, '.lwtmp')
const lwtmpExisted = existsSync(lwtmpBase)
const probeHome = mkdtempPreferring(
  [join(repoRoot, 'README.md', 'never-a-directory'), tmpdir(), lwtmpBase],
  'lw-script-probe-',
)
check.run(
  'lw_script: 临时目录按候选链找 —— 第一档写不了就换下一档 (TMPDIR 不可写时整份判据也不许崩)',
  probeHome !== null && existsSync(probeHome),
  `got ${JSON.stringify(probeHome)}`,
)
if (probeHome !== null) rmSync(probeHome, { recursive: true, force: true })
if (!lwtmpExisted) {
  try {
    rmSync(lwtmpBase, { force: true })
  } catch {
    // 非空就不动它
  }
}

/** 一台记账的假设备: 每次请求按方法名记一笔, 点按之后树里多一行 (与 #32 的 changed 同一套) */
let scriptCalls = []
let scriptRows = []
let scriptRefuse = ''
let scriptQuiet = false
/** 这一台设备的屏状态: `off` 就是"睡着, 收下事件却什么也不做" */
let scriptScreen = 'on'
/** 读屏那一路回哪几行 (等字 / 回显那几条自己摆) */
let scriptOcrLines = [{ text: '已完成', box: [40, 400, 500, 480], center: [270, 440], score: 0.95 }]
/** 某条桥方法晚多少毫秒才回 (预算到点 / 取消那一刻"还在路上"的那一步) */
let scriptDelayMs = 0
let scriptDelayMethod = ''

const scriptAnswer = (request) => {
  scriptCalls.push(request.method)
  if (scriptRefuse !== '' && request.method === scriptRefuse) return null
  if (request.method === 'ui') {
    return {
      enabled: true,
      displayId: 0,
      label: 'Settings',
      package: 'com.android.settings',
      width: 1080,
      height: 2460,
      nodes: [
        { text: '设置', bounds: [40, 200, 900, 280], clickable: true, target: [40, 200, 900, 280] },
        ...scriptRows,
      ],
    }
  }
  if (request.method === 'tap') {
    if (!scriptQuiet) {
      scriptRows = [...scriptRows, {
        text: `已按 ${scriptRows.length + 1}`,
        bounds: [40, 700 + scriptRows.length * 80, 900, 760 + scriptRows.length * 80],
        clickable: false,
      }]
    }
    return { tapped: true, displayId: 0, x: request.x, y: request.y, holdMs: 0, screen: scriptScreen }
  }
  if (request.method === 'swipe') {
    return { swiped: true, displayId: 0, durationMs: request.durationMs ?? 300, screen: scriptScreen }
  }
  if (request.method === 'key') {
    return {
      key: 'BACK', code: 4, displayId: 0, label: 'BACK', longPress: false, holdMs: 0,
      // 与 PrivilegedBridge.kt 那份回执同一格 (审查 blocker ①: 假设备不许自补真机没有的格)
      screen: scriptScreen,
    }
  }
  if (request.method === 'type') {
    return {
      written: String(request.text ?? '').length,
      via: 'field',
      field: { className: 'EditText', bounds: [40, 300, 900, 380] },
      text: String(request.text ?? ''),
      displayId: 0,
      label: 'Settings',
      screen: scriptScreen,
    }
  }
  if (request.method === 'ocr') {
    return { displayId: 0, screen: scriptScreen, lines: scriptOcrLines }
  }
  if (request.method === 'gesture') {
    // `lw_gesture` 是 simpleTool: 整份 JSON 就是它的答案 (没有 text 那一格)
    return { displayId: 0, fingers: 1, durationMs: request.durationMs ?? 300, screen: scriptScreen }
  }
  return { displayId: 0, screen: scriptScreen }
}

const scriptServer = createServer((socket) => {
  socket.setEncoding('utf8')
  let buffer = ''
  socket.on('data', (chunk) => {
    buffer += chunk
    const end = buffer.indexOf('\n')
    if (end < 0) return
    const request = JSON.parse(buffer.slice(0, end))
    const result = scriptAnswer(request)
    const payload = `${JSON.stringify(result === null
      ? { ok: false, error: 'the device refused this one' }
      : { ok: true, result })}\n`
    // 那一步"已经发出去、还在路上": 预算到点 / 取消之后判据要等它落地才收手
    if (scriptDelayMs > 0 && request.method === scriptDelayMethod) {
      setTimeout(() => {
        try {
          socket.write(payload)
        } catch {
          // 对端已经走了
        }
      }, scriptDelayMs)
      return
    }
    socket.write(payload)
  })
})
await new Promise((listening) => scriptServer.listen(0, '127.0.0.1', listening))

/** 这一节的 home 就是 [`checkHome`] (整个进程共用一份): 脚本 / 账 / `sim.json` 都落在它下面 */
const scriptHome = checkHome
process.env.DSH_HOME = scriptHome
process.env.LW_CHANNEL_ENDPOINT = `127.0.0.1:${scriptServer.address().port}`
process.env.LW_CHANNEL_TOKEN = 'check-phone-actions'

/**
 * 跑一次 `lw_script`, 顺手把 stdout 收下来 (真机 logcat 认那几行逐步回执)
 *
 * `options.context` 给整份会话身份 (主动场那两条要 `agent.session.meta.agentPreset`);
 * `options.session` 只是 id 的简写
 */
async function script(args, options = {}) {
  const lines = []
  const keep = console.log
  const context = options.context
    ?? (options.session === undefined ? undefined : { agent: { id: options.session } })
  try {
    console.log = (...parts) => { lines.push(parts.join(' ')) }
    const answer = await scriptTool.execute({ note: 'check-phone-actions', ...args }, context)
    return { answer, logged: lines }
  } finally {
    console.log = keep
  }
}

/** 答案尾巴上那段机器可读的 JSON (与 `lw_ocr` 同一个位置: 人读的几句之后) */
const scriptReply = (answer) => {
  const start = answer.indexOf('\n{\n')
  return start < 0 ? {} : JSON.parse(answer.slice(start + 1))
}

/** 等到 probe 有东西 (审计那几行是宿主后台写的, 不等一下会读到半份) */
async function waitFor(probe, timeoutMs = 3000) {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    const value = probe()
    if (value) return value
    await new Promise((resume) => setTimeout(resume, 50))
  }
  return null
}

try {
  check.run(
    '插件: 有 lw_script, op 只有 create / list / run / delete',
    scriptTool !== undefined
      && JSON.stringify(scriptTool.parameters?.properties?.op?.enum)
        === JSON.stringify(['create', 'list', 'run', 'delete']),
    `got ${JSON.stringify(scriptTool?.parameters?.properties?.op?.enum)}`,
  )
  check.run(
    '插件: lw_script 的说明写明"是确定性步骤清单, 不是脚本语言", 并念到 32 步 / stoppedAt / dryrun',
    typeof scriptTool?.description === 'string'
      && /deterministic step list, not a scripting language/u.test(scriptTool.description)
      && /at most 32 steps/u.test(scriptTool.description)
      && /stoppedAt=/u.test(scriptTool.description)
      && /dryrun/u.test(scriptTool.description)
      && /never another one/u.test(scriptTool.description),
    '说明里不写, 模型会以为它能跑任意脚本, 也会以为 run 会顺手把别的也跑了',
  )
  check.run(
    '插件: lw_script 的 steps 是对象数组, dryrun 是开关',
    scriptTool?.parameters?.properties?.steps?.type === 'array'
      && scriptTool?.parameters?.properties?.steps?.items?.type === 'object'
      && scriptTool?.parameters?.properties?.dryrun?.type === 'boolean',
    `got ${JSON.stringify({
      steps: scriptTool?.parameters?.properties?.steps,
      dryrun: scriptTool?.parameters?.properties?.dryrun,
    })}`,
  )

  // ① 建两份各自独立
  const CHECKS = [
    { op: 'tap', args: { displayId: 0, x: 540, y: 1200 } },
    { op: 'swipe', args: { displayId: 0, fromX: 540, fromY: 1800, toX: 540, toY: 600, durationMs: 200 } },
    { op: 'key', args: { displayId: 0, key: 'BACK' } },
  ]
  const OTHER = [
    { op: 'type', args: { displayId: 0, text: 'hello' } },
    { op: 'wait_text', args: { displayId: 0, text: '已完成', timeoutMs: 2000 } },
  ]
  const madeA = await script({ op: 'create', name: '早上打卡', steps: CHECKS })
  const madeB = await script({ op: 'create', name: '读一下设置', steps: OTHER })
  const scriptsDir = join(scriptHome, 'lw', 'scripts')
  check.run(
    'lw_script create: 两份脚本各落一个文件 (名字就是文件名), 回执说清几步',
    /saved script "早上打卡": 3 step\(s\)/u.test(madeA.answer)
      && /saved script "读一下设置": 2 step\(s\)/u.test(madeB.answer)
      && existsSync(join(scriptsDir, '早上打卡.json'))
      && existsSync(join(scriptsDir, '读一下设置.json'))
      && scriptReply(madeA.answer).steps === 3
      && scriptReply(madeB.answer).steps === 2,
    `got ${JSON.stringify([madeA.answer.split('\n')[0], madeB.answer.split('\n')[0]])}`,
  )

  // ⑦ list 列全
  const listed = await script({ op: 'list' })
  const listedJson = scriptReply(listed.answer)
  // 排法按 `localeCompare` 走 (中文的先后各平台不一样), 所以这里只比"列全了没有", 不比先后
  const listedKeys = listedJson.scripts.map((one) => `${one.name}=${one.steps}`).sort()
  check.run(
    'lw_script list: 两份都列出来, 步骤数各是各的',
    listedJson.count === 2
      && JSON.stringify(listedKeys) === JSON.stringify(['早上打卡=3', '读一下设置=2'].sort())
      && /- 早上打卡: 3 step\(s\)/u.test(listed.answer)
      && /- 读一下设置: 2 step\(s\)/u.test(listed.answer),
    `got ${JSON.stringify(listedJson.scripts)}`,
  )

  // ② 跑一份 3 步: 顺序全绿 + 三条逐步回执
  scriptCalls = []
  scriptRows = []
  scriptQuiet = false
  const ran = await script({ op: 'run', name: '早上打卡' }, { session: 'script-run' })
  const ranJson = scriptReply(ran.answer)
  const touched = scriptCalls.filter((method) => method === 'tap' || method === 'swipe' || method === 'key')
  check.run(
    'lw_script run: 3 步顺序全绿, ok=true 且 stoppedAt 是 null',
    ranJson.ok === true
      && ranJson.stoppedAt === null
      && ranJson.steps === 3
      && ranJson.receipts.length === 3
      && ranJson.receipts.every((one, index) => one.index === index + 1 && one.ok === true)
      && /ran all 3 step\(s\)/u.test(ran.answer),
    `got ${JSON.stringify(ranJson.receipts ?? ran.answer.split('\n').slice(0, 3))}`,
  )
  check.run(
    'lw_script run: 每步一条回执, 带 index / op / ok / summary (真机 logcat 那三行)',
    ranJson.receipts.map((one) => one.op).join(',') === 'tap,swipe,key'
      && ranJson.receipts.every((one) => typeof one.summary === 'string' && one.summary !== '')
      && / {2}1\. tap ok: /u.test(ran.answer)
      && / {2}2\. swipe ok: /u.test(ran.answer)
      && / {2}3\. key ok: /u.test(ran.answer)
      && [1, 2, 3].every((index) => ran.logged.some((line) => line.includes(`step ${index}/3`) && line.endsWith('ok'))),
    `got ${JSON.stringify(ran.logged.filter((line) => line.startsWith('lw_script: run')))}`,
  )
  check.run(
    'lw_script run: 设备按 tap / swipe / key 的顺序收到, 一次 run 只碰被点名的那一份',
    touched.join(',') === 'tap,swipe,key' && !scriptCalls.includes('ocr'),
    `got ${JSON.stringify(scriptCalls)}`,
  )

  // ⑤ dryrun: 一步都不调
  scriptCalls = []
  const dry = await script({ op: 'run', name: '早上打卡', dryrun: true }, { session: 'script-dry' })
  const dryJson = scriptReply(dry.answer)
  check.run(
    'lw_script dryrun: 3 步各一条回执, 而设备一次都没被碰 (零次桥请求)',
    scriptCalls.length === 0
      && dryJson.dryrun === true
      && dryJson.ok === true
      && dryJson.receipts.length === 3
      && dryJson.receipts.every((one) => one.ok === true && /dryrun/u.test(one.summary))
      && /nothing was sent to the device/u.test(dry.answer),
    `got ${scriptCalls.length} call(s) ${JSON.stringify(dryJson.receipts?.[0])}`,
  )

  // ⑥ 超 32 步被拒, 正好 32 步可以
  let refusedLong = ''
  try {
    await script({
      op: 'create',
      name: '超长',
      steps: Array.from({ length: 33 }, () => ({ op: 'key', args: { displayId: 0, key: 'BACK' } })),
    })
  } catch (error) {
    refusedLong = String(error?.message ?? error)
  }
  check.run(
    'lw_script create: 33 步被拒, 一个文件都不落',
    /at most 32 steps \(this one has 33\)/u.test(refusedLong) && !existsSync(join(scriptsDir, '超长.json')),
    `got ${JSON.stringify(refusedLong)}`,
  )
  const made32 = await script({
    op: 'create',
    name: '刚好三十二',
    steps: Array.from({ length: 32 }, () => ({ op: 'key', args: { displayId: 0, key: 'BACK' } })),
  })
  check.run(
    'lw_script create: 正好 32 步收下 (边界是"超过 32"才拒)',
    scriptReply(made32.answer).steps === 32 && existsSync(join(scriptsDir, '刚好三十二.json')),
    `got ${made32.answer.split('\n')[0]}`,
  )
  const dropped = await script({ op: 'delete', name: '刚好三十二' })
  check.run(
    'lw_script delete: 删掉那份 32 步的, 回执说别的都没动',
    scriptReply(dropped.answer).deleted === true && /every other script is untouched/u.test(dropped.answer),
    `got ${dropped.answer.split('\n')[0]}`,
  )

  // ③ 第 2 步失败: stoppedAt=2, 第 3 步没跑
  await script({
    op: 'create',
    name: '中途断掉',
    steps: [
      { op: 'tap', args: { displayId: 0, x: 540, y: 1200 } },
      { op: 'swipe', args: { displayId: 0, fromX: 540, fromY: 1800, toX: 540, toY: 600 } },
      { op: 'key', args: { displayId: 0, key: 'HOME' } },
    ],
  })
  scriptCalls = []
  scriptRows = []
  scriptRefuse = 'swipe'
  const broke = await script({ op: 'run', name: '中途断掉' }, { session: 'script-broke' })
  scriptRefuse = ''
  const brokeJson = scriptReply(broke.answer)
  check.run(
    'lw_script run: 第 2 步失败 → stoppedAt=2, 回执两条, 第 2 条是 FAILED',
    brokeJson.ok === false
      && brokeJson.stoppedAt === 2
      && brokeJson.receipts.length === 2
      && brokeJson.receipts[0].ok === true
      && brokeJson.receipts[1].ok === false
      && /stoppedAt=2/u.test(broke.answer)
      && /step\(s\) after it were not run/u.test(broke.answer),
    `got ${JSON.stringify(brokeJson.receipts ?? broke.answer.split('\n')[0])}`,
  )
  check.run(
    'lw_script run: 第 3 步一次都没发 (设备只收到 tap 与那一记被拒的 swipe)',
    !scriptCalls.includes('key')
      && scriptCalls.filter((method) => method === 'swipe').length === 1
      && broke.logged.some((line) => line.includes('stopped at step 2/3')),
    `got ${JSON.stringify(scriptCalls)}`,
  )

  // ④ 错误坐标那一档: 按下去界面没变 → 停在那一步
  await script({
    op: 'create',
    name: '按空',
    steps: [
      { op: 'tap', args: { displayId: 0, x: 540, y: 1800 } },
      { op: 'key', args: { displayId: 0, key: 'HOME' } },
    ],
  })
  scriptCalls = []
  scriptRows = []
  scriptQuiet = true
  const empty = await script({ op: 'run', name: '按空' }, { session: 'script-empty' })
  scriptQuiet = false
  const emptyJson = scriptReply(empty.answer)
  check.run(
    'lw_script run: 按了个没反应的地方 → stoppedAt=1, 原因是 effect=unchanged, 第 2 步没跑',
    emptyJson.ok === false
      && emptyJson.stoppedAt === 1
      && emptyJson.receipts.length === 1
      && /effect=unchanged/u.test(String(emptyJson.error ?? ''))
      && !scriptCalls.includes('key'),
    `got ${JSON.stringify(emptyJson.error)} / ${JSON.stringify(scriptCalls)}`,
  )

  // ⑦ 再走一遍: delete 只删一份, 另一份还能跑
  const removed = await script({ op: 'delete', name: '早上打卡' })
  check.run(
    'lw_script delete: 只删点名的那一份 (另一个文件还在)',
    scriptReply(removed.answer).deleted === true
      && !existsSync(join(scriptsDir, '早上打卡.json'))
      && existsSync(join(scriptsDir, '读一下设置.json')),
    `got ${removed.answer.split('\n')[0]}`,
  )
  scriptCalls = []
  scriptRows = []
  const survivor = await script({ op: 'run', name: '读一下设置' }, { session: 'script-survivor' })
  const survivorJson = scriptReply(survivor.answer)
  check.run(
    'lw_script run: 剩下的那一份照旧跑得完 (两份互不干扰)',
    survivorJson.ok === true
      && survivorJson.steps === 2
      && survivorJson.receipts.map((one) => one.op).join(',') === 'type,wait_text'
      && scriptCalls.includes('type')
      && scriptCalls.includes('ocr'),
    `got ${JSON.stringify(survivorJson.receipts ?? survivor.answer.split('\n')[0])}`,
  )

  // 名字 / op 那几条拒绝路径
  let unknownName = ''
  try {
    await script({ op: 'run', name: '没有这份' })
  } catch (error) {
    unknownName = String(error?.message ?? error)
  }
  let unknownOp = ''
  try {
    await script({ op: 'create', name: '带别的 op', steps: [{ op: 'curl', args: {} }] })
  } catch (error) {
    unknownOp = String(error?.message ?? error)
  }
  check.run(
    'lw_script: 点名一份没有的脚本 / 步骤里写了没有的 op, 都拒得明明白白',
    /there is no script named "没有这份"/u.test(unknownName)
      && /step 1 has op "curl"; the ops are tap \/ swipe \/ gesture \/ type \/ key \/ key_combo \/ wait_text \/ screenshot/u.test(unknownOp),
    `got ${JSON.stringify([unknownName, unknownOp])}`,
  )
  check.run(
    'lw_script: 那一份没有的脚本没有被顺手建出来 (拒绝就是拒绝)',
    !existsSync(join(scriptsDir, '没有这份.json')) && !existsSync(join(scriptsDir, '带别的 op.json')),
    '拒绝之后落一份空脚本, 下一次 run 就会当成"跑完了"',
  )

  /* ── 轮内审查 (2026-11-25) 那几条的真值 ─────────────────────────────────── */

  // ⑨/⑩ 机制: 每一步都过派发层那几道闸 (原来整份只过 1 次 = 32 步只算 1 步、只写 1 行审计)
  // 注解里那句 `ctx.tools.guard(...)` 不算: 先把整行注释抹掉再数
  const codeOnly = pluginSource.replace(/^\s*(?:\*|\/\/).*$/gmu, '')
  const guardCalls = [...codeOnly.matchAll(/ctx\.tools\.guard\(/gu)].length
  const guarded = [...pluginSource.matchAll(/(?:^|\n)\s*registerGuard\(ctx, /gu)].length
  check.run(
    'lw_script: 派发层那几道闸都从 registerGuard 挂, 每一步都重放一遍 (blocker ①)',
    /function registerGuard\(ctx, guard\)/u.test(pluginSource)
      && guardCalls === 1
      && guarded === 3
      && attachedGuards.length === 3
      && /scriptStepGuard\(exec, scriptToolNameOf\(step\.op\), stepArgs\)/u.test(pluginSource)
      && /scriptRunStopped\(exec\)/u.test(pluginSource),
    `ctx.tools.guard( 直接调用 ${guardCalls} 处 / registerGuard( 挂了 ${guarded} 道`
      + ` / 挂到派发层 ${attachedGuards.length} 道`,
  )

  // ㉗ 挂闸抛错时表里不留那道闸 (2026-11-28 审查 major): 两条独立证据 —— 源码里的先后顺序,
  // 以及换一份**全新的插件模块**真跑一遍 (旧写法: 抛错后留下永久闸, 查重让下一次 apply 直接 return)
  const registerBody = between(pluginSource, 'function registerGuard(ctx, guard) {', '\n}\n')
  const guardAt = registerBody.indexOf('ctx.tools.guard(')
  const pushAt = registerBody.indexOf('pluginGuards.push(')
  check.run(
    'lw_script: registerGuard 先挂闸后入表 (反过来的旧写法直接红)',
    guardAt >= 0 && pushAt > guardAt,
    `got guard@${guardAt} push@${pushAt}`,
  )

  const freshPlugin = await import(`${pathToFileURL(resolve('host-plugin/index.mjs')).href}?probe=guard-throws`)
  const brokenGuardCtx = {
    tools: {
      register: () => () => {},
      guard: () => {
        throw new Error('guard register broke')
      },
    },
    on() {},
  }
  try {
    freshPlugin.apply(brokenGuardCtx)
  } catch {
    // apply 逐道包了 try, 走到这里说明是别处抛的 —— 不影响下面这一条要量的东西
  }
  const attachedAfterRetry = []
  const healthyGuardCtx = {
    tools: {
      register: () => () => {},
      guard: (one) => {
        attachedAfterRetry.push(one)
        return () => {}
      },
    },
    on() {},
  }
  try {
    freshPlugin.apply(healthyGuardCtx)
  } catch {
    // 同上
  }
  check.run(
    'lw_script: 挂闸抛错之后表里不留那道闸 —— 换一个能挂的 ctx 再 apply, 三道闸都挂得上',
    attachedAfterRetry.length === 3,
    `got attached=${attachedAfterRetry.length}`,
  )

  const simPath = join(scriptHome, 'lw', 'sim.json')
  const auditPath = join(scriptHome, 'lw', 'proactive-act.jsonl')
  const proactiveContext = {
    agent: { id: 'script-proactive', session: { meta: { agentPreset: 'proactive' } } },
  }
  await script({
    op: 'create',
    name: '审计',
    steps: [
      { op: 'tap', args: { displayId: 0, x: 540, y: 1200 } },
      { op: 'swipe', args: { displayId: 0, fromX: 540, fromY: 1800, toX: 540, toY: 600 } },
      { op: 'key', args: { displayId: 0, key: 'BACK' } },
    ],
  })
  mkdirSync(dirname(simPath), { recursive: true })
  writeFileSync(simPath, JSON.stringify({ proactive: { acting: 'full' } }), 'utf8')
  scriptCalls = []
  scriptRows = []
  scriptQuiet = false
  const audited = await script({ op: 'run', name: '审计' }, { context: proactiveContext })
  const auditRows = await waitFor(() => {
    if (!existsSync(auditPath)) return null
    const rows = readFileSync(auditPath, 'utf8').split('\n').filter(Boolean)
      .map((line) => JSON.parse(line))
    return rows.length >= 3 ? rows : null
  })
  const auditedNames = (auditRows ?? []).map((one) => one.name)
  check.run(
    'lw_script: 主动场 full 档跑 3 步 → 审计 3 行, 名字就是那三步的工具 (数步 / 审计都按步算)',
    auditedNames.join(',') === 'lw_tap,lw_swipe,lw_key'
      && scriptReply(audited.answer).ok === true,
    `got ${JSON.stringify(auditedNames)}`,
  )

  // 档位缓存 3 s: 换档之前等过去, 否则读到的还是上一档
  rmSync(simPath, { force: true })
  await new Promise((resume) => setTimeout(resume, 3_200))
  scriptCalls = []
  const reminded = await script({ op: 'run', name: '审计' }, { context: proactiveContext })
  const remindedJson = scriptReply(reminded.answer)
  check.run(
    'lw_script: 主动场 remind 档 → 第 1 步就被那道闸拒, 设备一次都没被碰 (⑩)',
    remindedJson.ok === false
      && remindedJson.stoppedAt === 1
      && scriptCalls.length === 0
      && /remind-only tier/u.test(reminded.answer),
    `got ${JSON.stringify(reminded.answer.split('\n')[0])} / ${JSON.stringify(scriptCalls)}`,
  )

  // ⑪ 屏睡着: 设备回的是 "送了", 只有 screen=off 说得清什么也没发生
  await script({
    op: 'create',
    name: '睡屏',
    steps: [
      { op: 'swipe', args: { displayId: 0, fromX: 540, fromY: 1800, toX: 540, toY: 600 } },
      { op: 'key', args: { displayId: 0, key: 'HOME' } },
    ],
  })
  scriptCalls = []
  scriptScreen = 'off'
  const asleep = await script({ op: 'run', name: '睡屏' }, { session: 'script-asleep' })
  scriptScreen = 'on'
  const asleepJson = scriptReply(asleep.answer)
  check.run(
    'lw_script: 屏睡着 (screen=off) → 那一步算没成, 后面的步骤没跑 (blocker ②)',
    asleepJson.ok === false
      && asleepJson.stoppedAt === 1
      && !scriptCalls.includes('key')
      && /does not take injected presses/u.test(String(asleepJson.error ?? '')),
    `got ${JSON.stringify(asleepJson.error)} / ${JSON.stringify(scriptCalls)}`,
  )

  await script({
    op: 'create',
    name: '睡屏点',
    steps: [
      { op: 'tap', args: { displayId: 0, x: 540, y: 1200, verify: 'off' } },
      { op: 'key', args: { displayId: 0, key: 'HOME' } },
    ],
  })
  scriptCalls = []
  scriptScreen = 'off'
  const asleepTap = await script({ op: 'run', name: '睡屏点' }, { session: 'script-asleep-tap' })
  scriptScreen = 'on'
  check.run(
    'lw_script: verify:off 的点按在睡屏上一样算没成 (它回 tapped=true, 只有 screen 说得清)',
    scriptReply(asleepTap.answer).stoppedAt === 1 && !scriptCalls.includes('key'),
    `got ${JSON.stringify(scriptReply(asleepTap.answer).error)}`,
  )

  // ⑫ 一次只跑一份
  await script({
    op: 'create',
    name: '接力',
    steps: [
      { op: 'tap', args: { displayId: 0, x: 540, y: 1200 } },
      { op: 'tap', args: { displayId: 0, x: 300, y: 900 } },
      { op: 'tap', args: { displayId: 0, x: 700, y: 1500 } },
    ],
  })
  scriptCalls = []
  scriptRows = []
  const firstRun = script({ op: 'run', name: '接力' }, { session: 'script-mutex-a' })
  let mutexRefusal = ''
  try {
    await scriptTool.execute(
      { op: 'run', name: '接力', note: 'the second one' },
      { agent: { id: 'script-mutex-b' } },
    )
  } catch (error) {
    mutexRefusal = String(error?.message ?? error)
  }
  const firstRan = await firstRun
  check.run(
    'lw_script: 第一份还在跑时第二份当场被拒 (一次只跑一份, ⑫)',
    /another script is running right now/u.test(mutexRefusal)
      && scriptReply(firstRan.answer).ok === true,
    `got ${JSON.stringify(mutexRefusal)}`,
  )

  // ⑬ 预算硬闸: 到点就不再等这一步
  await script({
    op: 'create',
    name: '预算',
    steps: [
      { op: 'wait_text', args: { displayId: 0, text: '永远不到', timeoutMs: 5_000 } },
      { op: 'key', args: { displayId: 0, key: 'HOME' } },
    ],
  })
  scriptCalls = []
  scriptOcrLines = [{ text: '别的', box: [0, 0, 10, 10], center: [5, 5], score: 0.9 }]
  const spent = await script({ op: 'run', name: '预算', timeoutMs: 1_000 }, { session: 'script-budget' })
  const spentJson = scriptReply(spent.answer)
  check.run(
    'lw_script: 预算到点就不再等这一步 (硬闸), 后面的步骤没跑 (⑬)',
    spentJson.ok === false
      && spentJson.stoppedAt === 1
      && !scriptCalls.includes('key')
      && /budget while this step was running/u.test(String(spentJson.error ?? '')),
    `got ${JSON.stringify(spentJson.error)} / ${JSON.stringify(scriptCalls)}`,
  )

  // ⑮ 回显的文字里带着那些记号不算失败 (不再拿整段答案做子串)
  await script({
    op: 'create',
    name: '回显',
    steps: [
      { op: 'type', args: { displayId: 0, text: 'effect=unchanged' } },
      { op: 'wait_text', args: { displayId: 0, text: 'skip=ambiguous', timeoutMs: 2_000 } },
    ],
  })
  scriptCalls = []
  scriptOcrLines = [{ text: 'skip=ambiguous', box: [40, 500, 500, 580], center: [270, 540], score: 0.9 }]
  const echoed = await script({ op: 'run', name: '回显' }, { session: 'script-echo' })
  scriptOcrLines = [{ text: '已完成', box: [40, 400, 500, 480], center: [270, 440], score: 0.95 }]
  const echoedJson = scriptReply(echoed.answer)
  check.run(
    'lw_script: 输入框回显 / 屏上那行字正好写着 effect=unchanged 或 skip= 不算失败 (⑥)',
    echoedJson.ok === true
      && echoedJson.receipts.length === 2
      && echoedJson.receipts.every((one) => one.ok === true),
    `got ${JSON.stringify(echoedJson.receipts)}`,
  )

  // ⑭ 凭据形状的 type 文字不许落盘
  let secretRefusal = ''
  try {
    await script({
      op: 'create',
      name: '带密码',
      steps: [{ op: 'type', args: { displayId: 0, text: '123456' } }],
    })
  } catch (error) {
    secretRefusal = String(error?.message ?? error)
  }
  check.run(
    'lw_script create: 凭据形状的 type 文字被拒 (脚本是明文 JSON), 一个文件都不落 (⑦)',
    /looks like a verification code, card or account number/u.test(secretRefusal)
      && !existsSync(join(scriptsDir, '带密码.json')),
    `got ${JSON.stringify(secretRefusal)}`,
  )

  // ⑧ dryrun 也要核那个工具在不在
  const dryBranch = between(
    pluginSource,
    'if (dryrun) {',
    "receipts.push({ index: at, op: step.op, ok: true, summary: 'checked only (dryrun)",
  )
  check.run(
    'lw_script dryrun: 每一步还要核它那个工具在这台机器上装没装 (⑧)',
    dryBranch.includes('scriptToolFor(step.op)'),
    `got ${JSON.stringify(dryBranch.slice(0, 100))}`,
  )

  /* ── 轮内审查 (2026-11-27): 五条 blocker 的真值 ─────────────────────────── */

  // ㉑ 屏态那一格由真机回执自己带: swipe / gesture / key / type 各一格 (不是假设备自补的)
  const bridge = source('../app/src/main/java/io/github/yuloong07star/luwi/channel/PrivilegedBridge.kt')
  const screenCells = [
    between(bridge, '"tap" -> {', '"swipe" -> {'),
    between(bridge, '"swipe" -> {', '"gesture" -> {'),
    between(bridge, '"gesture" -> {', '"pinch" -> {'),
    between(bridge, '"key" -> {', '"type" -> {'),
    between(bridge, 'private fun typingJson(', 'private fun fieldSentence'),
  ]
  check.run(
    'lw_script: 屏态那一格是 PrivilegedBridge 自己交的 (tap / swipe / gesture / key / type)',
    screenCells.every((part) => part.includes('put("screen"')),
    `got ${JSON.stringify(screenCells.map((part) => part.includes('put("screen"'))) }`,
  )

  // ㉒ 睡屏判得出: type / gesture 也算没成; key 不判 (WAKEUP 正是睡屏上的正路)
  await script({
    op: 'create',
    name: '睡屏打',
    steps: [
      { op: 'type', args: { displayId: 0, text: 'hello' } },
      { op: 'key', args: { displayId: 0, key: 'HOME' } },
    ],
  })
  scriptCalls = []
  scriptScreen = 'off'
  const asleepType = await script({ op: 'run', name: '睡屏打' }, { session: 'script-asleep-type' })
  scriptScreen = 'on'
  check.run(
    'lw_script: 睡屏上 type 算没成 (回执自己说 screen=off, 不是假设备补的)',
    scriptReply(asleepType.answer).stoppedAt === 1 && !scriptCalls.includes('key'),
    `got ${JSON.stringify(scriptReply(asleepType.answer).error)} / ${JSON.stringify(scriptCalls)}`,
  )

  await script({
    op: 'create',
    name: '睡屏手势',
    steps: [
      {
        op: 'gesture',
        args: { displayId: 0, paths: [{ points: [{ x: 100, y: 100 }, { x: 200, y: 200 }] }] },
      },
      { op: 'key', args: { displayId: 0, key: 'HOME' } },
    ],
  })
  scriptCalls = []
  scriptScreen = 'off'
  const asleepGesture = await script({ op: 'run', name: '睡屏手势' }, { session: 'script-asleep-gesture' })
  scriptScreen = 'on'
  check.run(
    'lw_script: 睡屏上手势也算没成 (它整份 JSON 就是答案, 屏态照样读得到)',
    scriptReply(asleepGesture.answer).stoppedAt === 1 && !scriptCalls.includes('key'),
    `got ${JSON.stringify(scriptReply(asleepGesture.answer).error)}`,
  )

  await script({
    op: 'create',
    name: '睡屏按键',
    steps: [
      { op: 'key', args: { displayId: 0, key: 'WAKEUP' } },
      { op: 'key', args: { displayId: 0, key: 'HOME' } },
    ],
  })
  scriptCalls = []
  scriptScreen = 'off'
  const asleepKey = await script({ op: 'run', name: '睡屏按键' }, { session: 'script-asleep-key' })
  scriptScreen = 'on'
  check.run(
    'lw_script: 睡屏上按 WAKEUP 不算失败 (它是叫醒那块屏的正路), 回执照样带屏态',
    scriptReply(asleepKey.answer).ok === true && scriptCalls.filter((m) => m === 'key').length === 2,
    `got ${JSON.stringify(scriptReply(asleepKey.answer).receipts)}`,
  )

  // ㉓ 预算到点: 等在路上的那一步落地才收手, 锁也跟着它放
  await script({
    op: 'create',
    name: '慢步',
    steps: [
      { op: 'tap', args: { displayId: 0, x: 540, y: 1200 } },
      { op: 'key', args: { displayId: 0, key: 'HOME' } },
    ],
  })
  scriptCalls = []
  scriptRows = []
  scriptDelayMs = 2_500
  scriptDelayMethod = 'tap'
  const slowRun = script({ op: 'run', name: '慢步', timeoutMs: 1_000 }, { session: 'script-slow' })
  await new Promise((resume) => setTimeout(resume, 1_500))
  let settlingRefusal = ''
  try {
    await scriptTool.execute(
      { op: 'run', name: '慢步', note: 'second while the first is settling' },
      { agent: { id: 'script-slow-b' } },
    )
  } catch (error) {
    settlingRefusal = String(error?.message ?? error)
  }
  const slowAnswer = await slowRun
  scriptDelayMs = 0
  scriptDelayMethod = ''
  const slowJson = scriptReply(slowAnswer.answer)
  check.run(
    'lw_script: 预算到点 → 停在那一步且 cancelled=true, 那一步落地之前第二份被拒 (锁不放)',
    slowJson.stoppedAt === 1
      && slowJson.cancelled === true
      && /another script is running/u.test(settlingRefusal),
    `got ${JSON.stringify({ stoppedAt: slowJson.stoppedAt, cancelled: slowJson.cancelled })}`
      + ` / ${JSON.stringify(settlingRefusal)}`,
  )
  const afterSettle = await script({ op: 'run', name: '慢步', timeoutMs: 5_000 }, { session: 'script-slow-c' })
  check.run(
    'lw_script: 那一步落地之后锁就放了 (同一份脚本紧接着再跑一次, 2 步全绿)',
    scriptReply(afterSettle.answer).ok === true && scriptReply(afterSettle.answer).receipts.length === 2,
    `got ${JSON.stringify(scriptReply(afterSettle.answer).receipts)}`,
  )

  // ㉔ 取消 (dsh 的 exec.signal): 已经取消就一步都不发; 跑着跑着取消就停在那一步并等它落地
  scriptCalls = []
  const preAborted = await script({ op: 'run', name: '审计' }, {
    context: { agent: { id: 'script-abort-a' }, signal: AbortSignal.abort() },
  })
  const preAbortedJson = scriptReply(preAborted.answer)
  check.run(
    'lw_script: 调用方已经取消 → 一步都不发, stoppedAt=1 且原因写明取消 (㉔)',
    preAbortedJson.stoppedAt === 1
      && scriptCalls.length === 0
      && /the call was cancelled/u.test(preAborted.answer),
    `got ${JSON.stringify(preAborted.answer.split('\n')[0])} / ${JSON.stringify(scriptCalls)}`,
  )

  scriptCalls = []
  scriptRows = []
  scriptDelayMs = 1_200
  scriptDelayMethod = 'tap'
  const controller = new AbortController()
  const abortRun = script({ op: 'run', name: '慢步' }, {
    context: { agent: { id: 'script-abort-b' }, signal: controller.signal },
  })
  setTimeout(() => controller.abort(), 300)
  const abortAnswer = await abortRun
  scriptDelayMs = 0
  scriptDelayMethod = ''
  const abortJson = scriptReply(abortAnswer.answer)
  check.run(
    'lw_script: 跑着跑着被取消 → 停在那一步、cancelled=true、第 2 步没跑, 那一下等它落地',
    abortJson.stoppedAt === 1
      && abortJson.cancelled === true
      && scriptCalls.includes('tap')
      && !scriptCalls.includes('key'),
    `got ${JSON.stringify({ stoppedAt: abortJson.stoppedAt, cancelled: abortJson.cancelled })}`
      + ` / ${JSON.stringify(scriptCalls)}`,
  )

  // ㉕ 探索收摊那条判据有真值 (原来只 grep 源码 = 假绿)
  // `between` 收的是"两段之间", 不含收尾那个 `}`: 拼回去才是一整支函数
  const stoppedBody = `${between(pluginSource, 'function scriptRunStopped(exec) {', '\n}\n')}\n}`
  // 造出来的那一支要用桩的 `sessionIdOf` / `exploreRun` 先 bind, 再拿一个空 exec 真跑一次
  const runStopped = (explore, session = 's1') => new Function(
    'sessionIdOf',
    'exploreRun',
    `${stoppedBody}\nreturn scriptRunStopped`,
  )(() => session, explore)({})
  const stoppedOver = runStopped({ session: 's1', over: true, steps: 0, stepLimit: 60 })
  const stoppedBudget = runStopped({ session: 's1', over: false, steps: 60, stepLimit: 60 })
  const stoppedOpen = runStopped({ session: 's1', over: false, steps: 5, stepLimit: 60 })
  const stoppedOther = runStopped({ session: 's2', over: true, steps: 60, stepLimit: 60 })
  check.run(
    'lw_script: 探索收摊那条判据真跑一遍 (收摊 / 步数用完 / 正常 / 不是这一场)',
    stoppedOver !== '' && stoppedBudget !== '' && stoppedOpen === '' && stoppedOther === '',
    `got ${JSON.stringify({ stoppedOver, stoppedBudget, stoppedOpen, stoppedOther })}`,
  )

  // ㉖ 插件再 apply 一次, 闸不翻倍 (原来每跑一次 push 一次 → 每步过两道闸、审计翻倍)
  const auditLinesNow = () => (existsSync(auditPath)
    ? readFileSync(auditPath, 'utf8').split('\n').filter(Boolean).length
    : 0)
  const auditBefore = auditLinesNow()
  plugin.apply(ctx)
  mkdirSync(dirname(simPath), { recursive: true })
  writeFileSync(simPath, JSON.stringify({ proactive: { acting: 'full' } }), 'utf8')
  await new Promise((resume) => setTimeout(resume, 3_200))
  scriptCalls = []
  scriptRows = []
  scriptQuiet = false
  await script({ op: 'run', name: '审计' }, { context: proactiveContext })
  const auditAfter = await waitFor(() => {
    const lines = auditLinesNow()
    return lines >= auditBefore + 3 ? lines : null
  })
  check.run(
    'lw_script: 插件再 apply 一次闸也不翻倍 (3 步还是 3 行审计, 不是 6)',
    auditAfter === auditBefore + 3,
    `got ${auditBefore} → ${auditAfter}`,
  )
} finally {
  scriptServer.close()
  // `DSH_HOME` 不撤: 插件还有几份后台写 (ball-phase / 模型目录), 撤了它们就回落到会话里那个
  // 只读的家 —— 那九行 EPERM 正是 accept 判红的原因. 整棵目录由 `checkHome` 的 exit 钩子删
  delete process.env.LW_CHANNEL_ENDPOINT
  delete process.env.LW_CHANNEL_TOKEN
}

// 2.8.1 #F7: 「问这一屏」是一个只读工具 —— 存在、写明不落探索态、读的是控件树与 OCR 两路
check.run(
  '问这一屏: 工具在, 写明只读且不落探索态',
  pluginSource.includes("name: 'lw_ask_screen'")
    && pluginSource.includes('does not start ')
    && pluginSource.includes('an exploration and writes nothing to disk')
    && pluginSource.includes("const tree = await call('ui', { displayId })")
    && pluginSource.includes("const read = await call('ocr', { displayId })"),
  'lw_ask_screen 要在, 并且真的走 ui + ocr 两路, 不是只写一句说明',
)
check.run(
  '问这一屏: 密码字段被剔掉并记数',
  pluginSource.includes('node.password !== true') && pluginSource.includes('sensitive=${sensitive}'),
  '问这一屏要把 password 字段剔掉, 读数据里记下剔了几条',
)

if (!check.done()) process.exit(1)
