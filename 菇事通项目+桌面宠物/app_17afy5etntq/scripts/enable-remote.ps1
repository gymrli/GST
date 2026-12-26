# ============================================================
#  Mogu dual-server - Phase 1 bootstrap (jianji1)
#  Purpose: open a management channel over Tailscale ONLY.
#   1) create local admin  moguops
#   2) enable WinRM (5985) + OpenSSH Server (22)
#   3) firewall scoped to 100.64.0.0/10  (Tailscale CGNAT)
#   4) power: never sleep / no hibernate
#  Run in ELEVATED PowerShell. ASCII only (avoid PS5.1 GBK issue).
# ============================================================
$ErrorActionPreference = 'Continue'

function Line($m) { Write-Host $m -ForegroundColor Cyan }

# ---- 0. must be admin: self-elevate (UAC) instead of failing ----
$id = [Security.Principal.WindowsIdentity]::GetCurrent()
$pr = New-Object Security.Principal.WindowsPrincipal($id)
if (-not $pr.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host 'Not elevated - requesting administrator rights (click YES on the UAC prompt)...' -ForegroundColor Yellow
    $src = 'http://100.119.187.110/deploy/enable-remote.txt'
    try {
        Start-Process -FilePath 'powershell.exe' -Verb RunAs -WindowStyle Normal `
            -ArgumentList '-NoExit', '-NoProfile', '-Command', "irm $src | iex"
        Write-Host 'Elevated window opened. Continue in that new window.' -ForegroundColor Green
    } catch {
        Write-Host 'Elevation cancelled or blocked. Right-click Start > Terminal (Admin) and run the same line.' -ForegroundColor Red
    }
    return
}

$OPUSER = 'moguops'
$OPPASS = 'Mg#Ts2026!Ops8kQ'
$TSNET  = '100.64.0.0/10'   # Tailscale CGNAT range

Line '=== 1/6 basic info ==='
$os  = Get-CimInstance Win32_OperatingSystem
$cs  = Get-CimInstance Win32_ComputerSystem
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
Write-Host ("Host   : {0}" -f $env:COMPUTERNAME)
Write-Host ("OS     : {0} (build {1})" -f $os.Caption, $os.BuildNumber)
Write-Host ("CPU    : {0} / {1} cores" -f $cpu.Name.Trim(), $cpu.NumberOfCores)
Write-Host ("RAM    : {0:N1} GB" -f ($cs.TotalPhysicalMemory / 1GB))
Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | ForEach-Object {
    Write-Host ("Disk {0} {1:N1} GB free / {2:N1} GB" -f $_.DeviceID, ($_.FreeSpace / 1GB), ($_.Size / 1GB))
}

# ---- 2. management account ----
Line '=== 2/6 management account ==='
$sec = ConvertTo-SecureString $OPPASS -AsPlainText -Force
$existing = Get-LocalUser -Name $OPUSER -ErrorAction SilentlyContinue
if ($existing) {
    Set-LocalUser -Name $OPUSER -Password $sec -PasswordNeverExpires $true
    Write-Host "user $OPUSER exists -> password reset"
} else {
    New-LocalUser -Name $OPUSER -Password $sec -PasswordNeverExpires -UserMayNotChangePassword -AccountNeverExpires -Description 'Mogu ops (Tailscale only)' | Out-Null
    Write-Host "user $OPUSER created"
}
try { Add-LocalGroupMember -Group 'Administrators' -Member $OPUSER -ErrorAction Stop } catch { Write-Host '  already in Administrators' }
try { Add-LocalGroupMember -Group 'Remote Management Users' -Member $OPUSER -ErrorAction Stop } catch { Write-Host '  already in Remote Management Users / group missing' }

# local admin token over network (needed for WinRM with a local account)
$sysKey = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System'
New-ItemProperty -Path $sysKey -Name 'LocalAccountTokenFilterPolicy' -Value 1 -PropertyType DWord -Force | Out-Null
Write-Host 'LocalAccountTokenFilterPolicy = 1'

# ---- 3. WinRM ----
Line '=== 3/6 WinRM ==='
try {
    Enable-PSRemoting -SkipNetworkProfileCheck -Force -ErrorAction Stop | Out-Null
    Set-Service WinRM -StartupType Automatic
    Start-Service WinRM -ErrorAction SilentlyContinue
    try {
        Get-NetFirewallRule -DisplayGroup 'Windows Remote Management' -ErrorAction Stop |
            Set-NetFirewallRule -RemoteAddress $TSNET -ErrorAction SilentlyContinue
        Write-Host "WinRM firewall scoped to $TSNET"
    } catch { Write-Host '  (firewall group not found - rule may already be fine)' }
    Write-Host ("WinRM service: {0}" -f (Get-Service WinRM).Status)
} catch {
    Write-Host ("WinRM setup failed: {0}" -f $_.Exception.Message) -ForegroundColor Yellow
}

# ---- 4. OpenSSH server (optional, best effort) ----
Line '=== 4/6 OpenSSH Server (best effort) ==='
try {
    $cap = Get-WindowsCapability -Online -Name 'OpenSSH.Server*' -ErrorAction Stop | Select-Object -First 1
    if ($cap -and $cap.State -ne 'Installed') {
        Write-Host 'installing OpenSSH.Server ... (may take 1-2 min)'
        Add-WindowsCapability -Online -Name $cap.Name -ErrorAction Stop | Out-Null
    }
    Set-Service sshd -StartupType Automatic -ErrorAction Stop
    Start-Service sshd -ErrorAction SilentlyContinue
    if (-not (Get-NetFirewallRule -Name 'Mogu-SSH-Tailscale' -ErrorAction SilentlyContinue)) {
        New-NetFirewallRule -Name 'Mogu-SSH-Tailscale' -DisplayName 'Mogu SSH (Tailscale only)' -Direction Inbound -Protocol TCP -LocalPort 22 -RemoteAddress $TSNET -Action Allow -Profile Any | Out-Null
    }
    Write-Host ("sshd: {0}" -f (Get-Service sshd).Status)
} catch {
    Write-Host ("OpenSSH not available: {0}" -f $_.Exception.Message) -ForegroundColor Yellow
    Write-Host '  -> WinRM is enough, continue.'
}

# ---- 5. power policy: always on ----
Line '=== 5/6 power policy ==='
powercfg /change standby-timeout-ac 0 | Out-Null
powercfg /change hibernate-timeout-ac 0 | Out-Null
powercfg /change monitor-timeout-ac 15 | Out-Null
powercfg /h off | Out-Null
Write-Host 'sleep/hibernate disabled (AC)'

# ---- 6. summary ----
Line '=== 6/6 summary ==='
Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -like '100.*' } | ForEach-Object {
    Write-Host ("Tailscale IP: {0}" -f $_.IPAddress)
}
$svc = @('WinRM', 'sshd', 'Tailscale')
foreach ($s in $svc) {
    $o = Get-Service $s -ErrorAction SilentlyContinue
    if ($o) { Write-Host ("service {0,-10} {1}" -f $s, $o.Status) }
}
Write-Host ''
Write-Host "DONE. account = $OPUSER / password = $OPPASS" -ForegroundColor Green
Write-Host 'Tell the assistant it is done, no need to send the password again.' -ForegroundColor Green
