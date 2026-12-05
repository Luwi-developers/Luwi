/**
 * lw_tap 的 then 链 (2.8.2 省秒) 的静态判据
 *
 * 为什么要有这一步: 前后两轮上机实测证明"劝模型写 lw_script"不管用 —— 脚本要 create 再 run 两次
 * 往返, 模型算不过来就照旧一步一步点。then 换了个位置: 不要求预判整条链, 只把"这一下之后紧跟的
 * 那几步"并进同一次调用。收益全在"接口长什么样"上, 这个脚本把该有的样子钉成可执行的真值:
 *
 *   1. 参数: lw_tap 的参数表里有 then (array of object), 并写清上限与失败语义
 *   2. 接线: lw_tap 的 execute 被 thenChainedTap 包住, 且原来是具名 async 函数
 *   3. 校验在前: then 先过 thenStepsOf 再按, 坏参数不许在屏幕已被按过之后才报错
 *   4. 边界: 链里不许再套链, 步数上限 THEN_MAX_STEPS, 整段预算 THEN_BUDGET_MS
 *   5. 语义: 失败即停回 stoppedAt, 全成清连击, 回执每步一条
 *   6. 纪律: phone.md 第八条指向 then, 并把 lw_script 降为回放
 *
 * 用法: node tools/check-tap-then.mjs
 * 退出码: 0 = 全过; 1 = 有 ERROR (每条印出文件与怎么改)
 */

import { readFileSync } from 'node:fs'

/** T7: 工具定义搬到了 host-plugin/lw/*.mjs, 判据查「说明里有没有这句」时要把四份一起看 */
const LW_GROUPS = ['core', 'screen', 'media', 'feed']
const lwText = () => {
  try {
    return LW_GROUPS.map((g) => readFileSync(new URL(`../host-plugin/lw/${g}.mjs`, import.meta.url), 'utf8')).join('\n')
  } catch { return '' }
}

import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 仓库根 (tools/ 的上一级) */
const ROOT = fileURLToPath(new URL('..', import.meta.url))

const errors = []

function read(rel) {
  try {
    return readFileSync(join(ROOT, rel), 'utf8')
  } catch (error) {
    errors.push(`ERROR ${rel}: 读不到 (${error.message})`)
    return ''
  }
}

function need(rel, haystack, needle, why) {
  if (!haystack.includes(needle)) errors.push(`ERROR ${rel}: 找不到 ${JSON.stringify(needle)} —— ${why}`)
}

function needMatch(rel, haystack, pattern, why) {
  const found = typeof pattern === 'string' ? haystack.includes(pattern) : pattern.test(haystack)
  if (!found) errors.push(`ERROR ${rel}: 对不上 ${String(pattern)} —— ${why}`)
}

const plugin = read('host-plugin/index.mjs') + lwText()
const phone = read('app/src/main/assets/modes/phone.md')

// 1. 参数
needMatch('host-plugin/index.mjs', plugin, /then: \{\s*\n\s*type: 'array',/u,
  'lw_tap 的参数表要有 then, 而且是 array —— 模型的参数表是从这里生成的')
need('host-plugin/index.mjs', plugin, 'items: { type: \'object\', additionalProperties: true },',
  'then 的每一步都是 {op, args}, items 必须是 object')
need('host-plugin/index.mjs', plugin, 'a step that fails stops the chain there (stoppedAt=<index>)',
  '参数描述里要写明失败即停, 否则模型以为整条链一定会跑完')

// 2. 接线: execute 被包住, 而且包的是原来那个函数体
need('host-plugin/index.mjs', plugin, 'execute: thenChainedTap(async (args, context) => {',
  'lw_tap 的 execute 要包在 thenChainedTap 里 —— 包错一层就等于没有 then')
need('host-plugin/index.mjs', plugin, 'function thenChainedTap(plainTap) {',
  '要有 thenChainedTap 这个包装函数, 而且必须是 function 声明 (TOOLS 数组求值时会用到它)')
needMatch('host-plugin/index.mjs', plugin, /return remember\(said\(tapReport, args\.note\),\s*\n\s*delivered, undefined, exploreMemoryDelivered\(delivered\)\)\s*\n\s*\}\),/u,
  '包住之后点按那一段的收尾要改成 `}),` —— 少一个括号就是语法错')

// 3. 校验在前: 先 thenStepsOf 再 plainTap
needMatch('host-plugin/index.mjs', plugin, /const chain = thenStepsOf\(args\)\s*\n\s*if \(chain\.problem !== undefined\) throw new Error\(`nothing was pressed: \$\{chain\.problem\}`\)\s*\n\s*const answer = await plainTap\(args, context\)/u,
  'then 必须先校验再按 —— 反过来就是"已经按了屏幕, 才发现参数坏"')
need('host-plugin/index.mjs', plugin, 'const answer = await plainTap(args, context)',
  '按这一下要原样走原来的 execute, then 只往后追加')

// 4. 边界
need('host-plugin/index.mjs', plugin, 'const THEN_MAX_STEPS = 8',
  '链长要有上限, 否则一次调用能塞满一整条任务')
need('host-plugin/index.mjs', plugin, 'const THEN_BUDGET_MS = 60 * 1000',
  '整段链要有预算, 否则一个 wait_text 就能把一次调用挂到天荒地老')
need('host-plugin/index.mjs', plugin, 'return { problem: `then ${one.problem}` }',
  '链里的每一步都要过与脚本同一套校验 (scriptStepOf), 否则两条路的语义会分叉')
need('host-plugin/index.mjs', plugin, 'carries its own then',
  '链里不许再套链: 套了以后"停在第几步"说不清, 守卫也只认一层')

// 5. 语义
need('host-plugin/index.mjs', plugin, 'const refusal = scriptStepGuard(context, scriptToolNameOf(step.op), stepArgs)',
  '每一步都要过派发层那几道闸, 否则 then 是绕过步数预算与审计的后门')
need('host-plugin/index.mjs', plugin, 'if (stoppedAt === null) clearBatchStreak()',
  '一次调用里真做完一串之后要清连击, 否则回执还在劝"合并"')
need('host-plugin/index.mjs', plugin, 'lines.push(`  ${receipt.index}. ${receipt.op} ${receipt.ok ? \'ok\' : \'FAILED\'}: ${receipt.summary}`)',
  '每步留一条回执, 模型才敢用这条链')
need('host-plugin/index.mjs', plugin, "if (stoppedAt !== null) lines.push(`stoppedAt=${stoppedAt}; step(s) after it were not run`)",
  '失败时要明说后面几步没跑, 否则模型会以为后面也做了')

// 6. 纪律
need('app/src/main/assets/modes/phone.md', phone, 'lw_tap（可带 then 顺手做完紧跟的几步）',
  '第一条工具清单要提到 then, 否则模型根本不知道有这个参数')
need('app/src/main/assets/modes/phone.md', phone, '下一步已经确定的动作',
  '第八条要说清什么时候带 then: 下一步已经确定时')
need('app/src/main/assets/modes/phone.md', phone, '已经把一整条链攒下来',
  '第八条要把 lw_script 的定位降成"攒好的链用来回放", 否则两条路的取舍还是乱的')
need('host-plugin/index.mjs', plugin, 'lw_tap takes then',
  '连击提示要改指 then —— 提示还在劝 lw_script 就等于这次改动没落地')

if (errors.length > 0) {
  for (const line of errors) console.log(line)
  console.log(`\n${errors.length} 条没过`)
  process.exit(1)
}
console.log('check-tap-then: 参数 / 接线 / 校验 / 边界 / 语义 / 纪律 六件都过')
