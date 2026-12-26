var theme = require('../../utils/theme.js');
var store = require('../../utils/store.js');
var req = require('../../utils/request.js');
var C = require('../../utils/config.js');

/**
 * 员工登录（唯一登录入口）
 * ------------------------------------------------------------------
 * 与手机网页端保持一致：
 * 1. 只有「身份证号 + 密码」一种登录方式，不再提供管理岗登录入口；
 * 2. 角色由后端 /auth/login 返回的 user 自动识别（isAdmin / isTeamLeader）；
 * 3. 登录成功后统一进入员工端「概览」页，管理岗/班长只是底部多一个「人员」tab，
 *    不再跳到独立的管理端页面。
 */
Page({
  data: {
    icp: C.ICP_LICENSE,
    themeKey: 'default',
    themeStyle: '',
    idCard: '',
    password: '',
    savePassword: true,
    autoLogin: true,
    loading: false,
    error: ''
  },

  onLoad: function () {
    theme.applyPageTheme(this, store.getThemeKey());

    // 已登录：直接回员工端首页（角色差异体现在底部 tab）
    if (store.getToken()) {
      this.goHome();
      return;
    }

    // 恢复网页端保存的凭据与勾选状态
    var creds = store.getCreds();
    if (creds) {
      this.setData({
        idCard: creds.idCard || '',
        password: creds.savePassword ? (creds.password || '') : '',
        savePassword: creds.savePassword !== false,
        autoLogin: creds.autoLogin === true
      });
      if (creds.autoLogin && creds.idCard && creds.password) {
        this.doLogin(true);
      }
    }
  },

  onShow: function () {
    theme.applyPageTheme(this, store.getThemeKey());
  },

  onIdCardInput: function (e) {
    this.setData({ idCard: e.detail.value.replace(/\s/g, '').toUpperCase(), error: '' });
  },

  onPasswordInput: function (e) {
    this.setData({ password: e.detail.value, error: '' });
  },

  toggleSavePassword: function () {
    var next = !this.data.savePassword;
    this.setData({
      savePassword: next,
      autoLogin: next ? this.data.autoLogin : false
    });
  },

  toggleAutoLogin: function () {
    var next = !this.data.autoLogin;
    this.setData({
      autoLogin: next,
      savePassword: next ? true : this.data.savePassword
    });
  },

  goRegister: function () {
    wx.navigateTo({ url: '/pages/register/index' });
  },

  goProtocol: function () {
    wx.navigateTo({ url: '/pages/protocol/index' });
  },

  goPrivacy: function () {
    wx.navigateTo({ url: '/pages/privacy/index' });
  },

  /** 统一落到员工端首页，管理岗的判断由底部 tab 自行完成 */
  goHome: function () {
    wx.switchTab({ url: '/pages/index/index' });
  },

  submit: function () {
    this.doLogin(false);
  },

  doLogin: function (silent) {
    var self = this;
    var idCard = this.data.idCard.trim();
    var password = this.data.password;

    if (!/^\d{17}[\dXx]$/.test(idCard)) {
      if (!silent) this.setData({ error: '请输入 18 位身份证号码' });
      return;
    }
    if (!password) {
      if (!silent) this.setData({ error: '请输入登录密码' });
      return;
    }

    this.setData({ loading: true, error: '' });
    req.api.login(idCard, password).then(function (res) {
      store.setSession(res.token, store.normalizeUser(res.user));
      if (self.data.savePassword) {
        store.setCreds({
          idCard: idCard,
          password: password,
          savePassword: true,
          autoLogin: self.data.autoLogin
        });
      } else {
        store.clearCreds();
      }
      self.goHome();
    }).catch(function (err) {
      var msg = req.friendlyError(err, '登录失败');
      self.setData({ error: msg });
      if (!silent) wx.showModal({ title: '登录失败', content: msg, showCancel: false });
    }).then(function () {
      self.setData({ loading: false });
    });
  }
});
