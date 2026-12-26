/*
 * console.js —— 「操作台」面板逻辑（仅被 console.html 加载）
 */
(function (NS) {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var host = null;

  /* ------------------------------ 基础渲染 ------------------------------ */
  function show(text, kind) {
    var box = $('result');
    box.style.display = 'block';
    box.className = kind || '';
    box.textContent = text;
    box.scrollIntoView({ block: 'nearest' });
  }

  function renderReport(rep) {
    var out = [];
    out.push((rep.ok ? '✅ ' : '⚠️ ') + rep.title + (rep.ok ? ' — 已完成' : ' — 未执行'));
    out.push('');
    rep.lines.forEach(function (l) { out.push(l); });
    rep.warnings.forEach(function (w) { out.push('⚠️ ' + w); });
    if (rep.error) out.push('❌ ' + rep.error);
    show(out.join('\n'), rep.error ? 'err' : (rep.warnings.length ? 'warn' : 'ok'));
  }

  function errText(e) { return (e && e.message) ? e.message : String(e); }

  function num(id, def, min) {
    var v = parseInt($(id).value, 10);
    if (isNaN(v)) v = def;
    return Math.max(min || 0, v);
  }
  function checked(id) { var el = $(id); return !!(el && el.checked); }
  function val(id) { return $(id).value.trim(); }

  function ensureHost() {
    if (!host) host = new NS.Host();
    host.ensure();
    return host;
  }

  /* ------------------------------ 工作表清单 ---------------------------- */
  function refreshMergeSheets() {
    var box = $('mgSheets');
    try {
      var h = ensureHost();
      var target = val('mgTarget');
      var list = h.listSheets();
      if (!list.length) { box.textContent = '（当前工作簿没有工作表）'; return; }
      box.innerHTML = '';
      list.forEach(function (s) {
        var lab = document.createElement('label');
        lab.className = 'chk';
        var cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.value = s.name;
        cb.checked = (s.name !== target);
        lab.appendChild(cb);
        lab.appendChild(document.createTextNode(s.name + (s.hidden ? '（隐藏）' : '')));
        box.appendChild(lab);
      });
      $('wbName').textContent = '当前工作簿：' + h.workbookName();
    } catch (e) {
      box.textContent = '无法读取工作表：' + errText(e);
      $('wbName').textContent = '当前工作簿：—';
    }
  }

  /* ------------------------------ 工资条预览 ---------------------------- */
  function refreshSalaryPreview() {
    var el = $('slPreview');
    try {
      var h = ensureHost();
      var H = num('slHeader', 1, 1);
      var sh = h.getActiveSheet();
      var ur = sh.getUsedRange();
      var n = Math.max(0, ur.lastRow - H);
      var gap = num('slGap', 0, 0);
      if (n < 2) {
        el.innerHTML = '预览：数据不足（表头第 ' + H + ' 行，共 ' + n + ' 条数据），至少需要 2 条。';
        return;
      }
      var last = H + n + (n - 1) * (1 + gap);
      el.innerHTML = '预览：「' + sh.name + '」共 ' + n + ' 条数据 → 生成 ' + n + ' 条工资条，' +
        '结果占第 1 行 ~ 第 ' + last + ' 行' + (gap ? '（每条之间 ' + gap + ' 行空行）' : '');
    } catch (e) {
      el.textContent = '预览：读取失败 — ' + errText(e);
    }
  }

  /* ------------------------------ 执行入口 ------------------------------ */
  function selectedMergeSheets() {
    var box = $('mgSheets');
    var out = [];
    if (!box.querySelectorAll) return null;
    var cbs = box.querySelectorAll('input[type="checkbox"]');
    for (var i = 0; i < cbs.length; i++) if (cbs[i].checked) out.push(cbs[i].value);
    return out;
  }

  function run(kind) {
    var h;
    try { h = ensureHost(); } catch (e) { show('❌ ' + errText(e), 'err'); return; }

    try {
      if (kind === 'merge') {
        var target = val('mgTarget') || '合并结果';
        var names = selectedMergeSheets();
        var useTarget = h.sheetExists(target);
        if (useTarget && !window.confirm('工作簿中已存在「' + target + '」。\n\n执行后将清空该表并重新写入合并结果，是否继续？')) return;
        var rep = NS.Core.mergeSheets(h, {
          headerRow: num('mgHeader', 1, 1),
          targetName: target,
          sourceSheets: (names && names.length) ? names : null,
          skipEmptyRows: checked('mgSkipEmpty'),
          skipRepeatedHeader: checked('mgSkipHeader'),
          addSourceColumn: checked('mgSource'),
          includeHidden: checked('mgHidden'),
          preserveFormats: checked('mgFormat')
        });
        renderReport(rep);
        refreshMergeSheets();

      } else if (kind === 'salary') {
        var H = num('slHeader', 1, 1);
        var sh = h.getActiveSheet();
        var ur = sh.getUsedRange();
        var n = Math.max(0, ur.lastRow - H);
        if (n < 2) { show('❌ 数据不足：至少需要 2 条数据才能生成工资条。', 'err'); return; }
        if (!window.confirm('将在「' + sh.name + '」中生成工资条：\n\n  · 表头行：第 ' + H + ' 行\n  · 数据：' +
          n + ' 条\n  · 自第 3 行上方起逐条插入表头副本，直至最后一行\n\n是否继续？')) return;
        renderReport(NS.Core.makeSalarySlip(h, {
          headerRow: H,
          gapRows: num('slGap', 0, 0),
          backup: checked('slBackup')
        }));
        refreshSalaryPreview();

      } else if (kind === 'nav') {
        renderReport(NS.Core.buildNavigation(h, {
          targetName: val('nvTarget') || '目录',
          atFront: checked('nvFront'),
          includeHidden: checked('nvHidden'),
          backLinks: checked('nvBack')
        }));
        refreshMergeSheets();

      } else if (kind === 'blankrows') {
        var scope = 'selection';
        var rbs = document.querySelectorAll('input[name="brScope"]');
        for (var i = 0; i < rbs.length; i++) if (rbs[i].checked) scope = rbs[i].value;
        if (scope === 'selection' && !h.getSelection()) {
          show('❌ 请先在表格中选中要处理的行区域，或改选「整表数据区」。', 'err');
          return;
        }
        if (!window.confirm('将在工作表中插入空行，该操作可能无法用 Ctrl+Z 一次性撤销，建议先保存文件。是否继续？')) return;
        renderReport(NS.Core.insertBlankRows(h, {
          scope: scope,
          skipFirst: num('brSkip', 1, 0),
          everyN: num('brEvery', 1, 1),
          blankCount: num('brBlank', 1, 1),
          backup: checked('brBackup')
        }));

      } else if (kind === 'delblank') {
        var sc = 'sheet';
        var rb2 = document.querySelectorAll('input[name="brScope"]');
        for (var j = 0; j < rb2.length; j++) if (rb2[j].checked) sc = rb2[j].value;
        if (!window.confirm('将删除' + (sc === 'selection' ? '选区内' : '整表') + '的完全空行，是否继续？')) return;
        renderReport(NS.Core.deleteBlankRows(h, {
          scope: sc,
          skipFirst: num('brSkip', 1, 0)
        }));
      }
    } catch (e) {
      try { h.endUpdate(); } catch (e2) { /* ignore */ }
      show('❌ 执行失败：' + errText(e), 'err');
    }
  }

  function runDiag() {
    try {
      var h = ensureHost();
      var d = h.diagnostics();
      var out = ['环境自检结果：', ''];
      d.items.forEach(function (it) {
        out.push((it.ok ? '✅ ' : '❌ ') + it.key + '：' + it.value);
      });
      out.push('');
      out.push('若菜单栏没有出现「Excel工具箱」选项卡，请完全退出 WPS（含托盘图标）后重新打开。');
      show(out.join('\n'), d.ok ? 'ok' : 'err');
    } catch (e) {
      show('❌ 自检失败：' + errText(e), 'err');
    }
  }

  /* ------------------------------ 初始化 ------------------------------- */
  function bindTabs() {
    var btns = document.querySelectorAll('#tabs button');
    for (var i = 0; i < btns.length; i++) {
      btns[i].onclick = function () {
        var btns2 = document.querySelectorAll('#tabs button');
        for (var k = 0; k < btns2.length; k++) btns2[k].className = '';
        this.className = 'on';
        var ps = document.querySelectorAll('.panel');
        for (var m = 0; m < ps.length; m++) ps[m].className = 'panel';
        var id = this.getAttribute('data-p');
        var el = document.getElementById(id);
        if (el) el.className = 'panel on';
        if (id === 'pMerge') refreshMergeSheets();
        if (id === 'pSalary') refreshSalaryPreview();
      };
    }
  }

  function init() {
    try {
      var runBtns = document.querySelectorAll('[data-run]');
      for (var i = 0; i < runBtns.length; i++) {
        runBtns[i].onclick = (function (k) { return function () { run(k); }; })(runBtns[i].getAttribute('data-run'));
      }
      $('mgReload').onclick = refreshMergeSheets;
      $('mgTarget').onchange = refreshMergeSheets;
      $('slHeader').oninput = refreshSalaryPreview;
      $('slGap').oninput = refreshSalaryPreview;
      $('btnDiag').onclick = runDiag;
      $('btnClose').onclick = function () {
        try { if (typeof wps !== 'undefined' && wps.CloseDialog) { wps.CloseDialog(); return; } } catch (e) { /* ignore */ }
        try { window.close(); } catch (e2) { /* ignore */ }
      };
      bindTabs();
      refreshMergeSheets();
      refreshSalaryPreview();
      var title = document.querySelector('header h1');
      if (title && NS.VERSION) title.appendChild(document.createTextNode('  v' + NS.VERSION));
    } catch (e) {
      show('初始化失败：' + errText(e), 'err');
    }
  }

  if (document.readyState === 'loading') {
    document.attachEvent ? document.attachEvent('onreadystatechange', function () {
      if (document.readyState !== 'loading') init();
    }) : document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  NS.Console = { init: init, run: run, show: show };
})(ETBOX);
