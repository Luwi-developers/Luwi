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
  'build', 'install', 'screen', 'preview', 'back',
]

const host = await read('host-plugin/index.mjs')
const forgeDispatch = await read('app/src/main/java/io/github/yuloong07star/luwi/tool/LwForge.kt')
const plan = await read('app/src/main/java/io/github/yuloong07star/luwi/forge/ForgePlan.kt')
const build = await read('app/src/main/java/io/github/yuloong07star/luwi/channel/LwForgeBuild.kt')
const exec = await read('app/src/main/java/io/github/yuloong07star/luwi/channel/LwForgeExec.kt')
const bridge = await read('app/src/main/java/io/github/yuloong07star/luwi/channel/PrivilegedBridge.kt')
const path = await read('app/src/main/java/io/github/yuloong07star/luwi/forge/ProjectPath.kt')
const doc23 = await readIfAny(
  '../docs/Luwi-2.8.x/23-2.8.1-开发台与工坊.md',
  'docs/Luwi-2.8.x/23-2.8.1-开发台与工坊.md',
)
const docs = doc23.text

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
  /\[ 'lw_forge', new Set\(\[ 'status', 'logs' \]\) \]/.test(host)
    || /\['lw_forge', new Set\(\['status', 'logs'\]\)\]/.test(host),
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

/* ── 三、文档与目录约定 ─────────────────────────────────────────────── */

// 先单独报一条"读到了没有": 隔离工位里 ../docs 那一层不在时, 原因要落在这里,
// 而不是让整脚本 ENOENT 抛出去 (那样一条断言都没跑)
check('docs 23 读得到', docs.length > 0, true)
check(
  'docs 23 的 op 表逐行在',
  OPS.filter((op) => docs.includes(`\`${op}\``)).length,
  OPS.length,
)
check('docs 23 说清了"对齐自己写"', /对齐自己写/.test(docs), true)
const aidl = []
for (const dir of ['app']) {
  const found = await readdir(new URL(`${dir}/src/main`, root), { recursive: true }).catch(() => [])
  found.filter((name) => String(name).endsWith('.aidl')).forEach((name) => aidl.push(`${dir}/${name}`))
}
check('仓库里没有 .aidl', aidl, [])

/* ── 四、工具链下载的进度 (2.8.1 #49) ───────────────────────────────── */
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
