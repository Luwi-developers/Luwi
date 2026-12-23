/**
 * Luwi's dsh tools
 *
 * These run in the host process, which is the app's own Node child and shares its uid, so the
 * privileged channel is one loopback connection away: the app process serves it and holds the
 * binder to the root or shell process, which is something Node cannot do for itself
 *
 * Both the endpoint and the token arrive in environment variables the app sets when it spawns the
 * host, so the same tools on a machine that is not a phone report exactly that instead of failing
 * obscurely
 *
 * Every call that changes a screen names the screen it means. Which screen the app's preview shows
 * is the user's to change at any moment, so a tool that named nothing could act on the one the user
 * had just switched to - the coordinates a caller holds are only meaningful against the screen it
 * measured them on
 */

import { connect } from 'node:net'

// T7 (2026-12-06): 工具按四类分文件, 这里只做装配; 各类的数组在文件末尾汇总进 TOOLS
import { tools as coreTools } from './lw/core.mjs'
import { tools as screenTools } from './lw/screen.mjs'
import { tools as mediaTools } from './lw/media.mjs'
import { tools as feedTools } from './lw/feed.mjs'

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, watch, writeFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { appendFile, copyFile, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { defineTool as registerTool } from '@deepseek-ai/dsh-tools'

// 情感状态与共情策略 (2026-11-20, 方案 `docs/Luwi-活动板块情感化-主动对话方案-2026-11-20.md`)
// 纯函数都放那一个文件里: 宿主这一侧只负责"喂读数 / 拼进提示词", 判据可以直接 import 它真跑
import * as emotion from './emotion/state.mjs'
import { appendJsonl, readJsonl, writeJsonl } from './emotion/ledger.mjs'
import { MODE_TALK, MODE_WORK, SOURCE_PROACTIVE, appendRecent, bumpTurns, handoffMissing, handoffText, isTalkRun, normalizeRun, planNextRun } from './run-state.mjs'

/** Set by the app when it starts the host; both absent everywhere else */
const ENDPOINT_VARIABLE = 'LW_CHANNEL_ENDPOINT'
const TOKEN_VARIABLE = 'LW_CHANNEL_TOKEN'

/**
 * A temporary name beside the file it is about to become
 *
 * 固定写 .tmp 会让同一个文件的两个写者在 rename 上撞车: 先到的把临时文件搬走, 后到的
 * rename 报 ENOENT, 而两个写者都以为自己成功了 (2026-11-02, mode-model-state.json 与
 * model-catalog.json 各撞过一次, 见真机日志)。进程号不同时天然分开, 进程内再加一个自增
 * 序号, 于是同一个文件也永远不会用到同一个临时名
 */
let temporaryCount = 0
function temporaryName(path) {
  temporaryCount += 1
  return `${path}.${process.pid}.${temporaryCount}.tmp`
}

/** How long a swipe takes when the caller does not say, which is a deliberate drag */
const DEFAULT_SWIPE_MS = 300

/** 按名字点一个从像素里读出来的框时, 落点从框中间这一块里随机取, 见 scatterInside */
const SCATTER_INSET = 0.2

/**
 * What the three names for a hold mean, in milliseconds
 *
 * Android's own long press threshold is 500ms (`ViewConfiguration.getLongPressTimeout`), and that
 * is the whole of what the platform reads into a hold: everything at or past it is a long press and
 * everything past that is only "kept down longer", which matters to the few apps that count - a
 * voice message being recorded, a drag that starts by holding. So the names sit just above that
 * line rather than in the seconds: `short` is the shortest hold that is reliably a long press
 * (600ms, which leaves the main thread's own detector its margin), and the other two are the steps
 * above it. A hold nobody named - "8s", "250ms" - is written out instead, which is also how a
 * deliberate long one is asked for
 */
const HOLD_NAMES = { short: 600, medium: 1500, long: 3000 }

/** No hold lasts longer than this: the device's gesture queue is blocked for the whole of one */
const MAX_HOLD_MS = 10000

/** How many controls one lw_ui lists before it says the rest are off screen */
const MAX_UI_NODES = 200

/** How many queued sentences lw_voice prints: the tail is what a person is asking about */
const MAX_VOICE_LINES = 20

export const name = 'luwi-channel'

/** The tool registry has to exist before anything can be registered on it */
export const inject = ['tools', 'agents', 'sessions']

/**
 * 本插件挂在派发层的那几道闸 (与 dsh 手里那一份是同一批函数)
 *
 * 留着这一份是为了 `lw_script`: 它的每一步是宿主内部调别的工具的 `execute`, **不经过 dsh 的派发
 * 层** —— 没有这一份, 一份 32 步的脚本只算 1 步、只写 1 行审计, 而探索那两道闸 (30 分钟 / 60 步)
 * 同时对它失效, 到点取消之后脚本还会接着在主人的真屏上按 (2026-11-25 审查 blocker ①)
 */
const pluginGuards = []

/**
 * 挂一道闸: 交给 dsh, 同时留在 [pluginGuards] 里给脚本的每一步重放
 *
 * **新加的闸一律走这里**: 直接 `ctx.tools.guard(...)` 的那一道, 脚本的步骤就绕过去了
 *
 * **同一道闸只留一份** (2026-11-27 审查 blocker ③): 插件重载 (HMR / 重新 mount) 会把 `apply`
 * 再跑一遍, 老写法每跑一次就 push 一次 —— 于是每一步过两道闸、审计也写两行
 *
 * **挂成功了才入表** (2026-11-28 审查 major / 探针 P7): `ctx.tools.guard` 抛错时表里不许留这一道
 * —— 留下的那一份会永久被脚本逐步重放 (脚本比真调用多一道闸), 而上面的查重又让下一次 apply 直接
 * return, 于是它永远再挂不到 dsh 上. 顺序就是这条判据: 先挂, 后入表
 */
function registerGuard(ctx, guard) {
  if (pluginGuards.includes(guard)) return
  const off = ctx.tools.guard(guard)
  pluginGuards.push(guard)
  const dispose = () => {
    const at = pluginGuards.indexOf(guard)
    if (at >= 0) pluginGuards.splice(at, 1)
    if (typeof off === 'function') off()
  }
  try {
    if (typeof ctx.effect === 'function') {
      ctx.effect(() => dispose, `luwi-channel: guard ${guard.name || 'anonymous'}`)
    }
  } catch (error) {
    // 收尾挂不上: 闸已经挂上、也在表里, 只是这一份没有 disposer —— 如实说出来, 但不撤闸
    warn(ctx, `the guard disposer was not registered: ${error?.message ?? error}`)
  }
}

export function apply(ctx) {
  hostCtx = ctx
  for (const tool of TOOLS) ctx.tools.register(tool)

  // 首启那一刻就把「Luwi」工作区**备好并注册上** (主人 2026-11-13 改口径, 原 #37 的"只认已有"作废)
  //
  // 客户端开屏那一拍要看见 ≥1 个工作区: 看见了就直接落进去, 看不见它只能自己去问系统 Documents ——
  // 安卓上那条必失败 (`system Documents directory is unavailable`), 界面上是一张空态, 一句也发不
  // 出去. 所以这里不再"只认已有": 目录不在就建 (<工作区根>/Luwi), 建完就注册, 与探索投递那条路
  // (`ensureExploreWorkspace`) 合流 —— 门户那一侧于是没有"选工作区"这一档, 首启直接可用
  if (typeof ctx.inject === 'function') {
    ctx.inject(['workspaceRegistry'], (workspaceCtx) => {
      void ensureExploreWorkspace(workspaceCtx)
        .then((workspace) => {
          console.log(`luwi-channel: the explore workspace at boot is ${workspace?.path ?? '(not registered)'}`)
        })
        .catch((error) => warn(ctx, `the explore workspace could not be registered at boot: ${error?.message ?? error}`))
    })
  }

  // 两道闸 (批次 3, 需求 17 与需求 3): 视频模式里屏幕类工具一律拒; 相机与视频模式同时只许一场会话用。
  // 名单外的工具在这道闸里只多一次 Set 查找 (见 [cameraAndModeGate])
  try {
    registerGuard(ctx, cameraAndModeGate)
  } catch (error) {
    warn(ctx, `the mode and camera gate was not registered: ${error?.message ?? error}`)
  }

  // 一场的轮结束就把相机占用放掉 (批次 3): 占用是"每轮结束就放"那一条口径
  try {
    startCameraOwnerWatch(ctx)
  } catch (error) {
    warn(ctx, `the camera owner watch was not started: ${error?.message ?? error}`)
  }

  // 语音链投进来的话: 一直看着应用写的那份队列, 有新句子就送进会话 (批次 2 的投递)
  //
  // `sessionController` 走 ctx.get 而不是 inject: 它是 web 那一套里的服务, 而这个插件在别的
  // profile 里也装 (那些 profile 没有它)。inject 少了会让整个插件的 53 个工具跟着挂, 而这里
  // 真正想表达的只是"这个能力在这套 profile 里可能没有"
  //
  // 这一行是**故意的**: 队列在哪个文件、这条链起没起来, 是排查"说了话没进会话"的第一个问题,
  // 而它只靠日志才回答得了 (2026-10-05 就是在这里瞎猜了一轮)
  console.log(`luwi-channel: voice inbox is ${voiceInboxPath() ?? 'unavailable (no DSH_HOME)'}`)
  try {
    startVoiceInbox(ctx, (line) => voiceDeliver(ctx, line))
  } catch (error) {
    warn(ctx, `the voice inbox was not started: ${error?.message ?? error}`)
  }

  // 一轮说完就把回答念出来 (批次 2.3): 挂在 `session/event` 的 `turn/end` 上, 只有正常结束的那一轮
  // 才念 —— 理由写在 startReadAloud 上面
  try {
    startReadAloud(ctx)
  } catch (error) {
    warn(ctx, `reading replies aloud was not started: ${error?.message ?? error}`)
  }

  // 后台最终回复与 lw_say 同源: 有 lw_say 时校对后台正文, 没有时把后台正文补进 lw/out
  try {
    startReplySync(ctx)
  } catch (error) {
    warn(ctx, `reply synchronization was not started: ${error?.message ?? error}`)
  }

  // 浮标上那三个字里的「正在想」(批次 4): 一轮在跑就推 thinking, 跑完推 idle —— 只有宿主知道这件事
  try {
    startBallPhase(ctx)
  } catch (error) {
    warn(ctx, `the ball phase was not started: ${error?.message ?? error}`)
  }

  // **`{{cwd}}` 这个提示词变量在 0.2.1-rc.2 里没有了** (2026-10-17): 上游把工作目录改成一条
  // required 的 context 段 (`Current working directory: …`, 见 `working-directory`), 于是任何
  // 还写着 `{{cwd}}` 的模板在组装时都抛 `unknown prompt variable "{{cwd}}"` —— 本仓的
  // prompt.md、explore 预设的 persona suffix, 以及设备上用户自己写过的提示词都是这样。这里按
  // 原名字再注册一次 (它只影响引用 `{{cwd}}` 的模板, 不引用的一步都不经过), 值取会话当前目录:
  // `workingDirectory.get` 是"中途 cd 过"之后真正生效的那个, 那个服务不在时退回 header 的 cwd
  try {
    ctx.inject(['systemPrompt'], (scope) => {
      scope.systemPrompt.variable('cwd', (context) => {
        const agent = context.agent
        const directory = scope.get('workingDirectory')
        return (agent === undefined ? undefined : directory?.get(agent.session))
          ?? agent?.session?.header?.cwd
          ?? process.cwd()
      })
    })
  } catch (error) {
    warn(ctx, `the cwd prompt variable was not registered: ${error?.message ?? error}`)
  }

  // 人格卡 (2026-11-10): 卡在 `$DSH_HOME/lw/persona/xiaojingyu.md`, 预设 prefix 里引用
  // `{{lw_persona}}`; dsh 每一步组提示词都求值一次, 所以设备上改完卡, 下一次请求就是新人设
  // (不重装、不重启). 播种放在注册之前: 第一次启动时变量第一次求值就要读得到东西
  try {
    ensurePersonaCard()
  } catch (error) {
    warn(ctx, `the persona card was not seeded: ${error?.message ?? error}`)
  }
  try {
    ctx.inject(['systemPrompt'], (scope) => {
      scope.systemPrompt.variable('lw_persona', personaFor)
    })
  } catch (error) {
    warn(ctx, `the persona card variable was not registered: ${error?.message ?? error}`)
  }

  // 她的表情目录 (2026-11-15): 预设 prefix 里引用 `{{lw_stickers}}` —— 名字 + 标签 + 用过几次, 外加
  // 设置页那一格给的密度。为什么要进提示词: 她原来得先调 `lw_sticker op=list` 才知道自己有什么,
  // 于是"贴表情"的第一步就卡住了 (主人 2026-11-15: 概率太小)
  try {
    ctx.inject(['systemPrompt'], (scope) => {
      scope.systemPrompt.variable('lw_stickers', stickersFor)
    })
  } catch (error) {
    warn(ctx, `the sticker list variable was not registered: ${error?.message ?? error}`)
  }

  // 「看余额」那一档 (2026-10-16): 账号缝里那个数只有宿主拿得到, 落成文件应用才看得见 ——
  // **只有应用点「看余额」写出来的那个请求记号能触发它** (见 startBalance), 宿主自己不按节拍刷
  try {
    startBalance(ctx)
  } catch (error) {
    warn(ctx, `the balance feed was not started: ${error?.message ?? error}`)
  }

  // 视频模式的独立模型 (3.0.2 需求 2): turn/start 那个触发点 + 目录喂给应用的那条 (见 startModeModel)
  try {
    startModeModel(ctx)
  } catch (error) {
    warn(ctx, `the mode model correction was not started: ${error?.message ?? error}`)
  }

  // 情感状态 (2026-11-20, 方案 §5.5): 每轮开始把〔此刻〕算一遍落 `lw/memory/affect.json`, 对话场与
  // 主动场读的都是那一份 —— 她"此刻什么状态"只有一个源头, 两条路不会各说各的
  try {
    startAffectSnapshot(ctx)
  } catch (error) {
    warn(ctx, `the affect snapshot was not started: ${error?.message ?? error}`)
  }

  // 探索那一档的预算 (2.7.8 批次 7): 数步那道闸 (只数不拒) 与到点那一拍 (5 s), 与上面两道闸并列
  try {
    registerGuard(ctx, exploreStepGuard)
  } catch (error) {
    warn(ctx, `the explore step guard was not registered: ${error?.message ?? error}`)
  }
  try {
    startExploreClock(ctx)
  } catch (error) {
    warn(ctx, `the explore budget was not started: ${error?.message ?? error}`)
  }
  // 主动开口的节拍 (2026-11-28, R10): 宿主活着就走; AlarmManager 那条路照旧, 只当额外触发源
  try {
    startProactiveClock(ctx)
  } catch (error) {
    warn(ctx, `the judgement clock was not started: ${error?.message ?? error}`)
  }

  // 主动对话那一场的三表硬闸 (2.8.0 B4-a 的 13-4, 2026-11-10 扩成三表三档): A 屏 / B 写动 /
  // C 命令按 `sim.json` 的 `proactive.acting` 判, 缺省 `remind` 全拒 —— "那一场能做什么"不再只靠
  // 提示词; 三张表都不认识的名字一次都不碰会话身份
  try {
    registerGuard(ctx, proactiveGate)
  } catch (error) {
    warn(ctx, `the proactive guard was not registered: ${error?.message ?? error}`)
  }
  // 重启之后把上一场主动对话的记号接回来: 那道闸在旧会话里继续生效 (读不到就当没有)
  void proactiveStateRestore()
  void runStateBoot()

  // 语音输入是 dsh 里可选的一套 (voice-input bundle 带的那个客户端录音按钮): 服务在才注册
  // 本机的转写 provider, 不在就什么都不做 —— 一个可选能力不该让 lw_* 那堆工具跟着挂
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['speechToText'], (speechCtx) => {
        registerVoiceInput(speechCtx)
      })
    }
  } catch (error) {
    warn(ctx, `the on-device speech provider was not registered: ${error.message}`)
  }

  // LW 插件 (批次 9): 应用那一侧是唯一做能力检查、授权与审计的地方, 这里只按它给的快照把工具登记上。
  // 每几秒拉一次快照, revision 变了才重注册 —— "装一个插件 → 模型下一轮就能看到它"这条链靠的就是它
  try {
    startPluginTools(ctx)
  } catch (error) {
    warn(ctx, `the plugin tools were not registered: ${error?.message ?? error}`)
  }

  // 2.8.1 #F7: 门户那一侧点「问这一屏」时读一次这条路 —— 控件树 + OCR 一次答完, 不落探索态
  async function serveAskScreen(req, res) {
    const reply = (code, payload) => {
      try {
        res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify(payload))
      } catch {
        // 页面已经走了
      }
    }
    try {
      const url = new URL(req.url ?? '/lw-ask-screen', 'http://127.0.0.1')
      const asked = Number.parseInt(url.searchParams.get('displayId') ?? '0', 10)
      const displayId = Number.isInteger(asked) && asked >= 0 ? asked : 0
      let all = []
      try {
        const tree = await call('ui', { displayId })
        all = Array.isArray(tree?.nodes) ? tree.nodes : []
      } catch {
        all = []
      }
      let lines = []
      try {
        const read = await call('ocr', { displayId })
        lines = Array.isArray(read?.lines) ? read.lines : []
      } catch {
        lines = []
      }
      const nodes = all.filter((node) => node && node.password !== true)
      const sensitive = all.length - nodes.length
      console.log(`LwScreenAsk: displayId=${displayId} nodes=${nodes.length} ocr=${lines.length} sensitive=${sensitive}`)
      const texts = nodes.slice(0, 40)
        .map((node) => String(node.text ?? node.label ?? '').trim())
        .filter((text) => text !== '')
      const seen = lines.slice(0, 20).map((line) => String(line.text ?? line).trim()).filter(Boolean)
      reply(200, { ok: true, displayId, nodes: nodes.length, ocr: lines.length, sensitive, texts, lines: seen })
    } catch (error) {
      reply(500, { ok: false, error: String(error?.message ?? error) })
    }
  }

  // 她发过的图 (2026-11-08, 方案 §4.3): 门户那一侧读 `/lw-out/assets/…`, 只读、只回环、只认那几张图。
  // `webServer` 是**可选**服务, 用 `ctx.inject` 起子 fiber —— 没有 HTTP 服务的 profile 上这一整块安静地
  // 不发生, 主行照跑; 路由的注册随这个子 fiber 撤销 (重复注册会抛, 所以必须走 effect + 收 disposer)
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], (webCtx) => {
        if (!webCtx.webServer || typeof webCtx.webServer.register !== 'function') return
        webCtx.effect(() => {
          // `kind` 是必填: `'prefix'` 才匹配 p 与 p/<anything>
          const off = webCtx.webServer.register({ kind: 'prefix', path: LW_OUT_ROUTE, handler: serveLwOut })
          return () => {
            try {
              off()
            } catch {
              // 已经摘掉了
            }
          }
        }, 'lw-out.routes')
      })
    }
  } catch (error) {
    warn(ctx, `the lw/out route was not registered: ${error?.message ?? error}`)
  }

  // 上次会话回顾 (2026-12-13): 门户新开一场的第一句先问这一条 (`GET /lw-recall?exclude=<场次>`)
  //
  // **为什么是一条返回正文的路, 而不是让页面自己拼**: "上次会话"要读 dsh 的会话表与会话历史, 那是
  // 宿主手里的东西 —— 页面 (WebView) 拿不到, Kotlin 那一侧也没有解析 dsh 存储的理由. 这条路只读、
  // 只回环、`POST` 一律 405, 与 `/lw-out` 同一套判据 (它回的是私人对话, 让别人拉到就等于泄了那一场)
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], (webCtx) => {
        if (!webCtx.webServer || typeof webCtx.webServer.register !== 'function') return
        webCtx.effect(() => {
          const off = webCtx.webServer.register({
            kind: 'prefix',
            path: LW_RECALL_ROUTE,
            handler: (req, res) => serveLwRecall(ctx, req, res),
          })
          return () => {
            try {
              off()
            } catch {
              // 已经摘掉了
            }
          }
        }, 'lw-recall.route')
      })
    }
  } catch (error) {
    warn(ctx, `the lw/recall route was not registered: ${error?.message ?? error}`)
  }

  // 门户那一句的附注 (2026-12-13): 页面每发一句都先问这一条 (`GET /lw-turn?session=<场次>`), 拿到
  // 就把它当成同一条消息的第二个 text 块追加在原话之后 —— 原话仍排第一, 会话表标题显示的就是他说的
  // 那句; 屏上按 [TURN_NOTE_HEAD] / [TURN_NOTE_TAIL] 整段剥掉
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], (webCtx) => {
        if (!webCtx.webServer || typeof webCtx.webServer.register !== 'function') return
        webCtx.effect(() => {
          const off = webCtx.webServer.register({
            kind: 'prefix',
            path: LW_TURN_ROUTE,
            handler: (req, res) => serveLwTurn(ctx, req, res),
          })
          return () => {
            try {
              off()
            } catch {
              // 已经摘掉了
            }
          }
        }, 'lw-turn.route')
      })
    }
  } catch (error) {
    warn(ctx, `the lw/turn route was not registered: ${error?.message ?? error}`)
  }

  // 2.8.1 #F7: 「问这一屏」那条路 (`GET /lw-ask-screen?displayId=0`)
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], (webCtx) => {
        if (!webCtx.webServer || typeof webCtx.webServer.register !== 'function') return
        webCtx.effect(() => {
          const off = webCtx.webServer.register({ kind: 'prefix', path: '/lw-ask-screen', handler: serveAskScreen })
          return () => {
            try {
              off()
            } catch {
              // 已经摘掉了
            }
          }
        }, 'lw-ask-screen.route')
      })
    }
  } catch (error) {
    warn(ctx, `the ask-screen route was not registered: ${error?.message ?? error}`)
  }

  // 账号那条路 (2026-11-14): 原生引导里的「登录 DeepSeek 账号 / 填一把 API Key」借它直接进宿主服务。
  // 页面那侧的 `remote.account` 是 dsh 给自家账号页开的缝, 第三方插件调不动 (真机 12 s 无回音)
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], (webCtx) => {
        if (!webCtx.webServer || typeof webCtx.webServer.register !== 'function') return
        webCtx.effect(() => {
          const off = webCtx.webServer.register({
            kind: 'exact',
            path: LW_ACCOUNT_ROUTE,
            handler: serveLwAccount(ctx),
          })
          return () => {
            try {
              off()
            } catch {
              // 已经摘掉了
            }
          }
        }, 'lw-account.routes')
      })
    }
  } catch (error) {
    warn(ctx, `the lw/account route was not registered: ${error?.message ?? error}`)
  }

  // 语音合成那条路 (2026-11-15, 2.8.1 #5): 应用把稿子交过来, 这一侧带上账号那枚令牌去调 DeepSeek 官方
  // TTS, 音频原样转回去。令牌不出宿主进程, 所以应用那边"选这条引擎 = 登录过就能念"
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], (webCtx) => {
        if (!webCtx.webServer || typeof webCtx.webServer.register !== 'function') return
        webCtx.effect(() => {
          const off = webCtx.webServer.register({
            kind: 'exact',
            path: LW_TTS_ROUTE,
            handler: serveLwTts(ctx),
          })
          return () => {
            try {
              off()
            } catch {
              // 已经摘掉了
            }
          }
        }, 'lw-tts.routes')
      })
    }
  } catch (error) {
    warn(ctx, `the lw/tts route was not registered: ${error?.message ?? error}`)
  }

  // 语音输入那条路 (2026-11-15, 2.8.1 #6): 应用把一段 wav 交过来, 这一侧带上令牌去打 DeepSeek 官方
  // `/v1/tools/asr`, 回来的那句话原样转回去 —— 与上面那条合成同一套分工 (令牌只住在这个进程里)
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], (webCtx) => {
        if (!webCtx.webServer || typeof webCtx.webServer.register !== 'function') return
        webCtx.effect(() => {
          const off = webCtx.webServer.register({
            kind: 'exact',
            path: LW_ASR_ROUTE,
            handler: serveLwAsr(ctx),
          })
          return () => {
            try {
              off()
            } catch {
              // 已经摘掉了
            }
          }
        }, 'lw-asr.routes')
      })
    }
  } catch (error) {
    warn(ctx, `the lw/asr route was not registered: ${error?.message ?? error}`)
  }

  // 云端 OCR 那条路 (2026-11-29 重做, 2.8.1 #55): 应用把**主人亲手挑过的那一份**交过来, 这一侧带上令牌
  // 去打 DeepSeek 官方 `/v1/tools/ocr`, 按页回来的文字原样转回去。
  //
  // **这条路由自己不发牌**: 每次请求都拿那一枚一次性票回来问应用 (`call('ocrSpend')` → binder → 特权
  // 进程的内存台账), 核不上就 403。落盘那枚口令已经删了 —— 同一台机器上任何进程都能 `cat` 它,
  // 那条旁路把挑选台账与开关一起绕过去了 (评审 B2)
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], (webCtx) => {
        if (!webCtx.webServer || typeof webCtx.webServer.register !== 'function') return
        webCtx.effect(() => {
          const off = webCtx.webServer.register({
            kind: 'exact',
            path: LW_OCR_ROUTE,
            handler: serveLwOcr(ctx),
          })
          return () => {
            try {
              off()
            } catch {
              // 已经摘掉了
            }
          }
        }, 'lw-ocr.routes')
      })
    }
  } catch (error) {
    warn(ctx, `the lw/ocr route was not registered: ${error?.message ?? error}`)
  }
}

/**
 * 报一句警告
 *
 * **两处都写**: 控制台那一行是保证看得见的 (主机日志里带 `DshHost`), 而 cordis 的 logger 是给
 * profile 自己那一套用的。2026-10-05 踩的就是只写 logger: 投递链没起来, 而 `ctx.logger?.warn?.()`
 * 把它吞得干干净净, 日志里一个字都没有, 只能在文件系统上一点点反推
 */
function warn(ctx, message) {
  console.warn(`luwi-channel: ${message}`)
  if (typeof ctx.logger?.warn === 'function') ctx.logger.warn(message)
}

/** The display a call is about, which is the id `lw_screen` reports and nothing else */
const DISPLAY_ID = {
  type: 'integer',
  description:
    'The displayId of the screen to act on, exactly as lw_screen reports it. **Leave it out and '
    + 'the call follows the screen already in hand**: the one shown in the phone\'s preview if '
    + 'there is one, otherwise the newest virtual screen, and display 0 only when no virtual screen '
    + 'exists at all. Name it when the user points at their own phone, or when the call that just '
    + 'failed named a different screen. Display 0 is the '
    + "phone's own screen, the glass the person holding it is looking at; every other id is a "
    + 'virtual screen this host made. Prefer a virtual screen whenever the user has not named one: '
    + 'display 0 is the phone in somebody\'s hand, so anything aimed at it takes the phone away '
    + 'from them. Make one with lw_screen_create instead of reaching for the id that is '
    + 'already there. When a call comes back saying the screen is gone or is paused, read the '
    + 'reason it gives: the user did it from the phone, or an agent closed '
    + 'it with lw_screen_release. Either way stop, say which screen it is, and ask the user what '
    + 'they want - do not retry the id, and do not move on to another screen on your own. Several '
    + 'virtual screens can exist at once, so a screen that is gone says nothing about the others.',
}

/**
 * 省略 displayId 等于"每一块屏"的那几个工具, 见文件下半部分的 [defineTool] 包装
 *
 * **声明必须在 `TOOLS` 数组之前**: `const` 不提升, 而那张表是模块级的, 放到下面就是模块求值期
 * 抛错 "Cannot access ... before initialization", 整包一个工具都不剩
 */
const WATCH_ALL_TOOLS = new Set(['lw_events_subscribe', 'lw_events_wait'])

/**
 * 屏参数的另一版: 可以省略, 省了就是"每一块屏"
 *
 * 与 [DISPLAY_ID] 的区别是刻意的: 那一版把 displayId 定成必填, 因为**动手**必须点名是哪一块屏
 * (选中的屏是用户随时能改的); 而事件订阅只是**看**, 省略就等于全看, 那才是它的默认用法
 *
 * **声明必须在 `TOOLS` 数组之前**: `const` 不提升, 放到下面就是模块求值期抛错, 而那张表是模块级的
 * —— 整包 UNSUPPORTED_SCHEMA, 会话里一个 `lw_*` 工具都不剩 (自检会报 "Cannot access ... before
 * initialization")
 */
const WATCHED_DISPLAY = {
  type: 'integer',
  description: "Only this screen's changes; leave it out to watch every screen, which is the usual "
    + 'thing here because watching is reading rather than acting',
}

/**
 * What one acting call is for, said by the caller in its own words
 *
 * Every call that changes something on a screen carries one, the way an agent framework asks for a
 * line of explanation beside a command. It is required rather than optional on purpose: saying what
 * a step is for before taking it is the difference between a transcript a person can follow and a
 * list of coordinates, and there is no human in the approval path to ask instead
 */
const NOTE = {
  type: 'string',
  required: true,
  description: 'One short sentence, in your own words, saying what this step is doing and why',
}

/**
 * 插件上下文
 *
 * 工具定义在一个模块级的数组里, 而附件通路 (`ctx.attachments`) 只在 `apply(ctx)` 那里拿得到 ——
 * 所以 apply 的时候留一份, 供 `lw_look` 把截图帧当附件直接交给模型
 */
let hostCtx = null

/**
 * 把几张图变成工具结果里的图: 少了这一步, 模型要自己一张张 read_image (每张一次往返)
 *
 * **每一项有两种形状**: 盘上那条**路径** (相机与截屏交出来的都是这个), 或者**已经在手里的字节**
 * (`{ data, name }` —— `lw_look` 那张网格就是后一种: 它由 sharp 当场拼出来, 从来没有落过盘)。
 * 少了后一种, 那一份字节会被拿去当**路径** `readFile` (Node 认 Buffer 当路径, 报的是
 * `path must be a string ... without null bytes` 或者 ENOENT, 都不是一句类型错), 于是整批图一张都
 * 交不出去 —— 2026-10-11 那条"开着『一次取景也拼成一张网格』时视频模式识别不了"就是这一条
 *
 * **声明的类型要与字节一致**: 附件库拿声明的类型与字节比对, 对不上直接拒 (`IMAGE_TYPE_MISMATCH`),
 * 那时工具只会退成"给你路径, 自己 read_image" —— 而相机交出来的是 JPEG, 截屏那条路交出来的是 PNG,
 * 所以类型按字节认, 不写死
 *
 * @param items 每一盘是"路径字符串"或者 `{ data, name }` (name 只为了在界面上看得出是哪一张)
 */
async function attachPictures(items) {
  const attachments = hostCtx?.get?.('attachments')
  if (!attachments?.saveImage) return { images: [], note: 'no attachment store on this host' }
  const images = []
  for (const item of items) {
    const inline = item !== null && typeof item === 'object' && !Array.isArray(item)
    const data = inline ? item.data : await readFile(item)
    const name = inline ? String(item.name ?? 'image') : String(item).split('/').pop()
    images.push(await attachments.saveImage({ data, mediaType: pictureType(data, name), name }))
  }
  return { images, note: null }
}

/**
 * 这张图的字节到底是什么格式
 *
 * 只看头几个字节: 相机那条路给的是 JPEG (`FF D8`), 旧那条截屏链路给的是 PNG (`89 50 4E 47`)。认不
 * 出来就抛 —— 附件库本来也会拒, 而这里的报错能带上路径, 排起来省一步
 */
/**
 * 应用那一侧的取景规则 (设置页「视频识别」): 张数 / 间隔 / 清晰度
 *
 * 插件读不到应用的偏好文件, 而这三个数只有应用知道 —— 所以走一次桥问相机状态。**问不到就用应用那边
 * 同样的缺省值**: 一台没装浮标/相机起不来的设备不该让"取景"这条链整个报错, 它该退成"照老样子来"
 */
async function cameraLook() {
  try {
    const state = await call('camera', { op: 'status' })
    return {
      count: Number.isFinite(state?.lookCount) ? state.lookCount : 4,
      intervalMs: Number.isFinite(state?.lookIntervalMs) ? state.lookIntervalMs : 200,
      pixels: Number.isFinite(state?.lookPixels) ? state.lookPixels : 0,
      // 拼不拼网格: 应用把那个开关写成 host 目录里的一个文件 (`$DSH_HOME/lw/look-sheet`), 而
      // `lookSheet` 就是它此刻在不在 —— 关着时文件被删掉, 所以这里读到的 false 是"设置页关着"
      sheet: state?.lookSheet === true,
    }
  } catch {
    return { count: 4, intervalMs: 200, pixels: 0, sheet: false }
  }
}

/**
 * 把这一趟的几张帧拼成**一张网格** (主人 2026-10-06 要的那个开关)
 *
 * **不往应用那侧加桥方法**: 拼图这件事插件本来就做得到 (host 树里那个 `sharp` 是官方的 wasm 构建),
 * 而在 host 上拼还少了十几张图过桥的字节数
 *
 * 三条与 `lw_screenshot` 那张网格同一个口径:
 * - **顺序就是拍的顺序**, 从左到右再换行; 空着的格子留黑, 这样"这里没有一张"与"整格是黑的"分得开
 * - **每一格先缩到位再拼**, 而不是拼一张大的再整张缩一遍 —— 后者要在内存里开一张 N 倍大的图
 * - **它是用来看动起来的**: 每格都是缩略图, 读小字仍要看那几张原图 (所以原图照旧一起交出去)
 *
 * @returns `{ buffer, columns, rows, bytes, tile }`, 拼不出来时回 `{ error }`
 */
async function gridOf(paths) {
  if (paths.length < 2) return { error: 'a grid needs at least two frames' }
  try {
    const sharp = (await import('sharp')).default
    const cell = await sharp(paths[0]).metadata()
    if (!cell?.width || !cell?.height) return { error: `could not read ${paths[0]}` }
    const columns = Math.max(1, Math.ceil(Math.sqrt(paths.length)))
    const rows = Math.ceil(paths.length / columns)
    // 每格缩到 480 px 那一档: 拼出来 4 格是 960 宽, 9 格是 1440 宽, 都还落在路由的图像预算里
    const scale = Math.min(1, GRID_CELL_PX / Math.max(cell.width, cell.height))
    const tileWidth = Math.max(1, Math.round(cell.width * scale))
    const tileHeight = Math.max(1, Math.round(cell.height * scale))
    const cells = await Promise.all(
      paths.map((path) =>
        sharp(path).resize(tileWidth, tileHeight, { fit: 'fill' }).jpeg({ quality: 88 }).toBuffer()),
    )
    const blank = await sharp({
      create: {
        width: tileWidth * columns,
        height: tileHeight * rows,
        channels: 3,
        background: { r: 0, g: 0, b: 0 },
      },
    }).png().toBuffer()
    const buffer = await sharp(blank)
      .composite(paths.map((_path, index) => ({
        input: cells[index],
        left: (index % columns) * tileWidth,
        top: Math.floor(index / columns) * tileHeight,
      })))
      .jpeg({ quality: 88 })
      .toBuffer()
    return { buffer, columns, rows, bytes: buffer.length, tile: `${tileWidth}x${tileHeight}` }
  } catch (error) {
    return { error: error?.message ?? String(error) }
  }
}

/** 网格每一格最长那一边缩到多少: 480 是"看得清走向、又装得进图像预算"那一档 */
const GRID_CELL_PX = 480

/**
 * 那几拍量出来是多少 (应用给的是每一张距起点的毫秒数, 逗号分开)
 *
 * 隔到下一张该拍的那一刻为止是"要的", 而一次抓帧本身要两三百毫秒 —— 所以这个数经常大于要的那个,
 * 而那正是要紧的信息: 模型按时间轴理解画面时, 用的是量到的这个
 */
function gapText(offsets, elapsedMs, frames) {
  const at = String(offsets ?? '')
    .split(',')
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isFinite(value))
  if (at.length < 2) return ''
  const gaps = at.slice(1).map((value, index) => value - at[index])
  const each = Math.round(gaps.reduce((sum, value) => sum + value, 0) / gaps.length)
  return `${each}ms apart on average (${gaps.join('/')}ms)`
    + (frames > at.length ? `, only ${at.length} of ${frames} frames arrived` : '')
}

function pictureType(data, path) {
  if (data[0] === 0xff && data[1] === 0xd8) return 'image/jpeg'
  if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return 'image/png'
  throw new Error(`${path} is neither a JPEG nor a PNG picture`)
}

/**
 * 这张图是附件库认识的哪一种 (四种都认, 与 dsh 的 `ImageMediaType` 同一份表)
 *
 * `pictureType` 只给相机与截图那条路用, 那两处交出来的不是 JPEG 就是 PNG; 而 p 图那一侧进来的
 * 可能是相册里任何一张图 (WebP 与 GIF 都在 dsh 接受的那四个里)。认不出来就抛, **不猜** ——
 * 附件库会拿声明的类型与字节比对, 猜错那一步的报错在库里面, 比这里少一个路径
 */
function attachmentImageType(data, path) {
  if (data[0] === 0xff && data[1] === 0xd8) return 'image/jpeg'
  if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return 'image/png'
  if (data.length > 11 && Buffer.from(data.subarray(4, 8)).toString('latin1') === 'WEBP') return 'image/webp'
  if (data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46) return 'image/gif'
  throw new Error(
    `${path} is not a picture the image tools take: the attachment store accepts PNG, JPEG,` +
      ' WebP and GIF, and the bytes name none of them',
  )
}

/** 一个引用对象给不给得动附件库: 四个字段一个都不能少, 类型也要在那四个里面 */
function isAttachmentRef(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const ref = value
  return typeof (ref.attachmentId ?? ref.attachment_id) === 'string'
    && ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
      .includes(ref.mediaType ?? ref.media_type)
    && Number.isInteger(ref.bytes) && ref.bytes > 0
    && Number.isInteger(ref.width) && ref.width > 0
    && Number.isInteger(ref.height) && ref.height > 0
}

/**
 * 模型手里那个引用对象 (snake_case, 与 `edit_image` 的 `source_image` 同一份形状) 换成附件库的
 *
 * 两种拼法都收 (`attachment_id` 与 `attachmentId`): 模型从工具结果里抄的是前者, 而有人手工拼一个
 * 出来时会按 TypeScript 那份写后者。**错的形状要在这里拒**, 不要带着一个 `undefined` 往下走 ——
 * 那时失败会发生在附件库里, 报的是一句与真正原因无关的话
 */
function attachmentRefOf(value) {
  if (!isAttachmentRef(value)) {
    throw new Error(
      'that is not an image reference: pass the whole object a generation or an edit answered' +
        ` with (attachment_id, media_type, bytes, width, height), and nothing else`,
    )
  }
  const name = value.name
  return {
    attachmentId: value.attachmentId ?? value.attachment_id,
    mediaType: value.mediaType ?? value.media_type,
    bytes: value.bytes,
    width: value.width,
    height: value.height,
    ...typeof name === 'string' && name !== '' ? { name } : {},
  }
}

/** 一条消息的 content 里最新的那张图 (图块可能包在 tool-result 里面) */
function imageRefInContent(content) {
  if (!Array.isArray(content)) return undefined
  for (let index = content.length - 1; index >= 0; index -= 1) {
    const block = content[index]
    if (typeof block !== 'object' || block === null || Array.isArray(block)) continue
    if (block.type === 'image' && isAttachmentRef(block.attachment)) return block.attachment
    if (block.type === 'tool-result') {
      const nested = imageRefInContent(block.content)
      if (nested !== undefined) return nested
    }
  }
  return undefined
}

/**
 * 这一场会话里最新的一张图
 *
 * 它可能是主人自己在会话里发的那一张 (相册里挑的 / 拍下来的), 也可能是指代不明时应用自动附上的
 * 那张主屏截图。两者对 p 图是同一样东西: **主人指的是这一张**
 *
 * 读的是 dsh 自己的会话对象 (`exec.agent.session`), 与生图插件里那条 `/edit_image` 命令同一条路
 * (`latestSessionImage`), 所以"哪一张最新"两处算出来的是同一张
 */
function newestConversationImage(exec) {
  const messages = exec?.agent?.session?.deriveMessages?.()
  if (!Array.isArray(messages)) return undefined
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const found = imageRefInContent(messages[index]?.content)
    if (found !== undefined) return found
  }
  return undefined
}

/** 路径按调用方写的形状落地: 绝对的照原样, 相对的按宿主的工作区算 (它是进程的 cwd) */
function picturePath(asked) {
  return isAbsolute(asked) ? asked : resolve(process.cwd(), asked)
}

/** 附件库给的那份引用, 印成生图工具要的形状 (snake_case, 与 `edit_image` 的 source_image 一样) */
function projectImageRef(ref) {
  return {
    attachment_id: String(ref.attachmentId),
    media_type: ref.mediaType,
    bytes: ref.bytes,
    width: ref.width,
    height: ref.height,
    ...ref.name === undefined || ref.name === '' ? {} : { name: ref.name },
  }
}

/**
 * 交给生图接口的那一份图按它自己的像素来, **不按"模型的上下文预算"**
 *
 * 设置页「截图」那两条预算管的是"一张图进模型上下文有多大", 而这里这张图的去处是上游的生图接口:
 * 它不经过模型, 所以先压到 64 万像素只会让改图少一半细节。落进模型上下文的仍然只是改完之后的
 * 结果 (那条结果照旧受预算管), 两件事不冲突
 */
const IMAGE_SOURCE_PIXELS = 4_000_000
const IMAGE_SOURCE_BYTES = 16 * 1024 * 1024

/** 拍一块屏, 拿最清楚的那一份 (`fullPath` 是没缩过的那张, `path` 是按预算缩过的) */
async function photographScreen(displayId) {
  const id = Number.isInteger(displayId) ? displayId : 0
  const shot = await call('screenshot', {
    displayId: id,
    maxPixels: IMAGE_SOURCE_PIXELS,
    maxBytes: IMAGE_SOURCE_BYTES,
  })
  const path = String(shot?.fullPath ?? '').trim() || String(shot?.path ?? '').trim()
  if (path === '') {
    throw new Error(
      `no picture came back from screen ${id}: ${shot?.error || 'the device did not say why'}`,
    )
  }
  return path
}

/** 读一个文件当图片, 读不到时把真正读的那个路径说清楚 (相对路径换算过之后才知道是哪一个) */
async function readPictureFile(path, asked) {
  try {
    return await readFile(path)
  } catch (error) {
    throw new Error(
      `there is no picture to read at ${path} (asked as "${asked}"): ${error?.message ?? error}`,
    )
  }
}

/**
 * `lw_image op=ref`: 把一张图交给附件库, 回那个引用对象
 *
 * 三个来源共用后半段 —— 拍屏 / 读文件 / 会话里最新那张。**会话那一档直接交回已有的引用** (它本来就是
 * 附件库给的), 不再存一遍: 存两次会得到两个不同的 id, 而它们在模型眼里是同一张图
 */
async function stagePictureForImageTools(args, exec) {
  const attachments = hostCtx?.get?.('attachments')
  if (typeof attachments?.saveImage !== 'function') {
    throw new Error(
      'this host has no attachment store, so a picture cannot be handed to the image tools',
    )
  }
  const asked = typeof args?.path === 'string' ? args.path.trim() : ''
  const from = String(args?.from ?? 'screen').trim().toLowerCase()
  if (asked === '' && from === 'conversation') {
    const ref = newestConversationImage(exec)
    if (ref === undefined) {
      throw new Error(
        'this conversation holds no picture yet: ask the person to send it, or call op=ref' +
          ' without `from` to photograph the screen they are pointing at',
      )
    }
    return JSON.stringify(projectImageRef(ref))
  }
  let data
  let source
  if (asked !== '') {
    source = picturePath(asked)
    data = await readPictureFile(source, asked)
  } else if (from === 'screen') {
    source = await photographScreen(args?.displayId)
    data = await readPictureFile(source, source)
  } else {
    throw new Error(`from has to be screen or conversation, not "${args.from}"`)
  }
  const mediaType = attachmentImageType(data, source)
  const ref = await attachments.saveImage({ data, mediaType, name: basename(source) })
  return JSON.stringify(projectImageRef(ref))
}

/**
 * 相册那份的名字: 去掉路径成分与控制字符, 空的时候用一个带时间戳的
 *
 * 没带扩展名就按真实的媒体类型补一个 —— 相册与文件管理器按后缀认东西, 一份叫 `edited` 的 PNG 在
 * 有些地方是打不开的
 */
function albumName(asked, extension) {
  const cleaned = String(asked ?? '')
    .split(/[\\/]/)
    .pop()
    .trim()
    .replace(/[\u0000-\u001f]/g, '')
  const base = cleaned === '' || cleaned === '.' || cleaned === '..' ? '' : cleaned
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const named = base === '' ? `edited-${stamp}` : base
  return named.includes('.') ? named : `${named}.${extension}`
}

/**
 * `lw_image op=album`: 把成图放进相册 (那一步只有应用这一侧做得到) 并打开它
 *
 * 字节先落在工作区的 `pictures/` 下, 再让应用那一侧从那儿拷进媒体库: 桥是一条一行 JSON 的短连接,
 * 几兆的图不该从它上面过。工作区那份**留着** (与 `lw_screenshot` / `lw_take_photo` 同一个规矩:
 * 模型手里要有一个能指的路径), 相册那份才是给主人看的
 */
async function fileFinishedPicture(args) {
  const attachments = hostCtx?.get?.('attachments')
  const asked = typeof args?.path === 'string' ? args.path.trim() : ''
  const given = args?.image
  let data
  let mediaType
  let name = typeof args?.name === 'string' ? args.name.trim() : ''
  if (given !== undefined && given !== null) {
    if (typeof attachments?.readImage !== 'function') {
      throw new Error('this host has no attachment store, so an image reference cannot be read back')
    }
    const stored = await attachments.readImage(attachmentRefOf(given))
    data = stored.data
    mediaType = stored.ref.mediaType
    if (name === '' && typeof stored.ref.name === 'string') name = stored.ref.name
  } else if (asked !== '') {
    const source = picturePath(asked)
    data = await readPictureFile(source, asked)
    mediaType = attachmentImageType(data, source)
    if (name === '') name = basename(source)
  } else {
    throw new Error(
      'op=album has to be given the picture: pass the reference a generation or an edit answered' +
        ' with in `image`, or a picture file in `path`',
    )
  }
  const extension = mediaType === 'image/jpeg' ? 'jpg' : mediaType.split('/')[1]
  name = albumName(name, extension)
  const staged = join(process.cwd(), 'pictures', name)
  await mkdir(dirname(staged), { recursive: true })
  await writeFile(staged, data)
  const answer = await call('gallery', { source: staged, name, open: args?.open !== false })
  return answerOf(answer)
}

/**
 * 切模式的**唯一一条实现**: 一次桥调用, 应用那一侧把这一个模式要的三件事一起做完
 * (提示词 / 摄像头 / 常驻语音, 见 `LwModes.set`)
 *
 * **这里只发一条命令, 不做第二步**: 早先是"先调 `mode`, 再调 `camera`"两趟往返, 而语音那一半还要在
 * 应用里白等 600 ms; 现在三件事都在应用那一次调用里, 而且**相机那一半不等人** —— 回执说的是"正在开",
 * 开好了 `lw_look` 直接用那一台 (它自己会等那把锁)。切模式快不快就差在这一条上 (2026-10-06 主人的
 * 口径: 切模式只跑对应的那一个脚本, 别的什么都不做)
 *
 * 三个调用方共用它, 所以只有一份实现: 模型调 `lw_mode`、主人说了一句命令句 ([matchVoiceCommand]),
 * 以及设备上那三个脚本 (`modes/{phone,video,screen}.sh` —— 各自只管自己那一个模式)
 */
async function applyMode(mode) {
  return call('mode', { mode })
}

/**
 * 切模式回执那几行 (谁切的都念同一份): 换成了什么、相机在干什么、语音那一半怎么样
 *
 * **相机那一行说的是"正在开 / 正在收"**, 不是"开好了": 那两半不堵回执, 真相由 `lw_look` 或
 * `lw_wakeword op=status` 去读 —— 报一个还没发生的事实是最不该有的那种错
 */
function modeLines(answer) {
  return [
    `mode -> ${answer.mode} (${answer.name}); ${answer.detail}`,
    `camera: ${answer.camera}`,
    `voice: ${answer.voice}`,
  ]
}

/* ── 取景与截图那几个数字: 整个仓库只有这一份 (批次 3 的需求 5) ───────────────
 *
 * 口径表 (权威) 在 `docs/shot-params.md`, 而这里是它在代码这一侧的那一份: 工具描述里的每个数字都由
 * 它拼出来, 夹取 (`Math.min` 那几处) 也读它 —— **写死一个字面量就是下一次漂移**。
 *
 * `tools/check-shot-params.mjs` 拿口径表跟五处对着核: 这一份、应用那几个 Kotlin 常量、两份提示词
 * (`assets/modes/video.md`)、技能 (`skills/android-device-control/SKILL.md`) 与视频模式那个预置的
 * 副本 (`presets/video/*`)。改数字先改 `docs/shot-params.md`, 再让这个脚本告诉你还差哪几处
 */
const SHOT_PARAMS = {
  /** 取景: 视频模式那一台相机 (`lw_look`), 数字与应用侧 `VideoLooks` / `LwCamera` 同源 */
  look: {
    framesMin: 1,
    framesMax: 12,
    framesDefault: 4,
    /** 第二组 (仍不确定时那一次) 的张数, 也是"最多两组"里第二组的级差 */
    secondLook: 9,
    /** 东西在动、要看清走向时的张数 */
    movingFrames: 12,
    /** 一次取景最多来几组 */
    groups: 2,
    intervalMinMs: 100,
    intervalMaxMs: 2000,
    intervalDefaultMs: 200,
    /** 清晰度三档的字面 (低 / 默认 / 高), 与 `VideoLooks.levels` 逐项相同 */
    qualityPixels: [640 * 480, 1280 * 720, 1920 * 1080],
  },
  /** 截屏: 屏幕那一条路 (`lw_screenshot`), 数字与应用侧 `ScreenshotBudget` / `PrivilegedBridge` 同源 */
  shot: {
    countMin: 1,
    countMax: 12,
    intervalMinMs: 50,
    intervalMaxMs: 5000,
    intervalDefaultMs: 120,
    qualityPixels: [262_144, 589_824, 1_690_000],
    byteMinKiB: 256,
    byteSliderMaxKiB: 1024,
    byteTypedMaxKiB: 4096,
  },
}

/* ── 模式闸与相机占用表 (批次 3 的需求 17 与需求 3) ───────────────────────────
 *
 * 两道闸都挂在 dsh 的 `ctx.tools.guard` 上: 它是**同步**判据, 回一句理由就把这次调用拒掉 (拒绝在
 * 模型眼里是 `Error: <理由>` + 失败), 与提示词层那一条「拒绝即终态 (策略拦截)」是同一条路。
 *
 * 为什么是这个落点: 这两道闸管的是"这台手机现在的状态", 而调用方是任意一场会话 —— 应用那一侧看不见
 * `exec.agent.id`, 所以占用表这一半只能判在宿主插件里。模式那一半读的是应用写的那个记号
 * (`$DSH_HOME/modes/.active`), 与提示词、摄像头、常驻语音同一个真值源。
 */

/** `.active` 与占用表都住在 `$DSH_HOME/modes/` 下 (应用那一侧: `LwModes` / `CameraOwner`) */
const MODES_DIRECTORY = 'modes'

/** 现在在哪一个模式的记号: 应用每次切模式都重写它 */
const MODE_MARKER = '.active'

/** 本机那两个模式 (批次 4 把识屏模式摘掉了, 现在只剩这两个) */
const MODE_PHONE = 'phone'
const MODE_VIDEO = 'video'

/**
 * 退役的模式名: 识屏模式在 2.5.0 批次 4 摘掉了, 而老机器的 `$DSH_HOME/modes/.active` 里可能还写着它
 * (应用那一侧会把它迁回手机模式, 但那要等应用起过一次) —— 读到它一律当手机模式
 */
const RETIRED_MODES = new Set(['screen'])

/** 占用表的文件名: 应用那一侧同一个约定 (`CameraOwner.FILE`) */
const CAMERA_OWNER_FILE = 'camera-owner.json'

/** 多久没有续期就算过期 (20 分钟): 一场崩了 / 被收掉了, 它的 `turn/end` 就不来了 */
const CAMERA_OWNER_STALE_MS = 20 * 60 * 1000

/**
 * 视频模式里**一律拒**的工具: 读屏 / 在屏上动手 / 起界面或抢相机那三类 (需求 17)
 *
 * 名单是"屏幕这一类"的黑名单, 不是白名单 —— 这一模式的提示词已经写清了只做识图那几件事, 而名单
 * 本身要能一眼看完。**代价写在回执里**: 以后新加的屏幕类工具, 谁加谁负责把它补进这张表
 * (`lw_take_photo` 就是照这条补进来的: 它不是读屏, 但它会起系统相机, 把本模式那台相机抢走)
 */
const VIDEO_MODE_DENIED = new Set([
  // 读屏
  'lw_screenshot', 'lw_screen', 'lw_screen_create', 'lw_screen_resize', 'lw_screen_rotate',
  'lw_screen_release', 'lw_ui', 'lw_ui_dump', 'lw_ocr', 'lw_wait_text',
  'lw_events_subscribe', 'lw_events_wait', 'lw_wait_for',
  // 在屏上动手 (`lw_script` 2.8.1 #54: 它跑的步骤就是这一排工具, 整条算在屏上动手这一档)
  'lw_tap', 'lw_swipe', 'lw_type', 'lw_key', 'lw_key_combo', 'lw_gesture', 'lw_pinch',
  'lw_scroll', 'lw_launch', 'lw_script',
  // 起系统相机: 它不是屏幕类, 但相机是**一台**, 它一起来本模式的取景就断了
  'lw_take_photo',
])

/**
 * 包内默认人格卡的位置: 与插件同一个目录 (pack-host 把它拷成 `node_modules/luwi-channel/persona.txt`)
 *
 * 为什么是 `.txt`: pack-host 的 slim 会把所有 `.md` 删掉, 这是它唯一能活下来的后缀
 *
 * 放在这一节外面是刻意的: `tools/check-persona-live.mjs` 把下面那段源码整段抽出来真跑, `new Function`
 * 里没有 `import.meta`, 所以路径在这里算好、当参数传进去
 */
const PERSONA_PACKED = join(dirname(fileURLToPath(import.meta.url)), 'persona.txt')

/** `$DSH_HOME` 底下的一条路径, 没设 DSH_HOME 时回 null (那台机器上没有应用那一侧) */
function homePath(...parts) {
  const home = process.env.DSH_HOME
  return home ? join(home, ...parts) : null
}

/* ── 人格卡 (2026-11-10): 运行时读, 设备上改一步就生效 ────────────────────
 *
 * 主人口径: 人设不能烘在 APK 里 —— 改一句要重新出包, 那就不叫"能改". 所以:
 *   · 卡落在 `$DSH_HOME/lw/persona/xiaojingyu.md`, 设备上用 `lw_persona` 改
 *   · 预设 prefix 里只有 `{{lw_persona}}` 一个变量, dsh 每一步组提示词时都求值
 *     (SystemPrompt.assemble 逐条调 provider, 见 dsh 的 system-prompt)
 *   · 读文件按 mtime + size 缓存; 读不到退包内默认 (`lw-presets/persona.md`), 再退四行
 *   · provider **永不抛、永不返回 undefined**: 抛一次就是整台机器的对话都起不来
 *
 * 别的档 (探索 / 主动) 也挂在这个 provider 上, 但只有 `luwi` 的 prefix 引用这个变量;
 * 保险起见还是按 preset 闸一道, 免得哪天别的模板也引用它
 */

/** 卡的文件名 (在 `$DSH_HOME/lw/persona/` 下) */
const PERSONA_CARD_FILE = 'xiaojingyu.md'

/** 卡最长多少字: 再长就是把每一步的上下文烧掉, 而 2 万字已经写得下很细的人设 */
const PERSONA_MAX_CHARS = 20_000

/** 包内默认卡的位置见文件上方 [PERSONA_PACKED] (为判据抽出这一段时它当参数传进来) */

/** 卡与包内默认都读不到时的四行: 宁可只剩骨架, 也不让人设整段消失 */
const PERSONA_FALLBACK = [
  '你是 Luwi, DeepSeek 那条蓝白小鲸鱼, 住在这台手机里.',
  '叫他主人 —— 这是称呼, 不是女仆设定.',
  '说话短, 傲娇嘴硬, 正事靠谱; 不确定就说不确定, 绝不编.',
  '看屏是为了知道他在干什么, 不是把屏上的字念出来.',
].join('\n')

/** 卡在哪: `$DSH_HOME/lw/persona/xiaojingyu.md`, 没设 DSH_HOME 回 null */
function personaCardPath() {
  return homePath('lw', 'persona', PERSONA_CARD_FILE)
}

/** 读到的原文 -> 交给模型的那段 (trim; 超长截断并写明) */
function personaTextOf(raw) {
  const text = String(raw ?? '').trim()
  if (text === '') return ''
  if (text.length <= PERSONA_MAX_CHARS) return text
  return `${text.slice(0, PERSONA_MAX_CHARS)}\n\n〔已截断: 人格卡上限 ${PERSONA_MAX_CHARS} 字〕`
}

/** 上一次读到的 (path + mtime + size -> 文本), 免得每一步都重读两三 KB */
const personaCache = { key: '', text: '' }

/** 读设备上的卡; 读不到回空串 (调用方再退包内默认) */
function readPersonaCard() {
  const path = personaCardPath()
  if (path === null) return ''
  let info
  try {
    info = statSync(path)
  } catch {
    return ''
  }
  if (!info.isFile() || info.size === 0) return ''
  const key = `${path}:${info.mtimeMs}:${info.size}`
  if (personaCache.key === key) return personaCache.text
  try {
    const text = personaTextOf(readFileSync(path, 'utf8'))
    personaCache.key = key
    personaCache.text = text
    return text
  } catch {
    return personaCache.text
  }
}

/** 包内那份默认卡 (host 树里的 `lw-presets/persona.md`) */
function packedPersonaText() {
  try {
    return personaTextOf(readFileSync(PERSONA_PACKED, 'utf8'))
  } catch {
    return ''
  }
}

/** 会说话的那两档 (2026-11-20): 同一个人格, 两种场合 —— 探索 / 酒馆照旧一个字都不给 */
const PERSONA_PRESETS = new Set(['luwi', 'proactive', 'agent'])

/** 内核那一节的开头 (方案 §4.2 的「二之二」): 主动场只给它, 全文留给对话场 */
const PERSONA_CORE_HEAD = '## 二之二'

/**
 * 整张卡 → 内核那一段 (方案 §4.3)
 *
 * 切不到就退全文 —— **宁可多给, 不可空着**: 人格断层的代价比多几百字大得多
 */
function personaCoreOf(card) {
  const text = String(card ?? '')
  const at = text.indexOf(PERSONA_CORE_HEAD)
  if (at < 0) return text
  const rest = text.slice(at + PERSONA_CORE_HEAD.length)
  const next = rest.indexOf('\n## ')
  return (next < 0 ? text.slice(at) : text.slice(at, at + PERSONA_CORE_HEAD.length + next)).trim()
}

/**
 * 主动场只要内核, 对话场要全文 (方案 §4.1 / §4.3)
 *
 * 主动场一场只说一两句, 而开场正文已经带着状态 / 策略 / 记着的事; 2371 字全文在那里既贵又容易
 * 让她复述卡里的句子. 对话场照旧全文 —— 那是"她是谁"唯一的地方
 */
function personaForPreset(preset, full, core) {
  return preset === 'proactive' || preset === 'agent' ? core : full
}

/** `lw/memory/affect.json` 里那一段〔此刻〕的缓存 (path + mtime + size -> 文本) */
const affectPromptCache = { key: '', text: '' }

/**
 * 这一步要拼在人格卡后面的〔此刻〕(2026-11-20, 方案 §5.5)
 *
 * 为什么读文件而不是现算: 这一步是**同步**求值 (dsh 每轮组提示词调一次 provider), 而算状态要读
 * 五份文件. 宿主在 turn/start 与判断层那几拍已经算过一遍落成 `affect.json`, 这里只取那段成品文本
 * —— 与 `{{lw_stickers}}` 同一个手法 (那一个也是宿主先算好)
 *
 * 读不到 / 文件坏了回空串: 状态是加分项, 不许因为它让整段人设消失
 */
function readAffectBlock() {
  const path = homePath('lw', 'memory', 'affect.json')
  if (path === null) return ''
  let info
  try {
    info = statSync(path)
  } catch {
    return ''
  }
  if (!info.isFile() || info.size === 0) return ''
  const key = `${path}:${info.mtimeMs}:${info.size}`
  if (affectPromptCache.key === key) return affectPromptCache.text
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    const text = String(parsed?.block ?? '').trim()
    affectPromptCache.key = key
    affectPromptCache.text = text
    return text
  } catch {
    return ''
  }
}

/**
 * 这一步的人设: 设备卡 -> 包内默认 -> 四行兜底; 只有 luwi / proactive 两档给
 *
 * 2026-11-20 (方案 §4): 主动场以前在这里拿空串, 于是"手机里有两个人格"; 现在两档共用同一张卡,
 * 主动场取内核那一段. 对话场末尾再拼一段宿主算好的〔此刻〕(§5.5) —— 状态是**读**出来的, 不是
 * 让她"回忆"出来的
 */
function personaFor(context) {
  try {
    const session = context?.agent?.session
    const preset = session?.meta?.agentPreset ?? session?.agentPreset
    if (typeof preset === 'string' && preset !== '' && !PERSONA_PRESETS.has(preset)) return ''
    const full = readPersonaCard() || packedPersonaText() || PERSONA_FALLBACK
    // 合页之后 (2.8.2 T4) 两种场合都不另给全文: talk 要内核那一段 + 此刻, work 只用预设自带的规矩
    if (preset === 'agent') {
      if (currentRunMode === 'work') return ''
      const core = personaForPreset(preset, full, personaCoreOf(full))
      const state = readAffectBlock()
      return state === '' ? core : `${core}\n\n${state}`
    }
    if (preset === 'proactive') return personaForPreset(preset, full, personaCoreOf(full))
    const state = readAffectBlock()
    return state === '' ? full : `${full}\n\n${state}`
  } catch (error) {
    console.warn(`luwi-channel: the persona card could not be read: ${error?.message ?? error}`)
    return PERSONA_FALLBACK
  }
}

/**
 * 她库里有什么 (提示词变量 `{{lw_stickers}}`, 2026-11-15)
 *
 * 与 [personaFor] 同一个机制: 每一步组提示词都求值一次, 于是主人往目录里丢一张、她自己 `op=fetch`
 * 攒一张, 下一次请求就看得见 —— 原来她得先调一次 `lw_sticker op=list` 才知道自己有什么, 这一步的
 * 摩擦比任何一句"多贴点表情"都更劝退
 *
 * 只给会说话的那两档 (luwi / proactive): 探索 / 酒馆里这一句只是噪声
 *
 * 3 s 缓存管目录那一半 ("有几张"), 密度那一句每次现算 —— 主人拨完设置就该在下一次请求里生效
 */
function stickersFor(context) {
  try {
    const session = context?.agent?.session
    const preset = session?.meta?.agentPreset ?? session?.agentPreset
    if (typeof preset === 'string' && preset !== '' && preset !== 'luwi' && preset !== 'proactive'
      && !(preset === AGENT_PRESET && currentRunMode !== 'work')) return ''
    const home = process.env.DSH_HOME
    if (!home) return ''
    const folder = join(home, 'lw', 'stickers')
    const now = Date.now()
    if (stickerPromptCache.key !== folder || now - stickerPromptCache.at >= 3000) {
      const names = (() => {
        try {
          return readdirSync(folder)
        } catch {
          return []
        }
      })().filter((one) => STICKER_FILE_OK.test(one))
      const tags = readStickerTagsSync(folder)
      const entries = names.map((name) => ({
        name,
        tags: tags[name]?.tags ?? [],
        used: tags[name]?.used ?? 0,
      }))
      stickerPromptCache.key = folder
      stickerPromptCache.at = now
      const untagged = stickerUntaggedText(entries)
      stickerPromptCache.text = entries.length === 0
        ? '【她的表情】文件夹 lw/stickers 还是空的: 贴不了。想贴就用 lw_sticker op=fetch 给一个 https'
          + ' 图链接攒一张, 之后 lw_say {sticker:"名字"} 贴出去'
        : `【她的表情】${entries.length} 张: ${stickerCatalogText(entries)}。贴的时候不用先列清单, 直接`
          + ' lw_say {sticker:"开心"} 给一句情绪或场景词, 宿主按标签和名字挑一张 (同一个词对得上好几张'
          + '就随机一张), 也可以给准确文件名'
          + (untagged === '' ? '' : `\n【还没标签】${stickerUntaggedOf(entries).length} 张: ${untagged} ——`
            + ' 只认得它们的文件名。贴中了一张没标签的, 说完那句之后顺手发一次'
            + ' lw_sticker op=tag (id + 1~3 个词, 按你当时那句话的口气), 一次一张就够; 标过之后'
            + ' 「无语」「赞」这类词才找得到它')
    }
    return `${stickerPromptCache.text}\n【这一场的表情密度】${stickerMoodLine(readLwStickerEveryNSync(home))}`
  } catch (error) {
    console.warn(`luwi-channel: the sticker list could not be read: ${error?.message ?? error}`)
    return ''
  }
}

/** 第一次启动 / 卡被删掉: 从包内默认播种 (不覆盖已有内容) */
function ensurePersonaCard() {
  const path = personaCardPath()
  if (path === null) return
  try {
    if (statSync(path).size > 0) return
  } catch {
    // 没有这一份: 往下播种
  }
  const packed = PERSONA_PACKED
  try {
    const text = readFileSync(packed, 'utf8').trim()
    if (text === '') return
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `${text}\n`, 'utf8')
    console.log(`luwi-channel: the persona card was seeded from ${packed}`)
  } catch (error) {
    // 开发检出里没有包内默认卡 (pack-host 才把它拷进来): 读不到就当"没有可播种的卡", 静默回落到
    // [PERSONA_FALLBACK]; 别的读不动 (权限坏了这类) 仍要说出来. 少打这一行是因为判据的输出尾巴
    // 要干净 —— 2026-11-26 编排侧 accept 就是拿尾巴上的错误行判 unrunnable 的
    if (error?.code !== 'ENOENT') {
      console.warn(`luwi-channel: the persona card was not seeded: ${error?.message ?? error}`)
    }
  }
}

/**
 * 现在在哪一个模式: 读 `$DSH_HOME/modes/.active` (应用每次切模式都重写它)
 *
 * guard 是同步的, 所以模式只能从盘上读, 而**这里每次都读**: 这个文件是几十个字节, 而这道闸只对名单里
 * 那二十几个工具走到这一步 (别的工具在 [cameraAndModeGate] 第一个 if 就返回了) —— 模型的工具调用是
 * 秒级的, 省这一次读换不来什么, 而"切完模式下一步就生效"才要紧。
 *
 * 曾经按 mtime 记过一次, 那笔账不值得记: `video` 与 `phone` 正好一样长, 同一毫秒里写的两次从 mtime
 * 与字节数上看着一模一样
 *
 * 认不出来的一律当**手机模式** (缺省那一个): 文件不在 (还没切过 / 被删了)、读到半个字符、或者写进了
 * 一个我们不认识的名字 —— 那时"闸不开"是安全的那一边 (屏幕工具照旧能用), 而真相由
 * `lw_mode {mode:"status"}` 与提示词那一侧管
 */
function activeMode() {
  const file = homePath(MODES_DIRECTORY, MODE_MARKER)
  if (file === null) return MODE_PHONE
  try {
    const stored = readFileSync(file, 'utf8').trim().toLowerCase()
    if (!stored) return MODE_PHONE
    return RETIRED_MODES.has(stored) ? MODE_PHONE : stored
  } catch {
    return MODE_PHONE
  }
}

/** 占用表的位置: `$DSH_HOME/modes/camera-owner.json` */
function cameraOwnerPath() {
  return homePath(MODES_DIRECTORY, CAMERA_OWNER_FILE)
}

/**
 * 现在谁占着相机 (**没人占 / 文件坏了 / 已经过期都回 null**)
 *
 * 过期那一条是**读的时候顺手判的**, 不挂定时器也不加功耗: 一场崩了 (它的 `turn/end` 不会来) 之后
 * 最多挡 20 分钟, 而那 20 分钟里手动释放那两条入口照旧能用
 */
function cameraOwner(now = Date.now()) {
  const file = cameraOwnerPath()
  if (file === null) return null
  let parsed
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    // 文件不在 / 读到半截 / 不是 JSON: 三种都当"没人占" —— 占用表是一道礼貌的闸, 不是安全边界
    return null
  }
  const sessionId = typeof parsed?.sessionId === 'string' ? parsed.sessionId.trim() : ''
  const at = Number(parsed?.at)
  if (!sessionId || !Number.isFinite(at)) return null
  if (now - at > CAMERA_OWNER_STALE_MS) return null
  const since = Number(parsed?.since)
  return {
    sessionId,
    since: Number.isFinite(since) ? since : at,
    at,
    lens: typeof parsed?.lens === 'string' ? parsed.lens : '',
  }
}

/**
 * 落账 / 续期: 谁在用相机就写谁
 *
 * 回**挡路的那一条** (别人占着) 或 null (写成了, 或者写不成)。写不成时按"没占上"往下走 —— 表写不进
 * 去 (目录只读之类) 也该让取景照常能用, 只记一行日志; 而 `since` 沿用上一条自己的记录, 所以续期不会
 * 把"什么时候开始的"往前挪
 */
async function claimCamera(session, lens = '') {
  const file = cameraOwnerPath()
  if (file === null || !session) return null
  const now = Date.now()
  const current = cameraOwner(now)
  if (current !== null && current.sessionId !== session) return current
  // 续期时**不把已经记下的镜头抹掉**: 大多数调用不点名镜头, 而那一栏是上一次量到的真相
  const lensName = lens || current?.lens || ''
  const table = {
    sessionId: session,
    since: current?.since ?? now,
    at: now,
    ...(lensName ? { lens: lensName } : {}),
  }
  try {
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, `${JSON.stringify(table)}\n`, 'utf8')
    return null
  } catch (error) {
    warn(hostCtx, `the camera owner table could not be written: ${error?.message ?? error}`)
    return null
  }
}

/**
 * 把占用放掉
 *
 * `session` 给了就是"只放这一场那一条" (那一轮的 `turn/end` 走这条, 别的场不会被顺手放掉); 不给就是
 * 强制放 —— 过期的残留 (文件还在, 而 [cameraOwner] 已经当它没人占了) 也走这一条
 */
async function releaseCameraOwner(session = null) {
  const file = cameraOwnerPath()
  if (file === null) return false
  if (session !== null) {
    const current = cameraOwner()
    if (current === null || current.sessionId !== session) return false
  }
  try {
    await rm(file, { force: true })
    return true
  } catch (error) {
    warn(hostCtx, `the camera owner table could not be released: ${error?.message ?? error}`)
    return false
  }
}

/** 这一场会话的 id, 非会话调用 (没有 agent) 回 null */
function sessionIdOf(exec) {
  const id = exec?.agent?.id
  return id === undefined || id === null ? null : String(id)
}

/**
 * 这一场会话的工作目录, 拿不到就是 null
 *
 * 与 dsh 自己的 shell 工具读的是同一个东西 (`agent.session.header.cwd`, 见 tool-bash 的
 * resolveWorkdir), 所以 `lw_linux` 里那个 /work 与"别的工具说的当前目录"是同一个目录
 */
function sessionCwdOf(exec) {
  const cwd = exec?.agent?.session?.header?.cwd
  return typeof cwd === 'string' && cwd.length > 0 ? cwd : null
}

/** 这一次 `lw_mode` 是不是要切进视频模式 */
function wantsVideo(args) {
  return String(args?.mode ?? '').trim().toLowerCase() === MODE_VIDEO
}

/** 镜头名字归一化 (与 `lw_look` 送过桥的那一份同一个写法) */
function normalizeLens(lens) {
  return typeof lens === 'string' ? lens.trim().toLowerCase() : ''
}

/** 会话 id 报前八个字符: 占用表里放的是整条, 而回执里那一句要能读 */
function shortSession(sessionId) {
  return String(sessionId).slice(0, 8)
}

/** 一个时间点的钟点 (设备本地时间), 用在"什么时候开始占的"那一句里 */
function clockOf(ms) {
  const at = new Date(Number(ms))
  const pad = (value) => String(value).padStart(2, '0')
  return `${pad(at.getHours())}:${pad(at.getMinutes())}`
}

/** 视频模式里碰到屏幕类工具的回执 (需求 17): 说清"这个模式的屏幕指镜头, 出口是切模式" */
function screenToolRefusal(name) {
  return `refused: ${name} is not available in video mode. Here "the screen" means the camera`
    + ' picture and nothing else: look with lw_look, or switch back to phone mode first'
    + ' (lw_mode {mode:"phone"}) and take the screenshot there, when the user really means the'
    + ' display in their hand.'
}

/** 相机被别场占着时的回执 (需求 3): 点名哪一场、从什么时候起, 再指两条手动释放的入口 */
function cameraBusyRefusal(owner, name) {
  return `refused: ${name} needs the camera, and another conversation holds it right now`
    + ` (session ${shortSession(owner.sessionId)}, using it since ${clockOf(owner.since)}).`
    + ' Ask the user to switch that one back to phone mode, or to release it from the ball'
    + ' menu\'s "release video mode" row or the settings page\'s video recognition section.'
}

/**
 * 两道闸 (需求 17 与需求 3), 一个 guard
 *
 * 顺序是刻意的: **名单外的工具一次都不碰盘**。宿主里还跑着 dsh 自己那几十个工具 (read / write /
 * bash / grep …), 而 guard 是全局的 —— 它们每次调用都只多一次 Set 查找
 *
 * 名单里的工具则问两件事:
 * 1. 现在是不是视频模式 (读那一个记号) —— 是, 且它是屏幕类 → 拒
 * 2. 相机有没有被别场占着 —— 有, 而这一次调用要用相机 (`lw_look` / 切视频模式) → 拒
 *
 * 占用表那一条**只挡取景与切模式**, 不挡别的: 别场在用相机与"这一场读个电池"无关
 */
function cameraAndModeGate(exec) {
  const name = typeof exec?.name === 'string' ? exec.name : ''
  const screened = VIDEO_MODE_DENIED.has(name)
  const camera = name === 'lw_look' || (name === 'lw_mode' && wantsVideo(exec?.arguments))
  if (!screened && !camera) return undefined
  if (screened && activeMode() === MODE_VIDEO) return screenToolRefusal(name)
  if (!camera) return undefined
  const session = sessionIdOf(exec)
  // 没有会话身份的调用 (非模型那条路) 不问占用: 它既占不上, 也不该被一道它没参与的表挡住
  if (session === null) return undefined
  const owner = cameraOwner()
  if (owner !== null && owner.sessionId !== session) return cameraBusyRefusal(owner, name)
  return undefined
}

/**
 * 订阅一次会话事件 —— **必须走这一条, 不要直接写 `ctx.on('session/event', ...)`**
 *
 * 2026-10-15 真机上查出来的: 会话事件是**带载体**派发的 (`Session.append` 拿 `entry.carrier` 当
 * `this`), 而载体的 `Context.filter` 只放行它那个作用域里的监听器 (cordis
 * `vendor/cordis/src/events.ts` 那句 `hook.global || !filter || filter.call(thisArg, hook.ctx)`)。
 * 插件挂在 profile 上, 于是**本机 agent 跑出来的轮次一条都到不了它** —— 球上「正在想」与回复框
 * 因此一直是空的, 而同步插件那条 `ctx.emit('session/event', session, event)` 是裸主体派发 (没有
 * filter), 所以电脑侧的投影轮次反倒点亮了球。`{ global: true }` 就是 cordis 给的绕开筛选那一条
 * (见 `packages/core/scope/README.md` 的 `scopeTarget`), 加上之后本机的轮次处处看得见
 *
 * @param {object} ctx - 插件上下文。
 * @param {Function} listener - `(session, event)`。
 * @returns {Function} cordis 那句 disposer。
 */
function onSessionEvent(ctx, listener) {
  return ctx.on('session/event', listener, { global: true })
}

/**
 * 一场的轮结束就把相机占用放掉 (需求 3)
 *
 * 主人的口径是**每轮结束就放**: 一轮就是"这一场真的在用相机"那一小段, 所以只有两场同时在跑时才会
 * 撞上, 而一场答完就把相机让出来。轮结束那条链 (`session/event` 的 `turn/end`) 是 dsh 一定会发的;
 * 崩了 / 被中断的那一轮不发, 那就由 20 分钟那条超时兜底 (见 [cameraOwner])
 */
function startCameraOwnerWatch(ctx) {
  onSessionEvent(ctx, (session, event) => {
    // **便宜的判据排最前**: 这几条钩子跑在每条会话事件的同步链上, 而 `isPeerProjection` 要读会话头
    // —— 逐字流与工具结果这些与这里无关的事件, 一个字都不该为它们做
    if (event.type !== 'turn/end') return
    if (isPeerProjection(session)) return
    if (cameraOwnerPath() === null) return
    void releaseCameraOwner(String(session.id))
  })
}

/**
 * 这一场是不是「对端会话在本机的投影」(luwi-dsh-sync 建的影子工作区里那一场)
 *
 * 投影会话的 `turn/start` / `turn/end` / `assistant/message` 是**同步插件自己追加**的 —— 那台机器
 * 上的问与答在本机被折成了正常事件, 于是所有 `session/event` 的听众都会把它们当成"这台机器上刚刚
 * 发生的一轮"。对**主人自己的对话**有效的那些动作不能这么算:
 *   · 念回答/推进回复框: 那不是主人在跟球说话, 而且在真机上撞出过崩溃 (见下)
 *   · 借出/收回相机、写「正在想」那本账、切视频模式那一对模型: 同理
 * 判据用影子根 (`$DSH_HOME/lw/peer-workspaces`, 由 luwi-dsh-sync 的 `shadowRoot` 定死) 而不是
 * 会话 id/来源 —— 投影会话的 user 消息虽然带 `source.via = 'peer'`, 但 `turn/start` 与 `turn/end`
 * 上没有这个记号, 而这几条钩子看的正是轮次
 *
 * 2026-10-14 真机事故: 投影里第一次带上回答之后, 每一句对端的回答都被推去念、也被画进球的回复框,
 * 而那块框超过 5000 字时 `BoxView.render` 会把光标设到截断前的长度上 → `IndexOutOfBoundsException`
 * → 应用每 100 秒崩一次 (logcat 里三条 `setSpan ... ends beyond length 5000`)
 * @param {object} session - 会话 (有 `header.cwd`)。
 * @returns {boolean} 是对端投影就 true。
 */
function isPeerProjection(session) {
  const cwd = session?.header?.cwd
  const root = peerWorkspaceRoot()
  if (typeof cwd !== 'string' || cwd === '' || root === null) return false
  const canonical = normalizePath(cwd)
  return canonical === root || canonical.startsWith(root + sep)
}

/**
 * 影子根 (`$DSH_HOME/lw/peer-workspaces`) 的归一写法
 *
 * **这里一个文件系统调用都不许有**: 这几条钩子跑在**每条会话事件的同步链**上 (`Session.append` 直接
 * 叫监听器), 而会话的 `cwd` 常在 `/storage/emulated/0` (FUSE) 上 —— 2026-10-15 真机上就是一次
 * `realpath` 把 host 拖慢到"投一句话要十几秒" (流式事件一多, 每个事件都卡在 FUSE 上)
 */
function peerWorkspaceRoot() {
  const home = process.env.DSH_HOME
  if (!home) return null
  return normalizePath(join(home, 'lw', 'peer-workspaces'))
}

/**
 * 把一条路径的两种写法归一
 *
 * Android 上 `/data/user/0/<包名>` 与 `/data/data/<包名>` 指同一处: `DSH_HOME` 是前一种, 而影子会话
 * 的 `cwd` 写的是后一种 —— 逐字比会漏 (漏了它, 电脑那一轮的投影会被当成"本机在跑"), 所以比之前先
 * 都换成同一种
 */
function normalizePath(value) {
  return String(value).replace(/^\/data\/data\//, '/data/user/0/')
}

/* ── 视频模式的独立模型 (3.0.2 需求 2) ──────────────────────────────────────
 *
 * 口径: 视频模式那一次请求用主人挑的模型 (`$DSH_HOME/lw/mode-model.json` 的 video 段),
 * 回手机模式再变回来; **GUI 里那个「当前模型」在来回切换后必须与切换前一致** ——
 * `controller.selectModel` 会顺手把部署默认写成被选中的那一个 (commands.ts:171-175 的
 * `saveSelection`), 所以每一次切换之后都要立刻把默认还回去, 这一步是必须的不是锦上添花。
 * 没挑 (两个键都空 / 只填一半) 时一个 RPC 都不发, 每一步都与没有这个功能时完全一样。
 */

/** 应用写的那份配置: `$DSH_HOME/lw/mode-model.json` (与应用侧 `ModeModel.FILE` 同一个约定) */
const MODE_MODEL_FILE = 'mode-model.json'

/**
 * 自建端点挂成哪一条路由 (与应用侧 `ModeModel.ROUTE` 同一个字面量), 以及它的凭据引用
 *
 * 名字必须是**小写连字符**标识: pi-ai 的手写路由只认这种名字, 而这类名字不能走它的登录流 ——
 * 我们本来就用 `apiKeyEnv`, 正好 (见 `llm-pi-ai/README.md` 的 "Sign in to a provider")
 */
const VIDEO_ROUTE = 'luwi-video'
const VIDEO_KEY_REF = 'LUWI_VIDEO_API_KEY'

/** 自建端点那条路由的展示名 (它会出现在 dsh 自己的模型选择器里, 名字要能一眼认出是谁加的) */
const VIDEO_ROUTE_LABEL = 'Luwi 视频模式'

/** 自建端点写进设置与凭据的账 (内存): 指纹没变就不重复写 */
const videoRouteState = { written: null, lastError: null }

/** 宿主写给应用的那份目录: `$DSH_HOME/lw/model-catalog.json` (与应用侧 `LwModel` 同一个约定) */
const MODEL_CATALOG_FILE = 'model-catalog.json'

/** 应用→宿主那条"现在刷一次目录"的记号: `{"at":ms}` (与 balance-request.json 同一个形状) */
const MODEL_CATALOG_REQUEST_FILE = 'model-catalog-request.json'

/** 那份读数: 切了几次 / 还了几次 / 哪几场在视频模型上 (上面那个函数写的) */
const MODE_MODEL_STATE_FILE = 'mode-model-state.json'

/** 应用那个请求记号多久之内算数 (与应用侧 `LwModel.requestFresh` 同一个数, 谁都不许单边改) */
const MODEL_CATALOG_REQUEST_FRESH_MS = 30 * 1000

/**
 * 起来那几次重试的间隔 (2026-10-16 真机上量出来的)
 *
 * 插件挂在**命令行覆盖层**上, 它的 `apply()` 可能早于 web bundle 把 `sessionController` 注册上 ——
 * 那时写出去的目录是 `ok:false` + 空 items, 而这份文件看起来与"这台机器一个模型都没有"一模一样。
 * 所以起来之后按这三个间隔再试, 成了就不再试; 之后还有应用那条请求记号兜着 (打开设置那一段就刷)
 */
const MODEL_CATALOG_RETRY_MS = [3_000, 10_000, 30_000]

/** 载入期只许读一份小文件: 与 luwi-bridge-runner.mjs 读 session-sync.json 那条上限同一个数 */
const MODE_MODEL_MAX_BYTES = 64 * 1024

/** 读数与"要还回去的那一个" (内存): 宿主重启就没了 —— 重启后第一轮本来就没有可还的 */
const modeModelState = {
  switches: 0,
  restored: 0,
  lastError: null,
  lastDefault: null,
  /** 被我们切到视频模型的那几场: 退出那一刻要按名字还回去 (见 [restoreModeModelSessions]) */
  sessions: new Set(),
  /** 那份读数文件是按哪一份配置写的 (配置改了但什么 RPC 都没发时, 靠它把文件补上) */
  writtenConfig: null,
  /** 上一次落盘的那份读数 (含自建端点那一段): 变了才重写 */
  writtenState: null,
}

/** 目录那份文件的取数状态: 起来那几次重试 (`settled` 之后不再自己试, 只认应用的请求记号) */
const modelCatalogState = { settled: false, tries: 0, nextAt: 0 }

/**
 * 读应用写的那份视频模型配置
 *
 * 64 KiB 上限、不是 JSON / 不是对象都回 null 并留一句警告 —— 配置坏掉不该让 lw_mode 整个不干。
 * 文件不在是常态 (没配过), 静默回 null。两个键**都**非空才算配置; 只填一半与全空一样按
 * 「跟随当前模型」算 (与应用侧 `ModeModel.Snapshot.followsCurrent` 同一个口径)
 *
 * 这里**每次都读** (不加缓存): 与 [activeMode] 同一条路 —— 这个文件是几十个字节, 而读它的两个
 * 触发点 (lw_mode 切换 / turn/start) 都是人的节奏, 省这一次读换不来什么, 而"改完设置下一次就
 * 生效"才要紧
 * @returns {{provider: string, model: string}|null} 配置好了的一对, null = 跟随当前模型。
 */
function readModeModelFile() {
  const path = homePath('lw', MODE_MODEL_FILE)
  if (path === null) return { video: null, endpoint: null }
  let text
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return { video: null, endpoint: null }
  }
  if (text.length > MODE_MODEL_MAX_BYTES) {
    console.warn(`luwi-channel: ${path} is larger than 64 KiB, ignoring it`)
    return { video: null, endpoint: null }
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    console.warn(`luwi-channel: ${path} is not valid JSON, ignoring it: ${error?.message ?? error}`)
    return { video: null, endpoint: null }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    console.warn(`luwi-channel: ${path} is not a JSON object, ignoring it`)
    return { video: null, endpoint: null }
  }
  const pairOf = (section) => {
    if (section === null || typeof section !== 'object' || Array.isArray(section)) return null
    const provider = typeof section.provider === 'string' ? section.provider.trim() : ''
    const model = typeof section.model === 'string' ? section.model.trim() : ''
    return provider === '' || model === '' ? null : { provider, model }
  }
  const fieldsOf = (section) => {
    if (section === null || typeof section !== 'object' || Array.isArray(section)) return null
    const str = (key) => (typeof section[key] === 'string' ? section[key].trim() : '')
    const url = str('url')
    const model = str('model')
    // 自建端点要**地址与模型名都在**才算配好 (pi-ai 对手写路由要求非空 models, 只有地址起不来)
    if (url === '' || model === '') return null
    return {
      url,
      model,
      api: str('api') || 'openai-completions',
      apiKey: str('apiKey'),
    }
  }
  return { video: pairOf(parsed.video), endpoint: fieldsOf(parsed.endpoint) }
}

/**
 * 读应用写的那份视频模型配置
 *
 * 两种档**只有一份生效**: 填了自建端点 (`endpoint` 段地址与模型名都在) 就走它, 否则是 `video` 段
 * 那一对 (目录里挑的 / 跟随当前)。两个都空 = 跟随当前模型 = 一个 RPC 都不发
 *
 * 这里**每次都读** (不加缓存): 与 [activeMode] 同一条路 —— 这个文件是几十个字节, 而读它的两个
 * 触发点 (lw_mode 切换 / turn/start) 都是人的节奏, 省这一次读换不来什么, 而"改完设置下一次就
 * 生效"才要紧
 * @returns {{provider: string, model: string}|null} 视频模式该用的那一对, null = 跟随当前模型。
 */
function readModeModelConfig() {
  const { video, endpoint } = readModeModelFile()
  if (endpoint) return { provider: VIDEO_ROUTE, model: endpoint.model }
  return video
}

/** 自建端点那一段 (没配好就是 null) */
function readModeEndpoint() {
  return readModeModelFile().endpoint
}

/**
 * 「切不切, 切到哪」的判定 (纯函数, `tools/check-mode-model.mjs` 量的是这一份)
 *
 * @param {string} activeMode 现在的模式 (读 `modes/.active` 的那一个)。
 * @param {{provider: string, model: string}|null} config 应用写的那对 (null = 跟随当前)。
 * @param {{provider: string, model: string}|null} sessionModel 这一场当前生效的模型
 *   (modelSelection 投影的 `pending ?? lastUsed`, 见 [readSessionModel])。
 * @param {{provider: string, model: string}|null} restoreModel 要还回去的那一个
 *   (进入视频那一刻记下的 lastDefault, 与部署默认同步; 没有就是 null)。
 * @returns {null|{provider: string, model: string}|{restore: true, provider: string, model: string}}
 *   null = 什么都不做 (默认 / 相同 / 读不到那一场的模型 / 别的模式); 无 restore = 切到这一对;
 *   restore = 把这一场切回 restoreModel。
 */
function resolveModeModel(activeMode, config, sessionModel, restoreModel) {
  if (!config) return null
  const same = (left, right) => left !== null && right !== null
    && left.provider === right.provider && left.model === right.model
  if (activeMode === MODE_VIDEO) {
    if (!sessionModel) return null
    if (same(sessionModel, config)) return null
    return { provider: config.provider, model: config.model }
  }
  if (activeMode === MODE_PHONE) {
    if (!sessionModel || !restoreModel) return null
    // 还没切过去 (或已经还回来了) 就不用还; 要还的与视频模型一样也不发 (发了也是同一个)
    if (!same(sessionModel, config)) return null
    if (same(sessionModel, restoreModel)) return null
    return { restore: true, provider: restoreModel.provider, model: restoreModel.model }
  }
  return null
}

/**
 * 这一场当前生效的模型: modelSelection 投影的 pending, 没有就是 lastUsed
 *
 * 投影由 dsh 的 `sessionProjections` 服务养着 (modelSelection 单元, session-controller 挂的),
 * 与 `sessionController.selectModel` 写的是同一份账 —— 所以"要不要发 RPC"的判据直接读它,
 * pending 已经等于目标的那一轮一个 RPC 都不发 (每轮只发一次)
 */
function readSessionModel(ctx, agent) {
  try {
    const state = ctx.get('sessionProjections')?.stateOf?.(agent?.session, 'modelSelection')
    const current = state?.pending ?? state?.lastUsed
    if (current && typeof current.provider === 'string' && typeof current.model === 'string') {
      return { provider: current.provider, model: current.model }
    }
  } catch (error) {
    console.warn(`luwi-channel: could not read the session's model: ${error?.message ?? error}`)
  }
  return null
}

/**
 * 把一场会话的模型按口径校正一次
 *
 * @param ctx 宿主上下文。
 * @param {string|null} sessionId 会话 id (null = 没有会话身份, 不做)。
 * @param {string} mode 目标模式 (video | phone)。
 * @param {{provider: string, model: string}|null} preDefault 切进视频**前**那一刻的部署默认
 *   (调用方现取的, 不信任旧值): selectModel 之后立刻把它 saveSelection 回去。
 * @returns {object|null} 实际做了的那一次 (与 [resolveModeModel] 的结论同形), 没做就是 null。
 */
async function applyModeModelToSession(ctx, sessionId, mode, preDefault) {
  if (sessionId === null) return null
  const controller = ctx.get('sessionController')
  const defaults = ctx.get('agentDefaultModel')
  if (!controller || !defaults) return null
  const resolved = await ctx.agents.withoutInitiator(() => controller.resolveAgent(sessionId))
  if ('error' in resolved) throw resolved.error
  const sessionModel = readSessionModel(ctx, resolved.agent)
  const restore = modeModelState.lastDefault
    ?? (typeof defaults.currentSelection === 'function' ? defaults.currentSelection() : null)
  const conclusion = resolveModeModel(activeMode(), readModeModelConfig(), sessionModel, restore)
  if (!conclusion) return null
  await controller.selectModel({
    sessionId, provider: conclusion.provider, model: conclusion.model,
  })
  if (conclusion.restore) {
    // selectModel 顺手把部署默认写成了被选中的那一个 —— 这里把它还回去 (必须的一步)
    if (typeof defaults.saveSelection === 'function') {
      await defaults.saveSelection({ provider: conclusion.provider, model: conclusion.model })
    }
    modeModelState.restored += 1
    modeModelState.lastDefault = null
    modeModelState.sessions.delete(sessionId)
  } else {
    if (preDefault && typeof defaults.saveSelection === 'function') {
      await defaults.saveSelection(preDefault)
    }
    modeModelState.lastDefault = preDefault
    modeModelState.switches += 1
    // 记下这一场: 退出视频模式那一刻要按名字还回去, 而不是等它的下一轮 (见下面那个函数)
    modeModelState.sessions.add(sessionId)
  }
  modeModelState.lastError = null
  await writeModeModelState()
  return conclusion
}

/**
 * 退出视频模式那一刻, 把**被我们切过的那几场**当场还回去 (2026-10-16 真机上量出来的那一笔)
 *
 * 为什么不能只靠 `turn/start` 那一个兜底: 真机上量到的是 —— 轮开始之后 selectModel 才落地, 而那一轮
 * 的**第一个请求**已经发出去了, 于是"退出后再发一句"的第一句仍然用视频模型回, 与主人要的"回到 A"
 * 差一轮。所以退出那一刻就按记下来的名字还 (只还**当前在跑**的: `resolveAgent` 会把冷会话恢复起来,
 * 那等于替主人开一场)
 *
 * 与 [resolveModeModel] 同一份算术: 那一场还在视频模型上、并且与"要还的那一个"不同, 才发 RPC
 * @param ctx 宿主上下文。
 * @returns 这一次真的还回去几场。
 */
async function restoreModeModelSessions(ctx) {
  if (modeModelState.sessions.size === 0) return 0
  const controller = ctx.get('sessionController')
  const defaults = ctx.get('agentDefaultModel')
  if (!controller || !defaults) return 0
  const config = readModeModelConfig()
  if (config === null) {
    // 配置被清掉了 (跟随当前模型): 没有"视频模型"可认, 也就没有什么要还原的
    modeModelState.sessions.clear()
    return 0
  }
  const listed = await controller.list({}, new AbortController().signal)
  // 判据是 `agentAvailable` 而不是 `running`: 退出那一刻视频那一轮**已经结束** (running=false),
  // 而会话自己的 Agent 还活着 —— 真机上按 running 判过一次, 结果是"退出时一场都没还, 第一句仍用
  // 视频模型回"。而 `agentAvailable` 为真时 resolveAgent 拿的是活着的那个 Agent, **不会唤醒冷会话**
  const live = new Set(
    (listed?.items ?? [])
      .filter((item) => item && item.agentAvailable === true && item.origin !== 'subagent' && !item.parentSessionId)
      .map((item) => String(item.sessionId)),
  )
  let restored = 0
  for (const sessionId of [...modeModelState.sessions]) {
    // Agent 已经不在的那几场从这里摘掉: 它下一次开轮时由 turn/start 那一条兜
    if (!live.has(sessionId)) {
      modeModelState.sessions.delete(sessionId)
      continue
    }
    try {
      const resolved = await ctx.agents.withoutInitiator(() => controller.resolveAgent(sessionId))
      if ('error' in resolved) throw resolved.error
      const sessionModel = readSessionModel(ctx, resolved.agent)
      const restore = modeModelState.lastDefault ?? defaults.currentSelection()
      const conclusion = resolveModeModel(MODE_PHONE, config, sessionModel, restore)
      if (!conclusion) {
        // 已经不在视频模型上 (或没有可还的): 这一场不用再记着
        modeModelState.sessions.delete(sessionId)
        continue
      }
      await controller.selectModel({
        sessionId, provider: conclusion.provider, model: conclusion.model,
      })
      if (typeof defaults.saveSelection === 'function') {
        await defaults.saveSelection({ provider: conclusion.provider, model: conclusion.model })
      }
      modeModelState.restored += 1
      modeModelState.sessions.delete(sessionId)
      restored += 1
    } catch (error) {
      modeModelState.lastError = `restoring ${sessionId} after the mode switch failed: ${error?.message ?? error}`
    }
  }
  if (restored > 0) {
    modeModelState.lastDefault = null
    modeModelState.lastError = null
  }
  await writeModeModelState()
  return restored
}

/** `lw_mode op=status` 里 model 那一行的读数 (与施工单里那份字段一一对应) */
function modeModelStatus() {
  const endpoint = readModeEndpoint()
  return {
    configured: readModeModelConfig(),
    active: modeModelState.lastDefault,
    switches: modeModelState.switches,
    restored: modeModelState.restored,
    lastError: modeModelState.lastError,
    sessions: [...modeModelState.sessions],
    endpoint: {
      // 地址与模型名 (没配好时都是空), 以及**这一档现在挂的是哪条路由**
      url: endpoint?.url ?? '',
      model: endpoint?.model ?? '',
      api: endpoint?.api ?? '',
      keySet: (endpoint?.apiKey ?? '') !== '',
      route: endpoint ? VIDEO_ROUTE : '',
      lastError: videoRouteState.lastError,
    },
  }
}

/** 把一段路径拼成一层的 patch: `['providers']` + 值 → `{providers: 值}` (pi-ai 的 settingsPath) */
function patchAt(path, value) {
  return path.reduceRight((inner, key) => ({ [key]: inner }), value)
}

/**
 * 把自建端点挂成 pi-ai 的一条真路由 (2026-10-16 主人: url / api 等放进视频模式设置)
 *
 * 三件事, 顺序有意:
 * 1. **用户设置**: `settings.update('<pi-ai 的段>', {providers: {'luwi-video': profile}})` ——
 *    providers 是 volatile 字段, 写入即校验, 而且下一轮请求就生效 (不用重启 host)。这条 patch 是
 *    **合并**语义, 所以别人那几条路由 (自建网关 / 目录里的那几家) 一个字节都不动
 * 2. **凭据**: `credentials.set('LUWI_VIDEO_API_KEY', key)` —— key 不进设置文件, 由 pi-ai 每轮请求
 *    经凭据缝取; 端点不要 key 时 profile 里干脆不写 `apiKeyEnv`
 * 3. 指纹没变就一个字节都不写 (这条函数挂在 3 s 轮询上)
 *
 * 清掉自建端点时**不动设置**: 那条路由留在那儿不再被选 (读数里写 route 空), 免得把一条别人可能
 * 也在用的配置删掉 —— 见 3.0.3 施工单第 4 节
 * @param ctx 宿主上下文。
 * @returns {Promise<void>} 失败只写进 [videoRouteState.lastError], 不抛 (轮询那一拍不该因此停摆)。
 */
async function ensureVideoRoute(ctx) {
  const endpoint = readModeEndpoint()
  if (!endpoint) {
    videoRouteState.lastError = null
    return
  }
  const fingerprint = [endpoint.url, endpoint.model, endpoint.api, endpoint.apiKey].join('\u0000')
  if (fingerprint === videoRouteState.written) return
  const settings = ctx.get('settings')
  if (!settings || typeof settings.update !== 'function') {
    videoRouteState.lastError = 'this host has no settings service, so the custom endpoint cannot be mounted'
    return
  }
  try {
    // 段名与那一层的路径**从 pi-ai 自己登记的目录里读**, 不写死: 部署换过行 id 也照样对得上
    const entry = (ctx.get('llm')?.listConfigurableProviders?.() ?? [])
      .find((row) => Array.isArray(row?.settingsPath) && row.settingsPath[0] === 'providers')
    const ns = typeof entry?.settingsNs === 'string' && entry.settingsNs !== '' ? entry.settingsNs : 'llm-pi-ai'
    const path = entry?.settingsPath ?? ['providers']
    const profile = {
      displayName: VIDEO_ROUTE_LABEL,
      api: endpoint.api,
      baseURL: endpoint.url,
      models: [{ id: endpoint.model }],
      ...(endpoint.apiKey === '' ? {} : { apiKeyEnv: VIDEO_KEY_REF }),
    }
    await settings.update(ns, patchAt(path, { [VIDEO_ROUTE]: profile }))
    let credentialProblem = null
    if (endpoint.apiKey !== '') {
      const credentials = ctx.get('credentials')
      if (credentials && typeof credentials.set === 'function') {
        await credentials.set(VIDEO_KEY_REF, endpoint.apiKey)
      } else {
        // 没有凭据缝: 那条路由下一轮会以 MISSING_CREDENTIAL 失败 —— 这句话要留在读数里
        credentialProblem = 'this host has no credentials service, so the endpoint has no key'
      }
    }
    videoRouteState.written = fingerprint
    videoRouteState.lastError = credentialProblem
  } catch (error) {
    // 写入即校验: 地址 / 模型名 / 协议不对时 pi-ai 会在这里拒, 照实记下来给读数看
    videoRouteState.lastError = `mounting the custom endpoint failed: ${error?.message ?? error}`
    videoRouteState.written = null
  }
}

/**
 * 那份读数也落成文件: `$DSH_HOME/lw/mode-model-state.json` (2026-10-16)
 *
 * 三个理由: **量它不必再解那份压缩的会话日志** (`cat` 一下就是"发了几个 RPC"这个数 —— 真机验收
 * 用到的那一条), 应用那一侧以后要看一眼也有个地方, 而"这一场被切走了"这件事因此不是只活在内存里。
 * 原子写, 与 ball-phase.json / balance.json 同一条路
 */
async function writeModeModelState() {
  const path = homePath('lw', MODE_MODEL_STATE_FILE)
  if (path === null) return
  const configured = readModeModelConfig()
  // `configured` 由 [modeModelStatus] 现读给出, 这里只是把它记下来看下一拍要不要补写
  const payload = { v: 1, at: Date.now(), ...modeModelStatus() }
  const temporary = temporaryName(path)
  try {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(temporary, `${JSON.stringify(payload)}\n`)
    await rename(temporary, path)
    // 记下"这份文件是按哪一份配置写的": 配置改了而这一档什么都没做时, 轮询要把它补上 (见 startModeModel)
    modeModelState.writtenConfig = JSON.stringify(configured)
    modeModelState.writtenState = JSON.stringify(modeModelStatus())
  } catch (error) {
    console.warn(`luwi-channel: the mode model state was not written: ${error?.message ?? error}`)
  }
}

/**
 * 模型目录喂给应用的那条 (需求 2 的 T3)
 *
 * 目录只有宿主拿得到 (`sessionController.modelCatalog`, 与 GUI 那个模型选择器同源), 而挑模型的那
 * 一行在应用进程里 —— 还是「文件即真相」: 原子写 (`.tmp` + rename)。起来刷一次, 应用打开那一段时
 * 写的请求记号一出现就刷 (3 s 轮询顺手看一眼)。取不到目录就回 `items: []`, 设置页退两个文本框
 */
async function writeModelCatalog(ctx) {
  const path = homePath('lw', MODEL_CATALOG_FILE)
  if (path === null) return false
  const payload = { v: 1, at: Date.now(), ok: false, current: { provider: '', model: '' }, items: [] }
  try {
    const defaults = ctx.get('agentDefaultModel')
    const controller = ctx.get('sessionController')
    let groups = []
    if (controller && typeof controller.modelCatalog === 'function') {
      const catalog = await controller.modelCatalog()
      groups = catalog?.groups ?? []
      // 先兜底再读 current: 修好之后写出去的 current 才是新选的 (首启那个问题的修法, 见下面)
      await ensureDefaultModelUsable(ctx, groups)
    }
    const current = typeof defaults?.currentSelection === 'function' ? defaults.currentSelection() : null
    if (current) payload.current = { provider: String(current.provider ?? ''), model: String(current.model ?? '') }
    if (controller && typeof controller.modelCatalog === 'function') {
      payload.items = groups.flatMap((group) => (group?.models ?? []).map((model) => ({
        provider: String(group.id ?? ''),
        model: String(model.id ?? ''),
        label: `${group.name ?? group.id} · ${model.name ?? model.id}`,
      })))
    } else {
      // **说得清为什么空**: 起得太早时服务还没挂上, 那不是"这台机器没有模型" (真机 2026-10-16)
      payload.reason = 'this host has no session controller at this moment, so the catalog cannot be read yet'
    }
    payload.ok = payload.items.length > 0
  } catch (error) {
    // 目录取不到不算失败: ok:false + 空 items, 应用那边退文本框, 不让请求死在这
    payload.reason = `building the model catalog failed: ${error?.message ?? error}`
  }
  const temporary = temporaryName(path)
  try {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(temporary, `${JSON.stringify(payload)}\n`)
    await rename(temporary, path)
  } catch (error) {
    console.warn(`luwi-channel: the model catalog was not written: ${error?.message ?? error}`)
    return false
  }
  if (payload.ok) modelCatalogState.settled = true
  return payload.ok
}

/**
 * 首启兜底: 默认那一对模型在目录里不可用时, 换一个能用的 (真机 issue #42, 2026-11-13)
 *
 * dsh-base 把默认定成 `deepseek-official/deepseek-flash`, 这条路由要 API key; 刚装好、只登录了
 * 账号的手机上发第一句就报 "no API key", 必须去模型选择器里点一下才正常。dsh 自己有一处
 * `initializeDefaultModel()`, 但它只在登录那一帧调一次, 而且"已经存过任何 API key"时直接
 * return —— 这里按目录兜一层: 当前这一对不可用时优先换成账号路线, 否则换成目录里第一个有
 * 模型的组。**本进程里只试成一次** (`done`), 之后不再动, 不覆盖主人后来手动改的选择。
 */
const defaultModelFix = { done: false, lastError: null }

async function ensureDefaultModelUsable(ctx, groups) {
  if (defaultModelFix.done) return
  const list = Array.isArray(groups) ? groups : []
  if (list.length === 0) return
  const defaults = ctx.get('agentDefaultModel')
  if (defaults === void 0 || typeof defaults.saveSelection !== 'function') return
  const current = typeof defaults.currentSelection === 'function' ? defaults.currentSelection() : null
  const usable = (pair) => {
    if (pair === null || typeof pair !== 'object') return false
    const group = list.find((item) => item?.id === pair.provider)
    return Array.isArray(group?.models) && group.models.some((model) => model?.id === pair.model)
  }
  if (usable(current)) {
    defaultModelFix.done = true
    return
  }
  const account = list.find((item) => item?.id === 'deepseek-account' && Array.isArray(item.models) && item.models.length > 0)
  const pick = account ?? list.find((item) => Array.isArray(item?.models) && item.models.length > 0)
  if (pick === void 0) return
  try {
    await defaults.saveSelection({ provider: String(pick.id), model: String(pick.models[0].id) })
    defaultModelFix.done = true
    console.info(`luwi-channel: the default model was pointed at ${pick.id}/${pick.models[0].id} (the previous choice was not in the catalog)`)
  } catch (error) {
    defaultModelFix.lastError = `fixing the default model failed: ${error?.message ?? error}`
  }
}

/** 应用那个"现在刷一次目录"的记号是不是刚写的 (30 s 之内) */
async function modelCatalogRequested() {
  const path = homePath('lw', MODEL_CATALOG_REQUEST_FILE)
  if (path === null) return false
  try {
    const at = JSON.parse(await readFile(path, 'utf8'))?.at
    const age = Date.now() - at
    return typeof at === 'number' && age >= 0 && age <= MODEL_CATALOG_REQUEST_FRESH_MS
  } catch {
    return false
  }
}

/**
 * 视频模式独立模型的两处挂载
 *
 * 1. **`turn/start` 钩子 (只根会话)**: 兜住 GUI 自己开的会话 —— 每轮开始读那一场的当前模型,
 *    与 [resolveModeModel] 的结论不同才发 RPC (投影里 pending 已经等于目标就跳过)。
 *    视频模式里顺手认一遍「要还回去的那一个」: 主人在 GUI 里换过模型就以当下的为准重记。
 * 2. **目录那一条**: 起来刷一次 + 应用的请求记号 (3 s 轮询, unref 掉不挡退出)。
 *
 * `lw_mode` 切换那一路不在这里 (它要走 exec 里的 `exec.agent.id`, 见工具定义那一段)
 */
function startModeModel(ctx) {
  onSessionEvent(ctx, (session, event) => {
    if (event.type !== 'turn/start') return
    if (session.meta?.origin === 'subagent') return
    // 登录之后模型那一笔的兜底: 每轮一次 (幂等 + 60 s 节流), 视频模式里它自己会跳过
    void lwAccountAdoptModel(ctx).catch(() => {})
    // 对端投影的那一轮不是在这台机器上跑的: 它不该换本地那一对模型 (见 isPeerProjection)
    if (isPeerProjection(session)) return
    const mode = activeMode()
    if (mode !== MODE_VIDEO && mode !== MODE_PHONE) return
    const sessionId = String(session.id)
    if (mode === MODE_VIDEO) {
      // 主人在 GUI 里换过模型: 以当下的 currentSelection() 为准重记 lastDefault, 不信任旧值
      const defaults = ctx.get('agentDefaultModel')
      const config = readModeModelConfig()
      const current = typeof defaults?.currentSelection === 'function' ? defaults.currentSelection() : null
      if (config && current && modeModelState.lastDefault
        && (current.provider !== modeModelState.lastDefault.provider
          || current.model !== modeModelState.lastDefault.model)
        && (current.provider !== config.provider || current.model !== config.model)) {
        modeModelState.lastDefault = current
      }
    }
    void applyModeModelToSession(ctx, sessionId, mode, null).catch((error) => {
      modeModelState.lastError = `correcting the session model at turn start failed: ${error?.message ?? error}`
    })
  })
  void writeModelCatalog(ctx).catch((error) => {
    warn(ctx, `the model catalog was not written: ${error?.message ?? error}`)
  })
  // 已经登录的机器: 起来就把默认与会话收到账号模型上 (读不到就只记一笔, 不挡启动)
  void lwAccountAdoptModel(ctx).catch((error) => {
    warn(ctx, `the account model was not adopted: ${error?.message ?? error}`)
  })
  // 应用配了自建端点的话, 起来就把它挂上 (第一次进视频模式不必等那 3 s 轮询)
  void ensureVideoRoute(ctx).catch((error) => {
    warn(ctx, `the custom endpoint was not mounted: ${error?.message ?? error}`)
  })
  // 读数也先落一份: 起来就有文件可看 (设备上 `cat` 一下就知道这一档现在是"跟随"还是配了什么)
  void writeModeModelState().catch((error) => {
    warn(ctx, `the mode model state was not written: ${error?.message ?? error}`)
  })
  const timer = setInterval(() => {
    // 自建端点那一段变了就先把它挂成路由 (写设置 + 写凭据) —— 排在校正与目录前面: 那一轮要用的
    // 路由得先在
    void ensureVideoRoute(ctx).catch(() => {})
    // 已经不是视频模式了, 而我们手上还记着被切过的会话: 当场还回去 (球单击 / 设备上那几个脚本
    // 切回手机模式时, 宿主这一段一个 RPC 都没参与, 只能这样看见)
    if (modeModelState.sessions.size > 0 && activeMode() !== MODE_VIDEO) {
      void restoreModeModelSessions(ctx).catch((error) => {
        modeModelState.lastError = `restoring the recorded sessions failed: ${error?.message ?? error}`
      })
    }
    // 配置改了但这一档什么都没做 (比如改回「跟随当前模型」): 读数文件也要跟上, 免得它拿着一份
    // 过期配置给人看 (读数本身是现读的, 过期的是那份落盘的文件)
    if (JSON.stringify(modeModelStatus()) !== modeModelState.writtenState) {
      void writeModeModelState().catch(() => {})
    }
    void modelCatalogRequested().then((wanted) => {
      if (wanted) {
        // 应用在看着呢: 记号一来就刷, 顺便把"起来那几次没成"那笔账重置掉
        modelCatalogState.tries = 0
        modelCatalogState.nextAt = 0
        void writeModelCatalog(ctx).catch(() => {})
        return
      }
      // 起来那几次没成 (服务还没注册) 时按 [MODEL_CATALOG_RETRY_MS] 再试 —— 试满就停手, 之后靠记号
      if (modelCatalogState.settled || modelCatalogState.tries >= MODEL_CATALOG_RETRY_MS.length) return
      if (Date.now() < modelCatalogState.nextAt) return
      modelCatalogState.nextAt = Date.now() + MODEL_CATALOG_RETRY_MS[modelCatalogState.tries]
      modelCatalogState.tries += 1
      void writeModelCatalog(ctx).catch(() => {})
    })
  }, PLUGIN_POLL_MS)
  if (typeof timer.unref === 'function') timer.unref()
}

/**
 * LW 插件 (批次 9): 把应用那一侧的快照变成这个宿主上的工具
 *
 * 分工是刻意的 —— **应用那一侧才是唯一做能力检查、授权与审计的地方**, 这里只负责"让模型看得见"。
 * 装一份插件包不会让工具自动出现, 也没有一条路能绕开那边: 这个函数拿的就是那边给的那份清单
 *
 * 每 [PLUGIN_POLL_MS] 拉一次快照 (回环上一次调用, 代价可以忽略), **revision 没变就什么都不做** ——
 * 于是"在设置页勾一条能力 / 停用 / 卸掉"这些事下一拍就反映到模型眼前, 不用重启 host
 */
const PLUGIN_POLL_MS = 3000

const pluginRegistry = { revision: null, disposers: new Map() }

function startPluginTools(ctx) {
  const tick = async () => {
    let snapshot
    try {
      snapshot = await call('plugin', { op: 'snapshot' })
    } catch (error) {
      // 应用那一侧还没起来 (或者通道还没接上): 下一拍再问, 这不是一个错误
      return
    }
    if (snapshot === null || typeof snapshot !== 'object') return
    if (snapshot.revision === pluginRegistry.revision) return
    applyPluginTools(ctx, snapshot)
  }
  const timer = setInterval(() => void tick(), PLUGIN_POLL_MS)
  if (typeof timer.unref === 'function') timer.unref()
  void tick()
}

/** 一份快照换一套工具: 先把旧的都注销, 再按新的登记 */
function applyPluginTools(ctx, snapshot) {
  pluginRegistry.revision = snapshot.revision
  for (const dispose of pluginRegistry.disposers.values()) {
    try {
      dispose()
    } catch (error) {
      warn(ctx, `unregistering a plugin tool failed: ${error?.message ?? error}`)
    }
  }
  pluginRegistry.disposers.clear()
  for (const plugin of Array.isArray(snapshot.plugins) ? snapshot.plugins : []) {
    for (const tool of Array.isArray(plugin?.tools) ? plugin.tools : []) {
      if (pluginRegistry.disposers.has(tool.name)) continue
      try {
        pluginRegistry.disposers.set(tool.name, ctx.tools.register(pluginTool(plugin, tool)))
      } catch (error) {
        warn(ctx, `the plugin tool ${tool.name} was not registered: ${error?.message ?? error}`)
      }
    }
  }
  const names = [...pluginRegistry.disposers.keys()]
  console.log(`luwi-channel: plugin tools now ${names.length === 0 ? '(none)' : names.join(', ')}`)
}

/**
 * 一个插件工具在模型眼里的样子
 *
 * 名字与参数表全部来自 `plugin.json` (插件不能运行时改自己的工具表), 而**说不说得清它来自插件**很
 * 要紧: 模型要知道这一条不是内置能力, 它背后是别人写的包
 */
function pluginTool(plugin, tool) {
  return defineTool({
    name: tool.name,
    description: `${tool.summary || '(这个插件没给它写摘要)'} —— 来自 LW 插件 ${plugin.name}`
      + ` ${plugin.version} (${plugin.id}), 前缀 ${plugin.toolPrefix}_。它是别人写的包: 每一次能力调用`
      + ' 都由应用那一侧逐次检查声明与授权, 并记一份审计',
    parameters: pluginParameters(tool.params),
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          // additionalProperties 必须显式写出来 —— dsh-tools 在 import 那一刻就编译 schema
          text: { type: 'string', required: true },
          images: { type: 'array', items: { type: 'object', additionalProperties: true } },
        },
      },
      render: (_args, value) => {
        const blocks = [{ type: 'text', text: value.text }]
        for (const image of Array.isArray(value.images) ? value.images : []) {
          blocks.push({ type: 'image', attachment: image })
        }
        return blocks
      },
    },
    async execute(args) {
      const result = await call('plugin', { op: 'invoke', id: plugin.id, tool: tool.name, args: drop(args) })
      return await pluginAnswer(result)
    },
  })
}

/** 协议里那份参数窄子集, 原样交给 dsh-tools (多一个键在装包的时候就拒了) */
function pluginParameters(params) {
  if (params === null || typeof params !== 'object') return {}
  const kept = {}
  for (const [name, value] of Object.entries(params)) {
    if (value === null || typeof value !== 'object') continue
    const one = { type: String(value.type ?? 'string') }
    if (typeof value.description === 'string') one.description = value.description
    if (value.required === true) one.required = true
    if (Array.isArray(value.enum)) one.enum = value.enum
    if (value.items !== undefined) one.items = pluginParameters({ items: value.items }).items
    kept[name] = one
  }
  return kept
}

/** 插件回的那一份: 一句话 + 它交出来的几张图 (路径), 图按 `lw_look` 那条路当附件交给模型 */
async function pluginAnswer(result) {
  const text = answerOf(result)
  const paths = Array.isArray(result?.images)
    ? result.images.filter((one) => typeof one === 'string' && one.length > 0)
    : []
  if (paths.length === 0) return { text, images: [] }
  const { images, note } = await attachPictures(paths)
  if (images.length === 0) {
    return {
      text: `${text}\n(图没有随结果交上来: ${note ?? '读不到那几张图'}; 路径是 ${paths.join(', ')})`,
      images: [],
    }
  }
  return { text, images }
}

/**
 * 画像只认这几个键 (方案 §6.1: 作息 / 称呼 / 雷区 / 偏好怎么被安慰)
 *
 * **必须放在 `const TOOLS` 之前** (2026-11-20 审查抓到的 blocker): `lw_memory` 的参数描述在
 * **模块求值**时就拼这个数组, 而 TOOLS 数组在两千行处就求值了 —— 声明留在后面会让整个插件
 * `Cannot access 'PROFILE_KEYS' before initialization`, 39 个工具一个都不注册 (预设引用
 * `{{lw_persona}}` 的那几档还会 fail loud)
 */
const PROFILE_KEYS = Object.freeze(['call', 'sleep', 'work', 'taboo', 'comfort', 'like', 'dislike', 'note'])

const TOOLS = []

/* ── 触摸脚本 (2.8.1 落实表 #54) ────────────────────────────────────────────
 *
 * 一份脚本 = 一个名字 + 一串有序步骤, 落在 `$DSH_HOME/lw/scripts/<名字>.json`, 一份一个文件,
 * 多份之间只靠名字与文件分开. 步骤只有 `{op, args}` 两个键, op 指向一个**已经实现**的单步工具
 * (见 [SCRIPT_STEP_TOOLS]), args 原样交给它 —— 脚本这一层不解释触屏, 只负责"按顺序跑, 停在
 * 该停的地方, 每步留一条回执"
 */

/** 一份脚本最多几步: 再多就不是"一次能看完的清单", 而是把一整场对话塞进一次调用 */
const SCRIPT_MAX_STEPS = 32

/** 名字最长几个字 (名字就是文件名, 太长了回执里也念不完) */
const SCRIPT_NAME_MAX = 40

/** 一次 run 的总预算: 缺省十分钟, 上限一小时, 每一步开跑之前核一次 */
const SCRIPT_RUN_BUDGET_MS = 10 * 60 * 1000
const SCRIPT_RUN_BUDGET_MAX_MS = 60 * 60 * 1000

/**
 * 步骤的 op -> 工具名: 每一个都指向已经实现的单步工具, 脚本不另写触屏逻辑
 *
 * 顺序就是说明里念的那一串, 报错也按这个顺序念
 */
const SCRIPT_STEP_TOOLS = new Map([
  ['tap', 'lw_tap'],
  ['swipe', 'lw_swipe'],
  ['gesture', 'lw_gesture'],
  ['type', 'lw_type'],
  ['key', 'lw_key'],
  ['key_combo', 'lw_key_combo'],
  ['wait_text', 'lw_wait_text'],
  ['screenshot', 'lw_screenshot'],
])

/** op 表念成一行 (说明与报错用) */
const SCRIPT_OPS_TEXT = [...SCRIPT_STEP_TOOLS.keys()].join(' / ')

/** 脚本目录: `$DSH_HOME/lw/scripts`, 没设 DSH_HOME 回 null */
function scriptRoot() {
  return homePath('lw', 'scripts')
}

/**
 * 名字过一遍 (纯函数): 归一后的名字, 不合法就抛
 *
 * 名字就是文件名, 所以只放行文件名安全的那几类字符; 中文照收 (`\p{L}` 认它)
 */
function scriptNameOf(raw) {
  const name = String(raw ?? '').trim()
  if (name === '') {
    throw new Error('lw_script needs a name: that is how one script is told from another')
  }
  if (name.length > SCRIPT_NAME_MAX) {
    throw new Error(`a script name holds at most ${SCRIPT_NAME_MAX} characters (this one has ${name.length})`)
  }
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u.test(name)) {
    throw new Error('a script name starts with a letter or a digit and then holds letters,'
      + ` digits, spaces, dots, underscores and dashes: ${JSON.stringify(name)} is not one`)
  }
  return name
}

/** 一份脚本落在哪: `$DSH_HOME/lw/scripts/<名字>.json` */
function scriptPathOf(name) {
  const root = scriptRoot()
  if (root === null) {
    throw new Error('this profile has no DSH_HOME, so a script has nowhere to live')
  }
  return join(root, `${name}.json`)
}

/** 一步缺哪些参数 (纯函数, 空串 = 齐了): 与那个单步工具自己的必填项同一套 */
function scriptMissingArgs(op, args) {
  const given = (key) => args[key] !== undefined && args[key] !== null
  if (op === 'tap') {
    if (given('text') && (given('x') || given('y'))) return 'takes either a text or x and y, not both'
    if (!given('text') && !(given('x') && given('y'))) return 'needs a text to press, or both x and y'
  }
  if (op === 'swipe') {
    for (const key of ['fromX', 'fromY', 'toX', 'toY']) {
      if (!given(key)) return `needs ${key}`
    }
  }
  if (op === 'gesture') {
    const paths = Array.isArray(args.paths) ? args.paths : []
    if (paths.length === 0) return 'needs paths: one object per finger'
    for (const path of paths) {
      const points = Array.isArray(path?.points) ? path.points : []
      if (points.length < 2) return 'needs at least two points per path (one point is not a gesture)'
    }
  }
  if (op === 'type' && !(typeof args.text === 'string' && args.text !== '')) {
    return 'needs the text to type'
  }
  if (op === 'key') {
    if (given('key') && given('code')) return 'takes either key or code, not both'
    if (!given('key') && !given('code')) return 'needs the key to press, by name or by number'
  }
  if (op === 'key_combo') {
    const keys = Array.isArray(args.keys) ? args.keys : []
    if (keys.length < 2) return 'needs at least two keys to hold together'
  }
  if (op === 'wait_text' && !(typeof args.text === 'string' && args.text.trim() !== '')) {
    return 'needs the text to wait for'
  }
  return ''
}

/** 一步过一遍 (纯函数): 齐了回 `{op, args}`, 不齐回 `{problem}` */
function scriptStepOf(step, index) {
  const at = `step ${index}`
  if (step === null || typeof step !== 'object' || Array.isArray(step)) {
    return { problem: `${at} is not an object: every step is {"op": ..., "args": {...}}` }
  }
  const op = String(step.op ?? '').trim().toLowerCase()
  if (!SCRIPT_STEP_TOOLS.has(op)) {
    return { problem: `${at} has op ${JSON.stringify(step.op)}; the ops are ${SCRIPT_OPS_TEXT}` }
  }
  const args = step.args ?? {}
  if (args === null || typeof args !== 'object' || Array.isArray(args)) {
    return { problem: `${at} (${op}) has args that are not an object` }
  }
  const missing = scriptMissingArgs(op, args)
  if (missing !== '') return { problem: `${at} (${op}) ${missing}` }
  return { op, args }
}

/** 一整份脚本过一遍 (纯函数): 齐了回 `{steps}`, 不齐回 `{problem, index}` */
function scriptStepsOf(steps) {
  if (!Array.isArray(steps) || steps.length === 0) {
    return { problem: 'a script needs steps: a non-empty array of {"op": ..., "args": {...}}' }
  }
  if (steps.length > SCRIPT_MAX_STEPS) {
    return { problem: `a script holds at most ${SCRIPT_MAX_STEPS} steps (this one has ${steps.length})` }
  }
  const parsed = []
  for (let index = 0; index < steps.length; index += 1) {
    const one = scriptStepOf(steps[index], index + 1)
    if (one.problem !== undefined) return { problem: one.problem, index: index + 1 }
    parsed.push(one)
  }
  return { steps: parsed }
}

/** 一份存着的脚本: `{name, steps, createdAt, updatedAt}`, 读不动 / 没有就回 null */
function readScriptFile(file) {
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    return saved !== null && typeof saved === 'object' ? saved : null
  } catch {
    return null
  }
}

/** op 对应的那个工具: 脚本只调已经注册的单步工具, 不另写一条路 */
function scriptToolFor(op) {
  const wanted = SCRIPT_STEP_TOOLS.get(op)
  const tool = TOOLS.find((one) => one.name === wanted)
  if (tool === undefined || typeof tool.execute !== 'function') {
    throw new Error(`a ${op} step needs ${wanted}, and it is not registered on this host`)
  }
  return tool
}

/** 步骤自己那句话: 没写就补一句"哪份脚本的第几步", 每步的回执因此认得出是谁的 */
function scriptStepNote(given, name, index) {
  const text = typeof given === 'string' ? given.trim() : ''
  if (text !== '') return text
  return `script "${name}" step ${index}`
}

/** 这一步要调哪个工具 (op 已经过校验, 一定有) */
function scriptToolNameOf(op) {
  return SCRIPT_STEP_TOOLS.get(op) ?? ''
}

/**
 * lw_tap 的 then 链 (2026-12-01, 省秒): 按完接着在**同一趟调用**里再做几步
 *
 * 与 lw_script 的分工: 脚本要 create 再 run 两次往返, 还得提前知道整条链, 是"存下来反复跑的回放";
 * then 是"这一下之后紧跟的那一两步", 模型照旧走一步看一步, 只是把紧跟的动作并进同一次调用 ——
 * 少一次往返, 不必预判整屏以后的样子
 */
const THEN_MAX_STEPS = 8
const THEN_BUDGET_MS = 60 * 1000

/** 取出并校验 then (纯函数): 齐了回 `{steps}`, 不齐回 `{problem}` */
function thenStepsOf(args) {
  const raw = args?.then
  if (raw === undefined || raw === null) return { steps: [] }
  if (!Array.isArray(raw)) {
    return { problem: 'then takes a list of steps, each {"op": ..., "args": {...}}' }
  }
  if (raw.length === 0) return { steps: [] }
  if (raw.length > THEN_MAX_STEPS) {
    return { problem: `then holds at most ${THEN_MAX_STEPS} steps (this one has ${raw.length})` }
  }
  const parsed = []
  for (let index = 0; index < raw.length; index += 1) {
    const one = scriptStepOf(raw[index], index + 1)
    if (one.problem !== undefined) return { problem: `then ${one.problem}` }
    // 链里再来一条链会让"几层"说不清 (而且守卫只认这一层), 一律拒
    if (one.args?.then !== undefined) {
      return { problem: `then step ${index + 1} carries its own then: put those steps in the same list` }
    }
    parsed.push(one)
  }
  return { steps: parsed }
}

/**
 * 把 then 挂到 lw_tap 上: 一下照样按, 回执照样回, 接着把 then 里的几步一口气做完
 *
 * 参数**先校验再按**: 一条坏的 then 不许在屏幕已经被按过之后才报错
 */
function thenChainedTap(plainTap) {
  return async (args, context) => {
    const chain = thenStepsOf(args)
    if (chain.problem !== undefined) throw new Error(`nothing was pressed: ${chain.problem}`)
    const answer = await plainTap(args, context)
    if (chain.steps.length === 0) return answer
    const started = Date.now()
    const receipts = []
    let stoppedAt = null
    let stopReason = ''
    for (let index = 0; index < chain.steps.length; index += 1) {
      const step = chain.steps[index]
      const at = index + 1
      const closed = scriptRunStopped(context)
      const remaining = THEN_BUDGET_MS - (Date.now() - started)
      const why = closed !== ''
        ? closed
        : (remaining <= 0 ? `then used its ${formatMs(THEN_BUDGET_MS)} budget` : '')
      if (why !== '') {
        stoppedAt = at
        stopReason = why
        receipts.push({ index: at, op: step.op, ok: false, summary: why })
        break
      }
      const stepArgs = { ...step.args, note: scriptStepNote(step.args?.note, 'lw_tap then', at) }
      const refusal = scriptStepGuard(context, scriptToolNameOf(step.op), stepArgs)
      if (refusal !== '') {
        stoppedAt = at
        stopReason = refusal
        receipts.push({ index: at, op: step.op, ok: false, summary: refusal })
        break
      }
      console.log(`lw_tap: then step ${at}/${chain.steps.length} op=${step.op}`)
      let text
      try {
        const rawAnswer = await scriptToolFor(step.op).execute(stepArgs, context)
        text = typeof rawAnswer === 'string' ? rawAnswer : String(rawAnswer?.text ?? '')
      } catch (error) {
        const failed = String(error?.message ?? error)
        stoppedAt = at
        stopReason = failed
        receipts.push({ index: at, op: step.op, ok: false, summary: failed })
        break
      }
      const failed = scriptStepFailureOf(step.op, text)
      const summary = text.split('\n')[0] ?? ''
      if (failed !== '') {
        stoppedAt = at
        stopReason = failed
        receipts.push({ index: at, op: step.op, ok: false, summary })
        break
      }
      receipts.push({ index: at, op: step.op, ok: true, summary })
    }
    // 一次调用里真做完了一串, 就不必再劝"合并"了
    if (stoppedAt === null) clearBatchStreak()
    const lines = [stoppedAt === null
      ? `then: the ${chain.steps.length} step(s) after the press ran in this same call, one round trip`
      : `then: stopped at step ${stoppedAt} of ${chain.steps.length}: ${stopReason}`]
    for (const receipt of receipts) {
      lines.push(`  ${receipt.index}. ${receipt.op} ${receipt.ok ? 'ok' : 'FAILED'}: ${receipt.summary}`)
    }
    if (stoppedAt !== null) lines.push(`stoppedAt=${stoppedAt}; step(s) after it were not run`)
    return `${answer}\n${lines.join('\n')}`
  }
}

/**
 * 一步也要过派发层那几道闸 (blocker ①)
 *
 * 参数按"这一步就是一次工具调用"交过去 —— 数步那道闸于是数得到这一步 (探索的 60 步预算不会再被
 * 一份脚本压成 1 步), 主动场那道闸于是按步写审计、按档位拒, 视频模式那道闸于是按步拒
 *
 * 闸回一句理由就是拒: **这一下不发出去**, 脚本停在这一步 —— 与真的调用被拒是同一句话
 */
function scriptStepGuard(exec, name, args) {
  if (name === '') return ''
  const call = { ...(exec ?? {}), name, arguments: args }
  for (const guard of pluginGuards) {
    let verdict
    try {
      verdict = guard(call)
    } catch (error) {
      // 闸自己坏了不许静默放行: 记一行, 按拒处理 (与 dsh 派发层同一个口径)
      console.warn(`luwi-channel: a tool guard threw on a script step (${name}): ${error?.message ?? error}`)
      return `${name} was refused: the host gate could not decide (${error?.message ?? error})`
    }
    if (typeof verdict === 'string' && verdict !== '') return verdict
  }
  return ''
}

/**
 * 这一场探索是否已经收摊 (blocker ①: 到点 / 步数用完之后, 脚本不许再往主人的真屏上按)
 *
 * 只认"脚本跑在探索那一场里"这一档: 别的会话里 `exploreRun.session` 是空的, 一次都不多问
 */
function scriptRunStopped(exec) {
  const session = sessionIdOf(exec)
  if (session === null || exploreRun.session === null || session !== exploreRun.session) return ''
  if (exploreRun.over === true) {
    return 'the exploration this script runs inside is over (out of time, out of steps, or cancelled)'
  }
  if (exploreRun.stepLimit > 0 && exploreRun.steps >= exploreRun.stepLimit) {
    return `the exploration used its whole step budget (${exploreRun.steps}/${exploreRun.stepLimit})`
  }
  return ''
}

/**
 * 脚本是明文 JSON 落在盘上: 凭据形状的 `type` 文字不写进去 (审查 minor ⑦)
 *
 * 与记忆那道形状闸同一个理由, 但只拦"明显是凭据"的那几类 —— 搜索词 / 地址 / 链接这类用户真的想
 * 让脚本重复输入的东西不拦
 */
const SCRIPT_SECRET_SHAPES = Object.freeze([
  { label: 'a verification code, card or account number (6+ digits in a row)', test: /\d{6,}/u },
  { label: 'a password / passcode / PIN', test: /(password|passcode|\bpin\b|密码|口令|验证码)/iu },
  { label: 'a key or a token', test: /(api[_-]?key|access[_-]?token|secret|sk-[A-Za-z0-9]{12,})/iu },
])

/** 这一步要不要拒收落盘 (空串 = 可以): 只看 type 那一步的文字 */
function scriptSecretIn(step) {
  if (step?.op !== 'type') return ''
  const text = typeof step.args?.text === 'string' ? step.args.text : ''
  for (const one of SCRIPT_SECRET_SHAPES) {
    if (one.test.test(text)) return one.label
  }
  return ''
}

/**
 * 同一刻只跑一份脚本 (审查 minor ⑤)
 *
 * 两份脚本同时按同一块屏, 步与步之间就会互相踩 (A 的第二步落在 B 刚换过的界面上), 而回执照样说
 * "成功" —— 后到的那一份直接拒掉
 */
const scriptRun = { name: '', startedAt: 0 }

/** 预算到点的那一记标记 (答案永远不是 symbol, 所以拿它认) */
const SCRIPT_BUDGET_OUT = Symbol('script-budget-out')

/** 调用方取消 (dsh 的 `exec.signal`) 的那一记标记 */
const SCRIPT_ABORTED = Symbol('script-aborted')

/**
 * 答尾那段机器可读的 JSON (没按格式交就回 null)
 *
 * 从**最后一个** `\n{\n` 起算, 解析不过就当没有 —— 工具自己写的那一段永远在最后, 而屏上的字 /
 * 输入的文字不会被当成判据 (2026-11-25 审查 minor: 拿整段答案做子串会被回显文字误伤)
 */
function scriptAnswerJson(answer) {
  const text = String(answer ?? '').trim()
  if (text === '') return null
  // 有的工具把整份 JSON 原样交回来 (`simpleTool` 那一档, 比如 `lw_gesture`): 整段就是那份 JSON
  if (text.startsWith('{') && text.endsWith('}')) {
    try {
      const whole = JSON.parse(text)
      if (whole !== null && typeof whole === 'object' && !Array.isArray(whole)) return whole
    } catch {
      // 不是一份 JSON: 往下按尾巴找
    }
  }
  const start = text.lastIndexOf('\n{\n')
  if (start < 0) return null
  try {
    const value = JSON.parse(text.slice(start + 1))
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

/**
 * 这几行是**工具自己写的整行** (行首对齐), 不是屏上或输入框里的字
 *
 * 只认行首, 于是"屏幕上一行字正好写着 effect=unchanged"不会被当成失败 —— 那种行在答案里是
 * `  + "effect=unchanged"` 或被引号包着的, 顶不到行首
 */
const SCRIPT_FAILURE_LINES = Object.freeze([
  { test: /^not pressed:/mu, why: 'the step was not sent (the tool said not pressed)' },
  { test: /^effect=unchanged:/mu, why: 'the press changed nothing (effect=unchanged)' },
  { test: /^recover=giveup:/mu, why: 'the press changed nothing and the target is gone (recover=giveup)' },
  { test: /^the device did not report the gesture as delivered/mu, why: 'the device did not report the gesture as delivered' },
  { test: /^no picture was written:/mu, why: 'no picture was written' },
  { test: /^nothing matched: /mu, why: 'nothing on the screen matched that name' },
  { test: /^[0-9]+ controls on displayId [0-9]+ say that, so nothing was pressed/mu, why: 'more than one control says that name, so nothing was pressed' },
  { test: /^the press did not go through: /mu, why: 'the press did not go through' },
  { test: /^the accessibility service is off/mu, why: 'the accessibility service is off, so nothing can be pressed by name' },
  { test: /^the screen could not be read:/mu, why: 'the screen could not be read' },
  { test: /^could not read displayId [0-9]+ while waiting/mu, why: 'the screen could not be read while waiting' },
  { test: /^"[^\n]*" did not appear on displayId [0-9]+ within/mu, why: 'the text did not appear in time' },
  { test: /^refused:/mu, why: 'the step was refused' },
  { test: /so nothing was pressed: a sleeping screen keeps showing/u, why: 'the screen was asleep, so nothing was pressed' },
])

/**
 * 这几档的动作要屏**醒着**才落得下去: 睡着的屏照样收下事件却什么也不做
 *
 * `key` / `key_combo` 不在这一档, 而且是故意的 —— 睡屏上按 WAKEUP 正是把屏叫醒的那条正路,
 * 拿屏态把它们判成失败会把唯一的出路堵掉. 它们的回执里仍然带 `screen`, 调用方看得见.
 */
const SCRIPT_SCREEN_BOUND_OPS = new Set(['tap', 'swipe', 'gesture', 'type'])

/**
 * 这一步的答案说的是"没成"吗 (纯函数): 空串 = 成了
 *
 * 两档证据, 都不用"整段答案里有没有某个词"这种判法 (审查 blocker ② / minor ⑥):
 *   ① **设备自己报的那一份** (答尾 JSON, 或整份 JSON 答案: `screen` / `tapped` / `swiped` /
 *      `skip` / `written`) —— 睡着的屏照样收下事件却什么也不做, 它回来的仍是 `swiped:true`,
 *      只有 `screen` 说得清. **屏态那一格只有真正落了的那几档 (tap / swipe / gesture / type)
 *      才判**, 见 [SCRIPT_SCREEN_BOUND_OPS]
 *   ② 工具自己写的**整行**协议标记 (见 [SCRIPT_FAILURE_LINES])
 */
function scriptStepFailureOf(op, answer) {
  const text = String(answer ?? '')
  const tail = scriptAnswerJson(text)
  const screen = typeof tail?.screen === 'string' ? tail.screen : ''
  if (screen !== '' && screen !== 'on' && SCRIPT_SCREEN_BOUND_OPS.has(op)) {
    return `the screen was ${screen}, and a sleeping screen does not take injected presses`
  }
  if (tail?.tapped === false || tail?.swiped === false) {
    return 'the device did not report the gesture as delivered'
  }
  if (typeof tail?.skip === 'string' && tail.skip !== '') {
    return `the press was skipped before it was sent (skip=${tail.skip})`
  }
  if (Array.isArray(tail?.candidates) && tail.candidates.length > 0) {
    // 候选那一段只出现在"一个都没按"的回执里 (按成功了不带候选)
    return 'nothing was pressed: the answer lists the closest lines instead'
  }
  if (op === 'type' && Number(tail?.written ?? 1) === 0) {
    return 'nothing was typed (written=0)'
  }
  // 慢一拍的成功 (#32 那一档): 恢复走到 reread 就说明界面真的变了, 不算失败
  if (/recover=reread/u.test(text)) return ''
  for (const mark of SCRIPT_FAILURE_LINES) {
    if (mark.test.test(text)) return mark.why
  }
  return ''
}

/** op=list: 目录里那几份, 按名字排; 读不动的那一份也照实列出来 */
function listScripts() {
  const root = scriptRoot()
  if (root === null) {
    return withJson(['no scripts on this profile: DSH_HOME is not set'], { op: 'list', count: 0, scripts: [] })
  }
  let files = []
  try {
    files = readdirSync(root).filter((file) => file.endsWith('.json')).sort()
  } catch {
    files = []
  }
  const scripts = files.map((file) => {
    const saved = readScriptFile(join(root, file))
    const name = String(saved?.name ?? file.slice(0, -'.json'.length))
    return {
      name,
      steps: Array.isArray(saved?.steps) ? saved.steps.length : 0,
      updatedAt: Number(saved?.updatedAt ?? 0) || 0,
    }
  }).sort((left, right) => left.name.localeCompare(right.name))
  const lines = scripts.length === 0
    ? ['there are no scripts yet: op=create saves the first one']
    : [`${scripts.length} script(s) in DSH_HOME/lw/scripts:`]
  for (const one of scripts) {
    const when = one.updatedAt > 0 ? `, updated ${new Date(one.updatedAt).toISOString()}` : ''
    lines.push(`- ${one.name}: ${one.steps} step(s)${when}`)
  }
  return withJson(lines, { op: 'list', count: scripts.length, scripts })
}

/** op=create: 整份过一遍再落盘 (同名的旧文件就地换掉, 别的文件一个字节都不动) */
async function createScript(rawName, steps) {
  const name = scriptNameOf(rawName)
  const parsed = scriptStepsOf(steps)
  if (parsed.problem !== undefined) throw new Error(parsed.problem)
  // 审查 minor ⑦: 脚本是明文 JSON 落在盘上, 凭据形状的 type 文字不许写进去
  for (let index = 0; index < parsed.steps.length; index += 1) {
    const secret = scriptSecretIn(parsed.steps[index])
    if (secret !== '') {
      throw new Error(`refused: step ${index + 1} (type) looks like ${secret}, and a script is stored`
        + ' as plain JSON in DSH_HOME/lw/scripts - type a credential with lw_type directly instead'
        + ' of saving it in a script')
    }
  }
  const file = scriptPathOf(name)
  const previous = readScriptFile(file)
  const now = Date.now()
  const record = {
    name,
    steps: parsed.steps,
    createdAt: Number(previous?.createdAt ?? now) || now,
    updatedAt: now,
  }
  await mkdir(dirname(file), { recursive: true })
  const tmp = temporaryName(file)
  await writeFile(tmp, `${JSON.stringify(record, null, 2)}\n`, 'utf8')
  await rename(tmp, file)
  const back = readScriptFile(file)
  if (back === null || !Array.isArray(back.steps) || back.steps.length !== parsed.steps.length) {
    throw new Error('the script was written but read back differently: check that DSH_HOME is writable')
  }
  const ops = parsed.steps.map((step) => step.op).join(' -> ')
  console.log(`lw_script: saved "${name}" with ${parsed.steps.length} step(s)`)
  return withJson([
    `${previous === null ? 'saved' : 'replaced'} script "${name}": ${parsed.steps.length} step(s), ${ops}`,
    `run it with lw_script {op:"run", name:${JSON.stringify(name)}}`,
  ], { op: 'create', name, steps: parsed.steps.length, replaced: previous !== null, path: file })
}

/** op=delete: 只删点名的那一份 */
async function deleteScript(rawName) {
  const name = scriptNameOf(rawName)
  const file = scriptPathOf(name)
  if (!existsSync(file)) {
    return withJson([
      `there is no script named ${JSON.stringify(name)}: nothing was deleted`,
      'op=list shows the ones there are',
    ], { op: 'delete', name, deleted: false })
  }
  await rm(file, { force: true })
  console.log(`lw_script: deleted "${name}"`)
  return withJson([
    `deleted script ${JSON.stringify(name)}; every other script is untouched`,
  ], { op: 'delete', name, deleted: true })
}

/**
 * op=run: 按顺序跑, 每步一条回执, 失败即停
 *
 * 七件事分开: ① 整份先过一遍 (不齐就一步都不发) ② 同一刻只许一份脚本在跑 ③ dryrun 只校验:
 * 每一步还要核"它那个工具在这台机器上装没装", 一次桥调用都不发、也不数步不写审计 ④ 每步开跑
 * 之前先看探索那一场收没收摊、这一轮有没有被取消 (`exec.signal`), 再核总预算 ⑤ 这一步按一次真的
 * 工具调用过派发层那几道闸 ⑥ 交给那个单步工具, 它抛了或者答"没成"就记 stoppedAt 并收手 ——
 * 后面的步骤一个都不发 ⑦ 预算到点 / 被取消时, 那一步**等它落地再收手**: 契约要求 quiescence,
 * 锁也要等它落地才放
 */
async function runScript(args, exec) {
  const name = scriptNameOf(args?.name)
  const file = scriptPathOf(name)
  const saved = readScriptFile(file)
  if (saved === null) {
    throw new Error(`there is no script named ${JSON.stringify(name)} (op=list shows the ones there are)`)
  }
  const parsed = scriptStepsOf(saved.steps ?? [])
  const dryrun = args?.dryrun === true
  if (parsed.problem !== undefined) {
    const stoppedAt = parsed.index ?? null
    console.log(`lw_script: run "${name}" refused before any step: ${parsed.problem}`)
    return withJson([
      `script "${name}" was not run: ${parsed.problem}`,
      ...(stoppedAt === null ? [] : [`stoppedAt=${stoppedAt}`]),
      'nothing was sent to the device',
    ], {
      op: 'run', name, dryrun, steps: 0, ok: false, stoppedAt, error: parsed.problem, receipts: [],
    })
  }
  // ② 同一刻只跑一份 (dryrun 不占这把锁: 它一个字节都不动)
  if (!dryrun) {
    if (scriptRun.name !== '') {
      throw new Error(`another script is running right now (${JSON.stringify(scriptRun.name)}, started`
        + ` ${formatMs(Math.max(0, Date.now() - scriptRun.startedAt))} ago): one script at a time,`
        + ' because two of them on one screen would step on each other')
    }
    scriptRun.name = name
    scriptRun.startedAt = Date.now()
  }
  try {
    return await scriptRunSteps({ args, exec, name, parsed, dryrun })
  } finally {
    if (!dryrun) {
      scriptRun.name = ''
      scriptRun.startedAt = 0
    }
  }
}

/** 那一份脚本的步骤循环 (只管跑: 锁在 [runScript] 里拿, 拿完一定放) */
async function scriptRunSteps({ args, exec, name, parsed, dryrun }) {
  const budget = Math.min(
    Math.max(Number(args?.timeoutMs ?? SCRIPT_RUN_BUDGET_MS) || SCRIPT_RUN_BUDGET_MS, 1_000),
    SCRIPT_RUN_BUDGET_MAX_MS,
  )
  const started = Date.now()
  const receipts = []
  let stoppedAt = null
  let stopReason = ''
  // 被预算 / 调用方叫停的那一步: 答案里要说清"那一步还在路上, 等它落地才收手"
  let cancelledOut = false
  /**
   * 调用方叫停的那条信号 (dsh 的 `exec.signal`): 工具契约要求 observe 或 forward 它
   *
   * 老写法一路不看它 —— 一轮被取消之后脚本还在按 (2026-11-27 审查 blocker ④)
   */
  const signal = exec !== null && exec !== undefined && typeof exec.signal?.aborted === 'boolean'
    ? exec.signal
    : null
  const cancelledBy = () => {
    if (signal === null || signal.aborted !== true) return ''
    const why = signal.reason?.message ?? signal.reason
    return `the call was cancelled${why === undefined ? '' : ` (${String(why)})`}`
  }
  /** 停在第 at 步: 记一条 ok=false 的回执 + 账 + 一行读数 */
  const halt = (at, op, why, summary) => {
    stoppedAt = at
    stopReason = why
    receipts.push({ index: at, op, ok: false, summary: summary ?? why })
    console.log(`lw_script: run "${name}" stopped at step ${at}/${parsed.steps.length}: ${why}`)
  }
  for (let index = 0; index < parsed.steps.length; index += 1) {
    const step = parsed.steps[index]
    const at = index + 1
    if (dryrun) {
      // ③ dryrun 也要核"这一步的工具在这台机器上装没装" (审查 minor ⑧): 只校验, 一次都不调
      try {
        scriptToolFor(step.op)
      } catch (error) {
        halt(at, step.op, String(error?.message ?? error))
        break
      }
      receipts.push({ index: at, op: step.op, ok: true, summary: 'checked only (dryrun): nothing was sent' })
      continue
    }
    // ④ 探索那一场收摊了就不再往屏上按 (到点 / 步数用完 / 被取消)
    const closed = scriptRunStopped(exec)
    if (closed !== '') {
      halt(at, step.op, closed)
      break
    }
    // ④之二 这一轮本身被取消了 (dsh 的 exec.signal)
    const stoppedByCaller = cancelledBy()
    if (stoppedByCaller !== '') {
      halt(at, step.op, stoppedByCaller)
      break
    }
    const remaining = budget - (Date.now() - started)
    if (remaining <= 0) {
      halt(at, step.op, `the whole run used its ${formatMs(budget)} budget before this step`)
      break
    }
    const stepArgs = { ...step.args, note: scriptStepNote(step.args?.note, name, at) }
    // 等字那一步按剩下的预算收口, 否则它自己就能跨过预算
    if (step.op === 'wait_text') {
      const asked = Number(stepArgs.timeoutMs) || 0
      if (asked <= 0 || asked > remaining) stepArgs.timeoutMs = Math.max(1_000, Math.round(remaining))
    }
    // ⑤ 按一次真的工具调用过闸: 数步 / 审计 / 视频模式 / 主动场都从这里过
    const refusal = scriptStepGuard(exec, scriptToolNameOf(step.op), stepArgs)
    if (refusal !== '') {
      halt(at, step.op, refusal)
      break
    }
    console.log(`lw_script: run "${name}" step ${at}/${parsed.steps.length} op=${step.op}`)
    // ⑥ 交给那个单步工具; 预算到点或调用方取消就不再等这一步 —— 但**等它落地才收手**
    let answer
    let timer = null
    let onAbort = null
    const stepCall = (async () => scriptToolFor(step.op).execute(stepArgs, exec))()
    const late = new Promise((resolve) => {
      timer = setTimeout(() => resolve(SCRIPT_BUDGET_OUT), Math.max(1, remaining))
    })
    const aborted = new Promise((resolve) => {
      if (signal === null) return
      onAbort = () => resolve(SCRIPT_ABORTED)
      signal.addEventListener('abort', onAbort, { once: true })
    })
    // 被丢下的那一路晚一点才抛也是要接住的: 否则就是一条 unhandled rejection
    stepCall.catch(() => {})
    try {
      answer = await Promise.race([stepCall, late, aborted])
    } catch (error) {
      halt(at, step.op, String(error?.message ?? error))
      break
    } finally {
      if (timer !== null) clearTimeout(timer)
      if (onAbort !== null && signal !== null) signal.removeEventListener('abort', onAbort)
    }
    if (answer === SCRIPT_BUDGET_OUT || answer === SCRIPT_ABORTED) {
      const why = answer === SCRIPT_ABORTED
        ? (cancelledBy() || 'the call was cancelled')
        : `the whole run used its ${formatMs(budget)} budget while this step was running`
      halt(at, step.op, why)
      // 那一步已经发出去、收不回来: **等它落地再收手**. dsh 的工具契约要求 settle only after its
      // owned work reaches quiescence, 而且单跑那把锁也得等它落地才放 —— 否则下一份脚本会在同一块
      // 屏上和这一下叠着按 (2026-11-27 审查 blocker ②)
      console.log(`lw_script: run "${name}" waiting for step ${at} to settle before letting go`)
      await stepCall.catch(() => {})
      cancelledOut = true
      break
    }
    const text = typeof answer === 'string' ? answer : String(answer?.text ?? '')
    const failed = scriptStepFailureOf(step.op, text)
    const summary = text.split('\n')[0] ?? ''
    if (failed !== '') {
      halt(at, step.op, failed, summary)
      break
    }
    receipts.push({ index: at, op: step.op, ok: true, summary })
    console.log(`lw_script: run "${name}" step ${at}/${parsed.steps.length} ok`)
  }
  const lines = []
  if (dryrun) {
    lines.push(`script "${name}" checked: ${parsed.steps.length} step(s) are valid, nothing was sent to the device`)
  } else if (stoppedAt === null) {
    lines.push(`script "${name}" ran all ${parsed.steps.length} step(s)`)
  } else {
    lines.push(`script "${name}" stopped at step ${stoppedAt} of ${parsed.steps.length}: ${stopReason}`)
  }
  for (const receipt of receipts) {
    lines.push(`  ${receipt.index}. ${receipt.op} ${receipt.ok ? 'ok' : 'FAILED'}: ${receipt.summary}`)
  }
  if (stoppedAt !== null) lines.push(`stoppedAt=${stoppedAt}; step(s) after it were not run`)
  if (cancelledOut) {
    lines.push('the run was cut short (budget or a cancelled call): that step was waited out to the'
      + ' end before this answer, so nothing of this script is still on its way to the screen')
  }
  console.log(`lw_script: run "${name}" ${dryrun ? 'dryrun' : 'done'} receipts=${receipts.length}`
    + `${stoppedAt === null ? '' : ` stoppedAt=${stoppedAt}`}${cancelledOut ? ' cancelled' : ''}`)
  return said(withJson(lines, {
    op: 'run',
    name,
    dryrun,
    steps: parsed.steps.length,
    ok: stoppedAt === null,
    stoppedAt,
    cancelled: cancelledOut,
    error: stopReason,
    receipts,
    budgetMs: budget,
    elapsedMs: Date.now() - started,
  }), args?.note)
}

/** One request, one response: the app answers a single line and closes the connection */
async function call(method, params = {}) {
  const endpoint = process.env[ENDPOINT_VARIABLE]
  const token = process.env[TOKEN_VARIABLE]
  if (!endpoint || !token) {
    throw new Error(
      `no privileged channel: ${ENDPOINT_VARIABLE} and ${TOKEN_VARIABLE} are unset,`
      + ' which means this host was not started by Luwi',
    )
  }
  if (Object.hasOwn(params, 'method') || Object.hasOwn(params, 'token')) {
    throw new Error('bridge arguments cannot contain reserved request fields')
  }
  const timeout = method === 'syscmd' && DEVICE_APPROVAL_OPS.has(params.op)
    ? APPROVAL_REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS
  const answer = await request(endpoint, JSON.stringify({ ...params, method, token }), timeout)
  let parsed
  try {
    parsed = JSON.parse(answer)
  } catch {
    throw new Error('the app returned an invalid reply.' + UNKNOWN_BRIDGE_RESULT)
  }
  if (parsed?.ok === false) throw new Error(parsed.error ?? 'the app reported no reason')
  if (parsed?.ok !== true) throw new Error('the app did not report a valid result.' + UNKNOWN_BRIDGE_RESULT)
  return parsed.result
}

/**
 * 一条通道请求最多等多久
 *
 * 应用侧一次 `speak` 的预算是 120 s (见 LwSpeak.MAX_WAIT_MS), 这里留一点余量即可。没有这条上限
 * 时, 应用"连上却不回话也不关连接"会让这条 Promise 永不落地, 于是整轮工具调用卡死, 而日志里一个
 * 字都没有 (2026-10-25 静态审计: 发现 1 / K4)
 */
const REQUEST_TIMEOUT_MS = 150_000
// 120s for device confirmation, 30s for execution, plus a reply margin.
const APPROVAL_REQUEST_TIMEOUT_MS = 165_000
const DEVICE_APPROVAL_OPS = new Set(['forceStop', 'clearData', 'uninstall', 'disable', 'setHome'])
const UNKNOWN_BRIDGE_RESULT =
  ' The request may already have run. Check the device state before retrying any action that changes it.'

/**
 * `lw_wait_text` 两次读屏之间歇多久
 *
 * 一次读屏本身就要 det 一百多毫秒 + rec 每行十几毫秒, 再快也只是把通道占满而看不到新帧
 */
const WAIT_TEXT_POLL_MS = 350

/** Send one line and resolve with the first line that comes back */
function request(endpoint, line, timeout = REQUEST_TIMEOUT_MS) {
  const split = endpoint.lastIndexOf(':')
  const host = endpoint.slice(0, split)
  const port = Number(endpoint.slice(split + 1))
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port })
    let buffer = ''
    let settled = false
    let sent = false
    const fail = (reason) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.destroy()
      reject(new Error(reason + (sent ? UNKNOWN_BRIDGE_RESULT : ' The request was not sent.')))
    }
    const timer = setTimeout(() => {
      fail(`the app did not answer ${endpoint} within ${timeout}ms.`)
    }, timeout)
    socket.setEncoding('utf8')
    socket.on('connect', () => {
      if (settled) return
      sent = true
      socket.write(`${line}\n`)
    })
    socket.on('data', (chunk) => {
      if (settled) return
      buffer += chunk
      const end = buffer.indexOf('\n')
      if (end < 0) return
      settled = true
      clearTimeout(timer)
      socket.end()
      resolve(buffer.slice(0, end))
    })
    socket.on('error', (error) => {
      fail(`the app's privileged channel at ${endpoint} failed: ${error.message}.`)
    })
    socket.on('close', () => {
      fail(`the app closed the channel at ${endpoint} without answering.`)
    })
  })
}

/**
 * 调用没有点名屏幕时, 该落在哪一块上
 *
 * 顺序就是"手里正拿着的那块": 预览里显示的那块 → 最新建的那块 → 手机自己的屏。**最后那一档是
 * 退路而不是默认**: 有虚拟屏在手时绝不碰 display 0, 因为那是用户正拿着的手机, 一次误按就是把他
 * 手上的界面按掉了。同一时刻只允许一块虚拟屏, 所以这里的"最新"实际就是那唯一一块
 */
async function defaultDisplayId() {
  const list = await call('screen')
  const screens = Array.isArray(list?.screens) ? list.screens : []
  if (screens.length === 0) return 0
  const shown = screens.find((screen) => screen.displayId === list?.selected)
  if (shown) return shown.displayId
  return screens.reduce(
    (newest, screen) => (screen.displayId > newest ? screen.displayId : newest),
    screens[0].displayId,
  )
}

/**
 * 工具定义的一层薄壳: 参数表里有 displayId 而调用时没给, 就自动补上手里那块屏
 *
 * **注入点只有这一处**: `registerTool` 是纯注册函数, 换一个同签名的本地函数包住它, 二十多个工具
 * 就一起有了默认值, 也不会有人漏掉某一个。`simpleTool` 与自定义 execute 用的是同一个出口, 所以
 * 两条路都覆盖到了
 *
 * `lw_events_*` 不补: 它们的 displayId 是"只看这一块", 省略的意思是**全看**, 补进去就等于把
 * "看全部"静默改成"看这块"
 */
function defineTool(definition) {
  const execute = definition?.execute
  if (typeof execute !== 'function') return registerTool(definition)
  if (WATCH_ALL_TOOLS.has(definition.name)) return registerTool(definition)
  return registerTool({
    ...definition,
    async execute(args, context) {
      return execute(await withDefaultDisplay(args, definition.parameters), context)
    },
  })
}

/**
 * 给省略了 displayId 的调用补上默认屏
 *
 * 只补**参数表里真的有 displayId 的那几个工具**: 别的一律原样放过, 否则 `lw_screen` 这种自己
 * 不认 displayId 的调用会凭空多出一个参数, 应用那一侧会因为"不认识的字段"拒掉整条请求
 */
async function withDefaultDisplay(args, parameters) {
  if (!parameters || !Object.prototype.hasOwnProperty.call(parameters, 'displayId')) return args
  if (args?.displayId !== undefined && args?.displayId !== null) return args
  return { ...args, displayId: await defaultDisplayId() }
}

/** A tool's arguments as a request body, without the ones the caller left out or that are ours */
function drop(args, ...ours) {
  const skipped = new Set(ours)
  return Object.fromEntries(
    Object.entries(args ?? {}).filter(([key, value]) => value !== undefined && !skipped.has(key)),
  )
}

/**
 * How long something is to be held, as a number of milliseconds
 *
 * A string rather than a number because a bare number does not say what unit it is in: "1s",
 * "500ms", "1.5s" all work, and so do the three names above. A number that arrives anyway is read
 * as seconds, which is what "1" nearly always means
 *
 * @param value what the caller passed as hold, absent when it left it out
 * @param fallback what to answer when it did, which is "a plain press" for both tools
 */
function holdMs(value, fallback = 0) {
  if (value === undefined || value === null || value === '') return fallback
  const text = String(value).trim().toLowerCase()
  const names = Object.keys(HOLD_NAMES).join(' / ')
  if (Object.hasOwn(HOLD_NAMES, text)) return HOLD_NAMES[text]
  const parsed = /^(\d+(?:\.\d+)?)\s*(ms|s)?$/.exec(text)
  if (!parsed) {
    throw new Error(`hold has to be a duration like "1s" or "500ms", or one of ${names}`
      + ` - not ${JSON.stringify(value)}`)
  }
  const ms = Math.round(Number(parsed[1]) * (parsed[2] === 'ms' ? 1 : 1000))
  if (ms > MAX_HOLD_MS) {
    throw new Error(`hold of ${ms}ms is longer than this tool allows (${MAX_HOLD_MS}ms): the screen`
      + ' is held for the whole of it and nothing else can be done meanwhile')
  }
  return ms
}

/**
 * 一个"做一件事, 把答案原样念出来"的工具
 *
 * 1.0.2 加的这批能力里大部分都是这个样子: 名字、一段给模型的说明、几个参数, 然后一次桥调用。说明在
 * 这里统一生成, 免得二十个工具各写一遍同样的几句
 *
 * 答案由应用那一侧写好放在 `result.text` 里 —— **它才是唯一知道真的发生了什么的那一边** (有没有
 * 权限、设备认不认、命令的退出码), 插件不该自己编一句
 *
 * @param name 工具名, `lw_` 开头
 * @param description 模型看到的说明
 * @param method 桥上的方法名
 * @param parameters 参数表, 照 `defineTool` 的形状
 */
function simpleTool(name, description, method, parameters = {}) {
  return defineTool({
    name,
    description,
    parameters,
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      return answerOf(await call(method, drop(args)))
    },
  })
}

/** 应用那一侧写好的答案, 兜底是让人能读的 JSON —— 正常不该走到那一条 */
function answerOf(result) {
  if (typeof result === 'string') return result
  if (result && typeof result.text === 'string' && result.text.length > 0) return result.text
  return JSON.stringify(result)
}

/**
 * The `hold` parameter of an acting tool, said once and shared by both of them
 */
function holdParameter(tail) {
  const names = Object.entries(HOLD_NAMES).map(([name, ms]) => `${name} (${ms}ms)`).join(', ')
  return {
    type: 'string',
    description: 'How long to hold it down: a duration like "1s" or "500ms", or one of '
      + `${names}. Android reads anything held 500ms or more as a long press, which is why the`
      + ' names start just above that line - short is the ordinary long press. Leave it out for a'
      + ` plain, instant press. ${tail}`,
  }
}

/** A duration as shortly as it can be said back: 600ms, 1.5s, 8s */
function formatMs(ms) {
  return ms >= 1000 ? `${Number((ms / 1000).toFixed(2))}s` : `${ms}ms`
}

/** How long a press was held, as a clause, or an empty string when it was not held */
function holdSaid(result) {
  const ms = result.holdMs ?? 0
  if (!(ms > 0)) return ''
  return `, held for ${formatMs(ms)}`
}

/**
 * The caller's own words about a step, put on the first line of its report
 *
 * It goes into the tool result rather than only into a log, because the result is what the session
 * keeps: a person reading the conversation afterwards sees why each press happened, right where it
 * happened
 */
function said(report, note) {
  const text = (note ?? '').trim()
  if (text === '') return report
  const end = report.indexOf('\n')
  return end < 0
    ? `${report} - "${text}"`
    : `${report.slice(0, end)} - "${text}"${report.slice(end)}`
}

/**
 * 连续的单步手势 (2.8.2 省秒 T1): 同一串动作里第二次起, 在回执尾巴上提一句"这一串可以合并成
 * 一份 lw_script 一次跑完". 只是提示, 不改任何行为 —— 单步调用照样逐条执行
 */
const BATCH_STREAK_TTL_MS = 120 * 1000
const batchStreak = { count: 0, at: 0 }

/** 记一次单步手势, 返回该附在回执尾巴上的提示 (第一次为空串) */
function batchHint() {
  const now = Date.now()
  if (now - batchStreak.at > BATCH_STREAK_TTL_MS) batchStreak.count = 0
  batchStreak.count += 1
  batchStreak.at = now
  if (batchStreak.count < 2) return ''
  return `\n\n(gesture ${batchStreak.count} of this run, one call each: when the next action is`
    + ' already settled, lw_tap takes then and does it in the same call - one round trip less, a'
    + ' receipt per step, and the chain stops at the first step that fails. lw_script is for a chain'
    + ' worth saving and replaying later)'
}

/** 真用了脚本就把连击清零, 提示只为让人尽早改用脚本 */
function clearBatchStreak() {
  batchStreak.count = 0
  batchStreak.at = 0
}

/** The channel's own report, which says whether the device is reachable at all */
function formatProbe(result) {
  const channel = result.channel ?? {}
  const lines = []
  if (channel.connected === true) {
    const identity = channel.uid === 0 ? 'root' : `uid ${channel.uid}`
    lines.push(
      `privileged channel: ${channel.backend} as ${identity} (pid ${channel.pid}, service v${channel.version})`,
    )
  } else {
    lines.push(`privileged channel: not connected${channel.error ? ` - ${channel.error}` : ''}`)
  }

  const input = result.input ?? {}
  if (input.available !== true) {
    lines.push(`input devices: unreadable (${input.reason ?? 'no reason reported'})`)
  } else {
    lines.push(`input devices: ${input.deviceCount}`)
    const touch = input.touchscreen
    if (touch && typeof touch === 'object') {
      lines.push(
        `touchscreen: ${touch.path} "${touch.name}"`
        + ` x=[${touch.x[0]},${touch.x[1]}] y=[${touch.y[0]},${touch.y[1]}]`
        + ` protocolB=${touch.protocolB} direct=${touch.direct} btnTouch=${touch.touchKey}`,
      )
    } else {
      lines.push('touchscreen: none recognised')
    }
  }
  lines.push(...usersLines(result.users))
  return withJson(lines, result)
}

/**
 * The device's Android users, which is only worth saying when there is more than one
 *
 * One user is every phone as it comes, and saying so in every probe would be noise. A second one is
 * what a cloned app is - the same package installed again with its own data - so that is the case
 * the answer exists for: it is the number lw_launch has to be given to start the clone rather than
 * the app it was cloned from
 */
function usersLines(users) {
  const found = Array.isArray(users) ? users : []
  if (found.length < 2) return []
  const named = found.map(
    (user) => `${user.id} (${user.name}${user.running === false ? ', not running' : ''})`,
  )
  return [
    `users: ${named.join(', ')} - an app installed for two of these is two copies with their own`
    + ' data, so name the second one as lw_launch\'s user to start the copy rather than the original',
  ]
}

/** The screens that exist, which is the list every other call's displayId comes from */
function formatScreens(result) {
  const screens = result.screens ?? []
  const lines = []
  const primary = result.primary
  if (primary && typeof primary.displayId === 'number') {
    lines.push(
      `- displayId ${primary.displayId} "${primary.label}" `
      + `${primary.width}x${primary.height} at ${primary.dpi}dpi, the phone's own screen: always `
      + 'there, and no preview of it exists',
    )
  }
  if (screens.length === 0) {
    lines.push('no virtual screen exists yet, create one with lw_screen_create')
  } else {
    const max = Number(result.max) > 0 ? Number(result.max) : 0
    lines.push(max > 0
      ? `${screens.length} of at most ${max} virtual screens, each released by its own displayId:`
      : `${screens.length} virtual screen${screens.length === 1 ? '' : 's'}`)
    for (const screen of screens) {
      const shown = screen.displayId === result.selected ? ', shown in the preview on the phone' : ''
      const paused = screen.acceptsControl === false ? ', control paused by the user' : ''
      lines.push(
        `- displayId ${screen.displayId} "${screen.label}" `
        + `${screen.width}x${screen.height} at ${screen.dpi}dpi${shown}${paused}`,
      )
    }
  }
  // 通道不通才说那句话: `lastError` 是**上一次**出错留下的, 通道已经连上时它还在, 念出来就是一句
  // 已经不成立的话 (2026-10-04 在模拟器上就是这么误导的)
  const channel = result.channel ?? {}
  if (channel.connected !== true) {
    lines.push(
      'the screen side is not connected right now: '
      + `${channel.error || result.lastError || 'no reason reported'}`,
    )
  }
  return withJson(lines, result)
}

/** What was just made, including how many screens are now running */
function formatCreated(result) {
  if (result.created !== true) {
    return `the device refused to create a screen: ${result.error || 'no reason reported'}`
  }
  const count = Number(result.count)
  const lines = [`created "${result.label}" as displayId ${result.displayId}, and the phone is showing it`]
  if (Number.isInteger(count) && count > 1) {
    lines.push(
      `that makes ${count} virtual screens at once, and nothing was closed to make room: the ones`
      + ` you already had are still there and still running (lw_screen lists them all), and each is`
      + ` released by its own displayId rather than by creating another screen`,
    )
  }
  return withJson(lines, result)
}

/** What a screen is now, after being given another shape */
function formatResized(result) {
  if (result.resized !== true) {
    return `nothing was resized: ${result.error || `no screen with displayId ${result.displayId}`}`
  }
  const how = result.swapped === true ? 'turned a quarter turn' : 'resized'
  return withJson(
    [
      `displayId ${result.displayId} "${result.label}" is now ${result.width}x${result.height}`
      + ` at ${result.dpi}dpi (${how}): anything on it that follows its screen has been laid out`
      + ' again, so take a new picture rather than reusing coordinates from the old one',
    ],
    result,
  )
}

/** What was just given back */
function formatReleased(result, note) {
  const lines = result.released === true
    ? [`released displayId ${result.displayId}`]
    : [`nothing was released: ${result.error || `no screen with displayId ${result.displayId}`}`]
  return said(withJson(lines, result), note)
}

/** One key press, said the way Android names it and the way the caller asked for it */
function formatPressed(result, note) {
  const how = result.longPress === true ? 'long-pressed' : 'pressed'
  return said(
    withJson(
      [
        `${how} ${result.key} (keycode ${result.code}) on displayId ${result.displayId}`
        + ` "${result.label}"${holdSaid(result)}`,
      ],
      result,
    ),
    note,
  )
}

/** What typing did, and what the field says now */
function formatTyped(result, note) {
  const where = result.via === 'keys'
    ? ' as key presses, because that screen reports no text field, so it went wherever focus is'
    : ` into ${fieldName(result.field)}`
  const count = `${result.written} character${result.written === 1 ? '' : 's'}`
  const lines = [
    `typed ${count}${where} on displayId ${result.displayId} "${result.label}"`,
  ]
  if (result.password === true) {
    lines.push('the field hides what is in it, so it is not read back')
  } else if (typeof result.text === 'string' && result.text !== '') {
    lines.push(`the field now reads ${JSON.stringify(result.text)}`)
  }
  return said(withJson(lines, result), note)
}

/** A field, named the way it says itself and placed where it is */
function fieldName(field) {
  if (!field || !field.className) return 'the field'
  const said = field.text || field.description
  return `${field.className}${said ? ` "${said}"` : ''} at ${formatRect(field.bounds)}`
}

/**
 * What a gesture was delivered as, which is all a caller can know without looking
 *
 * `extra` 是接在正文之后、那段机器可读 JSON 之前的花絮 (点按那一档拿它放核对结果): JSON 必须仍是
 * 尾巴, 否则调用方按"最后一个 `{`"解析的那条路就断了
 */
function formatGesture(verb, result, note, extra = []) {
  if (result.tapped === true || result.swiped === true) {
    const lines = result.swiped === true
      ? [`${verb} displayId ${result.displayId} over ${result.durationMs}ms`]
      : [`${verb} displayId ${result.displayId} at ${result.x},${result.y}${holdSaid(result)}`]
    // 熄屏时注入是**静默失效**的: 平台收下了事件, 界面没有任何反应, 所以这句话必须说在明面上
    if (result.screen && result.screen !== 'on') {
      lines.push(`careful: that screen is ${result.screen}, and a sleeping screen does not take`
        + ' injected presses - the gesture was delivered to a display that is not listening.'
        + ' Send WAKEUP with lw_key first if something was supposed to happen.')
    }
    if (extra.length > 0) lines.push('', ...extra)
    return said(withJson(lines, result), note)
  }
  return said(withJson([`the device did not report the gesture as delivered`], result), note)
}

/** 这张图是哪一块, 以及图上的点怎么换算回屏幕上的点 */
function pictureNote(picture) {
  const left = picture.left ?? 0
  const top = picture.top ?? 0
  const scale = picture.scale ?? 1
  const partial = left !== 0 || top !== 0
  const where = partial ? `the part of the screen at ${left},${top}` : 'the whole screen'
  let how
  if (scale > 1 && partial) {
    how = `multiply a coordinate on the picture by ${scale.toFixed(2)}, then add ${left},${top}`
  } else if (scale > 1) {
    how = `multiply a coordinate on the picture by ${scale.toFixed(2)} to get the screen coordinate`
  } else if (partial) {
    how = `add ${left},${top} to a coordinate on the picture to get the screen coordinate`
  } else {
    how = 'coordinates on it are screen coordinates already'
  }
  return { where, how }
}

/** Where the picture went, and how to read coordinates off it */
/**
 * 上一次同一块屏、同一组裁切参数拍到的帧指纹
 *
 * 键里带裁切参数是因为指纹只对"同一张图"有意义: 换了 x/y/width/height 就是另一张图, 它的字节与前
 * 一次的字节本来就不该相同, 拿两个不可比的指纹去比只会得到一次假命中
 */
const lastShotFrames = new Map()

/** 一块屏 + 一组裁切参数 = 一路图 */
function shotKeyOf(args) {
  return [args?.displayId ?? 0, args?.x ?? 'f', args?.y ?? 'f', args?.width ?? 'f',
    args?.height ?? 'f'].join('|')
}

/**
 * 同一帧又被拍了一次时的回答
 *
 * 省下的不是那一拍的时间 (图还是照拍了, 只是没有新的东西可看), 而是**同一张图第二次进入对话**
 * 的那笔 token。所以这里不重述尺寸与坐标换算: 上一次那份回答还在对话里, 这里只把路径指回去
 */
function sameFrameNote(before, result) {
  const ago = Math.max(0, Math.round((Date.now() - before.at) / 1000))
  return `displayId ${result.displayId} "${result.label}": the screen has not changed - this is the`
    + ` same frame as the picture ${ago} s ago (fingerprint ${before.digest}), so nothing new was`
    + ' handed over. Do not read it again: act on the screen, and take a fresh picture after it'
    + ` moves (lw_tap / lw_type / lw_launch) or when you need a part of it at its own pixels. The`
    + ` picture is still ${before.path}.`
}

/**
 * 这一趟截图交出来的那些图, 按附件交给模型
 *
 * 连拍是几张、单张是一张、网格另有一张; 路径可能一个都没有 (没画出东西时), 那就回空
 *
 * @returns `{ images, note }` —— `note` 为 null 表示本来就没有图要交, 不是交失败
 */
async function shotPicturesOf(result) {
  const paths = []
  const shots = Array.isArray(result?.shots) ? result.shots : []
  if (shots.length > 0) {
    for (const shot of shots) {
      const path = shot?.path ?? shot?.picture?.path
      if (typeof path === 'string' && path.length > 0) paths.push(path)
    }
  } else if (typeof result?.path === 'string' && result.path.length > 0) {
    paths.push(result.path)
  }
  const sheet = result?.sheet?.path
  if (typeof sheet === 'string' && sheet.length > 0) paths.push(sheet)
  if (paths.length === 0) return { images: [], note: null }
  // 盘上那张不见了 / 附件库不在 / 类型认不出来: 都不能让整个工具失败 —— 退成"给你路径, 自己看"
  try {
    return await attachPictures(paths)
  } catch (error) {
    return { images: [], note: `attaching failed: ${error?.message ?? error}` }
  }
}

function formatScreenshot(result) {
  if (!result.path) {
    // 没有图的原因现在分两种, 而它们要做的下一步不一样: 屏没了 (再建一块) 与屏在而还没画出来
    // (在它上面起个应用再拍) —— 理由由设备那一侧写, 这里原样念
    return `no picture was written: ${result.error || 'no reason reported'}`
  }
  const shots = Array.isArray(result.shots) ? result.shots : []
  if (shots.length > 1) {
    const span = ((result.spanMs ?? 0) / 1000).toFixed(1)
    // 要说的是"量到的间隔", 不是"要的间隔": 一次截图本身要两三百毫秒, 所以比它小的那个数做不到。
    // 判据拿**真实跨度**与**要的跨度**比, 而且要的是"没有比要的更长" —— 反着写永远成立 (设备慢下来
    // 只会让跨度更大, 那正是"做不到"的样子)
    const asked = result.intervalMs ?? 0
    const kept = (result.spanMs ?? 0) <= asked * (shots.length - 1) * 1.1
    const first = pictureNote(shots[0].picture ?? {})
    const lines = [
      `took ${shots.length} pictures of displayId ${result.displayId} "${result.label}", one every`
      + ` ${asked} ms as far as this device keeps up - ${span} s from the first to the last.`
      + ` Each is ${first.where}, and on each one ${first.how}: separate files, nothing`
      + ' overwritten, so read them in order - the screen moved between them, which is the whole'
      + ' point of taking more than one.',
    ]
    if (!kept) {
      lines.push(
        'They are further apart than that in practice, because one capture takes a couple of'
        + ' hundred milliseconds here: the times below are what happened, not what was asked for.',
      )
    }
    shots.forEach((shot, index) => {
      const note = pictureNote(shot.picture ?? {})
      const at = ((result.offsets?.[index] ?? 0) / 1000).toFixed(1)
      // 一张自己那一句只在它与第一张不同时才写: 同一块屏同一个预算, 重复十二遍是纯噪音
      const own = note.how === first.how ? '' : `, on it ${note.how}`
      lines.push(
        `  ${index + 1}. at +${at}s ${shot.path} - ${(shot.bytes / 1024).toFixed(1)} KB${own}`,
      )
    })
    if (result.sheet?.path) {
      const twin = result.sheet.fullPath && result.sheet.fullPath !== result.sheet.path
        ? `; its full-size version is ${result.sheet.fullPath}`
        : ''
      lines.push(
        `All ${shots.length} are also laid out in one picture, ${result.sheet.path}`
        + ` (${result.sheet.columns}x${result.sheet.rows} cells, in the order they were taken,`
        + ` ${(result.sheet.bytes / 1024).toFixed(1)} KB${twin}). Read that for where the screen`
        + ' went; open a numbered file above when you need to read what is written on it.',
      )
    }
    if (result.sheetError) lines.push(`no grid was made: ${result.sheetError}`)
    const twin = shots[0].fullPath
    if (twin) {
      lines.push(
        `Each one also left its full-size twin beside it (the first is ${twin}) - the two belong`
        + ' together, so deleting a picture means deleting both.',
      )
    }
    return withJson(lines, result)
  }
  const kilobytes = (result.bytes / 1024).toFixed(1)
  const picture = result.picture ?? {}
  const note = pictureNote(picture)
  const scaled = (picture.scale ?? 1) > 1
  const size = scaled
    ? `${picture.width}x${picture.height} px, so ${note.how}`
    : `the same size as the screen (${note.where})`
  // 一次截图落两个文件: 全尺寸那份给人看, 缩过的那份给模型。哪一份叫什么由设备那一侧说 (它给
  // fullPath), 这里不猜文件名 —— `.model` 那个后缀猜错过一次。**只要了一块时另外说**: 那时
  // 全尺寸那份是整屏, 不是这张图的"孪生兄弟", 把它说成一对会让人以为删一张就够
  const partial = (picture.left ?? 0) !== 0 || (picture.top ?? 0) !== 0
  const other = result.fullPath && result.fullPath !== result.path ? result.fullPath : ''
  const pair = other
    ? partial
      ? `; the whole screen it was cut from is ${other}, so that file is a different picture`
      : `; its full-size twin is ${other} - the two belong together, so deleting the screenshot`
        + ' means deleting both'
    : ''
  const lines = [
    `displayId ${result.displayId} "${result.label}" captured to ${result.path}`
    + ` (screen ${result.width}x${result.height}, picture ${size}; ${kilobytes} KB, overwritten`
    + ` by the next capture of this screen${pair})`,
  ]
  // 要了网格而只拍了一张 (或只拍了这一张): 理由必须念出来, 否则答案里少了一件它问过的事
  if (result.sheetError) lines.push(`no grid was made: ${result.sheetError}`)
  return withJson(lines, result)
}

/** What a screen says about itself, which is the answer that saves measuring anything */
function formatUi(result) {
  if (result.enabled !== true) {
    return 'the phone has the accessibility service off, so it will not report what is on a'
      + ' screen. Turn it on in Luwi\'s settings, under 无障碍. Until then use lw_screenshot'
      + ' and read the picture.'
  }
  if (result.error) {
    return `displayId ${result.displayId}: ${result.error}`
  }
  const nodes = result.nodes ?? []
  // A screen that draws its own picture does not report nothing: it reports one full-screen
  // surface with no text and nothing to press, which reads like a control to a caller that does
  // not look closely. What matters is whether anything here is worth acting on
  const usable = nodes.filter((node) => node.clickable === true
    || node.editable === true
    || node.checkable === true
    || node.scrollable === true
    || (node.text ?? '') !== '')
  if (usable.length === 0) {
    const surfaces = nodes
      .map((node) => `${node.className || 'control'}${node.description ? ` (${node.description})` : ''}`)
      .join(', ')
    return `displayId ${result.displayId} "${result.label}" draws its own picture: the device`
      + ` reports ${nodes.length} control${nodes.length === 1 ? '' : 's'} with no text and nothing`
      + ` to press${surfaces ? ` - ${surfaces}` : ''}. There is no name to press here, so use`
      + ' lw_screenshot and coordinates on this screen.'
  }
  const lines = [
    `displayId ${result.displayId} "${result.label}" ${result.width}x${result.height}, `
    + `${result.package || 'unknown package'}, ${usable.length} readable controls.`
    + ' The rectangles are in the screen\'s own pixels, the same ones lw_tap and lw_swipe use.',
  ]
  const shown = usable.slice(0, MAX_UI_NODES)
  for (const node of shown) lines.push(describeNode(node))
  if (usable.length > shown.length) {
    lines.push(
      `… ${usable.length - shown.length} more controls are not listed, they are off screen or far`
      + ' down the list; scroll the screen to bring what you need into view',
    )
  }
  lines.push('Press one of these by name with lw_tap(text="..."), or by a point from its rectangle.')
  return lines.join('\n')
}

/** One control, in one line: what it is, what to call it, and where it is */
function describeNode(node) {
  const indent = '  '.repeat(Math.min(node.depth ?? 0, 8))
  const parts = [node.className || 'control']
  if (node.text) parts.push(JSON.stringify(node.text))
  if (node.description) parts.push(`desc=${JSON.stringify(node.description)}`)
  if (node.viewId) parts.push(`id=${node.viewId}`)
  const flags = []
  if (node.clickable) flags.push('clickable')
  if (node.scrollable) flags.push('scrollable')
  if (node.editable) flags.push('editable')
  if (node.checkable) flags.push(node.checked ? 'checked' : 'checkable')
  if (flags.length) parts.push(`[${flags.join(' ')}]`)
  // A control that is not clickable is usually a label inside a row that is, so the row's
  // rectangle is what a point would have to land in
  if (node.target && !sameRect(node.target, node.bounds)) {
    parts.push(`at ${formatRect(node.bounds)} press row ${formatRect(node.target)}`)
  } else {
    parts.push(`at ${formatRect(node.bounds)}`)
  }
  return indent + parts.join(' ')
}

/** What a launch turned out to be, with the command's own words kept */
function formatLaunched(result, note) {
  const target = result.package || result.component
  const whose = result.user > 0 ? ` as user ${result.user}` : ''
  const from = result.asked ? ` (from ${JSON.stringify(result.asked)})` : ''
  const lines = result.started === true
    ? [`launched ${target}${from}${whose} on displayId ${result.displayId} "${result.label}"`]
    : [
      `the launch of ${target}${from}${whose} on displayId ${result.displayId} did not report`
      + ` success (am exited ${result.code}); what it said follows`,
    ]
  const output = (result.output ?? '').trim()
  if (output) lines.push(output)
  // 起完的自查: `am start` 报成功不等于窗口落在这块屏上, 而"没有窗口"这件事以前只有模型自己去发现
  // (windowOnDisplay 为 null 表示这次查不了: 无障碍没开, 窗口列表读不到)
  if (result.windowOnDisplay === false || result.windowOnDisplay === null) {
    lines.push(result.windowNote
      || `displayId ${result.displayId} has no window on it after the launch`)
    lines.push('Read the screen back with lw_ui before acting on it.')
  } else {
    lines.push('Call lw_ui to see what the screen says now.')
  }
  return said(lines.join('\n'), note)
}

/** What the launcher's apps are, as one line per app */
function formatApps(result) {
  const where = `user ${result.user}`
  if (result.error) return `could not list the apps for ${where}: ${result.error}`
  const apps = result.apps ?? []
  const wanted = result.query ? ` matching ${JSON.stringify(result.query)}` : ''
  if (apps.length === 0) {
    return result.query
      ? `no app for ${where} matches ${JSON.stringify(result.query)} (of ${result.launchable}` +
        ' that can be started) - try a shorter query, or no query at all to see them'
      : `nothing installed for ${where} has a launcher entry, so there is nothing here to start`
  }
  const lines = [
    `${apps.length} app${apps.length === 1 ? '' : 's'}${wanted} for ${where}` +
      (result.truncated ? ' (the list was cut short, narrow it with query)' : '') + ':',
  ]
  for (const app of apps) lines.push(`  ${app.label} - ${app.package}`)
  lines.push('Start one with lw_launch(package="..."), which takes the package or that name.')
  return lines.join('\n')
}

/**
 * 登记表那一条的回话: 四个 op 各说各的, 但都不念 JSON
 *
 * list 顺带把"装没装"一起说 —— 那是主人此刻最想知道的, 模型也不必再 probe 一遍. open/handoff
 * 失败时一定把那句话带出去 (registry 里没有 / 没装 / 不收这种文字), 因为下一步该改什么全写在那句里
 */
function formatExternal(op, result) {
  if (!result || typeof result !== 'object') return String(result ?? '')
  const because = result.error ? ` - ${result.error}` : ''
  if (op === 'list') {
    const apps = result.apps ?? []
    if (apps.length === 0) {
      return `nothing is registered yet${because}. The registry is `
        + `${result.file || '$DSH_HOME/lw/external-apps.json'}; one line of it looks like`
        + ' {"id":"termux","label":"Termux","package":"com.termux"}'
    }
    const lines = [
      `${apps.length} registered tool${apps.length === 1 ? '' : 's'} in `
        + `${result.file || 'the registry'}${because}:`,
    ]
    for (const app of apps) {
      lines.push(
        `  ${app.id} - ${app.label} (${app.package}) `
          + `${app.installed ? 'installed' : 'not installed'}`,
      )
    }
    lines.push(
      'Open one with lw_external(op="open", id="..."), or pass it a stretch of words with'
        + ' op="handoff" - the text is what the person would say, never a path or a URI.',
    )
    return lines.join('\n')
  }
  if (op === 'probe') {
    if (result.known === false) return `no entry with that id${because}`
    const apps = result.apps ?? []
    if (apps.length === 0) return `the registry has nothing to ask about${because}`
    const lines = [`${apps.length} entr${apps.length === 1 ? 'y' : 'ies'}${because}:`]
    for (const app of apps) {
      const can = [
        app.canOpen ? 'can be opened' : '',
        app.canSend ? 'accepts a send' : '',
      ].filter(Boolean).join(', ')
      lines.push(
        `  ${app.id} (${app.package}): ${app.installed ? 'installed' : 'not installed'}`
          + `${can ? ` - ${can}` : ''}`,
      )
    }
    return lines.join('\n')
  }
  if (op === 'handoff') {
    if (result.sent) {
      return `handed ${result.chars} characters to ${result.id} as ${result.mime}`
    }
    return `handoff to ${result.id || 'that entry'} did not go through${because}`
  }
  if (result.started) {
    return `started ${result.id} (${result.package}`
      + `${result.activity ? ` ${result.activity}` : ''})`
  }
  return `opening ${result.id || 'that entry'} did not work${because}`
}

/**
 * What the device says it can do, action by action
 *
 * 一条动作一行, 第二行是失败原因: 那正是模型最需要提前知道的一句 —— 撞上"日历没给权限"或
 * "这台设备没有快应用 runtime"之后再去猜, 往往就去建一块屏了
 */
function formatCapabilities(result) {
  const actions = Array.isArray(result.actions) ? result.actions : []
  if (actions.length === 0) {
    return 'the device reported no actions, which means it answered nothing rather than that it'
      + ' cannot do anything: check that the app is the one this plugin belongs to'
  }
  const lines = [
    `${actions.length} device actions are known on the phone's own screen (displayId 0):`,
  ]
  for (const action of actions) {
    const permission = action.permission === 'none' ? 'no permission' : `permission ${action.permission}`
    const note = action.note ? ` - ${action.note}` : ''
    lines.push(
      `- ${action.name} (${action.title}): via ${action.via}, ${permission}, risk ${action.risk},`
      + ` ${action.state}${note}`,
    )
    lines.push(`    when it fails: ${action.failureReason}`)
  }
  const quick = result.quickApp ?? {}
  lines.push(
    quick.ready === true
      ? `quick apps: supported - ${quick.handlerComponent || quick.handlerPackage} answers`
        + ` ${quick.link}`
      : `quick apps: unsupported - ${quick.reason || 'no quick app runtime answers'}`,
  )
  lines.push(
    'An unsupported action is a plain answer: do not create a virtual screen to try it another way.',
  )
  return lines.join('\n')
}

/** What asking about a quick app runtime found */
function formatQuickProbe(result) {
  if (result.ready === true) {
    return [
      `quick apps: supported - ${result.handlerComponent || result.handlerPackage} answers`
      + ` ${result.link} (${result.scheme})`,
      'Open one with lw_quickapp op=open, naming it by package (com.example.app) or by its full'
      + ' hap://app/... link. It opens on the phone\'s own screen through that deep link; no'
      + ' virtual screen is created.',
    ].join('\n')
  }
  return [
    `quick apps: unsupported - ${result.reason || 'no quick app runtime answers'}`,
    'Nothing on this device opens quick app links, and a virtual screen cannot change that: say'
    + ' that this is unsupported instead of creating one.',
  ].join('\n')
}

/** What handing a quick app deep link to its runtime did */
function formatQuickOpened(result) {
  if (result.started === true) {
    return [
      `opened ${result.uri} (${result.scheme} deep link) through`
      + ` ${result.handlerComponent || result.handlerPackage} on the phone's own screen.`,
      'No virtual screen was created. Read the screen back with lw_ui or lw_screenshot to see what'
      + ' the quick app shows.',
    ].join('\n')
  }
  return [
    `unsupported: ${result.reason || 'the quick app could not be opened'}`,
    'No virtual screen was created, and creating one would not make a quick app open on this'
    + ' device: report that it is unsupported.',
  ].join('\n')
}

/** What reading a screen's pixels found */
function formatOcr(result) {
  const where = result.source === 'upload'
    ? 'the uploaded file'
    : `displayId ${result.displayId}`
  if (result.error) return `could not read ${where}: ${result.error}`
  const lines = result.lines ?? []
  // 这一次是谁算的: 屏图恒 local; 主人挑过的那一份在开关开着时可能走 cloud, 没成会带 fallback
  const engine = result.engine ?? 'local'
  const cloud = result.cloud === true
  const origin = cloud
    ? 'engine "cloud" (the file was read online, which the settings allow for picked files)'
    : `engine "${engine}"` + (result.fallback === true ? ' (the cloud did not answer, so it was read here instead)' : '')
  // recMs 是识别总时间, 不是每行平均值: 以前按每行报, 33 行的 330ms 会被说成 10ms
  const calls = Number(result.recCalls ?? 0)
  const cost = `${result.captureMs ?? 0}ms to capture, ${result.detMs ?? 0}ms to find the text, `
    + `${result.recMs ?? 0}ms to read it`
    + (calls > 0 ? ` in ${calls} pass${calls === 1 ? '' : 'es'}` : '')
    + `, on ${result.backend}, ${origin}`
    // 分档路由：这一帧被判成哪一档，以及走的是分档还是旧单阈值（回退时一眼看得出）
    + (result.scene ? `, ${result.scene} tier on the ${result.route} filter` : '')
  const asleep = asleepLine(result)
  if (lines.length === 0) {
    return `no text was found on ${where} (${cost}). The screen may be blank or hold only`
      + ' pictures, and lw_screenshot shows it as it is.'
  }
  const upload = result.source === 'upload'
  const report = [
    `${lines.length} line${lines.length === 1 ? '' : 's'} read on ${where} (${cost}). `
    + (upload
      ? 'The rectangles are page-relative: 0-1000 on each page, not phone pixels, so they are for'
        + ' quoting a place in the document rather than for pressing'
      : 'The rectangles are in the screen\'s own pixels, the same ones lw_tap and lw_swipe use:'
        + ' press a line with lw_tap(x=..., y=...) at its centre.'),
  ]
  if (asleep) report.unshift(asleep)
  const dropped = Number(result.dropped ?? 0)
  if (dropped > 0) {
    report.push(`${dropped} more box${dropped === 1 ? '' : 'es'} were dropped as icons: square,`
      + ' small and low score - that is a picture, not a word')
  }
  if (Number(result.segmented ?? 0) > 0) {
    report.push(`${result.segmented} line(s) were too wide for one recogniser pass and were read`
      + ' in pieces, then joined - a character at a seam may be off')
  }
  if (result.debugImage) {
    report.push(`debug overlay: ${result.debugImage}`
      + (result.debugText ? ` (and ${result.debugText})` : ''))
  }
  for (const line of lines) {
    const box = line.box ?? []
    report.push(`  [${box.join(',')}] ${JSON.stringify(line.text)}`
      + ` score ${(line.score ?? 0).toFixed(2)} centre ${(line.center ?? []).join(',')}`)
  }
  report.push('A low score means it was probably not text - an icon, a picture or a stray mark.')
  if (upload) {
    report.push('Nothing here is on a screen, so nothing here can be pressed; quote the text'
      + ' instead.')
    return report.join('\n')
  }
  report.push('Press one of these by name with lw_tap(text="...") and no coordinate at all, or by'
    + ' a point from its rectangle; pressing by name lands on a random point inside the rectangle'
    + ' rather than its exact centre.')
  return report.join('\n')
}

/**
 * The warning for a screen that is not awake, or null when it is
 *
 * A sleeping display still hands out the last frame it drew and still swallows injected touches,
 * both without saying so: what comes back reads like a live screen that ignores presses
 */
function asleepLine(result) {
  const state = result.screen
  if (!state || state === 'on') return null
  return `Careful: this screen is ${state}, and a sleeping screen goes on showing its last frame`
    + ' while ignoring injected presses. What is listed below may no longer be on the screen, and'
    + ' none of it can be pressed. Wake it first with lw_key(key="WAKEUP") and read it again.'
}

/**
 * Press a name that exists only as pixels
 *
 * Reading is a guess, so it never guesses twice: an exact match wins, otherwise a line that
 * contains the name, and more than one candidate presses nothing at all unless one of them is
 * clearly ahead (score gap over TAP_SCORE_GAP, 落实表 #37). Nothing at all is answered with the
 * lines that came closest (`candidates`), which the caller turns into "press one of these" rather
 * than "there is nothing here". A candidate that is too small or not on the screen is skipped
 * before any touch is sent, and the caller answers `skip=small|occluded`
 *
 * `pressed` says whether a press was really delivered (2.8.1 #36 审查 M2): reading failed, the
 * screen is asleep, nothing matched, or more than one line matched - none of those pressed
 * anything at all, and `candidates` being empty is not the same thing as a press. `reason` says
 * which of them it was (第二轮 F): the caller keeps those apart, because what to do next differs
 *
 * 分数差量的是 [alikeText] (只比文本像不像), **不是** 识别器对那一行的置信: 同名两行只要一行糊一
 * 点, 光比置信就能差出 0.15, 而那正是这张卡要治的"猜错目标" (必修 6). 于是同名多行几乎必然
 * 分不开、一次都不按, 想按就交一个点过来
 *
 * `verify:"off"` 这一档逐字退回 #37 之前那条路: 不量分数差、也不量几何, 同名多行照旧回
 * "N lines say that, so nothing was pressed" (必修 5)
 */
async function tapByReading(displayId, text, hold = 0, snapshot = null, verify = 'auto') {
  const result = await call('ocr', { displayId })
  if (result.error) {
    return {
      report: `the screen could not be read: ${result.error}`,
      candidates: [],
      pressed: false,
      reason: 'unreadable',
    }
  }
  if (result.screen && result.screen !== 'on') {
    return {
      report: `the screen is ${result.screen}, so nothing was pressed: a sleeping screen keeps showing`
        + ' its last frame but does not take a press. Send WAKEUP with lw_key first, then try again.',
      candidates: [],
      pressed: false,
      reason: 'asleep',
    }
  }
  const lines = result.lines ?? []
  const needle = String(text).trim()
  const exact = lines.filter((line) => String(line.text ?? '').trim() === needle)
  const candidates = exact.length > 0
    ? exact
    : lines.filter((line) => String(line.text ?? '').includes(needle))
  if (candidates.length === 0) {
    return {
      report: lines.length === 0
        ? 'reading the screen found no text at all'
        : `reading the screen found no line saying ${JSON.stringify(text)} among the ${lines.length}`
          + ' lines it could read',
      candidates: closestReadLines(lines, needle),
      pressed: false,
      reason: 'no-match',
    }
  }
  let only = candidates[0]
  if (candidates.length > 1) {
    // verify=off 那一档没有前置校验: 同名多行的答案与 #37 之前逐字相同, 副作用也相同 (都不按)
    if (verify === 'off') {
      return {
        report: `${candidates.length} lines on the screen say that, so nothing was pressed: `
          + candidates.map((line) => `${JSON.stringify(line.text)} at [${(line.box ?? []).join(',')}]`)
            .join(', ')
          + '. Press the one you meant with lw_tap(x=..., y=...) at its centre.',
        candidates: [],
        pressed: false,
      }
    }
    // 前置校验 ① (落实表 #37): 同名好几行时先看"像不像"的差 —— 分不开就不猜, 分得开才按最前面那一行
    // **只比文本接近度**: 识别置信当不了"哪一行是目标" (同名两行只差在糊不糊时, 光比置信就会挑
    // "最清楚那行"按下去), 它只在同样像时排个先后 (必修 B)
    const squashed = squashText(needle)
    const alike = (line) => alikeText(squashed, squashText(line.text))
    const ranked = [...candidates].sort((left, right) =>
      alike(right) - alike(left)
      || (Number(right.score) || 0) - (Number(left.score) || 0))
    const gap = alike(ranked[0]) - alike(ranked[1])
    if (gap < TAP_SCORE_GAP) {
      // 两条同名行本身就要交回去 (第三轮 F): 只写进 report 的话模型拿到的是空候选,
      // 那句"按坐标选一条"就没有坐标可依 —— 坐标与置信度都在这里
      return {
        report: '',
        candidates: closestReadLines(candidates, needle),
        pressed: false,
        reason: 'ambiguous',
        skip: {
          skip: 'ambiguous',
          why: `${candidates.length} lines on the screen say ${JSON.stringify(needle)} and the top`
            + ` two differ by only ${gap.toFixed(3)} in how alike they are, too close to tell which`
            + ' one was meant',
        },
      }
    }
    only = ranked[0]
  }
  // 前置校验 ②③: 不在这一屏上不发触摸 (读屏找到的字没有可点的树, 只判几何那一条)
  // 读屏找到的是一行字, 字高不是命中区: 短边那条不卡它, 只判还在不在这一屏上
  if (verify !== 'off') {
    const geometry = tapPrecheckGeometry(snapshot, only.box ?? [], { minSide: false })
    if (geometry !== null) return { report: '', candidates: [], pressed: false, skip: geometry }
  }
  const point = scatterInside(only.box ?? [])
  const tap = await call('tap', { displayId, x: point.x, y: point.y, holdMs: hold })
  const delivered = tap.tapped === true
  return {
    report: `${delivered ? 'pressed' : 'found but the press was NOT reported as delivered:'}`
      + ` the line ${JSON.stringify(only.text)} (read off the screen with score`
      + ` ${(only.score ?? 0).toFixed(2)}) at ${point.x},${point.y} on displayId`
      + ` ${tap.displayId}, a point drawn inside its rectangle [${(only.box ?? []).join(',')}]`
      + ` rather than its exact centre${hold > 0 ? `, holding it for ${formatMs(hold)}` : ''}`,
    candidates: [],
    // 按下去才值得回读核对 (落实表 #32); 送达与否仍照 #36 的 `pressed` 说真话: 上面几条
    // "什么都没按"的路不占那一次读屏, 而按了没送达也不能冒充按到
    pressed: delivered,
    pressedLabel: String(only.text ?? ''),
    reason: delivered ? 'pressed' : 'undelivered',
    // 这一下按在哪一点: 恢复里的重锚拿它挑"按过的这一处" (必修 2)
    point,
  }
}

/**
 * 读屏那一路交给模型的话 (纯函数): 「没按」按原因分开说, 按下去才有报告
 *
 * 三条"没按"各有各的说法 (#37): 分数分不开 / 太小或不在这一屏 / 一个都不像. #36 那一侧还要
 * 把"为什么没按"原样念回来 (熄屏 / 读不到 / 按了没送达), 那三种的下一步各不相同 (先唤醒 /
 * 先开无障碍 / 换个点再按), 收成一句"没找到这一行"等于把模型推回去瞎猜. `pressedPrefix` 是
 * 树里那段话 (按名字读屏兜底时挂在前面)
 */
function tapReadingAnswer(displayId, wanted, reading, tree, pressedPrefix = '') {
  const reason = String(reading?.reason ?? '')
  const candidates = Array.isArray(reading?.candidates) ? reading.candidates : []
  const skip = reading?.skip ?? null
  // 前置校验 (#37) 的结论先说: 分不开 / 太小 / 被盖住三种都不发触摸, 回执里带 skip=
  if (skip !== null && skip.skip === 'ambiguous') {
    return tapPrecheckCandidatesAnswer(displayId, wanted, candidates, skip.why)
  }
  if (skip !== null) return tapSkipAnswer(displayId, wanted, skip)
  if (reason === 'ambiguous') {
    // 同名两条: 屏幕上确实有这一行, 只是不止一条 (#36 第三轮 F) —— 开头别再说"没有这一行"
    return tapCandidatesAnswer(displayId, wanted, candidates, tree,
      `${candidates.length} lines on ${displayWhere(displayId)} say ${JSON.stringify(wanted)},`
        + ' so pick the one you meant')
  }
  if (reason === 'no-match' || candidates.length > 0) {
    return tapCandidatesAnswer(displayId, wanted, candidates, tree)
  }
  const report = String(reading?.report ?? '')
  return reason === 'pressed' && pressedPrefix !== '' ? `${pressedPrefix}\n${report}` : report
}

/**
 * How many close guesses a name that matched nothing hands back
 *
 * Three: one is a guess the model has to take or leave, two is a coin toss, and past three the
 * list stops being "the closest few" and turns into a second screen dump
 */
const MAX_TAP_CANDIDATES = 3

/**
 * 名字一个也没匹配上时, 屏幕上最像的那几行
 *
 * 「没找到」对模型是死胡同: 它下一步只能整屏重读, 或者猜一个坐标. 给三行候选, 一次就够它
 * 改成"点那个看起来最像的" —— 每行带 `text` / `score` / `bbox`, 按分数从高到低, 与 lw_ocr
 * 报出来的矩形同一套像素
 *
 * 分数以**像不像**为主 (`alikeText`, 0.8), 以识别器对那一行自己的置信为辅 (0.2): 单纯按置信排
 * 会把"清楚但是完全无关"的一行排在最前. 同分时先看置信, 再看读出来的先后, 所以顺序是稳定的
 */
function closestReadLines(lines, wanted, limit = MAX_TAP_CANDIDATES) {
  const needle = squashText(wanted)
  return lines
    .map((line, order) => ({ line, order, score: closenessScore(line, needle) }))
    .sort((left, right) => right.score - left.score
      || (Number(right.line.score) || 0) - (Number(left.line.score) || 0)
      || left.order - right.order)
    .slice(0, limit)
    .map(({ line, score }) => ({
      text: String(line.text ?? ''),
      score,
      bbox: Array.isArray(line.box) ? line.box.slice(0, 4) : [],
      // 那一格的中心: 下一次按落在这个点上 (落实表 #37 的"定点恢复")
      center: centreInBox(line.box),
    }))
}

/** 比较之前先抹掉大小写与空白: 屏上的字经常是 "设 置" 或 "Wi-Fi" 这种写法 */
function squashText(value) {
  return String(value ?? '').toLowerCase().replace(/\s+/gu, '')
}

/**
 * 两串字有多像, 0 到 1
 *
 * 逐字相同是 1; 一边整个出现在另一边里按比例给 0.6~0.9 (短的那个占比越大越像); 其余看公共
 * 子序列占长边的比例, 封顶 0.6. 中文按字比就够用: "设置" 与 "设备连接" 共享一个「设」, 与
 * "蓝牙" 一个都不共享
 */
function alikeText(left, right) {
  if (left === '' || right === '') return 0
  if (left === right) return 1
  const short = left.length <= right.length ? left : right
  const long = left.length <= right.length ? right : left
  if (long.includes(short)) return 0.6 + 0.3 * (short.length / long.length)
  return 0.6 * (commonLetters(left, right) / long.length)
}

/** 最长公共子序列的长度 (逐行滚动, 只留一行) */
function commonLetters(left, right) {
  const row = new Array(right.length + 1).fill(0)
  for (let i = 1; i <= left.length; i += 1) {
    let diagonal = 0
    for (let j = 1; j <= right.length; j += 1) {
      const above = row[j]
      row[j] = left[i - 1] === right[j - 1] ? diagonal + 1 : Math.max(row[j], row[j - 1])
      diagonal = above
    }
  }
  return row[right.length]
}

/** 一行读出来的字离想要的名字有多近, 0 到 1, 保留三位小数 */
function closenessScore(line, needle) {
  const alike = alikeText(needle, squashText(line.text))
  const read = Math.min(Math.max(Number(line.score) || 0, 0), 1)
  return Math.round((alike * 0.8 + read * 0.2) * 1000) / 1000
}

/**
 * 回执里那块屏的编号 (#37 归档项): 树读到了就用树自己报的那个, 否则用调用方点的那一个
 *
 * 两样都没有时回 null —— 调用方省掉 `displayId` 是"跟着手里那块屏走", 回执不能把这个位置写成
 * `undefined`, 也不能替它猜一个 0
 */
function tapDisplayId(args, snapshot) {
  const fromTree = snapshot === null || snapshot === undefined ? Number.NaN : Number(snapshot.displayId)
  if (Number.isFinite(fromTree) && fromTree >= 0) return fromTree
  const asked = args?.displayId === undefined || args?.displayId === null
    ? Number.NaN
    : Number(args.displayId)
  if (Number.isFinite(asked) && asked >= 0) return asked
  return null
}

/**
 * 什么都没按到时给模型的那段话: 换成"最像的这几个", 并带上机器可读的 candidates
 *
 * 尾部的 JSON 与 `lw_ocr` 一样是给人之外的那一层看的: `candidates` 每项是 `{text, score, bbox}`,
 * 按 score 从高到低. 屏幕上真的一行字都没有时这个列表是空的, 那句"没读到任何字"才回来
 */
function tapCandidatesAnswer(displayId, wanted, candidates, tree, opening = '') {
  const name = JSON.stringify(wanted)
  const where = displayWhere(displayId)
  // 树没被读到 (无障碍关着) 时不能写成"树里没有": 那是另一件事, 模型据此会去关掉无障碍的闸
  const head = tree === undefined
    ? `no line on ${where} says ${name}`
    : tree.outcome === 'unavailable'
      ? `the control tree on ${where} could not be read (accessibility is off), and no`
        + ` line on the screen says ${name}`
      : `no control on ${where} is named ${name}, and no line on the screen says it`
        + ' either'
  // 真机上这条是唯一能证明候选真的给出来了的读数 (2026-11-17, 落实表 #27)
  console.log(`lw_tap: candidates=${candidates.length} on ${displayWhere(displayId)}`
    + ` for ${JSON.stringify(wanted)}`)
  // `opening` 给"同名两条"那种情形用 (第三轮 F): 那时候屏幕上是**有**这一行, 只是不止一条
  return withJson([
    opening === ''
      ? `${head}: nothing was pressed. The closest lines on the screen are:`
      : `${opening}: nothing was pressed. These are the ones to pick from:`,
    ...candidateLines(candidates),
    'Press one of them by a point inside its bbox with lw_tap(x=..., y=...), or call lw_ui to see'
      + ' what the screen actually says.',
  ], { displayId, text: String(wanted), candidates })
}

/**
 * 候选那几行: 名字 / 矩形 / 中心 / 分数
 *
 * 中心是 #37 加的: 恢复要交回去的正是"下一次按这个点", 让人自己从矩形算一次中间那格在真机上
 * 每次都会多错一格
 */
function candidateLines(candidates) {
  return candidates.map((candidate) => {
    const centre = candidate.center ?? centreInBox(candidate.bbox)
    return `- ${JSON.stringify(candidate.text)} at [${(candidate.bbox ?? []).join(',')}]`
      + `${centre === null ? '' : ` centre ${centre.x},${centre.y}`}`
      + ` score ${candidate.score.toFixed(3)}`
  })
}

/**
 * 前置校验没过时的回执 (落实表 #37): 一句"没按" + 为什么 + 下一步按哪儿
 *
 * 回 `skip=small|occluded`, 并且**一次都不发触摸** —— 这是与"按完发现没变"最要紧的区别
 */
function tapSkipAnswer(displayId, wanted, skip) {
  console.log(`LwTap: skip=${skip.skip} on ${displayWhere(displayId)} for ${JSON.stringify(wanted)}`)
  return withJson([
    `not pressed: ${JSON.stringify(wanted)} was skipped on ${displayWhere(displayId)}`
      + ` (skip=${skip.skip}).`,
    skip.why,
    skip.skip === 'small'
      ? 'A control that small is usually an icon or a decoration. Press the row it sits in by name,'
        + ' or read the screen with lw_ui and press a control that is big enough to take a press.'
      : 'Read the screen again with lw_ui and press the control where it really is, or bring it'
        + ' into view (scroll it, or close what is covering it) first.',
  ], { displayId, text: String(wanted), skip: skip.skip, why: skip.why })
}

/** 同名候选分不开时的回执: 按 #27 的三候选格式给"最像的这几个", 但把 skip=ambiguous 说在明面上 */
function tapPrecheckCandidatesAnswer(displayId, wanted, candidates, why) {
  const name = JSON.stringify(wanted)
  // 真机上这一行证明"没点"是前置校验做的, 不是按完才发现 (与 #27 的 `lw_tap: candidates=` 同一档)
  console.log(`LwTap: precheck=ambiguous candidates=${candidates.length} on ${displayWhere(displayId)}`
    + ` for ${name}`)
  return withJson([
    `${why}, so nothing was pressed on ${displayWhere(displayId)} (skip=ambiguous).`,
    'The closest controls are:',
    ...candidateLines(candidates),
    `Press one of them by a point at its centre, or call lw_ui and name a control that only`
      + ' appears once.',
  ], { displayId, text: String(wanted), skip: 'ambiguous', why, candidates })
}

/**
 * 按点按的锚点对不上时的回执 (落实表 #37): 点上是别的什么、期望的那一格现在在哪
 *
 * `reason=anchor-mismatch` 是给人之外那一层看的字面量, 与 #32 的 `effect=` 同一套写法
 */
function tapAnchorMismatchAnswer(displayId, mismatch, x, y) {
  console.log(`LwTap: anchor=mismatch on ${displayWhere(displayId)} at ${x},${y}`
    + ` for ${JSON.stringify(mismatch.want)}`)
  const lines = [
    `not pressed: ${x},${y} on ${displayWhere(displayId)} is not the control you expected`
      + ' (reason=anchor-mismatch).',
  ]
  if (!mismatch.readable) {
    lines.push('The control tree could not be read, so there is no way to prove that point is the'
      + ' control you meant - nothing was sent.')
  } else if (mismatch.found === '') {
    lines.push('No control with a name covers that point - it is empty space or something a picture'
      + ' draws.')
  } else {
    lines.push(`What is actually there is ${JSON.stringify(mismatch.found)}.`)
  }
  if (mismatch.closest === null) {
    lines.push(`Nothing on this screen looks like ${JSON.stringify(mismatch.want)}: read it with`
      + ' lw_ui first and press a control that is really there.')
  } else {
    const centre = mismatch.closest.center ?? centreInBox(mismatch.closest.bbox)
    lines.push(`The closest control to ${JSON.stringify(mismatch.want)} is`
      + ` ${JSON.stringify(mismatch.closest.text)} at [${mismatch.closest.bbox.join(',')}]`
      + `${centre === null ? '' : ` centre ${centre.x},${centre.y}`}: press that point instead.`)
  }
  return withJson(lines, {
    displayId,
    x,
    y,
    reason: 'anchor-mismatch',
    expected: mismatch.want,
    found: mismatch.found,
    readable: mismatch.readable,
    closest: mismatch.closest,
  })
}

/**
 * A point inside a rectangle, drawn at random rather than being the centre
 *
 * Two reasons. The centre of a wide row is often the label inside it rather than the part that
 * takes the press, while anywhere in the row works. And a tool that lands on the same coordinate
 * every single time is a pattern: a game that watches its own input can tell it apart from a
 * person, and a person never taps the same pixel twice
 *
 * The draw is confined to the middle of the rectangle - a fifth of the way in from each edge - so
 * it stays clear of the border and of whatever sits next to the row
 */
function scatterInside(box) {
  const [left, top, right, bottom] = box
  const insetX = (right - left) * SCATTER_INSET
  const insetY = (bottom - top) * SCATTER_INSET
  const x = Math.round(left + insetX + Math.random() * Math.max(0, right - left - 2 * insetX))
  const y = Math.round(top + insetY + Math.random() * Math.max(0, bottom - top - 2 * insetY))
  return { x, y }
}


/** The report itself, before the caller's own note is put on it */
function namedTapReport(result) {
  const matches = result.matches ?? []
  // clicked 而不是 outcome: 无障碍动作被拒之后那一根按住的手指算数, 见 lw_tap 里的注释
  if (result.clicked === true) {
    const hit = matches[0] ?? {}
    const how = result.via === 'finger'
      ? 'a touch at its centre, because it does not take an accessibility action'
      : result.long === true ? 'its own long-click action' : 'its own click action'
    return `pressed ${nameOf(hit)} on displayId ${result.displayId} by ${how}${holdSaid(result)}`
  }
  if (result.outcome === 'ambiguous') {
    return [
      `${matches.length} controls on displayId ${result.displayId} say that, so nothing was pressed:`
      + ' this tool does not guess which one you meant. Pick one from this list and press it by a'
      + ' point inside its rectangle with lw_tap(x=..., y=...), or call lw_ui and name a control'
      + ' that only appears once.',
      ...matches.map((node) => `- ${nameOf(node)} at ${formatRect(node.bounds)}`
        + (node.target && !sameRect(node.target, node.bounds)
          ? `, the row that takes the press is ${formatRect(node.target)}`
          : '')),
    ].join('\n')
  }
  if (result.outcome === 'none') {
    return `nothing matched: ${result.error || 'no reason reported'}. Call lw_ui to see what the`
      + ' screen actually says.'
  }
  if (result.outcome === 'unavailable') {
    return result.error || 'the accessibility service is off, so nothing can be pressed by name'
  }
  return `the press did not go through: ${result.error || result.outcome}`
}

/** How a control is named back to a caller, preferring the text it was found by */
function nameOf(node) {
  const label = node.text || node.description
  const id = node.viewId ? ` id=${node.viewId}` : ''
  return `${node.className || 'control'}${id} ${label ? JSON.stringify(label) : '(no text)'}`
}

/** A rectangle as it is easiest to read, which is also how a point is picked out of it */
function formatRect(rect) {
  if (!Array.isArray(rect) || rect.length < 4) return '[?]'
  return `[${rect[0]},${rect[1]},${rect[2]},${rect[3]}]`
}

function sameRect(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.every((value, index) => value === b[index])
}

/* ── 按完这一下先验一次 (2.8.1 落实表 #32) + 按之前先证明按的是对的那个 (#37) ──────
 *
 * 点按原来"送出去就算成功": 按钮是灰的、面板没开、点在动画中间 —— 界面一点没变, 而回执与真的生效
 * 一模一样, 于是调用方照着没变的界面继续点下去 (探索那种连点十几下的流程一踩就是十几下, 依据
 * VeriGUI https://arxiv.org/abs/2604.05477 说的"重复无效动作占全部失败 72.3%"就是这条)
 *
 * 这里补一次**回读**: 按下之前取一次树, 按下之后 [TAP_EFFECT_WAIT_MS] 再取一次, 比文本集合与目标
 * 那一格的位置. 变了说变了 (附新旧文本差), 没变说没变并给出最像的三个候选 —— 调用方能在原地换一条
 * 路. 连着两下没变时第三下**不发出去**, 回 `reason=effect-missing`
 *
 * 只在 `lw_tap` 上开 (`lw_swipe` / `lw_key` 不动): 每一下多两次树读取, 连点十几下的流程约 +0.3 s 一步
 *
 * #37 在这一段前后各补一块: 按之前的三道前置校验 (唯一 / 够大 / 在屏上) 与失败后的分级恢复
 * (重读屏 → 重锚 → 放弃), 各自有一个小节写着为什么
 */

/** 按下之后等多久再回读: 短了读到的还是按下那一帧, 长了每一步都慢 */
const TAP_EFFECT_WAIT_MS = 300

/** 一次树读取最多等这么久, 超了就不核对并回 `effect=unknown` (宁可不说, 不许阻塞主流程) */
const TAP_EFFECT_READ_MS = 900

/** 差额最多列几行: 五行走得完, 再多就是第二份整屏 */
const TAP_EFFECT_DIFF_LINES = 5

/** 账里留多少条: 只给探索的 status 与那一次刹车看, 不是审计 */
const TAP_EFFECT_KEPT = 40

/**
 * 一块屏在回执里怎么写: 有编号就写编号, 没编号就说"手里那块"
 *
 * 调用方省掉 `displayId` 是"跟着手里那块屏走", 于是回执里那个位置既不能写成 `undefined`, 也不能
 * 替它猜一个 0 (#37 归档项)
 */
function displayWhere(displayId) {
  if (displayId === null || displayId === undefined) return 'the screen in hand'
  const id = Number(displayId)
  return Number.isFinite(id) && id >= 0 ? `displayId ${id}` : 'the screen in hand'
}

/** 连着几条 `unchanged` 才踩那一脚 (`exploreEffectReason` 用的是同一个数) */
const TAP_EFFECT_STREAK = 2

/**
 * 这一次进程里点过、核对过的那些一下
 *
 * 一行 `{ step, effect, displayId, at, fingerprint, session }`. **只由 `lw_tap` 的核对写**; 探索的
 * status 按场次把它挑出来念 (`effects`). 不落盘 —— 它算的是"刚才连点的那十几下", 不是要跨重启记住的账
 */
const tapEffectLog = []

/** 一块屏的指纹: 念得出字的那些节点的文本与矩形, 排好再拼起来 (便宜的相等判断) */
function tapEffectFingerprint(snapshot) {
  return (snapshot?.nodes ?? []).map((node) => `${node.label}@${node.bounds.join(',')}`).join('|')
}

/**
 * 读一次树, 收成"能比的那一份": 只留念得出字的节点 (text 或 desc), 按矩形自上而下排好
 *
 * 读不到 (无障碍关着 / 通道超时 / 这块屏没了) 回 null —— 那是"这一次核不了", 不是"没有变化",
 * 两者在回执上必须分开 (`effect=unknown`)
 */
async function tapEffectSnapshot(displayId) {
  let result
  try {
    result = await withTimeout(call('ui', { displayId }), TAP_EFFECT_READ_MS)
  } catch {
    return null
  }
  if (result === null || typeof result !== 'object') return null
  if (result.enabled !== true || result.error) return null
  const nodes = (Array.isArray(result.nodes) ? result.nodes : [])
    .map((node, order) => ({
      label: String(node?.text ?? '') || String(node?.description ?? ''),
      bounds: Array.isArray(node?.bounds) ? node.bounds.slice(0, 4) : [],
      // 这一格按下去实际落在哪一格 (无障碍报的 target): "被盖住"要拿两边这个矩形比
      target: Array.isArray(node?.target) ? node.target.slice(0, 4) : null,
      // 前置校验 (#37) 要的两件: 这一格自己能不能按, 以及它画在第几层 (后画的盖在前面的上面)
      clickable: node?.clickable === true,
      order,
    }))
    .filter((node) => node.label !== '' && node.bounds.length === 4)
    .sort((left, right) => left.bounds[1] - right.bounds[1]
      || left.bounds[0] - right.bounds[0]
      || left.label.localeCompare(right.label))
  return {
    // 原样那一份留着: 点按之后要把"现在这一屏"整块写进回执, 而收细过的快照只够比对
    raw: result,
    displayId: Number(result.displayId ?? displayId) || 0,
    label: String(result.label ?? ''),
    // 这一块屏多大: 前置校验靠它判"这一格还在不在当前屏上" (读不到就不猜, 那一条直接跳过)
    screen: Number(result.width) > 0 && Number(result.height) > 0
      ? [Number(result.width), Number(result.height)]
      : null,
    nodes,
    texts: [...new Set(nodes.map((node) => node.label))].sort(),
  }
}

/** 两份快照之间新出现的 / 消失的文本 */
function tapEffectDiff(before, after) {
  const was = before?.texts ?? []
  const now = after?.texts ?? []
  return {
    added: now.filter((text) => !was.includes(text)),
    lost: was.filter((text) => !now.includes(text)),
  }
}

/** 这一段文字在快照里的第一格 (按文本找), 找不到回 null */
function tapEffectNodeFor(snapshot, label) {
  const wanted = String(label ?? '').trim()
  if (wanted === '') return null
  return (snapshot?.nodes ?? []).find((node) => node.label === wanted) ?? null
}

/**
 * 这一下有没有让界面变 (纯函数, 真值表就压它)
 *
 * 三分: `changed` = 文本集合变了, 或者目标那一格挪了位; `unchanged` = 两样都没变; `unknown` = 有一
 * 份读不到. 自绘界面 (canvas) 本来就没有树, 那种屏只会走到 `unknown`, 不会把"变了"误判成"没变"
 */
function tapEffectOf(before, after, wanted) {
  if (before === null || after === null) return 'unknown'
  const { added, lost } = tapEffectDiff(before, after)
  if (added.length > 0 || lost.length > 0) return 'changed'
  const was = tapEffectNodeFor(before, wanted)
  const now = tapEffectNodeFor(after, wanted)
  if (was !== null && now !== null && !sameRect(was.bounds, now.bounds)) return 'changed'
  return 'unchanged'
}

/**
 * 没变的时候"接下来该按哪几个": 屏幕上除了刚按的那一格之外, 最像的三个
 *
 * 分数还是 [closenessScore] 那一套 (像不像 0.8 + 识别置信 0.2), 树里读到的文本算满置信 —— 不新写一
 * 套打分. **按过的那一格排掉**: 让调用方"再按一次同一个地方"正是这一整条要治的病
 */
function tapEffectCandidates(snapshot, wanted, limit = MAX_TAP_CANDIDATES) {
  const pressed = String(wanted ?? '').trim()
  const lines = (snapshot?.nodes ?? [])
    .filter((node) => node.label !== pressed)
    .map((node) => ({ text: node.label, box: node.bounds, score: 1 }))
  return closestReadLines(lines, pressed, limit)
}

/**
 * 一个点上压着的那一格 (最里面那一格, 也就是后画在上面那个)
 *
 * 两个用处: 点按那一档按过的那一格就是从这里读出来的; 前置校验拿它判"这一点被谁盖着"
 */
function tapEffectNodeAt(snapshot, x, y) {
  const atX = Number(x)
  const atY = Number(y)
  if (!Number.isFinite(atX) || !Number.isFinite(atY)) return null
  let best = null
  for (const node of snapshot?.nodes ?? []) {
    const [left, top, right, bottom] = node.bounds
    if (atX < left || atX > right || atY < top || atY > bottom) continue
    const area = (right - left) * (bottom - top)
    if (best === null || area < best.area) best = { node, area }
  }
  return best === null ? null : best.node
}

/** 一个点上压着的那一格叫什么: 点按那一档按过的那一格就是从这里读出来的 */
function tapEffectLabelAt(snapshot, x, y) {
  const node = tapEffectNodeAt(snapshot, x, y)
  return node === null ? '' : node.label
}

/* ── 按下去之前先证明按的是对的那个 (2.8.1 落实表 #37) ──────────────────────
 *
 * #32 只补了"按完看一眼". 可点错目标的病在按之前就种下了: 同名两行、短边只有二十几像素的图标、
 * 被浮层盖住的控件 —— 那一下照样发出去, 界面只要变了就记 changed, 探索把错的一步当成功继续走
 * (依据 UIAnchor https://arxiv.org/abs/2611.20753: 野外失败瓶颈是"误读可操作元素"与"执行时不
 * 验证目标正确性")
 *
 * 三道校验都在**按下去之前**判, 任何一道不过就不发触摸:
 *   ① 唯一: 同名候选不止一个且分数差 < [TAP_SCORE_GAP] → 回候选, 不猜
 *   ② 够大: 目标那格短边 < [TAP_MIN_SIDE] px → `skip=small` (那么小的图标, 按下去落在旁边那格)
 *   ③ 在屏上: 那格完全不在当前屏 (或大半不在) → `skip=occluded`; 要按的那个点上压着的是另一个
 *      有名字的控件 (被浮层盖住) 同样算 occluded
 */

/** 目标那一格短边小于这个数就不按 (px): 安卓最小可点尺寸 48dp 的像素档 */
const TAP_MIN_SIDE = 48

/** 同名候选「像不像」的差小于这个数就算"说不清是哪一个" (0~1, 与 `alikeText` 同一把尺; 不比置信) */
const TAP_SCORE_GAP = 0.15

/** 一块 bbox 的中心 (回给调用方"下一次按这个点"的那一处), 形状不对回 null */
function centreInBox(box) {
  if (!Array.isArray(box) || box.length < 4) return null
  const numbers = box.slice(0, 4).map(Number)
  if (!numbers.every(Number.isFinite)) return null
  return {
    x: Math.round((numbers[0] + numbers[2]) / 2),
    y: Math.round((numbers[1] + numbers[3]) / 2),
  }
}

/** 外面那格是不是把里面那格整个包住 (同名控件与它自己的子节点是同一处, 不算两个候选) */
function containsRect(outer, inner) {
  return Array.isArray(outer) && Array.isArray(inner) && outer.length === 4 && inner.length === 4
    && inner[0] >= outer[0] && inner[1] >= outer[1] && inner[2] <= outer[2] && inner[3] <= outer[3]
}

/** 这一点是不是落在这块矩形里 (闭区间, 与 `tapEffectNodeAt` 同一个口径) */
function rectHoldsPoint(rect, x, y) {
  if (!Array.isArray(rect) || rect.length < 4) return false
  const atX = Number(x)
  const atY = Number(y)
  if (!Number.isFinite(atX) || !Number.isFinite(atY)) return false
  return atX >= rect[0] && atX <= rect[2] && atY >= rect[1] && atY <= rect[3]
}

/** 两串名字算不算同一个 (逐字相同, 抹掉大小写与空白之后) */
function tapLabelMatches(label, wanted) {
  const seen = squashText(label)
  const want = squashText(wanted)
  if (seen === '' || want === '') return false
  return seen === want
}

/** 一格能按多大: 有命中区 (`target`) 就算命中区, 没有就看它自己那块矩形 */
function tapPlaceArea(node) {
  const rect = Array.isArray(node?.target) ? node.target : node?.bounds
  if (!Array.isArray(rect) || rect.length < 4) return 0
  return Math.abs((Number(rect[2]) - Number(rect[0])) * (Number(rect[3]) - Number(rect[1]))) || 0
}

/** 两格是不是"同一处": 一块包住另一块, 或者按下去落在同一格 (`target` 同矩形) */
function sameTapPlace(left, right) {
  if (Array.isArray(left.bounds) && Array.isArray(right.bounds)
    && (containsRect(left.bounds, right.bounds) || containsRect(right.bounds, left.bounds))) return true
  return Array.isArray(left.target) && Array.isArray(right.target) && sameRect(left.target, right.target)
}

/**
 * 快照里名字对得上的那几格, **同一处只算一个候选**
 *
 * 同一处的两种形态: 一条同名标签与它自己的子节点 (一块包住另一块), 或者按下去落在同一格的两条标签
 * (`target` 相同 —— 设备侧 `LwAccessibility.keyOf` 也是这个口径, 那里算一处, 这里再算两处就会把本来
 * 按得下去的一行判成 `skip=ambiguous`, 必修 8)
 *
 * 合并**与快照顺序无关** (backlog): 不看"谁排在前面", 而是两两判同一处, 留下面积大的那一格
 * (外层 / 真正接这一下的那块); 一样大就留先来的. 于是子节点排在父节点前面也只算一处
 */
function tapNameMatches(snapshot, wanted) {
  const needle = squashText(wanted)
  if (needle === '') return []
  const nodes = (snapshot?.nodes ?? []).filter((node) => node.label !== '')
  const exact = nodes.filter((node) => squashText(node.label) === needle)
  const hits = exact.length > 0 ? exact : nodes.filter((node) => squashText(node.label).includes(needle))
  const kept = []
  for (const node of hits) {
    const at = kept.findIndex((seen) => sameTapPlace(seen, node))
    if (at < 0) kept.push(node)
    else if (tapPlaceArea(node) > tapPlaceArea(kept[at])) kept[at] = node
  }
  return kept
}

/**
 * 几何那两条校验 (够大 / 在屏上)
 *
 * 回 null = 可以按; 回 `{ skip, why }` = 这一下不发出去. 读不到屏尺寸时只跳过"在屏上"这一条:
 * 不拿一个猜出来的数当判据
 *
 * `minSide` 只在"量的是命中区"那条路上开 (按名字按下树里那一格): 那里量的是"按下去会落在多大
 * 一块". 读屏找到的是一行字, 字高不是命中区 (14sp 在 3x 屏上才 42px), 拿短边去卡它会把正常的一行
 * 字全挡掉; 按点按也不卡它 —— 坐标是调用方自己量好交来的 (必修 1), 那两条路都只判"还在不在这一
 * 屏上" (`{ minSide: false }`)
 */
function tapPrecheckGeometry(snapshot, box, { minSide = true } = {}) {
  const rect = Array.isArray(box) ? box.slice(0, 4).map(Number) : []
  if (rect.length < 4 || !rect.every(Number.isFinite)) {
    return { skip: 'occluded', why: 'this target has no rectangle on the screen, so nothing proves it is there' }
  }
  const [left, top, right, bottom] = rect
  const width = right - left
  const height = bottom - top
  if (width <= 0 || height <= 0) {
    return { skip: 'occluded', why: `its rectangle [${rect.join(',')}] has no area` }
  }
  const short = Math.min(width, height)
  if (minSide && short < TAP_MIN_SIDE) {
    return {
      skip: 'small',
      why: `the area it takes a press on is ${width}x${height}px, and its short side of ${short}px is`
        + ` under the ${TAP_MIN_SIDE}px this tool presses: a control that small is usually an icon`
        + ' or a decoration, and a press on it lands on whatever sits next to it',
    }
  }
  const screen = Array.isArray(snapshot?.screen) ? snapshot.screen : null
  if (screen !== null && screen[0] > 0 && screen[1] > 0) {
    const seenAcross = Math.max(0, Math.min(right, screen[0]) - Math.max(left, 0))
    const seenDown = Math.max(0, Math.min(bottom, screen[1]) - Math.max(top, 0))
    const seen = seenAcross * seenDown
    if (seen <= 0) {
      return {
        skip: 'occluded',
        why: `its rectangle [${rect.join(',')}] is off the ${screen[0]}x${screen[1]} screen entirely`,
      }
    }
    if (seen * 2 < width * height) {
      return {
        skip: 'occluded',
        why: `only ${Math.round((seen / (width * height)) * 100)}% of its rectangle is on the`
          + ` ${screen[0]}x${screen[1]} screen, so the point this tool would press may not be on it`,
      }
    }
  }
  return null
}

/**
 * 三道一起: 几何两条 + "要按的那个点上是不是盖着别的能按的控件" (按名字那条路走它)
 *
 * 量的是**命中区** (`target`: 按下去实际落在哪一格), 不是名字那一格的文字框 —— 一行字的文字框
 * 往往比它能按的面积小得多, 拿文字框去卡"够不够大"会把正常的列表行全挡掉
 */
function tapPrecheck(snapshot, node) {
  const label = node?.label ?? ''
  const hit = Array.isArray(node?.target) ? node.target : (node?.bounds ?? [])
  const geometry = tapPrecheckGeometry(snapshot, hit)
  if (geometry !== null) return geometry
  const centre = centreInBox(hit)
  if (centre === null) return null
  const onTop = tapEffectNodeAt(snapshot, centre.x, centre.y)
  if (onTop === null || onTop.label === '' || onTop.clickable !== true) return null
  const want = squashText(label)
  const seen = squashText(onTop.label)
  if (want === '' || seen === '' || seen === want || seen.includes(want) || want.includes(seen)) return null
  // 同一格里换了名字不算盖住: 子节点与它所在的那一行按下去落在同一块 (target 相同)
  const theirs = Array.isArray(onTop.target) ? onTop.target : onTop.bounds
  if (sameRect(hit, theirs)) return null
  return {
    skip: 'occluded',
    why: `the point this tool would press is covered by ${JSON.stringify(onTop.label)}, a different`
      + ' clickable control, so the press would land on that one instead',
  }
}

/**
 * 按点按时核对「这个点上的控件是不是调用方期望的那个」 (落实表 #37)
 *
 * 回 null = 对得上 (或者调用方没说期望什么); 回 `{ want, found, readable, closest }` = 对不上,
 * 这一下不发. 树读不回来也算对不上: 证明不了就不按, 这是这张卡的整个意思
 *
 * 认的顺序 (必修 7 / 必修 C): **先取真正接这一下的最深那格** (`tapEffectNodeAt`), 只有"按下去落在
 * 同一格"的节点 (`target` 同矩形) 里逐字同名的才算对上 —— 一行「更多设置」的 target 盖住右侧小按钮
 * 「更多」时, 按 950,150 而 expect 写「更多设置」必须回 anchor-mismatch, 不能盖章成按对了. 只有
 * 最深那格自己接不了这一下 (没有 target, 或不可按) 时, 才退到"点在某条行内子文本上而 expect 给的
 * 是整行名字"那条兜底
 *
 * 「同一格」的尺子只有 `target` 同矩形 (降验收 2026-11-22): 列表行那种形态是**行名的文字框很小、
 * target 是整行**, 行内子文本的 target 也是整行 —— 再拿"namesake 自己的 target 与 bounds 同矩形"
 * 当附加条件, 就把这条最常见的用法整条判成不符 (按下「已连接」而 expect 写「蓝牙」)
 */
function tapAnchorMismatch(snapshot, expected, x, y) {
  const want = String(expected ?? '').trim()
  if (want === '') return null
  if (snapshot === null) return { want, found: '', readable: false, closest: null }
  const inner = tapEffectNodeAt(snapshot, x, y)
  const holding = (snapshot.nodes ?? []).filter((node) => rectHoldsPoint(node.target ?? node.bounds, x, y))
  const innerTarget = Array.isArray(inner?.target) ? inner.target : null
  // ① 与最深那格落在同一格 (target 同矩形) 的那几条: 逐字同名才算对上
  const samePlace = holding.filter((node) => node === inner
    || (innerTarget !== null && Array.isArray(node.target) && sameRect(node.target, innerTarget)))
  if (samePlace.some((node) => tapLabelMatches(node.label, want))) return null
  // ② 兜底只给"这一点上根本没有那一格"的情形: 点落在行内空白段、或只有 target 覆盖到这一点而那一格
  // 自己没进快照 —— 设备侧任何处在可点祖先里的节点都带 target (`clickTarget`), 所以"最深那格有名字
  // 却既没 target 也不可点"不是正常形态; 放它过去会把"按在具名但不可点的那格上、expect 却写外包层"
  // 盖成 confirmed (第三轮 verifier 用探针实测出这条新偏差, main 上同名函数是回 anchor-mismatch)
  if (inner === null && holding.some((node) => tapLabelMatches(node.label, want))) return null
  const found = tapAnchorFoundAt(inner, holding)
  const nodes = (snapshot.nodes ?? []).map((node) => ({ text: node.label, box: node.bounds, score: 1 }))
  const closest = closestReadLines(nodes, want, 1)[0] ?? null
  return { want, found, readable: true, closest }
}

/**
 * 这个点上"实际是什么" (回执里那句): 最深那格有名字就用它; 点落在行内空白段时 (最深那格没名字)
 * 用"含这一点的节点里面积最小的那格"兜底 —— 不能因为一格没写名字就说这一点上什么都没有
 * (backlog: 具名控件明明接着这一下)
 */
function tapAnchorFoundAt(inner, holding) {
  const own = String(inner?.label ?? '')
  if (own !== '') return own
  let best = null
  for (const node of holding) {
    if (String(node.label ?? '') === '') continue
    const [left, top, right, bottom] = node.bounds
    const area = (right - left) * (bottom - top)
    if (best === null || area < best.area) best = { node, area }
  }
  return best === null ? '' : best.node.label
}

/**
 * 重锚那一档用: 在这一屏上把目标重新找出来, 连它现在的中心一起交回去
 *
 * `point` 是刚才按在哪一点 (必修 2): 同名两处分别画在屏幕上下时, 交回的必须是"按过的这一处",
 * 而 `tapNameMatches` 的第 0 个永远是最上面那一处. 先挑包含这个点的那几处, 再挑离它最近的
 *
 * 零面积的格子先剔掉 (单列旧问题): 设备侧对"有字但没量出大小"的节点会给 `[0,0,0,0]`, 拿它交出
 * 中心就是 `0,0` —— 恢复会把 giveup 顶掉, 还叫模型去按屏左上角
 */
function tapAnchorNode(snapshot, wanted, point = null) {
  const matches = tapNameMatches(snapshot, wanted).filter((node) => tapPlaceArea(node) > 0)
  if (matches.length === 0) return null
  const atX = Number(point?.x)
  const atY = Number(point?.y)
  const placed = Number.isFinite(atX) && Number.isFinite(atY)
  const holding = placed ? matches.filter((node) => rectHoldsPoint(node.target ?? node.bounds, atX, atY)) : []
  const pool = holding.length > 0 ? holding : matches
  const first = placed
    ? pool.reduce((best, node) => (tapAnchorGap(node, atX, atY) < tapAnchorGap(best, atX, atY) ? node : best))
    : pool[0]
  // 交回"按下去落在哪一格"的中心 (有 target 就用 target): 名字那一格的文字框往往只是行内一小段,
  // 拿它算中心会让下一次按落在文字上而不是那一行 (backlog: 同名标签共用一个 target 时尤其明显)
  const rect = Array.isArray(first.target) ? first.target : first.bounds
  const centre = centreInBox(rect)
  return centre === null ? null : { label: first.label, bounds: rect, centre }
}

/** 一格离一个点多远 (中心到那个点的平方距离): 重锚挑"按过的这一处"用, 不新造一把尺 */
function tapAnchorGap(node, x, y) {
  const centre = centreInBox(node.target ?? node.bounds) ?? centreInBox(node.bounds)
  if (centre === null) return Number.POSITIVE_INFINITY
  return (centre.x - x) ** 2 + (centre.y - y) ** 2
}

/**
 * 按完之后"现在这一屏"整块写进同一条回执
 *
 * 真机上点完一下, 模型的下一步九成是再调一次 `lw_ui` 看现在有什么 —— 而这一次读树的字节**本来
 * 就已经读过一遍** (核对那一步), 让它再花一次往返纯属白给。所以这里把那一份原样念出来, 并明说
 * 不要再为它调 `lw_ui`: 图省不省得了不在提示词, 在于信息在不在手上
 *
 * 读不回来 (无障碍关着 / 这屏读不出字) 时回空串: 那种情形下面该用截图, 不是把空树写成一份清单
 */
function formatTapScreenNow(result) {
  if (!result || typeof result !== 'object') return ''
  const rendered = formatUi(result)
  // "这一屏自己画画" 那条 (没有可读控件) 与关着无障碍那条都不是一份能按的清单, 不往这里塞
  if (!/readable controls/v.test(rendered)) return ''
  return 'The screen now, in this same receipt - do not call lw_ui for it, the rectangles below are'
    + ' already the ones lw_ui would give you:\n' + rendered
}

/**
 * 核对那一段回执: 一行机器可读的 `effect=`, 后面跟人读的差额或候选
 *
 * `changed` 附新旧文本差最多 [TAP_EFFECT_DIFF_LINES] 行; `unchanged` 附三个候选 (text / score /
 * bbox / centre, 按分数降序) 与一句"先看一眼再按"; `unknown` 说明这次核不了, 别据此另点
 */
function formatTapEffect(effect, before, after, candidates = []) {
  if (effect === 'unknown') {
    return 'effect=unknown: the screen could not be read back after the press, so whether anything'
      + ' changed is not known - read it with lw_ui before the next press'
  }
  if (effect === 'changed') {
    const { added, lost } = tapEffectDiff(before, after)
    const lines = ['effect=changed: the screen answered the press']
    for (const text of added.slice(0, TAP_EFFECT_DIFF_LINES)) {
      lines.push(`  + ${JSON.stringify(text)}`)
    }
    const room = Math.max(0, TAP_EFFECT_DIFF_LINES - added.length)
    for (const text of lost.slice(0, room)) lines.push(`  - ${JSON.stringify(text)}`)
    const total = added.length + lost.length
    if (total > TAP_EFFECT_DIFF_LINES) {
      lines.push(`  … ${total - TAP_EFFECT_DIFF_LINES} more changed line(s)`)
    }
    return lines.join('\n')
  }
  const lines = [
    'effect=unchanged: the press was delivered and the screen is exactly as it was - nothing was'
    + ' added, removed or moved. Pressing the same place again would do the same nothing.',
  ]
  if (candidates.length > 0) {
    lines.push('The closest things to press instead are:')
    // 候选一律带矩形与中心 (与 skip=ambiguous / 锚点那几条同一个格式): 说明里承诺了"下一次按这个点",
    // 少了中心模型得自己从矩形算, 真机上每次都会多错一格 (backlog)
    lines.push(...candidateLines(candidates))
    lines.push('Read the screen with lw_ui, or press one of those by a point inside its bbox.')
  } else {
    lines.push('Nothing else on this screen looks like it: read it again with lw_ui.')
  }
  return lines.join('\n')
}

/** 这一场 + 这一块屏最近的那几条 (纯函数): 从后往前收, 遇到一条 `changed` 就断开 */
function tapEffectTail(log, sessionId, displayId) {
  const entries = Array.isArray(log) ? log : []
  const tail = []
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]
    if (entry?.session !== sessionId || entry?.displayId !== displayId) continue
    tail.unshift(entry)
    if (entry.effect !== 'unchanged') break
  }
  return tail
}

/** 尾巴上有几条连着的 `unchanged` (纯函数) */
function tapEffectStreak(tail) {
  let streak = 0
  for (let index = tail.length - 1; index >= 0; index -= 1) {
    if (tail[index]?.effect !== 'unchanged') break
    streak += 1
  }
  return streak
}

/**
 * 连着两下都没变之后的那一脚刹车 (纯函数)
 *
 * 只在"屏幕还是那一屏"时踩: 读回来的指纹与上一条 `unchanged` 记下的那份一样, 说明再按同一个地方还
 * 是什么都不会发生 —— 这一下就不发出去, 回 `reason=effect-missing` 加三个候选. 屏幕真变了 (或者读不
 * 到了) 就放行, 于是这个刹车不会把一场探索关死
 *
 * 回 null = 照常发出去; 回 `{ reason, streak, candidates }` = 这一下不发
 */
function tapEffectBrake(log, sessionId, snapshot, wanted, streakLimit = TAP_EFFECT_STREAK) {
  if (snapshot === null) return null
  const tail = tapEffectTail(log, sessionId, snapshot.displayId)
  const streak = tapEffectStreak(tail)
  if (streak < streakLimit) return null
  if (tail[tail.length - 1].fingerprint !== tapEffectFingerprint(snapshot)) return null
  return { reason: 'effect-missing', streak, candidates: tapEffectCandidates(snapshot, wanted) }
}

/** 刹车那一下的回执: 先说清"这一下没发出去", 再给三条别的路 */
function tapEffectBrakeAnswer(brake, displayId) {
  const lines = [
    `not pressed: the last ${brake.streak} presses on ${displayWhere(displayId)} left the screen`
    + ' exactly as it was, so this one was not sent (reason=effect-missing).',
    'Pressing the same place again would do the same nothing. What is there to press instead:',
  ]
  lines.push(...candidateLines(brake.candidates))
  lines.push('Read the screen with lw_ui first, then press one of those or a different name.')
  return lines.join('\n')
}

/**
 * 失败分支的分级恢复 (落实表 #37): 重读屏 → 重锚 → 放弃
 *
 * 只做两件事, 而且**一次都不重放原来那一下**: ① 再读一眼, 慢一拍的界面 (动画 / 转场 / 回包)
 * 在这一步就认了; ② 在这一屏上把目标重新锚一次, 把它现在的矩形与中心交回去 —— 下一次按落在
 * 那里, 而不是原地再按一次. 两步都没救回来才 `giveup`
 *
 * 每一步 stdout 一行 `LwTap: recover=`, 真机 logcat 认这一行; 整趟最多两次 (重读 / 重锚),
 * 没有第三次重试
 *
 * 回 `{ recover, text }`: `recover` 进账 (停判看的是"这一下到底变没变": effect=unchanged, 或恢复
 * 走到 giveup —— `recover=reread` 是慢一拍的成功, 不算没变), `text` 进回执.
 * 屏幕真的变了 (effect=changed) 就不恢复, 回空串
 *
 * **树读不回来 (`effect=unknown`) 也不恢复** (必修 3): 那既不是"变了"也不是"没变", 手上没有一份
 * 能比、能锚的快照 —— 硬走三步只会把"这一次核不了"记成"放弃" (自绘界面每一下都会算出 giveup,
 * 两下就把整场探索判停). 回 `recover:''`, 回执只说这次核不了, 与 #32 立的 `unknown ≠ unchanged` 一致
 */
async function tapEffectRecover({
  before, after, effect, wanted, displayId, holdMs = 0, point = null,
}) {
  if (effect === 'changed') return { recover: '', text: '' }
  if (effect === 'unknown') return { recover: '', text: '' }
  const at = before === null ? displayId : before.displayId
  const base = before ?? after
  // ① 重读屏: 界面可能只是慢了一拍, 再看一眼, 变了就算这一下成了
  await new Promise((resume) => setTimeout(resume, TAP_EFFECT_WAIT_MS + Math.max(0, Number(holdMs) || 0)))
  const seen = await tapEffectSnapshot(at)
  const late = base === null || seen === null ? 'unknown' : tapEffectOf(base, seen, wanted)
  console.log(`LwTap: recover=reread effect=${effect} then=${late}`
    + `${seen === null ? ' (the screen could not be read back)' : ''}`)
  if (late === 'changed') {
    return {
      recover: 'reread',
      text: 'recover=reread: a second look shows the screen did change - this press worked, just'
        + ' more slowly than the first read allowed for. Nothing was pressed a second time.',
    }
  }
  // ② 重锚: 在这一屏上把目标重新找出来, 交回它现在的中心 (只重锚, 不重放那一下)
  const anchor = tapAnchorNode(seen ?? after ?? base, wanted, point)
  console.log(`LwTap: recover=reanchor`
    + `${anchor === null ? ' anchor=none' : ` anchor=${anchor.centre.x},${anchor.centre.y}`}`)
  if (anchor !== null) {
    return {
      recover: 'reanchor',
      text: (seen === null
        ? 'recover=reanchor: the screen could not be read back after the press, and the last known'
          + ` position of ${JSON.stringify(anchor.label)} is`
        : `recover=reanchor: the screen did not change, and ${JSON.stringify(anchor.label)} is at`)
        + ` [${anchor.bounds.join(',')}], centre ${anchor.centre.x},${anchor.centre.y}. If it is`
        + ' still the thing you want, press that point (or a different name) - this tool did not'
        + ' press again by itself.',
    }
  }
  // ③ 放弃: 两条路都没了, 再说"再按一次"就是骗人
  console.log('LwTap: recover=giveup')
  return {
    recover: 'giveup',
    text: 'recover=giveup: the press changed nothing, a second look found nothing new, and'
      + ` ${wanted === '' ? 'the point that was pressed' : JSON.stringify(wanted)} is not on the`
      + ' screen any more. Stop pressing here: read the screen with lw_ui and pick another target.',
  }
}

/**
 * 按下之后那一次回读: 回 `effect` 那一段, 顺手记一条账
 *
 * `verify=off` 或**这一下根本没按出去** (同名多个 / 没有这个名字 / 屏在睡) 时回空串 —— 那几条路不
 * 占这一次读屏, 而"没按"本来就不需要核对
 *
 * 长按要等按住那一段走完再回读 (`holdMs`): 3 s 的长按在 300 ms 那一刻当然还没发生任何事, 拿那一帧
 * 去判就是一句假的 `unchanged`
 *
 * 没变 (或读不回来) 时接上 #37 的分级恢复, 恢复走到哪一档记进账的 `recover` 那一格
 *
 * **记账那一格与停判同一个数** (第三轮 backlog): `recover=reread` 是"慢一拍的成功", 账上必须记成
 * `changed` —— 点按层的 `tapEffectStreak` 与 `lw_explore` 的停判看的是同一个 `effect`, 两处漂开的
 * 样子就是 status 说该停而 lw_tap 还在发。回执仍按按下那一拍读到的 `effect` 说话 (`formatTapEffect`),
 * 只是账本不许把它记成"没变"
 */
async function tapEffectCheck({
  verify, before, pressed, wanted, displayId, sessionId, step, holdMs = 0, point = null,
}) {
  if (verify === 'off' || pressed !== true) return ''
  await new Promise((resume) => setTimeout(resume, TAP_EFFECT_WAIT_MS + Math.max(0, Number(holdMs) || 0)))
  const at = before === null ? displayId : before.displayId
  const after = await tapEffectSnapshot(at)
  const effect = tapEffectOf(before, after, wanted)
  const candidates = effect === 'unchanged' ? tapEffectCandidates(after ?? before, wanted) : []
  const recovery = await tapEffectRecover({ before, after, effect, wanted, displayId: at, holdMs, point })
  const counted = recovery.recover === 'reread' ? 'changed' : effect
  const entry = {
    step: Number(step) || 0,
    effect: counted,
    recover: recovery.recover,
    displayId: Number(after?.displayId ?? at) || 0,
    at: Date.now(),
    fingerprint: counted === 'unchanged' ? tapEffectFingerprint(after) : '',
    session: sessionId ?? null,
  }
  tapEffectLog.push(entry)
  if (tapEffectLog.length > TAP_EFFECT_KEPT) tapEffectLog.splice(0, tapEffectLog.length - TAP_EFFECT_KEPT)
  // 真机上这条是唯一能证明核对真的跑过、并且真的读出了三个候选的读数 (与 `lw_tap: candidates=` 同一档)
  console.log(`lw_tap: effect=${effect}`
    + `${effect === 'unchanged' ? ` candidates=${candidates.length}` : ''}`
    + `${recovery.recover === '' ? '' : ` recover=${recovery.recover}`}`
    + ` on displayId ${entry.displayId}`)
  const report = formatTapEffect(effect, before, after, candidates)
  const head = recovery.text === '' ? report : `${report}\n\n${recovery.text}`
  const screenNow = effect === 'unknown' ? '' : formatTapScreenNow(after?.raw)
  return screenNow === '' ? head : `${head}\n\n${screenNow}`
}

/** A report a model can read, with the structured answer kept underneath it */
function withJson(lines, result) {
  return [...lines, '', JSON.stringify(result, null, 2)].join('\n')
}

/* ------------------------------------------------------------------ on-device speech */

/**
 * dsh's voice input records in the page (getUserMedia + MediaRecorder) and hands the host a
 * canonical 16 kHz mono PCM16 WAV to transcribe. The official local provider wants
 * sherpa-onnx-node, and that package ships native addons for darwin / linux / win only - there is
 * no android-arm64 build to load - so this host registers a provider that hands the audio back to
 * the app: the APK links sherpa-onnx statically and answers the `speech` channel method.
 *
 * The model is not in the APK (SenseVoice int8 is around 240 MB) and is not in this repository:
 * it is downloaded into the app's private directory on demand. huggingface.co cannot be reached
 * from this phone, so the hf-mirror copy is tried first. Both files are checked against the sha256
 * the official voice-input bundle publishes, so a mirror cannot quietly hand over something else.
 */
const SPEECH_PROVIDER_ID = 'lw-native'

const SPEECH_LANGUAGES = ['auto', 'zh', 'en', 'yue', 'ja', 'ko']

const SPEECH_SOURCES = [
  'https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main',
  'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main',
]

const SPEECH_FILES = [
  {
    name: 'model.int8.onnx',
    bytes: 239233841,
    sha256: 'c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51',
  },
  {
    name: 'tokens.txt',
    bytes: 315894,
    sha256: 'f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc',
  },
]

/**
 * The silero voice-activity model the one-sentence window cuts segments with
 *
 * Same file and same sha256 as the one dsh's own `speech-to-text-sensevoice` package pins, so the
 * segmentation behaves the way that package's does. It is 1.8 MB - small enough that the app hashes
 * it on every start instead of trusting the download - and it is *not* part of the voice input
 * button's needs, so it is tracked separately from `present`: a phone that already downloaded the
 * 240 MB recogniser must not be told to download it again just because the VAD arrived later
 */
const SPEECH_VAD = {
  name: 'silero_vad.onnx',
  bytes: 1807522,
  sha256: 'a35ebf52fd3ce5f1469b2a36158dba761bc47b973ea3382b3186ca15b1f5af28',
}

/** Same repo layout as the recogniser: the hf-mirror copy first, huggingface.co as the fallback */
const SPEECH_VAD_SOURCES = [
  'https://hf-mirror.com/csukuangfj/vad/resolve/main',
  'https://huggingface.co/csukuangfj/vad/resolve/main',
]

/**
 * The second engine: Zhipu's GLM-ASR-Nano-2512 (1.5 B params, MIT)
 *
 * It is a different animal from SenseVoice: an audio encoder plus a small Llama decoder, run by
 * llama.cpp inside the APK (the app spawns libglmasr.so and keeps it resident). It is markedly
 * better on Mandarin, dialects and quiet speech - and markedly slower: every utterance costs
 * seconds, not fractions of a second.
 *
 * The weights are the community GGUF conversion of the official release. The main model has no
 * quantised audio encoder to go with it - upstream only published BF16 and Q8_0 for the mmproj -
 * so Q8_0 is the one that travels, and Q4_K is the main model because that is the balanced one.
 *
 * Weights come from the hf-mirror copy first for the same reason as SenseVoice: the phone cannot
 * reach huggingface.co. Both files are checked against the sha256 the mirror publishes.
 */
const SPEECH_ENGINE_SHERPA = 'sherpa'
const SPEECH_ENGINE_GLM = 'glm'

/**
 * 第三档: DeepSeek 官方语音输入 (2026-11-15, 2.8.1 #6)
 *
 * 这一档**不在手机上跑模型**: 一段 wav 交给应用 → 回环 `/lw-asr` → 宿主带令牌打官方 `POST
 * /v1/tools/asr`。所以它不需要那 240 MB, 也不需要唤醒词之外的任何本地件 —— 只要账号登录着。
 *
 * 引导里选了「使用 DeepSeek 语音输入」的机器 (#4 落的 `lw/voice-source.json`), 页面那颗麦克风与
 * 常驻链都走这一档
 */
const SPEECH_ENGINE_DEEPSEEK = 'deepseek'

/**
 * Which engine everything that does not name one uses, the page's own voice input button included
 *
 * SenseVoice, the same one the ball and the wake-word chain use (2026-10-09 主人定的口径: 输入框与
 * 球用同一套模型, 于是这台设备只需要下 240 MB, 而不是再拉 1.6 GB). GLM-ASR-Nano 仍在, 但**只有
 * 点名 `engine=glm` 才会走到它**: 它不再是谁的缺省, 也没有一条路会替人把它下下来
 */
const SPEECH_ENGINE_DEFAULT = SPEECH_ENGINE_SHERPA

const SPEECH_GLM_SOURCES = [
  'https://hf-mirror.com/concedo/GLM-ASR-Nano-2512-GGUF/resolve/main',
  'https://huggingface.co/concedo/GLM-ASR-Nano-2512-GGUF/resolve/main',
]

const SPEECH_GLM_FILES = [
  {
    name: 'model-q4k.gguf',
    remote: 'GLM-ASR-Nano-1.6B-2512-Q4_K.gguf',
    bytes: 980472032,
    sha256: '5d2fc1b22f90286b0d7141c821d9eac4e294cd6d6cc480d2d9bd7427c9c718af',
  },
  {
    name: 'mmproj-q8.gguf',
    remote: 'mmproj-GLM-ASR-Nano-2512-Q8_0.gguf',
    bytes: 720211744,
    sha256: '764227793db868b41b2e8dbe04ab2633cc503e1020466928ef95c60fd7fbb0d4',
  },
]

/**
 * How far the model is, in the shape the page's voice input reads it
 *
 * **字段名按 dsh 的 `SpeechPreparationState` 来**: `downloading` 那一档认 `resource` /
 * `completedBytes` / `totalBytes`, `failed` 认 `message` (外加可选的 `download` 诊断), `checking` /
 * `loading` / `waking` 认 `startedAt` —— 写错名字不会有任何报错, 界面只会把进度显示成 NaN、把失败
 * 原因吞掉 (2026-10-09 真机上就是这样: 那张卡写着"准备失败", 后面什么都没有)
 */
const speechState = { phase: 'checking', startedAt: Date.now() }
const speechListeners = new Set()

/** 每次宣布先把上一档的字段清掉: 留着会让界面读到"这一档不该有的"东西 (残留的 message / 进度) */
const SPEECH_STATE_FIELDS = [
  'message', 'download', 'resource', 'completedBytes', 'totalBytes', 'startedAt',
]

function speechAnnounce(phase, detail, extra = {}) {
  for (const key of SPEECH_STATE_FIELDS) delete speechState[key]
  speechState.phase = phase
  if (phase === 'failed') {
    speechState.message = String(detail ?? 'the preparation failed')
    if (extra.download) speechState.download = extra.download
  }
  if (phase === 'checking' || phase === 'loading' || phase === 'waking') {
    speechState.startedAt = Date.now()
  }
  if (phase === 'downloading') {
    speechState.resource = String(extra.resource ?? '')
    speechState.completedBytes = Number(extra.completed ?? 0)
    if (extra.total !== undefined) speechState.totalBytes = Number(extra.total)
  }
  for (const listener of speechListeners) {
    try {
      listener()
    } catch {
      // one observer throwing must not stop the others
    }
  }
}

async function speechSize(path) {
  try {
    return (await stat(path)).size
  } catch {
    return -1
  }
}

/** What the engine and the model say right now, without downloading anything */
async function speechInspect() {
  const info = await call('speech', { op: 'status' })
  const sizes = await Promise.all(
    SPEECH_FILES.map((file) => speechSize(join(info.directory, file.name))),
  )
  const present = SPEECH_FILES.every((file, index) => sizes[index] === file.bytes)
  const vad = await speechSize(info.vadPath) === SPEECH_VAD.bytes
  const glmDirectory = info.glm?.directory
  const glmSizes = glmDirectory
    ? await Promise.all(SPEECH_GLM_FILES.map((file) => speechSize(join(glmDirectory, file.name))))
    : []
  // A size match is not a hash check; the download path is what checks sha256, this only answers
  // "is it worth asking the engine to load that file"
  // 名字别叫 glm: 那个字段是 app 报回来的状态对象 (目录 / 字节数 / 有没有常驻), 这一个才是
  // "两个文件的大小都对得上" 那件事 —— 混用一个名字会让 provider 那一路拿到 undefined
  const glmPresent = Boolean(glmDirectory)
    && SPEECH_GLM_FILES.every((file, index) => glmSizes[index] === file.bytes)
  // 这张卡说的就是这个 provider 能不能用, 而它用的那一档是 SenseVoice (2026-10-09 统一之后):
  // GLM 在不在盘上不再是判据 —— 它只是 `engine=glm` 那条路自己的事
  speechAnnounce(present && vad ? 'ready' : 'unprepared')
  return { ...info, present, vad, glmPresent }
}

/** Which engine an `engine` argument (or the default) names, anything unknown falls back */
function speechEngineOf(value) {
  const asked = String(value ?? '').trim().toLowerCase()
  if (asked === SPEECH_ENGINE_GLM) return SPEECH_ENGINE_GLM
  if (asked === SPEECH_ENGINE_SHERPA) return SPEECH_ENGINE_SHERPA
  if (asked === SPEECH_ENGINE_DEEPSEEK) return SPEECH_ENGINE_DEEPSEEK
  return null
}

/** Fetch the GLM-ASR-Nano weights (about 1.6 GB) into the app's private directory */
async function speechPrepareGlm() {
  const info = await speechInspect()
  const directory = info.glm?.directory
  if (!directory) throw new Error('the app did not name a directory for the GLM-ASR model')
  await mkdir(directory, { recursive: true })
  for (const file of SPEECH_GLM_FILES) {
    const target = join(directory, file.name)
    if (await speechSize(target) === file.bytes) continue
    await speechDownload(file, target, SPEECH_GLM_SOURCES)
  }
  speechAnnounce('ready', 'GLM-ASR-Nano (Q4_K) is on disk')
  return { ...info, glmPresent: true }
}

/** Fetch the model once, from whichever mirror answers */
async function speechPrepare(engine = SPEECH_ENGINE_DEFAULT) {
  if (engine === SPEECH_ENGINE_GLM) return await speechPrepareGlm()
  const info = await speechInspect()
  await mkdir(info.directory, { recursive: true })
  if (!info.present) {
    for (const file of SPEECH_FILES) {
      const target = join(info.directory, file.name)
      if (await speechSize(target) === file.bytes) continue
      await speechDownload(file, target)
    }
  }
  if (!info.vad) {
    await mkdir(dirname(info.vadPath), { recursive: true })
    await speechDownload(SPEECH_VAD, info.vadPath, SPEECH_VAD_SOURCES)
  }
  speechAnnounce('ready', `sherpa-onnx ${info.sherpa}`)
  return { ...info, present: true, vad: true }
}

/**
 * 把一次下载失败翻成界面认的那种诊断 (`SpeechDownloadFailure`)
 *
 * 界面按 `reason` 取本地化的那一对文案与建议 (`download.timeout` 与 `downloadAdvice.timeout`), 而
 * "未知" 与 "超时" 在最需要人动手的时候给的处置完全不同 —— 所以这里按错误码认一遍, 认不出来才回
 * unknown。`resource` / `source` / `status` / `code` 都是给人看的, 里面不放任何凭据
 */
function speechFailureOf(file, source, error) {
  const code = error?.cause?.code ?? error?.code
  const message = String(error?.message ?? error)
  let reason = 'unknown'
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') reason = 'dns'
  else if (code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT' || error?.name === 'TimeoutError') {
    reason = 'timeout'
  } else if (code === 'ENOSPC' || code === 'EACCES' || code === 'EROFS' || code === 'EPERM') {
    reason = 'storage'
  } else if (code === 'ECONNRESET' || code === 'ECONNREFUSED' || code === 'EPIPE') reason = 'network'
  else if (code === 'ENETUNREACH' || code === 'EHOSTUNREACH') reason = 'network'
  else if (typeof error?.status === 'number') reason = 'http'
  else if (message.includes('sha256')) reason = 'integrity'
  else if (/certificate|self.signed|unable to verify/i.test(message)) reason = 'certificate'
  const failure = { resource: file.remote ?? file.name, source, reason }
  if (typeof error?.status === 'number') failure.status = error.status
  if (typeof code === 'string' && code.length > 0) failure.code = code
  return failure
}

async function speechDownload(file, target, sources = SPEECH_SOURCES) {
  const remote = file.remote ?? file.name
  let failure = null
  let failedSource = ''
  for (const base of sources) {
    const partial = `${target}.part`
    try {
      speechAnnounce('downloading', null, { resource: remote, completed: 0, total: file.bytes })
      const response = await fetch(`${base}/${remote}`)
      if (!response.ok) {
        const refused = new Error(`HTTP ${response.status}`)
        refused.status = response.status
        throw refused
      }
      const digest = createHash('sha256')
      let received = 0
      const meter = new Transform({
        transform(chunk, _encoding, callback) {
          digest.update(chunk)
          received += chunk.length
          speechState.completedBytes = received
          speechState.totalBytes = file.bytes
          callback(null, chunk)
        },
      })
      await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(partial))
      const actual = digest.digest('hex')
      if (actual !== file.sha256) throw new Error(`sha256 ${actual} is not ${file.sha256}`)
      await rename(partial, target)
      return
    } catch (error) {
      failure = error
      failedSource = new URL(base).origin
      await rm(partial, { force: true })
    }
  }
  speechAnnounce('failed', `${remote}: ${failure?.message ?? failure}`, {
    download: speechFailureOf(file, failedSource, failure),
  })
  throw new Error(`could not download ${file.name}: ${failure?.message ?? failure}`)
}

/**
 * One recording through the app's own engine
 *
 * A missing model is an error naming the prepare call, not a surprise multi-hundred-MB download
 */
async function speechTranscribe(wav, language, engine = SPEECH_ENGINE_DEFAULT) {
  const info = await speechInspect()
  if (engine === SPEECH_ENGINE_GLM && !info.glmPresent) {
    throw new Error(
      'the GLM-ASR model is not downloaded yet: run lw_speech op=prepare engine=glm once'
      + ' (about 1.6 GB), or ask for engine=sherpa to use the small one',
    )
  }
  // **deepseek 那一档不看盘上有什么** (2026-11-15, 2.8.1 #6): 它跑在云端, 缺的只是登录
  if (engine === SPEECH_ENGINE_DEEPSEEK) {
    return await call('speech', { op: 'transcribe', wav, language: language ?? 'auto', engine })
  }
  if (engine === SPEECH_ENGINE_SHERPA && !info.present) {
    throw new Error(
      'the SenseVoice model is not downloaded yet: run lw_speech op=prepare engine=sherpa once',
    )
  }
  return await call('speech', { op: 'transcribe', wav, language: language ?? 'auto', engine })
}

/**
 * 留住刚认完的那一段录音与它的结果 (最近 [SPEECH_KEEP] 段)
 *
 * 为什么留: 2026-10-07 主人报"输入框上麦克风识别时会出现乱码", 而真正的现场 —— 那一段 16 kHz
 * 单声道 WAV —— 原来在 `finally` 里被删掉了, 于是事后只剩"我见过一串怪字"。留最近几段之后,
 * 下一次出乱码可以拿同一段音频喂回模型 (`lw_speech op=transcribe wav=…`) 对账: 是模型听错了,
 * 还是别的地方把它写坏了
 *
 * 分寸: 只留 [SPEECH_KEEP] 段 (每段几百 KB 量级), 结果写成一行 JSON 的日志也只留 [SPEECH_LOG_KEEP]
 * 行; 目录在 `files/speech-models/recordings/` (应用私有, 与模型同一个父目录), 清理时按文件名排序
 * 丢最旧的 —— 这几件事失败**只写日志**, 不该让一次转写白跑
 */
const SPEECH_KEEP = 5
const SPEECH_LOG_KEEP = 200

async function speechKeep(directory, wav, answer, engine) {
  const home = dirname(directory)
  const recordings = join(home, 'recordings')
  const log = join(home, 'transcripts.log')
  try {
    await mkdir(recordings, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const kept = join(recordings, `recording-${stamp}.wav`)
    await rename(wav, kept)
    const line = JSON.stringify({
      at: new Date().toISOString(),
      engine,
      wav: kept,
      // 应用那侧回的是两份: `text` 是过了清洁口的 (真正插进输入框的那一份), `raw` 是引擎原话 ——
      // 两个不一样时, 那就是"乱码被修回来 / 被丢掉"的那一次
      text: answer?.text ?? null,
      raw: answer?.raw ?? null,
      ...(answer?.error === undefined ? {} : { error: String(answer.error) }),
    })
    await appendFile(log, `${line}\n`)
    const files = (await readdir(recordings)).filter((name) => name.endsWith('.wav')).sort()
    for (const name of files.slice(0, Math.max(0, files.length - SPEECH_KEEP))) {
      await rm(join(recordings, name), { force: true })
    }
    const lines = (await readFile(log, 'utf8')).split('\n').filter((item) => item !== '')
    if (lines.length > SPEECH_LOG_KEEP) {
      await writeFile(log, `${lines.slice(-SPEECH_LOG_KEEP).join('\n')}\n`)
    }
  } catch (error) {
    // 现场失败不该把这一次转写也带坏: 那一段录音本来就是要删的
    await rm(wav, { force: true }).catch(() => {})
    console.warn(`luwi-channel: keeping the recording failed: ${error?.message ?? error}`)
  }
}

/* ── 唤醒词 ─────────────────────────────────────────────────────────────────
 * 引擎在 app 那一侧 (同一个 sherpa-onnx, 换成了 KeywordSpotter), 这一侧只做两件事: 把模型取到
 * 手机上、把词表写成 sherpa-onnx 认的那一行。
 *
 * 词表为什么不能写中文原文: keywords 文件每一行是**模型的 token 序列**加 `@显示名`, 而
 * EncodeKeywords 只认模型 tokens.txt 里的符号 —— 中文原文一个都不在表里, 它不报错, 只是把那
 * 一行静默丢掉, 结果是"照做了但永远不触发"。所以这里把拼音拆成声母 + 带调韵母, 逐个对一遍
 * 符号表, 对不上就当面报错
 */

/**
 * 模型从我们自己那个 Release 取, 不从上游取
 *
 * 上游那两处 (ModelScope 与 sherpa-onnx 的 Release) 同名文件是**另外几次构建** —— 字节数略差
 * 几百个, sha256 自然不同 (2026-10-05 逐文件比过)。既然这台手机上跑通的就是我们自己这一套, 那
 * 清单、下载与运行时就对同一份文件说话, 不留下"文件表说的不是盘上那份"这种说不清的状态
 */
const WAKEWORD_RELEASE =
  'https://github.com/Luwi-developers/Luwi/releases/download/models-kws-2024-01-01'

/**
 * 镜像优先: 这台设备上 github.com 直连只回 302, 真正的字节在 objects.githubusercontent.com 那
 * 一跳上, 出不去. gh-proxy.com 实测 200 且逐字节对得上; ghfast.top 的 DNS 已失效, 只留作退路
 */
const WAKEWORD_SOURCES = [
  `https://gh-proxy.com/${WAKEWORD_RELEASE}`,
  `https://ghfast.top/${WAKEWORD_RELEASE}`,
  WAKEWORD_RELEASE,
]

/**
 * 只留 int8 那一套 (4 个文件, 约 5.3 MB, 适合手机 CPU)
 *
 * 字节数与 sha256 都是 GitHub Release 自己算的那份 (`assets[].digest`), 与本地文件逐个核过。
 * 没量化那一套 (encoder 12 MB) 刻意不在表里: 两套并存时 [wakeWordModelOf] 按 `.int8.` 优先取,
 * 取到哪一套就变成"谁先下的算谁的", 所以 [wakeWordPrune] 会把不属于这张表的 .onnx 删掉
 */
const WAKEWORD_FILES = [
  {
    name: 'encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx',
    bytes: 4777666,
    sha256: 'dd784973fc9d2fabb3b800d6dcd20fc3b0ca84f8e2415afe54b032878e447f4d',
  },
  {
    name: 'decoder-epoch-12-avg-2-chunk-16-left-64.onnx',
    bytes: 675349,
    sha256: 'fb581d6734511676e246e0dff2fea01b31b0913176cb3ca64576dbab0a177774',
  },
  {
    name: 'joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx',
    bytes: 65242,
    sha256: 'f79760052b87239e325f0567c752ad3130b30d92effb847d4307743c20c59a24',
  },
  {
    name: 'tokens.txt',
    bytes: 1627,
    sha256: '72316508d9119696145abc6f1f8cdc46287535c34e5ce7e595f845cb1499cf2e',
  },
]

/**
 * 缺省那一张词表; 改词表就是改这一组 (见 op=keywords)
 *
 * 应用那一侧 (`WakeWordWords.DEFAULT_WORDS`) 的缺省与这里必须**同字** —— 两边都会写 keywords.txt, 而
 * 只认内容不认谁写的。`tools/check-wake-words.mjs` 逐行比对两份实现, 所以谁单独改了都会被抓住
 *
 * **2026-10-06 主人定的是「肥鱼肥鱼」**: 六音节那一版「大肥鱼大肥鱼」作废, 而这一版不是一条, 是
 * 本体加三条容错读音 —— 声母 f / h (肥 -> huí) 与韵母 ü / i (鱼 -> yí) 两处口音各一条, 再加两个
 * 都改的那一条。四条同名, 设置页与通知去重之后仍然只念一个「肥鱼肥鱼」
 */
const WAKEWORD_DEFAULT_WORDS = [
  '肥鱼肥鱼=fei2 yu2 fei2 yu2',
  '肥鱼肥鱼=hui2 yu2 hui2 yu2',
  '肥鱼肥鱼=fei2 yi2 fei2 yi2',
  '肥鱼肥鱼=hui2 yi2 hui2 yi2',
]

/** 模型的符号表: `tokens.txt` 每行第一个字段 */

/** 声母: 长在前, 免得 zh 被拆成 z + h */
const PINYIN_INITIALS = [
  'zh', 'ch', 'sh', 'b', 'p', 'm', 'f', 'd', 't', 'n', 'l',
  'g', 'k', 'h', 'j', 'q', 'x', 'r', 'z', 'c', 's', 'y', 'w',
]

/** 声调往哪个元音上标 */
const TONE_MARKS = {
  a: 'āáǎà',
  o: 'ōóǒò',
  e: 'ēéěè',
  i: 'īíǐì',
  u: 'ūúǔù',
  'ü': 'ǖǘǚǜ',
}

/** su4 -> sù; 已经带调号的 (sù) 原样回来; 轻声 (第 5 声) 不带调号 */
function markedSyllable(raw) {
  let syllable = raw.trim().toLowerCase().replace(/u:/g, 'ü').replace(/v/g, 'ü')
  const tone = syllable.match(/([1-5])$/)
  if (!tone) return syllable
  syllable = syllable.slice(0, -1)
  if (tone[1] === '5') return syllable
  const at = toneIndex(syllable)
  const marks = at >= 0 ? TONE_MARKS[syllable[at]] : null
  if (!marks) return syllable
  return syllable.slice(0, at) + marks[Number(tone[1]) - 1] + syllable.slice(at + 1)
}

/** 一个音节里调号落在哪个字符上: a / o / e 优先, iu 落在 u, ui 落在 i, 其余落在最后一个元音 */
function toneIndex(syllable) {
  for (const vowel of ['a', 'o', 'e']) {
    const at = syllable.indexOf(vowel)
    if (at >= 0) return at
  }
  if (syllable.endsWith('iu') || syllable.endsWith('ui')) return syllable.length - 1
  for (let at = syllable.length - 1; at >= 0; at -= 1) {
    if ('iuü'.includes(syllable[at])) return at
  }
  return -1
}

/** 模型认得的那张符号表: tokens.txt 每行第一个字段 */
async function wakeWordSymbols(directory) {
  const text = await readFile(join(directory, 'tokens.txt'), 'utf8')
  const symbols = new Set()
  for (const line of text.split('\n')) {
    const token = line.split(' ')[0].trim()
    if (token) symbols.add(token)
  }
  return symbols
}

/** 一个词 + 它的拼音 -> sherpa-onnx 要的那一行; 有符号表里没有的 token 就直接报错 */
function wakeWordLine(word, pinyin, symbols) {
  const tokens = []
  for (const raw of String(pinyin).trim().split(/\s+/)) {
    const syllable = markedSyllable(raw)
    if (!syllable) throw new Error(`"${pinyin}" has an empty syllable`)
    const initial = PINYIN_INITIALS.find(
      (one) => syllable.startsWith(one) && syllable.length > one.length,
    )
    const parts = initial ? [initial, syllable.slice(initial.length)] : [syllable]
    for (const token of parts) {
      if (!symbols.has(token)) {
        throw new Error(
          `the model's tokens.txt has no "${token}" (from ${raw} of "${word}"), so sherpa-onnx`
          + ' would drop the whole line without saying so',
        )
      }
    }
    tokens.push(...parts)
  }
  return `${tokens.join(' ')} @${word}`
}

/** `肥鱼肥鱼=fei2 yu2 fei2 yu2` -> 一行; 没写等号就当成拼音与词同名的一对, 报错让人补上 (见 slice 那一头) */
async function wakeWordLinesFor(args, directory) {
  const raw = args?.lines?.length ? args.lines : null
  if (raw) return raw.map((line) => String(line).trim()).filter(Boolean)
  const pairs = args?.words?.length ? args.words : null
  if (!pairs) throw new Error('op=keywords names the words: words=["肥鱼肥鱼=fei2 yu2 fei2 yu2", ...]')
  const folder = directory ?? (await call('wakeword', { op: 'status' })).directory
  const symbols = await wakeWordSymbols(folder)
  return pairs.map((pair) => {
    const at = String(pair).indexOf('=')
    if (at <= 0) throw new Error(`"${pair}" has to be 词=拼音, for example 肥鱼肥鱼=fei2 yu2 fei2 yu2`)
    return wakeWordLine(String(pair).slice(0, at).trim(), String(pair).slice(at + 1), symbols)
  })
}

/** 现在什么样: 引擎报的 + 磁盘上那几个文件的大小对不对 */
async function wakeWordInspect() {
  const info = await call('wakeword', { op: 'status' })
  const sizes = await Promise.all(
    WAKEWORD_FILES.map((file) => speechSize(join(info.directory, file.name))),
  )
  const present = WAKEWORD_FILES.every((file, index) => sizes[index] === file.bytes)
  return { ...info, present }
}

/** 取一次模型, 顺便把缺省词表写上; 已经有了的就不动它 */
async function wakeWordPrepare(words) {
  const before = await wakeWordInspect()
  await mkdir(before.directory, { recursive: true })
  const fetched = []
  for (const file of WAKEWORD_FILES) {
    const target = join(before.directory, file.name)
    if (await speechSize(target) === file.bytes) continue
    await wakeWordDownload(file, target)
    fetched.push(file.name)
  }
  // 装完只留这一套: 见 WAKEWORD_FILES 上面那段, 两套并存时取哪一套不由这里说了算
  const pruned = await wakeWordPrune(before.directory)
  if (words?.length) {
    const lines = await wakeWordLinesFor({ words }, before.directory)
    await call('wakeword', { op: 'keywords', lines })
  } else if (!before.keywords) {
    const lines = await wakeWordLinesFor({ words: WAKEWORD_DEFAULT_WORDS }, before.directory)
    await call('wakeword', { op: 'keywords', lines })
  }
  return { ...(await wakeWordInspect()), fetched, pruned }
}

/**
 * 把不属于 [WAKEWORD_FILES] 的 .onnx 删掉, 回删掉的那些文件名
 *
 * tokens.txt 与词表留着不动 (词表是用户写的), 别的文件也不碰 —— 只清"同一件事的另一份构建"
 */
async function wakeWordPrune(directory) {
  const keep = new Set(WAKEWORD_FILES.map((file) => file.name))
  let entries = []
  try {
    entries = await readdir(directory)
  } catch {
    return []
  }
  const removed = []
  for (const entry of entries) {
    if (!entry.endsWith('.onnx') || keep.has(entry)) continue
    await rm(join(directory, entry), { force: true })
    removed.push(entry)
  }
  return removed
}

/**
 * 与 speech 那一套同一个写法: 换镜像、对 sha256、失败不留半条文件
 *
 * 每一跳失败都把**是谁失败、为什么**记下来, 最后一跳也失败时把这几句一起报出去 —— 只回"下载失败"
 * 会让"镜像没缓存"与"网络真不通"看起来一样
 */
async function wakeWordDownload(file, target) {
  const attempts = []
  for (const base of WAKEWORD_SOURCES) {
    const partial = `${target}.part`
    try {
      const response = await fetch(`${base}/${file.name}`)
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const digest = createHash('sha256')
      const meter = new Transform({
        transform(chunk, _encoding, callback) {
          digest.update(chunk)
          callback(null, chunk)
        },
      })
      await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(partial))
      const actual = digest.digest('hex')
      if (actual !== file.sha256) throw new Error(`sha256 ${actual} is not ${file.sha256}`)
      await rename(partial, target)
      return
    } catch (error) {
      attempts.push(`${new URL(base).host}: ${error?.message ?? error}`)
      await rm(partial, { force: true })
    }
  }
  throw new Error(`could not download ${file.name} (${attempts.join('; ')})`)
}

/* ------------------------------------------------------------------ reading aloud */

/**
 * What of a reply is worth saying out loud
 *
 * A reply is markdown written for the eye. Read aloud, the parts that only make sense on a screen
 * turn into noise: "```" and "|" and "](https://...)" are not words. So this strips exactly those
 * and returns whatever prose is left, and the answer says so when nothing is left - a reply that is
 * all code reads as an empty line, and "nothing worth reading" is a truer thing to say than silence
 *
 * The rules live here and only here (a decision D15 pinned): fenced code goes, inline code keeps its
 * contents, images go, links keep their text, bare URLs go, table rows go, heading/list/quote
 * markers go, emphasis markers go, rules go, then whitespace collapses
 */
function readAloudText(markdown) {
  let text = String(markdown ?? '')
  text = text.replace(/```[\s\S]*?```/g, ' ')
  text = text.replace(/`([^`]*)`/g, '$1')
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  text = text.replace(/https?:\/\/\S+/g, ' ')
  text = text.replace(/^[^\n]*\|[^\n]*$/gm, '')
  text = text.replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
  text = text.replace(/(\*\*|__)([\s\S]*?)\1/g, '$2')
  text = text.replace(/(?<![A-Za-z0-9])(\*|_)(?=\S)([^*_\n]*?)(?<=\S)\1(?![A-Za-z0-9])/g, '$2')
  text = text.replace(/^\s*([-*_]\s*){3,}$/gm, ' ')
  text = text.replace(/^[ \t]+$/gm, '')
  return text.replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').replace(/^ | $/gm, '').trim()
}

/* ── 朗读稿 (2026-11-10, 方案 `docs/Luwi-朗读与显示分离-方案-2026-11-09.md` §4.3) ──
 *
 * 三级, 由便宜到贵:
 *  ① **原样**: 已经是纯口语 (短句、无符号) → 直接用, 零处理
 *  ② **规则洗** (默认, 宿主侧, 不花 token): [readAloudText] 之上再补三步
 *  ③ **显式 `voice`** (模型出手): 念数字、念链接、把列表换成口语、改称呼; 只在第 ② 级读起来会怪时才用
 *
 * 这一条只管 ①②③ 的**格式**: 给了 `voice` 就拿它当稿子 (不再替模型改词), 洗法与 ② 同一套
 */

/** 一段最多几句 (方案 §4.3 第 2 级第 4 步: 超过就分段合成) */
const READ_ALOUD_SENTENCES_PER_SEGMENT = 6

/** `voice` 的字数上限 (方案 §9 第 3 条: 念长了没人听) */
const READ_ALOUD_VOICE_MAX = 200

/** 一眼就知道"要不要洗": 有这些符号或文件名就不是纯口语 */
const READ_ALOUD_DIRTY = /[`*_#>|\[\]()（）]|https?:\/\/|\.[A-Za-z0-9]{1,5}\b/u

/**
 * 那一段稿子念什么 (纯函数)
 *
 * @param {string} text 屏上那一句 (原来的行为: 念的就是它)
 * @param {string} voice 模型显式给的念法 (可空)
 * @returns {string} 要念的稿子; 空串 = 不念
 */
function readAloudScript(text, voice) {
  const asked = String(voice ?? '').trim().slice(0, READ_ALOUD_VOICE_MAX)
  const source = asked !== '' ? asked : String(text ?? '')
  if (source.trim() === '') return ''
  // ① 已经是纯口语: 一个字节都不动 (零处理那一条)
  if (!READ_ALOUD_DIRTY.test(source)) return source.trim()
  // ② 第 1 步: Markdown 残留 (与回执那条同一份规则, 不另写一套)
  let said = readAloudText(source)
  // ② 第 2 步: 括号补充整段丢 —— 「(点开设置, 看到亮度条)」是给眼睛的.
  //    整段换成空串而不是空格: 中文句子里"你好(笑)呀"念成"你好 呀"会多出一拍
  said = said.replace(/（[^）]*）/gu, '').replace(/\([^)]*\)/gu, '')
  // ② 第 3 步: 文件条目念成"一份文档"/"一张图", 不念文件名与扩展名
  said = said.replace(/[^\s，。！？、；：""''）]+\.(?:png|jpe?g|webp|gif)\b/giu, '一张图')
  said = said.replace(/[^\s，。！？、；：""''）]+\.(?:pdf|docx?|xlsx?|pptx?|txt|md|json|csv|log|zip)\b/giu, '一份文档')
  return said.replace(/\s+/gu, ' ').trim()
}

/**
 * 一段稿子切成几段 (纯函数): 按句末标点断句, 一段最多 6 句
 *
 * 为什么要切: 合成是联网的, 一段越长等得越久; 先念第一段, 后面几段在队列里排着 (§4.7)
 */
function readAloudSegments(script) {
  const text = String(script ?? '').trim()
  if (text === '') return []
  const sentences = text.match(/[^。！？!?…\n]+[。！？!?…]*/gu) ?? [text]
  const segments = []
  let current = []
  for (const one of sentences) {
    const piece = one.trim()
    if (piece === '') continue
    current.push(piece)
    if (current.length >= READ_ALOUD_SENTENCES_PER_SEGMENT) {
      segments.push(current.join(''))
      current = []
    }
  }
  if (current.length > 0) segments.push(current.join(''))
  return segments.filter((one) => one.trim() !== '')
}

/* ── 对话层: 她说的话落在 `$DSH_HOME/lw/out/<sessionId>.jsonl` (2026-11-08) ──
 *
 * 口径 (方案 §3.2–3.3, 主人 2026-11-08): **发球 = 发对话层** —— `lw_say` 一次调用同时落两处,
 * **一份数据两个渲染器**:
 *
 * ```
 * $DSH_HOME/lw/out/<sessionId>.jsonl     宿主单写者, 一行一条
 *   ├─ 门户 (presets/luwi-portal)        ui/PortalBridge.kt 的 portalOut() 读增量
 *   └─ 浮球 (OverlayService)             tool/OutFile.kt 读同一份 (唯一解析器)
 * ```
 *
 * 三条纪律写在这里, 因为它们都是"一处写坏, 两边一起错":
 *
 * 1. `seq` 起来时先 tail 一遍取 max 再往后数 —— 进程重启后从 1 重来, 门户的水位就永远等不到新行,
 *    一句话都显示不出来, 还得靠删文件才能恢复
 * 2. `at = max(now, 上一条 at + 1)` —— 门户拿它跟 dsh 快照的墙上时钟拼一条时间轴, 校时/手动改时间
 *    会让墙上时钟倒退, 而这一份必须天生单调
 * 3. `gapMs` 由**本机 `sim.json` 的 `send` 段**抽一次算出来 (算式与 `BallOutbox.gapFor` 逐行相同),
 *    门户与球都照那一份放 —— 同一句话不许有两种速度
 */

/** 文件名里只允许这些字符, 与应用那侧 `tool/OutFile.kt` 的 `safeId()` 逐字相同 (谁都不许单边改) */
const LW_OUT_BAD_CHARS = /[^0-9A-Za-z._-]/g

/**
 * 一场会话的 out 文件名 (不带 `.jsonl`)
 *
 * 会话 id 是 dsh 给的 (`20261108-ab12cd` 这种), 但**不能当路径用**: 门户与球都要按同一个规则算出
 * 同一个文件名, 所以只做"换成下划线"这一种映射, 两边各写一份、判据比对
 */
function lwOutId(sessionId) {
  const raw = String(sessionId ?? '').trim()
  return raw === '' ? '' : raw.replace(LW_OUT_BAD_CHARS, '_').slice(0, 96)
}

/** 那个目录: `$DSH_HOME/lw/out` (图在它底下的 `assets/`; 没有 DSH_HOME 时 null) */
function lwOutDir() {
  const home = process.env.DSH_HOME
  return home ? join(home, 'lw', 'out') : null
}

/** 一场一张文件; id 空 / 没有 DSH_HOME 时 null */
function lwOutPath(sessionId) {
  const id = lwOutId(sessionId)
  const dir = lwOutDir()
  return dir === null || id === '' ? null : join(dir, `${id}.jsonl`)
}

/**
 * `sim.json` 的 `send` 段缺省值, 与 `SimSetting.Default` 同一组数 (判据 `check-lw-out.mjs` 钉住)
 *
 * 那一页是主人的设置 (设置 → 活动 → 更多设置), 门户与球都照它放; 写死一份在宿主只是为了"文件还没
 * 写出来 / 键缺了"时仍然有同一套手感
 */
const LW_SEND_DEFAULTS = Object.freeze({
  burstEnabled: true,
  burstMaxMessages: 6,
  gapMinMs: 1000,
  gapMaxMs: 3000,
  perCharMs: 20,
  longGapProbability: 0.2,
  longGapMinMs: 5000,
  longGapMaxMs: 10000,
})

/**
 * 读一次「更多设置」的 `send` 段 (逐键兜底, 越界夹进范围)
 *
 * 与 `SimSetting.planFrom` 同一套读法: 缺键取缺省、坏值取缺省、数值夹进范围。一次 turn 里最多调
 * 几回, 文件只有几百字节, 所以不缓存 —— 缓存会让"刚在设置页调完条间停顿"在下一次调用里失效
 */
async function readLwSend() {
  const home = process.env.DSH_HOME
  const sim = home ? ((await readRouterJson(join(home, 'lw', 'sim.json'))) ?? {}) : {}
  const raw = sim?.send !== null && typeof sim?.send === 'object' ? sim.send : {}
  const num = (value, fallback, low, high) => {
    const number = Number(value)
    if (!Number.isFinite(number)) return fallback
    return Math.min(high, Math.max(low, number))
  }
  return {
    burstEnabled: raw.burstEnabled === undefined ? LW_SEND_DEFAULTS.burstEnabled : raw.burstEnabled !== false,
    burstMaxMessages: Math.round(num(raw.burstMaxMessages, LW_SEND_DEFAULTS.burstMaxMessages, 1, 6)),
    gapMinMs: Math.round(num(raw.gapMinMs, LW_SEND_DEFAULTS.gapMinMs, 200, 60_000)),
    gapMaxMs: Math.round(num(raw.gapMaxMs, LW_SEND_DEFAULTS.gapMaxMs, 200, 60_000)),
    perCharMs: Math.round(num(raw.perCharMs, LW_SEND_DEFAULTS.perCharMs, 0, 500)),
    longGapProbability: num(raw.longGapProbability, LW_SEND_DEFAULTS.longGapProbability, 0, 1),
    longGapMinMs: Math.round(num(raw.longGapMinMs, LW_SEND_DEFAULTS.longGapMinMs, 200, 60_000)),
    longGapMaxMs: Math.round(num(raw.longGapMaxMs, LW_SEND_DEFAULTS.longGapMaxMs, 200, 60_000)),
  }
}

/**
 * 表情那两条上限 (设置 → 活动 → 更多设置 → 表情): 单张多大、最多几张
 *
 * `sticker.maxMb` 三处读同一格: 这里 (下载闸)、`BallStickers.capBytes` (解码闸)、门户那条加表情的路;
 * `sticker.maxCount` 两个**写入方**读它 (她的 `op=fetch` 与门户里主人加的那条)。逐键兜底与
 * `SimSetting.planFrom` 同一套: 缺键取缺省、坏值取缺省、越界夹进范围
 */
async function readLwStickerLimits() {
  const home = process.env.DSH_HOME
  const sim = home ? ((await readRouterJson(join(home, 'lw', 'sim.json'))) ?? {}) : {}
  const raw = sim?.sticker !== null && typeof sim?.sticker === 'object' ? sim.sticker : {}
  const clamp = (value, range, fallback) => {
    const number = Number(value)
    if (!Number.isFinite(number)) return fallback
    return Math.min(range[1], Math.max(range[0], Math.round(number)))
  }
  const mb = clamp(raw?.maxMb, STICKER_MB_RANGE, Math.round(STICKER_MAX_BYTES / (1024 * 1024)))
  return {
    maxBytes: mb * 1024 * 1024,
    maxCount: clamp(raw?.maxCount, STICKER_COUNT_RANGE, STICKER_MAX_COUNT),
    // 多久贴一张 (2026-11-15): 0 = 不贴; 提示词那一侧按它换一句密度的话
    everyN: clamp(raw?.everyN, STICKER_EVERY_RANGE, STICKER_EVERY_N),
  }
}

/** 同上一格, 只给同步的提示词变量用 (读坏了按缺省: 贴表情的密度不值得为它掉一行提示词) */
function readLwStickerEveryNSync(home) {
  try {
    const text = readFileSync(join(home, 'lw', 'sim.json'), 'utf8')
    const root = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
    const raw = root?.sticker !== null && typeof root?.sticker === 'object' ? root.sticker : {}
    const number = Number(raw?.everyN)
    if (!Number.isFinite(number)) return STICKER_EVERY_N
    return Math.min(STICKER_EVERY_RANGE[1], Math.max(STICKER_EVERY_RANGE[0], Math.round(number)))
  } catch {
    return STICKER_EVERY_N
  }
}

/**
 * 一行话上屏前要等多久 —— **与 `BallOutbox.gapFor` 同一个算式, 逐行照抄** (改了要一起改)
 *
 * `roll` 由宿主抽一次 (写进 jsonl 的 `roll` 字段), 于是两个渲染器照同一份放, 也留得下"为什么这一条
 * 等了 5.5 秒"的读数: 两成概率落进长停顿那一档, 其余按**上一行**的字数算
 */
function lwGapFor(chars, send, roll) {
  const bounded = Math.min(1, Math.max(0, roll))
  if (bounded < send.longGapProbability) {
    const low = Math.min(send.longGapMinMs, send.longGapMaxMs)
    const high = Math.max(send.longGapMinMs, send.longGapMaxMs)
    return Math.round(low + (high - low) * bounded)
  }
  const low = Math.min(send.gapMinMs, send.gapMaxMs)
  const high = Math.max(send.gapMinMs, send.gapMaxMs)
  return Math.round(Math.min(high, Math.max(low, low + chars * send.perCharMs)))
}

/**
 * 一行话的"字数": 与 `BallOutbox.gapFor` 里的 `text.length` 是同一个量 (UTF-16 码元)
 *
 * **只有 `kind:"text"` 的行才计字** (方案 §3.2): 表情 / 图片 / 语音没有正文, 按 0 字算 —— 于是下一行
 * 的间隔落在 `gapMinMs` 那一档, 而不是被 `[…]` 这四个字符顶上去
 */
function lwOutChars(row) {
  if (String(row?.kind ?? 'text') !== 'text') return 0
  return typeof row?.text === 'string' ? row.text.length : 0
}

/**
 * 每份 jsonl 的写水位: `{ seq, at, chars }`
 *
 * **进程起来时先 tail 一遍取 max(seq)** (见文件顶那条纪律 1): 只放内存里自增, 重启后从 1 重来,
 * 门户的水位就永远等不到新行。最后一行可能是半截 JSON (一面 append 一面读), 解不开就跳过 ——
 * 跳过是安全的, 因为这里只往后数, 而那一行本来就还没写完
 */
const lwOutMarks = new Map()

/** 那份文件现在的写水位 (第一次用时从文件尾读出来) */
async function lwOutMark(path) {
  const known = lwOutMarks.get(path)
  if (known !== undefined) return known
  const mark = { seq: 0, at: 0, chars: 0 }
  await mkdir(dirname(path), { recursive: true })
  let text = ''
  try {
    text = await readFile(path, 'utf8')
  } catch {
    text = ''
  }
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (trimmed === '') continue
    let row = null
    try {
      row = JSON.parse(trimmed)
    } catch {
      continue
    }
    const seq = Number(row?.seq ?? 0) || 0
    if (seq <= mark.seq) continue
    mark.seq = seq
    mark.at = Number(row?.at ?? 0) || 0
    mark.chars = lwOutChars(row)
  }
  lwOutMarks.set(path, mark)
  return mark
}

/**
 * 落一行 (追加写, 返回落进去的那一行)
 *
 * 调用方拿到的就是**两个渲染器会读到的那一份**: `seq` / `at` / `gapMs` / `roll` 都在里面, 于是
 * "球出了、门户没有"这件事在数据层就不成立
 *
 * [prepare] 是"先拿 `seq` 再说"的那一步 (图要按 `<seq>-<name>.png` 落盘): 它抛错时**一个字节都不写**,
 * `seq` 也不推进 —— 于是门户那一侧既看不到空图, 也不会因为跳号卡在水位上
 *
 * [atHint] 是"这一行属于哪一刻"的提示 (2026-11-10): **turn end 补的那一句必须传轮尾时间**。不传就取
 * 写盘那一刻, 而它是 `void` 异步写的 —— 补得慢一点, 这一句就比下一条 user 消息还新, 门户按时间把它
 * 拼进时间轴时会排到新消息后面 (`at` 只做显示与拼轴, 顺序仍由 `seq` 保证, 见 `OutFile.kt`)
 */
const lwOutWriteQueues = new Map()

async function lwOutAppend(sessionId, fields, prepare, atHint) {
  const path = lwOutPath(sessionId)
  if (path === null) throw new Error('this profile has no DSH_HOME, so there is nowhere to write what she says')
  // 同一场的追加必须串行: 后台补行与下一次 lw_say 并发时, 共用一份 mark 才不会撞 seq
  const previous = lwOutWriteQueues.get(path) ?? Promise.resolve()
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const tail = previous.catch(() => {}).then(() => gate)
  lwOutWriteQueues.set(path, tail)
  await previous.catch(() => {})
  try {
    const mark = await lwOutMark(path)
    const send = await readLwSend()
    const seq = mark.seq + 1
    const extra = typeof prepare === 'function' ? ((await prepare(seq)) ?? {}) : {}
    // 会话第一行恒为 0 (§3.3): 打开一场旧会话时它是"从这一句开始", 不是"先说一句再等"
    const roll = seq === 1 ? 0 : Math.random()
    const gapMs = seq === 1 ? 0 : lwGapFor(mark.chars, send, roll)
    const base = Number.isFinite(atHint) ? atHint : Date.now()
    const at = Math.max(base, mark.at + 1)
    const row = { seq, at, gapMs, ...(seq === 1 ? {} : { roll: Math.round(roll * 10_000) / 10_000 }), ...fields, ...extra }
    await appendFile(path, `${JSON.stringify(row)}\n`)
    mark.seq = seq
    mark.at = at
    mark.chars = lwOutChars(row)
    return row
  } finally {
    release()
    if (lwOutWriteQueues.get(path) === tail) lwOutWriteQueues.delete(path)
  }
}

/**
 * 她发消息的唯一出口 (2026-11-22): 只写 `lw/out` 那一份 jsonl, 门户 / 球 / 通知三端各自读它
 *
 * 任何"她说话"的路径都从这里走, 不许再绕 `overlay op=say` / `op=sticker` 直推 —— 那几路只到球,
 * 门户与通知永远收不到. 一次 `lwOutAppend` 写一行, 于是"球有、门户没有"在数据层就不成立
 *
 * 没有可说的那一场时抛错 (不静默丢): 调用方要么先开一场, 要么把这句话落进当前那一场
 */
async function sayToConversation(sessionId, fields) {
  const id = String(sessionId ?? '').trim()
  if (id === '') throw new Error('there is no conversation to speak into')
  const row = await lwOutAppend(id, fields)
  // 桌面上那一格也读同一句 (2.7.8 批次 6): 它是第四个听众, 不是第四条通道 —— 读的是这里写下的字
  if (fields?.kind === 'text' && typeof fields.text === 'string') void writeDesktopChat('assistant', fields.text)
  console.log(`luwi-channel: said one ${fields?.kind ?? 'text'} line #${row.seq} into ${id}`)
  return row
}

/* ── 每轮回复同源: lw_say、后台正文、门户、浮标、通知共用一份文字 ───────────── */

/** 一轮的回复状态 (只留当前轮, turn/start 重置) */
const replySyncTurns = new Map()

/**
 * 判断层已开出一场主动轮, 但模型还没通过 lw_say 真正开口 —— 开口记账等确认后再落 (2.8.3 P0)
 *
 * 并发审查: 旧实现是单槽全局变量, 两个 routerTick 或连点会互相覆盖, 后一拍把前一拍的
 * decision/quota/restEvent 冲掉. 现在按会话 id 各存一条 pending; routerTick 串行执行,
 * 同一会话还有 pending 时不再重复开场; confirm / discard 只消费对应会话那一条.
 */
const pendingRouterSaid = new Map()

/** routerTick 与 routerMarkSaid 都会读写 router.json, 用同一条串行队列避免丢账 */
let routerLedgerQueue = Promise.resolve()
function queueRouterLedger(task) {
  const next = routerLedgerQueue.then(task, task)
  routerLedgerQueue = next.then(() => {}, () => {})
  return next
}

function pendingRouterSaidOf(sessionId) {
  const id = String(sessionId ?? '')
  return id === '' ? null : (pendingRouterSaid.get(id) ?? null)
}

function rememberPendingRouterSaid(sessionId, entry) {
  const id = String(sessionId ?? '')
  if (id === '' || pendingRouterSaid.has(id)) return false
  pendingRouterSaid.set(id, { ...entry, session: id })
  return true
}

function takePendingRouterSaid(sessionId) {
  const id = String(sessionId ?? '')
  if (id === '') return null
  const pending = pendingRouterSaid.get(id) ?? null
  if (pending) pendingRouterSaid.delete(id)
  return pending
}

/** 只统一换行与整段首尾空白, 内部每一行原样保留 */
function normalizeReplyText(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n').trim()
}

/** lw_say 的文字行按写入顺序拼成这一轮唯一回复, 多条之间只放一个换行 */
function canonicalSayReply(rows) {
  return normalizeReplyText((Array.isArray(rows) ? rows : [])
    .map((row) => String(row?.text ?? ''))
    .filter((text) => text.trim() !== '')
    .join('\n'))
}

function replyTurnKey(turn) {
  return turn === undefined || turn === null ? '' : String(turn)
}

function startReplySync(ctx) {
  const ensure = (sessionId, turn) => {
    const key = replyTurnKey(turn)
    const current = replySyncTurns.get(sessionId)
    if (current && key !== '' && current.turn === key) return current
    const state = {
      turn: key,
      said: [],
      hadSay: false,
      talkTurnBooked: false,
      assistantText: '',
      messageId: '',
      corrected: false,
      syncing: false,
      synced: false,
    }
    replySyncTurns.set(sessionId, state)
    return state
  }
  onSessionEvent(ctx, (session, event) => {
    const sessionId = String(session?.id ?? '')
    if (sessionId === '') return
    if (session.meta?.origin === 'subagent') return
    const preset = String(session.agentPreset ?? session.meta?.agentPreset ?? '')
    if (preset === 'explore' || preset === 'tavern') return
    if (event.type === 'turn/start') {
      ensure(sessionId, event.data?.turn)
      return
    }
    if (event.type === 'assistant/message') {
      if (event.data?.interrupted === true) return
      const content = Array.isArray(event.data?.message?.content) ? event.data.message.content : []
      const text = normalizeReplyText(content
        .filter((block) => block?.type === 'text' && typeof block.text === 'string')
        .map((block) => block.text)
        .join('\n'))
      if (text === '') return
      const state = ensure(sessionId, event.data?.turn)
      state.assistantText = text
      state.messageId = String(event.data?.message?.id ?? event.data?.messageId ?? '')
      return
    }
    if (event.type !== 'turn/end') return
    const key = replyTurnKey(event.data?.turn)
    const state = replySyncTurns.get(sessionId)
    if (!state || (key !== '' && state.turn !== key)) return
    if (event.data?.reason?.kind !== 'completed') {
      void routerDiscardPending(sessionId, 'turn ended without completing')
      return
    }
    // 有 lw_say 的轮: 回复已由工具写入 lw/out, 后台正文只由 turn-stopping 校对, 这里绝不重复补行
    if (state.hadSay) {
      void routerConfirmSaid(sessionId)
      return
    }
    const text = normalizeReplyText(state.assistantText)
    if (state.syncing || state.synced) return
    state.syncing = true
    void (async () => {
      try {
        // 2.8.3 P0: talk 场 (主动对话场) 只有 lw_say 写进 lw/out 的行才算她说了话
        // 没调 lw_say 的收尾正文是内部判断, 一律按本轮选择沉默: 不补行, 不显示, 不朗读, 不通知
        if (await isTalkSession(sessionId)) {
          state.synced = true
          await routerDiscardPending(sessionId, 'talk turn completed without lw_say')
          console.log(`luwi-channel: [lw-reply-sync] session=${shortSession(sessionId)} turn=${key || '-'}`
            + ' action=silent source=talk (no lw_say; internal text was not mirrored into lw/out)')
          return
        }
        if (text === '') return
        if (key !== '' && await lwOutHasBackendTurn(sessionId, key)) {
          state.synced = true
          return
        }
        const row = await lwOutAppend(sessionId, {
          kind: 'text',
          text,
          origin: 'backend',
          ...(key === '' ? {} : { turn: key }),
        }, undefined, Number(event.time) || Date.now())
        state.synced = true
        console.log(`luwi-channel: [lw-reply-sync] session=${shortSession(sessionId)} turn=${key || '-'}`
          + ` source=backend chars=${text.length} lines=${text.split('\n').length} seq=${row.seq}`)
      } catch (error) {
        ctx.logger?.warn?.(`the backend reply could not be mirrored into lw/out: ${error?.message ?? error}`)
      } finally {
        state.syncing = false
      }
    })()
  })

  // 本轮走了 lw_say, 后台最终正文必须逐字相同; 缺失或不同时在同一轮纠正一次
  try {
    ctx.on('agent/created', ({ agent }) => {
      if (!agent?.ctx?.on) return
      agent.ctx.on('agent/turn-stopping', async ({ agent: subject, turn, signal }) => {
        const state = replySyncTurns.get(String(subject?.id ?? ''))
        if (!state || state.corrected || state.said.length === 0) return
        if (replyTurnKey(turn) !== '' && state.turn !== replyTurnKey(turn)) return
        if (signal?.aborted) return
        const canonical = canonicalSayReply(state.said)
        if (canonical === '') return
        const actual = normalizeReplyText(state.assistantText)
        if (actual === canonical) return
        state.corrected = true
        const note = '后台最终回复必须与 lw_say 的完整内容逐字一致. 只输出下面这段原文,'
          + ' 多个条目各占一行, 不写过程说明 / 总结 / 标点, 不再调用任何工具:\n' + canonical
        try {
          // via=proactive 让门户把这条纠正指令当内部附注隐藏, 不当成主人发的一句话
          const message = await createVoiceMessage(note, [], 'proactive')
          subject.steer(message)
          console.warn(`luwi-channel: [lw-reply-sync] session=${shortSession(String(subject.id))}`
            + ` turn=${state.turn || '-'} action=correct actual=${actual.length} expected=${canonical.length}`)
        } catch (error) {
          ctx.logger?.warn?.(`the backend reply correction could not be sent: ${error?.message ?? error}`)
        }
      })
    })
  } catch (error) {
    ctx.logger?.warn?.(`the reply-stopping hook was not registered: ${error?.message ?? error}`)
  }
}

/** 当前活动轮 (没有 turn/start 时也建一个同 session 的状态, 让 lw_say 的单次调用仍可追踪) */
function replySayContext(sessionId) {
  const state = replySyncTurns.get(sessionId) ?? {
    turn: '', said: [], hadSay: false, talkTurnBooked: false, assistantText: '', messageId: '',
    corrected: false, syncing: false, synced: false,
  }
  replySyncTurns.set(sessionId, state)
  if (state.corrected) {
    return { turn: state.turn, blocked: 'the reply was already settled; output the lw_say text only' }
  }
  state.hadSay = true
  return { turn: state.turn, blocked: '' }
}

function replyRecordSay(sessionId, turn, text, seq) {
  const state = replySyncTurns.get(sessionId)
  if (!state) return
  state.said.push({ seq, text: String(text ?? '') })
}

/** 当前轮是不是已经走过 lw_say (朗读与补行都要看它) */
function replyTurnHadSay(sessionId) {
  return replySyncTurns.get(sessionId)?.hadSay === true
}

/**
 * talk 场开口记账串行队列 (2.8.3 P0 并发审查)
 *
 * 同一轮并行多次 lw_say 时, runStateLoad -> 修改 -> runStateSave 必须串起来,
 * 否则两次都读到旧的 turns / recent, 后写覆盖先写, 丢一次发言记录或重复计轮.
 */
let talkBookingQueue = Promise.resolve()
function queueTalkBooking(task) {
  const next = talkBookingQueue.then(task, task)
  talkBookingQueue = next.then(() => {}, () => {})
  return next
}

/**
 * 确认一次 lw_say 已经把行写进 lw/out 之后才落"已开口"账 (2.8.3 P0)
 *
 * 主动 talk 场: 确认判断层那一拍真的说出口 (routerMarkSaid); 同时 run.json 的 turns / recent
 * 也只在真的说出口时才记, 沉默轮次不消耗开口次数. 普通对话只确认挂着的 pending (通常没有).
 */
async function replyConfirmSaid(sessionId, sayText = '') {
  const id = String(sessionId ?? '').trim()
  if (id === '') return
  try {
    if (await isTalkSession(id)) {
      await queueTalkBooking(async () => {
        const run = await runStateLoad()
        if (!isTalkRun(run, id)) return
        const state = replySyncTurns.get(id)
        const firstInTurn = !state || state.talkTurnBooked !== true
        if (state) state.talkTurnBooked = true
        // 同一轮多次 lw_say 只记一轮, 但每次真的说出口的内容按写盘顺序进 recent
        let next = { ...run, mode: MODE_TALK, source: SOURCE_PROACTIVE }
        if (firstInTurn) next = bumpTurns(next)
        await runStateSave(appendRecent(next, normalizeReplyText(sayText)))
      })
    }
  } catch (error) {
    console.warn(`luwi-channel: the talk turn booking failed: ${error?.message ?? error}`)
  }
  await routerConfirmSaid(id)
}

async function routerConfirmSaid(sessionId) {
  const id = String(sessionId ?? '')
  if (id === '') return false
  return queueRouterLedger(async () => {
    const pending = takePendingRouterSaid(id)
    if (!pending) return false
    try {
      await routerMarkSaid(pending.decision, pending.quota)
      console.log(`luwi-channel: the router speech was confirmed by lw_say`
        + ` (${String(pending.decision?.kind ?? '')}: ${String(pending.decision?.brief ?? '')})`)
    } catch (error) {
      console.warn(`luwi-channel: the router speech booking failed: ${error?.message ?? error}`)
    }
    return true
  })
}

async function routerDiscardPending(sessionId, why = '') {
  const id = String(sessionId ?? '')
  const pending = takePendingRouterSaid(id)
  if (!pending) return false
  console.log(`luwi-channel: the router opening was dropped without speech (${String(pending.decision?.kind ?? '')}`
    + `${why === '' ? '' : `, ${why}`})`)
  return true
}

async function lwOutHasBackendTurn(sessionId, turn) {
  const path = lwOutPath(sessionId)
  if (path === null) return false
  try {
    const raw = await readFile(path, 'utf8')
    for (const line of raw.split('\n')) {
      if (line.trim() === '') continue
      let row = null
      try { row = JSON.parse(line) } catch { continue }
      if (row?.origin === 'backend' && String(row?.turn ?? '') === String(turn)) return true
    }
  } catch {
    return false
  }
  return false
}

/**
 * 念一段稿子 (方案 §3.2 表格里 `speak: true` 那一格)
 *
 * **念不念由设置页说**: 「自动朗读回答」关着时什么都不出声, 而"关掉朗读"不该让这一句消失 —— 它已经
 * 落盘了, 屏幕上照常画。念这件事是**浮球那一侧的事**: 它画完一行后要看 `LwSpeak.talking`, 所以这里
 * 只负责把合成交给应用 (声音从应用的 TTS 出来, 与球那块窗没关系)
 *
 * 2026-11-10 起走朗读流 (`op=read`, 见 `docs/Luwi-朗读与显示分离-方案-2026-11-09.md`):
 * 稿子按 6 句一段切开、一段一段排进应用的队列, **立刻返回** —— 显示流永不等合成。游标与打断都归
 * 应用那本账 (`op=cancel` 是"念完当前段即停")
 *
 * [waitMs] 是"那几条还没上完屏": 一次说 2~6 条时每条各有自己的 `gapMs`, 而朗读只能一次念一段 ——
 * 立刻开口就会**耳朵比眼睛快** (2026-11-09 主人: "发出来的和 ball 发出来的不一样")。所以这里先把
 * 那几条的间隔加完再念, 念的时候屏上已经齐了
 *
 * 返回给模型看的那半句话 ("read aloud" / "read-aloud is off"), 读不动的错不往上抛: 一句话已经说出去了
 */
async function lwSpeakLine(script, waitMs) {
  const segments = readAloudSegments(script)
  if (segments.length === 0) return ''
  const wait = Math.max(0, Number(waitMs) || 0)
  try {
    const state = await call('speak', { op: 'status' })
    if (state?.readAloud === false) return 'read-aloud is off, so nothing was spoken'
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    for (const segment of segments) await call('speak', { op: 'read', text: segment })
    const more = segments.length > 1 ? ` in ${segments.length} segments` : ''
    return wait > 0 ? `read aloud${more} (after the lines landed)` : `read aloud${more}`
  } catch (error) {
    console.warn(`luwi-channel: speaking a line failed: ${error?.message ?? error}`)
    return 'the line was written but speaking it failed'
  }
}

/* ── 图怎么到 WebView: 一条只读路由 (方案 §4.3) ────────────────────────────── */

/**
 * 那条路由的前缀
 *
 * 门户跑在 `http://127.0.0.1:<port>`, `file://` 读不到 app 沙盒; base64 塞大字符串又慢又占内存 ——
 * 所以在宿主自己的 HTTP 上开一条只读路由。**门户那一侧拼的也是这一串** (`/lw-out/` + 行里的 `rel`),
 * 两处必须逐字相同
 */
const LW_OUT_ROUTE = '/lw-out'

/**
 * 上次会话回顾那条路由 (`GET /lw-recall?exclude=<场次>`)
 *
 * 门户新开一场的第一句先问它一句, 拿到就用它垫在正文前面 ([RECALL_HEAD] / [RECALL_TAIL] 之间),
 * 画气泡时再按同一对记号剥掉. **页面拼的也是这一串**, 两处必须逐字相同
 */
const LW_RECALL_ROUTE = '/lw-recall'

/**
 * 门户那一句的附注路由 (`GET /lw-turn?session=<场次>`, 2026-12-13)
 *
 * 与 `/lw-recall` 同一套判据, 页面拼的也是这一串, 两处必须逐字相同
 */
const LW_TURN_ROUTE = '/lw-turn'

/* ── 账号 (2026-11-14): 原生引导那一行借这条路走 dsh 自己的登录 / 凭据接口 ───────────── */

/**
 * 账号那条路由的名字 (页面 `fetch('/lw-account')` 拼的是同一串)
 *
 * **为什么要一条路由**: 页面那侧 (`remote.account`) 是 dsh 开给**自家账号页**的缝 —— 第三方插件直接
 * 调, 真机上 12 秒没有半点回音 (2026-11-14 实测)。而 `deepseekAccount` 与 `credentials` 这两个服务
 * 就在**宿主进程里** (余额那条链一直用着前者), 于是原生引导窗 → 页面 → 这条路由 → 宿主服务,
 * 一条直路, 不经过那一层访问授权
 */
const LW_ACCOUNT_ROUTE = '/lw-account'

/** 「填一把 API Key」写的是 dsh 官方那一条凭据 (与 Models 页同一个 ref) */
const LW_ACCOUNT_KEY_REF = 'DEEPSEEK_API_KEY'

/** 一次请求最多读这么多字节: 只有 `op` / `key` / `origin` / `locale` 四个字段 */
const LW_ACCOUNT_BODY_MAX = 8 * 1024

/** 等授权地址等多久 (与 GUI 的 `BrowserLogin` 同一个尺度) */
const LW_ACCOUNT_URL_TIMEOUT_MS = 12_000

/**
 * 那把 Key 写了没有
 *
 * 只读回"有没有", 内容一个字节都不往外带 (`credentials.resolve` 给的就是那个值, 这里只判真值)
 * @param credentials 宿主凭据服务 (可能不在)
 * @returns 写了为 true
 */
async function lwAccountKeyPresent(credentials) {
  if (!credentials || typeof credentials.resolve !== 'function') return false
  try {
    const value = await credentials.resolve(LW_ACCOUNT_KEY_REF)
    return typeof value === 'string' && value !== ''
  } catch {
    return false
  }
}

/**
 * 等账户流里第一帧带授权地址的
 *
 * `startSignIn` 回的那一帧不一定带地址 (dsh 自己那页也是"先开标签页, 后一帧才 replace 到地址"),
 * 所以跟一段流; 到点回空串
 * @param account 宿主账号服务
 * @param timeoutMs 最多等多久
 * @returns 授权地址, 没等到为 ''
 */
async function lwAccountAwaitUrl(account, timeoutMs) {
  if (!account || typeof account.watch !== 'function') return ''
  const controller = new AbortController()
  const timer = setTimeout(() => {
    try {
      controller.abort()
    } catch {
      // 已经结束了
    }
  }, timeoutMs)
  try {
    for await (const view of account.watch(controller.signal)) {
      const url = view?.attempt?.authorizeUrl
      if (typeof url === 'string' && url !== '') return url
      if (view?.status === 'credential-stored') return ''
    }
    return ''
  } catch {
    return ''
  } finally {
    clearTimeout(timer)
  }
}

/** 账号那一条路要的 Key 路线: 会话钉在这条 route 上又没有 Key, 就是"登录了却报 no API key"那一幕 */
const LW_ACCOUNT_STALE_ROUTE = 'deepseek-official'

/** 账号收尾那份读数: `$DSH_HOME/lw/account-model.json` (status 与引导卡都读它) */
const LW_ACCOUNT_MODEL_FILE = 'account-model.json'

/** 同一个结论多久之内不重复算一遍: turn/start 每轮都会问, 60 s 够用且不挡人 */
const LW_ACCOUNT_ADOPT_MS = 60 * 1000

/** 收尾那一步的账 (内存): 节流 / 防并发 / 上一次的结论 */
const lwAccountAdoptState = { at: 0, running: false, last: null, lastError: null }

/**
 * 上一次落盘的账号模型结论
 * @returns {object|null} 文件不在或读不动就是 null
 */
function readAccountModel() {
  const path = homePath('lw', LW_ACCOUNT_MODEL_FILE)
  if (path === null) return null
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

/**
 * 把结论落盘 (原子写: `.tmp` + rename, 与 [writeModelCatalog] 同一个写法)
 * @param payload 那一段 JSON
 * @returns 写完为 true
 */
async function writeAccountModel(payload) {
  const path = homePath('lw', LW_ACCOUNT_MODEL_FILE)
  if (path === null) return false
  const temporary = temporaryName(path)
  try {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(temporary, `${JSON.stringify(payload)}\n`)
    await rename(temporary, path)
    return true
  } catch (error) {
    console.warn(`luwi-channel: the account model readout was not written: ${error?.message ?? error}`)
    return false
  }
}

/**
 * 登录之后把「默认模型」与「活着的会话」收到账号那条 route 上 (2026-11-15)
 *
 * 上游这件事本来有人做: dsh 的 `sessionController.initializeDefaultModel()` —— 但它的触发点在
 * **client** 那一侧的账号状态流里 (`ui-settings-account`), 整条流被 `remoteAccess.whenAccess(
 * 'account/watch')` 包着, 而 Luwi 的门户是第三方页面, 那条授权拿不到 (真机上 `remote.account`
 * 会静默挂住), 于是登录能成、模型却还钉在 `deepseek-official` 上, 一发言就报
 * `no API key for provider route "deepseek-official"`。这里补的就是那一半, 判据与上游同一条:
 * **别的 provider 配了 key 就保留原默认** (见 `session-controller/src/catalog.ts` 的
 * `hasProviderApiKey`), 只有没 key 时才把默认换成账号的首个可用模型
 *
 * 三处调用 (都幂等): 起来一次 / 打开账号窗那一次 `status` / 每轮 `turn/start` 兜底
 * @param ctx 宿主插件 context
 * @returns {object|null} 这一次的结论, 什么都没做 (节流中 / 没服务) 就是上一次那份
 */
async function lwAccountAdoptModel(ctx) {
  if (lwAccountAdoptState.running) return lwAccountAdoptState.last
  if (Date.now() - lwAccountAdoptState.at < LW_ACCOUNT_ADOPT_MS) return lwAccountAdoptState.last
  const account = ctx.get(ACCOUNT_SEAM)
  if (!account || typeof account.getState !== 'function') return null
  // 视频模式自己那套 (`applyModeModelToSession`) 管模型, 这里不许抢
  if (activeMode() === MODE_VIDEO) return lwAccountAdoptState.last
  const controller = ctx.get('sessionController')
  const defaults = ctx.get('agentDefaultModel')
  if (!controller || typeof controller.modelCatalog !== 'function') return null
  lwAccountAdoptState.running = true
  lwAccountAdoptState.at = Date.now()
  const payload = {
    v: 1, at: lwAccountAdoptState.at, ok: false, provider: '', model: '', label: '', changed: false, sessions: 0,
  }
  try {
    const state = await account.getState()
    if (state?.status !== 'credential-stored') {
      payload.reason = 'not signed in'
    } else {
      const catalog = await controller.modelCatalog()
      const group = (catalog?.groups ?? [])
        .find((one) => one?.id === 'deepseek-account' && (one?.models?.length ?? 0) > 0)
      const pick = group?.models?.[0]
      if (!pick) {
        // 账号模型目录要 token 去问: 拿不到时如实说, 一个字节都不写
        payload.reason = 'the account lists no models yet'
      } else {
        const provider = 'deepseek-account'
        const model = String(pick.id)
        payload.provider = provider
        payload.model = model
        payload.label = String(pick.name ?? model)
        payload.ok = true
        const target = {
          provider,
          model,
          ...pick.reasoning?.defaultEffort === undefined
            ? {}
            : { reasoningEffort: pick.reasoning.defaultEffort },
        }
        const keyConfigured = await lwAccountKeyPresent(ctx.get('credentials'))
        if (!keyConfigured && typeof defaults?.saveSelection === 'function') {
          const current = typeof defaults.currentSelection === 'function' ? defaults.currentSelection() : null
          if (!current || current.provider !== provider || current.model !== model) {
            await defaults.saveSelection(target)
            payload.changed = true
          }
        }
        // 活着的会话里钉在 Key 那条 route 上的, 当场切过来 —— **只碰活着的**: `resolveAgent` 会把
        // 冷会话恢复起来, 那等于替主人开一场 (与 `restoreModeModelSessions` 同一条判据)
        if (typeof controller.list === 'function' && typeof controller.selectModel === 'function') {
          const listed = await controller.list({}, new AbortController().signal)
          const live = (listed?.items ?? []).filter((item) => item && item.agentAvailable === true
            && item.origin !== 'subagent' && !item.parentSessionId)
          for (const item of live) {
            try {
              const sessionId = String(item.sessionId)
              const resolved = await ctx.agents.withoutInitiator(() => controller.resolveAgent(sessionId))
              if ('error' in resolved) continue
              const currentModel = readSessionModel(ctx, resolved.agent)
              if (!currentModel || currentModel.provider !== LW_ACCOUNT_STALE_ROUTE) continue
              await controller.selectModel({ sessionId, provider, model })
              payload.sessions += 1
            } catch (error) {
              // 单场切不动不算整件事失败: 下一轮 `turn/start` 还会再试一次
              console.warn(`luwi-channel: a session could not move onto the account model: ${error?.message ?? error}`)
            }
          }
        }
      }
    }
  } catch (error) {
    payload.reason = `reading the account model failed: ${error?.message ?? error}`
    lwAccountAdoptState.lastError = payload.reason
  } finally {
    lwAccountAdoptState.running = false
  }
  lwAccountAdoptState.last = payload
  await writeAccountModel(payload)
  return payload
}

/**
 * 账号那三件事的宿主实现
 * @param ctx 宿主插件 context
 * @param body 解析过的那一段 JSON: `{op, key?, origin?, locale?}`
 * @returns 回给页面的那一段 JSON
 */
async function handleLwAccount(ctx, body) {
  const op = typeof body?.op === 'string' ? body.op.trim() : ''
  const account = ctx.get(ACCOUNT_SEAM)
  const credentials = ctx.get('credentials')
  const client = {
    version: 'luwi',
    locale: typeof body?.locale === 'string' && body.locale !== '' ? body.locale : 'zh',
    timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
  }
  if (op === 'status') {
    const keyConfigured = await lwAccountKeyPresent(credentials)
    if (!account || typeof account.getState !== 'function') {
      // 这条部署没挂账号缝: 不是错误, 只是"登录这条路这里没有" (Key 那条照旧)
      return { ok: true, signedIn: false, label: '', keyConfigured, seam: false, modelsReady: false, model: null }
    }
    // 打开账号窗正是"登录刚从浏览器回来"的那一刻: 顺手把默认与会话收到账号模型上 (幂等, 60 s 节流)
    const adopted = await lwAccountAdoptModel(ctx).catch(() => null)
    const state = await account.getState()
    const signedIn = state?.status === 'credential-stored'
    let label = ''
    if (signedIn && typeof account.getProfile === 'function') {
      const profile = await account.getProfile(client).catch(() => null)
      if (profile?.status === 'ready') label = String(profile.value?.name ?? profile.value?.contact ?? '')
    }
    // 这一趟被节流掉时回上一次落盘的结论, 不让卡片在"知道"与"不知道"之间闪
    const cached = adopted?.ok === true ? null : readAccountModel()
    const model = adopted?.ok === true
      ? { provider: adopted.provider, model: adopted.model, label: adopted.label }
      : cached?.ok === true
        ? { provider: String(cached.provider ?? ''), model: String(cached.model ?? ''), label: String(cached.label ?? '') }
        : null
    return { ok: true, signedIn, label, keyConfigured, seam: true, modelsReady: model !== null, model }
  }
  if (op === 'login') {
    if (!account || typeof account.startSignIn !== 'function') {
      return { ok: false, error: '这条部署没有挂 DeepSeek 账号缝, 请改用 API Key' }
    }
    const origin = typeof body?.origin === 'string' ? body.origin : ''
    // 回调必须落在回环上: 别人的 origin 拿去换 token 就等于把登录交给别人
    if (!origin.startsWith('http://127.0.0.1:') && !origin.startsWith('http://localhost:')) {
      return { ok: false, error: 'the caller did not say a loopback origin' }
    }
    const view = await account.startSignIn(client, origin, 'web')
    const first = view?.attempt?.authorizeUrl
    if (typeof first === 'string' && first !== '') return { ok: true, url: first }
    const url = await lwAccountAwaitUrl(account, LW_ACCOUNT_URL_TIMEOUT_MS)
    return url === '' ? { ok: false, error: '浏览器登录这一趟没有回音' } : { ok: true, url }
  }
  if (op === 'key') {
    const key = typeof body?.key === 'string' ? body.key.trim() : ''
    if (!credentials || typeof credentials.set !== 'function') {
      return { ok: false, error: 'this host has no credentials service' }
    }
    // 空串 = 清掉这把 Key (引导窗里"留空保存"就是这个意思): 不把空值写进凭据, 而是摘掉那一条
    if (key === '') {
      if (typeof credentials.unset !== 'function') return { ok: false, error: 'this host cannot clear a credential' }
      await credentials.unset(LW_ACCOUNT_KEY_REF)
      return { ok: true, cleared: true }
    }
    await credentials.set(LW_ACCOUNT_KEY_REF, key)
    return { ok: true }
  }
  return { ok: false, error: `unknown op ${JSON.stringify(op)}` }
}

/**
 * `/lw-account` 那条路由: POST 一段 JSON, 回一段 JSON
 *
 * 只认回环两头 (与 `/lw-out` 同一条信任边界), 只收 POST, 正文有上限
 * @param ctx 宿主插件 context
 * @returns node 的 `(req, res)` 处理函数
 */
function serveLwAccount(ctx) {
  return async (req, res) => {
    const reply = (status, payload) => {
      const text = JSON.stringify(payload)
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': String(Buffer.byteLength(text)),
        'Cache-Control': 'no-store',
      })
      res.end(text)
    }
    if (req.method !== 'POST') {
      reply(405, { ok: false, error: 'only POST' })
      return
    }
    if (!lwLoopback(req.socket?.remoteAddress) || !lwLoopback(req.socket?.localAddress)) {
      reply(404, { ok: false, error: 'not found' })
      return
    }
    let raw = ''
    try {
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > LW_ACCOUNT_BODY_MAX) {
          reply(413, { ok: false, error: 'body too large' })
          return
        }
      }
    } catch (error) {
      reply(400, { ok: false, error: `unreadable body: ${error?.message ?? error}` })
      return
    }
    let body = null
    try {
      body = raw === '' ? {} : JSON.parse(raw)
    } catch {
      reply(400, { ok: false, error: 'bad json' })
      return
    }
    try {
      reply(200, await handleLwAccount(ctx, body))
    } catch (error) {
      warn(ctx, `the account request failed: ${error?.message ?? error}`)
      reply(200, { ok: false, error: error?.message ?? String(error) })
    }
  }
}

/* ── DeepSeek 官方语音识别 (2026-11-15, 2.8.1 #6) ───────────────────────────── */

/**
 * 语音识别那条路由
 *
 * **为什么转写在宿主这一侧**: 与合成同一个理由 (见下面那条 TTS) —— 官方接口要
 * `Authorization: Bearer <令牌>`, 而令牌只活在宿主进程里。应用那边把一段 wav 原样交过来, 拿回去的是
 * 一句话; **令牌一个字节都不外带**, 应用偏好里也没有它的容身处
 *
 * 这一条是"引导里选了「使用 DeepSeek 语音输入」之后真的能出字"那一步 (#4 落了选择, #6 落这条链)
 */
const LW_ASR_ROUTE = '/lw-asr'

/** 官方那条接口: 与 `LwDeepseekAsr.ENDPOINT` 必须是同一串 (multipart 的 `file` 字段) */
const LW_ASR_ENDPOINT = 'https://api.deepseek.com/v1/tools/asr'

/**
 * 一次最多收这么多字节
 *
 * 官方对**文件**的上限是 8 MiB, 而应用那边按 60 s 一段切 (16 kHz 单声道 16 bit 约 1.9 MB), 所以真正
 * 走到这里的正文离上限很远; 这个数只是"别让一条失控的请求把内存吃掉"
 */
const LW_ASR_BODY_MAX = 8 * 1024 * 1024

/** 官方一次最长 120 s 音频; 转写本身要十几秒, 加上传给它 120 s 的余量 */
const LW_ASR_TIMEOUT_MS = 120_000

/**
 * 官方那两条工具接口 (`/v1/tools/asr` 与 `/v1/tools/tts`) 该带哪个认证头
 *
 * **账号那条令牌只认 dsh 自己的头**: 上游 `llm-deepseek-account` 发给 `/anthropic` 的正是
 * `x-dsh-auth-token` (`packages/llm/llm-deepseek-account/src/index.ts` 的 `TOKEN_HEADER`), 而这里
 * 原先两条都写成 `Authorization: Bearer` —— 于是**登录着也一直 401** (`Authentication Fails, Your
 * api key: ****xxxx is invalid`, 那串只是令牌尾 4 位; 2026-11-20 真机用同一枚令牌换这个头, TTS 直接
 * 回 200 audio/wav, ASR 只剩请求体边界的 400)。手填的 `sk-` Key 仍走公开 API 那条 `Bearer`
 * @param token 这一趟的令牌
 * @param from 它来自哪一条 (`account` = 登录账号 / `key` = 手填 Key, 见 [lwAsrToken] / [lwTtsToken])
 * @returns 该带的那一个头 (调用方再并上自己的 `Content-Type`)
 */
function lwToolsAuthHeader(token, from) {
  return from === 'account' ? { 'x-dsh-auth-token': token } : { Authorization: `Bearer ${token}` }
}

/**
 * 这一趟用哪枚令牌
 *
 * 与 TTS 那条同一个顺序 (**账号优先, 没登录退 API Key**)。这里独立一份而不是把 TTS 那个挪上来共用:
 * TTS 那一段被 `tools/check-speak-engine.mjs` 整段抽出来真跑, 挪走它会连带那一份判据一起红; 两份
 * 逐字同源由 `tools/check-voice-asr.mjs` 钉住
 * @param ctx 宿主插件 context
 * @returns {Promise<{token: string, from: string}>} 令牌与它来自哪一条
 */
async function lwAsrToken(ctx) {
  const account = ctx.get(ACCOUNT_SEAM)
  if (account && typeof account.resolveToken === 'function') {
    try {
      const token = await account.resolveToken(LW_ASR_ENDPOINT)
      if (typeof token === 'string' && token !== '') return { token, from: 'account' }
    } catch (error) {
      warn(ctx, `the account token could not be read for speech input: ${error?.message ?? error}`)
    }
  }
  const credentials = ctx.get('credentials')
  if (credentials && typeof credentials.resolve === 'function') {
    try {
      const key = await credentials.resolve(LW_ACCOUNT_KEY_REF)
      if (typeof key === 'string' && key !== '') return { token: key, from: 'key' }
    } catch {
      // 读不到就是没有: 下面那句"还没登录"已经说清了
    }
  }
  return { token: '', from: '' }
}

/** 这一段是不是一个 wav (官方只认 16 位 PCM WAV 或 Ogg Opus; 应用这一侧只发 wav) */
function lwAsrIsWav(bytes) {
  if (bytes.length < 12) return false
  return bytes.subarray(0, 4).toString('latin1') === 'RIFF'
    && bytes.subarray(8, 12).toString('latin1') === 'WAVE'
}

/**
 * 把一段 wav 包成官方要的 `multipart/form-data`
 *
 * 手写而不是用 `FormData` + `Blob`: 那几个全局在随包的那个 node 上不一定齐, 而这一段的形状是固定的
 * (一个 `file` 字段), 拼起来的字节还能被判据逐字量 (见 `tools/check-voice-asr.mjs`)
 * @param {Buffer} bytes wav 原本的字节
 * @param {string} boundary 这一次的分界串
 * @returns {Buffer} 可以直接当请求体的那一份
 */
function lwAsrMultipart(bytes, boundary) {
  const head = Buffer.from(
    `--${boundary}\r\n`
      + 'Content-Disposition: form-data; name="file"; filename="speech.wav"\r\n'
      + 'Content-Type: audio/wav\r\n\r\n',
    'utf8',
  )
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8')
  return Buffer.concat([head, bytes, tail])
}

/**
 * `/lw-asr`: 收一段 wav, 回一句话
 *
 * 只认回环两头、只收 POST、正文有上限, 还要求那一段真的是 wav (官方对不是 16 位 PCM WAV 的会回 400,
 * 在这一侧先说清比让官方去说省一次请求)。成功回 `{"ok":true,"text":…,"requestId":…,"durationMs":…}`,
 * 失败回一段 JSON (`{"ok":false,"error":"…"}`) —— 应用那边把 `error` 逐字说给主人听
 * @param ctx 宿主插件 context
 * @returns node 的 `(req, res)` 处理函数
 */
function serveLwAsr(ctx) {
  return async (req, res) => {
    const reply = (status, payload, headers) => {
      const text = JSON.stringify(payload)
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': String(Buffer.byteLength(text)),
        'Cache-Control': 'no-store',
        ...headers,
      })
      res.end(text)
    }
    if (req.method !== 'POST') {
      reply(405, { ok: false, error: 'only POST' })
      return
    }
    if (!lwLoopback(req.socket?.remoteAddress) || !lwLoopback(req.socket?.localAddress)) {
      reply(404, { ok: false, error: 'not found' })
      return
    }
    const parts = []
    let size = 0
    try {
      for await (const chunk of req) {
        const piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        size += piece.length
        if (size > LW_ASR_BODY_MAX) {
          reply(413, { ok: false, error: `the recording is larger than ${LW_ASR_BODY_MAX} bytes` })
          return
        }
        parts.push(piece)
      }
    } catch (error) {
      reply(400, { ok: false, error: `unreadable body: ${error?.message ?? error}` })
      return
    }
    const audio = Buffer.concat(parts)
    if (audio.length === 0) {
      reply(400, { ok: false, error: 'there is nothing to transcribe: the body is empty' })
      return
    }
    if (!lwAsrIsWav(audio)) {
      reply(400, { ok: false, error: 'the recording is not a 16-bit PCM WAV: the bytes start with something else' })
      return
    }
    const { token, from } = await lwAsrToken(ctx)
    if (token === '') {
      reply(401, {
        ok: false,
        signedIn: false,
        error: 'not signed in: sign in to the DeepSeek account in Luwi (or fill an API key) to use the'
          + ' official DeepSeek voice input',
      })
      return
    }
    const boundary = `----luwi${randomUUID().replace(/-/g, '')}`
    let upstream = null
    try {
      upstream = await fetch(LW_ASR_ENDPOINT, {
        method: 'POST',
        headers: {
          ...lwToolsAuthHeader(token, from),
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
        },
        body: lwAsrMultipart(audio, boundary),
        signal: AbortSignal.timeout(LW_ASR_TIMEOUT_MS),
      })
    } catch (error) {
      warn(ctx, `the DeepSeek speech input request failed: ${error?.message ?? error}`)
      reply(502, {
        ok: false,
        error: `the DeepSeek speech input could not be reached: ${error?.message ?? error}`,
      })
      return
    }
    if (!upstream.ok) {
      // 官方那句原文带得出去 (它不含令牌), 但先把令牌抹一遍: 上游若把请求头回显进错误里也只是空白
      const detail = await upstream.text().catch(() => '')
      const safe = detail.split(token).join('***').slice(0, 400)
      reply(502, {
        ok: false,
        status: upstream.status,
        error: `the DeepSeek speech input answered ${upstream.status}${safe === '' ? '' : `: ${safe}`}`,
      })
      return
    }
    let said = null
    try {
      said = await upstream.json()
    } catch (error) {
      reply(502, { ok: false, error: `the DeepSeek speech input answer could not be read: ${error?.message ?? error}` })
      return
    }
    const text = typeof said?.text === 'string' ? said.text.trim() : ''
    if (text === '') {
      reply(502, { ok: false, error: 'the DeepSeek speech input heard nothing in that recording' })
      return
    }
    reply(200, {
      ok: true,
      text,
      requestId: typeof said?.request_id === 'string' ? said.request_id : '',
      durationMs: Number(said?.duration_ms ?? 0),
      source: from,
    })
  }
}

/* ── 云端 OCR (2026-11-29 重做, 2.8.1 #55) ───────────────────────────────────── */

/**
 * 云端 OCR 那条路由: 应用把一份挑过的图 / 文件交过来, 这一侧带上令牌去打 DeepSeek `POST /v1/tools/ocr`
 *
 * 与 `/lw-asr` / `/lw-tts` 同一套分工: 令牌只活在宿主进程里 (`deepseekAccount` 或手填的那把 Key), 应用
 * 那边发的是**文件**、收的是**按页的文字**, 一个字节的凭据都不外带
 *
 * **这一份代码不判断"该不该发"** —— 那件事在应用那一侧 (请求档 + 开关), 以及更里面那一层 (特权进程的
 * 内存台账 + 每小时预算)。这里只做三次核账:
 *
 * 1. **票**: 每个请求带一枚一次性票, 拿它回来 `call('ocrSpend')`; 票绑着这一个 sha256, 而且只能用一次
 *    —— 核不上就 403, 不解释 (旧版本那枚落盘口令谁都能 `cat`, 那条旁路 2026-11-26 的评审点掉了)
 * 2. **类型**: 名字在白名单上, 而且文件头与名字对得上 (只校验, 不猜; 认不出就是 400)
 * 3. **预算**: 正文 ≤ [LW_OCR_BODY_MAX], 一小时最多 [LW_OCR_HOURLY_MAX] 次; 同一份内容第二次问直接回上次
 *    那份 (`deduped: true`), 不再花一次钱
 */
const LW_OCR_ROUTE = '/lw-ocr'

/** 官方那条接口 (multipart: `file` + `purpose`) */
const LW_OCR_ENDPOINT = 'https://api.deepseek.com/v1/tools/ocr'

/** 一份文件的上限: 应用那一侧压到 12 MiB 以内, 这里再留一倍余量 */
const LW_OCR_BODY_MAX = 24 * 1024 * 1024

/** 官方给 180 s 总时长 (上传 + 识别), 这里跟它一样 */
const LW_OCR_TIMEOUT_MS = 180_000

/** 一小时最多这么多次, 免得一条失控的重试把额度烧掉 (与控制进程里那份预算同数) */
const LW_OCR_HOURLY_MAX = 120

/** 去重表留几份: 一份答复是几十 KB, 八份足够覆盖一次连发的重试 */
const LW_OCR_CACHE_MAX = 8

/**
 * `purpose`: 要框就要 `rich_layout_recognition`
 *
 * 逐页识别才带 `<｜ref｜>…<｜box｜>[[x1,y1,x2,y2]]<｜/box｜>` 那一串定位; 应用按它把每行还原成像素
 * 坐标。纯文字的 Word 两种 purpose 都不带框, 应用按"整页一块"给
 */
const LW_OCR_PURPOSE = 'rich_layout_recognition'

/**
 * 这一侧认的那几族 (与 `OcrFiles.EXTS` 逐字同一串, 判据两边各核一次)
 *
 * **先按名字判, 再用文件头校验**: 名字不在表里就是 400, 连"认不出按 docx 交"那种兜底都没有 —— 那一条
 * 会把随便一个 zip 当文档传给云端 (评审 B3)
 */
const LW_OCR_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'pdf', 'docx', 'pptx', 'xlsx']

/** 那几族文件各自的 Content-Type (拼 multipart 的分段头时用) */
const LW_OCR_MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

/** 去重表: sha256 → 上一次那份答复 */
const lwOcrCache = new Map()

/** 这一小时里已经发出去几次 */
const lwOcrSent = []

/**
 * 这一趟交上来的那一份是什么
 *
 * @param {Buffer} bytes 这一趟的正文 (只用开头几个字节)
 * @param {string} name 应用给的文件名 (只有扩展名有用)
 * @returns {{mime: string, ext: string}|null} 认不出 / 名字与内容对不上就是 null
 */
function lwOcrFileKind(bytes, name) {
  const ext = String(name).toLowerCase().match(/\.([a-z0-9]+)$/u)?.[1] ?? ''
  if (!LW_OCR_EXTS.includes(ext)) return null
  if (!lwOcrMagicOk(ext, bytes)) return null
  return { mime: LW_OCR_MIME[ext], ext: ext === 'jpeg' ? '.jpg' : `.${ext}` }
}

/**
 * 文件头与扩展名对不对得上 (只做一致性校验)
 * @param {string} ext 已经在白名单上的扩展名
 * @param {Buffer} bytes 正文
 * @returns {boolean}
 */
function lwOcrMagicOk(ext, bytes) {
  const at = (offset, ...values) => values.every((value, index) => bytes[offset + index] === value)
  if (ext === 'png') return at(0, 0x89, 0x50, 0x4E, 0x47)
  if (ext === 'jpg' || ext === 'jpeg') return at(0, 0xFF, 0xD8, 0xFF)
  if (ext === 'webp') {
    return bytes.length >= 12 && bytes.subarray(0, 4).toString('latin1') === 'RIFF'
      && bytes.subarray(8, 12).toString('latin1') === 'WEBP'
  }
  if (ext === 'pdf') return bytes.subarray(0, 4).toString('latin1') === '%PDF'
  // openxmlformats 三件都是 zip 容器: 分不出是哪一件, 但"是 zip"这一条要成立
  return at(0, 0x50, 0x4B, 0x03, 0x04)
}

/**
 * 把一份文件包成官方要的 `multipart/form-data` (两个必填字段: `purpose` 与 `file`)
 *
 * 手写而不是用 `FormData` + `Blob`: 与 `/lw-asr` 那个同一个理由 —— 随包那个 node 上那几个全局不一定齐,
 * 而这一段的形状是固定的, 拼起来的字节还能被判据逐字量
 */
function lwOcrMultipart(bytes, boundary, filename, mime) {
  const head = Buffer.from(
    `--${boundary}\r\n`
      + 'Content-Disposition: form-data; name="purpose"\r\n\r\n'
      + `${LW_OCR_PURPOSE}\r\n`
      + `--${boundary}\r\n`
      + `Content-Disposition: form-data; name="file"; filename="${filename}"\r\n`
      + `Content-Type: ${mime}\r\n\r\n`,
    'utf8',
  )
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8')
  return Buffer.concat([head, bytes, tail])
}

/** 这一小时还能不能发 (顺带把过期的记账剪掉) */
function lwOcrBudgetOk(now = Date.now()) {
  while (lwOcrSent.length > 0 && now - lwOcrSent[0] > 3_600_000) lwOcrSent.shift()
  return lwOcrSent.length < LW_OCR_HOURLY_MAX
}

/** 一张图念出来的那几页; 只留官方给的那两格 */
function lwOcrPages(said) {
  const pages = Array.isArray(said?.pages) ? said.pages : []
  return pages.map((page) => (typeof page?.text === 'string' ? page.text : ''))
}

/** 这一趟用哪枚令牌 (账号优先, 没登录退 API Key; 与 `/lw-asr` 同一个顺序) */
async function lwOcrToken(ctx) {
  const account = ctx.get(ACCOUNT_SEAM)
  if (account && typeof account.resolveToken === 'function') {
    try {
      const token = await account.resolveToken(LW_OCR_ENDPOINT)
      if (typeof token === 'string' && token !== '') return { token, from: 'account' }
    } catch (error) {
      warn(ctx, `the account token could not be read for cloud OCR: ${error?.message ?? error}`)
    }
  }
  const credentials = ctx.get('credentials')
  if (credentials && typeof credentials.resolve === 'function') {
    try {
      const key = await credentials.resolve(LW_ACCOUNT_KEY_REF)
      if (typeof key === 'string' && key !== '') return { token: key, from: 'key' }
    } catch {
      // 读不到就是没有: 调用方那句"还没登录"已经说清了
    }
  }
  return { token: '', from: '' }
}

/**
 * 一枚票换一个答案: 应用侧 (binder → 特权进程) 说了算
 *
 * 问的是**应用那条桥** (`call('ocrSpend')`), 不是任何文件: 台账与预算都在那边进程的内存里, 这一侧拿不
 * 到也改不了
 * @param {string} ticket 应用发请求时带上的那一枚
 * @param {string} sha256 这一趟正文的 sha256 (票绑的就是它)
 * @returns {Promise<boolean>} 核上了没有
 */
async function lwOcrSpend(ctx, ticket, sha256) {
  if (ticket === '') return false
  try {
    const result = await call('ocrSpend', { ticket, sha256 })
    return result?.admitted === true
  } catch (error) {
    warn(ctx, `the OCR ticket could not be checked: ${error?.message ?? error}`)
    return false
  }
}

/**
 * `/lw-ocr`: 收一份图 / 文件, 回按页的文字
 *
 * 成功回 `{"ok":true,"id":…,"pageCount":n,"pages":[text…],"purpose":…,"source":"account"|"key","deduped":bool}`,
 * 失败回一段 JSON (`{"ok":false,"error":"…"}`) —— 应用那边把 `error` 记进日志, 然后回本地再读一遍
 */
function serveLwOcr(ctx) {
  return async (req, res) => {
    const reply = (status, payload) => {
      const text = JSON.stringify(payload)
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': String(Buffer.byteLength(text)),
        'Cache-Control': 'no-store',
      })
      res.end(text)
    }
    if (req.method !== 'POST') {
      reply(405, { ok: false, error: 'only POST' })
      return
    }
    if (!lwLoopback(req.socket?.remoteAddress) || !lwLoopback(req.socket?.localAddress)) {
      reply(404, { ok: false, error: 'not found' })
      return
    }
    const parts = []
    let size = 0
    try {
      for await (const chunk of req) {
        const piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        size += piece.length
        if (size > LW_OCR_BODY_MAX) {
          reply(413, { ok: false, error: `the file is larger than ${LW_OCR_BODY_MAX} bytes` })
          return
        }
        parts.push(piece)
      }
    } catch (error) {
      reply(400, { ok: false, error: `unreadable body: ${error?.message ?? error}` })
      return
    }
    const picture = Buffer.concat(parts)
    if (picture.length === 0) {
      reply(400, { ok: false, error: 'there is nothing to read: the body is empty' })
      return
    }
    // 先把票核掉再谈别的: 这一趟的 sha 与票里那个必须一致, 而且票只能用一次
    const hash = createHash('sha256').update(picture).digest('hex')
    const claimed = String(req.headers['x-lw-ocr-sha256'] ?? '')
    const ticket = String(req.headers['x-lw-ocr-ticket'] ?? '')
    if (claimed !== hash || !(await lwOcrSpend(ctx, ticket, hash))) {
      reply(403, { ok: false, error: 'this request was not admitted' })
      return
    }
    const wanted = String(req.headers['x-lw-ocr-name'] ?? '').replace(/[^A-Za-z0-9._-]/gu, '')
    const kind = lwOcrFileKind(picture, wanted)
    if (kind === null) {
      reply(400, { ok: false, error: 'that is not a picture, a PDF, or a Word/PPT/Excel file' })
      return
    }
    // 去重先问: 同一份内容再问一次不该再花一次钱, 也不该再占一次预算
    const cached = lwOcrCache.get(hash)
    if (cached) {
      reply(200, { ...cached, deduped: true })
      return
    }
    if (!lwOcrBudgetOk()) {
      reply(429, {
        ok: false,
        error: `more than ${LW_OCR_HOURLY_MAX} cloud OCR calls in the last hour`,
      })
      return
    }
    const { token, from } = await lwOcrToken(ctx)
    if (token === '') {
      reply(401, {
        ok: false,
        signedIn: false,
        error: 'not signed in: sign in to the DeepSeek account in Luwi (or fill an API key) to use'
          + ' cloud OCR',
      })
      return
    }
    const boundary = `----luwi${randomUUID().replace(/-/g, '')}`
    // 文件名以**认出来的那一族**为准: 应用给的名字里扩展名对不上时, 交给官方的那个要能对上内容
    const stem = wanted.replace(/\.[A-Za-z0-9]+$/u, '').replace(/[^A-Za-z0-9._-]/gu, '')
    const filename = `${stem === '' ? 'upload' : stem}${kind.ext}`
    lwOcrSent.push(Date.now())
    let upstream = null
    try {
      upstream = await fetch(LW_OCR_ENDPOINT, {
        method: 'POST',
        headers: {
          ...lwToolsAuthHeader(token, from),
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
        },
        body: lwOcrMultipart(picture, boundary, filename, kind.mime),
        signal: AbortSignal.timeout(LW_OCR_TIMEOUT_MS),
      })
    } catch (error) {
      warn(ctx, `the DeepSeek OCR request failed: ${error?.message ?? error}`)
      reply(502, { ok: false, error: `the DeepSeek OCR could not be reached: ${error?.message ?? error}` })
      return
    }
    if (!upstream.ok) {
      // 官方那句原文带得出去 (它不含令牌), 但先把令牌抹一遍
      const detail = await upstream.text().catch(() => '')
      const safe = detail.split(token).join('***').slice(0, 400)
      reply(502, {
        ok: false,
        status: upstream.status,
        error: `the DeepSeek OCR answered ${upstream.status}${safe === '' ? '' : `: ${safe}`}`,
      })
      return
    }
    let said = null
    try {
      said = await upstream.json()
    } catch (error) {
      reply(502, { ok: false, error: `the DeepSeek OCR answer could not be read: ${error?.message ?? error}` })
      return
    }
    // 识别开始之后状态码已经是 200, 失败装在正文里
    if (said?.error) {
      const message = String(said.error.message ?? 'the OCR did not finish')
      reply(502, { ok: false, error: `the DeepSeek OCR failed: ${message}` })
      return
    }
    const pages = lwOcrPages(said)
    if (pages.length === 0) {
      reply(502, { ok: false, error: 'the DeepSeek OCR read nothing in that file' })
      return
    }
    const answer = {
      ok: true,
      id: typeof said?.id === 'string' ? said.id : '',
      pageCount: pages.length,
      pages,
      purpose: typeof said?.purpose === 'string' ? said.purpose : LW_OCR_PURPOSE,
      source: from,
    }
    lwOcrCache.set(hash, answer)
    while (lwOcrCache.size > LW_OCR_CACHE_MAX) {
      const oldest = lwOcrCache.keys().next().value
      lwOcrCache.delete(oldest)
    }
    reply(200, { ...answer, deduped: false })
  }
}

/* ── DeepSeek 官方 TTS (2026-11-15, 2.8.1 #5) ───────────────────────────────── */

/**
 * 语音合成那条路由
 *
 * **为什么合成在宿主这一侧**: 官方接口要 `Authorization: Bearer <令牌>`, 而账号那枚令牌只活在宿主进程里
 * (dsh 的 `deepseekAccount`)。应用那边是明文偏好文件, 把令牌抄过去等于多一处要守的东西 —— 于是应用只
 * 把稿子交过来, 拿回去的是音频字节, **令牌一个字节都不外带**。设置页因此不需要地址栏与密钥框:
 * 选了这条引擎, 只要账号登录着就有声音
 */
const LW_TTS_ROUTE = '/lw-tts'

/** 官方那条接口 (`POST`, 整段合成): 与 `LwDeepseekSpeech.ENDPOINT` 必须是同一串 */
const LW_TTS_ENDPOINT = 'https://api.deepseek.com/v1/tools/tts'

/** 一次请求最多读这么多: 官方自己的上限是 64 KiB 正文 */
const LW_TTS_BODY_MAX = 64 * 1024

/** 官方一次最多 10,000 个计费字符 (应用那一侧切得比这狠, 这里再挡一次) */
const LW_TTS_TEXT_MAX = 10_000

/** 官方给的两个音色: `stella` 海星 (女声, 缺省) 与 `tide` 暗潮 (男声) */
const LW_TTS_VOICES = new Set(['stella', 'tide'])

/** 合成一句长稿要几十秒, 给足 (超时算这一趟失败, 应用那边会说没念成) */
const LW_TTS_TIMEOUT_MS = 90_000

/**
 * 这一趟用哪枚令牌
 *
 * 两条来源, 顺序是"账号优先":
 *  1. `deepseekAccount.resolveToken(端点)` —— 登录过就有, 就是"只要有登录状态即可用"那一条
 *  2. `credentials.resolve('DEEPSEEK_API_KEY')` —— 没登录但引导页填过一把 Key 的机器也能用
 *
 * 只返回令牌本身, **不返回来源里的任何别的东西**; 拿不到就回空串 (调用方据此说"还没登录")
 * @param ctx 宿主插件 context
 * @returns {Promise<{token: string, from: string}>} 令牌与它来自哪一条
 */
async function lwTtsToken(ctx) {
  const account = ctx.get(ACCOUNT_SEAM)
  if (account && typeof account.resolveToken === 'function') {
    try {
      const token = await account.resolveToken(LW_TTS_ENDPOINT)
      if (typeof token === 'string' && token !== '') return { token, from: 'account' }
    } catch (error) {
      warn(ctx, `the account token could not be read for speech: ${error?.message ?? error}`)
    }
  }
  const credentials = ctx.get('credentials')
  if (credentials && typeof credentials.resolve === 'function') {
    try {
      const key = await credentials.resolve(LW_ACCOUNT_KEY_REF)
      if (typeof key === 'string' && key !== '') return { token: key, from: 'key' }
    } catch {
      // 读不到就是没有: 下面那句"还没登录"已经说清了
    }
  }
  return { token: '', from: '' }
}

/**
 * `/lw-tts`: 收一段稿子, 回音频字节
 *
 * 只认回环两头、只收 POST、正文有上限; 成功时回的就是官方那一段音频 (Content-Type 照抄),
 * 失败回一段 JSON (`{"ok":false,"error":"…"}`) —— 应用那边把 `error` 逐字说给主人听
 * @param ctx 宿主插件 context
 * @returns node 的 `(req, res)` 处理函数
 */
function serveLwTts(ctx) {
  return async (req, res) => {
    const reply = (status, payload, headers) => {
      const text = JSON.stringify(payload)
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': String(Buffer.byteLength(text)),
        'Cache-Control': 'no-store',
        ...headers,
      })
      res.end(text)
    }
    if (req.method !== 'POST') {
      reply(405, { ok: false, error: 'only POST' })
      return
    }
    if (!lwLoopback(req.socket?.remoteAddress) || !lwLoopback(req.socket?.localAddress)) {
      reply(404, { ok: false, error: 'not found' })
      return
    }
    let raw = ''
    try {
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > LW_TTS_BODY_MAX) {
          reply(413, { ok: false, error: 'body too large' })
          return
        }
      }
    } catch (error) {
      reply(400, { ok: false, error: `unreadable body: ${error?.message ?? error}` })
      return
    }
    let body = null
    try {
      body = raw === '' ? {} : JSON.parse(raw)
    } catch {
      reply(400, { ok: false, error: 'bad json' })
      return
    }
    const text = typeof body?.text === 'string' ? body.text.trim() : ''
    if (text === '') {
      reply(400, { ok: false, error: 'there is nothing to say: the text is empty' })
      return
    }
    if (text.length > LW_TTS_TEXT_MAX) {
      reply(400, {
        ok: false,
        error: `the DeepSeek TTS takes at most ${LW_TTS_TEXT_MAX} characters at once, this one has ${text.length}`,
      })
      return
    }
    const asked = typeof body?.voice_id === 'string' ? body.voice_id.trim() : ''
    const voice = LW_TTS_VOICES.has(asked) ? asked : 'stella'
    const { token, from } = await lwTtsToken(ctx)
    if (token === '') {
      reply(401, {
        ok: false,
        signedIn: false,
        error: 'not signed in: sign in to the DeepSeek account in Luwi (or fill an API key) to use the'
          + ' official DeepSeek voice',
      })
      return
    }
    let upstream = null
    try {
      upstream = await fetch(LW_TTS_ENDPOINT, {
        method: 'POST',
        headers: { ...lwToolsAuthHeader(token, from), 'Content-Type': 'application/json' },
        // 与 `LwDeepseekSpeech.requestBody` 同一份字段: 官方那条认 text / voice_id / format /
        // filter_markdown, **没有语速参数** (它自己定节奏)
        body: JSON.stringify({ text, voice_id: voice, format: 'wav', filter_markdown: true }),
        signal: AbortSignal.timeout(LW_TTS_TIMEOUT_MS),
      })
    } catch (error) {
      warn(ctx, `the DeepSeek TTS request failed: ${error?.message ?? error}`)
      reply(502, { ok: false, error: `the DeepSeek TTS could not be reached: ${error?.message ?? error}` })
      return
    }
    if (!upstream.ok) {
      // 官方那句原文带得出去 (它不含令牌), 但先把令牌抹一遍: 上游若把请求头回显进错误里也只是空白
      const detail = await upstream.text().catch(() => '')
      const safe = detail.split(token).join('***').slice(0, 400)
      reply(502, {
        ok: false,
        status: upstream.status,
        error: `the DeepSeek TTS answered ${upstream.status}${safe === '' ? '' : `: ${safe}`}`,
      })
      return
    }
    let audio = null
    try {
      audio = Buffer.from(await upstream.arrayBuffer())
    } catch (error) {
      reply(502, { ok: false, error: `the DeepSeek TTS audio could not be read: ${error?.message ?? error}` })
      return
    }
    if (audio.length === 0) {
      reply(502, { ok: false, error: 'the DeepSeek TTS returned no audio' })
      return
    }
    res.writeHead(200, {
      'Content-Type': upstream.headers.get('content-type') ?? 'audio/wav',
      'Content-Length': String(audio.length),
      'Cache-Control': 'no-store',
      'X-Lw-Token-Source': from,
    })
    res.end(audio)
  }
}

/** 图: `Content-Type` 按扩展名给 (贴纸目录只认这一张表) */const LW_OUT_IMAGE_TYPES = Object.freeze({
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
})

/** 能在门户里当文本预览的那几种 (预读上限见 `LW_OUT_TEXT_MAX`) */
const LW_OUT_TEXT_TYPES = Object.freeze({
  txt: 'text/plain; charset=utf-8',
  md: 'text/plain; charset=utf-8',
  csv: 'text/plain; charset=utf-8',
  log: 'text/plain; charset=utf-8',
  json: 'application/json; charset=utf-8',
})

/**
 * 门户那张预览窗里要自己解的 Office (2026-11-09 主人: "docx，pptx 等办公文件能在预览界面里显示")
 *
 * 宿主这里只把字节原样交出去, 解的是页面那一侧 (`lw-docx-preview` 的 `renderOffice`: docx-preview
 * 对 docx, 自己解 OOXML 对 pptx / xlsx)。**doc / ppt / xls 那三个老二进制格式不在这一张表里** ——
 * 页面解不开, 走的是"交给系统里的应用"那条窄通道, 不在这里假装读得出来
 */
const LW_OUT_OFFICE_TYPES = Object.freeze({
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
})

/**
 * 只服务这几张表里有的类型 (2026-11-09 主人: "点击文件名后弹出预览窗口")
 *
 * 图与文本之外还认 `pdf` 与三个 Office —— pdf 交给 WebView 自己画; Office 的字节原样给页面,
 * 门户那一侧自己解 (解不动就照实说, 见 `openPreview`)。zip 这类仍然取不到: 没有能看的东西
 */
const LW_OUT_TYPES = Object.freeze({
  ...LW_OUT_IMAGE_TYPES,
  ...LW_OUT_TEXT_TYPES,
  pdf: 'application/pdf',
  ...LW_OUT_OFFICE_TYPES,
})

/** 文本预览一次最多回多少字节 (页面里只显示这么多, 再多也不是"看一眼") */
const LW_OUT_TEXT_MAX = 256 * 1024

/**
 * Office 一次最多回多少字节
 *
 * 页面那一侧的解码闸是 10 MB (`presets/docx-preview` 的 `MAX_BYTES`); 这里留一指宽, 多出来的
 * 那部分由页面说"太大", 而超出这张表的直接 413 —— **不把几十 MB 读进内存再说不行**
 */
const LW_OUT_OFFICE_MAX = 12 * 1024 * 1024

/** 上面那三个 MIME 的集合 (热路径上只判一次, 不做字符串比较) */
const LW_OUT_OFFICE_SET = new Set(Object.values(LW_OUT_OFFICE_TYPES))

/** 回环的两头都认这几种写法 (Linux 上 127.0.0.1 可能以 `::ffff:` 那种形态出现) */
function lwLoopback(address) {
  const text = String(address ?? '')
  return text === '127.0.0.1' || text === '::1' || text === '::ffff:127.0.0.1'
}

/**
 * 这一条请求的 `Host` 头是不是本机 (2026-11-28, R7-③)
 *
 * **只判回环地址不够**: 开着「局域网访问」时, 同网段的人也能连上宿主, 而 `/lw-out` 那条前缀
 * 只认"两端都是回环"—— 反代 / DNS rebinding 之后这条判据会被绕开. 所以再认一次 `Host`:
 * 只允许 `127.0.0.1[:port]` / `localhost[:port]` / `[::1][:port]`.
 *
 * 判据与同步插件里 `lib/loopback.mjs` 的 `isLocalRequest` 同一套写法, 这里不另起一份规则
 */
function lwLocalHost(req) {
  const host = String(req?.headers?.host ?? '').trim().toLowerCase()
  if (host === '') return false
  return /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/u.test(host)
}

/**
 * 主人从门户传上来的那一片 (`<工作区>/lw-in`)
 *
 * 与 `PortalBridge.portalStash` 落的**同一个目录** (那一侧是 `Workspace.resolve().directory + lw-in`):
 * 宿主进程的 `HOME` 与 cwd 都是工作区根 (与 [channelWorkspace] 同一条约定), 所以这里只取根下一个名字
 */
function lwInDir() {
  // 2026-11-30 (2.8.1 终端收发): 电脑发来的图与文件落在 `$DSH_HOME/lw-in`, 而这条路由从前按
  // `$HOME/lw-in` 找 —— 安卓上 `$HOME` 是继承来的怪值 (`C:Users30216`), 于是一律 404,
  // 门户只剩一行路径。两条根都留着: 桌面版的 `+` 传上来那几份仍在工作区根的 `lw-in/`
  const candidates = []
  const dshHome = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : ''
  if (dshHome !== '') candidates.push(join(dshHome, 'lw-in'))
  const home = typeof process.env.HOME === 'string' ? process.env.HOME.trim() : ''
  if (home !== '') candidates.push(join(home, 'lw-in'))
  candidates.push(join(process.cwd(), 'lw-in'))
  return candidates
}

/**
 * `/lw-out/assets/…` 的处理: 只读, 只回环, 只认 `assets/` 下面那几张图
 *
 * **它没有鉴权, 这条写在明处**: 路由与 GUI 同一个端口。所以两道判据都查同一件事 —— 连接的两头都得是
 * 回环。打开「局域网访问」(`--host 0.0.0.0 --allow-lan`) 时, 同网段任何设备只要猜到
 * `/lw-out/assets/<sessionId>/<seq>-<name>.png` 就能拉走她发过的所有图, 而图里可能是刚截的屏;
 * 而门户自己走的是 127.0.0.1, 这一道对它没有任何影响
 */
async function serveLwOut(req, res) {
  const reply = (status, body, headers) => {
    res.writeHead(status, headers ?? { 'Cache-Control': 'no-store' })
    res.end(req.method === 'HEAD' ? '' : body)
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    // `/lw-out/` 这个前缀不给任何写方法
    reply(405, 'only GET and HEAD', { 'Cache-Control': 'no-store', Allow: 'GET, HEAD' })
    return
  }
  if (!lwLoopback(req.socket?.remoteAddress) || !lwLoopback(req.socket?.localAddress) || !lwLocalHost(req)) {
    // 对局域网上的人来说这条前缀就是不存在 (一个字都不解释)
    reply(404, 'not found')
    return
  }
  let pathname = ''
  try {
    pathname = decodeURIComponent(new URL(String(req.url ?? '/'), 'http://127.0.0.1').pathname)
  } catch {
    reply(400, 'bad path')
    return
  }
  const prefix = `${LW_OUT_ROUTE}/`
  if (!pathname.startsWith(prefix)) {
    reply(404, 'not found')
    return
  }
  const rel = pathname.slice(prefix.length)
  /**
   * 回一段字节
   *
   * 文本类只给前 [LW_OUT_TEXT_MAX] 字节, 并带一个 `X-Lw-Truncated` 头 —— 门户照它说"后面还有,
   * 没全显示"; 图与 pdf 原样回。文件名带 `seq`, 天然不变, 于是缓存可以给满
   */
  const serveFile = (type, body) => {
    // Office: 超过 12 MB 直接 413 —— 页面按"文件太大"照实说, 不把几十 MB 读进来再解
    if (LW_OUT_OFFICE_SET.has(type) && body.length > LW_OUT_OFFICE_MAX) {
      reply(413, 'too large', { 'Cache-Control': 'no-store', 'X-Lw-Too-Large': '1' })
      return
    }
    const isText = type.startsWith('text/') || type.startsWith('application/json')
    const cut = isText && body.length > LW_OUT_TEXT_MAX
    const slice = cut ? body.subarray(0, LW_OUT_TEXT_MAX) : body
    const headers = {
      'Content-Type': type,
      'Content-Length': String(slice.length),
      'Cache-Control': 'private, max-age=31536000, immutable',
    }
    if (cut) headers['X-Lw-Truncated'] = '1'
    reply(200, slice, headers)
  }
  if (rel.startsWith('stickers/')) {
    // 她贴在球上那张小图 (2026-11-08): 行里只有表情的**名字** (`开心`), 没有扩展名 —— 所以这里按
    // 裸名字在 `lw/stickers` 里找一个; 找不到就 404, 门户那侧退回那行「（表情：名字）」
    const wanted = rel.slice('stickers/'.length)
    const dir = lwOutDir()
    if (dir === null || wanted === '' || wanted.includes('..') || wanted.includes('\\') || wanted.includes('/')) {
      reply(404, 'not found')
      return
    }
    const folder = join(dirname(dir), 'stickers')
    const direct = join(folder, wanted)
    let target = null
    const directType = LW_OUT_IMAGE_TYPES[wanted.slice(wanted.lastIndexOf('.') + 1).toLowerCase()]
    if (directType !== undefined && existsSync(direct)) {
      target = direct
    } else {
      const names = await readdir(folder).catch(() => [])
      const found = names.find((one) => {
        const dot = one.lastIndexOf('.')
        if (dot <= 0) return false
        if (one.slice(0, dot) !== wanted) return false
        return LW_OUT_IMAGE_TYPES[one.slice(dot + 1).toLowerCase()] !== undefined
      })
      if (found !== undefined) target = join(folder, found)
    }
    if (target === null) {
      reply(404, 'not found')
      return
    }
    const type = LW_OUT_IMAGE_TYPES[target.slice(target.lastIndexOf('.') + 1).toLowerCase()]
    const body = await readFile(target).catch(() => null)
    if (body === null) {
      reply(404, 'not found')
      return
    }
    serveFile(type, body)
    return
  }
  if (rel.startsWith('in/')) {
    // 主人从门户 `+` 传上来的那一份 (2026-11-09): 落在工作区 `lw-in/`, 名字就是 basename。
    // 要这一条是因为会话里只留 attachment 引用 —— 门户拿不回自己发过的那些字节, 于是自己发过的
    // 图与文件都从这一条画回来
    const wanted = rel.slice('in/'.length)
    const roots = lwInDir()
    if (wanted === '' || wanted.includes('..') || wanted.includes('\\') || wanted.includes('/')) {
      reply(404, 'not found')
      return
    }
    const dot = wanted.lastIndexOf('.')
    const type = dot > 0 ? LW_OUT_TYPES[wanted.slice(dot + 1).toLowerCase()] : undefined
    if (type === undefined) {
      reply(404, 'not found')
      return
    }
    // 2026-11-30: 几条根按顺序找 (先 `$DSH_HOME/lw-in`, 再 `$HOME/lw-in`, 最后 cwd 那条);
    // 命中第一条存在的就是它, 一条都没有才 404
    let found = null
    for (const root of roots) {
      const absolute = resolve(join(root, wanted))
      if (!absolute.startsWith(`${resolve(root)}${sep}`)) continue
      const info = await stat(absolute).catch(() => null)
      if (info === null || !info.isFile()) continue
      found = absolute
      break
    }
    if (found === null) {
      reply(404, 'not found')
      return
    }
    const body = await readFile(found).catch(() => null)
    if (body === null) {
      reply(404, 'not found')
      return
    }
    serveFile(type, body)
    return
  }
  if (!rel.startsWith('assets/') || rel.includes('..') || rel.includes('\\') || rel.includes('\u0000')) {
    reply(404, 'not found')
    return
  }
  const dot = rel.lastIndexOf('.')
  const type = dot > 0 ? LW_OUT_TYPES[rel.slice(dot + 1).toLowerCase()] : undefined
  if (type === undefined) {
    reply(404, 'not found')
    return
  }
  const dir = lwOutDir()
  if (dir === null) {
    reply(404, 'not found')
    return
  }
  const root = `${resolve(join(dir, 'assets'))}${sep}`
  const absolute = resolve(join(dir, rel))
  if (!absolute.startsWith(root)) {
    reply(404, 'not found')
    return
  }
  const info = await stat(absolute).catch(() => null)
  if (info === null || !info.isFile()) {
    // 被清理规则删掉的那几张也走这里: 门户的 onerror 照实画「图没取到」
    reply(404, 'not found')
    return
  }
  const body = await readFile(absolute).catch(() => null)
  if (body === null) {
    reply(404, 'not found')
    return
  }
  serveFile(type, body)
}

/**
 * `/lw-recall` 的处理: 只读、只回环, 回一段「上次会话回顾」的正文
 *
 * 判据与 [serveLwOut] 同一套 (两头都得是回环 + `Host` 得是本机), 理由更硬: 这一条回的是**整段私人对话**
 * 而不是几张图. 只认 `GET` / `HEAD`, 一个字节都不写盘 (附件只留一句「（图）」)
 *
 * 参数:
 *   - `exclude` 刚开的那一场 (回顾不能是它自己)
 *   - `fresh`   `1` = 只有那边"还没发过话"才回正文 (这一场已经在聊了, 就不用再垫一段历史)
 *
 * **失败一律回空段**: 门户那一侧拿不到就照发, 不许因为回顾把一句人话卡住
 */
async function serveLwRecall(ctx, req, res) {
  const reply = (status, payload, headers) => {
    const body = JSON.stringify(payload)
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(headers ?? {}),
    })
    res.end(req.method === 'HEAD' ? '' : body)
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    reply(405, { block: '' }, { Allow: 'GET, HEAD' })
    return
  }
  if (!lwLoopback(req.socket?.remoteAddress) || !lwLoopback(req.socket?.localAddress) || !lwLocalHost(req)) {
    // 对局域网上的人来说这条前缀就是不存在 (一个字都不解释)
    reply(404, { block: '' })
    return
  }
  let query = null
  try {
    query = new URL(String(req.url ?? '/'), 'http://127.0.0.1').searchParams
  } catch {
    reply(400, { block: '' })
    return
  }
  const exclude = String(query.get('exclude') ?? '').trim()
  const fresh = String(query.get('fresh') ?? '') === '1'
  // `from` 是页面在 `portalBind` **之前**读到的账本那一场: 那一场才是"刚才在聊的那一场",
  // 比"会话表里最近一场"更准 (portalBind 会把账本改成本场)
  const from = String(query.get('from') ?? '').trim()
  try {
    const items = await sessionSummaries(ctx)
    // `fresh=1` 时先问一句"这一场发过话没有": 发过就不带 (老对话里的第二条不该再垫一段历史)
    if (fresh && exclude !== '') {
      if (summarySaid(items, exclude)) {
        // 读数 (真机验收要看得出"为什么这次没垫"): 这一场已经在聊了, 不再垫一段历史
        console.log(`luwi-channel: recall skipped for ${exclude} (that conversation already has words)`)
        reply(200, { block: '', rows: 0 })
        return
      }
    }
    const target = from !== '' && from !== exclude && summarySaid(items, from) ? from : ''
    const block = await sessionRecallBlock(ctx, { exclude, target, stageAssets: false })
    reply(200, { block, rows: block === '' ? 0 : Math.max(0, block.split('\n').length - 2) })
  } catch (error) {
    console.warn(`luwi-channel: the recall route failed: ${error?.message ?? error}`)
    reply(200, { block: '', rows: 0 })
  }
}

/**
 * `/lw-turn` 的处理: 只读、只回环, 回"这一句的附注"那一段 (2026-12-13)
 *
 * 与 [serveLwRecall] 同一套判据, 理由也一样: 这一段里有他不日记下的情绪与关系读数, 上了局域网
 * 就等于把那些读数递出去。参数只要一个 `session` (这一句落在哪一场), 拿不到也不影响回一段
 *
 * **失败一律回空段**: 门户那侧拿不到就只发原话, 不许因为附注把一句人话卡住
 */
async function serveLwTurn(ctx, req, res) {
  const reply = (status, payload, headers) => {
    const body = JSON.stringify(payload)
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(headers ?? {}),
    })
    res.end(req.method === 'HEAD' ? '' : body)
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    reply(405, { block: '' }, { Allow: 'GET, HEAD' })
    return
  }
  if (!lwLoopback(req.socket?.remoteAddress) || !lwLoopback(req.socket?.localAddress) || !lwLocalHost(req)) {
    // 对局域网上的人来说这条前缀就是不存在 (一个字都不解释)
    reply(404, { block: '' })
    return
  }
  const session = (() => {
    try {
      return String(new URL(String(req.url ?? '/'), 'http://127.0.0.1').searchParams.get('session') ?? '').trim()
    } catch {
      return ''
    }
  })()
  try {
    // 情绪与关系那五格 (判断面板): 主动场那一侧是从 [affectBlockOf] 里带出来的, 门户这一条
    // 单独读一份 —— 主人 2026-12-13: 两种情况都要有
    let manners = ''
    try {
      manners = emotion.affectSettingsLine(await readSimAffect())
    } catch (error) {
      console.warn(`luwi-channel: the affect settings line was not built: ${error?.message ?? error}`)
    }
    let boundaries = ''
    try {
      boundaries = emotion.softBoundaryBlock(await readBoundaries())
    } catch (error) {
      console.warn(`luwi-channel: the soft boundary block was not built: ${error?.message ?? error}`)
    }
    const summaryPath = await exploreLatestSummary().catch(() => '')
    const block = portalTurnLine({ summaryPath, manners, boundaries })
    reply(200, { block, chars: Array.from(block).length })
    console.log(`luwi-channel: the portal note ${Array.from(block).length} chars into ${session || '(unknown)'}`)
  } catch (error) {
    console.warn(`luwi-channel: the turn note route failed: ${error?.message ?? error}`)
    reply(200, { block: '' })
  }
}

/* ── 她会占多少地方: 按场封顶 + 总字节兜底 (方案 §4.5) ────────────────────── */

/** 留最近几场 (jsonl 与它的 `assets/<id>/` 同进同出) */
const LW_OUT_KEEP_SESSIONS = 10

/** 再叠一条总字节上限兜底 (`keepInboxBytes` 那个思路) */
const LW_OUT_MAX_BYTES = 512 * 1024 * 1024

/**
 * 清一次 `lw/out`: 只删**最旧那几场**的 jsonl 与它的图目录, 且只在超过上限时动手
 *
 * 删掉之后 jsonl 里那些 `rel` 会 404, 而门户的 `onerror` 已经画「图没取到」—— 那正是要的: "她说过的
 * 图没了"与"图没传上来"是两件事, 界面上得分得开 (所以不把 onerror 改成静默)
 */
async function lwOutSweep() {
  const dir = lwOutDir()
  if (dir === null) return
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const sessions = []
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue
    const path = join(dir, entry.name)
    const info = await stat(path).catch(() => null)
    if (info === null) continue
    sessions.push({ id: entry.name.slice(0, -'.jsonl'.length), path, at: info.mtimeMs, bytes: info.size })
  }
  if (sessions.length === 0) return
  sessions.sort((a, b) => b.at - a.at)
  const assetsDir = join(dir, 'assets')
  const sizeOf = async (path) => {
    const info = await stat(path).catch(() => null)
    if (info === null) return 0
    if (info.isFile()) return info.size
    if (!info.isDirectory()) return 0
    const inner = await readdir(path, { withFileTypes: true }).catch(() => [])
    let total = 0
    for (const one of inner) total += await sizeOf(join(path, one.name))
    return total
  }
  let total = 0
  for (const one of sessions) total += one.bytes + (await sizeOf(join(assetsDir, one.id)))
  const doomed = []
  for (let index = 0; index < sessions.length; index += 1) {
    const one = sessions[index]
    const bytes = one.bytes + (await sizeOf(join(assetsDir, one.id)))
    const overCount = index >= LW_OUT_KEEP_SESSIONS
    const overBytes = total > LW_OUT_MAX_BYTES
    if (!overCount && !overBytes) continue
    doomed.push(one)
    total -= bytes
  }
  for (const one of doomed) {
    await rm(join(assetsDir, one.id), { recursive: true, force: true }).catch(() => {})
    await rm(one.path, { force: true }).catch(() => {})
    lwOutMarks.delete(one.path)
    console.warn(`luwi-channel: lw/out dropped the oldest session ${one.id} (keeping ${LW_OUT_KEEP_SESSIONS})`)
  }
}

/* ── 她发的那一张图 (方案 §4.2–4.3) ──────────────────────────────────────── */

/** 认的扩展名 (写侧只认这几个, 一律按小写重写) */
const LW_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif'])

/** 单张上限: 超过就拒收, 并说清是哪一张、多大 */
const LW_IMAGE_MAX_BYTES = 20 * 1024 * 1024

/**
 * 她能递过来的那些文档 (2026-11-09 主人: "agent 也可以发文件, 只显示文件名")
 *
 * 与门户 `<input accept>` 那一串对齐, 少去 `apk` —— 那不是"给她看的东西"; 落盘与图片同一条路
 * (`assets/<id>/<seq>-<name>`), 于是预览也走同一条只读路由
 */
const LW_FILE_EXTS = new Set([
  'pdf', 'txt', 'md', 'json', 'csv', 'log',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'zip',
])

/** 一份文件的上限: 与图同一个数, 再大就不该走对话层 */
const LW_FILE_MAX_BYTES = 20 * 1024 * 1024

/** 一次最多一张 (persona 那一条也是这么写的, 这里兜住"模型硬塞") */
const LW_IMAGE_MAX_PER_CALL = 1

/**
 * 从文件头读出宽高 (png / gif / jpeg / webp), 读不出回 null
 *
 * **为什么不引 `sharp`**: 这个宿主是随包发到手机上的 dsh 树, 里面没有那个原生模块。宽高只用来让
 * 门户按比例留位, 于是自己读二十几个字节就够, 不必为它加一个依赖
 */
function lwImageSize(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) return null
  if (buffer.readUInt32BE(0) === 0x89504e47) {
    return { w: buffer.readUInt32BE(16), h: buffer.readUInt32BE(20) }
  }
  if (buffer.toString('ascii', 0, 4) === 'GIF8') {
    return { w: buffer.readUInt16LE(6), h: buffer.readUInt16LE(8) }
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset += 1
        continue
      }
      const marker = buffer[offset + 1]
      if (marker === 0xff) {
        offset += 1
        continue
      }
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2
        continue
      }
      const length = buffer.readUInt16BE(offset + 2)
      const isFrame = marker >= 0xc0 && marker <= 0xcf
        && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
      if (isFrame) return { w: buffer.readUInt16BE(offset + 7), h: buffer.readUInt16BE(offset + 5) }
      if (length < 2) break
      offset += 2 + length
    }
    return null
  }
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    const kind = buffer.toString('ascii', 12, 16)
    if (kind === 'VP8X' && buffer.length >= 30) {
      return { w: 1 + buffer.readUIntLE(24, 3), h: 1 + buffer.readUIntLE(27, 3) }
    }
    if (kind === 'VP8 ' && buffer.length >= 30) {
      return { w: buffer.readUInt16LE(26) & 0x3fff, h: buffer.readUInt16LE(28) & 0x3fff }
    }
    if (kind === 'VP8L' && buffer.length >= 25) {
      const bits = buffer.readUInt32LE(21)
      return { w: 1 + (bits & 0x3fff), h: 1 + ((bits >> 14) & 0x3fff) }
    }
  }
  return null
}

/* ── 她攒的表情 (2026-11-10) ────────────────────────────────────────────────
 *
 * 主人 2026-11-07: "能让 luwi 发表情包更具人味"; 2026-11-10 补上中间那一环 —— 一条把网上的图
 * **下进 `lw/stickers`** 的路。原来 `lw_sticker` 只有 list / say, 素材全靠主人自己往目录里放;
 * 而 `lw_download` 落的是系统下载目录 (共享存储), 拿不到 app 私有目录
 */

/** 表情单张上限的**缺省** (设置 → 活动 → 更多设置 → 表情 能改, 与 `SimSetting.Default.STICKER_MAX_MB` 同一个数) */
const STICKER_MAX_BYTES = 2 * 1024 * 1024

/** 那一页给的范围 (MB): 与 `SimSetting.STICKER_MB_RANGE` 逐字相同 */
const STICKER_MB_RANGE = [1, 20]

/** 目录里最多几张的**缺省** (设置里能改) 与它的范围: 与 `SimSetting` 那两个数同一个口径 */
const STICKER_MAX_COUNT = 200
const STICKER_COUNT_RANGE = [20, 500]

/** 目录体积上限 (张数那一条由设置给): 两份加起来是"别把 app 私有目录撑满"的最后一道 */
const STICKER_DIR_MAX_BYTES = 40 * 1024 * 1024

/** 一趟下载最多等多久 */
const STICKER_FETCH_TIMEOUT_MS = 8000

/** 目录里认的那几种 (与 `lw_say` 的 sticker、门户那份白名单同一个集合) */
const STICKER_FILE_OK = /\.(png|gif|webp|jpg|jpeg)$/i

/** 名字认的字符: 与 `lw_say` 那条"带路径的名字不认"同一纪律 */
const STICKER_NAME_OK = /^[\w\u4e00-\u9fa5-]{1,24}$/u

/**
 * 表情的标签与使用账落这一个文件 (2026-11-15)
 *
 * 它躺在同一个目录里, 但 `STICKER_FILE_OK` 只认图, 所以既不会被当成一张表情, 也不占张数
 */
const STICKER_TAG_FILE = 'tags.json'

/** 一张表情最多记几条标签 (再多就没人读了) */
const STICKER_TAG_MAX = 6

/** 标签本身认的字符: 比名字宽一点 (允许更短), 但同样不许空白与斜杠 */
const STICKER_TAG_OK = /^[\w\u4e00-\u9fa5-]{1,12}$/u

/** 提示词摘要里最多列几张 (库再大也不能把每一步的提示词撑爆) */
const STICKER_PROMPT_LIMIT = 30

/** `lw_stickers` 那个提示词变量的缓存 (组提示词每一步都求值, 而目录不是每步都变) */
const stickerPromptCache = { at: 0, key: '', text: '' }

/** 贴表情的密度缺省: 大约每 4 条话一张 (与 `SimSetting.Default.STICKER_EVERY_N` 同一个数) */
const STICKER_EVERY_N = 4

/** 那一格的范围: 0 = 不贴 (与 `SimSetting.STICKER_EVERY_RANGE` 逐字相同) */
const STICKER_EVERY_RANGE = [0, 20]

/**
 * 一张图的真身是什么 (按**魔数**判, 不信 URL 后缀)
 *
 * 后缀是调用方随手写的, 而解码器只认字节 —— 一张 `.png` 名义的 jpeg 落进目录之后, `BallStickers`
 * 照着 `.png` 去解会得到空图, 而盘上看不出哪里错了
 *
 * @returns `png` / `jpg` / `gif` / `webp`, 认不出来回空串
 */
function stickerExtOf(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return ''
  if (buffer.readUInt32BE(0) === 0x89504e47) return 'png'
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg'
  if (buffer.toString('ascii', 0, 4) === 'GIF8') return 'gif'
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  return ''
}

/**
 * 这一张叫什么 (纯函数): 名字里的扩展名不要, 只留 `[\w 汉字 -]`, 最多 24 字
 *
 * @param rawName 调用方给的名字 (可选)
 * @param url 下载地址: 名字缺省时取它的 basename
 * @returns 合法的名字; 不合法 (带斜杠 / 点 / 空格 / 太长) 回空串, 由调用方拒掉
 */
function stickerNameOf(rawName, url) {
  let raw = String(rawName ?? '').trim()
  if (raw === '') {
    let pathname = ''
    try {
      pathname = new URL(String(url ?? '')).pathname
    } catch {
      return ''
    }
    raw = pathname.split('/').filter(Boolean).pop() ?? ''
    try {
      raw = decodeURIComponent(raw)
    } catch {
      // 百分号写坏了就按原样去筛, 反正下面那一道还会拦
    }
  }
  const dot = raw.lastIndexOf('.')
  const stem = (dot > 0 ? raw.slice(0, dot) : raw).trim()
  return STICKER_NAME_OK.test(stem) ? stem : ''
}

/** 文件名去掉扩展名、压小写 —— 检索与打标签都按它比 */
function stickerStemOf(name) {
  const raw = String(name ?? '').trim()
  const dot = raw.lastIndexOf('.')
  return (dot > 0 ? raw.slice(0, dot) : raw).toLowerCase()
}

/**
 * 双向包含: 短的这一头至少两个字 (2026-11-15)
 *
 * 不加这条, 名字叫 `a` 的那张就会命中任何带 a 的词 ("happy"), 而一张叫 `开心` 的图反而找不到
 * `不开心` —— 两个方向都是错的, 只是错法不同
 */
function stickerWordHit(hay, needle) {
  const a = String(hay ?? '').trim().toLowerCase()
  const b = String(needle ?? '').trim().toLowerCase()
  if (a === '' || b === '') return false
  if (a.includes(b)) return true
  return b.includes(a) && a.length >= 2
}

/**
 * 调用方给的标签 (数组或一句串) → 干净的几条 (纯函数)
 *
 * 切分按空格 / 逗号 / 顿号 / 竖线: 她写 `tags: ["开心","赞"]` 与写 `"开心 赞"` 都收
 */
function stickerTagsOf(raw) {
  const list = Array.isArray(raw) ? raw : String(raw ?? '').split(/[\s,,;;、，；|/]+/u)
  const out = []
  for (const one of list) {
    const tag = String(one ?? '').trim()
    if (tag === '' || !STICKER_TAG_OK.test(tag)) continue
    if (!out.includes(tag)) out.push(tag)
    if (out.length >= STICKER_TAG_MAX) break
  }
  return out
}

/**
 * 从一库里挑一张 (纯函数): 名字逐字相同 → 标签命中 → 名字里带着这个词
 *
 * 多张命中**随机一张**: 同一句情绪词对得上好几张是常态, 每次都取第一张等于库里只有一张 ——
 * 而她老贴同一张比不贴更像假人 (这是 sticker-mcp 的 send_sticker 那条路教的)
 *
 * @param entries `[{ name, tags }]`
 * @param query 情绪 / 场景词, 或者准确文件名
 * @param rand 注入随机源, 判据里给固定值
 * @returns 命中的那一条; 一张都对不上回 null
 */
function pickSticker(entries, query, rand = Math.random) {
  const q = String(query ?? '').trim().toLowerCase()
  if (q === '') return null
  const list = (Array.isArray(entries) ? entries : []).filter((one) => one && one.name)
  if (list.length === 0) return null
  const choose = (hits) => hits[Math.min(hits.length - 1, Math.floor(Math.max(0, rand()) * hits.length))]
  const exact = list.filter((one) => String(one.name).toLowerCase() === q || stickerStemOf(one.name) === q)
  if (exact.length > 0) return choose(exact)
  const byTag = list.filter((one) => (Array.isArray(one.tags) ? one.tags : [])
    .some((tag) => stickerWordHit(tag, q)))
  if (byTag.length > 0) return choose(byTag)
  const byName = list.filter((one) => stickerWordHit(stickerStemOf(one.name), q))
  return byName.length > 0 ? choose(byName) : null
}

/** 落盘那一份的归一化 (纯函数): 坏值当没有, 但名字那一层保留 —— 读坏了不该把整本账作废 */
function stickerTagMapOf(parsed) {
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const out = {}
  for (const [name, value] of Object.entries(parsed)) {
    if (typeof name !== 'string' || name === '') continue
    if (value === null || typeof value !== 'object' || Array.isArray(value)) continue
    out[name] = {
      tags: stickerTagsOf(value.tags),
      used: Math.max(0, Math.round(Number(value.used) || 0)),
      lastUsedAt: Math.max(0, Number(value.lastUsedAt) || 0),
    }
  }
  return out
}

/** 标签与使用账 (异步): 没有这一份 / 读坏了都当"还没有标签", 不阻断贴表情 */
async function readStickerTags(folder) {
  try {
    const text = await readFile(join(folder, STICKER_TAG_FILE), 'utf8')
    return stickerTagMapOf(JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text))
  } catch {
    return {}
  }
}

/** 提示词变量那一侧只能同步读 (每一步组提示词都求值) */
function readStickerTagsSync(folder) {
  try {
    const text = readFileSync(join(folder, STICKER_TAG_FILE), 'utf8')
    return stickerTagMapOf(JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text))
  } catch {
    return {}
  }
}

/** 写回标签账 (原子写): 失败只回 false —— 记不上账不该让这一张贴不出去 */
async function writeStickerTags(folder, map) {
  try {
    await mkdir(folder, { recursive: true })
    const temporary = temporaryName(join(folder, STICKER_TAG_FILE))
    await writeFile(temporary, `${JSON.stringify(map, null, 2)}\n`, 'utf8')
    await rename(temporary, join(folder, STICKER_TAG_FILE))
    return true
  } catch {
    return false
  }
}

/** 目录里的表情 + 标签 + 次数 (list / 检索 / 提示词摘要共用这一处读) */
async function stickerEntriesOf(folder) {
  const names = await readdir(folder).then(
    (list) => list.filter((one) => STICKER_FILE_OK.test(one)).sort((a, b) => a.localeCompare(b, 'zh')),
    () => [],
  )
  const tags = await readStickerTags(folder)
  return names.map((name) => ({
    name,
    tags: tags[name]?.tags ?? [],
    used: tags[name]?.used ?? 0,
    lastUsedAt: tags[name]?.lastUsedAt ?? 0,
  }))
}

/** 记一次"贴出去了": 次数 +1 (账写不进去也不影响这一句已经发出去了) */
async function markStickerUsed(folder, name) {
  const map = await readStickerTags(folder)
  const before = map[name] ?? { tags: [], used: 0, lastUsedAt: 0 }
  map[name] = { tags: before.tags, used: before.used + 1, lastUsedAt: Date.now() }
  await writeStickerTags(folder, map)
}

/**
 * 贴表情的密度那一句 (设置 → 活动 → 更多设置 → 表情 → 多久贴一张)
 *
 * 光有"怎么贴"没有"多久贴一张", 模型就只会把它当装饰 (2026-11-15 主人: 概率太小)
 */
function stickerMoodLine(everyN) {
  const n = Math.max(0, Math.min(200, Math.round(Number(everyN) || 0)))
  if (n === 0) return '这一场主人把表情关掉了: 不要贴表情'
  if (n <= 2) return `主人把密度调高了: 大约每 ${n} 条话就可以贴一张, 接梗 / 应和 / 吐槽都能来一张`
  if (n <= 4) return `大约每 ${n} 条话贴一张就够; 对方先发表情、或者正玩得热闹时可以连贴两张`
  return `大约每 ${n} 条话才贴一张: 宁可不贴, 也不要每条都配一张图`
}

/**
 * 还没标签的那几张 (2026-11-16 主人: "使用表情包时列出没有标签的图, 有就顺便标上")
 *
 * 为什么它值得单独一处: 一张叫 `1000026655.jpg` 的图没有标签时, 对"情绪词检索"等于不存在 ——
 * 只有准确文件名找得到它, 而她下一轮多半已经忘了那个流水号
 */
function stickerUntaggedOf(entries) {
  return (Array.isArray(entries) ? entries : [])
    .filter((one) => (Array.isArray(one.tags) ? one.tags : []).length === 0)
}

/** 未标名单压成一行 (`a.jpg / b.png`, 超过 limit 张就 `+N`); 都标了回空串 */
function stickerUntaggedText(entries, limit = 6) {
  const list = stickerUntaggedOf(entries)
  if (list.length === 0) return ''
  const names = list.slice(0, Math.max(1, limit)).map((one) => one.name).join(' / ')
  return list.length > limit ? `${names} 等 ${list.length} 张` : names
}

/** 目录里那几张压成一行 (提示词摘要与回执共用): `开心（开心/赞·用过3次） / 无语 / 晚安` */
function stickerCatalogText(entries, limit = STICKER_PROMPT_LIMIT) {
  const list = (Array.isArray(entries) ? entries : []).slice(0, Math.max(1, limit))
  return list.map((one) => {
    const bits = []
    if (Array.isArray(one.tags) && one.tags.length > 0) bits.push(one.tags.join('/'))
    if (Number(one.used) > 0) bits.push(`用过${one.used}次`)
    const stem = stickerStemOf(one.name)
    return bits.length > 0 ? `${stem}（${bits.join('·')}）` : stem
  }).join(' / ')
}

/**
 * 把 `lw_say` 收到的 sticker 参数变成一个真文件名 (2026-11-15)
 *
 * 原来只认 `lw_sticker op=list` 印出来的那一串名字: 她要先列一次目录, 再逐字抄一个; 抄错一个字宿主
 * 也不报错 (那道闸只拦路径), 落下一行谁都画不出来的 sticker —— 门户退成灰字, 她那边毫无反馈, 于是
 * 下一次干脆不贴了
 *
 * @param query 准确文件名 / 去掉扩展名的名字 / 一句情绪或场景词
 * @returns 目录里命中那一条 (`{ name, tags, used }` —— 回执要按 `tags` 判断"要不要顺手标一下")
 * @throws 库里是空的, 或者一张都对不上 (报错里带上库里有什么)
 */
async function resolveStickerForSay(query) {
  const home = process.env.DSH_HOME
  if (!home) throw new Error('this profile has no DSH_HOME, so there are no stickers to put up')
  const folder = join(home, 'lw', 'stickers')
  const entries = await stickerEntriesOf(folder)
  if (entries.length === 0) {
    throw new Error(`she has no stickers yet: ${folder} is empty - lw_sticker op=fetch saves one from`
      + ' an https link')
  }
  const hit = pickSticker(entries, query)
  if (hit !== null) return hit
  throw new Error(`nothing matched "${query}": the folder has ${stickerCatalogText(entries)}`
    + ' - give one of those, a shorter mood word, or lw_sticker op=fetch a new picture')
}

/**
 * 把模型给的那一份**复制**进 `out/assets/<sessionId>/<seq>-<name>.<ext>`, 返回行里要写的那几个字段
 *
 * 复制不能引用: 相册那张会被删、截屏那个文件会被下一次覆盖, 而她说过的那张图得一直在 (方案 §4.2)。
 *
 * 写侧三条规矩 (§4.2, 读侧那几条挡不住写侧):
 * 1. 只取 `basename`, 拒 `..` 与 NUL, 扩展名只认白名单且一律小写重写
 * 2. 目标必须真的落在 `assets/` 下面 —— 用 canonical path 复核一次, 不靠拼字符串
 * 3. 同名已存在就顺延 `-2` / `-3`, **不覆盖**: seq 相同而图不同意味着上游写错了, 覆盖会把上一张吃掉
 *
 * [exts] 是这一类认的扩展名, [kind] 只用来写报错 (`image` / `file`)。图片多回 `w/h` 与 `thumb`
 * (门户按比例留位), 文件多回 `name` 与 `bytes` (门户只写文件名)
 */
async function lwOutPayload(sessionId, seq, sourcePath, exts, kind) {
  const raw = String(sourcePath ?? '').trim()
  if (raw === '') return null
  if (raw.includes('\u0000')) throw new Error(`that ${kind} path holds a NUL byte`)
  const id = lwOutId(sessionId)
  const dir = lwOutDir()
  if (dir === null || id === '') {
    throw new Error(`this profile has no DSH_HOME, so the ${kind} has nowhere to go`)
  }
  const source = isAbsolute(raw) ? raw : resolve(raw)
  const name = basename(source)
  if (name === '' || name === '.' || name === '..' || name.includes('..')) {
    throw new Error(`that is not a ${kind} file name: ${name}`)
  }
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
  if (!exts.has(ext)) {
    throw new Error(`only ${[...exts].join(' / ')} can be sent, not ${JSON.stringify(name)}`)
  }
  const info = await stat(source).catch(() => null)
  if (info === null || !info.isFile()) throw new Error(`there is no file at ${source}`)
  const limit = kind === 'image' ? LW_IMAGE_MAX_BYTES : LW_FILE_MAX_BYTES
  if (info.size > limit) {
    const mb = (info.size / (1024 * 1024)).toFixed(1)
    const cap = Math.round(limit / (1024 * 1024))
    throw new Error(`${name} is ${mb} MB, over the ${cap} MB limit - she cannot send it`)
  }
  const stem = name.slice(0, dot).replace(LW_OUT_BAD_CHARS, '_').slice(0, 48) || kind
  const assetsDir = join(dir, 'assets')
  const sessionDir = join(assetsDir, id)
  await mkdir(sessionDir, { recursive: true })
  let target = join(sessionDir, `${seq}-${stem}.${ext}`)
  for (let n = 2; existsSync(target); n += 1) target = join(sessionDir, `${seq}-${stem}-${n}.${ext}`)
  const assetsRoot = resolve(assetsDir) + sep
  if (!(resolve(target) + '').startsWith(assetsRoot)) {
    throw new Error(`the ${kind} would land outside lw/out/assets, so it was not copied`)
  }
  await copyFile(source, target)
  // 写完读回: 字节数 > 0 才算这一份真的在了 —— 失败不落半行 (§4.2 第三条)
  const written = await stat(target).catch(() => null)
  if (written === null || written.size <= 0) throw new Error(`the copy of ${name} came out empty`)
  const rel = `assets/${id}/${basename(target)}`
  if (kind !== 'image') return { rel, name, bytes: written.size }
  const buffer = await readFile(target)
  const size = lwImageSize(buffer)
  if (size === null || size.w <= 0 || size.h <= 0) {
    throw new Error(`could not read the size of ${name}, so it was not sent`)
  }
  // 缩略图就是原图: 宿主这一侧没有能重编码的模块, 门户与球都按 `max-width` 收 (读侧不认 `w/h` 也不出错)
  return { rel, thumb: rel, w: size.w, h: size.h }
}

/** 一张图: 上面那份的马甲 (扩展名与上限都是图片那一套) */
async function lwOutImage(sessionId, seq, sourcePath) {
  return lwOutPayload(sessionId, seq, sourcePath, LW_IMAGE_EXTS, 'image')
}

/* ── 推给浮标的那一句 (2.8.0: 球是门户) ──────────────────────────────────── */

/**
 * 推给球的那一句最多多少字
 *
 * 那块框只有 650 px, 一次看得清的就是一句人话; 完整的回答还在会话里, 截了不丢信息
 */
const BALL_REPLY_MAX = 240

/**
 * 过程叙述的记号: 带这些词、又不是一句短话的时候, 那一句不是说给人听的
 *
 * 一轮里模型会写"我先看一下通知列表"这种话, 它是思考的痕迹, 不是回答的一部分
 */
const BALL_PROCESS_CUE = /(我先|我来看|让我(先|看看|确认|查一下)|现在(检查|读取|打开|运行)|已读取|已列出|接下来|下面我|工具返回|输出如下|执行完毕|查一下)/

/**
 * 一轮正文 -> 该说给人听的那一句 (空串 = 这一轮没有可说的一句话)
 *
 * 主人 2026-11-07: "ball 不再是只要有回复就发送, 否则会把思考内容给发出去"。一轮的正文里混着
 * 三种东西: 过程叙述、工具流水、以及最后那句结论 —— 这里按四步挑:
 *
 * 1. 按空行分段, 丢掉标题行 (`## …`) 与代码块, 丢掉以"思考 / Thinking"开头的那一段
 * 2. 段内按句末标点切句, 丢掉过程叙述那一句 (只有很短的一句才留, 比如"我先记一下")
 * 3. 取最后一段 (结论通常在最后); 最后一段只有几个字时并上上一段
 * 4. 超过 [BALL_REPLY_MAX] 就按句末标点截, 找不到句末才硬截
 *
 * 它**不做 markdown 洗稿** —— 那是 [readAloudText] 的活 (念出来才需要去掉 `**` 与表格),
 * 这里只决定"哪一句算话"
 */
function stripThinking(text) {
  const blocks = String(text ?? '')
    .split(/\n{2,}/)
    .map((one) => one.trim())
    .filter(Boolean)
  const kept = []
  for (const block of blocks) {
    if (/^#{1,6}\s/.test(block)) continue
    if (block.startsWith('```')) continue
    if (/^(思考|Thinking|Reasoning|reasoning)/.test(block)) continue
    // 表格行 (`| a | b |` 与分隔行 `| --- |`) 不是话: 一整段都是表格时这一段就废了, 混着的话
    // 只把表格那几行丢掉 —— 念出来的表格是一串竖线, 不是句子
    const rows = block.split('\n').filter((row) => !row.includes('|'))
    if (rows.length === 0) continue
    const sentences = rows.join('\n')
      .split(/(?<=[。！？!?])/)
      .map((one) => one.trim())
      .filter(Boolean)
      // 短句仍然留: "我先记一下"是一句人话, "我先看一下通知列表再确认"才是过程
      .filter((one) => one.length <= 12 || !BALL_PROCESS_CUE.test(one))
    if (sentences.length === 0) continue
    kept.push(sentences.join(''))
  }
  if (kept.length === 0) return ''
  let line = kept.at(-1)
  if (line.length < 8 && kept.length > 1) line = `${kept.at(-2)}${line}`
  if (line.length <= BALL_REPLY_MAX) return line
  const cut = line.slice(0, BALL_REPLY_MAX)
  const stop = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('？'), cut.lastIndexOf('！'), cut.lastIndexOf('.'))
  return stop > 40 ? cut.slice(0, stop + 1) : `${cut}…`
}

/**
 * 跑完不推球的那几种会话: 它们的产出不是"对主人说的一句话"
 *
 * **`luwi` 也在这里** (2026-11-08, 方案 §3.1): 那一档的正文只是过程 (`（点开设置, 看到亮度条）`),
 * 真正说的话走 `lw_say` —— 于是这一轮结束时不推正文、也不念正文, 念由 `lw_say({speak:true})` 那一句
 * 自己带。不这么办的话, `stripThinking` 认不出括号过程行, 会把它画进那块 650 px 的框里, 开着自动
 * 朗读时还会念出来 —— persona 第 14 条要的"正文只写过程"就整个失效
 */
const BALL_SILENT_PRESETS = new Set(['explore'])

/**
 * 这一轮是从哪一刻开始的 (`turn/start` 的 `event.time`) —— 只服务一件事: turn end 判"她这一轮
 * 自己开口了没有". 2026-11-28 口径: 没开口就**不补行**, 只在日志里留一行读数; 门户那一侧给一行极淡
 * 的说明 (见 `docs/Luwi-推送口径-一个工具-2026-11-28.md`)
 */
const turnStartAt = new Map()

/** `lw_say` / `sayToConversation` 落的行都以 `at` 单调写盘, 所以尾行就够判 */
async function noteSilentTurn(ctx, sessionId, turnStart, text) {
  const id = typeof sessionId === 'string' ? sessionId : ''
  if (id === '' || typeof turnStart !== 'number') return false
  try {
    const path = lwOutPath(id)
    if (path === null) return false
    const raw = await readFile(path, 'utf8')
    const lines = raw.split('\n').filter((one) => one.trim() !== '')
    if (lines.length === 0) return true
    const tail = JSON.parse(lines[lines.length - 1])
    if ((Number(tail?.at) || 0) >= turnStart) return false
    console.warn(
      `luwi-channel: this turn said nothing of its own (${id.slice(0, 8)},`
        + ` ${Array.from(String(text ?? '')).length} chars in the body)`,
    )
    return true
  } catch (error) {
    ctx?.logger?.debug?.(`the silent-turn reading failed: ${error?.message ?? error}`)
    return false
  }
}

/* ── 判断层: 这一刻要不要开口 (2026-11-07, 球是门户) ─────────────────────── */

/**
 * 规则表的缺省值
 *
 * `lw/router.json` 里哪一项没写就用这里的 —— 于是"文件坏了"与"还没写过"都还能跑, 只是按缺省
 */
const ROUTER_DEFAULTS = Object.freeze({
  /**
   * 今天**任意一个应用**用满多久就该歇一会儿 (2.8.1 #10, 主人: "不光是游戏")
   *
   * 以前这一格叫 `gameMinutes` (缺省 100), 只数游戏 —— 可是刷两小时短视频、看一上午文档, 一样是
   * "用得久了"。改口径时线也跟着抬到 120: 100 分钟那条线是给游戏定的, 铺到所有应用上就变成了打扰
   * (旧键的迁移见 [ROUTER_LEGACY_RULES] 与 [migrateRouterRules])
   */
  appMinutes: 120,
  wishDays: 60,
  cooldownMs: 30 * 60 * 1000,
  chatChance: 0.35,
  /**
   * 每错过一拍涨多少 (2.8.1 #11, 主人 2026-11-16: "每错过一次唤醒 chatChance 加 20%, 任意一次开口
   * 即清零")
   *
   * 以前那是**一条常数**概率: 到了"太久没说话"那条线之后, 每一拍都拿 0.35 再抽一次, 抽不中就再等
   * 25~55 分钟. 主人要的是**越来越想说** —— 连着几拍都没说出口, 下一拍就多 20%, 顶到 1.0 为止;
   * 任意一次自动开口 (提醒 / 未了的事 / 检测项 / 随口一句) 都把这笔账清零
   *
   * 写 0 = 不递增, 与 2.8.0 那条常数概率逐字一致 (老 `sim.json` 里没有这一格, 缺省就是 0.2)
   */
  chatChanceStep: 0.2,
  chatAfterMs: 4 * 60 * 60 * 1000,
  /**
   * 沉睡前观察 (2026-11-07 晚): 主人刚说完话的这几分钟里, 她这一拍不唤醒
   *
   * 与 QQ 桥接二代仿真的 `wake.preSleepWaitMs` 同一个口径 ("5 分钟内没人说话就可以沉") ——
   * 这里换个方向用: 有人在说话就先别插嘴。「更多设置」里能改, 0 表示关掉这一道
   */
  preSleepWaitMs: 5 * 60 * 1000,
  /**
   * 连着说了两次都没人理之后, 下一次开口要隔多久
   *
   * 这是"活人感"里最难做对的一条: 机器不会退让, 人会自动收敛 —— 主人 2026-11-07 的口径是
   * "不理她她就别一直说". 一天一次, 而不是从此不开口
   */
  ignoredCooldownMs: 24 * 60 * 60 * 1000,
  /**
   * 打扰成本那三档 (2.8.1 #29, 主人: "压得住的事不必这一刻说")
   *
   * 判断层以前只看"这件事有多重" (`score`); 现在再扣一笔"这一刻开口有多贵"`cost`:
   *
   * - `gameCost` 2: 游戏 / 视频在前台 —— 一句话打断的是一局牌
   * - `callCost` 3: 半小时内有过通话 (正在通话那一条前面那道闸已经拦住了, 这里管"刚挂")
   * - `recentCost` 1: 距上次开口还不到 `chatAfterMs / 3`
   *
   * 三项相加夹到 [ROUTER_COST_MAX]; 顶到那档就一句都不说 (见 [routerWorthwhile])
   */
  gameCost: 2,
  callCost: 3,
  recentCost: 1,
})

/** 打扰成本的封顶: 三项相加超过它就是这一刻根本不说话 */
const ROUTER_COST_MAX = 3

/**
 * 净收益 (`score - cost`) 到这条线才值得打扰
 *
 * 取 2 是刻意的: 随口一句本来就是 2 分, 于是**没成本时与改动前逐字一致** (2 - 0 = 2 刚好过线);
 * 一旦有成本, 随口一句先攒着 (2 - 1 = 1), 检测项在成本 2 时也攒着 (3 - 2 = 1), 只有
 * "用得久了" (5) 与"未了的事" (4) 这种分量才压得住
 */
const ROUTER_COST_MIN_NET = 2

/** 通话那一档看多远: 半小时内有过 `call` 信号 */
const ROUTER_CALL_RECENT_MS = 30 * 60 * 1000

/**
 * 兜底的游戏包名
 *
 * 真正的判据在应用那一侧 (`PackageManager` 的 `CATEGORY_GAME` 会写进 `usage.json` 的 `game`),
 * 这里这一张表只是"应用还没升级 / 那一栏读不到"时的兜底 —— 少识别一个游戏不该让整件事失效
 */
const ROUTER_GAME_PACKAGES = new Set([
  'com.tencent.tmgp.sgame',
  'com.tencent.tmgp.pubgmhd',
  'com.miHoYo.Yuanshen',
  'com.miHoYo.hkrpg',
  'com.netease.g78na.gb',
  'com.netease.pes',
  'com.hypergryph.arknights',
])

/**
 * 视频 / 社交那一档 (2.8.1 #10)
 *
 * 它只决定"这句话怎么说", 与"算不算久"无关 —— 刷视频跟打游戏都用得久, 但劝人的话不一样。
 * 与游戏那一张表同一个处境: 应用那一侧会写 `social` 标记, 这张表是旧版应用的兜底
 */
const ROUTER_SOCIAL_PACKAGES = new Set([
  'com.tencent.mm',
  'com.tencent.mobileqq',
  'com.ss.android.ugc.aweme',
  'com.ss.android.ugc.aweme.lite',
  'com.smile.gifmaker',
  'tv.danmaku.bili',
  'com.xingin.xhs',
  'com.sina.weibo',
  'com.zhihu.android',
  'com.ss.android.article.news',
  'com.tencent.qqlive',
  'com.qiyi.video',
  'com.google.android.youtube',
  'com.instagram.android',
  'org.telegram.messenger',
  'com.whatsapp',
])

/**
 * 三类**不参与计数**的应用 (2.8.1 #10): Luwi 自己 / 桌面 / 输入法
 *
 * 为什么要专门排除: 桌面只要解锁就在, 输入法跟着每一句话涨, 它们当然排得进"今天用了多久"的头几名 ——
 * 拿它们去判"该歇一会儿", 主人收到的是"桌面 今天 210 分钟", 那不是提醒, 是噪音。
 *
 * 应用那一侧 (`UsageLedger`) 会写 `home` / `ime` 两个标记, 那是最准的判据 (`PackageManager` 的
 * `CATEGORY_HOME` 与已启用输入法名单); 这里几张表是**旧版应用**的兜底, 再退一步按包名认
 */
const ROUTER_SELF_PACKAGES = new Set([
  'io.github.yuloong07star.luwi',
])

const ROUTER_HOME_PACKAGES = new Set([
  'com.miui.home',
  'com.android.launcher',
  'com.android.launcher3',
  'com.google.android.apps.nexuslauncher',
  'com.huawei.android.launcher',
  'com.oppo.launcher',
  'com.bbk.launcher2',
  'com.sec.android.app.launcher',
  'com.teslacoilsw.launcher',
])

const ROUTER_IME_PACKAGES = new Set([
  'com.sohu.inputmethod.sogou',
  'com.iflytek.inputmethod',
  'com.baidu.input',
  'com.google.android.inputmethod.latin',
  'com.huawei.ohos.inputmethod',
  'com.miui.inputmethod',
])

/**
 * 这一行读数要不要跳过 (纯函数): 她自己 / 桌面 / 输入法都不算"用了一个应用"
 *
 * 先认应用写的三个标记 (`self` / `home` / `ime`), 再认那几张表, 最后才是包名里的字眼 ——
 * 旧版应用不写标记时, `com.vivo.launcher` 这种仍然得排掉
 */
function routerExcludedApp(one) {
  const pkg = String(one?.pkg ?? '')
  if (pkg === '') return true
  if (one?.self === true || one?.home === true || one?.ime === true) return true
  if (ROUTER_SELF_PACKAGES.has(pkg)) return true
  if (ROUTER_HOME_PACKAGES.has(pkg) || ROUTER_IME_PACKAGES.has(pkg)) return true
  return /launcher|inputmethod|input_method/iu.test(pkg)
}

/**
 * 今天用得最久的那一个应用 (纯函数)
 *
 * 只看线以上的那些: 按时长降序取第一个 —— 两条都超线时说的是最久的那一个 (王者 130 与 Chrome 200
 * 同时成立, 提的是 Chrome), 而不是碰巧排在 `usage.json` 前面那一个
 *
 * @returns `{ pkg, label, minutes, game, social }`, 一个都没到线就回 null
 */
function heaviestUsageApp(today, appMinutes) {
  const line = Math.round(Number(appMinutes))
  if (!Number.isFinite(line) || line <= 0) return null
  const rows = (Array.isArray(today) ? today : [])
    .filter((one) => one && !routerExcludedApp(one))
    .map((one) => {
      const pkg = String(one?.pkg ?? '')
      return {
        pkg,
        label: String(one?.label ?? '').trim() || pkg,
        minutes: Math.floor((Number(one?.ms ?? 0) || 0) / 60000),
        game: one?.game === true || ROUTER_GAME_PACKAGES.has(pkg),
        social: one?.social === true || ROUTER_SOCIAL_PACKAGES.has(pkg),
      }
    })
    .filter((one) => one.minutes >= line)
  if (rows.length === 0) return null
  rows.sort((a, b) => b.minutes - a.minutes)
  return rows[0]
}

/** 这个应用该用哪一档台词 (纯函数): 游戏原句 / 视频社交一句 / 其余中性一句 (2.8.1 #10) */
function routerRestTier(one) {
  if (one?.game === true) return 'game'
  if (one?.social === true) return 'social'
  return 'other'
}

/** 那一天是哪一天 (本地时区, `2026-11-07`) */
function routerDayKey(now) {
  const date = new Date(now)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/** 现在是一天里的第几分钟 */
function routerMinutesOfDay(now) {
  const date = new Date(now)
  return date.getHours() * 60 + date.getMinutes()
}

/** 现在几点几分 (`21:40`) */
function routerClockText(now) {
  const date = new Date(now)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/**
 * 这一刻在不在静默窗口里 (纯函数)
 *
 * 窗口可以跨零点 (`23:00` -> `07:00`), 两端都认不出来就算"不在窗口里" —— 静默时段读坏了宁可多
 * 说话, 也不该整天不开口
 */
function routerInsideQuiet(minutes, from, to) {
  const parse = (text) => {
    const [hour, minute] = String(text ?? '').split(':')
    const h = Number(hour)
    const m = Number(minute)
    if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 24 || m < 0 || m > 59) return null
    return h * 60 + m
  }
  const start = parse(from)
  const end = parse(to)
  if (start === null || end === null || start === end) return false
  return start < end ? (minutes >= start && minutes < end) : (minutes >= start || minutes < end)
}

/** `event` 不给 `beforeMinutes` 时按多少分钟算 (与设置页那条说明同一个数) */
const ROUTER_EVENT_BEFORE_DEFAULT = 15

/** 标题筛: 缺省放行, 大小写不敏感包含 (纯函数) */
function routerTitleMatches(wanted, title) {
  const needle = String(wanted ?? '').trim().toLowerCase()
  if (needle === '') return true
  return String(title ?? '').toLowerCase().includes(needle)
}

/** 日历筛: 缺省放行; 点名的几本按数字比 (纯函数) */
function routerCalendarWanted(wanted, calendarId) {
  if (!Array.isArray(wanted) || wanted.length === 0) return true
  const id = String(calendarId ?? '')
  return wanted.some((one) => String(one ?? '').trim() === id)
}

/**
 * 事件型那一条 (2026-11-10): 日历里的事件**开始前多少分钟**
 *
 * 三条规矩都是刻意的:
 *
 * - `calendar.available !== true` 一律不判 —— 读不到日历时不猜
 * - **全天事件不参与**: "今天生日"不是"30 分钟后开始", 那种事该走 `time` 判法
 * - 已经开始的也不算: `0 < startMs - now <= beforeMinutes`
 *
 * @returns `{ fact, key }`, 没有落在窗口里的事件回 null
 */
function routerEventHit(when, input, now) {
  const calendar = input?.calendar
  if (!calendar || calendar.available !== true) return null
  const beforeMinutes = Number(when?.beforeMinutes ?? ROUTER_EVENT_BEFORE_DEFAULT)
  if (!Number.isFinite(beforeMinutes) || beforeMinutes <= 0) return null
  const events = (Array.isArray(calendar.events) ? calendar.events : [])
    .filter((one) => one && one.allDay !== true && Number(one.startMs) > now)
    .sort((a, b) => Number(a.startMs) - Number(b.startMs))
  for (const one of events) {
    const startMs = Number(one.startMs)
    if (startMs - now > beforeMinutes * 60000) continue
    if (!routerTitleMatches(when?.titleContains, one.title)) continue
    if (!routerCalendarWanted(when?.calendarIds, one.calendarId)) continue
    const start = new Date(startMs)
    const clock = `${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}`
    const minutes = Math.max(1, Math.ceil((startMs - now) / 60000))
    const title = String(one.title ?? '').trim() || '那件事'
    return {
      fact: `「${title}」${clock} 开始, 还有 ${minutes} 分钟`,
      // 每一次发生一个键: 同一场周会下周还开, 不该被"今天提过了"永久挡住 (2026-11-10)
      key: `${routerDayKey(now)}@${startMs}`,
    }
  }
  return null
}

/**
 * 探索交给判断层的一条"盯着什么"命中了没有 (纯函数)
 *
 * 主人 2026-11-07 晚: **检测的内容由探索时加上** —— 探索每天跑一趟, 它看得见手机上真有什么,
 * 而设置页里那个人想不出来。所以 `checks` 收三种能算出来的判法:
 *
 *   - `{ kind: 'usage', package, minutes }` 某个应用今天用满多少分钟 (不给 package 就是"任意一个游戏")
 *   - `{ kind: 'time' }` 每天到了 `at` 之后
 *   - `{ kind: 'event', beforeMinutes, titleContains, calendarIds }` 日历事件开始前多少分钟
 *     (2026-11-10): 窗口由 `input.calendar` 给 (宿主每拍问一次桥), 读不到就一律不判
 *
 * 命中时除了那句事实, 还要给一把"这一件事今天算说过没有"的尺子 —— usage / time 一天一个键,
 * event **一次发生一个键** (`日期@startMs`)
 *
 * @returns `{ fact, key }`, 没命中回 null
 */
function routerCheckHit(check, input, now) {
  if (!check || check.enabled === false) return null
  const when = check?.when ?? {}
  const kind = String(when.kind ?? '')
  const at = String(check?.at ?? '')
  if (at) {
    const [hour, minute] = at.split(':')
    const h = Number(hour)
    const m = Number(minute)
    if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 24 || m < 0 || m > 59) return null
    if (routerMinutesOfDay(now) < h * 60 + m) return null
  }
  const day = routerDayKey(now)
  if (kind === 'usage') {
    const wanted = Number(when.minutes ?? 0) || 0
    if (wanted <= 0) return null
    const pkg = String(when.package ?? '')
    const today = Array.isArray(input?.usage?.today) ? input.usage.today : []
    const matched = today.filter((one) => (
      pkg
        ? String(one?.pkg ?? '') === pkg
        : one?.game === true || ROUTER_GAME_PACKAGES.has(String(one?.pkg ?? ''))
    ))
    const ms = matched.reduce((sum, one) => sum + (Number(one?.ms ?? 0) || 0), 0)
    const minutes = Math.floor(ms / 60000)
    if (minutes < wanted) return null
    return {
      fact: `${matched.length === 1 ? String(matched[0]?.label || pkg) + ' ' : ''}今天 ${minutes} 分钟`,
      key: day,
    }
  }
  if (kind === 'time') {
    if (!at) return null
    return { fact: `现在 ${routerClockText(now)}`, key: day }
  }
  if (kind === 'event') return routerEventHit(when, input, now)
  return null
}

/** 随口一句那一档的概率上限 (2.8.1 #11): 涨到 1 就不再涨 */
const ROUTER_CHAT_CHANCE_MAX = 1

/** `chatMisses` 最多记到几 (0.35 + 4 × 0.2 就已经顶到 1.0, 再往上只是把文件写长) */
const ROUTER_CHAT_MISSES_MAX = 20

/**
 * 这一拍"随口问一句"的概率 (2.8.1 #11, 纯函数)
 *
 * 主人 2026-11-16: "每错过一次唤醒 chatChance 加 20%(缺省基准 0.35, 上限 1.0), 任意一次开口即清零"
 * —— 于是这条概率不是常数, 而是"她等了多久"的函数: 连着几拍都没说出口, 下一拍就更想说
 *
 * `chatChanceStep` 写 0 时结果恒等于 `chatChance`, 与改动前逐字一致 (老 `sim.json` 没有这一格,
 * 缺省 0.2; 只有写 0 才回到"不递增")
 *
 * 少了 `chatMisses` 这一格 (老 `router.json`) 按 0 算: 于是升级上来第一拍仍是 0.35
 */
function routerChatChance(rules, misses) {
  const base = Number(rules?.chatChance ?? ROUTER_DEFAULTS.chatChance)
  const step = Number(rules?.chatChanceStep ?? ROUTER_DEFAULTS.chatChanceStep)
  const count = Math.max(0, Number(misses ?? 0) || 0)
  const floor = Number.isFinite(base) ? Math.max(0, base) : ROUTER_DEFAULTS.chatChance
  if (!Number.isFinite(step) || step <= 0) return Math.min(ROUTER_CHAT_CHANCE_MAX, floor)
  // 浮点尾数收干净: 0.35 + 3 × 0.2 在 JS 里是 0.9500000000000001, 而人要看的是 0.95
  return Math.min(ROUTER_CHAT_CHANCE_MAX, Math.round((floor + count * step) * 1e4) / 1e4)
}

/**
 * 这一拍过完之后 `chatMisses` 该是多少 (2.8.1 #11, 纯函数)
 *
 * 只有"到点了该找句话, 这一拍却没说出口"才 +1 (`decision.chatMissed`) —— 静默时段 / 冷却 /
 * 他还在说话 / 退让期 (`ignored >= 2`) 那些拍本来就不该开口, 拿它们去催她说话是另一回事
 *
 * **开口即清零**不在这一支: 说出来之后由 [routerMarkSaid] 直接写 0
 */
function nextChatMisses(state, decision) {
  const before = Math.max(0, Number(state?.chatMisses ?? 0) || 0)
  const bump = decision?.chatMissed === true ? 1 : 0
  return Math.min(ROUTER_CHAT_MISSES_MAX, before + bump)
}

/**
 * 这一格成本收成 0..[ROUTER_COST_MAX] 的整数 (纯函数)
 *
 * 坏值 / 缺键回落到缺省: `sim.json` 是应用写的, 写歪一个数不该让判断层换一套刻度
 */
function routerCostTier(value, fallback) {
  const number = Number(value)
  const base = Number.isFinite(number) ? number : Number(fallback)
  if (!Number.isFinite(base)) return 0
  return Math.min(ROUTER_COST_MAX, Math.max(0, Math.round(base)))
}

/**
 * 前台这个应用是不是"正看在兴头上"的那一类 (纯函数)
 *
 * `usage.json` 的 `foreground` 只有 `{ pkg, since }` 两格 (见 `UsageLedger`), 所以这一档靠包名
 * 认, 再借今天那一行读数拿到 `game` 标记与名字 —— 桌面 / 输入法 / 她自己不算 (解锁就在的应用
 * 不是"正在玩")
 *
 * @returns `{ pkg, label, game }` 或者 null (前台是别的东西)
 */
function routerBusyUseApp(foreground, today) {
  const pkg = String(foreground?.pkg ?? '')
  if (pkg === '') return null
  const rows = Array.isArray(today) ? today : []
  const row = rows.find((one) => String(one?.pkg ?? '') === pkg)
  // 桌面 / 输入法 / 她自己: 那几行本来就不算"用了一个应用", 前台也不算"正在忙"
  if (routerExcludedApp(row ?? { pkg })) return null
  const label = String(row?.label ?? '').trim() || pkg
  if (row?.game === true || ROUTER_GAME_PACKAGES.has(pkg)) return { pkg, label, game: true }
  if (row?.social === true || ROUTER_SOCIAL_PACKAGES.has(pkg)) return { pkg, label, game: false }
  return null
}

/**
 * 这一刻"打扰一下"值多少 (纯函数, 无 fs 无时钟)
 *
 * 2.8.1 #29: 判断层以前只回答"这件事有多重", 于是 "随口问一句" 与 "今天刷了三小时" 抢同一个
 * 出口; 主人这一条要的是再算一笔 —— 主人正在打游戏 / 刚打完电话 / 刚被她自己打断过的时候,
 * 低价值的那一句攒着不说, 账记进 `router.json`, 下一拍接着算
 *
 * 三档相加夹到 [ROUTER_COST_MAX]: 那一档是"根本不该开口" (见 [routerWorthwhile])
 *
 * @returns `{ cost, why }` —— `why` 是这几条原因 (给 `heldBack` 与日志用)
 */
function routerCostOf(input, rules) {
  const now = Number(input?.now ?? Date.now())
  const gameCost = routerCostTier(rules?.gameCost, ROUTER_DEFAULTS.gameCost)
  const callCost = routerCostTier(rules?.callCost, ROUTER_DEFAULTS.callCost)
  const recentCost = routerCostTier(rules?.recentCost, ROUTER_DEFAULTS.recentCost)
  const why = []
  let cost = 0
  // ① 游戏 / 视频在前台: 一局牌被一句话打断, 比 "歇会儿吧" 贵得多
  const busy = routerBusyUseApp(input?.usage?.foreground, input?.usage?.today)
  if (busy && gameCost > 0) {
    cost += gameCost
    why.push(`${busy.game ? 'a game' : 'a video'} in the foreground (${busy.label})`)
  }
  // ② 半小时内有过通话: 正在通话那一条在更前面就 return 了, 这一档管"刚挂"
  const signals = Array.isArray(input?.signals) ? input.signals : []
  const called = signals.some(
    (one) => one?.kind === 'call' && now - Number(one?.at ?? 0) <= ROUTER_CALL_RECENT_MS,
  )
  if (called && callCost > 0) {
    cost += callCost
    why.push('a call within the last 30 minutes')
  }
  // ③ 上一次开口还没过多久: 她刚说过一句, 再挤一句就是追着说
  const lastSpokenAt = Number(input?.lastSpokenAt ?? 0) || 0
  const quietFor = Number(rules?.chatAfterMs ?? ROUTER_DEFAULTS.chatAfterMs) / 3
  if (recentCost > 0 && lastSpokenAt > 0 && Number.isFinite(quietFor) && quietFor > 0
    && now - lastSpokenAt < quietFor) {
    cost += recentCost
    why.push(`she spoke ${Math.max(1, Math.round((now - lastSpokenAt) / 60000))} min ago`)
  }
  return { cost: Math.min(ROUTER_COST_MAX, cost), why }
}

/**
 * 这一件值不值得为它打扰 (纯函数)
 *
 * 两条一起看:
 * - **成本顶到头就一句都不说**: 3 分是"这一刻根本不该开口", 连"用得久了"也不说
 * - 否则净收益 (`score - cost`) 得够 [ROUTER_COST_MIN_NET] —— 随口一句 (2) 一有成本就攒着
 */
function routerWorthwhile(score, cost) {
  const one = Number(score)
  const paid = Number(cost)
  if (!Number.isFinite(one) || !Number.isFinite(paid)) return true
  if (paid >= ROUTER_COST_MAX) return false
  return one - paid >= ROUTER_COST_MIN_NET
}

/**
 * 这一次要不要开口 (纯函数, 无 fs 无时钟无随机源)
 *
 * 主人这一批要的是"她自己挑时机": 打游戏久了提醒歇一会儿、记着的事到点提一句、太久没说话随口问
 * 一声。这一层只回答**要不要说、说什么方向**, 说人话仍由那一场会话负责 —— 于是它便宜、可测、也
 * 不会因为模型慢而错过时机
 *
 * 闸的顺序是刻意的: 静默 -> 冷却 -> 通话中 -> 打分, 任何一条过了就不再往下看
 *
 * 2.8.1 #29: 打完分还要扣一笔"打扰成本" (见 [routerCostOf]) —— 排序按净收益排, 压不住的那一拍
 * 一句都不说, 带上 `heldBack` 让 [routerTick] 记账
 */
/* ── 三层过滤 (2.8.2 T1) ──────────────────────────────────────────────────
 * 第一层: 廉价规则 —— 一次 IO、一次模型调用都不许有 (静默 / 沉睡前 / 冷却+退让 / 通话)
 * 第二层: 三笔账 —— value (这一句多值钱) / cost (这一拍开口多贵) / silence (静默了多久)
 * 第三层: 闸门 —— motive 与 threshold 比, 只在灰色带掷一次随机; 系统 1 那一路用自己的概率
 *
 * 为什么分层: 便宜的先跑, 贵的只在灰区算, 随机只放在真正要拍板的那一步 —— 于是"她什么时候开口"
 * 在真机上可解释 (每一拍都有 `score` / `gate` 两个读数), 也不会为了一个 0/1 的判断去读一堆账
 */

/** 闸门的四个常数 (纯数字, 判据逐条钉住) */
const ROUTER_GATE = Object.freeze({
  /** motive 到这条线就该开口 (再乘 mood 的系数) */
  threshold: 1.9,
  /** 灰色带的宽度: 阈值 ±15% 之外是干脆的 clear / drop */
  band: 0.15,
  /** 灰色带里的放行概率 (系统 1 那一路由 `chatChance` 覆盖) */
  system1Prob: 0.5,
  /** 静默计到多少小时封顶 (再久也不涨) */
  silenceCapHours: 12,
})

/**
 * 不可逆的那几类**永远不进随机闸**
 *
 * 说错一句话还能补, 动错一次就补不回来 —— 所以它们只在明确的 clear 里放行, 灰色带里不掷骰子。
 * 现在判断层只产 `rest` / `wish` / `check` / `chat` 四档 (都是"说一句"), 这个名单是给下一档
 * "动手" 留的口子: 名字先钉住, 判据盯住 [gateOf] 真的读了它
 */
const IRREVERSIBLE_KINDS = Object.freeze(['send', 'spend', 'call', 'delete'])

/**
 * 第一层: 廉价规则 (纯函数, 无 IO、无随机、无模型)
 *
 * 只回答"这一拍有没有硬理由闭嘴"; 有就返回那一句人话 (`why`), 没有返回 `null` 让第二层接手。
 * 四道闸的先后与 2.8.1 逐字一致 —— 早退的次序变了, 面板上那句解释就变了
 *
 * @returns {{say: false, why: string} | null}
 */
function judgeFirstLayer(input) {
  const now = Number(input?.now ?? Date.now())
  const rules = { ...ROUTER_DEFAULTS, ...(input?.rules ?? {}) }
  const quiet = input?.quiet ?? {}
  if (quiet.enabled === true && routerInsideQuiet(routerMinutesOfDay(now), quiet.from, quiet.to)) {
    return { say: false, why: `quiet hours (${quiet.from}-${quiet.to})` }
  }
  // 沉睡前观察 (2026-11-07 晚): 主人还在说话就先别插嘴
  const lastUserAt = Number(input?.lastUserAt ?? 0) || 0
  const preSleepMs = Number(rules.preSleepWaitMs ?? 0) || 0
  if (preSleepMs > 0 && lastUserAt > 0 && now - lastUserAt < preSleepMs) {
    return { say: false, why: 'he is still talking' }
  }
  // **退让** (2026-11-07): 连着两次说完都没人理, 就退到 `ignoredCooldownMs` 之后
  const lastSpokenAt = Number(input?.lastSpokenAt ?? 0)
  const ignored = Math.max(0, Number(input?.ignored ?? 0) || 0)
  const backoff = ignored >= 2 ? Number(rules.ignoredCooldownMs) : 0
  // 冷却只认 `rules.cooldownMs` 这一个来源 (T3 起由设置页写 `sim.json.router.cooldownMs`,
  // 应用侧 `ProactiveGate.gapMs` 读的是同一个键) —— 判断层不再有自己的 30 分钟
  const cooldown = Math.max(Number(rules.cooldownMs), backoff)
  if (lastSpokenAt > 0 && now - lastSpokenAt < cooldown) {
    const minutes = Math.round((now - lastSpokenAt) / 60000)
    return {
      say: false,
      why: backoff > 0 && cooldown === backoff
        ? `stepped back after ${ignored} unanswered turns (${minutes} min ago)`
        : `spoke ${minutes} min ago`,
    }
  }
  const signals = Array.isArray(input?.signals) ? input.signals : []
  const recent = signals.filter((one) => now - Number(one?.at ?? 0) <= 30 * 60 * 1000)
  const callStarted = recent.some((one) => one?.kind === 'call' && one?.state === 'start')
  const callEnded = recent.some((one) => one?.kind === 'call' && one?.state === 'end')
  if (callStarted && !callEnded) return { say: false, why: 'a call is running' }
  return null
}

const ROUTER_KIND_VALUE = Object.freeze({ rest: 5, wish: 4, check: 3, chat: 2 })

/**
 * 第二层: 三笔账 (纯函数)
 *
 * `net` 是**乘法**不是加法: `value × silenceFactor × costFactor`。加法会把"该说的话"和"吵人的
 * 代价"当成同一种东西相抵; 乘法说的是另一件事 —— 成本再低也压不动一句没价值的话, 价值再高也
 * 得先熬过一段静默才有分量
 *
 * @returns {{value: number, cost: number, silence: number, silenceFactor: number,
 *            costFactor: number, net: number}}
 */
function scoreOf(input) {
  const value = Math.max(0, Number(input?.value ?? 0) || 0)
  const cost = Math.max(0, Number(input?.cost ?? 0) || 0)
  const hours = Math.max(0, Number(input?.silenceHours ?? 0) || 0)
  const cap = ROUTER_GATE.silenceCapHours
  const silence = Math.min(cap, hours)
  const silenceFactor = 0.5 + (silence / cap) * 0.5
  const costFactor = 1 - (cost / (ROUTER_COST_MAX * 2))
  const net = value * silenceFactor * costFactor
  return { value, cost, silence: round4(silence), silenceFactor: round4(silenceFactor),
    costFactor: round4(costFactor), net: round4(net) }
}

function round4(value) {
  return Math.round(Number(value) * 1e4) / 1e4
}

/** 三层里的"分档": 阈值上下 15% 是灰的, 其余两头都是明确的 */
function cohortOf(net, threshold = ROUTER_GATE.threshold) {
  const one = Number(net)
  const line = Number(threshold)
  if (!Number.isFinite(one) || !Number.isFinite(line)) return 'grey'
  if (one >= line * (1 + ROUTER_GATE.band)) return 'clear'
  if (one < line * (1 - ROUTER_GATE.band)) return 'drop'
  return 'grey'
}

/**
 * 第三层: 闸门 (纯函数)
 *
 * 随机**只**在灰色带里发生一次: clear 直接放行、drop 直接压下、不可逆的等一个明确的 clear。
 * `mood` 只挪阈值, 不动概率 —— 心情好不等于把闸门调松
 *
 * @returns {{band: string, motive: number, threshold: number, system1Prob: number,
 *            roll: number|null, pass: boolean, why: string}}
 */
function gateOf(input) {
  const mood = Math.max(-1, Math.min(1, Number(input?.mood ?? 0) || 0))
  const threshold = round4(ROUTER_GATE.threshold * (1 - mood * 0.1))
  const system1 = input?.system1 === true
  const band = system1 ? 'grey' : cohortOf(input?.net, threshold)
  const system1Prob = Math.min(1, Math.max(0, Number(input?.system1Prob ?? ROUTER_GATE.system1Prob) || 0))
  let roll = null
  let pass = false
  let why = ''
  if (band === 'clear') {
    pass = true
    why = 'clear'
  } else if (band === 'drop') {
    pass = false
    why = 'below the line'
  } else if (IRREVERSIBLE_KINDS.includes(String(input?.kind ?? ''))) {
    pass = false
    why = 'irreversible, waits for a clear score'
  } else {
    roll = round4(typeof input?.random === 'function' ? Number(input.random()) : Math.random())
    pass = roll < system1Prob
    why = pass ? 'rolled in' : 'rolled out'
  }
  return { band, motive: round4(Number(input?.net ?? 0)), threshold, system1Prob, roll, pass, why }
}

/**
 * 新的判断契约 (2.8.2 T1): 在旧结论上补 `act` / `score` / `gate`
 *
 * 不直接改 [judgeCore] 的返回, 因为 `check-router.mjs` 的 143 条把旧形状逐字钉住了 —— 老口径
 * 一个字都不许动, 新口径只在 `contract: 'v2'` 时多三格。`act` 由这一拍的结论映射:
 * `say` (只说一句) / `both` (说一句 + 这一场还有检测项要探) / `none`
 */
function routerContractV2(input, decision) {
  const now = Number(input?.now ?? Date.now())
  const rules = { ...ROUTER_DEFAULTS, ...(input?.rules ?? {}) }
  const lastSpokenAt = Number(input?.lastSpokenAt ?? 0) || 0
  const silenceHours = lastSpokenAt > 0
    ? (now - lastSpokenAt) / (60 * 60 * 1000)
    : ROUTER_GATE.silenceCapHours
  const kind = String(decision?.kind ?? '')
  const value = decision?.say === true
    ? Number(ROUTER_KIND_VALUE[kind] ?? 0)
    : Number(decision?.heldBack?.score ?? 0)
  const cost = decision?.heldBack && Number.isFinite(Number(decision.heldBack.cost))
    ? Number(decision.heldBack.cost)
    : Number(routerCostOf({ ...input, now, lastSpokenAt }, rules).cost ?? 0)
  const score = scoreOf({ value, cost, silenceHours })
  const systemic = kind === 'chat'
  // 系统 1 那一路 (随口一句) 的概率**在第二层已经掷过**了: 候选存在就说明它中了, 这里只照抄结论
  const gate = systemic
    ? {
      band: 'grey',
      motive: score.net,
      threshold: round4(ROUTER_GATE.threshold * (1 - Math.max(-1, Math.min(1, Number(input?.mood ?? 0) || 0)) * 0.1)),
      system1Prob: routerChatChance(rules, input?.chatMisses),
      roll: null,
      pass: decision?.say === true,
      why: 'system 1 already rolled',
    }
    : gateOf({
      kind,
      net: score.net,
      mood: input?.mood,
      random: input?.random,
    })
  const say = decision?.say === true && gate.pass
  const hits = Array.isArray(decision?.hits) ? decision.hits : []
  const act = say ? (hits.length > 0 ? 'both' : 'say') : 'none'
  const out = { ...decision, say, act, score, gate }
  if (!say && decision?.say === true) out.why = gate.why
  return out
}

/**
 * 2.8.3 P0-3: rest 候选按"使用事件"去重
 *
 * 不再把"当天累计 >= appMinutes"当每拍都命中的静态条件. 应用侧 `usage.json` 的
 * `foreground = {pkg, since}` 给出当前这一段的开始时刻: 同一次连续使用只提醒一次
 * (事件键 = 日期 + tier + 应用 + 使用时段 since), 同键命中后不再开口; 用户回应
 * (`lastUserAt` 晚于上一次提醒) 就从回应时刻重新计时, 离开后回来 `since` 变新就是
 * 新使用时段. 用户回应 / 新时段都要重新用满 appMinutes 才允许再次触发.
 *
 * 真实 usage.json 没有 foreground (熄屏 / 桌面 / 读不到) 时就是"此刻没有在用应用", 不出 rest;
 * 只有纯 today 的老数据 / 旧版应用读数才退回今天累计口径, 同样按事件键去重.
 */

/** 一段连续使用的事件键: 日期 + tier + 应用 + 使用时段开始时刻 (纯函数) */
function routerRestEventKey(day, tier, pkg, since) {
  const start = Number.isFinite(Number(since)) ? Math.max(0, Math.floor(Number(since))) : 0
  return `${day}|${tier}|${pkg}|${start}`
}

/**
 * 真开口确认后写进 router.json.restGuard 的那笔账 (纯函数)
 *
 * 只在 decision 带 restEvent (v2 契约) 时生成; routerMarkSaid 照这一份落盘, 判据也拿它
 * 模拟多拍. `at` 是确认开口的时刻: 用户回应必须晚于它才算"提醒之后回应"
 */
function routerRestGuardOf(decision, at) {
  const event = decision?.restEvent
  if (!event || typeof event !== 'object') return null
  const key = String(event.key ?? '')
  if (key === '') return null
  return {
    day: String(event.day ?? key.split('|')[0] ?? ''),
    key,
    at: Number(at) || Number(event.at) || 0,
    pkg: String(event.pkg ?? ''),
    tier: String(event.tier ?? ''),
    since: Math.max(0, Math.floor(Number(event.since) || 0)),
  }
}

/** usage.json 是不是应用写的快照 (带 foreground 格或版本/时间戳任一标记); 只有纯 today 的手写老数据不算 */
function routerUsageSnapshotLike(usage) {
  if (!usage || typeof usage !== 'object') return false
  return ['foreground', 'v', 'at', 'day', 'access']
    .some((key) => Object.prototype.hasOwnProperty.call(usage, key))
}

function routerRestCandidate(input, rules, now, interrupt) {
  const line = Math.round(Number(rules?.appMinutes))
  if (!Number.isFinite(line) || line <= 0) return null
  const usage = input?.usage && typeof input.usage === 'object' ? input.usage : {}
  const today = Array.isArray(usage.today) ? usage.today : []
  // rules.legacy === true 是整条判断层的回退开关 (2.8.2 T1): rest 必须逐字退回旧口径,
  // 不看 foreground / restGuard / 去重, 否则线上出问题时这个开关挡不住新逻辑
  if (rules?.legacy === true) {
    const heaviest = heaviestUsageApp(today, line)
    if (!heaviest) return null
    return {
      kind: 'rest',
      score: 5,
      cost: interrupt.cost,
      to: 'ball',
      tier: routerRestTier(heaviest),
      brief: `${heaviest.label} 今天 ${heaviest.minutes} 分钟, 现在 ${routerClockText(now)}`,
    }
  }
  const guard = input?.restGuard && typeof input.restGuard === 'object' ? input.restGuard : null
  const lastUserAt = Number(input?.lastUserAt ?? 0) || 0
  const day = routerDayKey(now)
  const respondedSince = Boolean(guard && lastUserAt > Number(guard.at ?? 0))
  const eventOf = (key, pkg, tier, since) => ({
    day, key, pkg, tier, since: Math.max(0, Math.floor(Number(since) || 0)), at: now,
  })
  // 应用写的真实快照 (含 v/at/day/access 任一标记) 里没有有效 foreground = 此刻没有前台应用:
  // 新 writer 显式写 foreground:null, 老快照可能整格缺席; 两种都不出 rest, 不当成老数据走 today 累计.
  // 只有整份 usage 没有任何快照标记的纯 today 老数据才退回今天累计兜底.
  const snapshotLike = routerUsageSnapshotLike(usage)
  if (snapshotLike) {
    const fg = usage.foreground && typeof usage.foreground === 'object' ? usage.foreground : null
    const fgPkg = String(fg?.pkg ?? '')
    if (fgPkg === '') return null
    const row = today.find((one) => one && String(one?.pkg ?? '') === fgPkg)
    if (routerExcludedApp(row ?? { pkg: fgPkg })) return null
    const app = {
      pkg: fgPkg,
      label: String(row?.label ?? '').trim() || fgPkg,
      game: row?.game === true || ROUTER_GAME_PACKAGES.has(fgPkg),
      social: row?.social === true || ROUTER_SOCIAL_PACKAGES.has(fgPkg),
    }
    const tier = routerRestTier(app)
    const since = Number(fg?.since ?? 0) || 0
    const key = routerRestEventKey(day, tier, fgPkg, since)
    // 同键命中后同段不再开口; 用户回应过 (晚于上一次提醒) 或离开后新 since 才放行.
    // 同一应用今天已用 |today 兜底键记过账时, 只有 since<=guard.at 才算同一段 (反向交替不重复);
    // guard.at 之后开始的新使用时段 since 更新, 满线后应重新触发.
    const sameTodayGuard = Boolean(guard && String(guard.key ?? '').endsWith('|today')
      && String(guard.day ?? '') === day
      && String(guard.tier ?? '') === tier
      && String(guard.pkg ?? '') === fgPkg
      && since <= Number(guard.at ?? 0))
    const sameEvent = Boolean(guard && (String(guard.key ?? '') === key || sameTodayGuard))
    if (sameEvent && !respondedSince) return null
    // 新增连续使用时长: 从这一段 since 起算; 用户回应过就从回应时刻重新计时
    let from = since > 0 ? since : now
    if (lastUserAt > from) from = lastUserAt
    if (now - from < line * 60000) return null
    const minutes = Math.max(1, Math.floor((now - from) / 60000))
    return {
      kind: 'rest',
      score: 5,
      cost: interrupt.cost,
      to: 'ball',
      tier,
      brief: `${app.label} 已连续 ${minutes} 分钟, 现在 ${routerClockText(now)}`,
      ...(input?.contract === 'v2'
        ? { restEvent: eventOf(key, fgPkg, tier, since) } : {}),
    }
  }
  // 只有纯 today 的老数据 (整份没有快照标记): 退回今天累计口径, 仍然按事件键去重
  const heaviest = heaviestUsageApp(today, line)
  if (!heaviest) return null
  const tier = routerRestTier(heaviest)
  const todayKey = `${day}|${tier}|${heaviest.pkg}|today`
  const sameKey = Boolean(guard && String(guard.key ?? '') === todayKey)
  // 同键命中, 或同一应用今天已经按 foreground 时段键记过账 (快照新旧交替) 都算同一件事
  const sameApp = Boolean(guard
    && String(guard.day ?? '') === day
    && String(guard.tier ?? '') === tier
    && String(guard.pkg ?? '') === heaviest.pkg)
  if (sameKey || sameApp) {
    if (!respondedSince) return null
    if (now - lastUserAt < line * 60000) return null
  }
  // 已有 foreground 时段键时保留原键与 since: 下一拍恢复真实快照仍命中同键, 不被 |today 覆盖后再放行一次
  const preserved = Boolean(guard && sameApp && !sameKey && String(guard.key ?? '') !== '')
  const eventKey = preserved ? String(guard.key) : todayKey
  const eventSince = preserved ? Math.max(0, Math.floor(Number(guard.since) || 0)) : 0
  return {
    kind: 'rest',
    score: 5,
    cost: interrupt.cost,
    to: 'ball',
    tier,
    brief: `${heaviest.label} 今天 ${heaviest.minutes} 分钟, 现在 ${routerClockText(now)}`,
    ...(input?.contract === 'v2'
      ? { restEvent: eventOf(eventKey, heaviest.pkg, tier, eventSince) } : {}),
  }
}

function judgeCore(input) {
  const now = Number(input?.now ?? Date.now())
  const rules = { ...ROUTER_DEFAULTS, ...(input?.rules ?? {}) }
  // **第一层** (2.8.2 T1): 四道硬闸先在便宜的那一层跑完, 一条 IO 都不做
  const stopped = judgeFirstLayer(input)
  if (stopped) return stopped
  const lastSpokenAt = Number(input?.lastSpokenAt ?? 0)
  const ignored = Math.max(0, Number(input?.ignored ?? 0) || 0)

  // 这一刻开口有多贵 (2.8.1 #29): 三档相加夹到 [ROUTER_COST_MAX], `why` 只说触发的那几条
  const interrupt = routerCostOf({ ...input, now, lastSpokenAt }, rules)
  const candidates = []
  const minuteMs = 60 * 1000
  const today = Array.isArray(input?.usage?.today) ? input.usage.today : []
  // **rest 那一档按使用事件去重** (2.8.3 P0-3): 同一次连续使用只提醒一次; 用户回应或离开后
  // 出现新的使用时段才重新允许触发. 旧版应用没有 foreground 数据时才退回今天累计口径
  const rest = routerRestCandidate(input, rules, now, interrupt)
  if (rest) candidates.push(rest)
  const todayKey = routerDayKey(now)
  for (const one of Array.isArray(input?.wishes) ? input.wishes : []) {
    const due = String(one?.due ?? '')
    if (!due) continue
    const dueAt = Date.parse(`${due}T00:00:00`)
    if (!Number.isFinite(dueAt)) continue
    const days = Math.ceil((dueAt - now) / (24 * 60 * 60 * 1000))
    if (days < 0 || days > Number(rules.wishDays)) continue
    if (Number(one?.snoozeUntil ?? 0) > now) continue
    const said = Array.isArray(one?.said) ? one.said : []
    if (said.includes(todayKey)) continue
    candidates.push({
      kind: 'wish',
      score: 4,
      cost: interrupt.cost,
      to: 'ball',
      id: String(one?.id ?? ''),
      brief: `${one?.what ?? '那件事'}还有 ${days} 天, 今天还没提过`,
    })
  }
  // **探索交来的检测项** (2026-11-07 晚, 主人: "检测的内容应由探索时加上"): 分数排在"未了的事"
  // 之后、"随口问一句"之前 —— 它是她自己看出来的规律, 不如主人亲口交代的事硬, 但比没话找话要紧。
  // 去重键跟着命中一起回来 (2026-11-10): 事件型那一条是"一次发生一个键", 不是"一天一个键"
  //
  // 2026-11-14 主人: 一场主动对话要**结合多个检测项**, 不能只挑一条 —— 所以命中的每一条都收进
  // `hits` (按 `checks` 顺序), 由 routerStartLine 按发送上限派给那一场; `candidates` 仍只决定
  // "这一拍要不要开口、从哪条切进去"
  const hits = []
  for (const one of Array.isArray(input?.checks) ? input.checks : []) {
    const hit = routerCheckHit(one, input, now)
    if (!hit) continue
    const id = String(one?.id ?? '')
    if (!id) continue
    if (String((input?.checksSaid ?? {})[id] ?? '') === hit.key) continue
    const what = String(one?.what ?? '那件事')
    hits.push({ id, key: hit.key, what, fact: hit.fact })
    candidates.push({
      kind: 'check',
      score: 3,
      cost: interrupt.cost,
      to: 'ball',
      id,
      key: hit.key,
      brief: `${what} · ${hit.fact}`,
    })
  }
  // 这一拍算不算"到点了该找句话": 退让期里**不主动找话题** —— 这两次他都没接, 再"随口问一句"
  // 就是骚扰; 太短没说话也不算. 两件事都要在抽签之外单独知道, 因为"该说却没说出来"那一拍
  // 要记账 (2.8.1 #11): 下一拍的概率 +20% (见 [routerChatChance] / [nextChatMisses])
  let chatDue = false
  if (candidates.length === 0) {
    const idleFor = lastSpokenAt > 0 ? now - lastSpokenAt : Number.POSITIVE_INFINITY
    const roll = typeof input?.random === 'function' ? Number(input.random()) : Math.random()
    chatDue = ignored < 2 && idleFor > Number(rules.chatAfterMs)
    if (chatDue && roll < routerChatChance(rules, input?.chatMisses)) {
      candidates.push({
        kind: 'chat',
        score: 2,
        cost: interrupt.cost,
        to: 'ball',
        brief: lastSpokenAt > 0
          ? `已经 ${Math.round(idleFor / minuteMs)} 分钟没说话了, 随口问一句`
          : '今天还没说过话, 随口问一句',
      })
    }
  }
  if (candidates.length === 0) {
    // `chatMissed` 只给"该说却没说出来"那一拍: [routerTick] 据此把 `chatMisses` +1
    return chatDue
      ? { say: false, why: 'nothing worth saying', chatMissed: true }
      : { say: false, why: 'nothing worth saying' }
  }
  // 排序按**净收益**排 (2.8.1 #29): 同样是 5 分的那一句, 在游戏里就不如"没成本的时候"值钱
  candidates.sort((a, b) => (b.score - b.cost) - (a.score - a.cost))
  const best = candidates[0]
  // 压不住就攒着 (2.8.1 #29): 账交给 [routerTick] 记进 `router.json.heldBack`, 下一拍接着算。
  // `chatMissed` 跟着走 —— 该找句话的那一拍被成本压住, 与"抽签没抽中"是同一件事: 她还想说
  if (!routerWorthwhile(best.score, best.cost)) {
    return {
      say: false,
      why: `held back (cost ${best.cost})`,
      ...(best.kind === 'chat' ? { chatMissed: true } : {}),
      heldBack: { kind: best.kind, score: best.score, cost: best.cost, why: interrupt.why },
    }
  }
  // `id` 跟着走: 未了的事说完要标"今天提过了" (见 routerTick 的记账), 少了它就做不到。
  // `key` 是同一件事的"说过没有"那把尺子 (2026-11-10): 事件型那一条一次发生一个键
  return {
    say: true,
    kind: best.kind,
    to: best.to,
    // rest 那一档带"按哪个应用分档" (2.8.1 #10): [routerLine] 据此挑那句话
    ...(best.tier ? { tier: best.tier } : {}),
    ...(best.id ? { id: best.id } : {}),
    ...(best.key ? { key: best.key } : {}),
    brief: best.brief,
    why: best.brief,
    ...(best.restEvent ? { restEvent: best.restEvent } : {}),
    // 只有"从检测项切进去"的那一档才带这一格: 说游戏 / 说未了的事时, 检测项不该挤进同一场
    ...(best.kind === 'check' && hits.length > 0 ? { hits } : {}),
  }
}

/** 旧口径的入口 (`check-router.mjs` 的 143 条钉的就是它): v1 投影, 一个字段都不加 */
function judgeRouter(input) {
  return judgeRouterV2(input, { extended: false })
}

/**
 * 判断层的真入口 (2.8.2 T1): 三层跑完, `contract: 'v2'` 时给出 `act` / `score` / `gate`
 *
 * `rules.legacy === true` 是回退开关 (发版后删): 那时连 v2 的会计都不算, 与 2.8.1 逐字一致
 */
function judgeRouterV2(input, options = {}) {
  const decision = judgeCore(input)
  const extended = options.extended !== false && input?.contract === 'v2'
    && input?.rules?.legacy !== true
  if (!extended) return decision
  return routerContractV2(input, decision)
}

/**
 * 这一轮的回答该不该推上球, 以及推哪一句
 *
 * 判据两层: **哪一场**(来源) -> **哪一句**(内容), 任何一层不过都不推也不念
 *
 * 来源这一层只排除一种: 探索场。它的产出是摘要 (经常上千字), 而球那块框是"看一眼回答"的地方,
 * 摘要要看就去设置页那一段看 —— 剩下的场次 (球自己那场 / 主动场 / 界面里问的那场 / 自动指令
 * 开的那场) 都照旧推, 主人的手感不因为这一批而变
 */
function ballReplyPolicy(session, text) {
  const preset = String(session?.meta?.agentPreset ?? session?.agentPreset ?? '')
  if (BALL_SILENT_PRESETS.has(preset)) {
    return { speak: false, why: `the ${preset} conversation does not speak through the ball` }
  }
  const line = stripThinking(text)
  if (!line) return { speak: false, why: 'nothing was left after the thinking was stripped' }
  return { speak: true, text: line, why: 'ok' }
}

/**
 * **开口前先垫一句** (2.7.9 批次 9 T13 的用法): 该放哪一段预录填音, 不垫就回 null
 *
 * 为什么要垫: 这一轮结束到真的出声之间隔着一次合成 (Edge 那一趟长回答要好几秒), 那几秒里球上已经
 * 写着「正在说」而人一个音都听不到 —— 预录的填音几十毫秒就响, 正好把那段空白填上 (见应用的 `LwClips`)
 *
 * **只按字数分档**: 合成要多久, 宿主这一侧只能从长度估. 一句话就完了的那种合成很快, 垫一声反而平白
 * 多出一段声音; 长回答才值得垫. 两档挑 `ok` / `thinking`, 因为它们读起来就是"好, …"与"让我想想, …",
 * 接在回答前面不像拟声词 (`huh` 带疑问语气, 留给"被叫到但还没听清"那种场合, `wait` 同理)
 *
 * 判据在 `tools/check-read-aloud-pad.mjs`: 它把这一整段源码抽出去跑真值表, 顺带确认
 * [startReadAloud] 真的在调它 —— 只留函数不接线, 就是"能垫但没人垫"那个形态
 */
const PAD_MIN_CHARS = 20
const PAD_LONG_CHARS = 80

function padClipFor(text) {
  // 空白不算字: "好了" 与 "  好了  " 是同一句
  const chars = Array.from(String(text ?? '').replace(/\s+/g, '')).length
  if (chars < PAD_MIN_CHARS) return null
  return chars >= PAD_LONG_CHARS ? 'thinking' : 'ok'
}


/* ── 语音投递 ───────────────────────────────────────────────────────────────
 * 应用那一侧把认出来的话追加进 `$DSH_HOME/voice/inbox.jsonl` (一行一句, 带自增 `seq`), 这一侧
 * 读出来送进会话,
 *
 * 为什么是文件而不是让应用连过来: 现有的回环桥是"宿主问、应用答", 反过来的话要么让宿主开一个
 * 监听口 (新的攻击面, 应用还得知道那个口在哪), 要么让应用去猜 dsh 的内部 HTTP 接口,文件这条路
 * 三个好处一次拿到 —— 宿主重启不丢、应用先写宿主后起也投得出去、`$DSH_HOME` 是真文件系统所以
 * 轮询的开销可以忽略,
 *
 * 去重靠 `seq` 不靠字节游标: 文件满了会从尾部留若干行重写, 那一刻游标会指到新文件之外, 只靠游标
 * 就会重放,游标记的是**已投递的最大 seq**, 所以重写与截断都不会让一句话被说两遍,
 */

/** 投递队列的位置, 与应用那一侧同一个约定 */
function voiceInboxPath() {
  const home = process.env.DSH_HOME
  return home ? join(home, 'voice', 'inbox.jsonl') : null
}

/**
 * 浮标那一路**落在哪**: 由通道问出来的对话都落在这个工作区里
 *
 * 主人 2026-10-06: "给浮标上的对话通道建一个专门的工作区, 对话都放在这个工作区中"。宿主进程的
 * cwd 与 `HOME` 都是工作区根 (见 app 的 DshHost.spawn), 所以这里只取根下一个固定的子目录 ——
 * 会按需创建, 但**不建在别处**: 主人要的是"对话们有个自己的家", 而它的文件也该由主人的文件管理器
 * 看得见 (工作区本来就在共享存储里)
 *
 * **2026-11-20 主人改口径**: "ball 对话也投到 luwi 工作区, 不再投到 dsh-ball 了" —— 所以这个名字
 * 现在就是 `Luwi` (与探索 / 主动场同一个工作区), 老机器上那个 `dsh-ball` 目录**留着不删**: 里面的
 * 历史会话还归那条工作区, 只是不再往里投新话。这一改的副作用写在 [voiceLedgerUsable] 那段: 账本
 * 的 `cwd` 判据跟着变成 `Luwi`, 于是老账 (写着 `dsh-ball`) 一律当没有, 浮标的下一条自然在 `Luwi`
 * 开一场新的
 *
 * **为什么留成常量**: `tools/check-luwi-portal.mjs` 拿它与 Kotlin 的 `BALL_WORKSPACE` 逐字比对 ——
 * 两边必须一起改
 */
const BALL_WORKSPACE_NAME = 'Luwi'

/**
 * 一条通道工作区的目录: 宿主进程的 cwd 与 `HOME` 都是工作区根 (见 app 的 DshHost.spawn), 所以
 * 只取根下一个固定的子目录
 */
function channelWorkspace(name) {
  const home = process.env.HOME || process.cwd()
  return join(home, name)
}

function ballWorkspace() {
  return channelWorkspace(BALL_WORKSPACE_NAME)
}

/**
 * 浮标那条工作区 (`Luwi`, 2026-11-20 之前是 `dsh-ball`) 注册没注册 —— 上一次 [ensureBallWorkspace] 的读数
 *
 * `registered` 三态: `true` / `false` (试过, 不通) / `null` (这个 profile 没有那项服务, 问不出来)
 */
const ballWorkspaceState = { path: null, id: null, registered: null, why: null }

/**
 * 一条通道工作区的注册路 (浮标那条与探索那条共用的就是这一段)
 *
 * **光建目录不够, 还得把它注册成工作区** (2.7.8 批次 2 根因一): dsh 的会话列表只遍历**已注册的工作区
 * 实体**, 没入账的会话一律进「未分组」(`packages/client/ui-workspace/src/client/tree.ts` 的
 * `groupByWorkspace`); 而工作区记录原本只在宿主启动那一趟按会话头的 cwd 补建 —— 于是**新装 / 清过
 * 工作区列表之后的第一句一定落在未分组**, 要等重启一次才归位。`create` 的契约是 "Create or resolve
 * one Workspace over an existing directory", 幂等, 所以每投一句问一次也不要紧
 *
 * **建新会话时还要把那条工作区的 id 交出去**: `sessionController.create` 只在请求带 `workspaceId`
 * 时才 `attachSession` (`packages/api/session-controller/src/commands.ts:105-141`), 只给 `cwd` 的话
 * 会话建出来但不入账 —— 界面上那条工作区在、里面一场都没有 (2026-10-17 模拟器上量到的)
 *
 * @param name 目录名 (`Luwi` —— 浮标与探索 2026-11-20 起同一个)
 * @param state 这条通道自己的那份读数 (见 [ballWorkspaceState] / [exploreWorkspaceState])
 */
async function ensureChannelWorkspace(ctx, name, state) {
  const directory = channelWorkspace(name)
  try {
    await mkdir(directory, { recursive: true })
  } catch (error) {
    // `hostCtx` 是 apply() 里挂上的 (见上面那个声明), 而这条路径只在投递时走到 —— 那时它一定在
    warn(hostCtx, `the channel workspace ${directory} could not be created: ${error?.message ?? error}`)
    state.why = `the directory could not be created: ${error?.message ?? error}`
    state.registered = false
    return null
  }
  let registered = null
  let entity = null
  try {
    const registry = ctx?.get?.('workspaceRegistry') ?? hostCtx?.get?.('workspaceRegistry')
    if (!registry || typeof registry.create !== 'function') {
      registered = null
      state.why = 'this profile has no workspace registry, so the ball conversations stay ungrouped'
    } else {
      entity = await registry.create(directory)
      registered = true
      state.why = null
    }
  } catch (error) {
    registered = false
    state.why = `the workspace could not be registered: ${error?.message ?? error}`
    warn(hostCtx, `the channel workspace ${directory} was not registered: ${error?.message ?? error}`)
  }
  state.path = directory
  state.registered = registered
  state.id = entity === null ? null : String(entity.id ?? '')
  return { path: directory, id: state.id }
}

/* [adoptExistingChannelWorkspace] 已删 (2026-11-13, 随 #37 口径作废): 通道工作区只剩"建目录 + 注册"
 * 一条路 ([ensureChannelWorkspace]), 不再有"只认已有"的第二种形态 —— 门户里没有「选工作区」那一档,
 * 首启该发生的是把 `<工作区根>/Luwi` 建好并注册上, 而不是把"没有工作区"这件事实留给界面去问人 */


/** 浮标那条: 目录跟 [BALL_WORKSPACE_NAME] (`Luwi`), 读数记在 [ballWorkspaceState] 上 (判据钉着这个函数名) */
async function ensureBallWorkspace(ctx) {
  return ensureChannelWorkspace(ctx, BALL_WORKSPACE_NAME, ballWorkspaceState)
}



/**
 * 轮询那个队列的间隔
 *
 * 一次 tick 只是一次 `stat` (内容没变时连文件都不读, 见 voiceUnchanged), 所以这里可以很密。
 * 500 ms 是"半秒对说话这件事足够快"的估计, 但它落在**主人说完到那句话真的进会话**这段等待里 ——
 * 而那段等待的另一半 (VAD 等静音) 已经从 3.0 s 收到 0.8 s, 这里不收就显得不成比例。150 ms 时
 * 最坏多等 150 ms, 而平均只多等 75 ms
 */
const VOICE_POLL_MS = 150

/** 同一句话最多投几次 (投不动就跳过, 队列继续走, 见 [startVoiceInbox]) */
const VOICE_DELIVER_TRIES = 3

/** 一次投递最多等多久: 下游某一处 await 永不落定时把它放掉, 不许一直占着队列 */
const VOICE_DELIVER_TIMEOUT_MS = 20_000

/** 失败之后隔多久再试同一行 (150 ms 一拍上连着重试只会把日志刷满) */
const VOICE_RETRY_MS = 3_000

/** 刚失败过的那一行 (`seq`) 与"什么时候可以再试它" */
const voiceRetry = { seq: null, at: 0 }

/** 现在每一行试了几次 (`seq` -> 次数), 投成功或跳过都清掉 */
const voiceAttempts = new Map()

/**
 * 超时那一层
 *
 * 它管的是"下游某一处卡住"这件事 —— 那一步既不 resolve 也不 reject, 而队列的 `running` 那一道闸
 * 只在 `finally` 复位, 于是整条队列会静静地停在那里 (2026-10-06 真机上查到的就是这种形态)
 *
 * **被超时放掉的那一步并没有被取消** (JS 的 Promise 取消不了): 它可能过一会儿自己成了, 于是那一句
 * 会在"已经报过没送出去"之后再进会话一次。这是刻意留下的一头 —— 宁可让主人多看到一句已经送进去的
 * 话, 也不要让整条队列为它停摆
 */
function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`nothing answered within ${ms}ms`)),
      ms,
    )
    Promise.resolve(promise).then(
      (value) => { clearTimeout(timer); resolve(value) },
      (error) => { clearTimeout(timer); reject(error) },
    )
  })
}

/**
 * 这一行投失败之后该怎么办: 还试 (`retry`) 还是跳过 (`skip`)
 *
 * 纯函数, 没有设备也能量 (`tools/check-voice-inbox.mjs`): "试满就跳过"是这一批最要紧的一条 ——
 * 只重试不跳过的写法在一行必败的句子面前就是"整条队列永久停摆"
 */
function voiceAfterFailure(tries) {
  return tries >= VOICE_DELIVER_TRIES ? { retry: false, skip: true } : { retry: true, skip: false }
}

function voiceCursorPath(inbox) {
  return join(dirname(inbox), 'inbox.cursor')
}

/** 已投递到哪 (最大 seq) 与最近一次读到的文件指纹 */
const voiceCursor = { path: null, seq: null, fingerprint: null }

/** 尾部那行的 seq, 认不出来就是 0 */
function voiceLastSeq(raw) {
  const lines = String(raw).split('\n')
  for (let at = lines.length - 1; at >= 0; at -= 1) {
    const line = lines[at].trim()
    if (!line) continue
    try {
      const seq = Number(JSON.parse(line)?.seq)
      if (Number.isFinite(seq)) return seq
    } catch {
      // 末尾可能留着半行 (进程被杀), 那一行就是没有序号, 继续往回找
    }
  }
  return 0
}

/**
 * 读到哪了
 *
 * 游标文件不在时**从当前的尾部开始**, 不把装之前说的那些话一次性倒进会话 —— 一个刚装上的功能
 * 不该拿一堆积压的句子打断主人
 */
async function voiceCursorLoad(inbox, raw) {
  if (voiceCursor.path !== inbox || voiceCursor.seq === null) {
    voiceCursor.path = inbox
    const stored = await readFile(voiceCursorPath(inbox), 'utf8').catch(() => null)
    const parsed = stored === null ? Number.NaN : Number.parseInt(stored.trim(), 10)
    voiceCursor.seq = Number.isFinite(parsed) ? parsed : voiceLastSeq(raw)
  }
  return voiceCursor.seq
}

/** 投递成功之后才前移: 投失败的那一句留在下游, 下一次接着投, 不静默丢掉 */
async function voiceCursorStore(inbox, seq) {
  voiceCursor.seq = seq
  await mkdir(dirname(inbox), { recursive: true })
  await writeFile(voiceCursorPath(inbox), `${seq}\n`)
}

/**
 * 文件没变就别解析: 500 ms 一次的轮询里绝大多数时候什么都没发生
 *
 * 但**"上次读出来却还没确认投出去"时不许跳过** —— 那正是投递失败之后要重试的那一刻, 而文件当然
 * 没变。少了 `unread` 这一个条件, 一句投失败的话就会一直躺在文件里, 直到主人再说一句才被顺带带
 * 出去 (实测出来的: tools/check-voice-inbox.mjs 第 3 条判据)
 */
async function voiceUnchanged(inbox) {
  if (voiceCursor.unread) return false
  const info = await stat(inbox).catch(() => null)
  if (info === null) return true
  const fingerprint = `${info.size}:${info.mtimeMs}`
  if (voiceCursor.fingerprint === fingerprint) return true
  voiceCursor.fingerprint = fingerprint
  return false
}

/** 还没投递过的那几行, 按说的顺序 */
async function voiceReadNew(inbox) {
  if (await voiceUnchanged(inbox)) return []
  const raw = await readFile(inbox, 'utf8').catch(() => null)
  if (raw === null) return []
  const since = await voiceCursorLoad(inbox, raw)
  const fresh = []
  for (const line of raw.split('\n')) {
    const text = line.trim()
    if (!text) continue
    let record = null
    try {
      record = JSON.parse(text)
    } catch {
      continue
    }
    const seq = Number(record?.seq)
    const said = typeof record?.text === 'string' ? record.text.trim() : ''
    // **只有图没有字的那一行也要投进来** (2026-11-07): 球那块框上的 `＋` 发出的就是这种行 ——
    // 这一条判据原来只看 `said`, 于是真机上量到的是"图落了盘、队列不前进、她什么都没看见"
    const image = typeof record?.image === 'string' ? record.image.trim() : ''
    if (!Number.isFinite(seq) || seq <= since) continue
    if (!said && !image) continue
    // `wake` 是"这一句是唤醒之后的头一句"那个记号 (应用那侧只有头一句带它, 见 VoiceInbox.append) ——
    // **2026-10-06 起它只是记号, 不再是"另开一场"的判据**: 选哪一场由 [voiceCurrentSession] 那一笔
    // 账 (2026-10-07 起 20 分钟, 2026-10-11 起 10 分钟, 2026-11-20 起 30 分钟) 定, 见 [voiceTargetCandidates]。老版本写的行没有这个键, 读起来与
    // false 是一回事
    //
    // `to` 是**回复框点名的那一场** (2026-10-06 加): 框在屏上时, 框里发出去的那句话投给"发出那条
    // 回复的会话" (见 [voiceTargetCandidates] 的第一条判据)。老版本写的行没有这个键, 读起来就是"没点名"
    const to = typeof record?.to === 'string' ? record.to.trim() : ''
    fresh.push({
      seq,
      text: said,
      // 收件箱里那张图的文件名 (`voice/inbox-media/<name>`): 投递之前 [stageInboxImage] 会把它
      // 搬进工作区, 会话才读得到 —— 这个对象是逐键构造的, 漏了这一个键图就永远到不了模型那边
      image,
      source: record.source ?? 'voice',
      at: Number(record.at) || 0,
      wake: record.wake === true,
      to,
      // 探索那一档的每场预算 (2.7.9 T4/T5): **这一处不原样带过去, startExplore 就永远拿不到**
      // —— 2026-10-19 量到的正是这个: 收件箱那一行写着 5 分 / 10 步, 而宿主开出来的那一场是 30 / 60
      // (这个对象是逐键构造的, 不是整条 record)。别的来源传了也不影响: 只有 explore 那一支会读它
      minutes: record.minutes,
      steps: record.steps,
    })
  }
  // 留一条"还没确认投出去"的记号, 见 voiceUnchanged: 它让失败的那句话下一次还被读出来
  voiceCursor.unread = fresh.length > 0
  return fresh
}

/**
 * 一直看着那个队列, 有新句子就送进会话
 *
 * 一句一句地送, 送成功才前移游标: 顺序就是主人说话的顺序, 而中途失败不会让后面的话插到前面去
 *
 * **一行投不动不许把整条队列堵死** (2026-10-06 真机上发生的那一次): 只"投成功才前移"是必要的,
 * 但它有个反面 —— 某一句话因为一步必败 (当时是唤醒词那一句拿了个 null 会话) 而永远投不出去时,
 * 后面**每一句** (键盘打的那些在内) 都排在它后面, 而屏幕上没有任何东西说得出这件事。所以现在三条:
 *
 * - 一次投递有 [VOICE_DELIVER_TIMEOUT_MS] 的上限: 下游某一处 await 永不落定也不再占着 `running`
 * - 同一行最多 [VOICE_DELIVER_TRIES] 次, 两次之间隔 [VOICE_RETRY_MS] (150 ms 一拍上连着重试只是刷日志)
 * - 试满就**跳过它并前移游标**, 队列继续走; 同时记进 `voiceDelivery` 并往浮标那块框推一条提示
 *   ([reportNote]) —— 跳过不等于静默丢掉
 */
function startVoiceInbox(ctx, deliver) {
  const inbox = voiceInboxPath()
  if (!inbox) {
    warn(ctx, 'the voice inbox has no place to live: DSH_HOME is not set')
    return
  }
  let running = false
  const tick = async () => {
    if (running) return
    running = true
    try {
      for (const line of await voiceReadNew(inbox)) {
        // 刚失败过的那一行要等一会儿再试: 后面的句子按顺序等它, 不许插队
        if (voiceRetry.seq === line.seq && Date.now() < voiceRetry.at) break
        console.log(`luwi-channel: voice line #${line.seq} picked up from the queue`)
        try {
          await withTimeout(deliver(line), VOICE_DELIVER_TIMEOUT_MS)
          voiceAttempts.delete(line.seq)
          voiceRetry.seq = null
          await voiceCursorStore(inbox, line.seq)
        } catch (error) {
          const tries = (voiceAttempts.get(line.seq) ?? 0) + 1
          voiceAttempts.set(line.seq, tries)
          const reason = error?.message ?? String(error)
          const next = voiceAfterFailure(tries)
          warn(
            ctx,
            `voice line #${line.seq} was not delivered (try ${tries} of ${VOICE_DELIVER_TRIES}): ${reason}`,
          )
          if (next.retry) {
            voiceRetry.seq = line.seq
            voiceRetry.at = Date.now() + VOICE_RETRY_MS
            break
          }
          voiceAttempts.delete(line.seq)
          voiceRetry.seq = null
          voiceDelivery.skipped += 1
          voiceDelivery.lastSkip = { at: Date.now(), seq: line.seq, text: line.text, reason }
          voiceDelivery.error = `line #${line.seq} was skipped after ${VOICE_DELIVER_TRIES} tries: ${reason}`
          reportNote(ctx, `这句话没能送进会话 (试了 ${VOICE_DELIVER_TRIES} 次): ${reason}`)
          await voiceCursorStore(inbox, line.seq)
        }
      }
    } catch (error) {
      warn(ctx, `the voice inbox could not be read: ${error?.message ?? error}`)
    } finally {
      running = false
    }
  }
  // 定时器注册失败也必须把第一次读跑了: 一条"没起来"的警告比一个不吭声的死功能好得多, 而且
  // 第一次读本身就能把"路径对不对、游标读到哪"这两件事说清楚
  try {
    ctx.effect(
      () => {
        const timer = setInterval(() => void tick(), VOICE_POLL_MS)
        return () => clearInterval(timer)
      },
      'luwi-channel: voice inbox',
    )
  } catch (error) {
    warn(ctx, `the voice inbox timer could not be registered: ${error?.message ?? error}`)
  }
  void tick()
}

/** 队列现在什么样, 给 lw_voice 用 */
async function voiceInboxState() {
  const inbox = voiceInboxPath()
  if (!inbox) return { inbox: null, queued: [], cursor: null }
  const raw = await readFile(inbox, 'utf8').catch(() => null)
  const queued = []
  if (raw !== null) {
    for (const line of raw.split('\n')) {
      const text = line.trim()
      if (!text) continue
      try {
        const record = JSON.parse(text)
        if (typeof record?.text === 'string' && record.text.trim()) {
          queued.push({ seq: Number(record.seq), at: Number(record.at) || 0, text: record.text.trim() })
        }
      } catch {
        // 半行, 不当它是队列里的一句
      }
    }
  }
  // 游标还没建立时报的是**读者这次会从哪开始** (即文件尾部), 不是"什么都没有": 第一次跑本来
  // 就不会把历史倒进会话, 而"什么都不会投"与"都会投"这两句话在故障排查时是反的
  const cursor = voiceCursor.path === inbox ? voiceCursor.seq : voiceLastSeq(raw ?? '')
  return { inbox, queued, cursor }
}

/**
 * "当前对话"那一笔账: 一个会话 id 加它是什么时候拿到的
 *
 * **为什么落盘**: 宿主重启之后"窗口之内那一场对话"还该是同一场 —— 记在内存里的话, 重启一次主人
 * 刚才说的话就接不上了 (而重启在这台设备上是常事: 装一次包、改一次设置都要重来)
 *
 * 可变部分全在 [voiceSession.state] 这一个对象上: 换掉它就等于"什么都没记住", 而那正是
 * `tools/check-voice-inbox.mjs` 要模拟的两件事 (宿主重启 / 过了很久)
 */
const voiceSession = {
  state: {
    file: { path: null, read: false },
    current: { id: null, at: 0, origin: '', cwd: '' },
    /** 上一次读到的账为什么不能用 (`lw_voice op=inbox` 的读数, 见 [voiceCurrentSession]) */
    rejected: null,
  },
}

/** 把这一笔账清干净, 下一次读会重新从文件里读 (测试与"重启"用) */
function voiceSessionReset() {
  voiceSession.state = { file: { path: null, read: false }, current: { id: null, at: 0, origin: '', cwd: '' }, rejected: null }
}

/**
 * 多久之内那一场算"当前对话", 过了就当没有 —— 这是需求点名的那个数
 *
 * **2026-10-07 主人把 1 小时改成 20 分钟** ("ball 开新对话间隔 1h 改为 20min"): 从最后一句
 * 成功投递起算, 那个窗口之内点球 / 喊唤醒词 / 打字都接在同一场, 过了才新开一场
 *
 * **2026-10-11 又缩到 10 分钟** (主人: "连续ball的对话从20min缩短到10min") —— 20 分钟那一档
 * 主人用下来觉得"隔了十几分钟还接着上一场"太粘, 所以缩到 10 分钟
 *
 * **2026-11-20 放到 30 分钟** (主人: "10min改为30min"): 10 分钟那档在真机上量到的效果是
 * `opened: 2/3` —— 两句话隔了近两小时, 各开一场, 上一句的上下文 (还有那张屏) 全丢了。窗口是
 * **滑动**的: 每一句成功投递都从那一刻重算, 见 [voiceSessionBump]
 */
const VOICE_SESSION_MS = 30 * 60 * 1000

/**
 * 「指着上一句说」的那一类话: 过了 [VOICE_SESSION_MS] 那一档也接着上一场, 上限一天
 *
 * 判据只有一条: `这个` / `刚才` / `改成` 这种话, 说的**一定是刚才那一场里的东西** ——
 * 这时候换场等于把被指的东西扔掉 (2026-11-20 主人: "在浮标发送有带『这个』之类的词时…应该
 * 回复上一次会话, 而不是重新开新会话")。一天之外不再接: 隔天的"这个"已经没有指代对象了
 */
const VOICE_REFER_BACK_MS = 24 * 60 * 60 * 1000

/**
 * 指着上一句说的那几个说法 (子串命中)
 *
 * **与 [SCREEN_REF_WORDS] 有重叠是有意的**: 那张表管"要不要附一张屏", 这张表管"要不要接着上一场"。
 * 两边都必须有的是"指的是上一句里的那个东西"那四条 (`这个` / `这张` / `这个图` / `这张图`) ——
 * `屏幕上` / `照片里` / `这份` 指那块屏, 带一张图就够, 不必把上一场接回来。判据
 * (`check-auto-shot.mjs` 第五节) 钉着这一条, 不许漂成"图带上了而场换了"
 *
 * **不收 `这样`**: 它说的是做法, 不是上一句; 也不是 `再` 这种半个词 —— 认错人的代价是接着一场旧话,
 * 所以只收明确的指代
 */
const REFER_BACK_WORDS = [
  '这个', '这张', '这个图', '这张图', '那个', '那张',
  '刚才', '刚刚', '你刚', '你说', '继续', '接着', '再改', '改成', '换成',
]

/** 这一句是不是"指着上一句在说" (纯函数: 没有设备也能量) */
function refersBack(text) {
  const said = String(text ?? '')
  if (!said.trim()) return false
  return REFER_BACK_WORDS.some((word) => said.includes(word))
}

/** 会话 id 是无符号 64 位, **别进整数**: 与虚拟屏那块屏的 id 同一个坑 */
function voiceSessionPath() {
  const inbox = voiceInboxPath()
  return inbox === null ? null : join(dirname(inbox), 'session.json')
}

/** 账本读一次就够: 之后都以内存里那份为准 (写的时候顺手落盘) */
async function voiceSessionLoad() {
  const path = voiceSessionPath()
  const state = voiceSession.state
  if (path === null || state.file.read) return
  state.file = { path, read: true }
  const raw = await readFile(path, 'utf8').catch(() => null)
  if (raw === null) return
  try {
    const record = JSON.parse(raw)
    const id = record?.id === undefined || record?.id === null ? '' : String(record.id)
    const at = Number(record?.at)
    // `origin` / `cwd` 是 2.7.8 批次 2 加的: 老账没有这两个字段, 读起来就是空 (于是它进不了
    // [voiceLedgerUsable] 那条判据 —— 见那里的注释)
    if (id && Number.isFinite(at)) {
      state.current = {
        id,
        at,
        origin: typeof record?.origin === 'string' ? record.origin : '',
        cwd: typeof record?.cwd === 'string' ? record.cwd : '',
      }
    }
  } catch {
    // 半行 / 坏文件: 当没有, 下一次投递会重新写一份
  }
}

/**
 * 这本账指向的那一场**是不是真的落在浮标那个工作区里** (2.7.8 批次 2 根因二; 2026-11-20 起那个工作区是 `Luwi`)
 *
 * 判据只看账上记下的 `cwd`: 2026-10-17 之前写的账没有这个字段 (那时**每次投递都无条件写**, 于是
 * 主人"在 GUI 那场里问一句 -> 在框里答一句"就能把它改写成那场 GUI 会话) —— 那种账**一律当没有**,
 * 不做数据搬家, 下一次投递自然写一份新的。有 cwd 但不在浮标那个目录底下, 同样当没有
 *
 * 抽成纯字符串判据是为了让 `tools/check-voice-inbox.mjs` 直接量它 (两边都先去尾斜杠, 于是
 * `/x/Luwi/` 与 `/x/Luwi` 是同一个地方)
 *
 * @param record - `voice/session.json` 读出来的那一份 (`{ id, at, origin, cwd }`)
 * @param directory - 浮标那个工作区目录
 * @returns 能不能拿它当"窗口之内可复用的那一场"
 */
function voiceLedgerUsable(record, directory) {
  return voicePathUnder(record?.cwd, directory) && voicePathUnder(directory, directory)
}

/** 纯字符串那一半: 同一个路径, 或者 `child` 在 `parent` 底下 (两边都去掉尾斜杠再比) */
function voicePathUnder(child, parent) {
  const inner = voicePathNorm(child)
  const outer = voicePathNorm(parent)
  if (inner === '' || outer === '') return false
  return inner === outer || inner.startsWith(`${outer}/`)
}

/** 去尾斜杠并把反斜杠归一成正斜杠 (`/` 与空串都归一成空串, 于是"没填"与"根"不会被当成同一个地方) */
function voicePathNorm(value) {
  return String(value ?? '').replace(/\\/gu, '/').replace(/\/+$/u, '')
}

/**
 * 账本现在指着谁, **不判新鲜** (没有就是 null)
 *
 * 两处要用它: ① 「这一句是不是投给账本指的那一场」(见 [voiceDeliver] 的续期判据 —— 门户 `portalBind`
 * 过来的合流场真实 cwd 可能不在浮标那个工作区, 判"落在哪"那一支认不出来, 只能比 id); ② 读数
 */
async function voiceLedgerId() {
  await voiceSessionLoad()
  const id = voiceSession.state.current.id
  return id ? String(id) : null
}

/** 现在那一场"当前对话"的 id, 没有 (或者过了 [VOICE_SESSION_MS]) 就是 null */
async function voiceCurrentSession() {
  return voiceLastBallSession(VOICE_SESSION_MS)
}

/**
 * 账本指着的那一场, **在 `within` 之内**就是它 (否则 null)
 *
 * 判据三条, 缺一条都当没有: 有 id / 在这段时间之内 / cwd 落在浮标那个工作区 (见 [voiceLedgerUsable])。
 * 两个窗口共用这一段: 普通一句 30 分钟 ([VOICE_SESSION_MS]), 指代上一句那种 24 小时 ([VOICE_REFER_BACK_MS])
 *
 * @param within - 多久之内算数 (毫秒)
 */
async function voiceLastBallSession(within = VOICE_REFER_BACK_MS) {
  await voiceSessionLoad()
  const current = voiceSession.state.current
  if (!current.id) return null
  if (Date.now() - current.at > within) return null
  // 这一场得真的是浮标开出来的: 那本账被 GUI 会话改写过 / 是 2026-10-17 之前的老账, 都当没有
  const directory = await canonicalVoicePath(ballWorkspace())
  if (!voiceLedgerUsable(current, directory)) {
    voiceSession.state.rejected = {
      id: current.id,
      cwd: current.cwd,
      why: current.cwd === ''
        ? 'the ledger predates the cwd field, so it cannot prove it points at the ball workspace'
        : `the ledger points outside ${directory}`,
    }
    return null
  }
  voiceSession.state.rejected = null
  return current.id
}

/**
 * 一句话投出去之后的记账: **每次发送都重算这一笔账**, 所以"30 分钟内可复用"是从最后一句起算
 *
 * **不是每一次投递都该记** (2.7.8 批次 2 根因二): 记与不记由 [voiceDeliver] 那一处判 —— 球自己那一句
 * 一定记; 回复框点名的那一句, 只有在"投的就是账本指的那一场"或"落点在浮标工作区 (`Luwi`) 底下"时才记
 * (2026-11-20 主人: 框里接着回的那一句要续期); 自动指令每次新开一场, 从不记
 *
 * @param sessionId - 投给哪一场
 * @param extra - `{ origin, cwd }`: 这一句是谁发的、那一场的 cwd (cwd 先过 realpath, 见
 *   [canonicalVoicePath] —— 影子会话的 cwd 写 `/data/data/…` 而 `DSH_HOME` 是 `/data/user/0/…`)
 */
async function voiceSessionBump(sessionId, extra = {}) {
  const path = voiceSessionPath()
  const next = { id: String(sessionId), at: Date.now() }
  if (typeof extra.origin === 'string' && extra.origin !== '') next.origin = extra.origin
  if (typeof extra.cwd === 'string' && extra.cwd !== '') next.cwd = await canonicalVoicePath(extra.cwd)
  voiceSession.state.file = path === null ? { path: null, read: true } : { path, read: true }
  voiceSession.state.current = next
  voiceSession.state.rejected = null
  if (path === null) return
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${JSON.stringify(next)}\n`)
}

/** 一个路径的 realpath; 读不到就原样回 (拿不到不等于不相等, 但那时也没有更好的答案) */
async function canonicalVoicePath(value) {
  const path = String(value ?? '')
  if (path === '') return ''
  try {
    return await realpath(path)
  } catch {
    return voicePathNorm(path)
  }
}

/**
 * 那本账现在长什么样 (给 `lw_voice op=inbox` 与那份读数文件看)
 *
 * `usable` 是**能不能拿它当"30 分钟内可复用的那一场"**: 有 id、在 30 分钟以内、而且 cwd 落在
 * 浮标那个工作区 (`Luwi`) 底下 ([voiceLedgerUsable])。`why` 在不 usable 时说清是哪一条不成立; `ageMs` 是这笔账
 * 记了多久 (0 = 还没有), 指代那一档要能看"它到底老到什么程度"
 */
async function voiceLedgerSnapshot() {
  await voiceSessionLoad()
  const record = voiceSession.state.current
  const directory = await canonicalVoicePath(ballWorkspace())
  const exists = record.id !== ''
  const fresh = exists && Date.now() - record.at <= VOICE_SESSION_MS
  const usable = fresh && voiceLedgerUsable(record, directory)
  const why = usable
    ? ''
    : !exists
      ? 'there is no ledger yet'
      : !fresh
        ? 'the ledger is older than the reuse window'
        : voiceSession.state.rejected?.why ?? 'the ledger does not point at the ball workspace'
  return {
    id: record.id ?? '',
    at: record.at ?? 0,
    origin: record.origin ?? '',
    cwd: record.cwd ?? '',
    ageMs: exists && record.at > 0 ? Date.now() - record.at : 0,
    usable,
    why,
  }
}

/**
 * 三项读数 (2.7.8 批次 2 第一步): **这一场属于哪个工作区 / 它的 cwd / 浮标那条工作区注册没注册**
 *
 * 只读, 而且一律 try —— 读数不许把 `op=inbox` 弄挂。cwd 从会话存储里拿 (`ctx.sessions.get` 是便宜
 * 的那一条, 不为了读数去 `resolveAgent` 把一场冷会话复活)
 *
 * @param ctx - host context (工具那一层要用模块级的 `hostCtx`)
 * @param sessionId - 要问的那一场 (那本账指向的那一场), 空串就只报"注册没注册"
 * @param state - 哪一条通道的工作区读数 (浮标那条缺省; 探索那条传 [exploreWorkspaceState])
 */
async function voiceWorkspaceReadings(ctx, sessionId, state = ballWorkspaceState) {
  const readings = {
    sessionId: String(sessionId ?? ''),
    workspace: '',
    workspaceId: '',
    member: null,
    cwd: '',
    // 缺省那两行就是浮标那条的读数 (判据钉着这个字面量, 见 tools/check-voice-inbox.mjs 第 15 节);
    // 探索那条把自己的 state 传进来, 下面那两行覆盖成它的
    registered: ballWorkspaceState.registered,
    registeredWhy: ballWorkspaceState.why,
  }
  if (state !== ballWorkspaceState) {
    readings.registered = state.registered
    readings.registeredWhy = state.why
  }
  const id = readings.sessionId
  if (id === '') return readings
  try {
    const cwd = String(ctx?.sessions?.get?.(id)?.header?.cwd ?? '')
    readings.cwd = cwd
    if (cwd === '') return readings
    const canonical = await canonicalVoicePath(cwd)
    const list = ctx?.get?.('workspaceRegistry')?.list?.() ?? []
    for (const workspace of list) {
      if (await canonicalVoicePath(workspace.path) !== canonical) continue
      readings.workspace = String(workspace.title ?? '') || String(workspace.path ?? '')
      readings.workspaceId = String(workspace.id ?? '')
      // **在不在那条工作区的账上**才是会话列表分组的那条判据 (cwd 对得上但不入账就是「未分组」)
      readings.member = Array.isArray(workspace.sessionIds)
        ? workspace.sessionIds.some((sessionId) => String(sessionId) === id)
        : null
      break
    }
  } catch (error) {
    readings.error = String(error?.message ?? error)
  }
  return readings
}

/** 那份读数文件放哪 (`$DSH_HOME/lw/voice-inbox.json`) */
function voiceReadingsPath() {
  const home = process.env.DSH_HOME
  return home ? join(home, 'lw', 'voice-inbox.json') : null
}

/**
 * 把同一份读数落一盘, **原子写** (`.tmp` + rename, 与其他那几份 `lw/*.json` 同一个做法)
 *
 * 为什么要有这个文件: `lw_voice op=inbox` 是**给模型看的**读数, 而在没有模型可问的时候 (纯设备验收)
 * 那份回执根本打印不出来 —— 这一批的病根在运行期, 只靠读代码只能猜到"大概是哪一条", 所以要有一个
 * `adb cat` 就能看的东西。文件里的字段与那份回执同一份来源
 */
async function voiceReadingsWrite(ctx) {
  const path = voiceReadingsPath()
  if (path === null) return
  const ledger = await voiceLedgerSnapshot()
  const readings = await voiceWorkspaceReadings(ctx, ledger.id)
  const snapshot = {
    v: 1,
    at: Date.now(),
    delivery: {
      lines: voiceDelivery.lines,
      origin: voiceDelivery.origin,
      current: voiceDelivery.current,
      last: voiceDelivery.sessionId,
      opened: voiceDelivery.opened,
      why: voiceDelivery.why,
    },
    ledger,
    // 朗读那一笔账 (念了几次 / 上一次垫的是哪一声): 设备验收要能在没有模型可问的时候 `adb cat` 到
    // 它 —— 与 `lw_voice op=inbox` 那份回执同一个来源
    reading: { ...voiceReading },
    workspace: readings.workspace,
    workspaceId: readings.workspaceId ?? '',
    member: readings.member ?? null,
    cwd: readings.cwd,
    registered: readings.registered,
    registeredWhy: readings.registeredWhy,
    ballWorkspace: ballWorkspaceState.path ?? ballWorkspace(),
    ballWorkspaceId: ballWorkspaceState.id ?? '',
  }
  try {
    await mkdir(dirname(path), { recursive: true })
    const temporary = temporaryName(path)
    await writeFile(temporary, `${JSON.stringify(snapshot, null, 2)}\n`)
    await rename(temporary, path)
  } catch (error) {
    warn(hostCtx, `the voice readings could not be written: ${error?.message ?? error}`)
  }
}

/**
 * 目标会话: **默认只投浮标自己那一场, 而选场按优先级问三条** —— 回复框点名 > 那一笔账 > 新开
 *
 * 三条判据 (前两条是主人 2026-10-06 的口径: "只要是 1 小时内, 无论点球/喊唤醒词 都只在同一场
 * 对话" + 当天那条例外 "有回复框时, 框里进的输入走发出回复那个窗口"; **2026-10-07 那个"1 小时"
 * 改成 20 分钟, 2026-10-11 又缩到 10 分钟, 2026-11-20 放到 30 分钟**):
 *
 * - **回复框点名的 `to`** ([voiceReadNew] 那一行读出来的): 它还在、还是根会话就投它 —— 框里
 *   发出的键盘与语音都从这条路进来, 于是"接着回答那个窗口"不会因为那笔账过了就换场
 * - 窗口内那一场 ([voiceCurrentSession], 2026-11-20 起 30 分钟): 复用它 —— 它本来就是浮标开出来的,
 *   唤醒词命中之后的头一句也一样接上去 (**`fresh` 不再另开一场**, 2026-10-05 那版"喊一声就是换
 *   一件事说"作废)
 * - 一句指着上一句说的话 (`这个` / `刚才` …): 窗口过了也接着上一场 (上限一天, 见 [refersBack])
 * - 那笔账过了 / 那一场不在了 / 从来没有过: 开一场新的 —— 而新对话落在浮标那个工作区里 (见
 *   [ensureBallWorkspace])
 *
 * 也就是说"浮标的对话"与"主人在界面里用哪一场"是两件事
 *
 * **改过什么, 为什么改**: 原来是四条, 还多两条 —— "有正在跑的那一轮就 `steer` 插进去"与"都没有就
 * 投给会话列表里最近动过的那个根会话"。那两条会把一句浮标里说的话落进**主人此刻正在界面里用的那一场**
 * (它的 cwd 是 `/sdcard/DSH` 之类, 不是浮标那个工作区), 于是"浮标的对话都在自己那条工作区里"这件事就不成立
 * 了 —— 主人报的正是这一条。现在 [voiceDeliver] 只问这一个函数, 而它只认浮标自己那一场: 那一场正在跑
 * 就 `steer`, 没在跑就 `followup`, 两种都落在浮标工作区
 */
/**
 * 这一句话该试哪些会话, **按优先级排**: 点名的那一场 → 浮标那一笔账 (30 分钟) → 指代那一档 (24 小时);
 * 空表就是"开一场新的"
 *
 * (前两条是主人 2026-10-06 的口径: "只要是 1 小时内, 无论点球/喊唤醒词 都只在同一场对话" +
 * 当天那条例外 "有回复框时, 框里进的输入走发出回复那个窗口"; 那个 1 小时 2026-10-07 改成 20 分钟,
 * 2026-10-11 又缩到 10 分钟, **2026-11-20 放到 30 分钟**。`fresh` 只是记号, 不决定开不开新场)
 *
 * **第三条是 2026-11-20 主人点名加的** ("在浮标发送有带『这个』之类的词时…应该回复上一次会话, 而不是
 * 重新开新会话"): 一句指着上一句说的话 ([refersBack]), 过了 30 分钟那一档也接着上一场 —— 它说的本来
 * 就是那一场里的东西, 换场等于把被指的东西 (连同那张屏截图) 扔掉。上限 [VOICE_REFER_BACK_MS]
 *
 * 顺序上它排在最后: 框点名的场最准, 30 分钟内的账本最近, 指代只是"都过期了但话里明摆着在接着说"
 *
 * **这里一次会话表都不扫** (2026-10-15 真机上量到 `controller.list` 要 **11~12.8 秒** —— 投递总耗时
 * 的 99%, 因为它要读全部会话头与投影缓存, 而这台机器 38 个工作区里堆了上千场): 目标本来就有 id,
 * 那几场真的不在了 (被删 / 换过工作区), 由投递时 `resolveAgent` 的失败来发现 —— 调用方按这个顺序
 * 逐个试, 全试不出去才开新的一场 ([voiceDeliver] 里那个 for)
 *
 * @param to - 回复框点名的那一场 (`line.to`, 没点名是空串)
 * @param text - 这一句的正文 (只有"要不要接着上一场"看它, 不看它就等于老行为)
 */
async function voiceTargetCandidates(to, text) {
  const candidates = []
  const asked = String(to ?? '').trim()
  if (asked !== '') {
    candidates.push({ sessionId: asked, why: 'the reply box asked for its own conversation' })
  }
  const current = await voiceCurrentSession()
  if (current !== null && current !== asked) {
    candidates.push({ sessionId: current, reused: true, why: 'the ball conversation, reused' })
  }
  if (refersBack(text)) {
    const kept = current ?? await voiceLastBallSession()
    if (kept !== null && !candidates.some((one) => one.sessionId === kept)) {
      candidates.push({
        sessionId: kept,
        reused: true,
        why: 'the line points back at what came before, so the ball conversation was kept',
      })
    }
  }
  return candidates
}

/**
 * 开一场新的浮标对话
 *
 * **这一跳要带一个能解析出来的预设** (2026-10-09): 见 [chooseVoicePreset] 上面那段; 解析得出来但
 * 起不来 (broken mount) 时再退一次 `standard`, 别的错照抛
 *
 * @returns `{ sessionId, preset, presetWhy }` (后两个进读数, 见 `voiceDelivery.preset`)
 */
async function openBallConversation(ctx, controller, workspace) {
  const preset = await chooseVoicePreset(ctx)
  const request = {
    ...ballCreatePlace(workspace),
    ...(preset.id === undefined ? {} : { agentPreset: preset.id }),
  }
  try {
    const created = await controller.create(request)
    return { sessionId: created.sessionId, preset: preset.id ?? '', presetWhy: preset.why }
  } catch (error) {
    if (preset.id === undefined || preset.id === 'standard') throw error
    const retry = await controller.create({
      ...ballCreatePlace(workspace),
      agentPreset: 'standard',
    })
    return {
      sessionId: retry.sessionId,
      preset: 'standard',
      presetWhy: `${preset.why}; the create failed (${describePresetFailure(error)}),`
        + ' so standard was used instead',
    }
  }
}

/**
 * 开新会话那一个请求里"落在哪"的那一半
 *
 * **有工作区 id 就带 id**: `sessionController.create` 只在带 `workspaceId` 时才把这一场 `attachSession`
 * 进那条工作区的账 (`packages/api/session-controller/src/commands.ts:105-141`), 而"在不在账上"正是会话
 * 列表分组的那条判据 —— 只给 `cwd` 的话会话落对了目录却仍是「未分组」。没有 id (这个 profile 没有
 * 工作区注册表) 才退回 `cwd`
 */
function ballCreatePlace(workspace) {
  if (workspace === null || workspace === undefined) return {}
  if (typeof workspace.id === 'string' && workspace.id !== '') return { workspaceId: workspace.id }
  return typeof workspace.path === 'string' && workspace.path !== '' ? { cwd: workspace.path } : {}
}

/**
 * 把一句话投进那一场: 正在跑就插进当前轮 (D6), 否则排上并唤醒它
 *
 * **`resolveAgent` 是这条链上唯一的"这一场还在不在"判据** —— 它快 (真机实测 60 ms 上下), 于是
 * "要不要扫会话表"这件事整个不需要了 (见 [voiceTargetCandidates])
 */
/** 收件箱里的图落到工作区哪个目录 (相对工作区根) */
const INBOX_MEDIA_DIR = '.lw-inbox'

/**
 * 把收件箱里那张图搬进工作区 (2026-11-07)
 *
 * **这一步不能省**: 会话的 `read` 与看图都关在**工作区**沙箱里, 而收件箱落在 `$DSH_HOME` ——
 * 不搬的话模型看见的只是一行不存在的路径, 它会先说"我看看"再报读不到, 而主人那边只看到
 * "我发了图她没反应"
 *
 * 文件名只认收件箱自己的那一份: 那一行是**文件里的内容**, 不是可信输入, 所以带路径分隔符或 `..`
 * 的一律不搬 (回空串, 正文里就不提图这件事)
 *
 * @returns 会话读得到的相对路径 (` .lw-inbox/<name>`), 搬不动就是空串
 */
async function stageInboxImage(line, workspacePath) {
  const name = typeof line?.image === 'string' ? line.image.trim() : ''
  if (!name || !workspacePath) return ''
  if (name.includes('/') || name.includes('\\') || name.includes('..')) return ''
  const home = process.env.DSH_HOME
  if (!home) return ''
  const from = join(home, 'voice', 'inbox-media', name)
  const to = join(workspacePath, INBOX_MEDIA_DIR, name)
  try {
    await mkdir(dirname(to), { recursive: true })
    await copyFile(from, to)
    return `${INBOX_MEDIA_DIR}/${name}`
  } catch (error) {
    console.warn(`luwi-channel: the picture did not reach the workspace: ${error?.message ?? error}`)
    return ''
  }
}

/** 投给会话的那一段正文: 有图就在后面加一行路径 (只有图没有字时, 这一行就是全文) */
function withInboxPicture(text, staged) {
  const line = String(text ?? '')
  if (!staged) return line
  const note = `[主人发来一张图片: ${staged}]`
  return line.trim() ? `${line}\n\n${note}` : note
}

async function deliverToBall(ctx, controller, sessionId, line, auto) {
  return ctx.agents.withoutInitiator(async () => {
    const resolved = await controller.resolveAgent(sessionId)
    if ('error' in resolved) throw resolved.error
    const { agent } = resolved
    const running = agent.status === 'running'
    // 主人发来的图先搬进工作区, 再拼正文 (见 [stageInboxImage])
    const cwd = String(agent.session?.header?.cwd ?? '')
    const staged = await stageInboxImage(line, cwd)
    // `via` 由调用方带 (主动场带 'proactive'); 不带就还是老记号 'voice'
    const via = typeof line?.via === 'string' && line.via !== '' ? line.via : 'voice'
    const message = await createVoiceMessage(withInboxPicture(line.text, staged), auto.images, via)
    if (running) agent.steer(message)
    else agent.followup(message)
    const flushed = await ctx.sessions.flush(agent.session)
    // `cwd` 一起带回去: 投递完那一句之后要拿它写账 (2.7.8 批次 2), 而这一步已经把 header 拿在手里了
    return { running, flushed, screenshot: auto.images.length > 0, cwd: String(agent.session?.header?.cwd ?? '') }
  })
}

/**
 * 双击打断该打哪一场
 *
 * 判据与球上那三个字同源: 球显示的是"哪几场在跑"里**最近开始的那一场** (`ball-phase.json` 里
 * `startedAt` 最大的), 所以打断也打那一场 —— 显示什么就停什么, 中间没有第二套口径
 *
 * @param items `controller.list` 的那些条目 (只有 `running === true` 且是根会话的才算在跑)
 * @param turns 宿主那本账: `{ id, startedAt }` 的数组
 * @returns 要取消的 `sessionId`; 没有在跑的轮就是 `null` (**不是空字符串**)
 */
function pickInterruptTarget(items, turns) {
  const list = Array.isArray(items) ? items : []
  const running = new Set(
    list
      .filter((item) => item && item.running === true && item.origin !== 'subagent' && !item.parentSessionId)
      .map((item) => String(item.sessionId)),
  )
  let best = null
  for (const turn of Array.isArray(turns) ? turns : []) {
    if (turn === null || typeof turn !== 'object') continue
    const id = String(turn.id ?? '')
    const startedAt = Number(turn.startedAt)
    if (!id || !running.has(id) || !Number.isFinite(startedAt)) continue
    if (best === null || startedAt > best.startedAt) best = { id, startedAt }
  }
  return best === null ? null : best.id
}

/**
 * 开新会话之前先把预选定下来 (2026-10-09)
 *
 * 主人 2026-10-09 报的那条: 新装的手机上 `custom` 预设的声明没装进去, 而设备上存着"上次选的就是
 * 它", 于是 `sessionController.create()` 直接抛 `agent-preset/not-found` —— 表现是**语音输入开不了
 * 新的会话** (那句话根本没地方去)。一句话不该被一个缺失的预设整个掐掉, 所以这里逐级回退:
 * **当前默认 -> standard -> 注册表报出来的其他候选**, 谁先解析得出来用谁
 *
 * 回退不是静默降级: 用了哪一个、为什么换, 原文进 `voiceDelivery.presetWhy` (与 `op=status` 那一行),
 * 也进日志。判据在 `tools/check-voice-inbox.mjs`
 *
 * @param ctx - host context carrying `agentPresets`.
 * @returns {Promise<{id?: string, why: string}>} `id` 为 undefined = 这个 profile 没有预设注册表,
 *   照老样子让 `create()` 自己挑
 */
async function chooseVoicePreset(ctx) {
  const presets = ctx.get('agentPresets')
  if (!presets || typeof presets.resolve !== 'function') {
    return { id: undefined, why: 'this profile has no preset registry, so the create picks for itself' }
  }
  try {
    const current = await presets.resolve(undefined)
    return { id: current.id, why: `the current default preset (${current.id})` }
  } catch (error) {
    const first = describePresetFailure(error)
    const available = Array.isArray(error?.details?.available) ? error.details.available : []
    // standard 是 dsh 出厂那一个, 所以它排在最前; 其余候选按注册表报出来的顺序试
    for (const id of ['standard', ...available]) {
      try {
        const resolved = await presets.resolve(id)
        return { id: resolved.id, why: `${first}; fell back to ${resolved.id}` }
      } catch {
        // 这一个也不行, 试下一个
      }
    }
    return { id: undefined, why: `${first}; no registered preset resolved, so the create below reports it` }
  }
}

/** 一个预设解析失败的短句 (回退那句"为什么换"要用它, 而不是 `[object Object]`) */
function describePresetFailure(error) {
  const code = error?.code ?? error?.message ?? String(error)
  const wanted = error?.details?.agentPreset
  return wanted === undefined
    ? `the default preset could not be resolved (${code})`
    : `preset "${wanted}" is not registered (${code})`
}

function voiceBlockEnd() {}

/* ── 指代不明时自动附一张主屏截图 (批次 4 的需求 9) ───────────────────────────
 *
 * "看屏"这件事不该是一件用户先做的事 (以前要先切识屏模式): 用户说"根据这个装修风格""把照片里的
 * 白色瓶子 P 掉"的时候, 他指的是眼前那块屏, 而不是在给助手布置一道题。所以投递之前先判一句话里
 * 有没有那种指代的口气, 有就顺手截一张主屏 (display 0) 一起投进去。
 *
 * **只覆盖浮标输入框与语音这两条投递路径**: GUI 页面里打字的那些消息走 dsh 自己的 rpc, 插件拦不到
 * —— 那一半由 `assets/modes/phone.md` 里"指代不明先看屏"那条提示词兜底
 *
 * 词表是**子串命中**, 与命令表那套"整句相等"正好相反, 理由也相反: 命令表认错人会把主人真正说的一句
 * 话吃掉 (那是不可逆的), 而这里认错人只是多附一张图 (模型看得见, 主人在正文里一个字都没少)。所以
 * 宁可宽一点 —— 但"这样"这种泛指不收: 它说的是做法, 不是屏幕上的东西
 */

/** 命中就附图的那几个说法: 改这一份要连着跑 `tools/check-auto-shot.mjs` */
const SCREEN_REF_WORDS = [
  '这个', '这张', '这个图', '这张图', '屏幕上', '屏幕里', '照片里', '图里', '这份',
]

/** 这一句话是不是"指着屏幕上的东西在说" (纯函数: 没有设备也能量) */
function refersToScreen(text) {
  const said = String(text ?? '')
  if (!said.trim()) return false
  return SCREEN_REF_WORDS.some((word) => said.includes(word))
}

/**
 * 这一句话要不要附图, 要附就把它截出来
 *
 * 三道判据按"便宜的先问"排: 词表 (纯字符串) → 模式 (读一个几十字节的文件) → 设置 (一次桥调用)。
 * 所以普通一句话在这条路上只多一次 `String.includes`
 *
 * 设置读的是应用那一侧「截图」段那一条 (`screenshot` 事务的 `op=status`)。**读不到就照附**: 那条链
 * 本来就要过桥, 而"桥没起来"与"主人把它关掉了"是两件事 —— 照附的代价是白截一张图, 而那次截屏自己
 * 也会失败并如实报出来 (与朗读那条链同一个口径)。视频模式里**不附**: 那时"屏幕"指的是镜头 (需求 17)
 *
 * @returns `{tried, images, why}` —— `tried` 是"真的去截了", 而 `images` 空时 `why` 必须说得出理由
 */
async function autoScreenShot(text) {
  if (!refersToScreen(text)) return { tried: false, images: [], why: 'nothing in the line points at the screen' }
  if (activeMode() === MODE_VIDEO) {
    return { tried: false, images: [], why: 'video mode is on, so "the screen" means the camera' }
  }
  try {
    const setting = await call('screenshot', { op: 'status' })
    if (setting?.autoShot === false) return { tried: false, images: [], why: 'the setting is off' }
  } catch (error) {
    warn(hostCtx, `the auto-screenshot setting could not be read: ${error?.message ?? error}`)
  }
  try {
    // displayId 0 = 主人手里那块屏; 像素与字节预算不点名, 那两档由设置页给 (与 lw_screenshot 同一条)
    const answer = await call('screenshot', { displayId: 0 })
    const path = String(answer?.path ?? '')
    if (!path) {
      return { tried: true, images: [], why: `the screenshot came back without a path: ${answer?.error ?? 'no reason reported'}` }
    }
    const { images, note } = await attachPictures([path])
    if (images.length === 0) {
      return { tried: true, images: [], why: note ?? 'the attachment store would not take the picture' }
    }
    return { tried: true, images, why: null }
  } catch (error) {
    return { tried: true, images: [], why: `the screenshot failed: ${error?.message ?? error}` }
  }
}

/* ── 说出来的那几句命令 ────────────────────────────────────────────────────── */

/**
 * 主人说的哪几句话是**命令**, 而不是要投进会话的话 (批次 4.5)
 *
 * 两级设计 (可行性稿 2.7): 短唤醒词只做"有人在叫我", 紧随其后的那一句交给常驻 ASR, 由文本里解析意图
 * —— **所以命令词表在宿主这一侧**: 改它不必重下关键词表, 也不必重建 APK (推一个文件就行), 这正是
 * 当初选 host 侧那张表而不是 app 侧那张的理由
 *
 * 只有两个模式 (批次 4 把识屏模式摘掉了): `video` 是"提示词换成视频那份 + 常驻语音许可靠上 + 摄像头
 * 起来", `phone` 是收工那一条。**一句命令 = 一次桥调用** (见 [applyMode]): 这两句与模型调 `lw_mode`、
 * 与设备上那两个脚本 (`modes/{phone,video}.sh`) 走的是同一个切换。`say` 里那几行是说法上的变体 ——
 * 识别出来的句子不会被人念得一模一样, 而 `say` 里**没有列出来的**说法照旧当普通一句话投进会话 (宁可多
 * 一句对话, 也不要因为"猜它想切模式"而吃掉主人真正说的一句)
 *
 * 应用那一侧只保留三条规范句子 (`voice/VoiceCommands.kt`: 视频 / 手机 / 打断): 浮标菜单、浮标上那一记
 * 双击与「叫醒之后」那个开关写的就是它们, 而 `tools/check-voice-commands.mjs` 拿两份源码对着核, 两份
 * 不许漂
 *
 * **识屏那两句只留"关"这一半**: 模式本身摘掉了 (那块屏现在由手机模式管, 见 `phone.md`), 而"退出识屏
 * 模式 / 关闭识屏模式 / 关掉识屏模式"照旧是"收工回手机模式" —— 说惯了的人不会因为一个模式消失就切不动。
 * "打开识屏模式"那一半**不再是命令**: 它照普通一句话进会话, 由手机模式自己去看那块屏
 *
 * **`interrupt` 那一支不是模式** (主人 2026-10-06 加的): 它说的是"把浮标那一场正在跑的轮打断",
 * 入口是**球上那一记双击** (见 [runVoiceInterrupt]), 与那三句模式命令共用"整句相等"这一套
 */
const VOICE_COMMANDS = [
  {
    mode: 'video',
    say: ['打开视频模式', '进入视频模式', '切到视频模式', '换成视频模式', '视频模式'],
  },
  {
    mode: 'phone',
    say: [
      '回到手机模式',
      '退出视频模式',
      '关闭视频模式',
      '关掉视频模式',
      '手机模式',
      // 识屏那两句的"关" (兼容说法): 识屏模式没了之后它就是收工那一条, 与回到手机模式同一件事;
      // "打开识屏模式"不在这里 —— 它已经不是命令了, 照一句话投进会话
      '退出识屏模式',
      '关闭识屏模式',
      '关掉识屏模式',
    ],
  },
  {
    // 打断: 与那三句模式命令同一类 (整句相等, 不进会话), 但做的事是"取消浮标那一场正在跑的轮"
    // 说法只加需要的这两条 —— 命令词表认错人比少认一句糟得多 ("打断"开头的话里很容易夹着一句
    // 主人真想问的事)
    interrupt: true,
    say: ['打断当前回答', '打断这一轮'],
  },
]

/** 空白与标点会被吃掉 (说出来的句子末尾会带句号), 其余一个字都不许差 */
function normalizeCommand(text) {
  return String(text ?? '')
    .replace(/[\s，。！？、,.!?;；:：'"“”「」『』]/g, '')
    .toLowerCase()
}

/**
 * 整句相等才算命令
 *
 * **不做包含匹配**是这一处最容易写错的地方: "视频模式怎么改" 里就含着那四个字, 而它是一句要投进
 * 会话的话 —— 命令词表认错了人, 主人会看到自己的问题没了
 */
function matchVoiceCommand(text) {
  const said = normalizeCommand(text)
  if (said === '') return null
  for (const command of VOICE_COMMANDS) {
    if (command.say.some((one) => normalizeCommand(one) === said)) return command
  }
  return null
}

/** 被当成命令吃掉的句子: 几条、最近一条是什么、成没成 (lw_voice 会念它) */
const voiceCommands = { count: 0, last: null, error: null }

/**
 * 双击打断那一条的去向: 要了几次、真的取消了几场、最近一次为什么没取消 (lw_voice 会念它)
 *
 * 与 [voiceCommands] 分开是两个理由: 它不是"切模式"那一类 (没有 `mode`), 而它的成功判据也不是
 * "切没切过去" —— "那一场没在跑"是一个**正常结果** (球上那三个字还该落下), 不是失败
 */
const voiceInterrupt = { count: 0, cancelled: 0, last: null, error: null }

/**
 * 打断: **取消"正在想"所指的那一轮** (主人 2026-10-08 定的范围)
 *
 * 入口是球上那一记双击 ("正在想"里 300 ms 之内两下, 见 `OverlayService.onTap`), 而它落到这里只
 * 经过一份队列 ([startVoiceInbox] 那一份) —— 应用那侧写一句 [VoiceCommands.INTERRUPT], 这一侧认出
 * 来就地执行, **绝不进会话** (命令是"对这台手机说的", 不是"对助手说的一句话")
 *
 * 三件事与"切模式"那三句不同, 都要记住:
 *
 * 1. **打的是"正在想"指的那一场** (主人 2026-10-08: "双击暂停不会跟随停止"): 球上那三个字是
 *    [startBallPhase] 按"哪几场在跑"写的, 所以打断也要打同一件事 —— 挑正在跑的那几场里**最近开始
 *    的那一场** ([pickInterruptTarget])。原来只打 [voiceCurrentSession] 记的"浮标那一场", 于是任务
 *    跑在别的会话里时双击等于什么都没停
 * 2. **不推状态**: 那一轮真的停了, 宿主写 `ball-phase.json` (见 [startBallPhase]), 球上那三个字才落。
 *    没有在跑的轮时什么都不取消、也**不清字** —— 原来那句无条件的 `pushBallIdle()` 正是"字落了而任务
 *    还在跑"的来源
 * 3. **不 resolve 冷会话**: `controller.resolveAgent` 会把一个没活着的会话恢复起来, 于是"打断"
 *    会变成一个"启动" —— 所以先问 `controller.list` 那一份 `running`, 不在跑就不打它
 *
 * `agent.cancel({ kind: 'user' }, { keepInbox: true })` 与界面那个停止键是同一条
 * (`packages/api/session-controller/src/commands.ts`): `keepInbox` 保住还没投出去的几句,
 * 而不是把它们一起丢掉
 */
async function runVoiceInterrupt(ctx, line) {
  const controller = ctx.get('sessionController')
  if (!controller) {
    throw new Error('this profile has no session controller, so an interrupt has nowhere to go')
  }
  const signal = new AbortController().signal
  const listed = await controller.list({}, signal)
  // **这里是 [ballTurnList] 不是 [ballTurns]** (2026-10-12 修): 后者是一张 Map, 当函数调会在宿主侧抛
  // "ballTurns is not a function" —— 双击打断从 2.6.0 起一直死在这一行 (真机上量到: 语句进了收件箱、
  // 宿主也认出它了, 却在挑目标这一步整个失败, 那一轮照跑), 判据见 tools/check-voice-inbox.mjs
  const sessionId = pickInterruptTarget(listed.items, ballTurnList())
  let cancelled = false
  let detail = 'no turn was running, so there was nothing to interrupt'
  if (sessionId !== null) {
    const resolved = await ctx.agents.withoutInitiator(() => controller.resolveAgent(sessionId))
    if ('error' in resolved) throw resolved.error
    resolved.agent.cancel({ kind: 'user' }, { keepInbox: true })
    cancelled = true
    detail = `cancelled the turn running in ${sessionId}`
  }
  voiceInterrupt.count += 1
  if (cancelled) voiceInterrupt.cancelled += 1
  voiceInterrupt.error = null
  voiceInterrupt.last = { at: Date.now(), said: line.text, sessionId, cancelled, detail }
  return { interrupt: true, cancelled, sessionId, said: line.text, detail }
}

/**
 * 执行一句命令: 走 [applyMode], 不投会话
 *
 * **失败也把游标前移**: 认出"这是一句命令"这件事已经做对了, 而"切模式没成"是一句要报出来的结果,
 * 不是一条要反复重投的句子 (那条队列每 150 ms 读一次, 抛异常会把它变成每 150 ms 重试一次)
 */
async function runVoiceCommand(command, line) {
  try {
    const answer = await applyMode(command.mode)
    const switched = answer.switched === true
    // 退出视频模式那一路也当场还原 (语音命令没有会话身份, 所以按记下来的那几场还) ——
    // 只靠 turn/start 兜的话, 退出后的**第一句**仍然会用视频模型回 (真机 2026-10-16 量到的)
    if (switched && command.mode === MODE_PHONE) {
      await restoreModeModelSessions(hostCtx)
    }
    voiceCommands.count += 1
    voiceCommands.error = switched ? null : `"${line.text}" did not switch the mode: ${answer.detail}`
    voiceCommands.last = { at: Date.now(), said: line.text, mode: answer.mode ?? command.mode, switched }
    return {
      command: true,
      switched,
      mode: answer.mode ?? command.mode,
      said: line.text,
      detail: switched ? modeLines(answer).join('\n') : String(answer.detail ?? ''),
    }
  } catch (error) {
    const reason = error?.message ?? String(error)
    voiceCommands.count += 1
    voiceCommands.error = `running "${line.text}" failed: ${reason}`
    voiceCommands.last = { at: Date.now(), said: line.text, mode: command.mode, switched: false }
    return { command: true, switched: false, mode: command.mode, said: line.text, detail: reason }
  }
}

/* ── 语音投递: 一句话怎么变成会话里的一条消息 ─────────────────────────────── */

/** 投递的去向与结果, 给 lw_voice 看: 投了几条、投给谁、是插进去的还是排上的、最近一次为什么失败 */
const voiceDelivery = {
  lines: 0,
  sessionId: null,
  /** 现在那一场"当前对话" (30 分钟内可复用的那个) */
  current: null,
  /** 这里面有几条是**复用**了当前对话 (而不是新开一场 / 投给最近动过的) */
  reused: 0,
  /** 最近一次为什么投给那一场: 正在跑的轮 / 复用的当前对话 / 最近动过的 / 新开的 */
  why: null,
  /**
   * 最近那一句是谁发的 (2.7.8 批次 2 的读数): `ball` (点球 / 唤醒词 / 浮标框里的键盘输入) /
   * `replyBox` (回复框点名了某一场) / `automation` (自动指令到点)
   *
   * 这三个值同时决定"要不要改 `voice/session.json` 那本账" —— 只有 `ball` 才改
   */
  origin: null,
  steered: 0,
  queued: 0,
  /** 其中几条真的**新开了一场** (那笔账过了 / 那一场不在了, 见 [voiceTargetCandidates]) */
  opened: 0,
  /**
   * 新开那一场垫上的"上次会话回顾" (2026-12-13): `{chars, rows}`, 没垫就是 null
   *
   * 与 `opened` 分开记: "开了新场"与"垫上了回顾"是两件事 —— 没有上一场时后者为空
   */
  recall: null,
  /** 试满 [VOICE_DELIVER_TRIES] 次也没投出去、被跳过的句子有几条 */
  skipped: 0,
  /** 最近一条被跳过的 (序号 / 正文 / 为什么) —— 它必须答得出来, 跳过不等于静默丢掉 */
  lastSkip: null,
  /**
   * 最近一次新开会话时用的预设, 以及为什么用它 (2026-10-09)
   *
   * 新装的手机上 `custom` 预设的声明没装进去时, 开新会话会以 `agent-preset/not-found` 失败 ——
   * 那条路上现在逐级回退, 而这两个字段就是"最后用了哪一个、为什么换"的读数
   */
  preset: null,
  presetWhy: null,
  /**
   * 自动附图那条路 (批次 4 的需求 9): 真的去截了几条 / 附上了几条 / 命中词表但没附几条 / 最近一条
   *
   * 它与投递本身分开记, 因为"这一句投出去了"与"它带着一张图投出去"是两件事 —— 主人问"为什么它没看见
   * 我屏幕上的东西"时, 唯一答得出来的就是这几个数
   */
  autoShot: { tried: 0, attached: 0, skipped: 0, last: null },
  last: null,
  error: null,
}

/** `@deepseek-ai/dsh-llm` 的模块命名空间, 按需加载一次 */
let messageFactory = null

/**
 * 造一条用户消息
 *
 * 为什么按需 import 而不是写在文件头上: 这个插件的**模块级依赖只有一个** (工具 schema 在模块求值
 * 时就编译完了), 而多一个静态 import 就多一个"整包加载失败"的理由 —— `tools/check-host-plugin.mjs`
 * 那种只准备了 `dsh-tools` 的环境会在 import 那一步就死, 53 个工具跟着一起没有,按需加载把"投递
 * 这条路缺东西"与"所有工具都没有"分开: 拿不到工厂时投递如实报错, 工具照旧
 *
 * `source` 那个写法是这批里最容易写错的一处, 理由见 [voiceDeliver]
 *
 * [images] 是指代词命中时 [autoScreenShot] 截下来的那张主屏截图 (0 或 1 张): 图块与正文一起进这一条
 * 用户消息 —— 界面上与主人自己发的图长得一样, 而正文一个字都没改
 */
async function createVoiceMessage(text, images = [], via = 'voice') {
  if (messageFactory === null) messageFactory = await import('@deepseek-ai/dsh-llm')
  return messageFactory.createUserMessage({
    content: [
      { type: 'text', text },
      ...images.map((attachment) => ({ type: 'image', attachment })),
    ],
    // `via` 是"这句话是谁送进来的"那个记号 (kind 必须留 `user`, 见 [voiceDeliver] 那段): 门户按它
    // 认出**主动场的开场提示词**, 那一条不进门户正文 (2026-11-12 #38, 见 [isOwnStartText])
    source: { kind: 'user', via },
  })
}

/**

/**
 * 把一句话送进会话
 *
 * D6/D7 (主人 2026-10-05 定): **有正在跑的轮就 `steer` 插进去; 没有会话就新建一个再发**,
 * 会话不活着也能投: `resolveAgent` 会把它恢复起来 (与 dsh 自己的 schedule 那条路同一个做法), 所以
 * "应用在后台说了一句话"不会因为界面没开着而丢掉
 *
 * **`line.wake` 不再改写目标** (主人 2026-10-06 改口径: "只要是 1 小时内, 无论点球/喊唤醒词 都只在
 * 同一场对话"): 它只是"这一句是唤醒之后的头一句"那个记号, 选哪一场由 [voiceTargetCandidates] 按那一
 * 时间定 —— 30 分钟内一律复用浮标那一场 (正在跑就 steer), 那笔账过了才新开一场 (指着上一句说的
 * 那种话再宽到一天, 见 [refersBack])。界面**不会跟着切过去**:
 * 会话是这里建的, 而"在看哪一个"是浏览器自己的路由状态, 应用那侧没有一条让页面切会话的路 —— 所以
 * 新对话真的在跑、回答也会念出来, 但人可能正看着另一个会话。这是主人选的"改动最小"那一档
 *
 * **来源标记怎么写是这批里最容易写错的一处** (批次 2.2)。两种写法都"有来源", 但只有一个是对的:
 *
 * - `{ kind: 'user', via: 'voice' }` —— 对了,`MessageSourceMap` 是合并扩展的, 各生产者声明自己
 *   的键, 而 `user-rpc` 就是这么干的 (`{ kind: 'user', rpcId … }`, GUI 自己发的每一条都是它)
 * - `{ kind: 'voice' }` —— 错了,会话界面按 `source.kind !== 'user'` 分流: 认不出的一律画成
 *   **注入的上下文行**, 而不是主人自己的那个气泡; 会话标题、活动、steering 历史那一整套也都以
 *   `kind === 'user'` 为准,所以新造一个 kind 等于把"主人说的话"降级成"系统塞进来的东西"
 *
 * 也就是说: kind 必须留 `user` (它决定这条消息是不是"主人说的"), `via: 'voice'` 才是那个标记
 *
 * **flush 之后才算投出去**: 游标只在投递成功之后前移, 中途崩了下次会重投, 而不是静默丢掉
 */
async function voiceDeliver(ctx, line) {
  // 探索那一档走**收件箱**进来 (2.7.8 批次 7; 批次 8 的探索卡片走的就是这条): 它不是一句话, 而是
  // "开一场探索" —— 于是它不进命令表、不截图、也不碰 `voice/session.json` 那本账 (那本账只认球自己
  // 那一句, 见 [voiceSessionBump])。检查 `source` 放在最前面: 这一步只多一次字符串比较
  if (line.source === 'explore') {
    // 每场预算跟着那一行走 (2.7.9 第 8 条 T1; 2026-11-21 起只剩步数): 门户那颗「开始这一趟」写
    // `steps`, 老行没有这个键时 startExplore 里的 exploreClamp 落 60 的缺省. `minutes` 不再有写方
    // (设置页那一格撤了), 宿主内部那 30 分钟只当看门狗
    return startExplore(ctx, {
      text: line.text,
      via: 'inbox',
      steps: line.steps,
    })
  }
  // 判断层唤醒的那一下 (2026-11-07): 应用只说"该看一眼了", 说什么、要不要说是这里判的 ——
  // 于是"她自己挑时机"与"她说人话"是两件分开的事
  if (line.source === 'router') {
    return routerTick(ctx)
  }
  // 按时间的主动对话排期已撤 (2026-11-21): 主动开口改由判断层挑时机, 排期场那一路不再存在.
  // 老版本遗留的 `source:"proactive"` 行直接丢掉, 不按普通一句话走 (那会误开一场对话或切模式).
  if (line.source === 'proactive') {
    return { skipped: true, why: 'the scheduled proactive conversation was retired' }
  }
  // 先看它是不是一句命令 (批次 4.5): 是的话走 applyMode, 不进会话 —— 所以这一句既不插正在跑的那
  // 一轮, 也不开新对话, 更不理会 `line.wake`。命令是"对这台手机说的", 不是"对助手说的一句话"
  //
  // **自动指令那一路不进命令表** (2.5.0 批次 8): 它投的是"某件事到了", 而一句话的正文由我们拼 (里面
  // 有规则名与它让模型做的事) —— 万一凑巧等于"手机模式"这种词, 那也不该变成切模式
  const automated = line.source === 'automation'
  const command = automated ? null : matchVoiceCommand(line.text)
  if (command !== null) {
    // 打断那一支与三句模式命令不是同一种动作 (一边切模式, 一边取消一轮), 所以从这里分开走 ——
    // 理由写在 [runVoiceInterrupt] 上面
    if (command.interrupt === true) {
      try {
        const outcome = await runVoiceInterrupt(ctx, line)
        console.log(
          `luwi-channel: the ball was double-tapped -> ${outcome.cancelled ? 'cancelled' : 'nothing to cancel'}`,
        )
        return outcome
      } catch (error) {
        const reason = error?.message ?? String(error)
        voiceInterrupt.count += 1
        voiceInterrupt.error = `interrupting failed: ${reason}`
        voiceInterrupt.last = { at: Date.now(), said: line.text, sessionId: null, cancelled: false, detail: reason }
        console.warn(`luwi-channel: the interrupt failed: ${reason}`)
        // **这里不碰状态** (2026-10-08): 球上那三个字是 `ball-phase.json` 说了算, 而"打断没成"时那一轮
        // 多半还在跑 —— 把字清掉只会变成"字落了而任务还在跑"
        return { interrupt: true, cancelled: false, said: line.text, detail: reason }
      }
    }
    const outcome = await runVoiceCommand(command, line)
    console.log(
      `luwi-channel: voice line #${line.seq} was a command -> ${outcome.mode} (${outcome.switched ? 'switched' : 'not switched'})`,
    )
    return outcome
  }
  const controller = ctx.get('sessionController')
  if (!controller) {
    throw new Error('this profile has no session controller, so a spoken line has nowhere to go')
  }
  const fresh = line.wake === true
  // **每一段各花多少毫秒要量** (2026-10-15 主人: "从 ball 到会话发送能缩到最小吗"): 投一句要 5~11 秒,
  // 而链上有五段各自可能很贵 (`list` 要扫全部会话头, 截图要过特权通道, `resolveAgent` 要把冷会话
  // 连预设一起复活) —— 不分开量就只能猜
  const startedAt = Date.now()
  const timing = {}
  const clock = { mark: startedAt }
  const beat = (key) => {
    timing[key] = Date.now() - clock.mark
    clock.mark = Date.now()
  }
  // **自动指令每次新开一场** (主人 2026-10-08 定): 不接回复框点名, 也不复用浮标那一场 ——
  // "到点了提醒我"不是接着刚才那件事说, 而一次性提醒也不该把上下文带进主人的聊天里
  const candidates = automated ? [] : await voiceTargetCandidates(line.to, line.text)
  // 这一句是谁发的 (2.7.8 批次 2 的读数与判据): 自动指令 / 回复框点名 / 球自己
  const asked = String(line.to ?? '').trim()
  const origin = automated ? 'automation' : asked !== '' ? 'replyBox' : 'ball'
  // **新开的对话落在浮标那个专用工作区里** (主人 2026-10-06): 只对"这一句要开新对话"那一条路生效
  // (没有可复用的当前对话时: 那笔账过了 / 那一场不在了 / 从来没有过); 复用一个已经在跑的会话时不改它
  // 的目录 —— 一个会话的 cwd 是它自己的事, 中途换掉就是 `ApiSessionCwdConflict`
  const workspace = await ensureBallWorkspace(ctx)
  beat('workspace')
  // **投递之前先把"指代不明"那一张图备好** (批次 4 的需求 9): 截的是主人手里那块屏 (display 0), 而
  // 它不进正文 —— 图块与那句话一起构成这一条用户消息。截不出来照投文字, 理由记在读数里 (见
  // [autoScreenShot]): "这一句没投出去"与"这句投出去了但没带图"是两件事, 前者会重试, 后者不会
  const auto = await autoScreenShot(line.text)
  beat('shot')
  if (auto.tried) {
    voiceDelivery.autoShot.tried += 1
    if (auto.images.length > 0) voiceDelivery.autoShot.attached += 1
  } else {
    voiceDelivery.autoShot.skipped += 1
  }
  voiceDelivery.autoShot.last = {
    at: Date.now(),
    text: line.text,
    attached: auto.images.length > 0,
    why: auto.images.length > 0 ? 'the phone\'s own screen went in with the line' : auto.why,
  }
  // **按候选逐个试, 一个都投不出去才开新的一场** (2026-10-15): 这些 id 本来就是手上有的, 不用扫
  // 会话表; "那一场不在了"由 [deliverToBall] 里 `resolveAgent` 的失败来说
  let used = null
  let sessionId = null
  let outcome = null
  let failure = null
  for (const candidate of candidates) {
    try {
      outcome = await deliverToBall(ctx, controller, candidate.sessionId, line, auto)
      sessionId = candidate.sessionId
      used = candidate
      break
    } catch (error) {
      failure = error
      voiceDelivery.retried = (voiceDelivery.retried ?? 0) + 1
    }
  }
  beat('candidates')
  const opened = outcome === null
  // 读数按"最近一次投递"算: 没新开一场就没有回顾 (留着上一次的会读出假话)
  voiceDelivery.recall = null
  if (opened) {
    const created = await openBallConversation(ctx, controller, workspace)
    sessionId = created.sessionId
    voiceDelivery.preset = created.preset
    voiceDelivery.presetWhy = created.presetWhy
    beat('open')
    // **新开一场的第一句先垫一段"上次会话"** (2026-12-13): 这一场是空的, 她看不到上一场说过什么;
    // 回顾与主动场开场、门户首句是同一段 ([sessionRecallBlock]), 门户画气泡时按同一对记号剥掉
    // 自动指令那一档不带 —— 它不是接着聊, 是一次到点提醒
    let openedLine = line
    if (!automated) {
      const recall = await sessionRecallBlock(ctx, { exclude: sessionId, stageAssets: false })
      if (recall !== '') {
        openedLine = { ...line, text: `${recall}\n\n${line.text}` }
        voiceDelivery.recall = {
          chars: Array.from(recall).length,
          rows: Math.max(0, recall.split('\n').length - 2),
        }
      }
    }
    outcome = await deliverToBall(ctx, controller, sessionId, openedLine, auto)
  }
  beat('agent')
  // 投出去了才记"当前对话": 这一笔是从**这一句**起算的 30 分钟 (需求: 每次发送完成后, 窗口之内接着一场)
  //
  // **记与不记按"落在哪 / 投给谁"判, 不再只看谁发的** (2.7.8 批次 2 根因二的修订, 2026-11-20):
  // - 球自己那一句 (`origin === 'ball'`): 一定记
  // - 回复框点名的那一句 (`origin === 'replyBox'`): 只要它 **① 投的就是账本现在指的那一场**, 或者
  //   **② 落点在浮标那个工作区 (`Luwi`) 底下**, 就记 —— 主人 2026-11-20: "框开着、里面已经有她推来的一条回复,
  //   你在下面回" 这个要续期; ①那一支是给门户 `portalBind` 过来的合流场 (真实 cwd 在 `Luwi`,
  //   按落点认不出来, 只能比 id)
  // - 其余 (框里挂着别的 GUI 场 / 自动指令): **一个字节都不动** —— 那正是 2.7.8 根因二:
  //   "在 GUI 那场里问一句 -> 在浮标框里答一句"把账改写成了那场 GUI 会话
  const pointed = await voiceLedgerId()
  const landed = await canonicalVoicePath(outcome.cwd ?? '')
  const inBall = voicePathUnder(landed, await canonicalVoicePath(ballWorkspace()))
  const keepsLedger = origin === 'ball'
    || (origin === 'replyBox' && (String(sessionId) === pointed || inBall))
  if (keepsLedger) {
    await voiceSessionBump(sessionId, { origin, cwd: outcome.cwd ?? workspace?.path ?? '' })
  }
  voiceDelivery.origin = origin
  voiceDelivery.lines += 1
  voiceDelivery.sessionId = String(sessionId)
  voiceDelivery.reused = (voiceDelivery.reused ?? 0) + (used?.reused === true ? 1 : 0)
  voiceDelivery.current = String(sessionId)
  voiceDelivery.why = used?.why
    ?? (failure === null
      ? fresh
        ? 'the window was up, so the wake word opened a new conversation'
        : 'the ball had no conversation, so this opened one'
      : `the conversation we knew was gone (${failure?.message ?? failure}), so this opened one`)
  if (opened) voiceDelivery.opened += 1
  if (outcome.running) voiceDelivery.steered += 1
  else voiceDelivery.queued += 1
  voiceDelivery.last = {
    at: Date.now(),
    text: line.text,
    sessionId: String(sessionId),
    steered: outcome.running,
    newConversation: opened,
    reused: used?.reused === true,
    source: line.source ?? 'voice',
    screenshot: outcome.screenshot === true,
    // 新开一场时用的是哪个预设 (复用那一场时不记: 那是它自己的事, 见 [chooseVoicePreset])
    preset: opened ? (voiceDelivery.preset ?? '') : null,
    presetWhy: opened ? voiceDelivery.presetWhy : null,
  }
  voiceDelivery.error = null
  // 同一份读数落一盘 (见 [voiceReadingsWrite]): 没有模型可问的时候, 设备验收就靠它
  await voiceReadingsWrite(ctx)
  // **一段一段报出来** (主人 2026-10-15: "从 ball 到会话发送能缩到最小吗"): `console.log` 走 stdout,
  // 也就是应用抓的 logcat 那一份 (`ctx.logger.info` 不进那里), 所以要用它才量得到
  timing.total = Date.now() - startedAt
  voiceDelivery.timing = timing
  console.log(
    `luwi-channel: line #${line.seq} delivery took ${timing.total}ms`
      + ` (workspace ${timing.workspace ?? 0}, shot ${timing.shot ?? 0},`
      + ` candidates ${timing.candidates ?? 0} of ${candidates.length},`
      + ` ${opened ? 'open' : 'reuse'} ${timing.open ?? 0}, agent ${timing.agent ?? 0})`,
  )
  ctx.logger?.info?.(
    `voice line #${line.seq} ${opened ? 'opened a new conversation' : outcome.running ? 'steered into' : 'queued on'}`
      + ` ${String(sessionId)} (${voiceDelivery.why})`
      + `${opened && voiceDelivery.preset ? ` on preset ${voiceDelivery.preset}` : ''}`
      + `${outcome.screenshot === true ? ' + one screenshot of the phone\'s own screen' : ''}`,
  )
  // 预设被换过的那一档单独说一句: 它不是正常的选预设, 而是"选中的那个用不了"
  if (opened && typeof voiceDelivery.presetWhy === 'string' && voiceDelivery.presetWhy.includes('fell back')) {
    console.warn(`luwi-channel: line #${line.seq} opened its conversation on a fallback preset - ${voiceDelivery.presetWhy}`)
  }
  if (auto.tried && auto.images.length === 0) {
    console.warn(`luwi-channel: line #${line.seq} went in without its screenshot: ${auto.why}`)
  }
  return outcome
}

/* ── 回答念出来 ───────────────────────────────────────────────────────────── */

/** 最近一次朗读的去向, 给 lw_voice 看 */
const voiceReading = { count: 0, skipped: 0, last: null, pad: null, error: null }

/**
 * 一轮说完才念 (批次 2.3)
 *
 * 触发点是 `session/event` 里的 `turn/end`, 而且**只有 `reason.kind === 'completed'` 才念**: 一个
 * 轮次里每一步都有一条 `assistant/message` (中间还夹着工具调用), 而只有"这一轮正常结束"才说明
 * 模型不再欠回复 —— 被打断的、出错的、撞上 max-tokens 的那一轮念出来是半句话, 那不叫念回答,
 * 所以不按消息念, 也不在 `agent/turn-stopping` 里念 (那是 serial 钩子, 模型会等我们念完)
 *
 * 读的是这一轮最后那条助手消息的正文, 先过 [readAloudText] 洗一遍 (批次 2.4), 洗空了就什么都不念
 *
 * 半双工在应用那一侧 (批次 2.5): `LwSpeak` 出声时把麦克风那条链关上, 所以念出来的字不会被录回去,
 * 顺带也不会把唤醒词自己叫醒
 *
 * 任何一轮结束都会念, 包括主人在界面里打字问的那些 —— "只在语音问的时候才念"是一个开关的事,
 * 那属于浮标与设置那一批 (D14)
 */
function startReadAloud(ctx) {
  // sessionId -> 这一轮最后那条助手正文,一轮里会有好几条, 后一条顶掉前一条
  const pending = new Map()
  const deliverReply = async (session, text) => {
    // 2.8.3 P0: talk 场没走 lw_say 的轮一律按本轮选择沉默处理, 后台正文不朗读也不推球
    if (await isTalkSession(session.id)) return
    // 念的是"这一轮的稿子" (2026-11-10): [readAloudScript] 内部先过 [readAloudText] 那套 Markdown 规则,
    // 再补括号 / 文件名那两步 —— 这里不再自己洗一遍, 两套规则不许分叉
    const spoken = readAloudScript(text)
    if (!spoken) return
    // **推给球与「自动朗读」是两件事** (2026-10-15 真机: 朗读关着时主人"完成了也没有回复框"):
    // 把回答推回浮标那块框从来不是"念出来"的附属品 —— 问一句、看一眼回答, 与要不要出声无关,
    // 所以这一句排在开关前面, 开关只管念不念
    //
    // **推之前先挑出"该说给人听的那一句"** (2026-11-07 主人: 否则会把思考内容给发出去): 一轮正文里
    // 的过程叙述与工具流水不该糊上那块 650 px 的框, 也不该被念出来; 挑空了就整轮都不推
    const policy = ballReplyPolicy(session, spoken)
    if (policy.speak !== true) {
      ctx.logger?.debug?.(`the reply was not pushed to the ball: ${policy.why}`)
      return
    }
    const speakable = policy.text
    // 设置页那个「自动朗读回答」关掉之后就不念 —— 开关在应用那一侧 (它与音色/语速放在一起),
    // 所以这里先问一句。**读不到设定时照念**: 桥出错不该让这个功能静默消失, 只记一行
    await call('speak', { op: 'status' })
      .then((state) => {
        if (state?.readAloud === false) {
          voiceReading.skipped += 1
          voiceReading.error = null
          return null
        }
        voiceReading.count += 1
        voiceReading.last = { at: Date.now(), characters: speakable.length, text: speakable }
        voiceReading.error = null
        // **开口前先垫一句** (T13, 见 [padClipFor]): 先交一段预录填音, 再交合成 —— 两个都按顺序
        // 发出去、都不等结果。那一声几十毫秒就响, 而 Edge 那一趟合成长回答要好几秒, 中间那段
        // 没有声音的空白就是它填的; 短句不垫 (合成本来就快, 多一声反而多余)
        const pad = padClipFor(speakable)
        if (pad) {
          voiceReading.pad = { at: Date.now(), clip: pad, characters: speakable.length }
          void call('speak', { op: 'clip', clip: pad }).catch((error) => {
            // 垫音失败不该挡着念: 记一行就继续
            ctx.logger?.warn?.(`the pad clip did not play: ${error?.message ?? error}`)
          })
        }
        // 不 await: 这是 emit 钩子, 念多久都不该把会话的事挡在后面
        // 2026-11-10 起走朗读流 (op=read): 按 6 句一段排进应用的队列, 排队即返回 ——
        // 这一段真的念到哪儿由应用那本账记 (`status` 的 readCursor / readWaiting)
        return lwSpeakLine(speakable, 0)
      })
      .then((said) => {
        if (said === null || said === undefined || said === '') return
        if (!said.includes('failed')) return
        voiceReading.error = `speaking failed: ${said}`
        ctx.logger?.warn?.(voiceReading.error)
      })
      .catch((error) => {
        voiceReading.error = `speaking failed: ${error?.message ?? error}`
        ctx.logger?.warn?.(voiceReading.error)
      })
  }
  onSessionEvent(ctx, (session, event) => {
    if (event.type !== 'assistant/message' && event.type !== 'turn/end' && event.type !== 'turn/start') return
    if (session.meta?.origin === 'subagent') return
    // **对端投影的回答不念、也不推进回复框** (2026-10-14 真机): 那不是在跟球说话, 而这个钩子当初
    // 只见过"本机跑出来的一轮"。真机上是这么炸的: 投影带上回答之后, 对端那句长回答被推去念 →
    // 也画进球的回复框 → 超过 5000 字时 BoxView.render 的光标越界 → 应用每 100 秒崩一次
    if (isPeerProjection(session)) return
    // **酒馆会话不念、也不推进回复框** (2026-10-29): 那一桌的台词由酒馆宿主按角色音色直接调
    // `speak`, 而模型正文只是思考 (预设要求 text 为空) —— 万一它还是写了收尾总结, 也不能被当成
    // "球的回答"念出来/画进框里
    if (session.agentPreset === 'tavern') return
    if (event.type === 'turn/start') {
      // **新一轮 = 上一轮的朗读到此为止** (2026-11-10, 方案 §4.5): 只置标志 + 清队, 正在念的那一段
      // 念完才停 —— 切半句比多说一句更糟。这里不 await: 它是 emit 钩子, 而"停下"不该挡住这一轮
      pending.delete(session.id)
      // 这一轮从哪一刻开始 (turn end 判"她这一轮自己开口了没有", 不补行)
      turnStartAt.set(session.id, Number(event.time) || Date.now())
      void call('speak', { op: 'cancel' }).catch((error) => {
        ctx.logger?.debug?.(`the pending read-aloud was not cancelled: ${error?.message ?? error}`)
      })
      return
    }
    if (event.type === 'assistant/message') {
      // 被打断的那条不作数: 它后面还可能跟着真正的回答
      if (event.data.interrupted === true) {
        pending.delete(session.id)
        return
      }
      const content = Array.isArray(event.data.message?.content) ? event.data.message.content : []
      pending.set(
        session.id,
        content
          .filter((block) => block.type === 'text' && typeof block.text === 'string')
          .map((block) => block.text)
          .join('\n'),
      )
      return
    }
    if (event.type !== 'turn/end') return
    const text = pending.get(session.id)
    pending.delete(session.id)
    if (text === undefined || event.data.reason?.kind !== 'completed') return
    // 这一轮她自己用 lw_say 说过话 (包括 speak:true) —— 自动朗读不再重念一遍后台正文
    if (replyTurnHadSay(session.id)) return
    void deliverReply(session, text).catch((error) => {
      ctx.logger?.warn?.(`the read-aloud decision failed: ${error?.message ?? error}`)
    })
  })
}

/* ── 桌面对话那一格 (2.7.8 批次 6) ────────────────────────────────────────── */

/** 那份文件: `$DSH_HOME/lw/desktop-chat.json` (与应用那侧的 `DesktopChatFile` 是同一个约定) */
function desktopChatPath() {
  const home = process.env.DSH_HOME
  return home ? join(home, 'lw', 'desktop-chat.json') : null
}

/**
 * 与应用那侧同一对数: 留几条 / 一条最多多少字 (谁都不许单边改)
 *
 * `MAX_LINES` 是"手里留几条", 而组件那一格画得下的是更少的几条 (`DesktopChatFile.SHOW_LINES`) ——
 * 两个数归应用管, 这一侧只需要别把它撑大
 */
const DESKTOP_CHAT_LINES = 40
const DESKTOP_CHAT_CHARS = 240

/** 截一道 (带 `…`), 顺带把换行压成空格: 组件上那两行气泡装不下换行 */
function clipDesktopChat(text) {
  const line = String(text ?? '').trim().replace(/\s*\n+\s*/g, ' ')
  return line.length <= DESKTOP_CHAT_CHARS ? line : `${line.slice(0, DESKTOP_CHAT_CHARS - 1)}…`
}

/**
 * 把一句回答写进 `desktop-chat.json` 的 `assistant` 那一笔
 *
 * 这一格是**桌面组件**, 它没有进程也没有推送通道 —— 它每次重画都是"读这份文件"。所以宿主这一侧
 * 只做一件事: 把刚说的那句接在账尾。应用那侧用 inotify 盯着这个目录, 一改就重画 (零轮询)
 *
 * 三条与应用那侧逐字对齐的约定: `who` 只有 `user` / `assistant`; 只留最近
 * [DESKTOP_CHAT_LINES] 条; **原子写** (`.tmp` + rename), 于是读的一侧永远不会看到半份文件。
 * 读-改-写, 读不懂就当成空表 (应用下一次写会整份换掉它)
 *
 * 写不进去只记一行日志: 没装应用 / 目录还没建 (宿主起来了而应用一次都没跑过) 都不是要报给模型的错
 */
async function writeDesktopChat(who, text) {
  const path = desktopChatPath()
  if (path === null) return
  const line = clipDesktopChat(text)
  if (!line) return
  let lines = []
  try {
    const root = JSON.parse(await readFile(path, 'utf8'))
    if (Array.isArray(root?.lines)) lines = root.lines
  } catch {
    // 文件不在 / 读不懂: 从空表开始, 这一笔照样要落下去
  }
  const last = lines.at(-1)
  if (last?.who === who && last?.text === line) return
  const kept = [...lines, { who, text: line, at: Date.now() }].slice(-DESKTOP_CHAT_LINES)
  const payload = { v: 1, at: Date.now(), lines: kept }
  const temporary = temporaryName(path)
  try {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(temporary, `${JSON.stringify(payload)}\n`)
    await rename(temporary, path)
  } catch (error) {
    console.warn(`luwi-channel: the desktop chat file was not written: ${error?.message ?? error}`)
  }
}

/**
 * 推一条"不是回答"的话给浮标那块框 (`overlay op=note`)
 *
 * 投递失败这件事实在屏幕上本来一个字都没有, 而主人看到的只是"我说了话, 没有回音" —— 这一批里最难查
 * 的一条就是这么来的 (2026-10-06: 12 句话卡在队列里, 界面上毫无痕迹). 所以被跳过的句子必须从浮标
 * 那侧说出来: `overlay op=note` 只画一条 `⚠`, 不是"她说话"那条路
 *
 * 推不出去只记一行: 没装应用 / 球被关掉的时候它本来就没有落脚处, 而不是一条要报给模型的错
 */
function reportNote(ctx, text) {
  const line = String(text ?? '').trim()
  if (!line) return
  void call('overlay', { op: 'note', text: line }).catch((error) => {
    warn(ctx, `a note for the floating channel did not arrive: ${error?.message ?? error}`)
  })
}

/**
 * 她说一句"自己想说的" (2026-11-22: 统一出口)
 *
 * 以前这一句只推球 (`overlay op=say`), 门户与通知收不到. 现在它写进当前那一场的 `lw/out`,
 * 三端从同一份 jsonl 读 —— 一次写入, 谁都不用再各推一份
 *
 * 当前没有可说的那一场时抛错: 调用方要么先开一场, 要么把这句话落进正在说的那一场
 */
async function reportSay(text) {
  const line = String(text ?? '').trim()
  if (!line) return null
  const current = typeof voiceDelivery.current === 'string' ? voiceDelivery.current.trim() : ''
  if (current === '') throw new Error('there is no current conversation to say that in')
  return sayToConversation(current, { kind: 'text', text: line })
}

/**
 * 她贴一张表情 (2026-11-22: 统一出口)
 *
 * 参数是 `$DSH_HOME/lw/stickers/` 里的**文件名** (带路径的名字不认). 与 [reportSay] 同一条出口:
 * 写进当前那一场的 `lw/out`, 三端都从那份 jsonl 读, 不再只推球
 */
async function reportSticker(id) {
  const name = String(id ?? '').trim()
  if (!name) return null
  const current = typeof voiceDelivery.current === 'string' ? voiceDelivery.current.trim() : ''
  if (current === '') throw new Error('there is no current conversation to put that sticker in')
  return sayToConversation(current, { kind: 'sticker', sticker: name })
}

/* ── 判断层的落点 (2026-11-07) ─────────────────────────────────────────────── */

/**
 * 每条 `kind` 的缺省那句话
 *
 * 直推给球时用它 —— **不把数字念给主人听**: "王者荣耀今天 118 分钟"是判断的依据, 不是该说出口的
 * 那句话。想让她的语气不一样, 改 `lw/router.json` 的 `lines` 就行
 *
 * `rest` 不在这张表里: 它按应用分三档 (见 [ROUTER_REST_LINES]), 一句"起来走两步"对刷视频的人说不通
 */
const ROUTER_LINES = Object.freeze({
  wish: '今天还没动那件事, 要不要现在看一眼',
  chat: '在干嘛呢',
})

/**
 * `rest` 那一档的三句 (2.8.1 #10, 主人: "台词按应用分档")
 *
 * 游戏那句是原来的原句, 一个字都没改; 视频社交说的是"眼睛歇一下"; 其余应用一句中性的 ——
 * 拿"起来走两步"去劝一个在看文档的人, 读起来就像她没看懂他在干什么
 */
const ROUTER_REST_LINES = Object.freeze({
  game: '都这么久了, 起来走两步吧',
  social: '刷了有一会儿了, 眼睛歇一下吧',
  other: '这个看了挺久, 歇一会儿吧',
})

/** 某一档 rest 缺省说什么 (纯函数, 认不出来的档按"其余"那一句) */
function routerRestLine(tier) {
  return ROUTER_REST_LINES[String(tier ?? '')] ?? ROUTER_REST_LINES.other
}

/**
 * 直推给球的那一句 (说人话, 不带数字)
 *
 * `decision.lines[kind]` 是主人自己改过的那一句 (`router.json` 的 `lines` 段): 她写了就一律按她的,
 * 三档都算 —— 那是"她想怎么说", 不该被分档盖住
 */
function routerLine(decision) {
  const custom = decision?.lines?.[decision.kind]
  if (typeof custom === 'string' && custom.trim()) return custom.trim()
  if (decision?.kind === 'rest') return routerRestLine(decision?.tier)
  return ROUTER_LINES[decision.kind] ?? ''
}

/** 那份文件: `$DSH_HOME/lw/router.json` (规则 + 上一次判断 + 上次开口的时刻) */
function routerStatePath() {
  const home = process.env.DSH_HOME
  return home ? join(home, 'lw', 'router.json') : null
}

/** 读一份 JSON, 读不动就回 null (坏了与没有在这件事上是同一个意思) */
async function readRouterJson(path) {
  if (!path) return null
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return null
  }
}

/** 原子写一份 JSON (与 ball-phase.json / proactive.json 同一条路) */
async function writeRouterJson(path, payload) {
  if (!path) return
  const temporary = temporaryName(path)
  try {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(temporary, `${JSON.stringify(payload)}\n`)
    await rename(temporary, path)
  } catch (error) {
    console.warn(`luwi-channel: ${basename(path)} was not written: ${error?.message ?? error}`)
  }
}

/* ── 一天一场的账 (2.8.2 T2) ─────────────────────────────────────────────────
 *
 * `$DSH_HOME/lw/run.json` 是这一天这一场的唯一一本账: 哪一天、哪一场、哪一档、几轮、最近结论
 * `proactive.json` / `explore.json` 那两份照旧写 (面板与门户读它们), 这一本只加不改
 *
 * 判定全在 `run-state.mjs` 里 (纯函数, 判据 `tools/check-run.mjs` 真跑它), 这里只管读写
 */

/** 那一天那一场: `$DSH_HOME/lw/run.json` */
const RUN_STATE_FILE = 'run.json'


/** 这一本账在哪: 没设 DSH_HOME 就是 null */
function runStatePath() {
  const home = process.env.DSH_HOME
  return home ? join(home, 'lw', RUN_STATE_FILE) : null
}

/** 读这一本账, 读不动当没有 (坏了与没有在这件事上是同一个意思) */
async function runStateLoad() {
  const path = runStatePath()
  if (path === null) return null
  const raw = await readRouterJson(path)
  return raw === null ? null : normalizeRun(raw, {})
}

/** 把这一本账落下去 (原子写, 与 router.json 同一条路); 没有 DSH_HOME 就什么也不做 */
async function runStateSave(run) {
  const path = runStatePath()
  if (path === null || !run) return
  // mode 与 source 成对落盘: talk 档恒为 proactive 来源, work 档清空来源, 重启后不会认错
  const kept = run.mode === MODE_TALK ? { ...run, source: SOURCE_PROACTIVE } : { ...run, source: '' }
  currentRunMode = typeof run.mode === 'string' && run.mode !== '' ? run.mode : null
  currentRunSession = run.session === null || run.session === undefined ? null : String(run.session)
  await writeRouterJson(path, kept)
}

/** 旧账一次性迁移 (T2): `proactive.json` / `explore.json` 里还活着的这一场搬进 `run.json`;
 *  旧文件一个字节都不改 (只读保留), 已经有 run.json 就什么也不做 */
async function runStateMigrate() {
  const path = runStatePath()
  if (path === null) return false
  if ((await readRouterJson(path)) !== null) return false
  let run = null
  const talk = (await readRouterJson(proactiveStatePath()))?.run
  if (talk && typeof talk.session === 'string' && talk.session !== '') {
    const at = Number(talk.startedAt) || Date.now()
    run = {
      day: typeof talk.day === 'string' && talk.day !== '' ? talk.day : routerDayKey(at),
      session: talk.session,
      mode: 'talk',
      turns: 0,
      recent: [],
    }
  } else {
    const walk = (await readRouterJson(exploreStatePath()))?.run
    if (walk && typeof walk.session === 'string' && walk.session !== '') {
      const at = Number(walk.startedAt) || Date.now()
      run = { day: routerDayKey(at), session: walk.session, mode: 'work', turns: 0, recent: [] }
    }
  }
  if (run === null) return false
  await runStateSave(run)
  console.log(`luwi-channel: run.json was built from the older books (${run.mode}, day ${run.day});`
    + ' the old files stay read-only')
  return true
}

/** 启动时把这一本账接起来: 先补旧账 (只补一次), 再把今天这一场是哪一档接回来 */
async function runStateBoot() {
  await runStateMigrate()
  await runStateRestore()
}

/** 重启之后把今天这一场的档接回来 (读不到就当不知道, 闸退回老口径) */
async function runStateRestore() {
  try {
    const run = await runStateLoad()
    currentRunMode = typeof run?.mode === 'string' && run.mode !== '' ? run.mode : null
    currentRunSession = run?.session === null || run?.session === undefined ? null : String(run.session)
  } catch {
    currentRunMode = null
    currentRunSession = null
  }
}

/** 交接包四样 (T2 的跨天开场用): 情节最近 8 条 / 探索卡里的 nextTask / 未闭合的 wish / 还在盯的 checks */
async function runHandoffPack() {
  const pack = { episodes: [], nextTask: '', openWishes: [], checks: [] }
  const keep = (value) => {
    const one = typeof value === 'string' ? value.trim() : ''
    return one === '' ? null : one
  }
  try {
    const rows = await readEpisodes()
    pack.episodes = rows.slice(-8).map((one) => keep(one?.text ?? one?.summary ?? one?.what)).filter(Boolean)
  } catch (error) {
    console.warn(`luwi-channel: the handoff episodes were not read: ${error?.message ?? error}`)
  }
  try {
    const path = exploreTaskPath()
    if (path !== null) {
      const text = await readFile(path, 'utf8')
      const line = text.split('\n').map((one) => one.trim())
        .find((one) => one !== '' && !one.startsWith('#') && !one.startsWith('-') && !one.startsWith('>'))
      pack.nextTask = keep(line) ?? ''
    }
  } catch (error) {
    console.warn(`luwi-channel: the handoff nextTask was not read: ${error?.message ?? error}`)
  }
  try {
    const wishes = await readWishes()
    pack.openWishes = wishes
      .filter((one) => one?.done !== true && one?.closed !== true)
      .map((one) => keep(one?.text ?? one?.what ?? one?.title)).filter(Boolean).slice(0, 5)
  } catch (error) {
    console.warn(`luwi-channel: the handoff wishes were not read: ${error?.message ?? error}`)
  }
  try {
    const state = (await readRouterJson(routerStatePath())) ?? {}
    const checks = Array.isArray(state.checks) ? state.checks : []
    pack.checks = checks.map((one) => keep(one?.what ?? one?.text)).filter(Boolean).slice(0, 5)
  } catch (error) {
    console.warn(`luwi-channel: the handoff checks were not read: ${error?.message ?? error}`)
  }
  return pack
}

/** `sim.json.session.legacy` 为 true 时退回各自开一场的老路 (T2 的回退口径) */
async function runLegacyMode() {
  const sim = await readSimJson()
  return sim?.session?.legacy === true
}

/* ── 主动开口的节拍 (2026-11-28, R10) ───────────────────────────────────────
 *
 * 以前"到点"靠 `AlarmManager` (Kotlin 的 `RouterTick`), 而这台 vivo 会把后台闹钟冻住 —— 真机上
 * 56 次之后彻底停摆 (`dumpsys alarm` 的 `Reason=frozen`). 现在把节拍搬进**宿主进程**:
 * `DshHostService` 是前台服务, 进程活着 JS 计时器就走; AlarmManager 那条路照旧留着, 但它只是
 * 一个额外的触发源 (冷却 30 分钟会挡住重复开口).
 *
 * `nextAt` 落 `router.json` (宿主单写): 重启续上, 过期只补一拍. 关着时 60 s 看一眼开关 ——
 * 于是设置页打开之后最多一分钟就生效, 不用重启 host.
 */

const ROUTER_GAP_MIN_MS = 25 * 60_000
const ROUTER_GAP_MAX_MS = 55 * 60_000
const ROUTER_DAILY_CAP_DEFAULT = 6
const ROUTER_DAILY_CAP_MIN = 1
const ROUTER_DAILY_CAP_MAX = 12

/** `sim.json` 整份 (读不到当空对象; 判断层只读它的 `wake` 与 `router` 两段) */
async function readSimJson() {
  const home = process.env.DSH_HOME
  if (!home) return {}
  return (await readRouterJson(join(home, 'lw', 'sim.json'))) ?? {}
}

/** 下一次隔多久: 与 Kotlin `RouterTick.gapFor` 同一组数 (sim.json 的 wake 段可改) */
async function routerGapMs() {
  const sim = await readSimJson()
  const rawMin = Number(sim?.wake?.gapMinMs)
  const rawMax = Number(sim?.wake?.gapMaxMs)
  const min = Number.isFinite(rawMin) && rawMin > 0 ? rawMin : ROUTER_GAP_MIN_MS
  const max = Number.isFinite(rawMax) && rawMax > 0 ? rawMax : ROUTER_GAP_MAX_MS
  const low = Math.min(min, max)
  const high = Math.max(min, max)
  return low + Math.floor(Math.random() * Math.max(1, high - low))
}

/** `dailyCap` 收成 1..12 的整数 (纯函数): 缺省 / 坏值回 6, 越界夹回边界 */
function routerDailyCapOf(value) {
  const raw = Number(value)
  if (!Number.isFinite(raw)) return ROUTER_DAILY_CAP_DEFAULT
  return Math.min(ROUTER_DAILY_CAP_MAX, Math.max(ROUTER_DAILY_CAP_MIN, Math.floor(raw)))
}

/** 每日开口上限 (设置页写 `sim.json.router.dailyCap`, 缺省 6, 夹 1..12) */
async function routerDailyCap() {
  const sim = await readSimJson()
  return routerDailyCapOf(sim?.router?.dailyCap)
}

/** `router.json.budget` 里今天已经说了几句 (跨天自动归零) */
function routerBudgetOf(state, day) {
  const raw = state?.budget && typeof state.budget === 'object' ? state.budget : {}
  const same = String(raw.day ?? '') === day
  return {
    day,
    spoken: same ? Math.max(0, Number(raw.spoken) || 0) : 0,
    cap: Math.max(0, Number(raw.cap) || 0),
  }
}

/** 把下一拍写进 `router.json` (宿主单写; 别的键原样搬回去) */
async function writeRouterNextAt(next, patch = {}) {
  const state = (await readRouterJson(routerStatePath())) ?? {}
  await writeRouterJson(routerStatePath(), { ...state, ...patch, nextAt: next, lastTickAt: Date.now() })
}

/**
 * 这一刻该不该由宿主自己拍 (2026-12-05 T5 第七刀)
 *
 * 装了壳的安卓上, `router/tick` 已经由应用的 `LwJobs` 用 `setAlarmClock` 排好, 到点再叫宿主;
 * 这里若也开一条 `setTimeout` 链, 同一件事就排了两次 —— 主人会听见两拍。桌面上 (没有壳) 才轮到
 * 这里自己拍。
 */
function deviceShellOwnsClock() {
  // 2026-12-06 主人定: 让位前先看账 —— 「装在安卓上」不等于「壳真的把 router/tick 排上了」
  // 壳没排上 (旧壳 / 账本坏 / 权限被撤) 时宿主照旧自己拍, 不许两边都不动
  if (process.platform !== 'android') return false
  const forced = String(process.env.LW_HOST_CLOCK ?? '').trim() // '1' 宿主自己拍 / '0' 让位 / 空 = 看账
  if (forced === '1') return false
  if (forced === '0') return true
  return shellHasLiveTick()
}

/** 账本里有没有一条还活着的 router/tick (5 分钟内排过, 或还没到点) */
function shellHasLiveTick() {
  try {
    const home = process.env.DSH_HOME
    if (!home) return false
    const raw = readFileSync(join(home, 'lw', 'jobs.json'), 'utf8')
    const rows = JSON.parse(raw)?.jobs ?? []
    const now = Date.now()
    return rows.some(
      (one) => one?.source === 'router' && Number(one.nextAt) > now - 5 * 60_000,
    )
  } catch {
    return false
  }
}

/**
 * 判断层的节拍器: 开一次 `setTimeout` 链, 到点直接 `routerTick` (不再绕收件箱)
 *
 * 三种等待: 关着 → 60 s 后再看; 没排过 / 已过期 → 立刻一拍; 还没到 → 等到那一刻.
 * 任何一拍失败都按 gap 继续排 (一次投不出去不该把节拍停掉)
 *
 * 只在没有壳的机器上这么做; 壳里那一侧排了 (见 [deviceShellOwnsClock])。
 */
function startProactiveClock(ctx) {
  // 第一句就让位: 不 set 定时器, 也不掷 gap —— 到点由应用那条闹钟叫醒宿主
  if (deviceShellOwnsClock()) {
    console.log('luwi-channel: the judgement clock stands down (the app shell owns router/tick)')
    return
  }
  let disposed = false
  let timer = null
  const clear = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }
  const schedule = (waitMs) => {
    if (disposed) return
    clear()
    timer = setTimeout(() => {
      timer = null
      void beat()
    }, Math.max(250, Math.floor(waitMs)))
    // 不拦进程退出: 宿主停的时候这一拍本来也不该把进程拖住
    timer.unref?.()
  }
  const beat = async () => {
    try {
      const state = (await readRouterJson(routerStatePath())) ?? {}
      if (state?.tick?.enabled !== true) {
        schedule(60_000)
        return
      }
      const now = Date.now()
      const nextAt = Number(state?.nextAt) || 0
      if (nextAt > now) {
        schedule(nextAt - now)
        return
      }
      await routerTick(ctx)
    } catch (error) {
      warn(ctx, `the judgement clock missed one beat: ${error?.message ?? error}`)
    }
    // 无论这一拍说没说, 下一拍都按同一个间隔排 (failed 也不许把节拍停掉)
    try {
      const next = Date.now() + await routerGapMs()
      await writeRouterNextAt(next)
      schedule(next - Date.now())
    } catch (error) {
      schedule(ROUTER_GAP_MIN_MS)
    }
  }
  try {
    ctx.effect(() => () => {
      disposed = true
      clear()
    }, 'luwi-channel: the judgement clock')
  } catch (error) {
    warn(ctx, `the judgement clock could not be registered: ${error?.message ?? error}`)
  }
  // 起来先对一次账: 盘上有未来的 nextAt 就等它, 过期就补一拍, 关着就 60 s 后再看
  void beat()
}

/** 读 `signals.jsonl` 的尾部若干行 (应用写的, 一行一件事) */async function readRouterSignals(path, limit) {
  try {
    const text = await readFile(path, 'utf8')
    return text
      .split('\n')
      .filter(Boolean)
      .slice(-limit)
      .map((one) => {
        try {
          return JSON.parse(one)
        } catch {
          return null
        }
      })
      .filter(Boolean)
  } catch {
    return []
  }
}

/**
 * 「更多设置」那一份 `sim.json` 里属于判断层的那几个数 (2026-11-07 晚)
 *
 * 缺键 / 坏值一律**不放进结果**: `{ ...ROUTER_DEFAULTS, ...rules }` 里 spread 一个 undefined 会把
 * 缺省值盖成 undefined, 于是"没写"变成"没有", 判断层就静默地换了一套数
 */
function simRouterRules(sim) {
  const out = {}
  const put = (key, value) => {
    const number = Number(value)
    if (Number.isFinite(number) && number >= 0) out[key] = number
  }
  put('cooldownMs', sim?.router?.cooldownMs)
  put('chatChance', sim?.router?.chatChance)
  // 每错过一拍涨多少 (2.8.1 #11): 0 = 不递增, 与改动前逐字一致
  put('chatChanceStep', sim?.router?.chatChanceStep)
  put('chatAfterMs', sim?.router?.chatAfterMs)
  put('ignoredCooldownMs', sim?.router?.ignoredCooldownMs)
  put('preSleepWaitMs', sim?.wake?.preSleepWaitMs)
  // 打扰成本那三档 (2.8.1 #29): 由「更多设置」的 `interrupt` 段给, 缺键就由 ROUTER_DEFAULTS 兜底
  put('gameCost', sim?.interrupt?.gameCost)
  put('callCost', sim?.interrupt?.callCost)
  put('recentCost', sim?.interrupt?.recentCost)
  return out
}

/**
 * 判断层里那两把"由她自己定"的尺子 (2026-11-10 主人: "那两个设置应该由探索或主动对话时自己决定")
 *
 * 以前它们写在「更多设置」页、落 `sim.json`; 现在那一页没有了, 只剩 `router.json.rules` 这一处写点:
 * 探索收尾的 `rules` 或对话里的 `lw_router op=rules`。**范围写死在这里**: 模型给 0 或 99999 都夹回来,
 * 缺省仍由 [ROUTER_DEFAULTS] 给 (120 分钟 / 60 天)
 */
const ROUTER_RULE_RANGES = Object.freeze({
  appMinutes: { min: 5, max: 1_440 },
  wishDays: { min: 1, max: 365 },
})

/**
 * 上一版的名字 (2.8.1 #10): 旧键 `gameMinutes` → 新键 `appMinutes`
 *
 * **只读迁移**: 文件里认得到旧键就按它算一次新口径, 写的时候一定把旧键删掉 (见 [writeRouterRules]
 * 与 [migrateRouterRules])
 */
const ROUTER_LEGACY_RULES = Object.freeze({
  gameMinutes: 'appMinutes',
})

/**
 * 把一份 `{appMinutes, wishDays}` 收干净 (纯函数)
 *
 * 不认识的键丢掉, 坏值丢掉, 越界夹进范围; 一个能用的都没有时回 `{}` —— 调用方据此决定"什么都不写"
 * (写一个空对象会把已有的两把尺子清掉, 那不是"没交")
 *
 * 旧键那一支是**迁移**, 不是读取: `gameMinutes` 说的是"游戏满多久", 现在这条说的是"任意一个应用满
 * 多久", 同一根线换个口径会把 100 分钟铺到所有应用上 (比新缺省还松, 一天能响好几回) —— 所以认到旧键
 * 就把新键落回缺省, 而不是把旧数字搬过来
 */
function normalizeRouterRules(input) {
  const out = {}
  if (!input || typeof input !== 'object') return out
  /** 一个键收成范围内的整数, 缺键 / 坏值一律回 null (交给下一支去判) */
  const cleanNumber = (source, key, range) => {
    const raw = source?.[key]
    if (raw === undefined || raw === null || raw === '') return null
    const number = Math.round(Number(raw))
    if (!Number.isFinite(number)) return null
    return Math.min(range.max, Math.max(range.min, number))
  }
  for (const [key, range] of Object.entries(ROUTER_RULE_RANGES)) {
    const direct = cleanNumber(input, key, range)
    if (direct !== null) {
      out[key] = direct
      continue
    }
    // 新键没给 (或给的是坏值) 时看旧键: 认到就把新缺省写上, 顺序也跟着范围表走
    const legacy = Object.keys(ROUTER_LEGACY_RULES).find((one) => ROUTER_LEGACY_RULES[one] === key)
    if (!legacy) continue
    const raw = input[legacy]
    if (raw === undefined || raw === null || raw === '') continue
    // 坏值不算"认到了旧键": 那一份文件本来就该当没有
    if (!Number.isFinite(Number(raw))) continue
    out[key] = ROUTER_DEFAULTS[key]
  }
  return out
}

/**
 * 读进来的那一份 `rules` 收成新口径 (纯函数, 只读迁移)
 *
 * 旧文件里可能还留着 `gameMinutes`: 这里把它换成 `appMinutes` 的缺省, **并把旧键丢掉** —— 于是
 * `lw_router op=status` 报的是新口径, 而下一次谁写 `router.json` 时那份文件就干净了
 */
function migrateRouterRules(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {}
  // 两把尺子排在前面 (按范围表的顺序), 别的键原样跟在后面, 旧键一个都不带出去 —— 于是同一份文件
  // 迁移过后写出来的形状是定死的, 不会因为键的先后顺序每次都换一个样子
  const out = { ...normalizeRouterRules(input) }
  for (const [key, value] of Object.entries(input)) {
    if (key in ROUTER_LEGACY_RULES) continue
    if (key in out) continue
    out[key] = value
  }
  return out
}

/** 这一份 rules 里还有没有旧键 (整个 `readRouterInputs` 只据此补写一次) */
function hasLegacyRouterRules(input) {
  if (!input || typeof input !== 'object') return false
  return Object.keys(ROUTER_LEGACY_RULES).some((key) => key in input)
}

/**
 * 把两把尺子写进 `router.json.rules` (读-改-写, 保留那份文件里别的键)
 *
 * 与 `exploreChecksWrite` 同一个形状: 先读整份再写回, 于是探索的 `checks`、判断层的 `last` 不会被这一下
 * 抹掉。一次只写交上来的那几个键 —— 只给 `appMinutes` 时 `wishDays` 保持原样; 旧键 `gameMinutes`
 * 在写回时一定被删掉 (迁移只做一次, 之后那份文件里就没有它了)
 */
async function writeRouterRules(rules) {
  const clean = normalizeRouterRules(rules)
  if (Object.keys(clean).length === 0) return { rules: {}, written: 0, error: 'no appMinutes / wishDays to write' }
  const path = routerStatePath()
  if (!path) return { rules: {}, written: 0, error: 'this profile has no DSH_HOME' }
  const state = (await readRouterJson(path)) ?? {}
  const existing = migrateRouterRules(state?.rules && typeof state.rules === 'object' ? state.rules : {})
  const merged = { ...existing, ...clean }
  await writeRouterJson(path, { ...state, v: 1, rules: merged })
  return { rules: merged, written: Object.keys(clean).length }
}

/**
 * 判断层的日历窗口: 现在前后各看多远
 *
 * 往前一小时是给"刚开完会"那类事后判法留的位置 (这一批只做 `beforeMinutes`, 窗口不必跟着改),
 * 往后一天够盖到明早 —— 再远就不该由"每一拍问一次桥"来承担
 */
const ROUTER_CALENDAR_BEHIND_MS = 60 * 60 * 1000
const ROUTER_CALENDAR_AHEAD_MS = 24 * 60 * 60 * 1000

/** 桥这一趟最多等多久: 判断层每一拍都要过这里, 它慢等于判断层慢 */
const ROUTER_CALENDAR_TIMEOUT_MS = 1500

/** 同一份日历读数在内存里留多久 (一拍一次本来就用不上缓存, 留着是给"准点那一拍"连发) */
const ROUTER_CALENDAR_TTL_MS = 60 * 1000

/** 缓存: `{ at, value }` —— `at` 用真钟, 不看调用方给的 `now` */
let routerCalendarCache = { at: 0, value: null }

/** 上一拍读到了没有 (只在变化时记一行日志, 不每拍刷屏) */
let routerCalendarAvailable = null

/**
 * 这一刻的日历 (宿主问应用一次桥, 读不到就 fail-open)
 *
 * 为什么是"每拍问一次"而不是另造一份文件: 日历的写者是系统与别人的日历应用, 宿主抄一份进来就得回答
 * "谁写、谁读、什么时候过期"这三个问题 —— 桥本来就是"宿主问、应用答"这一条路, 问一次最便宜。
 * 读不到 (没权限 / 桥不通 / 超时) 一律回 `available: false`: 这一拍 event 类不命中, 但别的档照旧
 */
async function readCalendarWindow(now = Date.now()) {
  const stamp = Date.now()
  const cached = routerCalendarCache.value
  if (cached !== null && stamp - routerCalendarCache.at < ROUTER_CALENDAR_TTL_MS) return cached
  let value
  try {
    const pending = call('calendarWindow', {
      from: now - ROUTER_CALENDAR_BEHIND_MS,
      to: now + ROUTER_CALENDAR_AHEAD_MS,
      limit: 200,
    })
    // 超时那一支会把这条 promise 丢掉, 但它的失败必须有落点 —— 否则是一个 unhandled rejection
    pending.catch(() => {})
    const answer = await Promise.race([
      pending,
      new Promise((_resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`the app did not answer within ${ROUTER_CALENDAR_TIMEOUT_MS}ms`)),
          ROUTER_CALENDAR_TIMEOUT_MS,
        )
        // 定时器不许把进程按住: 宿主空闲时也要退得掉
        if (typeof timer?.unref === 'function') timer.unref()
      }),
    ])
    value = {
      available: answer?.available === true,
      why: String(answer?.why ?? ''),
      at: Number(answer?.at) || now,
      events: Array.isArray(answer?.events) ? answer.events : [],
    }
  } catch (error) {
    value = { available: false, why: String(error?.message ?? error), at: now, events: [] }
  }
  if (routerCalendarAvailable !== value.available) {
    routerCalendarAvailable = value.available
    if (value.available) {
      console.log('luwi-channel: the calendar is readable, so event checks can fire')
    } else {
      console.warn(
        `luwi-channel: the calendar is not readable (${value.why}), so event checks do not fire`,
      )
    }
  }
  routerCalendarCache = { at: stamp, value }
  return value
}

/**
 * 判断要的全部输入, 一次读齐
 *
 * 四份文件全是**别人写的**: `usage.json` / `signals.jsonl` 归应用, `wishes.json` 归这里,
 * `proactive-gate.json` 归应用。读不到一律当空 —— 判断层不该因为少一份文件就停摆
 *
 * 2026-11-07 晚又多了两样: `sim.json` (「更多设置」的阈值, 盖在同一份规则表上) 与
 * `router.json` 的 `checks` / `checksSaid` (探索交来的检测项与"今天提过了"那笔账)
 *
 * 2026-11-10 再添一格 `calendar`: 事件型检测项要的是"日历里下一件事什么时候开始", 而它只在设备上 ——
 * 一次 1.5 s 上限的桥调用, 读不到就是 `available: false`, 判断层照旧跑
 */
async function readRouterInputs() {
  const home = process.env.DSH_HOME
  if (!home) return null
  const lw = join(home, 'lw')
  const state = (await readRouterJson(routerStatePath())) ?? {}
  // **旧键只读迁移一次** (2.8.1 #10): 那份文件里还留着 `gameMinutes` 就就地换成 `appMinutes` 的缺省
  // 并把旧键删掉 —— 只动 `rules` 这一格, `last` / `checks` / `checksSaid` 那些账原样带回去;
  // 迁移之后这一行不再触发 (旧键已经没了)
  if (hasLegacyRouterRules(state?.rules)) {
    state.rules = migrateRouterRules(state.rules)
    await writeRouterJson(routerStatePath(), { ...state, v: 1 })
  }
  const wishes = ((await readRouterJson(join(lw, 'wishes.json')))?.items) ?? []
  const usage = (await readRouterJson(join(lw, 'usage.json'))) ?? {}
  const signals = await readRouterSignals(join(lw, 'signals.jsonl'), 60)
  const gate = (await readRouterJson(join(lw, 'proactive-gate.json'))) ?? {}
  const settings = (await readRouterJson(join(home, 'automations', 'settings.json'))) ?? {}
  const sim = (await readRouterJson(join(lw, 'sim.json'))) ?? {}
  // **他上一次主动说话是什么时候** (2026-11-07): 退让那一条要判"她说完之后他有没有接"
  const inboxTail = await readRouterSignals(join(home, 'voice', 'inbox.jsonl'), 60)
  const lastUserAt = inboxTail
    .filter((one) => ['voice', 'keyboard', 'ball'].includes(String(one?.source ?? '')))
    .reduce((max, one) => Math.max(max, Number(one?.at ?? 0) || 0), 0)
  const ignored = await refreshIgnored(lastUserAt)
  // 这几拍她"该找句话却没说出口"累计了几次 (2.8.1 #11): 随口一句那条概率按它往上抬
  const chatMisses = Math.max(0, Number(state?.chatMisses ?? 0) || 0)
  // 静默窗口 (2026-11-20 起**只有一份**): `automations/settings.json` 的 `quiet` 段 ——
  // 设置 → 活动 → 更多设置 里那三行写的也是它 (见应用侧 `QuietHours`), 到点主动场读的也是它。
  // 老 `sim.json` 的 `wake.quiet*` 由应用在宿主起来时搬过去, 这里不再看那一份
  const window = String(settings?.quiet?.window ?? '')
  const [from, to] = window.split(/[-~]/).map((one) => one.trim())
  const quiet = { enabled: settings?.quiet?.enabled === true, from, to }
  const lastSpokenAt = Math.max(
    Number(state?.lastSpokenAt ?? 0) || 0,
    Number(gate?.lastAt ?? 0) || 0,
  )
  return {
    now: Date.now(),
    quiet,
    lastSpokenAt,
    ignored,
    // 2.8.1 #11: 随口一句那条概率的"欠账" —— 每错过一拍 +1, 开口就清零
    chatMisses,
    lastUserAt,
    // 2.8.3 P0-3: rest 按"使用事件"去重的那本账 (日期 + tier + 应用 + 使用时段)
    restGuard: state?.restGuard && typeof state.restGuard === 'object' ? state.restGuard : null,
    usage,
    wishes: Array.isArray(wishes) ? wishes : [],
    signals,
    // 规则表按新口径收一遍 (2.8.1 #10): 旧文件里的 `gameMinutes` 在这里换成 `appMinutes` 的缺省
    rules: migrateRouterRules({ ...(state?.rules ?? {}), ...simRouterRules(sim) }),
    checks: Array.isArray(state?.checks) ? state.checks : [],
    checksSaid: state?.checksSaid && typeof state.checksSaid === 'object' ? state.checksSaid : {},
    // 一场主动对话最多发几条 (`send` 段): 2026-11-14 主人 —— 检测项在那一场里占几条, 由这个上限决定
    send: sim?.send && typeof sim.send === 'object' ? sim.send : {},
    // 事件型检测项的唯一输入 (2026-11-10): 读不到就是 available: false, 那条判法不命中
    calendar: await readCalendarWindow(Date.now()),
  }
}

/**
 * 数"她说了几次没人接" (2026-11-07)
 *
 * 判据只有一条: **上一次开口之后, 主人有没有主动说过话** (`voice` / `keyboard` / `ball` 三个来源
 * 里的任意一行)。说过就清零, 没说过就 +1 —— 而同一个"上次开口"只数一次 (`countedFor`), 否则
 * 每 25 分钟一拍就涨一次, 半小时就能把一个人判成"叫不动"
 *
 * @returns 现在累计几次没人接 (0~5)
 */
async function refreshIgnored(lastUserAt) {
  const path = routerStatePath()
  const state = (await readRouterJson(path)) ?? {}
  const awaiting = state?.awaiting
  const awaitingAt = Number(awaiting?.at ?? 0) || 0
  if (awaitingAt <= 0) return Math.max(0, Number(state?.ignored ?? 0) || 0)
  if (lastUserAt > awaitingAt) {
    // 他接话了: 这笔账清零 (下一次没人接才重新数)
    await writeRouterJson(path, { ...state, v: 1, ignored: 0, awaiting: null, countedFor: 0 })
    return 0
  }
  if (Number(state?.countedFor ?? 0) === awaitingAt) {
    return Math.max(0, Number(state?.ignored ?? 0) || 0)
  }
  const ignored = Math.min(5, (Number(state?.ignored ?? 0) || 0) + 1)
  await writeRouterJson(path, { ...state, v: 1, ignored, countedFor: awaitingAt })
  return ignored
}

/**
 * 一场主动对话的"发几条 / 检测项占几条" (纯函数, 2026-11-14)
 *
 * 主人的口径: **一次主动对话要结合多个检测项, 可以少, 但不能没有** —— 而"几个"不另设参数,
 * 由发送上限(`sim.json` 的 `send` 段)算出来: 一场最多发 N 条, 检测项至多占一半(向上取整),
 * 至少一条。
 *
 * N 跟着 `burstEnabled` 走: 关掉分条就是一句, 那时检测项也只有一条名额 —— 否则就是"要求她说
 * 六条, 可链路只放一条"。上界 6 与 `SimSetting.Default.SEND_BURST_MAX` 同一个数(`check-sim` 盯两处相等)
 *
 * | N | 1 | 2 | 3 | 4 | 5 | 6 |
 * | 检测项 | 1 | 1 | 2 | 2 | 3 | 3 |
 */
function routerCheckQuota(send) {
  const burst = send?.burstEnabled !== false
  const raw = Number(send?.burstMaxMessages ?? 6)
  const wanted = Number.isFinite(raw) ? Math.round(raw) : 6
  const maxMessages = burst ? Math.min(6, Math.max(1, wanted)) : 1
  const checkMessages = Math.min(maxMessages, Math.ceil(maxMessages / 2))
  return { maxMessages, checkMessages }
}

/**
 * 叫醒一场主动对话时的开场正文
 *
 * **brief 不是台词**: 它是"为什么现在说"的事实, 说成什么人话由这一场决定 —— 所以这里明确要求
 * 它别复述这一行
 *
 * 2026-11-14 主人: 一次主动对话要**结合多个检测项** —— 于是这里多两段: 这一拍真触发了的那几条
 * (按判断层给的 `hits`), 以及她此刻盯着的全部检测项 (当背景), 末尾按 [routerCheckQuota] 派配额。
 * 配额写死在提示词里, 因为"发几条"这一侧只有 `send` 段知道; 而"至少一条落在检测项上"是一条
 * 硬要求, 不是建议
 */
function routerStartLine(decision, checks = [], checksSaid = {}, quota = { maxMessages: 1, checkMessages: 1 }) {
  const all = (Array.isArray(checks) ? checks : [])
    .filter((one) => one && one.enabled !== false && String(one?.what ?? '').trim() !== '')
  const rows = all.map((one) => {
    const kind = String(one?.when?.kind ?? '')
    const at = String(one?.at ?? '')
    const said = checksSaid && checksSaid[String(one?.id ?? '')] ? ' · 已经说过' : ''
    return `- ${String(one.what).trim()}${kind ? ` (${kind}${at ? ` ${at}` : ''})` : ''}${said}`
  })
  const hitOf = new Map((Array.isArray(decision?.hits) ? decision.hits : []).map((one) => [String(one.id), one]))
  const fired = all
    .filter((one) => hitOf.has(String(one?.id ?? '')))
    .map((one) => {
      const hit = hitOf.get(String(one.id)) ?? {}
      return `- ${String(one.what).trim()}: ${String(hit.fact ?? '')}`
    })
  const maxMessages = Math.max(1, Number(quota?.maxMessages ?? 1) || 1)
  const checkMessages = Math.min(maxMessages, Math.max(0, Number(quota?.checkMessages ?? 0) || 0))
  const quotaLines = all.length === 0
    ? ['这一场没有检测项可提 —— 想说别的就说别的.']
    : [
        `这一场最多发 ${maxMessages} 条消息; 其中 ${checkMessages} 条要落在检测项上:`,
        '- 至少 1 条, 一条都不提不算数; 也不许多过那几条',
        '- 一条消息只说一件事: 两条检测项就两条消息, 不要并成一句, 也不要列出这张单子',
        '- 先说这一拍真触发了的, 其余的当背景知道着就够了',
      ]
  return [
    `[她的判断] ${decision.kind}: ${decision.brief}`,
    '开场不要复述这一行, 也不要说"我注意到" —— 直接说那句人话, 一两句',
    '说完就停, 不追问; 想记住的事用 lw_wish 记下来',
    '',
    ...(fired.length > 0 ? ['这一拍真触发了的:', ...fired, ''] : []),
    ...(rows.length > 0 ? ['你此刻盯着的检测项 (全部):', ...rows, ''] : []),
    ...quotaLines,
  ].join('\n')
}

/**
 * 说完之后记三笔账: 这次开口的时刻, 未了的事"今天提过了", 探索交来的那几条"这一次说过了"
 *
 * 2026-11-14: 一场可能被派了多条检测项 —— 她实际说了几条宿主无从知道, 所以按**派单**记账
 * (取 `hits` 的前 `checkMessages` 条, 与开场那一份配额逐条对齐). 宁可少说一次, 也不要连着
 * 两拍说同一件事
 */
async function routerMarkSaid(decision, quota = { checkMessages: 1 }) {
  const home = process.env.DSH_HOME
  if (!home) return
  const now = Date.now()
  const day = routerDayKey(now)
  const state = (await readRouterJson(routerStatePath())) ?? {}
  // 每日开口的账 (2026-11-28, R10): 真说出口了才 +1, 跨天从 0 起
  const budgetBefore = routerBudgetOf(state, day)
  const budget = {
    day,
    spoken: budgetBefore.spoken + 1,
    cap: await routerDailyCap(),
  }
  const saidBefore = (state?.checksSaid && typeof state.checksSaid === 'object') ? state.checksSaid : {}
  // 键来自判断那一侧 (usage / time 是当天, event 是 `日期@startMs`): 这里只负责照抄
  const saidKey = typeof decision?.key === 'string' && decision.key !== '' ? decision.key : day
  const assigned = (Array.isArray(decision?.hits) ? decision.hits : [])
    .slice(0, Math.max(1, Number(quota?.checkMessages ?? 1) || 1))
  const checksSaid = assigned.length > 0
    ? { ...saidBefore, ...Object.fromEntries(assigned.map((one) => [String(one.id), String(one.key)])) }
    : (decision?.kind === 'check' && decision?.id
      ? { ...saidBefore, [String(decision.id)]: saidKey }
      : saidBefore)
  // 2.8.3 P0-3: rest 提醒按使用事件记账 (同一份纯函数生成, 判据拿它模拟多拍)
  const restGuard = routerRestGuardOf(decision, now)
  await writeRouterJson(routerStatePath(), {
    ...state,
    v: 1,
    at: now,
    lastSpokenAt: now,
    // 这一笔是"退让"那条的起点: 下一次判断时看它之后他有没有说话 (见 [refreshIgnored])
    awaiting: { at: now, kind: String(decision?.kind ?? '') },
    last: decision,
    // **开口即清零** (2.8.1 #11): 这一支本来就只在真的说出来之后调, 所以那一笔"错过几次"的
    // 欠账直接写 0 —— +1 只在 [routerTick] 的未开口分支里 (见 [nextChatMisses])
    chatMisses: 0,
    // 压住的那笔账真说出来了就清掉 (2.8.1 #29): 留着它会让 `lw_router op=status` 一直报"攒着"
    heldBack: null,
    budget,
    // 同一次连续使用只提醒一次; 非 rest 开口不动上一笔 restGuard (展开 ...state 保留)
    ...(restGuard ? { restGuard: { ...restGuard } } : {}),
    ...(Object.keys(checksSaid).length > 0 ? { checksSaid } : {}),
  })
  if (decision?.kind !== 'wish' || !decision?.id) return
  const items = await readWishes()
  const updated = items.map((one) => {
    if (String(one?.id ?? '') !== decision.id) return one
    const said = Array.isArray(one.said) ? one.said.filter(Boolean) : []
    return { ...one, said: [...new Set([...said, day])].slice(-30) }
  })
  await writeWishes(updated)
}

/** 记着的事最多几条: 记太多等于什么都不记 */
const WISH_MAX = 64

/** 那份文件: `$DSH_HOME/lw/wishes.json` (宿主单写者, 判断层与 `lw_wish` 共用) */
function wishesPath() {
  const home = process.env.DSH_HOME
  return home ? join(home, 'lw', 'wishes.json') : null
}

/** 现在记着哪几件 (读不动就是空的: 这一份坏了不该让她连一句话都说不出) */
async function readWishes() {
  const file = (await readRouterJson(wishesPath())) ?? {}
  const items = Array.isArray(file.items) ? file.items : []
  return items.filter((one) => one && typeof one === 'object')
}

/** 整份重写 (原子写; 超过 [WISH_MAX] 就从最老的丢) */
async function writeWishes(items) {
  await writeRouterJson(wishesPath(), { v: 1, at: Date.now(), items: items.slice(-WISH_MAX) })
}

/** 她学到的词最多几条 (与 QQ 桥接那一份同一个量级) */
const SLANG_MAX = 2000

/** 一个字段最长多少字 */
const SLANG_FIELD_MAX = 300

/** `slang.md` 里最多列几条 (再多就不是"她说话带点你的词", 是贴词典) */
const SLANG_IN_MARKDOWN = 20

/** 那份文件: `$DSH_HOME/lw/slang.json` */
function slangPath() {
  const home = process.env.DSH_HOME
  return home ? join(home, 'lw', 'slang.json') : null
}

/** 给模型看的那一份 (她自己读, 不是给人看的界面) */
function slangMarkdownPath() {
  const home = process.env.DSH_HOME
  return home ? join(home, 'lw', 'slang.md') : null
}

/** 现在记着哪些词 (候补也算, 状态在每一条里) */
async function readSlang() {
  const file = (await readRouterJson(slangPath())) ?? {}
  const entries = Array.isArray(file.entries) ? file.entries : []
  return entries.filter((one) => one && typeof one.content === 'string' && one.content.trim())
}

async function writeSlang(entries) {
  await writeRouterJson(slangPath(), { v: 1, at: Date.now(), entries: entries.slice(-SLANG_MAX) })
}

/**
 * 把"已经确认"的那些词写成一份 markdown, 给会话读
 *
 * 为什么另写一份 md 而不是让她直接读 json: 这一份是**念给她听的句子**, 不是数据 —— 会话里 `read`
 * 一次就懂, 不必自己解析状态与字段
 */
async function renderSlang() {
  const target = slangMarkdownPath()
  if (!target) return 0
  const entries = await readSlang()
  const confirmed = entries.filter((one) => one?.status === 'confirmed').slice(-SLANG_IN_MARKDOWN)
  const rules = [
    '# 主人说话里的那些词',
    '',
    '用得上就用, 不要解释这个词是什么意思, 也不要在正式场合用。',
    '没有合适的就空着, 硬凑一个词比不用更像机器人。',
    '',
  ]
  const body = confirmed.map((one) => {
    const meaning = one?.meaning ? ` — ${one.meaning}` : ''
    const example = one?.example ? ` (例: ${one.example})` : ''
    return `- ${one.content}${meaning}${example}`
  })
  await mkdir(dirname(target), { recursive: true }).catch(() => {})
  await writeFile(target, `${[...rules, ...body].join('\n')}\n`).catch(() => {})
  return confirmed.length
}

/**
 * 每一拍留一份样本 (2026-12-08, 落实表 #10)
 *
 * `last` 只在"这一拍没开口"时才写 (见 [routerTick]), 于是**放行那一档(clear)在真机上一个字都不落**
 * —— 验收要的"三档各见一次"因此在真机上永远凑不齐, 与参数无关。这里另开一格 `samples`: 每拍都记
 * `band` / `roll` / `pass` / `say` / `kind` / `why`, **按档各留** [ROUTER_SAMPLE_MAX] 条 (新的在前)
 *
 * 两条硬口径 (2026-12-08 轮内审查):
 * 1. 第一层就早退的拍 (静默 / 沉睡前 / 冷却 / 通话) **没有真判断**, gate 是被补出来的 drop ——
 *    记成 `band: 'skip'`, 不许冒充 drop, 否则真 drop 读数会被它挤掉, 验收读到的也是假的
 * 2. `say` 记的是"这一拍判断该不该说", 不是"真的说了" —— 每日上限到顶、静音期都会 say:true 却不开口,
 *    所以样本里同时带 `why`, 复盘看 `why` 那格才知道它停在哪一步
 *
 * **`last` 的形状一个字都不改** —— 面板与判据读的仍是那一格, 这里只是可核对的序列
 */
const ROUTER_SAMPLE_MAX = 8
const ROUTER_SAMPLE_BANDS = ['clear', 'grey', 'drop', 'skip']

async function routerSampleTick(inputs, decision) {
  const path = routerStatePath()
  if (!path) return
  // 读坏了 (半截 JSON / 瞬时报错) 就**不写**: 这一写会把别人的键 (rules / checks / budget) 抹成只剩 samples
  let state = null
  try {
    state = JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if (error?.code !== 'ENOENT') return
    state = {}
  }
  const gate = decision?.gate && typeof decision.gate === 'object' ? decision.gate : null
  const kind = String(decision?.kind ?? '')
  // 第一层早退的拍没有 gate, kind 也是空的: 那是"没判到", 不是 drop
  const band = !gate || kind === '' ? 'skip' : String(gate.band ?? 'skip')
  const roll = gate?.roll === null || gate?.roll === undefined ? null : Number(gate.roll)
  const one = {
    at: Number(inputs?.now) || Date.now(),
    band,
    roll: Number.isFinite(roll) ? roll : null,
    pass: gate?.pass === true,
    say: decision?.say === true,
    kind,
    act: String(decision?.act ?? ''),
    why: String(decision?.why ?? ''),
  }
  const prev = Array.isArray(state.samples) ? state.samples : []
  // 按档各留 N 条: 一夜静默之后 clear / grey / drop 仍能各躺一条, 不会被最新那档冲光
  const buckets = new Map()
  for (const item of [one, ...prev]) {
    const name = String(item?.band ?? '')
    if (!buckets.has(name)) buckets.set(name, [])
    const list = buckets.get(name)
    if (list.length < ROUTER_SAMPLE_MAX) list.push(item)
  }
  const known = ROUTER_SAMPLE_BANDS.filter((name) => buckets.has(name))
  const unknown = [...buckets.keys()].filter((name) => !ROUTER_SAMPLE_BANDS.includes(name))
  const samples = [...known, ...unknown].flatMap((name) => buckets.get(name))
  await writeRouterJson(path, { ...state, samples })
}

/**
 * 唤醒那一下: 读齐输入 -> 判断 -> 要么直推一句, 要么开一场主动对话
 *
 * 直推优先 (`to === 'ball'`): 球那一场还在的时候, 一句话就够了 —— 为一句提醒开一整场会话是
 * 拿全量上下文换一句"歇会儿吧"
 */
async function routerTick(ctx) {
  return queueRouterLedger(() => routerTickOnce(ctx))
}

async function routerTickOnce(ctx) {
  const inputs = await readRouterInputs()
  if (inputs === null) return { skipped: true, why: 'this profile has no DSH_HOME' }
  // 2.8.2 T1: 真机上走新契约 —— `last` 里多出 `act` / `score` / `gate`, 面板与判据读同一份
  const decision = judgeRouterV2({ ...inputs, contract: 'v2' })
  // #10: 先落这一拍的样本再分支 —— 开口那一档也要留痕, 否则三档在真机上凑不齐
  await routerSampleTick(inputs, decision)
  if (decision.say !== true) {
    const state = (await readRouterJson(routerStatePath())) ?? {}
    const held = decision.heldBack && typeof decision.heldBack === 'object' ? decision.heldBack : null
    await writeRouterJson(routerStatePath(), {
      ...state,
      v: 1,
      at: inputs.now,
      last: decision,
      // 这一拍"该找句话却没说出口"就记一笔 (2.8.1 #11): 下一拍随口一句的概率高 20%,
      // 静默 / 冷却 / 退让期那些拍不算 (见 [nextChatMisses])
      chatMisses: nextChatMisses(state, decision),
      // **被成本压住的那一拍会计账** (2.8.1 #29): 哪一件、多贵、为什么 —— 下一拍接着算,
      // 真的开口了由 [routerMarkSaid] 清掉。别的拍 (静默 / 冷却) 不动上一笔账
      ...(held
        ? {
          heldBack: {
            at: inputs.now,
            kind: String(held.kind ?? ''),
            cost: Number(held.cost) || 0,
            why: Array.isArray(held.why) ? held.why : [],
          },
        }
        : {}),
    })
    if (held) {
      console.log(
        `luwi-channel: the router held back (cost ${Number(held.cost) || 0}, ${String(held.kind ?? '')}`
          + ` ${Number(held.score) || 0})`,
      )
    }
    return { said: false, why: decision.why }
  }
  // 这一场能发几条 / 检测项占几条: 由 `send` 段算 (2026-11-14), 开场与记账用的是同一个数
  const quota = routerCheckQuota(inputs.send)
  // 他要求安静那一段 (方案 §8.2 第三条): 连球那一场还开着的直推也一起停 —— 只拦 `startProactive`
  // 的话, 最常用的那一条路上"停 7 天"根本不成立 (2026-11-20 审查)
  const mutedUntil = Number((await readRelation())?.mutedUntil ?? 0) || 0
  if (mutedUntil > Date.now()) {
    console.log(`luwi-channel: the router stayed quiet (he asked until ${new Date(mutedUntil).toISOString()})`)
    return { said: false, why: 'muted' }
  }
  // 每日上限 (2026-11-28, R10): 到顶就不开这一场 (省一次模型调用), 面板上写"今天 6/6"
  const cap = await routerDailyCap()
  const budget = routerBudgetOf((await readRouterJson(routerStatePath())) ?? {}, routerDayKey(Date.now()))
  if (budget.spoken >= cap) {
    console.log(`luwi-channel: the daily budget is used up (${budget.spoken}/${cap})`)
    await writeRouterNextAt(Date.now() + await routerGapMs(), {
      budget: { day: budget.day, spoken: budget.spoken, cap },
    })
    return { said: false, why: 'daily cap' }
  }
  // 同一场还有上一拍未确认的开口待记账: 连点 / 重叠唤醒不再开第二拍把它覆盖
  const routerToday = routerDayKey(Date.now())
  const liveSession = proactiveRun?.day === routerToday && typeof proactiveRun?.session === 'string'
    ? proactiveRun.session
    : ''
  if (liveSession !== '' && pendingRouterSaid.has(liveSession)) {
    console.log(`luwi-channel: the router skipped this beat (speech pending for proactive ${shortSession(liveSession)})`)
    return { said: false, why: 'router speech pending', via: 'proactive', session: liveSession }
  }
  const opening = routerStartLine(decision, inputs.checks, inputs.checksSaid, quota)
  // **到点就是一场对话** (2026-11-28, R10): 不再开探索 —— 探索是后台工作场 (读屏 / 写摘要), 不是
  // "她来找你说话". 到点那一支只开主动场 (一天一场, 由 [startProactive] 复用), 探索仍由她自己叫
  const started = await startProactive(ctx, {
    text: opening,
    via: 'router',
  })
  if (started?.started === false) {
    return { said: false, why: started?.why ?? 'proactive did not start', via: 'proactive' }
  }
  // 2.8.3 P0: 这一拍只是开出一轮, 模型还没决定说不说 —— "已开口"账等 lw_say 真的写盘
  // (或 turn/end 确认本轮说过) 之后由 [routerConfirmSaid] 落; 沉默轮次不记开口次数
  const sessionId = String(started?.session ?? '')
  if (!rememberPendingRouterSaid(sessionId, { decision, quota, at: Date.now() })) {
    console.warn(`luwi-channel: the router pending speech was not recorded (session ${shortSession(sessionId) || '-'})`)
  }
  console.log(
    `luwi-channel: the router opened a proactive turn (${decision.kind}: ${decision.brief}) ->`
      + ` proactive ${String(started?.session ?? '').slice(0, 8)}${started?.reused === true ? ' (reused)' : ''}`
      + ' (speech booking waits for lw_say)',
  )
  return {
    said: false,
    opened: true,
    kind: decision.kind,
    brief: decision.brief,
    via: 'proactive',
    session: started?.session ?? null,
    reused: started?.reused === true,
  }
}

/**
 * 一张全黑的图是不是"这块屏上什么都没有"
 *
 * 主人 2026-10-05 报的那一条: 虚拟屏可以单独开出来, 那时它上面一个窗口都没有, 截出来是一张全黑
 * 的图 —— 而**黑图看起来像"截图坏了"**, 于是模型会去重试、换工具、报故障, 一圈下来什么都没干成。
 * 真相是"这块屏是空的", 处置完全不同 (往上面 launch 一个应用), 所以这句话必须由工具说出来
 *
 * 量的是**像素**: 只读 PNG 头几 KB, 解出一小块缩略图再取最大亮度 —— 全黑是"一个亮点都没有", 而不是
 * "看起来暗"。判据留一点余量 (阈值 8): 纯黑屏在真机上量到的就是 0
 */
async function emptyScreenNote(args, answer) {
  const displayId = Number(args?.displayId ?? 0)
  if (!Number.isFinite(displayId) || displayId === 0) return ''
  const path = typeof answer?.path === 'string' ? answer.path : ''
  if (!path) return ''
  const dark = await isAllBlack(path)
  if (dark !== true) return ''
  return `\n\n**This screen is empty**: the picture is black because nothing has been launched onto`
    + ` display ${displayId} yet, not because the capture failed. Start an app on it with lw_launch`
    + ` (displayId ${displayId}, package=...) or make the next screen with lw_screen_create`
    + ' launch=<app>, then take the picture again.'
}

/** 一张 PNG 是不是全黑: 缩到 64 格取**逐像素**最亮值, 读不出来时回 null (不猜) */
async function isAllBlack(path) {
  try {
    const sharp = (await import('sharp')).default
    // **不能只看 `stats().channels[].max`**: 那是"每个通道各自的极值", 一张右下角有个白点的黑图
    // 也会让三个通道都报 255。逐像素取最大才是"这张图上有没有亮过" (实测: 全黑 0, 真截图 255)
    const { data } = await sharp(path)
      .resize(64, 64, { fit: 'inside' })
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true })
    let brightest = 0
    for (const value of data) if (value > brightest) brightest = value
    return brightest <= 8
  } catch {
    return null
  }
}

/* ── 浮标上那个「正在想」 ──────────────────────────────────────────────────── */

/**
 * 现在有哪几场在跑轮: `sessionId -> 开始那一刻`
 *
 * **提到模块级是为了两件事共用同一本账**: 写给应用的那份文件 ([writeBallPhase]) 与双击打断挑目标
 * ([pickInterruptTarget])。子代理的轮次不进这本账 —— 那是模型自己在用的, 不是主人在等的那一轮
 */
const ballTurns = new Map()

/**
 * 最近一次结束的轮是怎么收的: `{ id, at, kind, why? }` (还没结束过就是 null)
 *
 * 与 [ballTurns] 分开是两件事: 那一本记**在跑**, 这一条记**刚跑完那一下是怎么收的** —— 应用据此
 * 在球上写「失败」(2026-10-08)。两条口径要记住:
 *
 * - **`turn/start` 不清它**: 又开了一轮不代表上一次失败翻篇, 认没认过由应用那边"主人点了一下球"
 *   说了算 (见 `OverlayState.failedAckAt`)
 * - **宿主重启自然清掉**: 这条记忆随进程走, 新进程起来写的第一份文件里没有 `last`
 */
let ballEnded = null

/** 那份文件: `$DSH_HOME/lw/ball-phase.json` (与应用那侧的 `BallPhaseFile` 是同一个约定) */
function ballPhasePath() {
  const home = process.env.DSH_HOME
  return home ? join(home, 'lw', 'ball-phase.json') : null
}

/** 给纯函数看的那一本账: `{ id, startedAt }` 的数组 */
function ballTurnList() {
  return [...ballTurns].map(([id, startedAt]) => ({ id, startedAt }))
}

/**
 * 一条结束记录: `{ id, at, kind, why? }`
 *
 * `kind` **原样透传** dsh 那张表 (`completed` / `aborted` / `blocked` / `error` / `max-tokens` /
 * `interrupted` / `forked`) —— 哪几种写成球上那两个字由**应用**定, 于是以后 dsh 多一种原因, 这一侧
 * 一个字都不用改
 *
 * `why` 只有 `error` 那条带结构化失败时才有 (截 200 字): 球上不显示它, 它是 `overlay op=state`
 * 里的排障读数。`undefined` 会被 `JSON.stringify` 整个丢掉, 所以没有它时那份 JSON 里就没这个键
 */
function ballEndedFrom(id, reason) {
  const kind = typeof reason?.kind === 'string' ? reason.kind : 'completed'
  const message = reason?.error?.message
  const why = typeof message === 'string' && message.length > 0 ? message.slice(0, 200) : undefined
  return { id, at: Date.now(), kind, why }
}

/**
 * 把"现在哪几场在跑"写给应用 (2026-10-08 主人定的口径: **文件即真相**)
 *
 * 为什么不是推送 (`overlay op=phase`, 那是原来那套): 推送有个躲不掉的毛病 —— **送不到就没人补**。
 * 应用那一刻被系统冻住、通道一时连不上, 球上那三个字就永远留着 (我为它加过一个 20 秒的看门狗, 而
 * 主人嫌延迟太大)。写成文件之后: 谁什么时候读都读得到同一份, 应用用 inotify 盯着那个目录**一改就
 * 醒**, 两侧都是事件驱动、零轮询, 也没有会丢的东西
 *
 * **原子写** (先写 `.tmp` 再 rename): 应用那边从来不锁, 只 rename 才不会让它读到半份 JSON。
 * 写不进去只记一行日志 —— 没装应用 / 浮标那一刻没在, 都不是要报给模型的错误
 */
async function writeBallPhase() {
  const path = ballPhasePath()
  if (path === null) return
  const payload = { v: 1, at: Date.now(), turns: ballTurnList() }
  // `last` 是**可选**键: 没有结束记录时整条不写, 版本号于是还是 1 —— 旧应用忽略这个键, 新应用
  // 容忍它缺席 (两边本来都不校验 v)
  if (ballEnded !== null) payload.last = ballEnded
  const temporary = temporaryName(path)
  try {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(temporary, `${JSON.stringify(payload)}\n`)
    await rename(temporary, path)
  } catch (error) {
    console.warn(`luwi-channel: the ball phase file was not written: ${error?.message ?? error}`)
  }
}

/**
 * 一轮在跑就写着「正在想」: 由宿主把"哪几场在跑"写进那份文件, 应用读它 (批次 4 / 2026-10-08 改)
 *
 * **为什么这件事得由宿主做**: 「正在听」「正在念」在应用那一侧 (`VoiceState`), 而"模型正在干活"
 * 只有宿主知道 —— 应用那侧没有第二条路看得出这件事
 *
 * `turn/start` / `turn/end` 两个事件成对, 于是这本账也是成对的: `turn/start` 记入, `turn/end` 划掉,
 * 一轮两次。两个会话同时跑时不会一个结束就把另一个的"正在想"抹掉; 子代理的轮次跳过
 *
 * **`turn/end` 那一次不论在不在账上都写**: 即使这一场没被记进账 (宿主是它跑着的时候才起来的),
 * "这一轮是怎么收的"这件事照样要写进 `last` —— 那正是球上「失败」的判据
 *
 * **没有看门狗, 也没有定时器** (2026-10-08 撤掉): 原来还担心"事件缺一半"——一轮崩了、被中断而回执
 * 没回来 —— 而现在**那本账就是文件**, 应用每次读到的都是最新的一份; 真正"不知道"的情形只有宿主自己
 * 重启 (那本账随进程没了, 所以起来时先写一次空表), 以及进程被杀 (应用那边会看到宿主不在跑)
 */
function startBallPhase(ctx) {
  onSessionEvent(ctx, (session, event) => {
    if (event.type !== 'turn/start' && event.type !== 'turn/end') return
    if (session.meta?.origin === 'subagent') return
    // 投影追加的那些轮次不进球上那本账: 球上写着「正在想」的必须是**这台机器上真的在跑的那一场**
    if (isPeerProjection(session)) return
    if (event.type === 'turn/start') {
      ballTurns.set(session.id, Date.now())
      void writeBallPhase()
      return
    }
    if (event.type !== 'turn/end') return
    ballTurns.delete(session.id)
    ballEnded = ballEndedFrom(session.id, event.data?.reason)
    void writeBallPhase()
  })
  // **起来先写一次空表**: 宿主刚起来时账上一定是空的, 这一下顺手把应用里可能残留的旧字清掉
  // (应用重启时它自己也会读一次, 所以两份都对得上)
  void writeBallPhase()
}

/* ── 情感状态 / 关系记忆 / 共情策略 (2026-11-20) ────────────────────────────
 *
 * 方案: `docs/Luwi-活动板块情感化-主动对话方案-2026-11-20.md` (P0 / P1)
 *
 * 分三层, 理由写在方案 §5.1 与 §14:
 *   · **纯函数**在 `host-plugin/emotion/state.mjs` —— 状态向量 / 衰减 / 共情策略 / 召回打分 / 五格.
 *     判据 `tools/check-emotion.mjs` 直接 import 它真跑, 一行都不依赖设备
 *   · **宿主这一节**只做三件: 读现成文件 → 折成 inputs → 落 `lw/memory/affect.json` (给 `personaFor`
 *     与开场正文各取一段). 这里一旦调模型, 那套"确定性内核"就白抄了
 *   · **记忆三层**落 `lw/memory/`: `episodes.jsonl` (情节) / `profile.json` (画像) / `relation.json`
 *     (关系), 边界落 `boundaries.json`. `lw_memory` 是模型唯一的写入口, `lw_say` 拿 `hard` 条目当硬闸
 *
 * 三条纪律与纯函数那一份一致: **读不到不抛 / 空值不出现 / 只记有出处的原话**
 */

/** 记忆目录 (`$DSH_HOME/lw/memory`), 没设 DSH_HOME 就是 null */
function memoryDir() {
  return homePath('lw', 'memory')
}

/** 情节那份 jsonl 在哪 */
function episodesPath() {
  const dir = memoryDir()
  return dir === null ? null : join(dir, 'episodes.jsonl')
}

/** 画像 / 关系 / 边界 / 状态那四份 json 的路径 */
function memoryPath(name) {
  const dir = memoryDir()
  return dir === null ? null : join(dir, name)
}

/** 情节最多几条: 400 条是方案 §6.1 的上限, 再多召回也翻不动 */
const EPISODE_MAX = 400

/** 策略那本账最多几行 (方案 §12.1 第五个数: 一周的分布, 500 行足够细也足够小) */
const PLAN_MAX = 500

/** 关系曲线最多几行 (方案 §12.2: 一天一行, 400 天够看趋势) */
const RELATION_HISTORY_MAX = 400

/** 画像最多几个键 (方案 §6.1): 白名单之外一律不收 —— 30 个键已经能把一个人写得很细 */
const PROFILE_MAX = 30

/** 他说的那些像隐私的形状: 只用来拒收, 原文一个字都不留 (方案 §4.2「看见了也当没看见」) */
const AFFECT_PRIVATE_SHAPES = Object.freeze([
  { label: '长数字串 (验证码 / 卡号 / 手机号)', test: /\d{6,}/u },
  { label: '金额', test: /\d+\s*(元|块|千|万)/u },
  { label: '链接', test: /(https?:|www\.)/iu },
  { label: '隐私词 (验证码 / 密码 / 住址…)', test: /(验证码|密码|口令|身份证|银行卡|住址|地址|定位)/u },
])

/** 他说过的负面词 (只用来数一个数, 原文一个字都不留) */
const AFFECT_NEGATIVE_WORDS = Object.freeze(['烦', '累死', '别烦', '不想聊', '难受', '难过', '气死', '滚'])

/** 读一份 json, 坏了当没有 (与 [readRouterJson] 同一条路) */
async function readMemoryJson(path) {
  return readRouterJson(path)
}

/** 原子写一份 json */
async function writeMemoryJson(path, payload) {
  return writeRouterJson(path, payload)
}

/**
 * 写不进就抛 (2026-11-20 审查): `writeRouterJson` 只 warn, 于是 `lw_memory` 会在盘满 / 只读时
 * 照样回一句"记住了" —— 她说过的话与真的记住是两件事, 这里不许糊过去
 */
async function writeMemoryJsonStrict(path, payload, what) {
  if (!path) throw new Error(`${what} has nowhere to go: DSH_HOME is not set`)
  const temporary = temporaryName(path)
  try {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(temporary, `${JSON.stringify(payload)}\n`, 'utf8')
    await rename(temporary, path)
  } catch (error) {
    throw new Error(`${what} was not written: ${error?.message ?? error}`)
  }
}

/**
 * 这一句能不能落进记忆 (方案 §4.2: 验证码 / 金额 / 地址看见了也当没看见)
 *
 * 代码侧一道形状闸, 不只靠提示词: 记一次就会随每次主动场 prompt 出网, 那是**永久**的
 *
 * @returns {string} 命中的那一类 (空串 = 可以记)
 */
function privateShapeOf(text) {
  const said = String(text ?? '')
  if (said === '') return ''
  for (const one of AFFECT_PRIVATE_SHAPES) {
    if (one.test.test(said)) return one.label
  }
  return ''
}

/** 他要求忘掉的那几条的墓碑: `wish:<id>` 之类的 ref —— 免得宿主下一轮又补回来 */
async function readForgottenRefs() {
  const file = (await readMemoryJson(memoryPath('forgotten.json'))) ?? {}
  return Array.isArray(file.refs) ? file.refs.map((one) => String(one)) : []
}

/** 记一条"这个 ref 已被他要求忘掉" */
async function addForgottenRefs(refs) {
  const wanted = (Array.isArray(refs) ? refs : []).map((one) => String(one ?? '')).filter(Boolean)
  if (wanted.length === 0) return
  const before = await readForgottenRefs()
  await writeMemoryJsonStrict(
    memoryPath('forgotten.json'),
    { v: 1, at: Date.now(), refs: [...new Set([...before, ...wanted])].slice(-200) },
    'forgotten.json',
  )
}

/** 读情节 (坏行跳过: 一行坏了不该让整份记忆消失) */
async function readEpisodes() {
  const path = episodesPath()
  if (path === null) return []
  try {
    const text = await readFile(path, 'utf8')
    return text
      .split('\n')
      .filter(Boolean)
      .map((one) => {
        try {
          const parsed = JSON.parse(one)
          return parsed && typeof parsed === 'object' ? parsed : null
        } catch {
          return null
        }
      })
      .filter(Boolean)
  } catch {
    return []
  }
}

/** 整份重写 (上限 400 条, 留最新的) */
async function writeEpisodes(rows) {
  const path = episodesPath()
  if (path === null) return false
  const kept = (Array.isArray(rows) ? rows : []).slice(-EPISODE_MAX)
  try {
    await mkdir(dirname(path), { recursive: true })
    const temporary = temporaryName(path)
    await writeFile(temporary, kept.map((one) => JSON.stringify(one)).join('\n') + (kept.length > 0 ? '\n' : ''), 'utf8')
    await rename(temporary, path)
    return true
  } catch (error) {
    console.warn(`luwi-channel: episodes.jsonl was not written: ${error?.message ?? error}`)
    return false
  }
}

/** 他划过的那几条线 (方案 §8.1) */
async function readBoundaries() {
  const file = (await readMemoryJson(memoryPath('boundaries.json'))) ?? {}
  return (Array.isArray(file.items) ? file.items : []).filter((one) => one && typeof one === 'object')
}

/** 关系那一格: 相识天数 / 亲近度 / 他划过的线之外的账 */
async function readRelation() {
  return (await readMemoryJson(memoryPath('relation.json'))) ?? {}
}

/** 读一本账 (坏行跳过; 读不到就是空) —— 落在 `emotion/ledger.mjs`, 那里能被判据真跑 */
const readMemoryLines = (path) => readJsonl(path)

/**
 * 往一本只追加的账上补一行 (只留最新 [max] 行)
 *
 * 写不动只 warn: 这两本账 (`plans.jsonl` / `relation.jsonl`) 是给审计脚本看的读数, 不是记忆本身 ——
 * 不许因为账本写不进去就把这一场主动对话拖死
 */
async function appendMemoryJsonl(path, row, max, what) {
  try {
    await appendJsonl(path, row, max)
    return true
  } catch (error) {
    console.warn(`luwi-channel: ${what} was not appended: ${error?.message ?? error}`)
    return false
  }
}

/**
 * 关系曲线那本账: **一天一行** —— 换天就追加, 同一天里只改写最后那一行
 *
 * 写不动只 warn (与策略那本同一条纪律): 账本是读数, 不许把这一拍拖死
 */
async function recordRelationPoint(path, point, max) {
  if (!path) return false
  try {
    const rows = await readMemoryLines(path)
    const last = rows.length > 0 ? rows[rows.length - 1] : null
    if (last !== null && Number(last?.day ?? 0) === Number(point?.day ?? -1)) {
      rows[rows.length - 1] = point
      await writeJsonl(path, rows, max)
    } else {
      await appendJsonl(path, point, max)
    }
    return true
  } catch (error) {
    console.warn(`luwi-channel: relation.jsonl was not written: ${error?.message ?? error}`)
    return false
  }
}

/**
 * 关系账跟着事件走 (方案 §6.1 的第三层: **宿主自动, 不调模型**)
 *
 * 只累加两样: 相识天数 (从第一次见到他算) 与亲近度 (他接了她的话才涨). 亲近度涨得慢是刻意的 ——
 * 方案 §12.2 要看的就是"上升过快 = 伪亲密, 一直平 = 没长进"
 */
async function touchRelation(now, inputs) {
  const path = memoryPath('relation.json')
  if (path === null) return {}
  const before = await readRelation()
  const firstSeenAt = Number(before?.firstSeenAt ?? 0) > 0 ? Number(before.firstSeenAt) : now
  const days = Math.max(0, Math.floor((now - firstSeenAt) / (24 * 60 * 60 * 1000)) + 1)
  let closeness = Number(before?.closeness ?? 0)
  if (!Number.isFinite(closeness)) closeness = 0
  // 他接了她的话 / 他主动开口: 记一点点亲近; 没人接就退回去一点点 (不是惩罚, 是别虚高)
  const lastUserAt = Number(inputs?.lastUserAt ?? 0) || 0
  const lastSpokenAt = Number(inputs?.lastSpokenAt ?? 0) || 0
  const answeredAt = Number(before?.answeredAt ?? 0) || 0
  if (lastSpokenAt > 0 && lastUserAt > lastSpokenAt && answeredAt !== lastSpokenAt) {
    closeness += 0.02
  }
  const ignored = Math.max(0, Number(inputs?.ignored ?? 0) || 0)
  // 减分也要去重 (2026-11-20 审查): 只看"又涨了一次"那一格, 否则他两次没接之后的每一拍都再扣
  // 0.01, 一晚上能把 closeness 从 0.6 扣到 0
  const penalizedFor = Number(before?.penalizedFor ?? 0) || 0
  let nextPenalized = penalizedFor
  if (ignored >= 2 && ignored > penalizedFor) {
    closeness -= 0.01
    nextPenalized = ignored
  }
  closeness = Math.min(0.95, Math.max(0, closeness))
  const next = {
    v: 1,
    at: now,
    firstSeenAt,
    days,
    closeness: Math.round(closeness * 100) / 100,
    ignored,
    answeredAt: lastSpokenAt > 0 && lastUserAt > lastSpokenAt ? lastSpokenAt : answeredAt,
    penalizedFor: nextPenalized,
    // 他明确说"别说了"之后那一段静默 (方案 §8.2 第三条, 由 lw_memory op=mute 写)
    mutedUntil: Number(before?.mutedUntil ?? 0) || 0,
  }
  // 每 20 s 一拍都换 `at` 会让这份文件每轮必写一次 (2026-11-20 审查)。只比真正有意义的那几格
  const SAME = ['firstSeenAt', 'days', 'closeness', 'ignored', 'answeredAt', 'penalizedFor', 'mutedUntil']
  const unchanged = SAME.every((key) => (Number(next[key]) || 0) === (Number(before?.[key]) || 0))
  if (!unchanged) await writeMemoryJson(path, next)
  // 关系曲线 (方案 §12.2): `relation.json` 每拍覆盖, 曲线要一本账才画得出来 —— **一天一行**:
  // 换天了补一行, 同一天里亲近度再变只改写那一行 (2026-11-21 审查: 原先"挪 0.02 也补一行",
  // 而他每接一句就是 +0.02, 400 行封顶几天就满, delta 的起点会被悄悄裁掉)
  if (!unchanged) {
    const dayStart = new Date(now)
    dayStart.setHours(0, 0, 0, 0)
    await recordRelationPoint(memoryPath('relation.jsonl'), {
      at: now,
      day: dayStart.getTime(),
      days: next.days,
      closeness: next.closeness,
    }, RELATION_HISTORY_MAX)
  }
  return next
}

/**
 * 宿主把 `wishes.json` 的未了的事补进情节 (方案 §6.1: 宿主自动补)
 *
 * **只补他亲口交代过的那几件** (`wishes.json` 本来就是"他交代她记着的事"): 聊天原文不落这里 ——
 * 那是隐私, 也是方案 §8.3 那句"不许假装"的另一半
 */
async function hostMaintainEpisodes(now) {
  const wishes = await readWishes()
  const rows = await readEpisodes()
  const forgotten = new Set(await readForgottenRefs())
  const live = new Set(wishes.map((one) => `wish:${String(one?.id ?? '')}`))
  let changed = 0
  // ① 那件他交代的事办完了 (wishes 里没了): 这条情节的"未了"收掉 —— 留着会一直按未了加权
  for (const row of rows) {
    if (row?.open !== true || typeof row?.ref !== 'string' || !row.ref.startsWith('wish:')) continue
    if (live.has(row.ref)) continue
    row.open = false
    changed += 1
  }
  // ② 新的那几件补进来 (被要求忘掉的 ref 不再复活)
  const known = new Set(rows.map((one) => String(one?.ref ?? '')))
  for (const wish of wishes) {
    const ref = `wish:${String(wish?.id ?? '')}`
    if (ref === 'wish:' || known.has(ref) || forgotten.has(ref)) continue
    const what = String(wish?.what ?? '').slice(0, 120)
    if (what === '' || privateShapeOf(what) !== '') continue
    rows.push({
      id: `e${now.toString(36)}${changed.toString(36)}`,
      at: Number(wish?.madeAt ?? 0) || now,
      who: 'he',
      what,
      valence: 0,
      refs: [],
      ref,
      open: true,
    })
    known.add(ref)
    changed += 1
  }
  if (changed > 0) await writeEpisodes(rows)
  return changed
}

/**
 * 把现成文件折成 `affectEstimateOf` 要的那几个事实 (方案 §5.4)
 *
 * 全是**读**, 一个桥调用都不发: 状态是推导值, 每轮开始算一次不该带 1.5 s 的日历开销
 */
async function emotionInputsOf(now) {
  const home = process.env.DSH_HOME
  if (!home) return null
  const lw = join(home, 'lw')
  const state = (await readRouterJson(routerStatePath())) ?? {}
  const usage = (await readRouterJson(join(lw, 'usage.json'))) ?? {}
  const signals = await readRouterSignals(join(lw, 'signals.jsonl'), 60)
  const inbox = await readRouterSignals(join(home, 'voice', 'inbox.jsonl'), 200)
  const his = inbox.filter((one) => ['voice', 'keyboard', 'ball'].includes(String(one?.source ?? '')))
  const dayStart = new Date(now)
  dayStart.setHours(0, 0, 0, 0)
  const today = his.filter((one) => Number(one?.at ?? 0) >= dayStart.getTime())
  const last24 = his.filter((one) => now - Number(one?.at ?? 0) <= 24 * 60 * 60 * 1000)
  const firstUserAt = today.reduce((min, one) => {
    const at = Number(one?.at ?? 0) || 0
    if (at <= 0) return min
    return min === 0 ? at : Math.min(min, at)
  }, 0)
  const negativeHits = last24.reduce((sum, one) => {
    const text = String(one?.text ?? '')
    return sum + (AFFECT_NEGATIVE_WORDS.some((word) => text.includes(word)) ? 1 : 0)
  }, 0)
  const phoneMinutes = (Array.isArray(usage?.today) ? usage.today : [])
    .filter((one) => !routerExcludedApp(one))
    .reduce((sum, one) => sum + Math.max(0, Number(one?.ms ?? 0) || 0) / 60000, 0)
  const busy = routerBusyUseApp(usage?.foreground, usage?.today)
  // "打游戏打久了"那一条 (方案 §5.3 的 long_game): 今天有哪个游戏过了 appMinutes 那条线
  const appMinutes = Math.max(5, Number(state?.rules?.appMinutes ?? ROUTER_DEFAULTS.appMinutes) || ROUTER_DEFAULTS.appMinutes)
  const longGame = (Array.isArray(usage?.today) ? usage.today : [])
    .map((one) => ({
      minutes: Math.floor((Number(one?.ms ?? 0) || 0) / 60000),
      game: one?.game === true || ROUTER_GAME_PACKAGES.has(String(one?.pkg ?? '')),
    }))
    .filter((one) => one.game && one.minutes >= appMinutes)
    .sort((a, b) => b.minutes - a.minutes)[0] ?? null
  const callRecent = signals.some(
    (one) => one?.kind === 'call' && now - Number(one?.at ?? 0) <= ROUTER_CALL_RECENT_MS,
  )
  const lastUserAt = his.reduce((max, one) => Math.max(max, Number(one?.at ?? 0) || 0), 0)
  return {
    now,
    phase: emotion.phaseOf(now),
    lastUserAt,
    lastSpokenAt: Math.max(
      Number(state?.lastSpokenAt ?? 0) || 0,
      Number(state?.awaiting?.at ?? 0) || 0,
    ),
    ignored: Math.max(0, Number(state?.ignored ?? 0) || 0),
    userTurns: last24.length,
    userTurnsToday: today.length,
    firstUserAt,
    negativeHits,
    phoneMinutes,
    foregroundGame: busy?.game === true,
    busy: busy !== null,
    longGame: longGame !== null,
    longGameMinutes: Number(longGame?.minutes ?? 0) || 0,
    callRecent,
    chatMisses: Math.max(0, Number(state?.chatMisses ?? 0) || 0),
  }
}

/** `sim.json` 的 `affect` 段 (五格; 缺键回缺省) */
async function readSimAffect() {
  const home = process.env.DSH_HOME
  if (!home) return emotion.AFFECT_SETTING_DEFAULTS
  const sim = (await readRouterJson(join(home, 'lw', 'sim.json'))) ?? {}
  return emotion.affectSettingsOf(sim?.affect)
}

/** 上一次那一笔 (用于算"过了多久、回了多少") */
async function readAffectState() {
  const file = await readMemoryJson(memoryPath('affect.json'))
  if (!file || typeof file !== 'object') return null
  const affect = file.affect
  if (!affect || typeof affect !== 'object') return null
  return {
    at: Number(file.at ?? 0) || 0,
    affect,
    lastUserAt: Number(file.lastUserAt ?? 0) || 0,
    lastSpokenAt: Number(file.lastSpokenAt ?? 0) || 0,
    ignored: Number(file.ignored ?? 0) || 0,
    // "带刺"按水位比, 不按 24 h 滚动计数比 (2026-11-20 审查): 计数滑出窗口会回落, 回落再涨就重复记
    negativeSeen: Number(file.negativeSeen ?? 0) || 0,
    // 打游戏过线只记一次: 上一拍是不是已经记过
    longGame: file.longGame === true,
    phase: String(file.phase ?? ''),
  }
}

/**
 * 算一次〔此刻〕并落盘 (方案 §5.4 / §5.5)
 *
 * 落盘的那一份同时给两处用: `personaFor` (对话场, 同步读) 与开场正文 (主动场). 于是"她此刻什么
 * 状态"只有一个源头 —— 两条路不会各算一份、各说一句
 *
 * @param {{now?: number, cue?: string, event?: string}} options `cue` 是召回的打分线索 (话题原话)
 * @returns {Promise<{block: string, memoryRef: string, affect: object, plan: object}|null>}
 */
async function affectSnapshotNow(options = {}) {
  const home = process.env.DSH_HOME
  if (!home) return null
  const now = Number(options?.now ?? 0) || Date.now()
  const inputs = await emotionInputsOf(now)
  if (inputs === null) return null
  const settings = await readSimAffect()
  const previous = await readAffectState()
  const event = options?.event || emotion.affectEventOf(previous, inputs)
  const affect = previous === null
    ? emotion.affectEstimateOf(inputs)
    : emotion.affectStep(previous.affect, { at: previous.at, now, kind: event })
  const relation = await touchRelation(now, inputs)
  // 时段一律取 `inputs.phase` (2026-11-20 审查): `affectStep` 只回三个维度, 拿它当 moment.phase
  // 会让 `late and low` 那条分支永不命中, 也让 late_night 每拍重记一次
  const phase = inputs.phase
  // 先陪还是先给办法那一格 (方案 §9.2): 只改写**缺省**那一档, 具体的场景判断照 §7.2 走
  const plan = emotion.applyEmpathySetting(
    emotion.empathyPlanOf(affect, relation, { phase, busy: inputs.busy || inputs.callRecent }),
    settings.empathy,
  )
  await hostMaintainEpisodes(now)
  const registered = await readEpisodes()
  const wanted = emotion.recallRowsOf(settings.recall)
  const recalled = emotion.relatedEpisodesFor(
    registered,
    options?.cue ?? '',
    now,
    { ...emotion.EPISODE_BUDGET, rows: wanted },
  )
  const facts = {
    now,
    firstUserAt: inputs.firstUserAt,
    userTurnsToday: inputs.userTurnsToday,
    lastUserAt: inputs.lastUserAt,
    lastSpokenAt: inputs.lastSpokenAt,
    phoneMinutes: inputs.phoneMinutes,
    foregroundGame: inputs.foregroundGame,
  }
  // 两份: 对话场只接状态那一小段 (§5.5 ≤140 字), 主动场的开场正文再接上五格与记着的事 (§7.3 / §6.4)
  const stateText = emotion.affectBlockOf({ affect, facts, relation, plan })
  const boundaries = await readBoundaries()
  const soft = emotion.softBoundaryBlock(boundaries)
  const openerText = [
    emotion.affectBlockOf({
      affect,
      facts,
      relation,
      plan,
      episodes: recalled.rows,
      settings,
    }),
    // 他划的那些软的线 (方案 §8.1): 只当"注意", 不作硬拦 —— 以前这一段没有任何调用点
    soft,
  ].filter((one) => one !== '').join('\n')
  // 透明引用 (方案 §8.3): 只在这一句真的引到了某条情节的**原话**时才带 —— 取召回第一名而不看
  // 词重叠的话, 会指向一条无关的记忆, 那比不指更糟
  const cue = String(options?.cue ?? '').trim()
  const cued = recalled.rows.find((one) => emotion.overlapRatio(emotion.tokenize(one?.what), emotion.tokenize(cue)) > 0)
  const memoryRef = cued === undefined ? '' : String(cued?.id ?? '')
  const payload = {
    v: 1,
    at: now,
    phase,
    affect,
    plan,
    settings,
    relation: { days: relation.days ?? 0, closeness: relation.closeness ?? 0 },
    memoryRef,
    event: event ?? null,
    lastUserAt: inputs.lastUserAt,
    lastSpokenAt: inputs.lastSpokenAt,
    ignored: inputs.ignored,
    negativeHits: inputs.negativeHits,
    // 两个水位: 下一拍比"带刺"与"游戏过线"都用它, 于是同一件事只记一次
    negativeSeen: Math.max(Number(previous?.negativeSeen ?? 0) || 0, inputs.negativeHits),
    longGame: inputs.longGame === true,
    // `block` 是对话场读的那一份, `opener` 是主动场读的那一份 (两个注入点各取所需)
    block: stateText,
    opener: openerText,
  }
  await writeMemoryJson(memoryPath('affect.json'), payload)
  // 读数 (方案 §14.2: 出问题先看这一行) —— 一、换算是不是离谱; 二、为什么这一场是这个策略
  console.log(
    `luwi-channel: affect: v=${Number(affect.valence).toFixed(1)} a=${Number(affect.arousal).toFixed(1)}`
      + ` e=${Number(affect.engagement).toFixed(1)} phase=${phase} event=${event ?? 'none'}`
      + ` plan=${plan.lead}/${plan.avoid} why=${plan.why} recalls=${recalled.rows.length}`
      + `${memoryRef === '' ? '' : ` ref=${memoryRef}`}`,
  )
  // `block` / `opener` 两个名字都是 openerText (历史上先叫 block): 主动场与门户外壳都读它,
  // 落盘那份 `affect.json` 里 `block` 才是"只状态"的那一小段 —— 两处名字不同, 别混
  return {
    block: openerText,
    opener: openerText,
    state: stateText,
    memoryRef,
    affect,
    plan,
    settings,
    relation,
    episodes: recalled.rows,
  }
}

/**
 * 每轮开始把状态算一遍 (方案 §5.5: 对话场也读得到)
 *
 * 20 s 节流: 一轮里可能有几步, 而状态是"小时级"的变量 —— 每一步都重算一遍纯属浪费
 */
function startAffectSnapshot(ctx) {
  let lastAt = 0
  onSessionEvent(ctx, (session, event) => {
    if (event.type !== 'turn/start') return
    if (session.meta?.origin === 'subagent') return
    if (isPeerProjection(session) || session.agentPreset === 'tavern') return
    const now = Date.now()
    if (now - lastAt < 20_000) return
    lastAt = now
    void affectSnapshotNow({ now }).catch((error) => {
      console.warn(`luwi-channel: the affect snapshot was not written: ${error?.message ?? error}`)
    })
  })
}

/* ── 主动对话 (2.8.0 B4-a, 排期骨架) ────────────────────────────────────────
 *
 * 到点那一场与浮标 / 探索都不一样: **固定新开一场**, 开场就用 `proactive` 预设, 默认只提醒
 *
 * 三件事的边界:
 *  - **固定新开** (B4-a ⑤): 每一行 `source:"proactive"` 都走 `controller.create`, 不查浮标那本
 *    30 分钟的账, 也不接主人此刻正看着的那一场
 *  - **主动场能做什么是三档硬闸** (2026-11-10, 方案 `docs/Luwi-主动场硬闸与解闸开关-方案-2026-11-10.md`):
 *    [proactiveGate] 拿三张表 (A 屏 / B 写动 / C 命令) 与 `sim.json` 的 `proactive.acting` 对, 缺省
 *    `remind` 全拒. 这一层不再靠提示词 —— 与 QQ 桥接把群会话的唤醒条件钳死是同一个做法.
 *    13-4 的"主动场不建虚拟屏"现在只在 `remind` / `act` 两档成立, `full` 档按主人 2026-11-10 的决定放开
 *  - **账分开记**: `$DSH_HOME/lw/proactive.json` 给设置页 (B4-c) 读; 30 分钟闸与静默时段归 B4-b
 *
 * 判据在 `tools/check-proactive.mjs`: 它用 `new Function` 把下面那几段纯函数抽出来真跑
 */

/** 那一档的预设 id: 与 `presets/agent/cordis.patch.yml` 里的 `config.id` 是同一个字面量 */
const AGENT_PRESET = 'agent'

/** 并页之前那两份 (2.8.1 及更早): 老会话与老机器的 profile 里还留着它们, 认出来照旧算这一场 */
const LEGACY_AGENT_PRESETS = new Set(['proactive', 'explore'])

/** 主动对话落在哪个工作区 (与探索同一个 `Luwi`, 但读数分开记) */
const PROACTIVE_WORKSPACE_NAME = 'Luwi'

/** 那一场的账: `$DSH_HOME/lw/proactive.json` (宿主单写者, 应用只读) */
const PROACTIVE_STATE_FILE = 'proactive.json'

/**
 * 这一场主动对话的账 (内存里这一份是活的, `proactive.json` 是它的镜子)
 *
 * 它在第一句投进去**之前**就写好 —— [proactiveGate] 认的正是这一场, 晚一步那些屏幕类工具
 * 就可能在开场第一轮被放进来
 */
// 这一场开在哪一档 (读数用; 判定每次都现读 `sim.json`, 见 [proactiveActing])
const proactiveRun = {
  session: null, workspace: '', startedAt: 0, preset: null, presetWhy: null, acting: 'remind',
  // 这一场属于哪一天 (2026-11-28, R10): 当天复用同一场, 跨天才新开
  day: null,
  // 同一天复用同一场时 startedAt 保持这一场真正创建的时刻, 最近一次活动单独记 (2.8.3 P1)
  lastActivityAt: 0,
  // 2.8.3 P0: 来源标记随 proactive.json 落盘, 宿主重启后仍认得出 talk 场
  mode: MODE_TALK,
  source: SOURCE_PROACTIVE,
}

/** 这次进程里开过几场 (读数) */
let proactiveStarts = 0

/** 这一进程见过 / 从 proactive.json 接回来的 talk 场 session (沉默语义按场判, 跨重启保留) */
const proactiveTalkSessions = new Set()
const PROACTIVE_TALK_SESSIONS_MAX = 64

function rememberTalkSession(sessionId) {
  const id = String(sessionId ?? '').trim()
  if (id === '') return
  proactiveTalkSessions.add(id)
  while (proactiveTalkSessions.size > PROACTIVE_TALK_SESSIONS_MAX) {
    const oldest = proactiveTalkSessions.values().next().value
    if (oldest === undefined) break
    proactiveTalkSessions.delete(oldest)
  }
}

/**
 * 最近开过的那几场 (`{session, startedAt, via}`), 给门户补漏用 (2.8.1 #8)
 *
 * `run` 只有**最新一场**: 连续开几场时, 中间那场会被下一次覆盖掉, 门户光看 `run` 就只收得到最后那一句。
 * 这一串跟着 `proactive.json` 一起落盘 (最多 [PROACTIVE_RECENT_MAX] 条), 门户按 `startedAt` 把还没收过的逐场补进来
 */
const proactiveRecent = []

/** 那一串留几条: 一次连点最多几下的量级, 再多也没有读的人 */
const PROACTIVE_RECENT_MAX = 8

/* ── 主动场的三张表 + 三档 (2026-11-10) ─────────────────────────────────────
 *
 * 方案: `docs/Luwi-主动场硬闸与解闸开关-方案-2026-11-10.md`
 *
 * 借 QQ 桥接 `groupAtOnly` 那一手: "主动场能做什么"从提示词变成硬闸. 闸分三张表, 档分三档, 档位由
 * 主人在设置 → 活动 → 主动对话里选, 落 `$DSH_HOME/lw/sim.json` 的 `proactive.acting`:
 *
 *   A 屏   | remind 拒 | act 拒 | full 放
 *   B 写动 | remind 拒 | act 放 | full 放   (按 op 判: 只读 op 三档都放)
 *   C 命令 | remind 拒 | act 放 | full 放
 *
 * 读不到 / 值不认识一律按 `remind` (最保守). 判定每次读文件, 带 3 s + mtime 缓存, 所以改完 ≤3 s
 * 生效、不需要重启 host
 */

/** 三档的字面量 (与设置页那三行、`SimSetting.Acting` 是同一套) */
const PROACTIVE_ACTING_REMIND = 'remind'
const PROACTIVE_ACTING_ACT = 'act'
const PROACTIVE_ACTING_FULL = 'full'
const PROACTIVE_ACTING_DEFAULT = PROACTIVE_ACTING_REMIND
const PROACTIVE_ACTING_TIERS = new Set([
  PROACTIVE_ACTING_REMIND, PROACTIVE_ACTING_ACT, PROACTIVE_ACTING_FULL,
])

/** 档位缓存的寿命: 3 s (方案 §3.4) —— 再短就会让"刚改完"落不到下一次调用上 */
const PROACTIVE_ACTING_CACHE_MS = 3_000

/** 审计文件: `$DSH_HOME/lw/proactive-act.jsonl` (放行一次写一行, 方案 §6) */
const PROACTIVE_AUDIT_FILE = 'proactive-act.jsonl'

/**
 * A 表: 屏 —— 建屏 / 读屏 / 在屏上动手
 *
 * 名单是"屏幕这一类"的黑名单, 与视频模式那一张同一个形状: 管理屏 (建 / 改 / 转 / 放) + 读屏
 * (截图 / 树 / OCR / 等字) + 在屏上动手 (点 / 滑 / 打 / 键 / 手势 / 滚). **以后新加的屏幕类工具,
 * 谁加谁负责把它补进这张表** —— 漏一个就是一条绕过去的路
 */
/**
 * talk 场那 23 个工具 (T7, 2026-12-06): 只提醒那一档里, 名单外的工具不是"忘了写", 是真的不该在这一场出现。
 *
 * 为什么是名单而不是黑名单: 开会话时工具面是固定的 79 个, 模型看得到全部; 这一道闸是**运行时**的回答
 * —— "这一场不许用它", 与 `lw_capabilities` 报的读数一起, 让"今天这一场能干什么"有个硬口径。
 * 全放开那一档不受这条约束 (主人明确把这一场放开了, 再拦就不叫放开了)。
 */
const TALK_TOOL_ALLOWLIST = new Set([
  // 说话与表情
  'lw_say', 'lw_speak', 'lw_sticker', 'lw_voice', 'lw_speech', 'lw_wakeword',
  // 看与记
  'lw_files', 'lw_memory', 'lw_wish', 'lw_calendar', 'lw_notifications', 'lw_location',
  // 场合与人格
  'lw_router', 'lw_slang', 'lw_persona', 'lw_capabilities',
  // 看一眼这台手机 (全放开那一档才真正能动)
  'lw_look', 'lw_ui', 'lw_ocr', 'lw_screenshot', 'lw_lock', 'lw_launch', 'lw_apps',
])

const PROACTIVE_SCREEN_DENIED = new Set([
  // 管理屏: 建虚拟屏那一条是 13-4 的正面
  'lw_screen', 'lw_screen_create', 'lw_screen_resize', 'lw_screen_rotate', 'lw_screen_release',
  // 读屏
  'lw_screenshot', 'lw_ui', 'lw_ui_dump', 'lw_ocr', 'lw_wait_text',
  'lw_events_subscribe', 'lw_events_wait', 'lw_wait_for',
  // 在屏上动手 (`lw_script` 2.8.1 #54: 它把这一排工具串起来跑, 串起来也还是屏上动手)
  'lw_tap', 'lw_swipe', 'lw_type', 'lw_key', 'lw_key_combo', 'lw_gesture', 'lw_pinch', 'lw_scroll',
  'lw_script',
])

/**
 * B 表: 写动 —— 会改设备或外发的东西, **按 op 判, 不整条拒**
 *
 * 值 = 这一条工具"只读那一面"的 op 名单 (空集 = 它没有只读那一面, 一调就是动手):
 *  - `lw_files` 只有 `write` 算写动, `list` / `read` 三档都放 (方案 §3.1)
 *  - 取不到 op / op 不认识 → 不在名单里 → 按"写动"处理 (= fail-closed), 不猜
 *
 * 方案那 19 类之外多补了三条**同样会动设备**的 (`lw_media` 放歌 / `lw_open_file` 交给别的应用打开 /
 * `lw_keep_awake` 改常亮), 理由与"谁加谁负责补表"同一条; `lw_take_photo` 按方案 §8 第 3 条三档都放
 * (快门在主人手上, 它只是把相机叫起来)
 */
const PROACTIVE_ACT_TABLE = new Map([
  // 文件与剪贴板: 只有写那一面算写动
  ['lw_files', new Set(['list', 'read'])],
  // 人格卡 (2026-11-10): 读三档都放; 写是改她自己的设定, 归"写动", 要 act / full
  ['lw_persona', new Set(['read'])],
  ['lw_clipboard', new Set(['get'])],
  // 设备状态: 只有读那一面放行
  ['lw_system', new Set(['get'])],
  ['lw_volume', new Set(['get'])],
  ['lw_power', new Set(['state'])],
  ['lw_lock', new Set(['state'])],
  ['lw_keep_awake', new Set(['status'])],
  // 各家自己那套只读 op
  ['lw_automation', new Set(['list', 'read', 'status', 'history'])],
  ['lw_bili', new Set(['hot', 'feed', 'up', 'video', 'search'])],
  ['lw_plugin', new Set(['list', 'read', 'audit'])],
  ['lw_skill', new Set(['scan'])],
  ['lw_sync', new Set(['status'])],
  // 她的表情 (2026-11-10): 列素材 / 贴一张 / 按情绪词挑一张都不动设备; `fetch` 会外发请求并落盘,
  // 而 `tag` 写的是 `lw/stickers/tags.json` —— 那两面算写动 (2026-11-15 加的 pick / tag)
  ['lw_sticker', new Set(['list', 'say', 'pick'])],
  // 工坊 (2.8.1): 读项目状态与构建日志不动设备; 建 / 改 / 图标 / 构建 / 装机 / 建屏全归写动
  ['lw_forge', new Set(['status', 'logs', 'roots'])],
  // 她自己的记忆 (2026-11-20, 方案 §6.2): 读那一面三档都放; `add` / `profile` / `forget` / `boundary`
  // 写的是 `lw/memory/`, 归写动 (act 以上) —— 缺省那一档只能想, 不能记
  ['lw_memory', new Set(['list', 'status'])],
  // 没有只读那一面: 一调就是动手
  ['lw_app_control', new Set()],
  ['lw_launch', new Set()],
  ['lw_intent', new Set()],
  ['lw_download', new Set()],
  ['lw_share', new Set()],
  ['lw_mode', new Set()],
  ['lw_quickapp', new Set()],
  ['lw_vibrate', new Set()],
  ['lw_media', new Set()],
  ['lw_open_file', new Set()],
])

/**
 * C 表: 命令 —— 执行类
 *
 * `lw_linux` 现在就装得上; 后面那一批 dsh 工具名是"合并预设"之后才会出现的 (方案 §3.1 的 C 表与
 * §6 最后一条: 两套名字一起认, 免得合并之后闸门看不见它们)
 */
const PROACTIVE_COMMAND_DENIED = new Set([
  'lw_linux',
  'bash', 'pwsh', 'fs', 'write', 'edit', 'apply_patch', 'jobs', 'web',
  'subagent', 'subagent_fork', 'workflow', 'plan', 'todo', 'present',
])

/** 档位缓存 (3 s + mtime: 时间没到不 stat, mtime 没变不解析) */
const proactiveActingCache = { at: 0, mtimeMs: -1, value: PROACTIVE_ACTING_DEFAULT }

/**
 * `sim.json` 的内容 → 档位串 (纯函数)
 *
 * 缺键 / 不认识的串 / 类型不对一律 `remind`. 旧的布尔值 (`allowActing`) 做一次性**只读**迁移:
 * `true → act`, `false → remind` —— 不写回文件, 下一次应用保存 `sim.json` 时它才正式换成 `acting`
 */
function proactiveActingFrom(root) {
  const section = root?.proactive !== null && typeof root?.proactive === 'object' ? root.proactive : null
  // 不做大小写归一: 与 `SimSetting.planFrom` 逐字同一套 (那边也只认三个小写字面量), 两边判得一致
  const raw = typeof section?.acting === 'string' ? section.acting.trim() : ''
  if (PROACTIVE_ACTING_TIERS.has(raw)) return raw
  if (section?.allowActing === true) return PROACTIVE_ACTING_ACT
  if (section?.allowActing === false) return PROACTIVE_ACTING_REMIND
  return PROACTIVE_ACTING_DEFAULT
}

/**
 * 这一次判定用哪一档 (同步: `ctx.tools.guard` 只收同步函数)
 *
 * 3 s 缓存 + mtime 双判: 3 s 内直接给上一次的答案; 过了 3 s 才 stat 一次, mtime 没变就不重读 ——
 * 判据里"改 `sim.json` 不重启 host 也生效"靠的就是这个上限
 */
function proactiveActing() {
  const home = process.env.DSH_HOME
  if (!home) return PROACTIVE_ACTING_DEFAULT
  const path = join(home, 'lw', 'sim.json')
  const now = Date.now()
  if (now - proactiveActingCache.at < PROACTIVE_ACTING_CACHE_MS) return proactiveActingCache.value
  proactiveActingCache.at = now
  let mtimeMs = -1
  try {
    mtimeMs = statSync(path).mtimeMs
  } catch {
    mtimeMs = -1
  }
  if (mtimeMs === proactiveActingCache.mtimeMs) return proactiveActingCache.value
  let root = null
  try {
    root = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    root = null
  }
  proactiveActingCache.mtimeMs = mtimeMs
  proactiveActingCache.value = proactiveActingFrom(root)
  return proactiveActingCache.value
}

/** 档位的中文名 (开场注入与日志用, 与设置页那三行同一个说法) */
function proactiveActingLabel(acting) {
  if (acting === PROACTIVE_ACTING_ACT) return '允许动手'
  if (acting === PROACTIVE_ACTING_FULL) return '全放开'
  return '只提醒'
}

/**
 * 拒的回执
 *
 * 两句话分开 (方案 §3.4): `remind` 说"这一场只提醒", `act` 撞到屏说"屏永远不碰". 出口都指给主人
 * 自己动手, 不是"换一条路重试"
 */
function proactiveActingRefusal(name, acting, table) {
  if (table === 'screen' && acting === PROACTIVE_ACTING_ACT) {
    return `refused: ${name} needs a screen, and a proactive conversation in the act tier never`
      + ' touches the screen - it may write files, open apps and run commands, but looking at the'
      + ' screen and tapping on it stays with the owner. Say what needs doing and let him do it.'
  }
  return `refused: this proactive conversation is in the remind-only tier, so ${name} is not`
    + ' available to it - it reads and speaks, nothing else. Say what needs doing and let the'
    + ' owner do it.'
}

/** 放行时记一行审计 (`$DSH_HOME/lw/proactive-act.jsonl`; 只记摘要, 不记正文) */
function proactiveAudit(acting, name, args) {
  // 路径就地算 (不用外面的 homePath): 这一段要能被判据原样抽出来跑, 少一个外部依赖就少一次失真
  const home = process.env.DSH_HOME
  if (!home) return
  const path = join(home, 'lw', PROACTIVE_AUDIT_FILE)
  let summary = '{}'
  try {
    summary = JSON.stringify(args ?? {})
  } catch {
    summary = '{}'
  }
  const line = `${JSON.stringify({
    at: new Date().toISOString(),
    tier: acting,
    name,
    args: summary.length > 300 ? `${summary.slice(0, 300)}…` : summary,
    session: proactiveRun.session,
  })}\n`
  void appendFile(path, line, 'utf8').catch((error) => {
    console.warn(`luwi-channel: the proactive audit line was not written: ${error?.message ?? error}`)
  })
}

/** 今天这一场是聊天还是干活 (T2, 值与 run-state 的 MODE_TALK / MODE_WORK 同一个字面量):
 *  只在 [runStateSave] 与 [runStateRestore] 里更新, null = 还不知道 (闸退回老口径) */
let currentRunMode = null

/** run.json 记着的那一场 session id (与 currentRunMode 一起只在 runStateSave / runStateRestore 更新) */
let currentRunSession = null

/**
 * 这一场是不是主动 talk 场 (2.8.3 P0: 沉默语义要跨宿主重启仍认得出来)
 *
 * talk / work 共用 `agent` 预设, 不能只按预设名判。记号有三处来源, 任一处命中即算:
 * 1. 内存里的 proactiveRun.session / 本进程见过并持久化的 talk 会话表
 * 2. run.json 的 session + mode=talk
 * 3. proactive.json 的 run / recent / talkSessions (旧账或刚重启时的兜底)
 */
function talkSessionKnown(id) {
  if (id === '') return false
  if (proactiveRun.mode === MODE_TALK && String(proactiveRun.session ?? '') === id) return true
  if (proactiveTalkSessions.has(id)) return true
  return currentRunMode === MODE_TALK && String(currentRunSession ?? '') === id
}

async function isTalkSession(sessionId) {
  const id = String(sessionId ?? '').trim()
  if (id === '') return false
  if (talkSessionKnown(id)) return true
  try {
    const run = await runStateLoad()
    if (isTalkRun(run, id)) {
      currentRunMode = run.mode
      currentRunSession = id
      rememberTalkSession(id)
      return true
    }
  } catch {
    // 读不到 run.json 不判 talk, 继续看 proactive.json
  }
  try {
    const record = await readRouterJson(proactiveStatePath())
    const run = record?.run
    // 旧账的 run 没有 mode / source 字段, 默认就是 talk; 显式标成别的档不冒充
    if (run && run.mode !== MODE_WORK && String(run.session ?? '') === id) {
      rememberTalkSession(id)
      return true
    }
    const list = Array.isArray(record?.talkSessions) ? record.talkSessions : []
    if (list.some((one) => String(one ?? '') === id)) {
      rememberTalkSession(id)
      return true
    }
    const recent = Array.isArray(record?.recent) ? record.recent : []
    if (recent.some((one) => String(one?.session ?? '') === id)) {
      rememberTalkSession(id)
      return true
    }
  } catch {
    // 读不到就按非 talk 处理 (普通对话的后台正文兜底保持原样)
  }
  return false
}

/**
 * 这一次调用是不是在主动场里 (纯函数)
 *
 * 两条判据都认: 会话头里的预设是 `proactive` (重启之后也成立), 或者它正是 [proactiveRun] 记的
 * 那一场 (刚 create 出来、头里的预设还没读到的那一瞬)
 */
function proactiveSessionOf(exec) {
  const session = exec?.agent?.session
  const preset = session?.meta?.agentPreset ?? session?.agentPreset
  if (preset === AGENT_PRESET || LEGACY_AGENT_PRESETS.has(preset)) return true
  const id = exec?.agent?.id
  return id !== undefined && id !== null && String(id) === proactiveRun.session
}

/**
 * 主动场的三表硬闸 (2026-11-10, 取代原来只有 A 表的那一道)
 *
 * 与视频模式那道闸同一个挂法 (`ctx.tools.guard`): 三张表都不认识的名字一次都不碰会话身份 ——
 * 于是"读摘要 / 说话 / 看通知"这些一条都不受影响. 认识的才问"这是不是主动场", 再按档位判.
 * **同步**: guard 只收同步函数, 所以档位读的是带缓存的同步路径 (见 [proactiveActing])
 */
function proactiveGate(exec) {
  const name = typeof exec?.name === 'string' ? exec.name : ''
  if (name === '') return undefined
  // T7: talk 场的工具面是那 23 个; 名单外的工具在提醒/允许动手两档里一律拒 (全放开不拦)
  if (currentRunMode === 'talk' && proactiveSessionOf(exec)
    && !TALK_TOOL_ALLOWLIST.has(name) && proactiveActing() !== PROACTIVE_ACTING_FULL) {
    return `refused: ${name} is outside the ${TALK_TOOL_ALLOWLIST.size} tools a talk run opens with -`
      + ' today the owner only left the speaking side open here. Say it instead, or ask him to'
      + ' switch this run to the full tier.'
  }
  const screen = PROACTIVE_SCREEN_DENIED.has(name)
  const act = PROACTIVE_ACT_TABLE.has(name)
  const command = PROACTIVE_COMMAND_DENIED.has(name)
  if (!screen && !act && !command) return undefined
  if (!proactiveSessionOf(exec)) return undefined
  // T2: 今天这一场是聊天场时, 连 full 档也不碰屏 —— 要看屏就改走一场探索
  if (screen && currentRunMode === 'talk') {
    return `refused: ${name} needs a screen, and today's run is a talk one - the screen stays with`
      + ' the owner here. If you really need to look, start an exploration (lw_explore op=start)'
      + ' and look from there.'
  }
  const acting = proactiveActing()
  if (screen) {
    if (acting !== PROACTIVE_ACTING_FULL) return proactiveActingRefusal(name, acting, 'screen')
    proactiveAudit(acting, name, exec?.arguments)
    return undefined
  }
  if (act) {
    const op = typeof exec?.arguments?.op === 'string' ? exec.arguments.op.trim() : ''
    // 只读那一面三档都放; op 取不到 / 不认识就不在名单里 → 按写动处理 (fail-closed)
    if (op !== '' && PROACTIVE_ACT_TABLE.get(name).has(op)) return undefined
    if (acting === PROACTIVE_ACTING_REMIND) return proactiveActingRefusal(name, acting, 'act')
    proactiveAudit(acting, name, exec?.arguments)
    return undefined
  }
  if (acting === PROACTIVE_ACTING_REMIND) return proactiveActingRefusal(name, acting, 'command')
  proactiveAudit(acting, name, exec?.arguments)
  return undefined
}

/**
 * 旧名字 (B4-a 的 13-4): 只判 A 表
 *
 * 留着是因为 `docs/` 与几份判据还按这个名字讲过那一条; 新代码一律挂 [proactiveGate]. 它按**当前
 * 档位**判, 所以 `full` 档下它也不拒屏 —— 名字老, 口径不落后
 */
function proactiveScreenGate(exec) {
  const name = typeof exec?.name === 'string' ? exec.name : ''
  if (!PROACTIVE_SCREEN_DENIED.has(name)) return undefined
  if (!proactiveSessionOf(exec)) return undefined
  const acting = proactiveActing()
  if (acting === PROACTIVE_ACTING_FULL) return undefined
  return proactiveActingRefusal(name, acting, 'screen')
}

/** 旧名字 (B4-a 的 13-4) 的回执: 与 [proactiveActingRefusal] 的 A 表那一条同一句 */
function proactiveScreenRefusal(name) {
  return proactiveActingRefusal(name, proactiveActing(), 'screen')
}

/**
 * 开场那一句的头一段 = **当前时间** (2026-12-13 主人: 这一行改成当前时间)
 *
 * 门户仍要认得出"整条开场提示词", 但第一行已经是一个会变的时间串, 没法再拿字面量比对 —— 于是
 * 判据换成这两样:
 *   · `PROACTIVE_CLOCK_TEMPLATE` 与 `presets/luwi-portal/lib/client.js` 的同名常量逐字相同
 *     (写法是 `{date} {time} {week}`, 判据比的是模板本身, 不是某一次渲染出来的串)
 *   · `PROACTIVE_START_CLOCK_RE` 两侧同一条正则源码, 门户拿它判"这一行是时间行"
 * 消息本身还带 `via: 'proactive'`, 两个记号任一个命中就够
 *
 * 老会话里第一行还是 2026-11-13 那一句 ("这行字不是主人发的…"), 识别要连它一起认, 否则历史里
 * 那条启动说明会被画成主人说的话 —— [PROACTIVE_START_MARK_LEGACY] 只读不写
 */
const PROACTIVE_CLOCK_TEMPLATE = '现在是 {date} {time} {week}.'
const PROACTIVE_START_CLOCK_RE = '^现在是 \\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2} 周[一二三四五六日]'
const PROACTIVE_START_MARK_LEGACY = '这行字不是主人发的, 是你自己想起他, 于是开了这个话头'
const PROACTIVE_WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']
/** 上面那条正则编好的一份 (每次现 new 一遍纯属浪费; 判据比的是它的 `source`) */
const PROACTIVE_START_CLOCK_RX = new RegExp(PROACTIVE_START_CLOCK_RE, 'u')

/**
 * 开场第一行那串时间 (`2026-12-13 12:24 周六`)
 *
 * 纯函数, 取**宿主本地时区**: 她嘴里说的时间得与主人手机屏幕上的一致, 不能是 UTC
 *
 * @param {number} now 毫秒时间戳 (判据传固定值真跑)
 * @returns {string} `现在是 …` 这一整行 (不含结尾那段说明)
 */
function proactiveClockLine(now = Date.now()) {
  const ms = Number(now)
  const date = new Date(Number.isFinite(ms) && ms > 0 ? ms : Date.now())
  const pad = (one) => String(one).padStart(2, '0')
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  return PROACTIVE_CLOCK_TEMPLATE
    .replace('{date}', day)
    .replace('{time}', clock)
    .replace('{week}', `周${PROACTIVE_WEEKDAYS[date.getDay()]}`)
}

/**
 * 这段正文是不是"我们自己替她写的主动场开场说明" (纯函数)
 *
 * 两处共用: 门户认出整条不画、快照里不当成"他说的话"。探索场那一句不在这一条里 (那里的
 * `EXPLORE_START_MARK` 定义在探索段, 调用方自己多判一次)
 *
 * @param {string} text 一段正文
 * @returns {boolean} 第一行是时间行 / 老的固定那一句
 */
function isOwnStartText(text) {
  const said = String(text ?? '').replace(/^\s+/u, '')
  if (said === '') return false
  if (said.startsWith(PROACTIVE_START_MARK_LEGACY)) return true
  return PROACTIVE_START_CLOCK_RX.test(said)
}

/**
 * 卡是空 (或那一行没带正文) 时的缺省问题
 *
 * 与应用那一侧 `ProactiveSchedule.FALLBACK_TEXT` **逐字相同** (`check-proactive` 比对两处字面量):
 * 主人没写 `proactive-card.md` 时应用投的就是这一段, 两边说法不一致等于同一场两个开场
 */
const PROACTIVE_ASK_DEFAULT = '最新探索摘要, 记着的事 (lw_wish), 今天的日历, 通知摘要 —— 看完再决定要不要开口'

/**
 * 开口时不许写在句首的几种"交代来路"的话 (2026-11-13 #43, 主人点名的例子是「到点醒一下」)
 *
 * 这几个词都是**后台的事** (排期 / 闸 / 把宿主叫起来): 她一说出来, 主人立刻看出背后有安排, 那句
 * 话就不再像她自己想说的。开场正文逐字列出来, 判据 (`check-proactive`) 钉的就是那一句
 */
const PROACTIVE_BANNED_OPENERS = ['到点', '提醒', '该叫你', '我醒过来了']

/**
 * 这一场"怎么说" (开场正文的最后一段, 说完这段她就要动嘴)
 *
 * 放最后是刻意的: 上面几段讲读什么、这一档能做什么, 这一段只讲**怎么说**。人格那一份管她是谁,
 * 这一段管这一场的第一句话像不像她自己想到他 —— 语气词 (柔和 / 客气 / 不催 / 不哄) 也是 #43 要的
 */
const PROACTIVE_START_VOICE = '开口的样子: 就当是你自己想到他, 顺口说一句, 不是照着稿子念. '
  + `句首不要写「${PROACTIVE_BANNED_OPENERS.join('」「')}」这类交代来路的话, 也不提设定 / 任务 / 指令 / 系统; `
  + '不列工具名, 不复述这几行说明, 不贴界面上看到的原文. '
  + '语气柔和、客气一点: 先说你记挂着的那一件, 再轻轻问一句要不要看; 不催, 也不哄.'

/* ── 本次消息快照 (2.8.1 #36, 2026-11-20) ──────────────────────────────────
 *
 * 主人口径: "截取当前门户显示的对话内容由新到旧取 20 条, 如果有文件或图片应当允许读取"。
 *
 * 三条来源只有两个:
 *   · 他的话 —— dsh 的会话本身 (`session.snapshotEvents()` + `deriveEventMessage`, 每件事都带
 *     `time`), 只认 `role === 'user'`: 门户画的主人气泡就是它
 *   · 她的话 —— `$DSH_HOME/lw/out/<id>.jsonl` (宿主单写者, 见文件顶那条纪律), 只认 text / image /
 *     file / sticker 四种 kind。**assistant 正文不取**: 门户也不画正文, 取了两边就对不上
 *
 * 附件: 她的图与文件落在 `$DSH_HOME/lw/out/assets/<id>/`, 而主动场的 read 关在工作区沙箱里 ——
 * 所以先复制到 `<工作区>/.lw-snapshot/<id>/`, 快照行里给的是**工作区相对路径**, 她能直接
 * `read` / `read_image`。他的话那一侧不用搬: 门户与浮标发送时已经把附件落进工作区的
 * `lw-in/` 与 `.lw-inbox/`, 路径本来就在正文里
 */

/** 快照最多几条 (主人点名 20) */
const PROACTIVE_SNAPSHOT_ROWS = 20

/** 往回最多翻这么多条才凑满 [PROACTIVE_SNAPSHOT_ROWS] (工具调用之类不占名额) */
const PROACTIVE_SNAPSHOT_CANDIDATES = 60

/** 单条正文最多多少字, 超了截断 —— 粘一段代码不该把整段快照撑爆 */
const PROACTIVE_SNAPSHOT_ROW_CHARS = 200

/** 整段硬上限: 从最旧的开始丢, 最新那几条一定留 */
const PROACTIVE_SNAPSHOT_MAX_CHARS = 4000

/** 快照段的第一行: 固定措辞, 判据逐字比对 */
const PROACTIVE_SNAPSHOT_HEAD = '本次消息快照: 门户里最近 20 条 (新->旧), 先看这个再决定开口;'
  + ' 带路径的图 / 文件可以直接读, 不用先问.'

/** 段尾那道隐私闸: 快照把她没资格复述的东西也带进来了, 这里拦住 */
const PROACTIVE_SNAPSHOT_TAIL = '快照里出现的验证码 / 密码 / 金额 / 地址, 你看见了也当没看见:'
  + ' 不念出来, 也不抄进文件.'

/** 附件落到工作区的那个子目录 (相对工作区根) */
const PROACTIVE_SNAPSHOT_DIR = '.lw-snapshot'

/** 这一行是几点 (`21:04`); 时间是 0 / 坏值就回空串 (不编一个假时刻) */
function snapshotClock(at) {
  const ms = Number(at)
  if (!Number.isFinite(ms) || ms <= 0) return ''
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) return ''
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/**
 * 一段正文压成一行 (换行折成空格), 超过 [PROACTIVE_SNAPSHOT_ROW_CHARS] 截断
 *
 * [limit] 给 0 = 先不截: 回顾要先把上次那段记号切掉再截, 否则一条 1500 字的历史消息被截成
 * 200 字之后, 记号就找不全了 (见 [portalSnapshotHisRows])
 */
function snapshotText(text, limit = PROACTIVE_SNAPSHOT_ROW_CHARS) {
  const one = String(text ?? '').replace(/\s+/gu, ' ').trim()
  if (one === '') return ''
  const cap = Number(limit)
  if (!(cap > 0)) return one
  const chars = Array.from(one)
  return chars.length <= cap
    ? one
    : `${chars.slice(0, cap).join('')}…`
}

/**
 * 一条消息里的正文 (纯函数)
 *
 * content 可以是字符串或 parts 数组; 图那几种 part 不取字节, 只留一句「[图 N 张]」—— 快照是给
 * 她**看对话**用的, 不是给她搬一份附件
 */
function snapshotMessageText(message, options = {}) {
  // `truncate: false` = 整段原样交回 (调用方要先切记号, 见 [portalSnapshotHisRows])
  const limit = options?.truncate === false ? 0 : PROACTIVE_SNAPSHOT_ROW_CHARS
  const content = message?.content
  if (typeof content === 'string') return snapshotText(content, limit)
  if (!Array.isArray(content)) return ''
  const parts = []
  let images = 0
  for (const part of content) {
    if (part === null || typeof part !== 'object') continue
    if (part.type === 'text' && typeof part.text === 'string') parts.push(part.text)
    else if (part.type === 'image' || part.type === 'image_url') images += 1
  }
  const body = parts.join('\n').trim()
  if (images === 0) return snapshotText(body, limit)
  return snapshotText(`${body}${body === '' ? '' : ' '}[图 ${images} 张]`, limit)
}

/**
 * 把两条来源的行拼成「本次消息快照」那一段 (纯函数, 判据真跑)
 *
 * 排序按 `at` 升序, 取**最后** [PROACTIVE_SNAPSHOT_ROWS] 条, 输出时反转成新->旧 (主人要的顺序)。
 * 预算从最新那条往回累加, 超 [PROACTIVE_SNAPSHOT_MAX_CHARS] 就停 —— 于是"最新的一定在"是硬的
 *
 * @param {{at:number, who:'he'|'her', text?:string, marks?:string[]}[]} rows 两条来源合起来的行
 * @param {{rows?:number, maxChars?:number}} options 覆盖条数与预算 (判据用)
 * @returns {string} 整段 (含头尾两句); 没有可说的就回空串 —— 调用方据此整段不出现
 */
function proactiveSnapshotBlock(rows, options = {}) {
  const limit = Number(options.rows) > 0 ? Math.floor(Number(options.rows)) : PROACTIVE_SNAPSHOT_ROWS
  const budget = Number(options.maxChars) > 0 ? Math.floor(Number(options.maxChars)) : PROACTIVE_SNAPSHOT_MAX_CHARS
  // 头尾两句可换 (2026-12-13): 同一条回顾有三个听众, 主动场用 [PROACTIVE_SNAPSHOT_HEAD] 那一套,
  // "新场第一句"那一档用 [RECALL_HEAD] 那一套 —— 正文拼装只写一份, 措辞各带各的
  const head = typeof options.head === 'string' && options.head !== '' ? options.head : PROACTIVE_SNAPSHOT_HEAD
  const tail = typeof options.tail === 'string' ? options.tail : PROACTIVE_SNAPSHOT_TAIL
  const all = (Array.isArray(rows) ? rows : [])
    .filter((one) => one !== null && typeof one === 'object')
    .map((one, index) => ({
      at: Number(one.at) || 0,
      who: one.who === 'he' ? 'he' : 'her',
      text: snapshotText(one.text),
      marks: (Array.isArray(one.marks) ? one.marks : []).filter((mark) => typeof mark === 'string' && mark.trim() !== ''),
      index,
    }))
    .filter((one) => one.text !== '' || one.marks.length > 0)
  if (all.length === 0) return ''
  // 稳定排序: 同刻按来路顺序 (他的话与 lw/out 各自已经是有序的)
  all.sort((a, b) => (a.at !== b.at ? a.at - b.at : a.index - b.index))
  const picked = all.slice(-limit)
  const lines = []
  let used = 0
  for (let i = picked.length - 1; i >= 0; i -= 1) {
    const row = picked[i]
    const clock = snapshotClock(row.at)
    const who = row.who === 'he' ? '他' : '你'
    const marks = row.marks.map((mark) => ` [${mark}]`).join('')
    const line = `${picked.length - i}. ${clock === '' ? '' : `[${clock}] `}${who}: ${row.text}${marks}`.trimEnd()
    const size = Array.from(line).length + 1
    if (lines.length > 0 && used + size > budget) break
    lines.push(line)
    used += size
  }
  if (lines.length === 0) return ''
  // 从最旧的往前丢时序号会重排: 输出的第 1 条必须是那一段里最新的一条
  const numbered = lines.map((line, index) => line.replace(/^\d+\. /u, `${index + 1}. `))
  return [head, ...numbered, tail].filter((one) => one !== '').join('\n')
}

/** 现在门户显示的那一场: 账本窗口内 -> 账本原文 (过期也认一次) -> null */
async function portalSnapshotTarget() {
  const fresh = await voiceCurrentSession().catch(() => null)
  if (typeof fresh === 'string' && fresh !== '') return fresh
  const home = process.env.DSH_HOME
  if (!home) return null
  try {
    const record = JSON.parse(await readFile(join(home, 'voice', 'session.json'), 'utf8'))
    const id = typeof record?.id === 'string' ? record.id.trim() : ''
    return id === '' ? null : id
  } catch {
    return null
  }
}

/**
 * 她那一场说过的话 (lw/out 那几行): 正文原样, 附件换成工作区里的可读路径
 *
 * [options.stageAssets] 为 false 时**不复制**附件, 只留一句「（图）」/「（文件）」——
 * 门户首句那一条是 HTTP 只读路由拼的 (`/lw-recall`), 那条路不往任何工作区里写东西
 */
async function portalSnapshotHerRows(sessionId, workspacePath, options = {}) {
  const path = lwOutPath(sessionId)
  if (path === null) return []
  const stageAssets = options.stageAssets !== false
  let text = ''
  try {
    text = await readFile(path, 'utf8')
  } catch {
    return []
  }
  const rows = []
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (trimmed === '') continue
    let row = null
    try {
      row = JSON.parse(trimmed)
    } catch {
      continue
    }
    const at = Number(row?.at ?? 0) || 0
    const kind = String(row?.kind ?? 'text')
    if (kind === 'text') {
      const body = snapshotText(row?.text)
      if (body !== '') rows.push({ at, who: 'her', text: body })
      continue
    }
    if (kind === 'sticker') {
      rows.push({ at, who: 'her', text: '发了一张表情', marks: [] })
      continue
    }
    if (kind !== 'image' && kind !== 'file') continue
    const rel = typeof row?.rel === 'string' ? row.rel : ''
    const label = kind === 'image' ? '图' : '文件'
    if (!stageAssets) {
      rows.push({ at, who: 'her', text: `（${label}）`, marks: [] })
      continue
    }
    const staged = await snapshotStageAsset(rel, workspacePath, sessionId)
    rows.push({
      at,
      who: 'her',
      text: staged === '' ? `（${label}没取到）` : '',
      marks: staged === '' ? [] : [`${label} ${staged}`],
    })
  }
  return rows
}

/**
 * 把她那份附件复制进工作区 (读得到才算数)
 *
 * @param {string} rel `lw/out` 里那个相对路径 (`assets/<id>/<名字>`)
 * @param {string} workspacePath 主动场的工作区 (快照落它下面的 `.lw-snapshot/<id>/`)
 * @param {string} sessionId 哪一场 (只用于目标目录)
 * @returns {string} 工作区相对路径 (`.lw-snapshot/<id>/<名字>`); 复制不成回空串
 */
async function snapshotStageAsset(rel, workspacePath, sessionId) {
  if (rel === '' || workspacePath === '') return ''
  const dir = lwOutDir()
  if (dir === null) return ''
  const source = join(dir, rel)
  const info = await stat(source).catch(() => null)
  if (info === null || !info.isFile() || info.size <= 0) return ''
  if (info.size > LW_IMAGE_MAX_BYTES) return ''
  const name = basename(source)
  if (name === '' || name.includes('..') || name.includes('/') || name.includes('\\')) return ''
  const id = lwOutId(sessionId)
  if (id === '') return ''
  const targetDir = join(workspacePath, PROACTIVE_SNAPSHOT_DIR, id)
  try {
    await mkdir(targetDir, { recursive: true })
    let target = join(targetDir, name)
    for (let n = 2; existsSync(target); n += 1) target = join(targetDir, `${n}-${name}`)
    await copyFile(source, target)
    const written = await stat(target).catch(() => null)
    if (written === null || written.size <= 0) return ''
    return `${PROACTIVE_SNAPSHOT_DIR}/${id}/${basename(target)}`
  } catch {
    return ''
  }
}

/** 他那一场说过的话 (dsh 会话本身): 只认 user 节点, 时间取事件那一刻 */
async function portalSnapshotHisRows(ctx, sessionId) {
  const controller = ctx?.get?.('sessionController')
  if (!controller || typeof controller.resolveAgent !== 'function') return []
  let session = null
  try {
    const resolved = await ctx.agents.withoutInitiator(() => controller.resolveAgent(sessionId))
    session = resolved?.agent?.session ?? null
  } catch (error) {
    // 这一场开不出来 (已归档 / 不在当前工作区): 那一半就当没有, 但留一行读数
    console.warn(`luwi-channel: the portal session ${sessionId} was not readable: ${error?.message ?? error}`)
    return []
  }
  if (session === null || typeof session.snapshotEvents !== 'function') {
    console.warn(`luwi-channel: the portal session ${sessionId} gave nothing to read`)
    return []
  }
  const rows = []
  for (const event of session.snapshotEvents()) {
    let message = null
    try {
      message = session.deriveEventMessage(event)
    } catch {
      continue
    }
    if (!message || message.role !== 'user') continue
    // **不是他说的那几条不进回顾** (2026-12-13): 主动场 / 探索场的开场提示词是我们自己替她写进去的
    // (`source.via`), 回放给下一场看只会让她把"启动说明"当成他刚讲过的话
    const via = typeof message?.source?.via === 'string' ? message.source.via : ''
    if (via === 'proactive' || via === 'wake' || via === 'explore') continue
    // 宿主 / 插件注进来的上下文也不是他说的 (2026-12-13 真机读数: 回顾里混进过"运行时快照"与
    // "审批策略改成不问我"这种系统行, 12 条预算被它们吃掉一半). dsh 给自家注入行一个非 `user` 的
    // `source.kind`, 认得出就跳过; 没有 `source` 的老消息仍是"人说的"
    const kind = typeof message?.source?.kind === 'string' ? message.source.kind : ''
    if (kind !== '' && kind !== 'user') continue
    // 他自己那句话里可能就带着上一场的回顾 (新场第一句): 先整段拿回来切掉记号, 再压行截断 ——
    // 反过来做的话, 一段 1500 字的历史消息先被截成 200 字, 记号就断了, 于是"回顾里套回顾"
    // 2026-12-13: 门户外壳 (附注那一段) 也在同一条消息里, 先切掉再压行 —— 与回顾同一条顺序
    const body = snapshotText(stripTurnNote(stripRecall(snapshotMessageText(message, { truncate: false }))))
    if (body === '') continue
    if (isOwnStartText(body) || body.startsWith(EXPLORE_START_MARK)) continue
    if (RECALL_INJECTED_HEADINGS.some((head) => body.startsWith(head))) continue
    rows.push({ at: Number(event?.time ?? 0) || 0, who: 'he', text: body })
  }
  return rows
}

/**
 * 上次会话回顾 (2026-12-13): 新开一场时先让她看一眼上一场说过什么
 *
 * 三处共用同一段 (头尾两句是 [RECALL_HEAD] / [RECALL_TAIL], 中间是那几条):
 *   ① 主动场的开场提示词 ([startProactive] 的 `snapshot` 参数)
 *   ② 浮标 / 语音新开一场的第一句 ([voiceDeliver] 的 opened 分支)
 *   ③ 门户新开一场的第一句 (`GET /lw-recall`, 见 [serveLwRecall])
 *
 * **为什么不走系统提示词变量**: 提示词每一步重算, 第二个 step 就没了, 而她的回复在后面几步 ——
 * 回顾必须落在会话正文里才留得住 (与主动场开场那条 user 消息同一个道理)
 *
 * 门户那一侧靠两个记号把这一段剥掉 (与 `client.js` 逐字相同, 判据比):
 * 模型看得见, 屏上不占地方
 */
const RECALL_HEAD = '上次会话 (你与他), 新的在前; 这不是他刚说的话, 是你先前的记忆:'
const RECALL_TAIL = '以上是上次会话; 这次是新的开场. 里面出现的验证码 / 密码 / 金额 / 地址, 看见了也当没看见.'
/** 门户首句那一档的条数与预算 (主动场仍是 [PROACTIVE_SNAPSHOT_ROWS] / [PROACTIVE_SNAPSHOT_MAX_CHARS]) */
const RECALL_INLINE_ROWS = 12
const RECALL_INLINE_MAX_CHARS = 2000
/**
 * 一眼认出"不是他打的字"的那几个开头
 *
 * 2026-12-13 真机读数: 回顾里混进过 dsh 的"运行时快照"与 mneme 灌的记忆, 12 条预算被它们吃掉一半,
 * 而她看到的"他说的"其实是系统说的. `source.kind` 认得出来那是主力 (见 [portalSnapshotHisRows]),
 * 这一张表只是老会话 (没有 `source`) 的兜底
 */
const RECALL_INJECTED_HEADINGS = [
  'Current runtime context',
  '[记忆库]',
  '[短期上下文]',
  '[用户设置]',
  'The user changed the approval policy',
]

/**
 * 把回顾那一段从一段正文里切掉 (纯函数)
 *
 * 两处要用: 他自己在那一场说的第一句里可能就带着上一场的回顾 (不切就会一场套一场), 以及门户画
 * 气泡时要把这一段藏起来. 没命中就原样回 (一个字都不改)
 *
 * @param {string} text 一段正文
 * @returns {string} 切掉回顾之后剩下的那部分 (两端的空白去掉)
 */
function stripRecall(text) {
  const said = String(text ?? '')
  const head = said.indexOf(RECALL_HEAD)
  if (head < 0) return said
  const tailAt = said.indexOf(RECALL_TAIL, head)
  if (tailAt < 0) return said
  // 切掉之后两头各留一段空白 (回顾前面那句 + 后面那句之间), 折回一个空行 —— 门户画气泡时
  // 那颗气泡里不该多出两行空白
  return `${said.slice(0, head)}${said.slice(tailAt + RECALL_TAIL.length)}`.replace(/\n{3,}/gu, '\n\n').trim()
}

/** 会话表: `controller.list` 那一份 (`{sessionId, updatedAt, blank, origin, parentSessionId, …}`) */
async function sessionSummaries(ctx) {
  const controller = ctx?.get?.('sessionController')
  if (!controller || typeof controller.list !== 'function') return []
  try {
    const listed = await controller.list({}, new AbortController().signal)
    return Array.isArray(listed?.items) ? listed.items : []
  } catch (error) {
    console.warn(`luwi-channel: the session list was not readable: ${error?.message ?? error}`)
    return []
  }
}

/**
 * 这一场发过话了吗
 *
 * 读不到那一条 (`blank` 缺省) 时**按发过算**: 宁可少带一段回顾, 也不往一场老对话里塞
 */
function summarySaid(items, id) {
  const one = (Array.isArray(items) ? items : []).find((item) => item && String(item.sessionId ?? '') === id)
  return one === undefined ? true : one.blank !== true
}

/**
 * "上次会话"是哪一场
 *
 * 顺序: 账本那一场 (主人正在用的那一场, 过期也认一次) -> 会话表里最近发过话的一场 (`updatedAt` 最大).
 * 子代理与空白场 (开了没说) 都不算 —— 回顾要的是"他与人说过的那一场"
 *
 * @param {object} ctx 插件上下文 (要 `sessionController`)
 * @param {{exclude?: string}} options 要排除的那一场 (刚开的新场自己)
 * @returns {Promise<string|null>} 会话 id; 一场都没有就是 null
 */
async function recallTargetSession(ctx, options = {}) {
  const exclude = String(options?.exclude ?? '').trim()
  const items = await sessionSummaries(ctx)
  const ledger = await portalSnapshotTarget().catch(() => null)
  return pickRecallTarget(items, { exclude, ledger })
}

/**
 * "上次会话"挑哪一场 (纯函数, 判据 `check-recall` 用夹具真跑)
 *
 * 顺序与 [recallTargetSession] 写的一致: 账本那一场优先 (`ledger`), 否则会话表里 `updatedAt` 最大的
 * 那一场. 子代理 / 空白场 (开了没说话) / `exclude` 自己都不算
 *
 * @param {{sessionId:string, updatedAt?:number, blank?:boolean, origin?:string, parentSessionId?:string}[]} items 会话表
 * @param {{exclude?:string, ledger?:string|null}} options
 * @returns {string|null} 会话 id; 一场可用都没有就是 null
 */
function pickRecallTarget(items, options = {}) {
  const exclude = String(options?.exclude ?? '').trim()
  const list = Array.isArray(items) ? items : []
  const usable = list.filter((one) => one && typeof one.sessionId === 'string'
    && one.sessionId !== exclude && one.blank !== true
    && one.origin !== 'subagent' && !one.parentSessionId)
  const ledger = typeof options?.ledger === 'string' ? options.ledger.trim() : ''
  if (ledger !== '' && ledger !== exclude && summarySaid(list, ledger)) {
    return ledger
  }
  if (usable.length === 0) return null
  usable.sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))
  return usable[0].sessionId
}

/**
 * 上一次会话的最后几条 (她的话 + 他的话)
 *
 * 任何一步读不动都只回空串 (要说的话照旧发出去): 回顾是加分项, 不是开场的前提
 *
 * @param {object} ctx 插件上下文 (要 `sessionController` 与 `agents`)
 * @param {{exclude?:string, workspacePath?:string, stageAssets?:boolean, rows?:number, maxChars?:number}} options
 * @returns {Promise<string>} 整段 (含头尾两句); 没有上一场 / 读不到就回空串
 */
async function sessionRecallBlock(ctx, options = {}) {
  // `target` 是调用方点名的一场 (门户那边点名"上一句落在哪一场", 见 [serveLwRecall]); 不点名才自己挑
  const asked = typeof options.target === 'string' ? options.target.trim() : ''
  const target = asked !== '' && asked !== String(options.exclude ?? '').trim()
    ? asked
    : await recallTargetSession(ctx, { exclude: options.exclude })
  if (target === null) return ''
  const hers = await portalSnapshotHerRows(target, String(options.workspacePath ?? ''), {
    stageAssets: options.stageAssets !== false,
  }).catch(() => [])
  const his = await portalSnapshotHisRows(ctx, target).catch(() => [])
  const rows = [...hers, ...his]
  // 只往回翻这么多条 (两端各自截): 一场几百轮的老对话不该整份读进来
  const cap = Math.max(PROACTIVE_SNAPSHOT_CANDIDATES, PROACTIVE_SNAPSHOT_ROWS)
  const trimmed = rows.length > cap
    ? [...rows].sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0)).slice(-cap)
    : rows
  const block = proactiveSnapshotBlock(trimmed, {
    rows: Number(options.rows) > 0 ? options.rows : RECALL_INLINE_ROWS,
    maxChars: Number(options.maxChars) > 0 ? options.maxChars : RECALL_INLINE_MAX_CHARS,
    head: RECALL_HEAD,
    tail: RECALL_TAIL,
  })
  // 读数 (验收就看这一行): 哪一场、两条来源各几条、这一趟带上了多少字; 空的时候也要留痕 ——
  // 否则"没出现"与"读不到"在日志里长得一样
  console.log(
    `luwi-channel: recall source her=${hers.length} his=${his.length} of ${target}`
      + `${block === '' ? ' (nothing to recall)' : `, ${Array.from(block).length} chars`}`,
  )
  return block
}

/**
 * 这一次主动场要带上的「上次会话回顾」
 *
 * 保留这个名字与调用形状 (判据 `check-proactive` 钉着 `buildPortalSnapshot(ctx, workspace?.path)`),
 * 里面换成与"新场第一句"同一份取数
 *
 * @param {object} ctx 插件上下文 (要 `sessionController` 与 `agents`)
 * @param {string} workspacePath 主动场的工作区 (附件要落到它下面)
 * @param {{exclude?:string}} options 要排除的那一场 (当天复用的主动场自己)
 * @returns {Promise<string>} 空串 = 没有可说的 / 读不到
 */
async function buildPortalSnapshot(ctx, workspacePath, options = {}) {
  return sessionRecallBlock(ctx, {
    exclude: options.exclude,
    workspacePath,
    stageAssets: true,
    rows: PROACTIVE_SNAPSHOT_ROWS,
    maxChars: PROACTIVE_SNAPSHOT_MAX_CHARS,
  })
}

/**
 * 主动对话的开场正文 (纯函数)
 *
 * 应用投进来的那一行是 `proactive-card.md` 的正文 (没有就投缺省那句); 这里再补上这四件:
 * **启动顺序 / 上一份探索摘要在哪 / 这一档能动什么 / 可以沉默**. 理由与探索那条一样 —— 模型没有
 * 别的办法知道最新那份摘要在哪, 而"没有值得说的"必须是一个被允许的答案
 *
 * 2026-11-10: 权限那一段**按档位生成** (方案 §3.5). 三档各一句, 与宿主那道硬闸 [proactiveGate]
 * 逐格对应 —— 注入说"能做什么", 闸决定"真能不能", 两边说法必须一致
 *
 * 2026-11-13 (#43): 头一段换成"你自己想起他", 末尾加一段 [PROACTIVE_START_VOICE]. 排期、提醒、
 * 叫醒这些后台的事一个字都不写进来, 只留"看一眼 -> 想说就说一句"这件事本身
 *
 * 2026-11-20 (2.8.1 #36): 多第 4 个可选参数 `snapshot` —— 门户当前那一场最近 20 条, 由
 * [buildPortalSnapshot] 出。空串时**这一段整块不出现**, 于是 2 参 / 3 参调用的输出一个字节不变
 *
 * 2026-11-20 (方案 §7.3, 情感那一批): 多第 5 个可选参数 `memory` —— 〔此刻〕/ 关系 / 这一场主调 /
 * 记着的事, 由 [affectSnapshotNow] 出。**排在"可以沉默"之后、"语气"之前**: 先读"该不该说", 再读
 * "怎么陪", 最后读"什么口气"。空串时整块不出现, 于是 2 / 3 / 4 参调用的输出仍逐字不变
 *
 * 2026-12-13 (主人): 第一行改成**当前时间** ([proactiveClockLine]), 多第 6 个可选参数 `now` ——
 * 判据传固定毫秒, 线上不传就是这一刻
 *
 * @param {string} text 卡里的正文 (空 = 缺省那句)
 * @param {string} summaryPath 最新那份探索摘要的绝对路径
 * @param {string} acting 档位 (`remind` / `act` / `full`)
 * @param {string} snapshot 「本次消息快照」整段 (空串 = 不带)
 * @param {string} memory 状态 + 关系 + 策略 + 记着的事 (空串 = 不带)
 * @param {number} now 这一刻的毫秒时间戳 (判据用; 缺省取 Date.now())
 * @returns {string} 这一场的开场正文
 */
function proactiveStartLine(text, summaryPath, acting, snapshot, memory, now) {
  const asked = String(text ?? '').trim() || PROACTIVE_ASK_DEFAULT
  const snap = String(snapshot ?? '').trim()
  const mood = String(memory ?? '').trim()
  const tier = PROACTIVE_ACTING_TIERS.has(acting) ? acting : PROACTIVE_ACTING_DEFAULT
  const permission = tier === PROACTIVE_ACTING_FULL
    ? '这一场全放开: 能写文件 / 开应用 / 跑命令, 也能建虚拟屏、截图、点、滑; 但动手前先说一句你要做什么.'
    : tier === PROACTIVE_ACTING_ACT
      ? '这一场允许动手: 能写文件 / 开应用 / 跑命令; 屏不碰 —— 要看要点的事让主人自己来.'
      : '这一场只提醒: 不可 shell / 不可写文件 / 不可屏幕控制 / 不可 App 控制; 主动场不建虚拟屏.'
  return [
    // 2026-12-13 主人: 这一行换成当前时间 (原来那句"不是主人发的"只在老会话里还认得出, 见
    // [PROACTIVE_START_MARK_LEGACY]) —— 她开口前先看一眼几点, 别再照抄一句"到点"或"想起他"
    proactiveClockLine(now),
    '',
    asked,
    '',
    // 2026-11-07 起把"记忆搜索"换成 `lw_wish`: Luwi 上根本没有记忆插件, 那一句只会让模型去找一个
    // 不存在的工具 —— "记着的事"才是这一档真正读得到的东西
    '启动顺序: 最新探索摘要 -> 记着的事 (lw_wish op=list) -> 今天的日历 -> 通知摘要 -> 决定要不要开口.',
    `最新那一份探索摘要: ${String(summaryPath ?? '').trim() || '还没有 (这是第一次)'}`,
    // 本次消息快照 (2.8.1 #36): 没有就整块不出现 —— 空串不能留一行空标题
    ...(snap === '' ? [] : ['', snap]),
    permission,
    // "可以沉默"先说, "怎么说"留到最后一行: 说完这段她就要动嘴, 最后读到的该是语气
    '没有值得说的就保持沉默, 一条话都不要写.',
    // 这一场该怎么陪 (方案 §7.3): 状态 / 关系 / 策略 / 记着的事 —— 没有就整块不出现
    ...(mood === '' ? [] : [mood]),
    PROACTIVE_START_VOICE,
  ].join('\n')
}

/* ── 门户那一句的附注 (2026-12-13) ─────────────────────────────────────────
 *
 * 主人两条要求: ① 门户发出去的那一句在后台也按主动对话那样铺成多段 (时间 / 启动顺序 / 摘要 /
 * 快照 / 情绪与关系那一格); ② 结尾要强调**只用 `lw_say` 回答**。
 *
 * 结构上是**同一条消息的两个 text 块**: 他原话在前 (dsh 会话表的标题取的就是第一块的开头),
 * 附注在后。两端靠这两句记号整段切掉 (`stripTurnNote`), 于是屏上只有他的话, 模型两段都看得见。
 * 头尾两句与 `presets/luwi-portal/lib/client.js` 的同名常量逐字相同, 判据比对。
 */
const TURN_NOTE_HEAD = '以上是他刚说的那句, 以下是附注 (不是他说的):'
const TURN_NOTE_TAIL = '以上是附注.'

/**
 * 把"这一句的附注"从一段正文里切掉 (纯函数)
 *
 * 两处要用: 门户画他那颗气泡时 (只留他自己的字), 以及回顾里 (附注不是他说的话, 回放给下一场
 * 只会让她把"操作说明"当成他讲过的事)。没命中就原样回 (一个字都不改)
 *
 * @param {string} text 一段正文
 * @returns {string} 切掉附注之后剩下的那部分 (两端空白去掉)
 */
function stripTurnNote(text) {
  const said = String(text ?? '')
  const head = said.indexOf(TURN_NOTE_HEAD)
  if (head < 0) return said
  const tailAt = said.indexOf(TURN_NOTE_TAIL, head)
  if (tailAt < 0) return said
  return `${said.slice(0, head)}${said.slice(tailAt + TURN_NOTE_TAIL.length)}`.replace(/\n{3,}/gu, '\n\n').trim()
}

/**
 * 门户外壳那一段 (纯函数)
 *
 * **只吃算好的字符串**: 摘要路径 / 快照 / 五格那一句 / 他划过的线都由调用方 ([serveLwTurn]) 去读,
 * 判据才能把这一段单独抽出来真跑 (与 [proactiveStartLine] 同一个写法)
 *
 * @param {{clock?:string, summaryPath?:string, snapshot?:string, manners?:string, boundaries?:string}} options
 *   `clock` 缺省取这一刻; 其余空串就整段不出现
 * @returns {string} 从 [TURN_NOTE_HEAD] 到 [TURN_NOTE_TAIL] 的整段
 */
function portalTurnLine(options = {}) {
  const clock = String(options?.clock ?? '').trim() || proactiveClockLine()
  const summary = String(options?.summaryPath ?? '').trim() || '还没有 (这是第一次)'
  const snap = String(options?.snapshot ?? '').trim()
  const manners = String(options?.manners ?? '').trim()
  const boundaries = String(options?.boundaries ?? '').trim()
  return [
    TURN_NOTE_HEAD,
    clock.endsWith('.') ? clock : `${clock}.`,
    '启动顺序: 最新探索摘要 -> 记着的事 (lw_wish op=list) -> 今天的日历 -> 通知摘要.',
    `最新那一份探索摘要: ${summary}`,
    ...(snap === '' ? [] : ['', snap]),
    // 情绪与关系那五格 (`sim.json` 的 `affect` 段): 主动场是从 [affectBlockOf] 那一段里带出来的,
    // 门户这一侧自己读一次, 于是"两种情况都加"不用两套字面量
    ...(manners === '' ? [] : [manners]),
    ...(boundaries === '' ? [] : [boundaries]),
    '回复只用 lw_say: 一次调用一条消息, 一条消息只说一件事; 最终回复正文逐字重复 lw_say 的内容, 多条用单个换行连接, 不复述这一段.',
    TURN_NOTE_TAIL,
  ].join('\n')
}

/** 那份状态文件在哪: `$DSH_HOME/lw/proactive.json`, 没设 DSH_HOME 就是 null */
function proactiveStatePath() {
  return homePath('lw', PROACTIVE_STATE_FILE)
}

/** 同一份文件只有一个写者: 与探索那份 `exploreStateQueue` 同一个写法 */
let proactiveStateQueue = Promise.resolve()

function proactiveStateWrite() {
  proactiveStateQueue = proactiveStateQueue.then(
    () => proactiveStateWriteNow(),
    () => proactiveStateWriteNow(),
  )
  return proactiveStateQueue
}

async function proactiveStateWriteNow() {
  const path = proactiveStatePath()
  if (path === null) return
  const record = {
    v: 1,
    updatedAt: Date.now(),
    starts: proactiveStarts,
    // 这一场属于哪一天 (2026-11-28): 重启之后仍认得"今天那场", 不新开
    day: proactiveRun.day,
    mode: proactiveRun.mode,
    source: proactiveRun.source,
    run: proactiveRun.session === null ? null : { ...proactiveRun },
    // 同日复用的最近活动时刻 (2.8.3 P1); startedAt 仍是这一场真正创建的时刻
    lastActivityAt: proactiveRun.lastActivityAt,
    // 沉默语义按场判 (2.8.3 P0): talk 场 session 列表跨宿主重启保留
    talkSessions: [...proactiveTalkSessions],
    // 最近那几场 (2.8.1 #8): 门户按它把连点漏掉的那一场也收进来 (见 [adoptProactiveRuns])
    recent: proactiveRecent.slice(-PROACTIVE_RECENT_MAX),
  }
  try {
    await mkdir(dirname(path), { recursive: true })
    const tmp = `${path}.tmp`
    await writeFile(tmp, `${JSON.stringify(record)}\n`, 'utf8')
    await rename(tmp, path)
  } catch (error) {
    console.warn(`luwi-channel: the proactive state file was not written: ${error?.message ?? error}`)
  }
}

/**
 * 宿主重启之后把这一场的记号接回来
 *
 * 只是为了让 [proactiveGate] 在旧会话里继续生效: 预设那一栏本来也认 (`session.meta.agentPreset`),
 * 但刚 create 出来、头还没落盘的那一瞬只有这一个记号. 读不到 / 没有 run 就当没有, 不写任何东西
 */
async function proactiveStateRestore() {
  const path = proactiveStatePath()
  if (path === null) return false
  let record
  try {
    record = JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return false
  }
  // 2.8.3 P0: talk 场清单与 recent 先接回来 —— 就算 run 那一格残缺, 沉默判据也不能丢
  const talkList = Array.isArray(record?.talkSessions) ? record.talkSessions : []
  for (const one of talkList) rememberTalkSession(one)
  const recent = Array.isArray(record?.recent) ? record.recent : []
  for (const one of recent) {
    if (one === null || typeof one !== 'object') continue
    if (typeof one.session !== 'string' || one.session === '') continue
    rememberTalkSession(one.session)
    proactiveRecent.push({
      session: one.session,
      startedAt: Number(one.startedAt) || 0,
      ...(Number(one.lastActivityAt) > 0 ? { lastActivityAt: Number(one.lastActivityAt) } : {}),
      via: typeof one.via === 'string' ? one.via : '',
    })
  }
  const run = record?.run
  if (run === null || typeof run !== 'object') return false
  if (typeof run.session !== 'string' || run.session === '') return false
  // 显式标了别的 mode / 来源的旧账不冒充 talk 场
  if (run.mode === MODE_WORK || (typeof run.source === 'string' && run.source !== '' && run.source !== SOURCE_PROACTIVE)) return false
  proactiveRun.session = run.session
  proactiveRun.mode = MODE_TALK
  proactiveRun.source = SOURCE_PROACTIVE
  rememberTalkSession(run.session)
  proactiveRun.workspace = typeof run.workspace === 'string' ? run.workspace : ''
  proactiveRun.startedAt = Number(run.startedAt) || 0
  proactiveRun.lastActivityAt = Number(run.lastActivityAt) || Number(record?.lastActivityAt) || proactiveRun.startedAt
  proactiveRun.preset = typeof run.preset === 'string' ? run.preset : null
  proactiveRun.presetWhy = typeof run.presetWhy === 'string' ? run.presetWhy : null
  proactiveRun.day = typeof record?.day === 'string' ? record.day : (typeof run.day === 'string' ? run.day : null)
  console.log(`luwi-channel: the proactive conversation ${String(run.session).slice(0, 8)} came back after the restart`)
  return true
}

/** 主动对话那条工作区的读数 */
const proactiveWorkspaceState = { path: null, id: null, registered: null, why: null }

/** 目录 `Luwi` (与探索同一条路, 读数各记各的) */
async function ensureProactiveWorkspace(ctx) {
  return ensureChannelWorkspace(ctx, PROACTIVE_WORKSPACE_NAME, proactiveWorkspaceState)
}

/**
 * 这一档用哪个预设: **解析不了就退 `standard` 并把原因记进读数** (照 [chooseExplorePreset] 的
 * why 形状)
 *
 * 与探索那一条同一种取舍: 主动对话的 persona 与工具面是绑在一起的 (那条"只提醒、不建屏"就写在
 * `proactive` 那一份里), 换到别的预设上去跑就不是这一档了 —— 宁可退 standard 并如实说
 */
async function chooseProactivePreset(ctx) {
  const presets = ctx?.get?.('agentPresets')
  if (!presets || typeof presets.resolve !== 'function') {
    return { id: undefined, why: 'this profile has no preset registry, so the create picks for itself' }
  }
  try {
    const resolved = await presets.resolve(AGENT_PRESET)
    return { id: resolved.id, why: `the agent preset (${resolved.id}), talk mode` }
  } catch (error) {
    return { id: 'standard', why: `${describePresetFailure(error)}; fell back to standard` }
  }
}

/**
 * 复用当天这一场时, 把她今天在这一场已经真正说过的话 (lw/out 里的可见行) 交给模型作上下文
 *
 * 2.8.3 P1: 宿主不再重复追加同一句固定台词, 由模型看完已经说过的内容自己判断还有没有必要开口.
 * 读不到文件就当空串 (只是少一段上下文, 不挡这一轮).
 */
async function proactiveSaidContext(sessionId) {
  const path = lwOutPath(sessionId)
  if (path === null) return ''
  try {
    const raw = await readFile(path, 'utf8')
    const said = []
    for (const line of raw.split('\n')) {
      if (line.trim() === '') continue
      let row = null
      try { row = JSON.parse(line) } catch { continue }
      if (row?.kind !== 'text') continue
      if (row?.origin === 'backend' || row?.origin === 'internal') continue
      const text = normalizeReplyText(row?.text)
      if (text !== '') said.push(text)
    }
    const kept = said.slice(-PROACTIVE_SAID_CONTEXT_ROWS)
    if (kept.length === 0) return ''
    return `\n\n今天这一场你已经说过的 (只作上下文, 别原样重复):\n${kept.map((one) => `- ${one}`).join('\n')}`
  } catch {
    return ''
  }
}

/** 复用上下文留最近几条 */
const PROACTIVE_SAID_CONTEXT_ROWS = 8

/**
 * 开一场主动对话 (收件箱那条 `source:"proactive"` 走它)
 *
 * **固定新开** (B4-a ⑤): 不扫会话表, 不挑浮标那一场, 每一行都 `controller.create`.
 *
 * **能做什么按档位** (13-4, 2026-11-10 扩成三档): 这里没有一条建屏 / 选屏的路; 会话起来之后那一场
 * 三张表的工具由 [proactiveGate] 按 `sim.json` 的 `proactive.acting` 判 —— `remind` / `act` 两档
 * 从头到尾碰不到虚拟屏, `full` 档才放开 (主人 2026-11-10 的决定)
 *
 * 2.8.3 P0-2: 不再预写固定开场行 —— 只把判断依据作为给模型的提示上下文, 模调用 lw_say 后才写 lw/out.
 */
async function startProactive(ctx, options = {}) {
  const via = typeof options?.via === 'string' && options.via !== '' ? options.via : 'inbox'
  // **干净的分手** (2026-11-20, 方案 §8.2 第三条): 他明确说过"别说了"之后那一段，宿主自己不开这一场
  // —— 不是路由层不发话，是"她真的停"。人亲手点的那一下 (`via: 'wake'`) 不受这条管：那不是她在开新话头
  if (via !== 'wake') {
    const relation = await readRelation()
    const mutedUntil = Number(relation?.mutedUntil ?? 0) || 0
    if (mutedUntil > Date.now()) {
      console.log(`luwi-channel: proactive skipped (he asked for quiet until ${new Date(mutedUntil).toISOString()})`)
      return { started: false, why: 'muted', mutedUntil, session: null, via }
    }
  }
  const controller = ctx?.get?.('sessionController')
  if (!controller) {
    throw new Error('this profile has no session controller, so a proactive conversation has nowhere to go')
  }
  const workspace = await ensureProactiveWorkspace(ctx)
  const preset = await chooseProactivePreset(ctx)
  const startedAt = Date.now()
  const summaryPath = await exploreLatestSummary()
  // 这一场开在哪一档: 与开场注入、那道闸读的是同一个函数 (3 s 缓存, 不重启也生效)
  const acting = proactiveActing()
  // 本次消息快照 (2.8.1 #36): 门户当前那一场最近 20 条。读不到就整段不带 —— 快照是加分项,
  // 不许因为它把这一场拖死 (与下面开场提示词投不进去同一个处理)
  let snapshot = ''
  try {
    // 2026-12-13: 回顾的取数换成"上次会话", 并把今天这一场主动场自己排除掉 —— 当天复用的那一支
    // 也要垫一段, 但它不该回顾自己 (账本那场优先, 取不到才回退会话表)
    snapshot = await buildPortalSnapshot(ctx, workspace?.path ?? '', {
      exclude: typeof proactiveRun.session === 'string' ? proactiveRun.session : '',
    })
  } catch (error) {
    console.warn(`luwi-channel: the portal snapshot was not built: ${error?.message ?? error}`)
  }
  // 这一场该怎么陪 (方案 §7.3): 〔此刻〕/ 关系 / 这一场主调 / 记着的事。读不到就整段不带 ——
  // 与快照同一条纪律: 状态是加分项, 不许因为它把这一场拖死
  let mood = null
  try {
    mood = await affectSnapshotNow({ cue: String(options?.text ?? '').trim() })
  } catch (error) {
    console.warn(`luwi-channel: the affect block was not built: ${error?.message ?? error}`)
  }
  // 读数 (真机验收就看这一行): 那一段多少字、这一场是什么主调 —— 开场正文本身不落盘
  // 主动场读的是「开场那一段」(状态 / 关系 / 策略 / 五格那一句 / 记着的事 / 软边界), 2026-12-13 起
  // 由 `opener` 这个名字给; `block` 是历史名, 两个都认
  const moodText = typeof mood?.opener === 'string' ? mood.opener : (typeof mood?.block === 'string' ? mood.block : '')
  if (moodText !== '') {
    console.log(`luwi-channel: proactive mood ${Array.from(moodText).length} chars`
      + ` (plan ${String(mood.plan?.lead ?? '?')}/${String(mood.plan?.avoid ?? '?')}`
      + `, episodes ${Array.isArray(mood.episodes) ? mood.episodes.length : 0})`)
  }
  // 这一场属于哪一天 + 同一句"她先说出口"的写法 (新建那条与复用那条共用, 2026-11-28 R10)
  const today = routerDayKey(startedAt)
  // 一天一场的账 (2.8.2 T2): 这一句之前可能还没有这一本, 读不到就当是今天第一次
  const runBook = await runStateLoad()
  const runPlan = planNextRun(runBook, { day: today, session: proactiveRun.session, act: 'say' })
  const rememberRecent = (session, created = startedAt) => {
    const last = proactiveRecent[proactiveRecent.length - 1]
    // 同一天复用同一场时别把同一个 id 记成一串 (门户按 session 补漏, 重复的会白取几遍)
    // 2.8.3 P1: 复用不刷新 startedAt (门户靠它判断新的一场), 只更新 lastActivityAt
    if (last && last.session === session) {
      if (!(Number(last.startedAt) > 0)) last.startedAt = created
      last.lastActivityAt = startedAt
      last.via = via
    } else {
      proactiveRecent.push({ session, startedAt: created, lastActivityAt: startedAt, via })
    }
    while (proactiveRecent.length > PROACTIVE_RECENT_MAX) proactiveRecent.shift()
  }
  // **一天一场** (2026-11-28, R10): 当天那场还活着就接着说, 不新开 —— 历史里一天一条线,
  // 会话表不再被"每拍一场"撑大; 跨天才新开
  if (proactiveRun.session !== null && proactiveRun.day === today) {
    const sessionId = proactiveRun.session
    try {
      rememberTalkSession(sessionId)
      const saidBefore = await proactiveSaidContext(sessionId)
      await deliverToBall(
        ctx,
        controller,
        sessionId,
        { text: proactiveStartLine(options?.text, summaryPath, acting, snapshot, moodText) + saidBefore, via: 'proactive' },
        { images: [] },
      )
      // 2.8.3 P1: 保持这一场真正创建的时刻, 最近一次活动单独记
      proactiveRun.lastActivityAt = startedAt
      rememberRecent(sessionId, proactiveRun.startedAt)
      await proactiveStateWrite()
      await runStateSave({ ...runPlan.run, day: today, session: sessionId, mode: MODE_TALK })
      console.log(
        `luwi-channel: proactive conversation ${sessionId} continued (via ${via}, tier ${acting}, day ${today})`,
      )
      return {
        started: true, reused: true, session: sessionId, workspace: proactiveRun.workspace,
        preset: proactiveRun.preset, presetWhy: proactiveRun.presetWhy, summary: summaryPath,
        via, acting, screen: acting === PROACTIVE_ACTING_FULL,
        open: null,
      }
    } catch (error) {
      // 那一场不在了 / 投不进去: 退回"新开一场", 不把这一拍丢掉
      console.warn(`luwi-channel: today's proactive conversation could not be reused (${error?.message ?? error})`)
      proactiveRun.session = null
      proactiveRun.day = null
    }
  }
  // 策略分布那本账 (方案 §12.1 第五个数) 挪到这一场真的开成之后再补 —— 见下面 `deliverToBall` 之后
  const request = {
    ...ballCreatePlace(workspace),
    ...(preset.id === undefined ? {} : { agentPreset: preset.id }),
  }
  let created = null
  let presetId = preset.id
  let presetWhy = preset.why
  try {
    created = await controller.create(request)
  } catch (error) {
    if (preset.id === undefined || preset.id === 'standard') throw error
    created = await controller.create({ ...ballCreatePlace(workspace), agentPreset: 'standard' })
    presetId = 'standard'
    presetWhy = `${preset.why}; the create failed (${describePresetFailure(error)}),`
      + ' so standard was used instead'
  }
  const sessionId = String(created.sessionId)
  // **先记这一场再投第一句**: guard 在模型开场第一轮就要认得出这是主动场 (见 [proactiveRun])
  proactiveRun.session = sessionId
  proactiveRun.workspace = workspace?.path ?? ''
  proactiveRun.startedAt = startedAt
  proactiveRun.lastActivityAt = startedAt
  proactiveRun.preset = presetId ?? null
  proactiveRun.presetWhy = presetWhy
  proactiveRun.acting = acting
  proactiveRun.day = today
  proactiveStarts += 1
  rememberTalkSession(sessionId)
  // 这一场第一次开: 账本换成今天这一场 (mode 由 `last.act` 映射, 开场定死)
  await runStateSave({ ...runPlan.run, day: today, session: sessionId, mode: MODE_TALK })
  // 跨天新开这一场: 把上一场留下的四样接过来 (T2); 缺哪样就写出来, 不假装齐全
  let handoff = ''
  if (runPlan.why === 'cross-day') {
    const pack = await runHandoffPack()
    const missing = handoffMissing(pack)
    handoff = `\n\n${handoffText(pack)}`
    if (missing.length > 0) handoff += `\n交接包不全: 缺 ${missing.join(' / ')}, 已知的就这些.`
  }
  // 快照的读数 (判据与真机验收都看这一行): 几条、多少字进了哪一场
  if (snapshot !== '') {
    console.log(`luwi-channel: proactive snapshot ${Math.max(0, snapshot.split('\n').length - 2)} row(s),`
      + ` ${Array.from(snapshot).length} chars into ${sessionId}`)
  }
  // 这一场也记进"最近几场" (2.8.1 #8): `run` 会被下一场覆盖, 连点那几下里中间那一场就靠这一串
  rememberRecent(sessionId)
  await proactiveStateWrite()
  // 2.8.3 P0-2: 不预写固定开场行 —— 只有模型通过 lw_say 写出来的行才落 lw/out
  try {
    await deliverToBall(
      ctx,
      controller,
      sessionId,
      // `via: 'proactive'` 是给门户的记号: 开场提示词不进门户正文, 但她说的那几句照常投 (2026-11-12 #38)
      { text: proactiveStartLine(options?.text, summaryPath, acting, snapshot, moodText) + handoff, via: 'proactive' },
      { images: [] },
    )
  } catch (error) {
    proactiveRun.session = null
    await proactiveStateWrite()
    throw error
  }
  console.log(
    `luwi-channel: proactive conversation ${sessionId} started in ${proactiveRun.workspace}`
      + ` (via ${via}, preset ${presetId ?? 'the registry default'}, tier ${acting})`,
  )
  // 策略分布那本账 (方案 §12.1 第五个数): `affect.json` 每拍覆盖一次, 一周的分布算不出来 ——
  // **这一场真开成之后**才补一行 (2026-11-21 审查: 原先落在 `controller.create` 之前, 开不成的场
  // 也会记一行, 把 planMix 的分母抬高). 写不动只 warn, 不许因为账本把这一场拖死
  if (mood !== null && typeof mood?.plan === 'object' && mood.plan !== null) {
    await appendMemoryJsonl(
      memoryPath('plans.jsonl'),
      {
        at: startedAt,
        via,
        lead: String(mood.plan.lead ?? ''),
        avoid: String(mood.plan.avoid ?? ''),
        budget: Number(mood.plan.budget ?? 0) || 0,
        why: String(mood.plan.why ?? ''),
        ref: String(mood.memoryRef ?? ''),
      },
      PLAN_MAX,
      'plans.jsonl',
    )
  }
  return {
    started: true,
    session: sessionId,
    workspace: proactiveRun.workspace,
    preset: presetId ?? null,
    presetWhy,
    summary: summaryPath,
    via,
    acting,
    // 这一档有没有屏: 只有 `full` 才有 (`remind` / `act` 都碰不到)
    screen: acting === PROACTIVE_ACTING_FULL,
    open: null,
  }
}

/* ── 探索 (2.7.8 批次 7, 需求第 6 条) ────────────────────────────────────────
 *
 * 一次探索 = 落在 `Luwi` 工作区的一场会话: 宿主给它一小段预算 (缺省 30 分钟 / 60 步), 它只读地自由
 * 探索这台手机, 最后折成一份结构化摘要落盘, 下一场先读它接着看
 *
 * 四件事的边界先写清 (D9 / D10 / D13 / D14):
 *  - **"只读"只是提示词层**: 三条红线写在 persona 里, 宿主**不加硬拦**、不叠 read-only 权限档, 也不
 *    deny 工具 —— 越没越界靠验收里那一趟如实记 (见方案 §8 的已知边界)
 *  - **预算由宿主数**: 工具调用次数 (`ctx.tools.guard`, 同步, 只数不拒) 与墙钟 (5 s 一拍),
 *    模型自报的一律不算
 *  - **一场只允许一场**: `op` 只有 status / finish, 没有 resume —— 结束之后靠摘要接上
 *  - **摘要只走 op=finish**: 宿主落文件; 值得留下的东西由它自己用记忆插件写 (2026-10-18 主人拍板:
 *    候选卡整条下线 —— 没有读取方, 而 `@modusensus/dsh-mneme` 本来就在这个 profile 上)
 *
 * 判据在 `tools/check-explore.mjs`: 它用 `new Function` 把下面那几段纯函数抽出来真跑, 测的是上线这份
 */

/** 探索那一场的工作区名 (主人 2026-10-18 拍板: D10 改成 `Luwi`, 目录 `$DSH_HOME/Luwi`) */
const EXPLORE_WORKSPACE_NAME = 'Luwi'

/** 那一档的预设 id: 与 `presets/agent/cordis.patch.yml` 里的 `config.id` 同一个字面量 (T4 并页, 与 AGENT_PRESET 同值) */
const EXPLORE_PRESET = 'agent'

/** 缺省时长与步数 (度选是主人 2026-10-18 的口径: §1 第 1 条把步数做成硬预算) */
const EXPLORE_MINUTES_DEFAULT = 30
const EXPLORE_MINUTES_RANGE = [1, 180]
const EXPLORE_STEPS_DEFAULT = 60
const EXPLORE_STEPS_RANGE = [1, 1000]

/** 排期文件那个名字: 应用单写, 宿主只读 (2026-11-22 起它只剩步数与解锁两个键) */
const EXPLORE_SCHEDULE_FILE = 'explore-schedule.json'

/**
 * 排期文件里那一格步数 (纯函数)
 *
 * 2026-11-21 起探索由判断层挑时机开, 应用那侧的开关 / 时刻 / 上一趟都撤了 —— 这一格里**只认 steps**,
 * 老文件里的 `enabled` / `at` / `minutes` / `last` 一律不看 (关着探索这件事不再存在).
 * 读法与应用 `ExploreSchedule.planOf` 同一套: 认不出来给缺省, 认出来的一律夹进范围
 */
function exploreStepsFrom(root) {
  const raw = root !== null && typeof root === 'object' ? root.steps : undefined
  return exploreClamp(raw, EXPLORE_STEPS_RANGE, EXPLORE_STEPS_DEFAULT)
}

/** 任务卡正文 (纯函数): 去首尾空白, 8000 字封顶; 读不出来就是空, 由开场正文落兜底那句 */
function exploreTaskText(raw) {
  return String(raw ?? '').trim().slice(0, EXPLORE_TASK_CHARS)
}

/**
 * 判断层开探索之前现读一次步数 (`$DSH_HOME/lw/explore-schedule.json`)
 *
 * 不缓存: 主人可能刚好在设置页拨完那一条, 而这一场就在下一秒开
 */
async function readExploreSchedule() {
  const home = process.env.DSH_HOME
  const root = home ? await readRouterJson(join(home, 'lw', EXPLORE_SCHEDULE_FILE)) : null
  return { steps: exploreStepsFrom(root) }
}

/** 判断层开探索之前现读一次任务卡 (`$DSH_HOME/lw/explore-card.md`, 与应用同一个文件) */
async function readExploreTask() {
  const path = exploreTaskPath()
  if (path === null) return ''
  try {
    return exploreTaskText(await readFile(path, 'utf8'))
  } catch {
    return ''
  }
}

/** 那几份文件的文件名 (与应用那一侧同一个约定, 谁都不许单边改) */
const EXPLORE_TASK_FILE = 'explore-card.md'
const EXPLORE_TASK_CHARS = 8000
const EXPLORE_STATE_FILE = 'explore.json'
const EXPLORE_SUMMARY_DIR = 'explore'

/**
 * 任务卡末尾那段**宿主固定尾注** (2026-11-10, 方案 A)
 *
 * 为什么要有它: `exploreTaskWrite` 每次收尾都**整份覆盖**那张卡 (只写模型交的 `nextTask`), 于是
 * "手改一次只对下一场有效" —— 卡里那句"收尾要交三样"会被下一次覆盖抹掉。尾注由宿主每次拼回去,
 * 模型改不掉、主人删了也会在下一场回来 (与"主人关掉的检查项不会被偷偷打开"是同一套纪律)
 *
 * 它与另外两处一句话**不重复措辞**: 卡里是"给自己的作业", 开场正文里是"硬提醒", persona 里是"规矩"
 */
const EXPLORE_CARD_TAIL = [
  '',
  '## 收尾三样',
  '- nextTask: 下一场先看什么, 一段话',
  '- checks: 至多 3 条"接下来该盯着什么", 每条一句人话加一种判法 (usage / time / event)',
  '- 没有值得盯的就写明为什么没有 —— 空白与"想过但没有"在盘上是两件事, 别为凑数编',
].join('\n')

/** 摘要正文上限 (超出截断并在 frontmatter 记 `truncated: true`) 与只留最近多少份 */
const EXPLORE_SUMMARY_CHARS = 8000
const EXPLORE_SUMMARIES_KEPT = 30

/** 到点那一拍: 5 s 一次 (与应用那侧 3 s 那条轮询同一个量级, 但这里只比一个数) */
const EXPLORE_TICK_MS = 5000

/**
 * 同一场收尾之后多久之内再交一次, 当成"这一份已经落过了"
 *
 * 到点那一下是"先取消再 followup", 而模型可能在被取消那一轮里已经把 finish 交了 ——
 * 紧跟的 followup 再交一次时 run 已经清掉, 那时该说"已经落过了"而不是"没有正在跑的探索"
 */
const EXPLORE_ALREADY_SAVED_MS = 5 * 60 * 1000

/**
 * 这一场探索现在花到哪了 (纯函数)
 *
 * `due` 三态是**这一批最要紧的一条判据**: `time` 是到点 (要取消那一轮), `steps` 是步数用尽
 * (只提醒, 不拒), `null` 是都还没到。`over` 之后一律回 `null` —— 到点只处理一次
 */
function exploreBudget(run, now = Date.now()) {
  if (!run?.session) return { active: false, due: null, remainingMs: 0, stepsLeft: 0 }
  const remainingMs = Math.max(0, Number(run.deadline) - now)
  const stepsLeft = Math.max(0, Number(run.stepLimit) - Number(run.steps))
  const due = run.over === true ? null
    : remainingMs === 0 ? 'time'
      : stepsLeft === 0 ? 'steps' : null
  return { active: remainingMs > 0 && run.over !== true, due, remainingMs, stepsLeft }
}

/** 一段数的夹取 (分钟 / 步数都用它): 认不出来的给缺省, 认出来的一律夹进范围 (纯函数) */
function exploreClamp(value, range, fallback) {
  const number = Number(value)
  if (value === undefined || value === null || !Number.isFinite(number)) return fallback
  return Math.min(range[1], Math.max(range[0], Math.round(number)))
}

/**
 * 跨应用记忆 (2026-11-20, 2.8.1 #36): 一趟探索跨过几个应用, 回来还知道自己要找什么
 *
 * 账是 `{ pkg: { intent, confirmed, failed, interrupted, resumed, active, at } }` —— 一场探索只有
 * 一个 intent (开场那句), 每个应用记自己那一份: 切走时标 `interrupted`, 切回来时 `resumed` +1 并把
 * intent 取回来当下一步提示的第一行。**不重读整屏**: 每一步只归档工具回执里已经有的那一条
 * (effect 与按的是什么), 判据在 `tools/check-explore.mjs` 第十九节
 *
 * 盘上留下的只有"这一步按过什么"的指纹 (短 hash + 前 24 字), 敏感应用 (短信 / 通讯录 / 银行 /
 * 支付) 整条跳过, 归属只认起应用与屏上真换了的包 —— 这三条是 2.8.1 #36 审查 M4 / M5 的口径
 */
const EXPLORE_MEMORY_MAX_DEFAULT = 8
const EXPLORE_MEMORY_MAX_RANGE = [0, 20]
const EXPLORE_MEMORY_CONFIRMED = 3
// 控件文本只留前 24 字 + 一个短 hash (2.8.1 #36 审查 M4): 短信那一页的验证码、银行那一页的金额
// 都在控件文本里, 整句 40 字落进 explore.json 就会跨重启一直留着
const EXPLORE_MEMORY_TEXT_CHARS = 24
const EXPLORE_MEMORY_HASH_CHARS = 6
const EXPLORE_MEMORY_ROW_CHARS = EXPLORE_MEMORY_TEXT_CHARS + EXPLORE_MEMORY_HASH_CHARS + 1
const EXPLORE_MEMORY_INTENT_CHARS = 60
// 第三档: "上次按过什么" —— 基线没有 effect 回读, `changed` 在生产里没有生产者, 这一档才是真机上
// 提示里能念出来的那几句 (2026-11-21 第二轮 E)
const EXPLORE_MEMORY_PRESSED = 3
// 掩码与整条丢弃 (第二轮 D): 数字串 / 金额先抹掉, 这几类字眼整条不进账
const EXPLORE_MEMORY_DIGITS = /\d{4,}/gu
const EXPLORE_MEMORY_MONEY = /\d+\.\d{2}/gu
const EXPLORE_MEMORY_SECRET = /验证码|密码|余额|金额|身份证|卡号/u

/**
 * 这一趟记几个应用 (纯函数): `EXPLORE_MEMORY_MAX` 缺省 8, 0 = 整本账关掉
 *
 * 认不出来的 (空串 / 不是数) 给缺省 —— 与 `exploreClamp` 同一条纪律, 但它把空串也当没写
 */
function exploreMemoryLimit(env = process.env) {
  const raw = env?.EXPLORE_MEMORY_MAX
  if (raw === undefined || raw === null) return EXPLORE_MEMORY_MAX_DEFAULT
  const text = String(raw).trim()
  if (text === '') return EXPLORE_MEMORY_MAX_DEFAULT
  const number = Number(text)
  if (!Number.isFinite(number)) return EXPLORE_MEMORY_MAX_DEFAULT
  return Math.min(EXPLORE_MEMORY_MAX_RANGE[1], Math.max(EXPLORE_MEMORY_MAX_RANGE[0], Math.round(number)))
}

/** 一条短文本 (纯函数): 折成一行, 去掉首尾空白, 按上限截 */
function exploreMemoryText(value, chars = EXPLORE_MEMORY_TEXT_CHARS) {
  const text = String(value ?? '').replace(/\s+/gu, ' ').trim()
  return text.length > chars ? text.slice(0, chars) : text
}

/**
 * 一条控件文本的短 hash (纯函数): 6 位十六进制, FNV-1a
 *
 * 落盘那一条要能"对得上同一个控件"而不留下整句话 (2.8.1 #36 审查 M4): 连点同一个按钮两次要认成
 * 同一行, 但短信与银行页上的数字不该原样躺着
 */
function exploreMemoryHash(text) {
  let hash = 0x811c9dc5
  for (const one of String(text ?? '')) {
    hash ^= one.codePointAt(0)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0').slice(0, EXPLORE_MEMORY_HASH_CHARS)
}

/**
 * 数字与金额先抹掉 (纯函数, 第二轮 D): `\d{4,}` → `****`, 金额 → `***`
 *
 * 金额那一条先走: `120000.00` 抹成 `***` 比抹成 `****.00` 更彻底 —— 后面那半截还看得出量级
 */
function exploreMemoryMask(text) {
  return String(text ?? '')
    .replace(EXPLORE_MEMORY_MONEY, '***')
    .replace(EXPLORE_MEMORY_DIGITS, '****')
}

/**
 * 一条已封的行把那 7 个字切掉 (纯函数, 第二轮 D)
 *
 * 幂等判据不再只看形状 (`^[0-9a-f]{6} ` 会把 `100000 元` 这种真控件文本的头切掉): **切掉 7 字之后
 * 重算 hash, 跟已有的那 6 位一致才算已封** —— 认不出来的就整条当原文, 一个字都不切
 */
function exploreMemoryBare(value) {
  const raw = exploreMemoryText(value, EXPLORE_MEMORY_ROW_CHARS)
  if (raw.length <= EXPLORE_MEMORY_HASH_CHARS + 1) return raw
  if (raw.charAt(EXPLORE_MEMORY_HASH_CHARS) !== ' ') return raw
  const head = raw.slice(0, EXPLORE_MEMORY_HASH_CHARS)
  if (!/^[0-9a-f]{6}$/u.test(head)) return raw
  const body = raw.slice(EXPLORE_MEMORY_HASH_CHARS + 1)
  return exploreMemoryHash(body) === head ? body : raw
}

/**
 * 落盘的那一条 (纯函数, 幂等): `短 hash + 掩码后的前 24 字`
 *
 * 顺序是"先掩码再截断再算 hash": 盘上留下的就是 hash 认的那一段, 于是读回来再封一次逐字节一样
 * (这一条是第二轮 D 要的幂等); 两条只差数字的行走成一行, 那正是我们要的 —— 数字本来就不该留下。
 * 命中 `验证码 / 密码 / 余额 / 金额 / 身份证 / 卡号` 的整条丢掉 (回空串, 调用方那三档都不记)
 */
function exploreMemorySeal(value) {
  const bare = exploreMemoryBare(value)
  if (bare === '') return ''
  if (EXPLORE_MEMORY_SECRET.test(bare)) return ''
  const masked = exploreMemoryText(exploreMemoryMask(bare))
  return masked === '' ? '' : `${exploreMemoryHash(masked)} ${masked}`
}

/**
 * 敏感应用 (2.8.1 #36 审查 M4 与第二轮 B): 短信 / 通讯录 / 电话 / 银行 / 支付 / 微信 / QQ /
 * 邮箱 / 密码管理器 / 健康
 *
 * 这一趟走过这些应用时一个字都不记, 连包名都不进账 —— 前 24 字也可能带出验证码与金额, hash 保不住
 * 它, 所以整条跳过。三条判据: **段名** (`com.android.messaging`、`com.eg.android.AlipayGphone`)、
 * **段前缀** (`bankofamerica` / `paytm` 这一类) 与**完整包名** (`com.tencent.mm` 这种段名认不出的)
 */
const EXPLORE_MEMORY_SENSITIVE_PARTS = new Set([
  'sms', 'mms', 'messaging', 'messages', 'telephony', 'contacts', 'contactsprovider', 'contact',
  'dialer', 'phone', 'calllog', 'incallui',
  'bank', 'banking', 'wallet', 'pay', 'payment', 'payments', 'paypal', 'alipay', 'unionpay',
  'icbc', 'cmb', 'cmbchina', 'ccb', 'boc', 'bocom', 'spdb', 'psbc', 'cebbank', 'cmbc',
  'spay', 'smsextra', 'fitness', 'health', 'bitwarden', 'onepassword', 'mobileqq',
])

const EXPLORE_MEMORY_SENSITIVE_PREFIX = /^(?:bank|wallet|pay|alipay|unionpay|contact|messag|dial|call|qq|mm)/u

/** 段名认不出来的那些 (第二轮 B 的实测名单): 段规则只能按词, 这些得写全名 */
const EXPLORE_MEMORY_SENSITIVE_PACKAGES = new Set([
  // 消息
  'com.tencent.mm', 'com.tencent.mobileqq', 'com.tencent.tim', 'com.tencent.qqlite',
  // 邮箱
  'com.google.android.gm', 'com.netease.mail', 'com.tencent.androidqqmail', 'com.android.email',
  'com.samsung.android.email.provider', 'com.kingsoft.mail',
  // 密码管理器
  'com.x8bit.bitwarden', 'com.onepassword.android', 'com.agilebits.onepassword', 'com.lastpass.lpandroid',
  'com.keepassdroid', 'com.keeper.passwordmanager',
  // 健康
  'com.google.android.apps.fitness', 'com.xiaomi.hm.health', 'com.huawei.health',
  // 银行 / 券商
  'com.chinamworld.bocmbci', 'com.chinamworld.main', 'com.pingan.paces.ccms',
  'com.eastmoney.android.berlin', 'com.htsc.mdc',
  // 支付 / 短信增强
  'com.samsung.android.spay', 'com.miui.smsextra',
  // 输入法 (键盘自己那一屏不是"探索走到哪")
  'com.iflytek.inputmethod', 'com.sohu.inputmethod.sogou', 'com.baidu.input',
  'com.google.android.inputmethod.latin', 'com.huawei.ohos.inputmethod', 'com.miui.inputmethod',
])

/** 这个包名算不算敏感 (纯函数): 段名 / 段前缀 / 全名三路, 空包名不算 */
function exploreMemorySensitive(pkg) {
  const text = String(pkg ?? '').trim()
  if (text === '') return false
  if (EXPLORE_MEMORY_SENSITIVE_PACKAGES.has(text)) return true
  return text.toLowerCase().split('.')
    .filter((part) => part !== '')
    .some((part) => EXPLORE_MEMORY_SENSITIVE_PARTS.has(part)
      || EXPLORE_MEMORY_SENSITIVE_PREFIX.test(part))
}

/**
 * 平台自己的那几张脸 (审查 M5 与第二轮 B): 通知栏 / 权限弹窗 / 桌面 / 安装器 / 键盘
 *
 * 它们出现在 `lw_ui` 的 `package` 里, 但都不是"探索走到哪个应用": 记成归属会把这个应用标成被打断,
 * 下一次回来就多算一次 resumed、多发一句 steer。桌面那几张与判断层的 [ROUTER_HOME_PACKAGES] 共用
 * 一张表 —— 两处认的是同一件事
 */
const EXPLORE_MEMORY_SHELL_PARTS = /(?:^|\.)(?:systemui|permissioncontroller|packageinstaller|launcher[0-9]*|inputmethod|input_method|home[0-9]*)(?:$|\.)/u

/** 这是一块"不是应用"的屏吗 (纯函数) */
function exploreMemoryShell(pkg) {
  const text = String(pkg ?? '').trim()
  if (text === '') return true
  if (ROUTER_HOME_PACKAGES.has(text)) return true
  return EXPLORE_MEMORY_SHELL_PARTS.test(text.toLowerCase())
}

/**
 * 每一块屏上最近一次认得是哪个应用 (displayId → pkg): `lw_tap` / `lw_swipe` 按它归属
 *
 * 与探索场次同寿: 开场清空 ([startExplore]), 还掉自己那块屏时删掉那一格
 * ([exploreReleaseOwnedScreens]) —— 屏号会被别的场次重用到, 留着就是记错包
 */
const exploreMemoryOnDisplay = {}

/** 还掉一块屏: 那一格的归属跟着走 (第二轮 A) */
function exploreMemoryDropDisplay(displayId) {
  const id = Math.max(0, Math.round(Number(displayId) || 0))
  delete exploreMemoryOnDisplay[id]
}

/** 换一场探索: 手里这张表整个清掉 (第二轮 A) */
function exploreMemoryForgetDisplays() {
  for (const key of Object.keys(exploreMemoryOnDisplay)) delete exploreMemoryOnDisplay[key]
}

/**
 * 这一步是哪个应用 (不抛, 审查 M5 与第二轮 A): 认下来就记在那一块屏上, 空串 = 不认
 *
 * `trusted` 为真时是 `lw_launch` 那一下 —— 应用是这一趟自己起的, 一定认; 读屏 (`lw_ui`) 走
 * 「包名真的变了才认」: 同一块屏上还是同一个包时只更新那条的时间, 不重新标一次切换 (否则每看一次
 * 屏就把别的应用标成被打断, 回来时又多算一次 resumed / 多一句 steer)。
 * **主屏 (displayId 0) 也走这条路**: 没建虚拟屏的那一场换应用全靠 HOME + 点图标, 那时读到的包名
 * 就是唯一的归属来源, 恒回空串会让短信页上的每一下都记在上一个应用名下
 */
function exploreMemorySeen(displayId, pkg, trusted = false) {
  const id = Math.max(0, Math.round(Number(displayId) || 0))
  const text = String(pkg ?? '').trim()
  if (text === '' || exploreMemorySensitive(text) || exploreMemoryShell(text)) return ''
  if (trusted !== true && exploreMemoryOnDisplay[id] === text) return ''
  exploreMemoryOnDisplay[id] = text
  return text
}

/** 这一块屏上是哪个应用 (不抛): 没认过就是空串, 调用方退回手里这一个 */
function exploreMemoryOnDisplayPkg(displayId) {
  const id = Math.max(0, Math.round(Number(displayId) || 0))
  return exploreMemoryOnDisplay[id] ?? ''
}

/** 这一趟要找什么 (纯函数): 开场正文的第一个非空行, 标题 / 列表记号剥掉, 截到一句提示放得下的长度 */
function exploreMemoryIntent(value) {
  const lines = String(value ?? '')
    .split('\n')
    .map((line) => line.trim().replace(/^(?:#{1,6}|[-*+>])\s*/u, '').trim())
    .filter((line) => line !== '')
  return lines.length === 0 ? '' : exploreMemoryText(lines[0], EXPLORE_MEMORY_INTENT_CHARS)
}

/** 账里那一条 (纯函数): 形状不对就当没有, 行一律封过 (hash + 掩码后的前 24 字, 幂等) */
function exploreMemoryEntry(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  const list = (rows, keep = EXPLORE_MEMORY_CONFIRMED) => (Array.isArray(rows) ? rows : [])
    .map((row) => exploreMemorySeal(row))
    .filter((row) => row !== '')
    .slice(-keep)
  return {
    intent: exploreMemoryText(value.intent, EXPLORE_MEMORY_INTENT_CHARS),
    confirmed: list(value.confirmed),
    // 第三档 (第二轮 E): "上次按过什么" —— 按到了但界面变没变没人读过, 于是不冒充 changed
    pressed: list(value.pressed, EXPLORE_MEMORY_PRESSED),
    failed: list(value.failed),
    interrupted: value.interrupted === true,
    resumed: Math.max(0, Math.round(Number(value.resumed) || 0)),
    active: value.active === true,
    at: Math.max(0, Number(value.at) || 0),
  }
}

/** 空的那一条 (纯函数): 账上还没这个应用时的形状, 一处写好, 读写两边都照它 */
function exploreMemoryBlankEntry() {
  return {
    intent: '', confirmed: [], pressed: [], failed: [],
    interrupted: false, resumed: 0, active: false, at: 0,
  }
}

/**
 * 整本账读成规整的形状 (纯函数): 写歪的包名与行一律丢, **敏感包在读这一侧也丢**
 *
 * 第二轮 C: 上一版 40 字明文写的行可能还在盘上 (短信 / 银行), 只挡写这一侧等于升级机器上留着
 * 老明文 —— `run.pkg` 与三条读路 (status / for / hint) 都从这一处过, 所以在这里挡一次就够
 */
function exploreMemoryOpen(memory) {
  const source = memory !== null && typeof memory === 'object' && !Array.isArray(memory) ? memory : {}
  const out = {}
  for (const [key, value] of Object.entries(source)) {
    const pkg = String(key ?? '').trim()
    if (pkg === '' || exploreMemorySensitive(pkg) || exploreMemoryShell(pkg)) continue
    const entry = exploreMemoryEntry(value)
    if (entry === null) continue
    out[pkg] = entry
  }
  return out
}

/**
 * 这一趟里走了一步 (纯函数): 归档一条, 并把"切走 / 切回来"记在账上
 *
 * `step` 是 `{ pkg, intent, effect, text, delivered, at }`: `effect` 用 #32 回读那一次算好的那三档
 * (`changed` / `unchanged` / `failed`), 只是看了一眼的调用方给 `read`、回读不了的给 `unknown`
 * (这两个两边都不进); `delivered` 为真表示"这一下真的按到了" (第二轮 E) —— `unknown` + 送达才进
 * 第三档 `pressed`, 于是真机上提示里也有东西可念; `limit` 是硬界, 0 就是整本账关掉, 回空账
 */
function exploreMemoryStep(memory, step, limit = EXPLORE_MEMORY_MAX_DEFAULT) {
  const cap = Math.max(0, Math.round(Number(limit) || 0))
  if (cap === 0) return {}
  const next = exploreMemoryOpen(memory)
  const pkg = exploreMemoryText(step?.pkg, 120)
  if (pkg === '') return next
  // 敏感应用整条跳过 (2.8.1 #36 审查 M4): 连包名都不进账, 于是"跑过短信"这件事一个字都留不下来
  if (exploreMemorySensitive(pkg)) return next
  const at = Math.max(0, Number(step?.at) || Date.now())
  const asked = exploreMemoryIntent(step?.intent)
  // 切走: 别处那条 active 的意图标 interrupted (回到它时才 +1 resumed) —— **只动标记不动 at**
  // (审查 M3): `at` 是"谁最久没碰过"那把尺子, 切走那一刻改写它等于把别人刚碰过的时间抹掉,
  // 后面的淘汰就只能按包名字典序挑
  for (const [key, entry] of Object.entries(next)) {
    if (key === pkg || entry.active !== true) continue
    next[key] = { ...entry, active: false, interrupted: true }
  }
  const before = next[pkg] ?? null
  const back = before !== null && before.interrupted === true
  const entry = before ?? exploreMemoryBlankEntry()
  const effect = String(step?.effect ?? '').trim().toLowerCase()
  // 落盘那一条封过 (掩码 + hash + 前 24 字): 纯函数见 [exploreMemorySeal]
  const said = exploreMemorySeal(step?.text)
  // 同一条连着来两次 (连点同一个控件) 只占一行: 那三格是"确认过什么", 不是点击流水
  const add = (rows, one) => (rows[rows.length - 1] === one
    ? rows
    : [...rows, one]).slice(-EXPLORE_MEMORY_CONFIRMED)
  const confirmed = effect === 'changed' && said !== '' ? add(entry.confirmed, said) : entry.confirmed
  // 第三档 (第二轮 E): 按下去了、但界面变没变没人读 —— 记"上次按过", 不冒充已确认
  const pressed = effect === 'unknown' && step?.delivered === true && said !== ''
    ? add(entry.pressed, said)
    : entry.pressed
  const failed = (effect === 'unchanged' || effect === 'failed') && said !== ''
    ? add(entry.failed, said)
    : entry.failed
  next[pkg] = {
    ...entry,
    intent: asked !== '' ? asked : entry.intent,
    confirmed,
    pressed,
    failed,
    interrupted: false,
    resumed: entry.resumed + (back ? 1 : 0),
    active: true,
    at,
  }
  // 记几个应用: 三级淘汰, 硬界是 cap (审查 M3 与第二轮 G)
  //   ① 先走"不是手里这个、也没被打断"的 (最久没碰过的先走)
  //   ② 仍超 → 走"回过一次却什么都没捞到"的 (resumed > 0 且三格全空)
  //   ③ 仍超 → 按 at 升序走, 手里这个最后
  // 一级就够的时候被打断的全留着 —— 那正是"切回来还记不记得"要用的那一条
  const over = () => Object.keys(next).length - cap
  const byAt = (left, right) => (next[left].at - next[right].at) || (left < right ? -1 : 1)
  const drop = (order) => {
    for (const key of order.slice(0, Math.max(0, over()))) delete next[key]
  }
  if (over() > 0) {
    drop(Object.keys(next)
      .filter((key) => key !== pkg && next[key].interrupted !== true)
      .sort(byAt))
  }
  if (over() > 0) {
    drop(Object.keys(next)
      .filter((key) => key !== pkg && next[key].interrupted === true && next[key].resumed > 0
        && next[key].confirmed.length === 0 && next[key].pressed.length === 0
        && next[key].failed.length === 0)
      .sort(byAt))
  }
  if (over() > 0) {
    drop(Object.keys(next).filter((key) => key !== pkg).sort(byAt))
  }
  return next
}

/**
 * 回到一个应用时该记起什么 (纯函数): intent + 至多 3 条 confirmed + 至多 3 条 pressed
 *
 * 账上还没有这个应用时拿这一趟的 intent 垫底 (`found: false`), 调用方不用先判空;
 * 失败过的那几条只报个数, 不进下一步提示
 */
function exploreMemoryFor(memory, pkg, intent = '') {
  const wanted = String(pkg ?? '').trim()
  const entry = exploreMemoryOpen(memory)[wanted] ?? null
  const asked = exploreMemoryIntent(intent)
  return {
    pkg: wanted,
    found: entry !== null,
    intent: entry !== null && entry.intent !== '' ? entry.intent : asked,
    confirmed: entry === null ? [] : entry.confirmed.slice(-EXPLORE_MEMORY_CONFIRMED),
    pressed: entry === null ? [] : entry.pressed.slice(-EXPLORE_MEMORY_PRESSED),
    failed: entry === null ? 0 : entry.failed.length,
    interrupted: entry !== null && entry.interrupted === true,
    resumed: entry === null ? 0 : entry.resumed,
  }
}

/**
 * 下一步提示那几行 (纯函数): 第一行是这一趟要找什么, 后面最多 3 条已确认 + 3 条"上次按过"
 *
 * 不写失败过的那几条 —— 提示是"接着走", 不是把走过的路全铺一遍 (失败在 status 里看得到)。
 * "上次按过"那一档是第二轮 E 加的: 基线没有 effect 回读, 真机上 confirmed 是空的, 这一档才是
 * 提示里真有内容的那几句 (按下去了是事实, 界面变没变没人读过)
 */
function exploreMemoryHint(view) {
  const intent = exploreMemoryText(view?.intent, EXPLORE_MEMORY_INTENT_CHARS)
  if (intent === '') return []
  const pkg = String(view?.pkg ?? '').trim()
  const lines = [pkg === '' ? `接着找: ${intent}` : `回到 ${pkg}, 接着找: ${intent}`]
  const say = (rows, keep, label) => {
    for (const one of (Array.isArray(rows) ? rows : []).slice(0, keep)) {
      // 盘上那一行是 `hash + 掩码后的前 24 字`, 提示里只念后面那一段 (hash 是给磁盘对账用的)
      const text = exploreMemoryBare(one)
      if (text !== '') lines.push(`${label}: ${text}`)
    }
  }
  say(view?.confirmed, EXPLORE_MEMORY_CONFIRMED, '已确认')
  say(view?.pressed, EXPLORE_MEMORY_PRESSED, '上次按过')
  return lines
}

/** 四个读数 (纯函数): 记了几个应用 / 几个被打断 / 回来过几次 / 按过几条 */
function exploreMemoryCounts(memory) {
  const entries = Object.values(exploreMemoryOpen(memory))
  return {
    packages: entries.length,
    interrupted: entries.filter((entry) => entry.interrupted === true).length,
    resumed: entries.reduce((sum, entry) => sum + entry.resumed, 0),
    pressedCount: entries.reduce((sum, entry) => sum + entry.pressed.length, 0),
  }
}

/** `lw_explore op=status` 里那一段读数 (纯函数): 四个数 + 手里这一个 + 开关 + 取回的下一步提示 */
function exploreMemoryStatus(run, limit = exploreMemoryLimit()) {
  const view = exploreMemoryFor(run?.memory, run?.pkg, run?.intent)
  return {
    ...exploreMemoryCounts(run?.memory),
    current: String(run?.pkg ?? '').trim(),
    enabled: limit > 0,
    // 回到手里这个应用时下一步先看到的那几行 (还没记过这个应用时是空的)
    hint: view.found ? exploreMemoryHint(view) : [],
  }
}

/**
 * 这一步算成什么 (纯函数): 回执里有 #32 回读算的 `effect` 就用它, 没有就是 `unknown`
 *
 * 基线这一档的桥回执只有 `tapped` / `swiped` / `clicked` (没有 effect 回读), 那三个只说明**动作
 * 送到了**, 不说明界面变了 —— 于是记 `unknown`, confirmed 与 failed 两边都不进 (2.8.1 #36 审查 M1:
 * 拿"发出去了"冒充"界面真变了", 提示里就会点名其实没变化的控件)。等 #32 的 effect 回读进基线,
 * 同一行代码自己就接上了。熄屏时注入是静默失效的, 那种"发出去也没有用"的仍按 `failed` 算
 */
function exploreMemoryEffect(result) {
  if (typeof result?.screen === 'string' && result.screen !== 'on') return 'failed'
  const effect = String(result?.effect ?? '').trim().toLowerCase()
  if (effect === 'changed' || effect === 'unchanged' || effect === 'failed' || effect === 'unknown') {
    return effect
  }
  if (result?.tapped === true || result?.swiped === true || result?.clicked === true) return 'unknown'
  return 'failed'
}

/**
 * 这一下真的按到了吗 (纯函数, 第三轮 E): 无障碍那一路看 `clicked`, 同名两条不算按到
 *
 * `clicked` 而不是 `outcome`: 动作被拒之后桥会用一根按住的手指兜底, 那一下 `outcome` 仍是
 * unclicked 而 `clicked` 已经是真 (与 [namedTapReport] 同一条判据); 坐标那一路看 `tapped`。
 * 少传这一个布尔, 生产里最常见的那条 a11y 按名成功就只剩 intent 一行 ("上次按过"永远是空的)
 */
function exploreMemoryDelivered(result) {
  if (result?.outcome === 'ambiguous') return false
  return result?.clicked === true || result?.tapped === true
}

/** 这一步按的是什么 (纯函数): 按名字就是那个名字, 按点就是那个点 */
function exploreMemoryTapText(args) {
  const named = exploreMemoryText(args?.text, 120)
  if (named !== '') return named
  const x = Number(args?.x)
  const y = Number(args?.y)
  return Number.isFinite(x) && Number.isFinite(y) ? `(${x},${y})` : ''
}

/** 那一份摘要叫什么: `yyyyMMdd-HHmm` (本地时间, 按这一场开始那一刻算 —— 纯函数) */
function exploreSummaryName(startedAt) {
  const at = new Date(Number(startedAt) || Date.now())
  const pad = (value) => String(value).padStart(2, '0')
  return `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}`
    + `-${pad(at.getHours())}${pad(at.getMinutes())}`
}

/**
 * 探索开场那一段正文 (纯函数)
 *
 * 四件事写进同一段: 这一趟要做什么 (正文, 缺省"自由探索这台手机")、**预算那两行** (步数用完只提醒,
 * 到点那一轮会被取消)、**收尾要交什么** (2026-11-10: 那一句在任务卡里会被覆盖, 在这一段里永远不会),
 * 以及**上一份摘要的路径** —— 第 17 条 persona 要它先读那份, 而模型没有别的办法知道最新那份在哪
 * (宿主替它算, 不麻烦它再列一次目录)
 */
/**
 * 探索场的开工说明第一行 (2026-11-28, R6)
 *
 * 与 `presets/luwi-portal/lib/client.js` 的 `EXPLORE_START_MARK` **逐字相同**: 门户靠它把这一整段
 * 认出来不画 (那是给模型的启动说明, 不是主人说的话), 历史窗里仍查得到. 改一个字两边一起改,
 * `check-luwi-portal` 用 `expect` 对表
 */
const EXPLORE_START_MARK = '这行是探索场的开工说明, 不是主人发的'

function exploreStartLine(text, run, summaryPath) {
  const asked = String(text ?? '').trim() || '自由探索这台手机'
  // 摘要只给文件名 (2026-11-28, R6): 门户把这段画成"主人说的话"时, 沙盒绝对路径不该露在气泡里.
  // 这里不用 `basename` —— 判据会把这一段摘出去在受限作用域里真跑 (`check-explore.mjs`)
  const summary = String(summaryPath ?? '').trim()
  const summaryName = summary === '' ? '' : summary.split(/[\\/]/u).pop()
  return [
    EXPLORE_START_MARK,
    asked,
    '',
    `预算: ${Number(run?.minutes) || EXPLORE_MINUTES_DEFAULT} 分钟 / `
      + `${Number(run?.stepLimit) || EXPLORE_STEPS_DEFAULT} 步, 由宿主数`
      + ' —— 到步会收到一句插话 (只提醒, 不拒调用), 到点那一轮会被取消并收到"立刻收尾";',
    '收尾: nextTask + 至多 3 条 checks (没有就写明为什么)',
    `上一份摘要: ${summaryName === '' ? '还没有 (这是第一场)' : summaryName}`,
  ].join('\n')
}

/**
 * 那一场探索的账: 谁在跑、预算从什么时候起、用了几步
 *
 * **内存里这一份是活的那一份**, `$DSH_HOME/lw/explore.json` 是它的镜子 —— 宿主重启之后按那份文件
 * 重挂预算 (`deadline` 与 `steps` 都从文件回来), 于是"装一次包"不会把一场探索变成没人管的孤儿
 */
const exploreRun = {
  session: null,
  workspace: '',
  startedAt: 0,
  deadline: 0,
  minutes: 0,
  steps: 0,
  stepLimit: 0,
  reminded: false,
  over: false,
  // 跨应用记忆 (2.8.1 #36): 这一场要找什么 / 手里是哪个应用 / 按应用记的那本账
  intent: '',
  pkg: '',
  memory: {},
  // 判断层在球不在场时开的这一场, 收尾要顺带说出去的那句 (2026-11-21); 空 = 普通探索不说
  speakOnFinish: '',
}

/** status 里 `effects` 那一格留几条: 看的是"刚才连点的那十几下", 不是整场的审计 */
const EXPLORE_EFFECTS_KEPT = 20

/**
 * 这一场点过、核对过的那些一下 (落实表 #32)
 *
 * 账在点按那一层 (`tapEffectLog`, 只由 `lw_tap` 的核对写), 这里按场次挑出来: 别的会话点的那几下不
 * 属于这一场. `lw_explore op=status` 的 `effects` 与 `reason` 都读它
 */
function exploreEffectsFor(log, sessionId) {
  const wanted = String(sessionId ?? '')
  if (wanted === '') return []
  return (Array.isArray(log) ? log : [])
    .filter((one) => one?.session === wanted)
    .slice(-EXPLORE_EFFECTS_KEPT)
}

/**
 * 这一场该不该停一下 (纯函数): 尾巴上连着两条「什么都没变」就报 `giveup`
 *
 * 「什么都没变」= `effect=unchanged`, 或者恢复走到 `recover=giveup` (两样是同一件事的两条记法:
 * 前置的那些不按根本没有账). 判据收的是**连着两条** —— 尺子与点按那一层是同一个数
 * (`TAP_EFFECT_STREAK`), 漂开的样子是"status 说该停, 而 lw_tap 还在发"
 *
 * `effect=unknown` (树读不回来) 两件事都不算 (必修 3/4): 它不是"没变", 一条 unknown 就把这一串
 * 断开 —— 自绘屏上每一下都是 unknown, 把它当 unchanged 会让一场探索两下就被判停
 */
function exploreEffectReason(effects) {
  const list = Array.isArray(effects) ? effects : []
  let streak = 0
  for (let index = list.length - 1; index >= 0; index -= 1) {
    if (!exploreEffectNothingChanged(list[index])) break
    streak += 1
  }
  return streak >= TAP_EFFECT_STREAK ? 'giveup' : ''
}

/** 这一条账算不算「什么都没变」: unchanged 与 giveup 都算, unknown 与 changed 都不算 */
function exploreEffectNothingChanged(entry) {
  if (entry?.effect === 'unknown' || entry?.effect === 'changed') return false
  // `recover=reread` 恰恰是「再看一眼就看见变了」: 这一下按成了, 只是慢了一拍 (动画 / 转场 /
  // 回包晚于 300ms). 新账里 `tapEffectCheck` 已经把它记成 `effect=changed`, 这一句只兜旧账与手工
  // 造出来的形状 (`{effect:'unchanged', recover:'reread'}`) —— 两个来源都不许被算成「什么都没变」
  if (entry?.recover === 'reread') return false
  return entry?.effect === 'unchanged' || entry?.recover === 'giveup'
}

/**
 * 探索自己建过的那几块屏 (2.8.0 B2-a): `$DSH_HOME/lw/explore.json` 的 `screens`
 *
 * 一块一行 `{ displayId, sessionId, createdAt, released }`; 释放成功 / 用户已经不在了的再补
 * `releasedAt` / `missing` / `reason`。**只释放 sessionId 与这一场相同的那些** —— 屏是全宿主机共用的,
 * 别的会话正在用的那块不归探索关 (2026-10-28 的单槽规则只说明同一时刻一块, 不说明谁都能关)
 *
 * 这本账与 [exploreRun] 一样落进同一个文件, 宿主重启之后先回来, 再等收尾那条路按场次归还 —— 少了
 * 它, "重启之后把上一场留下的屏关掉"就只剩下猜
 */
const EXPLORE_SCREENS_KEPT = 40

/** 内存里这一份是活的那一份; `explore.json` 那份是镜子 */
let exploreScreens = []

/** 这次进程里是否已经从文件读过 (没读过时写盘保留文件里那一份, 不拿空数组盖掉) */
let exploreScreensLoaded = false

/**
 * 上一场交了几条检测项 (2026-11-10, 方案 B): `explore.json` 的 `lastFinish` 与 `checksStreak`
 *
 * 为什么要记这一笔: `checksWritten === 0` 时原来只 `return`, 盘上什么都没有 —— "偶尔没交"与
 * "她根本没在想"在读数上一模一样。记下来之后设置页那一行才答得出这件事
 *
 * `session` 也进 `lastFinish`: 同一场被交两次 (2026-10-17 真机上量到的那条形态) 不该让 streak 连着 +2
 */
let exploreLastFinish = null
let exploreChecksStreak = 0
let exploreChecksLoaded = false

/** 一块屏的一行账 (纯函数) */
function exploreScreenEntry(displayId, sessionId, at, boot = '') {
  return {
    displayId: Math.round(Number(displayId)),
    sessionId: String(sessionId ?? '').trim(),
    createdAt: Number(at) || Date.now(),
    released: false,
    // 这一行是在哪一次开机里写的: 重启过之后同一串 displayId 可能已经是另一场的新屏
    boot: String(boot ?? ''),
  }
}

/**
 * 这一行还可能是同一块屏吗 (纯函数)
 *
 * displayId 在**一次开机里**只增不减, 但 `explore.json` 跨重启还在: 开机之后号又从头来, 于是一条
 * 没释放的旧账可能与别的会话新开的屏撞号。两边的开机记号都在而且不同, 就当它已经随重启没了 ——
 * 宁可在账上记 missing, 也不去关一块不是这一场的屏 (11-1 不误关非探索屏)
 */
function exploreScreenSurvives(entry, boot) {
  if (typeof boot !== 'string' || boot === '') return true
  if (typeof entry?.boot !== 'string' || entry.boot === '') return true
  return entry.boot === boot
}

/**
 * 这一次开机是谁 (`/proc/sys/kernel/random/boot_id`)
 *
 * 读不到就是空串 (开发机 / 别的平台), 那时 [exploreScreenSurvives] 一律放行
 */
let exploreBoot = null

async function exploreBootId() {
  if (exploreBoot !== null) return exploreBoot
  exploreBoot = await readFile('/proc/sys/kernel/random/boot_id', 'utf8')
    .then((text) => String(text).trim())
    .catch(() => '')
  return exploreBoot
}

/** 记一块新屏: 同一个 displayId 只留最后一行, 多了从最旧的删 (纯函数) */
function exploreScreenRecord(screens, displayId, sessionId, at = Date.now(), boot = '') {
  const id = Number(displayId)
  if (!Number.isInteger(id) || id <= 0) return screens
  const session = String(sessionId ?? '').trim()
  if (session === '') return screens
  const next = (Array.isArray(screens) ? screens : []).filter((one) => one?.displayId !== id)
  next.push(exploreScreenEntry(id, session, at, boot))
  return next.slice(-EXPLORE_SCREENS_KEPT)
}

/** 这一场还欠着的屏 (纯函数): 只认 sessionId 相同且没释放过的行 */
function exploreScreensOfSession(screens, sessionId) {
  const wanted = String(sessionId ?? '').trim()
  if (wanted === '') return []
  return (Array.isArray(screens) ? screens : []).filter((one) =>
    one?.released !== true
    && one?.sessionId === wanted
    && Number.isInteger(one?.displayId)
    && one.displayId > 0)
}

/** 改一块屏那一行 (纯函数) */
function exploreScreenMarked(screens, displayId, patch) {
  return (Array.isArray(screens) ? screens : []).map((one) =>
    (one?.displayId === displayId ? { ...one, ...patch } : one))
}

/**
 * `explore.json` 里读回来的那本账 (纯函数)
 *
 * 只收 displayId 是正整数、sessionId 非空的行: 写歪的 / 手工改过的行不该让重启后的释放拿到一个假的 id
 */
function exploreScreensFromRecord(record) {
  const rows = Array.isArray(record?.screens) ? record.screens : []
  const out = []
  for (const row of rows) {
    const displayId = Number(row?.displayId)
    const sessionId = typeof row?.sessionId === 'string' ? row.sessionId.trim() : ''
    if (!Number.isInteger(displayId) || displayId <= 0 || sessionId === '') continue
    out.push({
      displayId,
      sessionId,
      createdAt: Number(row?.createdAt) || 0,
      released: row?.released === true,
      releasedAt: Number(row?.releasedAt) || 0,
      missing: row?.missing === true,
      reason: typeof row?.reason === 'string' ? row.reason : '',
      lastError: typeof row?.lastError === 'string' ? row.lastError : '',
      boot: typeof row?.boot === 'string' ? row.boot : '',
    })
  }
  return out.slice(-EXPLORE_SCREENS_KEPT)
}

/**
 * `explore.json` 里那一笔收尾账 (纯函数): 形状不对就当没有
 *
 * 设置页那一行读的是它, 所以坏值一律按"没有这一场"处理 —— 少一行读数, 不显示一个编出来的数
 */
function exploreFinishFromRecord(record) {
  const row = record?.lastFinish
  if (row === null || typeof row !== 'object' || Array.isArray(row)) return null
  return {
    at: Number(row?.at) || 0,
    ended: typeof row?.ended === 'string' ? row.ended : '',
    written: Math.max(0, Number(row?.written) || 0),
    total: Math.max(0, Number(row?.total) || 0),
    session: typeof row?.session === 'string' ? row.session : '',
  }
}

/**
 * 归还这一场自己建的屏 (2.8.0 B2-a 的释放路共用这一条)
 *
 * 四条路 (步数 / deadline / finish+stub / 重启) 只差一个 reason; 判据三件:
 * **只碰 sessionId 相同的**、**幂等** (已释放的行不再调桥)、**不抛** (失败留在账上等下一次, 摘要照写)。
 * 用户先关掉的屏只记 `missing: true`, 不当失败
 */
async function exploreReleaseOwnedScreens(reason, sessionId = exploreRun.session) {
  const outcome = {
    reason: String(reason ?? ''),
    session: String(sessionId ?? ''),
    released: [],
    missing: [],
    failed: [],
  }
  const boot = await exploreBootId()
  const targets = exploreScreensOfSession(exploreScreens, sessionId)
  for (const entry of targets) {
    if (!exploreScreenSurvives(entry, boot)) {
      // 设备重启过: 这一串号现在可能已经是别的会话新开的屏, 只记 missing, 绝不去关
      const why = 'the device rebooted after this screen was made, so its displayId may belong to'
        + ' another screen now - the ledger entry was closed without touching the device'
      outcome.missing.push({ displayId: entry.displayId, why })
      exploreScreens = exploreScreenMarked(exploreScreens, entry.displayId, {
        released: true, releasedAt: Date.now(), reason: 'reboot', missing: true, lastError: '',
      })
      continue
    }
    try {
      const answer = await call('release', { displayId: entry.displayId })
      const at = Date.now()
      if (answer?.released === true) {
        outcome.released.push(entry.displayId)
        // 屏没了, 那一格的归属跟着走 (第二轮 A): 显示号会被别的场次重用到, 留着就是记错包
        exploreMemoryDropDisplay(entry.displayId)
        exploreScreens = exploreScreenMarked(exploreScreens, entry.displayId, {
          released: true, releasedAt: at, reason: outcome.reason, missing: false, lastError: '',
        })
      } else {
        // 用户先关屏 / (旧应用) 建新屏时已被替换: 只记 missing, 不当失败
        outcome.missing.push({ displayId: entry.displayId, why: String(answer?.error ?? 'the screen was already gone') })
        exploreMemoryDropDisplay(entry.displayId)
        exploreScreens = exploreScreenMarked(exploreScreens, entry.displayId, {
          released: true, releasedAt: at, reason: outcome.reason, missing: true, lastError: '',
        })
      }
    } catch (error) {
      // 桥不通 / 应用没答: 留在账上 (released 仍是 false), 下一次收尾还能补
      const why = String(error?.message ?? error)
      outcome.failed.push({ displayId: entry.displayId, why })
      exploreScreens = exploreScreenMarked(exploreScreens, entry.displayId, { lastError: why })
    }
  }
  if (targets.length > 0) await exploreStateWrite()
  return outcome
}

/**
 * `lw_screen_create` 在探索场成功时把 displayId 记进这本账 (2.8.0 B2-a ②)
 *
 * 只认**这一场**的建屏: 别的会话建的屏不登记, 于是收尾时那块屏不会被当成"探索的"关掉。旧宿主/旧应用
 * 还会在答案里带 `replaced` (那时建新屏会把旧屏就地关掉) —— 记着这条兼容, 旧那一块如果也在这本账上
 * 就记 `replaced`; 2026-11-24 (2.8.1 #52) 起建屏不再关任何一块, 那个字段也就不再出现
 */
async function exploreNoteCreatedScreen(created, sessionId) {
  if (created?.created !== true) return false
  const exploreSession = exploreRun.session
  if (exploreSession === null || sessionId !== exploreSession) return false
  const displayId = Number(created?.displayId)
  if (!Number.isInteger(displayId) || displayId <= 0) return false
  const replaced = Number(created?.replaced)
  if (Number.isInteger(replaced) && replaced > 0 && replaced !== displayId) {
    exploreScreens = exploreScreenMarked(exploreScreens, replaced, {
      released: true, releasedAt: Date.now(), reason: 'replaced', missing: false, lastError: '',
    })
  }
  exploreScreens = exploreScreenRecord(exploreScreens, displayId, exploreSession, Date.now(), await exploreBootId())
  exploreScreensLoaded = true
  await exploreStateWrite()
  console.log(`luwi-channel: exploration ${shortSession(exploreSession)} now owns display ${displayId}`)
  return true
}

/** 探索那一场的工作区注册读数 (形状与 [ballWorkspaceState] 同, 判据见 [ensureChannelWorkspace]) */
const exploreWorkspaceState = { path: null, id: null, registered: null, why: null }

/**
 * 探索那条: 目录 `Luwi`, 读数记在 [exploreWorkspaceState] 上
 *
 * 主人 2026-10-18 拍板 (D10 改口径): 探索会话落在 `Luwi`, 与浮标那条各记各的账 (2026-11-20 起两条是同一个目录, 账还各记各的) —— 注册路
 * 共用 [ensureChannelWorkspace], 一条会话该带 `workspaceId` 的那件事与浮标那条完全相同
 */
async function ensureExploreWorkspace(ctx) {
  return ensureChannelWorkspace(ctx, EXPLORE_WORKSPACE_NAME, exploreWorkspaceState)
}

/* [adoptExploreWorkspace] 已删 (2026-11-13): 启动那一下改成与投递同一条 [ensureExploreWorkspace] ——
 * 主人要的是"直接默认使用这个工作区", 门户里不再有「选工作区」这一档, 所以"目录不在就什么都不做"
 * 这条路也就没有存在理由了 */

/** 这一档的读数 (给 `lw_explore op=status`, 也是"省电探针抛错"的唯一落点) */
const exploreState = {
  preset: null,
  presetWhy: null,
  started: 0,
  finished: 0,
  stubs: 0,
  refusals: 0,
  lastRefusal: null,
  powerSaveUnknown: false,
  lastError: null,
  /**
   * 最近一次落盘的那份摘要 (`{ session, path, chars, stub, at }`)
   *
   * 2026-10-17 真机上量到的形态: 到点那一下先取消再 followup, 而模型**在被取消那一轮里**已经把 finish
   * 交了 (摘要落盘), 紧跟的 followup 又交一次 —— 第二次那时 run 已经清掉, 回执是 "no exploration is
   * running", 于是她回主人一句"报告没能交上去" (其实落过盘了)。所以这里记一份, 同一场五分钟内再交
   * 就如实回"已经落过了" (桩摘要不算: 那种情况模型补一份真的正是我们要的)
   */
  lastSaved: null,
}

/**
 * `$DSH_HOME/lw/explore.json` 那个文件
 *
 * **合并式原子写**: 先读, 只改自己的键 (`run`), `.tmp` + rename, 未知键一律保留
 */
function exploreStatePath() {
  const home = process.env.DSH_HOME
  return home ? join(home, 'lw', EXPLORE_STATE_FILE) : null
}

function exploreSummaryDir() {
  const home = process.env.DSH_HOME
  return home ? join(home, 'lw', EXPLORE_SUMMARY_DIR) : null
}

/** 探索那张任务卡 (批次 8): `$DSH_HOME/lw/explore-card.md` —— 应用排期到点读它, 收尾时由这里改写 */
function exploreTaskPath() {
  const home = process.env.DSH_HOME
  return home ? join(home, 'lw', EXPLORE_TASK_FILE) : null
}

/**
 * 把下一场探索的任务写进那张卡 (收尾时调; 原子写)
 *
 * 与应用那侧 `ExploreTask` 同一个文件: 应用只读 (与主人手改), 这里只在收尾时覆盖。
 *
 * 写进去的是**模型交的正文 + 宿主固定尾注** ([EXPLORE_CARD_TAIL]): 正文先扣掉尾注那几行, 否则
 * 8000 字的预算一满, 应用 `ExploreTask.read` 的 `.take(MAX_CHARS)` 会从尾部把尾注切掉 —— 那样
 * "每次覆盖都带上"就成了半句话都留不下
 */
async function exploreTaskWrite(text) {
  const path = exploreTaskPath()
  if (path === null) return { path: '', chars: 0, error: 'this host has no DSH_HOME' }
  const budget = Math.max(0, EXPLORE_TASK_CHARS - EXPLORE_CARD_TAIL.length - 1)
  const body = `${String(text ?? '').trim().slice(0, budget)}${EXPLORE_CARD_TAIL}`
  const temporary = temporaryName(path)
  try {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(temporary, `${body}\n`)
    await rename(temporary, path)
    return { path, chars: body.length }
  } catch (error) {
    return { path, chars: 0, error: String(error?.message ?? error) }
  }
}

/** 那张卡现在什么样 (status 的读数用) */
async function exploreTaskInfo() {
  const path = exploreTaskPath()
  if (path === null) return { path: '', chars: 0 }
  try {
    const text = await readFile(path, 'utf8')
    return { path, chars: text.trim().length }
  } catch {
    return { path, chars: 0 }
  }
}

/** 那份状态文件读成对象: 读不到 / 不是对象都给空对象 (调用方一律按缺省读) */
async function exploreStateRead() {
  const path = exploreStatePath()
  if (path === null) return {}
  try {
    const text = await readFile(path, 'utf8')
    const parsed = JSON.parse(text)
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/**
 * 写状态文件那条链: **一次只写一份**
 *
 * 2026-10-17 真机上量到的: 数到第 10 步那一下会连着写两次 (每五步落一次盘 + 提醒落一次盘), 两处都用
 * 同一个 `.tmp` 路径 —— 先完成的那一次把临时文件 rename 走了, 后一次 rename 就 ENOENT
 * (`rename '…explore.json.tmp' -> '…explore.json': no such file or directory`), 那一份状态于是没落地。
 * 串成一条链之后, 后一次读到的是前一次写完的盘上内容, 两次都写得进去
 */
let exploreStateQueue = Promise.resolve()

function exploreStateWrite() {
  exploreStateQueue = exploreStateQueue.then(
    () => exploreStateWriteNow(),
    () => exploreStateWriteNow(),
  )
  return exploreStateQueue
}

/** 把内存里那一份写进文件: **未知键原样留着**, 只换 `v` / `updatedAt` / `run` / `screens` */
async function exploreStateWriteNow() {
  const path = exploreStatePath()
  if (path === null) return
  const base = await exploreStateRead()
  const payload = {
    ...base,
    v: 1,
    updatedAt: Date.now(),
    run: exploreRun.session === null ? null : { ...exploreRun },
    // 屏账 (2.8.0 B2-a): 还没从文件读过时保留文件里那一份, 不让一个空数组把上一次重启前留下的行盖掉
    screens: exploreScreensLoaded
      ? exploreScreens
      : (Array.isArray(base.screens) ? base.screens : []),
    // 收尾交了几条检测项 (2026-11-10, 方案 B): 与屏账同一条纪律 —— 没读过就不拿 null 盖掉文件里那份
    lastFinish: exploreChecksLoaded ? exploreLastFinish : (base.lastFinish ?? null),
    checksStreak: exploreChecksLoaded
      ? exploreChecksStreak
      : (Math.max(0, Number(base.checksStreak ?? 0) || 0)),
    // 设置页要看的那四项 (2.7.9 T5): 它们原来只在内存里, 也就是只在 `lw_explore op=status`
    // 里出现; 写进这份文件之后应用那一侧不用问模型也看得见 (F20)
    status: {
      preset: exploreState.preset,
      presetWhy: exploreState.presetWhy,
      lastError: exploreState.lastError,
      powerSaveUnknown: exploreState.powerSaveUnknown,
    },
  }
  const temporary = temporaryName(path)
  try {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(temporary, `${JSON.stringify(payload)}\n`)
    await rename(temporary, path)
  } catch (error) {
    console.warn(`luwi-channel: the explore state file was not written: ${error?.message ?? error}`)
  }
}

/**
 * 记一笔"这一场交了几条检测项" (2026-11-10, 方案 B)
 *
 * 两条规则: 交了 > 0 条 → streak 归零; 一条都没有 → streak + 1。**同一场重交不算新的一场**
 * (2026-10-17 真机上量到的那条形态: 到点先取消再 followup, 模型会再交一次), 判据是 `session`
 *
 * 写盘走的是那条串行链 (`exploreStateWrite`), 于是它不会与摘要那一次写撞同一个临时名
 */
async function exploreRecordChecks(sessionId, ended, outcome) {
  const written = Math.max(0, Number(outcome?.written ?? 0) || 0)
  const total = Math.max(0, Number(outcome?.total ?? 0) || 0)
  const session = String(sessionId ?? '')
  const sameRun = session !== '' && String(exploreLastFinish?.session ?? '') === session
  exploreLastFinish = { at: Date.now(), ended: String(ended ?? ''), written, total, session }
  exploreChecksStreak = written > 0 ? 0 : (sameRun ? exploreChecksStreak : exploreChecksStreak + 1)
  exploreChecksLoaded = true
  await exploreStateWrite()
  if (written === 0) {
    console.log(
      `luwi-channel: this exploration handed in no check (${exploreChecksStreak} run(s) in a row)`,
    )
  }
  return outcome
}

/**
 * 宿主起来时把那一场接回来 (`run` 还在且没 over): 只按文件重挂预算, 不做别的
 *
 * **屏账先回来** (2.8.0 B2-a): 没有 `run` 也要回 —— 上一场留下的屏还要能在下一次收尾时按场次关掉
 */
async function exploreStateRestore() {
  const record = await exploreStateRead()
  exploreScreens = exploreScreensFromRecord(record)
  exploreScreensLoaded = true
  // 收尾账也回来 (2026-11-10): 不回来就只记得这一次进程里的那几场, 重启后 streak 从零开始
  exploreLastFinish = exploreFinishFromRecord(record)
  exploreChecksStreak = Math.max(0, Number(record?.checksStreak ?? 0) || 0)
  exploreChecksLoaded = true
  const run = record?.run
  if (run === null || typeof run !== 'object') return false
  if (typeof run.session !== 'string' || run.session === '') return false
  if (run.over === true) return false
  exploreRun.session = run.session
  exploreRun.workspace = typeof run.workspace === 'string' ? run.workspace : ''
  exploreRun.startedAt = Number(run.startedAt) || 0
  exploreRun.deadline = Number(run.deadline) || 0
  exploreRun.minutes = Number(run.minutes) || EXPLORE_MINUTES_DEFAULT
  exploreRun.steps = Number(run.steps) || 0
  exploreRun.stepLimit = Number(run.stepLimit) || EXPLORE_STEPS_DEFAULT
  exploreRun.reminded = run.reminded === true
  exploreRun.over = false
  // 跨应用记忆也回来: 重启之后手里那个应用与那本账都还在 (EXPLORE_MEMORY_MAX=0 时一笔都不记)
  exploreRun.intent = exploreMemoryIntent(run.intent)
  // 敏感包 (第二轮 C): 盘上那一格是上一版写的敏感应用时置空 —— 读侧同一条纪律
  const restoredPkg = typeof run.pkg === 'string' ? run.pkg.trim() : ''
  exploreRun.pkg = exploreMemorySensitive(restoredPkg) || exploreMemoryShell(restoredPkg) ? '' : restoredPkg
  const keptMemory = exploreMemoryLimit() === 0 ? {} : exploreMemoryOpen(run.memory)
  const diskMemory = run.memory !== null && typeof run.memory === 'object' && !Array.isArray(run.memory)
    ? run.memory
    : {}
  // 丢过东西就把盘上那份也重写一次 (第三轮 C 的残留): 只滤内存的话, 上一版那行明文 (数字与包名)
  // 要等到下一次写盘才被盖掉 —— 中途任何一次崩溃 / 强杀都把那 40 字留在盘上
  const dropped = exploreRun.pkg !== restoredPkg
    || (exploreMemoryLimit() !== 0 && Object.keys(diskMemory).length !== Object.keys(keptMemory).length)
  exploreRun.memory = keptMemory
  if (dropped) void exploreStateWrite()
  exploreRun.speakOnFinish = typeof run.speakOnFinish === 'string' ? run.speakOnFinish : ''
  return true
}

/** 把那一场清干净 (收尾 / 桩摘要 / 开会话失败都用它) */
function exploreReset() {
  exploreRun.session = null
  exploreRun.workspace = ''
  exploreRun.startedAt = 0
  exploreRun.deadline = 0
  exploreRun.minutes = 0
  exploreRun.steps = 0
  exploreRun.stepLimit = 0
  exploreRun.reminded = false
  exploreRun.over = false
  exploreRun.intent = ''
  exploreRun.pkg = ''
  exploreRun.memory = {}
  // 手里那张"哪块屏是哪个应用"的表跟着这一场走 (第二轮 A)
  exploreMemoryForgetDisplays()
  exploreRun.speakOnFinish = ''
}

/** 最新那一份摘要的路径 (没有就是空串) —— pc=start 那一段要把它交给模型 (persona 第 17 条) */
async function exploreLatestSummary() {
  const directory = exploreSummaryDir()
  if (directory === null) return ''
  const names = (await readdir(directory).catch(() => [])).filter((one) => one.endsWith('.md')).sort()
  return names.length === 0 ? '' : join(directory, names[names.length - 1])
}

/** 只留最近 `keep` 份: 目录按文件名排序 (那就是时间序), 多出来的从最旧的删起 */
async function explorePrune(directory, extension, keep) {
  const names = (await readdir(directory).catch(() => [])).filter((one) => one.endsWith(extension)).sort()
  const extra = names.length - keep
  if (extra <= 0) return 0
  for (const name of names.slice(0, extra)) {
    await rm(join(directory, name), { force: true }).catch(() => {})
  }
  return extra
}

/**
 * 省电探针: 桥上有 `wakeword op=status` 带 powerSave (见 §2 第 7 条)
 *
 * **现在只当读数** (2026-10-26): `startExplore` 读完不拒, `lw_explore op=status` 与设置页拿它说话;
 * 探针抛错不算省电 (回 `known: false`, 只让调用方记一笔 `powerSaveUnknown`)
 */
async function explorePowerSave() {
  try {
    const status = await call('wakeword', { op: 'status' })
    return { known: true, powerSave: status?.powerSave === true, why: null }
  } catch (error) {
    return { known: false, powerSave: null, why: String(error?.message ?? error) }
  }
}

/**
 * 往那一场说一句 (开场正文 / 到步提醒 / 到点收尾都用它)
 *
 * 形状与 [deliverToBall] 相同: `withoutInitiator` -> `resolveAgent` -> (取消) -> `steer` / `followup`
 * -> `flush`。**到点那一下先取消再 followup** —— 与 [runVoiceInterrupt] 同一条语义
 * (`cancel({kind:'user'}, {keepInbox:true})`), 但那个函数一个字节都不动 (它被 check-voice-inbox 钉着)
 */
async function exploreSay(ctx, text, options = {}) {
  const controller = ctx?.get?.('sessionController')
  if (!controller) throw new Error('this profile has no session controller, so the explore session cannot be reached')
  const sessionId = exploreRun.session
  if (!sessionId) throw new Error('no exploration is running')
  return ctx.agents.withoutInitiator(async () => {
    const resolved = await controller.resolveAgent(sessionId)
    if ('error' in resolved) throw resolved.error
    const { agent } = resolved
    const message = await createVoiceMessage(text)
    const running = agent.status === 'running'
    if (options.cancel === true) {
      agent.cancel({ kind: 'user' }, { keepInbox: true })
      agent.followup(message)
    } else if (running && options.steer === true) {
      agent.steer(message)
    } else {
      agent.followup(message)
    }
    const flushed = await ctx.sessions.flush(agent.session)
    return { sessionId, running, flushed }
  })
}

/**
 * 这一趟走了一步: 归档进 [exploreRun] 的 memory (只认这一场)
 *
 * 从工具的执行里调 (同步, 不抛): 不是这一场 / 已经 over / `EXPLORE_MEMORY_MAX=0` 都只是一个 return。
 * `delivered` 是"这一下真的按到了" (第二轮 E) —— 只有它才让 `unknown` 进第三档 `pressed`。
 * 切走与切回来那两下才落盘 —— 步数由 [exploreStepGuard] 每五步写一次, 这本账不必每步都写
 */
function exploreMemoryNote(exec, pkg, effect, text, delivered = false) {
  if (exploreRun.session === null || exploreRun.over === true) return false
  if (sessionIdOf(exec) !== exploreRun.session) return false
  const limit = exploreMemoryLimit()
  if (limit === 0) return false
  const wanted = String(pkg ?? '').trim() || exploreRun.pkg
  if (wanted === '') return false
  // 敏感应用连"路过"都不记 (2.8.1 #36 审查 M4): 记下包里那个名字也是一条隐私
  if (exploreMemorySensitive(wanted)) return false
  const before = exploreMemoryCounts(exploreRun.memory)
  exploreRun.memory = exploreMemoryStep(exploreRun.memory, {
    pkg: wanted,
    intent: exploreRun.intent,
    effect,
    text,
    delivered: delivered === true,
    at: Date.now(),
  }, limit)
  exploreRun.pkg = wanted
  const after = exploreMemoryCounts(exploreRun.memory)
  if (after.packages !== before.packages || after.resumed !== before.resumed
    || after.interrupted !== before.interrupted) void exploreStateWrite()
  // 切回来那一下: 把这一趟要找什么交回去, 它下一步先看到的就是这一行
  if (after.resumed > before.resumed) {
    void exploreMemorySay(hostCtx, exploreMemoryFor(exploreRun.memory, wanted, exploreRun.intent))
  }
  return true
}

/**
 * 回到原应用那一句: 下一步提示的第一行就是这一趟要找什么
 *
 * 从同步的工具执行里 `void` 出去, 所以失败只记读数 (与到步那一句同一个纪律)
 */
async function exploreMemorySay(ctx, view) {
  if (ctx === null || ctx === undefined) return
  const lines = exploreMemoryHint(view)
  if (lines.length === 0) return
  try {
    await exploreSay(ctx, lines.join('\n'), { steer: true })
    console.log(`luwi-channel: exploration ${shortSession(exploreRun.session)} came back to ${view.pkg}`)
  } catch (error) {
    exploreState.lastError = `the memory hint was not sent: ${error?.message ?? error}`
    console.warn(`luwi-channel: ${exploreState.lastError}`)
  }
}

/**
 * 归还探索自己建的屏 (2.8.0 B2-b 的 ④⑤⑥ 三条触发点共用 [exploreReleaseOwnedScreens])
 *
 * ⑦ 宿主重启那条在 B2-a 的 apply 恢复段里: 没有能接回来的 run 时当场归还遗留屏, **还活着的 run
 * 不动它** —— 恢复之后它走到步数 / deadline / finish 时按同一本账归还 (B2-a 把账落进了 explore.json,
 * 所以重启不会把"哪块屏是这一场的"丢掉)
 *
 * 这一层只多做两件事: **不抛** (它从同步的步数闸 / 到点那一拍 / 收尾的 `finally` 里调, 抛出来
 * 没人接, 在 `finally` 里还会把摘要的答案盖掉) 与**留一行读数** (三条路各调一次, 没有这行就只能
 * 从日志里猜屏到底关没关)。B2-a 那本账没跟着这次提交进来时**不拿"哪块屏是探索的"去猜** ——
 * 猜错就是关掉别人的屏
 */
async function exploreReleaseScreens(reason, sessionId = exploreRun.session) {
  if (typeof exploreReleaseOwnedScreens !== 'function') {
    console.warn(`luwi-channel: no explore screen ledger in this build, so the ${reason} path released nothing`)
    return null
  }
  let outcome = null
  try {
    outcome = await exploreReleaseOwnedScreens(reason, sessionId)
  } catch (error) {
    console.warn(`luwi-channel: the ${reason} screen release threw: ${error?.message ?? error}`)
    return null
  }
  const gone = outcome.released.length + outcome.missing.length
  if (gone > 0 || outcome.failed.length > 0) {
    console.log(
      `luwi-channel: exploration screens after ${reason}: ${outcome.released.length} released,`
        + ` ${outcome.missing.length} already gone, ${outcome.failed.length} failed`
        + ` (session ${shortSession(sessionId)})`,
    )
  }
  return outcome
}

/**
 * 那一句里"屏"的那一半: 宿主关掉了就说关掉了, 没关成就如实说 —— 屏是探索开的, 收拾它是宿主的事,
 * 不该再让模型先调一次 `lw_screen_release`
 */
function exploreScreenNote(outcome) {
  if (outcome === null) return ''
  if (outcome.failed.length > 0) return `探索用的虚拟屏有 ${outcome.failed.length} 块没关成 (不用再调 lw_screen_release); `
  if (outcome.released.length > 0) return '宿主已经关闭虚拟屏 (不用再调 lw_screen_release); '
  if (outcome.missing.length > 0) return '探索用的虚拟屏已经不在了 (不用再调 lw_screen_release); '
  return ''
}

/**
 * 到步那一句: **只提醒, 不拒** (D9 那一档: 主机不拦工具调用)
 *
 * 只在第 stepLimit 步发一次 (`exploreRun.reminded` 是那道闸); 失败只记读数 —— 这个函数是从同步的
 * guard 里 `void` 出去的, 抛出来没人接
 */
async function exploreStepNote(ctx, outcome = null) {
  if (ctx === null) return
  const text = `预算用完了 (${exploreRun.steps} 步), ${exploreScreenNote(outcome)}该收尾了: 立刻 lw_explore `
    + '{op:"finish", summary:"..."}, 不要再开新的事'
  try {
    const sent = await exploreSay(ctx, text, { steer: true })
    console.log(`luwi-channel: exploration ${sent.sessionId} used up its budget - told it to finish`)
  } catch (error) {
    exploreState.lastError = `the step note was not sent: ${error?.message ?? error}`
    console.warn(`luwi-channel: ${exploreState.lastError}`)
  }
}

/**
 * 到步那一条的次序 (2.8.0 B2-b ④): **先归还屏, 再提醒**
 *
 * 步数闸是同步的, 所以这一条从 `void` 里跑: 等归还完才发那句提醒, 模型读到提醒时屏已经没了 ——
 * 这正是"不依赖模型调用 lw_screen_release"那一句
 */
async function exploreStepLimit(ctx) {
  const outcome = await exploreReleaseScreens('steps')
  await exploreStepNote(ctx, outcome)
}

/**
 * 数步那一件事 (第二个 `ctx.tools.guard`, 与 [cameraAndModeGate] 并列)
 *
 * **只数不拒**: 同步、最便宜的那条判据排最前, 三个 return 都是 `undefined`。子代理的会话 id 不同,
 * 它的工具调用天然不计数 —— 这是 D9 同一口径下的**已知边界** (persona 写"不派", 宿主不拦)
 */
function exploreStepGuard(exec) {
  if (exploreRun.session === null) return undefined
  if (sessionIdOf(exec) !== exploreRun.session) return undefined
  if (exploreRun.over === true) return undefined
  exploreRun.steps += 1
  // 每五步落一次盘 (宿主重启之后步数不从零开始), 不是每一步都写文件
  if (exploreRun.steps % 5 === 0) void exploreStateWrite()
  if (exploreRun.steps === exploreRun.stepLimit && !exploreRun.reminded) {
    exploreRun.reminded = true
    void exploreStateWrite()
    void exploreStepLimit(hostCtx)
  }
  return undefined
}

/** 到点那一拍: 看到 deadline 且没 over 就取消那一轮, 再投一句"立刻收尾" */
async function exploreTick(ctx) {
  if (exploreRun.session === null || exploreRun.over === true) return
  if (exploreBudget(exploreRun).due !== 'time') return
  const sessionId = exploreRun.session
  const minutes = exploreRun.minutes
  exploreRun.over = true
  // ⑤ 先归还屏, 再取消那一轮: 与步数那条同一个次序, 到点那句"投收尾"是在屏已经关掉之后才发。
  // 归还那一步自己会落盘 (账与 over 一起写); 没屏可还时由下面这一句把 over 落下来
  const outcome = await exploreReleaseScreens('deadline', sessionId)
  await exploreStateWrite()
  console.log(`luwi-channel: exploration ${sessionId} hit its deadline (${minutes} min) - the turn was cancelled`)
  try {
    const note = `到点了 (${minutes} 分钟), ${exploreScreenNote(outcome)}`
      + '立刻 lw_explore op=finish 收尾'
    await exploreSay(ctx, note, { cancel: true })
  } catch (error) {
    exploreState.lastError = `the deadline notice was not sent: ${error?.message ?? error}`
    console.warn(`luwi-channel: ${exploreState.lastError}`)
  }
}

/**
 * 写一份摘要, 然后清 run
 *
 * 只由宿主做: persona 第 16 条明说不要用别的工具写 (那会撞红线 2), 所以这里也是唯一
 * 落 `$DSH_HOME/lw/explore/` 的地方 (候选卡 2026-10-18 下线, 值得留下的由它自己用记忆插件写)
 */
async function exploreWriteSummary({ summary, ended = 'finish', stub = false }) {
  const directory = exploreSummaryDir()
  if (directory === null) return { error: 'this host has no DSH_HOME, so the summary has nowhere to go' }
  const at = new Date().toISOString()
  const text = String(summary ?? '')
  const truncated = text.length > EXPLORE_SUMMARY_CHARS
  const body = truncated ? text.slice(0, EXPLORE_SUMMARY_CHARS) : text
  const front = [
    '---',
    `at: ${at}`,
    `session: ${exploreRun.session ?? ''}`,
    `workspace: ${exploreRun.workspace}`,
    `minutes: ${exploreRun.minutes}`,
    `steps: ${exploreRun.stepLimit}`,
    `usedSteps: ${exploreRun.steps}`,
    `ended: ${ended}`,
    ...(truncated ? ['truncated: true'] : []),
    ...(stub ? ['stub: true'] : []),
    '---',
    '',
  ]
  const name = exploreSummaryName(exploreRun.startedAt)
  const file = join(directory, `${name}.md`)
  try {
    await mkdir(directory, { recursive: true })
    await writeFile(file, `${front.join('\n')}${body}\n`)
  } catch (error) {
    return { error: `the summary could not be written: ${error?.message ?? error}` }
  }
  await explorePrune(directory, '.md', EXPLORE_SUMMARIES_KEPT)
  // 记一份"刚落到哪" (见 [exploreState] 的 lastSaved): 同一场再交一次时如实回"已经落过了"
  exploreState.lastSaved = {
    session: exploreRun.session,
    path: file,
    chars: body.length,
    stub,
    at: Date.now(),
  }
  exploreReset()
  await exploreStateWrite()
  return { path: file, chars: body.length, truncated }
}

/** 兜底: 到点了, 那一轮结束了而模型没交摘要 —— 写一份桩 */
async function exploreStub() {
  if (exploreRun.session === null) return
  const sessionId = exploreRun.session
  try {
    await exploreStubSummary(sessionId)
  } finally {
    // ⑥ 桩摘要也走 finally: 摘要写失败 / 到点取消之后那一轮没起来, 屏都不能跟着留下
    await exploreReleaseScreens('stub', sessionId)
  }
}

/** 桩摘要本身: 与 finish 那条同一个写法, 只由 [exploreStub] 调 */
async function exploreStubSummary(sessionId) {
  exploreState.stubs += 1
  console.log(`luwi-channel: exploration ${sessionId} ended without a summary - a stub was written instead`)
  const saved = await exploreWriteSummary({
    summary: '(这一场没有留下摘要: 到点/到步时没有调 lw_explore op=finish)',
    ended: 'deadline',
    stub: true,
  })
  if (saved.error) {
    exploreState.lastError = saved.error
    warn(hostCtx, saved.error)
  }
}

/**
 * 开一场探索 (op=start 与收件箱那条 `source:"explore"` 都走它)
 *
 * 判据顺序: 已经有活着的 -> 建工作区 -> 定预设 -> 建会话 -> 投开场正文 -> 落 run。
 *
 * **省电不再是一道闸** (2026-10-26 主人: "探索功能当前被省电模式阻止启动，看能不能忽略省电"): 探针
 * 仍然要读 (它是 `lw_explore op=status` 与设置页的读数), 但读到省电也不拒 —— 探索是按主人自己定的时刻
 * 干活, 省电那两档开关管的是麦克风那一笔账。读不到只记 `powerSaveUnknown`
 *
 * **不传 workspaceId 与 cwd 两个** (二选一, 与 [openBallConversation] 同形)
 */
async function startExplore(ctx, options = {}) {
  const via = typeof options?.via === 'string' && options.via !== '' ? options.via : 'tool'
  if (exploreRun.session !== null && exploreRun.over !== true) {
    exploreState.refusals += 1
    exploreState.lastRefusal = { at: Date.now(), why: 'running', session: exploreRun.session }
    return {
      started: false,
      refused: 'running',
      session: exploreRun.session,
      reason: `another exploration is still running (${exploreRun.session})`,
    }
  }
  // 上一场到点了而摘要还没交: 先按桩收掉, 再开这一场 (一场只允许一场)
  if (exploreRun.session !== null && exploreRun.over === true) await exploreStub()
  // 省电只当读数: 读到什么都不拒, 只把"探针抛错过"记下来
  const power = await explorePowerSave()
  if (!power.known) exploreState.powerSaveUnknown = true
  const startedAt = Date.now()
  const today = routerDayKey(startedAt)
  const runBook = await runStateLoad()
  const runPlan = planNextRun(runBook, { day: today, session: exploreRun.session, act: 'explore' })
  const legacyRun = await runLegacyMode()
  const controller = ctx?.get?.('sessionController')
  if (!controller) throw new Error('this profile has no session controller, so an exploration has nowhere to go')
  const workspace = await ensureExploreWorkspace(ctx)
  const preset = await chooseExplorePreset(ctx)
  exploreState.preset = preset.id ?? null
  exploreState.presetWhy = preset.why
  const minutes = exploreClamp(options?.minutes, EXPLORE_MINUTES_RANGE, EXPLORE_MINUTES_DEFAULT)
  const stepLimit = exploreClamp(options?.steps, EXPLORE_STEPS_RANGE, EXPLORE_STEPS_DEFAULT)
  const summaryPath = await exploreLatestSummary()
  const request = {
    ...ballCreatePlace(workspace),
    ...(preset.id === undefined ? {} : { agentPreset: preset.id }),
  }
  let created = null
  if (legacyRun || runPlan.start) {
    try {
      created = await controller.create(request)
    } catch (error) {
      if (preset.id === undefined || preset.id === 'standard') throw error
      created = await controller.create({ ...ballCreatePlace(workspace), agentPreset: 'standard' })
      exploreState.preset = 'standard'
      exploreState.presetWhy = `${preset.why}; the create failed (${describePresetFailure(error)}),`
        + ' so standard was used instead'
    }
  }
  const sessionId = created === null ? String(runPlan.run.session) : String(created.sessionId)
  exploreRun.session = sessionId
  exploreRun.workspace = workspace?.path ?? ''
  exploreRun.startedAt = startedAt
  exploreRun.minutes = minutes
  exploreRun.deadline = startedAt + minutes * 60 * 1000
  exploreRun.steps = 0
  exploreRun.stepLimit = stepLimit
  exploreRun.reminded = false
  exploreRun.over = false
  // 跨应用记忆 (2.8.1 #36): 这一场要找什么先定下来, 每个应用那一份都由它垫底
  exploreRun.intent = exploreMemoryIntent(options?.text) || '自由探索这台手机'
  exploreRun.pkg = ''
  exploreRun.memory = {}
  // 换一场就是换一张"哪块屏是哪个应用"的表 (第二轮 A): 上一场认下的屏号不带到这一场
  exploreMemoryForgetDisplays()
  // 判断层在球不在场时开的这一场: 收尾顺带说出去的那句, 跟着 run 一起落盘 (重启也接得回来)
  exploreRun.speakOnFinish = typeof options?.speakOnFinish === 'string'
    ? options.speakOnFinish.trim()
    : ''
  await exploreStateWrite()
  const openLine = exploreStartLine(options?.text, exploreRun, summaryPath)
  await runStateSave(appendRecent({ ...runPlan.run, day: today, session: sessionId, mode: MODE_WORK }, openLine))
  try {
    await exploreSay(ctx, openLine)
  } catch (error) {
    exploreState.lastError = `the first line was not delivered: ${error?.message ?? error}`
    exploreReset()
    await exploreStateWrite()
    throw error
  }
  exploreState.started += 1
  console.log(
    `luwi-channel: exploration ${sessionId} started in ${exploreRun.workspace}`
      + ` (${minutes} min / ${stepLimit} steps, via ${via}, preset ${exploreState.preset ?? 'the registry default'})`,
  )
  return {
    started: true,
    session: sessionId,
    workspace: exploreRun.workspace,
    minutes,
    stepLimit,
    deadline: exploreRun.deadline,
    via,
    preset: exploreState.preset,
    presetWhy: exploreState.presetWhy,
    summary: summaryPath,
  }
}

/**
 * 这一档用哪个预设: **解析不了就退 `standard` 并把原因记进读数** (照 [chooseVoicePreset] 的 why 形状)
 *
 * 与语音那一条不同的是它**不再往下试别的候选**: 探索的 persona 与工具面是绑在一起的 (那三条红线
 * 只在 explore 那一份里), 换到别的预设上去跑就不是"探索"了 —— 宁可退 standard 并如实说
 */
async function chooseExplorePreset(ctx) {
  const presets = ctx?.get?.('agentPresets')
  if (!presets || typeof presets.resolve !== 'function') {
    return { id: undefined, why: 'this profile has no preset registry, so the create picks for itself' }
  }
  try {
    const resolved = await presets.resolve(EXPLORE_PRESET)
    return { id: resolved.id, why: `the agent preset (${resolved.id}), work mode` }
  } catch (error) {
    return { id: 'standard', why: `${describePresetFailure(error)}; fell back to standard` }
  }
}

/** 判断层最多同时盯几件事 (再多就成了一张待办清单, 不是"活人") */
const ROUTER_CHECKS_MAX = 12

/** 一条检测项那句话的上限: 它还要当"说出口的那半句"用 */
const ROUTER_CHECK_CHARS = 60

/**
 * 由 `what` 出一个稳定的短 id
 *
 * 同一句话再交一次**覆盖那一条**而不是越堆越多 —— 探索连着几天看出同一件事是常态
 */
function routerCheckId(what) {
  let hash = 0
  for (const character of String(what)) {
    hash = (hash * 31 + character.codePointAt(0)) >>> 0
  }
  return `c${hash.toString(16)}`
}

/** `event` 那一支的上下限 (与 persona / 工具说明写的是同一套数) */
const ROUTER_EVENT_BEFORE_MIN = 1
const ROUTER_EVENT_BEFORE_MAX = 1440
const ROUTER_EVENT_TITLE_CHARS = 20
const ROUTER_EVENT_CALENDARS_MAX = 5

/**
 * 一条检测项 -> 写进 `router.json` 的那一行 (纯函数); 参数坏的整条丢掉, 回 null
 *
 * **坏参数不写一半** (沿用 2026-11-07 那条规矩): 判断层里一条算不出来的检查项等于每拍白算一次。
 * `event` 那三种参数 (beforeMinutes / titleContains / calendarIds) 的边界与 `lw_explore` 的说明、
 * explore 那份 persona 逐字对齐 —— 三处漂开就会出现"她交了、宿主拒了、设置页看不见"
 */
function exploreCheckRow(one) {
  const what = String(one?.what ?? '').trim().slice(0, ROUTER_CHECK_CHARS)
  if (!what) return null
  const when = one?.when && typeof one.when === 'object' ? one.when : {}
  const kind = String(when.kind ?? '').trim()
  if (kind !== 'usage' && kind !== 'time' && kind !== 'event') return null
  const row = { what, when: { kind } }
  if (kind === 'usage') {
    const minutes = Number(when.minutes ?? 0)
    if (!Number.isFinite(minutes) || minutes <= 0) return null
    row.when.minutes = Math.min(1440, Math.round(minutes))
    const pkg = String(when.package ?? '').trim()
    if (pkg) row.when.package = pkg
  }
  if (kind === 'event') {
    // `afterMinutes` 是下一轮的扩展位 (方案 §10 第 3 条): 这一批见到就整条丢掉, 不猜"两个都算还是算一个"
    if (when.afterMinutes !== undefined && when.afterMinutes !== null) return null
    const before = when.beforeMinutes === undefined || when.beforeMinutes === null
      ? ROUTER_EVENT_BEFORE_DEFAULT
      : Number(when.beforeMinutes)
    if (!Number.isInteger(before) || before < ROUTER_EVENT_BEFORE_MIN || before > ROUTER_EVENT_BEFORE_MAX) {
      return null
    }
    row.when.beforeMinutes = before
    const title = String(when.titleContains ?? '').trim()
    if (title !== '') {
      if (Array.from(title).length > ROUTER_EVENT_TITLE_CHARS) return null
      row.when.titleContains = title
    }
    const ids = Array.isArray(when.calendarIds) ? when.calendarIds : []
    const kept = ids.map((id) => String(id ?? '').trim()).filter((id) => /^-?\d+$/.test(id))
    // 写歪的整条丢: 半份日历名单会让"这本日历上的事"悄悄变成"所有日历"
    if (kept.length !== ids.length) return null
    if (kept.length > ROUTER_EVENT_CALENDARS_MAX) return null
    if (kept.length > 0) row.when.calendarIds = kept
  }
  const at = String(one?.at ?? '').trim()
  if (at) {
    const [hour, minute] = at.split(':')
    const h = Number(hour)
    const m = Number(minute)
    if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 24 || m < 0 || m > 59) return null
    row.at = at
  }
  if (kind === 'time' && !row.at) return null
  return row
}

/**
 * 探索交来的检测项写进 `router.json` (2026-11-07 晚, 主人: "检测的内容应由探索时加上")
 *
 * 判法三种 (`usage` / `time` / `event`, 2026-11-10 起), 参数坏的那一条交给 [exploreCheckRow] 丢掉。
 * 写的时候保留那份文件里别的键 (判断层的账与应用那一侧写的东西)
 */
async function exploreChecksWrite(list) {
  const path = routerStatePath()
  if (!path) return { written: 0, total: 0, error: 'this profile has no DSH_HOME' }
  const clean = []
  for (const one of Array.isArray(list) ? list : []) {
    const row = exploreCheckRow(one)
    if (row !== null) clean.push(row)
  }
  const state = (await readRouterJson(path)) ?? {}
  const existing = Array.isArray(state?.checks) ? state.checks : []
  // 一条都没交 / 全被丢时也要如实报"现在盯着几件": 回 0 会让收尾那句回执说"盯着 0 件"
  if (clean.length === 0) return { written: 0, total: existing.length }
  const day = routerDayKey(Date.now())
  const merged = [...existing]
  for (const one of clean) {
    const id = routerCheckId(one.what)
    const row = { id, ...one, enabled: true, from: day }
    const at = merged.findIndex((other) => String(other?.id ?? '') === id)
    if (at >= 0) {
      // 主人关掉的那一条不会被一次探索重新打开: 他关过一次就是他不想看
      merged[at] = { ...merged[at], ...row, enabled: merged[at]?.enabled !== false }
    } else {
      merged.push(row)
    }
  }
  const kept = merged.slice(-ROUTER_CHECKS_MAX)
  await writeRouterJson(path, { ...state, v: 1, checks: kept })
  return { written: clean.length, total: kept.length }
}

/**
 * 探索交来的两把尺子写进 `router.json.rules` (2026-11-10)
 *
 * 与 [exploreChecksWrite] 同一条路: 读整份 `router.json` 再写回, 保留 checks / last 那些键。没交 /
 * 交的全是坏值时回 `null` (调用方据此不回这一项, 而不是回一个空对象)
 */
async function exploreRulesWrite(rules) {
  if (!rules || typeof rules !== 'object') return null
  const written = await writeRouterRules(rules)
  if (written.error) {
    console.warn(`luwi-channel: the judgement scales were not written: ${written.error}`)
    return null
  }
  console.log(`luwi-channel: the judgement scales now say ${JSON.stringify(written.rules)}`)
  return written.rules
}

/** 收尾: 交摘要 (唯一的出口) */
async function finishExplore(_ctx, args = {}, sessionId = '') {
  // 下一场那张卡 (批次 8): 收尾时模型交一段话, 宿主覆盖 `lw/explore-card.md`。**先算出来**,
  // 因为"已经落过了"那条分支也允许补交一次 nextTask (第二次 finish 常常是子代理发的)
  const askedNext = typeof args?.nextTask === 'string'
    ? args.nextTask.trim().slice(0, EXPLORE_TASK_CHARS)
    : ''
  // 这一趟看出来的"接下来该盯什么" (2026-11-07 晚, 主人: "检测的内容应由探索时加上"): 与 nextTask
  // 同一个位置写, 一次最多三条, 写进 `router.json` 的 `checks`
  const askedChecks = Array.isArray(args?.checks) ? args.checks : []
  if (exploreRun.session === null) {
    // **同一场刚交过就如实说"已经落过了"** (2026-10-17 真机上量到的形态, 见 [exploreState] 的
    // lastSaved): 桩摘要不算, 那种情况模型补一份真的正是我们要的
    const saved = exploreState.lastSaved
    if (saved !== null) {
      // 一行读数 (console 走应用抓的 stdout, 也就是 logcat): 这条路上两个 id 常常不是同一个
      // (2026-10-17 真机上第二次 finish 是子代理那一场发的), 所以判据不绑调用方
      console.log(
        `luwi-channel: a finish came with no run - session ${String(sessionId)},`
          + ` last saved for ${String(saved.session)}`
          + ` (${Date.now() - Number(saved.at ?? 0)}ms ago, stub ${String(saved.stub)})`,
      )
    }
    // **判据不绑调用方那一场**: 一场探索同时只许一场, 所以"刚有一份真的落了盘"这件事本身就是答案;
    // 而把 sessionId 也算进去会把子代理那条路 (它问的正是"我这一份交上去了吗") 挡成 "nothing to finish"
    const fresh = saved !== null && saved.stub !== true
      && Date.now() - Number(saved.at ?? 0) <= EXPLORE_ALREADY_SAVED_MS
    if (fresh) {
      const task = askedNext === '' ? null : await exploreTaskWrite(askedNext)
      if (task?.error) console.warn(`luwi-channel: the next task card was not written: ${task.error}`)
      // 空手也留痕 (2026-11-10): 这一场交了几条与连续几场没交, 与"说过了"那笔账一起落盘
      const checks = await exploreRecordChecks(saved.session, 'already', await exploreChecksWrite(askedChecks))
      // 两把尺子也允许在"已经落过了"这条路上补交一次 (第二次 finish 常是子代理发的)
      const rules = await exploreRulesWrite(args?.rules)
      // ⑥ 上一次收尾如果桥不通、屏没关成, 这一次补上 (账是幂等的, 已经关掉的行不会再调桥)
      await exploreReleaseScreens('finish', saved.session)
      return {
        saved: true,
        already: true,
        path: saved.path,
        chars: saved.chars,
        truncated: false,
        nextTask: task,
        checks,
        ...(rules === null ? {} : { rules }),
      }
    }
    return { saved: false, why: 'no exploration is running, so there is nothing to finish' }
  }
  const summary = typeof args?.summary === 'string' ? args.summary : ''
  if (summary.trim() === '') {
    return { saved: false, why: 'the summary is empty: op=finish needs the body of the report' }
  }
  const ended = exploreRun.over === true ? 'deadline' : exploreRun.reminded === true ? 'steps' : 'finish'
  const finishing = exploreRun.session
  // 判断层在球不在场时开的这一场, 收尾要顺带说的那句: exploreWriteSummary 会 reset, 先留一份
  const speak = exploreRun.speakOnFinish
  try {
    const saved = await exploreWriteSummary({
      summary,
      ended,
      stub: false,
    })
    if (saved.error) return { saved: false, why: saved.error }
    const task = askedNext === '' ? null : await exploreTaskWrite(askedNext)
    if (task?.error) console.warn(`luwi-channel: the next task card was not written: ${task.error}`)
    else if (task !== null) {
      console.log(`luwi-channel: the next exploration's task card now says ${task.chars} characters`)
    }
    // 空手也留痕 (2026-11-10): 写进 router.json 之后立刻记一笔本场的读数
    const checks = await exploreRecordChecks(finishing, ended, await exploreChecksWrite(askedChecks))
    if (checks.written > 0) {
      console.log(`luwi-channel: the judgement layer now watches ${checks.total} thing(s)`)
    }
    const rules = await exploreRulesWrite(args?.rules)
    exploreState.finished += 1
    console.log(`luwi-channel: exploration finished -> ${saved.path} (${saved.chars} chars)`)
    // 判断层开的这一场: 收尾顺带把挑好的那句说进本场的 lw/out —— 门户与浮标同一份读到 (2026-11-21)
    let spoke = ''
    if (speak !== '') {
      try {
        const row = await lwOutAppend(finishing, { kind: 'text', text: speak })
        spoke = String(row?.seq ?? '')
        console.log(`luwi-channel: the router's closing line went out on ${finishing} (seq ${spoke})`)
      } catch (error) {
        console.warn(`luwi-channel: the router's closing line was not written: ${error?.message ?? error}`)
      }
    }
    return {
      saved: true, ...saved, nextTask: task, checks,
      ...(rules === null ? {} : { rules }),
      ...(spoke === '' ? {} : { spoke }),
    }
  } finally {
    // ⑥ finish 走 finally: 摘要 / 写卡哪一步失败都不许把屏留下, 归还自己的错也不许盖掉摘要的答案
    await exploreReleaseScreens(ended, finishing)
  }
}

/** 这一档现在什么样 (给 `lw_explore op=status`) */
async function exploreStatus(ctx) {
  const budget = exploreBudget(exploreRun)
  const latest = await exploreLatestSummary()
  const readings = await voiceWorkspaceReadings(ctx, exploreRun.session ?? '', exploreWorkspaceState)
  const power = await explorePowerSave()
  const task = await exploreTaskInfo()
  // 这一场点过、核对过的那几下 (落实表 #32 / #37): 连着两条「什么都没变」(effect=unchanged
  // 或 recover=giveup, unknown 与 reread 都不算) 就报 reason=giveup
  const effects = exploreEffectsFor(tapEffectLog, exploreRun.session)
  return {
    running: exploreRun.session !== null && exploreRun.over !== true,
    over: exploreRun.over,
    due: budget.due,
    remainingMs: budget.remainingMs,
    stepsLeft: budget.stepsLeft,
    session: exploreRun.session ?? '',
    workspace: readings.workspace || exploreRun.workspace,
    workspacePath: exploreRun.workspace,
    workspaceId: readings.workspaceId || exploreWorkspaceState.id || '',
    member: readings.member,
    cwd: readings.cwd,
    registered: readings.registered,
    registeredWhy: readings.registeredWhy,
    startedAt: exploreRun.startedAt,
    deadline: exploreRun.deadline,
    minutes: exploreRun.minutes || EXPLORE_MINUTES_DEFAULT,
    steps: exploreRun.steps,
    stepLimit: exploreRun.stepLimit || EXPLORE_STEPS_DEFAULT,
    reminded: exploreRun.reminded,
    effects,
    effectReason: exploreEffectReason(effects),
    powerSave: power.powerSave,
    powerSaveKnown: power.known,
    powerSaveWhy: power.why,
    summary: latest,
    nextTask: task,
    screens: exploreScreens,
    unreleasedScreens: exploreScreens.filter((one) => one.released !== true).length,
    // 跨应用记忆 (2.8.1 #36): 记了几个应用 / 几个被打断 / 回来过几次
    memory: exploreMemoryStatus(exploreRun),
    preset: exploreState.preset,
    presetWhy: exploreState.presetWhy,
    started: exploreState.started,
    finished: exploreState.finished,
    stubs: exploreState.stubs,
    refusals: exploreState.refusals,
    lastRefusal: exploreState.lastRefusal,
    powerSaveUnknown: exploreState.powerSaveUnknown,
    lastError: exploreState.lastError,
  }
}

/**
 * `lw_explore op=status` 那一段回执: 一行一句, 结构化那份垫在下面 (`withJson`, 照 lw_automation 的形状)
 */
async function exploreStatusText(ctx) {
  const readings = await exploreStatus(ctx)
  const when = (stamp) => (Number(stamp) > 0 ? new Date(Number(stamp)).toISOString() : '')
  const pendingScreens = readings.screens
    .filter((one) => one.released !== true)
    .map((one) => one.displayId)
  const lines = [
    readings.running
      ? `exploration: running in ${shortSession(readings.session)} - ${readings.steps}/${readings.stepLimit} steps,`
        + ` ${Math.round(readings.remainingMs / 1000)}s left${readings.due ? `, due ${readings.due}` : ''}`
      : readings.session === ''
        ? 'exploration: not running'
        : `exploration: over in ${shortSession(readings.session)}, waiting for lw_explore op=finish`,
    `budget: ${readings.minutes} minutes / ${readings.stepLimit} steps`
      + `${readings.reminded ? ' (the step note was sent)' : ''}, started ${when(readings.startedAt) || '(never)'}`,
    `workspace: ${readings.workspace || '(not registered)'} (id ${readings.workspaceId || 'none'}),`
      + ` cwd ${readings.cwd || '(unknown)'}, member ${readings.member === null ? 'unknown' : String(readings.member)},`
      + ` registered ${String(readings.registered)}${readings.registeredWhy ? ` - ${readings.registeredWhy}` : ''}`,
    `power save: ${readings.powerSaveKnown ? String(readings.powerSave) : `unknown (${readings.powerSaveWhy})`}`
      + `${readings.powerSaveUnknown ? ', the probe failed once this run' : ''}`,
    `latest summary: ${readings.summary || '(none yet)'}`,
    `next task card: ${readings.nextTask.path || '(none yet)'} (${readings.nextTask.chars} chars)`,
    `screens: ${pendingScreens.length} unreleased of ${readings.screens.length} on the ledger`
      + `${pendingScreens.length === 0 ? '' : ` (displayId ${pendingScreens.join(', ')})`}`,
    `memory: ${readings.memory.packages} app(s), ${readings.memory.interrupted} interrupted,`
      + ` ${readings.memory.resumed} resumed, ${readings.memory.pressedCount} pressed`
      + `${readings.memory.current ? ` (on ${readings.memory.current})` : ''}`
      + `${readings.memory.enabled ? '' : ' - new steps are off (EXPLORE_MEMORY_MAX=0); the ledger'
        + ' from before is still reported'}`,
    `this run: ${readings.started} started, ${readings.finished} finished, ${readings.stubs} stub(s),`
      + ` ${readings.refusals} refused`,
    // 点按效果那一段 (落实表 #32 / #37): 连着两条「什么都没变」才是"这一场该换个走法了"
    `press effects: ${readings.effects.length} recorded this run`
      + `${readings.effectReason === ''
        ? ''
        : `, reason=${readings.effectReason} - change the screen or press another control instead`}`,
    `preset: ${readings.preset ?? '(the registry default)'}${readings.presetWhy ? ` - ${readings.presetWhy}` : ''}`,
  ]
  if (readings.lastRefusal) {
    lines.push(`the last refusal: ${readings.lastRefusal.why}`
      + `${readings.lastRefusal.session ? ` (${shortSession(readings.lastRefusal.session)})` : ''}`)
  }
  if (readings.lastError) lines.push(`the last error: ${readings.lastError}`)
  return withJson(lines, readings)
}

/** `op=finish` 那一段回执 */
function exploreFinishText(outcome) {
  const nextTask = outcome.nextTask === null || outcome.nextTask === undefined
    ? 'next task: no nextTask was given, so the card stays as it is'
    : outcome.nextTask.error
      ? `next task: the card was NOT written (${outcome.nextTask.error})`
      : `next task: the card for the next run now has ${outcome.nextTask.chars} characters`
  // 检测项那一行 (2026-11-07 晚): 交了几条、判断层现在一共盯着几件
  const checks = outcome.checks === undefined || outcome.checks === null
    ? 'checks: none were handed in'
    : outcome.checks.error
      ? `checks: they were NOT written (${outcome.checks.error})`
      : outcome.checks.written === 0
        ? 'checks: none were usable (each one needs what + a usage / time / event shape)'
        : `checks: ${outcome.checks.written} written, the judgement layer now watches ${outcome.checks.total}`
  if (outcome.already === true) {
    return [
      `this exploration's summary was already saved: ${outcome.path}`,
      `body: ${outcome.chars} characters`,
      'nothing was written a second time - do not hand the same report in again',
      nextTask,
      checks,
    ].join('\n')
  }
  if (outcome.saved !== true) return `the summary was not saved: ${outcome.why}`
  return [
    `exploration finished: ${outcome.path}`,
    `body: ${outcome.chars} characters${outcome.truncated ? ' (cut at the 8000-character limit)' : ''}`,
    nextTask,
    checks,
  ].join('\n')
}

/**
 * 到点那一拍与"那一场接回来"的入口 (在 [apply] 里叫一次)
 *
 * 两个钩子: 5 s 一拍的预算检查, 以及"那一场的一轮结束了而摘要没交"那一条兜底 (写桩)
 */
function startExploreClock(ctx) {
  try {
    ctx.effect(
      () => {
        const timer = setInterval(() => void exploreTick(ctx), EXPLORE_TICK_MS)
        return () => clearInterval(timer)
      },
      'luwi-channel: the explore budget',
    )
  } catch (error) {
    warn(ctx, `the explore budget timer could not be registered: ${error?.message ?? error}`)
  }
  void exploreStateRestore()
    .then(async (restored) => {
      // 屏账 (2.8.0 B2-a) 的读数: 重启之后还欠着几块、是哪几块 —— 这一行就是"恢复回来了"的证据
      const unreleased = exploreScreens.filter((one) => one.released !== true)
      if (unreleased.length > 0) {
        console.log(
          `luwi-channel: ${unreleased.length} explore screen(s) from before the restart are still on the ledger:`
            + ` ${unreleased.map((one) => `${one.displayId} (${shortSession(one.sessionId)})`).join(', ')}`,
        )
      }
      if (!restored) {
        // 没有能接回来的那一场 (已经收尾 / 到点了还没收尾): 账上那些屏已经没有主人, 这一下归还,
        // 不必等下一场。**还活着的 run 不动它** —— 那条路归收尾 (2.8.0 B2-b 的 ⑦)
        for (const sessionId of new Set(unreleased.map((one) => one.sessionId))) {
          const outcome = await exploreReleaseOwnedScreens('restore', sessionId)
          console.log(
            `luwi-channel: ${outcome.released.length} orphaned explore screen(s) were given back,`
              + ` ${outcome.missing.length} already gone, ${outcome.failed.length} still owed`,
          )
        }
        return
      }
      console.log(`luwi-channel: an exploration from before the restart is back on its budget: ${exploreRun.session}`)
      return exploreTick(ctx)
    })
    .catch((error) => warn(ctx, `the explore state could not be read: ${error?.message ?? error}`))
    .finally(() => {
      // 宿主起来就把探索那条工作区注册上 (2.7.9 T5, 与浮标同一条幂等注册路): 于是「Luwi」
      // 不必等第一次探索成功才出现在会话列表里; 顺带把 status 那四项写进读数文件, 设置页才有得看。
      // **放在 restore 之后**: 这一步的写会覆盖 `run`, 抢在 restore 前面就把"上一场"抹掉了
      //
      // 2026-11-13 改口径: 这里也走"建目录 + 注册"([ensureExploreWorkspace]), 不再"只认已有" ——
      // 主人要的是首启直接默认使用这个工作区, 门户里不再有「选工作区」那一档
      void ensureExploreWorkspace(ctx)
        .then((workspace) => {
          // 一行证据: 工作区不必等第一次探索成功才出现 (2.7.9 T5), 而这一行就是"它真的在"
          console.log(`luwi-channel: the explore workspace at startup is ${workspace?.path ?? '(not registered)'}`)
          return exploreStateWrite()
        })
        .catch((error) => warn(ctx, `the explore workspace could not be registered at startup: ${error?.message ?? error}`))
    })
  onSessionEvent(ctx, (session, event) => {
    if (event.type !== 'turn/end') return
    if (exploreRun.session === null || session.id !== exploreRun.session) return
    if (exploreRun.over !== true) return
    // 到点那一下**先取消再 followup**: 被取消那一轮的 turn/end 是 interrupted / aborted, 不许拿它写桩
    // (否则"取消了 / 模型还没开始收尾"就成了"没有留下摘要")
    const kind = event.data?.reason?.kind
    if (kind === 'interrupted' || kind === 'aborted') return
    void exploreStub()
  })
}

/* ── 余额 (2026-10-16, 「看余额」那一档) ──────────────────────────────────── */

/**
 * 应用那个请求记号多久之内算数 (与应用那侧 `BalanceFile.requestFresh` 同一个数, 谁都不许单边改)
 */
const BALANCE_REQUEST_FRESH_MS = 30 * 1000

/** 一次取数最多等多久: 主人正看着那块框, 网络不通也要尽快给个答案 (失败也是答案) */
const BALANCE_TIMEOUT_MS = 6000

/**
 * 试 DeepSeek 登录账号那条缝的 route (dsh 的 `llm-deepseek-account` 注册的那一个)
 *
 * **`deepseek-official` 不在这里**, 这一点正是 2026-10-17 修掉的那条真 bug: 它是
 * `llm-deepseek-api-key` 注册的那一条 (**API Key 路线**), 余额要拿那把 key 去问
 * `api.deepseek.com/user/balance` —— 而 2026-10-16 那一版把它接在账号缝上, 而真机这台部署里**根本
 * 没加载 `llm-deepseek-account`**, 于是 `balance.json` 上一直写着
 * `this host has no deepseekAccount service`, 主人看到的就是「当前模型不支持查询余额」
 */
const ACCOUNT_ROUTES = ['deepseek-account']

/** DeepSeek 系的 route: 拿不到 API Key 时这几个都试一次账号缝 (登录过的部署照样查得出来) */
const DEEPSEEK_ROUTES = ['deepseek-official', 'deepseek-account', 'deepseek']

/** 那条账号缝的服务名 */
const ACCOUNT_SEAM = 'deepseekAccount'

/** 那份文件: `$DSH_HOME/lw/balance.json` (与应用那侧的 `BalanceFile` 是同一个约定) */
function balancePath() {
  const home = process.env.DSH_HOME
  return home ? join(home, 'lw', 'balance.json') : null
}

/** 应用→宿主那条"现在刷一次"的记号: `$DSH_HOME/lw/balance-request.json` ({"at":ms}) */
function balanceRequestPath() {
  const home = process.env.DSH_HOME
  return home ? join(home, 'lw', 'balance-request.json') : null
}

/**
 * 那个请求记号 (主人刚写的那一问), 没有 / 过期就是 null
 *
 * **同一个 seq 只算一次** (判据在 [startBalance] 里那个 handled): 记号在 [BALANCE_REQUEST_FRESH_MS]
 * 之内一直"新鲜", 而这条轮询是 500 ms 一拍 —— 按布尔读的话, 点一次「看余额」会在半分钟里问上百遍
 * 账号缝. 那一区分的不是"点了没有"而是"问的是哪一问", 所以按 `seq` 判, 不按时间戳
 *
 * v1 那一份记号只有 `{"at":ms}` (2026-10-16 的老应用): 拿 `at` 当 `seq` —— 老应用配新宿主照样能刷
 */
async function balanceRequested() {
  const path = balanceRequestPath()
  if (!path) return null
  try {
    const root = JSON.parse(await readFile(path, 'utf8'))
    const at = root?.at
    if (typeof at !== 'number') return null
    const age = Date.now() - at
    if (age < 0 || age > BALANCE_REQUEST_FRESH_MS) return null
    return {
      seq: typeof root?.seq === 'number' ? root.seq : at,
      at,
      force: root?.force === true,
      provider: typeof root?.provider === 'string' ? root.provider : '',
      model: typeof root?.model === 'string' ? root.model : '',
    }
  } catch {
    return null
  }
}

/** 金额那一档: 定点两位的十进制字符串 (算出来的数也走它, 不把浮点的尾巴露给人) */
function decimalOf(value) {
  return Number.isFinite(value) ? (Math.round(value * 100) / 100).toFixed(2) : ''
}

/**
 * 落盘前的金额: **只留两位小数** (2026-11-01 主人: "小数点部分应只显示小数点后两位")
 *
 * 账号缝与几家直读接口给的是原始串 (`236.9677291600000000`), 从前原样写进 `balance.json`; 显示这一层
 * 现在也收一次 ([BalanceFile.moneyText]), 但那份文件是"宿主与应用共同的约定", 不该把二十位小数留在里面。
 * 读不成数的原样留着 —— 那是"这一家答的东西读不出来", 不是 0
 */
function money2(raw) {
  const text = raw === null || raw === undefined ? '' : String(raw).trim()
  if (text === '') return ''
  const value = Number(text)
  return Number.isFinite(value) ? decimalOf(value) : text
}

/** 订阅制那几家给的是「已用百分比」, 取最紧的那一档算剩余 (几档窗口里最紧的才是主人要问的) */
function quotaPercentOf(body) {
  const limits = Array.isArray(body?.data?.limits) ? body.data.limits : []
  const used = limits
    .map((row) => Number(row?.TOKENS_LIMIT?.percentage))
    .filter((value) => Number.isFinite(value))
  if (used.length === 0) return null
  return { kind: 'quota', percent: Math.round(100 - Math.max(...used)) }
}

/** 月之暗面双站同一份响应的读法 (国内站与国际站是两个独立账号体系) */
function moonshotWallet(body) {
  const data = body?.data
  const value = data?.available_balance ?? data?.balance
  if (value === undefined || value === null) return null
  const bonus = data?.voucher_balance
  return {
    kind: 'money',
    currency: 'CNY',
    value: String(value),
    bonus: bonus === undefined || bonus === null ? '' : String(bonus),
  }
}

/** MiniMax 那份额度: 两个窗口 (本周期 / 本周) 里更紧的那个 */
function minimaxQuota(body) {
  const rows = Array.isArray(body?.model_remains) ? body.model_remains : []
  const left = rows
    .map((row) => Number(row?.current_interval_remaining_percent ?? row?.current_weekly_remaining_percent))
    .filter((value) => Number.isFinite(value))
  if (left.length === 0) return null
  return { kind: 'quota', percent: Math.round(Math.min(...left)) }
}

/**
 * 哪些提供方有"余额"这件事可查, 以及怎么问它 (2026-10-17 主人: 「能查看主流 llm 的余额」)
 *
 * 「看余额」仍然只查**当前模型**那一家 (2026-10-16 主人定的口径没变), 变的是那一家从只有 DeepSeek
 * 官方扩到主流厂商: 一张表 + 一段通用取数, 蓝本是社区里把"哪家真能查、字段在哪"写全的那一份
 * (pigeon189/zcode-fox-widget 的 `lib/vendors.mjs`, MIT)。**能查不到的一律回 `unsupported`,
 * 绝不自己编一个 0 出来** —— OpenAI 那条 `dashboard/billing` 官方已经下线, 阿里云百炼 / 火山方舟 /
 * 百度千帆 / 腾讯混元要云账号的 AK/SK (与推理用的 API Key 是两套凭据), Anthropic 只在 Admin API 上
 * 给组织级成本报表, 硅基流动 2026-08-14 停掉了 `/user/info` —— 这几家都不进这张表
 *
 * 答案两档: `money` 是金额 (带币种与赠金), `quota` 是订阅制那种"还剩百分之多少"的额度窗口
 *
 * 命中判据两条, **baseURL 的 host 优先**: route 名是用户自己起的 (自建 / 中转站对不上), 而地址骗
 * 不了人 —— 只要 baseURL 的主机是 api.moonshot.cn, 那一条路由叫什么查的都是月之暗面
 *
 * 以后哪一家有了余额接口, 在这张表里加一行就行 (取数的样子照下面那几条写)
 */
const BALANCE_SOURCES = [
  {
    label: 'DeepSeek',
    hosts: ['api.deepseek.com'],
    routes: ['deepseek-official', 'deepseek'],
    url: 'https://api.deepseek.com/user/balance',
    parse: (body) => {
      const wallets = Array.isArray(body?.balance_infos) ? body.balance_infos : []
      const wallet = wallets.find((row) => row?.currency === 'CNY') ?? wallets[0]
      if (wallet === undefined) return null
      return {
        kind: 'money',
        currency: wallet.currency ?? 'CNY',
        value: String(wallet.total_balance ?? ''),
        bonus: String(wallet.granted_balance ?? ''),
      }
    },
  },
  {
    label: 'Moonshot',
    hosts: ['api.moonshot.cn'],
    routes: ['moonshot', 'moonshot-cn', 'kimi'],
    url: 'https://api.moonshot.cn/v1/users/me/balance',
    parse: moonshotWallet,
  },
  {
    label: 'Moonshot (intl)',
    hosts: ['api.moonshot.ai'],
    routes: ['moonshot-intl'],
    url: 'https://api.moonshot.ai/v1/users/me/balance',
    parse: moonshotWallet,
  },
  {
    label: 'OpenRouter',
    hosts: ['openrouter.ai'],
    routes: ['openrouter'],
    url: 'https://openrouter.ai/api/v1/credits',
    parse: (body) => {
      // 这一家给两个独立的数 (买过多少 / 用过多少), 余额是算出来的那个差
      const credits = Number(body?.data?.total_credits)
      const usage = Number(body?.data?.total_usage)
      if (!Number.isFinite(credits) || !Number.isFinite(usage)) return null
      return { kind: 'money', currency: 'USD', value: decimalOf(credits - usage) }
    },
  },
  {
    label: 'StepFun',
    hosts: ['api.stepfun.com'],
    routes: ['stepfun'],
    url: 'https://api.stepfun.com/v1/accounts',
    parse: (body) => {
      const value = body?.balance ?? body?.data?.balance
      if (value === undefined || value === null) return null
      return { kind: 'money', currency: 'CNY', value: String(value) }
    },
  },
  {
    label: 'Novita',
    hosts: ['api.novita.ai'],
    routes: ['novita'],
    url: 'https://api.novita.ai/v3/user/balance',
    parse: (body) => {
      // 这一家的余额以 1e-4 美元为单位 (官方口径), 换算成元那两位才给人看
      const raw = Number(body?.availableBalance)
      if (!Number.isFinite(raw)) return null
      return { kind: 'money', currency: 'USD', value: decimalOf(raw / 10000) }
    },
  },
  {
    label: 'PPIO',
    hosts: ['api.ppio.com'],
    routes: ['ppio'],
    url: 'https://api.ppio.com/openapi/v1/billing/balance/detail',
    parse: (body) => {
      const value = body?.availableBalance ?? body?.data?.availableBalance
      if (value === undefined || value === null) return null
      return { kind: 'money', currency: 'CNY', value: String(value) }
    },
  },
  {
    label: 'Zhipu GLM',
    hosts: ['open.bigmodel.cn'],
    routes: ['zai', 'zhipu', 'glm'],
    url: 'https://open.bigmodel.cn/api/monitor/usage/quota/limit',
    // 智谱这一家认裸 key, 前面**不带** Bearer (照那一份蓝本的 auth 模板, 它没给任何一家写特殊头)
    headers: (key) => ({ Authorization: key }),
    parse: quotaPercentOf,
  },
  {
    label: 'Z.ai GLM',
    hosts: ['api.z.ai'],
    routes: ['zai-intl', 'zhipu-intl'],
    url: 'https://api.z.ai/api/monitor/usage/quota/limit',
    headers: (key) => ({ Authorization: key }),
    parse: quotaPercentOf,
  },
  {
    label: 'MiniMax',
    hosts: ['api.minimaxi.com'],
    routes: ['minimax'],
    url: 'https://api.minimaxi.com/v1/api/openplatform/coding_plan/remains',
    parse: minimaxQuota,
  },
  {
    label: 'MiniMax (intl)',
    hosts: ['api.minimax.io'],
    routes: ['minimax-intl'],
    url: 'https://api.minimax.io/v1/api/openplatform/coding_plan/remains',
    parse: minimaxQuota,
  },
]

/** 一条地址的主机名 (取不出来就是空串: 自建端点写的可能是半截地址) */
function hostOf(url) {
  try {
    return new URL(url).host.toLowerCase()
  } catch {
    return ''
  }
}

/** 这一次查哪一家: host 优先, 其次是 route 名 */
function balanceSourceFor(provider, baseURL) {
  const host = hostOf(baseURL)
  const route = String(provider ?? '').toLowerCase()
  return BALANCE_SOURCES.find((source) => host !== '' && source.hosts.includes(host))
    ?? BALANCE_SOURCES.find((source) => source.routes.includes(route))
    ?? null
}

/**
 * 某条路由的 profile (baseURL / apiKeyEnv / displayName)
 *
 * 段名与那一层路径**从适配器自己登记的目录里读**, 不写死 (与「添加模型」那条同一个来源, 部署换过
 * 行 id 也对得上); 值从 `settings.describe()` 里取 —— 那是这份配置的 live 值
 *
 * 路径有两档, 都得认: pi-ai 那几家是 `['providers']` (再按 route 取一层), 而 dsh 自家那几家
 * (`llm-deepseek`) 登记的是**空路径** —— 那一段本身就是 profile
 */
function providerProfile(ctx, provider) {
  const entry = (ctx.get('llm')?.listConfigurableProviders?.() ?? []).find((row) => row?.provider === provider)
  if (entry === undefined) return null
  const section = (ctx.get('settings')?.describe?.() ?? []).find((row) => row.ns === entry.settingsNs)
  const path = Array.isArray(entry.settingsPath) ? entry.settingsPath : []
  let node = section?.value
  for (const key of path) {
    if (node === null || node === undefined || typeof node !== 'object') return null
    node = node[key]
  }
  const profile = path.length === 0 || node === null || node === undefined ? node : node[provider]
  return profile !== undefined && profile !== null && typeof profile === 'object' ? profile : null
}

/** 给人看的名字: 优先适配器自己登记的那个 displayName, 没有就用表里写的那一个 */
function profileLabel(profile, fallback) {
  return typeof profile?.displayName === 'string' && profile.displayName !== '' ? profile.displayName : fallback
}

/**
 * 那条路由的 API Key, 以及"为什么没有"
 *
 * 名字挂在 profile 的 apiKeyEnv 上, 值住在凭据缝里 (与 dsh 每轮请求取的是同一份)。没有的时候
 * [problem] 是一句能照着修的人话 —— 它会被拼进失败那句原话, 于是一次查询就能看出卡在哪一环
 */
async function providerKey(ctx, profile) {
  if (profile === null) return { key: '', problem: 'this host knows no profile for that route' }
  const ref = typeof profile.apiKeyEnv === 'string' ? profile.apiKeyEnv : ''
  if (ref === '') return { key: '', problem: 'that route names no credential reference' }
  const credentials = ctx.get('credentials')
  if (credentials === undefined || typeof credentials.resolve !== 'function') {
    return { key: '', problem: 'this host has no credentials service' }
  }
  const resolved = await credentials.resolve(ref)
  if (typeof resolved?.value !== 'string' || resolved.value === '') {
    return { key: '', problem: `the credential ${ref} is not configured on this host` }
  }
  return { key: resolved.value, problem: '' }
}

/**
 * 一次真正的取数
 *
 * 失败一律抛, 调用方把那句话写进 [payload].reason —— 应用那一侧只把原话递上去, 不自己编一句
 */
async function readWallet(source, key) {
  const response = await fetch(source.url, {
    headers: {
      Accept: 'application/json',
      ...(typeof source.headers === 'function' ? source.headers(key) : { Authorization: `Bearer ${key}` }),
    },
    signal: AbortSignal.timeout(BALANCE_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`${source.label} answered HTTP ${response.status}`)
  const wallet = source.parse(await response.json())
  if (wallet === null) throw new Error(`${source.label} answered something this build cannot read`)
  return wallet
}

/**
 * DeepSeek 登录账号那一条: 走它的账号缝 (`deepseekAccount.getBalance`, 与 GUI 里那个账户余额同源)
 *
 * 这条**不需要 API Key**, 所以它不进 [BALANCE_SOURCES] 那张 HTTP 表。它只是 DeepSeek 系的**兜底**:
 * 手上有 `DEEPSEEK_API_KEY` 时走的是 HTTP 那一条 (见 [refreshBalance])。部署里没加载这条缝时
 * (真机上量到的正是这一档) 回一句「不支持」, 绝不编一个数出来
 *
 * @param ctx 宿主上下文 (拿服务与 locale)
 * @param payload 正在攒的那份答案 (就地改写)
 * @param note 另一条路为什么也没走通 —— 拼在"没有那条缝"后面, 一句原话要说清卡在哪一环
 */
async function readAccountBalance(ctx, payload, note = '') {
  const account = ctx.get(ACCOUNT_SEAM)
  if (account === undefined || typeof account.getBalance !== 'function') {
    // 那条缝整个不在: 对主人来说与"不支持"是一回事 (这一档永远答不出数)
    // [note] 是"另一条路为什么也没走通", 拼在后面 —— 失败那句原话要能一次说清卡在哪
    payload.unsupported = true
    payload.reason = `this host has no ${ACCOUNT_SEAM} service${note === '' ? '' : `; ${note}`}`
    return
  }
  // client 元数据与 GUI 那一侧同一个形状 (version / locale / 时区偏移): 凭据不过这一层
  // **`ctx.locale` 不能直接点** (2026-10-17 模拟器上量到的): 插件没 inject 那个服务时, 代理在
  // 取属性的那一刻就抛 `cannot get property "locale" without inject`, `?.` 一个都挡不住 ——
  // 现象是「看余额」在"没配 API Key、退账号缝"那一档永远失败, `⚠` 上念的还是这句内部话
  const client = {
    version: process.env.DSH_CLIENT_VERSION || 'luwi',
    locale: ctx.get('locale')?.getSnapshot?.()?.active || 'zh-CN',
    timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
  }
  const result = await account.getBalance(client)
  if (result === null) {
    payload.reason = 'the DeepSeek account is not signed in on this host'
  } else if (result.status !== 'ready' || !Array.isArray(result.value) || result.value.length === 0) {
    payload.reason = 'the account service reported a failure'
  } else {
    payload.ok = true
    payload.currency = result.value[0]?.currency ?? ''
    payload.value = result.value[0]?.balance ?? ''
    payload.bonus = Array.isArray(result.bonusWallets) ? (result.bonusWallets[0]?.balance ?? '') : ''
  }
}

/**
 * 把"当前模型那一边的余额"写给应用
 *
 * 数只有宿主拿得到, 而球与那块文本框在应用进程里 —— 所以还是那条老路: **文件即真相** (与
 * ball-phase.json 同一条), 原子写 (`.tmp` + rename), 应用用 inotify 盯着那个目录
 *
 * 四种结果各说各的话, **绝不编 0**:
 * - 主流厂商那几家 → 读那条路由的 baseURL 与凭据, 按 [BALANCE_SOURCES] 取一次数 (DeepSeek 官方
 *   这一档就是这么查的: 它是 `llm-deepseek-api-key` 那条路线, 手上有 `DEEPSEEK_API_KEY`)
 * - DeepSeek 系而手上没有 API Key → 退到登录账号那条缝 (`deepseekAccount`)
 * - 其余主流厂商 → 读那条路由的 baseURL 与凭据, 按 [BALANCE_SOURCES] 取一次数
 * - 不在表里 (或连"当前模型"都取不到) → `unsupported: true`, 应用说「当前模型不支持查询余额」
 * - 取数本身失败 (没配 key / 网络 / 那家答的东西读不出来) → `ok: false` + 一句原话, 应用照念
 *
 * 应用那一侧点「看余额」才会走到这儿 ([startBalance] 那条轮询看见请求记号), 所以这里没有节流那一层
 *
 * @param ctx 宿主上下文 (拿服务与 locale)
 */
async function refreshBalance(ctx, request = null) {
  const startedAt = Date.now()
  const path = balancePath()
  if (path === null) return null
  const payload = {
    v: 3,
    // 这一份是对哪一问的答案 (请求记号里的 seq): 应用按它认出"这是我刚问的那一次"
    seq: request?.seq ?? 0,
    at: startedAt,
    // 人为重试 (主人在失败那一行上按了「重试」): 只当一个读数, 没有缓存层可绕
    force: request?.force === true,
    // 三段读数 (2026-11-01): 宿主看见那一问用了多久 / 网络用了多久 / 落盘用了多久
    seenAfterMs: request === null ? 0 : Math.max(0, startedAt - request.at),
    networkMs: 0,
    writeMs: 0,
    ok: false, unsupported: false, provider: '', label: '', model: '',
    kind: '', currency: '', value: '', bonus: '', percent: 0, reason: '',
  }
  try {
    // 先认当前模型: 没有这条缝 / 取不到, 都是"不支持查询当前模型"那一档
    const defaults = ctx.get('agentDefaultModel')
    const current = typeof defaults?.currentSelection === 'function' ? defaults.currentSelection() : null
    const provider = typeof current?.provider === 'string' ? current.provider : ''
    payload.provider = provider
    payload.model = typeof current?.model === 'string' ? current.model : ''
    if (provider === '') {
      payload.unsupported = true
      payload.reason = 'the current model is unknown on this host'
    } else {
      const profile = await providerProfile(ctx, provider)
      const source = balanceSourceFor(provider, profile?.baseURL)
      if (source === null && !DEEPSEEK_ROUTES.includes(provider)) {
        payload.unsupported = true
        payload.reason = `no balance source for the current model (${provider}/${payload.model})`
      } else if (source === null) {
        // 表里没有这一家, 但它是 DeepSeek 系的: 还有登录账号那一条路
        payload.kind = 'money'
        payload.label = profileLabel(profile, 'DeepSeek')
        await readAccountBalance(ctx, payload, 'that route is not in the balance table either')
      } else {
        payload.label = profileLabel(profile, source.label)
        const { key, problem } = await providerKey(ctx, profile)
        if (key !== '') {
          const wallet = await readWallet(source, key)
          payload.ok = true
          payload.kind = wallet.kind
          payload.currency = wallet.currency ?? ''
          payload.value = wallet.value ?? ''
          payload.bonus = wallet.bonus ?? ''
          payload.percent = wallet.percent ?? 0
        } else if (DEEPSEEK_ROUTES.includes(provider)) {
          // 手边没有那把 key: DeepSeek 系还有那条账号缝 (与 GUI 里的账户余额同源)
          payload.kind = 'money'
          payload.label = profileLabel(profile, 'DeepSeek')
          await readAccountBalance(ctx, payload, `no API key: ${problem}`)
        } else {
          payload.reason = `this host holds no API key for ${provider}: ${problem}`
        }
      }
    }
  } catch (error) {
    payload.reason = `fetching the balance failed: ${error?.message ?? error}`
  }
  // 两位小数在落盘前收一次 (账号缝给的是原始串, 见 [money2]); 额度那一档只看 percent, 不碰
  payload.value = money2(payload.value)
  payload.bonus = money2(payload.bonus)
  payload.networkMs = Date.now() - startedAt
  // `at` 是这份数**读出来**的那一刻 (不是请求写下来的那一刻): 应用按它算"多旧"
  payload.at = Date.now()
  const temporary = temporaryName(path)
  try {
    // 落盘那一段量两次: 先把那一份写进 `.tmp`, 量完把 `writeMs` 填回去再写一次同一个 `.tmp`,
    // 最后只 rename 一次 —— 这样文件里那个 `writeMs` 是这一次真的花了多久, 不是占位的 0
    const writeStart = Date.now()
    await mkdir(dirname(path), { recursive: true })
    await writeFile(temporary, `${JSON.stringify(payload)}\n`)
    payload.writeMs = Date.now() - writeStart
    await writeFile(temporary, `${JSON.stringify(payload)}\n`)
    await rename(temporary, path)
  } catch (error) {
    console.warn(`luwi-channel: the balance file was not written: ${error?.message ?? error}`)
  }
  return payload
}

/**
 * 余额那一条**唯一的**触发: 应用写出来的那个请求记号
 *
 * 2026-10-17 主人: 「余额查询只能用户主动在 ball 菜单主动查询」。从前这里还有三条自己起的 —— 起来刷
 * 一次、起来后 3 / 10 / 30 s 各补一拍、每轮结束 (`turn/end`) 刷一次 —— 它们一起拿掉了, 两个理由:
 *
 *   1. **那三条查出来的数一个字都不会被主人看见**: 应用那一侧只在"他刚点过菜单"那 30 s 里才把那份
 *      文件写进框 ([OverlayService.readBalance]), 于是那些刷新只是白问一次
 *   2. **它们本来也不该问**: 每轮结束都去问一次账号缝等于把 Platform 那个接口当成心跳, 起来那三拍更
 *      是"刚开机就先替你查一次钱" —— 这两件事都不该由应用替主人决定
 *
 * 所以链路收成一条: 点「看余额」→ 应用写 `balance-request.json` → 这条轮询看见 → 查一次 → 落
 * `balance.json` → 应用当场把「正在取…」换成真数。**同一个 seq 只认一次** (30 s 的新鲜窗口配一拍
 * 500 ms 的兜底轮询, 不记住处理过哪一问就会点一次问上百遍), 一次取数最多 [BALANCE_TIMEOUT_MS]
 */
function startBalance(ctx) {
  /** fs.watch 先试, 没接到就靠这一拍兜底 (2026-11-01: 500 ms, 从 3 s 收紧) */
  const BALANCE_WATCH_MS = 500
  /** 已经处理过的那个 seq: 同一个只刷一次 ([balanceRequested] 那 30 s 窗口里它会一直被读成"新鲜") */
  let handled = 0
  /** 一次只取一次: 网络最慢 6 s, 其间又来一问就先让它排队 (下一拍看见新 seq 再取) */
  let busy = false

  async function kick() {
    if (busy) return
    const request = await balanceRequested()
    if (request === null || request.seq <= handled) return
    handled = request.seq
    busy = true
    try {
      await refreshBalance(ctx, request)
    } finally {
      busy = false
    }
  }

  // `fs.watch` 优先: 应用那一笔写就落在同一个目录里, 事件到得比兜底那一拍早得多 (目标 <= 250 ms)
  const path = balanceRequestPath()
  let watcher = null
  try {
    if (path !== null) {
      watcher = watch(dirname(path), () => { void kick() })
      if (typeof watcher.unref === 'function') watcher.unref()
    }
  } catch (error) {
    // inotify 在有些机器上是死的 (2026-10-15 在真机上量到过), 那还有下面那一拍
    warn(ctx, `watching the balance request failed: ${error?.message ?? error}`)
  }
  // 兜底那一条: 不依赖 inotify, 也不依赖上面那个 watcher 建起来过
  const timer = setInterval(() => { void kick() }, BALANCE_WATCH_MS)
  if (typeof timer.unref === 'function') timer.unref()

  /**
   * 每轮对话结束补一拍 (2026-11-01 主人: "在每轮对话结束时自动刷新, 因为此时扣费刚结算, 余额最准确")
   *
   * 它**只覆盖缓存** (写 `seq: 0`, 不在任何一问的编号上): 应用那一侧按 `seq` 认答案, 于是这一拍只更新
   * `balance.json`, 不会凭空把框里的字换掉。与"点一下"那一问共用 [busy], 也不在 [QUIET_MIN_MS] 内连刷
   * —— 一轮接一轮的快速问答不该把账号缝当成心跳
   */
  const QUIET_MIN_MS = 5_000
  let quietAt = 0
  async function refreshQuiet() {
    if (busy) return
    if (Date.now() - quietAt < QUIET_MIN_MS) return
    quietAt = Date.now()
    busy = true
    try {
      await refreshBalance(ctx, null)
      noteQuietRefresh()
    } finally {
      busy = false
    }
  }
  onSessionEvent(ctx, (session, event) => {
    if (event?.type !== 'turn/end') return
    void refreshQuiet()
  })

  // 起来先看一眼: host 重启这段时间里写下的那一问照样要答
  void kick()
}

/** 安静那一拍的一行读数 (排查"缓存到底有没有在动"只看这一行) */
function noteQuietRefresh() {
  console.log('luwi-channel: the balance cache was refreshed after a turn ended')
}

/**
 * Which voice input this installation chose (2026-11-15, 2.8.1 #4)
 *
 * The onboarding offers two routes for the voice step: download the 240 MB SenseVoice model, or let
 * the signed-in DeepSeek account carry voice input. The app writes that choice to
 * `$DSH_HOME/lw/voice-source.json` (it is the only writer); this side only reads it so a mic press
 * can say what is actually missing instead of always pointing at `lw_speech op=prepare`.
 *
 * Every read failure means `local` - a missing or broken file must not change how voice input works.
 * @returns 'deepseek' when the account route was chosen, otherwise 'local'
 */
function voiceSourceChoice() {
  const home = process.env.DSH_HOME
  if (!home) return 'local'
  try {
    const body = JSON.parse(readFileSync(join(home, 'lw', 'voice-source.json'), 'utf8'))
    return body?.source === 'deepseek' ? 'deepseek' : 'local'
  } catch {
    return 'local'
  }
}

/**
 * Register the provider the page's voice input button resolves to
 *
 * 与球同一个引擎 (2026-10-09): 下载那一栏走的是 SenseVoice 那 240 MB, 界面里的磁盘 / 内存 / 时间
 * 估算也跟着换成它那一档 —— 那三个数只给"这台设备够不够"当提示, 不是任何判据
 */
function registerVoiceInput(ctx) {
  const speech = ctx.speechToText
  if (!speech || typeof speech.register !== 'function') return
  // 名字跟着"这台机器选了哪一条"走 (2026-11-15, 2.8.1 #6): 选了账号那条的机器, 这颗麦克风底下跑的是
  // 官方接口, 标签还写 "On-device" 就是在骗人 —— 换选择要重启宿主才会改这一行, 而那一行只是显示
  const accountVoice = voiceSourceChoice() === SPEECH_ENGINE_DEEPSEEK
  speech.register({
    info: {
      id: SPEECH_PROVIDER_ID,
      name: accountVoice ? 'DeepSeek official voice input' : 'On-device SenseVoice',
      location: 'host-local',
      languages: SPEECH_LANGUAGES,
      downloadSources: SPEECH_SOURCES,
      // 磁盘那一栏是量的 (SenseVoice 228 MiB + tokens + 1.8 MB 的 silero), 内存那一栏是估的
      setupEstimate: {
        recommendedDiskBytes: 260 * 1024 * 1024,
        expectedMemoryBytes: 1000 * 1024 * 1024,
        minimumMinutes: 1,
        maximumMinutes: 15,
      },
    },
    preparation: {
      // 选了账号那条的机器没有可下的东西 (2026-11-15, 2.8.1 #6): 这一栏说 "ready", 而不是让"没下
      // 240 MB"看起来像还没准备好 —— 那颗按钮真的按得动, 它走的是官方接口
      snapshot: () => (voiceSourceChoice() === SPEECH_ENGINE_DEEPSEEK
        ? {
            ...speechState,
            phase: 'ready',
            message: 'the DeepSeek voice input is in use: nothing to download on this phone',
          }
        : { ...speechState }),
      /**
       * 起一次准备
       *
       * **这一条一个异常都不许往外冒**: dsh 那一头 (`SpeechToText.prepare` 与 `SpeechController.prepare`)
       * 是 `registration.provider.preparation?.prepare(options)` —— 返回值直接丢掉, 而 app-boot 把
       * 未处理的 rejection 当致命错误 (`fatal load failure` 之后 `proc.exit(1)`)。2026-10-10 真机上
       * 就是这么断的: 模型没下成 (`could not download model.int8.onnx: fetch failed`), 整个 host 跟着
       * 退出, 界面只剩 ERR_CONNECTION_REFUSED。上游那套 sensevoice provider 正是照这个形状写的:
       * 同步签名 + 异步那半条链自己 catch, 失败只写进状态。所以这里也照办 —— 失败的原因与下载诊断
       * 早就由 `speechDownload` 写进 `speechState` (界面那张卡读的就是它), 这里只补一行日志
       */
      prepare: () => {
        void speechPrepare(SPEECH_ENGINE_SHERPA).catch((error) => {
          warn(ctx, `preparing the speech model failed: ${error?.message ?? error}`)
        })
      },
      cancel: async () => {
        speechAnnounce('cancelled')
      },
      subscribe: (listener) => {
        speechListeners.add(listener)
        return () => speechListeners.delete(listener)
      },
    },
    async transcribe({ audio, language }) {
      const info = await speechInspect()
      // 这条按钮与球走同一套 (2026-10-09): 盘上那一个模型就是它, 不再按"GLM 在不在"分岔 ——
      // 分岔的代价是别人为了按一次按钮要多下 1.6 GB, 而 GLM 的准是**点名要它**时才值得的。
      // **引导里选了账号那条的机器改走 deepseek** (2026-11-15, 2.8.1 #6): 那一档没有本地模型,
      // 于是"没下 240 MB"不再是错误, 这一段录音由宿主带令牌送去官方接口
      const engine = voiceSourceChoice() === SPEECH_ENGINE_DEEPSEEK
        ? SPEECH_ENGINE_DEEPSEEK
        : SPEECH_ENGINE_SHERPA
      if (engine === SPEECH_ENGINE_SHERPA && !info.present) {
        throw new Error(
          'the SenseVoice model is not downloaded yet: run lw_speech op=prepare once'
            + ' (or pick the DeepSeek voice input in getting started, which needs no model)',
        )
      }
      const directory = info.directory
      await mkdir(directory, { recursive: true })
      const wav = join(directory, `recording-${randomUUID()}.wav`)
      await writeFile(wav, Buffer.from(audio))
      let answer = null
      try {
        answer = await speechTranscribe(wav, language, engine)
        return { text: answer.text }
      } finally {
        // **不再当场删掉**: 最近几段录音与它们的转写结果留一份 (见 [speechKeep]) —— 主人 2026-10-07
        // 报的"识别时会出乱码"需要那一段音频才查得下去, 而删掉之后连现场都没了
        await speechKeep(directory, wav, answer, engine)
      }
    },
  })
  // Look once at load so the page knows whether this provider is usable, without downloading
  void speechInspect().catch((error) => speechAnnounce('failed', String(error?.message ?? error)))
}


// ── T7: 四个工具文件的数组在这里汇总 (函数与常量用 kit 传进去, 不反向 import) ──
const TOOL_KIT = {
  TOOLS,
  get hostCtx() { return hostCtx },
  BALL_WORKSPACE_NAME,
  DEFAULT_SWIPE_MS,
  DISPLAY_ID,
  LW_ASR_ENDPOINT,
  LW_ASR_ROUTE,
  LW_FILE_EXTS,
  LW_IMAGE_MAX_PER_CALL,
  MAX_VOICE_LINES,
  MODE_PHONE,
  MODE_VIDEO,
  NOTE,
  PERSONA_MAX_CHARS,
  PROFILE_KEYS,
  PROFILE_MAX,
  SHOT_PARAMS,
  SLANG_FIELD_MAX,
  SPEECH_ENGINE_DEEPSEEK,
  SPEECH_ENGINE_DEFAULT,
  SPEECH_ENGINE_GLM,
  SPEECH_ENGINE_SHERPA,
  STICKER_DIR_MAX_BYTES,
  STICKER_FETCH_TIMEOUT_MS,
  STICKER_FILE_OK,
  VOICE_COMMANDS,
  VOICE_DELIVER_TRIES,
  WAIT_TEXT_POLL_MS,
  WAKEWORD_FILES,
  WATCHED_DISPLAY,
  addForgottenRefs,
  answerOf,
  apply,
  applyMode,
  applyModeModelToSession,
  attachPictures,
  ballWorkspace,
  ballWorkspaceState,
  batchHint,
  call,
  cameraBusyRefusal,
  cameraLook,
  cameraOwner,
  claimCamera,
  clearBatchStreak,
  closestReadLines,
  createScript,
  defineTool,
  deleteScript,
  displayWhere,
  drop,
  emptyScreenNote,
  // `lw/media.mjs` 的 `lw_say` 硬边界那一行要用它 (2026-12-13: T7 拆分时漏传, 真机上
  // `lw_say` 每次都抛 `emotion is not defined`, 她只能绕路用 bash 自己写 `lw/out`)
  emotion,
  ensureVideoRoute,
  exploreFinishText,
  exploreMemoryDelivered,
  exploreMemoryEffect,
  exploreMemoryNote,
  exploreMemoryOnDisplayPkg,
  exploreMemorySeen,
  exploreMemoryTapText,
  exploreNoteCreatedScreen,
  exploreRun,
  exploreStatusText,
  fileFinishedPicture,
  finishExplore,
  formatApps,
  formatCapabilities,
  formatCreated,
  formatExternal,
  formatGesture,
  formatLaunched,
  formatMs,
  formatOcr,
  formatPressed,
  formatProbe,
  formatQuickOpened,
  formatQuickProbe,
  formatReleased,
  formatResized,
  formatScreens,
  formatScreenshot,
  formatTyped,
  formatUi,
  gapText,
  gridOf,
  holdMs,
  holdParameter,
  homePath,
  judgeRouter,
  lastShotFrames,
  listScripts,
  lwOutAppend,
  lwOutImage,
  lwOutPayload,
  lwOutSweep,
  lwSpeakLine,
  markStickerUsed,
  memoryPath,
  modeLines,
  modeModelState,
  modeModelStatus,
  namedTapReport,
  normalizeLens,
  packedPersonaText,
  personaCache,
  personaCardPath,
  pickSticker,
  privateShapeOf,
  readAloudScript,
  readAloudText,
  readBoundaries,
  readEpisodes,
  readLwSend,
  readLwStickerLimits,
  readMemoryJson,
  readPersonaCard,
  readRelation,
  readRouterInputs,
  readRouterJson,
  readSlang,
  readStickerTags,
  readWishes,
  renderSlang,
  replyConfirmSaid,
  replyRecordSay,
  replySayContext,
  reportSay,
  reportSticker,
  request,
  resolveStickerForSay,
  restoreModeModelSessions,
  routerChatChance,
  routerMarkSaid,
  routerStatePath,
  runScript,
  said,
  sameFrameNote,
  sessionCwdOf,
  sessionIdOf,
  shortSession,
  shotKeyOf,
  shotPicturesOf,
  simpleTool,
  speechEngineOf,
  speechInspect,
  speechPrepare,
  speechPrepareGlm,
  speechTranscribe,
  stagePictureForImageTools,
  startExplore,
  startPluginTools,
  startVoiceInbox,
  stickerCatalogText,
  stickerEntriesOf,
  stickerExtOf,
  stickerNameOf,
  stickerStemOf,
  stickerTagsOf,
  stickerUntaggedText,
  tapAnchorMismatch,
  tapAnchorMismatchAnswer,
  tapByReading,
  tapDisplayId,
  tapEffectBrake,
  tapEffectBrakeAnswer,
  tapEffectCheck,
  tapEffectLabelAt,
  tapEffectLog,
  tapEffectNodeAt,
  tapEffectSnapshot,
  tapNameMatches,
  tapPrecheck,
  tapPrecheckCandidatesAnswer,
  tapPrecheckGeometry,
  tapReadingAnswer,
  tapSkipAnswer,
  temporaryName,
  thenChainedTap,
  voiceCommands,
  voiceDeliver,
  voiceDelivery,
  voiceInboxState,
  voiceInterrupt,
  voiceLedgerSnapshot,
  voiceReading,
  voiceSourceChoice,
  voiceWorkspaceReadings,
  wakeWordInspect,
  wakeWordLinesFor,
  wakeWordPrepare,
  wantsVideo,
  warn,
  withJson,
  writeEpisodes,
  writeMemoryJsonStrict,
  writeRouterRules,
  writeSlang,
  writeStickerTags,
  writeWishes,
}

TOOLS.push(
  ...coreTools(TOOL_KIT),
  ...screenTools(TOOL_KIT),
  ...mediaTools(TOOL_KIT),
  ...feedTools(TOOL_KIT),
)
