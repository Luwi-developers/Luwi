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
