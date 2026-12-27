/**
 * 双孢菇生产部 · 产能数据（采菇工计件工资）数据模型与默认参数
 *
 * 口径来源：`1.双孢菇11月工资汇总（2.2）.xlsx`（参数 / 采菇工工资 / 每天采收数据 / 采菇工出勤）。
 * 详细口径见 `docs/方案-双孢菇产能数据-UI与功能设计-20261227.md` §1、§6。
 *
 * 本文件只放「类型 + 默认值 + 常量」，不含任何 React / 存储依赖，
 * 计算一律在 `src/services/bsmPieceworkCalc.ts`（纯函数，可用 node 直接跑回归）。
 */

/** 计件品种（单价可改；enabled=false 时录入页不显示该列，但历史数据保留） */
export interface IBsmPieceRate {
  id: string;
  name: string;
  /** 单价（元/kg） */
  price: number;
  enabled: boolean;
}

/** 全勤奖档位（只看二期出勤天数） */
export interface IBsmFullAttendTier {
  /** 二期出勤 ≥ 该天数 */
  minPhase2Days: number;
  /** 奖励金额（元） */
  bonus: number;
}

/** 月度总产量阶梯系数档位（按上限吨数升序，末档用极大值兜底） */
export interface IBsmMonthlyTier {
  /** 当月总产量 ≤ maxTons（吨）时取该系数 */
  maxTons: number;
  factor: number;
}

/**
 * 阶梯系数「当月总产量」取数口径（方案 Q1，默认入库合计，与 11 月表实际口径一致）
 *   - warehouse：入库合计（11 月表 425.19t → 0.4）
 *   - harvest  ：采收合计（11 月表 466.18t → 0.3）
 *   - manual   ：手工填数
 */
export type BsmTotalTonsSource = 'warehouse' | 'harvest' | 'manual';

/**
 * 新人政策设置（「新人政策 › 政策设置」弹窗维护）
 *
 * 与一期 / 二期全面联动：工资表 E/F 列（一期截止/二期起算）、H/K 列（两期出勤）、
 * 出勤明细的两期天数、每日采收的阶段徽标、新人政策名单，全部读取这一份设置。
 */
export interface IBsmNewHirePolicySettings {
  /** 一期天数（入职当天为第 1 天，默认 30 → 一期截止 = 入职+29） */
  phase1Days: number;
  /**
   * 二期天数（默认 0 = 二期不自动结束：持续至人员信息的转正日；未转正则持续）。
   * > 0 时自动计算转正日 = 二期起算日 + 二期天数（当天起不在政策内）。
   */
  phase2Days: number;
}

/** 默认新人政策设置（与 Excel 口径一致：一期 30 天、二期至转正） */
export const DEFAULT_BSM_NEW_HIRE_POLICY: IBsmNewHirePolicySettings = {
  phase1Days: 30,
  phase2Days: 0,
};

/** 按人修正值（'auto' = 跟随自动计算；未登记的员工视为 auto） */
export type BsmPolicyOverrideValue = 'auto' | 'yes' | 'no';

/** 按人手动修正：转正状态 / 政策内状态（存 user 级 localStorage，不改人员信息档案） */
export interface IBsmNewHireOverride {
  /** 转正状态修正：auto=自动计算，yes=已转正，no=未转正 */
  regularized?: BsmPolicyOverrideValue;
  /** 政策内状态修正：auto=自动计算，yes=政策内，no=政策外 */
  inPolicy?: BsmPolicyOverrideValue;
}

/** 参数（对应 Excel「参数」表） */
export interface IBsmPieceworkParams {
  /** 计件单价（默认 9 项，顺序与 Excel 一致） */
  rates: IBsmPieceRate[];
  /** 一期出勤补贴（元/天，默认 70） */
  phase1AttendAllowance: number;
  /** 二期出勤补贴（元/天，默认 35） */
  phase2AttendAllowance: number;
  /** 一期产量补贴比例（默认 0.2） */
  phase1YieldRatio: number;
  /** 全勤奖档位（默认 ≥26 天 100 元、≥28 天 150 元） */
  fullAttendTiers: IBsmFullAttendTier[];
  /** 月度总产量阶梯系数 */
  monthlyTiers: IBsmMonthlyTier[];
  /** 阶梯系数取数口径（默认 warehouse） */
  totalTonsSource: BsmTotalTonsSource;
  /** 口径=manual 时的手工吨数（未填则回退入库/采收口径） */
  manualTotalTons?: number;
}

/** 每日采收记录（一行 = 一人一天；quantities 按品种 id 存 kg，空值不落库） */
export interface IBsmHarvestRecord {
  /** `${employeeId}_${date}` */
  id: string;
  employeeId: string;
  /** YYYY-MM-DD */
  date: string;
  /** { [rateId]: kg } */
  quantities: Record<string, number>;
  remark?: string;
}

/** 工资表手工列（Excel Q–T + 备注） */
export interface IBsmWageManual {
  /** 优秀员工奖（元） */
  excellent?: number;
  /** 班组品质奖（元） */
  teamQuality?: number;
  /** 老带新（元） */
  referral?: number;
  /** 代理组长（元） */
  actingLeader?: number;
  /** 备注 */
  remark?: string;
}

/** 员工级双孢菇专属元数据（组别等；不改共享 IEmployee 结构，方案 Q2 选 A） */
export interface IBsmWorkerMeta {
  /** 组别（如 101、102、1…6） */
  groupNo?: string;
}

/** 入库核对（按月） */
export interface IBsmWarehouseMonth {
  /**
   * 入库品项 → 计件品种 id 列表（多对一）。
   * 例：`C切` 入库含「C切 + 切根C菇」→ itemMapping['C切'] = ['c_cut', 'root_c']。
   */
  itemMapping: Record<string, string[]>;
  /** 入库数量：品项 → kg */
  quantities: Record<string, number>;
}

/** 默认计件单价（Excel 参数 B4:B12） */
export const DEFAULT_BSM_RATES: IBsmPieceRate[] = [
  { id: 'a_cut', name: 'A切', price: 0.9, enabled: true },
  { id: 'g230', name: '230g', price: 1.1, enabled: true },
  { id: 'b_cut', name: 'B切', price: 0.7, enabled: true },
  { id: 'b40b2', name: '4.0B2（含B2切）', price: 0.6, enabled: true },
  { id: 'c_band', name: 'C带', price: 0.2, enabled: true },
  { id: 'c_cut', name: 'C切', price: 0.5, enabled: true },
  { id: 'f', name: 'F菇', price: 0.3, enabled: true },
  { id: 'root_c', name: '切根C菇', price: 0.3, enabled: true },
  { id: 'root_f', name: '切根F菇', price: 0.1, enabled: true },
];

/** 默认参数（Excel「参数」表当前值） */
export const DEFAULT_BSM_PIECEWORK_PARAMS: IBsmPieceworkParams = {
  rates: DEFAULT_BSM_RATES,
  phase1AttendAllowance: 70,
  phase2AttendAllowance: 35,
  phase1YieldRatio: 0.2,
  fullAttendTiers: [
    { minPhase2Days: 26, bonus: 100 },
    { minPhase2Days: 28, bonus: 150 },
  ],
  monthlyTiers: [
    { maxTons: 400, factor: 0.5 },
    { maxTons: 450, factor: 0.4 },
    { maxTons: 500, factor: 0.3 },
    { maxTons: 550, factor: 0.2 },
    { maxTons: 600, factor: 0.1 },
    { maxTons: 9999999, factor: 0 },
  ],
  totalTonsSource: 'warehouse',
};

/**
 * 从人员信息的「部门」字段解析班组组别（子部门）。
 *
 * 真实数据的组织方式是「主部门 + 子部门都写在 department 里」（见 data/employeeSort.ts 注释）：
 *   双孢菇生产部                → 主部门直属，无组别
 *   双孢菇生产部：101           → 组别 = 101
 *   双孢菇生产部：采菇一组       → 组别 = 采菇一组
 * 同时兼容半角冒号 `:`。解析不到返回 ''（由调用方回退到手工组别）。
 */
/**
 * 从人员信息的「部门」字段解析班组组别（子部门）。
 *
 * 支持两种写法（2026-12-27 起新增「-组」识别）：
 *   双孢菇-101组               → 组别 = 101组（分隔符后以「组」结尾，*组 通配）
 *   双孢菇-采菇一组            → 组别 = 采菇一组
 *   双孢菇生产部：101          → 组别 = 101（旧格式兼容：冒号/分号后的部分）
 *   双孢菇生产部：采菇一组      → 组别 = 采菇一组
 * 解析不到返回 ''（调用方回退手工组别）。组别只用于排序与展示，不参与计算。
 */
export function parseBsmGroupFromDepartment(department: string): string {
  const d = String(department || '').trim();
  if (!d) return '';
  // 新格式：分隔符（- ： ； ;）之后、以「组」结尾的片段 → 组别（*组 通配）
  const mGroup = /[-：:；;]\s*([^：:；;-]*组)\s*$/.exec(d);
  if (mGroup) return mGroup[1].trim();
  // 旧格式兼容：冒号/分号后的任意子部门文本
  const mTail = /[：:；;]\s*(.+)$/.exec(d);
  return mTail ? mTail[1].trim() : '';
}

/** 采收记录主键（一人一天） */
export function bsmHarvestRecordId(employeeId: string, date: string): string {
  return `${employeeId}_${date}`;
}

/** 工资手工列主键（按月 + 人） */
export function bsmWageManualId(month: string, employeeId: string): string {
  return `${month}|${employeeId}`;
}
