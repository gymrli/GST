var WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function pad2(n) {
  return String(n).padStart(2, '0');
}

function currentMonth(d) {
  var date = d || new Date();
  return date.getFullYear() + '-' + pad2(date.getMonth() + 1);
}

function shiftMonth(month, delta) {
  var parts = String(month || currentMonth()).split('-');
  var y = Number(parts[0]);
  var m = Number(parts[1]);
  var d = new Date(y, m - 1 + delta, 1);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1);
}

function monthLabel(month) {
  var p = String(month || '').split('-');
  return p.length === 2 ? p[0] + ' 年 ' + p[1] + ' 月' : month || '';
}

function todayCN(d) {
  var date = d || new Date();
  return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate()) + ' ' + WEEK[date.getDay()];
}

function clockCN(d) {
  var date = d || new Date();
  return pad2(date.getHours()) + ':' + pad2(date.getMinutes());
}

/** 'YYYY-MM-DD' → 'MM-DD' */
function mmdd(date) {
  return date ? String(date).slice(5) : '—';
}

function fmtNum(v, digits) {
  var d = digits || 0;
  var n = Number(v || 0);
  if (!isFinite(n)) n = 0;
  var s = n.toFixed(d);
  var arr = s.split('.');
  arr[0] = arr[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return arr.join('.');
}

function fitNumSize(text, base, maxChars) {
  var len = String(text == null ? '' : text).length;
  var mc = maxChars || 8;
  if (len <= mc) return base;
  return Math.round(base * Math.max(0.55, mc / len));
}

function fmtDelta(v) {
  if (v === null || v === undefined || !isFinite(v)) return null;
  var pct = Number(v) * 100;
  return (pct > 0 ? '+' : '') + pct.toFixed(1) + '%';
}

/** UTC ISO → 北京时间 MM-DD HH:mm */
function fmtSnapshot(iso) {
  if (!iso) return '';
  var d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  var cn = new Date(d.getTime() + 8 * 3600 * 1000);
  return pad2(cn.getUTCMonth() + 1) + '-' + pad2(cn.getUTCDate()) + ' ' + pad2(cn.getUTCHours()) + ':' + pad2(cn.getUTCMinutes());
}

function formatTimeCN(s) {
  if (!s) return '';
  var d = new Date(s);
  if (isNaN(d.getTime())) return s;
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

function formatDateCN(d) {
  var date = d || new Date();
  return date.getFullYear() + ' 年 ' + (date.getMonth() + 1) + ' 月 ' + date.getDate() + ' 日';
}

/** UTC ISO → 北京时间「YYYY 年 M 月 D 日」，用于显示注册/同意日期 */
function formatDateCNFromISO(iso) {
  if (!iso) return '';
  var d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  var cn = new Date(d.getTime() + 8 * 3600 * 1000);
  return cn.getUTCFullYear() + ' 年 ' + (cn.getUTCMonth() + 1) + ' 月 ' + cn.getUTCDate() + ' 日';
}

module.exports = {
  pad2: pad2,
  currentMonth: currentMonth,
  shiftMonth: shiftMonth,
  monthLabel: monthLabel,
  todayCN: todayCN,
  clockCN: clockCN,
  mmdd: mmdd,
  fmtNum: fmtNum,
  fitNumSize: fitNumSize,
  fmtDelta: fmtDelta,
  fmtSnapshot: fmtSnapshot,
  formatTimeCN: formatTimeCN,
  formatDateCN: formatDateCN,
  formatDateCNFromISO: formatDateCNFromISO
};
