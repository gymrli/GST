/**
 * 钉钉企业应用配置
 * 用于钉钉免登、部门/人员同步、考勤数据对接等功能
 *
 * 密钥（clientId / clientSecret / agentId）统一取自 electron/secrets.ts：
 * 主进程与渲染进程读同一份常量，不会出现「主进程用旧密钥、面板显示新密钥」。
 */

import { DINGTALK_AGENT_ID, DINGTALK_CLIENT_ID, DINGTALK_CLIENT_SECRET } from '../../electron/secrets';

export interface DingTalkConfig {
  /** 应用 App ID */
  appId: string;
  /** 原企业内部应用 AgentId */
  agentId: string;
  /** Client ID (原 AppKey / SuiteKey) */
  clientId: string;
  /** Client Secret (原 AppSecret / SuiteSecret) */
  clientSecret: string;
  /** PC 端首页地址 */
  pcHomeUrl: string;
  /** 是否启用钉钉集成 */
  enabled: boolean;
}

/** 默认钉钉配置（从需求文档获取） */
export const DEFAULT_DINGTALK_CONFIG: DingTalkConfig = {
  appId: 'e6f581b3-2b4b-43db-8ea9-785a4ad885ee',
  agentId: DINGTALK_AGENT_ID,
  clientId: DINGTALK_CLIENT_ID,
  clientSecret: DINGTALK_CLIENT_SECRET,
  pcHomeUrl: 'https://api.liyuancan.cn/',
  enabled: false,
};

const DINGTALK_CONFIG_KEY = 'dingtalk_config';

/** 加载钉钉配置 */
export function loadDingTalkConfig(): DingTalkConfig {
  try {
    const raw = localStorage.getItem(DINGTALK_CONFIG_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<DingTalkConfig>;
      return { ...DEFAULT_DINGTALK_CONFIG, ...saved };
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_DINGTALK_CONFIG };
}

/** 保存钉钉配置 */
export function saveDingTalkConfig(config: DingTalkConfig): void {
  try {
    localStorage.setItem(DINGTALK_CONFIG_KEY, JSON.stringify(config));
  } catch {
    // ignore
  }
}

/** 获取钉钉 JSAPI 签名配置（用于免登） */
export function getDingTalkSignConfig(url: string): {
  appId: string;
  timestamp: string;
  nonceStr: string;
  signature: string;
} {
  const config = loadDingTalkConfig();
  const timestamp = String(Date.now());
  const nonceStr = Math.random().toString(36).substring(2, 15);

  // 注意：实际签名应由后端完成（使用 ClientSecret 进行 HMAC-SHA256 签名）
  // 这里仅返回基础结构，真正的签名需要后端配合
  return {
    appId: config.appId,
    timestamp,
    nonceStr,
    signature: '', // 由后端生成
  };
}

/** 构造钉钉免登跳转 URL */
export function buildDingTalkLoginUrl(redirectUrl: string): string {
  const config = loadDingTalkConfig();
  const params = new URLSearchParams({
    redirect_uri: redirectUrl,
    response_type: 'code',
    client_id: config.clientId,
    scope: 'openid',
    state: 'dingtalk_login',
    prompt: 'consent',
  });
  return `https://login.dingtalk.com/oauth2/auth?${params.toString()}`;
}
