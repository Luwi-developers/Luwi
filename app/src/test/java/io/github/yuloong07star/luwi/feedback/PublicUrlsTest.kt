package io.github.yuloong07star.luwi.feedback

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 2.8.3 #4: 公开地址唯一真值表 + 旧默认清理 / 自定义保留 */
class PublicUrlsTest {

    @Test
    fun `页面与程序接口分开`() {
        assertEquals("https://luwi.dpdns.org/", PublicUrls.HOME)
        assertEquals("https://luwi.dpdns.org/report.html", PublicUrls.FEEDBACK_PAGE)
        assertEquals("https://luwi.dpdns.org/feedback", PublicUrls.FEEDBACK_ENDPOINT)
        assertNotEquals(PublicUrls.FEEDBACK_PAGE, PublicUrls.FEEDBACK_ENDPOINT)
        assertTrue(PublicUrls.FEEDBACK_PAGE.endsWith(".html"))
        assertTrue(!PublicUrls.FEEDBACK_ENDPOINT.endsWith(".html"))
    }

    @Test
    fun `反馈与仓库地址同源且是现仓库`() {
        assertEquals("Luwi-developers/Luwi", PublicUrls.REPO_SLUG)
        assertEquals("https://github.com/Luwi-developers/Luwi", PublicUrls.REPOSITORY)
        assertEquals("https://github.com/Luwi-developers/Luwi/issues/new", PublicUrls.ISSUE_NEW_PAGE)
        assertEquals("https://api.github.com/repos/Luwi-developers/Luwi/issues", PublicUrls.ISSUES_API)
        assertEquals("https://github.com/Luwi-developers/Luwi/releases", PublicUrls.RELEASES_PAGE)
        assertEquals("https://api.github.com/repos/Luwi-developers/Luwi/releases/latest", PublicUrls.UPDATE_SOURCE)
        assertEquals(PublicUrls.UPDATE_SOURCE, io.github.yuloong07star.luwi.update.AboutSettings.DEFAULT_SOURCE)
        assertEquals(PublicUrls.FEEDBACK_ENDPOINT, FeedbackSubmit.DEFAULT_ENDPOINT)
    }

    @Test
    fun `私密邮箱群号与二维码目标`() {
        assertEquals("3021605064@qq.com", PublicUrls.EMAIL)
        assertEquals("1130917719", PublicUrls.QQ_GROUP)
        assertEquals("https://qm.qq.com/q/M76z8csaqG", PublicUrls.GROUP_QQ)
        assertEquals("https://luwi.dpdns.org/g/feishu", PublicUrls.GROUP_FEISHU)
        assertTrue(PublicUrls.GROUP_QQ_QR.endsWith("/assets/group-qq.webp"))
        assertTrue(PublicUrls.GROUP_FEISHU_QR.contains("/assets/group-feishu.webp"))
    }

    @Test
    fun `旧默认更新源升级时清掉`() {
        val owner = "yuloong07-star"
        val old = "https://api.github.com/repos/$owner/Luwi/releases/latest"
        assertNull(AddressMigration.keep(StoredAddress.UPDATE_SOURCE, old, PublicUrls.UPDATE_SOURCE))
        assertEquals(PublicUrls.UPDATE_SOURCE, AddressMigration.resolve(StoredAddress.UPDATE_SOURCE, old, PublicUrls.UPDATE_SOURCE))
        val oldest = "https://api.github.com/repos/$owner/DSH-LW/releases/latest"
        assertNull(AddressMigration.keep(StoredAddress.UPDATE_SOURCE, oldest, PublicUrls.UPDATE_SOURCE))
        val mirrored = "https://ghfast.top/https://api.github.com/repos/$owner/Luwi/releases/latest"
        assertNull(AddressMigration.keep(StoredAddress.UPDATE_SOURCE, mirrored, PublicUrls.UPDATE_SOURCE))
    }

    @Test
    fun `自定义更新源升级后仍保留`() {
        val custom = "https://mirror.example.com/luwi/releases/latest"
        assertEquals(custom, AddressMigration.keep(StoredAddress.UPDATE_SOURCE, "  $custom  ", PublicUrls.UPDATE_SOURCE))
        assertEquals(custom, AddressMigration.resolve(StoredAddress.UPDATE_SOURCE, custom, PublicUrls.UPDATE_SOURCE))
    }

    @Test
    fun `旧反馈默认值清掉自定义后端保留`() {
        assertNull(AddressMigration.keep(StoredAddress.FEEDBACK_ENDPOINT, PublicUrls.FEEDBACK_ENDPOINT, PublicUrls.FEEDBACK_ENDPOINT))
        assertNull(AddressMigration.keep(StoredAddress.FEEDBACK_ENDPOINT, PublicUrls.FEEDBACK_ENDPOINT + "/", PublicUrls.FEEDBACK_ENDPOINT))
        val custom = "https://self-hosted.example.com/feedback"
        assertEquals(custom, AddressMigration.keep(StoredAddress.FEEDBACK_ENDPOINT, custom, PublicUrls.FEEDBACK_ENDPOINT))
    }

    @Test
    fun `空值回落当前缺省`() {
        assertEquals(PublicUrls.UPDATE_SOURCE, AddressMigration.resolve(StoredAddress.UPDATE_SOURCE, null, PublicUrls.UPDATE_SOURCE))
        assertEquals(PublicUrls.UPDATE_SOURCE, AddressMigration.resolve(StoredAddress.UPDATE_SOURCE, "  ", PublicUrls.UPDATE_SOURCE))
        assertEquals(PublicUrls.FEEDBACK_ENDPOINT, AddressMigration.resolve(StoredAddress.FEEDBACK_ENDPOINT, "", PublicUrls.FEEDBACK_ENDPOINT))
    }
}
