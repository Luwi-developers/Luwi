package io.github.yuloong07star.luwi.time

import android.os.SystemClock
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress

/**
 * SNTP 采样: 问一次权威 UTC, 顺带量出这次往返 (T5c 刀一)
 *
 * 只用 `java.net` 与一个"把 elapsedRealtime 换算成可信 UTC"的函数, 不碰账本也不写文件 ——
 * 采纳与推算都在 [LwTimeBase], 这里只负责问到一次
 *
 * 三个要点, 别改坏
 * 1 打点用 elapsedRealtime 再换算, 不直接读 currentTimeMillis 那种墙上时间: 用户恰好在请求那一秒改时间, offset 就废了
 * 2 rtt 用 elapsed 差值减去服务器处理时间, 不含本机钟换算误差; offset 的误差上界是 rtt/2, 所以 min-RTT 就是最优样本
 * 3 全失败回 null, 调用方不许拿 null 覆盖旧锚点
 */
internal object LwNtp {
    /** NTP 服务端口 */
    const val PORT = 123

    /** 一次等待的上限 */
    private const val TIMEOUT_MS = 1_200

    /** 超过这个往返就整条丢掉: 误差上界 rtt/2 已经比得上要修的偏差 */
    const val MAX_RTT_MS = 800L

    /** 已经够好的往返: 不再问下一台, 省 UDP 与电 */
    const val GOOD_RTT_MS = 60L

    /** 每台问几次: 两次里取好的那一次, 丢包不至于白跑一趟 */
    private const val TRIES_PER_HOST = 2

    /** 四台, 顺序就是问的顺序 (2026-12-06 主人定: 全部按默认值) */
    val HOSTS = listOf("ntp.aliyun.com", "cn.pool.ntp.org", "time.cloudflare.com", "pool.ntp.org")

    /** 一次采样的结果: 可信 UTC / 打点时的 elapsed / 纯网络往返 / 哪台给的 */
    data class Reply(val utcMs: Long, val elapsedMs: Long, val rttMs: Long, val server: String)

    /** NTP 四时间戳 -> offset (纯函数, 单测直接对拍) */
    fun offsetOf(t1: Long, t2: Long, t3: Long, t4: Long): Long = ((t2 - t1) + (t3 - t4)) / 2

    /** 纯网络往返: 本地往返减去服务器自己花的时间 (纯函数) */
    fun rttOf(e1: Long, e4: Long, t2: Long, t3: Long): Long = (e4 - e1) - (t3 - t2)

    /** 这个 rtt 能不能用: 负数是时钟回退, 大于上限是丢包重传 (纯函数) */
    fun usable(rttMs: Long): Boolean = rttMs in 0..MAX_RTT_MS

    /**
     * 采样: 多台 + 每台两次 + min-RTT 过滤
     *
     * @param nowAt 把 elapsedRealtime 换算成可信 UTC; 没有锚点时调用方给"系统钟 + 这一段 elapsed"
     * @param ticker 单调时钟, 单测注入 fake
     */
    fun sample(
        nowAt: (Long) -> Long,
        ticker: () -> Long = { SystemClock.elapsedRealtime() },
    ): Reply? {
        var best: Reply? = null
        for (host in HOSTS) {
            repeat(TRIES_PER_HOST) {
                val one = probe(host, nowAt, ticker) ?: return@repeat
                val known = best
                if (known == null || one.rttMs < known.rttMs) best = one
            }
            if ((best?.rttMs ?: Long.MAX_VALUE) <= GOOD_RTT_MS) return best
        }
        return best
    }

    /** 一次收发: 只管收发, 算术全在上面那两个纯函数里 */
    private fun probe(host: String, nowAt: (Long) -> Long, ticker: () -> Long): Reply? = runCatching {
        DatagramSocket().use { socket ->
            socket.soTimeout = TIMEOUT_MS
            // LI=0, VN=3, Mode=3 (client): 48 字节固定头, 只填第一格
            val request = ByteArray(48).also { it[0] = 0x1B }
            val address = InetAddress.getByName(host)
            val e1 = ticker()
            val t1 = nowAt(e1)
            socket.send(DatagramPacket(request, request.size, address, PORT))
            val buffer = ByteArray(48)
            socket.receive(DatagramPacket(buffer, buffer.size))
            val e4 = ticker()
            val t4 = nowAt(e4)
            val t2 = stampAt(buffer, 32)     // 服务器收到时刻
            val t3 = stampAt(buffer, 40)     // 服务器发出时刻
            val rtt = rttOf(e1, e4, t2, t3)
            if (!usable(rtt)) return@use null
            Reply(utcMs = t4 + offsetOf(t1, t2, t3, t4), elapsedMs = e4, rttMs = rtt, server = host)
        }
    }.getOrNull()

    /** NTP 64 位时间戳 (1900 起, 整数 32 位 + 小数 32 位) -> Unix 毫秒 (纯函数) */
    fun stampAt(buffer: ByteArray, at: Int): Long {
        fun uint32(index: Int): Long {
            var value = 0L
            for (step in 0..3) value = (value shl 8) or (buffer[index + step].toLong() and 0xFF)
            return value
        }
        val seconds = uint32(at)
        val fraction = uint32(at + 4)
        // 1900-01-01 到 1970-01-01 之间那 2208988800 秒
        return (seconds - 2_208_988_800L) * 1_000L + (fraction * 1_000L shr 32)
    }
}
