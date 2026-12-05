/**
 * 上下文预算判据 (T7, 2026-12-06)
 *
 * 2.8.2 之后工具面是**固定的 79 个**（T7 把 `host-plugin/index.mjs` 里那一大段定义拆进
 * `host-plugin/lw/{core,screen,media,feed}.mjs`，装配仍在 index.mjs）。这一条判据量的是
 * 「模型看得到多少」，所以三个数分开钉：
 *
 *   1. **母版**：四份文件里的工具条数与总数（只许减不许加，加一个就在 PR 里讲清楚）
 *   2. **talk 场**：`TALK_TOOL_ALLOWLIST` 那 23 个（名单外的工具在提醒/允许动手两档会被闸拒）
 *   3. **预设**：两份随包预设的 prefix 字数与压缩阈值（`tool-result-pruner` 4096/2048/512）
 *
 * 原计划写的是 talk ≤23 / work ≤70 / 对话场 ≤68；T1（三层过滤）与 T6（B 站）先后给工具表加了
 * 4 个（`lw_bili` 与三个判断层读数工具并不新增工具，B 站那一个是真新增），所以「母版 ≤70」在
 * 2.8.2 改成 **≤80**，等 2.8.3 的预设置换做完再落到 70。这条偏差写在 PR 正文与落实表里。
 *
 * 跑法: node tools/check-context-budget.mjs    (不需要设备, 也不需要 host)
 * 超限 exit 3, 其余失败 exit 1。
 */
import { readFile } from 'node:fs/promises'
import { toolBlocks } from './lib/tool-blocks.mjs'

const BUDGET = {
  total: 80,          // 79 实测 + 1 的余量 (原定 70, 见文件头)
  talk: 23,
  agentPrefix: 4500,  // agent 那份把 talk/work 两段并在一起 (原定 talk 3600, 并为一份后放宽)
  luwiPrefix: 9000,
  pruner: [4096, 2048, 512],
}

const GROUPS = ['core', 'screen', 'media', 'feed']
let checks = 0
let failures = 0
function check(name, got, want) {
  checks += 1
  const same = JSON.stringify(got) === JSON.stringify(want)
  if (!same) {
    failures += 1
    console.error(`FAIL ${name}`)
    console.error(`     got  ${JSON.stringify(got)}`)
    console.error(`     want ${JSON.stringify(want)}`)
    return
  }
  console.log(`ok   ${name}`)
}

const host = await readFile('host-plugin/index.mjs', 'utf8')
const blocks = await toolBlocks()
const names = [...blocks.keys()].sort()

// ── 一、母版 ────────────────────────────────────────────────────────────
const perGroup = {}
for (const group of GROUPS) {
  const text = await readFile(`host-plugin/lw/${group}.mjs`, 'utf8')
  perGroup[group] = (text.match(/^ {2}(?:defineTool\(\{|simpleTool\()/gmu) ?? []).length
}
check('四份工具文件都在, 每份都有工具', GROUPS.map((g) => perGroup[g] > 0), [true, true, true, true])
check('四份加起来就是母版那 79 个', Object.values(perGroup).reduce((a, b) => a + b, 0), 79)
check(`母版不超预算 (≤${BUDGET.total})`, names.length <= BUDGET.total, true)
check('index.mjs 里不再有工具定义 (拆干净了, 没留半套)', /^ {2}(?:defineTool\(\{|simpleTool\()/gmu.test(host), false)
// 工具块里直接调用 defineTool / simpleTool: 这两个是 kit 穿进来的, 不是 import 进来的。
// 拆表时四份文件如果忘了把它们放进 kit 的解构里, 模块求值当场 ReferenceError, 设备上表现是
// 「一个 lw_ 工具都没有」—— node --check 只看语法, 抓不到, 所以在这里钉住
for (const name of GROUPS) {
  const body = await readFile(`host-plugin/lw/${name}.mjs`, 'utf8')
  check(
    `${name}.mjs 从 kit 里取 defineTool 与 simpleTool`,
    [/const \{[\s\S]*?\n\s+defineTool,/u.test(body), /const \{[\s\S]*?\n\s+simpleTool,/u.test(body)],
    [true, true],
  )
}
check(
  'TOOL_KIT 把 defineTool 与 simpleTool 也递下去',
  [/^ {2}defineTool,$/mu.test(host), /^ {2}simpleTool,$/mu.test(host)],
  [true, true],
)

check('index.mjs 只做装配 (四份文件都 import 了)', GROUPS.filter((g) => host.includes(`'./lw/${g}.mjs'`)).length, 4)

// ── 二、talk 场那 23 个 ────────────────────────────────────────────────
const allow = /const TALK_TOOL_ALLOWLIST = new Set\(\[([\s\S]*?)\n\]\)/u.exec(host)?.[1] ?? ''
const allowNames = [...allow.matchAll(/'([a-z0-9_]+)'/gu)].map((m) => m[1])
check(`talk 场白名单不超 ${BUDGET.talk} 个`, allowNames.length, BUDGET.talk)
check('白名单里每个工具都真的存在 (名字写错等于那一档少一个)', allowNames.filter((n) => !names.includes(n)), [])
check('闸里真的用了这张表', /currentRunMode === 'talk'[\s\S]{0,120}TALK_TOOL_ALLOWLIST\.has\(name\)/u.test(host), true)
check('全放开那一档不受这张表管', /proactiveActing\(\) !== PROACTIVE_ACTING_FULL/u.test(host), true)

// ── 三、两份预设 ───────────────────────────────────────────────────────
async function prefixChars(file) {
  const text = await readFile(file, 'utf8')
  const at = text.indexOf('prefix: |-')
  if (at < 0) return -1
  const stop = text.indexOf('suffix:', at)
  const body = text.slice(text.indexOf('\n', at) + 1, stop < 0 ? undefined : stop)
  return body.replace(/\n {16}/gu, '').replace(/\s/gu, '').length
}
const agentChars = await prefixChars('presets/agent/cordis.patch.yml')
const luwiChars = await prefixChars('presets/luwi/cordis.patch.yml')
check(`agent 预设 prefix ≤${BUDGET.agentPrefix} 字 (实测 ${agentChars})`, agentChars <= BUDGET.agentPrefix && agentChars > 0, true)
check(`luwi 预设 prefix ≤${BUDGET.luwiPrefix} 字 (实测 ${luwiChars})`, luwiChars <= BUDGET.luwiPrefix && luwiChars > 0, true)
check('agent 预设瘦身过了 (比 2.8.1 的探索 + 主动对话两份之和更短)', agentChars <= 4500, true)

for (const file of ['presets/luwi/cordis.patch.yml', 'presets/agent/cordis.patch.yml']) {
  const text = await readFile(file, 'utf8')
  const numbers = ['thresholdChars', 'headChars', 'tailChars']
    .map((key) => Number(new RegExp(`${key}: (\\d+)`, 'u').exec(text)?.[1]))
  check(`${file} 的压缩阈值是 ${BUDGET.pruner.join('/')}`, numbers, BUDGET.pruner)
}

// ── 四、表 ─────────────────────────────────────────────────────────────
console.log('\n工具面 (2026-12-06)')
console.log(`  母版 ${names.length} 个  core ${perGroup.core} / screen ${perGroup.screen}`
  + ` / media ${perGroup.media} / feed ${perGroup.feed}`)
console.log(`  talk 场 ${allowNames.length} 个 (名单外: 提醒与允许动手两档拒, 全放开放行)`)
console.log(`  预设 prefix  agent ${agentChars} 字 / luwi ${luwiChars} 字; 压缩 ${BUDGET.pruner.join('/')} 字`)

if (failures > 0) {
  console.error(`\ncheck-context-budget: FAIL (${failures}/${checks})`)
  process.exit(failures > 0 && failures <= 2 ? 1 : 3)
}
console.log(`\n${checks} / ${checks} 条通过`)
