import { useEffect } from 'react';
import { LOCAL_DATA_RESTORED_EVENT } from '@/services/userDataBackup';
import { bumpDataRevision } from '@/services/dataRevision';

/**
 * 数据还原（下载数据）订阅钩子
 *
 * 「上传/下载数据」的下载侧会直接改写底层存储（IndexedDB + localStorage），
 * 同标签页不会触发原生 storage 事件，各页面的内存态因此不会自动更新。
 *
 * 本钩子在下载还原完成后调用传入的 reload 回调，让页面把最新数据重新读进内存。
 * 同时监听原生 storage 事件（跨标签页场景）。
 *
 * @param reload 重新从存储加载数据的回调（通常是页面里的 refresh）
 * @param deps   可选依赖，透传给 effect
 */
export function useDataRestoreListener(reload: () => void, deps: unknown[] = []): void {
  useEffect(() => {
    const handleRestored = () => {
      // 广播数据修订号：独立窗口（人员出勤查询 / 任务备忘录）据此重读存储层数据
      bumpDataRevision();
      try {
        reload();
      } catch {
        /* 单个订阅者的重载失败不应影响其他订阅者 */
      }
    };

    const handleStorage = (e: StorageEvent) => {
      // 只关心本地业务数据的整体替换（同标签页合成事件 key 命中时 newValue 为空串）。
      // 命中范围包含阶段计件记录及其设置项（岗位单价/默认人员、每日默认产量、烘干率、采收组别）。
      const RESTORE_KEY_HINTS = [
        'stage_piecework_records',
        'stage_position_prices',
        'stage_position_prices_by_month',
        'stage_piecework_default_quantities',
        'stage_drying_rates',
        'stage_harvest_groups',
        // 2026-12-17：鲜菇采收 A/B 分组制度开关（还原后各页按新开关重算）
        'stage_harvest_ab_split_enabled',
        // 2026-12-19：阶段计件设置补齐（已删除岗位 / 产量计件单位 / 搔菌小组配置与默认组员）
        'stage_position_removed',
        'stage_entry_units',
        'stage_phase3_scratch_groups',
        'stage_zone_groups',
        'stage_custom_zones',
        'stage_piecework_tab_names',
        'stage_team_leader_settings',
        'stage_employee_perf_settings',
        'stage_piecework_custom_units',
        'stage_wage_formula_mode',
        'stage_wage_formula_version',
        'stage_wage_calc_mode',
        'stage_phase3_group_day_yield_mode',
        'hrm_employee_data',
        'hrm_talent_data',
        // 产能数据三页「表头自定义设置」（task2）
        'col_visibility',
        'room_production_custom_columns',
        // task3：三页列名映射 + 两页自定义列（含数值表）
        'col_renames',
        'custom_columns',
        'custom_col_values',
        // v0.1.998 漏注册修复：切根列名跨标签页还原后不重读
        'extra_col_name',
      ];
      if (e.key && RESTORE_KEY_HINTS.some((hint) => e.key!.includes(hint))) {
        handleRestored();
      }
    };

    window.addEventListener(LOCAL_DATA_RESTORED_EVENT, handleRestored);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(LOCAL_DATA_RESTORED_EVENT, handleRestored);
      window.removeEventListener('storage', handleStorage);
    };
  }, [reload, ...deps]);
}
