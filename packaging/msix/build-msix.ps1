# Packs a built release knitbox.exe (and bundled binaries) into an MSIX package.
param(
    [string]$Version = "0.1.0.0",
    [string]$OutDir = "dist-msix",
    [string]$ExePath = "src-tauri\target\release\knitbox.exe"
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $ExePath)) {
    throw "Release binary not found at $ExePath. Run 'npm run tauri build' first."
}

$makeappx = Get-ChildItem "C:\Program Files (x86)\Windows Kits\10\bin" -Recurse -Filter "makeappx.exe" -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match "\\x64\\" } |
    Sort-Object FullName -Descending |
    Select-Object -First 1 -ExpandProperty FullName

if (-not $makeappx) {
    throw "makeappx.exe not found in Windows SDK."
}

$stage = Join-Path $OutDir "stage"
$assets = Join-Path $stage "Assets"
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Path $assets -Force | Out-Null

Copy-Item $ExePath (Join-Path $stage "knitbox.exe")

if (Test-Path "src-tauri\binaries\cloudflared.exe") {
    $binDir = Join-Path $stage "binaries"
    New-Item -ItemType Directory -Path $binDir -Force | Out-Null
    Copy-Item "src-tauri\binaries\cloudflared.exe" (Join-Path $binDir "cloudflared.exe")
}

Copy-Item "src-tauri\icons\StoreLogo.png" (Join-Path $assets "StoreLogo.png")
Copy-Item "src-tauri\icons\Square44x44Logo.png" (Join-Path $assets "Square44x44Logo.png")
Copy-Item "src-tauri\icons\Square150x150Logo.png" (Join-Path $assets "Square150x150Logo.png")

$manifest = Get-Content "packaging\msix\AppxManifest.xml" -Raw
$manifest = $manifest -creplace 'Version="[^"]+"', "Version=`"$Version`""
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText((Join-Path (Resolve-Path $stage) "AppxManifest.xml"), $manifest, $utf8NoBom)

$outMsix = Join-Path $OutDir "KnitBox-$Version-x64.msix"
& $makeappx pack /d $stage /p $outMsix /o
if ($LASTEXITCODE -ne 0) {
    throw "makeappx failed with exit code $LASTEXITCODE"
}

Write-Host "Created MSIX package: $outMsix"
