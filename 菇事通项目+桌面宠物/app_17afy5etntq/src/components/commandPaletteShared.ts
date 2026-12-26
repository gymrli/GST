/**
 * 命令面板共享定义（2026-12-18）
 *
 * 放在独立文件的原因：类型、本地记忆、唤起事件既被轻量外壳用，
 * 也被动态加载的重面板用；避免两侧互相 import 造成循环依赖。
 */
import type { ComponentType } from 'react';

export interface CommandPaletteItem {
  key: string;
  label: string;
  group: string;
  /** 跳转路径（默认 `/<key>`） */
  to?: string;
  icon?: ComponentType<{ className?: string }>;
}

const RECENT_KEY = 'app_command_recent_pages';
const RECENT_MAX = 5;

/** 唤起事件名（侧栏入口 → 面板外壳） */
export const COMMAND_PALETTE_OPEN_EVENT = 'mogu:command-palette';

export function readRecent(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function writeRecent(key: string) {
  try {
    const next = [key, ...readRecent().filter((k) => k !== key)].slice(0, RECENT_MAX);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* 本地记忆失败不影响跳转 */
  }
}
