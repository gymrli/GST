/*
 * core.js —— Excel工具箱 核心算法层
 * ------------------------------------------------------------------
 * 只依赖 api.js 定义的抽象宿主接口（host / sheet），不依赖 DOM、不依赖 wps 全局对象，
 * 因此可以在 Node 中用 mock 宿主做单元测试。
 *
 * 所有函数都返回统一格式的报告对象：
 *   { ok: Boolean, title: String, stats: {}, lines: [String], warnings: [String], error: String }
 */
var ETBOX = (typeof ETBOX !== 'undefined' && ETBOX) ? ETBOX : {};

(function (NS) {
  'use strict';

  var U = NS.util;

  function newReport(title) {
    return { ok: false, title: title, lines: [], warnings: [], stats: {}, error: '' };
  }

  function fmtInt(n) {
    var s = String(n), out = '', c = 0;
    for (var i = s.length - 1; i >= 0; i--) {
      out = s.charAt(i) + out;
      if (++c % 3 === 0 && i > 0) out = ',' + out;
    }
    return out;
  }
  NS.fmtInt = fmtInt;

  function isBlank(v) {
    return v === null || v === undefined || String(v).trim() === '';
  }

  function rowIsBlank(row) {
    if (!row) return true;
    for (var i = 0; i < row.length; i++) if (!isBlank(row[i])) return false;
    return true;
  }

  /** 把一行表头规范化：转字符串、去空白，并去掉尾部空列 */
  function normHeader(row) {
    var out = [];
    for (var i = 0; i < row.length; i++) out.push(U.cellText(row[i]));
    while (out.length && out[out.length - 1] === '') out.pop();
    return out;
  }

  /** 表头是否"相同"：短的一侧逐列相等，长的一侧多出来的必须是空 */
  function headersMatch(a, b) {
    var n = Math.min(a.length, b.length), i;
    for (i = 0; i < n; i++) if (a[i] !== b[i]) return false;
    var longer = a.length > b.length ? a : b;
    for (i = n; i < longer.length; i++) if (longer[i] !== '') return false;
    return true;
  }

  function diffIndexOfHeader(a, b) {
    var n = Math.min(a.length, b.length);
    for (var i = 0; i < n; i++) if (a[i] !== b[i]) return i;
    return -1;
  }

  /* ================================================================== */
  /* 列格式识别：身份证号码 / 日期（合并时保持原格式）                     */
  /* ================================================================== */

  /* 表头关键词：命中即按文本处理（身份证、证件号、卡号等长数字串） */
  var RE_ID_HEADER = /(身份证|证件|证号|身份号|护照|社保号|卡号|账号|帐号)/;
  /* 表头关键词：命中即按日期处理 */
  var RE_DATE_HEADER = /(日期|时间|生日|出生|入职|离职|到期|签订|有效期|年月)/;

  /**
   * 值是否像身份证号码（15 位 / 18 位，末位可为 X）。
   * 源表若把身份证当数字存，Value2 会返回 >=1e14 的大数，同样命中。
   */
  function looksLikeId(v) {
    if (v === null || v === undefined) return false;
    if (typeof v === 'number') return isFinite(v) && Math.abs(v) >= 1e14;
    var s = String(v).trim();
    return /^\d{15}$/.test(s) || /^\d{17}[\dXx]$/.test(s);
  }

  /** 数字格式是否为「文本」（含 @ 占位符） */
  function isTextFormat(f) {
    return !!f && String(f).indexOf('@') >= 0;
  }

  /**
   * 数字格式是否为日期/时间格式。
   * 先剥掉引号内的字面量、方括号（颜色/条件）、反斜杠转义，再看是否存在 y/m/d/h/s。
   */
  function isDateFormat(f) {
    if (!f) return false;
    var s = String(f);
    if (/^general$/i.test(s)) return false;
    if (s.indexOf('@') >= 0) return false;
    s = s.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '');
    if (/[ymdhs]/i.test(s)) return true;
    if (/年|月|日/.test(s)) return true;
    return false;
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function isDateObject(v) {
    return Object.prototype.toString.call(v) === '[object Date]';
  }

  /** Date -> "yyyy-mm-dd" */
  function dateToText(d) {
    try {
      return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    } catch (e) { return String(d); }
  }

  /**
   * 把任意值转成「写入文本单元格」的字符串。
   * 重点：大整数（身份证）不能用科学计数法，也不能带浮点尾巴。
   */
  function toTextCell(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') {
      if (!isFinite(v)) return String(v);
      if (Math.abs(v) >= 1e15) {
        var s = v.toFixed(0);
        return /e/i.test(s) ? String(v) : s;
      }
      if (Math.abs(v - Math.round(v)) < 1e-9) return String(Math.round(v));
      return String(v);
    }
    if (isDateObject(v)) return dateToText(v);
    return String(v);
  }

  /**
   * 对某一列在前若干条非空数据上抽样读取数字格式，统计 text / date / other。
   * 只读真实 Excel 单元格格式时才有意义（mock 宿主没有该方法时自动跳过）。
   */
  function sampleColumnFormats(sheet, headerRow, matrix, maxCol, maxSamples) {
    var stats = [];
    for (var c = 0; c < maxCol; c++) stats.push({ text: 0, date: 0, other: 0, samples: 0 });
    if (!sheet || typeof sheet.getNumberFormat !== 'function') return stats;

    var limit = maxSamples || 3;
    var pending = maxCol;
    for (var r = 1; r < matrix.length && pending > 0; r++) {
      for (var i = 0; i < maxCol; i++) {
        var st = stats[i];
        if (st.samples >= limit) continue;
        var v = matrix[r][i];
        if (isBlank(v)) continue;
        var f = '';
        try { f = sheet.getNumberFormat(headerRow + r, i + 1); } catch (e) { f = ''; }
        st.samples++;
        if (isTextFormat(f)) st.text++;
        else if (isDateFormat(f)) st.date++;
        else st.other++;
      }
      pending = 0;
      for (var k = 0; k < maxCol; k++) if (stats[k].samples < limit) pending++;
    }
    return stats;
  }

  /**
   * 识别每一列的输出格式：
   *   'text' —— 身份证/证件号，以及源表本身就是文本格式的列 → 输出 "@"
   *   'date' —— 日期列 → 输出 "yyyy-mm-dd"
   *   null   —— 保持不动（数值列仍是数值）
   *
   * 判定优先级：表头关键词 → 值的形态（15/18 位身份证）→ 源表抽样格式。
   */
  function classifyColumns(infos, refInfo, refHeader, maxCol, headerRow) {
    var out = [];
    if (!refInfo) return out;
    var stats = sampleColumnFormats(refInfo.sheet, headerRow, refInfo.matrix, maxCol, 3);

    for (var c = 0; c < maxCol; c++) {
      var hdr = refHeader[c] || '';
      var st = stats[c] || { text: 0, date: 0, other: 0, samples: 0 };
      var total = st.text + st.date + st.other;

      // 值形态统计（所有参与合并的表一起看，抗「只有部分表是文本」）
      var nonEmpty = 0, idHits = 0, bigNumeric = 0;
      for (var i = 0; i < infos.length; i++) {
        var m = infos[i].matrix;
        for (var r = 1; r < m.length; r++) {
          var v = m[r][c];
          if (isBlank(v)) continue;
          nonEmpty++;
          if (looksLikeId(v)) {
            idHits++;
            if (typeof v === 'number') bigNumeric++;
          }
        }
      }

      var isDateHdr = RE_DATE_HEADER.test(hdr);
      var isIdHdr = RE_ID_HEADER.test(hdr);
      var dateRatioOk = total > 0 && st.date >= Math.ceil(total * 0.6);
      var textRatioOk = total > 0 && st.text >= Math.ceil(total * 0.6);
      var idRatioOk = idHits > 0 && idHits >= Math.max(1, Math.floor(nonEmpty * 0.5));

      var kind = null, reason = '';
      // 日期优先：「身份证有效期」「证件到期日」既含证件又是日期，应按日期处理
      if (isDateHdr || (!isIdHdr && !idRatioOk && dateRatioOk)) {
        kind = 'date';
        reason = isDateHdr ? '日期类列' : '源表该列为日期格式';
      } else if (isIdHdr || idRatioOk) {
        kind = 'text';
        reason = isIdHdr ? '身份证/证件类列' : '识别到 15/18 位证件号码';
      } else if (textRatioOk) {
        kind = 'text';
        reason = '源表该列为文本格式';
      }

      out.push(kind ? {
        col: c + 1, header: hdr, kind: kind, reason: reason,
        numericIdCells: (kind === 'text' ? bigNumeric : 0)
      } : null);
    }
    return out;
  }

  /**
   * 写后校验 / 修复：某些 WPS 版本在「整块赋值」时会把数字样字符串强行转成数值，
   * 即使单元格已设为文本格式。这里抽样探测，发现问题就逐格改回文本。
   * @return 被修复的单元格数
   */
  function repairTextColumn(sheet, col, r1, r2) {
    if (r2 < r1 || typeof sheet.getValue !== 'function') return 0;
    var probeLast = Math.min(r2, r1 + 9);
    var bad = 0, r;
    for (r = r1; r <= probeLast; r++) {
      if (typeof sheet.getValue(r, col) === 'number') bad++;
    }
    if (!bad) return 0;

    var fixed = 0;
    for (r = r1; r <= r2; r++) {
      var v = sheet.getValue(r, col);
      if (typeof v !== 'number') continue;
      try {
        if (typeof sheet.setNumberFormat === 'function') sheet.setNumberFormat(r, col, r, col, '@');
        sheet.setValue(r, col, toTextCell(v));
        fixed++;
      } catch (e) { /* 跳过该格 */ }
    }
    return fixed;
  }

  /* ================================================================== */
  /* 功能 1：一键合并表格（合并表头相同的多个子工作表）                   */
  /* ================================================================== */

  /**
   * @param host 抽象宿主
   * @param opts {
   *   headerRow: 1,               表头所在行
   *   sourceSheets: null,         指定参与合并的表名数组（null = 全部）
   *   excludeNames: [],           排除的表名
   *   includeHidden: false,       是否包含隐藏工作表
   *   addSourceColumn: false,     是否追加「来源工作表」列
   *   skipEmptyRows: true,        跳过完全空行
   *   skipRepeatedHeader: true,   跳过重复出现的表头行
   *   targetName: '合并结果',
   *   overwriteTarget: true,      目标表已存在时：true=清空重写
   *   preserveFormats: true,      保留身份证/日期列的格式（文本 / yyyy-mm-dd）
   * }
   */
  function mergeSheets(host, opts) {
    opts = opts || {};
    var rep = newReport('一键合并表格');
    var headerRow = opts.headerRow || 1;
    var targetName = opts.targetName || '合并结果';
    var exclude = opts.excludeNames || [];

    var all = host.listSheets();
    if (all.length < 2) {
      rep.error = '当前工作簿只有一个工作表，没有可合并的子表。';
      return rep;
    }

    var srcNames = opts.sourceSheets && opts.sourceSheets.length
      ? opts.sourceSheets.slice()
      : all.map(function (x) { return x.name; });

    // 过滤：排除目标表 / 指定排除项 / 隐藏表
    var meta = {};
    all.forEach(function (x) { meta[x.name] = x; });

    var skipped = [];
    var candidates = [];
    srcNames.forEach(function (n) {
      if (n === targetName) return;
      if (exclude.indexOf(n) >= 0) { skipped.push({ name: n, reason: '已排除' }); return; }
      if (!meta[n]) { skipped.push({ name: n, reason: '工作表不存在' }); return; }
      if (!opts.includeHidden && meta[n].hidden) {
        skipped.push({ name: n, reason: '隐藏工作表（未勾选「包含隐藏表」）' });
        return;
      }
      candidates.push(n);
    });

    if (candidates.length < 2) {
      rep.error = '参与合并的工作表少于 2 张，请检查是否被隐藏或被排除。';
      rep.stats.skipped = skipped;
      return rep;
    }

    var infos = [];   // { name, sheet, matrix, header, lastCol }

    // 第一遍：读数据 + 找最大列数
    var maxCol = 0;
    for (var i = 0; i < candidates.length; i++) {
      var name = candidates[i];
      var sheet;
      try { sheet = host.getSheet(name); } catch (e) { skipped.push({ name: name, reason: '无法访问' }); continue; }
      var ur = sheet.getUsedRange();
      if (!ur || ur.lastRow < headerRow) { skipped.push({ name: name, reason: '没有数据' }); continue; }
      var matrix;
      try { matrix = sheet.getMatrix(headerRow, 1, ur.lastRow, Math.max(ur.lastCol, 1)); }
      catch (e2) { skipped.push({ name: name, reason: '读取失败：' + e2.message }); continue; }

      if (!matrix.length || matrix.every(rowIsBlank)) {
        skipped.push({ name: name, reason: '空工作表' }); continue;
      }
      if (matrix.length <= 1) {
        skipped.push({ name: name, reason: '只有表头，没有数据行' }); continue;
      }
      var w = matrix[0] ? matrix[0].length : 0;
      if (w > maxCol) maxCol = w;
      infos.push({ name: name, sheet: sheet, matrix: matrix, header: normHeader(matrix[0]), lastCol: w });
    }

    if (!infos.length) {
      rep.error = '没有找到可合并的数据（可能是空表或读取失败）。';
      rep.stats.skipped = skipped;
      return rep;
    }

    /* 基准表头：取「出现次数最多」的表头（多数表决），比固定取第一张表更稳健 */
    var sigMap = {};
    infos.forEach(function (info) {
      var sig = info.header.join('\u001f');
      if (!sigMap[sig]) sigMap[sig] = { count: 0, header: info.header, firstName: info.name };
      sigMap[sig].count++;
    });
    var refHeader = null, refName = '', refCount = 0;
    Object.keys(sigMap).forEach(function (sig) {
      var g = sigMap[sig];
      if (g.count > refCount) { refCount = g.count; refHeader = g.header; refName = g.firstName; }
    });

    /* 基准表（供列格式抽样） */
    var refInfo = null;
    for (var ri = 0; ri < infos.length; ri++) if (infos[ri].name === refName) { refInfo = infos[ri]; break; }

    /* 识别「身份证 / 日期」列 —— 决定输出列的单元格格式，避免数值化 */
    var colKinds = [];
    if (opts.preserveFormats !== false) {
      try {
        colKinds = classifyColumns(infos, refInfo, refHeader, maxCol, headerRow);
      } catch (e0) {
        colKinds = [];
        rep.warnings.push('列格式识别失败（不影响合并）:' + e0.message);
      }
    }
    function kindOf(c) { return (colKinds[c] && colKinds[c].kind) || null; }

    var outRows = [];
    var headerOut = refHeader.slice();
    if (opts.addSourceColumn) headerOut.push('来源工作表');
    outRows.push(headerOut);

    var totalData = 0;
    var mergedNames = [];

    for (var k = 0; k < infos.length; k++) {
      var info = infos[k];
      var h = info.header;
      if (!headersMatch(refHeader, h)) {
        var di = diffIndexOfHeader(refHeader, h);
        skipped.push({
          name: info.name,
          reason: '表头不一致' + (di >= 0 ? '（第 ' + (di + 1) + ' 列「' + refHeader[di] + '」≠「' + h[di] + '」）' : '')
        });
        continue;
      }
      var added = 0;
      for (var r = 1; r < info.matrix.length; r++) {
        var row = info.matrix[r];
        if (opts.skipEmptyRows !== false && rowIsBlank(row)) continue;
        if (opts.skipRepeatedHeader !== false) {
          var nr = normHeader(row);
          if (nr.length && headersMatch(refHeader, nr)) continue;
        }
        var line = [];
        for (var c = 0; c < maxCol; c++) {
          var raw = row[c];
          var kd = kindOf(c);
          if (kd === 'text') line.push(toTextCell(raw));
          else if (kd === 'date') line.push(isDateObject(raw) ? dateToText(raw) : (raw === undefined ? '' : raw));
          else line.push(raw === undefined ? '' : raw);
        }
        if (opts.addSourceColumn) line.push(info.name);
        outRows.push(line);
        added++;
      }
      totalData += added;
      mergedNames.push(info.name + '（' + added + ' 行）');
    }

    if (!mergedNames.length) {
      rep.error = '所有子表的表头都不一致，未执行合并。请确认各子表的表头行是否相同。';
      rep.stats.skipped = skipped;
      return rep;
    }

    // 目标表
    var target;
    var targetExisted = host.sheetExists(targetName);
    if (targetExisted) {
      if (opts.overwriteTarget === false) {
        targetName = host.uniqueSheetName(targetName + '_' + new Date().toISOString().slice(5, 10).replace('-', ''));
      }
      target = host.getSheet(targetName);
      try {
        var tur = target.getUsedRange();
        target.clearContents(tur.firstRow, tur.firstCol, tur.lastRow, tur.lastCol);
      } catch (e3) { /* ignore */ }
    } else {
      target = host.addSheet(targetName, 'last');
    }

    // ★ 先设列格式再写值：文本列 → "@"，日期列 → "yyyy-mm-dd"
    //   顺序很关键——若先写值，18 位身份证会被当成数值（科学计数、丢末尾），日期会变成序列号。
    var appliedFormats = [];
    var fmtNotes = [];
    var fmtFail = [];
    var lastOutRow = outRows.length;
    for (var fi = 0; fi < colKinds.length; fi++) {
      var ck = colKinds[fi];
      if (!ck) continue;
      var fmt = ck.kind === 'text' ? '@' : 'yyyy-mm-dd';
      var fmtOk = false;
      try {
        if (typeof target.setNumberFormat === 'function') {
          fmtOk = target.setNumberFormat(1, ck.col, lastOutRow, ck.col, fmt);
        }
      } catch (e6) { fmtOk = false; }
      if (fmtOk) {
        appliedFormats.push({ col: ck.col, header: ck.header, kind: ck.kind, format: fmt });
        fmtNotes.push('第 ' + ck.col + ' 列「' + (ck.header || '(无表头)') + '」→ ' +
          (ck.kind === 'text' ? '文本格式' : '日期 yyyy-mm-dd'));
      } else if (typeof target.setNumberFormat === 'function') {
        fmtFail.push('第 ' + ck.col + ' 列');
      }
      if (ck.numericIdCells > 0) {
        rep.warnings.push('第 ' + ck.col + ' 列「' + (ck.header || '') + '」有 ' + ck.numericIdCells +
          ' 个单元格在源表中已按数值存储（末尾几位可能已失真），本次已按文本输出；建议把源表该列改成文本格式重新填写。');
      }
    }

    // 「来源工作表」列也是纯文本（表名可能形如 2024，避免被转成数字）
    if (opts.addSourceColumn && typeof target.setNumberFormat === 'function') {
      try { target.setNumberFormat(1, maxCol + 1, lastOutRow, maxCol + 1, '@'); } catch (e7) { /* ignore */ }
    }

    if (fmtFail.length) {
      rep.warnings.push('以下列的数字格式未能设置成功（结果可能仍显示为数值）：' + fmtFail.join('、'));
    }

    target.setMatrix(1, 1, outRows);

    // 写后自检：文本列若被 WPS 转成数值，逐格改回文本
    var repaired = 0;
    for (var ci = 0; ci < appliedFormats.length; ci++) {
      if (appliedFormats[ci].kind !== 'text') continue;
      try { repaired += repairTextColumn(target, appliedFormats[ci].col, 2, lastOutRow); } catch (e8) { /* ignore */ }
    }
    if (repaired > 0) {
      rep.warnings.push('有 ' + fmtInt(repaired) + ' 个文本单元格被 WPS 自动转成了数值，已逐格改回文本格式。');
    }
    // 表头样式
    target.setBold(1, 1, 1, outRows[0].length, true);
    target.setInteriorColor(1, 1, 1, outRows[0].length, 0xE8F3FF); // 浅蓝
    try { target.autoFitColumns(); } catch (e4) { /* ignore */ }
    try { host.activateSheet(target.name); } catch (e5) { /* ignore */ }

    rep.ok = true;
    rep.stats = {
      sheets: mergedNames.length,
      rows: totalData,
      target: target.name,
      cols: outRows[0].length,
      refName: refName,
      refCount: refCount,
      columnFormats: appliedFormats,
      skipped: skipped
    };
    rep.lines.push('参与合并：' + mergedNames.length + ' 张工作表，基准表头取自「' + refName + '」（共 ' + refCount + ' 张表表头相同）');
    rep.lines.push('新增数据：' + fmtInt(totalData) + ' 行 × ' + outRows[0].length + ' 列');
    rep.lines.push('输出位置：工作表「' + target.name + '」' + (targetExisted && opts.overwriteTarget !== false ? '（已清空重写）' : '（新建）'));
    if (fmtNotes.length) rep.lines.push('格式修正：' + fmtNotes.join('；'));
    if (skipped.length) {
      rep.warnings.push('已跳过 ' + skipped.length + ' 张表：');
      skipped.forEach(function (s) { rep.warnings.push('  · ' + s.name + ' —— ' + s.reason); });
    }
    return rep;
  }

  /* ================================================================== */
  /* 功能 2：一键生成工资条                                              */
  /* ================================================================== */

  /**
   * 规则：以 headerRow（默认第 1 行）为工资条表头，
   *      在「每一条数据行」的上方插入一份表头副本，从第 3 行（即第 2 条数据）起，
   *      一直到最后一行的上方 —— 结果形如：表头/数据1/表头/数据2/.../表头/数据n
   *      可选：每条工资条之间插入 gapRows 行空行。
   *
   * @param opts {
   *   sheetName: null,   指定工作表（null = 当前活动表）
   *   headerRow: 1,
   *   lastRow: 0,        0 = 自动取已用区域最后一行
   *   gapRows: 0,        每条之间的空行数
   *   backup: true       操作前自动备份工作表
   * }
   */
  function makeSalarySlip(host, opts) {
    opts = opts || {};
    var rep = newReport('一键生成工资条');
    var H = opts.headerRow || 1;
    var gap = Math.max(0, parseInt(opts.gapRows || 0, 10) || 0);

    var sheet = opts.sheetName ? host.getSheet(opts.sheetName) : host.getActiveSheet();
    var ur = sheet.getUsedRange();
    var N = opts.lastRow && opts.lastRow > 0 ? opts.lastRow : ur.lastRow;

    if (N <= H + 1) {
      rep.error = '数据不足：表头在第 ' + H + ' 行，数据行需至少 2 行才能生成工资条。';
      return rep;
    }

    var n = N - H;               // 数据行数
    var backupName = null;
    var oldSel = null;

    host.beginUpdate();
    try {
      if (opts.backup !== false) {
        try {
          var cp = sheet.copyToAfterSelf();
          backupName = '_备份_' + sheet.name + '_' + stamp();
          cp.name = backupName;
        } catch (e) { rep.warnings.push('自动备份失败（不影响生成）：' + e.message); backupName = null; }
      }

      // 自下而上插入，保证行号稳定；与需求描述完全一致：
      // 第 3 行上方插入表头 …… 至最后一行上方插入表头
      var inserted = 0;
      for (var k = n; k >= 2; k--) {
        var at = H + k;
        if (gap > 0) sheet.insertRows(at, gap);
        sheet.insertRowCopiedFrom(at, H);
        inserted++;
      }
      rep.stats = {
        sheet: sheet.name,
        dataRows: n,
        slips: n,
        insertedHeaders: inserted,
        gapRows: gap,
        lastRow: H + n + (n - 1) * (1 + gap),
        backup: backupName
      };
    } finally {
      host.endUpdate();
    }

    rep.ok = true;
    rep.lines.push('工作表：「' + sheet.name + '」（表头行：第 ' + H + ' 行）');
    rep.lines.push('数据条数：' + fmtInt(n) + ' 条 → 已生成 ' + fmtInt(n) + ' 条工资条');
    rep.lines.push('插入表头副本：' + fmtInt(rep.stats.insertedHeaders) + ' 处' + (gap > 0 ? '，每条之间插入 ' + gap + ' 行空行' : ''));
    rep.lines.push('结果区间：第 1 行 ~ 第 ' + rep.stats.lastRow + ' 行');
    if (backupName) rep.lines.push('操作前已备份为：「' + backupName + '」');
    return rep;
  }

  function stamp() {
    var d = new Date();
    function p(x) { return (x < 10 ? '0' : '') + x; }
    return p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  }

  /* ================================================================== */
  /* 功能 3：一键生成多子工作表导航目录                                   */
  /* ================================================================== */

  /**
   * @param opts {
   *   targetName: '目录',
   *   includeHidden: false,
   *   atFront: true,       目录表放在最前
   *   backLinks: false,    在各子表末尾插入「返回目录」超链接
   *   excludeNames: []
   * }
   */
  function buildNavigation(host, opts) {
    opts = opts || {};
    var rep = newReport('一键生成导航目录');
    var targetName = opts.targetName || '目录';
    var exclude = opts.excludeNames || [];

    var all = host.listSheets();
    var rows = all.filter(function (x) {
      if (x.name === targetName) return false;
      if (exclude.indexOf(x.name) >= 0) return false;
      if (!opts.includeHidden && x.hidden) return false;
      return true;
    });

    if (!rows.length) {
      rep.error = '没有可生成目录的工作表。';
      return rep;
    }

    var existed = host.sheetExists(targetName);
    var target;
    host.beginUpdate();
    try {
      if (existed) {
        target = host.getSheet(targetName);
        var tur = target.getUsedRange();
        target.clearContents(tur.firstRow, tur.firstCol, tur.lastRow, tur.lastCol);
      } else {
        target = host.addSheet(targetName, opts.atFront === false ? 'last' : 1);
      }

      var head = ['序号', '工作表名称', '状态', '数据行数', '数据列数', '快速跳转'];
      var matrix = [head];
      for (var i = 0; i < rows.length; i++) {
        var s = host.getSheet(rows[i].name);
        var ur = s.getUsedRange();
        var dataRows = Math.max(0, ur.lastRow - 1);
        matrix.push([
          i + 1,
          rows[i].name,
          rows[i].hidden ? '隐藏' : '正常',
          dataRows,
          Math.max(0, ur.lastCol),
          '→ 进入'
        ]);
      }
      target.setMatrix(1, 1, matrix);

      // 超链接：B 列（表名）与 F 列（快速跳转）
      for (var r = 0; r < rows.length; r++) {
        target.addHyperlink(r + 2, 2, rows[r].name, rows[r].name);
        target.addHyperlink(r + 2, 6, rows[r].name, '→ 进入');
      }

      // 样式
      target.setBold(1, 1, 1, head.length, true);
      target.setInteriorColor(1, 1, 1, head.length, 0xE8F3FF);
      try {
        target.setInteriorColor(1, 1, rows.length + 1, 1, 0xF7F7F7);
      } catch (e) { /* ignore */ }
      target.setColumnWidth(1, 6);
      target.setColumnWidth(2, 26);
      target.setColumnWidth(3, 8);
      target.setColumnWidth(4, 11);
      target.setColumnWidth(5, 11);
      target.setColumnWidth(6, 11);

      // 各子表插入「返回目录」
      var backCount = 0;
      if (opts.backLinks) {
        for (var j = 0; j < rows.length; j++) {
          try {
            var sh = host.getSheet(rows[j].name);
            var u2 = sh.getUsedRange();
            var col = Math.max(1, u2.lastCol + 1);
            sh.addHyperlink(1, col, target.name, '返回目录');
            backCount++;
          } catch (e2) { /* 跳过该表 */ }
        }
      }
      try { host.activateSheet(target.name); } catch (e3) { /* ignore */ }

      rep.ok = true;
      rep.stats = { count: rows.length, target: target.name, backLinks: backCount, replaced: existed };
      rep.lines.push('目录工作表：「' + target.name + '」' + (existed ? '（已刷新）' : '（新建）'));
      rep.lines.push('收录工作表：' + rows.length + ' 张');
      rep.lines.push('目录链接：B 列点表名、F 列点「→ 进入」均可跳转');
      if (opts.backLinks) rep.lines.push('已为 ' + backCount + ' 张子表插入「返回目录」链接');
      var hiddenCount = all.filter(function (x) { return x.hidden && x.name !== targetName; }).length;
      if (hiddenCount && !opts.includeHidden) rep.warnings.push('已忽略 ' + hiddenCount + ' 张隐藏工作表（可在操作台中勾选「包含隐藏表」）');
    } finally {
      host.endUpdate();
    }
    return rep;
  }

  /* ================================================================== */
  /* 功能 4：隔行插入空行                                                */
  /* ================================================================== */

  /**
   * @param opts {
   *   scope: 'selection' | 'sheet',
   *   sheetName: null,
   *   skipFirst: 1,     跳过前 N 行（通常是表头）
   *   everyN: 1,        每隔 N 行插入
   *   blankCount: 1,    每次插入的空行数
   *   backup: false
   * }
   */
  function insertBlankRows(host, opts) {
    opts = opts || {};
    var rep = newReport('隔行插入空行');
    var everyN = Math.max(1, parseInt(opts.everyN || 1, 10) || 1);
    var blankCount = Math.max(1, parseInt(opts.blankCount || 1, 10) || 1);
    var skipFirst = Math.max(0, parseInt(opts.skipFirst === undefined ? 1 : opts.skipFirst, 10) || 0);

    var sheet = opts.sheetName ? host.getSheet(opts.sheetName) : host.getActiveSheet();
    var ur = sheet.getUsedRange();

    var first, last, scopeDesc;
    if (opts.scope === 'selection') {
      var sel = host.getSelection();
      if (!sel) { rep.error = '请先在表格中选中要处理的行区域。'; return rep; }
      first = Math.max(sel.firstRow, ur.firstRow);
      last = Math.min(sel.lastRow, ur.lastRow);
      scopeDesc = '当前选区（第 ' + first + ' ~ ' + last + ' 行）';
      if (last < first) { rep.error = '选区与数据区域没有交集。'; return rep; }
    } else {
      first = ur.firstRow;
      last = ur.lastRow;
      scopeDesc = '整表数据区（第 ' + first + ' ~ ' + last + ' 行）';
    }

    var dataStart = first + skipFirst;
    if (last < dataStart) {
      rep.error = '数据区不足：起始行为第 ' + dataStart + ' 行，但最后一行只有第 ' + last + ' 行。';
      return rep;
    }

    // 计算插入点（自下而上执行）
    var points = [];
    for (var r = last; r >= dataStart; r--) {
      if ((r - dataStart + 1) % everyN === 0) points.push(r + 1);
    }

    if (!points.length) { rep.error = '按当前设置没有找到需要插入空行的位置。'; return rep; }

    host.beginUpdate();
    try {
      if (opts.backup) {
        try {
          var cp = sheet.copyToAfterSelf();
          cp.name = '_备份_' + sheet.name + '_' + stamp();
        } catch (e) { rep.warnings.push('自动备份失败：' + e.message); }
      }
      for (var i = 0; i < points.length; i++) sheet.insertRows(points[i], blankCount);
    } finally {
      host.endUpdate();
    }

    rep.ok = true;
    rep.stats = { inserted: points.length * blankCount, positions: points.length, everyN: everyN, blankCount: blankCount, scope: scopeDesc };
    rep.lines.push('处理范围：' + scopeDesc);
    rep.lines.push('规则：从第 ' + dataStart + ' 行起，每 ' + everyN + ' 行插入 ' + blankCount + ' 行空行');
    rep.lines.push('共插入空行：' + fmtInt(points.length * blankCount) + ' 行（' + points.length + ' 处）');
    return rep;
  }

  /* ================================================================== */
  /* 附加功能：删除空行                                                  */
  /* ================================================================== */

  function deleteBlankRows(host, opts) {
    opts = opts || {};
    var rep = newReport('删除空行');
    var sheet = opts.sheetName ? host.getSheet(opts.sheetName) : host.getActiveSheet();
    var ur = sheet.getUsedRange();
    var first = opts.scope === 'selection' ? (host.getSelection() || ur).firstRow : ur.firstRow;
    var last = opts.scope === 'selection' ? (host.getSelection() || ur).lastRow : ur.lastRow;
    first = Math.max(first, ur.firstRow);
    last = Math.min(last, ur.lastRow);
    if (last < first) { rep.error = '没有可处理的数据区域。'; return rep; }

    var skipFirst = Math.max(0, parseInt(opts.skipFirst === undefined ? 1 : opts.skipFirst, 10) || 0);
    var matrix = sheet.getMatrix(first, 1, last, Math.max(ur.lastCol, 1));

    var toDelete = [];
    for (var i = matrix.length - 1; i >= 0; i--) {
      if (i < skipFirst) break;
      if (rowIsBlank(matrix[i])) toDelete.push(first + i);
    }
    if (!toDelete.length) { rep.error = '没有发现空行。'; return rep; }

    // 连续行合并成区间，减少调用
    toDelete.sort(function (a, b) { return a - b; });
    var ranges = [], cur = null;
    toDelete.forEach(function (row) {
      if (cur && row === cur.last + 1) cur.last = row;
      else { cur = { first: row, last: row }; ranges.push(cur); }
    });

    host.beginUpdate();
    try {
      for (var k = ranges.length - 1; k >= 0; k--) {
        sheet.deleteRows(ranges[k].first, ranges[k].last - ranges[k].first + 1);
      }
    } finally {
      host.endUpdate();
    }

    rep.ok = true;
    rep.stats = { deleted: toDelete.length, ranges: ranges.length };
    rep.lines.push('工作表：「' + sheet.name + '」');
    rep.lines.push('共删除空行：' + fmtInt(toDelete.length) + ' 行');
    return rep;
  }

  NS.Core = {
    mergeSheets: mergeSheets,
    makeSalarySlip: makeSalarySlip,
    buildNavigation: buildNavigation,
    insertBlankRows: insertBlankRows,
    deleteBlankRows: deleteBlankRows,
    // 便于测试
    _internal: {
      normHeader: normHeader,
      headersMatch: headersMatch,
      rowIsBlank: rowIsBlank,
      fmtInt: fmtInt,
      looksLikeId: looksLikeId,
      isTextFormat: isTextFormat,
      isDateFormat: isDateFormat,
      toTextCell: toTextCell,
      classifyColumns: classifyColumns
    }
  };

})(ETBOX);

if (typeof module !== 'undefined' && module.exports) { module.exports = ETBOX; }
