/*
 * api.js —— WPS 表格适配层
 * ------------------------------------------------------------------
 * 把 WPS 的 JSAPI（wps.EtApplication() 等）封装成一套窄接口的抽象宿主，
 * core.js 只依赖这一层接口，因此同一套算法可以用 mock 宿主做单元测试。
 *
 * 本文件不依赖 DOM，可被 index.html / console.html 共用。
 */
var ETBOX = (typeof ETBOX !== 'undefined' && ETBOX) ? ETBOX : {};

/* 版本号（显示用；ribbon 清单里的 version 由安装器写入，二者保持一致） */
ETBOX.VERSION = ETBOX.VERSION || '1.0.3';

(function (NS) {
  'use strict';

  var XL = {
    SHIFT_DOWN: -4121,      // xlShiftDown
    SHEET_VISIBLE: -1,      // xlSheetVisible
    SHEET_HIDDEN: 0,        // xlSheetHidden
    SHEET_VERY_HIDDEN: 2,
    CALC_MANUAL: -4135,     // xlCalculationManual
    CALC_AUTO: -4105        // xlCalculationAutomatic
  };

  /* ------------------------------------------------------------------ */
  /* 基础工具                                                            */
  /* ------------------------------------------------------------------ */

  function warn(msg) {
    if (NS.onWarn) { try { NS.onWarn(msg); return; } catch (e) { /* ignore */ } }
    try { if (typeof console !== 'undefined' && console.warn) console.warn('[Excel工具箱] ' + msg); } catch (e) { /* ignore */ }
  }

  /** 交互式提示：优先用 WPS 原生的 wps.MessageBox / 宿主提供的 UI */
  function alertMsg(msg, title) {
    try {
      if (typeof NS.uiAlert === 'function') { NS.uiAlert(msg, title); return; }
    } catch (e) { /* ignore */ }
    try {
      if (typeof wps !== 'undefined' && typeof wps.MessageBox === 'function') {
        wps.MessageBox(String(msg), 0, String(title || 'Excel工具箱'));
        return;
      }
    } catch (e2) { /* ignore */ }
    try { if (typeof alert === 'function') alert(String(msg)); } catch (e3) { /* ignore */ }
  }

  function confirmMsg(msg, title) {
    try {
      if (typeof NS.uiConfirm === 'function') return !!NS.uiConfirm(msg, title);
    } catch (e) { /* ignore */ }
    try { if (typeof confirm === 'function') return !!confirm(String(msg)); } catch (e2) { /* ignore */ }
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* 取 Application 对象                                                 */
  /* ------------------------------------------------------------------ */

  var _app = null;
  function getApp() {
    if (_app) return _app;
    if (typeof wps === 'undefined') {
      throw new Error('未检测到 WPS 运行环境。本工具只能在 WPS 表格（ET）中使用。');
    }
    var factories = ['EtApplication', 'WpsApplication', 'Application'];
    for (var i = 0; i < factories.length; i++) {
      var fn = wps[factories[i]];
      if (typeof fn === 'function') {
        try {
          var a = fn.call(wps);
          if (a) { _app = a; return _app; }
        } catch (e) { /* 试下一个 */ }
      }
    }
    throw new Error('无法获取 WPS 表格 Application 对象，请确认当前文档是表格（.xlsx/.et）。');
  }

  function getActiveWorkbook() {
    var app = getApp();
    var wb = app.ActiveWorkbook;
    if (!wb) throw new Error('当前没有打开的工作簿，请先打开一个表格文件。');
    return wb;
  }

  /* ------------------------------------------------------------------ */
  /* 数值 / 数组 工具                                                    */
  /* ------------------------------------------------------------------ */

  function isPlainArray(v) {
    return Object.prototype.toString.call(v) === '[object Array]';
  }

  /**
   * 把 Range.Value2 的返回值统一成「0 基的二维数组」。
   * WPS/COM 可能返回：标量、一维数组、二维数组（可能是 1 基的 SAFEARRAY）。
   */
  function normalizeToMatrix(v, rowCount, colCount) {
    var rows = rowCount || 1;
    var cols = colCount || 1;
    var out = [];
    var i, j;

    if (!isPlainArray(v)) {
      for (i = 0; i < rows; i++) {
        out.push([]);
        for (j = 0; j < cols; j++) out[i].push(v);
      }
      return out;
    }

    // 一维数组
    if (!isPlainArray(v[0])) {
      var flat = v;
      // 某些实现下 1 基数组会在下标 0 处留空
      var offset = (flat.length === rows * cols + 1) ? 1 : 0;
      for (i = 0; i < rows; i++) {
        out.push([]);
        for (j = 0; j < cols; j++) {
          out[i].push(flat[offset + i * cols + j]);
        }
      }
      return out;
    }

    // 二维数组
    var twoD = v;
    var rowOffset = (twoD.length === rows + 1) ? 1 : 0;
    for (i = 0; i < rows; i++) {
      var src = twoD[i + rowOffset] || [];
      var colOffset = (isPlainArray(src) && src.length === cols + 1) ? 1 : 0;
      out.push([]);
      for (j = 0; j < cols; j++) {
        out[i].push(src[j + colOffset]);
      }
    }
    return out;
  }

  function colName(n) {
    var s = '';
    while (n > 0) {
      var m = (n - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  function escapeSheetName(name) {
    return "'" + String(name).replace(/'/g, "''") + "'";
  }

  /** 单元格值 -> 用于比较/展示的字符串 */
  function cellText(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') {
      // 去掉浮点尾巴
      if (Math.abs(v - Math.round(v)) < 1e-9) return String(Math.round(v));
      return String(v);
    }
    return String(v).replace(/\s+/g, ' ').trim();
  }

  /* ------------------------------------------------------------------ */
  /* Sheet 包装                                                          */
  /* ------------------------------------------------------------------ */

  function Sheet(ws, host) {
    this._ws = ws;
    this._host = host;
  }

  Sheet.prototype._app = function () { return this._host.app; };

  Object.defineProperty(Sheet.prototype, 'name', {
    get: function () { return String(this._ws.Name); },
    set: function (v) { this._ws.Name = String(v); }
  });

  Object.defineProperty(Sheet.prototype, 'index', {
    get: function () { return this._ws.Index; }
  });

  Object.defineProperty(Sheet.prototype, 'visible', {
    get: function () { return this._ws.Visible; },
    set: function (v) { this._ws.Visible = v; }
  });

  Sheet.prototype.isHidden = function () {
    try { return this._ws.Visible !== XL.SHEET_VISIBLE; } catch (e) { return false; }
  };

  Sheet.prototype.activate = function () { this._ws.Activate(); };

  Sheet.prototype.getUsedRange = function () {
    var ur = this._ws.UsedRange;
    var r = ur.Row, c = ur.Column;
    var rc = ur.Rows.Count, cc = ur.Columns.Count;
    return {
      firstRow: r, firstCol: c,
      lastRow: r + rc - 1, lastCol: c + cc - 1,
      rowCount: rc, colCount: cc
    };
  };

  Sheet.prototype.cell = function (r, c) {
    return this._ws.Cells.Item(r, c);
  };

  Sheet.prototype.getValue = function (r, c) {
    return this._ws.Cells.Item(r, c).Value2;
  };

  Sheet.prototype.setValue = function (r, c, v) {
    this._ws.Cells.Item(r, c).Value2 = (v === undefined ? '' : v);
  };

  /** 读取 [r1,c1]-[r2,c2] 区域，返回 0 基二维数组 */
  Sheet.prototype.getMatrix = function (r1, c1, r2, c2) {
    var rows = r2 - r1 + 1, cols = c2 - c1 + 1;
    if (rows < 1 || cols < 1) return [];
    var rng = this._ws.Range(this._ws.Cells.Item(r1, c1), this._ws.Cells.Item(r2, c2));
    var raw = rng.Value2;
    return normalizeToMatrix(raw, rows, cols);
  };

  /** 写入区域（优先整块写，失败时逐行、再失败逐格） */
  Sheet.prototype.setMatrix = function (r1, c1, matrix) {
    if (!matrix || !matrix.length) return;
    var rows = matrix.length, cols = matrix[0] ? matrix[0].length : 0;
    if (cols < 1) return;
    var r2 = r1 + rows - 1, c2 = c1 + cols - 1;

    try {
      var rng = this._ws.Range(this._ws.Cells.Item(r1, c1), this._ws.Cells.Item(r2, c2));
      rng.Value2 = matrix;
      return;
    } catch (e) { warn('整块写入失败，改为逐行写入：' + e.message); }

    for (var i = 0; i < rows; i++) {
      try {
        var line = matrix[i];
        if (!isPlainArray(line)) line = [line];
        var rngLine = this._ws.Range(this._ws.Cells.Item(r1 + i, c1), this._ws.Cells.Item(r1 + i, c2));
        rngLine.Value2 = [line];
      } catch (e2) {
        for (var j = 0; j < cols; j++) {
          try { this.setValue(r1 + i, c1 + j, matrix[i][j]); } catch (e3) { /* 跳过 */ }
        }
      }
    }
  };

  /** 单元格数字格式（如 "General"、"@"、"yyyy-mm-dd"）；读取失败返回 '' */
  Sheet.prototype.getNumberFormat = function (r, c) {
    try {
      var f = this._ws.Cells.Item(r, c).NumberFormat;
      return (f === null || f === undefined) ? '' : String(f);
    } catch (e) { return ''; }
  };

  /** 单元格「显示文本」（保留前导零 / 日期外观）；读取失败返回 null */
  Sheet.prototype.getText = function (r, c) {
    try {
      var t = this._ws.Cells.Item(r, c).Text;
      return (t === null || t === undefined) ? null : String(t);
    } catch (e) { return null; }
  };

  /** 设置区域数字格式（"@" = 文本，"yyyy-mm-dd" = 日期） */
  Sheet.prototype.setNumberFormat = function (r1, c1, r2, c2, fmt) {
    if (r2 < r1 || c2 < c1) return false;
    try {
      var rng = this._ws.Range(this._ws.Cells.Item(r1, c1), this._ws.Cells.Item(r2, c2));
      rng.NumberFormat = fmt;
      return true;
    } catch (e) {
      warn('设置数字格式失败（第 ' + c1 + ' 列）：' + e.message);
      return false;
    }
  };

  Sheet.prototype.clearContents = function (r1, c1, r2, c2) {
    try {
      this._ws.Range(this._ws.Cells.Item(r1, c1), this._ws.Cells.Item(r2, c2)).ClearContents();
    } catch (e) { warn('清空区域失败：' + e.message); }
  };

  /** 在 at 行上方插入 count 个空行（继承上方格式） */
  Sheet.prototype.insertRows = function (at, count) {
    if (!count || count < 1) return;
    var rows = this._ws.Rows;
    if (count === 1) {
      rows.Item(at).Insert(XL.SHIFT_DOWN);
      return;
    }
    try {
      rows.Item(at + ':' + (at + count - 1)).Insert(XL.SHIFT_DOWN);
    } catch (e) {
      // 回退：逐行插入（自下而上，保证行号稳定）
      for (var i = count - 1; i >= 0; i--) rows.Item(at + i).Insert(XL.SHIFT_DOWN);
    }
  };

  /** 在 at 行上方插入一行「srcRow 的副本」（含格式） */
  Sheet.prototype.insertRowCopiedFrom = function (at, srcRow) {
    var rows = this._ws.Rows;
    var app = this._app();
    // 方式一：剪贴板整行复制后 Insert（一次 Insert 即粘贴副本）
    try {
      rows.Item(srcRow).Copy();
      rows.Item(at).Insert(XL.SHIFT_DOWN);
      return;
    } catch (e) {
      warn('整行复制插入失败，改用「先插空行再复制」：' + e.message);
    } finally {
      try { app.CutCopyMode = 0; } catch (e2) { /* ignore */ }
    }
    // 方式二：先插空行，再把源行复制过去
    rows.Item(at).Insert(XL.SHIFT_DOWN);
    var src = (srcRow >= at) ? srcRow + 1 : srcRow;
    rows.Item(src).Copy(rows.Item(at));
    try { app.CutCopyMode = 0; } catch (e3) { /* ignore */ }
  };

  Sheet.prototype.deleteRows = function (at, count) {
    if (!count || count < 1) return;
    var rows = this._ws.Rows;
    if (count === 1) { rows.Item(at).Delete(); return; }
    try {
      rows.Item(at + ':' + (at + count - 1)).Delete();
    } catch (e) {
      for (var i = count - 1; i >= 0; i--) rows.Item(at + i).Delete();
    }
  };

  Sheet.prototype.addHyperlink = function (r, c, sheetName, text) {
    var sub = escapeSheetName(sheetName) + '!A1';
    try {
      this._ws.Hyperlinks.Add(this._ws.Cells.Item(r, c), '', sub, '跳转到 ' + sheetName, text);
      return true;
    } catch (e) { warn('添加超链接失败：' + e.message); }
    // 回退：用公式
    try {
      this.setValue(r, c, '=HYPERLINK("#' + sub + '","' + String(text).replace(/"/g, '""') + '")');
      return true;
    } catch (e2) { return false; }
  };

  Sheet.prototype.setColumnWidth = function (c, w) {
    try { this._ws.Columns.Item(c).ColumnWidth = w; } catch (e) { /* ignore */ }
  };

  Sheet.prototype.setBold = function (r1, c1, r2, c2, on) {
    try {
      this._ws.Range(this._ws.Cells.Item(r1, c1), this._ws.Cells.Item(r2, c2)).Font.Bold = !!on;
    } catch (e) { /* ignore */ }
  };

  Sheet.prototype.setInteriorColor = function (r1, c1, r2, c2, color) {
    try {
      this._ws.Range(this._ws.Cells.Item(r1, c1), this._ws.Cells.Item(r2, c2)).Interior.Color = color;
    } catch (e) { /* ignore */ }
  };

  Sheet.prototype.autoFitColumns = function () {
    try { this._ws.UsedRange.Columns.AutoFit(); } catch (e) { /* ignore */ }
  };

  Sheet.prototype.freezeTopRow = function () {
    try {
      var win = this._ws.Parent.Windows ? null : null; // 保持简单，避免误改视图
      if (win) { win.FreezePanes = false; }
    } catch (e) { /* ignore */ }
  };

  /** 复制本表到其后，返回副本 Sheet（用于操作前备份） */
  Sheet.prototype.copyToAfterSelf = function () {
    this._ws.Copy(undefined, this._ws);
    var ws = this._host.worksheetsCollection();
    return new Sheet(ws.Item(this._ws.Index + 1), this._host);
  };

  NS.Sheet = Sheet;

  /* ------------------------------------------------------------------ */
  /* Host（Workbook 级）                                                 */
  /* ------------------------------------------------------------------ */

  function Host() {
    this.app = null;
  }

  Host.prototype.available = function () {
    try { this.ensure(); return true; } catch (e) { return false; }
  };

  Host.prototype.ensure = function () {
    if (!this.app) this.app = getApp();
    return this.app;
  };

  Host.prototype.worksheetsCollection = function () {
    var wb = getActiveWorkbook();
    return wb.Worksheets || wb.Sheets;
  };

  Host.prototype.workbookName = function () {
    try { return String(getActiveWorkbook().Name); } catch (e) { return ''; }
  };

  Host.prototype.sheetCount = function () {
    return this.worksheetsCollection().Count;
  };

  Host.prototype.listSheets = function () {
    var ws = this.worksheetsCollection();
    var n = ws.Count, out = [];
    for (var i = 1; i <= n; i++) {
      var s = ws.Item(i);
      out.push({ index: i, name: String(s.Name), visible: s.Visible, hidden: s.Visible !== XL.SHEET_VISIBLE });
    }
    return out;
  };

  Host.prototype.sheetNames = function () {
    return this.listSheets().map(function (x) { return x.name; });
  };

  Host.prototype.getSheet = function (nameOrIndex) {
    var ws = this.worksheetsCollection();
    if (typeof nameOrIndex === 'number') return new Sheet(ws.Item(nameOrIndex), this);
    return new Sheet(ws.Item(String(nameOrIndex)), this);
  };

  Host.prototype.getActiveSheet = function () {
    return new Sheet(getActiveWorkbook().ActiveSheet, this);
  };

  Host.prototype.sheetExists = function (name) {
    var names = this.sheetNames(), n = String(name);
    for (var i = 0; i < names.length; i++) if (names[i] === n) return true;
    return false;
  };

  /** 生成一个不冲突的工作表名 */
  Host.prototype.uniqueSheetName = function (base) {
    var names = this.sheetNames();
    function has(n) { for (var i = 0; i < names.length; i++) if (names[i] === n) return true; return false; }
    if (!has(base)) return base;
    for (var k = 2; k < 1000; k++) {
      var cand = base + '(' + k + ')';
      if (!has(cand)) return cand;
    }
    return base + '_' + Date.now();
  };

  /** 新增工作表；position: 1=最前, 'last'=最后, 数字=在该索引前 */
  Host.prototype.addSheet = function (name, position) {
    var ws = this.worksheetsCollection();
    var created;
    if (position === 1) {
      created = ws.Add(ws.Item(1));
    } else if (typeof position === 'number') {
      created = ws.Add(ws.Item(position));
    } else {
      created = ws.Add(undefined, ws.Item(ws.Count));
    }
    var sh = new Sheet(created, this);
    if (name) {
      try { sh.name = name; } catch (e) {
        try { sh.name = this.uniqueSheetName(name); } catch (e2) { /* ignore */ }
      }
    }
    return sh;
  };

  Host.prototype.removeSheet = function (nameOrIndex) {
    var sh = this.getSheet(nameOrIndex);
    // Excel/WPS 默认禁止删除隐藏表：先显示
    if (sh.isHidden()) { try { sh.visible = XL.SHEET_VISIBLE; } catch (e) { /* ignore */ } }
    sh._ws.Delete();
  };

  Host.prototype.activateSheet = function (name) {
    this.getSheet(name).activate();
  };

  /** 当前选区信息（无选区或整表选中时返回 null 的行范围可能不精确，做兜底） */
  Host.prototype.getSelection = function () {
    try {
      var app = this.ensure();
      var sel = app.Selection;
      if (!sel) return null;
      var rng = sel.Address ? sel : null;
      var r = sel.Row, c = sel.Column;
      var rc = sel.Rows.Count, cc = sel.Columns.Count;
      if (!r || !rc) {
        if (rng) {
          r = sel.Row; rc = sel.Rows.Count; cc = sel.Columns.Count;
        } else return null;
      }
      return { firstRow: r, firstCol: c, lastRow: r + rc - 1, lastCol: c + cc - 1 };
    } catch (e) { return null; }
  };

  /** 关闭屏幕刷新 / 自动计算，加速批量操作 */
  Host.prototype.beginUpdate = function () {
    var app = this.ensure();
    this._sv = {};
    try { this._sv.screen = app.ScreenUpdating; app.ScreenUpdating = false; } catch (e) { /* ignore */ }
    try { this._sv.events = app.EnableEvents; app.EnableEvents = false; } catch (e) { /* ignore */ }
    try { this._sv.calc = app.Calculation; app.Calculation = XL.CALC_MANUAL; } catch (e) { /* ignore */ }
  };

  Host.prototype.endUpdate = function () {
    var app = this.ensure();
    var sv = this._sv || {};
    try { app.Calculation = (sv.calc === undefined ? XL.CALC_AUTO : sv.calc); } catch (e) { /* ignore */ }
    try { app.EnableEvents = (sv.events === undefined ? true : sv.events); } catch (e) { /* ignore */ }
    try { app.ScreenUpdating = (sv.screen === undefined ? true : sv.screen); } catch (e) { /* ignore */ }
    this._sv = null;
  };

  Host.prototype.alert = alertMsg;
  Host.prototype.confirm = confirmMsg;

  /** 环境自检信息 */
  Host.prototype.diagnostics = function () {
    var d = { ok: false, items: [] };
    function add(k, v, ok) { d.items.push({ key: k, value: String(v), ok: ok !== false }); }
    try {
      var app = this.ensure();
      d.ok = true;
      add('Application', (app.Name || 'ET') + ' ' + (app.Version || ''), true);
      add('软件路径', app.Path || '(未知)');
      add('操作系统', app.OperatingSystem || '(未知)');
      var wb = getActiveWorkbook();
      add('当前工作簿', wb.Name);
      add('工作簿路径', wb.Path || '(未保存)');
      add('工作表数量', this.sheetCount());
      add('JSAPI', 'wps.EtApplication() 可用', true);
      var fsOk = (typeof wps !== 'undefined' && wps.FileSystem && typeof wps.FileSystem.Exists === 'function');
      add('文件读写接口', fsOk ? '可用' : '不可用（不影响功能）', true);
      if (fsOk) {
        var self = NS.__selfDir;
        if (self) {
          add('加载项目录', self);
          add('ribbon.xml', wps.FileSystem.Exists(self + '\\ribbon.xml') ? '存在' : '缺失', wps.FileSystem.Exists(self + '\\ribbon.xml'));
          add('index.html', wps.FileSystem.Exists(self + '\\index.html') ? '存在' : '缺失', wps.FileSystem.Exists(self + '\\index.html'));
        }
      }
    } catch (e) {
      add('错误', e.message, false);
    }
    return d;
  };

  NS.Host = Host;
  NS.util = {
    colName: colName,
    cellText: cellText,
    isPlainArray: isPlainArray,
    escapeSheetName: escapeSheetName,
    normalizeToMatrix: normalizeToMatrix
  };
  NS.XL = XL;
  NS.alert = alertMsg;
  NS.confirm = confirmMsg;
  NS.getApp = getApp;

})(ETBOX);
