/**
 * 门户的会话索引 (2.8.2 T8a)
 *
 * 数据只有两处, 这一层不新建任何文件:
 *  - **会话表**: dsh 自己的 `ctx.sessions.list.getSnapshot()` (只有 `byId` 被用到);
 *  - **场账**: T2 的 `run.json` (一场一天, `{ day, mode, session, turns, ... }`)。
 *
 * 「场」是这一层的单位: 一场 = 一场对话, 用 `day` + `mode` 认, 会话 id 是它的身子。
 * 窗口按场算 —— 一次看最近 5 场, 上翻再要 5 场 (T8b 的哨兵就吃这个返回值)。
 *
 * 全是纯函数: 不读盘、不碰 DOM、不改入参。判据 `tools/check-session-index.mjs` 真跑它们。
 */

/** 一次窗口看几场 */
export const WINDOW_RUNS = 5

/** 一场里最多放几条 (T8c 的列表也是这个上限) */
export const WINDOW_MAX = 20

/** 标题: 有 displayTitle 用它, 空白场说"空白对话", 其余的"新对话" —— 与门户那一列同一口径 */
export function titleOf(summary) {
  const raw = summary && typeof summary.displayTitle === 'string' ? summary.displayTitle.trim() : ''
  if (raw !== '') return raw
  return summary && summary.blank === true ? '空白对话' : '新对话'
}

/** 场键: 同一天同一 mode 算一场 */
export function runKeyOf(run) {
  const day = run && typeof run.day === 'string' ? run.day : ''
  const mode = run && run.mode === 'work' ? 'work' : 'talk'
  return `${day}/${mode}`
}

/** `at` 读不到时不当 1970 比, 一律沉底 */
function atOf(value) {
  const at = Number(value)
  return Number.isFinite(at) && at > 0 ? at : 0
}

/**
 * 快照 + 场账 → 索引
 *
 * @param {object} snapshot `ctx.sessions.list.getSnapshot()`
 * @param {Array<object>} runs 场账 (读 `run.json` 里当天那几场; 没有就传空数组)
 * @returns {{sessions: object[], runs: object[]}}
 */
export function buildSessionIndex(snapshot, runs) {
  const byId = snapshot && typeof snapshot === 'object' && snapshot.byId ? snapshot.byId : {}
  const ledger = Array.isArray(runs) ? runs : []
  const sessionOf = new Map()
  for (const run of ledger) {
    const session = run && typeof run.session === 'string' && run.session !== '' ? run.session : ''
    if (session !== '') sessionOf.set(session, { key: runKeyOf(run), day: String(run.day ?? ''), mode: run.mode === 'work' ? 'work' : 'talk' })
  }

  const sessions = []
  for (const id of Object.keys(byId)) {
    const summary = byId[id]
    if (!summary || typeof summary !== 'object') continue
    const key = typeof summary.id === 'string' && summary.id !== '' ? summary.id : String(id)
    sessions.push({
      id: key,
      title: titleOf(summary),
      at: atOf(summary.updatedAt),
      blank: summary.blank === true,
      run: sessionOf.get(key) ?? null,
    })
  }
  sessions.sort((a, b) => (a.at === b.at ? (a.id < b.id ? 1 : -1) : b.at - a.at))

  const buckets = new Map()
  for (const session of sessions) {
    // 没有场账的会话自成一"散场", 让它至少能出现在最近列表里, 不至于凭空消失
    const key = session.run ? session.run.key : `散/${session.id}`
    if (!buckets.has(key)) {
      buckets.set(key, {
        key,
        day: session.run ? session.run.day : '',
        mode: session.run ? session.run.mode : '',
        at: 0,
        sessions: [],
      })
    }
    const bucket = buckets.get(key)
    bucket.sessions.push(session.id)
    if (session.at > bucket.at) bucket.at = session.at
  }

  const runRows = [...buckets.values()].sort((a, b) => (a.at === b.at ? (a.key < b.key ? 1 : -1) : b.at - a.at))
  return { sessions, runs: runRows }
}

/**
 * 最近几场的窗口
 *
 * @param {{runs: object[]}} index `buildSessionIndex` 的返回值
 * @param {{runs?: number}} options 一次要几场 (默认 5)
 */
export function sessionWindow(index, options = {}) {
  const all = index && Array.isArray(index.runs) ? index.runs : []
  const want = Math.max(1, Number(options.runs) > 0 ? Math.floor(Number(options.runs)) : WINDOW_RUNS)
  const shown = all.slice(0, want)
  return {
    runs: shown,
    truncated: all.length > shown.length,
    older: Math.max(0, all.length - shown.length),
  }
}

/**
 * 搜索: 大小写不敏感, 命中标题或 id 尾巴都算 (与门户那一列同一口径)
 */
export function querySessions(index, text) {
  const all = index && Array.isArray(index.sessions) ? index.sessions : []
  const needle = String(text === undefined || text === null ? '' : text).trim().toLowerCase()
  if (needle === '') return all.slice()
  return all.filter((one) => `${one.title} ${one.id}`.toLowerCase().includes(needle))
}

/** 定位: 这条会话落在第几场、场里第几个 (T8c 的"跳转定位"用它) */
export function locate(index, id) {
  const all = index && Array.isArray(index.runs) ? index.runs : []
  for (let run = 0; run < all.length; run += 1) {
    const at = all[run].sessions.indexOf(id)
    if (at >= 0) return { run, at, key: all[run].key }
  }
  return null
}
