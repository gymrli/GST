# ============================================================
#  MOGU NODE PRE-DEPLOY CHECK  (check-node.ps1)
#
#  PURPOSE
#    Run this on a machine that is about to become a server node
#    (office host / new node). It reports system, network,
#    Tailscale, port and component status in one shot, so we can
#    tell whether the machine is ready and what is missing.
#
#  HOW TO RUN (recommended, no ExecutionPolicy change needed)
#    irm http://100.119.187.110:8000/deploy/check-node.ps1 | iex
#
#  OR from a local copy
#    powershell -ExecutionPolicy Bypass -File check-node.ps1
#
#  NOTE
#    This file is pure ASCII on purpose. Windows PowerShell 5.1
#    decodes UTF-8-without-BOM as ANSI, which corrupts non-ASCII
#    characters and breaks parsing. Keep it ASCII.
# ============================================================

$ErrorActionPreference = 'SilentlyContinue'

function W {
    param([string]$Key, $Value)
    if ($null -eq $Value -or "$Value" -eq '') { $Value = '-' }
    Write-Output ("  {0,-26} {1}" -f $Key, $Value)
}

function Head {
    param([string]$Title)
    Write-Output ""
    Write-Output ("[" + $Title + "]")
}

# Silent TCP probe. Test-NetConnection writes progress to the
# verbose stream and would pollute the report.
function Test-Tcp {
    param([string]$Target, [int]$Port, [int]$TimeoutMs = 3000)
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $task = $client.ConnectAsync($Target, $Port)
        if ($task.Wait($TimeoutMs)) {
            if ($client.Connected) { return $true }
        }
        return $false
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

Write-Output "============================================================"
Write-Output " MOGU NODE PRE-DEPLOY CHECK"
Write-Output (" Time      : " + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
Write-Output (" Host      : " + $env:COMPUTERNAME)
Write-Output "============================================================"

# ------------------------------------------------------------
Head "1. SYSTEM"
# ------------------------------------------------------------
$os = Get-CimInstance Win32_OperatingSystem
W "ComputerName"    $env:COMPUTERNAME
W "OS"              ($os.Caption + " | build " + $os.BuildNumber)
W "Arch"            $env:PROCESSOR_ARCHITECTURE
W "CPU cores"       $env:NUMBER_OF_PROCESSORS
W "Memory GB"       ([math]::Round($os.TotalVisibleMemorySize / 1MB, 1))
W "Uptime hours"    ([math]::Round(((Get-Date) - $os.LastBootUpTime).TotalHours, 1))

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
W "Running as admin" $isAdmin

Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | ForEach-Object {
    $freeGB = [math]::Round($_.FreeSpace / 1GB, 1)
    $sizeGB = [math]::Round($_.Size / 1GB, 1)
    W ("Disk " + $_.DeviceID) ($freeGB.ToString() + " GB free / " + $sizeGB.ToString() + " GB total")
}

# ------------------------------------------------------------
Head "2. NETWORK"
# ------------------------------------------------------------
Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | ForEach-Object {
    W ("IPv4 " + $_.InterfaceAlias) $_.IPAddress
}

$defaultRoute = Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object RouteMetric | Select-Object -First 1
if ($null -ne $defaultRoute) { W "Default gateway" $defaultRoute.NextHop }

Get-DnsClientServerAddress -AddressFamily IPv4 | Where-Object { $_.ServerAddresses.Count -gt 0 } | ForEach-Object {
    W ("DNS " + $_.InterfaceAlias) ($_.ServerAddresses -join ', ')
}

$netOK = Test-Connection -ComputerName 223.5.5.5 -Count 2 -Quiet
W "Internet (223.5.5.5)" $netOK

$dnsOK = $null -ne (Resolve-DnsName www.baidu.com -Type A -ErrorAction SilentlyContinue)
W "DNS resolve"     $dnsOK

# ------------------------------------------------------------
Head "3. TAILSCALE"
# ------------------------------------------------------------
$tsExe = "C:\Program Files\Tailscale\tailscale.exe"
if (Test-Path $tsExe) {
    W "Installed"  "YES"
    $tsVer = (& $tsExe version) | Select-Object -First 1
    W "Version"    $tsVer

    $tsSvc = Get-Service -Name 'Tailscale'
    if ($null -ne $tsSvc) {
        W "Service" ($tsSvc.Status.ToString() + " / " + $tsSvc.StartType.ToString())
    } else {
        W "Service" "NOT FOUND"
    }

    $tsIP = (& $tsExe ip -4)
    W "Tailscale IPv4" $tsIP

    Write-Output "  --- tailscale status ---"
    $tsStatus = & $tsExe status
    if ($null -eq $tsStatus) {
        Write-Output "  | (no output - probably not logged in)"
    } else {
        foreach ($line in $tsStatus) { Write-Output ("  | " + $line) }
    }

    $peerOK = Test-Connection -ComputerName 100.119.187.110 -Count 2 -Quiet
    W "Peer cqjxsc reachable" $peerOK

    $ctrlOK = Test-Tcp -Target 'controlplane.tailscale.com' -Port 443
    W "Control plane 443" $ctrlOK
} else {
    W "Installed" "NO"
    Write-Output "  >> Tailscale is required on server nodes. Install it first."
}

# ------------------------------------------------------------
Head "4. PORTS"
# ------------------------------------------------------------
foreach ($port in 80, 443, 3000, 3306, 8000) {
    $conn = Get-NetTCPConnection -LocalPort $port -State Listen | Select-Object -First 1
    if ($null -ne $conn) {
        $procName = "?"
        $proc = Get-Process -Id $conn.OwningProcess
        if ($null -ne $proc) { $procName = $proc.ProcessName }
        W ("Port " + $port) ("LISTEN  " + $procName + " (pid " + $conn.OwningProcess + ")")
    } else {
        W ("Port " + $port) "free"
    }
}

# ------------------------------------------------------------
Head "5. EXISTING COMPONENTS"
# ------------------------------------------------------------
$mysqlSvc = Get-Service -Name 'MySQL*' | Select-Object -First 1
if ($null -ne $mysqlSvc) {
    W "MySQL service" ($mysqlSvc.Name + " / " + $mysqlSvc.Status)
    $mysqlExe = "D:\mysql\bin\mysql.exe"
    if (Test-Path $mysqlExe) {
        $mv = (& $mysqlExe --version)
        W "MySQL version" $mv
    }
} else {
    W "MySQL service" "not found"
}

foreach ($svcName in 'app-server', 'nginx', 'mogu-ocr') {
    $s = Get-Service -Name $svcName
    if ($null -ne $s) {
        W ("Service " + $svcName) $s.Status
    } else {
        W ("Service " + $svcName) "not found"
    }
}

foreach ($dir in 'D:\app-server', 'D:\mysql', 'D:\nginx', 'D:\ocr-service') {
    if (Test-Path $dir) {
        W ("Path " + $dir) "EXISTS"
    } else {
        W ("Path " + $dir) "missing"
    }
}

$nodeVer = (& node -v)
if ($null -ne $nodeVer) { W "Node.js" $nodeVer } else { W "Node.js" "not found" }

# ------------------------------------------------------------
Head "6. FIREWALL"
# ------------------------------------------------------------
Get-NetFirewallProfile | ForEach-Object {
    W ("Profile " + $_.Name) ("Enabled=" + $_.Enabled)
}

# ------------------------------------------------------------
Write-Output ""
Write-Output "============================================================"
Write-Output " END OF REPORT - copy everything above and send it back"
Write-Output "============================================================"
