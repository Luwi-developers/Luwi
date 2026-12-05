package io.github.yuloong07star.luwi.bili

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 签名与排版都喂固定输入, 免得每次真机验证才发现算错
 *
 * 两条 golden 来自同一份算法在电脑上的参照实现 (它签出来的 query 被接口按 0 接下了),
 * 所以这两条钉住的是「参数排序 + 过滤 + mixin 重排 + md5」整条链
 */
class BiliWbiTest {
    private val img = "https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png"
    private val sub = "https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png"

    @Test
    fun mixinKeyIsTheFirst32AfterReordering() {
        assertEquals("ea1db124af3c7062474693fa704f4ff8", BiliWbi.mixinKey(img, sub))
    }

    @Test
    fun stemDropsHostAndSuffix() {
        assertEquals("7cd084941338484aae1ad9425b84077c", BiliWbi.stemOf(img))
        assertEquals("abc", BiliWbi.stemOf("abc"))
    }

    @Test
    fun signSortsParamsAndAppendsRid() {
        val key = BiliWbi.mixinKey(img, sub)
        assertEquals(
            "bvid=BV1w3kszwEP1&wts=1700000000&w_rid=d68de3571660d9a431d9404f2fd06d89",
            BiliWbi.sign(mapOf("bvid" to "BV1w3kszwEP1"), key, 1_700_000_000L),
        )
    }

    @Test
    fun signEncodesSpacesAsPercent20AndKeepsOrder() {
        val key = BiliWbi.mixinKey(img, sub)
        val query = BiliWbi.sign(
            mapOf("search_type" to "video", "keyword" to "仙剑 四", "page" to "1"),
            key,
            1_700_000_000L,
        )
        assertEquals(
            "keyword=%E4%BB%99%E5%89%91%20%E5%9B%9B&page=1&search_type=video&wts=1700000000" +
                "&w_rid=b265e7520782784a3053de9316c3cf88",
            query,
        )
        assertTrue(query.indexOf("keyword=") < query.indexOf("page="))
    }

    @Test
    fun signDropsTheFourCharactersTheApiIgnores() {
        val key = "0123456789abcdef0123456789abcdef"
        val query = BiliWbi.sign(mapOf("q" to "a!b'c(d)e*f"), key, 1_700_000_000L)
        assertTrue(query.startsWith("q=abcdef&wts=1700000000&w_rid="))
    }

    @Test
    fun rowsSayTheNumbersAPersonWouldSay() {
        assertEquals("999", BiliFormat.count(999))
        assertEquals("1.2万", BiliFormat.count(12_345))
        assertEquals("102.9万", BiliFormat.count(1_029_826))
        assertEquals("1.2亿", BiliFormat.count(123_456_789))
        assertEquals("04:29", BiliFormat.duration(269))
        assertEquals("1:02:03", BiliFormat.duration(3_723))
        assertEquals("-", BiliFormat.duration(0))
        assertEquals("3 天前", BiliFormat.whenText(1_700_000_000L - 3 * 86_400L, 1_700_000_000L))
        assertEquals("2 小时前", BiliFormat.whenText(1_700_000_000L - 2 * 3_600L, 1_700_000_000L))
        assertEquals("仙剑 四", BiliFormat.stripTags("<em class=\"keyword\">仙剑</em> 四"))
    }
}
