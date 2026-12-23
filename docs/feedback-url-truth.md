# Luwi 2.8.3 #4: 公开地址真值表与失败回退

> 核对日期: 2026-12-21. 应用内唯一副本: `PublicUrls.kt`; 全量静态判据: `tools/check-feedback.mjs`.

## 一、公开地址与用途

| 用途 | 真值 | 性质 | 核对依据 |
| :-- | :-- | :-- | :-- |
| 官网首页 | `https://luwi.dpdns.org/` | 人类页面 | HTTP 200, 首页导航链到 `report.html` / `download.html` |
| 意见反馈页 | `https://luwi.dpdns.org/report.html` | 人类页面 | HTTP 200, 标题「反馈 · Luwi」, 页面脚本 `fetch('/feedback', { method: 'POST' })` |
| 反馈接口 | `https://luwi.dpdns.org/feedback` | 程序 POST, JSON | GET 返回 `405 {"error":"method not allowed"}`; 不当人类页面展示或打开 |
| 公开 issue 新建页 | `https://github.com/Luwi-developers/Luwi/issues/new` | 人类页面 | 当前官方仓库为 `Luwi-developers/Luwi` |
| 公开 issue 列表页 | `https://github.com/Luwi-developers/Luwi/issues` | 人类页面 | 官网首页页脚「问题反馈」 |
| issue 写入 API | `https://api.github.com/repos/Luwi-developers/Luwi/issues` | 程序 POST | `FeedbackIssue` 使用本机凭据时调用 |
| 私密邮件 | `3021605064@qq.com` | `mailto:` | 当前仓库 README「交流与反馈」 |
| QQ 群号 | `1130917719` | 公开联系信息 | 当前仓库 README「交流与反馈」 |
| QQ 群入口 | `https://qm.qq.com/q/M76z8csaqG` | 人类页面 / 群入口 | 官网 `assets/group-qq.webp` 与包内二维码均解出此目标 |
| 飞书群入口 | `https://luwi.dpdns.org/g/feishu` | 人类页面 / 群入口 | 官网 `assets/group-feishu.webp` 二维码解出的目标 |
| QQ 群二维码原图 | `https://luwi.dpdns.org/assets/group-qq.webp` | 图片资源 | HTTP 200, `image/webp` |
| 飞书群二维码原图 | `https://luwi.dpdns.org/assets/group-feishu.webp?v=20261104b` | 图片资源 | 与官网首页当前二维码地址一致 |
| 更新源 | `https://api.github.com/repos/Luwi-developers/Luwi/releases/latest` | 程序 GET, JSON | GitHub API 200, `tag_name=v2.8.2` |
| 发布页 | `https://github.com/Luwi-developers/Luwi/releases` | 人类页面 | 官网「版本日志 / 更多版本下载」 |
| 唤醒词模型 Release | `https://github.com/Luwi-developers/Luwi/releases/download/models-kws-2024-01-01` | 程序下载 | 与宿主插件同一份 Release 基址 |
| 电脑端同步插件 | `https://github.com/Luwi-developers/luwi-dsh-sync` | 人类页面 | 官方组织仓库 |
| 登录入口 | `https://luwi.dpdns.org/login` | 人类页面 | 设置页账号入口 |
| 朗读临时令牌 | `https://luwi.dpdns.org/api/edge-token` | 程序 GET | Edge 远端兜底 |
| 开发工具链官网兜底 | `https://luwi.dpdns.org/dl` | 程序下载 | DevTools 兜底基址 |

补充:

- 旧仓库 `yuloong07-star/Luwi` 的 GitHub API 现在返回 301 到仓库 id `1403446723`, 即 `Luwi-developers/Luwi`; 所有入口已直接写现仓库, 不再依赖跳转.
- 包内 `feedback_qr_qq.png` / `feedback_qr_feishu.png` 已用官网两张当前 webp 原图转换更新, 与官网二维码同一目标; 飞书二维码此前包内旧图直指 `applink.feishu.cn`, 现在统一为官网短链目标.
- 二维码解码核对使用 ZXing core 3.5.3: QQ 图需按灰度阈值与最大滤波连接艺术码点后解码, 两张官方原图与更新后的包内 PNG 解出的目标一致.
- `join.html` 是官方团队招募申请页, 不是用户交流群入口, 不用于反馈或进群.

## 二、失败现场与回退

| 场景 | 失败阶段 | 自检报告内容 | 兜底动作 |
| :-- | :-- | :-- | :-- |
| 宿主没起来 (`HostStatus.Failed`) | `host_start` | 应用版本 / 设备 / 失败阶段 / 脱敏原因 / WebView / 宿主状态 + 原八项 | 重试、复制完整诊断 (剪贴板不可用时提示进自检长按复制)、打开自检与上报、意见反馈 (弹应用内反馈弹窗)、QQ 群入口 |
| 页面 12 s 未渲染 root | `page_stuck` | 同上, WebView 附 polyfill 缺失项; 原因含页面加载错误与未渲染 root | 重新加载界面、复制完整诊断、打开自检与上报、意见反馈 (弹应用内反馈弹窗)、QQ 群入口 |
| renderer 连续退出, 自动重建额度用尽 | `page_renderer_gave_up` | 同上; 原因含 `crashed` 标记 | 同上 |
| 上报接口断网 / 非 2xx / 抛错 | - | 完整报告进剪贴板; 剪贴板不可用时报告区可长按选字, 提示手动全选复制与重试 | 弹应用内 `FeedbackDialog` 并预填报告 (超过 500 字按表单上限截断，完整报告留在剪贴板); 不再跳浏览器; 不显示「已上报」 |
| 普通反馈 POST 失败 / 带附件 / 无后端 | - | 提交时快照正文 / 方式 / 联系方式 / 附件并生成同一份草稿, 在途锁住表单; 失败时 runCatching 复制这份快照, 剪贴板异常不崩溃并提示保留正文按地址提交 | 公开 / 私密统一走原反馈窗口上的作者 QQ 邮箱 `3021605064@qq.com` `mailto:`; 不再打开 `issues/new` / `report.html`; 去向也按同一份提交快照选, 窗内显示可用地址 |
| 本机 issue / 邮件投递失败 | - | 完整草稿与服务器原话 | 统一作者 QQ 邮箱 `mailto:` |

启动失败页与开屏停摆面板都是原生 Compose (`HostBootPanel` + `DoctorDialog`), 不依赖门户或已启动的宿主; `Doctor.collect` 只读本机状态, WebView 版本通过系统 WebView provider 读取. `bootLogExpanded` / `bootReportOpen`、`lastPageIncident`、`lastHostIncident` 与 `pageIncidentLive` 提升在 `HostScreen`, `DoctorDialog` 只有一个稳定调用点: 页面阶段回到 `DOWN` / `UP`、`HostBootPanel` 卸载, 或宿主 `Failed -> Starting -> Failed` 重试过渡时, 报告框继续挂载并保留结果状态, 失败四行不会退化成普通自检; 宿主恢复为健康 Running 且没有页面失败时才清 `bootReportOpen` 与旧宿主现场. 自检内容区整框可滚且限高, 上报结果 / 反馈弹窗提示 / 剪贴板失败提示排在最上面, 报告区限高 220dp. 上报接口失败与「意见反馈」入口都改为弹应用内 `FeedbackDialog` (预填报告，不跳浏览器); 未触发反馈窗口时兜底文案直接给出原反馈窗口上的作者 QQ 邮箱 `3021605064@qq.com`, 启动失败面板没有回调时也打开同一 `mailto:`; 反馈提交失败 / 带附件 / 无后端的可用地址同样统一走该邮箱. 普通反馈剪贴板异常时底部同样只留关闭, 防止重复提交. 群号复制失败单独提示可手动记下群号, 不复用需要长按报告的指引.

脱敏 (`FailureDiagnostics.sanitizeReason`) 覆盖: URL userinfo、查询串里的 token / key / secret / password / code / state / ls、Bearer 凭据、`sk-*` / `github_pat_*` / `ghp_*` 等令牌、本机绝对路径; 折叠空白并限制 240 字符. 宿主 `Running` URL 的 token 先经 `HostStatus.toString()` 打码.

## 三、升级迁移

旧默认地址只在 `AddressMigration.kt` 的旧默认清单里出现, 不参与任何新请求:

- 更新源: 旧 `yuloong07-star/DSH-LW` 与 `yuloong07-star/Luwi` 的 `releases/latest`, 以及带 `https://ghfast.top/` 前缀的同样两条.
- 反馈接口: 当前默认值 (含尾斜杠等价写法) 不落盘; 当前默认本身就是 `https://luwi.dpdns.org/feedback`.
- 读 `AboutSettings.source` / `FeedbackSubmit.endpoint` 时自动迁移: 命中旧默认或当前默认就删掉偏好键并回落当前默认; 其它自定义 URL 去掉首尾空白后保留.
