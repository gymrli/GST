var theme = require('../../utils/theme.js');
var store = require('../../utils/store.js');
var C = require('../../utils/config.js');
var version = require('../../utils/version.js');

Page({
  data: {
    themeKey: 'default',
    themeStyle: '',
    // 2026-12-11：改为动态取微信侧真实版本号，回退到 config.js 的 APP_VERSION
    version: version.getDisplayVersion(),
    copyright: C.COPYRIGHT,
    icp: C.ICP_LICENSE
  },
  onShow: function () {
    theme.applyPageTheme(this, store.getThemeKey());
    // 每次进入都刷新一次，避免热更新生效后仍显示旧号
    this.setData({ version: version.getDisplayVersion() });
  },
  goProtocol: function () {
    wx.navigateTo({ url: '/pages/protocol/index' });
  },
  goPrivacy: function () {
    wx.navigateTo({ url: '/pages/privacy/index' });
  },
  goPersonalInfo: function () {
    wx.navigateTo({ url: '/pages/personal-info/index' });
  }
});
