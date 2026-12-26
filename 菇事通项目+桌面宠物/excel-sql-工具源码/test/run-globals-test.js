/*
 * run-globals-test.js —— 回归测试：ribbon 回调必须挂到【全局作用域】
 * ------------------------------------------------------------------
 * 真实踩过的坑：ribbon.xml 里 onLoad/onAction/getImage 写的是「函数名」，
 * WPS 会在主资源（index.html）的 window 上按名字调用。如果回调只挂在
 * ETBOX 命名空间上，WPS 找不到就会报
 *   ReferenceError: OnAddinLoad is not defined
 * 点任何按钮都没反应。
 *
 * 运行：node test/run-globals-test.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', 'addon');
const FILES = ['js/icons.js', 'js/api.js', 'js/core.js', 'js/ribbon.js'];
const EXPECT = [
  'OnAddinLoad',
  'GetImage',
  'OnMergeSheets',
  'OnMakeSalarySlip',
  'OnBuildNavigation',
  'OnInsertBlankRows',
  'OnOpenConsole',
  'OnAbout'
];

const sandbox = {};
sandbox.window = sandbox; // window 即全局作用域
sandbox.console = console;
sandbox.location = { href: 'file:///C:/x/jsaddons/ExcelToolbox_1.0.1/index.html' };
sandbox.document = { location: sandbox.location };
sandbox.alert = function () {};
sandbox.confirm = function () { return true; };
sandbox.setTimeout = setTimeout;
vm.createContext(sandbox);

let fails = 0;

for (const f of FILES) {
  const code = fs.readFileSync(path.join(ROOT, f), 'utf8');
  try {
    vm.runInContext(code, sandbox, { filename: f });
  } catch (e) {
    fails++;
    console.log('FAIL 加载 ' + f + '：' + (e && e.message));
  }
}

console.log('--- ribbon 全局回调（WPS 按这些名字查找）---');
for (const name of EXPECT) {
  const t = typeof sandbox[name];
  const ok = t === 'function';
  if (!ok) fails++;
  console.log((ok ? 'OK  ' : 'FAIL') + '  window.' + name + ' -> ' + t);
}

console.log('--- OnAddinLoad 必须返回 true ---');
let ret;
try { ret = sandbox.OnAddinLoad({}); } catch (e) { ret = 'throw: ' + e.message; }
if (ret !== true) fails++;
console.log((ret === true ? 'OK  ' : 'FAIL') + '  OnAddinLoad() -> ' + JSON.stringify(ret));

console.log('--- GetImage 必须返回相对路径（官方样例写法），不能是 base64 ---');
const img = typeof sandbox.GetImage === 'function' ? sandbox.GetImage({ Id: 'btnAbout' }) : undefined;
const imgOk = img === 'icons/about.png';
if (!imgOk) fails++;
console.log((imgOk ? 'OK  ' : 'FAIL') + '  GetImage({Id:"btnAbout"}) -> ' + JSON.stringify(img));

console.log('--- 图标文件必须存在（相对路径要能取到）---');
for (const n of ['console', 'merge', 'salary', 'nav', 'blankrows', 'about']) {
  const rel = 'icons/' + n + '.png';
  const ok = fs.existsSync(path.join(ROOT, rel));
  if (!ok) fails++;
  console.log((ok ? 'OK  ' : 'FAIL') + '  ' + rel);
}

console.log('--- index.html 必须静态引入脚本（不要 document.write）---');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const htmlNoComment = html.replace(/<!--[\s\S]*?-->/g, '');   // 去掉注释再判定
const staticOk = htmlNoComment.indexOf('document.write') < 0
  && htmlNoComment.indexOf('js/ribbon.js') >= 0
  && htmlNoComment.indexOf('js/core.js') >= 0;
if (!staticOk) fails++;
console.log((staticOk ? 'OK  ' : 'FAIL') + '  index.html 静态脚本引用');
// WPS 调试注入器按 "<script" 定位，注释里出现该字样会干扰注入
const commentClean = !/<!--[\s\S]*?<script[\s\S]*?-->/.test(html);
if (!commentClean) fails++;
console.log((commentClean ? 'OK  ' : 'FAIL') + '  注释中不含 <script 字样');

console.log('--- ribbon.xml 回调名必须能对上 ---');
const xml = fs.readFileSync(path.join(ROOT, 'ribbon.xml'), 'utf8');
const names = new Set();
let m;
const re = /(?:onLoad|onAction|getImage|getEnabled|getVisible|getLabel)="([A-Za-z_][A-Za-z0-9_]*)"/g;
while ((m = re.exec(xml))) names.add(m[1]);
for (const n of names) {
  const ok = typeof sandbox[n] === 'function';
  if (!ok) fails++;
  console.log((ok ? 'OK  ' : 'FAIL') + '  ribbon.xml 引用了 ' + n);
}

console.log('');
console.log(fails === 0 ? '全部通过' : fails + ' 项失败');
process.exit(fails === 0 ? 0 : 1);
