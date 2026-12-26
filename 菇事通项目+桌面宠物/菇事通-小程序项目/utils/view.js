/** 把后端返回数据整理成页面可直接绑定的展示对象（与网页端展示口径一致） */
var F = require('./format.js');
var T = require('./theme.js');

/** 员工查阅权限开关：后端在三个只读响应里带回，缺省按全开处理 */
function settingsOf(raw) {
  var v = (raw && raw.viewSettings) || {};
  return {
    personalOutput: v.personalOutput !== false,
    groupOutput: v.groupOutput !== false,
    headcount: v.headcount !== false,
    pieceworkWage: v.pieceworkWage !== false,
    attendanceHistory: v.attendanceHistory !== false
  };
}

function prepareOverview(raw, palette) {
  var d = raw || {};
  var p = palette || T.getPalette('default');
  var vs = settingsOf(raw);
  var metrics = vs.personalOutput ? (d.metrics || []).map(function (m, i) {
    var valueText = F.fmtNum(m.value);
    var deltaText = F.fmtDelta(m.delta);
    var hasDelta = m.delta !== null && m.delta !== undefined && isFinite(m.delta);
    var up = hasDelta && Number(m.delta) > 0;
    var down = hasDelta && Number(m.delta) < 0;
    var flat = !hasDelta || Number(m.delta) === 0;
    var primary = i === 0;
    var deltaColor = primary ? '#ffffff' : flat ? p.sub : up ? '#EF4444' : '#16A34A';
    var deltaBg = primary ? 'rgba(255,255,255,0.2)' : flat ? '#F3F4F6' : up ? '#FEF2F2' : '#F0FDF4';
    var arrow = flat ? '—' : up ? '▲' : '▼';
    var barWidth = Math.min(100, Math.max(4, Math.abs(Number(m.delta || 0)) * 100 + 12));
    return {
      stageKey: m.stageKey,
      label: m.label || '',
      unit: m.unit || '',
      dateText: F.mmdd(m.date),
      valueText: valueText,
      fontSize: F.fitNumSize(valueText, 44, 9),
      deltaText: deltaText || '',
      arrow: arrow,
      deltaColor: deltaColor,
      deltaBg: deltaBg,
      barWidth: barWidth,
      prevText: !hasDelta ? '上期无数据' : '上一生产日 ' + F.fmtNum(m.prevValue) + ' ' + (m.unit || ''),
      cardStyle: primary ? 'background:' + p.primary + ';color:#ffffff;' : 'background:' + p.card + ';color:' + p.text + ';'
    };
  }) : [];

  var stats = [
    { label: '本月出勤', value: F.fmtNum(d.attendanceDays), unit: '天', color: p.primary, action: 'attendance', hint: '查看考勤 ›' }
  ];
  if (vs.pieceworkWage) {
    stats.push({ label: '参考计件工资', value: '¥' + F.fmtNum(d.pieceworkWage, 2), unit: '', color: '#7C3AED', action: '', hint: '' });
  }
  if (vs.personalOutput) {
    stats.push({ label: '本月产量', value: F.fmtNum(d.pieceworkQty), unit: d.pieceworkUnit || '', color: '#0891B2', action: 'piecework', hint: '查看计件 ›' });
  }
  stats.push({ label: '本月加班', value: F.fmtNum(d.overtimeHours, 1), unit: '小时', color: '#D97706', action: '', hint: '' });

  var breakdown = (d.stageBreakdown || []).map(function (s) {
    return {
      label: s.label || '',
      showQty: vs.personalOutput,
      qtyText: vs.personalOutput ? F.fmtNum(s.qty) + ' ' + (s.unit || '') : '',
      showWage: vs.pieceworkWage,
      wageText: vs.pieceworkWage ? '¥' + F.fmtNum(s.wage, 2) : '',
      color: p.primary
    };
  });

  return {
    month: d.month || F.currentMonth(),
    monthLabel: F.monthLabel(d.month),
    latestText: F.mmdd(d.latestProductionDate),
    metrics: metrics,
    stats: stats,
    breakdown: breakdown,
    showMetrics: vs.personalOutput,
    showBreakdown: breakdown.length > 0 && (vs.personalOutput || vs.pieceworkWage),
    empty: metrics.length === 0,
    snapshotText: F.fmtSnapshot(d.serverTime)
  };
}

function prepareAttendance(raw, palette, picked) {
  var d = raw || {};
  var p = palette || T.getPalette('default');
  var days = d.days || [];
  var month = d.month || F.currentMonth();
  var parts = month.split('-');
  var y = Number(parts[0]);
  var m = Number(parts[1]);
  var leading = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  var cells = [];
  var i;

  for (i = 0; i < leading; i++) {
    cells.push({ key: 'blank-' + i, blank: true });
  }

  days.forEach(function (day) {
    var sc = T.STATUS_COLOR[day.status] || T.STATUS_COLOR.absent;
    var has = day.hasRecord === true;
    var future = day.isFuture === true;
    var selected = picked && day.date === picked;
    var numColor = has ? sc.fg : future ? '#D1D5DB' : p.muted;
    var bg = has ? sc.bg : 'transparent';
    var border = selected ? p.primary : has ? sc.bg : 'transparent';
    cells.push({
      key: day.date,
      blank: false,
      date: day.date,
      day: Number(String(day.date).slice(-2)),
      selectable: has,
      selected: !!selected,
      bg: bg,
      border: border,
      numColor: numColor,
      symbol: has ? sc.symbol : future ? '' : '·',
      symbolColor: has ? sc.fg : p.muted,
      hasOvertime: Number(day.overtimeHours || 0) > 0,
      cellStyle: 'background:' + bg + ';border-color:' + border + ';'
    });
  });

  var legend = Object.keys(T.STATUS_COLOR).map(function (k) {
    return {
      key: k,
      symbol: T.STATUS_COLOR[k].symbol,
      label: T.STATUS_COLOR[k].label,
      color: T.STATUS_COLOR[k].fg,
      bg: T.STATUS_COLOR[k].bg
    };
  });
  legend.push({ key: 'overtime', symbol: '●', label: '有加班', color: '#F59E0B', bg: 'transparent' });

  var s = d.summary || {};
  var fullDays = Number(d.fullAttendDays || 0);
  var summaryRows = [
    { label: '出勤', value: F.fmtNum(s.presentDays) + ' 天', color: p.primary },
    { label: fullDays > 0 ? '本月包月应全勤' : '全勤', value: F.fmtNum(fullDays > 0 ? fullDays : s.full) + ' 天', color: '#16A34A' },
    { label: '半天', value: F.fmtNum(s.half) + ' 天', color: '#2563EB' },
    { label: '休息', value: F.fmtNum(s.rest) + ' 天', color: '#9333EA' },
    { label: '请假', value: F.fmtNum(s.leave) + ' 天', color: '#DC2626' },
    { label: '加班', value: F.fmtNum(s.overtimeHours, 1) + ' h', color: '#D97706' }
  ];

  var pickedInfo = null;
  for (i = 0; i < days.length; i++) {
    if (picked && days[i].date === picked) {
      var sc2 = T.STATUS_COLOR[days[i].status] || T.STATUS_COLOR.absent;
      pickedInfo = {
        date: days[i].date,
        statusText: sc2.label + '（' + sc2.symbol + '）',
        statusColor: sc2.fg,
        overtimeText: F.fmtNum(days[i].overtimeHours, 1) + ' 小时'
      };
      break;
    }
  }

  return {
    month: month,
    monthLabel: F.monthLabel(month),
    weekdays: ['一', '二', '三', '四', '五', '六', '日'],
    cells: cells,
    legend: legend,
    summaryRows: summaryRows,
    pickedInfo: pickedInfo,
    snapshotText: F.fmtSnapshot(d.snapshotAt),
    historyOpen: settingsOf(raw).attendanceHistory,
    empty: days.length === 0
  };
}

function preparePiecework(raw, palette) {
  var d = raw || {};
  var p = palette || T.getPalette('default');
  var s = d.summary || {};
  var vs = settingsOf(raw);
  var rows = (d.rows || []).map(function (r) {
    return {
      key: r.date + '-' + r.stageKey,
      dateText: F.mmdd(r.date),
      stage: r.label || '',
      qtyText: vs.personalOutput ? F.fmtNum(r.myQty) + ' ' + (r.unit || '') : '',
      groupText: vs.groupOutput
        ? (Number(r.groupQty || 0) > 0 ? F.fmtNum(r.groupQty) + ' ' + (r.unit || '') : '—')
        : '',
      peopleText: vs.headcount ? String(r.groupPeople || 0) : '',
      wageText: vs.pieceworkWage
        ? (Number(r.myWage || 0) > 0 ? '¥' + F.fmtNum(r.myWage, 2) : '—')
        : ''
    };
  });

  var byStage = (s.byStage || []).map(function (x) {
    return {
      key: x.stageKey,
      label: x.label || '',
      qtyText: F.fmtNum(x.qty) + ' ' + (x.unit || '')
    };
  });

  return {
    month: d.month || F.currentMonth(),
    monthLabel: F.monthLabel(d.month),
    rows: rows,
    byStage: byStage,
    showPersonal: vs.personalOutput,
    showGroup: vs.groupOutput,
    showPeople: vs.headcount,
    showWage: vs.pieceworkWage,
    showStagePills: vs.personalOutput && byStage.length > 1,
    /* 只按当前可见列算最小宽度，避免隐藏列后仍被强制横向滚动 */
    tableMinWidth: Math.round(
      (2.3 +
        (vs.personalOutput ? 1.5 : 0) +
        (vs.groupOutput ? 1.5 : 0) +
        (vs.headcount ? 0.62 : 0) +
        (vs.pieceworkWage ? 1.25 : 0)) * 150
    ),
    totalQtyText: F.fmtNum(s.totalQty),
    totalUnit: s.totalUnit || '',
    totalWageText: '¥' + F.fmtNum(s.totalWage, 2),
    daysText: F.fmtNum(s.days),
    empty: rows.length === 0,
    primaryColor: p.primary
  };
}

module.exports = {
  prepareOverview: prepareOverview,
  prepareAttendance: prepareAttendance,
  preparePiecework: preparePiecework
};
