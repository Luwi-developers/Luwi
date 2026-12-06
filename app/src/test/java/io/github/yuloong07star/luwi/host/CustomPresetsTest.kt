package io.github.yuloong07star.luwi.host

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 把三份预设声明落进 profile 的那几段算术 ([CustomPresets])
 *
 * 为什么值得单测: 这一步在设备上**只跑一次** (首启), 跑错了的现象是"新机里没有自定义模式 / 语音
 * 开不了新会话" —— 而那时已经很难看出是哪一段拼错了。抽出来的三段 (取 `- insert:` 段、按行 id 去重、
 * 那份 profile package.json 怎么合) 都是纯的, 在这里逐条钉住
 */
class CustomPresetsTest {

    /** 那张行 id 表: Luwi / 场 / 酒馆 (2.8.2 T4 把主动对话与探索并成 `agent` 一份; 老机器的两行转进 [CustomPresets.LEGACY_ROWS]) */
    @Test
    fun `随包发的模式预设是场与酒馆`() {
        assertEquals(
            listOf(
                "preset-luwi" to "luwi",
                "preset-agent" to "agent",
                "preset-tavern" to "tavern",
            ),
            CustomPresets.PRESET_ROWS,
        )
    }

    /** 新会话的默认档: 2026-11-08 起是 luwi (人设 = 二代仿真 + 手机操作), 不再是 custom */
    @Test
    fun `默认档是 luwi`() {
        assertEquals("luwi", CustomPresets.DEFAULT_PRESET)
        assertEquals("custom", CustomPresets.OLD_DEFAULT_PRESET)
    }

    /** 老机器那份注册表: 只改 `selectedDefault` 那一行, 缩进留着, 别的字一个不动 */
    @Test
    fun `retuneDefault 只把旧默认档改过去`() {
        val text = """
            - id: agent-preset-registry
              config:
                default: standard
                selectedDefault: custom
            - id: session-log-deepseek
              config:
                enabled: false
        """.trimIndent()
        val next = CustomPresets.retuneDefault(text)
        assertTrue(next.contains("selectedDefault: luwi"))
        assertFalse(next.contains("selectedDefault: custom"))
        // 缩进与别的条目原样
        assertTrue(next.contains("    default: standard"))
        assertTrue(next.contains("- id: session-log-deepseek"))
        // 幂等: 再跑一次一个字都不变
        assertEquals(next, CustomPresets.retuneDefault(next))
    }

    /** 主人自己选过别的档 / 这一行根本不在 / 出现多行: 都原样返回, 绝不猜 */
    @Test
    fun `retuneDefault 不碰不是旧默认档的 patch`() {
        val explore = "  selectedDefault: explore\n"
        assertEquals(explore, CustomPresets.retuneDefault(explore))
        val none = "- id: agent-preset-registry\n  config:\n    default: standard\n"
        assertEquals(none, CustomPresets.retuneDefault(none))
        val twice = "  selectedDefault: custom\n  selectedDefault: custom\n"
        assertEquals(twice, CustomPresets.retuneDefault(twice))
    }

    /** profile 要挂的两个包: 自定义模式进 bundle, 酒馆只做依赖 (它没有 bundle patch) */
    @Test
    fun `profile 里挂两个包且只有自定义模式是 bundle`() {
        val entries = CustomPresets.PROFILE_PACKAGES
        assertEquals(listOf("dsh-custom-mode", "luwi-tavern"), entries.map { it.name })
        assertEquals(listOf(true, false), entries.map { it.bundle })
    }

    /** 下线的几条: 判据是那张名单本身, 别把 id 拼错 (拼错了就删不掉老机器里的那几段声明);
     *  2.8.2 T4 并页之后又多了探索与主动对话那两条, 酒馆那条仍按开关决定, 所以只看前四条 */
    @Test
    fun `下线那几条就是手机模式 视频模式 探索 主动对话`() {
        assertEquals(
            listOf("preset-mobile-use", "preset-video", "preset-explore", "preset-proactive"),
            CustomPresets.LEGACY_ROWS.take(4),
        )
    }

    /** 删一条顶层条目: 那一整段 (含它缩进的插件行) 都没了, 别的条目与文件头注释原样留着 */
    @Test
    fun `删掉下线那一条时别的条目一个字不动`() {
        val text = """
            # 文件头那两行注释
            # 也不属于任何条目
            - insert:
                - id: preset-mobile-use
                  name: '@deepseek-ai/dsh-agent-preset'
                  config:
                    id: mobile-use
            - insert:
                - id: preset-video
                  name: '@deepseek-ai/dsh-agent-preset'
                  config:
                    id: video
            - id: agent-preset-registry
              config:
                selectedDefault: custom
        """.trimIndent()
        val once = CustomPresets.withoutRow(text, "preset-mobile-use")
        assertFalse(once.contains("preset-mobile-use"))
        assertFalse(once.contains("mobile-use"))
        // 另一条预设与注册表那一条都还在, 文件头注释也还在
        assertTrue(once.contains("preset-video"))
        assertTrue(once.contains("agent-preset-registry"))
        assertTrue(once.startsWith("# 文件头那两行注释"))
        // 幂等: 再删一次一个字都不变 (ensurePatch 每次 spawn 都会调)
        assertEquals(once, CustomPresets.withoutRow(once, "preset-mobile-use"))
        // 两条都删完之后只剩注册表那一条, 而且结尾只有一个换行
        val twice = CustomPresets.withoutRow(once, "preset-video")
        assertFalse(twice.contains("preset-video"))
        assertTrue(twice.trimEnd().endsWith("selectedDefault: custom"))
        assertEquals(twice.trimEnd() + "\n", twice)
    }

    /** 一份像以前那两份模式预设声明那样的文件: 注释 + insert 段 + 后面两条顶层行 */
    private val mobileUse = """
        # 2026-10-04 本机加入：手机模式预设（preset-mobile-use）。
        # 注释还有好几行
        - insert:
            - id: preset-mobile-use
              name: '@deepseek-ai/dsh-agent-preset'
              config:
                id: mobile-use
        - id: agent-preset-registry
          name: "@deepseek-ai/dsh-agent-preset-registry"
          config:
            default: standard
            selectedDefault: mobile-use
        - id: session-log-deepseek
          config:
            enabled: false
    """.trimIndent()

    @Test
    fun `只取开头那段 insert`() {
        val block = CustomPresets.insertBlock(mobileUse)
        assertNotNull(block)
        assertTrue(block!!.startsWith("- insert:"))
        assertTrue(block.contains("id: preset-mobile-use"))
        // 后面那两条顶层行不许跟进来: 它们会改主人的默认预设与会话日志
        assertFalse(block.contains("agent-preset-registry"))
        assertFalse(block.contains("session-log-deepseek"))
    }

    @Test
    fun `没有 insert 段时给出 null`() {
        assertNull(CustomPresets.insertBlock("- id: ui-settings-general\n"))
    }

    /** 行 id 的判据把 `- insert:` 段里那几个子行也算进去 —— 于是重复跑不会追加第二遍 */
    @Test
    fun `按行 id 认已经有的声明`() {
        assertTrue(CustomPresets.hasRow(mobileUse, "preset-mobile-use"))
        assertTrue(CustomPresets.hasRow(mobileUse, "agent-preset-registry"))
        assertFalse(CustomPresets.hasRow(mobileUse, "preset-video"))
    }

    /** dsh 的空模板是 `[]`: 追加前要把它换掉, 不然 `- insert:` 接在空数组后面不是合法 YAML */
    @Test
    fun `空数组模板被换掉且注释留着`() {
        val patched = CustomPresets.appendBlock(CustomPresets.patchTemplate(), "- insert:\n  - id: x\n")
        assertFalse(patched.contains("[]"))
        assertTrue(patched.contains("Your patch layer for this dsh profile"))
        assertTrue(patched.trimEnd().endsWith("- id: x"))
    }

    /** 已经有内容时是追加, 两段之间留一个空行 */
    @Test
    fun `已有内容时追加在后面`() {
        val patched = CustomPresets.appendBlock(
            "- id: ui-settings-general\n  config:\n    welcomeNoticeVersion: 2026-09-28.1\n",
            "- insert:\n  - id: y\n",
        )
        assertTrue(patched.contains("welcomeNoticeVersion"))
        assertTrue(patched.indexOf("welcomeNoticeVersion") < patched.indexOf("- id: y"))
        assertTrue(patched.contains("\n\n- insert:"))
    }

    /** profile 还不存在: 起一份 dsh 的 web 模板, 再加上我们的包 */
    @Test
    fun `缺 profile 时按 web 模板起一份`() {
        val text = CustomPresets.withProfileManifest(null)
        assertTrue(text.contains("\"name\": \"dsh-profile-web\""))
        assertTrue(text.contains("\"private\": true"))
        assertTrue(text.contains("\"@deepseek-ai/dsh-base\""))
        assertTrue(text.contains("\"@deepseek-ai/dsh-web-app\""))
        assertTrue(text.contains("\"dsh-custom-mode\""))
        assertTrue(text.contains("link:../../../plugins/dsh-custom-mode"))
        // 酒馆那条只是依赖, 不进 bundles
        assertTrue(text.contains("\"luwi-tavern\""))
        assertTrue(text.contains("link:../../../host/node_modules/luwi-tavern"))
        val bundles = text.substringAfter("\"bundles\": [").substringBefore("]")
        assertFalse(bundles.contains("luwi-tavern"))
    }

    /** 已经有 profile 时: 别的键一个不动, 只加那两处 */
    @Test
    fun `已有 profile 只加我们那两处`() {
        val existing = """
            {
              "name": "dsh-profile-web",
              "private": true,
              "dependencies": {
                "@deepseek-ai/dsh-web-app": "0.2.0-rc.2"
              },
              "dsh": {
                "profile": {
                  "bundles": [
                    "@deepseek-ai/dsh-base",
                    "@deepseek-ai/dsh-web-app"
                  ],
                  "patchReload": "live"
                }
              },
              "someoneElsesKey": 7
            }
        """.trimIndent()
        val text = CustomPresets.withProfileManifest(existing)
        assertTrue(text.contains("\"@deepseek-ai/dsh-web-app\": \"0.2.0-rc.2\""))
        assertTrue(text.contains("\"someoneElsesKey\": 7"))
        assertTrue(text.contains("\"patchReload\": \"live\""))
        assertTrue(text.contains("link:../../../plugins/dsh-custom-mode"))
        // 两个出厂 bundle 一个都不能丢, 我们的那个排在最后
        val bundles = text.substringAfter("\"bundles\": [").substringBefore("]")
        assertEquals(
            listOf("\"@deepseek-ai/dsh-base\"", "\"@deepseek-ai/dsh-web-app\"", "\"dsh-custom-mode\""),
            bundles.split(",").map { it.trim().trimEnd() },
        )
    }

    /** 有版本标记才认, 没有就是 null (老声明一条都不许因此被动) */
    @Test
    fun `presetMarkerOf 只认标记行`() {
        val marked = "- insert:\n    - id: preset-luwi\n      # lw-preset: luwi-2026-11-10-live-persona\n      name: x\n"
        assertEquals("luwi-2026-11-10-live-persona", CustomPresets.presetMarkerOf(marked))
        assertNull(CustomPresets.presetMarkerOf("- insert:\n    - id: preset-luwi\n      name: x\n"))
        assertNull(CustomPresets.presetMarkerOf(null))
    }

    /** 老安装升级: 老条目没有标记 -> 认成落后, 整条换成 staged 那份 */
    @Test
    fun `needsRefresh 认落后也认一致`() {
        val staged = "- insert:\n    - id: preset-luwi\n      # lw-preset: v2\n      name: x\n"
        val old = "- insert:\n    - id: preset-luwi\n      name: x\n"
        val current = "- insert:\n    - id: preset-luwi\n      # lw-preset: v2\n      name: x\n"
        assertTrue(CustomPresets.needsRefresh(old, staged))
        assertFalse(CustomPresets.needsRefresh(current, staged))
        // staged 没标记: 不碰 (老声明还没进标记机制)
        assertFalse(CustomPresets.needsRefresh(old, old))
    }

    /** 换那一刀: 旧的整条没了, 新的整条在, 别的条目原样 */
    @Test
    fun `refreshRow 整条换掉`() {
        val patch = """
            - insert:
                - id: preset-luwi
                  # lw-preset: v1
                  name: old
            - insert:
                - id: preset-proactive
                  name: keep
        """.trimIndent() + "\n"
        val staged = "- insert:\n    - id: preset-luwi\n      # lw-preset: v2\n      name: new\n"
        val next = CustomPresets.refreshRow(patch, "preset-luwi", staged)
        assertFalse(next.contains("name: old"))
        assertTrue(next.contains("# lw-preset: v2"))
        assertTrue(next.contains("name: new"))
        assertTrue(next.contains("- id: preset-proactive"))
        // 幂等: 现在这条已经是 v2, 不该再换
        assertFalse(CustomPresets.needsRefresh(CustomPresets.rowEntry(next, "preset-luwi"), staged))
    }
}
