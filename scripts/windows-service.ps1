param(
    [ValidateSet('install','rollback','uninstall','guard')][string]$Action = 'install',
    [string]$Owner,
    [string]$Python
)
$ErrorActionPreference = 'Stop'
$task = 'Privacy Desk Watchdog'
$guard = 'Privacy Desk Recovery'
$base = Join-Path $env:ProgramFiles 'Privacy Desk'
$deadlineFile = Join-Path $base 'trial.deadline'

function Stop-DeskTask([string]$Name) {
    if (-not (Get-ScheduledTask -TaskName $Name -ErrorAction SilentlyContinue)) { return }
    $scheduler = New-Object -ComObject 'Schedule.Service'
    $scheduler.Connect()
    $job = $scheduler.GetFolder('\').GetTask($Name)
    $job.Enabled = $false
    $job.Stop(0)
    for ($attempt = 0; $attempt -lt 10; $attempt++) {
        if ($job.GetInstances(0).Count -eq 0) { return }
        Start-Sleep -Milliseconds 200
    }
    throw "Could not stop $Name"
}

function Restore-Desk {
    if (Test-Path -LiteralPath $base) {
        Set-Content -LiteralPath (Join-Path $base 'suspended') -Value ''
    }
    Stop-DeskTask $task
    if (Test-Path "$base\wfp.exe") {
        & "$base\wfp.exe" remove
        if ($LASTEXITCODE) { throw "WFP cleanup failed ($LASTEXITCODE)" }
    } elseif (Test-Path -LiteralPath $base) {
        throw 'The installed wfp.exe is missing. Restore it from this build before cleanup.'
    }
    Remove-Item $deadlineFile,"$base\connection.json" -ErrorAction SilentlyContinue
}

if ($Action -eq 'guard') {
    $deadline = 0L
    $value = Get-Content -Raw -LiteralPath $deadlineFile -ErrorAction SilentlyContinue
    if ([long]::TryParse($value, [ref]$deadline) -and
        [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() -ge $deadline -and
        $value -ceq (Get-Content -Raw -LiteralPath $deadlineFile -ErrorAction SilentlyContinue)) {
        Restore-Desk
    }
    exit
}
if ($Action -in 'rollback','uninstall') {
    Restore-Desk
    if ($Action -eq 'uninstall') {
        Stop-DeskTask $guard
        foreach ($name in $task,$guard) {
            if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) {
                Unregister-ScheduledTask -TaskName $name -Confirm:$false
            }
        }
        if (Test-Path -LiteralPath $base) { Remove-Item -LiteralPath $base -Recurse -Force }
    }
    exit
}
if (-not $Owner) { $Owner = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value }
if ($Owner -notmatch '^S-1-(\d+-)*\d+$') { throw 'Invalid user SID' }
if (-not $Python) {
    $Python = Get-ChildItem "$env:ProgramFiles\Python*" -Directory | Sort-Object Name -Descending |
        ForEach-Object { Join-Path $_.FullName python.exe } | Where-Object { Test-Path $_ } | Select-Object -First 1
}
if (-not $Python -or -not (Test-Path -LiteralPath $Python) -or
    -not [IO.Path]::GetFullPath($Python).StartsWith($env:ProgramFiles + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Install Python 3.9+ for all users under Program Files or pass -Python with that absolute path.'
}
& $Python -E -s -c 'import sys; raise SystemExit(sys.version_info < (3,9))'
if ($LASTEXITCODE) { throw 'Python 3.9+ is required.' }
$service = Join-Path $PSScriptRoot '..\service'
if (-not (Test-Path "$service\wfp.exe")) { throw 'Build service\wfp.exe with scripts\build-wfp.cmd first.' }
if (Test-Path "$base\wfp.exe") { Restore-Desk }
New-Item -ItemType Directory -Path $base -Force | Out-Null
# Prevent users outside the selected SID from obtaining the local RPC secret.
& "$env:SystemRoot\System32\icacls.exe" $base /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)(F)' '*S-1-5-32-544:(OI)(CI)(F)' "*${Owner}:(RX)" | Out-Null
if ($LASTEXITCODE) { throw 'Could not secure the service directory.' }
Stop-DeskTask $guard
foreach ($file in 'desk.py','platforms.py','policy.py','mac_config.py','observe.ps1','wfp.exe') {
    Copy-Item -LiteralPath "$service\$file" -Destination (Join-Path $base $file) -Force
}
Copy-Item -LiteralPath $PSCommandPath -Destination (Join-Path $base 'recover.ps1') -Force
$program = New-ScheduledTaskAction -Execute $Python -Argument ('-E -s "{0}\desk.py" serve {1}' -f $base,$Owner) -WorkingDirectory $base
$trigger = New-ScheduledTaskTrigger -AtStartup
$account = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -RunLevel Highest -LogonType ServiceAccount
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 99 -RestartInterval (New-TimeSpan -Minutes 1)
$powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$guardAction = New-ScheduledTaskAction -Execute $powershell -Argument ('-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "{0}\recover.ps1" -Action guard' -f $base)
$periodic = New-ScheduledTaskTrigger -Once -At (Get-Date).AddSeconds(10) -RepetitionInterval (New-TimeSpan -Minutes 1)
$guardSettings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 2)
Register-ScheduledTask -TaskName $guard -Action $guardAction -Trigger @($trigger,$periodic) -Principal $account -Settings $guardSettings -Force | Out-Null
Register-ScheduledTask -TaskName $task -Action $program -Trigger $trigger -Principal $account -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName $task
