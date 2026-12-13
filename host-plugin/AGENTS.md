# Luwi\host-plugin（工具面 / 桥 / 主动场）

改 `host-plugin\` 下任何文件时自动加载。全文在 `..\docs\rules\dsh工具与人格.md`;
界面那侧的口径在 `..\app\AGENTS.md`。

## 工具面

- 工具**全在 `index.mjs`**, 现 73 个（`lw_probe` / `lw_screen*` / `lw_tap` / `lw_ocr` / `lw_wait_text` /
  `lw_launch` / `lw_persona` …）; **一个工具一次桥调用**（人格卡这类纯宿主读写不走桥）
- **每个能力先过权限闸**（`PermissionGate` + `PermissionCatalog`）: 缺什么说什么, **不假装成功**, 写入写完读回
- **答案由应用侧写**: 桥回来的 `result.text` 才是给人那句, 宿主别自己编
- **只有 app uid 做不到的才走特权**（卸载 / 清数据 / 停应用 / 装包 / 停用 / 飞行 / 移动数据 / 蓝牙 / 熄屏）,
  白名单 `LwSystemCommandTable.kt`
- `displayId` 可省 = "手里那块"（预览选中 → 最新建 → 无虚拟屏才 0）; 事件订阅不补

## 主动场三道闸（漏一个就是一条绕过去的路）

- 新加"会动设备"的工具**必须同时补进三张表**: `PROACTIVE_ACT_TABLE` / `PROACTIVE_COMMAND_DENIED`,
  屏幕类再补 `PROACTIVE_SCREEN_DENIED`
- 只有 read 面三档全放: `lw_sticker` 写 `['lw_sticker', new Set(['list', 'say'])]`; `lw_persona` 读三档全放,
  `write` / `reset` 归写动; `lw_memory` 读三档全放、写归写动
- 判据 `..\tools\check-proactive.mjs`; 方案 `..\docs\Luwi-主动场硬闸与解闸开关-方案-2026-11-10.md`

## 记忆 / 情感（宿主侧那几份文件）

- `lw_memory`: op `add` / `list` / `profile` / `forget` / `boundary` / `mute` / `status`; 三层落 `$DSH_HOME/lw/memory/`
  （`episodes.jsonl` / `profile.json` / `relation.json — 宿主单写, 她只能读`）; **写入前过隐私形状闸**（长数字串 / 金额 /
  链接 / 验证码一律拒收）; `forget` 落墓碑, 否则下一轮又被补回来
- 情感状态是**纯函数**（`emotion/state.mjs`）: 每轮 `turn/start` 落 `lw/memory/affect.json`,
  四维（valence / arousal / engagement / phase）不调模型; 判据 `check-emotion.mjs`
- 判断面板那五格读 `sim.json` 的 `affect` 段; `recall = 0` 时"透明程度"置灰（拨了不生效的格子比不摆更糟）
- 离线审计 `..\tools\lw-emotion-audit.mjs`（`--strict` 有 `over` 退 3, 进发版闸）; **它是量尺, 不替人拦**

## 回环与路由

- 手机的控制面（`panel/op` · `/luwi-sync/send` · `/peer-live`）**只认回环 + 回环 Host 头**
  （`..\host-plugins\luwi-dsh-sync\lib\loopback.mjs` 的 `isLocalRequest`, 挡 DNS rebinding 与同机反代）
- `/lw-recall`（上次会话回顾）与 `/lw-out` 同一套回环判据, 只读、不写盘; 取数是
  `recallTargetSession`（账本优先 → 会话表最近一场）+ `sessionRecallBlock`, 判据 `..\tools\check-recall.mjs`
- `/lw-turn`（门户那一句的附注）同一套回环判据, 只读: `portalTurnLine` 拼「时间 / 启动顺序 / 摘要 /
  情绪与关系那五格 / 只用 lw_say」, 五格与软边界由 `affectSettingsLine` + `softBoundaryBlock` 出,
  判据 `..\tools\check-proactive.mjs`（`portalTurnLine` / `stripTurnNote` 真值表）
- 侧边栏**不许无声消失**: 左座位先装、先摘旧注册（HMR 重复 apply 会 `duplicate id`）、身体失败回滚图标
- 判据: `check-host-plugin.mjs`（工具条数下限）/ `check-sync-setting.mjs` / `check-terminal.mjs`。
  改工具面后至少跑 `check-host-plugin`, 红的不许提交。
