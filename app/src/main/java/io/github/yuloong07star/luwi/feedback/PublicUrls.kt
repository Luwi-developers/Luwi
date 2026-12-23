package io.github.yuloong07star.luwi.feedback

/**
 * Luwi 2.8.3 #4: 公开地址的唯一真值表
 *
 * 只收可以公开写进 APK 与界面的地址 / 联系方式, 凭据 (GitHub token / SMTP 授权码) 从不进来.
 * 页面地址与接口地址分开: [FEEDBACK_PAGE] 给人打开, [FEEDBACK_ENDPOINT] 只给程序 POST.
 *
 * 2026-12-21 核对来源:
 * - 官网首页与导航: https://luwi.dpdns.org/ (homepage links report.html / download.html)
 * - 意见反馈页: https://luwi.dpdns.org/report.html (GET 200, 页面脚本 POST /feedback)
 * - 反馈接口: https://luwi.dpdns.org/feedback (GET 405 method not allowed)
 * - 当前仓库: GitHub API 确认 Luwi-developers/Luwi, 旧仓库 API 301 到这里
 * - 群二维码: 官方 assets/group-qq.webp 与 group-feishu.webp (ZXing 解出的目标见字段注释)
 * - 邮箱与群号: 当前仓库 README「交流与反馈」
 */
internal object PublicUrls {

    /** 官网源站, 用于 AccountWire 这一类需要拼路径的调用 */
    const val SITE_ORIGIN = "https://luwi.dpdns.org"

    /** 官网首页 (人类页面, 首页 hero 里也挂着两个群的二维码) */
    const val HOME = "https://luwi.dpdns.org/"

    /** 意见反馈页: 给人打开, 可输入正文与联系方式 (不是程序接口) */
    const val FEEDBACK_PAGE = "https://luwi.dpdns.org/report.html"

    /** 反馈接口: 只接受程序 POST JSON, 绝不当人类页面打开或展示 */
    const val FEEDBACK_ENDPOINT = "https://luwi.dpdns.org/feedback"

    /** 登录入口 (官网会把未登录的人送去账号页) */
    const val LOGIN = "https://luwi.dpdns.org/login"

    /** QQ 群二维码解出的进群目标 (官方 assets/group-qq.webp 与本包内图逐像素核对) */
    const val GROUP_QQ = "https://qm.qq.com/q/M76z8csaqG"

    /** 飞书群二维码解出的进群目标 (官方 assets/group-feishu.webp 的短链) */
    const val GROUP_FEISHU = "https://luwi.dpdns.org/g/feishu"

    /** 官网提供的 QQ 群二维码原图 */
    const val GROUP_QQ_QR = "https://luwi.dpdns.org/assets/group-qq.webp"

    /** 官网提供的飞书群二维码原图 (与首页同一版查询串) */
    const val GROUP_FEISHU_QR = "https://luwi.dpdns.org/assets/group-feishu.webp?v=20261104b"

    /** 公开的交流群群号 (README 交流与反馈) */
    const val QQ_GROUP = "1130917719"

    /** 私密反馈邮箱 (README 交流与反馈) */
    const val EMAIL = "3021605064@qq.com"

    /** 官方应用仓库 (不是历史个人账号下的旧仓库) */
    const val REPO_SLUG = "Luwi-developers/Luwi"

    /** 官方应用仓库主页 */
    const val REPOSITORY = "https://github.com/Luwi-developers/Luwi"

    /** 无法投递时打开的 issue 新建页 (公开 issue 回退) */
    const val ISSUE_NEW_PAGE = "https://github.com/Luwi-developers/Luwi/issues/new"

    /** 公开 issue 列表页 (官网 footer 的「问题反馈」) */
    const val ISSUES_PAGE = "https://github.com/Luwi-developers/Luwi/issues"

    /** 程序用仓库写权限开 issue 的 API (POST) */
    const val ISSUES_API = "https://api.github.com/repos/Luwi-developers/Luwi/issues"

    /** 更新日志与发布页 (人类页面) */
    const val RELEASES_PAGE = "https://github.com/Luwi-developers/Luwi/releases"

    /** 更新源 (程序 GET 最新 Release API, 不是人类页面) */
    const val UPDATE_SOURCE = "https://api.github.com/repos/Luwi-developers/Luwi/releases/latest"

    /** 唤醒词模型的官方 Release 下载基址 */
    const val WAKE_WORD_RELEASE = "https://github.com/Luwi-developers/Luwi/releases/download/models-kws-2024-01-01"

    /** 电脑端同步插件仓库 (终端未配对时的安装说明入口) */
    const val PC_INSTALL = "https://github.com/Luwi-developers/luwi-dsh-sync"

    /** 官网朗读临时令牌接口 */
    const val EDGE_TOKEN = "https://luwi.dpdns.org/api/edge-token"

    /** 官网开发工具链兜底基址 */
    const val DEVTOOLS_MIRROR = "https://luwi.dpdns.org/dl"
}
