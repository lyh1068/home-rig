# remove-key.ps1 - takes away a key added by add-key.ps1. Run as administrator.
param([ValidatePattern('^[a-z0-9-]+$')][string]$Label = 'claude-mac')
$ErrorActionPreference = 'Stop'
# For administrators, Windows' own sshd_config names one shared file instead of the one in the user's folder
$ssh = Join-Path $env:ProgramData 'ssh'
$shared = @(Get-Content (Join-Path $ssh 'sshd_config') -ErrorAction SilentlyContinue) -match '^\s*Match\s+Group\s+administrators'
$file = if ($shared) { Join-Path $ssh 'administrators_authorized_keys' } else { Join-Path $env:USERPROFILE '.ssh\authorized_keys' }
$old = @([IO.File]::ReadAllLines($file))
$keep = @($old | Where-Object { $_ -notmatch " gpu-gate:$Label$" })
[IO.File]::WriteAllLines($file, [string[]]$keep, (New-Object Text.UTF8Encoding $false))
"Removed $($old.Count - $keep.Count) key(s) labelled '$Label'. Other keys kept: $(@($keep | Where-Object { $_ -match '\S' }).Count)"
