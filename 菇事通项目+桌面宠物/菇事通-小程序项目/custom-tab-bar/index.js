var store = require('../utils/store.js');
var theme = require('../utils/theme.js');
var tabbar = require('../utils/tabbar.js');

var ALL_TABS = [
  { key: 'index', path: tabbar.ROUTES.index, text: '概览', icon: '概' },
  { key: 'attendance', path: tabbar.ROUTES.attendance, text: '考勤', icon: '勤' },
  { key: 'piecework', path: tabbar.ROUTES.piecework, text: '计件', icon: '件' },
  { key: 'people', path: tabbar.ROUTES.people, text: '人员', icon: '员' },
  { key: 'mine', path: tabbar.ROUTES.mine, text: '我的', icon: '我' }
];

function sameTabs(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (var i = 0; i < a.length; i++) {
    if (a[i].key !== b[i].key || a[i].path !== b[i].path) return false;
  }
  return true;
}

Component({
  data: {
    tabs: [],
    selected: -1,
    themeStyle: ''
  },

  lifetimes: {
    attached: function () {
      var self = this;
      this.sync();
      // attached 时页面栈可能还没切到当前页，下一轮再校准一次
      setTimeout(function () { self.sync(); }, 0);
    }
  },

  pageLifetimes: {
    show: function () {
      var self = this;
      this.sync();
      setTimeout(function () { self.sync(); }, 0);
    }
  },

  methods: {
    /**
     * 同步 tab 列表与高亮。
     * route 由页面 onShow 传入时最可靠；缺省才回退到页面栈反查。
     */
    sync: function (route) {
      var explicit = !!route;
      var target = route || tabbar.currentRoute();

      // 无权限的 tab 先过滤再渲染：用 wx:if 隐藏会占掉 1/N 宽度留下空位
      var canPeople = store.hasPeopleAccess();
      var tabs = ALL_TABS.filter(function (t) {
        return t.key !== 'people' || canPeople;
      });

      var selected = -1;
      for (var i = 0; i < tabs.length; i++) {
        if (tabs[i].path === target) {
          selected = i;
          break;
        }
      }

      var patch = {};
      if (!sameTabs(tabs, this.data.tabs)) patch.tabs = tabs;

      if (selected >= 0) {
        if (selected !== this.data.selected) patch.selected = selected;
      } else if (explicit) {
        // 显式传入却不在 tab 列表里（无权限页等）：明确清空，避免残留高亮
        if (this.data.selected !== -1) patch.selected = -1;
      }
      // 无参调用且匹配不到（页面栈还没切到目标页）：保留现有高亮，
      // 不能写成 -1，否则会把页面 onShow 已同步好的选中态清空。

      var style = theme.themeStyle(store.getThemeKey());
      if (style !== this.data.themeStyle) patch.themeStyle = style;

      if (Object.keys(patch).length) this.setData(patch);
    },

    onTap: function (e) {
      var index = Number(e.currentTarget.dataset.index);
      var tabs = this.data.tabs;
      var tab = tabs[index];
      if (!tab) return;

      if (tab.key === 'people' && !store.hasPeopleAccess()) {
        wx.showToast({ title: '仅管理岗或班长可查看', icon: 'none' });
        return;
      }

      // 以真实页面路由判断是否已在本页。
      // 不能用 index === this.data.selected：高亮一旦漂移，点击会被直接 return 吞掉。
      if (tab.path === tabbar.currentRoute()) return;

      var self = this;
      wx.switchTab({
        url: tab.path,
        success: function () {
          // 目标页 onShow 也会同步，这里先给一次即时反馈
          self.sync(tab.path);
        },
        fail: function (err) {
          console.error('[tabbar] switchTab failed:', tab.path, err);
          wx.showToast({ title: '页面切换失败，请重试', icon: 'none' });
          self.sync(); // 回滚到实际页面，避免高亮停在没打开的 tab 上
        }
      });
    }
  }
});
