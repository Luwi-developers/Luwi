// 判据: 时间统一到壳的第一块 (LwClock), 只看源码与它的单测
//
// 跑法: node tools/check-clock.mjs
import { readFileSync, existsSync } from 'node:fs'

const root = new URL('..', import.meta.url)
const path = (p) => new URL(p, root).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const read = (p) => readFileSync(path(p), 'utf8')

const clockPath = 'app/src/main/java/io/github/yuloong07star/luwi/time/LwClock.kt'
const testPath = 'app/src/test/java/io/github/yuloong07star/luwi/time/LwClockTest.kt'
const ntpPath = 'app/src/main/java/io/github/yuloong07star/luwi/time/LwNtp.kt'
const basePath = 'app/src/main/java/io/github/yuloong07star/luwi/time/LwTimeBase.kt'
const baseTestPath = 'app/src/test/java/io/github/yuloong07star/luwi/time/LwTimeBaseTest.kt'

const problems = []
const fails = []
let passed = 0
function check(name, fn) {
  try {
    fn()
    passed += 1
  } catch (error) {
    fails.push(`${name}: ${error.message}`)
  }
}
function must(condition, message) {
  if (!condition) throw new Error(message)
}

must(existsSync(path(clockPath)), `${clockPath} 不在`)
must(existsSync(path(ntpPath)), `${ntpPath} 不在`)
must(existsSync(path(basePath)), `${basePath} 不在`)
must(existsSync(path(baseTestPath)), `${baseTestPath} 不在`)
const clock = read(clockPath)
const test = read(testPath)
const ntp = read(ntpPath)
const base = read(basePath)
const baseTest = read(baseTestPath)

// 一、是一个 object, 名字对, 纯函数 (不碰 Android)
check('一、LwClock 是 internal object 且不碰 Android', () => {
  must(/internal object LwClock/.test(clock), '没有 internal object LwClock')
  must(!/import android\./.test(clock), 'LwClock 引入了 android.*, 就不是纯函数了')
  must(!/Context|SharedPreferences|AlarmManager/.test(clock), 'LwClock 里出现了 Android 运行时类型')
})

// 二、词表七个, 顺序固定
check('二、词表是 daily workdays weekend weekly monthly every once', () => {
  const line = /val KINDS = listOf\(([^)]*)\)/.exec(clock)
  must(line, '没有 val KINDS')
  const kinds = line[1].split(',').map((s) => s.trim().replace(/"/g, '')).filter(Boolean)
  must(
    JSON.stringify(kinds) === JSON.stringify(['daily', 'workdays', 'weekend', 'weekly', 'monthly', 'every', 'once']),
    `词表不对: ${kinds.join(',')}`,
  )
})

// 三、两个 requestCode 与迟到窗口
check('三、RC_HARD 45 / RC_REGULAR 41 / 迟到 20 分', () => {
  must(/const val RC_HARD = 45/.test(clock), 'RC_HARD 不是 45')
  must(/const val RC_REGULAR = 41/.test(clock), 'RC_REGULAR 不是 41')
  must(/const val LATE_LIMIT_MINUTES = 20L/.test(clock), '迟到窗口不是 20 分钟')
})

// 四、四个解析函数都在
check('四、minutesOf / momentOf / offsetOf / onceAt 都在', () => {
  for (const name of ['fun minutesOf(', 'fun momentOf(', 'fun offsetOf(', 'fun onceAt(']) {
    must(clock.includes(name), `缺 ${name}`)
  }
})

// 五、next 认七个 kind, 且 monthly 会跳过没有那一天的小月
check('五、next 认七个 kind 且 monthly 跳过小月', () => {
  for (const kind of ['"daily", "workdays", "weekend"', '"weekly"', '"monthly"', '"every"', '"once"']) {
    must(clock.includes(kind), `next 里缺 ${kind}`)
  }
  must(/lengthOfMonth\(\)/.test(clock), 'monthly 没检查这个月有没有那一天')
  must(/plusMonths\(/.test(clock), 'monthly 没有往后找月份')
})

// 六、通道按 then.kind 分: remind 45, 其余 41
check('六、channelOf 把 remind 送 45, 其余送 41', () => {
  must(/fun channelOf\(thenKind: String\): Int = if \(thenKind == "remind"\) RC_HARD else RC_REGULAR/.test(clock), 'channelOf 的规则不对')
})

// 七、读数那行是「下次 MM-dd HH:mm (还有 …)」
check('七、describe 的输出形状', () => {
  must(/下次 \$text \(还有 \$\{span\(left\)\}\)/.test(clock), 'describe 的正向文案不对')
  must(/下次 \$text \(已过 \$\{span\(-left\)\}\)/.test(clock), 'describe 的过期文案不对')
  must(/MM-dd HH:mm/.test(clock), 'describe 的格式不是 MM-dd HH:mm')
})

// 八、单测覆盖了计划里点名的六组
check('八、单测有六组用例', () => {
  for (const name of [
    'vocabularyIsTheSevenKinds',
    'minutesOfTwelveCases',
    'offsetOfCases',
    'nextEightCases',
    'lateFourCases',
    'channelThreeCases',
    'describeSaysWhenAndHowLong',
  ]) {
    must(test.includes(`fun ${name}(`), `单测缺 ${name}`)
  }
  must(/assertEquals\(450, LwClock\.minutesOf\("07:30"\)\)/.test(test), '十二例里的 07:30 那条不在')
  must(/2026-05-31 07:30/.test(test), '月末跳过那一条不在')
  must(/assertEquals\(45, LwClock\.channelOf\("remind"\)\)/.test(test), '通道那条不在')
})

// 九、AutomationRule 只做转发 (解析只剩 LwClock 一份)
check('九、AutomationRule 转发给 LwClock', () => {
  const rulePath = 'app/src/main/java/io/github/yuloong07star/luwi/automation/AutomationRule.kt'
  must(existsSync(path(rulePath)), `${rulePath} 不在`)
  const rule = read(rulePath)
  must(/import io\.github\.yuloong07star\.luwi\.time\.LwClock/.test(rule), 'AutomationRule 没引 LwClock')
  must(/fun minutesOf\(text: String\): Int\? = LwClock\.minutesOf\(text\)/.test(rule), 'minutesOf 没转发给 LwClock')
  must(/fun momentOf\(text: String\): Long\? = LwClock\.momentOf\(text\)/.test(rule), 'momentOf 没转发给 LwClock')
  must(/LwClock\.next\("daily"/.test(rule) && /LwClock\.next\("weekly"/.test(rule), 'nextTimeAt 没走 LwClock.next')
  must(!/toIntOrNull\(\)/.test(rule), 'AutomationRule 里还留着自己解析时分的代码')
  must(!/OffsetDateTime\.parse/.test(rule), 'AutomationRule 里还留着自己解析 ISO 的代码')
})

// 十、SNTP 采样: 只用 java.net, 打点走 elapsed, 四台 + min-RTT
check('十、LwNtp 是一次真正的 SNTP 采样', () => {
  must(/internal object LwNtp/.test(ntp), '没有 internal object LwNtp')
  for (const name of ['DatagramSocket', 'stampAt(', 'MAX_RTT_MS', 'GOOD_RTT_MS', 'offsetOf(', 'rttOf(', 'usable(']) {
    must(ntp.includes(name), `缺 ${name}`)
  }
  must(/elapsedRealtime/.test(ntp), '打点没有用 elapsedRealtime')
  must(!/System\.currentTimeMillis/.test(ntp), 'LwNtp 里读了墙上时间, 改时间那一刻的样本就废了')
  must(
    /HOSTS = listOf\("ntp\.aliyun\.com", "cn\.pool\.ntp\.org", "time\.cloudflare\.com", "pool\.ntp\.org"\)/.test(ntp),
    '四台服务器清单不对',
  )
  must(/MIN-RTT|min-RTT|rttMs < best!!\.rttMs/.test(ntp), '没有按 min-RTT 取最优样本')
})

// 十一、锚点与频偏: 单调时钟 / boot_id / ppm / 回拨拒绝 / 健康度三档
check('十一、LwTimeBase 有锚点, 频偏与健康度', () => {
  must(/internal object LwTimeBase/.test(base), '没有 internal object LwTimeBase')
  for (const name of [
    'elapsedRealtime',
    'boot_id',
    'ppm',
    'BACKWARDS_MS',
    'estimatePpm(',
    'elapsedFor(',
    'fun interface Ticker',
    'jumps',
    'lateness',
    'FRESH_MS',
    'STALE_MS',
    'recordLate(',
    'fun reset()',
  ]) {
    must(base.includes(name), `缺 ${name}`)
  }
  must(/"ok"/.test(base) && /"stale"/.test(base) && /"untrusted"/.test(base), 'health 三档没写全')
  must(/const val FILE = "clock\.json"/.test(base), '锚点文件名不对')
  must(/\$FILE\.tmp/.test(base), '写盘不是"先临时文件再改名"')
  must(/if \(drift > BACKWARDS_MS\) return Adoption\(false/.test(base), '没有拒绝回拨')
  must(/elapsed < current\.baseElapsedMs/.test(base), 'elapsed 回退时没作废旧锚点')
})

// 十二、可信时间的单测: 六条 + LwClock 三条 (默认档与 DST 两条)
check('十二、可信时间与 DST 的单测在', () => {
  for (const name of [
    'systemClockJumpDoesNotMoveTrustedNow',
    'skewRegressionRecoversPpm',
    'anchorRejectsBackwardsJump',
    'elapsedForRoundTrip',
    'ntpOffsetAndDelay',
    'dstGapAndOverlap',
  ]) {
    must(baseTest.includes(`fun ${name}(`), `LwTimeBaseTest 缺 ${name}`)
  }
  for (const name of ['defaultThenKindFallsBackByWhenKind', 'dstGapSkipsForward', 'dstOverlapTakesFirst']) {
    must(test.includes(`fun ${name}(`), `LwClockTest 缺 ${name}`)
  }
  must(/assertEquals\(5_000L, decision\.driftMs\)/.test(baseTest), '回拨那条没断言差了多少')
  must(/assertEquals\(0\.0, LwTimeBase\.estimatePpm/.test(baseTest), '样本不足三条那一条不在')
})

// 十三、排程基准: 系统钟差快照 (#26)
check('十三、排程基准按系统钟差快照换算', () => {
  must(/data class WallGap\(val sysMs: Long, val elapsedMs: Long\)/.test(base), '没有系统钟差快照 WallGap')
  must(/fun elapsedFor\(wallMs: Long\): Long = elapsedMs \+ \(wallMs - sysMs\)/.test(base),
    '快照换算不是 elapsedNow + (wall - sysNow)')
  must(/fun wallElapsedFor\(/.test(base), '没有 wallElapsedFor')
  must(/fun wallGap\(/.test(base), '没有采快照的 wallGap')
  must(/fun lateOf\(targetMs: Long, sysMs: Long = System\.currentTimeMillis\(\)\): Long/.test(base),
    'lateOf 不是系统钟口径')
  // elapsedFor 保留 (可信口径, 与 at 对拍), 只是不再上排程这条路
  must(/fun elapsedFor\(utcMs: Long\): Long/.test(base), 'elapsedFor 被删了, 可信口径的往返没法对拍')
  must(/fun wallElapsedForKeepsTheWallInstant\(/.test(baseTest), 'LwTimeBaseTest 缺 wallElapsedForKeepsTheWallInstant')
  must(/fun wallBasisArmingDoesNotMoveWhenTheWallChanges\(/.test(baseTest),
    'LwTimeBaseTest 缺 wallBasisArmingDoesNotMoveWhenTheWallChanges')
  must(/assertEquals\(179_015L, LwTimeBase\.elapsedFor\(target\) - 500_000L\)/.test(baseTest),
    '没有把可信口径差 985 ms 那一段钉住')
  must(/assertEquals\(180_000L, armed - 500_000L\)/.test(baseTest), '没有钉住"距此刻正好 3 分钟"')
  must(/fun ruleInstantsAreWallClockInstants\(/.test(test), 'LwClockTest 缺 ruleInstantsAreWallClockInstants')
})

console.log(fails.length === 0 ? `check-clock: ${passed} 节都过` : `check-clock: ${fails.length} 节没过 (过了 ${passed})`)
for (const line of fails) console.log(' - ' + line)
process.exit(fails.length === 0 ? 0 : 1)
