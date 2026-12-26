var theme = require('../../utils/theme.js');
var store = require('../../utils/store.js');
var auth = require('../../utils/auth.js');
var req = require('../../utils/request.js');
var tabbar = require('../../utils/tabbar.js');

Page({
  data: {
    themeKey: 'default',
    themeStyle: '',
    query: '',
    keyword: '',
    /** 名单口径：active 在职 / resigned 离职（2026-12-15 新增，仅管理岗可切换；班长固定在职） */
    status: 'active',
    /** 是否显示「在职人员 / 离职人员」切换（仅管理岗：文员/经理/主管/厂长） */
    showTabs: false,
    /** 随在职/离职切换的文案（避免在 WXML 里拼复杂表达式） */
    loadingText: '正在读取在职人员名单…',
    emptyText: '在职名单为空',
    noMatchText: '没有匹配的在职人员，换个姓名片段再试试',
    searchPlaceholder: '搜索姓名',
    list: [],
    total: null,
    loading: true,
    err: '',
    headSub: '',
    matchTip: ''
  },

  onLoad: function () {
    if (!auth.requireAdmin()) return;
    var showTabs = store.isAdmin();
    this.setData({ showTabs: showTabs, headSub: this.buildHead(null) });
    this.syncStatusTexts();
    this.load('');
  },

  /** 按当前 status 同步加载/空态/搜索框文案 */
  syncStatusTexts: function () {
    var resigned = this.data.status === 'resigned';
    this.setData({
      loadingText: resigned ? '正在读取离职人员名单…' : '正在读取在职人员名单…',
      emptyText: resigned ? '离职名单为空' : '在职名单为空',
      noMatchText: resigned ? '没有匹配的离职人员，换个姓名片段再试试' : '没有匹配的在职人员，换个姓名片段再试试',
      searchPlaceholder: resigned ? '搜索离职人员姓名' : '搜索姓名'
    });
  },

  onShow: function () {
    if (!auth.requireAdmin()) return;
    tabbar.sync(this, 'people');
    theme.applyPageTheme(this, store.getThemeKey());
    this.setData({ headSub: this.buildHead(this.data.total) });
  },

  onUnload: function () {
    if (this._timer) clearTimeout(this._timer);
  },

  statusLabel: function () {
    return this.data.status === 'resigned' ? '离职' : '在职';
  },

  /** 副标题：与网页端一致 —— 「姓名 · 角色　在职/离职 N 人」 */
  buildHead: function (total) {
    var user = store.getUser() || {};
    var roleText = store.isTeamLeader() && !store.isAdmin() ? '班长' : '管理岗';
    var who = user.name ? user.name + ' · ' + roleText : roleText;
    var label = this.statusLabel();
    return total === null || total === undefined ? who : who + '　' + label + ' ' + total + ' 人';
  },

  buildMatch: function (keyword, matched, total) {
    if (!keyword) return '';
    var text = '匹配 ' + matched + ' 人';
    if (total !== null && total !== undefined) text += '　/　' + this.statusLabel() + ' ' + total + ' 人';
    return text;
  },

  /** 切换 在职 / 离职 名单 */
  switchStatus: function (e) {
    var next = e.currentTarget.dataset.status;
    if (!next || next === this.data.status) return;
    if (next === 'resigned' && !store.isAdmin()) return;
    if (this._timer) clearTimeout(this._timer);
    this.setData({
      status: next,
      list: [],
      total: null,
      matchTip: '',
      loading: true,
      err: '',
      headSub: this.buildHead(null)
    });
    this.syncStatusTexts();
    this.load(this.data.keyword);
  },

  onQueryInput: function (e) {
    var self = this;
    var value = e.detail.value;
    var keyword = String(value || '').trim();
    this.setData({ query: value, keyword: keyword });
    if (this._timer) clearTimeout(this._timer);
    // 输入停顿 300ms 再请求；清空时立即回全量
    this._timer = setTimeout(function () {
      self.load(keyword);
    }, keyword ? 300 : 0);
  },

  clearQuery: function () {
    if (this._timer) clearTimeout(this._timer);
    this.setData({ query: '', keyword: '', matchTip: '' });
    this.load('');
  },

  retry: function () {
    this.load(this.data.keyword);
  },

  load: function (keyword) {
    var self = this;
    var status = this.data.status;
    var seq = (this._seq || 0) + 1;
    this._seq = seq;
    this.setData({ loading: true, err: '' });

    req.adminApi.employees(store.getToken(), keyword, status).then(function (list) {
      if (seq !== self._seq) return;
      var rows = list || [];
      // 只有全量结果才更新人数，搜索时保留原值
      var total = keyword ? self.data.total : rows.length;
      self.setData({
        list: rows,
        total: total,
        loading: false,
        err: '',
        headSub: self.buildHead(total),
        matchTip: self.buildMatch(keyword, rows.length, total)
      });
    }).catch(function (err) {
      if (seq !== self._seq) return;
      if (req.isSessionDead(err)) return;
      self.setData({
        loading: false,
        list: [],
        matchTip: '',
        err: req.friendlyError(err, '人员列表加载失败')
      });
    });
  },

  goDetail: function (e) {
    var item = e.currentTarget.dataset.item || {};
    if (!item.employeeId) return;
    wx.navigateTo({
      url: '/pages/admin-detail/index?empId=' + encodeURIComponent(item.employeeId) +
        '&name=' + encodeURIComponent(item.name || '') +
        '&position=' + encodeURIComponent(item.position || '') +
        '&department=' + encodeURIComponent(item.department || '') +
        '&resigned=' + (item.resigned ? '1' : '') +
        '&resignationDate=' + encodeURIComponent(item.resignationDate || '')
    });
  },

  callPhone: function (e) {
    var phone = e.currentTarget.dataset.phone;
    if (!phone) return;
    wx.makePhoneCall({
      phoneNumber: String(phone),
      fail: function () {}
    });
  }
});
