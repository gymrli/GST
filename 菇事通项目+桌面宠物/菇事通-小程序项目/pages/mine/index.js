var theme = require('../../utils/theme.js');
var store = require('../../utils/store.js');
var auth = require('../../utils/auth.js');
var req = require('../../utils/request.js');
var tabbar = require('../../utils/tabbar.js');

// 设置与反馈按类别分组，退出登录单独放到底部
var SETTING_GROUPS = [
  {
    title: '通用设置',
    items: [
      { key: 'payslip', label: '工资条' },
      { key: 'records', label: '绩效与加班明细' },
      { key: 'viewSettings', label: '查阅权限设置', adminOnly: true },
      { key: 'theme', label: '主题设置' }
    ]
  },
  {
    title: '意见反馈',
    items: [
      { key: 'opinion', label: '投诉建议' },
      { key: 'myOpinions', label: '我的投诉建议' }
    ]
  },
  {
    title: '账号与安全',
    items: [
      { key: 'password', label: '修改账号密码' }
    ]
  },
  {
    title: '关于',
    items: [
      { key: 'protocol', label: '用户协议' },
      { key: 'about', label: '关于菇事通' }
    ]
  }
];

Page({
  data: {
    themeKey: 'default',
    themeStyle: '',
    user: {},
    userInitial: '员',
    me: {},
    groups: SETTING_GROUPS,
    /** 2026-12-11：退出登录仅对管理岗开放，普通员工不显示该入口 */
    canLogout: false
  },

  onLoad: function () {
    if (!auth.requireLogin()) return;
  },

  onShow: function () {
    if (!auth.requireLogin()) return;
    tabbar.sync(this, 'mine');
    theme.applyPageTheme(this, store.getThemeKey());
    var user = store.getUser() || {};
    var isAdmin = store.isAdmin();
    // 改密仅对「手机端注册过」的账号开放（含管理岗）；
    // 用电脑端后台密码登录的管理岗由后端标记 canChangePassword=false，入口隐藏。
    // 查阅权限设置仅管理岗可见（班长不开放）。
    var groups = SETTING_GROUPS.map(function (g) {
      var items = g.items.filter(function (m) {
        if (m.adminOnly) return isAdmin;
        if (m.key === 'password') return user.canChangePassword !== false;
        return true;
      });
      return { title: g.title, items: items };
    }).filter(function (g) {
      return g.items.length > 0;
    });
    this.setData({
      user: user,
      userInitial: user.name ? user.name.charAt(0) : '员',
      groups: groups,
      canLogout: isAdmin
    });
    this.loadMe();
  },

  loadMe: function () {
    var self = this;
    req.api.me(store.getToken()).then(function (me) {
      self.setData({ me: me || {} });
    }).catch(function (err) {
      if (req.isSessionDead(err)) return;
      wx.showToast({ title: req.friendlyError(err, '加载失败'), icon: 'none' });
    });
  },

  onMenuTap: function (e) {
    var key = e.currentTarget.dataset.key;
    var routes = {
      payslip: '/pages/payslip/index',
      records: '/pages/records/index',
      viewSettings: '/pages/view-settings/index',
      theme: '/pages/theme/index',
      opinion: '/pages/opinion/index',
      myOpinions: '/pages/my-opinions/index',
      password: '/pages/change-password/index',
      protocol: '/pages/protocol/index',
      about: '/pages/about/index'
    };
    if (key === 'logout') {
      // 双保险：即使误传到普通账号，也不允许退出（2026-12-11 需求）
      if (!store.isAdmin()) {
        wx.showToast({ title: '当前账号无退出权限', icon: 'none' });
        return;
      }
      var self = this;
      wx.showModal({
        title: '退出登录',
        content: '确定退出当前账号吗？',
        success: function (res) {
          if (res.confirm) {
            store.clearSession();
            store.clearCreds();
            wx.reLaunch({ url: '/pages/login/index' });
          }
        }
      });
      return;
    }
    wx.navigateTo({ url: routes[key] });
  }
});
