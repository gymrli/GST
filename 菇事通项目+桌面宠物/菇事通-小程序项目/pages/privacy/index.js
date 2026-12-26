var theme = require('../../utils/theme.js');
var store = require('../../utils/store.js');
var P = require('../../utils/privacy.js');

Page({
  data: {
    themeKey: 'default',
    themeStyle: '',
    title: P.PRIVACY_TITLE,
    version: P.PRIVACY_VERSION,
    updatedAt: P.PRIVACY_UPDATED_AT,
    intro: P.PRIVACY_INTRO,
    sections: P.PRIVACY_SECTIONS,
    footer: P.PRIVACY_FOOTER,
    icp: P.ICP_LICENSE
  },
  onLoad: function () {
    theme.applyPageTheme(this, store.getThemeKey());
  },
  onShow: function () {
    theme.applyPageTheme(this, store.getThemeKey());
  }
});
