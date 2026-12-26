#!/usr/bin/env powershell
<#
  菇事通 - 局域网访问防火墙配置脚本
  需要以管理员身份运行

  功能：
  1. 将 WLAN 网络类型从"公用"改为"专用"
  2. 添加端口 5173 和 8001 的入站防火墙规则
#>

$ErrorActionPreference = 'Stop'

Write-Host ''
Write-Host '========================================'
Write-Host '  菇事通 - 局域网访问配置'
Write-Host '========================================'
Write-Host ''

# === 检查管理员权限 ===
$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host '[错误] 此脚本需要管理员权限运行！' -ForegroundColor Red
    Write-Host ''
    Write-Host '请右键 PowerShell -> "以管理员身份运行" -> 然后执行此脚本'
    Write-Host "脚本路径: $PSCommandPath"
    Read-Host '按回车键退出'
    exit 1
}

Write-Host '[OK] 管理员权限验证通过' -ForegroundColor Green

# === 第1步：将网络类型改为"专用" ===
Write-Host ''
Write-Host '--- 第1步：设置网络类型为"专用" ---'

# 获取所有活动网络适配器
$profiles = Get-NetConnectionProfile | Where-Object { $_.NetworkCategory -eq 'Public' }
if ($profiles) {
    foreach ($p in $profiles) {
        try {
            Set-NetConnectionProfile -InterfaceAlias $p.InterfaceAlias -NetworkCategory Private
            Write-Host "[OK] 已将 '$($p.InterfaceAlias)' 从 Public 改为 Private" -ForegroundColor Green
        } catch {
            Write-Host "[跳过] 无法修改 '$($p.InterfaceAlias)'（可能是域认证网络）" -ForegroundColor Yellow
        }
    }
} else {
    Write-Host '[OK] 所有网络已是 Private 类型，无需修改' -ForegroundColor Green
}

# === 第2步：添加防火墙入站规则 ===
Write-Host ''
Write-Host '--- 第2步：添加防火墙入站规则 ---'

$ports = @(
    @{ Port = 5173; Name = 'ViteDevServer_5173'; Desc = '菇事通 Vite 开发服务器 (Electron客户端启动)' },
    @{ Port = 8001; Name = 'ViteDevServer_8001'; Desc = '菇事通 Vite 开发服务器 (命令行启动)' }
)

foreach ($rule in $ports) {
    $existing = Get-NetFirewallRule -DisplayName $rule.Name -ErrorAction SilentlyContinue
    if ($existing) {
        Write-Host "[跳过] 规则 '$($rule.Name)' 已存在" -ForegroundColor Yellow
    } else {
        try {
            New-NetFirewallRule `
                -DisplayName $rule.Name `
                -Description $rule.Desc `
                -Direction Inbound `
                -Action Allow `
                -Protocol TCP `
                -LocalPort $rule.Port `
                -Profile Private `
                -Enabled True | Out-Null
            Write-Host "[OK] 已添加规则: $($rule.Name) (端口 $($rule.Port))" -ForegroundColor Green
        } catch {
            Write-Host "[错误] 添加规则 '$($rule.Name)' 失败: $($_.Exception.Message)" -ForegroundColor Red
        }
    }
}

# === 第3步：验证配置 ===
Write-Host ''
Write-Host '--- 第3步：验证配置 ---'

# 网络类型
$netProfile = Get-NetConnectionProfile | Select-Object Name, InterfaceAlias, NetworkCategory
Write-Host ''
Write-Host '网络类型:' -ForegroundColor Cyan
$netProfile | Format-Table -AutoSize

# 防火墙规则
Write-Host '防火墙规则:' -ForegroundColor Cyan
foreach ($rule in $ports) {
    $fwRule = Get-NetFirewallRule -DisplayName $rule.Name -ErrorAction SilentlyContinue
    if ($fwRule) {
        $portFilter = $fwRule | Get-NetFirewallPortFilter
        Write-Host "  [OK] $($rule.Name): 端口 $($portFilter.LocalPort), 方向=$($fwRule.Direction), 操作=$($fwRule.Action), 启用=$($fwRule.Enabled)" -ForegroundColor Green
    } else {
        Write-Host "  [缺失] $($rule.Name)" -ForegroundColor Red
    }
}

# 当前IP地址
Write-Host ''
Write-Host '当前局域网 IP 地址:' -ForegroundColor Cyan
$ips = Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.*' }
$ips | Select-Object IPAddress, InterfaceAlias | Format-Table -AutoSize

Write-Host ''
Write-Host '========================================'
Write-Host '  配置完成！'
Write-Host '========================================'
Write-Host ''
Write-Host '局域网访问地址（根据实际IP替换）:'
Write-Host "  端口 5173 (Electron客户端启动): http://<本机IP>:5173/"
Write-Host "  端口 8001 (命令行 npm run dev): http://<本机IP>:8001/"
Write-Host ''
Write-Host '提示: IP地址由路由器DHCP自动分配，如果IP变化，'
Write-Host '      局域网设备需要使用新IP访问。'
Write-Host ''
Read-Host '按回车键退出'
