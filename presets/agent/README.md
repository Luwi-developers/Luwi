# 场（agent）

2.8.2 T4 起，主动对话与探索并成这一份：**同一个预设，两种 mode**。

- `talk`：主人给你留的一段时刻。四步启动顺序——读最新探索摘要 → 翻记着的事 → 取今天的日历 → 看通知摘要，
  再决定开不开口；只提醒那一档不建虚拟屏、不碰屏。
- `work`：在预算里只读地探索这台手机，最后折成一份摘要交出去。

mode 由开场那一行写明（T2 场层注入），工具面是同一套 `lw_*`，区别只由开场那一行与宿主的硬闸决定。

并页之前那两份（`presets/explore`、`presets/proactive`）已删除；老机器 profile 里的 `preset-explore` /
`preset-proactive` 两行由 `CustomPresets.LEGACY_ROWS` 认出来删掉。
