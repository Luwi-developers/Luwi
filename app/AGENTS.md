# Luwi\app（界面与交互的硬约束）

改 `app\` 下的 Kotlin / res 时自动加载这份。**全文与版本史在 `..\..\Luwi\docs\rules\界面.md`（旧口径以它为准）** ——
这里只留"改错了会返工"的那些条, 每条后面是那一篇里的去处。

## 骨架（不要重画）

- **上原生渲染虚拟屏预览, 下 `weight(1f)` WebView 渲染 dsh Web GUI, 会话界面不重写**
- 首启顺序: **加载界面 → 新手引导**; 页面 host 一就绪就挂（含 dsh 自己那扇登录窗）, 「开始使用」等加载界面收尾才弹
- **账号在原生引导里办**（`POST /lw-account`）, 门户不为 dsh 登录窗让路
- 竖轨顺序: **特权通道 → 无障碍 → 账号 → 唤醒模型 → 语音模型 → 选择权限**; 进度按顺序卡住, 没铺到的行不预支状态
- 首启直接默认工作区 `<工作区根>/Luwi`, 门户里**没有**选工作区入口

## 门户（presets/luwi-portal 的宿主侧）

- 头栏: 左「头像（点 = 历史窗）+ 昵称」, 右三颗一簇贴最右「自动朗读 → 终端 → ⋯」; 状态点在头像右下角
- 输入卡照 dsh `InputBar`: 底部只 `+` 与模型 chip, **默认完全权限**（`danger-full-access`）
- **点发送必须看得见结果**: 先落本机半透明 `pendingEcho`, 15 s 不认就撤; 失败在时间线上留一行红字
- **发完长文本输入框当场回一行**: 高度只有 `autoSizeInput` 一处换算, 三条路都调它
- 时间线按轮排（`orderTimeline`）; 跨门户记录按时间合并, **不盲接在头上**
- 历史窗画 dsh 自己的会话表, **不另建历史文件**
- **进前台不新开会话**: `hide()` 只把 dsh 的 mainView 对齐到门户这一场; 自动新开只在「下一条发送距上次
  消息超过 30 分钟」时发生, 旧历史留在窗口里、用时间戳药丸分隔; 只有历史窗「开始新的对话」/ 终端新建清
  `carried`
- **收起再张流不能空白**: `unmount` 要清 `flowSig` / `flowRows` / `flowMode` / `flowWhy`; `listUnsub`
  不跟 dsh 自己开出的空白草稿; 人点历史 / 开始新的对话后 1.5 s 不跟 list (否则切换推来的 list 事件会把
  刚 `dropRecord` 的 `carried` 抄回来)
- 余额那行只有「余额 + 时间」, 不挂 stale / refreshing 键

## 虚拟屏 / 球 / 通知

- 虚拟屏**最多 4 块**, 建新屏不碰已有的; 名册只在 `VirtualScreen.lock` 里改, **列清单前先 reconcile**
- 面板与桥都要先 reconcile 再取清单（只让 `lw_screen` 对账的话, 抽屉那几行是死的）
- 取帧在 `FrameCache`（ImageReader）, **虚拟屏不跑 `screencap`**; 只有主屏走 uid
- 预览是镜像不是输出面; **换屏要换 SurfaceView**; 触摸要排队（单线程）
- 前台门户盖着时**不画浮球**; 「正在想」由 `$DSH_HOME/lw/ball-phase.json` + `FileObserver` 说了算, 零轮询
- **球菜单「返回应用」与所有对话通知只推前台**: 不换场、不开新对话; 会话目标只由双击回复框带
  (`BallReturn.NEW_SESSION` / `EXTRA_OPEN_LIVE` 已删)
- `lw_say` 是唯一发言工具, **只写 `$DSH_HOME/lw/out/<sessionId>.jsonl`**; 一条气泡只装一样东西
- 通知: **应用不在前台才弹**, 一句一条, 冷启动只记水位不补历史

## 外观 / 图标 / 媒体

- **主题全局、存档跟主题**: `config.defaultThemeId` 唯一一份, 四个页面首帧都按它上色
- **`has-bg` 必须由 JS 加**, 不能静态写进 index.html
- 图标两套（`IconSet.MAID` 缺省）: 桌面**只能靠 `activity-alias`**, 切序**先启用目标再停旧的**;
  应用图标位（通知栏 / 应用信息）系统不给运行时换, 那是已知不完美, 别当 bug 改
- 头像与背景**都必须先过裁剪窗**（`PortalCrop` 纯函数）; `setWall` / `setAvatar` 收裁好的 Bitmap
- 球那侧图上限 **20 MB**（`BallMedia.MAX_BYTES`）; 读不动必须留一句「⚠ 图没取到」
- 预览窗与门户同一套外壳（78% 屏高 / 圆角 28）; file 走 `shouldInterceptRequest`, **不塞 base64**

## 渲染 / 键盘 / 退出

- **转场已取消**（`NavTransitions.None` + `dimAmount = 0f`）, 别接回去
- 老 WebView 垫 polyfill（`assets/web/lw-compat.js`, `MIN_MAJOR` 116）; **补 polyfill 要扫 host-tree 里所有 client bundle**
- 切后台回来**不重载**: renderer 钉 `RENDERER_PRIORITY_BOUND` + `onRenderProcessGone`, 退避 1/3/8 s;
  清单 `MainActivity` **必须 `singleTop`**
- **键盘让位两层都不缩 WebView**: 门户写 `--lwp-ime`, dsh 后台写 `--lw-dsh-ime`
- 返回键后登记先赢（`AppNav`）; **别在 `HostScreen` 再登记 BackHandler**
- **`AndroidView` 里 WebView 必须显式 `layoutParams` MATCH_PARENT**

## 别碰的雷（每条都踩过）

- Card 不写水平边距、不套 `padding(16.dp)`; 按钮一律 `fillMaxWidth()`; 缩进与段间距交给 `scaffolds/LazyColumn.kt`
- `0.46` / `GLYPH_INK_RATIO = 0.65` 是唯一个数, 别改
- 球立绘按高贴满, **别改回 `Gravity.FILL`**
- 新加"会动设备"的能力 → 先看 `..\host-plugin\AGENTS.md` 的三张表
