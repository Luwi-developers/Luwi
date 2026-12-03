# Luwi（索引）

把 dsh 搬到安卓: Miuix 界面 + 自建虚拟屏, 屏幕与输入做成 dsh 原生工具。

**本文件只留「落点索引 + 别做的事 + 代码风格 + 三条最贵的施工习惯」** ——
正文在 `Luwi\docs\rules\`（按需读）, 各子树的硬约束在同目录 `AGENTS.md`（改那里的文件就自动加载）。
旧的长版本（873 行 / 97 KB）在 `D:\apk\archive\docs\agents-legacy-20261129\luwi-AGENTS.md`。

## 先读（按落点走）

| 你要改 | 先读 | 正文 |
| :-- | :-- | :-- |
| `app\` 里的界面 / 交互 | `app\AGENTS.md` | `docs\rules\界面.md` |
| `presets\`（人设 / 门户前端 / ui-fix） | `presets\AGENTS.md` | `docs\rules\界面.md` · `docs\rules\dsh工具与人格.md` |
| `host-plugin\`（工具面 / 桥 / 主动场） | `host-plugin\AGENTS.md` | `docs\rules\dsh工具与人格.md` |
| `tools\`（判据 / 构建 / 推送） | `tools\AGENTS.md` | `docs\rules\构建与推送.md` |
| 装机 / 真机读数 | —— | `docs\rules\真机测试.md` · skill `luwi-workspace-ops` |
| 发版 / 冻结包 | —— | `docs\rules\发布账.md` · skill `luwi-release` |

## 指针表

| 主题 | 文件 |
| :-- | :-- |
| 发布账（2.7.10 / 2.8.0 / 2.8.1 冻结包、签名链、发版闸） | `docs\rules\发布账.md` |
| 仓库形态 / 架构 / 基座升级 / 酒馆拆分 | `docs\rules\仓库与架构.md` |
| 测试设备 / 真机测试（解锁、装机、读数、收尾） | `docs\rules\真机测试.md` |
| 界面（门户 / 引导 / 设置 / 浮球 / 通知 / 终端 / 图标 / 媒体） | `docs\rules\界面.md` |
| 特权通道 / 虚拟屏（binder、多屏名册、取帧） | `docs\rules\特权与虚拟屏.md` |
| dsh 工具 / 人格 / 记忆 / 情感 | `docs\rules\dsh工具与人格.md` |
| 手机应用工坊（`lw_forge`） | `docs\rules\手机应用工坊.md` |
| 主屏 / 语音 / 无障碍 | `docs\rules\语音与无障碍.md` |
| 端侧 OCR | `docs\rules\端侧OCR.md` |
| 权限与审批 | `docs\rules\权限与审批.md` |
| 技能 / 自动指令 / 探索 / 判断层 | `docs\rules\技能与探索.md` |
| 随包插件 / LW 插件 | `docs\rules\插件.md` |
| 工作区与存储 / Linux 沙盒 | `docs\rules\存储与沙盒.md` |
| 构建 / `pack-host` / 推送 / 工位 | `docs\rules\构建与推送.md` |
| 签名与钥匙（规矩 / 备份分档 / 事故处置） | `docs\rules\签名与钥匙.md` |

## 别做的事

- 不用 Miuix 重写会话界面; 不把 `SurfaceView` 塞进 WebView; 不给 Card 里设置项再套 `padding(16.dp)`
- **不跑 `scrcpy-server`, 不抄 MAA-Meow 代码** (AGPL); 反射包装取 `Genymobile/scrcpy` 并留 NOTICE
- 不为"让模型操作屏幕"写 MCP server, 先写 dsh 原生工具
- **新加的"会动设备"工具必须同时补进主动场三张表** (`host-plugin` 的 `PROACTIVE_ACT_TABLE` /
  `PROACTIVE_COMMAND_DENIED`, 屏幕类补 `PROACTIVE_SCREEN_DENIED`), 漏一个就是一条绕过去的路
  (方案 `docs/Luwi-主动场硬闸与解闸开关-方案-2026-11-10.md`, 判据 `tools/check-proactive.mjs`); 只有 read 面三档全放,
  故 `lw_sticker` 写 `['lw_sticker', new Set(['list', 'say'])]`, `lw_persona` 读三档全放、`write` / `reset` 归写动

## 代码风格

- 中英都行, 中英文 / 数字间留空格, **不用全角标点** (用 `, . ( ) /`), **注释里不用句号**
- UI 字符串同时进 `values/strings.xml` 与 `values-zh/strings.xml` (**设置页也例外不了**), 键与顺序一致;
  设置页键以 `settings_` 开头
- `strings.xml` 带参字符串里 `%` 必须 `%%`, 裸 `%` 抛 `UnknownFormatConversionException`
  (判据 `tools/check-bare-percent.py`)
- 小步改, 不整文件重写; 先 `import` 再用短名

## 三条最贵的施工习惯（其余见各自 rules）

1. **改 Kotlin 先 `:app:compileDebugKotlin`**; 它不跑 manifest merger, 改依赖或 sdk 版本要 `assembleDebug`;
   **出包前先删旧 APK**（打包任务会在旧包上原地改写留空洞）; **装机只走 `tools/lw-install.ps1`**
   → `docs\rules\构建与推送.md`
2. **真机优先, 每项都要读数**: 模拟器只兜底, 且要标「模拟器, 待真机复验」; 不许只写「真机未验」交差
   → `docs\rules\真机测试.md`
3. **发版只认 `archive\releases\` 副本**, `versionCode` / `versionName` 由人定; 未上真机的项不进公告
   → `docs\rules\发布账.md`

**维护**: 这里的每一行都该是一跳指针。搬动/新增 rules 文档后跑
`node D:\apk\pipeline\tools\docs-map-check.mjs`（覆盖 / 预算 / 反链一起验）。
