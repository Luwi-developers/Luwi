/**
 * 写完先自检：只跑「这次改动碰得到」的判据
 *
 * 动机 (2026-12-07): 之前的自检就是跑一遍判据, 判据本身松, 自检就一起松 ——
 * 两轮外部复核提了 14 条, 一条都不是我自己看出来的。这个脚本把「看」变成固定动作:
 * 改完先跑它, 它按改动文件去挑判据, 挑不到就明说「没判据盯着这个文件」。
 *
 * 用法:
 *   node tools/check-changed.mjs                  # 工作区 + 暂存区 + 最近一次提交之前的所有改动
 *   node tools/check-changed.mjs --ref HEAD~3     # 相对某个提交
 *   node tools/check-changed.mjs --list           # 只列会跑哪些判据, 不跑
 *
 * 规则:
 *   - 改到的 tools/*.mjs：先 node --check
 *   - 每份判据都从自己的源码里读出「它读哪些文件」(引号里的相对路径)；
 *     与改动文件有交集就跑它
 *   - check-tools 与 check-judge-hygiene 永远跑（它们管判据本身）
 *   - 有任何一份红, 退出码 1；挑不到判据时不报红, 但要打出来
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

function argOf(name, fallback) {
  const at = process.argv.indexOf(name)
  return at >= 0 ? process.argv[at + 1] : fallback
}
const onlyList = process.argv.includes('--list')
const base = argOf('--ref', null)

function git(args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
}

/** 这次改了哪些文件 */
function changedFiles() {
  const paths = new Set()
  const ranges = base
    ? [`${base}...HEAD`]
    : [null, null] // null = 工作区/暂存区
  try {
    if (base) {
      git(['diff', '--name-only', ...ranges]).split('\n').filter(Boolean).forEach((p) => paths.add(p))
    } else {
      git(['diff', '--name-only', 'HEAD']).split('\n').filter(Boolean).forEach((p) => paths.add(p))
      git(['diff', '--name-only', '--cached']).split('\n').filter(Boolean).forEach((p) => paths.add(p))
      git(['status', '--porcelain']).split('\n').filter(Boolean).forEach((line) => paths.add(line.slice(3).trim()))
    }
  } catch (error) {
    console.error('读不到 git 改动:', error.message)
    process.exit(2)
  }
  return [...paths].filter((p) => p !== '').sort()
}

/** 判据源码里提到的、它在读的文件 */
const PATH_IN_JUDGE = /['"`]([A-Za-z0-9_@][A-Za-z0-9_@./-]*\.(?:kt|kts|js|mjs|cjs|yml|yaml|xml|json|md|txt|gradle))['"`]/gu

function watchedPaths(source) {
  const found = new Set()
  let match
  while ((match = PATH_IN_JUDGE.exec(source)) !== null) {
    const path = match[1]
    if (path.startsWith('tools/') || path.includes('/')) found.add(path)
  }
  return [...found]
}

const judges = readdirSync(here)
  .filter((name) => name.startsWith('check-') && name.endsWith('.mjs') && name !== 'check-changed.mjs')
  .sort()

const changed = changedFiles()
if (changed.length === 0) {
  console.log('没有改动, 不用自检')
  process.exit(0)
}

const touched = new Set(changed)
const picked = []
const blind = []
for (const name of changed) {
  if (name.endsWith('.mjs')) {
    const result = spawnSync(process.execPath, ['--check', join(root, name)], { cwd: root, encoding: 'utf8' })
    if (result.status !== 0) {
      console.log(`FAIL 语法 ${name}`)
      console.log(result.stderr.trim().split('\n').slice(0, 6).join('\n'))
      process.exit(1)
    }
  }
}

for (const judge of judges) {
  const source = readFileSync(join(here, judge), 'utf8')
  const watches = watchedPaths(source)
  const hit = watches.filter((path) => touched.has(path))
  if (hit.length > 0) picked.push({ judge, hit })
}

const always = ['check-tools.mjs', 'check-judge-hygiene.mjs']
for (const name of always) {
  if (!picked.some((one) => one.judge === name) && judges.includes(name)) picked.push({ judge: name, hit: ['(永远跑)'] })
}

// 改到的文件没有判据盯着, 单独列出来 —— 这正是"自检看不到"的地方
const pickedWatched = new Set(picked.flatMap((one) => one.hit))
for (const name of changed) {
  if (name.startsWith('.') || name.startsWith('_')) continue
  if (name === 'README.md' || name.endsWith('.png') || name.endsWith('.webp')) continue
  const covered = picked.some((one) => one.hit.includes(name)) || name.endsWith('.mjs')
  if (!covered) blind.push(name)
}

console.log(`改动 ${changed.length} 个文件, 挑中 ${picked.length} 份判据:`)
for (const one of picked) console.log(`  - ${one.judge}  ← ${one.hit.slice(0, 3).join(', ')}${one.hit.length > 3 ? ' …' : ''}`)
if (blind.length > 0) {
  console.log(`没有判据盯着的改动 (${blind.length}):`)
  for (const name of blind.slice(0, 12)) console.log(`  ! ${name}`)
}

if (onlyList) process.exit(0)

const failures = []
for (const one of picked) {
  const result = spawnSync(process.execPath, [join(here, one.judge)], { cwd: root, encoding: 'utf8' })
  const tail = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim().split('\n').slice(-2).join(' | ')
  if (result.status === 0) {
    console.log(`ok   ${one.judge}  ${tail}`)
  } else {
    console.log(`FAIL ${one.judge}  ${tail}`)
    failures.push(one.judge)
  }
}

if (failures.length > 0) {
  console.log(`\n${failures.length} 份判据红: ${failures.join(', ')}`)
  process.exit(1)
}
console.log(`\n全部 ${picked.length} 份判据通过`)
