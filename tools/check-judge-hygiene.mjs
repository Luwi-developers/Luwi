/**
 * 判据自己的闸: 读源码的 `includes` 不许把注释掉的代码也算通过
 *
 * 为什么要有这一条 (2026-12-07 的教训): 插件段那八条断言用 `settings.includes('一整行代码')`,
 * 外部复审当场演示 —— 把 `endActions = { PluginBadge(states[index]) }` 前面加个 `//`, 八条
 * 照样全绿。`includes` 测的是"这行字还在不在", 注释掉之后它当然还在。这类断言等于自测在骗人
 *
 * 判据是一张棘轮 (ratchet), 不是一次性全清:
 *
 *   > **读源码的判据里, "带代码形状的 includes 字面量" 的条数不许涨。**
 *
 * 现状记在 `tools/judge-hygiene-allow.json` (每份判据一行计数)。清一份, 计数就往下调一点;
 * 新写一份带这种断言的判据, 当场红 —— 逼着写的人先去注释再比
 *
 * 用法:
 *   node tools/check-judge-hygiene.mjs                 # 只看有没有涨
 *   node tools/check-judge-hygiene.mjs --bootstrap     # 把当前条数写进 allow 表 (初始化用)
 *
 * 退出码: 0 没涨 / 1 有新涨的 (或新文件里就带这种断言)
 */
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join, basename } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const allowPath = join(here, 'judge-hygiene-allow.json')
const bootstrap = process.argv.includes('--bootstrap')

/** 这些判据读的是"会写注释的源码", 断言才可能踩到"注释掉也算过" */
const SOURCE_READ = /(?:await\s+read|readFile|readFileSync)\(\s*['"`]([^'"`]+\.(?:kt|js|mjs|ts))['"`]/u

/** 什么样的字面量算"带代码形状": 括号 / 箭头 / 赋值 / 大括号 —— 散文里不会有这些 */
const CODEY = /[(){}]|->|\s=\s/u

/**
 * 数一份判据里"读源码用的 includes 里带代码形状"的条数
 *
 * 只数 `.includes('...')` 与 `.includes("...")` 这一种写法: 正则字面量 (`/.../.test(src)`)
 * 不受影响 —— 它匹配的是"还在不在", 但至少不会被一行注释骗过? 不, 也会。所以正则那一类
 * 单独记一条 note, 不进棘轮 (要收紧得连正则可读性一起改, 太大了)
 */
function looseIncludes(text) {
  let count = 0
  // 带上"谁在 includes": `stripKotlinComments(x).includes(...)` 这种已经去过注释的, 不算松
  const pattern = /([A-Za-z_$][\w$]*(?:\([^()]*\))?)\.includes\(\s*(['"])((?:\\.|(?!\2).)*)\2/g
  let match
  while ((match = pattern.exec(text)) !== null) {
    if (!CODEY.test(match[3])) continue
    if (/^(?:stripKotlinComments|stripComments|withoutComments)$/u.test(match[1])) continue
    if (/Live$|Clean$|Stripped$/u.test(match[1])) continue
    count += 1
  }
  return count
}

const files = readdirSync(here)
  .filter((one) => /^check-.*\.mjs$/u.test(one))
  .filter((one) => one !== 'check-judge-hygiene.mjs')
  .filter((one) => SOURCE_READ.test(readFileSync(join(here, one), 'utf8')))

/** 界面上的同步读: `remember(...) { Something(context) }` —— 这类调用在组合期跑, 读盘就卡帧 */
const UI_SOURCE = join(root, 'app/src/main/java/io/github/yuloong07star/luwi/ui/SettingsScreen.kt')
const UI_SYNC = /remember\([^)]*\)\s*\{\s*[A-Za-z_][\w.]*\(context\)/gu
const uiSyncCount = (readFileSync(UI_SOURCE, 'utf8').match(UI_SYNC) ?? []).length

const current = {}
for (const one of files) current[one] = looseIncludes(readFileSync(join(here, one), 'utf8'))

if (bootstrap) {
  const entries = Object.fromEntries(Object.entries(current).filter(([, n]) => n > 0).sort())
  writeFileSync(
    allowPath,
    JSON.stringify(
      {
        note: '两张棘轮: 判据里的松断言 + 设置页上的同步读 (只许降). 由 --bootstrap 生成',
        since: '2026-12-07',
        files: entries,
        uiSyncReads: uiSyncCount,
      },
      null,
      2,
    ) + '\n',
  )
  console.log(`已写 ${basename(allowPath)}: ${Object.keys(entries).length} 份判据, ${Object.values(entries).reduce((a, b) => a + b, 0)} 条松断言, 设置页 ${uiSyncCount} 处同步读`)
  process.exit(0)
}

if (!existsSync(allowPath)) {
  console.error(`缺 ${basename(allowPath)}: 先跑 node tools/check-judge-hygiene.mjs --bootstrap`)
  process.exit(1)
}

const table = JSON.parse(readFileSync(allowPath, 'utf8'))
const allowed = table.files ?? {}
const uiAllowed = table.uiSyncReads ?? 0
const failures = []
const shrunk = []
for (const [one, count] of Object.entries(current)) {
  const limit = allowed[one] ?? 0
  if (count > limit) failures.push(`${one}: ${count} 条 (表里 ${limit})`)
  else if (count < limit) shrunk.push(`${one}: ${count} (表里 ${limit})`)
}

let pass = 0
let fail = 0
for (const one of failures) {
  console.log(`FAIL ${one} —— 读源码的 includes 涨了; 注释掉也能过. 先去掉注释再比, 或改用能判逻辑的断言`)
  fail += 1
}
if (uiSyncCount > uiAllowed) {
  console.log(`FAIL 设置页上的同步读涨了: ${uiSyncCount} 处 (表里 ${uiAllowed}) —— remember 里读盘会卡首帧, 挪到 LaunchedEffect + Dispatchers.IO`)
  fail += 1
} else {
  pass += 1
  if (uiSyncCount < uiAllowed) console.log(`note 设置页同步读可以往下调: ${uiSyncCount} (表里 ${uiAllowed})`)
}

if (failures.length === 0) {
  console.log('ok   没有新涨的松断言')
  pass += 1
}
if (shrunk.length > 0) {
  console.log(`note 表里的数可以往下调 (清掉了几条): ${shrunk.join('; ')}`)
}

console.log(`\n${pass} / ${pass + fail} 条通过`)
process.exit(fail === 0 ? 0 : 1)
