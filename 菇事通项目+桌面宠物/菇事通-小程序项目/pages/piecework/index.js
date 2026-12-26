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
    locked: false,
    view: { monthLabel: '', rows: [], byStage: [], summary: {}, empty: true }
  },

  onLoad: function () {
    if (!auth.requireLogin()) return;
    this.setData({ month: F.currentMonth() });
  },

  onShow: function () {
    if (!auth.requireLogin()) return;
    tabbar.sync(this, 'piecework');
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
    return req.api.piecework(token, this.data.month).then(function (res) {
      if (seq !== self._seq) return;
      var p = theme.getPalette(self.data.themeKey);
      self.setData({ locked: false, view: V.preparePiecework(res, p) });
    }).catch(function (err) {
      if (seq !== self._seq) return;
      if (req.isSessionDead(err)) return;
      if (err.code === 'PIECEWORK_HISTORY_LOCKED') {
        self.setData({ locked: true });
        return;
      }
      wx.showToast({ title: req.friendlyError(err, '加载失败'), icon: 'none' });
    });
  },

  onMonthPrev: function () {
    this.setData({ month: F.shiftMonth(this.data.month, -1) });
    this.load();
  },

  onMonthNext: function () {
    this.setData({ month: F.shiftMonth(this.data.month, 1) });
    this.load();
  },

  backToCurrent: function () {
    this.setData({ month: F.currentMonth(), locked: false });
    this.load();
  }
});
