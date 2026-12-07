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
const check = (name, fn) => {
  try {
    fn()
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

  must(/runCatching \{ LwJobs\.upsert\(context, "automation", "time", at, thenKind \?: "task"\) \}/.test(automation),
    '自动化没有记账 (或没带 then.kind)')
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
    '没有 armNearestAlarm')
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

// 十一、六个对账入口: 服务起 / 解锁 / 广播 / 一场跑完 / 15 分钟心跳 / 开机
check('十一、六个对账入口都在', () => {
  const reasons = new Set()
  for (const full of ktFiles(join(root, 'app/src/main/java'))) {
    const text = readFileSync(full, 'utf8')
    for (const m of text.matchAll(/LwJobs\.poke\([^,]+,\s*"([a-z-]+)"\)/g)) reasons.add(m[1])
  }
  must(reasons.size === 6, `对账入口只有 ${reasons.size} 个: ${[...reasons].join(',')}`)
  for (const why of ['service', 'unlock', 'alarm', 'task-done', 'heartbeat', 'boot']) {
    must(reasons.has(why), `少了 ${why} 这一口`)
  }
  // 接收器必须真的在 manifest 里: 只建了类不注册, 到点那一条广播谁也收不到
  const manifest = read('app/src/main/AndroidManifest.xml')
  must(/<receiver\s+android:name="\.time\.LwJobsReceiver"\s+android:exported="false"/.test(manifest),
    'LwJobsReceiver 没在 manifest 里注册 (或不是 exported=false)')
  // poke 自己不许抛: 里面必须是 runCatching
  must(/fun poke\(context: Context, why: String\) \{\s*runCatching \{ reconcile\(context\) \}/.test(jobs),
    'poke 没有把 reconcile 包进 runCatching')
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
  must(/pendingOf\(context, channel, job\)/.test(jobs), 'arm 没把 job 传下去')
  must(/private fun pendingOf\(context: Context, channel: Int, job: Job\? = null\)/.test(jobs), 'pendingOf 签名没带 job')
})

// 十四、只有硬档且准点权限在手才用 setAlarmClock; 常规档走 setExactAndAllowWhileIdle
check('十四、只有硬档 setAlarmClock', () => {
  must(/channel == LwClock\.RC_HARD -> \{[\s\S]{0,200}?setAlarmClock\(/.test(jobs), '硬档没走 setAlarmClock')
  must(/setExactAndAllowWhileIdle\(/.test(jobs), '常规档没有精确闹钟那一档')
  must(/AlarmClockInfo\(job\.nextAt, null\)/.test(jobs), 'showIntent 不该塞广播 PI')
  // 降级那一口不许硬撑: 没有准点权限时 arm 里一个 setAlarmClock 都不许走到
  must(/if \(channelOf\(job\) == LwClock\.RC_HARD && exact\) LwClock\.RC_HARD else LwClock\.RC_REGULAR/.test(jobs),
    '通道没按准点权限退: 撤了权限还是会按 45 排')
})

// 十五、过期补一次不自我重排
check('十五、补一次不自我重排', () => {
  must(/CATCH_UP_DELAY_MS/.test(jobs), '没有补一次的让位时间')
  must(/due == "catch-up"[\s\S]{0,200}?now \+ CATCH_UP_DELAY_MS/.test(jobs), 'catch-up 还是拿过去的时间 arm')
  must(/job\.firedAt == job\.nextAt/.test(jobs), '没有"送过就不再排"的闸')
  must(/fun markFired\(/.test(jobs), '没有 markFired')
  must(receiver.indexOf('LwJobs.markFired(context, source, id)') < receiver.indexOf('dispatch(context, source, id)'),
    'markFired 必须在干活之前')
})

// 十六、跳过的账要从账本里清掉
check('十六、跳过就清账', () => {
  must(/val rest = without\(jobs, job\.source, job\.id\)/.test(jobs), 'skip 没算剩下的账')
  must(/write\(context, rest\)/.test(jobs), 'skip 只撤闹钟不清账')
})

// 十七、升级时把 41/43/44 三条旧闹钟清掉
check('十七、升级清旧闹钟', () => {
  must(/fun cleanupLegacy\(/.test(jobs), '没有 cleanupLegacy')
  for (const rc of ['41 to ', '43 to ', '44 to ']) must(jobs.includes(rc), `旧号码 ${rc.trim()} 没清`)
  must(/FLAG_NO_CREATE/.test(jobs), '没有按 NO_CREATE 找旧 PI')
  const engine = read('app/src/main/java/io/github/yuloong07star/luwi/automation/AutomationEngine.kt')
  must(/LwJobs\.cleanupLegacy\(application\)/.test(engine), '服务起来那口没调 cleanupLegacy')
})

// 十八、撤掉准点权限就整条退常规 (读数写「降级」, 到点日志记 channel=常规)
check('十八、撤权限退常规通道', () => {
  must(/fun channelFor\(job: Job, exact: Boolean\): Int/.test(jobs), '没有 channelFor')
  must(/val exact = canArmExactly\(context\)/.test(jobs), 'arm 没查准点权限')
  must(/val channel = channelFor\(job, exact\)/.test(jobs), 'arm 没按权限挑通道')
  // 换通道时另一条必须撤: 留着旧的那条 dumpsys 会出两行, 到点还会干第二遍
  must(/val other = if \(channel == LwClock\.RC_HARD\) LwClock\.RC_REGULAR else LwClock\.RC_HARD/.test(jobs),
    '没有算出"另一条通道"')
  must(/manager\.cancel\(pendingOf\(context, other\)\)/.test(jobs), '另一条通道的闹钟没撤')
  // 不精确那一档要回 false, 读数才写得出「降级」
  must(/degraded = !exact/.test(jobs), '读数没把降级传下去')
  must(/fun channelForDegradesOnlyTheHardOne\(/.test(test), '单测没钉通道降级真值表')
  // 权限查着有、系统还是拒 (个别 ROM): 硬档要再退一次常规, 不许「读数说降级而闹钟不在」
  must(/catch \(problem: Throwable\)/.test(jobs), 'arm 没兜住系统拒的那一手')
  must(/setAlarmClock refused, falling back to the regular channel/.test(jobs), '硬档被系统拒时没有退常规')
})

// 十九、跳过那一条之后, 账上剩下的还要排上
check('十九、跳过之后剩下的还排上', () => {
  must(/val after = nextOf\(rest\)/.test(jobs), 'skip 之后没挑下一响')
  must(/if \(after == null\) cancel\(context\) else arm\(context, after\)/.test(jobs),
    'skip 只 cancel 不重排: 别的任务跟着哑到下一口心跳')
  // 顺序: 先写账再排, 免得 arm 出一条账上没有的闹钟
  must(jobs.indexOf('write(context, rest)') < jobs.indexOf('val after = nextOf(rest)'), 'skip 的先写账后重排顺序反了')
})

// 二十、排程不出声也要看得见 (2026-12-07 真机: LwJobs 零日志, 七条读数取不到, 分不出"引擎没起"与"没规则")
check('二十、引擎起没起与排没排都有 LwJobs 日志', () => {
  // 账本空也要留一行: 零日志只能等于"这一口根本没来"
  must(/onSuccess \{ line -> Log\.i\(TAG, "reconcile after \$why: " \+ \(line \?: "ledger empty"\)\) \}/.test(jobs),
    'poke 在账本空时仍然是沉默')
  must(/fun note\(text: String\)/.test(jobs), '没有给读数用的 note')
  const engine = read('app/src/main/java/io/github/yuloong07star/luwi/automation/AutomationEngine.kt')
  must(/LwJobs\.note\("engine up: rules=" \+ rules\.size/.test(engine), 'ensure 没记引擎起了几条规则')
  must(/arm none: no enabled time\/once rule/.test(engine), 'armNearestAlarm 没记"为什么没排"')
  must(/arm nearest then=" \+ entry\.second/.test(engine), 'armNearestAlarm 没记这一响排给谁')
  // 服务起来那一口之后要再补一次对账 (心跳线程起来之后)
  must(/private const val SERVICE_RETRY_SECONDS = 5L/.test(engine), '没有补一次的延迟')
  must(/worker\.schedule\([\s\S]{0,400}?LwJobs\.poke\(application, "service"\)/.test(engine),
    'ensure 没在心跳起来之后补一次对账')
  // 起服务那条路也要挂引擎: onCreate 任何一句抛了, 引擎就静悄悄没起, 而宿主仍会起来
  const service = read('app/src/main/java/io/github/yuloong07star/luwi/host/DshHostService.kt')
  must(/override fun onStartCommand\(intent: Intent\?, flags: Int, startId: Int\): Int \{[\s\S]{0,400}?AutomationEngine\.ensure\(this\)/.test(service),
    'onStartCommand 没挂 AutomationEngine.ensure')
})

// 二十一、心跳死了要能自己重建 (2026-12-07 #11: started 置位之后一抛, 心跳永远起不来)
check('二十一、心跳自愈', () => {
  const engine = read('app/src/main/java/io/github/yuloong07star/luwi/automation/AutomationEngine.kt')
  // 旧的那句早退必须没了: 它就是"半死态"的来源
  must(!/if \(started\) return/.test(engine), 'ensure 还留着 if (started) return, 心跳死了不会再起')
  // 一次性初始化与心跳拆开: first 只守初始化, 心跳每次进来都验活
  must(/val first = !started/.test(engine), '没有把"第一次"与"心跳活着"拆开')
  must(/if \(first\) \{[\s\S]{0,160}?runCatching \{/.test(engine), '初始化没被 runCatching 包住')
  must(/private fun startHeartbeat\(application: Context, first: Boolean\)/.test(engine), '没有 startHeartbeat')
  must(/val alive = beat\?\.let \{ !it\.isCancelled && !it\.isDone \} \?: false/.test(engine),
    '没验心跳是否还活着 (isCancelled / isDone)')
  // 重建要留痕: 否则又回到"引擎静悄悄"那一格
  must(/LwJobs\.note\(if \(first\) "heartbeat start" else "heartbeat restart"\)/.test(engine),
    '心跳重建没留 LwJobs 日志')
  // 顺序: 先初始化, 再起心跳 —— 反过来的话 refresh 抛了心跳也没排上
  must(engine.indexOf('startHeartbeat(application, first)') > engine.indexOf('todayKey = AutomationRule.dayKey'),
    '心跳排在初始化之前: 初始化一抛就又没有心跳')
  // stop() 仍要清干净, 否则重启进程后 startHeartbeat 认一个已经取消的 future
  must(/fun stop\(\)[\s\S]{0,220}?beat\?\.cancel\(false\)[\s\S]{0,80}?beat = null/.test(engine),
    'stop() 没清 beat')
})

console.log(fails.length === 0 ? 'check-jobs: 二十一节都过' : `check-jobs: ${fails.length} 节没过`)
for (const line of fails) console.log(' - ' + line)
process.exit(fails.length === 0 ? 0 : 1)
