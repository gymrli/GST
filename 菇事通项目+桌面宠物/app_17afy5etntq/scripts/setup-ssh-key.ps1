# ============================================================
#  Mogu dual-server - install ops SSH public key (jianji1)
#  Installs the key into administrators_authorized_keys with the
#  ACL sshd requires, then restarts sshd. Run once, elevated.
# ============================================================
$ErrorActionPreference = 'Continue'

# ---- self elevate ----
$id = [Security.Principal.WindowsIdentity]::GetCurrent()
$pr = New-Object Security.Principal.WindowsPrincipal($id)
if (-not $pr.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host 'Not elevated - requesting administrator rights (click YES)...' -ForegroundColor Yellow
    try {
        Start-Process -FilePath 'powershell.exe' -Verb RunAs -WindowStyle Normal `
            -ArgumentList '-NoExit', '-NoProfile', '-Command', 'irm http://100.119.187.110/deploy/setup-ssh-key.txt | iex'
    } catch { Write-Host 'Elevation cancelled.' -ForegroundColor Red }
    return
}

$KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIA8dZe10ANrW37wfB0Yq8W+eHNzOzdnLgDcSzWf0NwcC mogu-ops@cqjxsc'
$sshDir = Join-Path $env:ProgramData 'ssh'
$file   = Join-Path $sshDir 'administrators_authorized_keys'

if (-not (Test-Path $sshDir)) { New-Item -ItemType Directory -Path $sshDir -Force | Out-Null }

$cur = ''
if (Test-Path $file) { $cur = Get-Content $file -Raw -ErrorAction SilentlyContinue }
if ($cur -notmatch 'mogu-ops@cqjxsc') {
    if ($cur -and -not $cur.EndsWith("`n")) { Add-Content -Path $file -Value '' -Encoding ascii }
    Add-Content -Path $file -Value $KEY -Encoding ascii
    Write-Host 'public key added'
} else {
    Write-Host 'public key already present'
}

# sshd refuses keys when ACL is too open: owner Administrators/SYSTEM only
icacls $file /inheritance:r | Out-Null
icacls $file /grant 'Administrators:F' | Out-Null
icacls $file /grant 'SYSTEM:F' | Out-Null
Write-Host 'ACL fixed'
icacls $file

Set-Service sshd -StartupType Automatic | Out-Null
Restart-Service sshd -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2
$svc = Get-Service sshd
Write-Host ("sshd: {0}" -f $svc.Status)
Write-Host ''
Write-Host 'DONE. key installed, no password needed any more.' -ForegroundColor Green
