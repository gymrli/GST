var theme = require('../../utils/theme.js');
var store = require('../../utils/store.js');
var auth = require('../../utils/auth.js');
var req = require('../../utils/request.js');
var F = require('../../utils/format.js');
var V = require('../../utils/view.js');
var tabbar = require('../../utils/tabbar.js');
var C = require('../../utils/config.js');

Page({
  data: {
    themeKey: 'default',
    themeStyle: '',
    user: {},
    userInitial: '员',
    whoSub: '',
    clock: '',
    today: '',
    /* 企业公告顶部条幅（桌面端「通知管理」发布后同步显示） */
    notices: [],
    noticeCurrent: null,
    noticeCount: 0,
    noticeIndex: 0,
    noticeExpanded: false,
    view: { metrics: [], stats: [], breakdown: [], empty: true }
  },

  onLoad: function () {
    if (!auth.requireLogin()) return;
    this.syncUser();
  },

  onShow: function () {
    if (!auth.requireLogin()) return;
    tabbar.sync(this, 'index');
    var p = theme.applyPageTheme(this, store.getThemeKey());
    this.setData({
      clock: F.clockCN(),
      today: F.todayCN()
    });
    this.syncUser();
    this.load(p);
    this.loadNotices();
  },

  syncUser: function () {
    var user = store.getUser() || {};
    var sub = user.department || '';
    if (user.position) sub = sub ? sub + ' · ' + user.position : user.position;
    this.setData({
      user: user,
      userInitial: user.name ? user.name.charAt(0) : '员',
      whoSub: sub || '鹿茸菇生产部'
    });
  },

  /** 头部「刷新」：与网页端首页的刷新胶囊一致，静默重拉概览 */
  onRefreshTap: function () {
    var p = theme.getPalette(this.data.themeKey);
    this.load(p);
  },

  onPullDownRefresh: function () {
    var self = this;
    var p = theme.getPalette(this.data.themeKey);
    this.load(p).then(function () { wx.stopPullDownRefresh(); });
  },

  load: function (palette) {
    var self = this;
    var token = store.getToken();
    return req.api.overview(token, F.currentMonth()).then(function (res) {
      self.setData({ view: V.prepareOverview(res, palette) });
    }).catch(function (err) {
      if (req.isSessionDead(err)) return;
      wx.showToast({ title: req.friendlyError(err, '加载失败'), icon: 'none' });
    });
  },

  /** 拉取已发布公告（公开接口，失败静默，不影响首页） */
  loadNotices: function () {
    var self = this;
    wx.request({
      url: C.DESKTOP_API_BASE + '/notices/active',
      method: 'GET',
      timeout: 8000,
      success: function (res) {
        if (res.statusCode < 200 || res.statusCode >= 300) return;
        var list = (res.data && res.data.list) || [];
        var arr = [];
        for (var i = 0; i < list.length; i++) {
          var n = list[i] || {};
          if (!n.title && !n.content) continue;
          arr.push({
            id: String(n.id || ''),
            title: String(n.title || ''),
            content: String(n.content || '')
          });
        }
        self.setData({ notices: arr, noticeIndex: 0, noticeExpanded: false }, function () {
          self.syncNoticeCurrent();
        });
      }
    });
  },

  syncNoticeCurrent: function () {
    var arr = this.data.notices || [];
    if (!arr.length) {
      this.setData({ noticeCurrent: null, noticeCount: 0 });
      return;
    }
    var i = Math.min(this.data.noticeIndex, arr.length - 1);
    this.setData({ noticeCurrent: arr[i], noticeIndex: i, noticeCount: arr.length });
  },

  onNoticeToggle: function () {
    this.setData({ noticeExpanded: !this.data.noticeExpanded });
  },

  onNoticeNext: function () {
    var total = (this.data.notices || []).length;
    if (total <= 1) return;
    this.setData({ noticeIndex: (this.data.noticeIndex + 1) % total, noticeExpanded: false }, this.syncNoticeCurrent);
  },

  onNoticeClose: function () {
    var arr = (this.data.notices || []).slice();
    if (!arr.length) return;
    arr.splice(this.data.noticeIndex, 1);
    this.setData({ notices: arr, noticeIndex: 0, noticeExpanded: false }, this.syncNoticeCurrent);
  },

  onMetricTap: function () {
    wx.switchTab({ url: '/pages/piecework/index' });
  },

  onStatTap: function (e) {
    var action = e.currentTarget.dataset.action;
    if (action === 'attendance') wx.switchTab({ url: '/pages/attendance/index' });
    if (action === 'piecework') wx.switchTab({ url: '/pages/piecework/index' });
  }
});
