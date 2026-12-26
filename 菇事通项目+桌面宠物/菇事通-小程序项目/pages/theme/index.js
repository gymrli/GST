var theme = require('../../utils/theme.js');
var store = require('../../utils/store.js');
var req = require('../../utils/request.js');

var DESC = {
  default: '蓝色 · 默认配色',
  pink: '粉色 · 柔和醒目',
  green: '绿色 · 农业风格',
  purple: '紫色 · 沉稳风格',
  dark: '深色 · 夜间护眼'
};

Page({
  data: {
    themeKey: 'default',
    themeStyle: '',
    themes: []
  },
  onLoad: function () {
    var list = theme.THEME_KEYS.map(function (key) {
      return { key: key, label: theme.THEMES[key].label, desc: DESC[key] };
    });
    this.setData({ themes: list });
  },
  onShow: function () {
    theme.applyPageTheme(this, store.getThemeKey());
  },
  onSelect: function (e) {
    var key = e.currentTarget.dataset.key;
    store.setThemeKey(key);
    theme.applyPageTheme(this, key);
    wx.showToast({ title: '已切换主题', icon: 'success' });
  }
});
