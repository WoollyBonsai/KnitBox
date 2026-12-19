# Trusts the local KnitBox-Cert.cer on the current user store so Windows treats
# locally self-signed KnitBox builds as trusted on this machine.
param(
    [string]$CerPath = "dist-release\KnitBox-Cert.cer"
)

$ErrorActionPreference = "Stop"
if (-not (Test-Path $CerPath)) {
    throw "Certificate file not found: $CerPath. Run packaging\build-release.ps1 first."
}

Import-Certificate -FilePath $CerPath -CertStoreLocation "Cert:\CurrentUser\Root" | Out-Null
Import-Certificate -FilePath $CerPath -CertStoreLocation "Cert:\CurrentUser\TrustedPublisher" | Out-Null
Write-Host "Trusted $CerPath in CurrentUser\Root and CurrentUser\TrustedPublisher."
