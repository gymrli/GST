#!/usr/bin/env bash
# 菇事通云端健康体检
# 用法: bash health-check.sh [服务器IP]
# 依赖: 本机已配置 SSH 密钥，无需密码登录

set -uo pipefail

SRV="${1:-8.160.172.34}"
KEY="${HOME}/.ssh/mogu_jianji1"
SSH=(ssh -i "$KEY" -o BatchMode=yes -o ConnectTimeout=10 "root@${SRV}")

pass=0; fail=0; warn=0
ok()   { printf "  \033[32m✓\033[0m %-38s %s\n" "$1" "${2:-}"; pass=$((pass+1)); }
bad()  { printf "  \033[31m✗\033[0m %-38s %s\n" "$1" "${2:-}"; fail=$((fail+1)); }
note() { printf "  \033[33m!\033[0m %-38s %s\n" "$1" "${2:-}"; warn=$((warn+1)); }

echo "=============================================================="
echo " 菇事通云端体检  ${SRV}  $(date '+%Y-%m-%d %H:%M:%S')"
echo "=============================================================="

# ---------- 1. 连通性 ----------
echo
echo "[1] SSH 连通"
if "${SSH[@]}" 'echo ok' 2>/dev/null | grep -q ok; then
  ok "SSH 登录"
else
  bad "SSH 登录" "无法连接，后续检查跳过"
  exit 1
fi

# ---------- 2. 服务状态 ----------
echo
echo "[2] 服务状态"
svc_out=$("${SSH[@]}" 'for s in mysql app-server mogu-api nginx wg-quick@wg0; do printf "%s=%s\n" "$s" "$(systemctl is-active $s 2>/dev/null)"; done' 2>/dev/null)
while IFS='=' read -r name state; do
  [ -z "$name" ] && continue
  if [ "$state" = "active" ]; then ok "$name" "active"; else bad "$name" "$state"; fi
done <<< "$svc_out"

# ---------- 3. 端口监听 ----------
echo
echo "[3] 端口绑定"
port_out=$("${SSH[@]}" 'ss -lntup 2>/dev/null' 2>/dev/null)
if echo "$port_out" | grep -qE '[[:space:]]10\.8\.0\.1:80[[:space:]]'; then
  ok "Nginx 绑在 10.8.0.1:80" "仅组网可达"
elif echo "$port_out" | grep -qE '[[:space:]](0\.0\.0\.0|\*|\[::\]):80[[:space:]]'; then
  bad "Nginx 监听 0.0.0.0:80" "已对公网暴露，需立即修正"
else
  note "Nginx 80 端口" "未检测到监听"
fi
echo "$port_out" | grep -q ':51820' && ok "WireGuard UDP 51820" || bad "WireGuard UDP 51820" "未监听"
echo "$port_out" | grep -q ':3000' && ok "app-server 3000" || bad "app-server 3000" "未监听"
echo "$port_out" | grep -q ':3100' && ok "mogu-api 3100" || bad "mogu-api 3100" "未监听"

# ---------- 4. 公网暴露面 ----------
echo
echo "[4] 公网暴露面（应全部不可达）"
for p in 80 443 3000 3306; do
  code=$(curl -s -m 5 -o /dev/null -w "%{http_code}" "http://${SRV}:${p}/" 2>/dev/null)
  if [ "$code" = "000" ]; then
    ok "公网 ${p}" "拒绝/超时（正常）"
  else
    bad "公网 ${p}" "返回 $code，存在暴露风险"
  fi
done

# ---------- 5. 接口 ----------
echo
echo "[5] 业务接口（组网内自测）"
api_out=$("${SSH[@]}" 'for p in "/mogu/" "/app-mobile/" "/mapi/health" "/api/check-update?platform=windows&version_code=228"; do printf "%s|%s\n" "$p" "$(curl -s -o /dev/null -w "%{http_code}" -m 20 "http://10.8.0.1$p")"; done' 2>/dev/null)
while IFS='|' read -r path code; do
  [ -z "$path" ] && continue
  if [ "$code" = "200" ] || [ "$code" = "301" ]; then ok "$path" "$code"; else bad "$path" "$code"; fi
done <<< "$api_out"

# ---------- 6. 性能 ----------
echo
echo "[6] 关键接口耗时"
perf=$("${SSH[@]}" 'curl -s -m 60 -o /dev/null -w "%{time_total}" "http://127.0.0.1:3000/api/data/latest?user_id=1"' 2>/dev/null)
if [ -n "$perf" ]; then
  # 用 awk 比较浮点
  if awk -v t="$perf" 'BEGIN{exit !(t < 3)}'; then
    ok "data/latest" "${perf}s（正常，<3s）"
  else
    bad "data/latest" "${perf}s（过慢，检查窗口函数与索引）"
  fi
fi

# ---------- 7. 数据 ----------
echo
echo "[7] 数据"
data_out=$("${SSH[@]}" 'mysql -uroot -N -e "SELECT CONCAT(COUNT(*),\"/\",MAX(id)) FROM client_data; SELECT COUNT(*) FROM users;" client_service 2>/dev/null' 2>/dev/null)
cd_line=$(echo "$data_out" | sed -n 1p)
u_line=$(echo "$data_out" | sed -n 2p)
[ -n "$cd_line" ] && ok "client_data 行数/最大id" "$cd_line" || bad "client_data" "查询失败"
[ -n "$u_line" ] && ok "users 表" "$u_line 行" || note "users" "查询失败"

# ---------- 8. 组网 ----------
echo
echo "[8] WireGuard"
wg_peers=$("${SSH[@]}" 'wg show wg0 peers 2>/dev/null | wc -l' 2>/dev/null)
wg_hs=$("${SSH[@]}" 'wg show wg0 latest-handshakes 2>/dev/null | awk -v now="$(date +%s)" "\$2>0 && now-\$2<300 {c++} END{print c+0}"' 2>/dev/null)
ok "已配置 peer" "${wg_peers:-0} 个"
if [ "${wg_hs:-0}" -gt 0 ]; then ok "近5分钟活跃设备" "${wg_hs} 台"; else note "近5分钟活跃设备" "0 台（可能无人使用）"; fi

# ---------- 9. 磁盘与内存 ----------
echo
echo "[9] 资源"
res=$("${SSH[@]}" 'df -h / | tail -1 | awk "{print \$5}"; free -m | awk "/^Mem:/ {print \$3\"/\"\$2\"MB\"}"; ls /var/backups/mysql/*.gz 2>/dev/null | tail -1' 2>/dev/null)
disk=$(echo "$res" | sed -n 1p | tr -d '%')
mem=$(echo "$res" | sed -n 2p)
bak=$(echo "$res" | sed -n 3p)
if [ -n "$disk" ] && [ "$disk" -lt 80 ]; then ok "磁盘使用" "${disk}%"; else bad "磁盘使用" "${disk}%（超过80%）"; fi
[ -n "$mem" ] && ok "内存占用" "$mem"
[ -n "$bak" ] && ok "最新备份" "$(basename "$bak")" || note "数据库备份" "未找到备份文件"

# ---------- 汇总 ----------
echo
echo "=============================================================="
printf " 通过 %d   警告 %d   失败 %d\n" "$pass" "$warn" "$fail"
[ "$fail" -eq 0 ] && echo " 结论：运行正常" || echo " 结论：存在异常，见上方 ✗ 项"
echo "=============================================================="
exit $([ "$fail" -eq 0 ] && echo 0 || echo 1)
