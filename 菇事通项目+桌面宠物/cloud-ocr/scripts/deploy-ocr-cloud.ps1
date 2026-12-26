# 云端 OCR 服务一键部署（从 Windows 运维机执行）
#
# 做了什么：
#   1) 上传本目录到服务器 /root/ocr-deploy/cloud-ocr
#   2) 执行 scripts/install.sh：建 venv、装依赖、装 systemd 单元 mogu-ocr、预热并等待就绪
#   3) 执行 scripts/apply-app-server-ocr.js：把 ocr_image 接入 app-server 运算链路并重启
#   4) 执行 scripts/selftest.py：健康 + 真实识别 + 边界自检
#   5) 本机跑 verify-client-e2e.ps1：按客户端同一条链路做一次真实 OCR 请求
#
# 用法：
#   powershell -ExecutionPolicy Bypass -File scripts\deploy-ocr-cloud.ps1
#   powershell -File scripts\deploy-ocr-cloud.ps1 -RemoteHost root@1.2.3.4 -Key C:\path\id_rsa
#
# 前置：
#   * 阿里云安全组已放行本机出口 IP 的 22 端口
#   * 服务器上已存在 /opt/app-server（systemd: app-server）

param(
  [string]$RemoteHost = "root@8.160.172.34",
  [string]$Key = "$env:USERPROFILE\.ssh\mogu_jianji1",
  [string]$RemoteDir = "/root/ocr-deploy",
  [string]$PublicBaseUrl = "https://cqjxsc.tailf71302.ts.net",
  [switch]$SkipClientVerify
)

$ErrorActionPreference = "Stop"
$localDir = Split-Path -Parent $PSScriptRoot

function Step([string]$msg) { Write-Host ""; Write-Host ("==> " + $msg) -ForegroundColor Cyan }

$sshOpts = @("-i", $Key, "-o", "StrictHostKeyChecking=accept-new", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=15")

Step "测试 SSH 连接 $RemoteHost"
& ssh @sshOpts -o BatchMode=yes $RemoteHost "echo connected"
if ($LASTEXITCODE -ne 0) {
  throw "SSH 连不上。请先在阿里云安全组放行本机出口 IP 的 22 端口（当前出口 IP: $(try { (Invoke-RestMethod -Uri https://api.ipify.org -TimeoutSec 10) } catch { '获取失败' })）"
}

Step "上传代码到 $RemoteDir"
& ssh @sshOpts $RemoteHost "rm -rf $RemoteDir && mkdir -p $RemoteDir"
& scp -i $Key -r "$localDir" "${RemoteHost}:${RemoteDir}/"
if ($LASTEXITCODE -ne 0) { throw "上传失败" }

Step "安装 OCR 微服务（venv + 依赖 + systemd mogu-ocr）"
& ssh @sshOpts $RemoteHost "bash $RemoteDir/cloud-ocr/scripts/install.sh"
if ($LASTEXITCODE -ne 0) { throw "install.sh 失败（查看 journalctl -u mogu-ocr -n 100）" }

Step "接入 app-server 运算链路并重启"
& ssh @sshOpts $RemoteHost "node $RemoteDir/cloud-ocr/scripts/apply-app-server-ocr.js --restart"
if ($LASTEXITCODE -ne 0) { throw "补丁失败" }

Step "服务器侧重启后自检"
& ssh @sshOpts $RemoteHost "sleep 3; systemctl is-active mogu-ocr app-server; /opt/ocr-service/.venv/bin/python /opt/ocr-service/scripts/selftest.py"
if ($LASTEXITCODE -ne 0) { throw "自检未全绿" }

if (-not $SkipClientVerify) {
  Step "客户端链路端到端验证（公网，与客户端同一条路径）"
  & powershell -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "verify-client-e2e.ps1") -BaseUrl $PublicBaseUrl
}

Write-Host ""
Write-Host "部署完成。" -ForegroundColor Green
Write-Host "  服务状态: ssh $RemoteHost 'systemctl status mogu-ocr --no-pager'"
Write-Host "  服务日志: ssh $RemoteHost 'journalctl -u mogu-ocr -f'"
