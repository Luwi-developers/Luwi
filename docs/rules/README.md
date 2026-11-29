# Luwi/docs/rules —— 项目规则

从 `Luwi\AGENTS.md`（原 873 行 / 97 KB）逐字迁出的正文。索引与硬约束留在 `Luwi\AGENTS.md` 与各子树 `AGENTS.md`, 这里放需要时才翻的细则。

| 主题 | 文件 | 管什么 |
| :-- | :-- | :-- |
| 发布账（冻结包 / 签名 / 发版闸） | `发布账.md` | 2.7.10 / 2.8.0 / 2.8.1 冻结包读数、签名链、发版闸 |
| 仓库形态与架构 | `仓库与架构.md` | fork/upstream、基座升级、酒馆拆分、两半架构 |
| 测试设备与真机测试 | `真机测试.md` | 真机 A/B、模拟器兜底、解锁/装机/读数/收尾 |
| 界面（门户 / 引导 / 设置 / 浮球 / 通知 / 终端 / 图标 / 媒体） | `界面.md` | 界面与交互的全部现行口径、判据与方案出处 |
| 特权通道与虚拟屏 | `特权与虚拟屏.md` | binder 链路、手写 Binder、多屏名册与对账、取帧 |
| dsh 工具 · 人格 · 记忆 · 情感 | `dsh工具与人格.md` | host-plugin 工具面、lw_memory、情感状态、离线审计 |
| 手机应用工坊（lw_forge） | `手机应用工坊.md` | app-projects、ForgePlan、工具链包、签名 |
| 主屏 / 语音 / 无障碍 | `语音与无障碍.md` | 语音两档与官方引擎、令牌头、无障碍取树、通知订阅 |
| 端侧 OCR | `端侧OCR.md` | QNN EP、batch、框过滤、recMs 口径 |
| 权限与审批 | `权限与审批.md` | 运行时权限、危险动作的闸、审批全放行 |
| 技能 / 自动指令 / 探索 / 判断层 | `技能与探索.md` | 技能与快捷指令、automations、探索只由判断层触发、sim.json |
| 随包插件与 LW 插件 | `插件.md` | imagegen 三段、mneme 补丁、LW 插件落点与签名 |
| 工作区与存储 / Linux 沙盒 | `存储与沙盒.md` | $DSH_HOME、工作区三档、FUSE、proot 沙盒 |
| 构建与验证（含推送 / 工位 / 后台 job） | `构建与推送.md` | compile vs assemble、装机、pack-host、推送与兜底、工位备件 |

**维护**: 正文只住在这里, `AGENTS.md` 只留一两句摘要 + 指针; 搬动/新增后跑
`node D:\apk\pipeline\tools\docs-map-check.mjs`（覆盖 / 预算 / 反链三项一起验）。
