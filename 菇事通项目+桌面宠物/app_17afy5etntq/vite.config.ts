import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8'));

const virtualCapabilitiesPlugin = () => ({
  name: 'virtual-capabilities',
  resolveId(id: string) {
    if (id === 'virtual:capabilities') return id;
    return null;
  },
  load(id: string) {
    if (id === 'virtual:capabilities') {
      return 'export default new Map();';
    }
    return null;
  },
});

/** 构建时在产物根目录生成 version.json（版本漂移检测用，见 src/services/versionCheck.ts） */
const versionFilePlugin = () => ({
  name: 'mogu-version-file',
  apply: 'build' as const,
  generateBundle() {
    this.emitFile({
      type: 'asset',
      fileName: 'version.json',
      source: JSON.stringify({ version: pkg.version, buildAt: new Date().toISOString() }),
    });
  },
});

export default defineConfig(({ mode }) => {
  const isDev = mode === 'development';
  return {
    base: isDev ? '/' : './',
    resolve: {
      alias: {
        '@': path.resolve(__dirname, 'src'),
        '@shared': path.resolve(__dirname, 'shared'),
      },
    },
    plugins: [react(), virtualCapabilitiesPlugin(), versionFilePlugin()],
    css: {
      postcss: './postcss.config.mjs',
    },
    server: {
      host: '0.0.0.0',
      port: 8001,
      origin: 'http://localhost:8001',
      proxy: {
        '/openapi': {
          target: 'https://docs.qq.com',
          changeOrigin: true,
          secure: true,
        },
      },
      // 2026-12-18 页面切换提速：dev 下模块按需编译，首次进入某页需现场 transform
      // 300+ 个模块（实测单页 370+ 请求）；启动阶段预热页面与布局组件，
      // 把这份编译开销移到启动期（仅 dev 生效，不影响构建产物）。
      ...(isDev
        ? {
            warmup: {
              clientFiles: ['./src/index.tsx', './src/app.tsx', './src/components/Layout.tsx', './src/pages/**/*.tsx'],
            },
          }
        : {}),
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      sourcemap: false,
      minify: true,
      target: 'es2020',
      cssCodeSplit: true,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules')) {
              if (id.includes('recharts')) {
                return 'charts-vendor';
              }
              if (id.includes('xlsx')) {
                return 'xlsx-vendor';
              }
              if (id.includes('idb')) {
                return 'idb-vendor';
              }
              if (id.includes('framer-motion') || id.includes('gsap')) {
                return 'animation-vendor';
              }
              if (id.includes('exceljs')) {
                return 'exceljs-vendor';
              }
              if (id.includes('lucide-react') || id.includes('class-variance-authority') || id.includes('clsx') || id.includes('tailwind-merge')) {
                return 'utils-vendor';
              }
              return 'vendor';
            }
            return undefined;
          },
          chunkFileNames: 'assets/js/[name]-[hash].js',
          entryFileNames: 'assets/js/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash].[ext]',
        },
      },
    },
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-router-dom',
        'lucide-react',
        'recharts',
        'xlsx',
        'idb',
        // 2026-12-18：这两个依赖只在懒加载页面/命令面板里用，dev 下首次触达会现场
        // 预打包（单文件 1.4MB / 数 KB）并可能触发一次整页 reload，提前纳入预打包清单。
        'exceljs',
        'cmdk',
      ],
    },
    // 2026-12-18 页面切换提速：dev 下模块按需编译，首次进入某页要现场 transform
    // 300+ 模块；启动阶段先预热页面与布局组件（仅 dev 生效，不影响构建产物）。
    define: {
      'process.env.NODE_ENV': JSON.stringify(isDev ? 'development' : 'production'),
      __APP_VERSION__: JSON.stringify(pkg.version),
    },
  };
});
