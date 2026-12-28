# gate.ps1 - the only thing the Mac's Claude key can run on this PC.
# sshd starts it through the forced command in authorized_keys and passes the request
# in SSH_ORIGINAL_COMMAND. Anything not listed in the switch at the bottom is refused.
param([int]$Grace = 60)
$ErrorActionPreference = 'Stop'
$root      = 'C:\ProgramData\gpu-gate'
$stateFile = Join-Path $root 'state.json'
$logFile   = Join-Path $root 'log.txt'
$wsl       = 'C:\Program Files\WSL\wsl.exe'
$distro    = 'Ubuntu'
$codeLife  = 10   # minutes a shutdown code stays valid
# Programs from these folders count as games. Home Rig's video.py has the same two rules; change both
$gameDirs  = 'steamapps\\common\\|\\Ubisoft Games\\|^D:\\Games\\|\\Epic Games\\(?!Launcher)|\\XboxGames\\|\\EA Games\\'
$notGames  = 'wallpaper_engine|Steamworks Shared|SteamVR'
$env:WSL_UTF8 = '1'

function Write-Log([string]$text) {
    try { "$(Get-Date -Format s) $text" | Out-File $logFile -Append -Encoding utf8 } catch { }
}

# Runs wsl.exe with this process's own stdin and stdout, so binary data passes through untouched
function Invoke-Wsl([string]$arguments) {
    $psi = New-Object Diagnostics.ProcessStartInfo $wsl, $arguments
    $psi.UseShellExecute = $false
    $p = [Diagnostics.Process]::Start($psi)
    $p.WaitForExit()
    return $p.ExitCode
}

function Get-Gpu {
    $f = (& nvidia-smi.exe --query-gpu=utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw --format=csv,noheader,nounits) -split ',\s*'
    [pscustomobject]@{ Util = [int]$f[0]; Used = [int]$f[1]; Total = [int]$f[2]; Temp = [int]$f[3]; Watts = [int][double]$f[4] }
}

function Get-Jobs {
    $running = @(& cmd.exe /c "`"$wsl`" -l --running -q 2>nul" | ForEach-Object { "$_".Trim() })
    if ($running -notcontains $distro) { return @() }
    @(& $wsl -d $distro -e /usr/local/bin/gpu-job --list | Where-Object { $_ })
}

function Get-Sessions {
    $locked = @(Get-Process LogonUI -ErrorAction SilentlyContinue | ForEach-Object { $_.SessionId })
    $lines = @(& cmd.exe /c 'quser.exe 2>nul') | Select-Object -Skip 1
    foreach ($l in $lines) {
        $m = [regex]::Match($l, '^[\s>]*(\S+)\s+(\S*)\s+(\d+)\s+(\S+)')
        if ($m.Success) {
            $id = [int]$m.Groups[3].Value
            [pscustomobject]@{
                User   = $m.Groups[1].Value
                Where  = if ($m.Groups[2].Value -like 'rdp*') { 'Remote Desktop' } else { 'at the PC' }
                Active = ($m.Groups[4].Value -eq 'Active')
                Locked = ($locked -contains $id)
            }
        }
    }
}

function Get-Games {
    @(Get-Process | Where-Object { $_.Path -and $_.Path -match $gameDirs -and $_.Path -notmatch $notGames } |
        ForEach-Object { $_.Name } | Sort-Object -Unique)
}

# Looks at the PC for about three seconds. Blockers stop a shutdown; notes are for the person to read.
function Get-Report {
    $block = New-Object Collections.ArrayList
    $notes = New-Object Collections.ArrayList
    $ti0  = (Get-Process TiWorker -ErrorAction SilentlyContinue | Measure-Object CPU -Sum).Sum
    $net0 = Get-NetAdapterStatistics -Name Ethernet -ErrorAction SilentlyContinue
    $gpu = @(); $cpu = @()
    foreach ($i in 1..3) {
        $gpu += Get-Gpu
        $cpu += (Get-CimInstance Win32_Processor).LoadPercentage
        Start-Sleep -Milliseconds 700
    }
    $ti1  = (Get-Process TiWorker -ErrorAction SilentlyContinue | Measure-Object CPU -Sum).Sum
    $net1 = Get-NetAdapterStatistics -Name Ethernet -ErrorAction SilentlyContinue
    $gpuAvg = [int]($gpu.Util | Measure-Object -Average).Average
    $cpuAvg = [int]($cpu | Measure-Object -Average).Average
    $mb = if ($net0 -and $net1) { (($net1.ReceivedBytes - $net0.ReceivedBytes) + ($net1.SentBytes - $net0.SentBytes)) / 1MB / 3 } else { 0 }

    $games = Get-Games
    if ($games.Count) { [void]$block.Add("game: $($games -join ', ') is running") }
    $jobs = Get-Jobs
    foreach ($j in $jobs) { [void]$block.Add("job: $j") }
    if ($gpuAvg -gt 20) { [void]$block.Add("gpu: busy at $gpuAvg%") }
    if ($cpuAvg -gt 40) { [void]$block.Add("cpu: busy at $cpuAvg%") }
    if (($ti1 - $ti0) -gt 0.3) { [void]$block.Add('update: Windows is installing updates') }

    foreach ($s in @(Get-Sessions)) {
        if ($s.Active -and -not $s.Locked) { [void]$notes.Add("$($s.User) is signed in and unlocked ($($s.Where)); unsaved work would be lost") }
        elseif (-not $s.Active) { [void]$notes.Add("$($s.User) has a disconnected session; programs may still be open") }
    }
    if ($gpu[-1].Used -gt 6000) { [void]$notes.Add("$([math]::Round($gpu[-1].Used/1024,1)) GB of GPU memory is in use; a model may be loaded") }
    if ($mb -gt 3) { [void]$notes.Add("network is moving about $([int]$mb) MB/s; a download may be running") }
    if (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired') { [void]$notes.Add('Windows updates will finish installing during shutdown') }

    [pscustomobject]@{ Block = @($block); Notes = @($notes); Gpu = $gpu[-1]; GpuAvg = $gpuAvg; CpuAvg = $cpuAvg; Jobs = $jobs }
}

function Show-Status {
    $r = Get-Report
    $os = Get-CimInstance Win32_OperatingSystem
    $up = (Get-Date) - $os.LastBootUpTime
    "PC: on for $([int][math]::Floor($up.TotalHours))h $($up.Minutes)m"
    "GPU: $($r.GpuAvg)% busy, $([math]::Round($r.Gpu.Used/1024,1)) of $([math]::Round($r.Gpu.Total/1024)) GB used, $($r.Gpu.Temp) C, $($r.Gpu.Watts) W"
    "CPU: $($r.CpuAvg)% busy; RAM: $([math]::Round($os.FreePhysicalMemory/1MB)) of $([math]::Round($os.TotalVisibleMemorySize/1MB)) GB free"
    "Disks free: " + ((Get-Volume | Where-Object { $_.DriveLetter -and $_.DriveType -eq 'Fixed' } | Sort-Object DriveLetter | ForEach-Object { "$($_.DriveLetter): $([math]::Round($_.SizeRemaining/1GB)) GB" }) -join ', ')
    if ($r.Block.Count) { 'Busy with:'; $r.Block | ForEach-Object { "  - $_" } } else { 'Busy with: nothing' }
    $r.Notes | ForEach-Object { "Note: $_" }
}

function Show-Check {
    $r = Get-Report
    $code = '{0:D6}' -f (Get-Random -Minimum 0 -Maximum 1000000)
    @{ code = $code; created = [DateTime]::UtcNow.ToString('o'); block = @($r.Block | ForEach-Object { ($_ -split ':')[0] }) } |
        ConvertTo-Json | Out-File $stateFile -Encoding utf8
    if ($r.Block.Count) { 'SAFE TO SHUT DOWN: NO'; $r.Block | ForEach-Object { "  - $_" } } else { 'SAFE TO SHUT DOWN: YES' }
    $r.Notes | ForEach-Object { "Note: $_" }
    "Shutdown code: $code (valid for $codeLife minutes, one use)"
    'Show this report to the user and wait for their yes before using the code.'
}

function Invoke-Off([string]$code, [bool]$anyway) {
    if (-not (Test-Path $stateFile)) { 'REFUSED: run check-off first.'; return 3 }
    $s = Get-Content $stateFile -Raw | ConvertFrom-Json
    $created = [DateTime]::Parse($s.created, $null, 'RoundtripKind')
    if (([DateTime]::UtcNow - $created).TotalMinutes -gt $codeLife) { Remove-Item $stateFile; 'REFUSED: that check has expired. Run check-off again.'; return 3 }
    if ($s.code -ne $code) { Remove-Item $stateFile; 'REFUSED: wrong code. Run check-off again.'; return 3 }
    $r = Get-Report
    $now = @($r.Block | ForEach-Object { ($_ -split ':')[0] } | Sort-Object -Unique)
    $new = @($now | Where-Object { @($s.block) -notcontains $_ })
    if ($now.Count -and (-not $anyway -or $new.Count)) {
        Remove-Item $stateFile
        'REFUSED: the PC is busy.'; $r.Block | ForEach-Object { "  - $_" }
        return 4
    }
    Remove-Item $stateFile
    & shutdown.exe /s /t $Grace /c "Shutdown requested from the Mac. To cancel, run: shutdown /a"
    if ($LASTEXITCODE -ne 0) { "FAILED: Windows returned $LASTEXITCODE"; return 5 }
    "SHUTTING DOWN in $Grace seconds. 'gpu cancel-off' stops it."
    return 0
}

# Functions above print text and return a number last; this prints the text and keeps the number
function Complete([object[]]$out) {
    $out | Select-Object -SkipLast 1 | ForEach-Object { [Console]::Out.WriteLine($_) }
    [Console]::Out.Flush()
    exit [int]$out[-1]
}

$request = "$env:SSH_ORIGINAL_COMMAND".Trim()
try {
    switch -Regex -CaseSensitive ($request) {
        '^ping$'       { 'ready'; exit 0 }
        '^status$'     { Show-Status; exit 0 }
        '^check-off$'  { Write-Log 'check-off'; Show-Check; exit 0 }
        '^off (\d{6})( anyway)?$' {
            $any = [bool]$Matches[2]; Write-Log "off anyway=$any"
            Complete (Invoke-Off $Matches[1] $any)
        }
        '^cancel-off$' {
            Write-Log 'cancel-off'
            & cmd.exe /c 'shutdown.exe /a 2>nul'
            if ($LASTEXITCODE -eq 0) { 'Shutdown cancelled.'; exit 0 } else { 'No shutdown was pending.'; exit 1 }
        }
        '^run ([A-Za-z0-9+/]+={0,2})$' {
            $b64 = $Matches[1]
            $text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b64)) -replace '\s+', ' '
            Write-Log "run $($text.Substring(0, [math]::Min(200, $text.Length)))"
            exit (Invoke-Wsl "-d $distro --cd ~ -e /usr/local/bin/gpu-job --b64 $b64")
        }
        '^rsync --server ' {
            Write-Log "copy $($request.Substring(0, [math]::Min(200, $request.Length)))"
            $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($request))
            exit (Invoke-Wsl "-d $distro --cd ~ -e /usr/local/bin/gpu-job --raw $b64")
        }
        default {
            Write-Log "refused $($request.Substring(0, [math]::Min(200, $request.Length)))"
            [Console]::Error.WriteLine('gpu-gate: that command is not allowed with this key.'); exit 126
        }
    }
}
catch { Write-Log "error $_"; [Console]::Error.WriteLine("gpu-gate: $_"); exit 1 }
