#!/bin/bash
# 将各端源码同步到 GitHub 仓库（GST）
set -e
cd /d/code-git/GST

# 1. 清理工作区垃圾文件（JVM 崩溃日志、误生成文件等）
rm -f hs_err_pid*.log replay_pid*.log
rm -f ./D ./m ./mog './$n' term_test.txt diff_review.txt listing.txt .git-status.txt
rm -rf "mogu-mobile/apps/app/-1)"
rm -f "mogu-mobile/apps/app/lp2.txt"
rm -f "mogu-mobile/apps/app/{console.log('FATAL'" "mogu-mobile/apps/app/{this.hash.update(c)"

# 2. 暂存所有源码改动（mogu-mobile 配置变更、app 图标资源、android 原生工程）
git add -A

# 3. 提交
git commit -m "chore(sync): 同步手机端工程改动（android 原生工程 + 应用配置 + 图标资源）并清理垃圾文件"

# 4. 推送到 GitHub
git push origin main

echo "=== SYNC DONE ==="
git log --oneline -3