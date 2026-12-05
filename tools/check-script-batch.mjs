/**
 * 串动作提示 (2.8.2 省秒 T1) 的静态判据
 *
 * 为什么要有这一步: 这条改动的收益全在"模型会不会改用 lw_script"上 —— 提示文案、纪律段落、
 * 四处接线少一个, 模型看到的就是半句话, 于是照旧一步一步点, 而判据看不出来。这个脚本把三件事
 * 变成可执行的真值:
 *
 *   1. 纪律: `modes/phone.md` 的第一条工具清单与第八条都提到 lw_script, 并写明 op=run
 *   2. 提示: `host-plugin/index.mjs` 有 batchHint / clearBatchStreak, 且点按 / 滑动 / 输入 / 按键
 *      四条单步手势的回执都接上了它
 *   3. 复位: `lw_script` 的 op=run 分支先清连击, 免得用过脚本之后还在喊"合并成脚本"
 *
 * 用法: node tools/check-script-batch.mjs
 * 退出码: 0 = 三件都过; 1 = 有 ERROR (每条印出文件、规则、怎么改)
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

const phone = read('app/src/main/assets/modes/phone.md')
need('app/src/main/assets/modes/phone.md', phone, 'lw_script（把一整条链存成脚本，之后再回放）',
  '第一条工具清单要让模型知道 lw_script 是用来回放已攒好的链, 不是随手批量')
need('app/src/main/assets/modes/phone.md', phone, '`op=run`',
  '第八条要写明怎么跑: op=run 一次跑完')
need('app/src/main/assets/modes/phone.md', phone, '哪一步失败就停在哪儿',
  '第八条要说清失败语义, 否则模型不敢用脚本')
need('app/src/main/assets/modes/phone.md', phone, '两次往返',
  '第八条要写明 lw_script 要两次往返 (create 再 run), 否则模型又会拿它顶随手的一串动作')

const plugin = read('host-plugin/index.mjs') + lwText()
need('host-plugin/index.mjs', plugin, 'function batchHint()',
  '提示要有一个统一的记账函数, 四处回执才能共用同一套计数')
need('host-plugin/index.mjs', plugin, 'function clearBatchStreak()',
  '用过脚本之后要能把连击清零')
need('host-plugin/index.mjs', plugin, "const tapReport = formatGesture('tapped', delivered, undefined,",
  '点按的回执要走一个可追加提示的中间变量')
need('host-plugin/index.mjs', plugin, 'delivered, undefined, exploreMemoryDelivered(delivered))',
  '点按的 remember 调用要保持原样, 只换回执文本')
need('host-plugin/index.mjs', plugin, "formatGesture('swiped', swiped, args?.note) + batchHint()",
  '滑动回执要接上提示')
need('host-plugin/index.mjs', plugin, "formatTyped(await call('type', drop(args, 'note')), args.note) + batchHint()",
  '输入回执要接上提示')
// 按键那条是跨行的模板字符串拼接, 单独按行找
const keyHinted = /formatPressed\(await call\('key', \{[\s\S]{0,220}?\}\), args\.note\) \+ batchHint\(\)/u.test(plugin)
if (!keyHinted) {
  errors.push('ERROR host-plugin/index.mjs: lw_key 的回执没接上 batchHint() —— 按键也是单步手势, 漏了它就漏一整类')
}

const runBranch = /if \(op === 'run'\) \{[\s\S]{0,120}?clearBatchStreak\(\)[\s\S]{0,120}?return await runScript/u.test(plugin)
if (!runBranch) {
  errors.push("ERROR host-plugin/index.mjs: lw_script 的 op=run 分支没先 clearBatchStreak() —— 用过脚本还在喊合并成脚本")
}

const streakGuard = /if \(batchStreak\.count < 2\) return ''/u.test(plugin)
if (!streakGuard) {
  errors.push('ERROR host-plugin/index.mjs: batchHint 少了"第一次不提示"的判据 —— 第一次单独点按就喊合并, 反而催模型去写脚本')
}

if (errors.length > 0) {
  for (const line of errors) console.log(line)
  console.log(`\n${errors.length} 条没过`)
  process.exit(1)
}
console.log('check-script-batch: 纪律 / 提示 / 复位 三件都过')
