# 2.8.2 发版闸 · 真机读数（2026-12-19）

> 候选: `main` = `34296ee1`（PR #255、#256 已合并）
> 冻结包: `archive\releases\Luwi-2.8.2-frozen-20261219.apk`
> versionCode 23 / versionName 2.8.2
> 设备: OJZD5D6TMNSKFYHM（Redmi 22041216C / Android 14 / HyperOS, 1080x2460）

## 整包装机与 host

- [测试环境] 真机 - Redmi 22041216C / Android 14
- 23:34 `lw-install.ps1` 覆盖安装签好 lineage 的 2.8.2 release 包，`dumpsys package` 读到 `versionCode=23 minSdk=33 targetSdk=37`、`versionName=2.8.2`
- 23:35 `logcat: DshHost : dsh web: http://127.0.0.1:3080/?token=…` host 就绪；无障碍 listed + bound；通知使用权 listed
- 截图 `shots/2026-12-19-OJZD5D6TMNSKFYHM-2.8.2-release.png` 显示 Luwi 门户正常渲染

## DSH 0.3.0-rc.4 与随包插件

- [测试环境] 真机 - Redmi 22041216C / Android 14
- `logcat: custom-mode: 声明式注册表同步完成 —— 目标 1 个助手，成功 1 个（custom）`
- `logcat: session-sync: runner=luwi-bridge ... plugin=luwi-dsh-sync v=0.4.8`
- `logcat: DshHost : dsh web: http://127.0.0.1:3080/?token=…`；`/api/dsh-mneme/list?limit=1 -> 200`
- 判据 check-host-patches `11/11`、check-bundled-plugins `20/20`；DSH build:artifacts `8/8`、build:check `2/2`

## 门户、头像、菜单、浮标与通知

- [测试环境] 真机 - Redmi 22041216C / Android 14
- 截图 `shots/2026-12-19-OJZD5D6TMNSKFYHM-more-menu-nine.png`：更多菜单九项顺序，无「记录与开发」标题、无「收起」
- 截图 `shots/2026-12-19-OJZD5D6TMNSKFYHM-proactive-panel-transparent.png`：主动对话动作行无灰色底条
- 截图 `shots/2026-12-19-OJZD5D6TMNSKFYHM-settings-home-avatar-match.png` 与 `shots/2026-12-19-OJZD5D6TMNSKFYHM-avatar-page-match.png`：设置两处头像与门户默认图标一致
- 截图 `shots/2026-12-19-OJZD5D6TMNSKFYHM-backend-ball-menu-top.png`：后台浮标菜单「回到前台」在「虚拟屏」上方
- 判据 check-ball-menu、check-ball-reply、check-lw-out、check-luwi-portal、check-proactive、check-router 全过；单测 OutNotifyTest / BallTest 通过

## 签名与覆盖安装

- [测试环境] 真机 - Redmi 22041216C / Android 14
- `lw-sign-release.ps1`：PASS 验签 v3 / PASS 证书 CN=Luwi Release / PASS 升级链 lineage: CN=Android Debug -> CN=Luwi Release / PASS 没有 application-debuggable
- 覆盖安装成功：从 debug 包 `versionCode=22` 直接安装到 `versionCode=23`，未卸载、未清数据；截图 `shots/2026-12-19-OJZD5D6TMNSKFYHM-2.8.2-release.png` 显示原有门户与数据仍在
- 冻结包 292,566,375 字节，sha256 `15D5C8B63D868C1A2DC14ACA6FD0D1FD7C5C3E1F91B5B4023F15C6A1A398A70D`
