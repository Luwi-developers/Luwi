// T2 场层: 一天一场的账, 纯函数
//
// 这一份只管形状与判定, 不碰文件也不开 session: 谁调它 (host-plugin / 面板 / 判据) 自己负责读写
// 形状照 1-分任务计划 T2 的步骤 1: day / session / mode / turns / lastSay / lastExplore / recent
// turns 只做记录, 不参与切场判定 (主人 12-03: 按天计场, 不按轮数)

export const MODE_TALK = 'talk'
export const MODE_WORK = 'work'

/** 主动对话来源记号 (2.8.3 P0: talk / proactive 一起记, 重启后仍认得出这一场) */
export const SOURCE_PROACTIVE = 'proactive'

/** 这一本账记的是不是这一场 talk 场 (talk / work 共用 agent 预设, 只能按 session + mode 判) */
export function isTalkRun(run, sessionId) {
  if (!run || typeof run !== 'object') return false
  const id = String(sessionId ?? '').trim()
  if (id === '' || String(run.session ?? '') !== id) return false
  return run.mode === MODE_TALK
}

/** 一场只留最近三条, 老的挤掉 */
export const RECENT_MAX = 3

/** 交接包四样, 少一样就 fail loud (计划步骤 3) */
export const HANDOFF_KEYS = ['episodes', 'nextTask', 'openWishes', 'checks']

/** 判断层给的 act 映射成场: 想说话就 talk, 要动手或两样都要就 work */
export function modeOf(act) {
  if (act === 'say') return MODE_TALK
  if (act === 'explore' || act === 'both') return MODE_WORK
  return null
}

export function blankRun({ day, session = null, mode = MODE_TALK } = {}) {
  const keptMode = mode === MODE_WORK ? MODE_WORK : MODE_TALK
  return {
    day: String(day ?? ''),
    session: session === null ? null : String(session),
    mode: keptMode,
    source: keptMode === MODE_TALK ? SOURCE_PROACTIVE : '',
    turns: 0,
    lastSay: '',
    lastExplore: '',
    recent: [],
  }
}

/**
 * 这一场要不要新开
 *
 * 回 { start, why, mode, run }: start=false 时 run 是接着用的那一份 (原样, 调用方自己 bumpTurns)
 * 名字都短, 因为 host-plugin 那边每天调它好几次
 */
export function planNextRun(prev, { day, session, act, hasSession = true } = {}) {
  const today = String(day ?? '')
  if (!hasSession || !session) {
    return fresh(today, session, act, 'no-session')
  }
  if (!prev || !prev.session) {
    return fresh(today, session, act, 'first-run')
  }
  if (String(prev.day) !== today) {
    return fresh(today, session, act, 'cross-day')
  }
  const asked = modeOf(act)
  const held = prev.mode === MODE_WORK ? MODE_WORK : MODE_TALK
  if (asked === MODE_WORK && held === MODE_TALK) {
    // 同一天里 talk 场遇到要动手的活: 不换场, 记成顺延, 由下一场 (跨天) 去干
    return { start: false, why: '细看顺延', mode: held, run: prev }
  }
  return { start: false, why: 'same-day', mode: held, run: prev }

  function fresh(dayText, sessionId, actAgain, why) {
    const mode = modeOf(actAgain) ?? MODE_TALK
    return { start: true, why, mode, run: blankRun({ day: dayText, session: sessionId, mode }) }
  }
}

/** 跨天要带过去的四样, 缺什么回什么 (空数组就是齐了) */
export function handoffMissing(pack) {
  if (!pack || typeof pack !== 'object') return [...HANDOFF_KEYS]
  return HANDOFF_KEYS.filter((key) => {
    const value = pack[key]
    if (Array.isArray(value)) return value.length === 0
    return typeof value !== 'string' || value.trim() === ''
  })
}

/** 把交接包写成开场正文那一段, 四样按固定次序, 空的那一样直接写「没有」 */
export function handoffText(pack) {
  const safe = pack && typeof pack === 'object' ? pack : {}
  const episodes = Array.isArray(safe.episodes) ? safe.episodes.filter(Boolean) : []
  const wishes = Array.isArray(safe.openWishes) ? safe.openWishes.filter(Boolean) : []
  const checks = Array.isArray(safe.checks) ? safe.checks.filter(Boolean) : []
  return [
    '上一场留下的:',
    `- 最近看出来的 ${episodes.length} 条: ${episodes.length === 0 ? '没有' : episodes.join(' / ')}`,
    `- 下一件要做的: ${String(safe.nextTask ?? '').trim() || '没有'}`,
    `- 还没了的事: ${wishes.length === 0 ? '没有' : wishes.join(' / ')}`,
    `- 待复核: ${checks.length === 0 ? '没有' : checks.join(' / ')}`,
  ].join('\n')
}

/** 一条结论记进来, 只留最近三条 (新的在后) */
export function appendRecent(run, text) {
  const said = String(text ?? '').trim()
  const kept = Array.isArray(run?.recent) ? run.recent.filter(Boolean) : []
  if (said === '') return { ...run, recent: kept.slice(-RECENT_MAX) }
  return { ...run, recent: [...kept, said].slice(-RECENT_MAX) }
}

/** 一轮开算: 只有这一处加数, 切场判定不看它 */
export function bumpTurns(run) {
  return { ...run, turns: Math.max(0, Number(run?.turns) || 0) + 1 }
}

/** 落盘前收一遍: 缺字段补默认, 免得读到旧账时各处都要判空 */
export function normalizeRun(raw, { day = '', session = null } = {}) {
  if (!raw || typeof raw !== 'object') return blankRun({ day, session })
  const mode = raw.mode === MODE_WORK ? MODE_WORK : MODE_TALK
  // 来源由 mode 定死: talk 档就是 proactive (老 run.json 缺 source 也补齐), work 档不冒充
  const source = mode === MODE_TALK ? SOURCE_PROACTIVE : ''
  return {
    day: String(raw.day ?? day ?? ''),
    session: raw.session === null || raw.session === undefined ? null : String(raw.session),
    mode,
    source,
    turns: Math.max(0, Number(raw.turns) || 0),
    lastSay: String(raw.lastSay ?? ''),
    lastExplore: String(raw.lastExplore ?? ''),
    recent: (Array.isArray(raw.recent) ? raw.recent.filter(Boolean) : []).slice(-RECENT_MAX),
  }
}
