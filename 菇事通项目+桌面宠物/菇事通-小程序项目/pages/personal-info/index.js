var theme = require('../../utils/theme.js');
var store = require('../../utils/store.js');
var P = require('../../utils/privacy.js');

Page({
  data: {
    themeKey: 'default',
    themeStyle: '',
    updatedAt: P.PRIVACY_UPDATED_AT,
    tip: '下表逐项说明收集的信息、来源、用途、是否必需、保存期限与存放方式。',
    checklist: P.PRIVACY_CHECKLIST,
    footer: '本清单自 ' + P.PRIVACY_UPDATED_AT + ' 起生效。如对清单内容有疑问，可通过系统内「意见箱」或联系管理员反馈。',
    icp: P.ICP_LICENSE
  },
  onLoad: function () {
    theme.applyPageTheme(this, store.getThemeKey());
  },
  onShow: function () {
    theme.applyPageTheme(this, store.getThemeKey());
  }
});
