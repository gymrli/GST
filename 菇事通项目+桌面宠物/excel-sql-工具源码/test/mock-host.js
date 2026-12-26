/*
 * mock-host.js —— Node 环境下的「假 WPS 宿主」
 * ------------------------------------------------------------------
 * 用纯 JS 二维数组模拟工作表，忠实实现行插入 / 删除带来的位移语义，
 * 从而在 Node 中直接测试 core.js 的四大算法（无需真的打开 WPS）。
 */
'use strict';

function clone(v) {
  return (v === null || v === undefined) ? '' : v;
}

/* ------------------------------- MockSheet ------------------------------- */

function MockSheet(name, host) {
  this._name = name;
  this._host = host;
  this.grid = [];          // grid[rowIndex][colIndex]，0 基
  this.hyperlinks = [];    // { row, col, sheet, text }
  this.styles = { bold: [], fill: [], width: {} };
  this.formats = {};       // "r,c" -> 数字格式字符串（默认 General）
  this._visible = -1;
}

Object.defineProperty(MockSheet.prototype, 'name', {
  get: function () { return this._name; },
  set: function (v) { this._name = String(v); }
});

Object.defineProperty(MockSheet.prototype, 'index', {
  get: function () { return this._host.sheets.indexOf(this) + 1; }
});

Object.defineProperty(MockSheet.prototype, 'visible', {
  get: function () { return this._visible; },
  set: function (v) { this._visible = v; }
});

MockSheet.prototype.isHidden = function () { return this._visible !== -1; };
MockSheet.prototype.activate = function () { this._host.activeIndex = this._host.sheets.indexOf(this); };
MockSheet.prototype._app = function () { return {}; };

MockSheet.prototype.rowAt = function (r) { return this.grid[r - 1] || []; };

/** 载入二维数组（从 A1 开始），用于构造测试数据 */
MockSheet.prototype.load = function (matrix) {
  this.grid = matrix.map(function (row) {
    return (row || []).map(clone);
  });
  return this;
};

MockSheet.prototype.getValue = function (r, c) {
  var row = this.grid[r - 1];
  if (!row) return '';
  var v = row[c - 1];
  return (v === undefined || v === null) ? '' : v;
};

MockSheet.prototype.setValue = function (r, c, v) {
  while (this.grid.length < r) this.grid.push([]);
  var row = this.grid[r - 1];
  while (row.length < c) row.push('');
  row[c - 1] = clone(v);
};

MockSheet.prototype.getUsedRange = function () {
  var lastRow = 0, lastCol = 0;
  for (var i = 0; i < this.grid.length; i++) {
    var row = this.grid[i] || [];
    var hasValue = false;
    for (var j = 0; j < row.length; j++) {
      if (row[j] !== '' && row[j] !== null && row[j] !== undefined) { hasValue = true; if (j + 1 > lastCol) lastCol = j + 1; }
    }
    if (hasValue) lastRow = i + 1;
  }
  if (lastRow === 0) { lastRow = 1; lastCol = 1; }
  return { firstRow: 1, firstCol: 1, lastRow: lastRow, lastCol: lastCol, rowCount: lastRow, colCount: lastCol };
};

MockSheet.prototype.getMatrix = function (r1, c1, r2, c2) {
  var out = [];
  for (var r = r1; r <= r2; r++) {
    var line = [];
    for (var c = c1; c <= c2; c++) {
      var v = this.getValue(r, c);
      line.push(v === undefined ? '' : v);
    }
    out.push(line);
  }
  return out;
};

MockSheet.prototype.setMatrix = function (r1, c1, matrix) {
  for (var i = 0; i < matrix.length; i++) {
    for (var j = 0; j < matrix[i].length; j++) {
      var v = matrix[i][j];
      // 模拟某些 WPS 版本：整块赋值时把「数字样字符串」强行转成数值
      if (this.coerceNumericStrings && typeof v === 'string' && /^\d{6,}$/.test(v)) v = Number(v);
      this.setValue(r1 + i, c1 + j, v);
    }
  }
};

MockSheet.prototype.getNumberFormat = function (r, c) {
  var f = this.formats[r + ',' + c];
  return f === undefined ? 'General' : f;
};

MockSheet.prototype.setNumberFormat = function (r1, c1, r2, c2, fmt) {
  if (r2 < r1 || c2 < c1) return false;
  for (var r = r1; r <= r2; r++) {
    for (var c = c1; c <= c2; c++) this.formats[r + ',' + c] = String(fmt);
  }
  return true;
};

MockSheet.prototype.clearContents = function (r1, c1, r2, c2) {
  for (var r = r1; r <= r2; r++) {
    for (var c = c1; c <= c2; c++) this.setValue(r, c, '');
  }
};

MockSheet.prototype.insertRows = function (at, count) {
  if (!count || count < 1) return;
  var blank = [];
  for (var i = 0; i < count; i++) blank.push([]);
  Array.prototype.splice.apply(this.grid, [at - 1, 0].concat(blank));
};

MockSheet.prototype.insertRowCopiedFrom = function (at, srcRow) {
  var src = this.grid[srcRow - 1] || [];
  var copy = src.slice();
  var adjusted = (srcRow >= at) ? srcRow + 1 : srcRow;
  this.grid.splice(at - 1, 0, copy);
  this.lastCopySrc = adjusted;
  return copy;
};

MockSheet.prototype.deleteRows = function (at, count) {
  this.grid.splice(at - 1, count);
};

MockSheet.prototype.addHyperlink = function (r, c, sheetName, text) {
  this.hyperlinks.push({ row: r, col: c, sheet: sheetName, text: text });
  var cur = this.getValue(r, c);
  if (cur === '' || cur === undefined || cur === null) this.setValue(r, c, text);
  return true;
};

MockSheet.prototype.setColumnWidth = function (c, w) { this.styles.width[c] = w; };
MockSheet.prototype.setBold = function (r1, c1, r2, c2, on) { this.styles.bold.push({ r1: r1, c1: c1, r2: r2, c2: c2, on: !!on }); };
MockSheet.prototype.setInteriorColor = function (r1, c1, r2, c2, color) { this.styles.fill.push({ color: color }); };
MockSheet.prototype.autoFitColumns = function () { };
MockSheet.prototype.copyToAfterSelf = function () {
  var cp = new MockSheet(this._name + ' 的副本', this._host);
  cp.grid = this.grid.map(function (row) { return row.slice(); });
  cp.formats = Object.assign({}, this.formats);
  this._host.sheets.splice(this.index, 0, cp);
  return cp;
};

/* ------------------------------- MockHost -------------------------------- */

function MockHost() {
  this.sheets = [];
  this.activeIndex = 0;
  this.log = [];
}

MockHost.prototype.ensure = function () { return this; };
MockHost.prototype.available = function () { return true; };
MockHost.prototype.worksheetsCollection = function () { return null; };
MockHost.prototype.workbookName = function () { return '测试工作簿.xlsx'; };
MockHost.prototype.sheetCount = function () { return this.sheets.length; };

MockHost.prototype.addRaw = function (name, matrix, hidden) {
  var s = new MockSheet(name, this);
  if (matrix) s.load(matrix);
  if (hidden) s._visible = 0;
  this.sheets.push(s);
  return s;
};

MockHost.prototype.listSheets = function () {
  return this.sheets.map(function (s, i) {
    return { index: i + 1, name: s.name, visible: s._visible, hidden: s._visible !== -1 };
  });
};

MockHost.prototype.sheetNames = function () { return this.sheets.map(function (s) { return s.name; }); };

MockHost.prototype.getSheet = function (nameOrIndex) {
  if (typeof nameOrIndex === 'number') return this.sheets[nameOrIndex - 1];
  for (var i = 0; i < this.sheets.length; i++) if (this.sheets[i].name === String(nameOrIndex)) return this.sheets[i];
  throw new Error('工作表不存在：' + nameOrIndex);
};

MockHost.prototype.getActiveSheet = function () { return this.sheets[this.activeIndex]; };

MockHost.prototype.sheetExists = function (name) {
  return this.sheetNames().indexOf(String(name)) >= 0;
};

MockHost.prototype.uniqueSheetName = function (base) {
  if (!this.sheetExists(base)) return base;
  for (var k = 2; k < 1000; k++) if (!this.sheetExists(base + '(' + k + ')')) return base + '(' + k + ')';
  return base + '_x';
};

MockHost.prototype.addSheet = function (name, position) {
  var s = new MockSheet(name || ('Sheet' + (this.sheets.length + 1)), this);
  s.coerceNumericStrings = !!this.coerceOnWrite;   // 模拟 WPS 的「数字样字符串被转数值」
  if (position === 1) this.sheets.unshift(s);
  else if (typeof position === 'number') this.sheets.splice(position - 1, 0, s);
  else this.sheets.push(s);
  return s;
};

MockHost.prototype.removeSheet = function (nameOrIndex) {
  var s = this.getSheet(nameOrIndex);
  this.sheets.splice(this.sheets.indexOf(s), 1);
};

MockHost.prototype.activateSheet = function (name) { this.activeIndex = this.sheets.indexOf(this.getSheet(name)); };

MockHost.prototype.getSelection = function () { return this._selection || null; };
MockHost.prototype.setSelection = function (r1, c1, r2, c2) {
  this._selection = { firstRow: r1, firstCol: c1, lastRow: r2, lastCol: c2 };
};

MockHost.prototype.beginUpdate = function () { this.log.push('beginUpdate'); };
MockHost.prototype.endUpdate = function () { this.log.push('endUpdate'); };
MockHost.prototype.alert = function (m) { this.log.push('alert:' + m); };
MockHost.prototype.confirm = function () { return true; };

/** 把某个工作表 dump 成可读文本，便于断言与人工核对 */
MockSheet.prototype.dump = function (maxRow) {
  var ur = this.getUsedRange();
  var last = Math.min(maxRow || ur.lastRow, ur.lastRow);
  var out = [];
  for (var r = 1; r <= last; r++) {
    var row = this.grid[r - 1] || [];
    var cells = [];
    for (var c = 1; c <= ur.lastCol; c++) {
      var v = this.getValue(r, c);
      cells.push(v === undefined ? '' : String(v));
    }
    out.push(r + ': ' + cells.join(' | '));
  }
  return out.join('\n');
};

module.exports = { MockHost: MockHost, MockSheet: MockSheet };
