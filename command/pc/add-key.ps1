# add-key.ps1 - lets one public key use gate.ps1 and nothing else. Run as administrator.
param(
    [Parameter(Mandatory)][string]$PublicKey,
    [ValidatePattern('^[a-z0-9-]+$')][string]$Label = 'claude-mac',
    [int]$Grace = 60
)
$ErrorActionPreference = 'Stop'
$m = [regex]::Match($PublicKey.Trim(), '^(ssh-ed25519) ([A-Za-z0-9+/]+={0,2})( .*)?$')
if (-not $m.Success) { throw 'That is not an ed25519 public key.' }

# For administrators, Windows' own sshd_config names one shared file instead of the one in the user's folder
$ssh = Join-Path $env:ProgramData 'ssh'
$shared = @(Get-Content (Join-Path $ssh 'sshd_config') -ErrorAction SilentlyContinue) -match '^\s*Match\s+Group\s+administrators'
$file = if ($shared) { Join-Path $ssh 'administrators_authorized_keys' } else { Join-Path $env:USERPROFILE '.ssh\authorized_keys' }
if (-not (Test-Path $file)) {
    New-Item -ItemType Directory -Force (Split-Path $file) | Out-Null
    New-Item -ItemType File $file | Out-Null
    # sshd ignores the shared file if anyone but administrators and the system can change or read it
    if ($shared) { & icacls.exe $file /inheritance:r /grant '*S-1-5-18:F' '*S-1-5-32-544:F' | Out-Null }
}
$gate = "powershell.exe -NoProfile -NonInteractive -InputFormat None -ExecutionPolicy Bypass -File C:\ProgramData\gpu-gate\gate.ps1 -Grace $Grace"
$line = "restrict,command=`"$gate`" $($m.Groups[1].Value) $($m.Groups[2].Value) gpu-gate:$Label"

$old = @([IO.File]::ReadAllLines($file))
$first = Join-Path $env:ProgramData 'gpu-gate\authorized_keys.original'
if (-not (Test-Path $first)) { Copy-Item $file $first }
$keep = @($old | Where-Object { $_ -notmatch " gpu-gate:$Label$" })
# Written in place so the file keeps its permissions; no byte-order mark, which sshd would reject
[IO.File]::WriteAllLines($file, [string[]]($keep + $line), (New-Object Text.UTF8Encoding $false))
"Key '$Label' added. Other keys kept: $(@($keep | Where-Object { $_ -match '\S' }).Count)"
