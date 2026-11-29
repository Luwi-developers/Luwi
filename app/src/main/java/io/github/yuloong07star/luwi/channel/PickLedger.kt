package io.github.yuloong07star.luwi.channel

import java.util.UUID

/**
 * 挑选台账: **只活在特权进程的内存里** (2.8.1 #55, 评审 B1; 记账口 2026-11-29 收窄)
 *
 * 旧做法是把 `sha256 + 路径` 追加进应用私有目录里那本 jsonl, 于是同一个 uid 的进程 (宿主 / 模型那边的
 * `tool-bash`) 只要 `cp` 一张屏图进 `lw-in/` 再往那个文件里 append 一行就放行了。现在这张凭证不落盘:
 *
 * - 主人挑完一份 (**`LwIn.put` 且来源是 `LwIn.Origin.PICKER`**), 应用经 binder 报一句
 *   `pickRemember(sha256, 路径)`;
 * - 判"这份能不能出网"时只查**这边这份内存表**;
 * - 特权进程重启 → 表空了 (副作用: 重启后需要重新挑一次, 这是可接受的代价)。
 *
 * **光搬进内存不够** (2.8.1 #56): 同 uid 的代码可以调应用那条 JS 桥 (`portalStash`) 让应用替它记一笔 ——
 * 那一整条链 2026-11-29 查出来是通的。所以记账口只剩系统选择器那两条 (`stashPicked` / `PickMediaActivity`),
 * 页面递上来的字节落盘但不记账; 真要把"挑过"这件事做成特权进程能自己认的凭证, 得走一次性密钥签名
 * (密钥不落盘), 那是后续设计
 *
 * 上限 [CAP] 条、LRU: 只留"刚挑的那几张", 一份都不会长期躺在里面
 *
 * 纯 Kotlin (没有 Android 依赖), `PickLedgerTest` 在 JVM 上跑往返 (评审 B5)
 */
class PickLedger(private val capacity: Int = CAP) {

    /** 账上一行: 落在哪个路径 (只给日志与读数用)、什么时候挑的 */
    private class Row(val path: String, val at: Long)

    /**
     * LRU: `accessOrder = true`, 命中会把它挪到队尾, 挤掉的永远是最久没被问过的那一份
     */
    private val rows = object : LinkedHashMap<String, Row>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Row>?): Boolean =
            size > capacity
    }

    /** 记一份 (重复记同一份只更新时间) */
    @Synchronized
    fun remember(sha: String, path: String, now: Long = System.currentTimeMillis()): Boolean {
        val digest = sha.trim().lowercase()
        if (digest.length != SHA_CHARS) return false
        rows[digest] = Row(path, now)
        return true
    }

    /** 这一份在不在账上 (只问 sha: 路径可换, 内容才是那份凭证) */
    @Synchronized
    fun holds(sha: String): Boolean = rows.containsKey(sha.trim().lowercase())

    /** 账上这一行给的路径 (没记过就是空串, 只给读数用) */
    @Synchronized
    fun pathOf(sha: String): String = rows[sha.trim().lowercase()]?.path.orEmpty()

    @Synchronized
    fun size(): Int = rows.size

    @Synchronized
    fun clear() = rows.clear()

    companion object {

        /** 同时记几份: 64 张足够覆盖"刚挑的那几张", 再多也没有意义 */
        const val CAP: Int = 64

        /** 一个 sha256 的十六进制长度 */
        const val SHA_CHARS: Int = 64
    }
}

/**
 * 云端 OCR 的准入: 台账 + 开关 + 每小时预算 + 一次性票 (2.8.1 #55; 开关那格 2026-11-29 改口径)
 *
 * 与 [PickLedger] 一样只活在**特权进程**里。三个问题在这边一次答完:
 *
 * 1. 这一份是主人挑过的吗 ([PickLedger.holds])
 * 2. 开关开着吗 —— **不再由调用方带进来**: [cloud] 是 [LwPrivilegedService] 自己持的那一格 (应用经
 *    `setCloudSwitch` 推, 没推过就是关)。以前这一格是 `admit` 的形参, 于是"开关关着"只是"应用会老实
 *    传 false" —— 同 uid 的调用方直接传 true 就过了 (2.8.1 #56)
 * 3. 这一小时的账还有余额吗 (每小时 [hourlyMax] 张, 过期的当场剪掉)
 *
 * 放行时给一枚 [Grant.ticket]; 宿主那条 `/lw-ocr` 路由发出去之前要拿它回来 [spend] 一次 —— 一枚只能
 * 用一次, 而且**只对发它的那个 sha 有效** (评审 B2)
 */
class OcrAdmission(
    private val ledger: PickLedger = PickLedger(),
    private val hourlyMax: Int = HOURLY_MAX,
    private val ticketCap: Int = TICKET_CAP,
    private val now: () -> Long = { System.currentTimeMillis() },
    private val cloud: () -> Boolean = { false },
) {

    /** 一次判定的结果; `reason` 只进日志 (给请求方的那一句永远是同一句 403) */
    data class Grant(val admitted: Boolean, val ticket: String, val reason: String)

    /** 这一小时里放行过几次 */
    private val granted = ArrayDeque<Long>()

    /** 还没用掉的票: ticket -> 它给的那个 sha */
    private val tickets = LinkedHashMap<String, String>()

    /** 问一次: 这一份能不能出网 (开关由 [cloud] 说, 不听调用方的) */
    @Synchronized
    fun admit(sha: String): Grant {
        if (!cloud()) return Grant(false, "", "the cloud switch is off")
        val digest = sha.trim().lowercase()
        if (!ledger.holds(digest)) return Grant(false, "", "that file was not picked by the user")
        dropExpired()
        if (granted.size >= hourlyMax) return Grant(false, "", "the hourly budget is used up")
        granted.addLast(now())
        val ticket = UUID.randomUUID().toString().replace("-", "")
        tickets[ticket] = digest
        while (tickets.size > ticketCap) tickets.remove(tickets.keys.first())
        return Grant(true, ticket, "")
    }

    /** 用掉一枚票: 对得上 sha 且没用过才算数 */
    @Synchronized
    fun spend(ticket: String, sha: String): Boolean {
        val digest = tickets[ticket] ?: return false
        if (digest != sha.trim().lowercase()) return false
        tickets.remove(ticket)
        return true
    }

    /** 这一小时已经放行几次 (读数/日志用) */
    @Synchronized
    fun used(): Int {
        dropExpired()
        return granted.size
    }

    /** 开关这一侧不持状态: 它由应用每次带进来, 这里只回一句读数用的话 */
    @Synchronized
    fun ledger(): PickLedger = ledger

    private fun dropExpired() {
        val limit = now() - HOUR_MS
        while (granted.isNotEmpty() && granted.first() < limit) granted.removeFirst()
    }

    companion object {

        /** 一小时最多这么多张 (与旧分支同一个数: 一条失控的重试不该把额度烧掉) */
        const val HOURLY_MAX: Int = 120

        /** 同时挂着的票: 一个请求从判定到发出去之间就那几毫秒 */
        const val TICKET_CAP: Int = 16

        private const val HOUR_MS = 3_600_000L
    }
}
