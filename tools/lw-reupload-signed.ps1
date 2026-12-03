# 把一份「只有新 key、没有 v3 轮换链」的发布包，重签成能覆盖旧版本的那一份，并原地覆盖上传
#
# 2026-12-03 的教训: v2.8.1 的现网资产 (245,095,191 B / sha256 54A90BE0…) 只有 v2 签名,
# 证书是 CN=Luwi Release 550c0499…, 没有 v3 块、也没有 lineage —— 所有停在 2.8.0
# (CN=Android Debug 652084a9…) 的用户装上去只能拿到 INSTALL_FAILED_UPDATE_INCOMPATIBLE,
# 也就是用户说的「签名不一致」。本脚本只做一件事: 对同一份 APK 补上 lineage 再传。
#
# 用法:
#   pwsh -File tools\lw-reupload-signed.ps1 -In Luwi-2.8.1.apk -Tag v2.8.1 -KeystoreDir 'D:\apk\.android'
#   pwsh -File tools\lw-reupload-signed.ps1 -In x.apk -VerifyOnly           # 只验包, 不签不传
#
# 需要的两把钥匙 (都在 -KeystoreDir 里, 不进仓库):
#   旧: debug.keystore.bak-20261123-1913   CN=Android Debug  652084a9…   (2.7.x / 2.8.0 的签名身份)
#   新: luwi-release.jks + luwi-release.properties                     CN=Luwi Release  550c0499…
# 缺任何一把都签不出「能覆盖 2.8.0」的包 —— 脚本会当场停下并说明缺哪把。

param(
    [Parameter(Mandatory = $true)][string]$In,
    [string]$Tag = 'v2.8.1',
    [string]$KeystoreDir = 'D:\apk\.android',
    [string]$AssetName = 'Luwi-2.8.1.apk',
    [string]$Repo = 'Luwi-developers/Luwi',
    [string]$TokenFile = $env:LW_GH_TOKEN_FILE,
    [switch]$VerifyOnly
)

$ErrorActionPreference = 'Stop'
$signScript = Join-Path $PSScriptRoot 'lw-sign-release.ps1'
$checkScript = Join-Path $PSScriptRoot 'lw-release-check.ps1'

$oldKey = Join-Path $KeystoreDir 'debug.keystore.bak-20261123-1913'
$newKey = Join-Path $KeystoreDir 'luwi-release.jks'
$newProps = Join-Path $KeystoreDir 'luwi-release.properties'

function Get-Apksigner {
    $root = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } elseif (Test-Path 'D:\apk\Sdk') { 'D:\apk\Sdk' } else { 'D:\android-sdk' }
    $tools = Join-Path $root 'build-tools'
    if (-not (Test-Path $tools)) { throw "找不到 build-tools: $tools" }
    Get-ChildItem $tools -Directory |
        Sort-Object { [int]($_.Name -replace '\..*$', '') } -Descending |
        ForEach-Object { Join-Path $_.FullName 'apksigner.bat' } |
        Where-Object { Test-Path $_ } |
        Select-Object -First 1
}

function Test-Signing([string]$apk) {
    $apksigner = Get-Apksigner
    if (-not $apksigner) { throw '找不到 apksigner' }
    $verify = & $apksigner verify --verbose --print-certs $apk 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) { throw "验签不通过: $apk`n$verify" }
    $certs = ($verify -split "`r?`n" | Where-Object { $_ -match 'certificate SHA-256 digest:' }) |
        ForEach-Object { ($_ -replace '.*certificate SHA-256 digest:\s*', '').Trim().ToLowerInvariant() }
    $lineage = & $apksigner lineage --in $apk --print-certs 2>&1 | Out-String
    $lineageOk = ($LASTEXITCODE -eq 0) -and ($lineage -match 'Luwi Release') -and ($lineage -match 'Android Debug')

    $bytes = (Get-Item $apk).Length
    $sha = (Get-FileHash -Algorithm SHA256 $apk).Hash.ToLowerInvariant()
    $badging = & (Join-Path (Split-Path $apksigner) 'aapt2.exe') dump badging $apk 2>&1 | Out-String

    [pscustomobject]@{
        Apk        = (Split-Path $apk -Leaf)
        Bytes      = $bytes
        Sha256     = $sha
        V2         = [bool]($verify -match 'APK Signature Scheme v2\): true')
        V3         = [bool]($verify -match 'APK Signature Scheme v3\): true')
        Signers    = ([regex]::Match($verify, 'Number of signers:\s*(\d+)')).Groups[1].Value
        MinSdk     = ([regex]::Match($badging, "sdkVersion:'(\d+)'")).Groups[1].Value
        CertList   = ($certs -join ', ')
        LineageOk  = $lineageOk
        Debuggable = [bool]($badging -match 'application-debuggable')
    }
}

$before = Test-Signing $In
Write-Host '=== 当前这份包 ===' -ForegroundColor Cyan
$before | Format-List

if ($VerifyOnly) {
    if ($before.V3 -and $before.LineageOk -and -not $before.Debuggable) {
        Write-Host '这份包已经带 v3 轮换链, 可以直接发' -ForegroundColor Green
        exit 0
    }
    Write-Host '这份包不能发 (缺 v3 / 缺 lineage / 仍可调试)' -ForegroundColor Red
    exit 1
}

if ($before.V3 -and $before.LineageOk -and -not $before.Debuggable) {
    Write-Host '这份包本来就合格, 不用重签' -ForegroundColor Green
    exit 0
}

foreach ($need in @($oldKey, $newKey, $newProps, $signScript)) {
    if (-not (Test-Path $need)) {
        Write-Host "缺: $need" -ForegroundColor Red
        Write-Host '两把钥匙缺一把就签不出「能覆盖 2.8.0」的包, 先补文件再跑' -ForegroundColor Yellow
        exit 1
    }
}

# 重签产物按**资产名**落盘: `gh release upload` 用文件名做资产名, 名字不对就换不掉现网那份坏包
$outDir = Join-Path $env:TEMP 'lw-reupload'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$out = Join-Path $outDir $AssetName
Write-Host "=== 重签 -> $out ===" -ForegroundColor Cyan
& pwsh -NoProfile -File $signScript -In $In -Out $out -KeystoreDir $KeystoreDir
if ($LASTEXITCODE -ne 0) { throw '重签失败, 已中止 (没有上传任何东西)' }

$after = Test-Signing $out
Write-Host '=== 重签之后 ===' -ForegroundColor Cyan
$after | Format-List

$problems = @()
if (-not $after.V3) { $problems += 'v3 签名块缺失' }
if (-not $after.LineageOk) { $problems += 'lineage 里没有同时出现新旧两把证书' }
if ($after.Debuggable) { $problems += '仍带 application-debuggable' }
if ($after.MinSdk -ne '33') { $problems += "minSdk 不是 33: $($after.MinSdk)" }
if ($problems.Count -gt 0) {
    Write-Host ('不能上传: ' + ($problems -join ' / ')) -ForegroundColor Red
    exit 1
}

$token = if ($TokenFile -and (Test-Path $TokenFile)) { (Get-Content $TokenFile -Raw).Trim() } else { '' }
if ($token -eq '') {
    Write-Host "没有 token ($TokenFile), 跳过上传。手动传:" -ForegroundColor Yellow
    Write-Host "  gh release upload $Tag `"$out`" --repo $Repo --clobber"
    exit 0
}

Write-Host "=== 覆盖上传 $AssetName 到 $Tag ===" -ForegroundColor Cyan
$env:GH_TOKEN = $token
gh release upload $Tag $out --repo $Repo --clobber
if ($LASTEXITCODE -ne 0) { throw '上传失败' }

Write-Host '=== 回读远端资产再验一次 ===' -ForegroundColor Cyan
$tmp = Join-Path $env:TEMP ("lw-asset-" + [guid]::NewGuid().ToString('N') + '.apk')
$url = "https://github.com/$Repo/releases/download/$Tag/$AssetName"
Invoke-WebRequest -Uri $url -OutFile $tmp -UseBasicParsing
$remote = Test-Signing $tmp
$remote | Format-List
Remove-Item $tmp -Force

if (-not ($remote.V3 -and $remote.LineageOk)) {
    Write-Host '远端回读仍不合格, 立刻回滚说明里的 sha 并重来' -ForegroundColor Red
    exit 1
}

Write-Host '=== 说明里要同步的数字 ===' -ForegroundColor Cyan
Write-Host ("字节: {0}" -f $after.Bytes)
Write-Host ("sha256: {0}" -f $after.Sha256.ToUpperInvariant())
Write-Host '提交说明里请写: 2.8.1 r3 = 补上 v3 轮换链, 2.8.0 可直接覆盖安装, 数据不丢'
exit 0
