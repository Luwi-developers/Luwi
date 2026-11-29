# Luwi\tools（判据 / 构建 / 推送脚本）

改 `tools\` 下任何脚本时自动加载。构建与推送的完整口径在 `..\docs\rules\构建与推送.md`;
`README.md` 是分组总表。

## 命名与形状（`check-tools.mjs` 的三条, 跑它就等于跑这份约定）

- **前缀决定归类**: `lw-` 设备与工作流 / `check-` 静态校验 / `pack-` `zip-` `push-` `gen-` `make-` `vector-`
  `apk-` `host-` 构建与产物; 子目录 `lw-device/` `ocr/` 不按前缀管
- **开头 40 行里必须有用法段**（`用法:` / `跑法:` / `usage:`）—— 半年后还调得动它靠这一条
- **`D:\apk` 根下不许新开目录**: 临时产物 `.lwtmp\`, 日志 `logs\`, 归档 `archive\`; 白名单在
  `check-tools.mjs` 的 `ALLOWED_ROOT_NAMES`（加目录要同时改它）

## 判据脚本（`check-*.mjs`）的写法

- **条数有下限**: 每份判据的通过条数写死在脚本里（`check-host-plugin` 的工具数、`check-lw-out` 的 180 条…）,
  只许涨; 降条数等于放宽, 别顺手改
- **纯函数真跑**: 界面与流程的算术抽成纯函数（`ScreenRoster` / `PortalCrop` / `orderTimeline` / `historyRows`…）,
  判据直接 `import` 那些函数跑真值表; 不靠截图, 不靠人眼
- **读数只来自脚本输出**: 回执里的数字必须能指回某条命令; 不编、不四舍五入、不写"已验证"
- 门外/失败路径也要有判据（`check-terminal` 的"沙盒终端已下线"、`check-luwi-portal` 的"没有 `termBack`"）

## 几个入口脚本的分工

- **装机只有一条路**: `lw-install.ps1`（流式 → 失败退"推上去 + `pm install -i`" → 回写无障碍与通知 → 等 `dsh web:` 就绪）;
  MIUI 拒装先 `KEYCODE_HOME` 放后台, 2026-11-20 起**不带 `-i` 的 `adb install -r -t` 一次就过**
- **解锁**: `lw-unlock.ps1`（`swipe` → `swipeLow` → `keypad` 轮换; 密码页是黑屏, 只认 `dumpsys window` 的
  `isKeyguardShowing`; 注入那条已删）
- **出 host 树**: `pack-host.mjs`（含末尾裁剪与原生崩溃自动补跑一次）; **推送**: `push-remote.mjs` 先 `git push`,
  不通才落 `lw-api-push.ps1`; `RemoteRef` 一律写全名 `refs/remotes/luwi/main`
- **工位备件**: 新 worktree 里 `jniLibs` 是空的（24 个 `.so` 不进历史）, 不补就打出没有 `libnode.so` 的包

## 交付纪律

- **判据红不许提交; 没有提交就不要写 DONE**
- 改动只落在落点里; 不 `git push`、不开 PR、不合并、不打 tag（除非主人点名）
- 跑不了全量就写明哪几条没跑、为什么; 不许把"没跑"写成"通过"
