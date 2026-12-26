/** 本地存储：登录态、主题、设备标识。对应网页端 src/lib/storage.ts */
var TOKEN_KEY = 'mogu_token';
var USER_KEY = 'mogu_user';
var THEME_KEY = 'mogu_theme';
var DEVICE_KEY = 'mogu_device_id';
var CREDS_KEY = 'mogu_creds';

function getToken() {
  return wx.getStorageSync(TOKEN_KEY) || '';
}

function getUser() {
  return wx.getStorageSync(USER_KEY) || null;
}

function setSession(token, user) {
  wx.setStorageSync(TOKEN_KEY, token || '');
  wx.setStorageSync(USER_KEY, user || null);
}

function clearSession() {
  wx.removeStorageSync(TOKEN_KEY);
  wx.removeStorageSync(USER_KEY);
}

/** 局部更新已缓存的用户信息（如补写 createdAt），不覆盖 token */
function patchUser(patch) {
  var u = getUser();
  if (!u) return null;
  var merged = Object.assign({}, u, patch || {});
  wx.setStorageSync(USER_KEY, merged);
  return merged;
}

function normalizeUser(raw) {
  var u = raw || {};
  return {
    id: u.id,
    employeeId: u.employeeId || '',
    createdAt: u.createdAt || '',
    name: u.name || '',
    department: u.department || '',
    position: u.position || '',
    role: u.role === 'admin' ? 'admin' : 'employee',
    isAdmin: u.isAdmin === true,
    isTeamLeader: u.isTeamLeader === true,
    // 后端签发：手机端注册过的账号（含管理岗）才允许在手机端改密码
    canChangePassword: u.canChangePassword !== false
  };
}

function isAdmin() {
  var u = getUser();
  return !!u && (u.role === 'admin' || u.isAdmin === true);
}

function isTeamLeader() {
  var u = getUser();
  return !!u && u.isTeamLeader === true;
}

/** 人员查询入口：管理员或班长可见（班长只看本部门） */
function hasPeopleAccess() {
  return isAdmin() || isTeamLeader();
}

/** 登录凭据：与网页端 mogu_creds 保持一致，用于「保存密码 / 自动登录」 */
function getCreds() {
  return wx.getStorageSync(CREDS_KEY) || null;
}

function setCreds(creds) {
  if (creds) {
    wx.setStorageSync(CREDS_KEY, creds);
  } else {
    wx.removeStorageSync(CREDS_KEY);
  }
}

function clearCreds() {
  wx.removeStorageSync(CREDS_KEY);
}

function getThemeKey() {
  return wx.getStorageSync(THEME_KEY) || 'default';
}

function setThemeKey(key) {
  wx.setStorageSync(THEME_KEY, key || 'default');
}

function ensureDeviceId() {
  var id = wx.getStorageSync(DEVICE_KEY);
  if (!id) {
    id = 'mp-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
    wx.setStorageSync(DEVICE_KEY, id);
  }
  return id;
}

function deviceMeta() {
  var model = 'miniprogram';
  try {
    var info = wx.getSystemInfoSync();
    model = [info.brand, info.model].filter(Boolean).join(' ') || 'miniprogram';
  } catch (e) {}
  return { platform: 'miniprogram', deviceModel: model };
}

module.exports = {
  getToken: getToken,
  getUser: getUser,
  setSession: setSession,
  clearSession: clearSession,
  patchUser: patchUser,
  normalizeUser: normalizeUser,
  isAdmin: isAdmin,
  isTeamLeader: isTeamLeader,
  hasPeopleAccess: hasPeopleAccess,
  getCreds: getCreds,
  setCreds: setCreds,
  clearCreds: clearCreds,
  getThemeKey: getThemeKey,
  setThemeKey: setThemeKey,
  ensureDeviceId: ensureDeviceId,
  deviceMeta: deviceMeta
};
