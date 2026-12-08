// 判据: 时间的唯一排程者 (LwJobs)
//
// 跑法: node tools/check-jobs.mjs
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const read = (p) => readFileSync(join(root, p), 'utf8')

const jobsPath = 'app/src/main/java/io/github/yuloong07star/luwi/time/LwJobs.kt'
const receiverPath = 'app/src/main/java/io/github/yuloong07star/luwi/time/LwJobsReceiver.kt'
const testPath = 'app/src/test/java/io/github/yuloong07star/luwi/time/LwJobsTest.kt'

const fails = []
let passed = 0
const check = (name, fn) => {
  try {
    fn()
    passed += 1
  } catch (error) {
    fails.push(`${name}: ${error.message}`)
  }
}
const must = (ok, message) => {
  if (!ok) throw new Error(message)
}

const jobs = read(jobsPath)
const receiver = read(receiverPath)
const test = read(testPath)

// 一、全仓只有一处 setAlarmClock
function ktFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) ktFiles(full, out)
    else if (name.endsWith('.kt')) out.push(full)
  }
  return out
}
const allKt = ktFiles(join(root, 'app/src/main/java'))

check('一、setAlarmClock 全仓只此一处', () => {
  const hits = allKt.filter((file) => readFileSync(file, 'utf8').includes('setAlarmClock('))
  must(hits.length === 1, `有 ${hits.length} 个文件在用 setAlarmClock: ${hits.map((h) => h.replace(root, '')).join(', ')}`)
  must(hits[0].endsWith('LwJobs.kt'), '唯一那处不在 LwJobs.kt')
})

// 二、两个号码都从 LwClock 来, 不自己写数字
check('二、号码从 LwClock 来', () => {
  must(/LwClock\.channelOf\(job\.thenKind\)/.test(jobs), 'channelOf 没有转调 LwClock')
  must(!/const val RC_(HARD|REGULAR)\s*=/.test(jobs), 'LwJobs 里又定义了一份号码')
  must(!/requestCode.*4[234]/s.test(jobs), 'LwJobs 里出现了 42/43/44 这种老号码')
})

// 三、权限关掉就降级, 且把降级写进读数
check('三、降级路径完整', () => {
  must(/canScheduleExactAlarms\(\)/.test(jobs), '没有查准点权限')
  must(/setAndAllowWhileIdle\(/.test(jobs), '没有降级分支')
  must(/degraded = !exact/.test(jobs), '读数没把降级传下去')
  must(/"降级"/.test(jobs), '没有「降级」这个词')
})

// 四、账本位置与文件名
check('四、账本是 $DSH_HOME/lw/jobs.json', () => {
  must(/const val FILE = "jobs\.json"/.test(jobs), '文件名不对')
  must(/DshHost\.HOME_DIR/.test(jobs), '没走 DshHost.HOME_DIR')
  must(/"lw"/.test(jobs), '没有落到 lw/ 下面')
})

// 五、过期按 20 分钟补或跳过, 用 LwClock 算
check('五、过期处理走 LwClock.late', () => {
  must(/LwClock\.late\(job\.nextAt, now\)/.test(jobs), '没有用 LwClock.late 判迟到')
  must(/"catch-up"/.test(jobs) && /"skip"/.test(jobs) && /"wait"/.test(jobs), '三档没写全')
  must(!/LATE_LIMIT_MINUTES\s*=\s*10/.test(jobs), '还留着一份 10 分钟的窗口')
})

// 六、到点那个入口: 只对账, 异步收尾
check('六、接收器只对账且 goAsync', () => {
  must(/goAsync\(\)/.test(receiver), '没收尾, 广播里做长活会被杀')
  must(/LwJobs\.poke\(context, "alarm"\)/.test(receiver), '没有对账 (poke 那一口)')
  must(/channel=/.test(receiver), '日志里没写 channel')
})

// 七、解析能扛坏数据
check('七、解析不许抛错', () => {
  must(/runCatching \{ JSONObject\(text\) \}/.test(jobs), '解析坏了会抛出去')
  must(/optJSONArray\("jobs"\)/.test(jobs), '没有 jobs 数组')
  must(/if \(nextAt <= 0L\) continue/.test(jobs), '没跳过没有时间的条目')
})

// 八、单测八组在
check('八、单测八组在', () => {
  for (const name of [
    'picksTheEarliest',
    'tiesGoToAutomationThenId',
    'emptyAndBroken',
    'channels',
    'whenDueThreeCases',
    'parseToleratesBadRows',
    'readingLines',
    'logLineSaysChannel',
  ]) {
    must(test.includes(`fun ${name}(`), `缺 ${name}`)
  }
})

// 九、账本有三个写者, 而且写坏了不许带坏排期
check('九、三处旧排期都在记账', () => {
  // 账本自己: 写 / 改一条 / 撤一条 / 纯函数
  must(/fun write\(context: Context, jobs: List<Job>\): Boolean/.test(jobs), '没有 write')
  must(/fun upsert\(context: Context, source: String, id: String, nextAt: Long, thenKind: String\): Boolean/.test(jobs), '没有 upsert')
  must(/fun drop\(context: Context, source: String, id: String\): Boolean/.test(jobs), '没有 drop')
  must(/fun merge\(jobs: List<Job>, job: Job\): List<Job>/.test(jobs), '没有 merge 纯函数')
  must(/fun without\(jobs: List<Job>, source: String, id: String\): List<Job>/.test(jobs), '没有 without 纯函数')
  must(/\$FILE\.tmp/.test(jobs), '写账不是"先临时文件再改名"')
  must(/val SOURCES = listOf\("automation", "router", "proactive"\)/.test(jobs), '来源表不是那三个')

  // 三个写者: 各自只碰自己那一行, 而且都在 runCatching 里
  const automation = read('app/src/main/java/io/github/yuloong07star/luwi/automation/AutomationMonitors.kt')
  const proactive = read('app/src/main/java/io/github/yuloong07star/luwi/tool/ProactiveSchedule.kt')
  const router = read('app/src/main/java/io/github/yuloong07star/luwi/tool/RouterTick.kt')

  must(/runCatching \{ LwJobs\.upsert\(context, "automation", "time", at, thenKind \?: AutomationRule\.defaultThenKind\(whenKind\)\) \}/.test(automation),
    '自动化没有记账 (或没按 when.kind 给默认)')
  must(/runCatching \{ LwJobs\.drop\(context, "automation", "time"\) \}/.test(automation),
    '自动化的闹钟撤了, 账本上没跟着撤')

  must(/runCatching \{ LwJobs\.upsert\(context, "proactive", "proactive", next, "task"\) \}/.test(proactive),
    '主动对话没有记账')
  must(/runCatching \{ LwJobs\.drop\(context, "proactive", "proactive"\) \}/.test(proactive),
    '主动对话关掉了, 账本上没跟着撤')

  must(/runCatching \{ LwJobs\.upsert\(context, "router", "tick", next, "router"\) \}/.test(router),
    '判断层没有记账')
  must(/runCatching \{ LwJobs\.drop\(context, "router", "tick"\) \}/.test(router),
    '判断层关掉了, 账本上没跟着撤')

  // 号码与 then.kind 必须是同一轮算出来的: 不许扫两遍规则
  const engine = read('app/src/main/java/io/github/yuloong07star/luwi/automation/AutomationEngine.kt')
  must(/private fun armNearestAlarm\(context: Context, now: Long = System\.currentTimeMillis\(\)\) \{/.test(engine),
    '没有 armNearestAlarm (或 now 不是系统钟)')
  must(/val entry = nextAlarmEntry\(now\)/.test(engine), 'armNearestAlarm 里不是只扫一次')
  must(!/armTimeAlarm\(context, nextAlarm\(\)\)/.test(engine), '还有地方拿不到 then.kind 就排闹钟')
})

// 十、单测钉住写账那五个纯函数用例
check('十、写账的单测在', () => {
  for (const name of [
    'mergeReplacesSameSourceAndIdOnly',
    'mergeKeepsEveryOtherSource',
    'withoutDropsOnlyItsOwnRow',
    'encodeThenParseRoundTrips',
    'sourcesAreThreeAndNamed',
  ]) {
    must(test.includes(`fun ${name}(`), `缺 ${name}`)
  }
})

// 十一、对账入口: 服务起 / 解锁 / 广播 / 一场跑完 / 15 分钟心跳 / 开机 / 改时间 / 跳变看门狗
check('十一、八个对账入口都在', () => {
  const reasons = new Set()
  for (const full of ktFiles(join(root, 'app/src/main/java'))) {
    const text = readFileSync(full, 'utf8')
    for (const m of text.matchAll(/LwJobs\.poke\([^,]+,\s*"([a-z-]+)"\)/g)) reasons.add(m[1])
  }
  must(reasons.size === 8, `对账入口只有 ${reasons.size} 个: ${[...reasons].join(',')}`)
  for (const why of ['service', 'unlock', 'alarm', 'task-done', 'heartbeat', 'boot', 'time-changed', 'clock-jump']) {
    must(reasons.has(why), `少了 ${why} 这一口`)
  }
  // 接收器必须真的在 manifest 里: 只建了类不注册, 到点那一条广播谁也收不到
  const manifest = read('app/src/main/AndroidManifest.xml')
  must(/<receiver\s+android:name="\.time\.LwJobsReceiver"\s+android:exported="false"/.test(manifest),
    'LwJobsReceiver 没在 manifest 里注册 (或不是 exported=false)')
  // poke 自己不许抛: 先把锚点读进来, 再 runCatching
  must(/fun poke\(context: Context, why: String\) \{\s*LwTimeBase\.ensure\(context\)\s*runCatching \{ reconcile\(context\) \}/.test(jobs),
    'poke 没有先 ensure 锚点再把 reconcile 包进 runCatching')
  // 15 分钟闸只给心跳那口用, 不许顺手改 60 s 的拍子
  const engine = read('app/src/main/java/io/github/yuloong07star/luwi/automation/AutomationEngine.kt')
  must(/private const val POKE_INTERVAL_MS = 15 \* 60_000L/.test(engine), '心跳闸不是 15 分钟')
  must(/private const val HEARTBEAT_SECONDS = 60L/.test(engine), '顺手把心跳拍子改了')
  must(/if \(now - lastPokeAt >= POKE_INTERVAL_MS\)/.test(engine), '心跳那口没有闸')
})

// 十二、旧闹钟接收器删净; 到点这一层自己分派三种来源
check('十二、旧接收器删净且分派齐全', () => {
  const all = ktFiles(join(root, 'app/src/main/java')).map((f) => readFileSync(f, 'utf8'))
  for (const name of ['AutomationAlarmReceiver', 'ProactiveAlarmReceiver', 'RouterTickReceiver']) {
    must(!all.some((text) => new RegExp(`class ${name}\\b`).test(text)), `还有 ${name} 的类定义`)
    must(!read('app/src/main/AndroidManifest.xml').includes(name), `清单里还挂着 ${name}`)
  }
  // 分派: 三种来源都在, 而且是"先干活后对账"
  const receiver = read('app/src/main/java/io/github/yuloong07star/luwi/time/LwJobsReceiver.kt')
  for (const source of ['automation', 'proactive', 'router']) {
    must(new RegExp(`"${source}" ->`).test(receiver), `LwJobsReceiver 不分派 ${source}`)
  }
  must(receiver.indexOf('dispatch(context, source, id)') < receiver.indexOf('LwJobs.poke(context, "alarm")'),
    '顺序反了: 必须先让执行者干活, 再按账本对账')
  // 写者不再自己排闹钟: 三个旧文件里一个 set* 都不许有
  for (const path of [
    'app/src/main/java/io/github/yuloong07star/luwi/automation/AutomationMonitors.kt',
    'app/src/main/java/io/github/yuloong07star/luwi/tool/ProactiveSchedule.kt',
    'app/src/main/java/io/github/yuloong07star/luwi/tool/RouterTick.kt',
  ]) {
    const text = read(path)
    for (const call of ['setExact', 'setAlarmClock', 'setAndAllowWhileIdle', 'AlarmManager']) {
      must(!text.includes(call), `${path.split('/').pop()} 还在碰 ${call}`)
    }
  }
})

// 十三、排出去的 PendingIntent 必须带身份 (2026-12-06: 缺了就"到点什么都不做")
check('十三、PendingIntent 带 source/id', () => {
  must(/putExtra\(LwJobsReceiver\.EXTRA_SOURCE, job\?\.source\.orEmpty\(\)\)/.test(jobs), 'extras 里没有 source')
  must(/putExtra\(LwJobsReceiver\.EXTRA_ID, job\?\.id\.orEmpty\(\)\)/.test(jobs), 'extras 里没有 id')
  must(/pendingOf\(context, channel, job, targetElapsed\)/.test(jobs), 'arm 没把 job 与实排时刻传下去')
  must(/private fun pendingOf\([\s\S]{0,200}?job: Job\? = null,[\s\S]{0,80}?armedElapsed: Long = 0L/.test(jobs),
    'pendingOf 签名没带 job 与实排时刻')
})

// 十四、只有硬档用 setAlarmClock, 且 showIntent 指门户
check('十四、只有硬档 setAlarmClock 且点图标回门户', () => {
  must(/channel == LwClock\.RC_HARD -> \{[\s\S]{0,300}?setAlarmClock\(/.test(jobs), '硬档没走 setAlarmClock')
  must(/setExactAndAllowWhileIdle\(/.test(jobs), '常规档没有精确闹钟那一档')
  must(/AlarmClockInfo\(wakeAt, showIntentOf\(context\)\)/.test(jobs), '实排时刻与 showIntent 没传给系统')
  must(/private fun showIntentOf\(context: Context\): PendingIntent = PendingIntent\.getActivity\(/.test(jobs),
    'showIntentOf 不是 getActivity 那条路')
  must(/Intent\(context, io\.github\.yuloong07star\.luwi\.MainActivity::class\.java\)/.test(jobs),
    'showIntentOf 没指 MainActivity')
  must(!/EXTRA_OPEN_SESSION/.test(jobs), 'showIntent 带了会话 id, 点图标会落到某一层而不是门户')
})

// 十五、过期补一次不自我重排
check('十五、补一次不自我重排', () => {
  must(/CATCH_UP_DELAY_MS/.test(jobs), '没有补一次的让位时间')
  must(/whenDue\(job, now\) == "catch-up".*now \+ CATCH_UP_DELAY_MS/.test(jobs), 'catch-up 还是拿过去的时间 arm')
  must(/arm\(context, job, wakeAt\)/.test(jobs), '补发必须保留原目标时刻')
  must(/nextOf\(pending\.filter \{ it\.firedAt != it\.nextAt \}\)/.test(jobs), '已触发的排期挡住后续任务')
  const claim = receiver.indexOf('if (!LwJobs.markFired(context, source, id, target, lateByBusiness))')
  const dispatch = receiver.indexOf('dispatch(context, source, id)')
  must(claim >= 0 && claim < dispatch && receiver.slice(claim, dispatch).includes('return@Thread'),
    '旧广播或重复广播未认领时必须跳过执行')
})

// 十六、跳过的账要从账本里清掉
check('十六、跳过就清账', () => {
  must(/expired = jobs\.filter \{ whenDue\(it, now\) == "skip" \}/.test(jobs)
    && /pending = jobs - expired\.toSet\(\)/.test(jobs)
    && /write\(context, pending\)/.test(jobs), 'skip 只撤闹钟不清账')
})

// 十七、升级时把 41/43/44 三条旧闹钟清掉
check('十七、升级清旧闹钟', () => {
  must(/fun cleanupLegacy\(/.test(jobs), '没有 cleanupLegacy')
  for (const rc of ['41 to ', '43 to ', '44 to ']) must(jobs.includes(rc), `旧号码 ${rc.trim()} 没清`)
  must(/FLAG_NO_CREATE/.test(jobs), '没有按 NO_CREATE 找旧 PI')
  const engine = read('app/src/main/java/io/github/yuloong07star/luwi/automation/AutomationEngine.kt')
  must(/LwJobs\.cleanupLegacy\(application\)/.test(engine), '服务起来那口没调 cleanupLegacy')
})

// 十八、常规档钉在单调时钟上 (T5c 刀二), 目标按系统钟差快照换算 (#26)
check('十八、常规档钉在单调时钟上', () => {
  const hits = (jobs.match(/ELAPSED_REALTIME_WAKEUP/g) ?? []).length
  must(hits >= 2, `ELAPSED_REALTIME_WAKEUP 只出现 ${hits} 次, 常规档两档都要换基准`)
  must(!/RTC_WAKEUP/.test(jobs), 'LwJobs 里还留着 RTC_WAKEUP 的常规档')
  must(/LwTimeBase\.wallElapsedFor\(wakeAt\)/.test(jobs), '目标时刻没按系统钟差快照换算成 elapsed')
  must(!/LwTimeBase\.elapsedFor\(job\.nextAt\)/.test(jobs), 'arm 还在用可信口径的 elapsedFor')
  must(/fun reconcile\([\s\S]{0,160}?now: Long = System\.currentTimeMillis\(\)/.test(jobs),
    'reconcile 的默认 now 不是系统钟')
  // 三个写者排自己那一行时也拿系统钟 (nextAt 是墙上时刻)
  for (const file of [
    'app/src/main/java/io/github/yuloong07star/luwi/tool/ProactiveSchedule.kt',
    'app/src/main/java/io/github/yuloong07star/luwi/tool/RouterTick.kt',
  ]) {
    must(/System\.currentTimeMillis\(\)/.test(read(file)), `${file.split('/').pop()} 还是按可信时间算下一拍`)
  }
})

// 十九、arm 幂等短路 + reconcile 单飞锁 (T5c 刀二)
check('十九、arm 幂等短路与 reconcile 单飞锁', () => {
  must(/private val gate = Any\(\)/.test(jobs), '没有进程内的锁')
  must(/@Volatile private var armedKey/.test(jobs), '没有 armedKey')
  must(/synchronized\(gate\)/.test(jobs), '没有 synchronized(gate)')
  must(/if \(key == armedKey\) return exact/.test(jobs), 'arm 没有同一版账的短路')
  must(/armedKey = if \(set\) key else ""/.test(jobs), 'arm 成功后没记住这一版')
  must(/fun cancel\(context: Context\) \{\s*armedKey = ""/.test(jobs), 'cancel 没把短路键清掉')
  must(/fun upsert\([\s\S]{0,200}?synchronized\(gate\)/.test(jobs), 'upsert 的读改写没上锁')
})

// 二十、defaultThenKind 真值表 (卡一): time / once -> remind, 其余 -> task
check('二十、defaultThenKind 真值表', () => {
  const clock = read('app/src/main/java/io/github/yuloong07star/luwi/time/LwClock.kt')
  const rule = read('app/src/main/java/io/github/yuloong07star/luwi/automation/AutomationRule.kt')
  const monitors = read('app/src/main/java/io/github/yuloong07star/luwi/automation/AutomationMonitors.kt')
  const clockTest = read('app/src/test/java/io/github/yuloong07star/luwi/time/LwClockTest.kt')
  must(/fun defaultThenKind\(whenKind: String\?\): String/.test(clock), 'LwClock 没有 defaultThenKind')
  must(/if \(whenKind == "time" \|\| whenKind == "once"\) "remind" else "task"/.test(clock),
    '默认规则不是 time/once -> remind, 其余 -> task')
  must(/fun defaultThenKind\(whenKind: String\?\): String = LwClock\.defaultThenKind\(whenKind\)/.test(rule),
    'AutomationRule 没转发 defaultThenKind')
  must(!/thenKind \?: "task"/.test(monitors), 'armTimeAlarm 还在按 task 兜底')
  must(/thenKind \?: AutomationRule\.defaultThenKind\(whenKind\)/.test(monitors), 'armTimeAlarm 没用默认档')
  for (const line of ['"remind", LwClock.defaultThenKind("time")', '"remind", LwClock.defaultThenKind("once")']) {
    must(clockTest.includes(line), `真值表缺 ${line}`)
  }
})

// 二十一、改时间 / 改时区重算 (卡二)
check('二十一、改时间/改时区要重算', () => {
  const change = read('app/src/main/java/io/github/yuloong07star/luwi/time/TimeChangeReceiver.kt')
  must(/class TimeChangeReceiver : BroadcastReceiver\(\)/.test(change), '没有 TimeChangeReceiver')
  const manifest = read('app/src/main/AndroidManifest.xml')
  must(
    /<receiver\s+android:name="\.time\.TimeChangeReceiver"\s+android:exported="false">\s*<intent-filter>\s*<action android:name="android\.intent\.action\.TIME_SET" \/>\s*<action android:name="android\.intent\.action\.TIMEZONE_CHANGED" \/>\s*<\/intent-filter>\s*<\/receiver>/.test(manifest),
    '清单里没有两条 action 的 TimeChangeReceiver',
  )
  for (const call of [
    'AutomationEngine.invalidate()',
    'ProactiveSchedule.arm(app)',
    'RouterTick.arm(app)',
    'LwTimeBase.onWallChanged(app)',
    'LwJobs.poke(app, "time-changed")',
  ]) {
    must(change.includes(call), `TimeChangeReceiver 少了 ${call}`)
  }
  must(change.indexOf('ProactiveSchedule.arm(app)') < change.indexOf('LwJobs.poke(app, "time-changed")'),
    '顺序反了: 先写者后对账')
  must(/LwTimeBase\.watch\(context\)/.test(read('app/src/main/java/io/github/yuloong07star/luwi/automation/AutomationEngine.kt')),
    '心跳里没有 60 秒跳变看门狗')
  // 开机那条不许挂到 time 这一层的接收器上 (卡三: 闹钟不单独自启)
  must(!/BOOT_COMPLETED/.test(change), 'TimeChangeReceiver 不该管开机')
})

// 二十二、到点 late / wake 两笔读数 (T5c 刀三)
check('二十二、到点记 late 与 wake 两笔', () => {
  const base = read('app/src/main/java/io/github/yuloong07star/luwi/time/LwTimeBase.kt')
  must(/const val EXTRA_TARGET = "target"/.test(receiver), '没有 EXTRA_TARGET')
  must(/const val EXTRA_ARMED = "armed"/.test(receiver), '没有 EXTRA_ARMED')
  must(/putExtra\(LwJobsReceiver\.EXTRA_TARGET, job\?\.nextAt \?: 0L\)/.test(jobs), 'pendingOf 没带业务目标时刻')
  must(/putExtra\(LwJobsReceiver\.EXTRA_ARMED, armedElapsed\)/.test(jobs), 'pendingOf 没带实排的 elapsed')
  must(/val lateByBusiness = LwTimeBase\.lateOf\(target\)/.test(receiver), '到点没按系统钟量业务迟到')
  must(/val lateBySystem = if \(armed > 0L\) SystemClock\.elapsedRealtime\(\) - armed else 0L/.test(receiver),
    '没算系统唤醒迟到')
  must(/" late=" \+ lateByBusiness \+ "ms wake=" \+ lateBySystem/.test(receiver), '日志没把两笔分开写')
  must(/fun recordLate\(context: Context, lateMs: Long, wakeMs: Long, source: String\)/.test(base),
    'clock.json 没记 lateness')
  must(/hit\.copy\(firedAt = hit\.nextAt, lastLateMs = lateMs\)/.test(jobs),
    'jobs.json 没记 lastLateMs')
})

// 二十三、排程基准: 系统钟解析 + 系统钟差快照, 可信时间退回校验位 (#26)
check('二十三、排程基准走系统钟', () => {
  const base = read('app/src/main/java/io/github/yuloong07star/luwi/time/LwTimeBase.kt')
  const engine = read('app/src/main/java/io/github/yuloong07star/luwi/automation/AutomationEngine.kt')
  const proactive = read('app/src/main/java/io/github/yuloong07star/luwi/tool/ProactiveSchedule.kt')
  const router = read('app/src/main/java/io/github/yuloong07star/luwi/tool/RouterTick.kt')
  // 一 规则时刻与 nextAt 按系统钟解析 (三处写者 + reconcile)
  must(/private fun nextAlarmEntry\(now: Long = System\.currentTimeMillis\(\)\)/.test(engine),
    '自动指令的 from 不是系统钟')
  must(/nextAt\(current\.times, System\.currentTimeMillis\(\)\)/.test(proactive),
    '主动对话的 nextAt 不是系统钟起算')
  must(/val now = System\.currentTimeMillis\(\)/.test(router), '判断层那一拍不是系统钟起算')
  // 二 elapsed 目标走系统钟差快照
  must(/LwTimeBase\.wallElapsedFor\(wakeAt\)/.test(jobs), 'arm 没用系统钟差快照')
  must(/fun wallElapsedFor\(wallMs: Long, gap: WallGap = wallGap\(\)\): Long/.test(base),
    'wallElapsedFor 签名不带快照')
  // 三 到点 late 用系统钟, wake 用单调钟
  must(/lateOf\(target\)/.test(receiver) && /SystemClock\.elapsedRealtime\(\) - armed/.test(receiver),
    'late / wake 不是两把尺子')
  must(!/LwTimeBase\.now\(\)/.test(receiver), '接收器里还在拿可信时间量迟到')
  // 四 可信时间只剩校验位: 看门狗 + 健康度还在, 排程那两处不再读 now()
  must(/LwTimeBase\.watch\(context\)/.test(engine), '60 秒跳变看门狗没了')
  must(/fun health\(\): String/.test(base), '健康度没了')
  must(!/LwTimeBase\.now\(\) - target/.test(jobs + receiver), '排程 / 到点还在拿可信时间量墙上时刻')
})

// 二十四、心跳死了要能自己重建 (2026-12-07 #11: started 置位之后一抛, 心跳永远起不来)
check('二十四、心跳自愈', () => {
  const engine = read('app/src/main/java/io/github/yuloong07star/luwi/automation/AutomationEngine.kt')
  must(!/if \(started\) return/.test(engine), 'ensure 还留着 if (started) return, 心跳死了不会再起')
  must(/val first = !started/.test(engine), '没有把"第一次"与"心跳活着"拆开')
  must(/if \(first\) \{[\s\S]{0,160}?runCatching \{/.test(engine), '初始化没被 runCatching 包住')
  must(/private fun startHeartbeat\(application: Context, first: Boolean\)/.test(engine), '没有 startHeartbeat')
  must(/val alive = beat\?\.let \{ !it\.isCancelled && !it\.isDone \} \?: false/.test(engine),
    '没验心跳是否还活着 (isCancelled / isDone)')
  must(/LwJobs\.note\(if \(first\) "heartbeat start" else "heartbeat restart"\)/.test(engine),
    '心跳重建没留 LwJobs 日志')
  must(engine.indexOf('startHeartbeat(application, first)') > engine.indexOf('todayKey = AutomationRule.dayKey'),
    '心跳排在初始化之前: 初始化一抛就又没有心跳')
  must(/fun stop\(\)[\s\S]{0,260}?beat\?\.cancel\(false\)[\s\S]{0,80}?beat = null/.test(engine), 'stop() 没清 beat')
})

// 二十五、七项真机读数只从一个出口出 (2026-12-08 #11: 以前七项靠人一条条敲 adb, 取没取到全靠记忆)
// 断言一律打在**去掉注释的代码**上: 只 grep 原文的话, 开头那段用法注释就能把十条断言凑绿 (轮内审查实测)
check('二十五、七项读数一条命令取全', () => {
  const tool = read('tools/lw-alarm-readings.mjs')
  const code = tool
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .replace(/(^|\s)\/\/[^\n]*/gu, '$1')
  must(/execFileSync\(ADB, \['-s', serial/u.test(code), '读数工具不走 adb (没有 execFileSync)')
  must(/LW_ADB/u.test(code) && /platform-tools/u.test(code), 'adb 路径没有解析: 未激活环境时必 ENOENT')
  must(/process\.exit\(3\)/u.test(code) && /process\.exit\(ok \? 0 : 2\)/u.test(code), '退出码恒 0: 读不到也报通过')
  must(/unreachable/u.test(code), '读不到的项没如实标 unreachable')
  // 七项判据的七把尺子都得在代码里, 不是只在注释里
  for (const one of ['① 准点', '② 可见面', '③ AlarmClock 段', '④ 降级仍硬档', '⑤ 冻结可造', '⑥ 过期跳过', '⑦ 五口']) {
    must(code.includes(`'${one}'`), `判据里没有 ${one}`)
  }
  // 只认时间窗内的 logcat: 整段缓冲区里几小时前、旧版本的行不算本次读数
  must(/--since-min/u.test(code) && /at < floor/u.test(code), 'logcat 没有时间窗')
  // ② 只认 systemui 的闹钟图标: 时钟容器与别的应用通知都不算
  must(/clock_container/u.test(code) && /systemui/u.test(code), '② 会把时钟容器 / 别人通知里的 alarm 当闹钟图标')
  // ④ 要与 appop 对账: 只有 deny 时才判"仍硬档"
  must(/appopDeny/u.test(code) && /lastChannelArm/u.test(code), '④ 与 appop 脱钩 (缓冲区里出现过硬档就算过)')
  // ⑤ 的 IDLE 要词边界, 不许命中 IDLE_PENDING / IDLE_MAINTENANCE
  must(code.includes('mState=IDLE\\b'), '⑤ 的 /IDLE/ 过宽 (会命中 IDLE_PENDING)')
  // ⑥ 只认「· 跳过」, 不许把任何含 skip 的行都算上
  must(!/includes\('skip'\)/u.test(code), '⑥ 用 includes(skip) 会误收别的行')
  // 只读: 不许自己设闹钟 / 改 appop / 写账本, 否则"读数"就成了"造数"
  must(!/appops set/u.test(code), '读数工具会改 appop (读数不许造数)')
  must(!/run-as[^\n]*?>\s*files\/dsh-home\/lw\/jobs\.json/u.test(code)
    && !/run-as[^\n]*?tee[^\n]*?jobs\.json/u.test(code), '读数工具会写账本')
  // 落位不许跟着 CWD 跑 (在工作树里跑一次就多一个未跟踪目录)
  must(/fileURLToPath\(import\.meta\.url\)/u.test(code) && !/log\(join\('logs', 'device'/u.test(code), '默认产出跟着 CWD 跑')
})

console.log(fails.length === 0 ? `check-jobs: ${passed} 节都过` : `check-jobs: ${fails.length} 节没过 (过了 ${passed})`)
for (const line of fails) console.log(' - ' + line)
process.exit(fails.length === 0 ? 0 : 1)
