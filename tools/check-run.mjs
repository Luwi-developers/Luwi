#!/usr/bin/env node
// T2 场层: 一天一场的判据
//
// 查六件事 (照 1-分任务计划 T2 的判据):
//   ① 跨天必新开
//   ② 同一天 200 轮仍同一 session (turns 不参与切场)
//   ③ 交接包四样齐全才算齐
//   ④ act → mode 三例 (say / explore / both)
//   ⑤ recent 最多三条
//   ⑥ 同一天 talk 场遇到要动手的活时 why 写「细看顺延」
//
// 用法: node D:\apk\Luwi\tools\check-run.mjs

import {
  MODE_TALK,
  MODE_WORK,
  RECENT_MAX,
  HANDOFF_KEYS,
  modeOf,
  blankRun,
  planNextRun,
  handoffMissing,
  handoffText,
  appendRecent,
  bumpTurns,
  normalizeRun,
} from '../host-plugin/run-state.mjs'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const failures = []
const notes = []

function readText(rel) {
  const path = join(root, rel)
  return existsSync(path) ? readFileSync(path, 'utf8') : ''
}

function expect(ok, message) {
  if (!ok) failures.push(message)
}

function same(actual, expected, message) {
  expect(actual === expected, `${message} (期望 ${JSON.stringify(expected)}, 实得 ${JSON.stringify(actual)})`)
}

/* ① 跨天必新开 */

const yesterday = normalizeRun(
  { day: '2026-12-05', session: 'session-a', mode: MODE_WORK, turns: 7, recent: ['看完设置页'] },
  { day: '2026-12-05' },
)
const crossed = planNextRun(yesterday, { day: '2026-12-06', session: 'session-a', act: 'say' })
expect(crossed.start === true, '① 跨天应该新开一场')
same(crossed.why, 'cross-day', '① 跨天的 why')
same(crossed.run.day, '2026-12-06', '① 新一场记在新的一天')
same(crossed.run.turns, 0, '① 新一场轮数归零')
same(crossed.run.mode, MODE_TALK, '① 新一场按这一次的 act 定档')

/* ② 同一天 200 轮仍同一 session */

let held = blankRun({ day: '2026-12-06', session: 'session-b', mode: MODE_TALK })
for (let i = 0; i < 200; i += 1) {
  const step = planNextRun(held, { day: '2026-12-06', session: 'session-b', act: 'say' })
  expect(step.start === false, '② 同一天不该开新场')
  same(step.why, 'same-day', '② 同一天的 why')
  held = bumpTurns(step.run)
}
same(held.turns, 200, '② 两百轮都记在同一场')
same(held.session, 'session-b', '② session 没换')
expect(held.day === '2026-12-06', '② 日期没漂')

/* ③ 交接包四样齐全 */

same(handoffMissing(null).length, HANDOFF_KEYS.length, '③ 没有交接包时四样都缺')
const half = handoffMissing({ episodes: ['A'], nextTask: '', openWishes: [], checks: [] })
expect(half.includes('nextTask'), '③ 空的 nextTask 算缺')
expect(half.includes('openWishes'), '③ 空的 openWishes 算缺')
expect(half.includes('checks'), '③ 空的 checks 算缺')
expect(!half.includes('episodes'), '③ 有结论就不算缺')
const whole = handoffMissing({ episodes: ['A'], nextTask: '把设置页关掉', openWishes: ['想看她自己列清单'], checks: ['单手模式'] })
same(whole.length, 0, '③ 四样都齐时不该报缺')
const text = handoffText({ episodes: ['A', 'B'], nextTask: '把设置页关掉', openWishes: [], checks: [] })
expect(text.includes('最近看出来的 2 条'), '③ 交接正文要点出条数')
expect(text.includes('把设置页关掉'), '③ 交接正文要带下一件事')
expect(text.includes('还没了的事: 没有'), '③ 空的那一样写「没有」')

/* ④ act → mode 三例 */

same(modeOf('say'), MODE_TALK, '④ say 是 talk')
same(modeOf('explore'), MODE_WORK, '④ explore 是 work')
same(modeOf('both'), MODE_WORK, '④ both 是 work')

/* ⑤ recent 最多三条 */

let kept = blankRun({ day: '2026-12-06', session: 'session-c' })
for (const line of ['一', '二', '三', '四', '五']) kept = appendRecent(kept, line)
same(kept.recent.length, RECENT_MAX, '⑤ recent 只留三条')
same(kept.recent[0], '三', '⑤ 挤掉最老的那条')
same(kept.recent[2], '五', '⑤ 最新的在最后')
const blankKept = appendRecent(kept, '   ')
same(blankKept.recent.length, RECENT_MAX, '⑤ 空白不占位')

/* ⑥ 同日 talk 场遇到要动手的活: 顺延, 不换场 */

const talkRun = normalizeRun({ day: '2026-12-06', session: 'session-d', mode: MODE_TALK, turns: 3 })
const deferred = planNextRun(talkRun, { day: '2026-12-06', session: 'session-d', act: 'explore' })
expect(deferred.start === false, '⑥ 同一天不因要动手就开新场')
same(deferred.why, '细看顺延', '⑥ 顺延的说明')
same(deferred.mode, MODE_TALK, '⑥ 场子还是 talk')
const workRun = normalizeRun({ day: '2026-12-06', session: 'session-e', mode: MODE_WORK, turns: 1 })
const stillWork = planNextRun(workRun, { day: '2026-12-06', session: 'session-e', act: 'explore' })
same(stillWork.why, 'same-day', '⑥ work 场遇到探索只是接着干')

/* ⑦ 接线: index.mjs 真的读写这一本, 而且两处都在 (复用那一支与新开那一支) */

const host = readText('host-plugin/index.mjs')
expect(host.includes("from './run-state.mjs'"), '⑦ index.mjs 没有从 run-state.mjs 引进来')
expect(host.includes("const RUN_STATE_FILE = 'run.json'"), '⑦ 账本文件名没钉成 run.json')
expect(host.includes('await runStateLoad()'), '⑦ index.mjs 没有读这一本账')
expect(
  host.includes("planNextRun(runBook, { day: today, session: proactiveRun.session, act: 'say' })"),
  '⑦ 判定没有接上 planNextRun',
)
expect(
  host.includes('runStateSave({ ...runPlan.run, day: today, session: sessionId, mode: MODE_TALK })'),
  '⑦ 复用 / 新开两支没有把这一场记成 talk',
)
expect(
  !host.slice(host.indexOf('async function startProactive(ctx, options = {})'), host.indexOf('/* ── 探索')).includes('writeOpenLine'),
  '⑦ startProactive 不许再预写固定开场行 (2.8.3 P0)',
)
expect(!host.includes('requireRunPath('), '⑦ 缺 DSH_HOME 时不该抛错 (应当什么也不做)')

/* ⑧ 探索那一场也记进同一本账, 且留有回退开关 (sim.json.session.legacy) */

expect(
  host.includes('async function runLegacyMode()') && host.includes('sim?.session?.legacy === true'),
  '⑧ 没有 session.legacy 这条回退开关',
)
expect(
  host.includes("planNextRun(runBook, { day: today, session: exploreRun.session, act: 'explore' })"),
  '⑧ 探索那一场没有走 planNextRun',
)
expect(
  host.includes('if (legacyRun || runPlan.start) {'),
  '⑧ 探索那一场没有按判定决定要不要新建会话',
)
expect(
  host.includes('created === null ? String(runPlan.run.session) : String(created.sessionId)'),
  '⑧ 探索那一场没有复用今天这一场的 session',
)
expect(
  host.includes('runStateSave(appendRecent({ ...runPlan.run, day: today, session: sessionId, mode: MODE_WORK }, openLine))'),
  '⑧ 探索那一场没有记进 run.json',
)
expect(modeOf('explore') === 'work', '⑧ explore 应当记成 work 档')
expect(
  planNextRun({ day: '2026-12-05', session: 's1', mode: 'work', turns: 3, recent: [] },
    { day: '2026-12-05', session: 's1', act: 'explore' }).start === false,
  '⑧ 同一天同一场再点探索时不该新开',
)
expect(
  planNextRun({ day: '2026-12-05', session: 's1', mode: 'work', turns: 3, recent: [] },
    { day: '2026-12-06', session: 's1', act: 'explore' }).start === true,
  '⑧ 跨天点探索时应当新开',
)

/* ⑨ 聊天场不碰屏: 今天这一场是 talk 时, 屏类工具由硬闸回「改走轻探」 */

expect(host.includes('let currentRunMode = null'), '⑨ 没有记住今天这一场是哪一档')
expect(
  host.includes("currentRunMode = typeof run.mode === 'string' && run.mode !== '' ? run.mode : null"),
  '⑨ 落账时没有把档记下来',
)
expect(host.includes('async function runStateRestore()'), '⑨ 重启之后没有把档接回来')
expect(host.includes('void runStateBoot()'), '⑨ 注册时没有调用恢复')
expect(
  host.includes("if (screen && currentRunMode === 'talk') {"),
  '⑨ 聊天场的屏闸没接上',
)
expect(
  host.includes('start an exploration (lw_explore op=start)'),
  '⑨ 拒绝时没有指路「改走轻探」',
)
expect(
  host.indexOf("if (screen && currentRunMode === 'talk') {")
    < host.indexOf('const acting = proactiveActing()', host.indexOf('function proactiveGate(exec)')),
  '⑨ 聊天场的屏闸应当在档位判定之前',
)

/* ⑩ 跨天开场: 交接包四样拼进新开那一场的正文, 缺哪样就写出来 */

expect(host.includes('async function runHandoffPack()'), '⑩ 没有读交接包这一步')
expect(host.includes('await readEpisodes()'), '⑩ 交接的"情节"没有从 episodes 读')
expect(host.includes('exploreTaskPath()'), '⑩ 交接的 nextTask 没有读探索卡')
expect(host.includes('await readWishes()'), '⑩ 交接的 wish 没有读')
expect(host.includes('routerStatePath()'), '⑩ 交接的 checks 没有读')
expect(host.includes("if (runPlan.why === 'cross-day') {"), '⑩ 只在跨天那一次接交接包')
expect(host.includes('handoffMissing(pack)'), '⑩ 缺哪样没算出来')
expect(host.includes("交接包不全: 缺 ${missing.join(' / ')}, 已知的就这些"), '⑩ 缺了也不说')
expect(
  (host.match(/\+ handoff, via: 'proactive'/g) ?? []).length === 1,
  '⑩ 交接包只该拼在"新开这一场"那一处',
)
expect(handoffText({ episodes: ['a'], nextTask: 'b', openWishes: ['c'], checks: ['d'] }).includes('b'),
  '⑩ handoffText 没把 nextTask 写进正文')
expect(handoffMissing({ episodes: [], nextTask: '', openWishes: [], checks: [] }).length === 4,
  '⑩ 四样全缺时该报四样')

/* ⑪ 旧账迁移: 只在 run.json 还没有时补一次, 旧文件只读保留 */

const migrateStart = host.indexOf('async function runStateMigrate()')
const migrateEnd = host.indexOf('async function runStateBoot()')
expect(migrateStart > 0 && migrateEnd > migrateStart, '⑪ 没有这一次性迁移')
const migrate = migrateStart > 0 && migrateEnd > migrateStart ? host.slice(migrateStart, migrateEnd) : ''
expect(migrate.includes('if ((await readRouterJson(path)) !== null) return false'), '⑪ 已经有 run.json 时不该再写')
expect(migrate.includes('readRouterJson(proactiveStatePath())'), '⑪ 没有从主动那一本旧账读')
expect(migrate.includes('readRouterJson(exploreStatePath())'), '⑪ 没有从探索那一本旧账读')
expect(migrate.includes("mode: 'talk'") && migrate.includes("mode: 'work'"), '⑪ 两本旧账各自该记成什么档')
expect(migrate.includes('await runStateSave(run)'), '⑪ 迁移结果没有落盘')
expect(!/unlink\(|\brm\(|rmSync\(|truncate\(/.test(migrate), '⑪ 迁移不许删旧文件')
expect(host.includes('await runStateMigrate()\n  await runStateRestore()'), '⑪ 启动时应当先迁移再恢复')

/* 收尾 */

if (failures.length === 0) {
  notes.push('十一节都过: 跨天新开 / 同日不切 / 交接四样 / act 三例 / recent 三条 / 顺延 / 接线 / 探索并账 / 聊天场不碰屏 / 跨天交接 / 旧账迁移')
  console.log(notes.map((line) => `- ${line}`).join('\n'))
  process.exit(0)
}
console.log(failures.map((line) => `- ${line}`).join('\n'))
process.exit(1)
