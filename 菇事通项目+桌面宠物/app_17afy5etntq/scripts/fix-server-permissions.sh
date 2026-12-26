#!/usr/bin/env bash
# ==============================================================================
# 菇事通 云服务器 权限修复 + 发布目录对齐（root 执行，一次即可）
#
# 背景：
#   1) /api/admin/publish 恒 500，根因是文件属主——app-server 进程无权写
#      /opt/nginx/html/{downloads,updates,manifest}，multer 落盘阶段即抛错；
#   2) /updates/ 是 nginx 的 alias 目标（公网下载安装包、热更新清单都在这里），
#      而服务端 admin.js 的下载目录可能与 nginx 实际 alias 目录不是同一个，
#      即使修好权限，发布出去的文件也可能不出现在 /updates/ 下。
#
# 本脚本做三件事：
#   A. 识别真实路径：nginx 的 /updates/ alias 目录、服务端 admin.js 的下载目录、manifest 目录
#   B. 把这些目录属主改回 app-server 运行用户（恢复 /api/admin/publish）
#   C. 若下载目录与 nginx alias 目录不一致，自动对齐（空目录直接软链，非空则改配置并回滚保护）
#
# 用法（三选一，均以 root 身份执行）：
#   1) 阿里云控制台 → ECS → 云助手 → 执行命令：  bash fix-server-permissions.sh
#   2) 阿里云控制台 → ECS → 远程连接（Workbench）：粘贴本文件全部内容
#   3) 已能 SSH 的机器：scp 本文件到服务器后 bash fix-server-permissions.sh
#
# 本脚本幂等、不删除业务数据；改动前会自动备份被修改的文件。
# ==============================================================================
set -uo pipefail

HTML_ROOT=/opt/nginx/html
say() { echo "[$(date '+%F %T')] $*"; }

# ---------------------------------------------------------------- 0. 定位 nginx 配置
say "定位 nginx 配置…"
NGINX_CONF=""
for C in /etc/nginx/nginx.conf /usr/local/nginx/conf/nginx.conf /opt/nginx/conf/nginx.conf \
         /etc/nginx/conf.d/*.conf /usr/local/nginx/conf/conf.d/*.conf; do
  [ -f "$C" ] || continue
  if grep -q "location" "$C" 2>/dev/null; then
    if [ -z "$NGINX_CONF" ]; then NGINX_CONF="$C"; else NGINX_CONF="$NGINX_CONF $C"; fi
  fi
done
[ -z "$NGINX_CONF" ] && NGINX_CONF=$(find / -maxdepth 5 -name nginx.conf -type f 2>/dev/null | head -3 | tr '\n' ' ')
say "nginx 配置：$NGINX_CONF"

# /updates/ 的 alias 目录
ALIAS_DIR=""
for C in $NGINX_CONF; do
  A=$(awk '/location[[:space:]]+\^?~?[[:space:]]*\/updates\//{f=1} f&&/alias[[:space:]]/{print $2; exit}' "$C" 2>/dev/null | tr -d '";')
  [ -n "$A" ] && { ALIAS_DIR="$A"; break; }
done
[ -n "$ALIAS_DIR" ] && ALIAS_DIR="${ALIAS_DIR%/}" && say "nginx /updates/ → $ALIAS_DIR" || say "nginx /updates/ alias 目录未识别到"

# ---------------------------------------------------------------- 1. 服务端 admin.js 的下载目录
ADMIN_JS=""
for F in /opt/app-server/routes/admin.js /opt/app-server/app-server/routes/admin.js \
         /root/app-server/routes/admin.js /opt/mogu/backend/routes/admin.js; do
  [ -f "$F" ] && { ADMIN_JS="$F"; break; }
done
DOWNLOAD_DIR=""; MANIFEST_DIR=""
if [ -n "$ADMIN_JS" ]; then
  say "服务端 admin.js：$ADMIN_JS"
  D=$(grep -oE "downloadDir[[:space:]]*=[[:space:]]*['\"][^'\"]+['\"]" "$ADMIN_JS" | head -1 | sed -E "s/.*['\"]([^'\"]+)['\"].*/\1/")
  M=$(grep -oE "manifestPath[[:space:]]*=[[:space:]]*['\"][^'\"]+['\"]" "$ADMIN_JS" | head -1 | sed -E "s/.*['\"]([^'\"]+)['\"].*/\1/")
  [ -n "$D" ] && { DOWNLOAD_DIR="$D"; say "  downloadDir  = $D"; }
  [ -n "$M" ] && { MANIFEST_DIR="$M"; say "  manifestPath = $M"; }
fi

# Windows 开发机遗留路径在 Linux 上无意义，回落到默认
case "$DOWNLOAD_DIR" in D:/*) DOWNLOAD_DIR="";; esac
case "$MANIFEST_DIR" in D:/*) MANIFEST_DIR="";; esac
[ -z "$DOWNLOAD_DIR" ] && DOWNLOAD_DIR="$HTML_ROOT/downloads"
[ -z "$MANIFEST_DIR" ] && MANIFEST_DIR="$HTML_ROOT/manifest"

# ---------------------------------------------------------------- 2. app-server 运行用户
say "定位 app-server 运行用户…"
APPUSER=""
for UNIT in app-server app-server.service mogu-app-server backend mogu-backend app; do
  U=$(systemctl show "$UNIT" -p User --value 2>/dev/null | head -1)
  if [ -n "$U" ] && [ "$U" != "none" ]; then APPUSER="$U"; say "  单元 $UNIT → User=$U"; break; fi
done
if [ -z "$APPUSER" ]; then
  APPUSER=$(ps -eo user=,cmd= 2>/dev/null | grep -E "node .*(app-server|app\.js|server\.js)" | grep -v grep | awk '{print $1}' | head -1)
  [ -n "$APPUSER" ] && say "  从进程反查 → $APPUSER"
fi
if [ -z "$APPUSER" ]; then
  APPUSER=$(stat -c '%U' "$HTML_ROOT" 2>/dev/null || echo www-data)
  say "  回退取值 → $APPUSER"
fi
say "app-server 运行用户：$APPUSER"

# ---------------------------------------------------------------- 3. 建目录 + 改属主
say "创建目录并修正属主/权限…"
DIRS="$DOWNLOAD_DIR $MANIFEST_DIR $HTML_ROOT/downloads $HTML_ROOT/updates"
[ -n "$ALIAS_DIR" ] && DIRS="$DIRS $ALIAS_DIR"
for D in $DIRS; do
  mkdir -p "$D" 2>/dev/null || true
  chown -R "$APPUSER" "$D" 2>/dev/null || true
  chmod -R u+rwX,g+rwX,o+rX "$D" 2>/dev/null || true
  say "  $D → $(stat -c '%U:%G %a' "$D" 2>/dev/null || echo '创建失败')"
done

# ---------------------------------------------------------------- 4. 对齐下载目录与 nginx alias 目录
if [ -n "$ALIAS_DIR" ] && [ "$ALIAS_DIR" != "$DOWNLOAD_DIR" ]; then
  say "下载目录($DOWNLOAD_DIR) 与 nginx alias 目录($ALIAS_DIR) 不一致 → 对齐"
  if [ -z "$(ls -A "$DOWNLOAD_DIR" 2>/dev/null)" ]; then
    # 下载目录为空：直接换成指向 alias 目录的软链（无需改代码、无需重启）
    rmdir "$DOWNLOAD_DIR" 2>/dev/null && ln -sfn "$ALIAS_DIR" "$DOWNLOAD_DIR" \
      && say "  已将 $DOWNLOAD_DIR 软链到 $ALIAS_DIR"
  else
    # 下载目录非空：改服务端配置指向 alias 目录（带备份与回滚）
    say "  下载目录非空，改为修补 admin.js 的 downloadDir 指向 $ALIAS_DIR"
    if [ -n "$ADMIN_JS" ] && grep -q "$DOWNLOAD_DIR" "$ADMIN_JS"; then
      cp -a "$ADMIN_JS" "$ADMIN_JS.bak-$(date +%Y%m%d-%H%M%S)"
      sed -i "s#${DOWNLOAD_DIR}#${ALIAS_DIR}#g" "$ADMIN_JS"
      if systemctl restart app-server 2>/dev/null || systemctl restart app-server.service 2>/dev/null; then
        sleep 3
        if curl -fsS --max-time 8 http://127.0.0.1/api/health >/dev/null 2>&1 || curl -fsS --max-time 8 https://liyuancan.cn/api/health >/dev/null 2>&1; then
          say "  ✔ 重启后健康检查通过"
        else
          say "  ! 健康检查未通过，尝试回滚"
          for B in $(ls -t "$ADMIN_JS".bak-* 2>/dev/null | head -1); do cp -a "$B" "$ADMIN_JS"; done
          systemctl restart app-server 2>/dev/null || true
        fi
      else
        say "  ! 重启失败，回滚配置"
        for B in $(ls -t "$ADMIN_JS".bak-* 2>/dev/null | head -1); do cp -a "$B" "$ADMIN_JS"; done
      fi
    fi
  fi
fi

# ---------------------------------------------------------------- 5. 可写性 / 读权限自检
say "可写性自检…"
TESTF="$DOWNLOAD_DIR/.perm_test_$$"
if runuser -u "$APPUSER" -- touch "$TESTF" 2>/dev/null || sudo -u "$APPUSER" touch "$TESTF" 2>/dev/null; then
  rm -f "$TESTF"; say "  ✔ app-server($APPUSER) 可写 $DOWNLOAD_DIR"
else
  rm -f "$TESTF" 2>/dev/null; say "  ✘ 仍不可写：ls -ld $DOWNLOAD_DIR"
fi
NGINX_USER=$(ps -eo user=,comm= 2>/dev/null | awk '$2 ~ /nginx/ {print $1; exit}')
if [ -n "$NGINX_USER" ]; then
  if runuser -u "$NGINX_USER" -- test -r "$ALIAS_DIR" 2>/dev/null || sudo -u "$NGINX_USER" test -r "$ALIAS_DIR" 2>/dev/null; then
    say "  ✔ nginx($NGINX_USER) 可读 $ALIAS_DIR"
  else
    say "  ! nginx($NGINX_USER) 读不到 $ALIAS_DIR → chmod -R o+rX $ALIAS_DIR"
  fi
fi

say "完成。现在可调用 POST /api/admin/publish 发布新版本（无需 SSH）。"
say "注意：发布时 version 请传纯语义化版本号（如 0.3.138），否则 latest.yml 无法被 electron-updater 解析。"
