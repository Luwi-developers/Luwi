# Luwi\presets（人设 / 门户前端 / 挂载行）

改 `presets\` 下任何文件时自动加载。全文在 `..\docs\rules\界面.md` 与 `..\docs\rules\dsh工具与人格.md`。

## 提示词与人设

- `presets/luwi` 与 `presets/explore` 的 **`tool-ask-user` 必须 `disabled: true`** —— 那张选项卡长在 dsh 自己的会话界面里,
  门户 / 球盖着时前台看不见, 一问就卡住; 要问就在正文里问（判据 `check-presets.mjs` 第 ⑥ 节）
- 提示词变量由宿主注入: **`{{lw_persona}}`** 后面拼情感状态那一句, **`{{lw_stickers}}`** 给"库里有哪几张 + 标签 + 用过几次"。
  这两个变量**只在同一次装机的新宿主 + 新预设上成立** —— 旧宿主 + 新预设会 fail loud（`unknown prompt variable`）
- 表情密度 `sim.json` 的 `sticker.everyN` 由宿主换成提示词里的一句（`stickerMoodLine`）, 预设里别再写死
- 只有 `explore` 在 `BALL_SILENT_PRESETS` 里; `luwi` 走 `lw_say` 时由工具负责显示与朗读, 没走 `lw_say` 的后台回复由宿主按轮补进 `lw/out` 并正常朗读/通知
- **回复与 lw_say 同文**: 标记 `luwi-2026-12-19-reply-same-as-say`; 最终回复逐字重复 `lw_say`, 多条用单个换行连接;
  改这条要**抬标记**, 否则老机器 profile patch 里那一行不会换（`CustomPresets.needsRefresh`）

## 门户前端（`presets/luwi-portal`）

- `client.js` 的 `send` **每一句都 `portalBind`**（`bound` 那道闸已拆）—— 只在第一句写的话, 门户里聊久了回浮标就换场
- **门户每发一句, 后面追加一段「附注」**: `send()` 先 `fetch('/lw-turn?session=<id>')`（时间 / 启动顺序 /
  摘要 / 情绪与关系那五格 / 要求只用 `lw_say`）, 拿到就 `blocks.push` 一段; 气泡里按
  `TURN_NOTE_HEAD` / `TURN_NOTE_TAIL` **整段剥掉**（与宿主那两句逐字相同）
- **他原话必须是第一条文本块**（图片与附注/回顾都往后追加, `unshift` 已不许再用）—— 会话表的标题显示
  的就是他说的话
- **新开一场的第一句再追加一段「上次会话」**: `fetch('/lw-recall?fresh=1&exclude=<id>')`（宿主按 `blank` 判
  这是不是第一句）, 同样 `push` 在最后; 气泡里按 `RECALL_HEAD` / `RECALL_TAIL` 整段剥掉 ——
  判据 `..\tools\check-recall.mjs` / `check-luwi-portal.mjs` / `check-proactive.mjs`
- 换的模型 = 新会话的模型: `select()` 成功后 `catalog.refresh()`; 空白场才补默认模型, **非空白场永远不拨**
- 发送钮三个监听器走 `sendGesture`（轻点 queue / 按住 550 ms steer, 一次按下只投一次）; 草稿只在失败那一刻还回去
- 语音输入: 录音在页面（16 kHz 单声道 PCM16, 上限 60 s）, 转写在应用; 条 `pointer-events:none`, 抬手挂 `window` 上
- **不要**给样式加"新皮肤": `presets/ui-fix` 是 CSS 覆盖层, **只写选择器**, 不复制 dsh 的规则

## 挂载行（`PluginRows` / `PLUGINS`）

- 随包插件三段 `@dickpy/dsh-imagegen` + `skills/photo-edit` + `lw_image`; 挂载行 **`name:` 必须 `file://` 形态**
- 新插件要**往 `PLUGINS` 与 `OWN_PLUGINS` 各加一行**; `PluginOverlay` 每启一次写 `disabled: false`
- 已撤下的插件（`dsh-our-free-model` 等）由 `PluginRows` 的 `RETIRED` 表摘, **只摘指回宿主树那条**, 不写别人目录
- `mneme` 补丁四条在 `..\tools\pack-mneme-patches.mjs`; 升级前跑 `node tools\check-mneme-patches.mjs --from npm --version <v>`

## 判据

`..\tools\check-presets.mjs`（问答工具那节）/ `check-luwi-portal.mjs`（前端行为）/ `check-lw-out.mjs`（一次一行）。
改完前端跑不了全量就至少跑前两条, 红的不许提交。
