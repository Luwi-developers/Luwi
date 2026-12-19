# dsh 工具 · 人格 · 记忆 · 情感

> 来源: Luwi/AGENTS.md（原件 archive/docs/agents-legacy-20261129/luwi-AGENTS.md） ## dsh 工具（2026-11-29 迁出, 正文逐字未改）
> 家: 本文是正本; `AGENTS.md` 只留红线与指针, 细节别搬回去
> 用途: host-plugin 工具面、lw_memory、情感状态、离线审计

## dsh 工具

- 全在 `host-plugin/index.mjs`, 现 73 个 (`lw_probe` / `lw_screen*` / `lw_tap` / `lw_ocr` / `lw_wait_text` /
  `lw_capabilities` / `lw_quickapp` / `lw_persona` …), 每个一次桥调用 (人格卡这类纯宿主读写不走桥)
- **`lw_say` 与后台最终回复同源** (2026-12-19): 工具说明与 persona 要求最终正文逐字重复 `lw_say` 的完整文字,
  多条用单个换行连接; `startReplySync` 在 `agent/turn-stopping` 校对, 缺失/不同时同轮纠正一次; 没走 `lw_say`
  的正常完成轮由宿主把后台最终正文原样补进 `lw/out`, 门户/浮标/通知读同一份全文
- **她自己的记忆是 `lw_memory`** (2026-11-20, 方案 `docs/Luwi-活动板块情感化-主动对话方案-2026-11-20.md`):
  op = `add` / `list` / `profile` / `forget` / `boundary` / `mute` / `status`; 三层落 `$DSH_HOME/lw/memory/`
  (`episodes.jsonl` 情节 / `profile.json` 画像 / `relation.json` 关系 —— 最后一份**宿主单写**, 她只能读),
  他划的线落 `boundaries.json` (`hard: true` 的由 `lw_say` 硬拒, 所以 hard 那条至少 4 字, 免得把嘴堵上).
  **写入前有一道隐私形状闸** (长数字串 / 金额 / 链接 / 验证码那类词一律拒收), 宿主从 `wishes.json` 自动补情节
  也要过它; `forget` 会落墓碑 (`forgotten.json`), 否则下一轮宿主又把它补回来. 读那一面三档都放,
  写那一面归写动 (`PROACTIVE_ACT_TABLE` 的 `['list', 'status']`)
- **情感状态也是宿主算的** (`host-plugin/emotion/state.mjs`, 纯函数): 每轮 `turn/start` 落 `lw/memory/affect.json`,
  对话场拼在 `{{lw_persona}}` 后面, 主动场走开场正文第 5 参; 四个维度 (valence / arousal / engagement / phase)
  与共情策略都不调模型 —— 判据 `tools/check-emotion.mjs`
- **「情绪与关系」那五格归门户判断面板** (2026-11-21, 2.8.1 #46, 方案 §9): `sim.json` 的 `affect` 段五键
  `baseline` / `empathy` / `boundary` / `recall` / `honesty` (缺省 1 / 0 / 1 / 2 / 1), **只在判断面板多一组**
  (`ACTIVITY_GROUPS` 收 `affect`, `SIM_GROUPS` 仍是四组 —— 设置页一个字节不改, 主人 2026-11-21 07:17 拍板 ③);
  宿主 `affectSettingsOf(sim.affect)` 读同一套键, 三处生效: 缺省策略 (`empathy` 盖 `empathyPlanOf` 的 default 那支) /
  召回预算 0·2·4·6 (`recall`) / 「今天的分寸」三句与边界条数 (`baseline` / `boundary`), 而 `honesty` 只在
  **真的提到旧事时**附一句"这是记得的哪一句" —— 判据 `tools/check-sim.mjs` + `check-emotion.mjs` 第十一节.
  两条界面口径 (主人 2026-11-21 定): **`recall = 0` (不提旧事) 时透明程度那一格置灰** (`MutedRow`, 摆灰字不给
  下拉 —— 拨了不生效的格子比不摆更糟), **判断面板六组以上高度走 0.72 屏** (0.66 要滚两屏)
- **她这一摊有离线审计** (2026-11-21, 2.8.1 #47): `node tools/lw-emotion-audit.mjs [--home DIR] [--since 7]
  [--json] [--template]` 出六个数 (人格漂移 / 重复开场 / 追发率 / 透明引用率 / 策略分布 / 边界违规) 与
  关系曲线, 只读文件不调模型; 策略分布读 `lw/memory/plans.jsonl` (宿主每**开成**一场主动对话补一行),
  曲线读 `lw/memory/relation.jsonl` (**一天一行**: 换天补一行, 同一天只改写那一行), 两份都**只追加**、
  同一条路径上的写入串行 (`host-plugin/emotion/ledger.mjs`), 写不动只 warn 不拖死这一场;
  **读不到的读数是 `n/a` 不是 0** (`found` 那几个标记跟着 `--json` 出去), 追发只认主动开口那一侧、
  他说的只认 `voice` / `keyboard` / `ball` 三种 source (门户正文不进那份账, 所以它是下界);
  `--template` 打八维抽检骨架 (`--out <文件>` 才写盘, 缺省只打 stdout); **`--strict` 时有 `over` 就退 3**
  (进发版闸用), 缺省恒 0 —— 它是量尺, 不替人拦 (主人 2026-11-21 定);
  判据 `tools/check-emotion-audit.mjs` (夹具真跑)
- **每个能力先过权限闸** (`PermissionGate` + `PermissionCatalog`): 缺什么说什么, **不假装成功**, 写入写完读回
- **答案由应用侧写**: 桥回来的 `result.text` 才是给人那句
- **只有 app uid 做不到的才走特权** (卸载/清数据/停应用/装包/停用/飞行/移动数据/蓝牙/熄屏), 白名单
  `LwSystemCommandTable.kt`
- `displayId` 可省 = "手里那块" (预览选中 → 最新建 → 无虚拟屏才 0); 事件订阅不补
- `lw_launch` 只走特权; 按键传名字; 打字优先 `ACTION_SET_TEXT`; `swipe` 均分 12 步、每步睡一帧
- 验证: `tools/lw-bridge.ps1` / `tools/lw-plugin-call.mjs` / `tools/lw-device-turn.ps1`; **读图不能在 run-as 里验**
- **问答工具不挂** (2026-11-15 主人: "禁止问答工具, 出现需要进入对话才能选择回答, 用户在前台看不到"):
  `presets/luwi` / `presets/explore` 的 `tool-ask-user` 都是 `disabled: true` —— 那个选项卡长在 dsh 自己的会话
  界面里, 门户 / 球盖着时前台看不见, 一问就卡住; 要问就在正文里问 (那句话会进门户的时间线); 判据
  `check-presets.mjs` 第 ⑥ 节 (行在就必须 disabled)
