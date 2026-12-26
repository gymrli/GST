#!/usr/bin/env node
/**
 * QA：HRM 导入人员信息「文件选择框不间断弹出」缺陷回归防呆（2026-10-17）
 *
 * 缺陷根因：
 *   EmployeeManagement.tsx / TalentPool.tsx 的隐藏 input 用了
 *     {fileInputOpen && <input ref={(el) => { if (el) el.click(); }}
 *                           onMouseDown={() => setFileInputOpen(false)} />}
 *   内联 ref 回调在**每次 re-render** 都会被 React 重新调用（先 null 再元素），
 *   于是每次渲染都执行一次 el.click() → 原生文件选择框反复弹出；导入完成后
 *   refresh() 触发 re-render 正好让弹窗"停不下来"。而隐藏 input 收不到
 *   mouseDown，onMouseDown 兜底从不触发，元素永远不卸载。
 *
 * 本脚本断言：
 *   A. 两个页面均已改为「常驻挂载的隐藏 input + 稳定 ref + 用户点击时 click 一次」
 *   B. 全 src 范围内不存在「ref 回调里 click」的反模式
 *   C. 导入入口按钮仍绑定 handleImportClick（修复不能把功能改没）
 *
 * 用法：node docs/qa-1017-hrm-import-loop-verify.cjs
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');

let pass = 0;
const failures = [];

function check(name, ok, detail = '') {
  if (ok) {
    pass += 1;
    console.log(`✅ ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
    console.log(`❌ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

/**
 * 剥离注释后再做模式判定 —— 修复说明的注释里会引用"旧写法"代码片段，
 * 不剥离会造成误报（本脚本首版即在 A3 上踩到）。
 */
function stripComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, '')          // 块注释（含 JSDoc）
    .replace(/^[ \t]*\/\/.*$/gm, '')            // 整行 // 注释
    .replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, ''); // JSX 注释 {/* ... */}
}

/** 递归收集 src 下所有 ts/tsx */
function collect(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) collect(full, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

// ============================================================
// A. 两个页面：常驻隐藏 input + 稳定 ref
// ============================================================
const TARGETS = [
  'src/pages/HRMPage/EmployeeManagement.tsx',
  'src/pages/HRMPage/TalentPool.tsx',
];

for (const rel of TARGETS) {
  const src = stripComments(read(rel));
  const label = path.basename(rel);

  check(`A1 ${label} 使用 useRef<HTMLInputElement> 作为文件输入引用`,
    /useRef<HTMLInputElement\s*\|\s*null>/.test(src));
  check(`A2 ${label} 已引入 useRef`,
    /import\s*\{[^}]*\buseRef\b[^}]*\}\s*from\s*'react'/.test(src));
  check(`A3 ${label} 隐藏 input 常驻挂载（ref={fileInputRef}，不再条件渲染）`,
    /ref=\{fileInputRef\}/.test(src) && !/\{fileInputOpen\s*&&/.test(src));
  check(`A4 ${label} 导入入口点击时才触发一次（fileInputRef.current?.click()）`,
    /const handleImportClick = useCallback\(\(\) => \{\s*fileInputRef\.current\?\.click\(\);\s*\}, \[\]\);/.test(src));
  check(`A5 ${label} 不再保留 fileInputOpen 状态`,
    !/const \[fileInputOpen/.test(src));
  check(`A6 ${label} 导入入口按钮仍绑定 handleImportClick`,
    /onClick=\{handleImportClick\}/.test(src));
  check(`A7 ${label} 隐藏 input 仍保留 onChange={handleFileChange}`,
    /onChange=\{handleFileChange\}/.test(src));
}

// ============================================================
// B. 全 src 反模式扫描：ref 回调里调用 click()
// ============================================================
const ALL = collect(SRC);
const BAD_PATTERNS = [
  /ref=\{\(\s*\w+\s*\)\s*=>\s*\{[^}]*\.click\(\)/s,
  /ref=\{\s*\w+\s*=>\s*\{[^}]*\.click\(\)/s,
];
const badFiles = ALL.filter((f) => {
  const t = stripComments(fs.readFileSync(f, 'utf8'));
  return BAD_PATTERNS.some((re) => re.test(t));
});
check('B1 全 src 不存在「ref 回调里 click()」的反模式',
  badFiles.length === 0,
  badFiles.map((f) => path.relative(ROOT, f)).join(', '));

// ============================================================
// C. 功能未被改坏：导入链路关键函数仍在
// ============================================================
for (const rel of TARGETS) {
  const src = stripComments(read(rel));
  const label = path.basename(rel);
  check(`C1 ${label} 保留 handleFileChange（读取选中文件并打开导入模式弹窗）`,
    /setImportFile\(file\)/.test(src) && /setImportDialogOpen\(true\)/.test(src));
  check(`C2 ${label} 保留导入确认（importFromExcelFile）`,
    /importFromExcelFile\(importFile/.test(src));
}

// ============================================================
// 汇总
// ============================================================
console.log('');
console.log(`结果：${pass}/${pass + failures.length} 通过`);
if (failures.length) {
  console.log('失败项：');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
