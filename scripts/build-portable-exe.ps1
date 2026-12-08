$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $PSScriptRoot
$DistDir = Join-Path $Root 'dist'
$BuildDir = Join-Path $Root 'build'
$ReleaseDir = Join-Path $Root 'release'
$DistZip = Join-Path $BuildDir 'dist.zip'
$LauncherCs = Join-Path $BuildDir 'LedgerBridgeLauncher.cs'
$IconFile = Join-Path $BuildDir 'ledgerbridge.ico'
$OutExe = Join-Path $ReleaseDir 'LedgerBridge.exe'

if (-not (Test-Path (Join-Path $DistDir 'index.html'))) {
    throw "dist/index.html not found. Run 'npm.cmd run build' first."
}

New-Item -ItemType Directory -Force -Path $BuildDir, $ReleaseDir | Out-Null
if (Test-Path $DistZip) { Remove-Item -Force $DistZip }

Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($DistDir, $DistZip, [System.IO.Compression.CompressionLevel]::Optimal, $false)

$Csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $Csc)) {
    throw "csc.exe not found at $Csc"
}

& $Csc /nologo /optimize+ /platform:anycpu /target:winexe `
    "/win32icon:$IconFile" `
    "/resource:$DistZip,dist.zip" `
    /r:System.dll `
    /r:System.Drawing.dll `
    /r:System.IO.Compression.dll `
    /r:System.Web.Extensions.dll `
    /r:System.Windows.Forms.dll `
    "/out:$OutExe" `
    "$LauncherCs"

if ($LASTEXITCODE -ne 0) {
    throw "csc.exe failed with exit code $LASTEXITCODE"
}

$exeInfo = Get-Item $OutExe
$kb = [math]::Round($exeInfo.Length / 1024.0, 1)
Write-Host "Built single click-and-run executable: $OutExe ($kb KB)"
