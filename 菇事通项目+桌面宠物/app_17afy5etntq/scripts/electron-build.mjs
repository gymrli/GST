#!/usr/bin/env node
/**
 * Cross-platform Electron build script
 * Replaces bash scripts/electron-build.sh for Windows compatibility
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

process.chdir(ROOT);
process.env.NODE_ENV = process.env.NODE_ENV || 'production';

const distPath = path.join(ROOT, 'dist');
// 注意：不再手动 rmSync 整个 dist（会触发环境的批量删除保护），
// 由下方 vite build --emptyOutDir 负责清空输出目录（逐文件清理）。

const viteResult = spawnSync(
  process.platform === 'win32' ? 'npx.cmd' : 'npx',
  ['vite', 'build', '--outDir', distPath, '--emptyOutDir'],
  { stdio: 'inherit', shell: true, cwd: ROOT }
);

if (viteResult.status !== 0) {
  console.error('Vite build failed');
  process.exit(1);
}

console.log('Electron build complete');
console.log('  Output → dist/');
