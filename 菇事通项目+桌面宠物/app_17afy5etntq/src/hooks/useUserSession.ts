/**
 * 当前登录用户 Hook
 *
 * 订阅会话变化（登录 / 登出 / 管理员改角色后的权限刷新），
 * 会话变化时自动触发组件重渲染 —— 用于菜单、页面级权限等 UI 的动态刷新。
 */

import { useSyncExternalStore } from 'react';
import { getCurrentUser, type UserInfo } from '@/services/authService';
import {
  subscribeUserSession,
  getUserSessionSnapshot,
  initUserSessionStore,
} from '@/services/userSessionStore';

// 模块加载时挂载跨标签页监听（幂等）
initUserSessionStore();

export function useUserSession(): UserInfo | null {
  return useSyncExternalStore(subscribeUserSession, getUserSessionSnapshot, getCurrentUser);
}

export type { UserInfo };
