#!/usr/bin/env node
// 门户会话索引的判据 (2.8.2 T8a)
//
// 查五件事:
//   ① 全是纯函数: 模块里不读盘、不碰 DOM、不引 node 内建之外的东西 (这一层将来要进浏览器)
//   ② 建索引: 会话按最后一次改动倒序; 场账能认的会话并进那一场, 认不了的单独成"散场"不至于消失
//   ③ 窗口按场算: 默认 5 场, 上翻要几场给几场, 还有余量时 `truncated` 为真
//   ④ 搜索: 大小写不敏感, 标题与 id 尾巴都算, 空词返回全部
//   ⑤ 定位: 能报出"第几场第几个", 没有就 null
//
// 用法: node D:\k40\Luwi\tools\check-session-index.mjs

import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const failures = []
const notes = []

function check(name, ok, detail) {
  if (ok) return
  failures.push(detail === undefined ? name : `${name} —— ${detail}`)
}

const rel = 'presets/luwi-portal/lib/session-index.js'
const path = join(root, rel)
if (!existsSync(path)) {
  console.error(`check-session-index: FAIL (1)\n  - 缺少文件: ${rel}`)
  process.exit(1)
}
const source = readFileSync(path, 'utf8')

/* ── 一、纯函数 ──────────────────────────────────────────────────────── */

check('不读盘', !/\b(readFileSync|writeFileSync|readdirSync|createReadStream)\b/u.test(source))
check('不碰 DOM', !/\b(document|window|localStorage|fetch)\b/u.test(source))
check('不 import node 内建', !/from ['"]node:/u.test(source))
check(
  '导出五样',
  ['buildSessionIndex', 'sessionWindow', 'querySessions', 'locate', 'titleOf'].every((name) => new RegExp(`export function ${name}\\(`, 'u').test(source)),
)

const mod = await import(pathToFileURL(path).href)

/* ── 二、建索引 ──────────────────────────────────────────────────────── */

const snapshot = {
  byId: {
    's-a': { id: 's-a', displayTitle: '夏天那张照片', updatedAt: 3000, cwd: '/w' },
    's-b': { id: 's-b', displayTitle: '', blank: true, updatedAt: 2000, cwd: '/w' },
    's-c': { id: 's-c', displayTitle: 'B站刷一刷', updatedAt: 5000, cwd: '/w' },
    's-d': { id: 's-d', displayTitle: '', updatedAt: 0, cwd: '/w' },
  },
}
const runs = [
  { day: '2026-12-03', mode: 'talk', session: 's-a', turns: 3 },
  { day: '2026-12-04', mode: 'talk', session: 's-c', turns: 1 },
  { day: '2026-12-04', mode: 'work', session: 's-x', turns: 2 },
]
const index = mod.buildSessionIndex(snapshot, runs)

check('会话都进来了', index.sessions.length === 4, String(index.sessions.length))
check(
  '按最后一次改动倒序',
  index.sessions.map((one) => one.id).join(',') === 's-c,s-a,s-b,s-d',
  index.sessions.map((one) => one.id).join(','),
)
check('标题兜底', index.sessions.find((one) => one.id === 's-b').title === '空白对话')
check('场账能认的会话带上场键', index.sessions.find((one) => one.id === 's-a').run.key === '2026-12-03/talk')
check('认不出的会话成散场但不丢', index.runs.some((one) => one.key === '散/s-b'))
check('场按最后改动倒序', index.runs[0].key === '2026-12-04/talk', index.runs[0]?.key)

/* ── 三、窗口按场算 ──────────────────────────────────────────────────── */

const many = {
  byId: Object.fromEntries(
    Array.from({ length: 7 }, (_, at) => [`s-${at}`, { id: `s-${at}`, displayTitle: `第 ${at} 场`, updatedAt: 1000 + at }]),
  ),
}
const manyRuns = Array.from({ length: 7 }, (_, at) => ({
  day: `2026-12-0${at + 1}`,
  mode: 'talk',
  session: `s-${at}`,
  turns: 1,
}))
const wide = mod.buildSessionIndex(many, manyRuns)

const first = mod.sessionWindow(wide)
check('默认 5 场', first.runs.length === 5, String(first.runs.length))
check('还有余量时 truncated', first.truncated === true)
check('报出还有几场', first.older === 2, String(first.older))
check('最前的是最新一场', first.runs[0].key === '2026-12-07/talk', first.runs[0]?.key)

const more = mod.sessionWindow(wide, { runs: 10 })
check('要几场给几场', more.runs.length === 7 && more.truncated === false, `${more.runs.length}/${more.truncated}`)
check('窗口里的场会话都对得上', more.runs.every((one) => Array.isArray(one.sessions) && one.sessions.length === 1))

/* ── 四、搜索与定位 ──────────────────────────────────────────────────── */

check('空词返回全部', mod.querySessions(index, '   ').length === 4)
check(
  '标题大小写不敏感',
  mod.querySessions(index, 'b站').map((one) => one.id).join(',') === 's-c',
  mod.querySessions(index, 'b站').map((one) => one.id).join(','),
)
check('id 尾巴也认', mod.querySessions(index, 'a').some((one) => one.id === 's-a'))
check('搜不到就是空', mod.querySessions(index, '不存在的词').length === 0)

const at = mod.locate(index, 's-c')
check('定位到场与位', at !== null && at.run === 0 && at.at === 0, JSON.stringify(at))
check('定位不到为 null', mod.locate(index, '没有这条') === null)

/* ── 报 ──────────────────────────────────────────────────────────────── */

notes.push(`七场里默认窗口 ${first.runs.length} 场, 还要看 ${first.older} 场`)
notes.push('窗口按场算 (不是按会话条数), 上翻哨兵直接吃 `older`')

if (failures.length > 0) {
  console.error(`check-session-index: FAIL (${failures.length})`)
  for (const one of failures) console.error(`  - ${one}`)
  process.exit(1)
}
console.log('check-session-index: PASS')
for (const one of notes) console.log(`  · ${one}`)
