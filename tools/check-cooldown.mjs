/**
 * 主动开口的冷却只有一个来源: `sim.json.router.cooldownMs`
 *
 * 2.8.0 那会儿把它写死成 30 分钟 (`ProactiveGate.GAP_MINUTES`), 2.8.2 T3 改成主人在设置页拨
 * (缺省 30, 范围 10~720 分钟, 没有"关掉"这一档)。这一条把"谁在读、谁在写、界面下限是多少"
 * 钉成可执行的判据 —— 因为它跨了四层: 设置页 -> `SimSetting` 夹取 -> 闸 -> 两个投递来源。
 *
 * 跑法: node tools/check-cooldown.mjs   (不需要设备, 也不需要 host)
 */

import { readFile } from 'node:fs/promises'

const read = (relative) => readFile(new URL(relative, import.meta.url), 'utf8')

const sim = await read('../app/src/main/java/io/github/yuloong07star/luwi/tool/SimSetting.kt')
const gate = await read('../app/src/main/java/io/github/yuloong07star/luwi/tool/ProactiveGate.kt')
const schedule = await read('../app/src/main/java/io/github/yuloong07star/luwi/tool/ProactiveSchedule.kt')
const engine = await read('../app/src/main/java/io/github/yuloong07star/luwi/automation/AutomationEngine.kt')
const screen = await read('../app/src/main/java/io/github/yuloong07star/luwi/ui/SimSettingsScreen.kt')
const stringsEn = await read('../app/src/main/res/values/strings.xml')
const stringsZh = await read('../app/src/main/res/values-zh/strings.xml')
const test = await read('../app/src/test/java/io/github/yuloong07star/luwi/tool/SimSettingTest.kt')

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

/* ── 一、夹取的那一段 ─────────────────────────────────────────────────────── */

check('SimSetting 里有一档冷却范围常量', /val COOLDOWN_RANGE = 600_000L\.\.43_200_000L/.test(sim), true)
check(
  '读 sim 的那一行用它, 不再写死 60_000..86_400_000',
  /cooldownMs = router\.long\("cooldownMs", Default\.COOLDOWN_MS, COOLDOWN_RANGE\)/.test(sim),
  true,
)
check('缺省仍是 30 分钟 (1_800_000 ms)', /const val COOLDOWN_MS = 1_800_000L/.test(sim), true)

/* ── 二、闸读的是设置, 不是常量 ───────────────────────────────────────────── */

check(
  'ProactiveGate 有 gapMs(context) 这一口',
  /fun gapMs\(context: Context\): Long = SimSetting\.plan\(context\)\.router\.cooldownMs/.test(gate),
  true,
)
check('open() 带 gapMs 参数且缺省是 GAP_MS', /fun open\(lastAt: Long, now: Long, gapMs: Long = GAP_MS\)/.test(gate), true)
check('deliver 里按拨出来的值查账', /if \(!open\(last, now, gapMs\(context\)\)\)/.test(gate), true)
check('被拦那句话报的是实际分钟数', /gapMs \/ 60_000L\} 分钟内不开口/.test(gate), true)
check('GAP_MINUTES 已降级为缺省 (注释写明由设置页决定)', /缺省/.test(gate), true)

/* ── 三、两个投递来源都传了这一档 ─────────────────────────────────────────── */

check(
  '主动排期: 先取 gap 再查闸, 拦下时的理由也带它',
  /val gateGap = ProactiveGate\.gapMs\(context\)[\s\S]{0,200}ProactiveGate\.open\(lastSpoken, now, gateGap\)[\s\S]{0,120}ProactiveGate\.blockedReason\(lastSpoken, now, gateGap\)/.test(
    schedule,
  ),
  true,
)
check(
  '自动指令: 被拦时也带同一档',
  /ProactiveGate\.blockedReason\(sent\.lastAt, now, ProactiveGate\.gapMs\(context\)\)/.test(engine),
  true,
)

/* ── 四、设置页的下限就是 10 ─────────────────────────────────────────────── */

check('设置页那一格的滑杆范围是 10..720', /range = 10\.\.720,/.test(screen), true)
check('那一页没再把 1..1440 写在冷却那一格', /range = 1\.\.1440,/.test(screen), false)

/* ── 五、文案两项都在, 且走占位 ───────────────────────────────────────────── */

const pick = (text, key) =>
  text.match(new RegExp(`<string name="${key}"[^>]*>([\\s\\S]*?)</string>`))?.[1] ?? null

check('英文那句是"至少 %1$d 分钟"的形态', pick(stringsEn, 'settings_sim_router_cooldown_summary')?.includes('%1$d'), true)
check('中文那句也是占位', pick(stringsZh, 'settings_sim_router_cooldown_summary')?.includes('%1$d'), true)

/* ── 六、单测钉着边界 ─────────────────────────────────────────────────────── */

check('单测里有"写 0 夹到 10 / 写 9999 分钟夹到 720"', /冷却写 0 夹到下限 10 分钟, 写 9999 分钟夹到上限 720 分钟/.test(test), true)
check('单测里有"闸按拨出来的分钟数放行"', /闸按拨出来的分钟数放行, 不再写死 30/.test(test), true)

console.log(
  failures === 0
    ? `\n主动开口的冷却只有一个来源, ${checks} 条判据全过`
    : `\n${failures} / ${checks} 条判据不过`,
)
process.exit(failures === 0 ? 0 : 1)
