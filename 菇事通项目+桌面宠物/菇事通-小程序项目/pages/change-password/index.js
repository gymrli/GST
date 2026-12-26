var theme = require('../../utils/theme.js');
var store = require('../../utils/store.js');
var auth = require('../../utils/auth.js');
var req = require('../../utils/request.js');

/** 大陆手机号：1 开头 + 3-9 第二位 + 共 11 位 */
var PHONE_RE = /^1[3-9]\d{9}$/;

Page({
  data: {
    themeKey: 'default',
    themeStyle: '',
    /** 当前手机号（脱敏，仅展示） */
    phoneMasked: '',
    /** 新手机号；留空表示不修改 */
    phone: '',
    oldPassword: '',
    newPassword: '',
    confirmPassword: '',
    error: '',
    loading: false
  },

  onLoad: function () {
    if (!auth.requireLogin()) return;
    this.loadProfile();
  },

  onShow: function () {
    theme.applyPageTheme(this, store.getThemeKey());
  },

  /** 拉当前手机号（脱敏）用于展示；失败不打断页面 */
  loadProfile: function () {
    var self = this;
    var user = store.getUser() || {};
    if (user.phoneMasked) this.setData({ phoneMasked: user.phoneMasked });
    req.api.me(store.getToken()).then(function (me) {
      if (!me) return;
      var masked = me.phoneMasked || '';
      self.setData({ phoneMasked: masked });
      store.patchUser({ phoneMasked: masked });
    }).catch(function () { /* 静默：手机号只是辅助信息 */ });
  },

  onPhoneInput: function (e) { this.setData({ phone: e.detail.value, error: '' }); },
  onOldInput: function (e) { this.setData({ oldPassword: e.detail.value, error: '' }); },
  onNewInput: function (e) { this.setData({ newPassword: e.detail.value, error: '' }); },
  onConfirmInput: function (e) { this.setData({ confirmPassword: e.detail.value, error: '' }); },

  submit: function () {
    var self = this;
    var phone = String(this.data.phone || '').replace(/[\s-]/g, '');
    var newPwd = this.data.newPassword || '';
    var confirmPwd = this.data.confirmPassword || '';
    var wantPhone = phone.length > 0;
    var wantPwd = newPwd.length > 0 || confirmPwd.length > 0;

    /* 校验：两件事都填了才叫「有修改」 */
    if (!wantPhone && !wantPwd) return this.setData({ error: '请填写要修改的手机号或新密码' });
    if (!this.data.oldPassword) return this.setData({ error: '请输入当前密码' });
    if (wantPhone && !PHONE_RE.test(phone)) return this.setData({ error: '请输入正确的 11 位手机号' });
    if (wantPwd) {
      if (newPwd.length < 6) return this.setData({ error: '新密码至少 6 位' });
      if (newPwd !== confirmPwd) return this.setData({ error: '两次输入的新密码不一致' });
    }

    this.setData({ loading: true, error: '' });

    var token = store.getToken();
    var oldPassword = this.data.oldPassword;
    var phoneDone = false;
    var chain = Promise.resolve();

    /* 顺序很关键：先改手机号（用旧密码校验），再改密码，
       反过来改完密码旧密码就失效了，手机号会校验不过。 */
    if (wantPhone) {
      chain = chain.then(function () {
        return req.api.updatePhone(token, oldPassword, phone).then(function (res) {
          phoneDone = true;
          var masked = (res && res.phoneMasked) || self.data.phoneMasked;
          self.setData({ phoneMasked: masked, phone: '' });
          store.patchUser({ phoneMasked: masked });
        });
      });
    }
    if (wantPwd) {
      chain = chain.then(function () {
        return req.api.changePassword(token, oldPassword, newPwd, confirmPwd);
      });
    }

    chain.then(function () {
      if (wantPwd) {
        /* 改过密码 → 会话立即失效，回登录页 */
        wx.showModal({
          title: '修改成功',
          content: '登录密码已更新，请重新登录。',
          showCancel: false,
          success: function () {
            store.clearSession();
            store.clearCreds();
            wx.reLaunch({ url: '/pages/login/index' });
          }
        });
        return;
      }
      wx.showModal({
        title: '修改成功',
        content: '手机号已更新为 ' + self.data.phoneMasked + '。',
        showCancel: false,
        success: function () { wx.navigateBack(); }
      });
    }).catch(function (err) {
      var msg = req.friendlyError(err, '修改失败');
      /* 手机号已落库、只是密码没改成时，说清楚，避免用户以为都没生效 */
      if (phoneDone && wantPwd) msg = '手机号已更新，但密码未修改：' + msg;
      self.setData({ error: msg });
    }).then(function () {
      self.setData({ loading: false });
    });
  }
});
