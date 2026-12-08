package io.github.yuloong07star.luwi.time

import java.time.LocalDateTime
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LwJobsTest {
    private val zone = ZoneId.of("Asia/Shanghai")

    private fun at(text: String): Long = LocalDateTime
        .parse(text, java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm"))
        .atZone(zone).toInstant().toEpochMilli()

    private fun job(source: String, id: String, at: String, then: String) =
        LwJobs.Job(source, id, at(at), then)

    // 一、挑下一响: 最早的那个
    @Test
    fun picksTheEarliest() {
        val jobs = listOf(
            job("router", "tick", "2026-12-06 09:00", "router"),
            job("automation", "起床", "2026-12-06 08:00", "remind"),
            job("automation", "签到", "2026-12-06 10:00", "task"),
        )
        assertEquals("起床", LwJobs.nextOf(jobs)?.id)
    }

    // 二、同一时刻: automation 先, 再按 id
    @Test
    fun tiesGoToAutomationThenId() {
        val jobs = listOf(
            job("router", "tick", "2026-12-06 08:00", "router"),
            job("automation", "b", "2026-12-06 08:00", "task"),
            job("automation", "a", "2026-12-06 08:00", "task"),
        )
        assertEquals("a", LwJobs.nextOf(jobs)?.id)
    }

    // 三、空账与坏时间
    @Test
    fun emptyAndBroken() {
        assertNull(LwJobs.nextOf(emptyList()))
        assertNull(LwJobs.nextOf(listOf(job("automation", "坏的", "2026-12-06 08:00", "task").copy(nextAt = 0L))))
    }

    // 四、通道: remind 硬档, task / router 常规, 名字对
    @Test
    fun channels() {
        assertEquals(45, LwJobs.channelOf(job("automation", "起床", "2026-12-06 08:00", "remind")))
        assertEquals(41, LwJobs.channelOf(job("automation", "签到", "2026-12-06 08:00", "task")))
        assertEquals(41, LwJobs.channelOf(job("router", "tick", "2026-12-06 08:00", "router")))
        assertEquals("硬档", LwJobs.channelName(45))
        assertEquals("常规", LwJobs.channelName(41))
    }

    // 四之一、准点权限被撤: 提醒那条整条退常规 (号码一起退), 任务那两条本来就在常规
    @Test
    fun channelForDegradesOnlyTheHardOne() {
        val remind = job("automation", "提醒", "2026-12-06 08:00", "remind")
        val task = job("automation", "签到", "2026-12-06 08:00", "task")
        val tick = job("router", "tick", "2026-12-06 08:00", "router")
        assertEquals(45, LwJobs.channelFor(remind, exact = true))
        assertEquals(41, LwJobs.channelFor(remind, exact = false))
        assertEquals(41, LwJobs.channelFor(task, exact = true))
        assertEquals(41, LwJobs.channelFor(task, exact = false))
        assertEquals(41, LwJobs.channelFor(tick, exact = true))
        assertEquals(41, LwJobs.channelFor(tick, exact = false))
    }

    // 五、过期处理: 20 分钟内补, 超过跳过, 没到就等
    @Test
    fun whenDueThreeCases() {
        val morning = job("automation", "起床", "2026-12-06 08:00", "remind")
        assertEquals("wait", LwJobs.whenDue(morning, at("2026-12-06 07:59")))
        assertEquals("catch-up", LwJobs.whenDue(morning, at("2026-12-06 08:19")))
        assertEquals("skip", LwJobs.whenDue(morning, at("2026-12-06 08:21")))
        assertEquals("catch-up", LwJobs.whenDue(morning, at("2026-12-06 08:00")))
    }

    // 六、解析: 坏条目丢掉, 缺 then 按来源补
    @Test
    fun parseToleratesBadRows() {
        val text = """
            {"jobs":[
              {"source":"automation","id":"起床","nextAt":${at("2026-12-06 08:00")},"then":"remind"},
              {"source":"router","id":"tick","nextAt":${at("2026-12-06 09:00")}},
              {"source":"automation","id":"","nextAt":${at("2026-12-06 10:00")}},
              {"source":"automation","id":"没时间","nextAt":0},
              {"id":"没来源","nextAt":${at("2026-12-06 11:00")}}
            ]}
        """.trimIndent()
        val jobs = LwJobs.parse(text)
        assertEquals(2, jobs.size)
        assertEquals("remind", jobs[0].thenKind)
        assertEquals("router", jobs[1].thenKind)
        assertEquals(emptyList<LwJobs.Job>(), LwJobs.parse("不是 json"))
        assertEquals(emptyList<LwJobs.Job>(), LwJobs.parse("{}"))
    }

    // 七、读数那一行: 三种通道名都要能出来
    @Test
    fun readingLines() {
        val now = at("2026-12-06 07:00")
        val job = job("automation", "起床", "2026-12-06 08:00", "remind")
        assertEquals("automation · 起床 · 下次 12-06 08:00 (还有 1 小时) · 硬档", LwJobs.reading(job, now, zone))
        assertEquals("automation · 起床 · 下次 12-06 08:00 (还有 1 小时) · 降级", LwJobs.reading(job, now, zone, degraded = true))
        assertEquals(3_600_000L, LwJobs.leftOf(job, now))
    }

    // 八、日志行: 硬档写 hard
    @Test
    fun logLineSaysChannel() {
        assertTrue(LwJobs.logLine(job("automation", "起床", "2026-12-06 08:00", "remind")).startsWith("channel=hard"))
        assertTrue(LwJobs.logLine(job("router", "tick", "2026-12-06 08:00", "router")).startsWith("channel=regular"))
    }

    // ---- 写账那一侧 (纯函数, 不碰 Context) ----

    @Test
    fun mergeReplacesSameSourceAndIdOnly() {
        val old = LwJobs.Job("automation", "time", 1_000L, "remind")
        val other = LwJobs.Job("router", "tick", 2_000L, "router")
        val merged = LwJobs.merge(listOf(old, other), LwJobs.Job("automation", "time", 3_000L, "task"))
        assertEquals(2, merged.size)
        assertEquals(3_000L, merged.first { it.source == "automation" }.nextAt)
        assertEquals(2_000L, merged.first { it.source == "router" }.nextAt)
    }

    @Test
    fun mergeKeepsEveryOtherSource() {
        val jobs = listOf(
            LwJobs.Job("automation", "a", 1_000L, "remind"),
            LwJobs.Job("router", "tick", 2_000L, "router"),
            LwJobs.Job("proactive", "proactive", 3_000L, "task"),
        )
        val merged = LwJobs.merge(jobs, LwJobs.Job("router", "tick", 9_000L, "router"))
        assertEquals(3, merged.size)
        assertEquals(1_000L, merged.first { it.source == "automation" }.nextAt)
        assertEquals(3_000L, merged.first { it.source == "proactive" }.nextAt)
        assertEquals(9_000L, merged.first { it.source == "router" }.nextAt)
    }

    @Test
    fun deliveryMustMatchAnUnclaimedSchedule() {
        val current = LwJobs.Job("automation", "time", 3_000L, "remind")
        assertNull(LwJobs.jobForDelivery(listOf(current), "automation", "time", 1_000L))
        assertNull(LwJobs.jobForDelivery(emptyList(), "automation", "time", 3_000L))
        assertEquals(current, LwJobs.jobForDelivery(listOf(current), "automation", "time", 3_000L))
        assertNull(LwJobs.jobForDelivery(listOf(current.copy(firedAt = 3_000L)), "automation", "time", 3_000L))
    }

    @Test
    fun sameScheduleRewritePreservesClaimButReschedulingClearsIt() {
        val claimed = LwJobs.Job("automation", "time", 3_000L, "remind", firedAt = 3_000L, lastLateMs = 11L)
        val rewrite = LwJobs.Job("automation", "time", 3_000L, "task")
        assertEquals(claimed.copy(thenKind = "task"), LwJobs.merge(listOf(claimed), rewrite).single())
        val rescheduled = rewrite.copy(nextAt = 4_000L)
        assertEquals(rescheduled, LwJobs.merge(listOf(claimed), rescheduled).single())
    }

    @Test
    fun withoutDropsOnlyItsOwnRow() {
        val jobs = listOf(
            LwJobs.Job("automation", "time", 1_000L, "remind"),
            LwJobs.Job("router", "tick", 2_000L, "router"),
        )
        val left = LwJobs.without(jobs, "automation", "time")
        assertEquals(1, left.size)
        assertEquals("router", left.single().source)
        // 摘一个不在账上的, 原样返回
        assertEquals(1, LwJobs.without(left, "proactive", "proactive").size)
    }

    @Test
    fun encodeThenParseRoundTrips() {
        val jobs = listOf(
            LwJobs.Job("automation", "time", 1_760_000_000_000L, "remind"),
            LwJobs.Job("router", "tick", 1_760_000_060_000L, "router"),
            LwJobs.Job("proactive", "proactive", 1_760_000_120_000L, "task"),
        )
        val back = LwJobs.parse(LwJobs.encode(jobs))
        assertEquals(jobs.size, back.size)
        assertEquals(jobs.map { it.id }.sorted(), back.map { it.id }.sorted())
        assertEquals(
            jobs.first { it.source == "automation" }.thenKind,
            back.first { it.source == "automation" }.thenKind,
        )
    }

    @Test
    fun sourcesAreThreeAndNamed() {
        assertEquals(listOf("automation", "router", "proactive"), LwJobs.SOURCES)
    }
}
