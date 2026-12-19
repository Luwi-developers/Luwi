/**
 * 自动指令那一批的判据表 (2.5.0 批次 8)
 *
 * 这一批有五件东西**漂开了也不会当场报错**, 只会在设备上变成"它怎么没响"这种没人查得出来的样子:
 *
 *   1. **工具说明与实现两侧一致**: `lw_automation` 的 op 名单, 以及六个 `when.kind` / 两种 `then.kind`
 *      是否真的在说明里念到了 (模型是照那一份写的)
 *   2. **默认值两侧一致**: 冷却 30 分钟、每天 5 次这两句在说明里, 而 Kotlin 那两份常量是另外一份实现
 *   3. **自动指令那两个来源记号都在**: 响的那一条 (`automation`) 与设置页写规则那一条
 *      (`automation-setup`) 是两个不同的语义, 而插件只对前一个做"跳过命令表 + 新开一场"
 *   4. **桥与插件都挂了这一条工具**: 少了任何一侧都是"工具在但调不通"
 *   5. **设置页引用的字符串键两份 `strings.xml` 都有, 而且顺序一致** (`Resources.getString` 按名字
 *      取, 少一个就是 `Resources$NotFoundException`, 而它在 LazyColumn 预取时才炸)
 *   6. **冷却那个数是主人自己定的** (2026-10-09): 新建时它随提示词交给模型, 管理里还有一条**不经过
 *      模型**的直改 —— 两侧任何一侧掉了, 主人按的那个数就不算数
 *   7. **录一遍就有一条规则** (2.8.1 #15): 录了几步就该有几个子条件而且顺序不动, 轨迹不能落进规则目录
 *      (那里的 `*.json` 都会被当成规则读), 叶子只能是录制给得出的那两片, 折出来的东西还要过 `write`
 *      那道校验 —— 这四件坏了都不会当场报错, 只会变成"它怎么没响"或者"设置页多了一条 BROKEN"
 *
 * 跑法: node tools/check-automations.mjs   (不需要设备, 也不需要 host)
 */

import { readFile } from 'node:fs/promises'

import { toolBlocks } from './lib/tool-blocks.mjs'

const root = new URL('../', import.meta.url)
const read = (path) => readFile(new URL(path, root), 'utf8')

// 2.8.2 T7 把工具定义拆进 lw/{core,screen,media,feed}.mjs, 装配还在 index.mjs:
// 这一份判据要看的是"插件里有什么", 所以读合并源码, 不是只读 index.mjs
const LW_PARTS = ['core', 'screen', 'media', 'feed']
async function readHostMerged() {
  return [await read('host-plugin/index.mjs'), ...(await Promise.all(
    LW_PARTS.map((part) => read(`host-plugin/lw/${part}.mjs`)),
  ))].join('\n')
}
const plugin = await readHostMerged()
const TOOL_BLOCKS = await toolBlocks()
const rule = await read('app/src/main/java/io/github/yuloong07star/luwi/automation/AutomationRule.kt')
const engine = await read('app/src/main/java/io/github/yuloong07star/luwi/automation/AutomationEngine.kt')
const clock = await read('app/src/main/java/io/github/yuloong07star/luwi/time/LwClock.kt')
const store = await read('app/src/main/java/io/github/yuloong07star/luwi/automation/AutomationStore.kt')
const tool = await read('app/src/main/java/io/github/yuloong07star/luwi/tool/LwAutomation.kt')
const bridge = await read('app/src/main/java/io/github/yuloong07star/luwi/channel/PrivilegedBridge.kt')
const inbox = await read('app/src/main/java/io/github/yuloong07star/luwi/voice/VoiceInbox.kt')
const screen = await read('app/src/main/java/io/github/yuloong07star/luwi/ui/SettingsScreen.kt')
const zh = await read('app/src/main/res/values-zh/strings.xml')
const en = await read('app/src/main/res/values/strings.xml')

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

/** Kotlin 里 `val X = listOf("a", "b")` 那张表 */
function kotlinList(source, name) {
  const match = new RegExp(`val\\s+${name}\\s*=\\s*listOf\\(([^)]*)\\)`).exec(source)
  if (match === null) throw new Error(`在源码里找不到 ${name}`)
  return [...match[1].matchAll(/"([^"]+)"/g)].map((one) => one[1])
}

/** Kotlin 里 `const val NAME = 30` 那个数 */
function kotlinNumber(source, name) {
  const match = new RegExp(`const\\s+val\\s+${name}\\s*=\\s*(\\d+)`).exec(source)
  if (match === null) throw new Error(`在源码里找不到 ${name}`)
  return Number(match[1])
}

/** Kotlin 里 `val NAME = listOf(0, 5, ...)` 那张数表 */
function kotlinNumbers(source, name) {
  const match = new RegExp(`val\\s+${name}\\s*=\\s*listOf\\(([^)]*)\\)`).exec(source)
  if (match === null) throw new Error(`在源码里找不到 ${name}`)
  return [...match[1].matchAll(/(\d+)/g)].map((one) => Number(one[1]))
}

/** 插件里某个工具的 `enum: [...]` (从工具名那一行往后切到下一个工具) */
function pluginEnum(toolName) {
  const body = TOOL_BLOCKS.get(toolName) ?? ''
  if (body === '') throw new Error(`插件里找不到 ${toolName}`)
  const match = /enum:\s*\[([^\]]*)\]/.exec(body)
  if (match === null) throw new Error(`${toolName} 的参数表里找不到 enum`)
  return [...match[1].matchAll(/'([^']+)'/g)].map((one) => one[1])
}

/** 插件里某个工具的那一段源码 (从工具名切到下一个工具) */
function pluginBody(toolName) {
  const body = TOOL_BLOCKS.get(toolName) ?? ''
  if (body === '') throw new Error(`插件里找不到 ${toolName}`)
  return body
}

/* ── 一、op 名单 ────────────────────────────────────────────────────────── */

check(
  'lw_automation 的 op: 插件只给模型那几条 (delete 只在桥上有)',
  pluginEnum('lw_automation'),
  kotlinList(tool, 'MODEL_OPERATIONS'),
)

check(
  'lw_automation 的桥上有 delete, 而且它不在给模型的那几条里',
  [kotlinList(tool, 'OPERATIONS').includes('delete'), pluginEnum('lw_automation').includes('delete')],
  [true, false],
)

check(
  '桥与插件都挂了 automation 这一条',
  [
    bridge.includes('"automation" -> appContext'),
    plugin.includes("'lw_automation',"),
  ],
  [true, true],
)

/* ── 二、十一个叶子 kind / 两种组合 / 两种 then.kind 在说明里都念到了 ────── */

const automation = pluginBody('lw_automation')
const leaf = kotlinList(rule, 'LEAF_KINDS')
const combo = kotlinList(rule, 'COMBO_KINDS')
const watch = [...leaf, 'once']
const kinds = [...watch, ...combo]
const thenKinds = kotlinList(rule, 'THEN_KINDS')

check('十一个叶子条件是那十一个 (批次 9 加了 unlock / activity, B5-b 加了三个数据源)', leaf, [
  'notice', 'foreground', 'light', 'time', 'place', 'weather', 'unlock', 'activity',
  'calendarSoon', 'battery', 'noticeDigest',
])

check('两种组合是 all 与 any', combo, ['all', 'any'])

check('十二个监测源 = 叶子 + once, 十三个 kind = 监测源 + 组合', [
  /val WATCH_KINDS = LEAF_KINDS \+ "once"/.test(rule),
  /val WHEN_KINDS = WATCH_KINDS \+ COMBO_KINDS/.test(rule),
], [true, true])

check(
  '十三个 kind 在插件说明里逐个念到 (写成 `notice {` 这样)',
  kinds.map((kind) => automation.includes(`${kind} {`)),
  kinds.map(() => true),
)

check(
  '两种 then.kind 在插件说明里都在',
  thenKinds.map((kind) => automation.includes(`"${kind}"`)),
  thenKinds.map(() => true),
)

/* ── 三、默认值两侧一致 ────────────────────────────────────────────────── */

check(
  '冷却默认 30 分钟: Kotlin 那份与说明里那句一致',
  [
    kotlinNumber(rule, 'DEFAULT_COOLDOWN_MINUTES'),
    automation.includes('cooldownMinutes (30)'),
  ],
  [30, true],
)

check(
  '每天上限默认 5 次: Kotlin 那份与说明里那句一致',
  [
    kotlinNumber(rule, 'DEFAULT_DAILY_LIMIT'),
    automation.includes('dailyLimit (5)'),
  ],
  [5, true],
)

/* ── 四、两个来源记号 ──────────────────────────────────────────────────── */

check(
  '应用那两个来源记号都在 (响的那一条与设置页写规则那一条)',
  [
    /const val SOURCE_AUTOMATION = "automation"/.test(inbox),
    /const val SOURCE_AUTOMATION_SETUP = "automation-setup"/.test(inbox),
  ],
  [true, true],
)

/** 插件里那段投递逻辑: 两处特别处理都得在 (跳过命令表匹配 / 强制新开一场) */
const deliverStart = plugin.indexOf('async function voiceDeliver(')
const deliver = deliverStart < 0 ? '' : plugin.slice(deliverStart, plugin.indexOf('*/', deliverStart) + 2)

check(
  '插件对 automation 那一行的两处特别处理都在 (不进命令表 / 每次新开一场)',
  [
    /const automated = line\.source === 'automation'/.test(plugin),
    /const command = automated \? null : matchVoiceCommand/.test(plugin),
    /const candidates = automated \? \[\] : await voiceTargetCandidates/.test(plugin),
  ],
  [true, true, true],
)

/* ── 五、设置页引用的字符串键: 两份都在, 顺序一致 ──────────────────────── */

/** 设置页里 `R.string.settings_automation...` 那些键, 按出现顺序去重 */
const used = [...screen.matchAll(/R\.string\.(settings_automation\w*)/g)].map((one) => one[1])
const uniqueUsed = [...new Set(used)]

/** 一份 strings.xml 里这些键的出现顺序 */
function orderIn(source) {
  const names = [...source.matchAll(/<string name="(settings_automation\w*)"/g)].map((one) => one[1])
  return uniqueUsed.filter((name) => names.includes(name))
}

const missingZh = uniqueUsed.filter((name) => !zh.includes(`name="${name}"`))
const missingEn = uniqueUsed.filter((name) => !en.includes(`name="${name}"`))
check('设置页用到的键在 values-zh 里都在', missingZh, [])
check('设置页用到的键在 values 里都在', missingEn, [])
check('两份 strings.xml 里这些键的顺序一致', orderIn(zh), orderIn(en))

/** 带参数的键不许出裸 `%` (那条规矩另有 check-bare-percent.py, 这里只查这一批的新键有没有参数) */
check(
  '这一批那几个带参数的键都在 (空态 / 创建提示词 / 改一改提示词 / 状态那两行)',
  ['settings_automation_empty', 'settings_automation_create_prompt', 'settings_automation_edit_prompt',
    'settings_automation_rule_state', 'settings_automation_last']
    .map((name) => zh.includes(`name="${name}"`) && en.includes(`name="${name}"`)),
  [true, true, true, true, true],
)

/* ── 五之二、目录迁移 (2.8.0 #25) ──────────────────────────────────────── */

check('新写只落 rules/, 根目录旧规则只读兼容, 坏规则进 rejected/', [
  /const val RULES_DIRECTORY = "rules"/.test(store),
  /const val REJECTED_DIRECTORY = "rejected"/.test(store),
  /fun legacyFile\(context: Context, name: String\)/.test(store),
  /File\(rulesDirectory\(context\), fileName\(name\)\)/.test(store),
  /mergedEntries\(rulesDirectory\(context\), directory\(context\), rejectedDirectory\(context\)\)/.test(store),
  /fun existingFile\(context: Context, name: String\)/.test(store),
], [true, true, true, true, true, true])

check('坏规则复制到 rejected/, 旁边再写一份 .error.txt', [
  /const val REJECTED_ERROR_SUFFIX = "\.error\.txt"/.test(store),
  /fun copyRejected\(/.test(store),
  /copyRejected\(rejected, name, raw, problem, file\)/.test(store),
], [true, true, true])

check('坏规则在设置页能删 (点了把原件与 rejected/ 副本一起删)', [
  /if \(rule == null\)[\s\S]{0,400}broken = entry.name/.test(screen),
  screen.includes('AutomationBrokenDialog('),
  /AutomationBrokenDialog\([\s\S]{0,700}LwAutomation\.delete\(context, name\)/.test(screen),
  zh.includes('name="settings_automation_broken_delete_summary"'),
  en.includes('name="settings_automation_broken_delete_summary"'),
], [true, true, true, true, true])

check('任务空态不显示内部路径，直接提供新建入口', [
  screen.includes('R.string.dot_no_tasks') && screen.includes('R.string.settings_automation_new') && !screen.includes('LwAutomation.rulesDirectory(context).absolutePath'),
], [true])

check('插件说明写清新写目录与坏规则的去处', [
  automation.includes('DSH_HOME/automations/rules'),
  automation.includes('DSH_HOME/automations/rejected'),
  automation.includes('read-only'),
], [true, true, true])

/* ── 六、主人自己定的冷却 (2026-10-09) ─────────────────────────────────── */

check(
  '冷却那几档在 Kotlin 那一份里 (0 = 不冷却, 1440 = 一天一次)',
  kotlinNumbers(rule, 'COOLDOWN_CHOICES'),
  [0, 5, 15, 30, 60, 120, 360, 1440],
)

check(
  '新建那条提示词把主人定的冷却点名写进 cooldownMinutes',
  [
    zh.includes('cooldownMinutes: %2$d'),
    en.includes('cooldownMinutes: %2$d'),
  ],
  [true, true],
)

check(
  '管理里有一条不经过模型的直改冷却 (三层都挂上)',
  [
    screen.includes('LwAutomation.setCooldown'),
    /fun setCooldown\(context: Context, name: String, minutes: Int\)/.test(tool),
    /fun setCooldown\(context: Context, name: String, minutes: Int\)/.test(store),
    /AutomationRule\.withCooldown\(/.test(store),
  ],
  [true, true, true, true],
)

check(
  '插件说明里点明"用户给的那个数不许改成 30"',
  automation.includes('write that exact number into cooldownMinutes'),
  true,
)

check(
  '规则那一行的摘要报得出冷却 (设置页那两句都在)',
  [
    screen.includes('R.string.settings_automation_rule_cooldown'),
    screen.includes('R.string.settings_automation_rule_no_cooldown'),
  ],
  [true, true],
)

/* ── 七、一次性 once (2.7.8 批次 8) ─────────────────────────────────────── */

check('once 在监测源名单里, 而且组合不爱收它 (组合只收十一个叶子)', [
  watch.at(-1),
  /sub !in LEAF_KINDS/.test(rule),
], ['once', true])

check('插件说明里念到 once 与带时区的例子', [
  automation.includes('once {at:"2026-10-18T21:30:00+08:00"}'),
  automation.includes('fires once and then turns itself off'),
], [true, true])

check('once 的时刻必须带时区 (OffsetDateTime 解析)', [
  /OffsetDateTime\.parse/.test(clock),
  /不带时区的不收/.test(clock),
  /fun momentOf\(text: String\): Long\? = LwClock\.momentOf\(text\)/.test(rule),
], [true, true, true])

check('once 的排闹钟与自关都在引擎里', [
  /if \(whenKind == "once"\)/.test(rule),
  /private fun retireOnce\(/.test(engine),
  /retireMissedOnce/.test(engine),
  // 2026-12-05 T5 第六刀: 到点的分派从旧接收器搬进 LwJobsReceiver, 且旧文件里不许再有
  /AutomationEngine\.onOnce\(app\)/.test(await read('app/src/main/java/io/github/yuloong07star/luwi/time/LwJobsReceiver.kt')),
  !/AutomationEngine\.onOnce\(context\)/.test(await read('app/src/main/java/io/github/yuloong07star/luwi/automation/AutomationMonitors.kt')),
], [true, true, true, true, true])

check('设置页那一行念「只响一次 · 时刻」', /"只响一次 · "/.test(rule), true)

check('监测器那一行也进设置页 (两份 strings 都有)', [
  zh.includes('name="settings_automation_monitor_once"'),
  en.includes('name="settings_automation_monitor_once"'),
], [true, true])

/* ── 八、每日总上限取消 + 与主动排期共用的 30 分钟闸 (2.8.0 B4-b) ─────── */

const gate = await read('app/src/main/java/io/github/yuloong07star/luwi/tool/ProactiveGate.kt')
const proactive = await read('app/src/main/java/io/github/yuloong07star/luwi/tool/ProactiveSchedule.kt')

check('每日总次数上限取消了: saidLimit 不再出现在规则 / 设置 / 引擎 / 设置页 / 工具', [
  rule.includes('saidLimit'),
  store.includes('saidLimit'),
  engine.includes('saidLimit'),
  screen.includes('saidLimit'),
  tool.includes('saidLimit'),
], [false, false, false, false, false])

check('那本上限账也从设置与历史里删掉了', [
  store.includes('fun saidToday('),
  store.includes('SAID_LIMIT'),
  rule.includes('SAID_LIMIT'),
], [false, false, false])

check('自动指令投递走共享闸, 排期那一侧也走同一个口', [
  /ProactiveGate\.deliver\(context, now, VoiceInbox\.SOURCE_AUTOMATION\)/.test(engine),
  /ProactiveGate\.deliver\(context, LwTimeBase\.now\(\), VoiceInbox\.SOURCE_PROACTIVE\)/.test(proactive),
  /const val GAP_MINUTES = 30/u.test(gate),
  /fun open\(lastAt: Long, now: Long, gapMs: Long = GAP_MS\): Boolean/u.test(gate),
], [true, true, true, true])

/** 手动「立刻跑一次」那一段 (函数体到下一个 4 空格的收尾括号) */
const fireNowStart = engine.indexOf('fun fireNow(context: Context, name: String): String')
const fireNow = fireNowStart < 0
  ? ''
  : engine.slice(fireNowStart, engine.indexOf('\n    }', fireNowStart) + 6)

check('手动「立刻跑一次」不查也不占那笔闸账', [
  fireNow.includes('VoiceInbox.append'),
  fireNow.includes('ProactiveGate'),
  /manual = true,/.test(fireNow),
], [true, false, true])

check('静默时段那条闸还在 (B4-b ⑨ 保留)', [
  /PowerWindow\.inside\(PowerWindow\.minutesOfDay\(now\), window\) -> "quiet"/.test(engine),
  engine.includes('现在是静默时段'),
  /\.quietEnabled/.test(engine),
], [true, true, true])

/* ── 九、「且」与「或」那一批 (2.7.8 批次 9) ─────────────────────────────── */

const monitors = await read('app/src/main/java/io/github/yuloong07star/luwi/automation/AutomationMonitors.kt')
const combineTest = await read(
  'app/src/test/java/io/github/yuloong07star/luwi/automation/AutomationCombineTest.kt',
)

check('组合的形状校验在那一处, 而且与叶子共用 validateOne', [
  /private fun validateCombo\(/.test(rule),
  /conds has to hold \$COMBO_MIN_CONDS\.\.\$COMBO_MAX_CONDS/.test(rule),
  /private fun validateOne\(when_: JsonObject, kind: String\)/.test(rule),
  /problems \+= validateOne\(one, sub\)/.test(rule),
], [true, true, true, true])

check('两个常数是 2 与 5 (不许嵌套由 kind 那一支拦)', [
  kotlinNumber(rule, 'COMBO_MIN_CONDS'),
  kotlinNumber(rule, 'COMBO_MAX_CONDS'),
  /nesting an \$sub inside \$kind is not supported/.test(rule),
], [2, 5, true])

check('新鲜的三个缺省: 1800 / 120 / 300 秒', [
  kotlinNumber(rule, 'TIME_WINDOW_SECONDS'),
  kotlinNumber(rule, 'EVENT_WINDOW_SECONDS'),
  kotlinNumber(rule, 'STATE_WINDOW_SECONDS'),
  /fun windowSeconds\(kind: String, params: JsonObject\): Int/.test(rule),
], [1800, 120, 300, true])

check('combine 是纯函数, 真值表由单测钉着', [
  /fun combine\(kind: String, holds: List<Boolean>\): Boolean/.test(rule),
  combineTest.includes('combine("all"'),
  combineTest.includes('combine("any"'),
  combineTest.includes('fun nestingIsRefusedWithAWayOut'),
], [true, true, true, true])

check('引擎按"这条 trigger 与这条规则有关"过滤, 不再按 kind 一刀切', [
  /it\.enabled && it\.involves\(trigger\.kind\)/.test(engine),
  /fun involves\(kind: String\): Boolean/.test(rule),
  !/it\.whenKind == trigger\.kind \}/.test(engine),
], [true, true, true])

check('60 秒 tick: 只在有组合时跑, 熄屏不跑, 只重算状态类', [
  /private fun tickCombos\(context: Context, now: Long\)/.test(engine),
  /PowerManager::class\.java/.test(engine),
  /isInteractive == false\) return/.test(engine),
  /STATE_KINDS = setOf\("time", "light", "place", "weather", "activity", "battery", "calendarSoon"\)/.test(engine),
  /tickCombos\(context, now\)/.test(engine),
], [true, true, true, true, true])

check('命中之后把新鲜标记清一次 (同一次成立只响一声)', [
  /private fun clearFresh\(rule: AutomationRule\.Rule\)/.test(engine),
  /clearFresh\(rule\)/.test(engine),
], [true, true])

check('状态类重算用缓存, 不另开轮询', [
  /private var lastLux: Double\?/.test(engine),
  /private var lastFix: Pair<Double, Double>\?/.test(engine),
  /lastReadings = lastReadings \+ \(name to reading\)/.test(engine),
  /trigger\.lux \?: lastLux/.test(engine),
], [true, true, true, true])

check('两个读数源: 解锁广播 + 窗口事件链', [
  /Intent\.ACTION_USER_PRESENT/.test(monitors),
  /registerReceiver\([\s\S]{0,160}ACTION_USER_PRESENT[\s\S]{0,160}\)/.test(monitors),
  /unregisterReceiver\(receiver\)/.test(monitors),
  /LwAccessibility\.watchWindows \{ _, _ -> AutomationEngine\.onInteraction\(context\) \}/.test(monitors),
  /fun onUnlock\(context: Context\)/.test(engine),
  /fun onInteraction\(context: Context\)/.test(engine),
], [true, true, true, true, true, true])

check('注册成功与否按"没抛"判, 不看返回值 (它返回的是粘性 Intent, 非粘性也回 null)', [
  /\.isSuccess/.test(monitors),
  /if \(registered\)/.test(monitors),
  !/registered != null/.test(monitors),
], [true, true, true])

check('解锁那条按 EXPORTED 注册 (NOT_EXPORTED 在 API 36 上收不到 USER_PRESENT)', [
  /Context\.RECEIVER_EXPORTED/.test(monitors),
  !/RECEIVER_NOT_EXPORTED/.test(monitors),
], [true, true])

check('监测器每拍再拨一次 (无障碍是异步绑上的, 只拨一次会把动手那条永远挂空)', [
  /private fun heartbeat\(context: Context\)/.test(engine),
  /AutomationMonitors\.apply\(context, requiredMonitors\(settings\), paused\)/.test(engine),
], [true, true])

check('firstOfDay 与"最近 N 分钟在动"都能算', [
  /firstUnlockTodayAt/.test(engine),
  /lastInteractionAt/.test(engine),
  /ACTIVITY_DEFAULT_MINUTES/.test(rule),
], [true, true, true])

const titleBlock = (screen.match(/private val AutomationMonitorTitles = linkedMapOf\(([\s\S]*?)\n\)/) ?? [])[1] ?? ''
const titleKinds = [...titleBlock.matchAll(/"(\w+)" to R\.string\./g)].map((one) => one[1])
check('设置页监视器名单与十二个监测源对齐', titleKinds, watch)

check('两份 strings 都有解锁与动手那两条', [
  zh.includes('name="settings_automation_monitor_unlock"'),
  en.includes('name="settings_automation_monitor_unlock"'),
  zh.includes('name="settings_automation_monitor_activity"'),
  en.includes('name="settings_automation_monitor_activity"'),
], [true, true, true, true])

check('settings.json 的 monitors 那张表只收监测源 (组合没有自己的开关)', [
  /AutomationRule\.WATCH_KINDS\.associateWith/.test(store),
], [true])

check('status 多给"每个子条件最近一次为真"与 tick 两条读数', [
  /fun subFreshness\(rule: String\): List<SubFreshness>/.test(engine),
  /the sub-conditions of the combinations/.test(tool),
  /fun tickReadings\(\): Pair<Long, Long>/.test(engine),
  /combo tick/.test(tool),
], [true, true, true, true])

check('插件说明念清组合的三件事 (十一档 / 不许嵌套 / 老形状不动)', [
  automation.includes('The eleven condition kinds'),
  automation.includes('they do not nest'),
  automation.includes('The old single-kind shape is unchanged'),
  automation.includes('judges on **freshness**'),
  automation.includes('within:120'),
], [true, true, true, true, true])

/* ── 十、三个数据源 (2.8.0 #24 / B5-b) ─────────────────────────────────── */

const sources = await read('app/src/main/java/io/github/yuloong07star/luwi/automation/AutomationSources.kt')

check('三个数据源各自接上 (日历实例 / 电量广播 / 通知摘要缓存)', [
  /CalendarContract\.Instances\.CONTENT_URI/.test(sources),
  /ACTION_BATTERY_CHANGED/.test(monitors),
  /AutomationDigest\.remember\(digest, AutomationDigest\.entryOf\(posted\)\)/.test(engine),
], [true, true, true])

check('电量阈值只在跨过那一次命中 (叶子), 组合里的子条件一直算成立', [
  /fun shouldHit\(inside: Boolean, was: Boolean, asSub: Boolean\): Boolean/.test(sources),
  /AutomationBattery\.shouldHit\(inside, was, asSub\)/.test(engine),
  /batteryInside\[key\]/.test(engine),
], [true, true, true])

check('摘要缓存按 key 与内容去重, 有上限, 按窗口计数', [
  /fun remember\(cache: MutableMap<String, Entry>, entry: Entry\)/.test(sources),
  /it\.sameContent\(entry\)/.test(sources),
  /const val MAX_ENTRIES = 200/.test(sources),
  /fun recent\(/.test(sources),
], [true, true, true, true])

check('日程按实例读 (重复日程与 20 分钟后都能算), 同一个实例只命中一次', [
  /CalendarContract\.Instances\.CONTENT_URI/.test(sources),
  /DEFAULT_CALENDAR_MINUTES = 20/.test(rule),
  /calendarFired\[key\] == nearest\.begin/.test(engine),
  /it\.begin - now in 0\.\.within \* 60_000L/.test(engine),
], [true, true, true, true])

check('触发消息把这一次的事件证据带出去', [
  /private fun prompt\(rule: AutomationRule\.Rule, evidence: String\? = null\): String/.test(engine),
  /prompt\(rule, reason\)/.test(engine),
  /这次的条件/.test(engine),
], [true, true, true])

/*
 * 2026-11-07 主人: 「允许它自己动手」默认打开, 并把那个选项删掉 —— 于是那道总闸整个撤了,
 * `task` 那一种从此直接执行。判据钉住三件事: 字段不再存在、设置页不再有那一行、两份
 * strings.xml 也不再留着那两个键 (留着只会在下一次接回去时悄悄复活)
 */
check('「允许它自己动手」那道总闸撤了: 字段 / 判断 / 开关 / 文案四处一起走', [
  // 注释里可以提这个键 (说明它被忽略), 但 `val` 与赋值都不许再有
  !/val allowActing/.test(store),
  !/allowActing =/.test(store),
  !/\.allowActing/.test(engine),
  !/no_acting/.test(engine),
  !/settings_automation_allow_acting/.test(screen),
  !/settings_automation_allow_acting/.test(zh),
  !/settings_automation_allow_acting/.test(en),
], [true, true, true, true, true, true, true])

check('status 那一行如实说 task 自己会动手', /allowed: a task rule acts on its own/.test(tool), true)

check('旧文件里的 allowActing 只是被忽略 (那张单测在)', (await read(
  'app/src/test/java/io/github/yuloong07star/luwi/automation/AutomationStoreTest.kt',
)).includes('旧文件里的 allowActing 读进来不影响任何事'), true)

/* ── 十一、录制即得技能 (2.8.1 #15) ─────────────────────────────────────── */

/*
 * 2026-11-16 落实表 #15: 录一遍真人操作, 折成一条规则 (依据 Work2Skill 那一类"从演示里抽技能")。
 *
 * 这一节钉的是那条**一一对应**: 录了几步就该有几个子条件, 顺序不动 —— 主人拿 op=list 读回来时要能指着
 * 规则里的每一片叶子说"这一步是我点的"。其次是三处会静默坏掉的地方:
 *
 *   1. 录制轨迹落错目录 (`*.json` 在规则目录里会被当成规则读, 设置页上就多一条 BROKEN)
 *   2. 叶子不是那两片 (一次 GUI 录制给不出别的, 写错了就是一条永远不成立的规则)
 *   3. 折出来的东西没过 `write` 那道校验 (落盘的规则"从来没响过", 没人查得出来)
 */

const recorded = await read(
  'app/src/test/java/io/github/yuloong07star/luwi/tool/LwAutomationRecordTest.kt',
)

check('record 是给模型的一条 op, delete 仍然只在桥上', [
  kotlinList(tool, 'MODEL_OPERATIONS').includes('record'),
  kotlinList(tool, 'OPERATIONS').includes('record'),
  pluginEnum('lw_automation').includes('record'),
  pluginEnum('lw_automation').includes('delete'),
], [true, true, true, false])

check('三个动作都在桥上 (start / stop / cancel), 不给 action 就是 stop', [
  /"start" -> startRecording\(context\)/.test(tool),
  /"cancel" -> cancelRecording\(context\)/.test(tool),
  /"stop", "save", "finish" -> finishRecording\(context, request\)/.test(tool),
  /request\.string\("action", "stop"\)/.test(tool),
], [true, true, true, true])

check('轨迹取自无障碍那条窗口队列, 不是第二个录制器', [
  /LwAccessibility\.heard\(session\.cursor, kinds = WINDOW_KINDS\)/.test(tool),
  /private val WINDOW_KINDS = setOf\("window"\)/.test(tool),
  /put\("cursor", LwAccessibility\.latest\)/.test(tool),
  /if \(!LwAccessibility\.running\)/.test(tool),
], [true, true, true, true])

check('录制那一串不进规则目录 (它旁边那份 steps.json 也不是规则)', [
  /const val RECORDED_DIRECTORY = "recorded"/.test(tool),
  /File\(recordedDirectory\(context\), RECORDED_SESSION\)/.test(tool),
  /File\(recordedDirectory\(context\), "\$name\.steps\.json"\)/.test(tool),
  /put\("steps", buildJsonArray \{/.test(tool),
], [true, true, true, true])

check('一步换一个子条件: mapIndexed 不合并, 上限取组合那条 5', [
  /fun recordedLeaves\(steps: List<RecordedStep>\): List<JsonObject>/.test(tool),
  /steps\.mapIndexed \{ index, step ->/.test(tool),
  /steps\[index - 1\]\.packageName == step\.packageName/.test(tool),
  /steps\.take\(AutomationRule\.COMBO_MAX_CONDS\)/.test(tool),
], [true, true, true, true])

check('两片叶子就是录制给得出的那两片 (foreground / activity)', [
  /val leaf = if \(index > 0 && steps\[index - 1\]\.packageName == step\.packageName\)/.test(tool),
  /put\("kind", leaf\)/.test(tool),
  /put\("package", step\.packageName\)/.test(tool),
  /put\("withinMinutes", RECORDED_ACTIVITY_MINUTES\)/.test(tool),
  ['foreground', 'activity'].every((kind) => leaf.includes(kind)),
], [true, true, true, true, true])

check('只有一步时不套组合 (when 就是那一片叶子)', [
  /val when_ = if \(conds\.size == 1\) \{/.test(tool),
  /conds\.single\(\)/.test(tool),
  /put\("kind", "all"\)/.test(tool),
  /buildJsonArray \{ conds\.forEach \{ add\(it\) \} \}/.test(tool),
], [true, true, true, true])

check('去重按 包 + Activity + 标题 三样, 同一个窗口刷两次不算两步', [
  /fun mergeRecordedSteps\(steps: List<RecordedStep>\): List<RecordedStep>/.test(tool),
  /last\.screen == step\.screen/.test(tool),
  /last\.title == step\.title/.test(tool),
], [true, true, true])

check('折出来的那一份过 write 同一道校验, 写完让引擎重读', [
  /recordedRule\(rule, thenKind, thenLine, steps\)/.test(tool),
  /AutomationStore\.write\(context, rule, json\)/.test(tool),
  tool.includes('this recording was not accepted'),
  /AutomationEngine\.invalidate\(\)/.test(tool),
], [true, true, true, true])

check('录的那一串跟着 then.text 走 (规则响的时候还认得那几步)', [
  /put\("text", thenLine\.trim\(\) \+ "\\n" \+ recordedStepsLine\(kept\)\)/.test(tool),
  /"录的那一串: "/.test(tool),
  /fun stepTitle\(step: RecordedStep\): String/.test(tool),
], [true, true, true])

check('空手也说话: 没录到东西时讲清下一步, 并且不写规则', [
  /if \(steps\.isEmpty\(\)\) \{/.test(tool),
  tool.includes('nothing was recorded: no window came to the front'),
  tool.includes('the session stays open'),
], [true, true, true])

check('无障碍关着时 start 与 stop 都明说, 不假装录上了', [
  tool.includes('nothing can be recorded yet'),
  tool.includes('设置 -> 无障碍 -> Luwi'),
  tool.includes('so there is nothing to read back'),
], [true, true, true])

check('说明里念清三件事: 一条 op / 一步一个子条件 / 两片叶子与轨迹去处', [
  automation.includes('op=record'),
  automation.includes('every step becomes exactly one condition'),
  automation.includes('each later screen of the same app becomes activity'),
  automation.includes('recorded as <name>.steps.json'),
], [true, true, true, true])

/** 主动场那张 `lw_automation` 行放行了哪几个 op */
const actRow = ((plugin.match(/\['lw_automation', new Set\(\[([^\]]*)\]\)\]/) ?? [])[1] ?? 'record, write')

check('主动场没把 record 放行 (那张表只放只读那几条)', [
  actRow.includes('record'),
  actRow.includes('"write"'),
], [false, false])

check('单测钉着 3/3 那条对应 (三步 -> 三片叶子, 顺序不动)', [
  /class LwAutomationRecordTest/.test(recorded),
  recorded.includes('三步录成三个子条件, 顺序与叶子逐条对上'),
  /assertEquals\(3, conds\.size\)/.test(recorded),
  recorded.includes('assertEquals(listOf("foreground", "activity", "activity")'),
  /LwAutomation\.RecordedStep\(/.test(recorded),
], [true, true, true, true, true])

check('status 多一行「在录吗」, list 的空态给出录制那条路', [
  /rows \+= "recording" to \(recording\(context\)\?\.let/.test(tool),
  /nothing being recorded \(op=record action=start begins one\)/.test(tool),
  tool.includes('or record one with op=record'),
], [true, true, true])

console.log(`\n${checks - failures} / ${checks} 条通过`)
if (failures > 0) process.exit(1)
