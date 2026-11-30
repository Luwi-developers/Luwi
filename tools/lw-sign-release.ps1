# 给 release 包补上签名轮换链 (v3 lineage: 旧 debug key -> 新 release key)
#
# **2026-11-30 主人的口径**: 「以后打包必须要以能给之前版本覆盖安装为前提打包, 其它规则在此之下」。
# 所以每一版发出去之前, 除了 build.gradle 给的那次签名, 还要再补一道**带 lineage 的重签** ——
# 只带新 key 的包在还停在旧 key 的机器上装不上 (报签名不一致, 得卸载重装, 数据全丢)。
#
# 做法 (apksigner 的两步, 顺序不能反):
#   ① rotate:  用旧 key + 新 key 生成 SigningCertificateLineage (`$DSH_HOME` 之外, 落 .android\luwi-lineage.bin)
#   ② sign:    双签名者 —— 旧 key 签 v1/v2 那一档, 新 key 签 v3 并挂 lineage
#      (只给新 key 的话 apksigner 会报 "oldest signer missing"; 那条限制正是"覆盖安装"要的)
#
# 用法:
#   pwsh -File D:\apk\Luwi\tools\lw-sign-release.ps1                          # 签 app-release.apk, 原地替换
#   pwsh -File D:\apk\Luwi\tools\lw-sign-release.ps1 -In x.apk -Out y.apk     # 指定出入
#   pwsh -File D:\apk\Luwi\tools\lw-sign-release.ps1 -RenewLineage            # 强制重算 lineage
#   pwsh -File D:\apk\Luwi\tools\lw-sign-release.ps1 -VerifyOnly              # 只验不签
#
# 退出码: 0 = 签好且验签通过 (v3 + lineage 两把证书 + 没有 application-debuggable), 1 = 红

param(
    [string]$In = 'D:\apk\Luwi\app\build\outputs\apk\release\app-release.apk',
    [string]$Out = '',
    [string]$KeystoreDir = 'D:\apk\.android',
    [switch]$RenewLineage,
    [switch]$VerifyOnly
)

$ErrorActionPreference = 'Stop'

$oldKeystore = Join-Path $KeystoreDir 'debug.keystore.bak-20261123-1913'   # CN=Android Debug (2.7.x/2.8.0 用的那把)
$newKeystore = Join-Path $KeystoreDir 'luwi-release.jks'                   # CN=Luwi Release (2.8.1 起)
$lineage = Join-Path $KeystoreDir 'luwi-lineage.bin'
$props = Join-Path $KeystoreDir 'luwi-release.properties'

$apksigner = Get-ChildItem 'D:\apk\Sdk\build-tools' -Directory |
    Sort-Object { [int]($_.Name -replace '\..*$', '') } -Descending |
    ForEach-Object { Join-Path $_.FullName 'apksigner.bat' } |
    Where-Object { Test-Path $_ } |
    Select-Object -First 1
if (-not $apksigner) { throw '找不到 apksigner (D:\apk\Sdk\build-tools)' }

$aapt2 = Join-Path (Split-Path $apksigner) 'aapt2.exe'

# 新 key 的口令从 properties 读 (不进仓库, 与 build.gradle.kts 同一份来源)
$storePass = ''
$keyAlias = 'luwi-release'
if (Test-Path $props) {
    foreach ($line in Get-Content $props) {
        if ($line -match '^\s*storePassword=(.+)$') { $storePass = $matches[1].Trim() }
        if ($line -match '^\s*keyAlias=(.+)$') { $keyAlias = $matches[1].Trim() }
    }
}
if ($storePass -eq '') { throw "读不到新 key 的口令: $props" }

function Assert-Apk([string]$path) {
    $problems = @()

    $verify = (& $apksigner verify -v --print-certs $path 2>&1 | Out-String)
    if ($verify -match 'Verified using v3 scheme \(APK Signature Scheme v3\): true') {
        Write-Host '  PASS 验签 v3'
    } else {
        $problems += '没有 v3 签名'
    }
    if ($verify -match 'CN=Luwi Release') { Write-Host '  PASS 证书 CN=Luwi Release' } else { $problems += '证书不是 CN=Luwi Release' }

    $line = (& $apksigner lineage --in $path --print-certs 2>&1 | Out-String)
    if ($line -match 'CN=Android Debug' -and $line -match 'CN=Luwi Release') {
        Write-Host '  PASS 升级链 lineage: CN=Android Debug -> CN=Luwi Release'
    } else {
        $problems += 'lineage 不是「旧 debug key -> 新 release key」'
    }

    if (Test-Path $aapt2) {
        $badging = (& $aapt2 dump badging $path 2>&1 | Out-String)
        if ($badging -match 'application-debuggable') { $problems += '包里带 application-debuggable' } else { Write-Host '  PASS 没有 application-debuggable' }
        if ($badging -match "versionCode='(\d+)'") { Write-Host "  读数 versionCode=$($matches[1])" }
        if ($badging -match "versionName='([^']+)'") { Write-Host "  读数 versionName=$($matches[1])" }
    }

    if ($problems.Count -gt 0) {
        Write-Host "  FAIL $($problems -join ' / ')" -ForegroundColor Red
        return $false
    }
    return $true
}

Write-Host "lw-sign-release: $In" -ForegroundColor Cyan

if ($VerifyOnly) {
    $ok = Assert-Apk $In
    if (-not $ok) { exit 1 }
    Write-Host '  全过' -ForegroundColor Green
    exit 0
}

if (-not (Test-Path $In)) { throw "找不到 APK: $In" }
if (-not (Test-Path $oldKeystore)) { throw "找不到旧 key: $oldKeystore (2.8.1 之前那把 CN=Android Debug)" }
if (-not (Test-Path $newKeystore)) { throw "找不到新 key: $newKeystore" }

if ($RenewLineage -or -not (Test-Path $lineage)) {
    Write-Host '  生成 lineage ...'
    & $apksigner rotate --out $lineage `
        --old-signer --ks $oldKeystore --ks-key-alias 'androiddebugkey' --ks-pass 'pass:android' --key-pass 'pass:android' `
        --new-signer --ks $newKeystore --ks-key-alias $keyAlias --ks-pass "pass:$storePass" --key-pass "pass:$storePass" 2>&1 |
        Out-Null
    if (-not (Test-Path $lineage)) { throw "lineage 没生成出来: $lineage" }
    Write-Host "  lineage -> $lineage ($((Get-Item $lineage).Length) 字节)"
}

$target = if ($Out -ne '') { $Out } else { $In }
$tmp = "$target.signed.tmp"

Write-Host '  重签 (旧 key 签 v1/v2, 新 key 签 v3 + lineage) ...'
& $apksigner sign `
    --ks $oldKeystore --ks-key-alias 'androiddebugkey' --ks-pass 'pass:android' --key-pass 'pass:android' `
    --next-signer --ks $newKeystore --ks-key-alias $keyAlias --ks-pass "pass:$storePass" --key-pass "pass:$storePass" `
    --lineage $lineage `
    --in $In --out $tmp 2>&1 | Where-Object { $_ -match 'Exception|Error' } | ForEach-Object { Write-Host "  $_" -ForegroundColor Red }
if (-not (Test-Path $tmp)) { throw '重签没产出文件' }

Move-Item $tmp $target -Force

$ok = Assert-Apk $target
if (-not $ok) { exit 1 }
Write-Host "  签好: $target ($((Get-Item $target).Length) 字节)" -ForegroundColor Green
exit 0
