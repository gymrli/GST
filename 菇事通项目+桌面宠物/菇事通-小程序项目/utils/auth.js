var store = require('./store.js');

function requireLogin() {
  if (!store.getToken()) {
    wx.reLaunch({ url: '/pages/login/index' });
    return false;
  }
  return true;
}

function requireAdmin() {
  if (!requireLogin()) return false;
  if (!store.isAdmin() && !store.isTeamLeader()) {
    wx.showToast({ title: '当前账号没有查询权限', icon: 'none' });
    // 不做延时跳转：500ms 内 tabBar 高亮会停在「人员」上，看起来像页面错位
    wx.switchTab({ url: '/pages/mine/index' });
    return false;
  }
  return true;
}

module.exports = {
  requireLogin: requireLogin,
  requireAdmin: requireAdmin
};
