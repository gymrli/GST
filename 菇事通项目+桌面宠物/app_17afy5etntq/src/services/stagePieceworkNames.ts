/**
 * 阶段计件分区（前段/后段子页卡）名称自定义服务
 *
 * 需求（2026-09-29）：前段/后段的分页分区名称支持用户自定义，
 * 默认名沿用 STAGE_PIECEWORK_CONFIGS（第一阶段计件/第二阶段计件/第三阶段计件/
 * 鲜菇采收计件/烘干包装计件/鲜菇包装计件）。
 *
 * 存储：localStorage `stage_piecework_tab_names`（user 作用域，与业务设置同模式），
 * 已在 userDataBackup.BACKUP_ITEMS 登记（dataType: stage_piecework_tab_names，
 * isSettings: true）——随上传/下载/备份包同步。
 *
 * 生效面（显示层用 displayName 取名，配置 label 仅作默认值）：
 *   - 阶段计件页前段/后段子页卡（StageProductionPage）
 *   - 月度计件预览总表阶段页卡 + Excel 导出标题（MonthlySummaryTable）
 *   - 岗位设置弹窗阶段卡标题 + 分区名称编辑区（PositionPriceSettings）
 *   - 计件表跨阶段重复提示（StagePieceworkTable）
 *   - 监测看板前段成本/人工成本部门行（FrontCostSection / LaborCostSection）
 *
 * 通知机制：保存后派发 STAGE_NAMES_CHANGED_EVENT；还原数据后
 * （mogu-local-data-restored）同样重读，hook 订阅两个事件刷新。
 */

import { useCallback, useEffect, useState } from 'react';
import {
  STAGE_PIECEWORK_CONFIGS,
  getAllStagePieceworkConfigs,
  isCustomStageZoneKey,
  loadCustomStageZones,
  CUSTOM_ZONES_CHANGED_EVENT,
  type IStagePieceworkConfig,
  type StageKey,
} from '@/data/stagePiecework';
import { getUserScopedKey } from './userScopedStorage';

/** localStorage 基础键（登录用户实际为 mogu_u{uid}_stage_piecework_tab_names） */
export const STAGE_PIECEWORK_NAMES_KEY = 'stage_piecework_tab_names';

/** 分区名称变化事件（同标签页） */
export const STAGE_NAMES_CHANGED_EVENT = 'mogu-stage-piecework-names-changed';

/** 自定义名称表：key → 名称；未提供的 key 回退默认 label */
export type StagePieceworkNames = Partial<Record<StageKey, string>>;

/** 合法分区 key（内置分区 或 自定义分区 key） */
function isKnownStageKey(key: string): boolean {
  if (STAGE_PIECEWORK_CONFIGS.some(c => c.key === key)) return true;
  // 自定义分区：只要该分区仍存在即合法（删除分区后其残留名称自然失效）
  return isCustomStageZoneKey(key) && loadCustomStageZones().some(z => z.key === key);
}

/** 读取自定义分区名称（坏数据一律回退空表，绝不抛错） */
export function loadStagePieceworkNames(): StagePieceworkNames {
  try {
    const raw = localStorage.getItem(getUserScopedKey(STAGE_PIECEWORK_NAMES_KEY));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: StagePieceworkNames = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (isKnownStageKey(k) && typeof v === 'string' && v.trim()) {
        out[k as StageKey] = v.trim();
      }
    }
    return out;
  } catch {
    return {};
  }
}

/** 保存自定义分区名称（空字符串/纯空白 = 恢复该分区默认名） */
export function saveStagePieceworkNames(names: StagePieceworkNames): void {
  const clean: StagePieceworkNames = {};
  for (const [k, v] of Object.entries(names)) {
    if (isKnownStageKey(k) && typeof v === 'string' && v.trim()) {
      clean[k as StageKey] = v.trim();
    }
  }
  try {
    localStorage.setItem(getUserScopedKey(STAGE_PIECEWORK_NAMES_KEY), JSON.stringify(clean));
  } catch { /* 存储失败不阻塞 UI */ }
  try {
    window.dispatchEvent(new CustomEvent(STAGE_NAMES_CHANGED_EVENT));
  } catch { /* ignore */ }
}

/** 清空全部自定义（一键恢复默认名） */
export function clearStagePieceworkNames(): void {
  try {
    localStorage.removeItem(getUserScopedKey(STAGE_PIECEWORK_NAMES_KEY));
  } catch { /* ignore */ }
  try {
    window.dispatchEvent(new CustomEvent(STAGE_NAMES_CHANGED_EVENT));
  } catch { /* ignore */ }
}

/** 取分区显示名：自定义名优先，否则默认 label（含自定义分区），兜底 key 本身 */
export function getStageDisplayName(key: StageKey, names: StagePieceworkNames): string {
  const custom = names[key];
  if (typeof custom === 'string' && custom.trim()) return custom.trim();
  // 2026-11-12：自定义分区也走全量配置，避免显示成 custom_1731... 的内部 key
  return getAllStagePieceworkConfigs().find((c) => c.key === key)?.label ?? String(key);
}

/**
 * React hook：订阅分区名称变化（本页修改 / 其他标签页 / 数据还原后），
 * 返回 { names, displayName }。displayName(key) 恒有返回值。
 */
export function useStagePieceworkNames(): {
  names: StagePieceworkNames;
  displayName: (key: StageKey) => string;
} {
  const [names, setNames] = useState<StagePieceworkNames>(() => loadStagePieceworkNames());

  useEffect(() => {
    const reload = () => setNames(loadStagePieceworkNames());
    window.addEventListener(STAGE_NAMES_CHANGED_EVENT, reload);
    // 自定义分区增删后，残留名称的合法性会变化 → 重读
    window.addEventListener(CUSTOM_ZONES_CHANGED_EVENT, reload);
    // 数据还原（上传/下载/备份包导入）后分区名称可能被覆盖，重读
    window.addEventListener('mogu-local-data-restored', reload);
    // 跨标签页同步（localStorage 变化）
    const storageHandler = (e: StorageEvent) => {
      if (e.key === null || e.key === getUserScopedKey(STAGE_PIECEWORK_NAMES_KEY) || e.key === STAGE_PIECEWORK_NAMES_KEY) {
        reload();
      }
    };
    window.addEventListener('storage', storageHandler);
    return () => {
      window.removeEventListener(STAGE_NAMES_CHANGED_EVENT, reload);
      window.removeEventListener(CUSTOM_ZONES_CHANGED_EVENT, reload);
      window.removeEventListener('mogu-local-data-restored', reload);
      window.removeEventListener('storage', storageHandler);
    };
  }, []);

  const displayName = useCallback(
    (key: StageKey) => getStageDisplayName(key, names),
    [names],
  );

  return { names, displayName };
}

/**
 * 全量分区配置 hook（2026-11-12）：内置 6 个分区 + 自定义分区。
 * 订阅 自定义分区变更 / 分区名称变更 / 数据还原 / 跨标签页 事件实时刷新。
 * 供阶段计件页页签、岗位设置、月度总表等遍历点使用。
 */
export function useAllStagePieceworkConfigs(): IStagePieceworkConfig[] {
  const [configs, setConfigs] = useState<IStagePieceworkConfig[]>(() => getAllStagePieceworkConfigs());
  useEffect(() => {
    const reload = () => setConfigs(getAllStagePieceworkConfigs());
    window.addEventListener(CUSTOM_ZONES_CHANGED_EVENT, reload);
    window.addEventListener(STAGE_NAMES_CHANGED_EVENT, reload);
    window.addEventListener('mogu-local-data-restored', reload);
    return () => {
      window.removeEventListener(CUSTOM_ZONES_CHANGED_EVENT, reload);
      window.removeEventListener(STAGE_NAMES_CHANGED_EVENT, reload);
      window.removeEventListener('mogu-local-data-restored', reload);
    };
  }, []);
  return configs;
}
