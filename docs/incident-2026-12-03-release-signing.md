# 事故记录: v2.8.1 现网包没有 v3 轮换链, 老用户升级一律失败

> 2026-12-03 · 用户反馈「2.8.0 更新 2.8.1 提示签名不一致」· 结论: 包的问题, 不是用户手机的问题

## 一、事实 (apksigner 实测, 两个都是官网现网资产)

| 包 | 字节 / sha256 | v2 | v3 | 证书 | lineage |
| :-- | :-- | :-- | :-- | :-- | :-- |
| `Luwi-2.8.0.apk` | 241,340,796 / `BE411842…` | 是 | 否 | `CN=Android Debug`, `652084a9…` | 无 |
| `Luwi-2.8.1.apk` (r2, 现网) | 245,095,191 / `54A90BE0…` | 是 | **否** | `CN=Luwi Release`, `550c0499…` | **无** |

```
$ apksigner lineage --in Luwi-2.8.1.apk --print-certs
The provided APK does not contain a valid V3 nor V3.1 signature block.
```

两把证书完全不同, 又没有轮换链 → 停在 2.8.0 的用户装 2.8.1 必得
`INSTALL_FAILED_UPDATE_INCOMPATIBLE` (界面上就是「签名不一致」)。

## 二、成因

r2 是「新 release key 直接 `apksigner sign`」出来的, 没有走
`tools/lw-sign-release.ps1` 里的 `rotate` + 双签名者 + `--lineage`。

对得上的旁证:

- 发布账里 20261122 / 20261130 / 20261201 三条都写了 lineage, 只有 r2 这一条把 lineage 半句漏了
- 包里是 v3 **整段缺失**(不是链指错), 典型的手工单签
- 同一晚资产被 clobber 过三次 (245,089,574 → 245,110,054 → 245,095,191), 说明现场在反复重来
- `tools/lw-release-check.ps1` 的「升级链」档能拦住这种包 —— 说明这一版没对**最终上传的那份文件**跑闸

## 三、五分钟解封 (不需要任何钥匙)

把**上一版含 lineage 的包**重新 clobber 上去即可: `Luwi-2.8.1-frozen-20261201.apk`
(245,110,054 字节 / sha256 `d8035ad7305154e3b23b36471648b6eb008829d6d51ac9998818578cb2077795`,
发布账记载带 `V3.0 CN=Luwi Release + lineage CN=Android Debug -> CN=Luwi Release`)。

```bash
# gh release upload 用**文件名**做资产名, 没有 --name 这个 flag: 先改名再传
cp Luwi-2.8.1-frozen-20261201.apk Luwi-2.8.1.apk
gh release upload v2.8.1 Luwi-2.8.1.apk --repo Luwi-developers/Luwi --clobber
```

代价: 图片选完发不出去那个 bug (#209 修的) 会回来。**但装得上比重装丢数据重要** ——
先把人解封, 再出 r3 把修复和 lineage 一起带上。

## 四、正确修法 (要两把钥匙)

```powershell
# 钥匙目录里必须有三份: luwi-release.jks / luwi-release.properties / debug.keystore.bak-20261123-1913
pwsh -File tools\lw-reupload-signed.ps1 -In Luwi-2.8.1.apk -Tag v2.8.1 `
  -KeystoreDir 'D:\apk\.android'
```

这条脚本做四件事: 走 `lw-sign-release.ps1` 重签 (rotate + 双签名者 + lineage) →
验 v3 / signers=2 / lineage 两把证书 / minSdk 33 / 不带 debuggable → `--clobber` 上传 →
**回读远端资产再验一遍**。缺任何一份钥匙就直接停, 不会传半成品。

两把钥匙缺一不可:

- 旧: `debug.keystore.bak-20261123-1913` (`CN=Android Debug`, `652084a9…`) —— lineage 的根
- 新: `luwi-release.jks` + properties (`CN=Luwi Release`, `550c0499…`)

**旧 key 一旦丢失, 就再也签不出能覆盖 2.8.0 及更早的包** —— 那条链上所有用户只能卸载重装
(卸载会带走 `files/dsh-home`: 会话 / 凭据 / 设置)。所以旧 key 的备份比新 key 更要紧。

## 五、别再发生

- `.github/workflows/release-asset-signing.yml` (本 PR 新增): release published / edited 时
  **对着 GitHub 上现网那份资产**验 v3 + lineage + 不可调试, 不合格直接红
- 上传前也可以本地跑一遍: `pwsh -File tools\lw-reupload-signed.ps1 -In <apk> -VerifyOnly`
- Release 说明里的字节数与 sha256 必须跟着资产一起改 (本次事故里说明一直写着 `245,089,574` /
  `182296B1…`, 与当时的资产不一致, 用户按说明校验会以为包被篡改; 现已随第七节改成
  `244,245,599` / `ac817348…`)
- GitHub API 的 `asset.size` 在 clobber 之后会滞后 (报 245,110,054), **以下载下来自算的
  sha256 为准**

## 六、用户侧话术

> 2.8.1 的安装包签名打错了, 装不上是我们的问题, 不是你的手机。
> **先不要卸载** —— 卸载会清掉应用里的会话和设置, r3 出来直接覆盖安装就行。
> 已经卸载重装过的朋友, 数据找不回来了, 非常抱歉。

## 七、已执行的无钥匙解封 (2026-12-03 02:20 至 02:35)

在拿到 release key 之前, 先用**带 lineage 的 2.8.1 构建**把坏资产换掉, 让 2.8.0 用户今晚就能升级:

- 备份旧资产: `Luwi-2.8.1-r2-broken.apk`, 245,095,191 字节, sha256 `54a90be0b8526cc3edc5186c41ab521a6ef809e7fd953ffb40a1ade750813155`
- 新资产: 244,245,599 字节, sha256 `ac817348f95c75992846a2d540d89015af6978d117b74f2308998f481c3c0490`, asset id `823493461`
- V3 签名者 `CN=Luwi Release 550c0499…`, lineage `CN=Android Debug 652084a9… -> CN=Luwi Release`
- 回读校验: 从远端重新下载后自算 sha256 一致, `apksigner lineage` 通过, manifest 无 `application-debuggable`
- 副作用: 资产下载计数归零 (删后重传); 内容比 12-01 版早一周, 不含 #209 等修复

r3 出来后按同名 `Luwi-2.8.1.apk` 覆盖即可, 三个方向 (2.8.0 / 现网 r2 / 本次临时包) 都能升上来。

## 八、责任划分 (复盘用, 不针对个人)

分三层看, 别混成一团:

| 层 | 落在哪一环 | 依据 | 该谁补 |
| :-- | :-- | :-- | :-- |
| 直接 | 签名与上传 | 包里 v3 **整段缺失** = 等价于没跑 `--lineage`; 发布账里 20261122 / 20261130 / 20261201 三条都写了 lineage, 唯独 r2 那条漏了这半句 | 打包方 |
| 流程 | 两边都有 | `docs/rules/发布账.md` 的规矩只靠发版前手工执行; 资产上线 32 小时无人复验; 代码侧也没有校验现网资产的 CI | 打包方 + 代码方 |
| 制度 | 已补上 | 本 PR 的 `release-asset-signing.yml`, `lw-reupload-signed.ps1`, 以及本文档 | — |

一句话: **签名那一步漏了一次, 复验这一道闸谁都没有**。

两点补充, 免得以后把话说重:

- 旧 key (`CN=Android Debug`, lineage 的根) 的备份缺失**不在这次责任范围内** —— 从 2.7.x 起就没有把「链根钥匙怎么备份」写进流程, 属历史遗留, 与本次签名操作无关。
- 复盘结论导向流程而不是人: 下次要能够被机器拦住, 而不是靠谁记得住。
