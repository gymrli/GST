#!/usr/bin/env bash
# ==============================================================================
# 菇事通 V0.3.138 一键发布（云服务器 8.160.172.34 / liyuancan.cn）
#
# 本脚本幂等：可重复执行；已存在同版本记录时只做更新，不会重复插入。
# 包含 4 件事：
#   1. 等待 SSH 可用（期间持续显示本机当前出口 IP，便于在阿里云安全组放行）
#   2. 上传安装包 / blockmap / latest.yml / 网页热更新包 / manifest
#   3. 修复 app-server 对 /opt/nginx/html 的写权限（EACCES，会让 /api/admin/publish 恒 500）
#   4. 登记 app_versions(version_code=3138) 并做端到端校验
#
# 用法（在能 SSH 到服务器的机器上执行）：
#   bash deploy-0.3.138.sh
# 环境变量可选：
#   HOST=8.160.172.34  KEY=~/.ssh/mogu_jianji1  VER=0.3.138  CODE=3138
#   WAIT_MINUTES=360   （最长等待 SSH 的分钟数，默认 360）
#
# 若 SSH 始终不通（阿里云安全组未放行本机出口 IP），最快的替代方案是：
#   以 root 在阿里云控制台「云助手」执行 scripts/fix-server-permissions.sh，
#   之后发版可直接走 HTTP 接口，无需 SSH。
# ==============================================================================
set -uo pipefail

HOST="${HOST:-8.160.172.34}"
KEY="${KEY:-$HOME/.ssh/mogu_jianji1}"
PROJ="${PROJ:-G:/工作台源码/菇事通项目+桌面宠物/app_17afy5etntq}"
WEBROOT="${WEBROOT:-D:/nginx/html}"
VER="${VER:-0.3.138}"
CODE="${CODE:-3138}"
WAIT_MINUTES="${WAIT_MINUTES:-360}"
EXE="MushroomTool-V${VER}.exe"
SHA256_EXPECT="${SHA256_EXPECT:-649a9afad57bade3953023551035758dd20cf449cbc4c30322752e79a49b2b9e}"
SIZE_EXPECT="${SIZE_EXPECT:-198325472}"
CHANGELOG="${CHANGELOG:-修复：鹿茸菇/双孢菇「耗材申购-物资库」输入延迟与打开卡顿。采购页不再连带读取约 9.7MB 全量考勤数据（此前产生最长 867ms 主线程阻塞）；物资库表格行改为按行增量渲染，点选输入框不再整页重渲染。实测打开物资库 991ms→118ms、连续输入无长任务（原先 30 字符产生 4 个长任务共 234ms），按键上屏 P95 由 74.9ms 降至 35.4ms。另：客户端 GPU 子进程沙箱兼容修复，避免在受限进程环境下启动即崩溃。}"

say() { echo "[$(date +%H:%M:%S)] $*"; }

# ---------------------------------------------------------------- 前置检查
say "检查本地产物…"
for f in "$PROJ/release/$EXE" "$PROJ/release/$EXE.blockmap" "$PROJ/release/latest.yml"; do
  [ -f "$f" ] || { echo "缺少产物: $f" >&2; exit 1; }
done
[ -f "$WEBROOT/downloads/web/latest.json" ] || { echo "缺少网页热更新包: $WEBROOT/downloads/web/latest.json" >&2; exit 1; }
[ -f "$WEBROOT/manifest/latest.json" ] || { echo "缺少 manifest: $WEBROOT/manifest/latest.json" >&2; exit 1; }

LOCAL_SHA=$(sha256sum "$PROJ/release/$EXE" | awk '{print $1}')
LOCAL_SIZE=$(stat -c '%s' "$PROJ/release/$EXE")
if [ "$LOCAL_SHA" != "$SHA256_EXPECT" ]; then
  echo "本地 exe sha256 与预期不一致：$LOCAL_SHA != $SHA256_EXPECT" >&2; exit 1
fi
if [ "$LOCAL_SIZE" != "$SIZE_EXPECT" ]; then
  echo "本地 exe 大小与预期不一致：$LOCAL_SIZE != $SIZE_EXPECT" >&2; exit 1
fi
say "本地产物校验通过 sha256=${LOCAL_SHA:0:16}… size=$LOCAL_SIZE"

ssh_ok() { ssh -o ConnectTimeout=10 -o BatchMode=yes -o StrictHostKeyChecking=no -i "$KEY" root@"$HOST" "echo ok" >/dev/null 2>&1; }
egress_ip() {
  (curl -fsS --max-time 8 https://api.ipify.org 2>/dev/null || curl -fsS --max-time 8 https://ipv4.icanhazip.com 2>/dev/null || echo "未知") | tr -d '\r\n'
}

# ---------------------------------------------------------------- 等待 SSH
say "等待 SSH ($HOST:22) 可用…最长时间 ${WAIT_MINUTES} 分钟"
say "若长时间不通，请在阿里云安全组放行本机出口 IP 到 22 端口"
DEADLINE=$(( $(date +%s) + WAIT_MINUTES * 60 ))
LAST_IP=""
while :; do
  if ssh_ok; then say "SSH 已就绪"; break; fi
  NOW=$(date +%s)
  if [ "$NOW" -ge "$DEADLINE" ]; then
    say "等待超时，SSH 仍不可用"
    say "改用方案：在阿里云控制台「云助手」以 root 执行 scripts/fix-server-permissions.sh"
    exit 2
  fi
  IP=$(egress_ip)
  if [ "$IP" != "$LAST_IP" ]; then
    LAST_IP="$IP"
    say "  当前出口 IP：$IP  ← 请在阿里云安全组放行此 IP 到 22 端口"
  fi
  sleep 20
done

# ---------------------------------------------------------------- 上传
say "上传安装包与 blockmap…"
for attempt in 1 2 3; do
  if scp -q -o ConnectTimeout=20 -i "$KEY" "$PROJ/release/$EXE" "$PROJ/release/$EXE.blockmap" root@"$HOST":/root/; then
    say "  上传成功（第 $attempt 次）"; break
  fi
  [ "$attempt" = 3 ] && { echo "安装包上传失败" >&2; exit 1; }
  say "  上传失败，重试…"; sleep 10
done

say "上传网页热更新包与清单…"
ssh -o BatchMode=yes -i "$KEY" root@"$HOST" "mkdir -p /opt/nginx/html/updates/web /opt/nginx/html/downloads/web"
scp -q -r -i "$KEY" "$WEBROOT/downloads/web/." root@"$HOST":/opt/nginx/html/downloads/web/
scp -q -r -i "$KEY" "$WEBROOT/downloads/web/." root@"$HOST":/opt/nginx/html/updates/web/
scp -q -i "$KEY" "$WEBROOT/manifest/latest.json" root@"$HOST":/opt/nginx/html/manifest/latest.json
scp -q -i "$KEY" "$PROJ/release/latest.yml" root@"$HOST":/opt/nginx/html/updates/latest.yml
scp -q -i "$KEY" "$PROJ/release/latest.yml" root@"$HOST":/opt/nginx/html/downloads/latest.yml

# ---------------------------------------------------------------- 落盘 + 权限 + 登记
say "落盘、修复权限、登记版本…"
CHANGELOG_ESCAPED=$(printf '%s' "$CHANGELOG" | sed "s/'/''/g")
ssh -o BatchMode=yes -i "$KEY" root@"$HOST" "bash -s" <<REMOTE
set -u
HTML_ROOT=/opt/nginx/html
cd \$HTML_ROOT/updates
TS=\$(date +%Y%m%d-%H%M%S)
mkdir -p /root/bak-\$TS
[ -f '$EXE' ] && cp -a '$EXE' /root/bak-\$TS/ || true
[ -f '$EXE.blockmap' ] && cp -a '$EXE.blockmap' /root/bak-\$TS/ || true
[ -f latest.yml ] && cp -a latest.yml /root/bak-\$TS/ || true
mv -f /root/'$EXE' /root/'$EXE.blockmap' . 2>/dev/null || true

# --- 修复 app-server 写权限（根因：EACCES 导致 /api/admin/publish 恒 500）---
APPUSER=\$(systemctl show app-server -p User --value 2>/dev/null | head -1)
[ -z "\$APPUSER" ] || [ "\$APPUSER" = 'none' ] && APPUSER=\$(ps -eo user=,cmd= 2>/dev/null | grep -E 'node .*(app-server|app\.js)' | grep -v grep | awk '{print \$1}' | head -1)
[ -z "\$APPUSER" ] && APPUSER=www-data
echo "app-server 运行用户: \$APPUSER"
mkdir -p \$HTML_ROOT/updates \$HTML_ROOT/downloads \$HTML_ROOT/manifest
for D in \$HTML_ROOT/updates \$HTML_ROOT/downloads \$HTML_ROOT/manifest; do
  chown -R "\$APPUSER" "\$D" 2>/dev/null || true
  chmod -R u+rwX,g+rwX,o+rX "\$D"
done
chmod 644 '$EXE' '$EXE.blockmap' latest.yml
chmod 644 \$HTML_ROOT/manifest/latest.json

echo '--- 服务器端 sha256 校验 ---'
sha256sum '$EXE'
stat -c '%s bytes' '$EXE'

echo '--- 登记 app_versions（先 UPDATE 后 INSERT，不依赖唯一键）---'
set -a; . /etc/app-server.env; set +a
mysql -u "\$DB_USER" -p"\$DB_PASSWORD" "\$DB_NAME" <<'SQL'
UPDATE app_versions SET
  version_name='菇事通V0.3.138',
  download_url='https://liyuancan.cn/updates/$EXE',
  file_size=$SIZE_EXPECT,
  file_hash='$SHA256_EXPECT',
  changelog='$CHANGELOG_ESCAPED',
  is_published=1, published_at=NOW()
WHERE version_code=$CODE AND platform='windows';
INSERT INTO app_versions
(version_code, version_name, platform, download_url, file_size, file_hash, changelog, min_required_version, is_force_update, is_published, published_at)
SELECT $CODE, '菇事通V0.3.138', 'windows',
 'https://liyuancan.cn/updates/$EXE', $SIZE_EXPECT, '$SHA256_EXPECT',
 '$CHANGELOG_ESCAPED', 0, 0, 1, NOW()
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM app_versions WHERE version_code=$CODE AND platform='windows');
SQL

systemctl restart app-server 2>/dev/null || echo '（app-server 重启失败，不影响发布结果）'
sleep 3
echo "app-server 状态: \$(systemctl is-active app-server 2>/dev/null || echo unknown)"
echo '--- 服务器端最终状态 ---'
ls -la \$HTML_ROOT/updates/ | grep -E '0\.3\.138|latest\.yml'
head -c 160 \$HTML_ROOT/updates/web/latest.json; echo
REMOTE

# ---------------------------------------------------------------- 端到端校验
say "端到端校验…"
curl -fsS "https://liyuancan.cn/api/check-update" | head -c 400; echo
say "安装包可下载性："
curl -fsSI "https://liyuancan.cn/updates/$EXE" | head -n 8
say "latest.yml："
curl -fsS "https://liyuancan.cn/updates/latest.yml"
say "发布完成：V$VER（version_code=$CODE）"
