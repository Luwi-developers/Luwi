# 端侧 OCR

> 来源: Luwi/AGENTS.md（原件 archive/docs/agents-legacy-20261129/luwi-AGENTS.md） ## 端侧 OCR（2026-11-29 迁出, 正文逐字未改）
> 家: 本文是正本; `AGENTS.md` 只留红线与指针, 细节别搬回去
> 用途: QNN EP、batch、框过滤、recMs 口径

## 端侧 OCR

- **fp16 是前提**; NPU 走 ORT QNN EP **设备上 JIT 编译**, 预编译 context binary 输出常数图别走;
  `libQnnHtpPrepare.so` (70 MB) 必须随包
- **NPU 标签说真话**: `backend = NPU` 只说明 EP 被收下; 判据三件 `strict` / `fastrpc` / `probe`, 显示 `NPU (SOC)` /
  `NPU (SOC) 混跑` / `CPU`
- **rec 用 batch 8** (`build-models.ps1` 缺省); 模型 batch 维与输入一起钉死
- **det 640→960 与更大都没采用** (字数不变、更慢)
- **图标按形状丢, 不抬分数线**: 近方形 (两边差 < 长边 0.35) + 长边 < 屏长边 9% + 分数 < 0.85; **同行重复框收掉**
  (`BOX_OVERLAP = 0.6`); 只有符号的框丢; 长行只在宽高比 > 10 才切段 (重叠 12 px)
- **`recMs` 是总时间**不是每行平均; **熄屏是静默失败**, 答案必带 `screen: on|dozing|off`
- 调试图只在 `debug=true` 时写, `lw_wait_text` 350 ms 轮询里一次都不写

## 云端那一档（2026-11-29 收窄, 2.8.1 #56）

- **记账只认系统选择器那两条**: 门户 `+` (`PortalBridge.stashPicked`) 与球 `+` (`PickMediaActivity`) 落盘时传
  `LwIn.Origin.PICKER`, 于是那句 `pickRemember` 才发出去; `portalStash`(页面递 base64 / 拖放 / 兜底)传
  `Origin.STASH`, **落盘但不上账**, 只作附件 —— 页面由宿主服务, 同 uid 的代码能让那页 JS 递任何一张图
- **`LwIn.put` 的来源参数必填**, 不给缺省值: 新加一条落盘的路必须当场表态; 判据 `check-ocr-npu` 的 B7 数
  `LwIn.put(` 与 `Origin.xxx)` 各三条
- **开关由特权进程自己持** (`OCR_SWITCH` / `setCloudSwitch`): 应用只在**通道连接建成** (`PrivilegedChannel.pushCloudSwitch`)
  与**设置里翻那一格**时推; `OCR_ADMIT` 报文里的老那一格读掉但不认。进程重启 = 没推过 = 关,
  下一次连接会推回来; 推送失败只 `Lw.w`, 云端退回本地
- **不读 `$DSH_HOME/lw/ocr.json`**: 那个目录在应用沙盒里 (`filesDir/dsh-home`), Shizuku 那条路跑 uid 2000 读不到,
  只有 root 读得到 —— 不能拿它当唯一来源
- 台账仍在特权进程内存里, 重启即清空 (重启后要重挑一次); 记账口没收窄之前, "同 uid 伪造不了凭证"那句话不成立,
  把"挑过"做成特权进程自己能认的凭证要靠一次性密钥签名 (密钥不落盘), 那是后续设计

## 增量读屏（2.8.2, HELIOS 两刀）

- **`region` 只读一块**: `lw_ocr` 带 `region: {x, y, width, height}` 时桥按屏自己的像素裁, 认完把每个框
  平移回整屏坐标, `lw_tap` 不用换算; 越界收进屏内, 宽或高不到 8 px / 字段缺一个就整块退回全屏
  (宁可慢一次也不猜); 报里多 `regionX` / `regionY`, `width` / `height` 仍报整屏, 方便对账
- **同屏不重算**: 身份是 `来源 | 屏号 | 整图指纹 | maxLines | minScore | route` 六项, 全同就回上次那几行,
  跳过 det 与 rec; **指纹算整张图不采样** (采样会漏掉只改一行的情况, 把旧文字当新屏幕更糟),
  取帧失败时算不出指纹就不写备忘; 命中时 `detMs` / `recMs` / `recTotalMs` 报 `0` 并另给 `cached`,
  不把上次的耗时冒充这一趟
- **`upload` 不进备忘**: 文件内容随时可能被换掉, 指纹只算屏幕
- **基线**: `docs/helios-baseline.md` 第六节 (官方 2.8.1 三组读数: 微信 756/651 ms, 美团 817 ms,
  支付宝 134 控件) 与第七节 (2.8.2 出来怎么复跑、预期方向、没变快先查哪三件)
- **判据**: `tools/check-ocr-region.mjs` 23 条、`tools/check-ocr-memo.mjs` 15 条
