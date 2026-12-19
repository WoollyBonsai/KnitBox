param(
    [string]$Thumbprint = "",
    [string]$Version = "0.1.0"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

# 1. Ensure cloudflared.exe is staged if installed on host
$targetCf = Join-Path $root "src-tauri\binaries\cloudflared.exe"
if (-not (Test-Path $targetCf)) {
    $sysCf = Get-Command "cloudflared.exe" -ErrorAction SilentlyContinue
    if ($sysCf) {
        New-Item -ItemType Directory -Path (Split-Path -Parent $targetCf) -Force | Out-Null
        Copy-Item $sysCf.Source $targetCf -Force
    } else {
        throw "cloudflared.exe not found in src-tauri\binaries or PATH."
    }
}

# 2. Locate signtool.exe
$signtool = Get-ChildItem "C:\Program Files (x86)\Windows Kits\10\bin" -Recurse -Filter "signtool.exe" -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match "\\x64\\" } |
    Sort-Object FullName -Descending |
    Select-Object -First 1 -ExpandProperty FullName
if (-not $signtool) {
    throw "signtool.exe not found in Windows SDK."
}

# 3. Use provided thumbprint or reuse/create local Authenticode dev cert
if (-not $Thumbprint) {
    $existing = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert -ErrorAction SilentlyContinue |
        Where-Object { $_.Subject -eq "CN=WoollyBonsai" } |
        Sort-Object NotAfter -Descending |
        Select-Object -First 1

    if ($existing) {
        $Thumbprint = $existing.Thumbprint
        Write-Host "Reusing existing code-signing cert: $Thumbprint"
    } else {
        $created = New-SelfSignedCertificate `
            -Type CodeSigningCert `
            -Subject "CN=WoollyBonsai" `
            -FriendlyName "KnitBox Local Signing Cert" `
            -KeyAlgorithm RSA `
            -KeyLength 2048 `
            -HashAlgorithm SHA256 `
            -NotAfter (Get-Date).AddYears(3) `
            -CertStoreLocation "Cert:\CurrentUser\My"
        $Thumbprint = $created.Thumbprint
        Write-Host "Created new Authenticode cert: $Thumbprint"
    }
}

$releaseDir = Join-Path $root "dist-release"
New-Item -ItemType Directory -Path $releaseDir -Force | Out-Null

# Export public .cer (no private key) for optional local trust
$certObj = Get-Item "Cert:\CurrentUser\My\$Thumbprint"
$cerOut = Join-Path $releaseDir "KnitBox-Cert.cer"
Export-Certificate -Cert $certObj -FilePath $cerOut -Force | Out-Null

# 4. Build signed NSIS installer + standalone knitbox.exe via Tauri config override
$overrideCfg = @{
    bundle = @{
        windows = @{
            certificateThumbprint = $Thumbprint
            digestAlgorithm = "sha256"
            timestampUrl = "http://timestamp.digicert.com"
        }
    }
} | ConvertTo-Json -Depth 5

$tempCfgPath = Join-Path $releaseDir "tauri.signing.override.json"
Set-Content -Path $tempCfgPath -Value $overrideCfg -Encoding UTF8

# Set Ed25519 updater private key if present locally
$updaterKey = Join-Path $env:USERPROFILE ".tauri\knitbox.key"
if (Test-Path $updaterKey) {
    $env:TAURI_SIGNING_PRIVATE_KEY = (Get-Content $updaterKey -Raw).Trim()
    $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ""
}

try {
    Write-Host "Building signed Tauri release + NSIS installer..."
    & npm run tauri build -- --config $tempCfgPath
    if ($LASTEXITCODE -ne 0) {
        throw "tauri build failed with exit code $LASTEXITCODE"
    }
} finally {
    Remove-Item $tempCfgPath -ErrorAction SilentlyContinue
}

# 5. Collect standalone exe, sign it, collect NSIS setup.exe, and create portable ZIP
$exePath = Join-Path $root "src-tauri\target\release\knitbox.exe"
$nsisDir = Join-Path $root "src-tauri\target\release\bundle\nsis"
$setupExe = Get-ChildItem $nsisDir -Filter "*-setup.exe" | Sort-Object LastWriteTime -Descending | Select-Object -First 1

$distExe = Join-Path $releaseDir "KnitBox.exe"
Copy-Item $exePath $distExe -Force
& $signtool sign /sha1 $Thumbprint /fd sha256 /tr "http://timestamp.digicert.com" /td sha256 $distExe
if ($LASTEXITCODE -ne 0) {
    throw "signtool standalone exe signing failed with exit code $LASTEXITCODE"
}

if ($setupExe) {
    # Normalize asset filename without spaces so GitHub Release download URLs match verbatim
    $cleanSetupName = "KnitBox-Remote-Client_${Version}_x64-setup.exe"
    Copy-Item $setupExe.FullName (Join-Path $releaseDir $cleanSetupName) -Force
    $sigFile = "$($setupExe.FullName).sig"
    if (Test-Path $sigFile) {
        Copy-Item $sigFile (Join-Path $releaseDir "${cleanSetupName}.sig") -Force
        $sigText = (Get-Content $sigFile -Raw).Trim()
        $setupBytes = (Get-Item $setupExe.FullName).Length
        $latestJson = @{
            version = $Version
            notes = "KnitBox - Remote Client v$Version release"
            size = $setupBytes
            pub_date = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
            platforms = @{
                "windows-x86_64" = @{
                    signature = $sigText
                    url = "https://github.com/WoollyBonsai/KnitBox/releases/download/v$Version/$cleanSetupName"
                }
            }
        } | ConvertTo-Json -Depth 5
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText((Join-Path $releaseDir "latest.json"), $latestJson, $utf8NoBom)
    }
}

$portableStage = Join-Path $releaseDir "portable-stage"
if (Test-Path $portableStage) { Remove-Item $portableStage -Recurse -Force }
New-Item -ItemType Directory -Path (Join-Path $portableStage "binaries") -Force | Out-Null
Copy-Item $distExe (Join-Path $portableStage "knitbox.exe") -Force
Copy-Item $targetCf (Join-Path $portableStage "binaries\cloudflared.exe") -Force
$zipOut = Join-Path $releaseDir "KnitBox-$Version-windows-x64-portable.zip"
Compress-Archive -Path "$portableStage\*" -DestinationPath $zipOut -Force
Remove-Item $portableStage -Recurse -Force

# 6. Build and sign MSIX
$msixVersion = "$Version.0"
& (Join-Path $root "packaging\msix\build-msix.ps1") -Version $msixVersion -OutDir "dist-msix" -ExePath $exePath
$msixFile = Join-Path $root "dist-msix\KnitBox-$msixVersion-x64.msix"
& $signtool sign /sha1 $Thumbprint /fd sha256 /tr "http://timestamp.digicert.com" /td sha256 $msixFile
if ($LASTEXITCODE -ne 0) {
    throw "signtool MSIX signing failed with exit code $LASTEXITCODE"
}
Copy-Item $msixFile (Join-Path $releaseDir (Split-Path -Leaf $msixFile)) -Force

Write-Host ""
Write-Host "=== Release artifacts in $releaseDir ==="
Get-ChildItem $releaseDir | Select-Object Name, @{n='SizeMB';e={[math]::Round($_.Length/1MB,2)}}
