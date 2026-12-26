# 客户端链路端到端验证（在 Windows 客户端 / 办公机执行）
#
# 完全模拟客户端 OCR 调用链：
#   ocrService.recognizeImage -> ocrComputeBridge -> dispatchCompute('ocr_image')
#     -> remoteComputeApi.computeSync -> POST /api/compute/sync  (X-API-Key)
#
# 用法：
#   powershell -ExecutionPolicy Bypass -File scripts\verify-client-e2e.ps1
#   powershell -File scripts\verify-client-e2e.ps1 -BaseUrl http://127.0.0.1:3000
#
# 参数：
#   -BaseUrl   后端地址，默认公网 Funnel 域名
#   -ApiKey    与客户端 src/services/remoteComputeApi.ts 一致的 X-API-Key
#   -ImagePath 可选，用真实业务截图替代现场生成的哨兵图

param(
  [string]$BaseUrl = "https://api.liyuancan.cn",
  [string]$ApiKey  = "tskey-api-k1wKs6viin11CNTRL-G8wyYHVF9FHCfbNh3pavEHtFS7R7GqV1",
  [string]$ImagePath = ""
)

$ErrorActionPreference = "Stop"
$sentinel = "OCR-SENTINEL-7391"
$results = @()

function Add-Result([string]$name, [bool]$ok, [string]$detail) {
  $script:results += [pscustomobject]@{ Name = $name; Ok = $ok; Detail = $detail }
  $flag = if ($ok) { "PASS" } else { "FAIL" }
  Write-Host ("[{0}] {1} :: {2}" -f $flag, $name, $detail)
}

function New-SentinelImageDataUrl {
  Add-Type -AssemblyName System.Drawing
  $bmp = New-Object System.Drawing.Bitmap 1100, 320
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.Clear([System.Drawing.Color]::White)
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit

  $fontCn = $null
  try { $fontCn = New-Object System.Drawing.Font("Microsoft YaHei", 30, [System.Drawing.FontStyle]::Bold) }
  catch { $fontCn = New-Object System.Drawing.Font("Arial", 30, [System.Drawing.FontStyle]::Bold) }
  $fontEn = New-Object System.Drawing.Font("Arial", 34, [System.Drawing.FontStyle]::Bold)
  $brush = [System.Drawing.Brushes]::Black

  $g.DrawString("菇事通云端 OCR 验证", $fontCn, $brush, 40, 50)
  $g.DrawString($sentinel, $fontEn, $brush, 40, 160)
  $g.Dispose()

  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  $b64 = [Convert]::ToBase64String($ms.ToArray())
  $ms.Dispose()
  return "data:image/png;base64," + $b64
}

Write-Host "BaseUrl = $BaseUrl"
Write-Host ""

# ---------- 1. 后端健康 ----------
try {
  $health = Invoke-RestMethod -Uri "$BaseUrl/api/health" -Method Get -TimeoutSec 15
  Add-Result "后端 /api/health" ($health.status -eq "ok") ("status=" + $health.status)
} catch {
  Add-Result "后端 /api/health" $false $_.Exception.Message
}

# ---------- 2. 运算类型注册 ----------
try {
  $types = Invoke-RestMethod -Uri "$BaseUrl/api/compute/types" -Method Get -TimeoutSec 15
  $hasOcr = $false
  if ($types.available_types -contains "ocr_image") { $hasOcr = $true }
  Add-Result "app-server 已注册 ocr_image" $hasOcr ("types=" + ($types.available_types -join ","))
} catch {
  Add-Result "app-server 已注册 ocr_image" $false $_.Exception.Message
}

# ---------- 3. OCR 微服务健康透传 ----------
try {
  $ocrHealth = Invoke-RestMethod -Uri "$BaseUrl/api/compute/ocr/health" -Method Get -TimeoutSec 15
  Add-Result "OCR 微服务健康透传" ([bool]$ocrHealth.available) ("available=" + $ocrHealth.available + " engine=" + $ocrHealth.upstream.engine + " model_loaded=" + $ocrHealth.upstream.model_loaded)
} catch {
  Add-Result "OCR 微服务健康透传" $false ("接口不可用（若未打路由补丁属预期）: " + $_.Exception.Message)
}

# ---------- 4. 真实 OCR 请求（与客户端完全同一条链路） ----------
$imageData = ""
if ($ImagePath -ne "") {
  if (-not (Test-Path $ImagePath)) {
    Write-Host "找不到图片: $ImagePath"
    exit 1
  }
  $bytes = [System.IO.File]::ReadAllBytes((Resolve-Path $ImagePath))
  $imageData = "data:image/png;base64," + [Convert]::ToBase64String($bytes)
  Write-Host "使用真实图片: $ImagePath"
} else {
  $imageData = New-SentinelImageDataUrl
  Write-Host "已现场生成哨兵图（含 $sentinel）"
}

$body = @{
  task_type  = "ocr_image"
  input_data = @{ image = $imageData }
} | ConvertTo-Json -Depth 6 -Compress

try {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $resp = Invoke-RestMethod -Uri "$BaseUrl/api/compute/sync" -Method Post -TimeoutSec 40 `
    -Headers @{ "X-API-Key" = $ApiKey } -ContentType "application/json; charset=utf-8" `
    -Body ([System.Text.Encoding]::UTF8.GetBytes($body))
  $sw.Stop()

  $text = ""
  if ($resp.result -and $resp.result.text) { $text = [string]$resp.result.text }
  $squeezed = ($text -replace "\s", "")

  $ok = ($resp.success -eq $true) -and ($text.Length -gt 0)
  Add-Result "POST /api/compute/sync (ocr_image)" $ok ("success=" + $resp.success + " wall_ms=" + $sw.ElapsedMilliseconds + " text=" + $text.Replace("`n", " | "))

  if ($ImagePath -eq "") {
    $hit = ($squeezed -like "*7391*") -and ($squeezed.ToUpper() -like "*SENTINEL*")
    Add-Result "识别文本命中哨兵串（防硬编码）" $hit ("text=" + $text.Replace("`n", " | "))
  }
} catch {
  Add-Result "POST /api/compute/sync (ocr_image)" $false $_.Exception.Message
}

# ---------- 5. 边界：缺图 ----------
try {
  $body2 = @{ task_type = "ocr_image"; input_data = @{} } | ConvertTo-Json -Depth 5 -Compress
  $null = Invoke-RestMethod -Uri "$BaseUrl/api/compute/sync" -Method Post -TimeoutSec 20 `
    -Headers @{ "X-API-Key" = $ApiKey } -ContentType "application/json" `
    -Body ([System.Text.Encoding]::UTF8.GetBytes($body2))
  Add-Result "边界：缺 image 应报错" $false "预期失败但返回了成功"
} catch {
  $code = 0
  $detail = ""
  if ($_.Exception.Response) {
    $code = [int]$_.Exception.Response.StatusCode
    $reader = New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream())
    $detail = $reader.ReadToEnd()
  }
  $okEdge = ($code -eq 500) -and ($detail -like "*missing_image*")
  Add-Result "边界：缺 image → 500 compute_failed/missing_image" $okEdge ("status=" + $code + " body=" + $detail)
}

$total = $results.Count
$passed = ($results | Where-Object { $_.Ok }).Count
Write-Host ""
Write-Host ("合计 {0}/{1} 通过" -f $passed, $total)
if ($passed -ne $total) { exit 1 }
