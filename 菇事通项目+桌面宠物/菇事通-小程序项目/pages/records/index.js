/**
 * 绩效扣除 / 额外加班明细（2026-12-18 新增）
 * ------------------------------------------------------------------
 * 两种进入方式共用本页：
 *   ① 员工本人：/pages/records/index（无 empId）→ /deductions、/overtime
 *   ② 管理岗/班长查指定员工：/pages/records/index?empId=xxx →
 *      /admin/employees/:empId/deductions、/admin/employees/:empId/overtime
 *
 * 权限口径（服务端为准，前端只做展示降级）：
 *   - 绩效扣除：仅管理岗（文员/经理/主管/厂长）可查他人；班长会被 403 → 本页隐藏该卡片；
 *   - 额外加班：班长可查本部门在职人员；管理岗可查全部（含离职）。
 * 月份可自由切换（需求：选定月或当月），不受「计件历史月份封锁」限制。
 */
var theme = require('../../utils/theme.js');
var store = require('../../utils/store.js');
var auth = require('../../utils/auth.js');
var req = require('../../utils/request.js');
var F = require('../../utils/format.js');

function pick(v) {
  var s = String(v == null ? '' : v).trim();
  return s;
}

/** 绩效明细行 → 展示行 */
function buildDedRows(entries) {
  var list = entries || [];
  var rows = [];
  for (var i = 0; i < list.length; i++) {
    var e = list[i] || {};
    var amount = Number(e.amount || 0);
    rows.push({
      key: (e.date || '') + '-' + i,
      dateText: F.mmdd(e.date),
      reason: pick(e.reason) || '未填写事由',
      amountText: '¥' + F.fmtNum(amount, 2)
    });
  }
  return rows;
}

/** 'YYYY-MM-DD' → '星期X' */
function weekdayText(date) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
  if (!m) return '';
  var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return '星期' + '日一二三四五六'.charAt(d.getDay());
}

/** 加班明细行 → 展示行 */
function buildOtRows(days) {
  var list = days || [];
  var rows = [];
  for (var i = 0; i < list.length; i++) {
    var d = list[i] || {};
    var date = String(d.date || '');
    rows.push({
      key: date + '-' + i,
      dateFull: date,
      subText: pick(d.note) || weekdayText(date),
      hoursText: F.fmtNum(d.hours, 1) + ' 小时'
    });
  }
  return rows;
}

/** 加班数据来源说明（2026-12-18 口径：计件走非计件计时录入，包月走智能考勤） */
function sourceTextOf(res) {
  var r = res || {};
  if (r.source === 'nonPieceTimed') return '计件人员 · 非计件计时录入';
  if (r.mode === 'monthly') return '包月人员 · 智能考勤';
  if (r.mode === 'mixed') return '混合核算 · 暂按智能考勤';
  return '未设置核算方式 · 按智能考勤';
}

Page({
  data: {
    themeKey: 'default',
    themeStyle: '',
    /** self = 本人；admin = 管理岗/班长查指定员工 */
    mode: 'self',
    empId: '',
    target: {},
    userInitial: '员',
    headSub: '',
    /** 是否展示「绩效扣除」卡片（班长查他人时不展示） */
    showDeduction: true,
    month: '',
    monthLabel: '',
    loading: false,
    err: '',
    ded: { totalText: '¥0.00', rows: [], empty: true, snapshotText: '' },
    ot: { totalText: '0 小时', daysText: '0 天', sourceText: '', rows: [], empty: true, snapshotText: '' }
  },

  onLoad: function (query) {
    if (!auth.requireLogin()) return;
    var empId = pick(query && query.empId);
    var isAdminMode = !!empId;
    if (isAdminMode && !auth.requireAdmin()) return;

    var target = {
      name: pick(query && query.name),
      department: pick(query && query.department),
      position: pick(query && query.position)
    };
    var month = F.currentMonth();

    this.setData({
      mode: isAdminMode ? 'admin' : 'self',
      empId: empId,
      target: target,
      userInitial: target.name ? target.name.charAt(0) : '员',
      headSub: isAdminMode
        ? [target.department || '部门未填写', target.position, empId].filter(Boolean).join('　·　')
        : '',
      // 班长（isTeamLeader 且非管理岗）查他人时后端对绩效扣除返回 403，这里直接不显示该卡片
      showDeduction: isAdminMode ? store.isAdmin() : true,
      month: month,
      monthLabel: F.monthLabel(month)
    });

    if (isAdminMode && target.name) {
      wx.setNavigationBarTitle({ title: target.name + ' · 绩效与加班' });
    }
  },

  onShow: function () {
    if (!auth.requireLogin()) return;
    theme.applyPageTheme(this, store.getThemeKey());
    this.load();
  },

  onPullDownRefresh: function () {
    var self = this;
    this.load().then(function () {
      wx.stopPullDownRefresh();
    });
  },

  load: function () {
    var self = this;
    var token = store.getToken();
    var month = this.data.month;
    var mode = this.data.mode;
    var empId = this.data.empId;
    if (!token) return Promise.resolve();

    var seq = (this._seq || 0) + 1;
    this._seq = seq;
    this.setData({ loading: true, err: '' });

    var tasks = [];
    if (this.data.showDeduction) {
      tasks.push(
        (mode === 'admin'
          ? req.adminApi.deductions(token, empId, month)
          : req.api.deductions(token, month)
        ).then(function (res) {
          if (seq !== self._seq) return;
          var rows = buildDedRows(res && res.entries);
          self.setData({
            ded: {
              totalText: '¥' + F.fmtNum(res && res.total, 2),
              rows: rows,
              empty: rows.length === 0,
              snapshotText: F.fmtSnapshot(res && res.snapshotAt)
            }
          });
        })
      );
    }

    tasks.push(
      (mode === 'admin'
        ? req.adminApi.overtime(token, empId, month)
        : req.api.overtime(token, month)
      ).then(function (res) {
        if (seq !== self._seq) return;
        var rows = buildOtRows(res && res.days);
        self.setData({
          ot: {
            totalText: F.fmtNum(res && res.totalHours, 1) + ' 小时',
            daysText: F.fmtNum(rows.length) + ' 天',
            sourceText: sourceTextOf(res),
            rows: rows,
            empty: rows.length === 0,
            snapshotText: F.fmtSnapshot(res && res.snapshotAt)
          }
        });
      })
    );

    return Promise.all(tasks).then(function () {
      if (seq !== self._seq) return;
      self.setData({ loading: false, err: '' });
    }).catch(function (err) {
      if (seq !== self._seq) return;
      if (req.isSessionDead(err)) return;
      self.setData({
        loading: false,
        err: req.friendlyError(err, '加载失败，请稍后重试')
      });
    });
  },

  retry: function () {
    this.load();
  },

  onMonthPrev: function () {
    if (this.data.loading) return;
    var month = F.shiftMonth(this.data.month, -1);
    this.setData({ month: month, monthLabel: F.monthLabel(month) });
    this.load();
  },

  onMonthNext: function () {
    if (this.data.loading) return;
    var month = F.shiftMonth(this.data.month, 1);
    this.setData({ month: month, monthLabel: F.monthLabel(month) });
    this.load();
  },

  goBack: function () {
    if (getCurrentPages().length > 1) {
      wx.navigateBack();
    } else {
      wx.switchTab({ url: '/pages/mine/index' });
    }
  }
});
