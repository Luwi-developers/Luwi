/**
 * 虚拟屏"一次能开几块"的判据
 *
 * **文件名是旧账**: 2.8.0 时这一层是单槽 ("同一时刻只允许一块"), 判据量的是那两层闸。2026-11-24
 * (2.8.1 #52, 主人: "允许 luwi 使用多个虚拟屏, 数量与名字要显示在虚拟屏面板上") 之后单槽撤了, 于是
 * 这个文件改成量新口径的三层:
 *
 *   1. 特权侧建屏**不关任何一块**, 只到上限才拒 (`LwVirtualDisplay.create`)
 *   2. 应用侧建屏**追加**, 名单只加不减; 释放按 displayId 只掉一块 (`VirtualScreen` + `ScreenRoster`)
 *   3. 桥的建屏答案报"现在一共几块", 不再有"被替换的是哪一块"
 *   4. 插件把这条规则说给模型听 (`lw_screen_create` 的描述与建屏答案)
 *
 * 另外几条与屏无关、但一直在这一层盯着的: 帧源的 usage 位与预览间隔、虚拟屏不走特权侧 `screencap`、
 * 主页那条错误只弹一次、以及 displayId 一律可以省略 (事件订阅除外)
 *
 * 真机读数不在这一层: 这里量的是源码与工具定义, 不需要设备
 *
 * 用法: node tools/check-single-screen.mjs
 * 退出码: 0 = 每一条都成立; 1 = 有失败项 (逐条印出文件与原因)
 */

import { readFileSync } from 'node:fs'
/** T7: 工具定义搬到 host-plugin/lw/*.mjs, 查说明文字时要一起看 */
const LW_GROUPS = ['core', 'screen', 'media', 'feed']
const lwText = () => {
  try { return LW_GROUPS.map((g) => readFileSync(new URL(`../host-plugin/lw/${g}.mjs`, import.meta.url), 'utf8')).join('\n') } catch { return '' }
}

import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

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

/* ── 源码: 单槽撤掉之后的两层 ───────────────────────────────────────────── */

const display = source('../app/src/main/java/io/github/yuloong07star/luwi/channel/LwVirtualDisplay.kt')
const virtual = source('../app/src/main/java/io/github/yuloong07star/luwi/channel/VirtualScreen.kt')
const roster = source('../app/src/main/java/io/github/yuloong07star/luwi/channel/ScreenRoster.kt')
const bridge = source('../app/src/main/java/io/github/yuloong07star/luwi/channel/PrivilegedBridge.kt')
const capture = source('../app/src/main/java/io/github/yuloong07star/luwi/channel/LwCapture.kt')
const frames = source('../app/src/main/java/io/github/yuloong07star/luwi/channel/FrameCache.kt')

/** 一个 Kotlin 函数那一段 (从 `fun name(` 到下一个 `fun `), 只看这一个函数里有什么 */
const between = (text, from, to) => {
  const start = text.indexOf(from)
  const end = text.indexOf(to)
  return start < 0 || end <= start ? '' : text.slice(start, end)
}

const createDisplay = between(display, 'fun create(', 'fun resize(')
check.run(
  '特权侧: 建屏不再关掉已有的屏 (单槽撤掉)',
  createDisplay !== '' && !createDisplay.includes('releaseAll()'),
  'LwVirtualDisplay.create() 里不许再出现 releaseAll(): 建一块不该动别的块',
)
check.run(
  '特权侧: 到上限就拒, 不静默挤掉',
  createDisplay.includes('screens.size >= ScreenRoster.MAX_SCREENS'),
  'LwVirtualDisplay.create() 要拿 ScreenRoster.MAX_SCREENS 当最后一道闸',
)
check.run(
  '特权侧: 建好的屏进名单 (追加)',
  createDisplay.includes('screens[id] = Screen(name, made)'),
  '建屏那句之后要把它记进 screens (锁里), 否则 release(displayId) 找不到它',
)

const createApp = between(virtual, 'fun create(', 'fun resize(')
check.run(
  '应用侧: 建屏是追加, 不替换',
  createApp.includes('ScreenRoster.withAdded(screens, screen)') && !createApp.includes('listOf(screen)'),
  'VirtualScreen.create() 要 screens = ScreenRoster.withAdded(screens, screen), 不能再落成单元素那一份',
)
check.run(
  '应用侧: 建屏前先问上限 (到顶时给一句能照做的话)',
  createApp.includes('ScreenRoster.capacityProblem(screens, building)'),
  'VirtualScreen.create() 要在调特权通道之前问一次 capacityProblem (在建的那几块也算进去)',
)
check.run(
  '应用侧: 释放按 displayId 只掉那一块',
  virtual.includes('screens = ScreenRoster.without(screens, screen.displayId)'),
  'closeLocal 要 by displayId 从名单里去掉, 不是清空重来',
)
check.run(
  '应用侧: 建屏的尺寸与 resize 同一道闸 (手写的数不许直接交给系统)',
  createApp.includes('requireSize(pixelsWide, "width")')
    && createApp.includes('requireSize(pixelsHigh, "height")'),
  'VirtualScreen.create() 建之前要过 requireSize —— 以前只有 resize 有这一道',
)
check.run(
  '应用侧: 谁关的记在 ClosedBy 上 (人 / agent / 对账发现没了)',
  virtual.includes('closeLocal(screen, if (byUser) ClosedBy.USER else ClosedBy.AGENT)')
    && virtual.includes('closeLocal(it, ClosedBy.LOST)'),
  '对账发现的那几块记 LOST, 与"人关的 / agent 关的"分开说',
)
check.run(
  '名单三条算术都在纯函数里 (追加 / 只去一块 / 上限那句话)',
  roster.includes('fun withAdded(') && roster.includes('fun without(') && roster.includes('fun capacityProblem(')
    && roster.includes('const val MAX_SCREENS = 4'),
  'ScreenRoster 要同时有 withAdded / without / capacityProblem 与 MAX_SCREENS = 4',
)
check.run(
  '桥: 建屏答案报"现在一共几块", 不再有 replaced',
  between(bridge, '"create" ->', '"screen" ->').includes('put("count", VirtualScreen.screens.size)')
    && !bridge.includes('put("replaced"'),
  'PrivilegedBridge 的 create 分支要给 count; replaced / replacedLabel 已经不该存在',
)
check.run(
  '应用侧: 屏的帧源是运行时那份缓存, 不是被删掉的 ScreenKeeper',
  virtual.includes('frames[id] = frame') && !virtual.includes('ScreenKeeper'),
  'ScreenKeeper 已由 FrameCache 取代, 建屏要把 FrameCache 记进 frames',
)

/* ── 帧源 ───────────────────────────────────────────────────────────────── */

check.run(
  '帧源: ImageReader 带着合成器要的两个 usage 位',
  frames.includes('USAGE_GPU_COLOR_OUTPUT') && frames.includes('USAGE_GPU_SAMPLED_IMAGE'),
  'FrameCache 的 ImageReader.newInstance 必须带 usage, 否则合成器当这块屏没有有效输出',
)
check.run(
  '帧源: 有预览时按帧间隔镜像, 没有预览时只缓存',
  frames.includes('previewGapFor') && frames.includes('FRAME_KEEP_MS')
    && /val interval = if \(target != null\) previewGap else FRAME_KEEP_MS/u.test(frames),
  '没有预览时按 FRAME_KEEP_MS 只留最新一帧, 有预览时按 previewGapFor() 算出的间隔镜像'
    + ' (旧的 PREVIEW_GAP_MS 常量已被那支纯函数取代, 这条判据跟着改口径)',
)
check.run(
  '截图: 虚拟屏不再走特权侧的 screencap',
  capture.includes('capturePrimary') && !capture.includes('fun capture('),
  'LwCapture 应只剩 capturePrimary (display 0), 虚拟屏的帧在 FrameCache 里',
)

/* ── 主页: 错误只弹一次, 且不看屏的时候也弹 (2.8.0 B2-c) ────────────────── */

const home = source('../app/src/main/java/io/github/yuloong07star/luwi/ui/HostScreen.kt')
check.run(
  '主页: 屏没选中时也不再常驻一行「虚拟屏: …」',
  !home.includes('text = "虚拟屏: $reason"'),
  '失败那句话以前挂在 `selected == null` 那一支上, 要等下一次成功才消失',
)
check.run(
  '主页: 错误 Dialog 与浮标同级 (有没有屏在看都会弹), 不是只挂在"没屏"那一支上',
  /FloatingBall\([\s\S]{0,900}?screenError\?\.let \{ reason ->\n\s*OverlayDialog\(/u.test(home),
  '弹窗要放在 Box 那一层, 紧跟 FloatingBall —— 挂在 selected == null 里面就变成"有屏时不报错"',
)
check.run(
  '主页: 同一句 reason 30 s 内只弹一次',
  home.includes('screenErrorOnce.take(reason, SystemClock.uptimeMillis())')
    && home.includes('internal const val SCREEN_ERROR_WINDOW_MS = 30_000L'),
  '去重状态要挂在文件级 (remember 会在离开组合时丢掉)',
)

/* ── 插件: 工具定义与答案 ────────────────────────────────────────────────── */
//
// `host-plugin/index.mjs` 要 `@deepseek-ai/dsh-tools` (宿主那一侧的 dsh 包)。隔离 checkout 或只跑判据
// 的机器上解析不到它 —— 以前这里直接抛 ERR_MODULE_NOT_FOUND, **整份判据一条都跑不到** (回执里的读数
// 于是不可复现)。现在解析不到就跳过"要看 register 结果"的那几条并印出来, 其余照跑

const hostSource = source('../host-plugin/index.mjs') + lwText()
const registered = []
const ctx = {
  tools: {
    register(definition) {
      registered.push(definition)
      return () => {}
    },
  },
  on() {},
}

let pluginLoaded = true
try {
  const plugin = await import(pathToFileURL(resolve('host-plugin/index.mjs')).href)
  plugin.apply(ctx)
} catch (error) {
  // 只放过"这里解析不到宿主依赖树"这一种; 插件自己写坏了 (语法错 / 求值抛) 必须照旧把判据打成红 ——
  // 一句裸 catch 会把它们一起说成"跳过", 那就是假绿 (2026-11-26 审查 blocker)
  if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error
  pluginLoaded = false
  console.log(`skip 插件那几条 (要看 register 结果的): ${error.code ?? error.message}`)
}

if (pluginLoaded) {
  const create = registered.find((tool) => tool.name === 'lw_screen_create')
  check.run('插件: 有 lw_screen_create', create !== undefined)
  check.run('插件: 有 lw_wait_text', registered.some((tool) => tool.name === 'lw_wait_text'))
  check.run(
    '插件: lw_ocr 有调试图开关',
    registered.find((tool) => tool.name === 'lw_ocr')
      ?.parameters?.properties?.debug !== undefined,
    'lw_ocr 的 debug 参数要在',
  )
  // `register` 收到的是 defineTool 编译过的参数 schema: 参数在 properties 里, 必填在 required 里
  const withDisplay = registered.filter((tool) => tool.parameters?.properties?.displayId !== undefined)
  check.run(
    '插件: displayId 一律可以省略 (省略时补手里那块)',
    withDisplay.length > 10
      && withDisplay.every((tool) => !(tool.parameters?.required ?? []).includes('displayId')),
    `${withDisplay.length} 个带 displayId 的工具里仍有标成必填的`,
  )
}

// 这几条只读源码, 不需要宿主那棵树
check.run(
  '插件: 描述里写清"最多四块, 建新的不关旧的"',
  // 描述是拼出来的两段字符串, 中间隔着 `+ '` —— 所以量两段各自的原话
  hostSource.includes('**Up to four ')
    && hostSource.includes('virtual screens exist at once, and creating one never closes another'),
  'lw_screen_create.description 要写明上限与"建一块不动别的块"',
)
check.run(
  '插件: 答案里念出现在一共几块',
  hostSource.includes('that makes ${count} virtual screens at once'),
  'formatCreated 要在 count > 1 时说清楚别的屏还在',
)
check.run(
  '插件: 单槽那几句已经撤干净',
  !/only one virtual screen|may exist at a time/u.test(hostSource),
  'host-plugin 里不该再有"同时只有一块 / 建新的先关旧的"那几句',
)
check.run(
  '插件: 事件订阅的 displayId 不注入默认值',
  source('../host-plugin/index.mjs').includes("const WATCH_ALL_TOOLS = new Set(['lw_events_subscribe', 'lw_events_wait'])"),
  '省略事件订阅的 displayId 等于"全看", 补进去会把它静默改成"看这块"',
)
check.run(
  '插件: 请求有超时上限 (应用不回话时不永久挂住)',
  source('../host-plugin/index.mjs').includes('const REQUEST_TIMEOUT_MS = 150_000'),
  'request() 里那个定时器与常量都要在',
)
check.run(
  '插件: 视频模式拒绝表带上 lw_wait_text',
  source('../host-plugin/index.mjs')
    .slice(source('../host-plugin/index.mjs').indexOf('const VIDEO_MODE_DENIED'), source('../host-plugin/index.mjs').indexOf('])', source('../host-plugin/index.mjs').indexOf('const VIDEO_MODE_DENIED')))
    .includes("'lw_wait_text'"),
  'VIDEO_MODE_DENIED 要加 lw_wait_text (它是读屏类)',
)

/* ── 虚拟屏面板的清单与状态 (2.8.1 #F6) ─────────────────────────────────────── */

// 卡片要的两件事: 0 块时空态就是一行**可点**的建屏行 (在途时不可点), 有屏时每块屏选中那一行带
// 32 dp 缩略与「使用中 / 空闲」徽标. 算术在 `ScreenMenu` 的两支纯函数 (`ScreenPanelTest` 真跑),
// 这里钉接线: 谁用它们、两处文案在哪两份 strings、缩略走哪条取帧且受尺寸与 TTL 两道闸管
const screenMenu = source('../app/src/main/java/io/github/yuloong07star/luwi/ui/ScreenMenu.kt')
const menu = source('../app/src/main/java/io/github/yuloong07star/luwi/ui/PortalMenu.kt')
const thumb = source('../app/src/main/java/io/github/yuloong07star/luwi/ui/VirtualScreenPreview.kt')
const stringsEn = source('../app/src/main/res/values/strings.xml')
const stringsZh = source('../app/src/main/res/values-zh/strings.xml')
const stringOf = (xml, key) =>
  new RegExp(`<string name="${key}"[^>]*>([\\s\\S]*?)<\\/string>`, 'u').exec(xml)?.[1] ?? ''

check.run(
  '面板 0 块 · ① 空态只剩一行可点的「建一块虚拟屏」(还有额度时也留着)',
  /screens\.size < ScreenRoster\.MAX_SCREENS\) \{[\s\S]{0,400}?ScreenMenu\.createRow\(/u.test(menu)
    && menu.includes('add(Item(id = ScreenMenu.CREATE, title = create.title, enabled = create.enabled))')
    && !menu.includes('id = "none"'),
  '那一行由 `screens.size < ScreenRoster.MAX_SCREENS` 决定发不发 (4 块上限之内还能再加一块), 字与可点性都来自 createRow',
)
check.run(
  '面板 0 块 · ② 在途闸的初值必须是 false, 且卡得住的在途要自己松手',
  menu.includes('private val creating = AtomicBoolean(false)')
    && menu.includes('if (!creating.compareAndSet(false, true)) return')
    && /finally \{\s*createStartedAt = 0L\s*creating\.set\(false\)/u.test(menu)
    && /worker\.execute \{[\s\S]{0,400}?VirtualScreen\.create\(\)/u.test(menu),
  '初值写 true 会让 0 块时那一行从第一帧就「正在建…」且点不动 (compareAndSet 恒失败), 所以初值也钉住',
)
check.run(
  '面板 0 块 · ③ 在途卡住有恢复路径 (面板不会永久停在正在建)',
  menu.includes('private const val CREATE_STUCK_MS = 60_000L')
    && menu.includes('fun createPending(): Boolean')
    && /SystemClock\.uptimeMillis\(\) - at > CREATE_STUCK_MS/u.test(menu)
    && menu.includes('createPending(),')
    && source('../app/src/main/java/io/github/yuloong07star/luwi/ui/HostScreen.kt')
      .includes('PortalMenu.createPending()'),
  'createPending() 过了 CREATE_STUCK_MS 放掉标记 (建屏自己 30 s 就超时), 两处菜单都读它',
)
check.run(
  '面板 2 块 · ① 块数仍由 screen_menu_count 现算 (没有第二份块数文案)',
  menu.includes('ScreenMenu.headline(')
    && menu.includes('R.string.screen_menu_count')
    && stringOf(stringsZh, 'screen_menu_count').replace('%1$d', '2') === '虚拟屏 2 块'
    && stringOf(stringsEn, 'screen_menu_count').replace('%1$d', '2') === '2 virtual screens'
    && !menu.includes('screens_count_fmt')
    && !stringsZh.includes('screens_count_fmt')
    && !stringsEn.includes('screens_count_fmt'),
  '块数只有一份 (#52 的 screen_menu_count): F6 不许再加一套块数文案',
)
check.run(
  '面板 2 块 · ② 每块两行, 缩略按 displayId 取 (不按顺序取), 释放行不带',
  /ScreenMenu\.rows\(screens, selected\?\.displayId \?: -1\)\.forEach \{ row ->/u.test(menu)
    && menu.includes('badge = badge?.text.orEmpty()')
    && menu.includes('state = badge?.state.orEmpty()')
    && menu.includes('thumbs[row.displayId].orEmpty()')
    && menu.includes('thumb = if (row.act == ScreenMenu.Act.SELECT)')
    && !menu.includes('thumbs.values')
    && !/thumbs[^\n]*firstOrNull/u.test(menu)
    && screenMenu.includes('fun badgeOf(row: Row, busy: String, idle: String): Badge?')
    && /row\.act != Act\.SELECT -> null/u.test(screenMenu),
  '缩略必须按 displayId 取: 几块屏默认尺寸相同, 按顺序取会画出别的屏的那一张 (点错/关错屏)',
)
check.run(
  '面板 2 块 · ③ 徽标只挂在选中行, 三句文案在两份 strings 里逐字对',
  screenMenu.includes('row.on -> Badge(busy, BUSY)')
    && screenMenu.includes('else -> Badge(idle, IDLE)')
    && stringOf(stringsZh, 'screen_state_busy') === '使用中'
    && stringOf(stringsZh, 'screen_state_idle') === '空闲'
    && stringOf(stringsEn, 'screen_state_busy') === 'In use'
    && stringOf(stringsEn, 'screen_state_idle') === 'Idle'
    && stringOf(stringsZh, 'screens_create_hint') === '建一块虚拟屏'
    && stringOf(stringsZh, 'screens_creating') === '正在建…',
  '徽标文字与建屏那两句都从资源来, 两份同序 (check-strings-keys 兜底)',
)
check.run(
  '面板 2 块 · ④ 缩略: 交出去只看尺寸, 重拍才看 TTL (两个常量都钉住)',
  thumb.includes('internal object ScreenThumb')
    && thumb.includes('VirtualScreen.frameOf(screen)')
    && thumb.includes('internal const val THUMB_TTL_MS = 1_500L')
    && thumb.includes('internal const val THUMB_TARGET_PX = 96')
    && thumb.includes('internal fun thumbSized(')
    && thumb.includes('internal fun thumbFresh(')
    && thumb.includes('if (!thumbSized(cell.width, cell.height, screen)) return@forEach')
    && thumb.includes('thumbFresh(cell.width, cell.height, cell.at, screen, now, THUMB_TTL_MS)')
    && /cells\[screen\.displayId\] = Cell\(screen\.width, screen\.height, url, SystemClock\.uptimeMillis\(\)\)/u.test(thumb),
  'peek 只按尺寸认格 (静止屏的旧帧照画), warm 才按 TTL 重拍; 两个常量与"拿不到也记格子"都要在',
)
check.run(
  '面板: 球菜单那一份与抽屉同义 (同一行建屏、同一道在途闸)',
  source('../app/src/main/java/io/github/yuloong07star/luwi/ui/HostScreen.kt')
    .includes('ScreenMenu.createRow(')
    && source('../app/src/main/java/io/github/yuloong07star/luwi/ui/HostScreen.kt')
      .includes('PortalMenu.create(context)')
    && !source('../app/src/main/java/io/github/yuloong07star/luwi/ui/HostScreen.kt')
      .includes('还没有已创建的虚拟屏'),
   '两处菜单前台不同义时, 后台那颗球就没有建屏入口 (而且那句在 strings 里没有键)',
)

/* ── 反跑断言 (#F6 判据单, 2026-11-27) ─────────────────────────────────────── */
//
// 上面几节量的是**接线** (谁调谁、哪句文案在哪份 strings), 一节里往往把好几件事 `&&` 在一起 ——
// 那种断言被改宽一点 (把两件事 || 起来、把门换成恒真) 也可能照绿. 这一节反过来: **一条只钉一句**,
// 每一句都按"改成具体哪一种坏法必须变红"挑过, 改坏还能绿 = 假绿, 所以每句都单独列出、单独报红
//
// 清单 (括号里是要反跑的那一处改动):
//   ① `creating` 的初值 (false → true)
//   ② 缩略按 displayId 取 (→ `thumbs.values.firstOrNull()`)
//   ③ 缩略 TTL 1.5 s + 测试引用常量 (→ 60 s / 测试写死 `1_500L`)
//   ④ 徽标把 state 写进 `data-state` (删掉那一句)
//   ⑤ 缩略门是选中行 (→ `if (look.panel)`), 释放行与建屏行取不到缩略格
//   ⑥ 徽标门是"带字" (→ 恒真 `if (look.badge !== '' || true)`)
//   ⑦ `frameOf` 里主屏那一道早退 (删掉)

const clientJs = source('../presets/luwi-portal/lib/client.js')
const panelTest = source('../app/src/test/java/io/github/yuloong07star/luwi/ui/ScreenPanelTest.kt')

/** 从 `function name(` 到配对的 `}` (页面那几支纯函数就在这一段里) */
const sliceFn = (text, name) => {
  const start = text.indexOf(`function ${name}(`)
  if (start < 0) return ''
  let depth = 0
  for (let index = text.indexOf('{', start); index < text.length; index += 1) {
    if (text[index] === '{') depth += 1
    else if (text[index] === '}') {
      depth -= 1
      if (depth === 0) return text.slice(start, index + 1)
    }
  }
  return ''
}

const lookFn = sliceFn(clientJs, 'screenRowLook')
const rowFn = sliceFn(clientJs, 'portalRow')
const selectPattern = /var SCREEN_ROW = \/\^([^/\n]+)\$\/u/u.exec(clientJs)?.[1] ?? ''
const releasePattern = /var SCREEN_RELEASE_ROW = \/\^([^/\n]+)\$\/u/u.exec(clientJs)?.[1] ?? ''
const createRowId = /var SCREEN_CREATE_ID = '([^']*)'/u.exec(clientJs)?.[1] ?? ''
// 页面那一支真跑: 拿真实的 `screenRowLook` 与真实的三个常量算, 不是读字符串
const screenRowLook = lookFn === '' || selectPattern === '' || createRowId === ''
  ? null
  : new Function('SCREEN_ROW', 'SCREEN_RELEASE_ROW', 'SCREEN_CREATE_ID',
    `${lookFn}\nreturn screenRowLook`)(
    new RegExp(`^${selectPattern}$`, 'u'),
    new RegExp(`^${releasePattern}$`, 'u'),
    createRowId,
  )
const lookOf = (item) => (screenRowLook === null ? null : screenRowLook(item))
const chosenLook = lookOf({ id: 'screen-2', title: '开发台', on: true, thumb: 'data:image/png;base64,AA', badge: '使用中', state: 'busy' })
const releaseLook = lookOf({ id: 'screen-release-2', title: '释放 开发台' })
const createLook = lookOf({ id: 'screen-create', title: '建一块虚拟屏', enabled: true })

check.run(
  '反跑 ① 在途闸的初值是 false (改成 AtomicBoolean(true) 必须红)',
  /private val creating = AtomicBoolean\(false\)/u.test(menu) && !/AtomicBoolean\(true\)/u.test(menu),
  '初值写 true: 0 块时那一行从第一帧就是不可点的「正在建…」(compareAndSet(false, true) 恒失败), 面板再没有建屏入口',
)
check.run(
  '反跑 ② 缩略按 displayId 取 (改成 thumbs.values.firstOrNull() 必须红)',
  /thumbs\[row\.displayId\]/u.test(menu)
    && !/thumbs\.values/u.test(menu)
    && !/thumbs[\s\S]{0,60}?firstOrNull/u.test(menu),
  '几块屏默认尺寸相同: 按顺序取会画出别的屏那一张, 点错 / 关错那一块',
)
check.run(
  '反跑 ③ 缩略 TTL 钉在 1_500L, 且测试引用常量 (改成 60_000L / 测试写死 1_500L 都必须红)',
  /internal const val THUMB_TTL_MS = 1_500L/u.test(thumb)
    && /\bScreenThumb\.THUMB_TTL_MS\b/u.test(panelTest)
    && !/\b1_500L\b/u.test(panelTest),
  'TTL 改成分钟级: 缩略一拍就冻在半分钟前; 测试写死字面量: 常量被改时那条测试照样绿, 反跑就断在这里',
)
check.run(
  '反跑 ④ 徽标把 state 写进 data-state (删掉那一句必须红)',
  clientJs.includes("if (look.state !== '') badge.setAttribute('data-state', look.state)")
    && clientJs.includes("'#lwp-drawer .lwp-menu-badge[data-state=\"busy\"]{")
    && screenMenu.includes('const val BUSY = "busy"')
    && screenMenu.includes('const val IDLE = "idle"')
    && menu.includes('state = badge?.state.orEmpty()'),
  '这一句掉了徽标就退回中性色 (CSS 靠 [data-state] 上色): 三档 state 都得从这一个写口出去',
)
check.run(
  '反跑 ⑤ 缩略只挂选中行 (门改成 look.panel 必须红), 释放行 / 建屏行取不到缩略格',
  rowFn.includes('if (look.thumbSlot) {')
    && !/if \(look\.panel\) \{/u.test(rowFn)
    && lookFn.includes('thumbSlot: select,')
    && clientJs.indexOf('if (look.thumbSlot) {') < clientJs.indexOf("var thumb = h('img', 'lwp-menu-thumb')")
    && clientJs.indexOf("var thumb = h('img', 'lwp-menu-thumb')") < clientJs.indexOf("var badge = h('b', 'lwp-menu-badge'")
    && chosenLook !== null && chosenLook.thumbSlot === true
    && releaseLook !== null && releaseLook.select === false && releaseLook.thumbSlot === false
    && createLook !== null && createLook.thumbSlot === false,
  '门换成 look.panel: 释放行与建屏行也插一个空框, 整行文字右移; 释放行还带上了"这块屏"的图, 看着像能点',
)
check.run(
  '反跑 ⑥ 徽标门是"带字" (改成恒真 / 只看 badge 必须红)',
  rowFn.includes("if (look.badge !== '') {")
    && lookFn.includes("badgeSlot: badge !== '',")
    && !/if \(look\.badge !== '' \|\|/u.test(rowFn)
    && !/if \(true\)/u.test(rowFn),
  '门恒真: 释放行与建屏行尾部也多一枚空胶囊 (一个空格子), 选中那一行的徽标再也认不出是哪一块',
)
const frameOfAt = virtual.indexOf('fun frameOf(')
const frameOfEnd = virtual.indexOf('\n    fun ', frameOfAt)
const frameOfBody = frameOfAt < 0 ? '' : virtual.slice(frameOfAt, frameOfEnd < 0 ? virtual.length : frameOfEnd)
check.run(
  '反跑 ⑦ frameOf 里主屏那道早退还在 (删掉必须红)',
  /if \(screen\.displayId == MAIN_DISPLAY\) return null/u.test(frameOfBody)
    && frameOfBody.indexOf('MAIN_DISPLAY') < frameOfBody.indexOf('frames[screen.displayId]'),
  '主屏没有 FrameCache 那一格: 早退挡在取帧之前, 去掉它会去读 displayId 0 的缓存 (今天恰好是 null, 明天不是就是别人的帧)',
)

if (!check.done()) process.exit(1)
