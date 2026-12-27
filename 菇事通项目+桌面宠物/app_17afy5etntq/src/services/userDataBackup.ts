/**
 * 用户数据备份服务
 *
 * 提供手动上传/下载用户核心数据至公网服务器的能力。
 *
 * 公网服务器地址：统一由 serverApi.getServerBaseUrl() 决定
 * （默认 https://api.liyuancan.cn，桌面端可在 Tailscale / Funnel 通道间自动切换），
 * 本文件不再持有任何写死域名。
 *
 * 上传内容：
 *   - IndexedDB 业务数据：员工、考勤、计件、配置、双孢菇数据
 *   - localStorage 业务数据：阶段计件、HRM 人才库/员工库
 *   - 操作历史：离线日志队列 + 本地缓存的操作记录
 *
 * 下载内容：
 *   - 从公网服务器拉取该用户的所有操作记录
 *   - 从公网服务器拉取该用户的业务数据快照并恢复到本地（按存储类型分发）
 *
 * 存储类型：
 *   - 'indexeddb'：原业务使用 IndexedDB 持久化的表（适配器走 storageAdapter）
 *   - 'localstorage'：原业务使用 localStorage 同步访问的表（直接读写 key）
 *
 * 数据变更检测：
 *   - 上传前计算每项数据的哈希值，与上次上传的哈希对比
 *   - 未改动的数据跳过上传，减少网络传输和服务器存储压力
 *   - 哈希记录按用户维度存储，不同用户互不干扰
 */

import { getClientId } from './clientIdentity';
import { getCurrentUser, getCurrentUserId, getCurrentUsername } from './authService';
import {
  fetchWithTimeout,
  checkHealthWithCache,
  getServerBaseUrl,
  getServerDisplayAddress,
  getMirrorBaseUrl,
  switchServerBaseOnFailure,
} from './serverApi';
import { getStorageAdapter, type StorageAdapter } from './storageAdapter';
import { markServerReachable } from './netStatus';
import { getOfflineQueueSize } from './operationLog';
import { getUserScopedKey } from './userScopedStorage';
import { guardWrite } from './readonlyMode';
import {
  isCompressedKeyAllowed,
  parseStoredJson,
  readJsonValue,
  writeCompressedJson,
} from './localJsonStorage';
import {
  fetchReadonlySnapshot,
  currentBridgeRole,
  formatFetchedAt,
  type ReadonlyKind,
} from './readonlyDataBridge';
import { mergeBusinessPayload, mergeRecordArraysLocalFirst, computeEliminatedRisk } from './dataMerge';
import {
  loadPurchaseCatalog,
  loadPurchaseItems,
  savePurchaseCatalog,
  savePurchaseItems,
  type IPurchaseCatalogItem,
  type IPurchaseItem,
} from '@/data/purchaseRequest';

/** 备份项的存储类型 */
type StoreStorageType = 'indexeddb' | 'localstorage';

/** 备份项配置：一张表 = 一项 */
interface BackupItem {
  /** 业务表名（同步 server side 已约定） */
  dataType: string;
  /** 实际存储类型 */
  storage: StoreStorageType;
  /** localStorage 类型时使用的 key（从哪儿读 / 写到哪儿） */
  localStorageKey?: string;
  /**
   * localStorage 键的作用域（默认 'user'）：
   *   - 'user'  ：业务侧用 getUserScopedKey 读写（mogu_u{userId}_{key}）
   *   - 'global'：业务侧直接用原始 key 读写（全设备共用，如阶段计件设置）
   * 备份/还原必须与业务侧读写方式一致，否则还原后业务读不到。
   */
  localStorageScope?: 'user' | 'global';
  /**
   * localStorage 值是否为「原始字符串」（默认 false=JSON）。
   * 部分设置项（如 stage_wage_formula_mode 存 'v1'/'v2'）业务侧直接写裸字符串，
   * 若按 JSON 解析会抛错、还原时又会被加上引号，导致业务读不到。
   */
  localStorageRaw?: boolean;
  /** 是否为设置类（对象/配置，结果提示里不显示「N 条」） */
  isSettings?: boolean;
}

/** data_type → 中文标签（上传进度/失败提示用） */
const DATA_TYPE_LABELS: Record<string, string> = {
  employees: '人员信息',
  attendance_records: '考勤记录',
  piecework_records: '计件记录',
  mushroom_config: '菇类配置',
  shift_config: '班次配置',
  room_production_config: '育室产能配置',
  number_config: '编号设置',
  bsm_employees: '双孢菇人员',
  bsm_attendance_records: '双孢菇考勤',
  stage_position_prices: '岗位单价设置',
  // 2026-12-06 新增：耗材申购（条目 + 参考图片 dataURL 一并备份）
  purchase_materials: '耗材申购',
  purchase_catalog: '耗材物资库',
  purchase_request_categories: '耗材申购归属选项',
  stage_position_prices_by_month: '岗位单价（按月版本）',
  stage_piecework_default_quantities: '每日默认产量',
  stage_drying_rates: '综合烘干率',
  stage_harvest_groups: '采收组别设置',
  // 2026-12-19 新增：阶段计件设置补齐（已删除岗位记录 / 产量计件单位 / 搔菌小组配置与默认组员）
  stage_position_removed: '已删除岗位记录',
  stage_entry_units: '产量计件单位（袋/框）',
  stage_phase3_scratch_groups: '搔菌小组配置（小组默认人员）',
  // 2026-12-17 新增：鲜菇采收 A/B 分组制度开关（默认关闭）
  stage_harvest_ab_split_enabled: '鲜菇采收A/B分组制度开关',
  stage_piecework_custom_units: '自定义计件单位',
  stage_wage_formula_mode: '工资公式模式',
  stage_wage_formula_version: '公式版本设置',
  stage_wage_calc_mode: '计件算法设置',
  // 2026-11-29 新增：侧边栏功能模块排序记忆（随备份包导出/导入）
  nav_order: '侧边栏模块排序',
  piecework_col_visibility: '员工计件表头设置',
  production_analysis_col_visibility: '产能集成表头设置',
  room_production_col_visibility: '厂房产能表头设置',
  room_production_custom_columns: '厂房产能自定义列',
  room_production_extra_col_name: '厂房产能切根列名',
  room_production_extra_col_values: '厂房产能切根数值',
  room_production_custom_col_values: '厂房产能自定义列数值',
  piecework_col_renames: '员工计件列名映射',
  piecework_custom_columns: '员工计件自定义列',
  piecework_custom_col_values: '员工计件自定义列数值',
  production_analysis_col_renames: '产能集成列名映射',
  production_analysis_custom_columns: '产能集成自定义列',
  production_analysis_custom_col_values: '产能集成自定义列数值',
  room_production_col_renames: '厂房产能列名映射',
  // task5：数据核对页绩效核算设置
  performance_calc_settings: '绩效核算设置',
  finished_product_storage: '成品入库',
  monitor_labor_cost_monthly: '人工成本月度录入',
  lr_bagging_daily_plan: '每日装袋量（装袋计划）',
  lr_month_plan_manual: '搔菌/采收当月总计划（手动）',
  stage_piecework_tab_names: '阶段计件分区名称',
  stage_custom_zones: '阶段计件自定义分区',
  stage_zone_groups: '阶段计件分区小组配置',
  stage_phase3_day_yield_mode: '第三阶段共享/独立产量（按天）',
  // 2026-10-04 增量：总工资核算 v2 新增项
  total_wage_columns_v2: '总工资核算列配置',
  total_wage_gender_overrides: '总工资性别设定',
  total_wage_full_attendance_bonus: '满勤绩效（元）',
  total_wage_piece_bonus: '计件绩效（元）',
  total_wage_holiday_bonus: '节假日绩效（元）',
  total_wage_linggu_timed_days: '鹿茸菇计时出勤（天）',
  total_wage_linggu_timed_hours: '鹿茸菇计时（小时）',
  total_wage_linggu_attendance_pay: '鹿茸菇出勤（元）',
  total_wage_linggu_timed_pay: '鹿茸菇计时（元）',
  linggu_timed_calc_settings: '包月计时核算设定',
  linggu_timed_calc_configs: '包月计时出勤范围',
  linggu_duty_ranges: '人员薪资强制设定（计时/班组长日期）',
  linggu_temporary_leaders: '临时班/组长任职',
  // 2026-12-08 新增：企业通知 · 公告（编辑 / 发布 / 下线）
  company_notices: '企业通知公告',
  total_wage_shuangbao_attendance_days: '借调出勤（天）',
  total_wage_shuangbao_attendance_pay: '借调出勤（元）',
  stage_team_leader_settings: '班/组长设置',
  stage_employee_perf_settings: '员工绩效设置',
  // 2026-10-13 新增：待完成任务备忘录（用户逐条录入，登记 isSettings 但走本地优先合并）
  task_memo_items: '待完成任务备忘录',
  // 2026-12-12 新增：双孢菇生产部任务备忘录（与鹿茸菇各自一份，互不覆盖）
  bsm_task_memo_items: '待完成任务备忘录（双孢菇）',
  // 2026-12-12 新增：干菇每日烘干产量（人工按天录入，六类等级 kg）
  dry_output_daily: '干菇每日烘干产量',
  // 2026-10-14 增量：绩效设置 / 绩效考核扣除 / 总工资自定义列
  perf_holiday_settings: '节假日绩效设置',
  perf_full_attendance_settings: '满勤判定设置',
  perf_stop_dates: '集体停产日期',
  perf_deduction_records: '绩效考核扣除记录',
  // 2026-10-21 新增：管理绩效设置（每月最多 10 组，纯配置项）
  perf_team_leader_bonus: '管理绩效设置',
  attendance_reward_v1: '满勤评优',
  total_wage_custom_columns: '总工资核算自定义列',
  total_wage_custom_col_values: '总工资核算自定义列数值',
  // 2026-12-05 新增：非计件计时录入（绩效考核旁入口；小时计入鹿茸菇计时）
  total_wage_non_piece_timed: '非计件计时录入',
  // 2026-10-16 新增：项目实验室工作簿（实验区 / 多维表格；用户录入业务数据，跨设备同步）
  project_lab_workbooks: '项目实验室工作簿',
  // 2026-11-12 新增：项目实验室「图形制作」（思维导图 / 组织架构图）
  project_lab_diagrams: '项目实验室图形',
  // 2026-10-17 新增：鹿茸菇生产部「人员信息」表头设置（列顺序/显隐/列名，纯配置项）
  personnel_employee_columns: '人员信息表头设置',
  // 2026-10-17 新增：HRM「员工管理 / 意向人才库」表头设置（纯配置项）
  hrm_employee_columns: '员工管理表头设置',
  hrm_talent_columns: '意向人才库表头设置',
  // 2026-10-17 新增：HRM 部门候选（自定义部门）
  hrm_departments: '部门设置',
  // 2026-10-17 新增：HRM 列表排序（部门顺序 / 部门内人员顺序，纯配置项）
  hrm_department_order: '部门排序',
  hrm_department_member_order: '部门内人员排序',
  // 2026-12-20 新增：AI 助手模型配置（密钥已按登录账号加密后落盘，随备份包跨设备恢复）
  ai_assistant_models: 'AI 助手模型配置',
  operation_logs: '操作日志',
};

function dataTypeLabel(dataType: string): string {
  return DATA_TYPE_LABELS[dataType] || dataType;
}

/** 对外暴露中文标签查询（备份包导入界面展示各 data_type 名称用） */
export function getDataTypeLabel(dataType: string): string {
  return dataTypeLabel(dataType);
}

/**
 * 需要备份的业务数据（按存储类型分组，避免修改业务侧读写代码）
 *
 *  - indexeddb 表：原业务代码使用 storageAdapter 持久化，备份路径继续读 IndexedDB
 *  - localstorage 表：原业务代码同步读写 localStorage（保留同步 API 给 UI），
 *                     备份路径直接读对应 key
 *
 *  **重要**：本表是「上报哪些数据」的真相源。新增业务数据时，必须同步在此登记。
 */
const BACKUP_ITEMS: BackupItem[] = [
  // ===== IndexedDB 表（鹿茸菇生产部 / 配置 / 综合） =====
  { dataType: 'employees',                  storage: 'indexeddb' },
  { dataType: 'attendance_records',         storage: 'indexeddb' },
  { dataType: 'piecework_records',          storage: 'indexeddb' },
  { dataType: 'mushroom_config',            storage: 'indexeddb' },
  { dataType: 'shift_config',               storage: 'indexeddb' },
  { dataType: 'room_production_config',     storage: 'indexeddb' },
  { dataType: 'number_config',              storage: 'indexeddb' },
  // 2026-12-06 新增：耗材申购（独立 IndexedDB 库 mogu_purchase_data；采集/还原走
  // data/purchaseRequest.ts 的专用读写，见 collectBusinessData / restoreBusinessPayload）
  { dataType: 'purchase_materials',         storage: 'indexeddb' },
  // 2026-12-06 新增：耗材物资库（常用申购清单，同在 mogu_purchase_data 的 'catalog' 键）
  { dataType: 'purchase_catalog',          storage: 'indexeddb' },
  // ===== IndexedDB 表（双孢菇生产部） =====
  { dataType: 'bsm_employees',              storage: 'indexeddb' },
  { dataType: 'bsm_attendance_records',     storage: 'indexeddb' },
  // v2 新增：双孢菇生产部产能/计件（当前为空数组，供未来业务写入）
  { dataType: 'bsm_piecework_records',      storage: 'indexeddb' },
  // 2026-12-27 新增：双孢菇产能数据（采菇工计件工资）配置与录入（user 作用域）
  //   manual_cols / warehouse / worker_meta 属「用户录入业务数据」，在 MERGEABLE_RECORD_DATA_TYPES 里走本地优先合并
  { dataType: 'bsm_piecework_params',        storage: 'localstorage', localStorageKey: 'bsm_piecework_params',        localStorageScope: 'user', isSettings: true },
  { dataType: 'bsm_piecework_worker_meta',   storage: 'localstorage', localStorageKey: 'bsm_piecework_worker_meta',   localStorageScope: 'user', isSettings: true },
  { dataType: 'bsm_piecework_warehouse',     storage: 'localstorage', localStorageKey: 'bsm_piecework_warehouse',     localStorageScope: 'user', isSettings: true },
  { dataType: 'bsm_piecework_month_override', storage: 'localstorage', localStorageKey: 'bsm_piecework_month_override', localStorageScope: 'user', isSettings: true },
  { dataType: 'bsm_piecework_manual_cols',   storage: 'localstorage', localStorageKey: 'bsm_piecework_manual_cols',   localStorageScope: 'user', isSettings: true },
  { dataType: 'bsm_piecework_col_visibility', storage: 'localstorage', localStorageKey: 'bsm_piecework_col_visibility', localStorageScope: 'user', isSettings: true },
  // 2026-12-27 新增：新人政策设置 + 按人修正（overrides 属用户逐人录入，走本地优先合并）
  { dataType: 'bsm_piecework_newhire_policy',    storage: 'localstorage', localStorageKey: 'bsm_piecework_newhire_policy',    localStorageScope: 'user', isSettings: true },
  { dataType: 'bsm_piecework_newhire_overrides', storage: 'localstorage', localStorageKey: 'bsm_piecework_newhire_overrides', localStorageScope: 'user', isSettings: true },
  // ===== localStorage 表（鹿茸菇阶段计件 - 同步访问） =====
  { dataType: 'stage_piecework_records',    storage: 'localstorage', localStorageKey: 'stage_piecework_records' },
  // ===== localStorage 设置（阶段计件设置：全局 key，与业务侧读写一致） =====
  // v0.1.997：这些设置此前完全没有备份，换设备/换浏览器登录后全部丢失，
  // 直接导致监测看板「鹿茸菇烘干入库」「搔菌入库」显示为 0，
  // 以及岗位单价/默认人员被重置为出厂默认值。
  { dataType: 'stage_position_prices',      storage: 'localstorage', localStorageKey: 'stage_position_prices',              localStorageScope: 'global', isSettings: true },
  // 2026-12-06 新增：岗位单价按月快照（重新设置单价不再改动历史月份的核算单价；换机/还原不丢）
  { dataType: 'stage_position_prices_by_month', storage: 'localstorage', localStorageKey: 'stage_position_prices_by_month',    localStorageScope: 'global', isSettings: true },
  { dataType: 'stage_piecework_default_quantities', storage: 'localstorage', localStorageKey: 'stage_piecework_default_quantities', localStorageScope: 'global', isSettings: true },
  { dataType: 'stage_drying_rates',         storage: 'localstorage', localStorageKey: 'stage_drying_rates',                   localStorageScope: 'global', isSettings: true },
  { dataType: 'stage_harvest_groups',       storage: 'localstorage', localStorageKey: 'stage_harvest_groups',                 localStorageScope: 'global', isSettings: true },
  // 2026-12-17 新增：鲜菇采收 A/B 分组制度开关（raw '1'/'0'；换机/还原后保持一致）
  { dataType: 'stage_harvest_ab_split_enabled', storage: 'localstorage', localStorageKey: 'stage_harvest_ab_split_enabled',    localStorageScope: 'global', localStorageRaw: true, isSettings: true },
  // 2026-12-03 新增：岗位/单价设置里维护的自定义计件单位名（全局设置，换机/还原后不丢）
  { dataType: 'stage_piecework_custom_units', storage: 'localstorage', localStorageKey: 'stage_piecework_custom_units',        localStorageScope: 'global', isSettings: true },
  { dataType: 'stage_wage_formula_mode',    storage: 'localstorage', localStorageKey: 'stage_wage_formula_mode',              localStorageScope: 'global', localStorageRaw: true, isSettings: true },
  { dataType: 'stage_wage_formula_version', storage: 'localstorage', localStorageKey: 'stage_wage_formula_version',           localStorageScope: 'global', localStorageRaw: true, isSettings: true },
  { dataType: 'stage_wage_calc_mode',       storage: 'localstorage', localStorageKey: 'stage_wage_calc_mode',                 localStorageScope: 'global', localStorageRaw: true, isSettings: true },
  // 2026-11-29 新增：侧边栏功能模块排序（全局设置；导出/导入备份包时一并读写）
  { dataType: 'nav_order',                  storage: 'localstorage', localStorageKey: 'nav_order_v1',                         localStorageScope: 'global', isSettings: true },
  // ===== localStorage 设置（产能数据表头自定义：user 作用域，跨设备同步） =====
  // v0.1.998：员工产能计件 / 产能数据集成 / 厂房育室产能三页的表头显隐与自定义列
  { dataType: 'piecework_col_visibility',   storage: 'localstorage', localStorageKey: 'piecework_col_visibility',             localStorageScope: 'user', isSettings: true },
  { dataType: 'production_analysis_col_visibility', storage: 'localstorage', localStorageKey: 'production_analysis_col_visibility', localStorageScope: 'user', isSettings: true },
  { dataType: 'room_production_col_visibility', storage: 'localstorage', localStorageKey: 'room_production_col_visibility',   localStorageScope: 'user', isSettings: true },
  { dataType: 'room_production_custom_columns', storage: 'localstorage', localStorageKey: 'room_production_custom_columns',   localStorageScope: 'user', isSettings: true },
  // v0.1.998：厂房育室产能手动输入数据一并同步（切根重量列名为裸字符串，数值为 JSON 表）
  { dataType: 'room_production_extra_col_name', storage: 'localstorage', localStorageKey: 'room_production_extra_col_name', localStorageScope: 'user', localStorageRaw: true, isSettings: true },
  { dataType: 'room_production_extra_col_values', storage: 'localstorage', localStorageKey: 'room_production_extra_col_values', localStorageScope: 'user', isSettings: true },
  { dataType: 'room_production_custom_col_values', storage: 'localstorage', localStorageKey: 'room_production_custom_col_values', localStorageScope: 'user', isSettings: true },
  // task3：三页列名映射 + 两页自定义列（含数值表，全部 JSON 非 raw）
  { dataType: 'piecework_col_renames', storage: 'localstorage', localStorageKey: 'piecework_col_renames', localStorageScope: 'user', isSettings: true },
  { dataType: 'piecework_custom_columns', storage: 'localstorage', localStorageKey: 'piecework_custom_columns', localStorageScope: 'user', isSettings: true },
  { dataType: 'piecework_custom_col_values', storage: 'localstorage', localStorageKey: 'piecework_custom_col_values', localStorageScope: 'user', isSettings: true },
  { dataType: 'production_analysis_col_renames', storage: 'localstorage', localStorageKey: 'production_analysis_col_renames', localStorageScope: 'user', isSettings: true },
  { dataType: 'production_analysis_custom_columns', storage: 'localstorage', localStorageKey: 'production_analysis_custom_columns', localStorageScope: 'user', isSettings: true },
  { dataType: 'production_analysis_custom_col_values', storage: 'localstorage', localStorageKey: 'production_analysis_custom_col_values', localStorageScope: 'user', isSettings: true },
  { dataType: 'room_production_col_renames', storage: 'localstorage', localStorageKey: 'room_production_col_renames', localStorageScope: 'user', isSettings: true },
  // task5：数据核对页绩效核算设置（结算月份 + 两个绩效单价，user 作用域 JSON）
  { dataType: 'performance_calc_settings', storage: 'localstorage', localStorageKey: 'performance_calc_settings', localStorageScope: 'user', isSettings: true },
  // 2026-09-18 优化迭代：生育室管理卡（36 间全量，user 作用域；随阶段计件快照分发给只读角色）
  { dataType: 'production_room_cards', storage: 'localstorage', localStorageKey: 'production_room_cards', localStorageScope: 'user', isSettings: true },
  // 2026-09-20 迭代 R2.3：人工成本月度录入（监测看板-数字化一览；user 作用域，
  // 与 production_room_cards 同模式随阶段计件快照分发给只读角色）
  { dataType: 'monitor_labor_cost_monthly', storage: 'localstorage', localStorageKey: 'monitor_labor_cost_monthly', localStorageScope: 'user', isSettings: true },
  // 2026-09-20 迭代：每日装袋量（装袋计划改为每日口径；user 作用域，
  // 与 monitor_labor_cost_monthly 同模式随阶段计件快照分发给只读角色）
  { dataType: 'lr_bagging_daily_plan', storage: 'localstorage', localStorageKey: 'lr_bagging_daily_plan', localStorageScope: 'user', isSettings: true },
  // 2026-11-06 新增：搔菌 / 采收当月总计划手动设定（user 作用域，用户录入的业务数据；
  // 与 lr_bagging_daily_plan 同模式随阶段计件快照分发给只读角色）
  { dataType: 'lr_month_plan_manual', storage: 'localstorage', localStorageKey: 'lr_month_plan_manual', localStorageScope: 'user', isSettings: true },
  // 2026-09-25 新增：借调核算（user 作用域；借调记录为用户录入业务数据，
  // 与 production_room_cards 同模式登记为可合并项；借出方/借用方全局设定为设置项）
  { dataType: 'production_lending_records', storage: 'localstorage', localStorageKey: 'production_lending_records', localStorageScope: 'user', isSettings: true },
  { dataType: 'production_lending_settings', storage: 'localstorage', localStorageKey: 'production_lending_settings', localStorageScope: 'user', isSettings: true },
  // 2026-09-25 新增：总工资核算页面设置（user 作用域，均为设置项）
  { dataType: 'total_wage_settings', storage: 'localstorage', localStorageKey: 'total_wage_settings', localStorageScope: 'user', isSettings: true },
  { dataType: 'total_wage_calc_modes', storage: 'localstorage', localStorageKey: 'total_wage_calc_modes', localStorageScope: 'user', isSettings: true },
  { dataType: 'total_wage_overtime_hours', storage: 'localstorage', localStorageKey: 'total_wage_overtime_hours', localStorageScope: 'user', isSettings: true },
  { dataType: 'total_wage_reward_penalties', storage: 'localstorage', localStorageKey: 'total_wage_reward_penalties', localStorageScope: 'user', isSettings: true },
  { dataType: 'total_wage_time_days', storage: 'localstorage', localStorageKey: 'total_wage_time_days', localStorageScope: 'user', isSettings: true },
  { dataType: 'total_wage_excluded', storage: 'localstorage', localStorageKey: 'total_wage_excluded', localStorageScope: 'user', isSettings: true },
  // 2026-10-04 增量：总工资核算 v2 —— 列配置 + 9 个人工列 + 性别强制设定补登记（架构 N3）
  // 注：9 个人工列为「用户录入业务数据」，登记 isSettings 但加入 MERGEABLE_RECORD_DATA_TYPES 走本地优先合并。
  { dataType: 'total_wage_columns_v2', storage: 'localstorage', localStorageKey: 'total_wage_columns_v2', localStorageScope: 'user', isSettings: true },
  { dataType: 'total_wage_gender_overrides', storage: 'localstorage', localStorageKey: 'total_wage_gender_overrides', localStorageScope: 'user', isSettings: true },
  { dataType: 'total_wage_full_attendance_bonus', storage: 'localstorage', localStorageKey: 'total_wage_full_attendance_bonus', localStorageScope: 'user', isSettings: true },
  { dataType: 'total_wage_piece_bonus', storage: 'localstorage', localStorageKey: 'total_wage_piece_bonus', localStorageScope: 'user', isSettings: true },
  { dataType: 'total_wage_holiday_bonus', storage: 'localstorage', localStorageKey: 'total_wage_holiday_bonus', localStorageScope: 'user', isSettings: true },
  { dataType: 'total_wage_linggu_timed_days', storage: 'localstorage', localStorageKey: 'total_wage_linggu_timed_days', localStorageScope: 'user', isSettings: true },
  { dataType: 'total_wage_linggu_timed_hours', storage: 'localstorage', localStorageKey: 'total_wage_linggu_timed_hours', localStorageScope: 'user', isSettings: true },
  { dataType: 'total_wage_linggu_attendance_pay', storage: 'localstorage', localStorageKey: 'total_wage_linggu_attendance_pay', localStorageScope: 'user', isSettings: true },
  { dataType: 'total_wage_linggu_timed_pay', storage: 'localstorage', localStorageKey: 'total_wage_linggu_timed_pay', localStorageScope: 'user', isSettings: true },
  // 2026-10-19 新增：包月计时核算（计时单价/满勤天数/底薪 + 逐人出勤计时设定）
  { dataType: 'linggu_timed_calc_settings', storage: 'localstorage', localStorageKey: 'linggu_timed_calc_settings', localStorageScope: 'user', isSettings: true },
  { dataType: 'linggu_timed_calc_configs', storage: 'localstorage', localStorageKey: 'linggu_timed_calc_configs', localStorageScope: 'user', isSettings: true },
  // 2026-11-22 新增：人员薪资强制设定（用户逐人设定，本地优先合并）
  { dataType: 'linggu_duty_ranges', storage: 'localstorage', localStorageKey: 'linggu_duty_ranges', localStorageScope: 'user', isSettings: true },
  // 2026-12-07 新增：临时班/组长任职（用户逐条录入，本地优先合并）
  { dataType: 'linggu_temporary_leaders', storage: 'localstorage', localStorageKey: 'linggu_temporary_leaders', localStorageScope: 'user', isSettings: true },
  // 2026-12-08 新增：企业通知 · 公告（编辑 / 发布 / 下线，随上传下载与备份包同步）
  { dataType: 'company_notices', storage: 'localstorage', localStorageKey: 'company_notices', localStorageScope: 'user', isSettings: true },
  { dataType: 'total_wage_shuangbao_attendance_days', storage: 'localstorage', localStorageKey: 'total_wage_shuangbao_attendance_days', localStorageScope: 'user', isSettings: true },
  { dataType: 'total_wage_shuangbao_attendance_pay', storage: 'localstorage', localStorageKey: 'total_wage_shuangbao_attendance_pay', localStorageScope: 'user', isSettings: true },
  // 2026-10-04 增量：班/组长设置（系数 + 班组长名单；global，与 stage_position_prices 同域）
  { dataType: 'stage_team_leader_settings', storage: 'localstorage', localStorageKey: 'stage_team_leader_settings', localStorageScope: 'global', isSettings: true },
  // 2026-11-27 增量：员工绩效设置（姓名 + 每日绩效金额；global，与班/组长设置同域）
  { dataType: 'stage_employee_perf_settings', storage: 'localstorage', localStorageKey: 'stage_employee_perf_settings', localStorageScope: 'global', isSettings: true },
  // ===== localStorage 表（HRM - 同步访问） =====
  { dataType: 'hrm_employee_data',          storage: 'localstorage', localStorageKey: 'hrm_employee_data' },
  { dataType: 'hrm_talent_data',            storage: 'localstorage', localStorageKey: 'hrm_talent_data' },
  // 2026-09-29 新增：阶段计件前段/后段分区（子页卡）名称自定义（user 作用域，设置项）
  { dataType: 'stage_piecework_tab_names', storage: 'localstorage', localStorageKey: 'stage_piecework_tab_names', localStorageScope: 'user', isSettings: true },
  // 2026-11-12 新增：自定义分区计件（分区定义 + 小组模式的组员配置，user 作用域，设置项）
  { dataType: 'stage_custom_zones', storage: 'localstorage', localStorageKey: 'stage_custom_zones', localStorageScope: 'user', isSettings: true },
  { dataType: 'stage_zone_groups', storage: 'localstorage', localStorageKey: 'stage_zone_groups', localStorageScope: 'user', isSettings: true },
  // 2026-12-19 新增：阶段计件设置补齐（此前漏登记 → 上传/导出/导入均不包含）
  //   - stage_position_removed：岗位/单价设置删除岗位的墓碑（global，裸 JSON）
  //   - stage_entry_units：各分区产量计件单位（袋/框，global，裸 JSON）
  //   - stage_phase3_scratch_groups：第三阶段搔菌小组配置与小组默认组员（user 作用域，与 loadPhase3Groups 一致）
  { dataType: 'stage_position_removed', storage: 'localstorage', localStorageKey: 'stage_position_removed', localStorageScope: 'global', isSettings: true },
  { dataType: 'stage_entry_units', storage: 'localstorage', localStorageKey: 'stage_entry_units', localStorageScope: 'global', isSettings: true },
  { dataType: 'stage_phase3_scratch_groups', storage: 'localstorage', localStorageKey: 'stage_phase3_scratch_groups', localStorageScope: 'user', isSettings: true },
  // 2026-12-05 新增：第三阶段「共享产量 / 独立产量」按天记录（换机/还原不丢，否则历史工资口径会回退成共享）
  { dataType: 'stage_phase3_day_yield_mode', storage: 'localstorage', localStorageKey: 'stage_phase3_group_day_yield_mode', localStorageScope: 'user', isSettings: true },
  // 2026-12-06 新增：耗材申购「归属申购」选项（条目与图片在 purchase_materials）
  { dataType: 'purchase_request_categories', storage: 'localstorage', localStorageKey: 'purchase_request_categories', localStorageScope: 'user', isSettings: true },
  // 2026-10-13 新增：待完成任务备忘录（项目内容 + 预计完成时间，用户逐条录入的业务数据）
  { dataType: 'task_memo_items', storage: 'localstorage', localStorageKey: 'task_memo_items', localStorageScope: 'user', isSettings: true },
  // 2026-12-12 新增：双孢菇生产部任务备忘录（独立 key，互不覆盖）
  { dataType: 'bsm_task_memo_items', storage: 'localstorage', localStorageKey: 'bsm_task_memo_items', localStorageScope: 'user', isSettings: true },
  // 2026-12-12 新增：干菇每日烘干产量（用户逐格录入的业务数据 → 本地优先合并，避免下载冲掉本机录入）
  { dataType: 'dry_output_daily', storage: 'localstorage', localStorageKey: 'dry_output_daily', localStorageScope: 'user', isSettings: true },
  // 2026-10-14 新增：绩效设置三项（节假日时间段+绩效金额 / 满勤判定设定 / 各阶段集体停产日期）
  // 均为纯配置项（user 作用域），不参与合并，以服务器快照为准。
  { dataType: 'perf_holiday_settings', storage: 'localstorage', localStorageKey: 'perf_holiday_settings', localStorageScope: 'user', isSettings: true },
  { dataType: 'perf_full_attendance_settings', storage: 'localstorage', localStorageKey: 'perf_full_attendance_settings', localStorageScope: 'user', isSettings: true },
  { dataType: 'perf_stop_dates', storage: 'localstorage', localStorageKey: 'perf_stop_dates', localStorageScope: 'user', isSettings: true },
  // 2026-12-21 新增：满勤评优（规则、人员归类、处罚 / 异常台账、评议分数；user 作用域）
  { dataType: 'attendance_reward_v1', storage: 'localstorage', localStorageKey: 'attendance_reward_v1', localStorageScope: 'user', isSettings: true },
  // 2026-10-21 新增：管理绩效设置（每月最多 10 组：人员 + 绩效总金额），纯配置项
  { dataType: 'perf_team_leader_bonus', storage: 'localstorage', localStorageKey: 'perf_team_leader_bonus', localStorageScope: 'user', isSettings: true },
  // 2026-10-14 新增：绩效考核扣除记录（文字识别录入的逐人逐日扣除，用户录入业务数据
  // → 登记 isSettings 但加入 MERGEABLE_RECORD_DATA_TYPES 走本地优先合并，避免下载冲掉本机新录入）
  { dataType: 'perf_deduction_records', storage: 'localstorage', localStorageKey: 'perf_deduction_records', localStorageScope: 'user', isSettings: true },
  // 2026-10-14 新增：总工资核算自定义列
  //   - 列定义（名称/是否计入合计/加减项）= 配置项 → 以服务器快照为准；
  //   - 列数值（用户逐格录入）= 业务数据 → 登记 isSettings 并走本地优先合并。
  { dataType: 'total_wage_custom_columns', storage: 'localstorage', localStorageKey: 'total_wage_custom_columns', localStorageScope: 'user', isSettings: true },
  { dataType: 'total_wage_custom_col_values', storage: 'localstorage', localStorageKey: 'total_wage_custom_col_values', localStorageScope: 'user', isSettings: true },
  { dataType: 'total_wage_non_piece_timed', storage: 'localstorage', localStorageKey: 'total_wage_non_piece_timed', localStorageScope: 'user', isSettings: true },
  // 2026-10-16 新增：项目实验室工作簿（实验区 / 多维表格）
  //   - 用户录入业务数据（实验区/表/多维视图/公式），按用户作用域存储；
  //   - localStorageKey 与业务侧 projectLabStore.STORAGE_KEY 完全一致（project_lab_workbooks_v1）；
  //   - 还原走「按 workbook.id 合并、updatedAt 新者胜」的专用合并（见 restoreBusinessPayload 内
  //     mergeProjectLabWorkbooks），不破坏既有整 key 覆盖 / 本地优先合并策略。
  { dataType: 'project_lab_workbooks', storage: 'localstorage', localStorageKey: 'project_lab_workbooks_v1', localStorageScope: 'user', isSettings: false },
  // 2026-11-12 新增：项目实验室「图形制作」（思维导图 / 组织架构图）
  //   - 用户录入业务数据（节点树 / 布局 / 主题 / 样式），按用户作用域存储；
  //   - localStorageKey 与业务侧 diagram/store.DIAGRAM_STORAGE_KEY 完全一致；
  //   - 已加入 MERGEABLE_RECORD_DATA_TYPES → 按 id 本地优先合并，不整表覆盖。
  { dataType: 'project_lab_diagrams', storage: 'localstorage', localStorageKey: 'project_lab_diagrams_v1', localStorageScope: 'user', isSettings: false },
  // 2026-10-17 新增：鹿茸菇生产部「人员信息」表头设置（列顺序 / 显隐 / 列名）
  //   - 纯配置项（user 作用域），不参与合并，以服务器快照为准；
  //   - 不做本页录入数据，仅影响表格展示与导出列。
  { dataType: 'personnel_employee_columns', storage: 'localstorage', localStorageKey: 'personnel_employee_columns', localStorageScope: 'user', isSettings: true },
  // 2026-10-17 新增：HRM「员工管理 / 意向人才库」表头设置
  //   - 纯配置项（user 作用域），不参与合并，以服务器快照为准；
  //   - 仅在「表头设置」弹窗保存时写入，不含用户逐格录入的业务数据。
  { dataType: 'hrm_employee_columns', storage: 'localstorage', localStorageKey: 'hrm_employee_columns', localStorageScope: 'user', isSettings: true },
  { dataType: 'hrm_talent_columns', storage: 'localstorage', localStorageKey: 'hrm_talent_columns', localStorageScope: 'user', isSettings: true },
  // 2026-10-17 新增：HRM 部门候选（自定义/新增部门 + 导入自动登记的部门）
  //   - 纯配置项，走服务器快照；导入员工后由 saveEmployees 自动追加。
  { dataType: 'hrm_departments', storage: 'localstorage', localStorageKey: 'hrm_departments', localStorageScope: 'user', isSettings: true },
  // 2026-10-17 新增：HRM 列表排序（部门顺序 + 部门内人员顺序）
  //   - 纯配置项（用户拖动/保存的结果），走服务器快照；不含业务录入数据。
  { dataType: 'hrm_department_order', storage: 'localstorage', localStorageKey: 'hrm_department_order', localStorageScope: 'user', isSettings: true },
  { dataType: 'hrm_department_member_order', storage: 'localstorage', localStorageKey: 'hrm_department_member_order', localStorageScope: 'user', isSettings: true },
  // 2026-12-20 新增：AI 助手模型配置（接口地址 / 模型名 / 加密后的 API 密钥）
  //   - 密钥在 services/aiAssistant 内按「登录账号信息」派生密钥加密后落盘，这里只搬运密文；
  //   - 同一账号换设备登录后可直接解密继续使用；对话记录不参与备份（只存本机）。
  { dataType: 'ai_assistant_models', storage: 'localstorage', localStorageKey: 'ai_assistant_models_v1', localStorageScope: 'user', isSettings: true },
];

/** 解析备份项在 localStorage 里的真实键（与业务侧读写约定保持一致） */
function resolveLocalKey(item: BackupItem): string {
  const base = item.localStorageKey!;
  return item.localStorageScope === 'global' ? base : getUserScopedKey(base);
}

/**
 * ============================================================
 * v0.3.86 根因修复（2026-11-26）：IndexedDB 采集的 legacy localStorage 镜像兜底
 * ============================================================
 *
 * 背景：业务侧（Layout.tsx）对「人员 / 考勤 / 计件 / 配置」这几张数组表采用
 *   IndexedDB 为 SSOT + localStorage 为「只写镜像」的双写结构，key 是**全局裸键**：
 *     personnel_employees_data / personnel_attendance_data / piecework_records_data / ...
 *   且历史上存在「IDB 迁走或清空、但 localStorage 镜像仍是全量」的真实客户端
 *   （文员机 2026-11 实测：IDB 只有 1 条旧考勤，localStorage 有 79,671 条）。
 *
 * 旧版 collectBusinessData 只读 IndexedDB → 读到 null → uploadAllUserData 把
 * `payload == null` 当成「未变更」跳过，于是出现「上传 0 项、跳过 82 项」却提示成功，
 * nginx 侧一个上传请求都没收到 —— 考勤/计件此后永远传不上服务器。
 *
 * 修法：对数组类 IDB 表，IDB 结果为空或明显少于镜像时，读取 legacy 镜像并按
 * 「本地优先合并」补齐；镜像也没有才判为「本地缺失」。
 * 注意：镜像文件可能很大（考勤 10MB / 8 万条）。仅在「IDB 为空」或
 * 「IDB 记录数很少（< MIRROR_COMPARE_MAX_IDB_ROWS）」时才读取解析；
 * IDB 已有足量数据的正常路径零解析开销，不会拖慢每次上传。
 */
const LEGACY_MIRROR_KEYS: Record<string, string> = {
  employees:                 'personnel_employees_data',
  attendance_records:        'personnel_attendance_data',
  piecework_records:         'piecework_records_data',
  mushroom_config:          'mushroom_config_data',
  shift_config:              'shift_config_data',
  room_production_config:    'room_production_data',
  number_config:             'number_config_data',
  bsm_employees:             'bsm_personnel_employees_data',
  bsm_attendance_records:    'bsm_personnel_attendance_data',
  // bsm_piecework_records 为 v2 新增空表，无 legacy 镜像，故不登记
};

/** 读取 legacy localStorage 镜像（数组表 → 数组；配置表 → 对象；无/损坏 → null） */
function readLegacyMirror(dataType: string): unknown {
  const key = LEGACY_MIRROR_KEYS[dataType];
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    if (raw == null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (isConfigTable(dataType)) {
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed
        : null;
    }
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * IDB 已有这么多条记录时，就不再解析 legacy 镜像：
 * 镜像往往是 10MB / 8 万条的 JSON，每次上传都 JSON.parse 会明显拖慢采集阶段；
 * 而「镜像比 IDB 多一倍以上」的根因场景，IDB 通常只剩个位数记录。
 */
const MIRROR_COMPARE_MAX_IDB_ROWS = 200;

/**
 * 采集单项 IndexedDB 数据的兜底结果：
 *   - IDB 有效且记录充足 → 原样返回（正常路径零解析开销）
 *   - IDB 空 + 镜像有 → 返回镜像（这是根因场景）
 *   - 两者都有但 IDB 明显残缺 → 本地优先合并，避免用残缺 IDB 覆盖服务端全量
 *   - 都为空 → null（由上层明确报「本地缺失」，不再静默算作「未变更」）
 */
function collectWithMirrorFallback(dataType: string, idbPayload: unknown): unknown {
  if (idbPayload !== null && idbPayload !== undefined) {
    // 数组表：仅当 IDB 记录很少时才读镜像比较（防止 IDB 只剩 1 条时把服务端 8 万条覆盖成 1 条）
    if (!isConfigTable(dataType) && Array.isArray(idbPayload) && idbPayload.length < MIRROR_COMPARE_MAX_IDB_ROWS) {
      const mirror = readLegacyMirror(dataType);
      if (Array.isArray(mirror) && mirror.length > idbPayload.length * 2) {
        return mergeRecordArraysLocalFirst(idbPayload, mirror as unknown[]).merged;
      }
    }
    return idbPayload;
  }
  // IDB 为空：回退镜像
  return readLegacyMirror(dataType);
}

/** 向后兼容：旧版 BUSINESS_STORES 仅以 string[] 形式提供，本版本同时保留  */
export const BUSINESS_STORES: string[] = BACKUP_ITEMS.map((b) => b.dataType);

// ============================================================
// v0.1.996 修复：下载还原的存储约定
//
// 业务侧 IndexedDB 表只有两个真实存储键：
//   - 数组类表（employees / attendance_records / piecework_records / bsm_*）：
//     统一以单键 'all' 存整段数组 —— `saveData(table, 'all', arr)`
//   - 配置类表（*config）：以单键 'current' 存单个对象 —— `saveData(table, 'current', obj)`
//
// 旧版还原实现走 saveBatch 按条目的 id 逐条写入，与上面的读取约定不一致：
// Layout.reloadFromStorage 读的是 `loadData(table, 'all')`，于是永远取不到值，
// UI 里人员/考勤/计件数据全部显示为空。本版本改为按真实键写入。
// ============================================================

/** 数组类 IndexedDB 表的统一存储键（与业务侧一致） */
const ARRAY_TABLE_KEY = 'all';

/** 配置类 IndexedDB 表的存储键（与业务侧一致） */
const CONFIG_TABLE_KEY = 'current';

/** 是否为配置类表（与 collectBusinessData 的判定保持一致） */
function isConfigTable(dataType: string): boolean {
  return dataType.includes('config');
}

/**
 * 下载还原时参与「合并新增」的业务数据（用户 2026-09-22 定案）
 *
 * 规则：**业务数据按主键合并、本地优先；设置项仍以服务器快照为准**。
 *   - IndexedDB 非配置表（人员/考勤/计件/双孢菇等）→ 合并；
 *   - localStorage 非设置项（阶段计件、HRM 员工库/人才库）→ 合并；
 *   - 少数登记为 isSettings 但实为**用户录入业务数据**的项（库房管理卡、
 *     人工成本月度录入、每日装袋量）→ 也合并，否则下载会冲掉本机新录入值；
 *   - 其余设置项（岗位单价、每日默认产量、综合烘干率、采收组别、表头/自定义列、
 *     工资公式与算法模式等）→ 不合并，服务器覆盖（避免本机旧配置污染其它设备）。
 */
const MERGEABLE_RECORD_DATA_TYPES = new Set<string>([
  'production_room_cards',
  'monitor_labor_cost_monthly',
  'lr_bagging_daily_plan',
  // 2026-11-06 新增：月度手动计划（用户逐月录入的业务数据，本地优先合并）
  'lr_month_plan_manual',
  // 2026-09-25 新增：借调核算记录（用户录入业务数据，登记为 isSettings 但实为业务数据）
  'production_lending_records',
  // 2026-10-04 新增：总工资核算 9 个人工列（用户逐格录入并持久化的业务数据；
  // 登记 isSettings 但走本地优先合并，避免下载时冲掉本机新录入的值）
  'total_wage_full_attendance_bonus',
  'total_wage_piece_bonus',
  'total_wage_holiday_bonus',
  'total_wage_linggu_timed_days',
  'total_wage_linggu_timed_hours',
  'total_wage_linggu_attendance_pay',
  'total_wage_linggu_timed_pay',
  // 2026-10-19 新增：包月计时核算设定与逐人出勤计时范围（用户录入业务数据，本地优先合并）
  'linggu_timed_calc_settings',
  'linggu_timed_calc_configs',
  'linggu_duty_ranges',
  // 2026-12-07 新增：临时班/组长任职（用户逐条录入，本地优先合并）
  'linggu_temporary_leaders',
  'total_wage_shuangbao_attendance_days',
  'total_wage_shuangbao_attendance_pay',
  // 2026-12-27 新增：双孢菇产能数据里「用户录入的业务数据」（手工列 / 入库 / 组别），本地优先合并
  'bsm_piecework_manual_cols',
  'bsm_piecework_warehouse',
  'bsm_piecework_worker_meta',
  // 2026-12-27 新增：新人政策按人修正（转正状态 / 政策内状态，用户逐人录入）
  'bsm_piecework_newhire_overrides',
  // 2026-10-13 新增：待完成任务备忘录（用户录入业务数据，登记为设置但需本地优先合并，
  // 避免换设备下载时冲掉本机新录入的任务）
  'task_memo_items',
  // 2026-12-12 新增：双孢菇生产部任务备忘录（同上，本地优先合并）
  'bsm_task_memo_items',
  // 2026-12-12 新增：干菇每日烘干产量（按日期键映射，逐日本地优先合并）
  'dry_output_daily',
  // 2026-10-14 新增：绩效考核扣除记录（用户逐条识别录入的业务数据；
  // 登记 isSettings 但走本地优先合并，避免下载时冲掉本机新录入的扣除）
  'perf_deduction_records',
  // 2026-10-14 新增：总工资核算自定义列数值（用户逐格录入的业务数据；同上走本地优先合并）
  'total_wage_custom_col_values',
  // 2026-12-05 新增：非计件计时录入（用户逐条录入，本地优先合并，避免下载冲掉本机记录）
  'total_wage_non_piece_timed',
  // 2026-10-16 新增：项目实验室工作簿（按 workbook.id 合并；实际合并策略为 updatedAt 新者胜，
  // 在 restoreBusinessPayload 内由 mergeProjectLabWorkbooks 接管，区别于本集合默认的本地优先）
  'project_lab_workbooks',
  // 2026-11-12 新增：项目实验室图形（按 diagram.id 本地优先合并，避免换设备下载冲掉本机新画的图）
  'project_lab_diagrams',
  // 2026-12-21 新增：满勤评优（含用户录入的处罚 / 异常台账、评议分数，走本地优先合并避免下载冲掉本机录入）
  'attendance_reward_v1',
]);

function isMergeableBusinessItem(item: BackupItem): boolean {
  if (item.localStorageRaw) return false; // 裸字符串设置项不参与合并
  if (item.storage === 'indexeddb') return !isConfigTable(item.dataType);
  if (MERGEABLE_RECORD_DATA_TYPES.has(item.dataType)) return true;
  return item.isSettings !== true;
}

/**
 * 从（可能被污染的）载荷中取出权威记录数组
 *
 * 背景：旧版下载还原把记录按 id 逐条写进 IndexedDB，导致同一 store 内既有
 * 权威键 'all'（整段数组）又有大量散写 id 键；再次上传时旧版收集逻辑
 * `loadAll().map(v => v)` 会把整段数组当成一个元素，产出 `[[...], 散写记录...]`
 * 这类双层数组并固化到服务端。
 *
 * 处理策略：
 *   - 散写条目（散落的单条记录对象）是历史遗留垃圾，**不合并**，
 *     否则会把已删除的考勤/人员"复活"回来；
 *   - 数组条目（每个对应 store 里的一个数组值键）则是各次下载留下的整段快照，
 *     **全部合并去重**——多数组并存时无法可靠判断哪个是 'all'，
 *     丢弃任何一个都可能丢失用户数据，合并是唯一不会丢数据的选择。
 *
 * 因此本函数：
 *   - `[整段数组...]`（一个或多个内层数组）→ 逐层下钻到最内层后合并去重
 *   - `[...]` 扁平数组 → 原样返回
 *   - `{__data: [...]}` 包装 → 解包
 *   - 单个对象 → 包成单元数组
 */
function extractAuthoritativeRecords(payload: unknown): unknown[] {
  let node: unknown = payload;

  // 解包 {__data: [...]}（部分表历史上以单条记录形式存储整段数组）
  if (node && typeof node === 'object' && !Array.isArray(node)) {
    const wrapped = (node as { __data?: unknown }).__data;
    if (wrapped !== undefined) node = wrapped;
  }

  if (!Array.isArray(node)) {
    return node === null || node === undefined ? [] : [node];
  }

  // 收集顶层出现的所有内层数组（= store 中数组值键的集合）
  const nested = node.filter(Array.isArray) as unknown[][];
  if (nested.length === 0) {
    // 正常的扁平快照
    return node;
  }

  // 每个内层数组再逐层下钻（处理 [[...]] 这种双重污染），然后合并去重
  const deepest = nested.map((arr) => drillDown(arr));
  return mergeRecordArrays(deepest);
}

/** 逐层下钻到最内层数组（无内层数组时返回自身） */
function drillDown(arr: unknown[]): unknown[] {
  let current: unknown[] = arr;
  for (let depth = 0; depth < 4; depth++) {
    const inner = current.filter(Array.isArray) as unknown[][];
    if (inner.length === 0) break;
    let best = inner[0];
    for (const candidate of inner) {
      if (candidate.length > best.length) best = candidate;
    }
    current = best;
  }
  return current;
}

/**
 * 合并多个记录数组并去重（保持先出现者优先）
 *
 * 去重键：优先 `id`，其次 `employeeId|date|groupId`，再退回整条记录的 JSON。
 */
function mergeRecordArrays(arrays: unknown[][]): unknown[] {
  const out: unknown[] = [];
  const seen = new Set<string>();

  for (const arr of arrays) {
    for (const item of arr) {
      let dedupeKey: string;
      if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        if (obj.id !== undefined && obj.id !== null) {
          dedupeKey = `id:${String(obj.id)}`;
        } else if (obj.employeeId !== undefined) {
          dedupeKey = `ek:${String(obj.employeeId)}|${String(obj.date ?? '')}|${String(obj.groupId ?? '')}`;
        } else {
          dedupeKey = `raw:${JSON.stringify(obj)}`;
        }
      } else {
        dedupeKey = `val:${String(item)}`;
      }

      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      out.push(item);
    }
  }

  return out;
}

/** 载荷是否「空」（空数组 / 空对象 / null / undefined） */
function isEmptyishPayload(payload: unknown): boolean {
  if (payload === null || payload === undefined) return true;
  if (Array.isArray(payload)) return payload.length === 0;
  if (typeof payload === 'object') return Object.keys(payload as object).length === 0;
  return false;
}

/** 本地已存在数据的规模（用于「空快照不覆盖非空本地数据」的保护） */
function measureLocalSize(payload: unknown): number {
  if (payload === null || payload === undefined) return 0;
  if (Array.isArray(payload)) return payload.length;
  if (typeof payload === 'object') return Object.keys(payload as object).length;
  return 0;
}

/** 读取并解析一个 localStorage 键（失败/不存在返回 null；兼容压缩存储） */
function readLocalJson(key: string): unknown {
  try {
    return readJsonValue(key);
  } catch {
    return null;
  }
}

/**
 * 项目实验室工作簿专用合并：按 workbook.id 合并、**updatedAt 新者胜**。
 *
 * 背景：工作簿由同一用户跨设备编辑，下载还原时若简单「本地优先」会丢失其它设备
 * 上更新的编辑；故同 id 取 updatedAt 较大者（无论本地/服务器），新 id 直接并入。
 * 与 MERGEABLE_RECORD_DATA_TYPES 默认的「本地优先」刻意不同——这是该数据类型的
 * 最优合并语义，不影响其它既有关联项的合并行为。
 *
 * 健壮性（2026-10-16 lead 修复）：local 内**重复 id 去重**（同 id 只入 order 一次，
 * 后者覆盖前者），且无 id 条目在 byId/order 使用**同一个 key 变量**，避免两处计数器
 * 不同源导致 merged 出现空洞（undefined）。远端无 id 条目按既定取舍跳过。
 */
function mergeProjectLabWorkbooks(
  local: unknown,
  remote: unknown,
): { merged: unknown[]; addedCount: number } {
  const localArr: unknown[] = Array.isArray(local) ? local : [];
  const remoteArr: unknown[] = Array.isArray(remote) ? remote : [];
  const byId = new Map<string, Record<string, unknown>>();
  const order: string[] = [];
  for (const item of localArr) {
    if (item && typeof item === 'object' && (item as Record<string, unknown>).id != null) {
      const id = String((item as Record<string, unknown>).id);
      // 同 id 去重：已存在则覆盖值，不重复入 order
      if (!byId.has(id)) order.push(id);
      byId.set(id, item as Record<string, unknown>);
    } else {
      const rawKey = `__raw_${order.length}`;
      byId.set(rawKey, item as Record<string, unknown>);
      order.push(rawKey);
    }
  }
  let addedCount = 0;
  for (const item of remoteArr) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (obj.id == null) continue;
    const id = String(obj.id);
    const existing = byId.get(id);
    if (!existing) {
      byId.set(id, obj);
      order.push(id);
      addedCount++;
    } else {
      const localTs = String(existing.updatedAt ?? '');
      const remoteTs = String(obj.updatedAt ?? '');
      // updatedAt 新者胜（ISO 字符串可直接按字典序比较）
      if (remoteTs > localTs) byId.set(id, obj);
    }
  }
  // 兜底过滤：任何键缺失导致的空洞（undefined）不进入结果
  const merged: unknown[] = [];
  for (const id of order) {
    const v = byId.get(id);
    if (v !== undefined) merged.push(v);
  }
  return { merged, addedCount };
}

/**
 * 清理数组类表中「非权威键」的散写条目
 *
 * 旧版下载还原按 id 逐条写入，在 store 里留下大量散写键。这些键既不是业务
 * 读取路径（只读 'all'），又会污染下次上传的采集结果，因此在还原后一并清除。
 */
async function purgeNonPrimaryKeys(adapter: StorageAdapter, storeName: string): Promise<void> {
  try {
    const map = await adapter.loadAll(storeName);
    for (const key of map.keys()) {
      if (key === ARRAY_TABLE_KEY) continue;
      await adapter.deleteData(storeName, key);
    }
  } catch {
    // 清理失败不影响还原结果
  }
}

/**
 * 数据还原完成事件
 *
 * 下载还原会同时改写 IndexedDB 与 localStorage 两处数据源，
 * 派发本事件通知各数据域的订阅者自行重载（跨标签页的 storage 事件在同标签页不触发）。
 */
export const LOCAL_DATA_RESTORED_EVENT = 'mogu-local-data-restored';

/** 数据还原结果明细 */
export interface RestoreDetail {
  /** 已还原的 IndexedDB 表 */
  restoredTables: string[];
  /** 已还原的 localStorage 键 */
  restoredLocalKeys: string[];
  /** 因服务器快照为空且本地已有数据而跳过的项 */
  skippedEmpty: string[];
  /** 各表的还原条数（供结果提示展示，让用户确认数据确实到位） */
  restoredCounts: Record<string, number>;
}

// ============================================================
// 2026-XX 备份包链路：共用还原函数
//
// 从 downloadAllUserData 的还原循环中提炼出 restoreBusinessPayload：
//   - 数组类 IndexedDB 表统一写单键 'all'（与业务侧 loadData(table,'all') 一致）
//   - 配置类 IndexedDB 表统一写单键 'current'
//   - localStorage 项按 BACKUP_ITEMS 声明的 localStorageScope/localStorageRaw 语义写回
//   - 还原后 purgeNonPrimaryKeys 清理历史散写键
// 下载（云备份还原）与 .mogubak 备份包导入共用本函数，保证两条链路
// 对本地存储的写法完全一致（不破坏既有数据约定）。
// ============================================================

/** restoreBusinessPayload 可选项 */
export interface RestorePayloadOptions {
  /**
   * 覆盖语义：true = 跳过「本地优先合并」，快照整体覆盖本地（备份包导入用）；
   * 缺省 false = 与下载链路一致，可合并的业务数据按主键本地优先合并。
   */
  forceOverwrite?: boolean;
}

/** restoreBusinessPayload 结果 */
export interface RestorePayloadResult {
  /** 是否实际写入了存储 */
  restored: boolean;
  /** 写入条数（数组=长度；设置/配置=1 或键数） */
  restoredCount: number;
  /** 空快照保护命中：服务器/备份包快照为空且本地非空，未写入 */
  skippedEmpty: boolean;
  /** localstorage 项还原时写回的真实 localStorage key（IndexedDB 项无此字段） */
  restoredLocalKey?: string;
  /** 本地优先合并新增的条数（未启用合并时为 0） */
  addedCount: number;
  /**
   * 写入 localStorage 时配额不足（2026-11-24）
   *
   * 之前该异常被静默吞掉，表现为「下载数据后计件记录凭空少了一截」。
   * 现在标记出来，由下载结果提示用户（数据量大时需先归档/清理历史月份）。
   */
  quotaExceeded?: boolean;
}

/** 与 stagePiecework.STAGE_WAGE_FORMULA_VERSION_KEY 同名（避免跨模块循环依赖） */
const STAGE_WAGE_FORMULA_VERSION_KEY = 'stage_wage_formula_version';
/** 与 stagePiecework.STAGE_PIECEWORK_RECORDS_BACKUP_WAGEV1_KEY 同名 */
const STAGE_PIECEWORK_BACKUP_WAGEV1_KEY = 'stage_piecework_records_backup_wagev1';

/**
 * 释放「一次性/可重建」的 localStorage key，为大块业务数据腾出空间（2026-11-24）
 *
 * 目前只有工资公式 v1→v2 迁移时留下的原记录备份（与主记录同等体积、从不清理）。
 * 迁移标记存在即代表已升级完成，可安全删除。返回释放的字符数。
 */
function freeReclaimableLocalStorage(): number {
  let freed = 0;
  try {
    if (!localStorage.getItem(STAGE_WAGE_FORMULA_VERSION_KEY)) return 0;
    const backup = localStorage.getItem(STAGE_PIECEWORK_BACKUP_WAGEV1_KEY);
    if (backup) {
      localStorage.removeItem(STAGE_PIECEWORK_BACKUP_WAGEV1_KEY);
      freed += backup.length;
      console.log(`[Backup] 已释放工资公式迁移备份：${backup.length} 字符`);
    }
  } catch { /* ignore */ }
  return freed;
}

/**
 * 还原单个业务数据载荷到本地存储（IndexedDB / localStorage 按 BACKUP_ITEMS 分发）
 *
 * 未知 dataType（不在 BACKUP_ITEMS 登记）直接返回 restored=false，不写任何存储。
 *
 * @param dataType 业务数据类型（BACKUP_ITEMS.dataType）
 * @param payload  数据载荷（服务器快照 / 备份包条目）
 * @param opts     可选项（覆盖语义）
 */
export async function restoreBusinessPayload(
  dataType: string,
  payload: unknown,
  opts: RestorePayloadOptions = {},
): Promise<RestorePayloadResult> {
  const skipped: RestorePayloadResult = { restored: false, restoredCount: 0, skippedEmpty: false, addedCount: 0 };
  const item = BACKUP_ITEMS.find((b) => b.dataType === dataType);
  if (!item) return skipped; // 未知类型：不写任何存储

  // 2026-12-06：耗材申购（独立 IndexedDB 库）——按 id 本地优先合并后整体写回
  if (dataType === 'purchase_materials') {
    const remote = extractAuthoritativeRecords(payload) as IPurchaseItem[];
    const local = await loadPurchaseItems();
    if (remote.length === 0 && local.length > 0) {
      return { ...skipped, skippedEmpty: true };
    }
    const merge = opts.forceOverwrite === true
      ? { merged: remote, addedCount: 0 }
      : mergeRecordArraysLocalFirst(local, remote);
    await savePurchaseItems(merge.merged as IPurchaseItem[]);
    return {
      restored: true,
      restoredCount: merge.merged.length,
      skippedEmpty: false,
      addedCount: merge.addedCount,
    };
  }

  // 2026-12-06：耗材物资库（常用申购清单）——按 id 本地优先合并后整体写回
  if (dataType === 'purchase_catalog') {
    const remote = extractAuthoritativeRecords(payload) as IPurchaseCatalogItem[];
    const local = await loadPurchaseCatalog();
    if (remote.length === 0 && local.length > 0) {
      return { ...skipped, skippedEmpty: true };
    }
    const merge = opts.forceOverwrite === true
      ? { merged: remote, addedCount: 0 }
      : mergeRecordArraysLocalFirst(local, remote);
    await savePurchaseCatalog(merge.merged as IPurchaseCatalogItem[]);
    return {
      restored: true,
      restoredCount: merge.merged.length,
      skippedEmpty: false,
      addedCount: merge.addedCount,
    };
  }

  const adapter = getStorageAdapter();
  await adapter.init();
  const forceOverwrite = opts.forceOverwrite === true;

  if (item.storage === 'indexeddb') {
    if (isConfigTable(dataType)) {
      // 配置类：单对象存于 'current'
      if (isEmptyishPayload(payload)) {
        return { ...skipped, skippedEmpty: true };
      }
      await adapter.saveData(dataType, CONFIG_TABLE_KEY, payload);
      return { restored: true, restoredCount: 1, skippedEmpty: false, addedCount: 0 };
    }

    // 数组类：必须写单键 'all'（业务侧读的就是 loadData(table, 'all')）
    const arr = extractAuthoritativeRecords(payload);
    const localArr = extractAuthoritativeRecords(
      await adapter.loadData(dataType, ARRAY_TABLE_KEY),
    );
    if (arr.length === 0 && measureLocalSize(localArr) > 0) {
      // 空快照不覆盖非空本地数据，避免把有数据的设备清空
      return { ...skipped, skippedEmpty: true };
    }
    const mergeable = !forceOverwrite && isMergeableBusinessItem(item);
    const { merged, addedCount } = mergeable
      ? mergeRecordArraysLocalFirst(localArr, arr)
      : { merged: arr, addedCount: 0 };
    await adapter.saveData(dataType, ARRAY_TABLE_KEY, merged);
    // 自愈：清掉旧版还原遗留的散写 id 键，避免下次上传再产出双层数组
    await purgeNonPrimaryKeys(adapter, dataType);
    return {
      restored: true,
      restoredCount: merged.length,
      skippedEmpty: false,
      addedCount: mergeable ? addedCount : 0,
    };
  }

  // ===== localstorage：按备份项声明的作用域解析真实 key =====
  const scopedKey = resolveLocalKey(item);

  if (item.localStorageRaw) {
    // 原始字符串型设置：直接写裸字符串（不做 JSON 包装），与业务侧读写一致
    const rawValue = typeof payload === 'string'
      ? payload
      : payload == null ? '' : String(payload);
    const localRaw = localStorage.getItem(scopedKey);
    if (rawValue === '' && localRaw !== null && localRaw !== '') {
      return { ...skipped, skippedEmpty: true };
    }
    localStorage.setItem(scopedKey, rawValue);
    return { restored: true, restoredCount: 1, skippedEmpty: false, restoredLocalKey: scopedKey, addedCount: 0 };
  }

  const normalized = Array.isArray(payload)
    ? extractAuthoritativeRecords(payload)
    : payload;
  const localPayload = readLocalJson(scopedKey);
  if (isEmptyishPayload(normalized) && measureLocalSize(localPayload) > 0) {
    return { ...skipped, skippedEmpty: true };
  }

  // 业务数据项按需「本地优先合并新增」，设置项整体覆盖
  const mergeableItem = !forceOverwrite && isMergeableBusinessItem(item);
  let localValue = normalized;
  let addedCount = 0;
  if (mergeableItem) {
    if (dataType === 'project_lab_workbooks') {
      // 工作簿走「按 id 合并、updatedAt 新者胜」专用合并（区别于默认本地优先）
      const mr = mergeProjectLabWorkbooks(localPayload, normalized);
      localValue = mr.merged;
      addedCount = mr.addedCount;
    } else {
      const mergeResult = mergeBusinessPayload(localPayload, normalized);
      localValue = mergeResult.merged;
      addedCount = mergeResult.addedCount;
    }
  }

  /**
   * 2026-11-24：写入失败不再静默。
   *
   * stage_piecework_records 已达 2.26M 字符（≈4.5MB），合并后可能突破 Chromium 单 origin
   * 约 5MB 的 localStorage 配额。旧实现直接抛出被外层 catch 吞掉，用户只看到
   * 「下载完成」但计件记录没写进去。
   *
   * 2026-11-27：阶段计件主记录改为 gzip 压缩后写入（约原体积 6%），从根上避开配额上限；
   * 仍失败时先释放可回收的迁移备份再试一次，最后才标记 quotaExceeded 交由下载结果提示。
   *
   * ⚠️ 2026-11-27 事故修复：**只有阶段计件主记录允许压缩**。0.3.98 曾把所有
   * localStorage 数据项都压缩写入，而岗位单价 / 班组长设置 / 员工绩效设置等
   * 业务读取端只做 JSON.parse，导致下载后这些设置显示为默认值（"设置丢失"）。
   * 其余键必须保持明文，用 isCompressedKeyAllowed 统一判定。
   */
  const serialized = JSON.stringify(localValue);
  const useCompression = isCompressedKeyAllowed(scopedKey);
  const writeValue = () => {
    if (useCompression) writeCompressedJson(scopedKey, serialized);
    else localStorage.setItem(scopedKey, serialized);
  };
  try {
    writeValue();
  } catch (err) {
    const freed = freeReclaimableLocalStorage();
    let ok = false;
    if (freed > 0) {
      try {
        writeValue();
        ok = true;
      } catch { /* 仍失败 */ }
    }
    if (!ok) {
      console.error(
        `[Backup] 写入 ${scopedKey} 失败（配额不足）：`,
        err instanceof Error ? err.message : String(err),
        `需要 ${serialized.length} 字符`,
      );
      return { ...skipped, quotaExceeded: true };
    }
  }
  const restoredCount = Array.isArray(localValue)
    ? localValue.length
    : (mergeableItem && localValue && typeof localValue === 'object'
      ? Object.keys(localValue as object).length
      : 1);
  return {
    restored: true,
    restoredCount,
    skippedEmpty: false,
    restoredLocalKey: scopedKey,
    addedCount: mergeableItem ? addedCount : 0,
  };
}

/**
 * 广播「本地数据已还原」通知（IndexedDB + localStorage 两处数据源都可能被改写）
 *
 *  - 派发 'mogu-capacity-data-change'：使产能缓存等模块级缓存失效；
 *  - 对每个还原的 localStorage key 合成 storage 事件（同标签页不触发原生事件）；
 *  - 派发 LOCAL_DATA_RESTORED_EVENT：各数据域订阅者自行重载。
 *
 * 下载链路（downloadAllUserData）与 .mogubak 备份包导入共用。
 */
export function notifyLocalDataRestored(detail: RestoreDetail): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent('mogu-capacity-data-change'));
  } catch { /* 缓存失效事件失败无碍 */ }

  for (const key of detail.restoredLocalKeys) {
    try {
      window.dispatchEvent(new StorageEvent('storage', { key }));
    } catch { /* 部分环境不支持合成 StorageEvent，忽略 */ }
  }

  try {
    window.dispatchEvent(new CustomEvent(LOCAL_DATA_RESTORED_EVENT, { detail }));
  } catch { /* ignore */ }
}

/** 还原结果提示用的中文表名 */
const RESTORE_LABELS: Record<string, string> = {
  employees: '人员',
  attendance_records: '考勤',
  piecework_records: '计件',
  bsm_employees: '双孢菇人员',
  bsm_attendance_records: '双孢菇考勤',
  bsm_piecework_records: '双孢菇计件',
  // 2026-12-27 新增：双孢菇产能数据（采菇工计件工资）配置与录入
  bsm_piecework_params: '双孢菇计件参数',
  bsm_piecework_worker_meta: '双孢菇班组设置',
  bsm_piecework_warehouse: '双孢菇入库核对',
  bsm_piecework_month_override: '双孢菇当月总产量覆盖',
  bsm_piecework_manual_cols: '双孢菇工资手工列',
  bsm_piecework_col_visibility: '双孢菇产能列表头设置',
  bsm_piecework_newhire_policy: '双孢菇新人政策设置',
  bsm_piecework_newhire_overrides: '双孢菇新人政策修正',
  stage_piecework_records: '阶段计件',
  stage_position_prices: '岗位单价/默认人员',
  purchase_materials: '耗材申购',
  purchase_catalog: '耗材物资库',
  purchase_request_categories: '耗材申购归属选项',
  stage_position_prices_by_month: '岗位单价（按月）',
  stage_piecework_default_quantities: '每日默认产量',
  stage_drying_rates: '综合烘干率',
  stage_harvest_groups: '鲜菇采收组别',
  stage_phase3_day_yield_mode: '共享/独立产量（按天）',
  stage_position_removed: '已删除岗位记录',
  stage_entry_units: '产量计件单位（袋/框）',
  stage_phase3_scratch_groups: '搔菌小组配置（小组默认人员）',
  stage_piecework_custom_units: '自定义计件单位',
  stage_wage_formula_mode: '工资公式模式',
  stage_wage_formula_version: '工资公式版本',
  stage_wage_calc_mode: '工资核算模式',
  piecework_col_visibility: '员工计件表头设置',
  production_analysis_col_visibility: '产能集成表头设置',
  room_production_col_visibility: '厂房产能表头设置',
  room_production_custom_columns: '厂房产能自定义列',
  room_production_extra_col_name: '厂房产能切根列名',
  room_production_extra_col_values: '厂房产能切根数值',
  room_production_custom_col_values: '厂房产能自定义列数值',
  piecework_col_renames: '员工计件列名映射',
  piecework_custom_columns: '员工计件自定义列',
  piecework_custom_col_values: '员工计件自定义列数值',
  production_analysis_col_renames: '产能集成列名映射',
  production_analysis_custom_columns: '产能集成自定义列',
  production_analysis_custom_col_values: '产能集成自定义列数值',
  room_production_col_renames: '厂房产能列名映射',
  performance_calc_settings: '绩效核算设置',
  production_room_cards: '生育室管理卡',
  monitor_labor_cost_monthly: '人工成本月度录入',
  lr_bagging_daily_plan: '每日装袋量',
  lr_month_plan_manual: '搔菌/采收当月总计划',
  production_lending_records: '借调核算记录',
  production_lending_settings: '借调核算设定',
  total_wage_settings: '总工资核算设定',
  total_wage_calc_modes: '总工资单人核算方式',
  total_wage_overtime_hours: '总工资加班小时',
  total_wage_reward_penalties: '总工资奖惩金额',
  total_wage_time_days: '总工资计时天数',
  total_wage_excluded: '总工资删除人员',
  total_wage_columns_v2: '总工资核算列配置',
  total_wage_gender_overrides: '总工资性别设定',
  total_wage_full_attendance_bonus: '满勤绩效（元）',
  total_wage_piece_bonus: '计件绩效（元）',
  total_wage_holiday_bonus: '节假日绩效（元）',
  total_wage_linggu_timed_days: '鹿茸菇计时出勤（天）',
  total_wage_linggu_timed_hours: '鹿茸菇计时（小时）',
  total_wage_linggu_attendance_pay: '鹿茸菇出勤（元）',
  total_wage_linggu_timed_pay: '鹿茸菇计时（元）',
  linggu_timed_calc_settings: '包月计时核算设定',
  linggu_timed_calc_configs: '包月计时出勤范围',
  linggu_duty_ranges: '人员薪资强制设定（计时/班组长日期）',
  linggu_temporary_leaders: '临时班/组长任职',
  // 2026-12-08 新增：企业通知 · 公告
  company_notices: '企业通知公告',
  total_wage_shuangbao_attendance_days: '借调出勤（天）',
  total_wage_shuangbao_attendance_pay: '借调出勤（元）',
  stage_team_leader_settings: '班/组长设置',
  stage_employee_perf_settings: '员工绩效设置',
  perf_holiday_settings: '节假日绩效设置',
  perf_full_attendance_settings: '满勤判定设置',
  perf_stop_dates: '集体停产日期',
  perf_deduction_records: '绩效考核扣除记录',
  // 2026-10-21 新增：管理绩效设置（每月最多 10 组，纯配置项）
  perf_team_leader_bonus: '管理绩效设置',
  attendance_reward_v1: '满勤评优',
  total_wage_custom_columns: '总工资核算自定义列',
  total_wage_custom_col_values: '总工资核算自定义列数值',
  // 2026-12-05 新增：非计件计时录入
  total_wage_non_piece_timed: '非计件计时录入',
  // 2026-10-16 新增：项目实验室工作簿
  project_lab_workbooks: '项目实验室工作簿',
  // 2026-11-12 新增：项目实验室「图形制作」
  project_lab_diagrams: '项目实验室图形',
  // 2026-10-17 新增：人员信息表头设置（列顺序/显隐/列名）
  personnel_employee_columns: '人员信息表头设置',
  // 2026-10-17 新增：HRM 表头设置（员工管理 / 意向人才库）
  hrm_employee_columns: '员工管理表头设置',
  hrm_talent_columns: '意向人才库表头设置',
  hrm_departments: '部门设置',
  // 2026-10-17 新增：HRM 列表排序（部门顺序 / 部门内人员顺序）
  hrm_department_order: '部门排序',
  hrm_department_member_order: '部门内人员排序',
  // 2026-12-20 新增：AI 助手模型配置（密钥为账号加密后的密文）
  ai_assistant_models: 'AI 助手模型配置',
  hrm_employee_data: '员工档案',
  hrm_talent_data: '人才库',
  mushroom_config: '菇种配置',
  shift_config: '班次配置',
  room_production_config: '菇房产能配置',
  number_config: '编号配置',
};

/** 设置类 dataType 集合（提示里不显示「N 条」，改为列出设置名） */
const SETTINGS_TYPES = new Set(
  BACKUP_ITEMS.filter((b) => b.isSettings).map((b) => b.dataType),
);

/** 生成「人员 108 条、考勤 9494 条…」形式的还原明细文案（不含设置类） */
function formatRestoredCounts(counts: Record<string, number>): string {
  const parts: string[] = [];
  for (const [dataType, count] of Object.entries(counts)) {
    if (dataType.includes('config')) continue; // 配置类不展示条数
    if (SETTINGS_TYPES.has(dataType)) continue; // 设置类单独列出
    const label = RESTORE_LABELS[dataType] ?? dataType;
    parts.push(`${label} ${count} 条`);
  }
  return parts.join('、');
}

/** 生成「岗位单价/默认人员、每日默认产量、综合烘干率」形式的设置同步文案 */
function formatRestoredSettings(counts: Record<string, number>): string {
  const names: string[] = [];
  for (const dataType of Object.keys(counts)) {
    if (!SETTINGS_TYPES.has(dataType)) continue;
    names.push(RESTORE_LABELS[dataType] ?? dataType);
  }
  return names.join('、');
}

/** 上次上传哈希记录的 localStorage key 前缀（按用户隔离） */
const LAST_UPLOAD_HASH_KEY_PREFIX = 'mogu_last_upload_hash_';

/**
 * 上传目标的哈希命名空间（2026-11-12）
 *
 * 同一份数据要分别投递到「主服务器」和「备份服务器」，两台机器各自维护
 * 一份「上次上传哈希」，才能各自判断自己缺哪些数据：
 *   - primary：key 沿用旧格式（`mogu_last_upload_hash_<userId>`），
 *     老客户端升级后不会因为换 key 而全量重传；
 *   - backup：key 多加一段 `backup_`，与主服务器互不干扰。
 */
export type UploadScope = 'primary' | 'backup';

/** 上传进度回调 */
export interface UploadProgress {
  phase: 'collecting' | 'uploading' | 'done';
  current: number;
  total: number;
  message: string;
}

/** 下载进度回调 */
export interface DownloadProgress {
  phase: 'downloading' | 'restoring' | 'done';
  current: number;
  total: number;
  message: string;
}

/**
 * 简单快速哈希函数（DJB2 变体）
 * 用于检测数据是否变更，无需加密级安全性
 *
 * 2026-XX 导出为公共函数：.mogubak 备份包（mogubak.ts）的 manifest 指纹
 * 必须与本算法一致，导入时才能逐条复算校验。
 */
export function computeHash(str: string): string {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash) ^ str.charCodeAt(i);
  }
  // 转为无符号 32 位十六进制
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * 获取当前用户的哈希记录 key
 * @param scope 上传目标命名空间（primary=主服务器，backup=备份服务器）
 */
function getHashStorageKey(scope: UploadScope = 'primary'): string {
  const userId = getCurrentUserId();
  const scopePart = scope === 'backup' ? 'backup_' : '';
  return `${LAST_UPLOAD_HASH_KEY_PREFIX}${scopePart}${userId ?? 'guest'}`;
}

/**
 * 「上次上传目标」记录 key（2026-11-27）
 *
 * 哈希只描述「这份数据长什么样」，不描述「传给谁了」。
 * 换了服务器后旧哈希必须作废，否则会把「传到 A 服务器」当成「B 服务器也已最新」。
 */
function getHashTargetKey(scope: UploadScope = 'primary'): string {
  const userId = getCurrentUserId();
  const scopePart = scope === 'backup' ? 'backup_' : '';
  return `mogu_last_upload_target_${scopePart}${userId ?? 'guest'}`;
}

/**
 * 读取上次上传的哈希记录
 * @param scope 上传目标命名空间（primary=主服务器，backup=备份服务器）
 * @param targetBase 本次投递的服务器地址；与上次记录不一致时视为首次上传（全量重传）
 */
function loadLastUploadHashes(
  scope: UploadScope = 'primary',
  targetBase?: string,
): Record<string, string> {
  const key = getHashStorageKey(scope);
  const target = (targetBase ?? getServerBaseUrl()).replace(/\/+$/, '');
  try {
    const storedTarget = (localStorage.getItem(getHashTargetKey(scope)) || '').replace(/\/+$/, '');
    /**
     * 2026-11-27：上传目标变了 → 清空哈希，按全量重传。
     * 旧版本曾把数据传到「本机 8000 的内置更新服务器（SQLite）」并落了哈希，
     * 修好地址后如果不作废旧哈希，这些数据会被判成「未变更」而永久漏传到真服务器。
     */
    if (storedTarget && storedTarget !== target) {
      console.warn('[Backup] 上传目标已变更（', storedTarget, '→', target, '），清空哈希记录，全量重传');
      localStorage.removeItem(key);
      localStorage.removeItem(getHashTargetKey(scope));
      return {};
    }
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw) as Record<string, string>;
  } catch { /* ignore */ }
  return {};
}

/**
 * 保存本次上传的哈希记录
 * @param scope 上传目标命名空间（primary=主服务器，backup=备份服务器）
 * @param targetBase 本次投递的服务器地址（随哈希一起记录，供下次判断目标是否变更）
 */
function saveLastUploadHashes(
  hashes: Record<string, string>,
  scope: UploadScope = 'primary',
  targetBase?: string,
): void {
  try {
    localStorage.setItem(getHashStorageKey(scope), JSON.stringify(hashes));
    const target = targetBase ?? getServerBaseUrl();
    if (target) localStorage.setItem(getHashTargetKey(scope), target.replace(/\/+$/, ''));
  } catch { /* ignore */ }
}

/**
 * 检查公网服务器是否可达
 * 先走共享缓存；不可达时强制绕过缓存重试一次（避免偶发网络抖动被缓存放大成"服务器不可达"）
 */
export async function checkPublicServerHealth(): Promise<boolean> {
  const cached = await checkHealthWithCache(`${getServerBaseUrl()}/api/health`);
  if (cached) return true;
  // 缓存判负 → 5s 后直连重试两次（Tailscale Funnel 偶发抖动很常见）
  for (let i = 0; i < 2; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    try {
      const resp = await fetchWithTimeout(`${getServerBaseUrl()}/api/health`, { method: 'GET' }, 8000);
      if (resp.ok) return true;
    } catch { /* 继续重试 */ }
  }
  // 2026-11-06：仍不可达 → 桌面端切换到备用地址（Tailscale 内网 IP / 本机）后再测一次，
  // 避免公网 Funnel 抖动直接表现为「当前离线，无法上传」。
  if (await switchServerBaseOnFailure()) {
    try {
      const resp = await fetchWithTimeout(`${getServerBaseUrl()}/api/health`, { method: 'GET' }, 6000);
      if (resp.ok) return true;
    } catch { /* ignore */ }
  }
  return false;
}

/**
 * 收集用户所有业务数据（按 BACKUP_ITEMS 存储类型分发）
 *
 * 返回结构：{ [dataType]: payload | null }
 *   - IndexedDB 表：从 adapter.loadAll 收集；config 类取首条；其他取 entries 全量
 *   - localStorage 表：直接读对应 key 的字符串并 JSON.parse；
 *                     缺失返回 null
 *
 * 2026-XX 导出为公共函数：.mogubak 备份包导出（mogubak.ts）复用同一采集口径，
 * 保证「云备份」与「本地备份包」内容一致。
 */
export async function collectBusinessData(): Promise<Record<string, unknown>> {
  const data: Record<string, unknown> = {};
  const adapter = getStorageAdapter();
  await adapter.init();

  for (const item of BACKUP_ITEMS) {
    if (item.dataType === 'purchase_materials') {
      // 2026-12-06：耗材申购存在独立 IndexedDB 库，用专用读写（含参考图片 dataURL）
      try {
        const list = await loadPurchaseItems();
        data[item.dataType] = list.length > 0 ? list : null;
      } catch {
        data[item.dataType] = null;
      }
      continue;
    }
    if (item.dataType === 'purchase_catalog') {
      // 2026-12-06：耗材物资库（常用申购清单）同一个独立库，专用读写
      try {
        const list = await loadPurchaseCatalog();
        data[item.dataType] = list.length > 0 ? list : null;
      } catch {
        data[item.dataType] = null;
      }
      continue;
    }
    if (item.storage === 'indexeddb') {
      let idbPayload: unknown = null;
      try {
        if (isConfigTable(item.dataType)) {
          // 配置类表：单对象存于首条记录
          const map = await adapter.loadAll(item.dataType);
          const entries = Array.from(map.entries());
          idbPayload = entries[0]?.[1] ?? null;
        } else {
          // 数组类表：业务侧统一以单键 'all' 存整段数组（saveData(table,'all',arr)）
          //
          // v0.1.996 修复：旧版无条件用 `loadAll().map(v => v)` 收集，
          // 在 store 中既存在 'all'（整段数组）又存在历史散写 id 键时，
          // 会把整段数组当成一个元素，产出 `[[...]]` 双层数组并固化到服务端。
          // 现在优先取 'all' 键；仅在缺失时才回退到全量收集并展平。
          const primary = await adapter.loadData(item.dataType, ARRAY_TABLE_KEY);
          if (Array.isArray(primary)) {
            idbPayload = primary.length > 0 ? primary : null;
          } else {
            const map = await adapter.loadAll(item.dataType);
            const collected = extractAuthoritativeRecords(Array.from(map.values()));
            idbPayload = collected.length > 0 ? collected : null;
          }
        }
      } catch {
        idbPayload = null;
      }
      // v0.3.86：IDB 为空/残缺时回退 legacy localStorage 镜像（详见 LEGACY_MIRROR_KEYS 注释）
      data[item.dataType] = collectWithMirrorFallback(item.dataType, idbPayload);
    } else {
      // localstorage（按备份项声明的作用域解析真实 key）
      try {
        const key = resolveLocalKey(item);
        const raw = localStorage.getItem(key);
        if (raw == null) {
          data[item.dataType] = null;
        } else {
          // 原始字符串型设置（如 'v1'/'v2'）不做 JSON 解析；
          // 其余走压缩感知解析（阶段计件记录为 gzip+base64 存储）
          data[item.dataType] = item.localStorageRaw ? raw : parseStoredJson(key, raw);
        }
      } catch {
        data[item.dataType] = null;
      }
    }
  }
  return data;
}

/**
 * 收集操作历史数据
 * 2026-XX 导出为公共函数：.mogubak 备份包导出（mogubak.ts）复用同一采集口径。
 */
export function collectOperationLogs(): { offlineLogs: unknown[]; cachedLogs: unknown[] } {
  const offlineRaw = localStorage.getItem(getUserScopedKey('mogu_offline_operation_logs'));
  const cachedRaw = localStorage.getItem(getUserScopedKey('mogu_user_operations_cache'));
  return {
    offlineLogs: offlineRaw ? JSON.parse(offlineRaw) : [],
    cachedLogs: cachedRaw ? JSON.parse(cachedRaw) : [],
  };
}

/**
 * 计算操作日志的哈希（用于检测是否有新日志）
 * 用日志条数和最后一条日志的时间戳组合作为指纹
 */
function computeLogsHash(logs: unknown[]): string {
  if (logs.length === 0) return 'empty';
  const lastLog = logs[logs.length - 1] as any;
  const fingerprint = `${logs.length}_${lastLog?.timestamp || lastLog?.time || ''}_${lastLog?.id || ''}`;
  return computeHash(fingerprint);
}

/** 登出前未上传检测结果（2026-09-29 修复 3） */
export interface UnsyncedChangesReport {
  /** 是否已登录（未登录无从比对，count=0） */
  loggedIn: boolean;
  /** 有变更未上传的业务项数量；-1 = 检测失败（不应阻塞登出） */
  count: number;
  /** 有变更未上传的业务项中文名列表 */
  labels: string[];
}

/**
 * 检测当前登录用户是否有「有变更但尚未上传到服务器」的业务数据
 * 口径与 uploadAllUserData 一致：collectBusinessData 哈希 vs 上次上传哈希记录。
 * 注：v0.3.86 的「本地缺失」项由 uploadAllUserData 单独告警，不属于「有变更未上传」，此处仍跳过。
 * 供退出登录前弹窗保护使用，只读、零副作用（不写任何存储/网络）。
 */
export async function detectUnsyncedChanges(): Promise<UnsyncedChangesReport> {
  const user = getCurrentUser();
  if (!user) return { loggedIn: false, count: 0, labels: [] };
  try {
    const businessData = await collectBusinessData();
    const lastHashes = loadLastUploadHashes();
    const labels: string[] = [];
    for (const item of BACKUP_ITEMS) {
      const payload = businessData[item.dataType];
      if (payload === null || payload === undefined) continue;
      const currentHash = computeHash(JSON.stringify(payload));
      if (currentHash !== lastHashes[item.dataType]) {
        labels.push(dataTypeLabel(item.dataType));
      }
    }
    return { loggedIn: true, count: labels.length, labels };
  } catch {
    // 检测失败不阻塞登出（可用性优先），count=-1 供调用方识别
    return { loggedIn: true, count: -1, labels: [] };
  }
}

/**
 * 带重试的 fetch（公网链路较慢/不稳，大载荷需按体积自适应超时）
 * - 超时 = 基础 60s + 每 KB 100ms（按 ~10KB/s 保守估算），上限 300s
 * - 失败/超时自动重试（间隔 2s/5s/10s），429 限流时等待后重试
 */
/**
 * 上传请求体压缩（2026-11-27）
 *
 * 业务快照单项可达 9MB（考勤 / 阶段计件全量）。这种体积走 Tailscale Funnel 或
 * DERP 中继时经常跑不完：客户端 5 分钟超时 abort → nginx 收到截断的 JSON → 400。
 * 用户侧表现就是「点了上传、数据没上去」。
 *
 * 现在超过 512KB 的请求体用 gzip 压缩（JSON 压缩率通常 5~10 倍），
 * 服务端 app.js 已支持 `Content-Encoding: gzip`（解压后再走原逻辑）。
 * 浏览器不支持 CompressionStream 或压不动时自动退回明文，不影响老环境。
 */
const GZIP_BODY_THRESHOLD = 512 * 1024;

interface EncodedBody {
  body: BodyInit;
  headers: Record<string, string>;
  bytes: number;
  compressed: boolean;
}

async function encodeUploadBody(text: string): Promise<EncodedBody> {
  const plain: EncodedBody = {
    body: text,
    headers: { 'Content-Type': 'application/json' },
    bytes: text.length,
    compressed: false,
  };
  if (text.length < GZIP_BODY_THRESHOLD) return plain;
  try {
    if (typeof CompressionStream === 'undefined') return plain;
    const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
    const buf = await new Response(stream).arrayBuffer();
    // 压不动（已经是高熵内容）就别加 gzip 头，省一次无意义的解压
    if (buf.byteLength >= text.length * 0.9) return plain;
    return {
      body: buf,
      headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' },
      bytes: buf.byteLength,
      compressed: true,
    };
  } catch {
    return plain;
  }
}

async function fetchWithRetry(
  url: string,
  options: RequestInit,
  bodySizeBytes: number,
  onRetry?: (attempt: number, waitMs: number) => void,
): Promise<Response> {
  // 2026-11-27：上限 300s → 600s。9MB 级快照走慢链路（Funnel/DERP）时常超过 5 分钟，
  // 客户端提前 abort → nginx 收到截断的 body → 400 invalid_json（用户看到「上传失败」）。
  const timeout = Math.min(60000 + Math.ceil(bodySizeBytes / 1024) * 100, 600000);
  const waits = [2000, 5000, 10000];
  let lastErr: unknown = null;

  for (let attempt = 0; attempt <= waits.length; attempt++) {
    if (attempt > 0) {
      const wait = waits[attempt - 1];
      onRetry?.(attempt, wait);
      await new Promise((r) => setTimeout(r, wait));
    }
    try {
      const resp = await fetchWithTimeout(url, options, timeout);
      // 限流：等待 15s 后重试
      if (resp.status === 429 && attempt < waits.length) {
        onRetry?.(attempt + 1, 15000);
        await new Promise((r) => setTimeout(r, 15000));
        continue;
      }
      return resp;
    } catch (err) {
      lastErr = err;
      // 用户主动取消（非超时）不重试
      if (err instanceof DOMException && err.name === 'NotAllowedError') throw err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('网络请求失败');
}

/** 把 AbortError 等底层错误转成用户可读的中文提示 */
function friendlyNetworkError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err || '');
  if (msg.includes('signal is aborted') || msg.includes('The operation was aborted') || msg.includes('AbortError')) {
    return '网络超时：数据量较大且公网链路较慢，上传未在限时内完成，请重试（已自动分段上传，若仍失败请检查网络）';
  }
  if (msg.includes('fetch') || msg.includes('network') || msg.includes('SOCKET')) {
    return '网络连接异常：无法连通公网服务器，请检查网络后重试';
  }
  return msg || '未知错误';
}

/** 单项业务数据的「历史数据消除」风险 */
export interface UploadRiskEntry {
  dataType: string;
  label: string;
  /** 服务器上存在、但本次上传快照中不存在（将被覆盖消除）的记录/键数 */
  missingCount: number;
  /** 涉及月份（'YYYY-MM' 升序；无法判定月份的记录不列入） */
  missingMonths: string[];
}

/** 上传前风险扫描报告 */
export interface UploadRiskReport {
  entries: UploadRiskEntry[];
  totalMissing: number;
}

/**
 * 上传前风险扫描（2026-09-22 用户需求）：检测本次上传是否会覆盖/消除服务器上的
 * 历史（跨月）数据。对每个「有变更且将被上传」的业务数据项，取服务器最新快照，
 * 统计其中「本地已不存在」的记录数与涉及月份；设置项/配置表为正常同步口径，不做检测。
 * 扫描失败（网络等）不阻塞上传流程（返回空报告）。
 */
async function collectUploadRiskReport(
  userId: string | number,
  changed: { data_type: string; payload: unknown }[],
): Promise<UploadRiskReport> {
  const report: UploadRiskReport = { entries: [], totalMissing: 0 };
  try {
    const resp = await fetchWithTimeout(
      `${getServerBaseUrl()}/api/data/latest?user_id=${userId}`,
      { method: 'GET' },
      60000,
    );
    if (!resp.ok) return report;
    const json = await resp.json();
    if (!json?.success || !Array.isArray(json.data)) return report;

    const latestPayloadByType = new Map<string, unknown>();
    for (const record of json.data) {
      if (record?.data_type) latestPayloadByType.set(record.data_type, record?.payload);
    }
    const itemByType = new Map(BACKUP_ITEMS.map((b) => [b.dataType, b]));

    for (const changedItem of changed) {
      const item = itemByType.get(changedItem.data_type);
      if (!item || !isMergeableBusinessItem(item)) continue; // 设置项/配置表按正常同步，不做消除检测
      const serverPayload = latestPayloadByType.get(changedItem.data_type);
      if (serverPayload === undefined || serverPayload === null) continue; // 服务器尚无该类型数据
      const localPayload = Array.isArray(changedItem.payload)
        ? extractAuthoritativeRecords(changedItem.payload)
        : changedItem.payload;
      const serverNormalized = Array.isArray(serverPayload)
        ? extractAuthoritativeRecords(serverPayload)
        : serverPayload;
      const risk = computeEliminatedRisk(localPayload, serverNormalized);
      if (risk.missingCount > 0) {
        report.entries.push({
          dataType: changedItem.data_type,
          label: dataTypeLabel(changedItem.data_type),
          missingCount: risk.missingCount,
          missingMonths: risk.missingMonths,
        });
        report.totalMissing += risk.missingCount;
      }
    }
  } catch {
    // 风险扫描失败不阻塞上传（保持可用性）；弹窗保护仅在扫描成功且确有风险时出现
  }
  return report;
}

/**
 * 上传用户所有数据到公网服务器
 * 自动检测数据变更，未改动的数据跳过上传
 * v0.1.997 修复：按数据项逐项上传（避免单个巨型请求超时被 abort），
 * 每项成功后立即记录哈希，失败项自动重试，最终汇报失败项。
 * 2026-09-22 上传保护：上传前扫描「将覆盖/消除服务器历史（跨月）数据」的风险，
 * 确有风险且调用方提供 onRiskConfirm 时弹窗确认，用户取消则中止上传。
 * 2026-12-12 口径统一：**只有用户手动点「上传数据」时才传 onRiskConfirm**；
 * 自动上传（changeAutoUpload / idleAutoSync）一律不传 → 风险项直接静默覆盖。
 */
/** 上传参数（2026-11-12 扩展：支持指定目标服务器、哈希命名空间与后台让路判定） */
export interface UploadAllOptions {
  /** 风险确认回调：resolve(true)=仍要上传（覆盖）；resolve(false)=取消上传。
   *  自动上传（变更后 / 空闲静默）不传此参数 = 静默覆盖；仅手动上传会传。 */
  onRiskConfirm?: (report: UploadRiskReport) => Promise<boolean>;
  /** 上传目标服务器根地址；缺省=当前生效服务器 */
  targetBaseUrl?: string;
  /** 哈希命名空间（primary=主服务器，backup=备份服务器），缺省 primary */
  scope?: UploadScope;
  /** 跳过「覆盖历史数据」风险扫描（备份投递无需再扫一遍） */
  skipRiskCheck?: boolean;
  /**
   * 每处理完一项后询问「是否继续」。
   * 后台静默上传用它实现「用户一碰电脑就立即收手」。
   */
  shouldContinue?: () => boolean | Promise<boolean>;
  /**
   * v0.3.86：强制全量上传 —— 忽略「与上次哈希一致则跳过」的判断，
   * 把所有能采集到的业务数据重新发一遍。
   * 用于「服务端快照被覆盖/落后于本地，但本地哈希记录显示已上传」的修复场景。
   * 后台自动上传不传此选项，保持增量语义。
   */
  forceFullUpload?: boolean;
}

/** v0.3.86：上传结果。新增 missingItems，杜绝「一项都没传上去却提示成功」的假成功 */
export interface UploadAllResult {
  success: boolean;
  message: string;
  uploadedCount: number;
  skippedCount: number;
  /** 本地 IDB 与 legacy 镜像都采集不到的数据项中文名（本次未上传） */
  missingItems: string[];
}

export async function uploadAllUserData(
  onProgress?: (p: UploadProgress) => void,
  options?: UploadAllOptions,
): Promise<UploadAllResult> {
  const user = getCurrentUser();
  if (!user) {
    return { success: false, message: '请先登录后再上传数据', uploadedCount: 0, skippedCount: 0, missingItems: [] };
  }

  // 2026-12-20：程序运维「只读查看指定用户」期间禁止上传，确保不改动对方云端数据
  if (!guardWrite('上传接口.uploadAllUserData')) {
    return { success: false, message: '当前为只读查看模式，不会上传数据', uploadedCount: 0, skippedCount: 0, missingItems: [] };
  }

  const userId = getCurrentUserId();
  const username = getCurrentUsername();
  /** 本次投递的目标服务器（主服务器或备份服务器） */
  const targetBase = (options?.targetBaseUrl ?? getServerBaseUrl()).replace(/\/+$/, '');
  /** 哈希命名空间：两台服务器各自记录「自己收到了什么」 */
  const scope: UploadScope = options?.scope ?? 'primary';

  try {
    onProgress?.({ phase: 'collecting', current: 0, total: 1, message: '正在收集本地数据...' });

    const businessData = await collectBusinessData();
    const { offlineLogs, cachedLogs } = collectOperationLogs();
    const allLogs = [...offlineLogs, ...cachedLogs];

    // 加载上次上传的哈希记录（目标服务器变了会返回空表 → 全量重传）
    const lastHashes = loadLastUploadHashes(scope, targetBase);
    const newHashes: Record<string, string> = { ...lastHashes };

    const totalItems = BACKUP_ITEMS.length + 1;
    let uploadedCount = 0;
    let skippedCount = 0;
    const failedItems: string[] = [];

    onProgress?.({ phase: 'uploading', current: 0, total: totalItems, message: '正在检测数据变更...' });

    // 筛选出有变更的业务数据（按 BACKUP_ITEMS 走）
    const changedBusinessItems: { data_type: string; payload: unknown }[] = [];
    /**
     * v0.3.86 根因修复：旧版把 `payload == null` 计入 skippedCount 的「未变更」，
     * 于是「上传 0 项、跳过全部」也提示成功、nginx 收不到任何上传请求。
     * 现在单独记为「本地缺失」，不计入 skippedCount，并在结果里明确告警。
     */
    const missingItems: string[] = [];
    for (const item of BACKUP_ITEMS) {
      const payload = businessData[item.dataType];
      if (payload === null || payload === undefined) {
        missingItems.push(dataTypeLabel(item.dataType));
        continue;
      }

      // 计算当前数据哈希
      const currentHash = computeHash(JSON.stringify(payload));
      const lastHash = lastHashes[item.dataType];

      if (currentHash === lastHash && !options?.forceFullUpload) {
        // 数据未变更，跳过（forceFullUpload 时仍强制重传）
        skippedCount++;
      } else {
        // 数据有变更（或强制全量），加入上传队列
        changedBusinessItems.push({ data_type: item.dataType, payload });
        newHashes[item.dataType] = currentHash;
      }
    }

    if (changedBusinessItems.length > 0) {
      // ===== 2026-09-22 上传保护：检测本次上传是否会覆盖/消除服务器历史（跨月）数据 =====
      // 备份投递（scope=backup）不重复扫描：同一份数据刚刚已通过主服务器的人工确认，
      // 而且备份库里本就该与本地保持一致，强行拦截会让备份长期落后。
      if (scope === 'primary' && !options?.skipRiskCheck) {
        onProgress?.({ phase: 'uploading', current: 0, total: totalItems, message: '正在检测历史数据覆盖风险...' });
        const riskReport = await collectUploadRiskReport(userId, changedBusinessItems);
        if (riskReport.totalMissing > 0 && options?.onRiskConfirm) {
          const confirmed = await options.onRiskConfirm(riskReport);
          if (!confirmed) {
            onProgress?.({ phase: 'done', current: 0, total: 1, message: '已取消上传，本地与服务器数据均未修改' });
            return {
              success: false,
              message: `已取消上传：检测到本次上传将覆盖服务器上 ${riskReport.totalMissing} 条本地已不存在的数据（可能为跨月历史记录）。若需保留请先「下载数据」合并后再上传。本地与服务器数据均未做任何修改。`,
              uploadedCount: 0,
              skippedCount: 0,
              missingItems,
            };
          }
        }
      }

      // 按数据项逐项上传：每项独立超时（按体积自适应）+ 自动重试，
      // 单项失败不拖垮整批；成功一项立即落哈希（断点续传语义，重试只传剩余项）
      for (let i = 0; i < changedBusinessItems.length; i++) {
        // 后台静默上传：用户一旦重新操作电脑就立即收手。
        // 未上传项必须回滚哈希，否则下次会误判「已上传」而永久漏传。
        if (options?.shouldContinue && !(await options.shouldContinue())) {
          for (const rest of changedBusinessItems.slice(i)) {
            if (lastHashes[rest.data_type] !== undefined) {
              newHashes[rest.data_type] = lastHashes[rest.data_type];
            } else {
              delete newHashes[rest.data_type];
            }
          }
          console.log('[Backup] 检测到用户恢复操作，暂停本次后台上传');
          break;
        }
        const item = changedBusinessItems[i];
        const itemLabel = dataTypeLabel(item.data_type);

        onProgress?.({
          phase: 'uploading',
          current: i,
          total: totalItems,
          message: `正在上传 ${itemLabel}（${i + 1}/${changedBusinessItems.length}）...`,
        });

        const body = JSON.stringify({
          client_id: getClientId(),
          user_id: userId,
          username,
          items: [{ ...item, upload_time: new Date().toISOString() }],
        });
        // 大快照压缩后上传（见 encodeUploadBody：慢链路 9MB 常常传不完 → 400）
        const encoded = await encodeUploadBody(body);

        try {
          const resp = await fetchWithRetry(
            `${targetBase}/api/upload/batch`,
            {
              method: 'POST',
              headers: encoded.headers,
              body: encoded.body,
            },
            encoded.bytes,
            (_attempt, waitMs) => {
              onProgress?.({
                phase: 'uploading',
                current: i,
                total: totalItems,
                message: `${itemLabel} 上传重试中（${Math.round(waitMs / 1000)}s 后自动继续）...`,
              });
            },
          );
          if (resp.ok) {
            uploadedCount++;
            saveLastUploadHashes(newHashes, scope, targetBase); // 逐项落盘，中断后重传只传剩余项
          } else {
            // 上传失败，回滚该项哈希
            if (lastHashes[item.data_type] !== undefined) {
              newHashes[item.data_type] = lastHashes[item.data_type];
            } else {
              delete newHashes[item.data_type];
            }
            failedItems.push(itemLabel);
          }
        } catch (err) {
          if (lastHashes[item.data_type] !== undefined) {
            newHashes[item.data_type] = lastHashes[item.data_type];
          } else {
            delete newHashes[item.data_type];
          }
          failedItems.push(itemLabel);
          // 连续网络级失败（超时/断连）则提前终止剩余项，避免逐个慢失败
          const msg = err instanceof Error ? err.message : '';
          if (msg.includes('aborted') || msg.includes('fetch') || msg.includes('SOCKET')) {
            for (const rest of changedBusinessItems.slice(i + 1)) {
              const restLabel = dataTypeLabel(rest.data_type);
              if (lastHashes[rest.data_type] !== undefined) {
                newHashes[rest.data_type] = lastHashes[rest.data_type];
              } else {
                delete newHashes[rest.data_type];
              }
              failedItems.push(restLabel);
            }
            break;
          }
        }
      }
      saveLastUploadHashes(newHashes, scope, targetBase);
    }

    const businessUploaded = changedBusinessItems.length - failedItems.length;
    const businessSkipped =
      BACKUP_ITEMS.length -
      changedBusinessItems.length -
      BACKUP_ITEMS.filter((b) => businessData[b.dataType] === null || businessData[b.dataType] === undefined).length;

    onProgress?.({
      phase: 'uploading',
      current: businessUploaded,
      total: totalItems,
      message: `业务数据处理完成（上传 ${businessUploaded} 项，跳过 ${businessSkipped} 项未变更${missingItems.length > 0 ? `，⚠ ${missingItems.length} 项本地缺失未上传：${missingItems.join('、')}` : ''}）`,
    });

    // 检测操作日志是否有变更
    const logsHash = computeLogsHash(allLogs);
    const lastLogsHash = lastHashes['operation_logs'];

    if (allLogs.length > 0 && logsHash !== lastLogsHash) {
      onProgress?.({
        phase: 'uploading',
        current: businessUploaded,
        total: totalItems,
        message: `正在上传操作日志（${allLogs.length} 条）...`,
      });

      const logsBody = JSON.stringify({
        client_id: getClientId(),
        user_id: userId,
        username,
        logs: allLogs,
      });
      const encodedLogs = await encodeUploadBody(logsBody);

      try {
        const resp = await fetchWithRetry(
          `${targetBase}/api/operation/log/batch`,
          {
            method: 'POST',
            headers: encodedLogs.headers,
            body: encodedLogs.body,
          },
          encodedLogs.bytes,
        );
        if (resp.ok) {
          uploadedCount += 1;
          newHashes['operation_logs'] = logsHash;
        } else {
          failedItems.push('操作日志');
        }
      } catch {
        failedItems.push('操作日志');
      }
    } else if (allLogs.length > 0) {
      skippedCount++;
    }

    // 保存本次上传的哈希记录
    saveLastUploadHashes(newHashes, scope, targetBase);

    /**
     * 2026-11-27：文案降噪。
     * 这些项多半是**本机本来就没有数据**（模块未启用 / 从未录入 / IndexedDB 分库为空），
     * 旧文案用「⚠ 本地未采集到…请先下载数据」把它们说成故障，用户会以为上传失败。
     */
    const missingNote = missingItems.length > 0
      ? `；另有 ${missingItems.length} 项本机暂无数据、本次未上传（${missingItems.join('、')}），需补齐请先「下载数据」`
      : '';
    /**
     * 本次真正投递到哪台服务器（写进提示里，避免用户以为传到了别处）
     * 本机回环会换算成员工认得的服务器地址，不再显示 127.0.0.1:8000。
     */
    const targetHost = getServerDisplayAddress();

    // 上传成功说明服务器可达：立刻纠正网络状态，避免「已经传上去了还挂着离线横幅」
    markServerReachable();

    // 有失败项：不标记整体成功，明确告知哪些项失败（成功的项哈希已落盘，重试只传剩余项）
    if (failedItems.length > 0) {
      const failMsg = `部分数据上传失败（${failedItems.join('、')}），其余已成功。请点击「上传」重试，已成功的项不会重复传输${missingNote}`;
      onProgress?.({ phase: 'done', current: totalItems, total: totalItems, message: failMsg });
      return {
        success: false,
        message: failMsg,
        uploadedCount,
        skippedCount,
        missingItems,
      };
    }

    /**
     * 「假成功」判定（v0.3.86 引入，2026-11-27 修正）
     *
     * 旧条件 `changed===0 && missing>0` 误伤了最常见的正常情况：
     * 上一轮刚传完、本轮没有任何改动（全部命中「未变更」），此时 changed=0，
     * 只要本机恰好有几项本来就没数据，就会被判成「上传未完成」——用户反复看到
     * 「本次没有任何业务数据上传到服务器」，以为上传坏了。
     *
     * 正确口径：只有**一项都没上传、也没有任何一项是「已是最新」**时才算失败
     * （即本地确实拿不出任何业务数据）。有跳过项说明服务器上的数据就是最新的。
     */
    const nothingBusinessUploaded = uploadedCount === 0 && skippedCount === 0;
    const doneMessage = nothingBusinessUploaded
      ? `上传未完成：本次没有任何业务数据上传到服务器，本地也读不到数据（${missingItems.join('、') || '全部为空'}）。请先「下载数据」恢复本地数据，或检查本机 IndexedDB / 浏览器存储后再上传。`
      : `数据已上传至服务器 ${targetHost}，上传 ${uploadedCount} 项，跳过 ${skippedCount} 项未变更数据${missingNote}`;

    onProgress?.({
      phase: 'done',
      current: totalItems,
      total: totalItems,
      message: `数据上传完成，共上传 ${uploadedCount} 项，跳过 ${skippedCount} 项未变更${missingItems.length > 0 ? `，⚠ ${missingItems.length} 项本地缺失未上传` : ''}`,
    });

    return {
      success: !nothingBusinessUploaded,
      message: doneMessage,
      uploadedCount,
      skippedCount,
      missingItems,
    };
  } catch (err) {
    const msg = friendlyNetworkError(err);
    onProgress?.({ phase: 'done', current: 0, total: 1, message: `上传失败：${msg}` });
    return { success: false, message: `上传失败：${msg}`, uploadedCount: 0, skippedCount: 0, missingItems: [] };
  }
}

/**
 * 从公网服务器下载用户数据并恢复到本地
 */
export async function downloadAllUserData(
  onProgress?: (p: DownloadProgress) => void,
): Promise<{
  success: boolean;
  message: string;
  downloadedCount: number;
  restoredTables: string[];
  restoredLocalKeys: string[];
  skippedEmpty: string[];
  restoredCounts: Record<string, number>;
}> {
  const user = getCurrentUser();
  if (!user) {
    return {
      success: false,
      message: '请先登录后再下载数据',
      downloadedCount: 0,
      restoredTables: [],
      restoredLocalKeys: [],
      skippedEmpty: [],
      restoredCounts: {},
    };
  }

  const userId = getCurrentUserId();

  /**
   * 2026-11-24：还原前先腾出空间。
   * 计件记录已达 2.1M 字符，若「工资公式迁移」遗留的整份备份还占着配额，
   * 合并后的计件记录必然写不进去（表现为下载后计件记录缺失）。
   */
  const freedChars = freeReclaimableLocalStorage();
  if (freedChars > 0) {
    console.log(`[Backup] 下载前释放本地空间 ${freedChars} 字符`);
  }

  try {
    onProgress?.({ phase: 'downloading', current: 0, total: 2, message: '正在下载操作记录...' });

    const logResp = await fetchWithTimeout(
      `${getServerBaseUrl()}/api/operation/log?user_id=${userId}&limit=1000`,
      { method: 'GET' },
      30000,
    );

    let downloadedCount = 0;
    let logCount = 0;
    if (logResp.ok) {
      const data = await logResp.json();
      if (data.success && Array.isArray(data.data)) {
        const logs = data.data;
        localStorage.setItem(getUserScopedKey('mogu_user_operations_cache'), JSON.stringify(logs.slice(0, 500)));
        logCount = logs.length;
        downloadedCount += logCount;
      }
    }

    onProgress?.({ phase: 'downloading', current: 1, total: 2, message: '正在下载业务数据...' });

    // 优先使用「按 data_type 取最新快照」接口（v0.1.996 服务端新增）：
    // 1 次请求只回各表最新一条，避免把该用户全部历史记录（数百条、数十 MB）拉回来。
    // 兼容旧服务端：该接口不存在/失败时回退为分页拉取全部记录，再在本地取最新。
    const allRecords: Array<{ data_type?: string; upload_time?: string; payload?: unknown }> = [];
    let usedLatestApi = false;

    try {
      const latestResp = await fetchWithTimeout(
        `${getServerBaseUrl()}/api/data/latest?user_id=${userId}`,
        { method: 'GET' },
        60000,
      );
      if (latestResp.ok) {
        const latestJson = await latestResp.json();
        if (latestJson?.success && Array.isArray(latestJson.data)) {
          allRecords.push(...latestJson.data);
          usedLatestApi = true;
        }
      }
    } catch {
      // 回退到分页接口
    }

    if (!usedLatestApi) {
      // 分页拉取（服务端按 upload_time DESC 返回）。旧版固定 limit=500：
      // 记录数超过 500 时，某些 data_type 的最新快照会被截断丢弃。
      const PAGE_SIZE = 500;
      const MAX_PAGES = 8;
      for (let page = 0; page < MAX_PAGES; page++) {
        const offset = page * PAGE_SIZE;
        const resp = await fetchWithTimeout(
          `${getServerBaseUrl()}/api/data?user_id=${userId}&limit=${PAGE_SIZE}&offset=${offset}`,
          { method: 'GET' },
          60000,
        );
        if (!resp.ok) break;
        const pageData = await resp.json();
        const rows = pageData?.data;
        if (!Array.isArray(rows) || rows.length === 0) break;
        allRecords.push(...rows);
        if (rows.length < PAGE_SIZE) break;
      }
    }

    let businessRestored = 0;
    const restoredTables: string[] = [];
    const restoredLocalKeys: string[] = [];
    const skippedEmpty: string[] = [];
    /** 因本地存储配额不足未能写入的 data_type（2026-11-24） */
    const quotaFailed: string[] = [];
    const restoredCounts: Record<string, number> = {};
    /** 各业务数据项「合并新增」进来的记录/键数（2026-09-22 本地优先合并） */
    const mergedAddedCounts: Record<string, number> = {};

    {
      // 每个 data_type 只保留【最新】快照。
      // 关键修复：服务端按 upload_time DESC 返回，旧版「后写覆盖」的写法实际
      // 会把每个类型覆盖成【最旧】的那一份（用户下载到的是远古空快照）。
      // 这里显式比较 upload_time 取最大值，与返回顺序解耦。
      const latestByType = new Map<string, { payload: unknown; uploadTime: string }>();
      for (const record of allRecords) {
        const dataType = record?.data_type;
        if (!dataType) continue;
        const uploadTime = String(record?.upload_time ?? '');
        const prev = latestByType.get(dataType);
        if (!prev || uploadTime > prev.uploadTime) {
          latestByType.set(dataType, { payload: record?.payload, uploadTime });
        }
      }

      if (latestByType.size > 0) {
        // 记录下载后的数据哈希，避免下次上传时重复上传刚下载的数据
        const downloadHashes: Record<string, string> = {};

        // 2026-XX 重构：还原逻辑提炼为共用函数 restoreBusinessPayload（备份包导入同用），
        // 本循环只保留「取最新快照 → 逐项还原 → 统计」的编排，行为与原实现一致。
        for (const [dataType, latest] of latestByType.entries()) {
          try {
            const result = await restoreBusinessPayload(dataType, latest.payload);
            if (result.quotaExceeded) {
              // 本地存储写不下（多为容量不足）→ 明确记录，绝不静默
              quotaFailed.push(dataType);
              continue;
            }
            if (result.skippedEmpty) {
              skippedEmpty.push(dataType);
              continue;
            }
            if (!result.restored) continue; // 未知类型（不在 BACKUP_ITEMS），丢弃

            businessRestored++;
            restoredCounts[dataType] = result.restoredCount;
            if (result.restoredLocalKey) {
              restoredLocalKeys.push(result.restoredLocalKey);
            } else {
              restoredTables.push(dataType);
            }
            if (result.addedCount > 0) mergedAddedCounts[dataType] = result.addedCount;
            // 记录下载数据的哈希（= **服务器快照**的哈希，不是合并结果的哈希）：
            // 合并后本地内容 = 本地 ∪ 服务器；若两者一致则哈希相同 → 下次上传跳过（无变化）；
            // 若本地有独有数据则哈希不同 → 下次上传会把合并后的并集补传回服务器，符合预期。
            downloadHashes[dataType] = computeHash(JSON.stringify(latest.payload));
          } catch {
            // ignore：单项还原失败不影响其他项
          }
        }
        downloadedCount += businessRestored;

        // 保存下载数据的哈希，避免重复上传
        if (Object.keys(downloadHashes).length > 0) {
          const lastHashes = loadLastUploadHashes();
          saveLastUploadHashes({ ...lastHashes, ...downloadHashes });
        }
      }
    }

    // 通知各数据域重载：IndexedDB 表 → Layout 重新读取并刷新 UI；
    // localStorage 键 → 合成 storage/capacity 事件使模块级缓存失效。
    // （广播实现统一收敛到 notifyLocalDataRestored，备份包导入链路共用）
    if (businessRestored > 0) {
      const detail: RestoreDetail = { restoredTables, restoredLocalKeys, skippedEmpty, restoredCounts };
      notifyLocalDataRestored(detail);
    }

    onProgress?.({
      phase: 'done',
      current: 2,
      total: 2,
      message: `数据下载完成，共恢复 ${downloadedCount} 项`,
    });

    const skippedNote = skippedEmpty.length > 0
      ? `；${skippedEmpty.length} 项服务器快照为空，已保留本地数据（${skippedEmpty.slice(0, 4).join('、')}${skippedEmpty.length > 4 ? ' 等' : ''}）`
      : '';
    const countsNote = formatRestoredCounts(restoredCounts);
    const countsText = countsNote ? `（${countsNote}）` : '';
    const settingsNote = formatRestoredSettings(restoredCounts);
    const settingsText = settingsNote ? `；设置已同步：${settingsNote}` : '';
    // 2026-09-22：合并新增统计（业务数据本地优先合并进来的条数）
    const mergedTotal = Object.values(mergedAddedCounts).reduce((s, v) => s + v, 0);
    // 2026-11-24：配额不足导致未写入 → 必须让用户看到，否则等于静默丢数据
    const quotaNote = quotaFailed.length > 0
      ? `；⚠️ 本地存储空间不足，以下数据未能写入：${quotaFailed.map(t => dataTypeLabel(t)).join('、')}（请先归档/清理历史月份或导出备份后重试）`
      : '';
    const mergeNote = mergedTotal > 0
      ? `；已按主键合并新增 ${mergedTotal} 条（${Object.keys(mergedAddedCounts).map(t => `${dataTypeLabel(t)} ${mergedAddedCounts[t]}`).slice(0, 4).join('、')}${Object.keys(mergedAddedCounts).length > 4 ? ' 等' : ''}），本地已有数据均保留`
      : '；已按主键合并（本地优先），本地数据未丢失';

    return {
      success: true,
      message: `数据已从公网服务器恢复：业务数据 ${businessRestored} 项${countsText}${settingsText}${mergeNote}${skippedNote}${quotaNote}`,
      downloadedCount,
      restoredTables,
      restoredLocalKeys,
      skippedEmpty,
      restoredCounts,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : '下载失败';
    onProgress?.({ phase: 'done', current: 0, total: 1, message: `下载失败：${msg}` });
    return {
      success: false,
      message: `下载失败：${msg}`,
      downloadedCount: 0,
      restoredTables: [],
      restoredLocalKeys: [],
      skippedEmpty: [],
      restoredCounts: {},
    };
  }
}

/**
 * 清除当前用户的上传哈希记录
 * 用于强制重新上传所有数据的场景
 */
export function clearUploadHashCache(): void {
  try {
    localStorage.removeItem(getHashStorageKey('primary'));
    localStorage.removeItem(getHashStorageKey('backup'));
    localStorage.removeItem(getHashTargetKey('primary'));
    localStorage.removeItem(getHashTargetKey('backup'));
  } catch { /* ignore */ }
}

/** 备份投递是否正在运行（避免多个入口并发投递同一批数据） */
let backupMirrorRunning = false;

/**
 * 静默备份投递（2026-11-12）
 *
 * 把本地已变更的数据再投递一份到「备份服务器」（与当前主服务器互为主备的那台）。
 * 全程不产生任何 UI 回调，只在控制台留一行日志，由空闲调度器在用户离开 10 分钟后触发。
 *
 * @returns null 表示本次不需要/不允许投递（未登录、无备份目标、已有投递在跑）
 */
export async function uploadBackupMirror(options?: {
  shouldContinue?: () => boolean | Promise<boolean>;
}): Promise<{ success: boolean; message: string } | null> {
  if (backupMirrorRunning) return null;
  if (!getCurrentUser()) return null;
  const targetBase = getMirrorBaseUrl();
  if (!targetBase) return null;

  backupMirrorRunning = true;
  try {
    const result = await uploadAllUserData(undefined, {
      targetBaseUrl: targetBase,
      scope: 'backup',
      skipRiskCheck: true,
      shouldContinue: options?.shouldContinue,
    });
    console.log(`[Backup] 静默备份至 ${targetBase}：${result.message}`);
    return { success: result.success, message: result.message };
  } catch (err) {
    console.warn('[Backup] 静默备份异常:', err);
    return { success: false, message: err instanceof Error ? err.message : String(err) };
  } finally {
    backupMirrorRunning = false;
  }
}

// ============================================================
// 2026-09-18 优化迭代（R1-2/3/4/5）：只读角色 / Boos-OA 下载数据分流
//
// 只读角色（lr_manager / bsm_manager）与 Boos-OA 的"下载数据"不走
// downloadAllUserData（自身备份还原链路），改走 readonlyDataBridge 的
// 只读适配器链（A→B'→B），数据落入 ro_cache_* 独立命名空间：
//   - 不写入本机业务存储（getUserScopedKey 作用域内容前后不变，AC-2-3）；
//   - 不参与备份/恢复/重置（NFR-2）。
// ============================================================

/**
 * 按角色获取只读查阅数据：
 *   - lr_manager  → 阶段计件全量（鹿茸菇文员快照）；
 *   - bsm_manager → 产能数据全量（双孢菇文员快照）；
 *   - boos_oa     → 两路均获取。
 * 其余角色返回失败（调用方不应分流到本函数）。
 */
export async function fetchReadonlyDataForRole(
  onProgress?: (p: DownloadProgress) => void,
): Promise<{ success: boolean; message: string; failedKinds: string[] }> {
  const role = currentBridgeRole();
  let kinds: ReadonlyKind[];
  let scopeLabel: string;
  if (role === 'boos_oa') {
    kinds = ['stage_piecework', 'capacity_data'];
    scopeLabel = '鹿茸菇阶段计件 + 双孢菇产能数据';
  } else if (role === 'lr_manager') {
    kinds = ['stage_piecework'];
    scopeLabel = '鹿茸菇阶段计件全量';
  } else if (role === 'bsm_manager') {
    kinds = ['capacity_data'];
    scopeLabel = '双孢菇产能数据全量';
  } else {
    return { success: false, message: '当前角色无需获取查阅数据', failedKinds: [] };
  }

  try {
    onProgress?.({
      phase: 'downloading',
      current: 0,
      total: kinds.length,
      message: `正在获取查阅数据（${scopeLabel}）...`,
    });
    const res = await fetchReadonlySnapshot(kinds.length === 2 ? 'both' : kinds[0]);
    if (res.ok) {
      const ts = formatFetchedAt(kinds[0]);
      onProgress?.({
        phase: 'done',
        current: kinds.length,
        total: kinds.length,
        message: `查阅数据已更新${ts ? `（数据截至 ${ts}）` : ''}`,
      });
      return {
        success: true,
        message: `查阅数据已获取（只读）：${scopeLabel}${ts ? `，数据截至 ${ts}` : ''}。数据仅用于监测看板/双孢菇数据分析展示，不写入本机业务数据`,
        failedKinds: [],
      };
    }
    onProgress?.({
      phase: 'done',
      current: 0,
      total: kinds.length,
      message: `部分查阅数据获取失败（${res.failedKinds.join('、')}），已保留上次缓存`,
    });
    return {
      success: false,
      message: `部分查阅数据获取失败（${res.failedKinds.join('、')}），已沿用上次缓存数据，请稍后重试`,
      failedKinds: res.failedKinds,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : '获取失败';
    return { success: false, message: `查阅数据获取失败：${msg}`, failedKinds: kinds };
  }
}

/** 获取离线队列大小（供 UI 展示待上传数量） */
export function getPendingUploadCount(): number {
  return getOfflineQueueSize();
}
