/**
 * 读数: 闹钟到底准不准 (T5c 刀三)
 *
 * 读 `jobs.json` 与 `clock.json` (同一目录), 出四样东西:
 *   1 到点迟到 `lateness` 的 p50 / p95 / max —— 分位用 nearest-rank, 样本只有几条也不失真
 *   2 每条排期的 `lastLateMs` (最近一响比目标晚多少)
 *   3 `jumps` 次数 (系统钟被改过几次, 各差多少)
 *   4 `health` (ok / stale / untrusted)
 *
 * 用法: node tools/clock-stats.mjs [目录]
 *       目录缺省是当前目录; 设备上先把 `$DSH_HOME/lw` 拉下来, 指到它
 * 退出码: 0 = 读到了 (缺文件也算 0, 那时打印 0 条); 1 = 目录里有坏 JSON
 *
 * 例: node tools/clock-stats.mjs D:\apk\.lwtmp\lw
 */
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.argv[2] ?? '.'
const file = (name) => join(dir, name)
const fails = []

function load(name) {
  const path = file(name)
  if (!existsSync(path)) return null
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    fails.push(`${name}: ${error.message}`)
    return null
  }
}

/** nearest-rank 分位: 1 条样本时 p50 / p95 / max 都是那一条 */
export function percentile(sorted, ratio) {
  if (sorted.length === 0) return 0
  const rank = Math.max(1, Math.ceil(ratio * sorted.length))
  return sorted[Math.min(rank, sorted.length) - 1]
}

const clock = load('clock.json')
const jobs = load('jobs.json')

const late = (clock?.lateness ?? []).map((one) => Number(one.lateMs) || 0).sort((a, b) => a - b)
const jumps = clock?.jumps ?? []
const rows = jobs?.jobs ?? []

console.log(`clock-stats: jobs ${rows.length} · lateness ${late.length} · health ${clock?.health ?? 'untrusted'} · jumps ${jumps.length}`)
console.log(`late p50=${percentile(late, 0.5)}ms p95=${percentile(late, 0.95)}ms max=${percentile(late, 1)}ms`)
for (const row of rows) {
  console.log(
    `${row.source}/${row.id} lastLate=${Number(row.lastLateMs) || 0}ms nextAt=${row.nextAt} then=${row.then ?? '?'}`,
  )
}
for (const jump of jumps) console.log(`jump at=${jump.atUtcMs} delta=${jump.deltaMs}ms sys=${jump.sysMs}`)
for (const line of fails) console.log(' - ' + line)
process.exit(fails.length === 0 ? 0 : 1)
