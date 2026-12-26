/*
 * ribbon.js —— WPS ribbon 入口层（由 index.html 以静态 <script> 引入）
 * ------------------------------------------------------------------
 * 负责：ribbon 回调（OnAddinLoad / GetImage / OnXxx）、一键功能的默认参数、
 *       执行前的确认、执行后的结果汇报、打开「操作台」面板。
 *
 * 关键约定（对齐 wpsjs 官方模板）：
 *   1) ribbon.xml 里的 onLoad / onAction / getImage 写的是「全局函数名」，
 *      WPS 会在主资源（index.html）的 window 上按名字查找，所以本文件末尾
 *      必须把这些回调导出到全局作用域，只挂在命名空间上会报
 *      「ReferenceError: OnAddinLoad is not defined」。
 *   2) getImage 必须返回「加载项目录下的相对路径」（如 icons/about.png），
 *      不能返回 base64。
 *   3) OnAddinLoad 必须 return true，WPS 以此判断加载项初始化成功。
 */
var ETBOX = (typeof ETBOX !== 'undefined' && ETBOX) ? ETBOX : {};

(function (NS) {
  'use strict';

  NS.__loaded = false;

  /* ------------------------------ 路径工具 ------------------------------ */
  function hrefPath() {
    try { return decodeURIComponent(location.href).replace(/[?#].*$/, ''); }
    catch (e) { return ''; }
  }

  /** 本加载项目录 URL（不带结尾斜杠），用于拼对话框 / 任务窗格地址 */
  function selfUrl() {
    var h = hrefPath();
    var i = h.lastIndexOf('/');
    return i > 0 ? h.substring(0, i) : h;
  }

  try {
    var hp = hrefPath();
    if (hp.indexOf('file:') === 0) {
      var p = hp.replace(/^file:\/\/\//, '').replace(/\//g, '\\');
      var idx = p.lastIndexOf('\\');
      NS.__selfDir = idx > 0 ? p.substring(0, idx + 1) : '';
    }
  } catch (e) { /* ignore */ }

  /* ------------------------------ ribbon 回调 --------------------------- */
  /* 必须返回 true：WPS 以返回值判断加载项初始化是否成功 */
  NS.OnAddinLoad = function (ribbonUI) {
    try { NS.ribbonUI = ribbonUI || null; } catch (e) { /* ignore */ }
    NS.__loaded = true;
    return true;
  };

  /* getImage：返回加载项目录下的相对路径（官方样例写法） */
  var ICON_BY_CONTROL = {
    btnConsole: 'icons/console.png',
    btnMergeSheets: 'icons/merge.png',
    btnSalary: 'icons/salary.png',
    btnNav: 'icons/nav.png',
    btnBlankRows: 'icons/blankrows.png',
    btnAbout: 'icons/about.png'
  };

  NS.GetImage = function (control) {
    try {
      var id = String((control && (control.Id || control.id)) || '');
      if (ICON_BY_CONTROL[id]) return ICON_BY_CONTROL[id];
    } catch (e) { /* ignore */ }
    return '';
  };

  /* ------------------------------ 结果汇报 ------------------------------ */
  function fmtReport(rep) {
    var out = [];
    out.push('【' + rep.title + '】' + (rep.ok ? '已完成' : '未执行'));
    out.push('');
    rep.lines.forEach(function (l) { out.push(l); });
    if (rep.warnings && rep.warnings.length) {
      out.push('');
      rep.warnings.forEach(function (w) { out.push('[提示] ' + w); });
    }
    if (rep.error) { out.push(''); out.push('[失败] ' + rep.error); }
    return out.join('\n');
  }

  function alertReport(rep) {
    NS.alert(fmtReport(rep), rep.title);
  }

  function errText(e) {
    return (e && e.message) ? e.message : String(e);
  }

  /* ====================================================================== */
  /* 功能 1：一键合并表格                                                    */
  /* ====================================================================== */
  NS.OnMergeSheets = function () {
    var host;
    try { host = new NS.Host(); host.ensure(); }
    catch (e) { NS.alert(errText(e), 'Excel工具箱'); return true; }

    try {
      if (host.sheetCount() < 2) {
        NS.alert('当前工作簿只有一个工作表，没有可合并的子工作表。', '一键合并表格');
        return true;
      }
      var target = '合并结果';
      if (host.sheetExists(target)) {
        var go = NS.confirm(
          '工作簿中已存在「' + target + '」工作表。\n\n执行后将清空该表并重新写入合并结果，是否继续？',
          '一键合并表格');
        if (!go) return true;
      }
      var rep = NS.Core.mergeSheets(host, { targetName: target });
      alertReport(rep);
    } catch (e) {
      try { host.endUpdate(); } catch (e2) { /* ignore */ }
      NS.alert('执行失败：' + errText(e), '一键合并表格');
    }
    return true;
  };

  /* ====================================================================== */
  /* 功能 2：一键生成工资条                                                  */
  /* ====================================================================== */
  NS.OnMakeSalarySlip = function () {
    var host;
    try { host = new NS.Host(); host.ensure(); }
    catch (e) { NS.alert(errText(e), 'Excel工具箱'); return true; }

    try {
      var sh = host.getActiveSheet();
      var ur = sh.getUsedRange();
      var dataRows = Math.max(0, ur.lastRow - 1);
      if (dataRows < 2) {
        NS.alert('数据不足：表头在第 1 行，至少需要 2 行数据才能生成工资条。', '一键生成工资条');
        return true;
      }
      var go = NS.confirm(
        '将在工作表「' + sh.name + '」中生成工资条：\n\n' +
        '  · 表头行：第 1 行\n' +
        '  · 数据：' + dataRows + ' 条\n' +
        '  · 从第 3 行上方开始，逐条向上方插入表头副本，直至最后一行\n\n' +
        '操作前会自动生成一份备份工作表，是否继续？',
        '一键生成工资条');
      if (!go) return true;

      var rep = NS.Core.makeSalarySlip(host, {});
      alertReport(rep);
    } catch (e) {
      try { host.endUpdate(); } catch (e2) { /* ignore */ }
      NS.alert('执行失败：' + errText(e), '一键生成工资条');
    }
    return true;
  };

  /* ====================================================================== */
  /* 功能 3：一键生成导航目录                                                */
  /* ====================================================================== */
  NS.OnBuildNavigation = function () {
    var host;
    try { host = new NS.Host(); host.ensure(); }
    catch (e) { NS.alert(errText(e), 'Excel工具箱'); return true; }

    try {
      var rep = NS.Core.buildNavigation(host, {});
      alertReport(rep);
    } catch (e) {
      try { host.endUpdate(); } catch (e2) { /* ignore */ }
      NS.alert('执行失败：' + errText(e), '一键生成导航目录');
    }
    return true;
  };

  /* ====================================================================== */
  /* 功能 4：隔行插入空行                                                    */
  /* ====================================================================== */
  NS.OnInsertBlankRows = function () {
    var host;
    try { host = new NS.Host(); host.ensure(); }
    catch (e) { NS.alert(errText(e), 'Excel工具箱'); return true; }

    try {
      var sel = host.getSelection();
      var go = NS.confirm(
        '将在工作表中执行「隔行插入空行」：\n\n' +
        '  · 范围：' + (sel ? '当前选区' : '整表数据区（未选中区域时）') + '\n' +
        '  · 规则：跳过第 1 行表头，每隔 1 行插入 1 个空行\n\n' +
        '提示：该操作无法用 Ctrl+Z 一次性撤销，建议先保存文件。是否继续？',
        '隔行插入空行');
      if (!go) return true;

      var rep = NS.Core.insertBlankRows(host, {
        scope: sel ? 'selection' : 'sheet'
      });
      alertReport(rep);
    } catch (e) {
      try { host.endUpdate(); } catch (e2) { /* ignore */ }
      NS.alert('执行失败：' + errText(e), '隔行插入空行');
    }
    return true;
  };

  /* ====================================================================== */
  /* 操作台                                                                 */
  /* ====================================================================== */
  NS.OnOpenConsole = function () {
    var base = selfUrl();
    var url = (base ? base + '/console.html' : './console.html');
    var title = 'Excel工具箱 · 操作台';

    try {
      if (typeof wps !== 'undefined' && typeof wps.ShowDialog === 'function') {
        var ratio = (typeof window !== 'undefined' && window.devicePixelRatio) ? window.devicePixelRatio : 1;
        wps.ShowDialog(url, title, 540 * ratio, 680 * ratio, false);
        return true;
      }
    } catch (e) { /* 忽略，走下一个方案 */ }

    try {
      if (typeof wps !== 'undefined' && typeof wps.CreateTaskPane === 'function') {
        var tp = wps.CreateTaskPane(url, title, false);
        if (tp) {
          tp.Visible = true;
          try { tp.Width = 460; } catch (e2) { /* ignore */ }
          return true;
        }
      }
    } catch (e3) { /* ignore */ }

    try { window.open(url, '_blank'); } catch (e4) { /* ignore */ }
    return true;
  };

  /* ====================================================================== */
  /* 关于 / 自检                                                            */
  /* ====================================================================== */
  NS.OnAbout = function () {
    var host;
    try { host = new NS.Host(); } catch (e) { host = null; }

    var out = [];
    out.push('Excel工具箱 · 版本 ' + (NS.VERSION || '1.0.3'));
    out.push('');
    if (host) {
      var d = host.diagnostics();
      d.items.forEach(function (it) {
        out.push((it.ok ? '[OK] ' : '[!!] ') + it.key + '：' + it.value);
      });
    } else {
      out.push('[!!] 无法初始化 WPS 表格接口：' + errText(new Error('Host 不可用')));
    }
    out.push('');
    out.push('提示：若菜单栏没有出现「Excel工具箱」选项卡，');
    out.push('请完全退出 WPS（含托盘图标）后重新打开。');
    NS.alert(out.join('\n'), '关于 / 自检');
    return true;
  };

  /* ====================================================================== */
  /* 关键：把 ribbon 回调暴露到【全局作用域】                                */
  /* ====================================================================== */
  /* ribbon.xml 里的 onLoad / onAction / getImage 写的是「函数名」，
     WPS 会在主资源（index.html）的 window 上按名字直接查找并调用。
     如果只把函数挂在 ETBOX 命名空间上，WPS 就找不到，
     会报「ReferenceError: OnAddinLoad is not defined」这类错误。 */
  var GLOBAL_CALLBACKS = [
    'OnAddinLoad',
    'GetImage',
    'OnMergeSheets',
    'OnMakeSalarySlip',
    'OnBuildNavigation',
    'OnInsertBlankRows',
    'OnOpenConsole',
    'OnAbout'
  ];

  (function (names) {
    var scope = (typeof window !== 'undefined') ? window
      : (typeof globalThis !== 'undefined') ? globalThis : null;
    if (!scope) return;
    for (var i = 0; i < names.length; i++) {
      var name = names[i];
      if (typeof NS[name] !== 'function') continue;
      try { scope[name] = NS[name]; } catch (e) { /* ignore */ }
    }
    /* 兜底：个别宿主会在命名空间上查找回调 */
    try { scope.ETBOX = NS; } catch (e2) { /* ignore */ }
  })(GLOBAL_CALLBACKS);

})(ETBOX);
