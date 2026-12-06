/**
 * 手机应用工坊那一套的判据 (2.8.1)
 *
 * 三处必须一致, 一处漂了就是"模型以为能做, 实际调不通"或者"某一面绕开了闸":
 *
 *   1. `host-plugin` 的 `lw_forge` 工具 (参数与 op 表)
 *   2. 应用侧的 `tool/LwForge.kt` (dispatch 的 op 表) 与 `forge/ForgePlan.kt` (五步 argv 的形状)
 *   3. 文档 `23-2.8.1-开发台与工坊.md` 的那张 op 表
 *
 * 另外两条是硬规矩: **不许出现 shell 拼串** (`sh -c` / `Runtime.exec`), 以及**没有 zipalign**
 * (侧载不要求 4 字节对齐, 这一条是 2.8.1 拍的口径, 见 docs 20)
 *
 * 跑法: node tools/check-forge.mjs   (不需要设备)
 */

import { readFile, readdir } from 'node:fs/promises'

const root = new URL('../', import.meta.url)
const read = (path) => readFile(new URL(path, root), 'utf8')

/**
 * 读一份可缺的文档: 规划文档在仓库外 (`../docs`), 隔离工位里那一层可能是空的 —— 那就退回仓库
 * 自己的 `docs/`, 两边都没有回空串, 由下面那条 check 报"读不到"而不是整个脚本 ENOENT 抛出去
 * (2026-11-25 审查: 整脚本一抛, 后面几十条断言一条都不跑, 看着像"全绿"或"全红"都说不清)
 */
async function readIfAny(...paths) {
  for (const path of paths) {
    const text = await readFile(new URL(path, root), 'utf8').catch(() => null)
    if (text !== null) return { text, path }
  }
  return { text: '', path: paths[0] }
}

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

const OPS = [
  'init', 'meta', 'icon', 'status', 'logs', 'toolchain', 'create',
  'build', 'install', 'screen', 'preview', 'back', 'roots',
]

// 2.8.2 T7 把工具定义拆进 lw/{core,screen,media,feed}.mjs, 装配还在 index.mjs:
// 这一份判据要看的是"插件里有什么", 所以读合并源码, 不是只读 index.mjs
const LW_PARTS = ['core', 'screen', 'media', 'feed']
async function readHostMerged() {
  return [await read('host-plugin/index.mjs'), ...(await Promise.all(
    LW_PARTS.map((part) => read(`host-plugin/lw/${part}.mjs`)),
  ))].join('\n')
}
const host = await readHostMerged()
const forgeDispatch = await read('app/src/main/java/io/github/yuloong07star/luwi/tool/LwForge.kt')
const plan = await read('app/src/main/java/io/github/yuloong07star/luwi/forge/ForgePlan.kt')
const build = await read('app/src/main/java/io/github/yuloong07star/luwi/channel/LwForgeBuild.kt')
const exec = await read('app/src/main/java/io/github/yuloong07star/luwi/channel/LwForgeExec.kt')
const bridge = await read('app/src/main/java/io/github/yuloong07star/luwi/channel/PrivilegedBridge.kt')
const path = await read('app/src/main/java/io/github/yuloong07star/luwi/forge/ProjectPath.kt')

const workspace = await read('app/src/main/java/io/github/yuloong07star/luwi/workspace/Workspace.kt')
const pathTest = await read('app/src/test/java/io/github/yuloong07star/luwi/forge/ProjectPathTest.kt')
const devConsole = await read('app/src/main/java/io/github/yuloong07star/luwi/ui/DevConsoleActivity.kt')
/**
 * 文档 23 (`23-2.8.1-开发台与工坊.md`) 那一份
 *
 * 它**不在仓库里** —— 权威那一份住在主检出的 `D:\apk\docs\Luwi-2.8.x\`, 而工位 (隔离 checkout) 只
 * 有仓库自己。以前这里写死 `../docs/...`: 工位里解析到 `.lwtmp\sa\work\docs` 直接 ENOENT, **整份判据
 * 一条都跑不到** (exit 1), 于是回执里那行 "PASS 25/25" 在工位复现不出来。现在找不到就**只跳过那一节**
 * 并把它印出来 —— 其余二十几条照跑
 */
const DOC_CANDIDATES = [
  'docs/Luwi-2.8.x/23-2.8.1-开发台与工坊.md',
  '../docs/Luwi-2.8.x/23-2.8.1-开发台与工坊.md',
]
let docs = ''
let docsWhy = ''
for (const candidate of DOC_CANDIDATES) {
  try {
    docs = await read(candidate)
    docsWhy = ''
    break
  } catch (error) {
    docsWhy = `${candidate} 读不到 (${error.code ?? error.message})`
  }
}
/* ── 一、host 那一侧 ─────────────────────────────────────────────────── */

check('host 有 lw_forge', /name: 'lw_forge'/.test(host), true)
const enumAt = host.indexOf("enum: ['init', 'meta', 'icon'")
check('host 的 op 枚举齐 11 个', enumAt > 0, true)
const enumBody = host.slice(enumAt, host.indexOf(']', enumAt))
check(
  'host 的 op 枚举逐个对得上',
  OPS.filter((op) => enumBody.includes(`'${op}'`)).length,
  OPS.length,
)
check(
  '主动场动作表把 lw_forge 的读面登记了',
  /\[\['lw_forge', new Set\(\['status', 'logs', 'roots'\]\)\]/.test(host)
    || /\['lw_forge', new Set\(\['status', 'logs', 'roots'\]\)\]/.test(host),
  true,
)

/* ── 二、应用那一侧 ─────────────────────────────────────────────────── */

check('桥上有 forge 这条方法', /"forge" -> appContext \{ LwForge\.dispatch/.test(bridge), true)
check(
  'LwForge.dispatch 认的 op 与 host 一致',
  OPS.filter((op) => forgeDispatch.includes(`"${op}" ->`)).length,
  OPS.length,
)
check('ForgePlan 里有五步的 id', ['compile', 'link', 'javac', 'dex', 'merge', 'sign', 'badging', 'verify']
  .filter((step) => plan.includes(`"${step}"`)).length, 8)
check('ForgePlan 里没有 zipalign', /"zipalign"/.test(plan), false)
check('ForgePlan 里没有 shell 拼串', /sh -c|Runtime\.exec|ProcessBuilder/.test(plan), false)
check('LwForgeBuild 处理三种本地步骤', ['dex-merge', 'jar', 'copy']
  .filter((kind) => build.includes(`"${kind}" ->`)).length, 3)
check('LwForgeBuild 的 argv[0] 只认工具链目录', /underRoot\(File\(binary\), File\(LwForgeExec\.TOOLCHAIN_DIRECTORY\)\)/.test(build), true)
check('LwForgeExec 的清单形状有白名单', /shapeProblem/.test(exec), true)
check('装不上时把包交给系统安装器', /CompanionApk\.install\(context, apk/.test(forgeDispatch), true)
check('项目根这一层叫 app-projects', /const val PARENT = "app-projects"/.test(path), true)

/* ── 三、外置存储里的工坊项目 (2.8.1 #56) ───────────────────────────── */

const consoleUi = await read('app/src/main/java/io/github/yuloong07star/luwi/ui/DevConsoleActivity.kt')
const stringsEn = await read('app/src/main/res/values/strings.xml')
const stringsZh = await read('app/src/main/res/values-zh/strings.xml')
const rootsLogic = await read('app/src/main/java/io/github/yuloong07star/luwi/forge/ForgeRoots.kt')
const rootsTest = await read('app/src/test/java/io/github/yuloong07star/luwi/forge/ForgeRootsTest.kt')

check('host 的 op 枚举收下 roots 与 current', /enum: \[[^\]]*'roots'[^\]]*'current'/.test(host), true)
check(
  'LwForge.dispatch 认 roots 与 current',
  ['roots', 'current'].filter((op) => forgeDispatch.includes(`"${op}" ->`)).length,
  2,
)
check(
  'op=current 写 app-projects/.current',
  /File\(ForgeRoots\.markerPath\(workspace\)\)/.test(forgeDispatch)
    && /marker\.writeText\(project\.absolutePath\)/.test(forgeDispatch),
  true,
)
check('allowedRoots 读得到可移除卷', /storageVolumes/.test(path) && /isRemovable/.test(path), true)
check(
  'workspaceProblem 带默认根清单与可注入的目录探测',
  /roots: List<String> = FIXED_ROOTS/.test(path) && /exists: \(String\) -> Boolean/.test(path),
  true,
)
check(
  'workspaceProblem 拒 .. 与 app-projects 那一层',
  (/it == "\.\."|TRAVERSAL/.test(path)) && /it == PARENT/.test(path),
  true,
)
check(
  '开发台那颗钮的字符串键在中英两份里都有',
  ['dev_console_pick_root', 'dev_console_no_removable']
    .filter((key) => stringsEn.includes(`name="${key}"`) && stringsZh.includes(`name="${key}"`)).length,
  2,
)
check(
  '开发台走 Workspace.roots 与 ProjectPath.PARENT',
  /Workspace\.(roots|all)\(/.test(consoleUi) && /ProjectPath\.PARENT/.test(consoleUi),
  true,
)
check(
  'op=roots 的正文由 ForgeRoots 出 (纯函数, JVM 可验)',
  /ForgeRoots\.overview\(/.test(forgeDispatch) && /ForgeRoots\.Entry\(/.test(forgeDispatch),
  true,
)
check(
  'op=current 的记号路径走 ForgeRoots.markerPath',
  /ForgeRoots\.markerPath\(/.test(forgeDispatch) && /fun markerPath\(/.test(rootsLogic),
  true,
)
check('ForgeRoots 不引 Android', /^import android/m.test(rootsLogic), false)
check(
  'ForgeRootsTest 钉着外置根可写与记号落点',
  ['writable=true', 'ForgeRoots.selection(', 'ForgeRoots.markerPath(']
    .filter((needle) => rootsTest.includes(needle)).length,
  3,
)

/* ── 四、文档与目录约定 ─────────────────────────────────────────────── */

// 读不到就**只跳过这一节**并印出原因 (判据数也跟着少两条), 不拿一句"文档不在"把整份打成红
if (docs === '') {
  console.log(`skip docs 23 的两条: ${docsWhy} —— 那一份住在仓库外面, 工位里没有`)
} else {
  check(
    'docs 23 的 op 表逐行在',
    OPS.filter((op) => docs.includes(`\`${op}\``)).length,
    OPS.length,
  )
  check('docs 23 说清了"对齐自己写"', /对齐自己写/.test(docs), true)
}

/* ── 四、开发屏的账 (2026-11-24, 2.8.1 #52: 屏可以有多块) ──────────────── */
//
// 同一时刻只许一块屏的时代, `lw/dev/screen.json` 记一条就够 (`displayId` / `project`)。屏可以有多块
// 之后, 打开工程 B 的开发屏不该把工程 A 那条盖掉 —— 那一盖, 回头 `op=preview` 会把 A 的成品拉到 B 的
// 屏上。于是账变成一份清单, 老文件读一次迁进来, 释放一块只划掉一条。

// 先单独报一条"读到了没有": 隔离工位里 ../docs 那一层不在时, 原因要落在这里,
// 而不是让整脚本 ENOENT 抛出去 (那样一条断言都没跑)
check('docs 23 读得到', docs.length > 0, true)
check(
  'LwForge 的屏账是一份清单',
  /put\("v", 2\)/.test(forgeDispatch) && /optJSONArray\("screens"\)/.test(forgeDispatch)
    && /put\("screens"/.test(forgeDispatch),
  true,
)
// 审查: "把名册那一行改坏仍然绿" —— 所以量的是**合并那一行**本身, 不是"有没有提到 screens"
check(
  '记一块时是合并, 不是整份覆盖',
  /val records = savedScreens\(context\)\.filterNot \{ it\.optInt\("displayId", -1\) == screen\.displayId \}/
    .test(forgeDispatch),
  true,
)
check(
  '单槽时代那一份读得进来 (迁移)',
  /if \(rows == null\) \{[\s\S]{0,400}?optInt\("displayId", -1\)/.test(forgeDispatch),
  true,
)
check(
  '建屏那句话不再说"换掉了谁"',
  /换掉了 \$\{/.test(forgeDispatch),
  false,
)
check(
  '开发屏建完报的是"现在一共几块"',
  /现在一共 \$\{before \+ 1\} 块/.test(forgeDispatch),
  true,
)
check(
  '收开发屏只划掉那一条',
  /forgetScreen\(context, displayId\)/.test(forgeDispatch) && /VirtualScreen\.release\(screen\)/.test(forgeDispatch),
  true,
)
check(
  '账上那块必须现在还活着 (不再往死 id 上拉应用)',
  /live\.any \{ it\.displayId == displayId \}/.test(forgeDispatch),
  true,
)
check(
  '"开发屏开着没有"只认开发屏那一块',
  /VirtualScreen\.screens\.any \{ it\.label == LwForge\.DEV_SCREEN_NAME \}/.test(await read('app/src/main/java/io/github/yuloong07star/luwi/ui/PortalDev.kt')),
  true,
)
const aidl = []
for (const dir of ['app']) {
  const found = await readdir(new URL(`${dir}/src/main`, root), { recursive: true }).catch(() => [])
  found.filter((name) => String(name).endsWith('.aidl')).forEach((name) => aidl.push(`${dir}/${name}`))
}
check('仓库里没有 .aidl', aidl, [])

/* ── 四、开发屏的三块 (2.8.1 #F11) ─────────────────────────────────── */

/**
 * 开发屏从「一个 `key: value` 大文本 + 一颗刷新钮」改成三块: 项目卡 / 状态卡 / 动作行
 *
 * 这一节只认能真的判死的东西, 每一条都钉在"做成了"的那个形状上, 不是"出现过这个词":
 *
 * - 档位是**三元组** (phase / 徽标 / 主钮), 六组一一对应
 * - 进度条真的进了状态卡 (`addView(stepBar, …)` 在 `statusCard` 那一块里), 它的 max / progress 绑 state
 * - 卡片是 `wrap_content` + 一条**数值**下限高 (写死高会裁字; 只断言"用了这个常量"判不出被裁)
 * - `stateOf` 按两份文件的**新旧**定档, 而写者那一侧次序与之对得上 (`LwForgeBuild` 收尾先 progress 后 last-build)
 * - `step` 读数取的是 progress.json 里的总步数 (工坊 8 步), 不是写死的 5
 *
 * 真机那三张图 (空态 / 构建中 / 构建失败) 由编排侧截图, 这里的原话断言只是把徽标钉住
 */
const dev = await read('app/src/main/java/io/github/yuloong07star/luwi/ui/DevConsoleActivity.kt')
const forgeBuild = await read('app/src/main/java/io/github/yuloong07star/luwi/channel/LwForgeBuild.kt')

const DEV_STATES = [
  'dev_state_empty', 'dev_state_idle', 'dev_state_building',
  'dev_state_success', 'dev_state_failed', 'dev_state_no_access',
]
const STATE_KEY = /<string name="(dev_(?:state|action)_[a-z_]+)"/g
const stateKeys = (xml) => [...xml.matchAll(STATE_KEY)].map((m) => m[1])
const stateText = (xml, key) => (xml.match(new RegExp(`<string name="${key}">([^<]*)</string>`)) || [, ''])[1]

check(
  '六档徽标键中英两份都在, 两份键与顺序一致',
  [
    [stringsEn, stringsZh].reduce((sum, xml) => sum + DEV_STATES.filter((key) => xml.includes(`name="${key}"`)).length, 0),
    JSON.stringify(stateKeys(stringsZh)) === JSON.stringify(stateKeys(stringsEn)),
  ],
  [DEV_STATES.length * 2, true],
)
check(
  '三张图那三档的中文原话',
  ['dev_state_empty', 'dev_state_building', 'dev_state_failed'].map((key) => stateText(stringsZh, key)),
  ['没有项目', '正在构建', '构建失败'],
)
// 档位是三元组: phase / 徽标 / 主钮. 少一个字段就是某档拿别人的字或别人的钮 (失败与无权限长一样那种)
const PHASE_ACTION = [...dev.matchAll(/DevState\(\s*DevPhase\.(\w+),\s*R\.string\.(dev_state_\w+),\s*R\.string\.(dev_\w+)/g)]
  .map((m) => `${m[1]}=${m[2]}=${m[3]}`)
  .filter((triple, index, all) => all.indexOf(triple) === index)
  .sort()
check(
  '档 ↔ 徽标 ↔ 主钮 三元组一一对应 (六组)',
  PHASE_ACTION,
  [
    'BUILDING=dev_state_building=dev_console_refresh',
    'EMPTY=dev_state_empty=dev_action_open_settings',
    'FAILED=dev_state_failed=dev_action_log',
    'IDLE=dev_state_idle=dev_console_refresh',
    'NO_ACCESS=dev_state_no_access=dev_action_grant',
    'SUCCESS=dev_state_success=dev_console_refresh',
  ],
)
// 进度条只"构造"不算: 必须真的 addView 进状态卡, 且 max / progress 绑的是 state 的那两个数
const statusBlock = bodyOf(dev, 'statusCard = card()')
check(
  '进度条进了状态卡, max/progress 绑 state, 且只在构建中上屏',
  [
    /addView\(stepBar,/.test(statusBlock),
    /stepBar\.max = state\.total/.test(dev),
    /stepBar\.progress = state\.step\.coerceIn\(0, stepBar\.max\)/.test(dev),
    /stepBar\.visibility = if \(state\.phase == DevPhase\.BUILDING\) View\.VISIBLE else View\.INVISIBLE/.test(dev),
  ],
  [true, true, true, true],
)
// 等高靠 wrap_content + 数值下限高: 写死高会裁字, 只断言"用了常量"又判不出被裁
const cardBody = bodyOf(dev, 'private fun card(')
const cardMin = (dev.match(/const val CARD_HEIGHT_DP = (\d+)/) || [, ''])[1]
check(
  '卡片是 wrap_content + 数值下限高 (不写死高, 不裁 step 读数)',
  [
    cardMin,
    /minimumHeight = dp\(CARD_HEIGHT_DP\)/.test(cardBody),
    ['projectCard', 'statusCard', 'actionRow']
      .filter((name) => new RegExp(`root\\.addView\\(${name}, block\\((?:padding|dp\\(\\d+\\))\\)\\)`).test(dev)).length,
  ],
  ['104', true, 3],
)
check(
  'render() 不再整段写 body.text, 一秒一眼先比签名',
  [
    !/body\.text = lines\.joinToString/.test(dev) && !/lateinit var body: TextView/.test(dev),
    /if \(signature == lastSignature\) return/.test(dev),
  ],
  [true, true],
)
check(
  '空态那颗钮能按且落到 设置 → 开发',
  /DevPhase\.EMPTY, R\.string\.dev_state_empty, R\.string\.dev_action_open_settings\)/.test(dev)
    && /private fun openSettings\(\)/.test(dev)
    && /PortalAsk\.ask\(PortalAsk\.Target\.SETTINGS\)/.test(dev)
    && /primary\.setOnClickListener/.test(dev),
  true,
)

/** 取一个函数体 (从签名后第一个 `{` 起按大括号配平), 静态判"这一段里没有别的东西"用 */
function bodyOf(source, signature) {
  const start = source.indexOf(signature)
  if (start < 0) return ''
  let depth = 0
  for (let i = source.indexOf('{', start); i < source.length; i += 1) {
    if (source[i] === '{') depth += 1
    if (source[i] !== '}') continue
    depth -= 1
    if (depth === 0) return source.slice(source.indexOf('{', start), i + 1)
  }
  return ''
}

const stateBody = bodyOf(dev, 'fun stateOf(')
// 写者那一侧的次序必须与 stateOf 的判据对得上: 收尾先写 progress 的 done, 再写 last-build
const doneTail = forgeBuild.slice(forgeBuild.indexOf('val sha = runCatching { LwForgeExec.sha256(apk) }'))
const doneProgressAt = doneTail.indexOf('writeProgress(')
const doneLastBuildAt = doneTail.indexOf('writeLastBuild(')
check(
  'stateOf 是纯函数, 按 ok/at 定档, 且写者次序对得上 (progress 先 / last-build 后)',
  [
    stateBody.length > 0
      && !/findViewById|getString\(|\bFile\(|ForgeConsole|\bcontext\b/.test(stateBody),
    /build != null && !build\.ok && buildAt >= progressAt/.test(stateBody),
    /step != null && progressAt > buildAt/.test(stateBody),
    !/step\.index < step\.total/.test(stateBody),
    doneProgressAt >= 0 && doneLastBuildAt >= 0 && doneProgressAt < doneLastBuildAt,
  ],
  [true, true, true, true, true],
)
// 读数取的是 progress.json 里的总步数, 不是写死的数: 工坊那五步加上 badging / verify 一共 8 步
check(
  'step 读数与进度条的总步数同源于 progress.json (工坊 8 步, 不写死)',
  [
    stateText(stringsEn, 'dev_state_step'),
    stateText(stringsZh, 'dev_state_step'),
    /step\.index,\s*step\.total/.test(stateBody),
    /getString\(R\.string\.dev_state_step, state\.step, state\.total\)/.test(dev),
    ['compile', 'link', 'javac', 'dex', 'merge', 'sign', 'badging', 'verify']
      .filter((id) => plan.includes(`"${id}"`)).length,
  ],
  ['step %1$d/%2$d', 'step %1$d/%2$d', true, true, 8],
)

/* ── 五、反跑锚点 (2.8.1 #F11 判据单) ────────────────────────────────
 *
 * 上面那几条有两类洞, 都是"改坏了还是全绿":
 *
 *   1. 只查"这个词出现过", 不查**次序**与**在不在同一段里** —— 删掉 `addView(stepBar)` 仍绿
 *      (进度条只是个字段), FAILED 那档把主钮换成刷新也绿 (六档只核存在)
 *   2. 只查"用了这个常量", 不查**数值** —— `CARD_HEIGHT_DP = 0` 再删 `minimumHeight` 仍绿;
 *      把 `x/y` 的 y 写死成 5 也绿 (读数值本身没被钉)
 *
 * 这一节把每条钉到"顺序 + 同一个分支 + 数值"上, 每条都在副本里反跑验过会红 (见 #F11 判据单)
 */

/**
 * 从 marker 起切出**一个分支**, 判"这一段里 return 的是哪一档"
 *
 * 两种形状: `if (…) { … }` 取配平的那一整块 (里面可能先有一个降级分支, 例如"被杀掉降成中断"
 * 的 FAILED 之后才是 BUILDING); `when` 的 `x -> DevState(…)` 没有块, 取到下一处 `DevState(`
 * 之前
 */
function branchOf(source, marker) {
  const at = source.indexOf(marker)
  if (at < 0) return ''
  const rest = source.slice(at)
  const brace = rest.indexOf('{')
  const first = rest.indexOf('DevState(')
  if (brace >= 0 && (first < 0 || brace < first)) {
    let depth = 0
    for (let i = brace; i < rest.length; i += 1) {
      if (rest[i] === '{') depth += 1
      if (rest[i] !== '}') continue
      depth -= 1
      if (depth === 0) return rest.slice(0, i + 1)
    }
  }
  if (first < 0) return rest.slice(0, 600)
  const next = rest.indexOf('DevState(', first + 1)
  return next > 0 ? rest.slice(0, next) : rest.slice(0, 600)
}
/** 一段代码里 return 出来的档, 按出现次序 */
const phasesIn = (text) => [...text.matchAll(/DevPhase\.(\w+)/g)].map((m) => m[1])

// 状态卡四行按"徽标 → 进度条 → 读数 → 原因"上屏: 少挂 stepBar 那一行, 进度条就只是个没人画的字段
const statusLines = ['addView\\(badge,', 'addView\\(stepBar,', 'addView\\(stepLabel,', 'addView\\(reason,']
  .map((pattern) => statusBlock.search(new RegExp(pattern)))
check(
  '状态卡按上屏次序挂了徽标/进度条/读数/原因 (stepBar 真的 addView 进卡)',
  [
    statusLines.filter((at) => at >= 0).length,
    statusLines.every((at, index, all) => at >= 0 && (index === 0 || at > all[index - 1])),
  ],
  [4, true],
)

// 高度是"数值下限高": 常数本身是正数且落在设计口径 (100..112, 现在 104), 三块都走同一个 card()
const cardHeightNumber = Number(cardMin)
check(
  '卡片高度是正数且与设计口径一致 (100..112, 现 104), 而且是下限高不是写死高',
  [
    Number.isFinite(cardHeightNumber) && cardHeightNumber > 0,
    cardHeightNumber >= 100 && cardHeightNumber <= 112,
    /minimumHeight = dp\(CARD_HEIGHT_DP\)/.test(cardBody),
    !/\bheight\s*=\s*(dp\(|\d)/.test(cardBody), // 写死高就会裁 step 读数
    ['projectCard', 'statusCard', 'actionRow']
      .filter((name) => new RegExp(`^\\s*${name} = card\\(`, 'm').test(dev)).length,
  ],
  [true, true, true, true, 3],
)

// stateOf 每个输入各落自己那一档: 按**次序**取这一段 return 的档, 不是查字符串在不在
// (`progressAt > buildAt` 那一支里先有一个"被杀掉降成中断"的 FAILED, 再才是 BUILDING)
const STATE_BRANCHES = [
  ['!hasAccess', ['NO_ACCESS'], 'dev_state_no_access', 'dev_action_grant'],
  ['!hasProject', ['EMPTY'], 'dev_state_empty', 'dev_action_open_settings'],
  ['!build.ok && buildAt >= progressAt', ['FAILED'], 'dev_state_failed', 'dev_action_log'],
  ['progressAt > buildAt', ['FAILED', 'BUILDING'], 'dev_state_building', 'dev_console_refresh'],
  ['build == null ->', ['IDLE'], 'dev_state_idle', 'dev_console_refresh'],
  ['build.ok ->', ['SUCCESS'], 'dev_state_success', 'dev_console_refresh'],
  ['else ->', ['FAILED'], 'dev_state_failed', 'dev_action_log'],
]
const branchTexts = STATE_BRANCHES.map(([marker]) => branchOf(stateBody, marker))
check(
  'stateOf 每个输入落到自己那一档 (ok:false → FAILED / progress 新 → BUILDING / 写完了 → SUCCESS / 都没 → IDLE)',
  branchTexts.map(phasesIn),
  STATE_BRANCHES.map(([, phases]) => phases),
)
check(
  '每一档的徽标键与主钮键在同一分支里成对 (失败那档的主钮只能是"看日志")',
  STATE_BRANCHES.map(([, , badge, action], index) => [
    branchTexts[index].includes(`R.string.${badge}`),
    branchTexts[index].includes(`R.string.${action}`),
  ]),
  STATE_BRANCHES.map(() => [true, true]),
)

// 进度条的 y 取自 progress.json: 两个数字组都从那一行里读, 总数不是写死的 5;
// 画的进度由 bind 夹在 [0,total] 里 (越界的 index 不会把条画到外面)
const stepBody = bodyOf(dev, 'internal fun stepOf(')
const stepHead = (dev.match(/STEP_HEAD = Regex\(([^\n]*)\)/) || [, ''])[1]
const buildingBranch = branchOf(stateBody, 'progressAt > buildAt')
// 只认 BUILDING 那一个 DevState 调用里的两个数: 同一块里还有"降成中断"的 FAILED, 它也写 step.index/step.total,
// 在整块里查等于什么都没查 (y 换成 5 照样绿)
const buildingCallAt = stateBody.indexOf('R.string.dev_state_building')
const buildingCall = stateBody.slice(buildingCallAt, buildingCallAt + 260)
check(
  '进度条的 y 取自 progress.json (总数不是写死), 画的进度夹在 [0,total]',
  [
    (stepHead.match(/\\\\d\+/g) || []).length,
    /val found = parts\.firstOrNull\(\)\?\.let \{ STEP_HEAD\.find\(it\) \} \?: return null/.test(stepBody),
    /val total = found\.groupValues\[2\]\.toIntOrNull\(\)/.test(stepBody),
    /if \(total <= 0\) return null/.test(stepBody),
    /step\.index,\s*step\.total,/.test(buildingCall),
    /\btotal\s*=\s*\d+\b/.test(stateBody),
    (stateBody.match(/\bstep\.total,/g) || []).length,
    /stepBar\.max = state\.total\.coerceAtLeast\(1\)/.test(dev),
    /stepBar\.progress = state\.step\.coerceIn\(0, stepBar\.max\)/.test(dev),
  ],
  [2, true, true, true, true, false, 2, true, true],
)
check(
  'progress.json 的 total 由计划步数写 (三处都是 steps.size, 不是常量)',
  [
    [...forgeBuild.matchAll(/\.put\("total", [^)]+\)/g)].map((m) => m[0]).length,
    /\.put\("index", index \+ 1\)/.test(forgeBuild),
    /\.put\("total", steps\.size\)/.test(forgeBuild),
    /\.put\("total", \d/.test(forgeBuild),
  ],
  [3, true, true, false],
)

// 写入次序 (本轮 blocker 的根因): 收尾只有一条路 —— 先把 progress 写成 done, 再写 last-build,
// 于是成功后 last-build 一定是最新的那份; 倒过来就是"构建成功后永远正在构建"
const successStart = forgeBuild.indexOf('val sha = runCatching { LwForgeExec.sha256(apk) }')
const successEnd = forgeBuild.indexOf('val spent', successStart)
const successTail = successStart < 0 ? '' : forgeBuild.slice(successStart, successEnd < 0 ? undefined : successEnd)
check(
  '写者次序: 收尾先写 progress 的 done 再写 last-build (mtime 定档就靠这一条)',
  [
    successTail.length > 0,
    [...successTail.matchAll(/write(Progress|LastBuild)\(/g)].map((m) => m[1]),
    /\.put\("step", "done"\)/.test(successTail),
    /writeLastBuild\(\s*forge,\s*ok = true/.test(successTail),
  ],
  [true, ['Progress', 'LastBuild'], true, true],
)

/* ── 2.8.1 #56: 四个根与可移动卷 ─────────────────────────────────────── */

check(
  'Workspace 有四档, 可移动卷单列一档',
  [
    /External,\n\s+\}/.test(workspace),
    /Kind\.External/.test(workspace),
  ],
  [true, true],
)
check(
  'Workspace.all 枚举 storageVolumes 并把主卷折掉',
  [
    /fun all\(context: Context\): List<Root>/.test(workspace),
    /storageVolumes/.test(workspace),
    /volume\.isPrimary/.test(workspace),
    /putIfAbsent/.test(workspace),
  ],
  [true, true, true, true],
)
check(
  'ProjectPath 认 4+4 的卷 id, 且拒 . 与 .. 段',
  [
    /\^\/storage\/\[0-9A-Fa-f\]\{4\}-\[0-9A-Fa-f\]\{4\}/.test(path),
    /TRAVERSAL/.test(path),
    /workspacePrefixProblem/.test(path),
    /workspacePrefixProblem\(path(, roots)?\)\?\.let \{ return it \}/.test(path),
  ],
  [true, true, true, true],
)
check(
  'LwForge 的 roots 出三格读数',
  [
    /"roots" -> roots\(context\)/.test(forgeDispatch),
    /put\("kind", root\.kind\.name\.lowercase\(\)\)/.test(forgeDispatch),
    /put\("writable", writable\)/.test(forgeDispatch),
    /put\("projects", projects\)/.test(forgeDispatch),
  ],
  [true, true, true, true],
)
check(
  '四种前缀各有一条单测钉着',
  [
    'removableVolumeIsAcceptedAsAWorkspacePrefix',
    'volumeIdThatIsNotFourPlusFourIsRefused',
    'traversalSegmentsAreRefusedBeforeAnyFilesystemLookup',
    'otherPrefixesStillHaveNoWayIn',
  ].every((name) => pathTest.includes(name)),
  true,
)
check(
  '开发台空态那颗「换个存储位置」在, 且按可移除卷决定能不能点',
  [
    /dev_action_pick_root/.test(devConsole),
    /pickRoot\.isEnabled = removable > 0/.test(devConsole),
    /fun chooseRoot\(\)/.test(devConsole),
    /\.current"\)\.writeText\(dir\.absolutePath\)/.test(devConsole),
  ],
  [true, true, true, true],
)
check(
  '三个新字符串两种语言都在',
  ['dev_action_pick_root', 'dev_action_pick_root_none', 'dev_pick_root_empty']
    .every((key) => stringsEn.includes(`name="${key}"`) && stringsZh.includes(`name="${key}"`)),
  true,
)
/* ── 六、工具链下载的进度 (2.8.1 #49) ───────────────────────────────── */
//
// 主人那一句: "点击下载开发工具没有反应, 要求出现下载进度"。这件事落到可量的地方只有三件,
// 三件都得同时成立, 少一件就又回到"点了没反应":
//
//   ① **下载那一跳真的回调**: 按 1% 或 256 KB 叫一次 (不是每字节一叫, 也不是一声不响),
//      续传时从已有字节接着报
//   ② **门户那份读数齐**: 页面每 700 ms 读 `portalDev` 的 `download` 那一段画进度
//   ③ **收尾两档各有一条路**: 成了写 READY + 那一句, 没成写 FAILED + 原因

const pack = await read('app/src/main/java/io/github/yuloong07star/luwi/tool/ToolchainPack.kt')
const progress = await read('app/src/main/java/io/github/yuloong07star/luwi/tool/ToolchainProgress.kt')
const facade = await read('app/src/main/java/io/github/yuloong07star/luwi/tool/DevToolchain.kt')
const devItems = await read('app/src/main/java/io/github/yuloong07star/luwi/ui/DevItems.kt')
const portalDevSrc = await read('app/src/main/java/io/github/yuloong07star/luwi/ui/PortalDev.kt')

check('下载函数带 (downloaded, total) 回调', /onProgress: \(downloaded: Long, total: Long\) -> Unit = \{ _, _ -> \}/.test(pack), true)
check('门面把那个回调透传下去', /onProgress = onProgress/.test(facade), true)
check('设置页那一行接上了回调', /DevToolchain\.install\(context\) \{ downloaded, total ->/.test(devItems), true)
check('设置页那一行画进度条', /ToolchainBar\(percent = snapshot\.percent\)/.test(devItems), true)
check('下载循环按块喂进度 (不是一路闷到收尾)', /reporter\.feed\(written, total\)/.test(pack), true)
check(
  '节流按 1% 或 256 KB 两档',
  [progress.includes('STEP_BYTES = 256L * 1024'), progress.includes('percentOf(downloaded, total) > lastPercent')],
  [true, true],
)
// "回调被调 >= 2 次": 起手那一笔 (点下去就有 0%) 与循环里那一笔 (每 1% / 256 KB) 各算一处
check('下载里至少两处叫回调', (pack.match(/Phase\.DOWNLOADING, /g) ?? []).length >= 2, true)
check('换站也报 (解包 / 搬运)', ['Phase.UNPACKING', 'Phase.STAGING'].filter((one) => pack.includes(`emit(ToolchainProgress.${one}`)).length, 2)
check('续传从已有字节起算', /val have = if \(zip\.isFile\) zip\.length\(\) else 0L/.test(pack), true)
check('日志里那一行真机判据', pack.includes('Log.i(TAG, "Toolchain: progress'), true)

// ② 门户读数: 页面按这七个字段画 (少一个那一行就会漏字)
for (const key of ['phase', 'percent', 'downloaded', 'total', 'running', 'text', 'note']) {
  check(`门户读数里有 ${key}`, portalDevSrc.includes(`.put("${key}"`), true)
}
check('点下载先记一笔"开始了"', portalDevSrc.includes('ToolchainPack.begin("工具链 (直链)")'), true)
check('进度那一句由同一处出', portalDevSrc.includes('toolchainProgressText(context, progress)'), true)

// ③ 收尾: 成了 / 没成各有一条路 (少一条就是"下完也没有回音")
check('成了那一档写 READY', (pack.match(/ToolchainProgress\.Phase\.READY/g) ?? []).length >= 2, true)
check('没成那一档写 FAILED', (pack.match(/ToolchainProgress\.Phase\.FAILED/g) ?? []).length >= 3, true)
check('收尾那一句人话进 note', /progress\.copy\(phase = phase, note = line\)/.test(pack), true)
check('失败原因原样回给界面', /工具链包没下下来: /.test(pack), true)
// 验收要的是「结束变已安装」: 装完不靠 exit code 自说自话, 要特权侧 `installed=true` 那一份读数
check('装完认特权侧那句已就绪', /val staged = answer\.code == 0 && installedNow\(context\)/.test(pack), true)

// 2026-11-24 审查 blocker: 特权那一步在 try 之外 —— 通道掉线时异常穿出去, 读数停在 STAGING
// 且 running 仍为真, 门户那条 ticker 从此一直问, 设置页那一行也永远点不动。三道闸都要在:
//   ① install 整条有兜底 (任何一跳抛出来都收成 FAILED)
//   ② forge.stage 那一发就地 runCatching (说清是"交给特权进程"断的)
//   ③ 设置页那条协程也挡一层, 收尾时读数还在"在跑"就按失败收
check('install 整条有兜底', /installNow\(context, hosts, onProgress\)\s*\n\s*\} catch \(cancel: CancellationException\)/.test(pack), true)
check('摊开那条也有兜底', /installFromZipNow\(context, zip, onProgress\)/.test(pack), true)
check('forge.stage 就地 catch', /val answer = runCatching \{\s*\n\s*service\.linux\(/.test(pack), true)
check('掉线时收成 FAILED 并说清哪一步', pack.includes('brokeDown("交给特权进程", error)'), true)
check('设置页协程挡一层', devItems.includes('said = try {'), true)
check('收尾不许停在"在跑"', devItems.includes('if (settled.running) ToolchainProgress.Phase.FAILED else settled.phase'), true)
// 2026-11-25 审查: runCatching 会把 CancellationException 一起接住 —— 取消不能翻成"没装成"
check('两层都不吞取消', (pack.match(/catch \(cancel: CancellationException\)/g) ?? []).length >= 2, true)
check('取消原样抛回去 (下载那几跳)', pack.includes('throw cancel'), true)
check('设置页协程也不吞取消', devItems.includes('catch (cancel: CancellationException)') && devItems.includes('throw cancel'), true)

// 2026-11-25 结转的三条 (审查标 pre-existing, 都在本卡落点里):
// ① 设置页与门户两条入口同写一份 zip ② 残包之后 Range 416 死路 ③ 非 zip 的残包留着会一直死循环
check('两条入口共用一个闸', (pack.match(/if \(!beginRun\(\)\) return BUSY_LINE/g) ?? []).length >= 2, true)
check('416 当残包删掉重来', pack.includes('Range 416 at'), true)
check('非 zip 的残包当场删掉', /target\.delete\(\)\s*\n\s*throw IllegalStateException\("这不是一份 zip/.test(pack), true)
check('设置页也看进程里那一趟', devItems.includes('snapshot.running || ToolchainPack.progress.running'), true)

console.log(`\n${failures === 0 ? 'PASS' : 'FAIL'}: ${checks - failures}/${checks}`)
process.exit(failures === 0 ? 0 : 1)
