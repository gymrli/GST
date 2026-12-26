/**
 * 版本号解析（动态）
 * ------------------------------------------------------------------
 * 背景：以前「关于」页的版本号取自 utils/config.js 的 APP_VERSION 常量，
 *      每次发版都要手改代码，容易忘记，导致页面显示与实际发布版本不一致。
 *
 * 现在的取值优先级：
 *   1) 微信真实版本号——wx.getAccountInfoSync().miniProgram.version
 *      正式版/体验版返回上传时填写的版本号（如 1.0.3），代码无需再改；
 *   2) 拿不到（开发者工具里返回 "develop"）时，回退到 config.js 的 APP_VERSION，
 *      并按运行环境加「开发版 / 体验版」后缀，避免显示成 "Vdevelop"。
 *
 * 另外提供 updateManager 封装：新版本下载完成后提示重启，
 * 这样「有没有更新的版本」也由微信官方通道判断，不依赖服务端。
 */

var C = require('./config.js');

var UPDATE_READY_KEY = '__mogu_update_ready';

/** 读取微信给的运行信息，异常时返回空对象（基础库过低也能兜住） */
function getMiniProgramInfo() {
  try {
    var info = wx.getAccountInfoSync();
    return (info && info.miniProgram) || {};
  } catch (e) {
    return {};
  }
}

/** 去掉可能的 V/v 前缀和首尾空格 */
function stripV(v) {
  return String(v == null ? '' : v).trim().replace(/^[Vv]/, '');
}

/**
 * 微信侧版本号。开发者工具里是 'develop'，体验版可能是 'trial'，
 * 这两种不是真实版本号，视为无效。
 */
function getWechatVersion() {
  var v = stripV(getMiniProgramInfo().version);
  if (!v || v === 'develop' || v === 'trial') return '';
  return v;
}

/** 运行环境：develop（开发版）/ trial（体验版）/ release（正式版） */
function getEnvVersion() {
  return getMiniProgramInfo().envVersion || 'develop';
}

/**
 * 「关于」页展示用版本串，自带 V 前缀。
 * 例：正式版上传 1.0.3 → "V1.0.3"；体验版未上传号 → "V1.0 体验版"
 */
function getDisplayVersion() {
  var env = getEnvVersion();
  var suffix = env === 'trial' ? ' 体验版' : (env === 'release' ? '' : ' 开发版');

  var wxVersion = getWechatVersion();
  if (wxVersion) return 'V' + wxVersion + suffix;

  // 回退：config.js 里的兜底常量
  var fallback = stripV(C.APP_VERSION) || '1.0';
  return 'V' + fallback + suffix;
}

/** 新版本是否已下载完成、等待重启生效 */
function isUpdateReady() {
  try {
    return !!wx.getStorageSync(UPDATE_READY_KEY);
  } catch (e) {
    return false;
  }
}

/**
 * 注册微信更新管理器（在 app.onLaunch 调用一次）。
 * - 新版本静默下载完成后弹窗询问是否重启，重启即生效；
 * - 下载失败静默忽略，不打扰用户（下次冷启动会重试）。
 */
function setupUpdateManager() {
  if (!wx.getUpdateManager) return;

  var um = wx.getUpdateManager();

  um.onUpdateReady(function () {
    try {
      wx.setStorageSync(UPDATE_READY_KEY, 1);
    } catch (e) { /* 存储失败不影响重启 */ }

    wx.showModal({
      title: '发现新版本',
      content: '新版本已下载完成，重启小程序即可使用。',
      confirmText: '立即重启',
      cancelText: '稍后',
      success: function (res) {
        if (res.confirm) {
          try { wx.removeStorageSync(UPDATE_READY_KEY); } catch (e) { /* ignore */ }
          um.applyUpdate();
        }
      }
    });
  });

  um.onUpdateFailed(function () {
    // 静默：弱网下失败很常见，下次冷启动自动重试
  });
}

module.exports = {
  getDisplayVersion: getDisplayVersion,
  getWechatVersion: getWechatVersion,
  getEnvVersion: getEnvVersion,
  isUpdateReady: isUpdateReady,
  setupUpdateManager: setupUpdateManager
};
