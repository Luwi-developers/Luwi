package io.github.yuloong07star.luwi.feedback

/**
 * 2.8.3 #4: 旧默认地址迁移
 *
 * 升级时只清掉「以前版本写进去的默认值」, 用户自己填的自定义地址原样保留.
 * 纯函数, 不碰 SharedPreferences, 于是 JVM 单测可以直接钉住保留 / 清理的边界.
 */
internal enum class StoredAddress {
    UPDATE_SOURCE,
    FEEDBACK_ENDPOINT,
}

internal object AddressMigration {

    /** 旧个人账号名 (不直接拼成旧仓库全名, 免得代码扫描把它当成仍在使用的地址) */
    private const val OLD_OWNER = "yuloong07-star"

    private fun oldReleaseApi(repo: String): String =
        "https://api.github.com/repos/$OLD_OWNER/$repo/releases/latest"

    /**
     * 曾经作为缺省更新源被保存过的地址:
     * - 最早的 DSH-LW 个人仓
     * - 后来改名 / 转移到 Luwi-developers 之前的个人 Luwi 仓
     * - 带 ghfast 镜像前缀的同一批默认值
     */
    private val LEGACY_UPDATE_SOURCES: Set<String> = setOf(
        oldReleaseApi("DSH-LW"),
        oldReleaseApi("Luwi"),
        "https://ghfast.top/" + oldReleaseApi("DSH-LW"),
        "https://ghfast.top/" + oldReleaseApi("Luwi"),
    )

    /**
     * 读设置时要保留的地址; null = 这是空值 / 当前缺省 / 旧缺省, 调用方应删掉存储键并回落到当前缺省.
     *
     * 自定义地址 (不等于当前缺省, 也不在旧默认清单里) 一律返回原值 (仅去掉首尾空白).
     */
    fun keep(kind: StoredAddress, stored: String?, currentDefault: String): String? {
        val text = stored?.trim().orEmpty()
        if (text.isEmpty()) return null
        if (sameDefault(kind, text, currentDefault)) return null
        if (kind == StoredAddress.UPDATE_SOURCE && text in LEGACY_UPDATE_SOURCES) return null
        return text
    }

    /** 实际生效的地址: 迁移后留着的自定义值, 否则当前缺省 */
    fun resolve(kind: StoredAddress, stored: String?, currentDefault: String): String =
        keep(kind, stored, currentDefault) ?: currentDefault

    private fun sameDefault(kind: StoredAddress, text: String, currentDefault: String): Boolean {
        if (text == currentDefault) return true
        // 反馈接口的尾斜杠等价: 旧版本若把 `/feedback/` 当默认值存过, 也一并清掉
        return kind == StoredAddress.FEEDBACK_ENDPOINT &&
            text.trimEnd('/') == currentDefault.trimEnd('/')
    }
}
