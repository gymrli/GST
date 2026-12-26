var theme = require('../../utils/theme.js');
var store = require('../../utils/store.js');
var req = require('../../utils/request.js');
var F = require('../../utils/format.js');
var C = require('../../utils/constants.js');

Page({
  data: {
    themeKey: 'default',
    themeStyle: '',
    departments: C.DEPARTMENTS,
    dept: '',
    deptLabel: '',
    idCard: '',
    password: '',
    confirm: '',
    agree: false,
    lookup: 'idle',
    person: null,
    lookupMsg: '',
    idOk: false,
    effectiveDate: '',
    error: '',
    loading: false
  },

  onLoad: function () {
    this.setData({ effectiveDate: F.formatDateCN() });
    theme.applyPageTheme(this, store.getThemeKey());
  },

  onShow: function () {
    theme.applyPageTheme(this, store.getThemeKey());
  },

  onDeptTap: function (e) {
    var key = e.currentTarget.dataset.key;
    var label = '';
    C.DEPARTMENTS.forEach(function (d) { if (d.key === key) label = d.label; });
    this.setData({ dept: key, deptLabel: label, error: '' });
    this.scheduleLookup();
  },

  onIdCardInput: function (e) {
    var value = e.detail.value.replace(/\s/g, '').toUpperCase();
    this.setData({ idCard: value, idOk: /^\d{17}[\dX]$/.test(value), error: '' });
    this.scheduleLookup();
  },

  onPasswordInput: function (e) {
    this.setData({ password: e.detail.value, error: '' });
  },

  onConfirmInput: function (e) {
    this.setData({ confirm: e.detail.value, error: '' });
  },

  toggleAgree: function () {
    this.setData({ agree: !this.data.agree });
  },

  goProtocol: function () {
    wx.navigateTo({ url: '/pages/protocol/index?date=' + encodeURIComponent(this.data.effectiveDate) });
  },

  scheduleLookup: function () {
    var self = this;
    if (this._lookupTimer) clearTimeout(this._lookupTimer);
    if (!this.data.dept || !this.data.idOk) {
      this.setData({ lookup: 'idle', person: null, lookupMsg: '' });
      return;
    }
    this.setData({ lookup: 'loading', person: null, lookupMsg: '' });
    var seq = (this._lookupSeq || 0) + 1;
    this._lookupSeq = seq;
    this._lookupTimer = setTimeout(function () {
      req.api.checkIdCard(self.data.dept, self.data.idCard).then(function (res) {
        if (seq !== self._lookupSeq) return;
        if (res && res.found) {
          self.setData({
            lookup: 'found',
            person: { name: res.name, phone: res.phone, position: res.position },
            lookupMsg: res.registered ? '该身份证已注册，可直接登录' : ''
          });
        } else {
          self.setData({ lookup: 'miss', lookupMsg: (res && res.message) || '无此员工' });
        }
      }).catch(function (err) {
        if (seq !== self._lookupSeq) return;
        self.setData({ lookup: 'miss', lookupMsg: req.friendlyError(err, '查询失败') });
      });
    }, 400);
  },

  submit: function () {
    var self = this;
    if (!this.data.dept) return wx.showModal({ title: '提示', content: '请先选择部门', showCancel: false });
    if (!this.data.idOk) return wx.showModal({ title: '提示', content: '请输入正确的 18 位身份证号码', showCancel: false });
    if (this.data.lookup !== 'found') return wx.showModal({ title: '提示', content: '未在所选部门找到你的员工档案', showCancel: false });
    if (this.data.password.length < 6) return wx.showModal({ title: '提示', content: '密码至少 6 位', showCancel: false });
    if (this.data.password !== this.data.confirm) return wx.showModal({ title: '提示', content: '两次输入的密码不一致', showCancel: false });
    if (!this.data.agree) return wx.showModal({ title: '提示', content: '请先阅读并勾选用户协议', showCancel: false });

    this.setData({ loading: true, error: '' });
    req.api.register({
      department: this.data.dept,
      idCard: this.data.idCard,
      password: this.data.password,
      confirmPassword: this.data.confirm
    }).then(function (res) {
      store.setSession(res.token, store.normalizeUser(res.user));
      wx.switchTab({ url: '/pages/index/index' });
    }).catch(function (err) {
      var msg = req.friendlyError(err, '注册失败');
      self.setData({ error: msg });
      wx.showModal({ title: '注册失败', content: msg, showCancel: false });
    }).then(function () {
      self.setData({ loading: false });
    });
  }
});
