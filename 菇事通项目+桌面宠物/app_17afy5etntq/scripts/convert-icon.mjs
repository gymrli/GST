#!/usr/bin/env node
/**
 * 将 PNG 图片转换为不同尺寸的 icon
 * 输入: gst1_5.png
 * 输出: public/icon.png (256x256)
 *
 * Electron builder 会根据 package.json 配置自动生成 .ico 文件
 */

import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const inputPath = path.join(ROOT, 'gst1_5.png');
const outputPath = path.join(ROOT, 'public', 'icon.png');

// 确保 public 目录存在
if (!fs.existsSync(path.join(ROOT, 'public'))) {
  fs.mkdirSync(path.join(ROOT, 'public'), { recursive: true });
}

console.log(`转换 icon: ${inputPath} → ${outputPath}`);

try {
  await sharp(inputPath)
    .resize(256, 256, {
      fit: 'contain',
      background: { r: 255, g: 255, b: 255, alpha: 0 },
    })
    .png()
    .toFile(outputPath);

  console.log('✓ icon 转换完成: 256x256');
} catch (err) {
  console.error('✗ 转换失败:', err);
  process.exit(1);
}
