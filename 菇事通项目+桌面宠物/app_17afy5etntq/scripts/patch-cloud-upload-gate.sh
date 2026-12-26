#!/usr/bin/env bash
# 放宽云服务器「后端上传门禁」：只把 location /api/ 里的 client_max_body_size 调到 300m
# （客户端安装包约 110MB，原来 64m 会被 nginx 直接 413 Request Entity Too Large）
#
# 2026-12-23 已在正式服务器（8.160.172.34）执行过，结果：
#   /etc/nginx/sites-available/mogu       第 64 行 64m → 300m
#   /etc/nginx/sites-available/mogu-ssl   第 86 行 64m → 300m（HTTPS 8443 入口）
# 本脚本可重复执行（已是 300m 则不改），改前自动备份，改完 nginx -t + reload。
set -euo pipefail

TARGET="300m"
FILES=(
  /etc/nginx/sites-available/mogu
  /etc/nginx/sites-available/mogu-ssl
)
STAMP="$(date +%Y%m%d-%H%M%S)"
CHANGED=0

for f in "${FILES[@]}"; do
  [ -f "$f" ] || continue
  tmp="$(mktemp)"
  python3 - "$f" "$tmp" "$TARGET" <<'PY'
import re, sys
src, dst, target = sys.argv[1], sys.argv[2], sys.argv[3]
text = open(src, 'r', encoding='utf-8').read()
# 只改 location /api/ { ... } 块内的 client_max_body_size，不动 /mapi/（20m）与 /api/heling/（1m）
pattern = re.compile(r'(location\s+/api/\s*\{[^}]*?client_max_body_size\s+)(\d+[kKmMgG]);', re.S)
new, n = pattern.subn(lambda m: m.group(1) + target + ';', text)
if n == 0:
    open(dst, 'w', encoding='utf-8').write(text)
    sys.exit(2)
open(dst, 'w', encoding='utf-8').write(new)
PY
  rc=$?
  if [ "$rc" -eq 2 ]; then
    rm -f "$tmp"
    echo "未找到 location /api/ 的 client_max_body_size：$f（跳过）"
    continue
  fi
  if cmp -s "$f" "$tmp"; then
    rm -f "$tmp"
    echo "已是目标值，无需修改：$f"
  else
    cp -a "$f" "${f}.bak-${STAMP}"
    mv "$tmp" "$f"
    echo "已修改：$f（备份：${f}.bak-${STAMP}）"
    grep -n -A12 'location /api/ {' "$f" | grep 'client_max_body_size' || true
    CHANGED=$((CHANGED + 1))
  fi
done

nginx -t
if [ "$CHANGED" -gt 0 ]; then
  systemctl reload nginx
  echo "nginx 已重载，/api/ 上传门禁已放宽到 ${TARGET}"
else
  echo "配置无变化，未重载 nginx"
fi
