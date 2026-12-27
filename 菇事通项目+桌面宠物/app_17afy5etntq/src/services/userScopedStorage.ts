/**
 * 按用户隔离的 localStorage 存储
 *
 * 背景：此前所有用户的业务数据共用同一批 localStorage key（如
 * stage_piecework_records / hrm_employee_data），同机切换用户会互相串数据。
 *
 * 方案：登录用户读写统一走 `mogu_u{userId}_{base}` 前缀 key，
 * 未登录（游客）沿用原始 key。每次登录都会把旧版共享 key 中用户尚缺的
 * 数据迁移到该用户的独立 key 下（幂等，绝不覆盖已有数据）。
 *
 * 注意：本模块直接解析会话 JSON（不 import authService），
 * 避免 authService → userStorageManager → 本模块 → authService 的循环依赖；
 * 键名从 sessionKey 取（该文件无任何业务依赖，不会引入循环）。
 */

import { SESSION_STORAGE_KEY } from './sessionKey';
import { getOpsViewTarget, opsViewKeyPrefix } from './opsView';

const SESSION_KEY = SESSION_STORAGE_KEY;

/** 需要按用户隔离的业务 localStorage key（旧版共享 key 名） */
export const USER_SCOPED_KEYS = [
  'stage_piecework_records',
  'hrm_employee_data',
  'hrm_talent_data',
  'mogu_offline_operation_logs',
  'mogu_user_operations_cache',
  // 产能数据三页「表头自定义设置」（task2）
  'piecework_col_visibility',
  'production_analysis_col_visibility',
  'room_production_col_visibility',
  'room_production_custom_columns',
  // 厂房育室产能手动输入数据（task2 v0.1.998 一并同步）
  'room_production_extra_col_name',
  'room_production_extra_col_values',
  'room_production_custom_col_values',
  // task3：三页列名映射 + 两页自定义列（含数值表）
  'piecework_col_renames',
  'piecework_custom_columns',
  'piecework_custom_col_values',
  'production_analysis_col_renames',
  'production_analysis_custom_columns',
  'production_analysis_custom_col_values',
  'room_production_col_renames',
  // task5：数据核对页绩效核算设置（结算月份 + 两个绩效单价）
  'performance_calc_settings',
  // 2026-09-18 优化迭代：年度计划 / 补贴核算 / 生育室管理卡（PRD §4 数据契约）
  'shuangbaogu_harvest_plan',   // 双孢菇年度采收计划
  'lr_bagging_plan',            // 鹿茸菇年度装袋计划
  'lr_sojun_plan',              // 鹿茸菇年度搔菌计划
  'lr_harvest_plan',            // 鹿茸菇年度采收计划
  // 2026-09-20 迭代：装袋计划改为「每日装袋量」驱动（新 key，按年存每日量）；
  // 旧 key lr_bagging_plan（年度总量口径）保留登记，历史数据留存不删
  'lr_bagging_daily_plan',      // 鹿茸菇每日装袋量（装袋计划反推基准）
  // 2026-11-06 新增：搔菌 / 采收「当月总计划」手动设定（按月存，key 见 services/monthPlanManual.ts）
  'lr_month_plan_manual',
  'subsidy_calc_settings',      // 产能补贴核算设置（梯次 + 一期系数）
  'production_room_cards',      // 生育室管理卡（36 间全量）
  // 2026-09-20 迭代 R2.3：人工成本月度录入（监测看板-数字化一览，user 隔离）
  'monitor_labor_cost_monthly',
  // 2026-10-13 新增：待完成任务备忘录（鹿茸菇生产部，用户录入业务数据，user 隔离）
  'task_memo_items',
  // 2026-12-12 新增：双孢菇生产部任务备忘录（与鹿茸菇各自一份，user 隔离互不可见）
  'bsm_task_memo_items',
  // 2026-12-12 新增：干菇每日烘干产量（人工录入，暂无系统数据源）
  'dry_output_daily',
  // 2026-12-27 新增：双孢菇生产部「产能数据」（采菇工计件工资）配置与录入
  //   params / worker_meta / warehouse / month_override / col_visibility = 配置与元数据；
  //   manual_cols = 工资表手工列（Q–T + 备注），属用户录入业务数据（走本地优先合并）
  'bsm_piecework_params',
  'bsm_piecework_worker_meta',
  'bsm_piecework_warehouse',
  'bsm_piecework_month_override',
  'bsm_piecework_manual_cols',
  'bsm_piecework_col_visibility',
  // 2026-12-27 新增：新人政策设置 + 按人修正（转正状态 / 政策内状态）
  'bsm_piecework_newhire_policy',
  'bsm_piecework_newhire_overrides',
  // 2026-12-06 新增：耗材申购「归属申购」选项（条目与图片走独立 IndexedDB，不在此列）
  'purchase_request_categories',
  // 2026-10-14 新增：绩效设置（节假日/满勤/集体停产日期）+ 绩效考核扣除记录
  'perf_holiday_settings',
  'perf_full_attendance_settings',
  'perf_stop_dates',
  'perf_deduction_records',
  // 2026-10-21 新增：班长绩效设置（每月最多 10 组，纯配置项）
  'perf_team_leader_bonus',
  // 2026-12-21 新增：满勤评优（规则、人员归类、处罚 / 异常台账、评议分数）
  'attendance_reward_v1',
  // 2026-11-22 新增：人员薪资强制设定（计时出勤日期 / 班组长日期，按月按人）
  'linggu_duty_ranges',
  // 2026-12-07 新增：临时班/组长任职（临时部门 + 起止时间 + 系数）
  'linggu_temporary_leaders',
  // 2026-12-08 新增：企业通知 · 公告（编辑 / 发布 / 下线，随备份同步）
  'company_notices',
  // 2026-10-14 新增：总工资核算自定义列（列定义 + 列数值）
  'total_wage_custom_columns',
  'total_wage_custom_col_values',
  // 2026-10-17 新增：鹿茸菇生产部「人员信息」表头设置（列顺序/显隐/列名）
  'personnel_employee_columns',
  // 2026-10-17 新增：HRM「员工管理 / 意向人才库」表头设置（列顺序/显隐/列名）
  'hrm_employee_columns',
  'hrm_talent_columns',
  // 2026-10-17 新增：HRM 部门候选（自定义/新增部门、导入自动登记的部门）
  'hrm_departments',
  // 2026-10-17 新增：HRM 列表排序（部门顺序 + 部门内人员顺序，纯配置项）
  'hrm_department_order',
  'hrm_department_member_order',
] as const;

// 注意：跨用户只读缓存 key（ro_cache_stage_piecework / ro_cache_capacity_data）
// 【故意不登记】在本清单中——它们是字面 key、非 user scope 的只读快照，
// 不参与用户备份（userDataBackup）/ 恢复（useDataRestoreListener）/ 重置清理
//（userDataReset.clearLocalUserData 已显式排除 ro_cache_ 前缀）。

/** 从 localStorage 会话中直接读取当前用户 id（不依赖 authService，避免循环依赖） */
export function readSessionUserId(): number | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as { user?: { id?: number }; expiresAt?: string };
    // 2026-XX 离线门禁改造：会话记录存在即归属该用户（过期不再视为未登录）。
    // 过期会话的存储空间（IndexedDB 分库 / localStorage 前缀）仍属该用户，
    // 「离线过期宽限模式」依赖本归属才能读到自己的数据；删除会话只发生在
    // 显式 logout() 与远程 401 路径，届时记录已不存在 → 自然回游客空间。
    const id = session.user?.id;
    return typeof id === 'number' ? id : null;
  } catch {
    return null;
  }
}

/**
 * 获取按用户隔离的实际存储 key
 * 登录用户：mogu_u{userId}_{base}；未登录：原始 key
 */
export function getUserScopedKey(baseKey: string): string {
  // 2026-12-20：程序运维「只读查看指定用户」期间，localStorage 全部重定向到隔离空间
  const opsTarget = getOpsViewTarget();
  if (opsTarget) return `${opsViewKeyPrefix(opsTarget.userId)}${baseKey}`;
  const userId = readSessionUserId();
  return userId != null ? `mogu_u${userId}_${baseKey}` : baseKey;
}

/**
 * 迁移：把旧版共享 key 的数据复制到当前用户的独立 key 下
 *
 * 2026-09-29 修复：去掉一次性 flag（mogu_lsmigrated_u{uid}），改为每次登录都执行——
 * 幂等性由「仅当用户 key 不存在且旧 key 有值时才复制」保证，绝不覆盖用户已有数据。
 * 这样即使用户曾以游客/过期会话态在共享 key 上写入过数据，重新登录后也能被迁回。
 */
export async function migrateLegacyKeysForUser(userId: number): Promise<void> {
  if (userId == null) return;
  try {
    for (const base of USER_SCOPED_KEYS) {
      const scopedKey = `mogu_u${userId}_${base}`;
      if (localStorage.getItem(scopedKey) != null) continue; // 用户已有数据，不覆盖
      const legacy = localStorage.getItem(base);
      if (legacy != null) {
        localStorage.setItem(scopedKey, legacy);
      }
    }
  } catch { /* 迁移失败不阻塞登录流程 */ }
}
