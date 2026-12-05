/**
 * 「更多设置」那一页的判据表 (2026-11-07 晚)
 *
 * 这一页的每一行都**只是数字**: 写歪一个也不会报错, 只会让"她多久唤醒一次 / 一次说几条 /
 * 什么时候该闭嘴"悄悄换了一套。所以四件事分开钉:
 *
 *   1. **缺省值与 QQ 桥接的二代仿真同一套** (`config.json → socialV2`, 值写死在这里比对) ——
 *      主人那一句是"功能与 qq 桥接里的二代仿真一致", 数不一样就等于没对上
 *   2. **读盘逐键兜底**: 缺键取缺省、越界夹进范围、类型不对取缺省 —— 一份写坏的 `sim.json`
 *      不该让唤醒停下来
 *   3. **写盘是原子的, 而且只写自己那一份** (`sim.json` 单写者; `router.json` 读-改-写)
 *   4. **检测项的所有权在探索**: 宿主 `finishExplore` 收 `checks` → `router.json`, 应用只开关与忘掉;
 *      判断层那一侧 (分数、今天提过、关掉不判) 由 `check-router.mjs` 跑
 *
 * 跑法: node tools/check-sim.mjs   (不需要设备, 也不需要 host)
 */

import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

/** T7: 工具定义搬到了 host-plugin/lw/*.mjs, 判据查「说明里有没有这句」时要把四份一起看 */
const LW_GROUPS = ['core', 'screen', 'media', 'feed']
const lwText = () => {
  try {
    return LW_GROUPS.map((g) => readFileSync(new URL(`../host-plugin/lw/${g}.mjs`, import.meta.url), 'utf8')).join('\n')
  } catch { return '' }
}


const root = new URL('../', import.meta.url)
const read = (path) => readFile(new URL(path, root), 'utf8')

const sim = await read('app/src/main/java/io/github/yuloong07star/luwi/tool/SimSetting.kt')
const checks = await read('app/src/main/java/io/github/yuloong07star/luwi/tool/RouterChecks.kt')
const tick = await read('app/src/main/java/io/github/yuloong07star/luwi/tool/RouterTick.kt')
const outbox = await read('app/src/main/java/io/github/yuloong07star/luwi/overlay/BallOutbox.kt')
const overlay = await read('app/src/main/java/io/github/yuloong07star/luwi/overlay/OverlayService.kt')
const screen = await read('app/src/main/java/io/github/yuloong07star/luwi/ui/SettingsScreen.kt')
const page = await read('app/src/main/java/io/github/yuloong07star/luwi/ui/SimSettingsScreen.kt')
const nav = await read('app/src/main/java/io/github/yuloong07star/luwi/ui/AppNav.kt')
const host = await read('host-plugin/index.mjs') + lwText()
const persona = await read('presets/agent/cordis.patch.yml')
const zh = await read('app/src/main/res/values-zh/strings.xml')
const en = await read('app/src/main/res/values/strings.xml')
const quietHours = await read('app/src/main/java/io/github/yuloong07star/luwi/tool/QuietHours.kt')
const portal = await read('presets/luwi-portal/lib/client.js')
const bridge = await read('app/src/main/java/io/github/yuloong07star/luwi/ui/PortalBridge.kt')

let failures = 0
let count = 0
function check(name, got, want) {
  count += 1
  const same = JSON.stringify(got) === JSON.stringify(want)
  if (!same) failures += 1
  console.log(
    `${same ? 'ok  ' : 'FAIL'} ${name}`
      + (same ? '' : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`),
  )
}

/** Kotlin 里 `const val NAME = 1_500_000L` 那个数 (去掉下划线与后缀) */
function kotlinConst(source, name) {
  const match = new RegExp(`const val ${name} = (-?[\\d_.]+)`).exec(source)
  if (match === null) throw new Error(`在源码里找不到 ${name}`)
  return Number(match[1].replaceAll('_', ''))
}

/* ── 一、缺省值与 QQ 桥接的 socialV2 对齐 ───────────────────────────────── */

// 期望值一律手写在这里 (不读 D:\\Mobile-AI, 换机器也要能跑): 右边注释是 qq-bridge config.json 的原键
const expected = {
  WAKE_GAP_MIN_MS: 1_500_000, // RouterTick 原来那 25 分钟
  WAKE_GAP_MAX_MS: 3_300_000, // 55 分钟
  PRE_SLEEP_WAIT_MS: 300_000, // wake.preSleepWaitMs
  SEND_BURST_MAX: 6, // send.burstMaxMessages
  SEND_GAP_MIN_MS: 1_000, // send.burstIntervalMinMs
  SEND_GAP_MAX_MS: 3_000, // send.burstIntervalMaxMs
  SEND_PER_CHAR_MS: 20, // send.gapPerCharMs
  LONG_GAP_PROBABILITY: 0.2, // send.longGapProbability
  LONG_GAP_MIN_MS: 5_000, // send.longGapMinMs
  LONG_GAP_MAX_MS: 10_000, // send.longGapMaxMs
  COOLDOWN_MS: 1_800_000, // ROUTER_DEFAULTS.cooldownMs
  CHAT_CHANCE: 0.35, // ROUTER_DEFAULTS.chatChance
  CHAT_CHANCE_STEP: 0.2, // ROUTER_DEFAULTS.chatChanceStep (2.8.1 #11)
  CHAT_AFTER_MS: 14_400_000, // ROUTER_DEFAULTS.chatAfterMs
  IGNORED_COOLDOWN_MS: 86_400_000, // ROUTER_DEFAULTS.ignoredCooldownMs
  GAME_COST: 2, // ROUTER_DEFAULTS.gameCost (2.8.1 #29)
  CALL_COST: 3, // ROUTER_DEFAULTS.callCost
  RECENT_COST: 1, // ROUTER_DEFAULTS.recentCost
}

check('缺省值逐个与 QQ 桥接 socialV2 对齐', Object.fromEntries(
  Object.keys(expected).map((name) => [name, kotlinConst(sim, name)]),
), expected)

check('宿主的 ROUTER_DEFAULTS 与这一页同一套数', [
  /cooldownMs: 30 \* 60 \* 1000,/.test(host),
  /chatChance: 0\.35,/.test(host),
  /chatChanceStep: 0\.2,/.test(host),
  /chatAfterMs: 4 \* 60 \* 60 \* 1000,/.test(host),
  /ignoredCooldownMs: 24 \* 60 \* 60 \* 1000,/.test(host),
  /preSleepWaitMs: 5 \* 60 \* 1000,/.test(host),
], [true, true, true, true, true, true])

/* ── 一之一、2026-11-20 删掉的那几格 (只写不读 / 名不符实) ──────────────── */

/*
 * 主人 2026-11-20: 「一条最多几个字」「一分钟最多说几条」「一小时最多说几条」三行删掉 —— 它们
 * 只进 `sim.json`, 宿主读出 `maxMessageChars` 却没有任何截断点, 另外两格连读者都没有;
 * 「她现在的状态 (潜水 / 活跃)」也删掉 —— 那一格唯一的作用是 `RouterTick.enabled()` 的第二个来源,
 * 界面上写着"到点就看一眼"而代码里没有这件事。这一节钉住负方向: 数据层 / 页面 / 宿主都别再长回来
 */
check('三格只有数字的开口设置删干净了 (数据层 / 页面 / 宿主都不再有)', [
  !/MAX_MESSAGE_CHARS|MAX_SEND_PER_MINUTE|MAX_SEND_PER_HOUR/.test(sim),
  !/maxMessageChars|maxPerMinute|maxPerHour/.test(sim),
  !/maxMessageChars|maxPerMinute|maxPerHour/.test(page),
  !/maxMessageChars|maxPerMinute|maxPerHour/.test(host),
  !/name="settings_sim_max_chars"/.test(zh) && !/name="settings_sim_max_chars"/.test(en),
  !/name="settings_sim_send_per_minute"/.test(zh) && !/name="settings_sim_send_per_minute"/.test(en),
  !/name="settings_sim_send_per_hour"/.test(zh) && !/name="settings_sim_send_per_hour"/.test(en),
], [true, true, true, true, true, true, true])

check('「她现在的状态」那一格删干净了 (数据层 / 页面 / 门户都不再有)', [
  !/MODE_DIVING|MODE_ACTIVE|WAKE_MODE/.test(sim),
  !/wake\.mode/.test(sim),
  !/setWakeMode/.test(sim),
  !/settings_sim_mode/.test(page),
  !/name="settings_sim_mode"/.test(zh) && !/name="settings_sim_mode"/.test(en),
  !/bySim/.test(host) && !/bySim/.test(portal),
], [true, true, true, true, true, true])

check('静默只有一份真源: sim.json 的 wake.quiet* 退役, 宿主只读 automations/settings.json', [
  !/val quietEnabled|val quietFrom|val quietTo/.test(sim),
  !/sim\?\.wake\?\.quietFrom/.test(host),
  !/sim\?\.wake\?\.quietTo/.test(host),
  /const quiet = \{ enabled: settings\?\.quiet\?\.enabled === true, from, to \}/.test(host),
  /object QuietHours/.test(quietHours),
  /base\.copy\(quietEnabled = plan\.enabled, quietWindow = window\)/.test(quietHours),
  // 门户读数那一处也算读者 (2026-11-20 差点漏掉的那一个): 走同一个接口, 不再自己解 sim.json
  /QuietHours\.read\(context\)/.test(bridge) && !/wake\?\.optString\("quietFrom"\)/.test(bridge),
], [true, true, true, true, true, true, true])


/* ── 一之二、每错过一次加 20% 那一格 (2.8.1 #11) ────────────────────────── */

/*
 * 主人 2026-11-16: "每错过一次唤醒 chatChance 加 20%(缺省基准 0.35, 上限 1.0), 任意一次开口即清零".
 * 这一节钉三件: ① 这一页的缺省与范围 (0..1) ② 落盘与读回走同一个键 ③ 写 0 时概率恒等于 chatChance,
 * 也就是"与改动前逐字一致" —— 最后一条是真跑宿主那段纯函数, 不是查字符串
 */

check('chatChanceStep 缺省 0.2, 范围 0..1, 落盘与读回走同一个键', [
  kotlinConst(sim, 'CHAT_CHANCE_STEP'),
  /val chatChanceStep: Float = Default\.CHAT_CHANCE_STEP,/.test(sim),
  /chatChanceStep = router\.float\("chatChanceStep", Default\.CHAT_CHANCE_STEP, 0f\.\.1f\)/.test(sim),
  /put\("chatChanceStep", plan\.router\.chatChanceStep\)/.test(sim),
  // 宿主从 sim.json 的 router 段读它 (缺键 / 坏值都不放进规则表, 由 ROUTER_DEFAULTS 兜底)
  /put\('chatChanceStep', sim\?\.router\?\.chatChanceStep\)/.test(host),
  // 这一页有一行能改它
  /R\.string\.settings_sim_router_chance_step\b/.test(page)
    && /settings_sim_router_chance_step_summary/.test(page),
], [0.2, true, true, true, true, true])

/** 抽宿主那段纯函数出来真跑 (`routerChatChance` 与 `ROUTER_DEFAULTS` 在同一段里) */
const chatAt = host.indexOf('const ROUTER_DEFAULTS')
const chatEnd = host.indexOf('function ballReplyPolicy', chatAt)
if (chatAt < 0 || chatEnd < 0) {
  console.error('FAIL the router block is not in host-plugin/index.mjs any more')
  process.exit(1)
}
const { routerChatChance, routerCostOf, ROUTER_DEFAULTS: HOST_ROUTER, ROUTER_COST_MAX } = new Function(
  `${host.slice(chatAt, chatEnd)}\nreturn { routerChatChance, routerCostOf, ROUTER_DEFAULTS, ROUTER_COST_MAX }`,
)()

check('宿主那侧缺省就是 0.35 起 / 每次 0.2 / 夹 1.0', [
  HOST_ROUTER.chatChance,
  HOST_ROUTER.chatChanceStep,
  [0, 1, 2, 3, 4, 5].map((n) => routerChatChance({}, n)),
], [0.35, 0.2, [0.35, 0.55, 0.75, 0.95, 1, 1]])

check('写 0 时行为与改动前逐字一致 (概率恒等于 chatChance)', [0, 1, 2, 3, 9].map(
  (n) => routerChatChance({ chatChanceStep: 0 }, n),
), [0.35, 0.35, 0.35, 0.35, 0.35])

/* ── 一之三、打扰成本那三档 (2.8.1 #29) ─────────────────────────────────── */

/*
 * 主人那一句: "判断层加一档打扰成本: 压得住的事不必这一刻说". 这一页给三个 0..3 的格子, 宿主
 * 判断层按它扣分 (`routerCostOf`). 这一节钉三件:
 *   ① 缺省值 (2 / 3 / 1) 与宿主 `ROUTER_DEFAULTS` 是同一套数
 *   ② 落盘与读回走同一个键, 范围 0..3 (写 9 就夹回 3)
 *   ③ 宿主那一侧真跑一遍: 写 9 进来, 读到的成本是 3 (不是 9, 也不是 0)
 */

check('三档成本缺省 2 / 3 / 1, 范围 0..3', [
  kotlinConst(sim, 'GAME_COST'),
  kotlinConst(sim, 'CALL_COST'),
  kotlinConst(sim, 'RECENT_COST'),
  /val INTERRUPT_COST_RANGE = 0\.\.3/.test(sim),
], [2, 3, 1, true])

check('宿主那侧是同一套数 (缺省 2 / 3 / 1, 封顶 3)', [
  HOST_ROUTER.gameCost,
  HOST_ROUTER.callCost,
  HOST_ROUTER.recentCost,
  ROUTER_COST_MAX,
], [2, 3, 1, 3])

check('三个格子写进 sim.json 的 interrupt 段, 读回时夹进范围', [
  /data class Interrupt\(\s*val gameCost: Int = Default\.GAME_COST,\s*val callCost: Int = Default\.CALL_COST,\s*val recentCost: Int = Default\.RECENT_COST,\s*\)/.test(sim),
  /gameCost = interrupt\.int\("gameCost", Default\.GAME_COST, INTERRUPT_COST_RANGE\)/.test(sim),
  /callCost = interrupt\.int\("callCost", Default\.CALL_COST, INTERRUPT_COST_RANGE\)/.test(sim),
  /recentCost = interrupt\.int\("recentCost", Default\.RECENT_COST, INTERRUPT_COST_RANGE\)/.test(sim),
  /put\("interrupt", buildJsonObject \{/.test(sim),
  /put\("gameCost", plan\.interrupt\.gameCost\)/.test(sim),
  /put\("callCost", plan\.interrupt\.callCost\)/.test(sim),
  /put\("recentCost", plan\.interrupt\.recentCost\)/.test(sim),
  // 宿主从 sim.json 的 interrupt 段读它 (缺键 / 坏值都不放进规则表, 由 ROUTER_DEFAULTS 兜底)
  /put\('gameCost', sim\?\.interrupt\?\.gameCost\)/.test(host),
  /put\('callCost', sim\?\.interrupt\?\.callCost\)/.test(host),
  /put\('recentCost', sim\?\.interrupt\?\.recentCost\)/.test(host),
], [true, true, true, true, true, true, true, true, true, true, true])

check('写 9 夹回 3 (真跑宿主那段: 9 进来读到的成本是 3)', [
  routerCostOf({
    now: 0,
    usage: { today: [], foreground: { pkg: 'com.tencent.tmgp.sgame' } },
  }, { gameCost: 9 }).cost,
  routerCostOf({ now: 600_000, lastSpokenAt: 1 }, { recentCost: 99 }).cost,
], [3, 3])

check('这一页有三行能改它 (游戏 / 通话 / 刚说过话), 摆在判断层那张卡里', [
  /R\.string\.settings_sim_interrupt_game\b/.test(page),
  /settings_sim_interrupt_game_summary/.test(page),
  /R\.string\.settings_sim_interrupt_call\b/.test(page),
  /settings_sim_interrupt_call_summary/.test(page),
  /R\.string\.settings_sim_interrupt_recent\b/.test(page),
  /settings_sim_interrupt_recent_summary/.test(page),
  /settings_sim_interrupt_note/.test(page),
  /SimSetting\.INTERRUPT_COST_RANGE/.test(page),
  // 与判断层那几个阈值同一张卡 (这一页仍是四段, 不另起一组)
  page.indexOf('settings_sim_interrupt_note') > page.indexOf('settings_sim_router_ignored'),
  page.indexOf('settings_sim_interrupt_note') < page.indexOf('settings_sim_sticker_group'),
  !page.includes('settings_sim_interrupt_group'),
], [true, true, true, true, true, true, true, true, true, true, true])

// 2026-11-10 主人: "那两个设置应该由探索或主动对话时自己决定" —— 游戏线 / 提前天数从这一页搬走,
// 改由 `router.json.rules` 写; 这两条负断言钉住"界面与数据层都不再回潮", 并确认老 sim.json 不再盖住它
check('两把尺子不再在 SimSetting 与这一页里', [
  !/gameMinutes/.test(sim),
  !/wishDays/.test(sim),
  !/settings_sim_router_game/.test(page),
  !/settings_sim_router_wish/.test(page),
  !/name="settings_sim_router_game"/.test(zh) && !/name="settings_sim_router_game"/.test(en),
  !/name="settings_sim_router_wish"/.test(zh) && !/name="settings_sim_router_wish"/.test(en),
  !/name="settings_sim_unit_days"/.test(zh) && !/name="settings_sim_unit_days"/.test(en),
], [true, true, true, true, true, true, true])

check('宿主不再从 sim.json 读这两把尺子, 而给她留了两个写入口', [
  !/put\('gameMinutes', sim\?\.router\?\.gameMinutes\)/u.test(host),
  !/put\('appMinutes', sim\?\.router\?\.appMinutes\)/u.test(host),
  !/put\('wishDays', sim\?\.router\?\.wishDays\)/u.test(host),
  /const ROUTER_RULE_RANGES = Object\.freeze\(\{/u.test(host),
  /function normalizeRouterRules\(input\)/u.test(host),
  /async function writeRouterRules\(rules\)/u.test(host),
  // 2.8.1 #10: 尺子改名 appMinutes (旧名 gameMinutes 只作只读迁移的入口)
  /appMinutes: args\?\.appMinutes,\s*gameMinutes: args\?\.gameMinutes,\s*wishDays: args\?\.wishDays/u.test(host),
  /exploreRulesWrite\(args\?\.rules\)/u.test(host),
], [true, true, true, true, true, true, true, true])

/* ── 二、读盘逐键兜底 ───────────────────────────────────────────────────── */

check('读法逐键兜底: 缺键 / 越界 / 坏类型都落到缺省或范围里', [
  /fun planFrom\(root: JsonObject\?\): Plan/.test(sim),
  /private fun JsonObject\?\.bool\(key: String, fallback: Boolean\)/.test(sim),
  /private fun JsonObject\?\.int\(key: String, fallback: Int, range: IntRange\)/.test(sim),
  /\.coerceIn\(range\.first, range\.last\)/.test(sim),
  /private fun JsonObject\?\.long\(key: String, fallback: Long, range: LongRange\)/.test(sim),
  /private fun JsonObject\?\.float\(/.test(sim),
], [true, true, true, true, true, true])

check('两个 gap 反过来写也能用 (小的一律当最短)', [
  /gapMinMs = minOf\(gapMin, gapMax\)/.test(sim),
  /gapMaxMs = maxOf\(gapMin, gapMax\)/.test(sim),
], [true, true])

/* ── 三、写盘 ───────────────────────────────────────────────────────────── */

check('sim.json 是原子写 (temporary + rename, 失败退直接写)', [
  /val temporary = File\(target\.parentFile, "\$\{target\.name\}\.tmp"\)/.test(sim),
  /temporary\.renameTo\(target\)/.test(sim),
], [true, true])

check('router.json 那一侧是读-改-写, 只替换 checks 这一项', [
  /root\.forEach \{ \(key, value\) -> if \(key != "checks"\) put\(key, value\) \}/.test(checks),
  /val temporary = File\(target\.parentFile, "\$\{target\.name\}\.tmp"\)/.test(checks),
  /fun setEnabled\(context: Context, id: String, on: Boolean\): Boolean/.test(checks),
  /fun drop\(context: Context, id: String\): Boolean/.test(checks),
], [true, true, true, true])

/* ── 四、接线: 时机与节奏 ───────────────────────────────────────────────── */

check('唤醒的间隔读 sim.json (不传就用原来那 25~55 分钟)', [
  /fun gapFor\(roll: Float, minMs: Long = MIN_GAP_MS, maxMs: Long = MAX_GAP_MS\): Long/.test(tick),
  /plan\?\.gapMinMs \?: MIN_GAP_MS/.test(tick),
  /plan\?\.gapMaxMs \?: MAX_GAP_MS/.test(tick),
], [true, true, true])

check('分条的停顿与条数读 sim.json', [
  /fun limitOf\(send: SimSetting\.Send\): Int/.test(outbox),
  /fun gapFor\(\s*text: String,\s*send: SimSetting\.Send = SimSetting\.Send\(\),\s*roll: Float = 0f,\s*\): Long/.test(outbox),
  /longGapProbability/.test(outbox),
  /BallOutbox\.limitOf\(simSend\(\)\)/.test(overlay),
  /BallOutbox\.gapFor\(item\.text, simSend\(\), kotlin\.random\.Random\.nextFloat\(\)\)/.test(overlay),
], [true, true, true, true, true])

/* ── 五、检测项的所有权在探索 ───────────────────────────────────────────── */

check('宿主收 checks 并写进 router.json (finishExplore 那一条路)', [
  /const askedChecks = Array\.isArray\(args\?\.checks\) \? args\.checks : \[\]/.test(host),
  /async function exploreChecksWrite\(list\)/.test(host),
  /const ROUTER_CHECKS_MAX = 12/.test(host),
  /await writeRouterJson\(path, \{ \.\.\.state, v: 1, checks: kept \}\)/.test(host),
  (host.match(/exploreChecksWrite\(askedChecks\)/gu) ?? []).length >= 2,
], [true, true, true, true, true])

check('主人关掉的那一条不会被下一次探索重新打开', /enabled: merged\[at\]\?\.enabled !== false/.test(host), true)

check('判断层读了 checks 与那份"今天提过"的账', [
  /checks: Array\.isArray\(state\?\.checks\) \? state\.checks : \[\]/.test(host),
  /checksSaid: state\?\.checksSaid && typeof state\.checksSaid === 'object'/.test(host),
  // 2026-11-10: 命中回 `{ fact, key }` —— 键跟着走, 事件型那一条是"一次发生一个键"
  /const hit = routerCheckHit\(one, input, now\)/.test(host),
  /if \(String\(\(input\?\.checksSaid \?\? \{\}\)\[id\] \?\? ''\) === hit\.key\) continue/.test(host),
  /kind: 'check',/.test(host),
  /score: 3,/.test(host),
], [true, true, true, true, true, true])

check('三个分数顺序: 游戏 5 > 未了的事 4 > 探索的检测项 3 > 随口一句 2', [
  /score: 5,/.test(host),
  /score: 4,/.test(host),
  /score: 3,/.test(host),
  /score: 2,/.test(host),
], [true, true, true, true])

check('探索的 persona 交第三样 (checks), 三种判法, 没有就写理由', [
  persona.includes('收尾时写三样'),
  persona.includes('checks:'),
  // 2026-11-10 (方案 C): 从"允许交"改成"默认要交", 并且"没有"要留下理由
  persona.includes('至少交一条你最有把握的'),
  persona.includes('为什么没有'),
  persona.includes('{"kind":"usage"'),
  persona.includes('{"kind":"time"}'),
  persona.includes('{"kind":"event"'),
], [true, true, true, true, true, true, true])

check('工具面的参数表也有 checks', [
  /checks: \{/.test(host),
  /finish only: at least one \(at most 3\) thing the judgement layer should watch/.test(host),
  /checks: args\?\.checks,/.test(host),
], [true, true, true])

/* ── 六、页面与入口 ─────────────────────────────────────────────────────── */

check('活动段末尾有一行「更多设置」, 点它弹窗 (不是一个二级页)', [
  /R\.string\.settings_activity_more/.test(screen),
  /SimSettingsDialog\(onDismiss = \{ simOpen = false \}\)/.test(screen),
  /var simOpen by remember \{ mutableStateOf\(false\) \}/.test(screen),
  // 说明是静态那句: 读文件的句子在"从那一层回来"时会停在旧值 (2026-11-07 真机上量到过)
  /summary = stringResource\(R\.string\.settings_activity_more_summary\)/.test(screen),
  // 二级页那条路由已经撤了
  !/data object SimSettings : Screen/.test(nav),
  !/entry<Screen\.SimSettings>/.test(nav),
  !/push\(Screen\.SimSettings\)/.test(screen),
], [true, true, true, true, true, true, true])

check('路由里没有它 (弹窗不吃路由那一层)', [
  !/data object SimSettings : Screen/.test(nav),
  !/entry<Screen\.SimSettings>/.test(nav),
], [true, true])

// 2026-11-10 去群味 (方案 `Luwi-更多设置去群味-方案-2026-11-10.md`): 只剩四组, 那两整段死键已撤
/** 这一页那一批文案 (`settings_sim_*` 与入口那一句), 顺序判据与负断言都只查这一段 */
const simLines = (text) => text
  .split('\n')
  .filter((line) => line.includes('name="settings_sim_') || line.includes('name="settings_activity_more'))
  .join('\n')
check('活动板块六组: 设置页仍是 SIM_GROUPS 那四组, 判断面板多收一组 affect', [
  /private val SIM_GROUPS = listOf\("wake", "send", "router", "sticker"\)/u.test(page),
  // 2026-11-21 主人 07:17 拍板第 ③ 条: 情绪与关系那五格只进门户判断面板, 不进设置页
  /private val ACTIVITY_GROUPS = listOf\("explore", "proactive"\) \+ SIM_GROUPS \+ listOf\("affect"\)/u
    .test(page),
  /!withActivity -> SIM_GROUPS/u.test(page),
  // 判断面板吃下活动里除探索之外的全部 (六组), 探索面板仍只看一组
  /else -> ACTIVITY_GROUPS\.filter \{ it != "explore" \}/u.test(page),
  /focus\.trim\(\) == "explore" -> listOf\("explore"\)/u.test(page),
], [true, true, true, true, true])

check('判断面板那六组都在 (wake / send / router / sticker / proactive / affect), 检测项只读 + 开关 + 忘掉', [
  page.includes('settings_sim_wake_group'),
  page.includes('settings_sim_send_group'),
  page.includes('settings_sim_router_group'),
  // 2026-11-10 主人: "在设置活动的更多设置版块里加表情包图片上限设置"
  page.includes('settings_sim_sticker_group'),
  // 2026-11-20 方案 §9: 最后一组「情绪与关系」
  page.includes('settings_sim_affect_group'),
  page.includes('ProactiveItems()'),
  // 2.8.1 #29 的打扰成本不另起一段: 它落在判断层那张卡里 (见上面那一节)
  !page.includes('settings_sim_interrupt_group'),
  !page.includes('settings_sim_wait_group'),
  !page.includes('settings_sim_context_group'),
  /RouterChecks\.setEnabled\(context, one\.id, on\)/.test(page),
  /RouterChecks\.drop\(context, one\.id\)/.test(page),
], [true, true, true, true, true, true, true, true, true, true, true])

// 防回潮: 那 14 项的名字一个都不许再出现在数据层与页面里 (写回来 = 又长了群味)
check('数据层与页面里不再有群味那 14 项的名字', [
  !/anyMessage/.test(sim) && !/anyMessage/.test(page),
  !/questionTrigger/.test(sim) && !/questionTrigger/.test(page),
  !/wakeMessageLimit/.test(sim) && !/wakeMessageLimit/.test(page),
  !/defaultMs/.test(sim) && !/defaultMs/.test(page),
  !/nameTrigger/.test(sim) && !/nameTrigger/.test(page),
  !/noActionLimit/.test(sim) && !/noActionLimit/.test(page),
  !/data class Wait\(/.test(sim) && !/data class ContextSize\(/.test(sim),
], [true, true, true, true, true, true, true])

// 第一段标题已从「潜水与唤醒」改成「主动程度」(只改值不动键); "Diving and waking" 那种群味长句不该
// 再出现在这一页的文案里 —— 上面那一大段「唤醒词」是另一件事, 不在这条判据的范围里
//
// **2026-11-13 改口**: 主人把主动场那一下统一叫「唤醒」("敲钟改成唤醒"), 于是「唤醒」这个词本身不再
// 算群味词 (原来那条 `!simLines(zh).includes('唤醒')` 与本次口径直接冲突, 以主人这一句为准撤掉);
// 留着的仍是那句英文长句与第一段的标题
check('这一页的文案里没有 Diving and waking 那种群味长句', [
  !simLines(en).includes('Diving and waking'),
  zh.includes('<string name="settings_sim_wake_group">主动程度</string>'),
  en.includes('<string name="settings_sim_wake_group">How active she is</string>'),
  zh.includes('<string name="settings_activity_more_summary">节奏 / 静默 / 判断层 / 表情</string>'),
  en.includes('<string name="settings_activity_more_summary">Pacing, quiet hours, decision layer, stickers</string>'),
], [true, true, true, true, true])

// 那一格的落盘与读回 (2026-11-10): 写 `sim.json` 的 `sticker.maxMb` / `maxCount` / `everyN`,
// 读的时候夹进各自范围。`everyN` 是 2026-11-15 加的"多久贴一张" (主人: 发得太少)
check('表情那三格写进 sim.json 的 sticker.maxMb / maxCount / everyN, 读回时夹进范围', [
  /val STICKER_MB_RANGE = 1\.\.20/.test(sim),
  /val STICKER_COUNT_RANGE = 20\.\.500/.test(sim),
  /val STICKER_EVERY_RANGE = 0\.\.20/.test(sim),
  /data class Sticker\(\s*val maxMb: Int = Default\.STICKER_MAX_MB,\s*val maxCount: Int = Default\.STICKER_MAX_COUNT,\s*val everyN: Int = Default\.STICKER_EVERY_N,\s*\)/.test(sim),
  /maxMb = sticker\.int\("maxMb", Default\.STICKER_MAX_MB, STICKER_MB_RANGE\)/.test(sim),
  /maxCount = sticker\.int\("maxCount", Default\.STICKER_MAX_COUNT, STICKER_COUNT_RANGE\)/.test(sim),
  /everyN = sticker\.int\("everyN", Default\.STICKER_EVERY_N, STICKER_EVERY_RANGE\)/.test(sim),
  /put\("sticker", buildJsonObject \{/.test(sim),
  /put\("maxMb", plan\.sticker\.maxMb\)/.test(sim),
  /put\("maxCount", plan\.sticker\.maxCount\)/.test(sim),
  /put\("everyN", plan\.sticker\.everyN\)/.test(sim),
], [true, true, true, true, true, true, true, true, true, true, true])

/* ── 六之二、情绪与关系那五格 (2026-11-20, 方案 §9.2) ───────────────────── */

/*
 * 方案 §9 的验收点: 五格只写 `sim.json` 的 `affect` 段, 宿主 `emotion.affectSettingsOf(sim?.affect)`
 * 读同一套键与范围. 这一节钉三件:
 *   ① 五个范围常量与宿主 `AFFECT_SETTING_RANGES` 逐字同一套, 缺省也是那五个数
 *   ② 读盘逐键夹取 / 写盘一段五键同序 (`v` 仍是 1, 旧文件天然是缺省, 不做迁移)
 *   ③ 页面上那一组 (五个下拉 + 一句注) 与宿主读的那一行都还在
 */

check('情绪与关系那五格的范围 (与宿主 AFFECT_SETTING_RANGES 逐字同一套)', [
  /val AFFECT_BASELINE_RANGE = 0\.\.2/u.test(sim),
  /val AFFECT_EMPATHY_RANGE = 0\.\.2/u.test(sim),
  /val AFFECT_BOUNDARY_RANGE = 0\.\.2/u.test(sim),
  /val AFFECT_RECALL_RANGE = 0\.\.3/u.test(sim),
  /val AFFECT_HONESTY_RANGE = 0\.\.2/u.test(sim),
], [true, true, true, true, true])

check('情绪与关系那五格的缺省 (1 / 0 / 1 / 2 / 1), data class Affect 就摆在 Plan 末尾', [
  [
    kotlinConst(sim, 'AFFECT_BASELINE'),
    kotlinConst(sim, 'AFFECT_EMPATHY'),
    kotlinConst(sim, 'AFFECT_BOUNDARY'),
    kotlinConst(sim, 'AFFECT_RECALL'),
    kotlinConst(sim, 'AFFECT_HONESTY'),
  ],
  /data class Affect\(\s*val baseline: Int = Default\.AFFECT_BASELINE,\s*val empathy: Int = Default\.AFFECT_EMPATHY,\s*val boundary: Int = Default\.AFFECT_BOUNDARY,\s*val recall: Int = Default\.AFFECT_RECALL,\s*val honesty: Int = Default\.AFFECT_HONESTY,\s*\)/u
    .test(sim),
  /val sticker: Sticker = Sticker\(\),\s*val affect: Affect = Affect\(\),\s*\)/u.test(sim),
], [[1, 0, 1, 2, 1], true, true])

check('情绪与关系那五格写进 sim.json 的 affect 段, 读回时夹进范围', [
  /val affect = root\?\.obj\("affect"\)/u.test(sim),
  // 五行 affect.int(...) 与五行 put(...)
  (sim.match(/affect\.int\("(?:baseline|empathy|boundary|recall|honesty)", Default\.AFFECT_/gu) ?? [])
    .length,
  (sim.match(/put\("(?:baseline|empathy|boundary|recall|honesty)", plan\.affect\./gu) ?? []).length,
  /baseline = affect\.int\("baseline", Default\.AFFECT_BASELINE, AFFECT_BASELINE_RANGE\)/u.test(sim),
  /empathy = affect\.int\("empathy", Default\.AFFECT_EMPATHY, AFFECT_EMPATHY_RANGE\)/u.test(sim),
  /boundary = affect\.int\("boundary", Default\.AFFECT_BOUNDARY, AFFECT_BOUNDARY_RANGE\)/u.test(sim),
  /recall = affect\.int\("recall", Default\.AFFECT_RECALL, AFFECT_RECALL_RANGE\)/u.test(sim),
  /honesty = affect\.int\("honesty", Default\.AFFECT_HONESTY, AFFECT_HONESTY_RANGE\)/u.test(sim),
  /put\("affect", buildJsonObject \{/u.test(sim),
  // 新增段对旧文件天然是缺省: 版本号不抬
  /put\("v", 1\)/u.test(sim),
], [true, 5, 5, true, true, true, true, true, true, true])

check('情绪与关系那一组在页面上 (五个标题 + 一句注), 宿主读同一套键', [
  page.includes('settings_sim_affect_group'),
  /R\.string\.settings_sim_affect_baseline\b/u.test(page),
  /R\.string\.settings_sim_affect_empathy\b/u.test(page),
  /R\.string\.settings_sim_affect_boundary\b/u.test(page),
  /R\.string\.settings_sim_affect_recall\b/u.test(page),
  /R\.string\.settings_sim_affect_honesty\b/u.test(page),
  /settings_sim_affect_note/u.test(page),
  // 五格都是下拉 (有名字的档), 这是对 §9.4 那个滑块的有意偏差; 原先还有一格「模式」也是下拉,
  // 那格在整合线上已改成 NumberRow, 所以门槛按眼下这五格算
  (page.match(/OverlayDropdownPreference\(/gu) ?? []).length >= 5,
  // recall = 0 (不提旧事) 时透明程度那一格没有落点: 主人 2026-11-21 定「置灰」, 摆灰字不给下拉
  /if \(plan\.affect\.recall == 0\) \{/u.test(page),
  /R\.string\.settings_sim_affect_honesty_muted/u.test(page),
  /private fun MutedRow\(title: String, summary: String\)/u.test(page),
  // 这一组排在表情那一组之后 (小节标题就是「五、情绪与关系」)
  page.indexOf('settings_sim_affect_group') > page.indexOf('settings_sim_sticker_group'),
  // 宿主读的正是 sim.json 的 affect 段
  /emotion\.affectSettingsOf\(sim\?\.affect\)/u.test(host),
], [true, true, true, true, true, true, true, true, true, true, true, true, true])

check('那条弹窗的形状与插件能力那张一样 (OverlayDialog + 可滚动的一坨 + 底部按钮)', [
  /fun SimSettingsDialog\(/.test(page),
  /OverlayDialog\(/.test(page),
  /show = true,/.test(page),
  // 高度按屏算; 2026-11-14 起门户那两颗「设置」按可见组数收 (1~2 组 0.52 / 更多 0.66)
  // —— 设置页那侧仍是 0.58, 认不出来的写法就红
  /!withActivity -> 0\.58f/.test(page) && /visible\.size <= 2 -> 0\.52f/.test(page),
  // 2026-11-21: 判断面板第六组进来后, 六组以上再开一档 0.72 (0.66 要滚两屏)
  /visible\.size >= 6 -> 0\.72f/.test(page),
  /R\.string\.settings_sim_close/.test(page),
  /verticalScroll|LazyColumn\(/.test(page),
], [true, true, true, true, true, true, true])

check('那一页没有"手写一条检测项"的入口 (检测项只由探索加)', [
  !/RouterChecks\.add\(/.test(page),
  !/settings_sim_checks_add/.test(page),
], [true, true])

// 手打那一档也要落盘 (2026-11-13 真机上量到: 只改内存里的那份, 关掉再打开又回到 30)
{
  const at = page.indexOf('onInputConfirm = { text ->')
  const body = at < 0 ? '' : page.slice(at, at + 260)
  check('数字项手打之后也写一遍 (不是只改内存)', [
    at >= 0 && /onCommit\(\)/.test(body),
  ], [true])
}

/* ── 六之三、五格的实时示例与改动标记 (2.8.1 #F12) ─────────────────────── */

/*
 * 卡片 `R-AFFECT-SAMPLE`: 五格下面多一行"她接下来大概怎么开口", 改过的那一格右边留一颗圆点,
 * 底部一颗「恢复五格默认」。这一节钉八件:
 *   ① `affectSample` 是纯函数 (不碰 `LocalContext` / `findViewById` / 文件)
 *   ② 六组真值里至少四组示例句不同 (拨了就变)
 *   ③ 全部组合的示例句都落在 12~40 字
 *   ④ `boundary` 三档与宿主 `edge` 三行逐档对表 (0 不追 / 1 第二条 / 2 不猜)
 *   ⑤ 圆点按 `Affect()` 逐格判差异, 不写死某个常量
 *   ⑥ 那一行示例句真的接在页面上 (前缀键 + `remember(plan.affect)`), 原来那句注没被顶掉
 *   ⑦ 「恢复五格默认」写回 `Affect()`, 三个键两份 strings 都在
 *   ⑧ `recall = 0` 那一行灰字带 `semantics` + `disabled` (读屏念「不可用」)
 *
 * 示例句这一侧是**逐字复算**: 从 `SimSetting.kt` 里取出那五张词表, 按同一条模板拼一遍 ——
 * 只断言"函数存在"的话, 把词表写歪成 60 个字这里也照样绿
 */

/** 从 `SimSetting.kt` 里取出一张示例词表 (`private val SAMPLE_X = listOf("…", …)`) */
function sampleWords(name) {
  const at = sim.indexOf(`private val ${name} = listOf(`)
  if (at < 0) return []
  const body = sim.slice(at, sim.indexOf(')\n', at))
  return [...body.matchAll(/"([^"]*)"/gu)].map((match) => match[1])
}

const toneWords = sampleWords('SAMPLE_TONE')
const temperWords = sampleWords('SAMPLE_TEMPER')
const boundaryWords = sampleWords('SAMPLE_BOUNDARY')
const recallWords = sampleWords('SAMPLE_RECALL')
const honestyWords = sampleWords('SAMPLE_HONESTY')

/** Kotlin 那句 `"她会${tone}开口，${temper}，${boundary}，${tail}。"` 的复算 (缺省就是 1 / 0 / 1 / 2 / 1) */
function sampleOf({ baseline = 1, empathy = 0, boundary = 1, recall = 2, honesty = 1 } = {}) {
  const tail = recall === 0
    ? recallWords[0]
    : `${recallWords[recall]}，${honestyWords[honesty]}`
  return `她会${toneWords[baseline]}开口，${temperWords[empathy]}，${boundaryWords[boundary]}，${tail}。`
}

{
  const at = sim.indexOf('fun affectSample(')
  const body = at < 0 ? '' : sim.slice(at, sim.indexOf('\n    }', at))
  check('affectSample 是纯函数 (不碰 LocalContext / findViewById, 不读文件)', [
    at >= 0,
    !/LocalContext|findViewById|readText|File\(/u.test(body),
    /return "她会\$\{tone\}开口，\$\{temper\}，\$\{boundary\}，\$\{tail\}。"/u.test(body),
  ], [true, true, true])
}

{
  const groups = [
    sampleOf(),
    sampleOf({ baseline: 2 }),
    sampleOf({ empathy: 2 }),
    sampleOf({ recall: 0 }),
    sampleOf({ honesty: 2 }),
    sampleOf({ baseline: 2, empathy: 2, boundary: 0, recall: 1 }),
  ]
  check('六组真值里至少四组示例句不同 (拨一下就变)', [
    new Set(groups).size >= 4,
    new Set(groups).size === 6,
    sampleOf() !== sampleOf({ empathy: 2 }),
    sampleOf() !== sampleOf({ recall: 0 }),
  ], [true, true, true, true])
}

{
  const all = []
  for (let baseline = 0; baseline <= 2; baseline += 1) {
    for (let empathy = 0; empathy <= 2; empathy += 1) {
      for (let boundary = 0; boundary <= 2; boundary += 1) {
        for (let recall = 0; recall <= 3; recall += 1) {
          for (let honesty = 0; honesty <= 2; honesty += 1) {
            all.push(sampleOf({ baseline, empathy, boundary, recall, honesty }))
          }
        }
      }
    }
  }
  const lengths = all.map((text) => text.length)
  check('324 种组合的示例句都落在 12~40 字 (太短没语气, 太长那一行放不下)', [
    all.length,
    lengths.every((n) => n >= 12 && n <= 40),
    Math.min(...lengths) >= 12 && Math.max(...lengths) <= 40,
  ], [324, true, true])
}

/*
 * 2026-11-28 审查 (major): 上一版把 0 档写成「还会再问一句」, 而宿主 `affectMoodLines` 的
 * `edge[0]` 是「他没有回应也不追」—— 三档是**加规则** (0 不追 / 1 不发第二条 / 2 再不猜心思),
 * 不是"越往右越冷淡", 从 1 档那句推不出 0 档。所以这里把 `edge` 三行抠出来, 按 `clampInt` 同一套
 * 索引**逐档对表**: 0 档同向「不追」, 1 档带「第二条」, 2 档带「不猜」。上一版那条只拿宿主全文
 * `includes` 一句, 等于没有档位, 0 档从没被判据看过
 */
{
  const hostState = await read('host-plugin/emotion/state.mjs')
  const edgeAt = hostState.indexOf('const edge = [')
  const edgeBlock = edgeAt < 0 ? '' : hostState.slice(edgeAt, hostState.indexOf('][clampInt(', edgeAt))
  const edgeRows = [...edgeBlock.matchAll(/\[([^\[\]]*)\]/gu)].map(
    (match) => [...match[1].matchAll(/'([^']*)'|"([^"]*)"/gu)].map((word) => word[1] ?? word[2]),
  )
  const rowText = (index) => (edgeRows[index] ?? []).join(' / ')
  check('boundary 三档与宿主 edge 三行逐档对表 (0 不追 / 1 第二条 / 2 不猜)', [
    edgeRows.map((row) => row.length),
    /不追/u.test(rowText(0)) && !/第二条/u.test(rowText(0)),
    /第二条/u.test(rowText(1)) && !/不猜/u.test(rowText(1)),
    /不猜/u.test(rowText(2)),
    /不追/u.test(boundaryWords[0]) && !/再问/u.test(boundaryWords[0]),
    /第二条/u.test(boundaryWords[1]),
    /不猜/u.test(boundaryWords[2]),
    boundaryWords.length,
  ], [[2, 3, 4], true, true, true, true, true, true, 3])
}

{
  const affects = ['baseline', 'empathy', 'boundary', 'recall', 'honesty']
  check('圆点按 Affect() 逐格判差异 (不写死 1 / 0 / 1 / 2 / 1)', [
    /val affectDefault = remember \{ SimSetting\.Affect\(\) \}/u.test(page),
    affects.every((key) => new RegExp(`plan\\.affect\\.${key} != affectDefault\\.${key}`, 'u').test(page)),
    (page.match(/ChangedMark\(changed = plan\.affect\./gu) ?? []).length,
    /\.align\(Alignment\.CenterEnd\)[\s\S]{0,160}\.size\(6\.dp\)[\s\S]{0,60}\.background\(colorScheme\.primary, CircleShape\)/u
      .test(page),
    !/plan\.affect\.(?:baseline|empathy|boundary|recall|honesty) != \d/u.test(page),
  ], [true, true, 5, true, true])
}

check('五格下面那一行示例句接在页面上 (前缀键 + remember(plan.affect))', [
  /val sample = remember\(plan\.affect\) \{ SimSetting\.affectSample\(plan\.affect\) \}/u.test(page),
  /text = stringResource\(R\.string\.settings_sim_affect_sample_prefix\) \+ sample/u.test(page),
  // 原来那句静态说明还在, 而且排在示例句下面
  /Note\(stringResource\(R\.string\.settings_sim_affect_note\)\)/u.test(page),
  page.indexOf('settings_sim_affect_sample_prefix') < page.indexOf('settings_sim_affect_note'),
], [true, true, true, true])

check('「恢复五格默认」写回 Affect() 缺省, 三个键两份 strings 都在', [
  /R\.string\.settings_sim_affect_reset\b/u.test(page),
  /commit\(plan\.copy\(affect = SimSetting\.Affect\(\)\)\)/u.test(page),
  /R\.string\.settings_sim_affect_reset_done/u.test(page),
  ['settings_sim_affect_sample_prefix', 'settings_sim_affect_reset', 'settings_sim_affect_reset_done']
    .every((key) => zh.includes(`name="${key}"`) && en.includes(`name="${key}"`)),
], [true, true, true, true])

{
  const at = page.indexOf('private fun MutedRow(')
  const body = at < 0 ? '' : page.slice(at, page.indexOf('\n}', at))
  check('recall=0 那一行灰字带 semantics + disabled (读屏念「不可用」), 视觉仍是 0.4 alpha', [
    /\.alpha\(0\.4f\)/u.test(body),
    // 整行合成一个节点再标 disabled, 否则两个 Text 各自可聚焦, 那个"不可用"念不出来
    /\.semantics\(mergeDescendants = true\) \{ disabled\(\) \}/u.test(body),
    /import androidx\.compose\.ui\.semantics\.disabled/u.test(page),
    /import androidx\.compose\.ui\.semantics\.semantics/u.test(page),
  ], [true, true, true, true])
}

/* ── 七、两份 strings.xml ───────────────────────────────────────────────── */

const keys = [
  'settings_activity_more',
  'settings_activity_more_summary',
  'settings_sim_title',
  'settings_sim_note',
  // 2026-11-16: 每错过一次加多少 (2.8.1 #11, 紧跟在"随口问一句的概率"那两行后面)
  'settings_sim_router_chance_step',
  'settings_sim_router_chance_step_summary',
  // 2.8.1 #29: 打扰成本那三行 (紧跟在判断层那几行后面, 同一张卡)
  'settings_sim_interrupt_game',
  'settings_sim_interrupt_game_summary',
  'settings_sim_interrupt_call',
  'settings_sim_interrupt_call_summary',
  'settings_sim_interrupt_recent',
  'settings_sim_interrupt_recent_summary',
  'settings_sim_interrupt_note',
  'settings_sim_checks_note',
  'settings_sim_checks_empty',
  'settings_sim_checks_how',
  'settings_sim_checks_drop',
  'settings_sim_unit_minutes',
  // 2026-11-10: 表情那一格 (插入位置就是文件里的相对位置, 顺序对不上会在这里红)
  'settings_sim_unit_mb',
  'settings_sim_unit_sheets',
  // 2.8.1 #29: 打扰成本那一组用的单位 (排在 sheets 后面, 两份文件同址)
  'settings_sim_unit_points',
  'settings_sim_sticker_group',
  'settings_sim_sticker_max',
  'settings_sim_sticker_max_summary',
  'settings_sim_sticker_count',
  'settings_sim_sticker_count_summary',
  // 2026-11-15: 多久贴一张 (同一个 sticker 段, 写在 note 前面 —— 顺序对不上会红)
  'settings_sim_sticker_every',
  'settings_sim_sticker_every_summary',
  'settings_sim_sticker_note',
  // 2026-11-20 (方案 §9.2): 情绪与关系那五格, 紧跟在表情那一段的 note 之后 (两份同址)
  'settings_sim_affect_group',
  'settings_sim_affect_baseline',
  'settings_sim_affect_baseline_summary',
  'settings_sim_affect_baseline_l0',
  'settings_sim_affect_baseline_l1',
  'settings_sim_affect_baseline_l2',
  'settings_sim_affect_empathy',
  'settings_sim_affect_empathy_summary',
  'settings_sim_affect_empathy_l0',
  'settings_sim_affect_empathy_l1',
  'settings_sim_affect_empathy_l2',
  'settings_sim_affect_boundary',
  'settings_sim_affect_boundary_summary',
  'settings_sim_affect_boundary_l0',
  'settings_sim_affect_boundary_l1',
  'settings_sim_affect_boundary_l2',
  'settings_sim_affect_recall',
  'settings_sim_affect_recall_summary',
  'settings_sim_affect_recall_l0',
  'settings_sim_affect_recall_l1',
  'settings_sim_affect_recall_l2',
  'settings_sim_affect_recall_l3',
  'settings_sim_affect_honesty',
  'settings_sim_affect_honesty_summary',
  'settings_sim_affect_honesty_l0',
  'settings_sim_affect_honesty_l1',
  'settings_sim_affect_honesty_l2',
  'settings_sim_affect_honesty_muted',
  'settings_sim_affect_note',
  // 2.8.1 #F12: 五格下面那一行示例句与底部那颗「恢复五格默认」, 紧跟在注之后 (两份同址)
  'settings_sim_affect_sample_prefix',
  'settings_sim_affect_reset',
  'settings_sim_affect_reset_done',
]

check(`${keys.length} 个关键文案两份都在, 而且顺序一致`, [
  keys.every((key) => zh.includes(`name="${key}"`) && en.includes(`name="${key}"`)),
  keys.every((key, index) => index === 0
    || (zh.indexOf(`name="${key}"`) > zh.indexOf(`name="${keys[index - 1]}"`)
      && en.indexOf(`name="${key}"`) > en.indexOf(`name="${keys[index - 1]}"`))),
], [true, true])

// 只查这一批新增的那些键: 整份文件里既有的文案不在这一页的责任范围内

/** 先把 `%%` 整体摘掉, 再看还剩几个"后面既不是 1$s/1$d 也不是数字"的 % */
const barePercent = (text) => (text.replaceAll('%%', '').match(/%(?![1-9]\$[sd]|\d)/gu) ?? []).length

check('新增的那些文案里没有裸 % (Android 会抛 UnknownFormatConversionException)', [
  barePercent(simLines(zh)),
  barePercent(simLines(en)),
], [0, 0])

check('设置页段数没变 (活动段还是那一段, 新的是一页而不是一段)', (await read(
  'app/src/main/java/io/github/yuloong07star/luwi/ui/SettingsScreen.kt',
)).includes('key = "activity"'), true)

// 2026-11-14: 一场主动对话的条数上限由 `send.burstMaxMessages` 定;
// **2026-11-20**: `lw_say` 那一侧也真的按它切了 (以前写死 6, 于是设置里拨到 3 只有球认, 门户照旧 6 个气泡)
check('一次最多几条真的接到 lw_say 上 (宿主按 send.burstMaxMessages 切, 上界仍是 6)', [
  host.includes('Math.min(6, Math.max(1, wanted))'),
  /const cap = Math\.min\(6, Math\.max\(1, Number\(send\.burstMaxMessages\) \|\| 6\)\)/.test(host)
    && /texts = texts\.slice\(0, cap\)/.test(host),
  kotlinConst(sim, 'SEND_BURST_MAX'),
], [true, true, 6])

console.log(`\n${count - failures} / ${count} checks passed`)
if (failures > 0) process.exit(1)
