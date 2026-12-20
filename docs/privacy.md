# 隐私说明

一句话：**Luwi 不收集、不上传任何用户数据。** 包里没有统计 SDK、没有崩溃上报、没有安装编号、没有广告 ID。会出网的只有下面这张表里的几件事，而且每一件都由你自己触发，或者你可以在设置里关掉。

## 一、明确不做的

| 不做 | 说明 |
|---|---|
| 不做统计 | 没有埋点、没有会话数上报、没有「用了哪些功能」的计数出网 |
| 不做崩溃上报 | 崩溃只写本机日志，不外发 |
| 不生成设备标识 | 没有 IMEI / ANDROID_ID / 广告 ID / 自造安装编号的采集与上传 |
| 不读你的内容去上传 | 截图、屏幕内容、聊天记录、输入法输入、联系人、文件、相册，都不上传 |
| 不上传账号与密钥 | 你的 API Key 只存在本机 `files/dsh-home/.credentials.yaml`，请求直接发给你填的那个模型服务商 |

「自检」读到的八项（版本、机型/系统、通道、无障碍、虚拟屏、存储）**只在本机显示**；只有你在对话框里点「匿名上报」，才会把那份报告发出去一次。

## 二、出站清单

这是全部。正文里写死的主机都在下表；有镜像域名是变量拼出来的（如 `gcore.jsdelivr.net`），`grep` 抓不到，以这张表为准。

| 域名 | 什么时候访问 | 传过去什么 | 怎么关掉 |
|---|---|---|---|
| `api.github.com` | 检查更新、拉技能索引、反馈里选「公开到仓库」时开 issue | 只是一个 GET；开 issue 时带你在对话框里写的内容 | 不检查更新、不点反馈 |
| `github.com` | 下载唤醒词 / 语音模型 release（先试 `gh-proxy.com` / `ghfast.top` 镜像，失败回退本体） | GET 文件，不带任何标识 | 不下载语音模型 |
| `luwi.dpdns.org` | 官网登录、酒馆签到、朗读取临时令牌（`/api/edge-token`）、反馈投递（`/feedback`） | 登录令牌 / 朗读的那段文字 / 反馈正文 | 不登录、不用「朗读」、不点反馈 |
| `hf-mirror.com`、`huggingface.co` | 下载语音识别与唤醒词模型 | GET 文件，不带任何标识 | 不下载模型（不使用语音） |
| `api.open-meteo.com`、`geocoding-api.open-meteo.com` | 自动化的「天气」条件 | 城市名或经纬度 | 不做带天气条件的排期 |
| `api.openai.com` | **只有**你自己在设置里填了 OpenAI 的 key，并用它来对话或朗读 | 你的请求正文 | 不填 OpenAI key（DeepSeek 走你自己的 key，直连服务商） |
| `api.deepseek.com` | **只有**你选了「DeepSeek 官方语音」（朗读回答，`POST /v1/tools/tts`）或「DeepSeek 官方语音输入」（听你说话，`POST /v1/tools/asr`）这两档 | 朗读那段稿子，或**那一整段录音**（16 位 PCM wav，≤120 s 一片）；令牌由宿主带上，应用里没有它 | 换成系统 / 本地 / Edge 朗读，或把语音输入换回本地模型（设置 → 唤醒 → 语音输入） |
| `fastly.jsdelivr.net`、`cdn.jsdelivr.net`、`gcore.jsdelivr.net`、`gh-proxy.com`、`ghfast.top` | 插件索引、应用技能索引、语音模型 release 的镜像 | GET 文件 | 不装插件 / 不下载 |
| `mirrors.aliyun.com` | 内置 Alpine 根文件系统（`lw_linux` 沙盒） | GET 文件 | 不用终端沙盒 |
| `127.0.0.1` | 本机的 dsh 宿主与界面之间的通信 | 不出设备 | — |
| 云端 OCR（默认关） | 只有你在设置里打开「云 OCR」，并且读的是**你自己用 `+` 从系统选择器挑过的那一份**图片 / PDF / Word / PPT / Excel 时，才走 `POST /v1/tools/ocr`（令牌由宿主带上，应用里没有它） | 那一份文件的原字节（图压成 JPEG，≤12 MB）；读屏（`lw_ocr`、连续帧、虚拟屏截图）**永远**不会走到这条路上；拖放进页面 / 页面自己读成 base64 落盘的那几份也不走到这条路上 | 关掉「云 OCR」（设置 → 特权通道 → OCR）；关了就是一次请求都不发 |

### 读屏这条路的双口径（2026-11-15 钉死）

屏幕是唯一「看一眼就等于交出一整屏内容」的东西，所以单人单列一张表：左边是内容，中间是它在什么情况下被读到，右边是它会不会离开设备。

| 内容 | 什么情况下读到 | 会不会离开设备 |
|---|---|---|
| 屏幕画面（`lw_ocr`、连续帧、虚拟屏截图） | 你或她读屏时在本机取帧 | **不会**，只在应用进程里过模型，不落盘、不外发 |
| 认出来的文字与分数 | 同一次读屏，`lw_ocr` 的答案 | 不会，只回给本机的 dsh 宿主；进了对话才走你填的那家模型服务商 |
| 挑过的那一份上传（默认关） | 你打开「云 OCR」后，用 `+` 从系统选择器挑进来的那一份去读（`lw_ocr source=upload`） | **只有这一份**会出设备：字节交给本机宿主，由宿主带上令牌打官方。两道闸：**只有系统选择器交回来的那一份**才记进「挑过」台账（页面拖放 / `<input type=file>` 兜底落进 `lw-in/` 的那几份不记，只作附件），台账只在特权进程的内存里；开关那一格也由特权进程自己持（应用连接时与设置里切换时推过去，没推过按关）。没挑过的一律拒 → 关掉开关，或者不打开那一份 |

几个容易误认的字符串，**不是请求**：

- `www.w3.org` —— SSML 的 XML 命名空间常量（`app/src/main/java/io/github/yuloong07star/luwi/tool/LwEdgeSpeech.kt`）
- `hapjs.org`、`doc.quickapp.cn` —— 快应用的 deeplink 前缀与注释（`channel/QuickAppCapability.kt`）
- `example.com`、`lw.local` —— 示例地址与本地域名（`channel/PrivilegedBridge.kt`、`plugin/PluginBoundaries.kt`）
- `developer.android.com`、`d.android.com` —— 备份 / keep 规则的文档链接（`res/xml/backup_rules.xml`、`res/xml/data_extraction_rules.xml`、`keepRules/rules.keep`）
- `stuk.github.io` —— `assets/web/lw-office.js` 里 SheetJS 的文档链接
- `codeload.github.com` —— 构建期 `CMakeLists.txt` 拉源码用，不进 APK 运行期

## 三、权限

`app/src/main/AndroidManifest.xml` 里一共 **62 条**（源码口径）。装到设备后构建链会再自动追加 2 条（`…DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` 和 Shizuku 的 `moe.shizuku.manager.permission.API_V23`），`dumpsys package` 能看到 **64 条**。它们不是开箱就在用，而是「快捷指令能覆盖到哪儿」的边界——哪条你没授，对应的指令就会直接失败并说清原因，不会静默降级。

| 组 | 干什么用 | 谁会用到 |
|---|---|---|
| 无障碍（服务，不是普通权限） | 读控件树、按名字点、读文字 | 所有「帮我点一下 / 看看屏幕上有什么」 |
| 短信、通话记录、联系人、日历 | 查短信、发短信、打电话、看日历 | 你明确要求时，或你建的排期 |
| 位置、相机、麦克风、前台服务 | 定位、拍照、录音、后台常驻 | 同上 |
| 存储、`QUERY_ALL_PACKAGES`、`MANAGE_EXTERNAL_STORAGE` | 读文件、列出已装应用、终端沙盒读写 | 文件类指令、终端、外部工具 |
| 网络与 Wi-Fi 状态 | 上面那张出站表 | — |
| `WRITE_SECURE_SETTINGS` 等系统级 | **只能**通过 Shizuku / root 通道，应用本身拿不到 | 改系统开关（需要你自己装 Shizuku 并授权） |

在系统设置里随时可以收回任意一条；收回后对应能力会报错，不影响其他能力。

## 四、数据存在哪儿

全部在应用私有目录，别的应用读不到：

```
/data/data/io.github.yuloong07star.luwi/
├── files/dsh-home/     会话、记忆库、人格与预设、插件、技能、模型、你的 API Key
├── files/host/         宿主（Node + dsh）本体
└── shared_prefs/       设置项
```

- 没有云同步。会话不上传，除非你自己把某段对话复制出去。
- **自动备份会绕开这些目录**：`res/xml/backup_rules.xml` 和 `data_extraction_rules.xml` 里排除了 `dsh-home/.credentials.yaml`（含 API Key）、`dsh-home/sessions`、`dsh-home/lw`、`dsh-home/memory` 与 `files/ocr`，所以手机自带的云备份不会替你把这些送出去；换机直传只带会话，凭据仍然要重新登录。
- **明文只走本机与局域网**：自建接口地址、同步对端地址填 `http://` 时，只放行 `127.x` / `localhost` / `10.x` / `172.16–31.x` / `192.168.x`，公网域名必须用 `https://`，否则保存时就会提示。
- **卸载即全部删除**。注意：GitHub 上发布的是 debug 签名包，换签名（比如自己重新编译）必须卸载重装，数据会一起没了。
- 「局域网访问」如果打开，只在你自己的 Wi-Fi 内、由你手动开、带一次性令牌；关掉就断。

## 五、你可以自己验

```bash
# 1. 出站清单是不是这一份（assets 里第三方 JS 的注释 URL 不算）
grep -rn 'https://' --include='*.kt' --include='*.xml' app/src/main

# 2. 包里有没有第三方统计 SDK
grep -rniE 'firebase|bugly|umeng|sentry|appsflyer|adjust|mixpanel|amplitude' app/build.gradle.kts

# 3. 跑起来以后，这个 uid 到底往外发了多少
adb shell dumpsys netstats detail | grep -A2 'io.github.yuloong07star.luwi'

# 4. 签名与可调试位
apksigner verify --print-certs app-debug.apk
aapt2 dump badging app-debug.apk | grep -i debuggable
```

发现和本文不符的地方，直接开 issue 说一声，我们按实际情况改这份文档——**以代码为准，不以说法为准**。

## 变更记录

| 日期 | 改动 |
|---|---|
| 2026-11-12 | 首版：出站清单、权限分组、本机数据位置、自证方法 |
| 2026-11-13 | 按实测校正：补 `github.com` 下载源、grep 口径、权限 62/64 说明、注释型字符串 |
| 2026-11-15 | 出站表补一行 OCR 的云端档（未启用）；新增「读屏这条路的双口径」一表，逐条写清画面 / 文字 / 云端识别 |
