var store = require('./utils/store.js');
var version = require('./utils/version.js');

App({
  onLaunch: function () {
    // 生成并持久化小程序设备标识（一机一号策略的客户端部分）
    store.ensureDeviceId();

    // 注册微信更新通道：新版本下载完成后提示重启（版本号本身走 utils/version.js 动态取）
    version.setupUpdateManager();

    this.globalData = {
      themeKey: store.getThemeKey(),
      token: store.getToken(),
      user: store.getUser()
    };
  },
  globalData: {}
});
