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
  must(/LwJobs\.reconcile\(context\)/.test(receiver), '没有对账')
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

console.log(fails.length === 0 ? 'check-jobs: 八节都过' : `check-jobs: ${fails.length} 节没过`)
for (const line of fails) console.log(' - ' + line)
process.exit(fails.length === 0 ? 0 : 1)
