package io.github.yuloong07star.luwi.channel

/**
 * 云端 OCR 的两道判据 (2.8.1 #55 重做)
 *
 * 这一份**没有任何 Android 依赖** —— 纯函数, JVM 单测 (`OcrGateTest`) 直接对表, 不需要设备也不需要起
 * host; `tools/check-ocr-npu.mjs` 再按函数段断言一次调用点。两处各钉一次是有意的: 纯函数保证"闸本身的
 * 答案是对的", 判据保证"`ocr()` / `ocrFile()` 真的只调它" (评审 B4 / B6)
 *
 * 两件事:
 *
 * 1. [cloudAllowed]: 这一次的请求档是 [Route.CLOUD] (主人亲手挑的那一份) **且**设置里那颗开关开着,
 *    才允许出网 —— 别处不许再写一遍这个条件
 * 2. [reading]: 那一行读数 `engine=… where=… fallback=… lines=…`; `where` 把 `ocr` / `ocrFile` 分开,
 *    以前两处逐字重复一段 `reading(...)`, 只把一处改报 LOCAL 判据仍是全绿 (评审 B6)
 */
object OcrGate {

    /** 这一次的请求档: 屏上来的那几档恒 [LOCAL], 只有主人挑过的那一份是 [CLOUD] */
    enum class Route(val wire: String) {
        LOCAL("local"),
        CLOUD("cloud"),
    }

    /** 读数是从哪条路写出来的 (两条分支各一条读数, 判据按它分段) */
    enum class Where(val wire: String) {
        OCR("ocr"),
        FILE("ocrFile"),
    }

    /** 引擎名 (与桥、与插件说的是同一串) */
    const val ENGINE_LOCAL: String = "local"
    const val ENGINE_CLOUD: String = "cloud"

    /**
     * 那道闸: **只有一种组合**允许出网
     *
     * 现在写成两个条件相与, 而不是一张八行真值表 —— 表只钉住"哪一档可能云端" ([routeOf]), 剩下的就是
     * 这一行。`cloudAllowed(CLOUD, false)` 恒 false 是"开关关 → 一次请求都不发"的那条不变量
     */
    fun cloudAllowed(route: Route, cloudSwitch: Boolean): Boolean = cloudSwitch && route == Route.CLOUD

    /**
     * 来源那一格决定请求档
     *
     * 认不出的字符串按 [Route.LOCAL] 处理 (读屏是缺省, 而它恒本地): 宁可少一次云端的好字, 也不许一个
     * 拼错的 `source` 把屏图送出去
     */
    fun routeOf(source: String?): Route =
        if (source?.trim()?.lowercase() == "upload") Route.CLOUD else Route.LOCAL

    /**
     * 那一行读数
     *
     * `cloud` 由 engine 推出来, 所以画不出一行自相矛盾的读数 (`engine=local cloud=true`); `where` 是
     * 调用点自己报的, 判据按它分段断言, 因此"真出网却记成 local"会当场红
     */
    fun reading(
        engine: String,
        where: Where,
        fallback: Boolean,
        lines: Int,
        extra: String = "",
    ): String {
        val cloud = engine == ENGINE_CLOUD
        val head = "engine=$engine cloud=$cloud where=${where.wire} fallback=${if (fallback) 1 else 0} lines=$lines"
        return if (extra.isEmpty()) head else "$head $extra"
    }
}
