import { Platform } from 'react-native';

const isWeb = Platform.OS === 'web';
const DEV = typeof __DEV__ !== 'undefined' ? __DEV__ : false;

/**
 * 后端地址
 *  - 原生 App：主域 https://liyuancan.cn/mapi（2026-12-31 回退。api.liyuancan.cn 子域在部分网络下
 *    TLS 握手被 RST，App 报「无法连接服务器」；主域与手机网页 https://liyuancan.cn/app-mobile/ 同源同入口）
 *  - Web：开发直连本机 3100，生产走同域 /mapi（nginx 反代，自动跟随当前域名）
 *  - api.liyuancan.cn 保留为兜底候选（API_BASE_CANDIDATES）
 */
const FUNNEL_MAPI = 'https://liyuancan.cn/mapi';
const FALLBACK_MAPI = 'https://api.liyuancan.cn/mapi';

export const API_BASE =
  process.env.EXPO_PUBLIC_API_BASE ||
  (isWeb
    ? DEV
      ? 'http://127.0.0.1:3100/api'
      : '/mapi'
    : FUNNEL_MAPI);

/**
 * 原生 App 的候选地址：只保留公网 Funnel 一条；
 * 探测与失败重试沿用 api.ts 里既有的 ensureBase / 候选回落逻辑，
 * 将来要加备用入口时直接往这里追加即可。
 * Web 端只有同源一条，不参与探测；显式设置 EXPO_PUBLIC_API_BASE 时也只用该值。
 */
export const API_BASE_CANDIDATES: string[] = process.env.EXPO_PUBLIC_API_BASE
  ? [process.env.EXPO_PUBLIC_API_BASE]
  : isWeb
    ? [API_BASE]
    : [FUNNEL_MAPI, FALLBACK_MAPI];

/**
 * 电脑端主系统后端（意见箱等跨端功能）。
 * Web 端同域走 /api（nginx 反代到 127.0.0.1:3000）；原生端统一走公网 Funnel。
 */
export const DESKTOP_API_BASE =
  process.env.EXPO_PUBLIC_DESKTOP_API_BASE ||
  (isWeb
    ? DEV
      ? 'http://127.0.0.1:3000/api'
      : '/api'
    : 'https://liyuancan.cn/api');

export const APP_VERSION = '0.1.26';
export const APP_TITLE = '壹朵蘑菇·菇事通·鹿茸菇';
export const APP_SUBTITLE = '移动工作台';
export const COPYRIGHT = '生产一览通 李远灿©2026';
