#!/usr/bin/env bash
# H5 前端部署脚本（微信分享 logo 修复 + 绩效加班数据接入）
# ------------------------------------------------------------------
# 用法：在能 SSH 到服务器的机器上运行
#   bash deploy-h5.sh
#
# 前置条件：
#   1. 已安装 Node.js + npm
#   2. 已配置 SSH 密钥到服务器（root@8.160.172.34）
#   3. 服务器 nginx 静态根 /opt/nginx/html，/app-mobile/ 为产物目录
#
# 本脚本做三件事：
#   ① 构建 Expo Web 静态产物（expo export --platform web）
#   ② 注入 og:image / favicon 等 meta 标签（inject-head.mjs）
#   ③ 上传到服务器 /opt/nginx/html/app-mobile/
# ------------------------------------------------------------------

set -euo pipefail

# ===== 配置 =====
SRV="root@8.160.172.34"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_rsa}"
SSH="ssh -i $SSH_KEY -o BatchMode=yes $SRV"
SCP="scp -i $SSH_KEY -o BatchMode=yes"
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)/apps/app"
H5_DIR="$(cd "$(dirname "$0")/.." && pwd)/apps/h5"
DIST_DIR="$APP_DIR/dist"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)

echo "=========================================="
echo "  H5 前端部署脚本"
echo "  时间: $TIMESTAMP"
echo "  服务器: $SRV"
echo "=========================================="

# ===== ① 构建 Expo Web 静态产物 =====
echo ""
echo "[1/4] 构建 Expo Web 静态产物..."
cd "$APP_DIR"
npm run export:web
echo "  ✓ 构建完成 → $DIST_DIR"

# ===== ② 注入 meta 标签 =====
echo ""
echo "[2/4] 注入 og:image / favicon meta 标签..."
node "$APP_DIR/scripts/inject-head.mjs" "$DIST_DIR"
echo "  ✓ 注入完成"

# ===== ③ 验证关键文件 =====
echo ""
echo "[3/4] 验证关键文件..."
for f in share-icon.png favicon.ico favicon-32.png favicon-64.png apple-touch-icon.png index.html; do
  if [ -f "$DIST_DIR/$f" ]; then
    SIZE=$(stat -c%s "$DIST_DIR/$f" 2>/dev/null || stat -f%z "$DIST_DIR/$f" 2>/dev/null || echo "?")
    echo "  ✓ $f ($SIZE bytes)"
  else
    echo "  ✗ $f 不存在！"
    exit 1
  fi
done

# 验证 og:image 已注入
if grep -q 'og:image' "$DIST_DIR/index.html"; then
  echo "  ✓ og:image 已注入 index.html"
else
  echo "  ✗ og:image 未注入！"
  exit 1
fi

# ===== ④ 上传到服务器 =====
echo ""
echo "[4/4] 上传到服务器..."
# 打包（排除大体积文件）
tar -czf /tmp/h5-deploy.tar.gz -C "$DIST_DIR" .

# 备份线上当前版本
$SSH "cp -a /opt/nginx/html/app-mobile /opt/nginx/html/app-mobile.bak-$TIMESTAMP"

# 上传并解压
$SCP /tmp/h5-deploy.tar.gz $SRV:/root/
$SSH "tar -xzf /root/h5-deploy.tar.gz -C /opt/nginx/html/app-mobile && chown -R www-data:www-data /opt/nginx/html/app-mobile"

# 清理
rm -f /tmp/h5-deploy.tar.gz

echo ""
echo "=========================================="
echo "  部署完成！"
echo "=========================================="
echo ""
echo "验收（在服务器上运行）："
echo "  $SSH 'curl -s -o /dev/null -w \"%{http_code}\" http://10.8.0.1/app-mobile/'"
echo "  期望: 200"
echo ""
echo "  $SSH 'curl -s http://10.8.0.1/app-mobile/share-icon.png | head -c 4 | xxd'"
echo "  期望: PNG 魔数 (89 50 4e 47)"
echo ""
echo "  $SSH 'grep og:image /opt/nginx/html/app-mobile/index.html'"
echo "  期望: 含 og:image 标签"
echo ""
echo "公网验收（在自己电脑上）："
echo "  curl -s -o /dev/null -w \"%{http_code}\" https://liyuancan.cn/app-mobile/share-icon.png"
echo "  期望: 200"
echo ""
