var theme = require('../../utils/theme.js');
var store = require('../../utils/store.js');
var auth = require('../../utils/auth.js');
var req = require('../../utils/request.js');
var F = require('../../utils/format.js');
var V = require('../../utils/view.js');
var tabbar = require('../../utils/tabbar.js');

Page({
  data: {
    themeKey: 'default',
    themeStyle: '',
    month: '',
    picked: null,
    view: { monthLabel: '', cells: [], legend: [], summaryRows: [], empty: true, historyOpen: true }
  },

  onLoad: function () {
    if (!auth.requireLogin()) return;
    this.setData({ month: F.currentMonth() });
  },

  onShow: function () {
    if (!auth.requireLogin()) return;
    tabbar.sync(this, 'attendance');
    theme.applyPageTheme(this, store.getThemeKey());
    this.load();
  },

  onPullDownRefresh: function () {
    var self = this;
    this.load().then(function () { wx.stopPullDownRefresh(); });
  },

  load: function () {
    var self = this;
    var seq = (this._seq || 0) + 1;
    this._seq = seq;
    var token = store.getToken();
    return req.api.attendance(token, this.data.month).then(function (res) {
      if (seq !== self._seq) return;
      self._raw = res;
      var p = theme.getPalette(self.data.themeKey);
      self.setData({ view: V.prepareAttendance(res, p, self.data.picked) });
    }).catch(function (err) {
      if (seq !== self._seq) return;
      if (req.isSessionDead(err)) return;
      /* 管理员关闭「历史出勤记录」后，后端拒绝历史月份 → 自动退回当月 */
      if (err.code === 'ATTENDANCE_HISTORY_LOCKED') {
        var cur = F.currentMonth();
        if (self.data.month !== cur) {
          self.setData({ month: cur, picked: null });
          self.load();
        } else {
          wx.showToast({ title: req.friendlyError(err, '仅可查看当月'), icon: 'none' });
        }
        return;
      }
      wx.showToast({ title: req.friendlyError(err, '加载失败'), icon: 'none' });
    });
  },

  onMonthPrev: function () {
    this.setData({ month: F.shiftMonth(this.data.month, -1), picked: null });
    this.load();
  },

  onMonthNext: function () {
    this.setData({ month: F.shiftMonth(this.data.month, 1), picked: null });
    this.load();
  },

  onDayTap: function (e) {
    var ds = e.currentTarget.dataset;
    if (ds.selectable !== true && ds.selectable !== 'true') return;
    this.setData({ picked: ds.date });
    if (this._raw) {
      var p = theme.getPalette(this.data.themeKey);
      this.setData({ view: V.prepareAttendance(this._raw, p, ds.date) });
    }
  }
});
