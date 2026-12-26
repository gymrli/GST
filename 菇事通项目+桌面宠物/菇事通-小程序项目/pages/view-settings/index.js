var theme = require('../../utils/theme.js');
var store = require('../../utils/store.js');
var auth = require('../../utils/auth.js');
var req = require('../../utils/request.js');

var ROWS = [
  { key: 'personalOutput', label: '个人产量', desc: '概览产量卡、计件「个人产量」列与本月产量' },
  { key: 'groupOutput', label: '小组产量', desc: '计件明细「小组产量」列' },
  { key: 'headcount', label: '人数', desc: '计件明细「人数」列' },
  { key: 'pieceworkWage', label: '计件工资', desc: '概览参考工资、计件工资列与汇总' },
  { key: 'attendanceHistory', label: '历史出勤记录', desc: '允许回看当月以前的考勤；关闭后只能看当月' }
];

function buildRows(settings) {
  var s = settings || {};
  return ROWS.map(function (row) {
    return {
      key: row.key,
      label: row.label,
      desc: row.desc,
      checked: s[row.key] !== false
    };
  });
}

Page({
  data: {
    themeKey: 'default',
    themeStyle: '',
    primaryColor: '#006BD6',
    rows: buildRows(null),
    loading: true,
    saving: false,
    error: ''
  },

  onLoad: function () {
    if (!auth.requireLogin()) return;
    // 仅管理岗可设置；班长只能查考勤，不开放此入口
    if (!store.isAdmin()) {
      wx.showToast({ title: '仅管理岗可设置查阅权限', icon: 'none' });
      setTimeout(function () {
        wx.navigateBack({ fail: function () { wx.switchTab({ url: '/pages/mine/index' }); } });
      }, 600);
      return;
    }
    this.load();
  },

  onShow: function () {
    var p = theme.applyPageTheme(this, store.getThemeKey());
    if (p && p.primary) this.setData({ primaryColor: p.primary });
  },

  load: function () {
    var self = this;
    this.setData({ loading: true, error: '' });
    req.adminApi.viewSettings(store.getToken()).then(function (settings) {
      self.setData({ loading: false, rows: buildRows(settings) });
    }).catch(function (err) {
      if (req.isSessionDead(err)) return;
      self.setData({ loading: false, error: req.friendlyError(err, '读取设置失败') });
    });
  },

  onSwitch: function (e) {
    var self = this;
    if (this.data.saving) return;
    var key = e.currentTarget.dataset.key;
    var value = e.detail.value === true;
    var prev = this.data.rows;
    var next = prev.map(function (r) {
      return r.key === key ? { key: r.key, label: r.label, desc: r.desc, checked: value } : r;
    });

    this.setData({ rows: next, saving: true });
    var patch = {};
    patch[key] = value;
    req.adminApi.updateViewSettings(store.getToken(), patch).then(function (settings) {
      self.setData({ rows: buildRows(settings) });
    }).catch(function (err) {
      // 回滚开关位置
      self.setData({ rows: prev });
      if (req.isSessionDead(err)) return;
      wx.showToast({ title: req.friendlyError(err, '保存失败'), icon: 'none' });
    }).then(function () {
      self.setData({ saving: false });
    });
  }
});
