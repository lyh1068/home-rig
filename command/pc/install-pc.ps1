# install-pc.ps1 - puts the gatekeeper where only administrators can change it. Run as administrator.
param([string]$TestKeyFile)
$ErrorActionPreference = 'Stop'
$dst = 'C:\ProgramData\gpu-gate'
$log = Join-Path $PSScriptRoot 'install-log.txt'
try {
    New-Item -ItemType Directory -Force $dst | Out-Null
    & icacls.exe $dst /inheritance:r /grant '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-32-545:(OI)(CI)RX' | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "icacls returned $LASTEXITCODE" }
    foreach ($f in 'gate.ps1', 'add-key.ps1', 'remove-key.ps1') { Copy-Item (Join-Path $PSScriptRoot $f) $dst -Force }
    $out = @("Installed to $dst")
    if ($TestKeyFile) { $out += & (Join-Path $dst 'add-key.ps1') -PublicKey (Get-Content $TestKeyFile -Raw) -Label 'local-test' -Grace 900 }
    $out + 'DONE' | Out-File $log -Encoding utf8
}
catch { "FAILED: $_" | Out-File $log -Encoding utf8; exit 1 }
