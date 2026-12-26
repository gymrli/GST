import { useCallback, useState } from 'react';

/**
 * 模块级重算令牌（2026-12-17）
 *
 * 配合 `ModuleRefreshButton` 使用：用户点「刷新」时把 tick +1，
 * 让本页「按当前记录派生」的 useMemo / 派生缓存重新跑一遍。
 *
 * 设计约束：
 *   - tick 只参与**派生计算**的依赖，不进入任何持久化 / 上传链路；
 *   - 不调用任何 `set*Records`，因此刷新前后原始数据逐字段一致；
 *   - 页面若有自己的缓存（如智能考勤的员工级 row 缓存），在 refresh 里一并清空。
 *
 * 用法：
 *   const { tick, refresh } = useModuleRefresh();
 *   const rows = useMemo(() => buildRows(records), [records, tick]);
 *   <ModuleRefreshButton moduleLabel="工资核算" onRefresh={refresh} />
 */
export function useModuleRefresh(): { tick: number; refresh: () => void } {
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => {
    setTick((v) => v + 1);
  }, []);
  return { tick, refresh };
}
