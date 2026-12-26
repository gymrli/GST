var theme = require('../../utils/theme.js');
var store = require('../../utils/store.js');
var req = require('../../utils/request.js');
var P = require('../../utils/protocol.js');
var F = require('../../utils/format.js');

Page({
  data: {
    themeKey: 'default',
    themeStyle: '',
    title: P.PROTOCOL_TITLE,
    version: P.PROTOCOL_VERSION,
    intro: P.PROTOCOL_INTRO,
    acceptNote: P.PROTOCOL_ACCEPT_NOTE,
    sections: P.PROTOCOL_SECTIONS,
    /** 版本号后面的日期说明；没有可靠日期时留空，绝不显示「今天」 */
    dateText: ''
  },

  onLoad: function (query) {
    theme.applyPageTheme(this, store.getThemeKey());

    // 注册流程会带上「本次同意日期」，直接用（那天就是真正的同意日期）
    var passed = query && query.date;
    if (passed) {
      this.setData({ dateText: ' · 您于 ' + passed + ' 同意本协议' });
      return;
    }
    this.resolveAgreeDate();
  },

  onShow: function () {
    theme.applyPageTheme(this, store.getThemeKey());
  },

  /**
   * 已注册用户（从「关于」「登录页」进入）应显示**注册日期**，
   * 也就是首次同意本协议的那天，而不是每次打开时的当天。
   *
   * 取数顺序：本地缓存的 user.createdAt → /mapi/me 的 createdAt（取到后写回缓存）。
   * 未登录访客不显示日期；接口失败也不回退成当天，避免再次出现「永远显示今天」。
   */
  resolveAgreeDate: function () {
    var self = this;
    var token = store.getToken();
    var user = store.getUser();
    if (!token || !user) return;

    var cached = F.formatDateCNFromISO(user.createdAt);
    if (cached) {
      this.setData({ dateText: ' · 您于 ' + cached + ' 同意本协议' });
      return;
    }

    req.api.me(token).then(function (res) {
      var date = F.formatDateCNFromISO(res && res.createdAt);
      if (!date) return;
      store.patchUser({ createdAt: res.createdAt });
      self.setData({ dateText: ' · 您于 ' + date + ' 同意本协议' });
    }).catch(function () {
      /* 取不到就不显示，保持空白 */
    });
  }
});
