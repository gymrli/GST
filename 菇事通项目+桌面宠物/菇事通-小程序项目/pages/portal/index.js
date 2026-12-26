/**
 * 对外入口页（免登录可访问）
 * ------------------------------------------------------------------
 * 用途：微信「搜一搜 / 品牌搜索 / 分享卡片」等外部入口的落地页。
 *   微信要求小程序页面路径必须「可被访问」，业务页（概览/考勤等）
 *   需要登录，外部用户打开会被踢回登录页，判为不可访问。
 *   本页不依赖登录态，只展示品牌信息 + 两个入口按钮。
 *
 * 页面路径（去掉前导斜杠、不带 .wxml）：
 *   pages/portal/index
 */
var theme = require('../../utils/theme.js');
var store = require('../../utils/store.js');
var version = require('../../utils/version.js');
var C = require('../../utils/config.js');

Page({
  data: {
    themeKey: 'default',
    themeStyle: '',
    loggedIn: false,
    versionText: '',
    copyright: C.COPYRIGHT,
    icp: C.ICP_LICENSE
  },

  onLoad: function () {
    theme.applyPageTheme(this, store.getThemeKey());
    this.setData({ versionText: version.getDisplayVersion() });
  },

  onShow: function () {
    theme.applyPageTheme(this, store.getThemeKey());
    // 从登录页返回时按钮文案要跟着变
    this.setData({ loggedIn: !!store.getToken() });
  },

  goWorkbench: function () {
    if (store.getToken()) {
      wx.reLaunch({ url: '/pages/index/index' });
      return;
    }
    wx.navigateTo({ url: '/pages/login/index' });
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

  goAbout: function () {
    wx.navigateTo({ url: '/pages/about/index' });
  }
});
