/**
 * 小程序运行配置
 * ------------------------------------------------------------------
 * 2026-12-10：后端地址由 Funnel 域名切换为自有域名 api.liyuancan.cn
 * （数据接口走 api 子域，网页/更新包走 www 主域）。
 *
 * ⚠️ 上线前必须完成两件事，否则真机与审核环境均无法访问：
 *   1. liyuancan.cn 完成 **网站 ICP 备案**（有网站备案号，纯数字后缀）
 *      —— 注意：下面 ICP_LICENSE 的「-1X」是**小程序备案号**，只用于小程序内展示，
 *         不能替代网站备案；后端域名 api.liyuancan.cn 必须另有网站备案，
 *         否则微信「request 合法域名」校验不通过，且大陆服务器 80/443 会被阻断。 
 *   2. 微信公众平台 -> 开发管理 -> 开发设置 -> 服务器域名
 *      加入 request 合法域名：https://api.liyuancan.cn
 *      以及 uploadFile / downloadFile 合法域名（同上）
 */
var API_BASE = 'https://api.liyuancan.cn/mapi';
var DESKTOP_API_BASE = 'https://api.liyuancan.cn/api';

var APP_TITLE = '壹朵蘑菇·菇事通·鹿茸菇';
var APP_SUBTITLE = '移动工作台';
/**
 * ⚠️ 仅作**兜底**：正常显示走 utils/version.js 动态取微信真实版本号
 * （wx.getAccountInfoSync().miniProgram.version，即上传时填的版本号）。
 * 只有在开发者工具 / 取不到版本号时才会用到这个常量，无需每次发版手改。
 */
var APP_VERSION = 'V1.0';
var COPYRIGHT = '生产一览通 李远灿©2026';
/** 备案号（《交互升级提示》要求展示） */
var ICP_LICENSE = '渝ICP备2026031880号-1X';

/** 用户指定的手机网页端登录入口，作为交付说明中的应用首页参考链接。 */
var MOBILE_WEB_LOGIN_URL = 'https://www.liyuancan.cn/app-mobile/login';

/** 后端 PATCH /me/password 在 wx.request 中不保证可用；
 *  若后端新增 POST /me/password/mini 别名，把它改为 true 并在 request.js 中切换路径。 */
var USE_PASSWORD_POST_ALIAS = true;

module.exports = {
  API_BASE: API_BASE,
  DESKTOP_API_BASE: DESKTOP_API_BASE,
  APP_TITLE: APP_TITLE,
  APP_SUBTITLE: APP_SUBTITLE,
  APP_VERSION: APP_VERSION,
  COPYRIGHT: COPYRIGHT,
  ICP_LICENSE: ICP_LICENSE,
  MOBILE_WEB_LOGIN_URL: MOBILE_WEB_LOGIN_URL,
  USE_PASSWORD_POST_ALIAS: USE_PASSWORD_POST_ALIAS
};
