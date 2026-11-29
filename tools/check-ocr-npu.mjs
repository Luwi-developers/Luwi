/**
 * 端侧 OCR 的 NPU 判定与耗时口径, 以及云端那一档的四道闸 (2026-10-29 / 2026-11-29)
 *
 * 前五节是 2026-10-29 那一批"界面上看不出来"的事:
 *
 *   1. `disable_cpu_ep_fallback` 以前挂在 `if (!jit)` 下面, 而两条路都是 `jit = true` 建的 ——
 *      那个"一个算子都不许落 CPU"的保险丝从来没合上过。现在的形状必须是"strict 那一轮无条件打开,
 *      被拒再退混跑"
 *   2. 有没有 Hexagon 用 `/dev/adsprpc-smd` 判, 不用 `Build.SOC_MODEL` 那串给人看的字
 *   3. 性能票是 burst -> high_performance -> default 的阶梯, strict 是 true -> false 的两轮
 *   4. `recMs` 是识别总时间, 插件里不能再写 "per line"
 *   5. `isStrictNpu` / probe 那两处贴着界面的东西
 *
 * 第六节是 2.8.1 #55 重做之后的那四道闸, **按函数段断言**, 不再全文正则 (评审 B4 / B6):
 *
 *   - B1 台账只在特权进程内存 (`PickLedger` + binder), 没有落盘 jsonl
 *   - B2 路由没有落盘的口令, 每个请求拿票回来问应用 (`ocrSpend`), 票一次性
 *   - B3 类型白名单: 名字先判, 魔数只做一致性校验, 插件那一份也同一串
 *   - B4 `cloudAllowed` 是纯函数, `ocr()` / `ocrFile()` 都只调它, 各自一条读数
 *   - B5 台账往返有单测 (`PickLedgerTest`), 而且 `holds` 不是恒真
 *   - B6 两条分支的读数各断言一次 (`where=ocr` / `where=ocrFile`)
 *   - B7 记账只认系统选择器那两条 (`Origin.PICKER`), 开关由特权进程自己持 (2026-11-29)
 *
 * 这些都不需要设备: 代码形状错了就是错了, 真机只负责量数字
 *
 * 跑法: node tools/check-ocr-npu.mjs
 */

import { readFile } from 'node:fs/promises'

const root = new URL('../', import.meta.url)
const read = (path) => readFile(new URL(path, root), 'utf8')

const ocr = await read('app/src/main/java/io/github/yuloong07star/luwi/channel/LwOcr.kt')
const gate = await read('app/src/main/java/io/github/yuloong07star/luwi/channel/OcrGate.kt')
const files = await read('app/src/main/java/io/github/yuloong07star/luwi/channel/OcrFiles.kt')
const ledger = await read('app/src/main/java/io/github/yuloong07star/luwi/channel/PickLedger.kt')
const backend = await read('app/src/main/java/io/github/yuloong07star/luwi/channel/OcrBackend.kt')
const config = await read('app/src/main/java/io/github/yuloong07star/luwi/channel/OcrConfig.kt')
const settings = await read('app/src/main/java/io/github/yuloong07star/luwi/ui/SettingsScreen.kt')
const bridge = await read('app/src/main/java/io/github/yuloong07star/luwi/channel/PrivilegedBridge.kt')
const protocol = await read('app/src/main/java/io/github/yuloong07star/luwi/channel/LwServiceProtocol.kt')
const service = await read('app/src/main/java/io/github/yuloong07star/luwi/channel/LwPrivilegedService.kt')
const lwIn = await read('app/src/main/java/io/github/yuloong07star/luwi/tool/LwIn.kt')
const picker = await read('app/src/main/java/io/github/yuloong07star/luwi/ui/PickMediaActivity.kt')
const portalBridge = await read('app/src/main/java/io/github/yuloong07star/luwi/ui/PortalBridge.kt')
const channel = await read('app/src/main/java/io/github/yuloong07star/luwi/channel/PrivilegedChannel.kt')
const picks = await read('app/src/main/java/io/github/yuloong07star/luwi/channel/OcrPicks.kt')
const privacy = await read('docs/privacy.md')
const batchTest = await read('app/src/test/java/io/github/yuloong07star/luwi/channel/OcrBatchTest.kt')
const gateTest = await read('app/src/test/java/io/github/yuloong07star/luwi/channel/OcrGateTest.kt')
const ledgerTest = await read('app/src/test/java/io/github/yuloong07star/luwi/channel/PickLedgerTest.kt')
const filesTest = await read('app/src/test/java/io/github/yuloong07star/luwi/channel/OcrFilesTest.kt')
const plugin = await read('host-plugin/index.mjs')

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

/** 从 `val X = listOf(...)` 里把字面量按声明顺序取出来 */
function listOf(source, name) {
  const at = source.indexOf(`val ${name}`)
  if (at < 0) return null
  const body = source.slice(at, source.indexOf('\n', at))
  return [...body.matchAll(/"([a-z_]+)"/gu)].map((m) => m[1])
}

/**
 * 取一段函数体: 从 `fun name(` 那一个起到下一个 `/**` 之前 (Kotlin 里下一个成员一定带注释)
 *
 * 分段是有意的 (评审 B6): 以前两处 `reading(...)` 逐字重复, 全文正则只改一处仍全绿
 */
function segment(source, signature) {
  const at = source.indexOf(signature)
  if (at < 0) return ''
  const rest = source.slice(at + signature.length)
  const end = rest.indexOf('\n    /**')
  return end < 0 ? rest : rest.slice(0, end)
}

const ocrBody = segment(ocr, 'fun ocr(bitmap: Bitmap')
const fileBody = segment(ocr, 'fun ocrFile(file: File')
const ocrHandler = segment(bridge, '"ocr" -> {')
const uploadBody = segment(bridge, 'private fun uploadFile(')

/* ── 一、strict 保险丝真的合上 ─────────────────────────────────────────── */

check('strict 开关的判据是 `!jit || strict` (不再只看 jit)', [
  /if \(!jit \|\| strict\) \{/u.test(ocr),
  /options\.addConfigEntry\("session\.disable_cpu_ep_fallback", "1"\)/u.test(ocr),
], [true, true])

check('保险丝在 strict 分支里, 不在 `if (!jit)` 里', [
  /if \(!jit\) \{\s*\n\s*options\.addConfigEntry\("session\.disable_cpu_ep_fallback"/u.test(ocr),
], [false])

/* ── 二、Hexagon 用设备节点判 ─────────────────────────────────────────── */

check('FASTRPC 是 /dev/adsprpc-smd, 并有一次真实的存在性检查', [
  /private const val FASTRPC = "\/dev\/adsprpc-smd"/u.test(ocr),
  /File\(FASTRPC\)\.exists\(\)/u.test(ocr),
  /if \(mode != "cpu" && hexagon\)/u.test(ocr),
], [true, true, true])

/* ── 三、两条阶梯的顺序 ───────────────────────────────────────────────── */

check('性能票阶梯 burst -> high_performance -> default', [
  listOf(ocr, 'PERF_LADDER'),
], [['burst', 'high_performance', 'default']])

check('strict 两轮是 true -> false (先严格后混跑)', [
  /val STRICT_TRIES = listOf\(true, false\)/u.test(ocr),
], [true])

/* ── 四、贴着界面的两样 ──────────────────────────────────────────────── */

check('isStrictNpu 是公开方法, 设置页拿它决定标不标混跑', [
  /fun isStrictNpu\(\): Boolean = npuStrict/u.test(ocr),
  /LwOcr\.isStrictNpu\(\)/u.test(settings),
  /R\.string\.settings_ocr_mixed/u.test(settings),
], [true, true, true])

check('probe 把 strict 与 fastrpc 一起报出来', [
  /put\("strict", npuStrict\)/u.test(ocr),
  /put\("fastrpc", hasFastRpc\(\)\)/u.test(ocr),
], [true, true])

/* ── 五、recMs 是总时间, 文案不再说 per line ──────────────────────────── */

check('recMs 不再按调用次数摊平', [
  /recTotalMs \/ calls/u.test(ocr),
], [false])

check('插件按总时间 + 调用次数说', [
  /per line/u.test(plugin.slice(plugin.indexOf('function formatOcr'), plugin.indexOf('function formatOcr') + 1400)),
  /result\.recCalls/u.test(plugin),
], [false, true])

/* ── 六、2.8.1 #55 的四道闸 (按函数段断言) ───────────────────────────── */

check('B4 闸是纯函数 (OcrGate.cloudAllowed, 两个条件相与)', [
  /fun cloudAllowed\(route: Route, cloudSwitch: Boolean\): Boolean/u.test(gate),
  /= cloudSwitch && route == Route\.CLOUD/u.test(gate),
  // 旧的常量开关不许回来 (它只是把"这条边界"写成一个谁都能改的字面量)
  /allowCloud/u.test(gate + ocr),
], [true, true, false])

check('B4 ocr() 只调那一个闸, 而且闸的结果决定后端', [
  ocrBody.includes('OcrGate.cloudAllowed(options.request, switch)'),
  ocrBody.includes('LwOcr.Options') === false,
  ocrBody.includes('recognize(bitmap, options.maxLines'),
], [true, true, true])

check('B4 ocrFile() 也只调那一个闸', [
  /OcrGate\.cloudAllowed\(options\.request, (switch|cloudSwitch\(\))\)/u.test(fileBody),
  fileBody.includes('OcrBackend.read('),
], [true, true])

check('B6 ocr() 的两条分支各有一条读数, where=ocr', [
  ocrBody.includes('OcrGate.reading(OcrGate.ENGINE_LOCAL, OcrGate.Where.OCR, false'),
  // 云端那一支的读数: 引擎名与 where 都写在那一次调用里 (只断言 "ENGINE_CLOUD 出现过" 抓不住
  // "真出网却记成 local" —— 构造 Result 时那一格也叫 ENGINE_CLOUD)
  /OcrGate\.reading\(\s*OcrGate\.ENGINE_CLOUD,\s*OcrGate\.Where\.OCR,\s*false/u.test(ocrBody),
  ocrBody.includes('OcrGate.reading(OcrGate.ENGINE_LOCAL, OcrGate.Where.OCR, true'),
  ocrBody.includes('OcrGate.Where.OCR'),
], [true, true, true, true])

check('B6 ocrFile() 的读数写的是 where=ocrFile', [
  /OcrGate\.reading\(\s*OcrGate\.ENGINE_CLOUD,\s*OcrGate\.Where\.FILE,\s*false/u.test(fileBody),
  fileBody.includes('OcrGate.Where.FILE'),
  // 真出网却记成 local 的那条老路: `reading(...)` 里写死 "local" 的写法不许回来
  /reading\([^)]*"local"/u.test(ocr),
], [true, true, false])

check('B6 认字那一层不再自己写 engine 行 (一处一处写才是两条)', [
  /Log\.i\(TAG, "engine=/u.test(ocr),
], [false])

check('B6 读数带 where 与 fallback 两格', [
  /engine=\$engine cloud=\$cloud where=\$\{where\.wire\} fallback=\$\{if \(fallback\) 1 else 0\} lines=\$lines/u.test(gate),
], [true])

check('B1 台账只在特权进程内存: 服务里 private val ledger = PickLedger()', [
  /private val ledger = PickLedger\(\)/u.test(service),
  /private val admission = OcrAdmission\(ledger, cloud = /u.test(service),
  /rows\.containsKey\(/u.test(ledger),
  // 旧做法: 落盘一行就有凭证
  /picked\.jsonl/u.test(lwIn + ledger + service + bridge),
  /fun ledgered\(/u.test(lwIn),
], [true, true, true, false, false])

check('B1 挑完那一句经 binder 报过去 (LwIn → OcrPicks → pickRemember)', [
  // **有且只有一处**记账, 而且被来源挡住 (2.8.1 #56; 以前那一处是无条件的)
  [...lwIn.matchAll(/OcrPicks\.remember\(target\)/gu)].length,
  /if \(origin == Origin\.PICKER\) \{/u.test(lwIn),
  /fun put\(root: File, rawName: String, bytes: ByteArray, origin: Origin\): Result/u.test(lwIn),
  /enum class Origin \{ PICKER, STASH \}/u.test(lwIn),
  /PrivilegedChannel/.test(picks),
  /PICK_REMEMBER = IBinder\.FIRST_CALL_TRANSACTION \+ 29/u.test(protocol),
  /val told = runCatching \{ service\.pickRemember\(sha, path\) \}/u.test(picks),
], [1, true, true, true, true, true, true])

check('B7 挑图记账只认系统选择器那两条 (2.8.1 #56)', [
  // 门户 `+`: 选择器交回来的那几个 Uri → 宿主读、宿主落 → PICKER
  /LwIn\.put\(root, name, bytes, LwIn\.Origin\.PICKER\)/u.test(portalBridge),
  // 页面递上来的 base64 (拖放 / 兜底 / 表情): 落盘照旧, **不记账**
  /LwIn\.put\(Workspace\.resolve\(context\)\.directory, rawName, bytes, LwIn\.Origin\.STASH\)/u.test(portalBridge),
  // 球那侧 `+`
  /LwIn\.put\(root, name, bytes, LwIn\.Origin\.PICKER\)/u.test(picker),
  // 三处调用点都必须表态: 三条 `LwIn.put(` 就有三个 `Origin.xxx)`, 没有一处是"少给一个参数"的老写法
  [...(portalBridge + picker).matchAll(/LwIn\.put\(/gu)].length,
  [...(portalBridge + picker).matchAll(/Origin\.(PICKER|STASH)\)/gu)].length,
], [true, true, true, 3, 3])

check('B7 开关由特权进程自己持, 调用方说什么不算 (2.8.1 #56)', [
  /OCR_SWITCH = IBinder\.FIRST_CALL_TRANSACTION \+ 33/u.test(protocol),
  /fun setCloudSwitch\(on: Boolean\): Boolean/u.test(protocol),
  /fun ocrAdmit\(sha256: String\): OcrAdmission\.Grant/u.test(protocol),
  /private var cloudOn/u.test(service),
  /private var cloudKnown/u.test(service),
  /OcrAdmission\(ledger, cloud = \{ cloudKnown && cloudOn \}\)/u.test(service),
  /admission\.admit\(sha\)/u.test(service),
  // 旧写法: 报文里那一格决定放行 / 准入的形参收开关
  /admission\.admit\(sha, /u.test(service),
  /cloudSwitch = data\.readInt\(\) == 1/u.test(service),
  /fun admit\(sha: String, cloudSwitch/u.test(ledger),
  // 两条写路: 连接建成就推 + 设置里翻那一格时推
  /pushCloudSwitch\(connected\)/u.test(channel),
  /setCloudSwitch\(cloud\)/u.test(settings),
], [true, true, true, true, true, true, true, false, false, false, true, true])

check('B5 台账往返有单测, 而且 `holds` 不是恒真', [
  /fun holds\(sha: String\): Boolean = rows\.containsKey\(sha\.trim\(\)\.lowercase\(\)\)/u.test(ledger),
  /assertFalse\(ledger\.holds\(two\)\)/u.test(ledgerTest),
  /assertFalse\(restarted\.holds\(one\)\)/u.test(ledgerTest),
  // 把 holds 改成 `return true` 的那一天: 这两条必须红
  ledgerTest.includes('assertFalse(ledger.holds('),
], [true, true, true, true])

check('B2 路由没有落盘口令, 每个请求拿票回来问应用', [
  /ocr-token/u.test(plugin),
  /TOKEN_FILE/u.test(backend),
  /await lwOcrSpend\(ctx, ticket, hash\)/u.test(plugin),
  /call\('ocrSpend', \{ ticket, sha256 \}\)/u.test(plugin),
  /X-Lw-Ocr-Ticket/u.test(backend),
], [false, false, true, true, true])

check('B2 票核不上就是 403, 而且不解释', [
  /reply\(403, \{ ok: false, error: 'this request was not admitted' \}\)/u.test(plugin),
  /"ocrSpend" ->/u.test(bridge),
  /service\.ocrSpend\(ticket, sha\)/u.test(bridge),
], [true, true, true])

check('B2 一枚票只能用一次 (spend 里 remove, 单测断言第二次为假)', [
  /tickets\.remove\(ticket\)/u.test(ledger),
  /assertFalse\(admission\.spend\(grant\.ticket, one\)\)/u.test(ledgerTest),
  /assertFalse\(admission\.spend\(grant\.ticket, two\)\)/u.test(ledgerTest),
], [true, true, true])

check('B3 白名单那七族 (应用与插件同一串)', [
  [...files.matchAll(/"([a-z]+)" to Kind\.([A-Z]+)/gu)].map((m) => m[1]),
  [...plugin.match(/^const LW_OCR_EXTS = \[(.+)\]$/mu)][1]
    .split(',').map((part) => part.trim().replace(/'/gu, '')),
], [
  ['png', 'jpg', 'jpeg', 'webp', 'pdf', 'docx', 'pptx', 'xlsx'],
  ['png', 'jpg', 'jpeg', 'webp', 'pdf', 'docx', 'pptx', 'xlsx'],
])

check('B3 魔数只校验不猜 (插件不再按 zip 兜成 docx)', [
  /function lwOcrMagicOk\(/u.test(plugin),
  /: 'docx'/u.test(plugin),
  /includes\(ext\) \? ext : 'docx'/u.test(plugin),
], [true, false, false])

check('B3 选择器收窄, EXTS 不再收 zip / apk', [
  /\*\/\*/u.test(picker),
  /"zip"/u.test(lwIn.slice(lwIn.indexOf('val EXTS'), lwIn.indexOf('val EXTS') + 400)),
  /"apk"/u.test(lwIn.slice(lwIn.indexOf('val EXTS'), lwIn.indexOf('val EXTS') + 400)),
  /application\/pdf/u.test(picker),
], [false, false, false, true])

check('B3 ocrFile 先看名字与文件头, 再 readBytes', [
  fileBody.indexOf('OcrFiles.byName(file.name)') < fileBody.indexOf('file.readBytes()'),
  fileBody.indexOf('OcrFiles.check(file.name, head)') < fileBody.indexOf('file.readBytes()'),
  /OcrFiles\.HEAD_BYTES/u.test(fileBody),
], [true, true, true])

check('B3 桥上的 upload 先过白名单与台账, 再解码', [
  ocrHandler.indexOf('uploadFile(request)') > -1,
  /service\.pickQuery\(sha\)/u.test(uploadBody),
  // 取图那一段: `uploadFile` 先跑, 而且**上传那一档在桥里不解码** (解码在 ocrFile 过了闸之后)
  ocrHandler.indexOf('uploadFile(request)') < ocrHandler.indexOf('LwOcr.ocrFile('),
  /BitmapFactory/u.test(ocrHandler),
  uploadBody.indexOf('OcrFiles.byName(file.name)') < uploadBody.indexOf('pickQuery'),
], [true, true, true, false, true])

check('开关落在 $DSH_HOME/lw/ocr.json, 缺省关', [
  /const val FILE = "ocr.json"/u.test(config),
  /const val KEY_CLOUD = "cloud"/u.test(config),
  /State\(false, OcrGate\.Route\.LOCAL\.wire\)/u.test(config),
  /R\.string\.settings_ocr_cloud/u.test(settings),
], [true, true, true, true])

check('B4 单测把四行都钉住 (开关两态 × 请求档两档)', [
  /assertFalse\(OcrGate\.cloudAllowed\(OcrGate\.Route\.CLOUD, false\)\)/u.test(gateTest),
  /assertTrue\(OcrGate\.cloudAllowed\(OcrGate\.Route\.CLOUD, true\)\)/u.test(gateTest),
  /assertFalse\(OcrGate\.cloudAllowed\(OcrGate\.Route\.LOCAL, true\)\)/u.test(gateTest),
], [true, true, true])

check('B3 单测钉住"名字对而内容不对也拒"', [
  /assertFalse\(OcrFiles\.check\("a\.png", zipHead\)\.ok\)/u.test(filesTest),
], [true])

check('privacy.md 写的是有开关的云端档, 不再是"未启用"', [
  /云端 OCR（未启用）/u.test(privacy),
  /云端 OCR/u.test(privacy),
], [false, true])

check('OcrBatchTest 不再钉 allowCloud', [
  /allowCloud/u.test(batchTest),
], [false])

/* ── 收尾 ─────────────────────────────────────────────────────────────── */

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exitCode = failures === 0 ? 0 : 1
