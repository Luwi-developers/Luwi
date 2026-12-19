package io.github.yuloong07star.luwi.theme

import androidx.compose.ui.graphics.Color
import top.yukonga.miuix.kmp.theme.Colors
import top.yukonga.miuix.kmp.theme.darkColorScheme
import top.yukonga.miuix.kmp.theme.lightColorScheme

/**
 * Luwi 的配色: 冷白 + 墨蓝 + 一条钢蓝
 *
 * 2026-11-08 主人: "最好用可显示科技感的蓝白这类颜色" - 所以整页的底是冷白 (不是暖纸), 字是墨蓝
 * (不是纯黑), 强调色只有一条钢蓝, 而且只用来标"此刻生效"
 *
 * **刻意避开的三种蓝** (都是 AI 生成界面的指纹, 一眼就认得出来):
 * indigo / violet (#6366F1 / #8B5CF6) / Tailwind 默认蓝 (#3B82F6) / 任何紫蓝渐变
 *
 * 技术感来自"读数排得准" (等宽数字 + 1dp 描边 + 细分隔线), 不来自发光与毛玻璃
 *
 * 换主色只改这一个文件: 备选冷青 #0E7C9B / 深靛钢 #1D4E89
 */
object LuwiPalette {

    /**
     * 浅色: 冷白底 + 纯白面板
     *
     * **白卡与冷白底只差 3 个明度档, 分层靠 1dp 描边** - 不用阴影, 因为阴影一上就是"AI 卡片流"
     * 那副样子; 这也是本页与"科技感"之间唯一的形状语言
     */
    val light: Colors by lazy {
        lightColorScheme().copy(
            background = Color(0xFFF6F6F3),
            surface = Color(0xFFFFFFFF),
            surfaceContainer = Color(0xFFE9E9E6),
            surfaceContainerHigh = Color(0xFFDFDFDC),
            onBackground = Color(0xFF101010),
            onBackgroundVariant = Color(0xFF525252),
            onSurfaceVariantSummary = Color(0xFF525252),
            onSurfaceVariantActions = Color(0xFF555555),
            outline = Color(0xFFCECECA),
            dividerLine = Color(0xFFDADAD6),
            primary = Color(0xFFBB1822),
            onPrimary = Color(0xFFFFFFFF),
            primaryContainer = Color(0xFFE4E4E1),
            // 按钮 / 标签 / chip 那一族: 不覆盖的话它们用的是 Miuix 自带的暖灰 (深色下量到
            // "自检" 那颗按钮是棕灰), 一整页冷蓝里跳出两块暖色, 这就是默认值漏回来的样子
            secondaryContainer = Color(0xFFE9E9E6),
            onSecondaryContainer = Color(0xFF101010),
            tertiaryContainer = Color(0xFFE4E4E1),
            onTertiaryContainer = Color(0xFF101010),
            disabledPrimaryButton = Color(0xFFCECECA),
            disabledOnPrimaryButton = Color(0xFF606060),
            disabledOnSurface = Color(0xFF606060),
            sliderBackground = Color(0xFFCDCDCB),
            sliderKeyPoint = Color(0xFFBB1822),
        )
    }

    /**
     * 深色: 墨蓝黑底 + 抬亮一档的同一族钢蓝
     *
     * 深色下那条钢蓝要抬亮 (#5EA4F7) 才有 7.6:1 的对比, 直接用浅色那一支会糊在底上
     */
    val dark: Colors by lazy {
        darkColorScheme().copy(
            background = Color(0xFF080808),
            surface = Color(0xFF141414),
            surfaceContainer = Color(0xFF222222),
            surfaceContainerHigh = Color(0xFF2A2A2A),
            onBackground = Color(0xFFF6F6F4),
            onBackgroundVariant = Color(0xFFBEBEBE),
            onSurfaceVariantSummary = Color(0xFFBEBEBE),
            onSurfaceVariantActions = Color(0xFFC2C2C2),
            outline = Color(0xFF383838),
            dividerLine = Color(0xFF303030),
            primary = Color(0xFFFF797D),
            onPrimary = Color(0xFF101010),
            primaryContainer = Color(0xFF252525),
            secondaryContainer = Color(0xFF222222),
            onSecondaryContainer = Color(0xFFF6F6F4),
            tertiaryContainer = Color(0xFF252525),
            onTertiaryContainer = Color(0xFFF6F6F4),
            disabledPrimaryButton = Color(0xFF383838),
            disabledOnPrimaryButton = Color(0xFFA0A0A0),
            disabledOnSurface = Color(0xFFA0A0A0),
            sliderBackground = Color(0xFF414141),
            sliderKeyPoint = Color(0xFFFF797D),
        )
    }
}
