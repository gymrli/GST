/**
 * 监测看板 / 数字化管理页 共享快照 Hook（2026-09-21 迭代）
 *
 * 自 ProductionMonitorPage 抽取的快照构建逻辑（settingsTick 订阅 +
 * ro_cache 桥接 + 本地打包回退），两页共用同一份实现，避免复制两份漂移：
 *   - 编辑者/文员端：本地打包 loadLocalStagePieceworkSnapshot()（纯 localStorage 读取，
 *     settingsTick 变化（设置改动/「下载数据」还原）时重算）；
 *   - 只读角色（lr_manager / boos_oa）：ro_cache 桥接快照（useReadonlyBridge），
 *     bridgeSnapshot 变化（刷新控件/静默获取成功）时事件驱动重算。
 *
 * 合并口径与原实现逐行一致：桥接快照存在则优先使用，否则回退本地打包。
 */

import { useCallback, useMemo, useState } from 'react';
import { loadLocalStagePieceworkSnapshot, type IStagePieceworkSnapshot } from './monitorStats';
import {
  shouldUseBridgeData,
  useReadonlyBridge,
  formatFetchedAt,
  type StagePieceworkPayload,
} from './readonlyDataBridge';
import { usePageActivation } from '@/hooks/usePageActive';
import { useDataRestoreListener } from '@/hooks/useDataRestoreListener';

/** useMonitorSnapshot 的返回（snapshot 为核心；其余供页头桥接状态展示/提示使用） */
export interface IMonitorSnapshotState {
  /** 阶段计件快照（本地打包与 ro_cache 快照统一形状），供统计/区块同口径取数 */
  snapshot: IStagePieceworkSnapshot;
  /** 当前角色是否走 ro_cache 桥接（只读角色 / Boos-OA） */
  useBridge: boolean;
  /** 原始桥接快照（只读角色用；编辑者恒为 null） */
  bridgeSnapshot: ReturnType<typeof useReadonlyBridge>['snapshot'];
  /** 手动刷新桥接快照（页头「刷新」控件） */
  refreshBridge: () => Promise<void>;
  /** 桥接刷新中标记 */
  bridgeLoading: boolean;
  /** 只读快照数据截至时间标签（MM-DD HH:mm；非桥接恒为空串） */
  fetchedAtLabel: string;
  /** 文员端最近一次上传时间标签（快照 serverUploadedAt；缺失为空串） */
  uploadedAtLabel: string;
  /** 桥接模式下快照缺失或阶段计件部分为空（页面据此显式提示，不静默降级） */
  bridgePayloadMissing: boolean;
}

/**
 * 监测看板 / 数字化管理页 共享快照 Hook
 *
 * 返回的 snapshot 形状即 IStagePieceworkSnapshot（roomCards / laborCostMonthly /
 * baggingDailyPlan 均随快照分发），消费方无须再各自打包。
 */
export function useMonitorSnapshot(): IMonitorSnapshotState {
  /**
   * 设置项变更计数器。
   *
   * 鹿茸菇装袋/接种/搔菌入库/烘干入库都取自 localStorage 里的阶段计件设置
   * （每日默认产量、综合烘干率、鲜菇采收记录），这些值不在 React 状态树里。
   * 若不在设置被改动、或「下载数据」还原后重新计算，看板会一直显示旧值（常见表现为 0）。
   */
  const [settingsTick, setSettingsTick] = useState(0);
  const bumpSettingsTick = useCallback(() => setSettingsTick((n) => n + 1), []);
  useDataRestoreListener(bumpSettingsTick);


  // ===== 只读数据桥接（lr_manager / bsm_manager / boos_oa 走 ro_cache 快照） =====
  const useBridge = shouldUseBridgeData('stage_piecework');
  const { snapshot: bridgeSnapshot, refresh: refreshBridge, loading: bridgeLoading } = useReadonlyBridge('stage_piecework');
  const fetchedAtLabel = useBridge ? formatFetchedAt('stage_piecework') : '';

  // 2026-11-06 Keep-Alive：页面不再随路由卸载，从后台切回时重新取数 ——
  //   · 本地打包（编辑者）：settingsTick 自增，重新读取 localStorage 里的阶段计件设置
  //     （每日默认产量 / 烘干率 / 装袋计划 / 月度手动计划都可能已被其它页面改过）；
  //   · 只读桥接（lr_manager / boos_oa）：顺手拉一次 ro_cache 快照，避免长期停留在旧数据。
  const handlePageReactivate = useCallback(() => {
    bumpSettingsTick();
    if (useBridge) void refreshBridge();
  }, [bumpSettingsTick, useBridge, refreshBridge]);
  usePageActivation(handlePageReactivate);

  // 文员端最近一次上传快照时间（snapshot.serverUploadedAt，ISO → MM-DD HH:mm；缺失不显示）
  const uploadedAtLabel = useMemo(() => {
    const iso = bridgeSnapshot?.serverUploadedAt;
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }, [bridgeSnapshot]);

  // 快照合并：桥接 payload 存在则优先（只读角色），否则本地打包（settingsTick 驱动重算）
  const snapshot = useMemo<IStagePieceworkSnapshot>(() => {
    if (useBridge) {
      const payload = bridgeSnapshot?.payload as StagePieceworkPayload | undefined;
      if (payload) return payload;
    }
    return loadLocalStagePieceworkSnapshot();
  }, [useBridge, bridgeSnapshot, settingsTick]);

  // 桥接数据缺失判定（2026-09-19 迭代：显式提示而非静默降级）
  const bridgePayloadMissing = useBridge
    && (!bridgeSnapshot || (bridgeSnapshot?.payload as StagePieceworkPayload | undefined)?.stagePieceworkRecords?.length === 0);

  return {
    snapshot,
    useBridge,
    bridgeSnapshot,
    refreshBridge,
    bridgeLoading,
    fetchedAtLabel,
    uploadedAtLabel,
    bridgePayloadMissing,
  };
}
