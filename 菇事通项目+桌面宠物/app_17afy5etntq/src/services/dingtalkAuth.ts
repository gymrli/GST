import { loadDingTalkConfig, buildDingTalkLoginUrl } from '@/config/dingtalk';

declare const dd: any;

const JSAPI_SCRIPT_URL = 'https://g.alicdn.com/dingding/dingtalk-jsapi/3.1.0/dingtalk.open.js';

let scriptLoadedPromise: Promise<void> | null = null;

export function loadDingTalkJsapi(): Promise<void> {
  if (typeof dd !== 'undefined') {
    return Promise.resolve();
  }

  if (scriptLoadedPromise) {
    return scriptLoadedPromise;
  }

  scriptLoadedPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector(
      `script[src="${JSAPI_SCRIPT_URL}"]`
    ) as HTMLScriptElement | null;
    if (existing) {
      if ((window as any).dd) {
        resolve();
      } else {
        existing.addEventListener('load', () => resolve());
        existing.addEventListener('error', () => reject(new Error('钉钉 JSAPI 脚本加载失败')));
      }
      return;
    }

    const script = document.createElement('script');
    script.src = JSAPI_SCRIPT_URL;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('钉钉 JSAPI 脚本加载失败'));
    document.head.appendChild(script);
  });

  return scriptLoadedPromise;
}

/** 检测是否在钉钉内置浏览器中 */
export function isDingTalkBrowser(): boolean {
  const ua = navigator.userAgent.toLowerCase();
  return /dingtalk/i.test(ua) || /aliapp/i.test(ua);
}

/** 检测是否在 Electron 桌面环境中 */
export function isElectron(): boolean {
  return typeof window !== 'undefined' && !!(window as any).electronAPI?.isElectron;
}

/** 获取当前环境类型 */
export type DingTalkEnv = 'dingtalk_browser' | 'electron' | 'web';
export function getDingTalkEnv(): DingTalkEnv {
  if (isElectron()) return 'electron';
  if (isDingTalkBrowser()) return 'dingtalk_browser';
  return 'web';
}

/**
 * 钉钉网页登录（OAuth2 跳转模式）
 * 适用于非钉钉浏览器的普通网页环境
 */
export function redirectToDingTalkLogin(redirectUrl?: string): void {
  const url = redirectUrl || window.location.origin + '/#/callback/dingtalk';
  const loginUrl = buildDingTalkLoginUrl(url);
  window.location.assign(loginUrl);
}

/**
 * Electron 钉钉 OAuth2 登录
 * 通过主进程打开外部浏览器完成授权，接收授权码
 */
export async function electronOAuthLogin(): Promise<string> {
  const electronAPI = (window as any).electronAPI;
  if (!electronAPI?.dingtalk?.startOAuthLogin) {
    throw new Error('Electron OAuth 登录不可用');
  }

  const result = await electronAPI.dingtalk.startOAuthLogin();
  if (result && result.success && result.authCode) {
    return result.authCode;
  }
  throw new Error(result?.error || '钉钉 OAuth 登录失败');
}

/**
 * 钉钉免登（在钉钉内置浏览器中使用）
 * 使用 dingtalk-jsapi 的 requestAuthCode 获取授权码
 * 注意：此方法仅在钉钉内置浏览器中有效，其他环境调用会报错
 */
export async function dingTalkBrowserLogin(): Promise<string> {
  if (!isDingTalkBrowser()) {
    throw new Error('钉钉免登仅支持在钉钉浏览器中使用');
  }

  await loadDingTalkJsapi();

  const config = loadDingTalkConfig();
  const corpId = config.appId;

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error('钉钉免登超时'));
    }, 15000);

    dd.ready(() => {
      clearTimeout(timeout);
      dd.runtime.permission.requestAuthCode({
        corpId,
        onSuccess: (result: any) => {
          if (result && result.code) {
            resolve(result.code as string);
          } else {
            reject(new Error('获取 authCode 失败: 返回数据中无 code'));
          }
        },
        onFail: (err: any) => {
          reject(new Error('requestAuthCode 失败: ' + (JSON.stringify(err) || '未知错误')));
        },
      });
    });
  });
}

/**
 * 统一钉钉登录入口
 * 根据当前环境自动选择最佳登录方式
 */
export async function dingTalkLogin(): Promise<string> {
  const env = getDingTalkEnv();

  if (env === 'dingtalk_browser') {
    return dingTalkBrowserLogin();
  }

  if (env === 'electron') {
    return electronOAuthLogin();
  }

  // Web 环境：走 OAuth2 跳转
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error('钉钉登录超时'));
    }, 300000); // 5 分钟超时

    const originalCallback = () => {
      clearTimeout(timeout);
      reject(new Error('登录已被其他流程处理'));
    };

    redirectToDingTalkLogin();
    // 页面会跳转，正常情况下不会执行到这里
    // 如果 redirect 被阻止，则需要手动处理
    window.addEventListener('pagehide', originalCallback, { once: true });
  });
}

export interface DdConfigResult {
  agentId: string;
  corpId: string;
  timeStamp: string;
  nonceStr: string;
  signature: string;
}

export function ddConfig(config: DdConfigResult): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof dd === 'undefined') {
      reject(new Error('钉钉 JSAPI 未加载'));
      return;
    }

    dd.config({
      agentId: config.agentId,
      corpId: config.corpId,
      timeStamp: config.timeStamp,
      nonceStr: config.nonceStr,
      signature: config.signature,
      jsApiList: ['runtime.permission.requestAuthCode'],
      onSuccess: () => resolve(),
      onFail: (err: any) => reject(new Error('dd.config 失败: ' + (JSON.stringify(err) || '未知错误'))),
    });
  });
}

export function requestAuthCode(corpId: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof dd === 'undefined') {
      reject(new Error('钉钉 JSAPI 未加载'));
      return;
    }

    if (!dd.ready) {
      reject(new Error('钉钉 JSAPI 未就绪'));
      return;
    }

    dd.ready(() => {
      dd.runtime.permission.requestAuthCode({
        corpId,
        onSuccess: (result: any) => {
          if (result && result.code) {
            resolve(result.code as string);
          } else {
            reject(new Error('获取 authCode 失败: 返回数据中无 code'));
          }
        },
        onFail: (err: any) => {
          reject(new Error('requestAuthCode 失败: ' + (JSON.stringify(err) || '未知错误')));
        },
      });
    });
  });
}

export async function getDingTalkSign(url: string): Promise<{
  appId: string;
  timestamp: string;
  nonceStr: string;
  signature: string;
} | null> {
  const electronAPI = (window as any).electronAPI;
  if (!electronAPI?.dingtalk?.signJsapi) {
    return null;
  }

  const result = await electronAPI.dingtalk.signJsapi(url);
  if (result && result.success && result.data) {
    return result.data;
  }
  return null;
}

export function getDingTalkCorpId(): string {
  const config = loadDingTalkConfig();
  return config.appId;
}

export function getDingTalkAgentId(): string {
  const config = loadDingTalkConfig();
  return config.agentId;
}