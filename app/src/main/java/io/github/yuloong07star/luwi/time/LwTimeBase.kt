package io.github.yuloong07star.luwi.time

import android.content.Context
import android.os.SystemClock
import android.util.Log
import androidx.annotation.VisibleForTesting
import io.github.yuloong07star.luwi.host.DshHost
import java.io.File
import java.util.concurrent.Executors
import kotlin.math.abs
import org.json.JSONArray
import org.json.JSONObject

/**
 * 可信时间: 一个 NTP 锚点 + 单调时钟推算 + 频偏 (T5c 刀一)
 *
 * 为什么不用 `System.currentTimeMillis()` 当"此刻": 用户改时间, 运营商校时, 时区切换都会让它跳,
 * 而闹钟判定与唤醒目标都拿它比时刻 —— 跳一次就误判一次. 这里换成一个只会往前走的时间轴:
 *
 *     trusted = baseUtcMs + (elapsedRealtime - baseElapsedMs) x (1 + ppm)
 *
 * `elapsedRealtime` 是 CLOCK_BOOTTIME (含深度睡眠), 不随墙上时间跳; `ppm` 是晶振频偏的回归估计,
 * 不估的话一天偏 0.4~2.6 s
 *
 * 三条硬口径
 * 1 **可信时间单调**: 新锚点比旧推算落后超过 [BACKWARDS_MS] 时只记一笔 jumps, 不回拨时间轴
 * (回拨会让"8:00 这一拍"判两次). 小于这个数的回拨直接接受, 用来吸掉真实 NTP 的正常抖动
 * 2 **失败不覆盖**: NTP 全失败就继续用旧锚点推算, 只把 health 标成 stale
 * 3 只由主进程写 `clock.json`; 特权进程要时间走已有 binder, 不自己开一份锚点
 *
 * 健康度三档: `ok` (锚点 6 h 内且 rtt <= 200 ms) / `stale` (7 天内) / `untrusted` (没有锚点, 重启后
 * 没取到, 或超过 7 天) —— untrusted 时 [now] 退回系统钟, 读数带 `[系统钟]`, 不假装可信
 *
 * **排程基准是系统钟, 不是 [now]** (2026-12-06 #26, #25 真机读数后补): 规则时刻 ("08:00 提醒") 是墙上
 * 时刻, 主人看的是系统钟那个表盘; 而 #25 拿可信时间当 `from` 算 nextAt, 再拿 [elapsedFor] 换成 elapsed
 * 目标 —— 真机上系统钟比 NTP 慢约 985 ms, 于是闹钟比表盘上的 08:00 早响那 985 ms, 到点这一拍两边都记成
 * 晚了约 975 ms. 现在改成三步:
 *
 * 1 规则时刻与 nextAt 按**系统钟**解析 (`from = System.currentTimeMillis()`)
 * 2 排给系统的 elapsed 目标走 [wallElapsedFor]: `elapsedNow + nextAt - sysNow`, 即"系统钟差快照"
 * 3 到点 `late` 用系统钟 ([lateOf]), `wake` 仍用单调钟 (`elapsedRealtime - armed`)
 *
 * 可信时间就此**退回校验位**: 只喂跳变看门狗 ([watch]) 与健康度 ([health] / [badge]), 不再决定任何
 * 一拍什么时候响. 用户改时间也不再靠"信任的时间轴"躲, 而是由 `TIME_SET` 广播 + 看门狗重排
 */
internal object LwTimeBase {
    private const val TAG = "LwTimeBase"

    /** 锚点文件名: `$DSH_HOME/lw/clock.json` */
    const val FILE = "clock.json"

    /** 回归样本最多留几条 (按时间留最近的, 不是按 rtt 排序) */
    private const val MAX_SAMPLES = 12

    /** 跳变线索最多留几条 */
    private const val MAX_JUMPS = 10

    /** 到点迟到读数最多留几条 */
    private const val MAX_LATENESS = 20

    /** 频偏夹在这个范围里, 防脏数据把时间轴带飞 */
    private const val MAX_PPM = 200.0

    /** 小于这个数的回拨直接接受 (真实 NTP 的正常抖动) */
    private const val BACKWARDS_MS = 200L

    /** 锚点到期时间: 6 小时 */
    private const val FRESH_MS = 6 * 60 * 60 * 1000L

    /** 超过这么久就当没有锚点 (退回系统钟) */
    private const val STALE_MS = 7 * 24 * 60 * 60 * 1000L

    /** rtt 好到这个程度才算 ok */
    private const val OK_RTT_MS = 200L

    /** 系统钟与可信时间差这么多就算被改过 (60 s 看门狗用) */
    private const val JUMP_MS = 2_000L

    /** 每 boot 一个 UUID, 用来认"重启过了" (比 BOOT_COUNT 少一次 ContentResolver 往返) */
    private const val BOOT_ID_FILE = "/proc/sys/kernel/random/boot_id"

    /** 时刻源: 默认是 SystemClock, 单测注入 fake */
    fun interface Ticker {
        fun elapsedMs(): Long
    }

    /** 一条采样 */
    data class Sample(val utcMs: Long, val elapsedMs: Long, val rttMs: Long, val server: String)

    /** 锚点: 某一刻的"可信 UTC"与"当时的 elapsed" */
    data class Anchor(
        val baseUtcMs: Long,
        val baseElapsedMs: Long,
        val rttMs: Long,
        val ppm: Double,
        val takenUtcMs: Long,
        val server: String,
    )

    /** 一次时间跳变 (系统钟改了多少, 记下来排查用) */
    data class Jump(val atUtcMs: Long, val deltaMs: Long, val sysMs: Long)

    /** 到点的一笔迟到读数: late 是业务晚了多少, wake 是系统唤醒晚了多少 */
    data class Late(val atUtcMs: Long, val lateMs: Long, val wakeMs: Long, val source: String)

    /** 一次采纳的结果 (纯函数回它, 落盘在 [accept] 里做) */
    data class Adoption(val accepted: Boolean, val anchor: Anchor, val ppm: Double, val driftMs: Long)

    @Volatile private var ticker: Ticker = Ticker { SystemClock.elapsedRealtime() }
    @Volatile private var anchor: Anchor? = null
    @Volatile private var samples: List<Sample> = emptyList()
    @Volatile private var jumps: List<Jump> = emptyList()
    @Volatile private var lateness: List<Late> = emptyList()
    @Volatile private var bootId: String = ""
    @Volatile private var loaded: Boolean = false

    /** 看门狗上一次看到的偏移: 同一个偏移每 60 秒报一次没有意义 */
    @Volatile private var watchedGap: Long = 0L

    private val gate = Any()
    private val worker = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "lw-timebase").apply { isDaemon = true }
    }

    fun fileOf(context: Context): File = File(File(File(context.filesDir, DshHost.HOME_DIR), "lw"), FILE)

    /* ── 推算 ───────────────────────────────────────────────────────────── */

    /**
     * 可信的"此刻" (毫秒)
     *
     * 没有锚点就回系统钟 (untrusted, 不假装可信); 锚点比开机时间还老只可能是重启后 elapsed 归零,
     * 这份锚点当场作废 —— 文件那一份由 [ensure] 按 bootId 清掉
     */
    fun now(): Long {
        val current = anchor ?: return System.currentTimeMillis()
        val elapsed = ticker.elapsedMs()
        if (elapsed < current.baseElapsedMs) {
            forget()
            return System.currentTimeMillis()
        }
        return at(elapsed, current)
    }

    /** 某个 elapsed 时刻对应的可信 UTC (纯算术, 单测直接对拍) */
    fun at(elapsedMs: Long, current: Anchor? = anchor): Long {
        val known = current ?: return System.currentTimeMillis()
        val delta = (elapsedMs - known.baseElapsedMs).toDouble()
        return known.baseUtcMs + (delta * (1.0 + known.ppm / 1_000_000.0)).toLong()
    }

    /**
     * 目标 UTC 时刻 -> elapsedRealtime 目标 (**可信口径**; 与 [at] 严格互逆)
     *
     * #26 之后排程不再走这一条 (见 [wallElapsedFor]): 它把时刻当成可信时间轴上的那一刻, 与主人表盘上
     * 看到的差一个"系统钟差". 留着它是因为 [at] 的往返还要对拍, 读数与排查也要这两把尺子互相比
     */
    fun elapsedFor(utcMs: Long): Long {
        val current = anchor
            ?: return ticker.elapsedMs() + (utcMs - System.currentTimeMillis())
        val delta = (utcMs - current.baseUtcMs).toDouble() / (1.0 + current.ppm / 1_000_000.0)
        return current.baseElapsedMs + delta.toLong()
    }

    /**
     * 系统钟差快照: 某一刻的 (系统墙上时间, 单调时钟) 一对读数
     *
     * 排程要跨两把尺子: 规则时刻是**系统钟**量出来的墙上时刻, 排给系统的却是 elapsed 目标. 这一对读数
     * 必须**一起采** (先读墙再读单调, 中间隔着几毫秒就会把差值算错), 采下来之后目标就钉在单调钟上 ——
     * 之后用户怎么拨系统钟都平移不了它, 要动只能重排 (2026-12-06 #26)
     */
    data class WallGap(val sysMs: Long, val elapsedMs: Long) {
        /** 墙上时刻 -> elapsed 目标: `elapsedNow + (wall - sysNow)` */
        fun elapsedFor(wallMs: Long): Long = elapsedMs + (wallMs - sysMs)

        /** 反过来: 某个 elapsed 对应哪一刻系统钟 (读数用) */
        fun wallAt(elapsedMs: Long): Long = sysMs + (elapsedMs - this.elapsedMs)
    }

    /** 此刻的一对读数 (系统钟 + 单调钟); 单测与读数可以显式传 [sysMs] */
    fun wallGap(sysMs: Long = System.currentTimeMillis(), elapsedMs: Long = ticker.elapsedMs()): WallGap =
        WallGap(sysMs, elapsedMs)

    /**
     * 墙上时刻 -> elapsed 目标 (**排程口径**: 常规档与硬档都走这一条)
     *
     * `elapsedNow + nextAt - sysNow`: 距"表盘上那一刻"还有多久, 就按单调钟再走多久. 与 [elapsedFor]
     * 差的就是系统钟差那一段 —— 985 ms 的系统钟慢, 就是这 985 ms 从 late / wake 里消掉的
     */
    fun wallElapsedFor(wallMs: Long, gap: WallGap = wallGap()): Long = gap.elapsedFor(wallMs)

    /**
     * 到点这一拍的业务迟到: 目标时刻与此刻都按**系统钟**量 (纯函数)
     *
     * 与 `wake` (单调钟, `elapsedRealtime - armed`) 分开记: late 大而 wake 小 = 账本本身过期, 不会互相甩锅
     */
    fun lateOf(targetMs: Long, sysMs: Long = System.currentTimeMillis()): Long =
        if (targetMs > 0L) sysMs - targetMs else 0L

    /** 当前健康度: ok / stale / untrusted */
    fun health(): String {
        val current = anchor ?: return "untrusted"
        val age = now() - current.takenUtcMs
        return when {
            age > STALE_MS -> "untrusted"
            age <= FRESH_MS && current.rttMs <= OK_RTT_MS -> "ok"
            else -> "stale"
        }
    }

    /** 读数里挂的那一小段: ` · 可信 ±9ms` / ` · [stale]` / ` · [系统钟]` */
    fun badge(): String = when (health()) {
        "ok" -> " · 可信 ±" + ((anchor?.rttMs ?: 0L) / 2).coerceAtLeast(1L) + "ms"
        "stale" -> " · [stale]"
        else -> " · [系统钟]"
    }

    /* ── 生命周期: 读盘 / 采样 / 采纳 ───────────────────────────────────── */

    /** 第一次用到时把账读进来 (幂等, 每进程一次) */
    fun ensure(context: Context) {
        if (loaded) return
        synchronized(gate) {
            if (loaded) return
            loaded = true
            load(context)
        }
    }

    /** 到期就取一次; 有网 / 进程热的时候叫它 (服务起来, 解锁, 网络可用) */
    fun refreshSoon(context: Context) {
        val app = context.applicationContext
        worker.execute {
            runCatching { refresh(app) }.onFailure { Log.w(TAG, "could not refresh the anchor", it) }
        }
    }

    /** 阻塞版: 取一次并采纳, 供调试与单测之外的自检用 */
    fun sampleNow(context: Context): Boolean {
        ensure(context)
        val reply = runCatching { LwNtp.sample({ elapsed -> at(elapsed) }, { ticker.elapsedMs() }) }.getOrNull()
            ?: return false
        return accept(context, reply)
    }

    private fun refresh(context: Context) {
        ensure(context)
        val current = anchor
        val age = if (current == null) Long.MAX_VALUE else now() - current.takenUtcMs
        if (current != null && age in 0 until FRESH_MS) return
        val reply = runCatching { LwNtp.sample({ elapsed -> at(elapsed) }, { ticker.elapsedMs() }) }.getOrNull()
        if (reply == null) {
            Log.i(TAG, "no usable ntp reply, keeping the old anchor (health=" + health() + ")")
            return
        }
        accept(context, reply)
    }

    /**
     * 采纳一个样本: 单调不回拨, 频偏只用最近的干净样本
     *
     * @returns 真的换了锚点没有 (回拨被拒时是 false, 但 jumps 会多一条)
     */
    @Synchronized
    fun accept(context: Context, reply: LwNtp.Reply): Boolean {
        val kept = (samples + Sample(reply.utcMs, reply.elapsedMs, reply.rttMs, reply.server))
            .takeLast(MAX_SAMPLES)
        val decision = adopt(anchor, reply, kept)
        if (!decision.accepted) {
            noteJump(context, decision.driftMs, reply.utcMs)
            Log.i(TAG, "jump +" + decision.driftMs + "ms (backwards anchor rejected)")
            return false
        }
        samples = kept
        anchor = decision.anchor
        save(context)
        Log.i(
            TAG,
            "anchor utc=" + decision.anchor.baseUtcMs + " rtt=" + reply.rttMs + "ms ppm=" +
                String.format(java.util.Locale.US, "%.1f", decision.ppm) + " health=ok server=" + reply.server,
        )
        return true
    }

    /**
     * 采纳判定 (纯函数): 新锚点比旧推算落后太多就拒, 并回传差了多久
     *
     * `drift = at(reply.elapsed, previous) - reply.utc`; 大于 [BACKWARDS_MS] 只记 jumps, 不回拨时间轴
     */
    fun adopt(previous: Anchor?, reply: LwNtp.Reply, kept: List<Sample>): Adoption {
        val ppm = estimatePpm(kept)
        val next = Anchor(reply.utcMs, reply.elapsedMs, reply.rttMs, ppm, reply.utcMs, reply.server)
        if (previous != null) {
            val drift = at(reply.elapsedMs, previous) - reply.utcMs
            if (drift > BACKWARDS_MS) return Adoption(false, previous, previous.ppm, drift)
        }
        return Adoption(true, next, ppm, 0L)
    }

    /**
     * 频偏回归 (纯函数): 最近 12 条里剔掉 RTT 离群之后, 对 (elapsed, utc) 做最小二乘
     *
     * 斜率就是"本机一秒走多少真实秒", 减 1 乘 1e6 是 ppm; 样本不足 3 条不估 (回 0)
     */
    fun estimatePpm(kept: List<Sample>): Double {
        if (kept.size < 3) return 0.0
        val floor = kept.minOf { it.rttMs }
        val usable = kept.filter { it.rttMs <= floor * 3 + 20 }
        if (usable.size < 3) return 0.0
        val n = usable.size
        val meanE = usable.sumOf { it.elapsedMs.toDouble() } / n
        val meanU = usable.sumOf { it.utcMs.toDouble() } / n
        var num = 0.0
        var den = 0.0
        for (sample in usable) {
            val de = sample.elapsedMs - meanE
            num += de * (sample.utcMs - meanU)
            den += de * de
        }
        if (den == 0.0) return 0.0
        val slope = num / den
        return ((slope - 1.0) * 1_000_000.0).coerceIn(-MAX_PPM, MAX_PPM)
    }

    /**
     * 60 秒看门狗: 系统钟被改过 (硬档按 RTC 排的会跟着平移) 就记一笔并重取锚点
     *
     * @returns 跳变超阈值了没有; 调用方据此 `LwJobs.poke(context, "clock-jump")` 重排
     */
    fun watch(context: Context): Boolean {
        ensure(context)
        if (anchor == null) return false
        val system = System.currentTimeMillis()
        val gap = system - now()
        if (abs(gap) <= JUMP_MS) {
            watchedGap = gap
            return false
        }
        // 同一个偏移只在第一次动手: NTP 取不回来时 (比如用户把时间设错), 不每 60 秒重排一次
        if (abs(gap - watchedGap) <= JUMP_MS) return false
        watchedGap = gap
        noteJump(context, gap, system)
        refreshSoon(context)
        Log.i(TAG, "clock jump " + gap + "ms (system modified)")
        return true
    }

    /** 时区变了不用取网 (时区不影响 UTC), 只记一笔与重算; 系统时间变了顺手重取锚点 */
    fun onWallChanged(context: Context) {
        ensure(context)
        val current = anchor ?: return
        val gap = System.currentTimeMillis() - now()
        if (abs(gap) > JUMP_MS) noteJump(context, gap, System.currentTimeMillis())
        refreshSoon(context)
        Log.i(TAG, "wall clock changed by " + gap + "ms (anchor kept, health=" + health() + ")")
    }

    /** 记一笔迟到读数 (`clock.json.lateness`, 最近 20 条, 给 clock-stats 出 p50 / p95 / max) */
    @Synchronized
    fun recordLate(context: Context, lateMs: Long, wakeMs: Long, source: String) {
        lateness = (lateness + Late(now(), lateMs, wakeMs, source)).takeLast(MAX_LATENESS)
        save(context)
    }

    /** 记一笔时间跳变: 除了内存里那条, 还要落盘, 否则重启后这条线索就没了 */
    @Synchronized
    fun noteJump(context: Context, deltaMs: Long, sysMs: Long) {
        jumps = (jumps + Jump(now(), deltaMs, sysMs)).takeLast(MAX_JUMPS)
        save(context)
    }

    /* ── 账本: `$DSH_HOME/lw/clock.json` (临时文件 + rename) ─────────────── */

    private fun load(context: Context) {
        val file = fileOf(context)
        if (!file.isFile) return
        val root = runCatching { JSONObject(file.readText()) }.getOrNull() ?: return
        val diskBoot = root.optString("bootId")
        val currentBoot = bootIdOf()
        if (diskBoot.isNotBlank() && currentBoot.isNotBlank() && diskBoot != currentBoot) {
            // 重启过: elapsedRealtime 归零, 锚点作废 (退回系统钟, 标 untrusted)
            Log.i(TAG, "boot changed, the old anchor is dropped")
            return
        }
        bootId = currentBoot.ifBlank { diskBoot }
        val base = root.optLong("baseUtcMs", 0L)
        val elapsed = root.optLong("baseElapsedMs", 0L)
        if (base <= 0L || elapsed <= 0L) return
        anchor = Anchor(
            baseUtcMs = base,
            baseElapsedMs = elapsed,
            rttMs = root.optLong("rttMs", 0L),
            ppm = root.optDouble("ppm", 0.0),
            takenUtcMs = root.optLong("takenUtcMs", base),
            server = root.optString("server"),
        )
        val sampleRows = root.optJSONArray("samples") ?: JSONArray()
        samples = (0 until sampleRows.length()).mapNotNull { index ->
            val row = sampleRows.optJSONObject(index) ?: return@mapNotNull null
            Sample(
                utcMs = row.optLong("utcMs", 0L),
                elapsedMs = row.optLong("elapsedMs", 0L),
                rttMs = row.optLong("rttMs", 0L),
                server = row.optString("server"),
            )
        }.filter { it.utcMs > 0L && it.elapsedMs > 0L }
        val jumpRows = root.optJSONArray("jumps") ?: JSONArray()
        jumps = (0 until jumpRows.length()).mapNotNull { index ->
            val row = jumpRows.optJSONObject(index) ?: return@mapNotNull null
            Jump(row.optLong("atUtcMs", 0L), row.optLong("deltaMs", 0L), row.optLong("sysMs", 0L))
        }
        val lateRows = root.optJSONArray("lateness") ?: JSONArray()
        lateness = (0 until lateRows.length()).mapNotNull { index ->
            val row = lateRows.optJSONObject(index) ?: return@mapNotNull null
            Late(row.optLong("atUtcMs", 0L), row.optLong("lateMs", 0L), row.optLong("wakeMs", 0L), row.optString("source"))
        }
    }

    private fun save(context: Context) {
        val current = anchor ?: return
        val root = JSONObject()
            .put("version", 1)
            .put("bootId", bootId.ifBlank { bootIdOf() })
            .put("baseUtcMs", current.baseUtcMs)
            .put("baseElapsedMs", current.baseElapsedMs)
            .put("rttMs", current.rttMs)
            .put("ppm", current.ppm)
            .put("takenUtcMs", current.takenUtcMs)
            .put("server", current.server)
            .put("health", health())
        root.put("samples", JSONArray().also { rows ->
            samples.forEach { sample ->
                rows.put(
                    JSONObject()
                        .put("utcMs", sample.utcMs)
                        .put("elapsedMs", sample.elapsedMs)
                        .put("rttMs", sample.rttMs)
                        .put("server", sample.server),
                )
            }
        })
        root.put("jumps", JSONArray().also { rows ->
            jumps.forEach { jump ->
                rows.put(JSONObject().put("atUtcMs", jump.atUtcMs).put("deltaMs", jump.deltaMs).put("sysMs", jump.sysMs))
            }
        })
        root.put("lateness", JSONArray().also { rows ->
            lateness.forEach { late ->
                rows.put(
                    JSONObject()
                        .put("atUtcMs", late.atUtcMs)
                        .put("lateMs", late.lateMs)
                        .put("wakeMs", late.wakeMs)
                        .put("source", late.source),
                )
            }
        })
        runCatching {
            val file = fileOf(context)
            val dir = file.parentFile ?: return@runCatching
            if (!dir.isDirectory && !dir.mkdirs()) return@runCatching
            val text = root.toString(2)
            val temp = File(dir, "$FILE.tmp")
            temp.writeText(text, Charsets.UTF_8)
            if (!temp.renameTo(file)) {
                file.writeText(text, Charsets.UTF_8)
                temp.delete()
            }
        }.onFailure { Log.w(TAG, "could not write the anchor", it) }
    }

    /** 重启判据: 读不到就当不知道 (不因此拒用锚点) */
    private fun bootIdOf(): String = runCatching {
        val file = File(BOOT_ID_FILE)
        if (file.isFile) file.readText().trim() else ""
    }.getOrDefault("")

    /** 作废内存里的锚点 (elapsed 回退时用; 文件那一份由 bootId 兜) */
    private fun forget() {
        anchor = null
        samples = emptyList()
    }

    /* ── 单测用的注入口 ─────────────────────────────────────────────────── */

    @VisibleForTesting
    fun useTicker(value: Ticker) {
        ticker = value
    }

    @VisibleForTesting
    fun seed(base: Anchor?, kept: List<Sample> = emptyList()) {
        anchor = base
        samples = kept
    }

    @VisibleForTesting
    fun reset() {
        anchor = null
        samples = emptyList()
        jumps = emptyList()
        lateness = emptyList()
        bootId = ""
        loaded = false
        watchedGap = 0L
        ticker = Ticker { SystemClock.elapsedRealtime() }
    }
}
