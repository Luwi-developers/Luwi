# tools/ 里这些脚本

这份表是 `tools/` 的**唯一入口说明**: 哪个脚本干什么、在哪跑、要什么参数、产物落在哪。
新增脚本时照着下面那三条约定写, 然后跑一次 `node tools/check-tools.mjs` (它会替你检查命名与用法段)

## 三条约定

1. **命名**: 面向设备与工作流的用 `lw-<动作>.ps1|mjs|sh|py`; 静态校验的用 `check-<对象>.mjs|py`;
   读数与统计的用 `clock-<对象>.mjs`;
   构建产物类的用 `pack-` / `zip-` / `push-` / `gen-` / `make-` / `vector-` / `apk-` / `host-` / `build-` 开头;
   `lib/` 是 tools 自己的共享模块目录, 里面不按前缀管 (`lib/version.mjs` 被 `check-version-reader.mjs` import)
2. **用法段**: 每个脚本开头都要有一段能看懂怎么调的字 (中文写 `用法:`, 英文写 `usage:`);
   PowerShell 的还要支持 `-Help` (打一遍用法就退出, 不干活)
3. **落位**: 日志进 `logs\build\` 或 `logs\device\`, 截图进 `shots\`, 临时产物进 `.lwtmp\`。
   **不许在 `D:\apk` 根下新开一个目录** —— 根目录只放工具链与入口 (见 `D:\apk\docs\rules\目录地图.md`)

## 一、静态校验 (不需要设备, 也不花模型的钱)

改动提交前该跑的那一批。它们量的都是"两份实现漂没漂"或"拼出来的东西能不能解析", 这一类错在真机上
的代价通常是一整轮返工

| 脚本 | 干什么 |
| :-- | :-- |
| `check-host-plugin.mjs` | 装进 host 树之前先问一句: 这个插件到底能注册出几个工具 (schema 在模块求值时编译, 一张不合规的就整包一起死) |
| `check-overlay-yaml.mjs` | 把 app 会写出来的那两份 YAML (命令行覆盖层 + profile patch 里 `PluginRows` 补的那一行) 解析一遍 (拼错了的代价是整台 host 起不来, 而 profile patch 里那一行的 `name:` 写成裸路径的代价是**设置面板永远存不进去**) |
| `check-read-aloud.mjs` | 念之前那次清洗: 直接拿 `host-plugin/index.mjs` 里的源码跑, 不复制一份出来 |
| `check-recall.mjs` | 上次会话回顾那一档: 取数 (账本优先 / 子代理与空白场不算) + 拼装 (头尾换掉、条数预算) + 剥除幂等 + 三个注入点 (主动场 / 浮标首句 / 门户 `GET /lw-recall`) + 宿主与门户那两对常量逐字相同 |
| `check-voice-commands.mjs` | 命令句词表的**两份实现不许漂开** (宿主插件那张表 vs `voice/VoiceCommands.kt`) |
| `check-auto-shot.mjs` | 自动识屏那一张图的判据表: 词表 (正例 / 反例) + 视频模式与设置那两道闸 + 图要进用户消息 + **两张词表不许漂 ("上一句里的东西"那四条两边都要有)** |
| `check-lock-steps.mjs` | 锁屏那一条的判据表: 坐标一律比例 / 密码与图案不落明文也不进日志 / 失败三次停 / 点亮三条路都在 / 插件与应用的 op 名单一致 / **脚本动词表与 `docs/lock-script.md` 不许漂** |
| `check-quick-commands.mjs` | 快捷指令与技能那一条的判据表: `lw_calendar` / `lw_quick` 的 op 名单两侧一致 (删除只在桥上有) / 四份技能与两条样例都在 / 技能 frontmatter 合规 / `build.gradle.kts` 那张随包表与仓库里的文件对得上 |
| `check-image-edit.mjs` | p 图那一条的判据表: `lw_image` 的两个 op 与 `.mjs` / 桥两侧对得上 (ref 那条链与 `edit_image` 的 `source_image` 同一份形状) / 生图插件与 `photo-edit` 技能都在随包表里 / 那两处清单与 `PluginOverlay` 那一行三边一致 / 面板要能改的那一行不在覆盖层两张表里, 而且盘上写的是 `file://` 形态 |
| `check-automations.mjs` | 自动指令那一条的判据表: `lw_automation` 的 op 名单两侧一致 (删除只在桥上有) / 六个 `when.kind` 与两种 `then.kind` 在插件说明里逐个念到 / 冷却与上限那两个默认值两侧一致 / 两个来源记号 (`automation` 与 `automation-setup`) 都在且插件对前一个有那两处特别处理 / 设置页引用的字符串键两份 `strings.xml` 都有而且顺序一致 |
| `check-wake-words.mjs` | 唤醒词表算法的两份实现不许漂开 (`WakeWordWords.kt` vs 插件里的 `wakeWordLine`) |
| `check-model-files.mjs` | 两个模型的下载表不许漂开 (2026-10-28): 唤醒词 4 个文件 / 语音 2 个文件 + VAD 的 name·bytes·sha256 与镜像地址逐项对 `host-plugin/index.mjs`; 每次冷启动提醒一次、最多 3 次 (到数后不再检测)、下载编排、`AppNav` 与设置页入口、两份文案都在 |
| `check-voice-inbox.mjs` | 投递队列那三条真值: 第一次跑不倒历史 / 投递成功才前移 / 断线要留话; 外加选场那三档 (点名 → 30 分钟账本 → **指代那一档 24 小时**) 与写账的"按落点还是按谁发的" |
| `check-voice-asr.mjs` | 语音输入第三档 (2.8.1 #6) 的判据表: 端点与 `/lw-asr` 两处逐字相同 / 宿主那条路由真跑 (只收 POST、只认回环、≤8 MiB、RIFF 门、401 `signedIn=false`、multipart 的 `file` 字段与边界、上游错误把令牌抹掉) / 常驻链与页面麦克风都按 `lw/voice-source.json` 分岔 (`engine=deepseek` 不再要那 240 MB) / 设置页两行与两份 strings / `privacy.md` 出站表 / 接口文档 |
| `check-speak-engine.mjs` | 语音输出那两件 (2.8.1 #5): 自动念缺省关 / 第五引擎 DeepSeek 官方 TTS 的端点与 `/lw-tts` 两处逐字相同, 且那条路由抽出来真跑 (未登录 401 / 令牌打官方 / 音色白名单 / 上游 500 抹令牌) |
| `check-shot-params.mjs` | 取景与截图那几个数字的**唯一口径** (`docs/shot-params.md`) 与插件 / Kotlin / 提示词 / 技能 / 预置五处逐项对照 |
| `check-video-gate.mjs` | 视频模式那两道闸 (屏幕类工具一律拒 / 相机同时只许一场会话用) 的判据表, 临时 `DSH_HOME` 自己搭 |
| `check-single-screen.mjs` | 虚拟屏单槽那条硬限制的判据表 (2026-10-28): 特权侧建屏前先放已有的 / 应用侧先关旧再建 / 桥回被替换的 displayId / 插件把它写进描述与答案 / `displayId` 可省略但事件订阅不补 / 请求有超时 / `lw_wait_text` 在视频模式被拒 |
| `check-explore.mjs` | 探索那一档的判据表 (2.7.8 批次 7): 预设那一段的 19 行 / persona 那三条红线与五节摘要 / 预算常数与 `exploreBudget` 真值表 / 工作区与预设回退 / 省电只当读数 (2026-10-26 起不再拦) / 数步只数不拒 / `lw_explore` 的工具面 / 摘要的文件形状 (抽那几段纯函数真跑) / 候选卡已下线 / 点按效果真值表与刹车 (#32) / 前置校验与 recover 三档 (#37) / 停判 = 连着两条「什么都没变」(unchanged 或 giveup), unknown 与 reread 不算 / 重锚认按点、认 target 中心、不认零面积格 / expect 认"接这一下的那格", 容器盖住子按钮时不算对上 |
| `check-proactive.mjs` | 主动对话那一档的判据表 (2.8.0 B4-a): requestCode 43 与 41 / 42 不撞 / `proactive-schedule.json` 的四个键与"先拉宿主再投" / `SOURCE_PROACTIVE` 两侧同一个字面量 / 主动场固定新开 / 主动场不建虚拟屏 (`proactiveScreenGate` 真跑) / `presets/proactive` 的四步启动顺序与插件表 / 预设落位 / `lw_persona` 的档位 / 措辞 (2026-11-13 #43: 开场第一行只说"她自己想起他", 「到点」只在禁令那一句里露面, 缺省开场与 `FALLBACK_TEXT` 逐字相同) |
| `check-persona-live.mjs` | 人格卡"运行时读"那一条 (2026-11-10): 抽 `host-plugin` 那一节真跑 —— 设备卡原样与按 mtime 重读 / 缺失退包内默认 / 都缺失四行兜底 / 超 20000 字截断 / 非 luwi 档返回空 / provider 不抛 / 首次启动从包内默认播种且不覆盖已有内容; 2026-11-20 起多两条: **主动场也认同一张卡 (只取「二之二」内核, 切不到退全文)** 与对话场末尾拼的那段〔此刻〕(有 `affect.json` 才拼, 坏了只剩卡) |
| `check-emotion.mjs` | 情感状态那一批 (2026-11-20, 方案 `docs/Luwi-活动板块情感化-主动对话方案-2026-11-20.md` §11.1): `affectStep` 六种事件真跑且不越界 / 半天回一半·一天回四分之三的连续衰减 / `empathyPlanOf` 五条真值 / 五格越界夹取 / `affectMoodLines` 27 组逐字 / 召回条数·600 字预算与"空段不出现" / `hard` 边界命中即拒; 外加接线八条 (人格认档 / 开场第 5 参回归 / 每轮快照 / 记忆工具与 B 表 / `lw_say` 硬闸 / `memoryRef` 透传 / 卡里「二之二」/ 主动场预设引用同一张卡) |
| `check-host-persistence.mjs` | dsh 后台持久化那一条的判据表 (2026-10-26; 2026-10-28 扩): renderer 优先级钉在不可见也不降 / renderer 死了自己换一块并有次数上限 / `MainActivity.onResume` 自愈 / 电池白名单只有一份实现且两处入口 / 酒馆缓存带 token 且 token 变了只重载一次 / 酒馆 renderer 也钉住并自己重建 / 浮标输入条收起再展开只重新挂上 / 那份文案两份 strings 都有 |
| `check-bare-percent.py` | 扫 `strings.xml` 里的裸 `%` (`Resources.getString` 会把它当转换符, 主线程崩) |
| `check-wording.mjs` | 叫法那一条 (2026-11-13 主人: 敲钟改成唤醒): 门户页面 / 两套 `strings.xml` / 宿主插件说明三处都不许再留旧叫法, `settings_sim_*` 那六条说明都带「唤醒」, 而语音那段仍是「唤醒词」(没被误伤) |
| `check-activity-settings.mjs` | 门户那两颗「设置」与它们弹的窗 (2026-11-13): 三个入口共用一份 `SimSettingsDialog` (ui/ 里不许有第二份参数页) / `focus` 与那两张组表对得上 / 页面只调 `portalActivitySettings` 一个桥方法且状态只在 `PortalAsk` / 关窗推 `onSettingsClosed` / 设置页那个入口一个参数都没加 |
| `check-input-dialogs.mjs` | 填写窗那一条 (2026-11-14 主人: "填写窗放屏幕中间, 防止弹出键盘时挡住填写内容"): 24 个要打字的弹窗都过 `scaffolds/InputDialog.kt` (Compose `Dialog` + `Alignment.Center` + `imePadding` + 按可用高度收卡片) / 反向闸: `OverlayDialog` 里再塞 `SuperTextField` 就红 / 只读弹窗 (关于 / 更新) 没被顺手换壳 |
| `check-docx-preview.mjs` | Office 预览那一包 (2.7.9 第 6 条 T8/T9) 的判据表: 包形状 / 装载 id 与包名一字不差 / `extension` 档与那两条**末尾不能带 `$`** 的模式 / 读字节走 `remote.workspaceFiles` / 渲染进 `sandbox` iframe / 10 MB 闸与三种失败 / `lib/client.js` 是打包产物 / 两张覆盖层表各一行且不在 `PluginRows` |
| `check-phone-actions.mjs` | 手机直连那一条的判据表 (2.8.0 B3-c): 快应用能力只在 `QuickAppCapability.kt` 里 / 标准链接三种写法 / 包名不像包名就拒 / 快应用这一条不许调建屏 / 不可用明确 unsupported / `quick_app` 只走 deep link 且路由里没有虚拟屏 / 桥上有 capabilities 与 quickapp 两档 / 插件的两条工具参数与说明 / phone.md 的固定优先级 (native -> intent -> 无障碍 -> 虚拟屏 -> unsupported) / 点按找不到名字回三候选 (#27) / 按完回读 effect 与那一脚刹车 (#32) / 按之前的三道前置校验 (唯一 / 够大 / 在屏上) 与 recover=reread\|reanchor\|giveup 三档 (#37) / 第八之二节: expect 不被短边闸拦 / 重锚认按点与 target 中心 / unknown 不跑恢复 / verify=off 逐字退回 / gap 只比文本像不像 / expect 认接这一下的那格 / 回执不写 undefined / mismatch→centre→confirmed 闭环 / 候选带中心 / text+expect 报错 / 行名文字框窄于命中区也认「接这一下的那格」 / `recover=reread` 记成 changed（与探索的停判同一个数） / 两格同名而 target 不同时一次都不按 |
| `check-tools.mjs` | 扫本目录自己: 命名 / 用法段 / 根目录落位 (就是本文那三条约定) |
| `check-clock.mjs` | 时间那一层的判据表: `LwClock` 纯函数 (七种 kind / 解析 / 月末) / `LwNtp` 真是一次 SNTP (elapsed 打点 / 四台 / min-RTT) / `LwTimeBase` 的锚点·频偏·回拨拒绝·健康度三档 / 排程基准的系统钟差快照 (`wallElapsedFor` / `lateOf`) / 可信时间与 DST 的单测在 |
| `check-jobs.mjs` | 排程那一层的判据表: 一本账三个写者 / 常规档 `ELAPSED_REALTIME_WAKEUP` 且目标按系统钟差快照换算 / 硬档 `setAlarmClock` 且点图标回门户 / arm 幂等短路与 reconcile 单飞锁 / `defaultThenKind` 真值表 / 改时间两条 action / 到点 late 与 wake 两笔 (late 系统钟 / wake 单调钟) |
| `check-device-bridge-approval.mjs` | 设备确认入口、内部调用白名单、Activity 配置变更处理和桥接超时预算 |
| `clock-stats.mjs` | 读数: 读 `jobs.json` 与 `clock.json`, 出迟到 p50 / p95 / max、每条排期的 `lastLateMs`、时间跳变次数与 `health` (设备上先把 `$DSH_HOME/lw` 拉下来) |
| `check-stickers.mjs` | "她自己攒表情"那一条的判据表 (2026-11-10, 方案 F): `lw_sticker op=fetch` 的类型按魔数判 / 名字只留 `[\w 汉字 -]` / 单张 2 MB 与目录 200 张·40 MB 两道上限 / https + 8 s 超时 / `.tmp` + rename 与写完读回 / 进 B 表 (`list`·`say` 三档都放, `fetch` 要 act 以上) / persona 教的是"攒下来仍用 `lw_say` 贴" |
| `check-device-evidence.mjs` | 提交前置闸 (2.8.0 #30): 一份证据 Markdown (每个 `## <项名>` 一簇) 逐项核对测试环境四档与实测结果, 缺真机 / 模拟器读数就退出 3 并点名缺项, 齐了退出 0 报读数条数; 不带文件时跑两份夹具自测 (应分别给出 3 / 0), `lw-release-check.ps1` 的汇总里也调它 |
| `check-mneme-patches.mjs` | 升级 mneme 前的预演 (2026-11-10): `--from npm --version <v>` 取新版本或 `--dir <包目录>`, 在临时副本上打 `tools/pack-mneme-patches.mjs` 那四条补丁, 再真跑 `roundsFromEvents` 验行为 (没回答的当前轮不进热记忆); 打不上或行为不对就退出 1, 不动传入目录、不碰设备 |
| `check-bundled-plugins.mjs` | 两个随包插件 (生图 / 记忆) 的四段接缝, 以及 mneme 那四条补丁的形状与产物级行为断言 (产物那条在树重建后才跑) |
| `gen-keycodes.mjs` | 从 Android 自己的头文件重新生成 `channel/KeyCodes.kt` 那张名字表 |

## 二、设备脚本 (要 adb, 一律收 `-Serial`)

设备解析顺序与 `dev.ps1` 一致: `-Serial` → `$env:ANDROID_SERIAL` → 唯一在线设备

| 脚本 | 干什么 |
| :-- | :-- |
| `lw-doctor.ps1` | **先跑这个**: 环境 + 设备 + 关键权限一次读完, 缺什么直接说去哪补 |
| `lw-install.ps1` | 装 APK 并顺手给权限 (`-i` 装机 + 无障碍与通知监听写回 + `-Perms` 批量授权) |
| `lw-bridge.ps1` | 跳过模型与插件, 直接往桥里发一次调用 (最快的一条通道验法) |
| `lw-device-turn.ps1` | 让模型在设备上真跑一轮 (走 `run-as`, 用应用自己的 host 树与 home) |
| `lw-device-prepare.mjs` | 在**手机上**把插件那一层跑一遍 (下载 / sha256 / 建屏 / 关屏) |
| `lw-channel-call.mjs` | 没有 root 时的那条: `run-as` 读宿主环境 + 端口 forward, 直接发一次通道调用 |
| `lw-channel-probe.sh` | 找出 host 进程环境里的通道地址与 token |
| `lw-device/host-env.sh` | 推上设备的取环境脚本 (宿主环境只有 root 读得到) |
| `lw-device/headless.sh` | 在设备上跑一轮无头 dsh turn |
| `lw-plugin-call.mjs` | 让插件那一层真的调一次桥 (`defineTool` → `execute`, 不花模型的钱) |
| `lw-session-log.mjs` | 读一份会话日志 (逐帧解 zstd 的 `session.v4.jsonl.zstd`) |
| `lw-fake-touch.sh` | 伪造一只真手指 (写 evdev): 触摸刹车删掉之后, 它的用处是反过来证明"按着手指主屏调用照样成功" |
| `lw-ball-pixels.py` | 在整屏截图里量那颗球 (窗口坐标说位置, **看得见多少只有像素说了算**) |

**浮标与模式那几组专项实测** (对应历次主人报的问题, 每一条都是一个可复算的判据)

| 脚本 | 量什么 |
| :-- | :-- |
| `lw-ball-check.ps1` | 半隐在左必须是负 x、在右必须越界, 唤回后必须回到停靠位 (`-NoDrag` 只读) |
| `lw-rotate-check.ps1` | **转屏**: 竖/横各转一轮, 球 / 输入条 / 文本框三块窗都必须还在屏里 (读的是 `overlay op=state` 那四个新读数) |
| `lw-ball-hide-check.ps1` | 「关掉浮标」那三个入口: 窗没了 / 服务停了 / 记号是 false / 通知没了, 四件事实一起对 |
| `lw-ball-tap-check.ps1` | 批次 5 那三条: 半隐失效 / 状态字落下的账 / 现场表尾部 |
| `lw-batch5-check.ps1` | 空闲 5 s 收边那个时刻 / 通道回执 / 通道像素宽 / 框外双击才收 / 回车发送 / 掐断播报 |
| `lw-mode-voice-check.ps1` | 进视频模式常驻语音真的在跑、切走真的收回去 (不是"回执说它开了") |
| `lw-lock-check.ps1` | **锁屏**: 熄屏点亮那三条路 / 录一遍再重放到桌面 / 注入不算真手指那条控制 / 一次失败与三次失败两条路 (`-FakeWalk` 只对模拟器: 它会造一个真锁屏) |

**相机链路专题** (作者自己在脚本头标了"临时"的那几个, 用完可清)

| 脚本 | 干什么 |
| :-- | :-- |
| `lw-camera-chain-test.ps1` | 新链路 (Camera2 直连) 与旧链路 (建屏 + 起相机 + 截屏) 在同一台设备上打表 |
| `lw-camera-failures.ps1` | 三类真实失败: 缺权限 / 应用在后台 / 相机被占 |
| `lw-camera-debug.sh` | 把设备侧那条 `ask` 的原始回包打出来 |

## 三、构建与产物

| 脚本 | 干什么 | 谁在调 |
| :-- | :-- | :-- |
| `pack-host.mjs` | 把 dsh 的 host 树真正落成 APK 能带的那一份 (平铺 `npm install`) | Gradle 的 `packHostTree` |
| `zip-host.mjs` | 把 host 树打成一个归档 + 一份版本戳 (app 首次启动解它) | Gradle |
| `push-host.mjs` | 直接推一份 host 树进 debug 应用的沙箱, 改一行不必重打 APK | 人 |
| `build-docx-preview.mjs` | 把 `presets/docx-preview/src/` 打成交付那份 `lib/client.js` (docx-preview + jszip 打进来, `react` 留 external; 产物提交, 不进 Gradle) | 人 (改了 src 就要重打) |
| `ocr/build-models.ps1` | 重建随包发的那三个 OCR 文件 (det / rec / 字典) | 人 |
| `ocr/rewrite_onnx.py` | 把 PaddleOCR 的导出改成 QNN 建得出来的样子 (钉死 shape) | 上面那个 |
| `ocr/extract_dict.py` | 从官方 `inference.yml` 里抽出识别器的字表 | 上面那个 |
| `make-icons.py` | 把 dsh 官方图标做成 Android 要的那几档位图 | 人 |
| `vector-ink.py` | 算矢量前景的墨迹框与该用的 scale/translate | 人 |
| `apk-bytes.py` | 找 APK 里没有被任何 zip 条目算进去的字节 (体积账) | 人 |
| `host-tree-size.py` | 按包把 host 树的条目归并 (要裁的时候得先有数) | 人 |

**这几个是构建链路的一部分, 改之前先看 `docs/host-build.md`**: `pack-host.mjs` / `zip-host.mjs`
被 Gradle 直接调用, 名字与参数都不能随手换

## 四、工作区

| 脚本 | 干什么 |
| :-- | :-- |
| `lw-api-push.ps1` | 用 GitHub API 把本地领先的提交送上远端 (`github.com:443` 被 SNI 挡, `api.github.com` 通); 每个对象都与本地 SHA 比对, 全对才动 ref |

## 五、怎么用

```powershell
# 环境与设备一次读完 (新会话第一件事)
pwsh -File D:\apk\Luwi\tools\lw-doctor.ps1 -Serial emulator-5554

# 改完插件或字符串之后, 提交前跑这一组 (不需要设备)
cd D:\apk\Luwi
node tools/check-host-plugin.mjs
node tools/check-voice-commands.mjs
node tools/check-voice-asr.mjs
node tools/check-speak-engine.mjs
node tools/check-auto-shot.mjs
node tools/check-wake-words.mjs
node tools/check-model-files.mjs
node tools/check-shot-params.mjs
node tools/check-video-gate.mjs
node tools/check-explore.mjs
node tools/check-stickers.mjs
node tools/check-host-persistence.mjs
node tools/check-phone-actions.mjs
node tools/check-web-compat.mjs
node tools/check-device-evidence.mjs
node tools/check-wording.mjs
node tools/check-activity-settings.mjs
node tools/check-input-dialogs.mjs
python tools/check-bare-percent.py
node tools/check-tools.mjs
```

更常用的那几条 (编译、出包、装机、截图、logcat) 走工作区入口 `D:\apk\dev.ps1`, 见 `D:\apk\docs\rules\入口速查.md`
