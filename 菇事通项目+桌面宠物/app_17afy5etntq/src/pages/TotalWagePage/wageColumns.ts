/**
 * 总工资核算页：27 列定义与列配置（2026-10-04 增量）
 *
 * 3 栏分组：基础信息栏 7 + 出勤信息栏 4 + 工资核算栏 16 = 27 列（PRD §5）。
 * 显示规则：无数据一律显示 0（基础信息栏文本列除外）；元 2 位小数；架/天/小时/无单位产量 1 位小数；序号整数。
 * 列配置持久化为设置项（user 作用域，key `total_wage_columns_v2`）；姓名/序号不可隐藏。
 * 计算/取值恒按 `column.id` 绑定（与列位置无关）。
 */

import { getUserScopedKey } from '@/services/userScopedStorage';
import {
  WAGE_CUSTOM_COL_PREFIX,
  activeWageCustomColumns,
  parseWageCustomColumnId,
  type IWageCustomColumn,
} from '@/services/totalWageCustomColumns';
import type { TotalWageRow, CalcMode } from './totalWageCalc';
import type { IPositionQtyGroup } from './positionQtyColumns';

/** 静态列 id（与 PRD §5 一一对应） */
export type StaticWageColumnId =
  | 'seq' | 'name' | 'position' | 'gender' | 'department' | 'employmentStatus' | 'calcMode'
  | 'pieceAttendDays' | 'overtimeHours' | 'totalAttendHours' | 'hourlyRate'
  | 'moveQuantity' | 'moveWage' | 'teamLeaderBonus' | 'fullAttendanceBonus' | 'pieceBonus'
  | 'holidayBonus' | 'perfDeduction' | 'monthlyPieceQty' | 'pieceWage'
  | 'lingguTimedDays' | 'lingguTimedHours' | 'lingguAttendPay' | 'lingguTimedPay'
  | 'shuangbaoAttendDays' | 'shuangbaoAttendPay' | 'lingguTotalWage' | 'totalWage'
  | 'monthlyPerfTotal';

/**
 * 列 id：静态列 或 自定义列（`custom:<id>`，2026-10-14 需求 4②）
 */
export type TotalWageColumnId =
  | StaticWageColumnId
  | `${typeof WAGE_CUSTOM_COL_PREFIX}${string}`
  | `hp:${string}`
  | `hw:${string}`;

/** 列分组 */
export type ColumnGroup = 'basic' | 'attendance' | 'wage';

/** 单元格类型 */
export type CellType =
  | 'index' | 'text' | 'int' | 'float1' | 'money'
  | 'edit-money' | 'edit-float1' | 'edit-text';

/** 列定义 */
export interface ITotalWageColumnDef {
  id: TotalWageColumnId;
  label: string;
  group: ColumnGroup;
  type: CellType;
  decimals: 0 | 1 | 2;
  editable: boolean;
  /** seq/name 不可隐藏 */
  hideable: boolean;
  /** 取值/格式化（返回渲染与导出共用的值） */
  get: (row: TotalWageRow) => string | number;
  /**
   * 合计行取值（可选，返回**未格式化**的数值）
   *
   * 用于「产量按天去重」列：行上显示原值（每人一份），合计只算一份，
   * 因此不能简单把 `get` 的结果相加。未提供时合计 = 各显示行 `get` 之和。
   */
  totalGet?: (row: TotalWageRow) => number;
  /** 导出列宽（可选） */
  width?: number;
  /**
   * 所属阶段显示名（2026-12-03，仅计件产量 / 金额列）
   * 「列设置」据此把这些列按阶段分节展示，并支持按阶段一键全选 / 全不选。
   */
  stageLabel?: string;
  /** 补充说明（列设置里的小字提示，如「含：搔菌操作工、上架机操作员」） */
  hint?: string;
}

/** 列分组显示名 */
export const COLUMN_GROUP_LABELS: Record<ColumnGroup, string> = {
  basic: '基础信息栏',
  attendance: '出勤信息栏',
  wage: '工资核算栏',
};

/** 工资条展示分组（在 wage 组内细分「计件信息」与「计件金额」） */
export type PayslipGroup = 'attendance' | 'pieceInfo' | 'pieceAmount' | 'otherWage';

export const PAYSLIP_GROUP_LABELS: Record<PayslipGroup, string> = {
  attendance: '出勤信息',
  pieceInfo: '计件信息',
  pieceAmount: '计件金额',
  otherWage: '其他工资',
};

/**
 * 是否按计件口径显示（2026-10-22）：
 * 计件 / 混合 → 显示计件产量与计件工资；计时 / 包月 → 一律显示为空。
 */
export function isPieceModeVisible(mode: CalcMode): boolean {
  return mode === 'piece' || mode === 'mixed';
}

/** 核算方式显示名 */
export const CALC_MODE_LABEL: Record<CalcMode, string> = {
  time: '计时',
  piece: '计件',
  mixed: '混合',
  monthly: '包月',
};

/** 数字安全化 */
function safeNum(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/** 元：2 位小数（空→'0.00'） */
export function formatMoney(v: number | undefined): string {
  return safeNum(v).toFixed(2);
}

/** 架/天/小时/无单位产量：1 位小数（空→'0.0'） */
export function formatFloat1(v: number | undefined): string {
  return safeNum(v).toFixed(1);
}

/** 整数（空→'0'） */
export function formatInt(v: number | undefined): string {
  return String(Math.round(safeNum(v)));
}

/**
 * 计件产量自适应显示（2026-12-05）
 *
 * 产量列不再一律取整：一 / 二阶段的整袋整框照旧显示整数，
 * 但**分摊型**产量（四阶段组内均分、小组均分、按框换算）常常是小数，
 * 例如 10 袋 ÷ 3 人 = 3.33 袋 / 人、金额 2.67 元。
 * 原来 `formatInt` 会把 3.33 显示成 3，用户按「3 × 0.8 = 2.40 ≠ 2.67」判定算错。
 *
 * 规则：整数值 → 整数；非整数 → 最多 2 位小数（去掉末尾 0）。
 */
export function formatQtyAuto(v: number | undefined): string {
  const x = safeNum(v);
  if (Math.abs(x - Math.round(x)) < 0.005) return String(Math.round(x));
  return String(Number(x.toFixed(2)));
}

/** 27 列定义（顺序 = 默认顺序） */
export const TOTAL_WAGE_COLUMNS: ITotalWageColumnDef[] = [
  // ===== 基础信息栏（7 列） =====
  { id: 'seq', label: '序号', group: 'basic', type: 'index', decimals: 0, editable: false, hideable: false, width: 6, get: r => r.seq },
  { id: 'name', label: '姓名', group: 'basic', type: 'text', decimals: 0, editable: false, hideable: false, width: 12, get: r => r.name },
  { id: 'position', label: '岗位', group: 'basic', type: 'text', decimals: 0, editable: false, hideable: true, width: 14, get: r => r.position },
  { id: 'gender', label: '性别', group: 'basic', type: 'text', decimals: 0, editable: false, hideable: true, width: 8, get: r => r.gender },
  { id: 'department', label: '部门', group: 'basic', type: 'text', decimals: 0, editable: false, hideable: true, width: 16, get: r => r.department },
  { id: 'employmentStatus', label: '在职状态', group: 'basic', type: 'text', decimals: 0, editable: false, hideable: true, width: 10, get: r => r.employmentStatus },
  { id: 'calcMode', label: '核算方式', group: 'basic', type: 'edit-text', decimals: 0, editable: true, hideable: true, width: 10, get: r => CALC_MODE_LABEL[r.mode] },
  // ===== 出勤信息栏（4 列） =====
  { id: 'pieceAttendDays', label: '计件出勤（天）', group: 'attendance', type: 'float1', decimals: 1, editable: false, hideable: true, width: 12, get: r => formatFloat1(r.pieceAttendDays) },
  { id: 'overtimeHours', label: '出勤超时（小时）', group: 'attendance', type: 'float1', decimals: 1, editable: false, hideable: true, width: 13, get: r => formatFloat1(r.overtimeHours) },
  { id: 'totalAttendHours', label: '合计出勤（小时）', group: 'attendance', type: 'float1', decimals: 1, editable: false, hideable: true, width: 13, get: r => formatFloat1(r.totalAttendHours) },
  { id: 'hourlyRate', label: '单小时金额（元）', group: 'attendance', type: 'money', decimals: 2, editable: false, hideable: true, width: 13, get: r => formatMoney(r.hourlyRate) },
  // ===== 工资核算栏（16 列） =====
  { id: 'moveQuantity', label: '移库产量（架）', group: 'wage', type: 'float1', decimals: 1, editable: false, hideable: true, width: 12, get: r => formatFloat1(r.moveQuantity) },
  { id: 'moveWage', label: '移库金额（元）', group: 'wage', type: 'money', decimals: 2, editable: false, hideable: true, width: 12, get: r => formatMoney(r.moveWage) },
  // 2026-10-21：原「班组长（元）」列删除（金额已并入「计件工资（元）」）；新增「管理绩效（元）」列，只读
  { id: 'teamLeaderBonus', label: '管理绩效（元）', group: 'wage', type: 'money', decimals: 2, editable: false, hideable: true, width: 12, get: r => formatMoney(r.teamLeaderBonus) },
  // 满勤绩效 / 计件绩效 / 节假日绩效：三项均改为系统计算、**不可手动修改**（2026-10-21）
  { id: 'fullAttendanceBonus', label: '满勤绩效（元）', group: 'wage', type: 'money', decimals: 2, editable: false, hideable: true, width: 12, get: r => formatMoney(r.fullAttendanceBonus) },
  { id: 'pieceBonus', label: '计件绩效（元）', group: 'wage', type: 'money', decimals: 2, editable: false, hideable: true, width: 12, get: r => formatMoney(r.pieceBonus) },
  { id: 'holidayBonus', label: '节假日绩效（元）', group: 'wage', type: 'money', decimals: 2, editable: false, hideable: true, width: 13, get: r => formatMoney(r.holidayBonus) },
  { id: 'perfDeduction', label: '绩效考核扣除（元）', group: 'wage', type: 'money', decimals: 2, editable: false, hideable: true, width: 14, get: r => formatMoney(r.perfDeduction) },
  { id: 'monthlyPieceQty', label: '本月计件总产量', group: 'wage', type: 'float1', decimals: 1, editable: false, hideable: true, width: 14, get: r => (isPieceModeVisible(r.mode) ? formatFloat1(r.monthlyPieceQty) : '') },
  { id: 'pieceWage', label: '计件工资（元）', group: 'wage', type: 'money', decimals: 2, editable: false, hideable: true, width: 12, get: r => (isPieceModeVisible(r.mode) ? formatMoney(r.pieceWage) : '') },
  { id: 'lingguTimedDays', label: '鹿茸菇计时出勤（天）', group: 'wage', type: 'float1', decimals: 1, editable: false, hideable: true, width: 15, get: r => formatFloat1(r.lingguTimedDays) },
  { id: 'lingguTimedHours', label: '鹿茸菇计时（小时）', group: 'wage', type: 'float1', decimals: 1, editable: false, hideable: true, width: 14, get: r => formatFloat1(r.lingguTimedHours) },
  { id: 'lingguAttendPay', label: '鹿茸菇出勤（元）', group: 'wage', type: 'money', decimals: 2, editable: false, hideable: true, width: 13, get: r => formatMoney(r.lingguAttendPay) },
  { id: 'lingguTimedPay', label: '鹿茸菇计时（元）', group: 'wage', type: 'money', decimals: 2, editable: false, hideable: true, width: 13, get: r => formatMoney(r.lingguTimedPay) },
  // 2026-12-08：原「双孢菇出勤（天 / 元）」改为「借调出勤」，由临时班/组长任职期间自动计算，只读。
  { id: 'shuangbaoAttendDays', label: '借调出勤（天）', group: 'wage', type: 'float1', decimals: 1, editable: false, hideable: true, width: 13, get: r => formatFloat1(r.shuangbaoAttendDays) },
  { id: 'shuangbaoAttendPay', label: '借调出勤（元）', group: 'wage', type: 'money', decimals: 2, editable: false, hideable: true, width: 13, get: r => formatMoney(r.shuangbaoAttendPay) },
  { id: 'lingguTotalWage', label: '鹿茸菇合计工资（元）', group: 'wage', type: 'money', decimals: 2, editable: false, hideable: true, width: 15, get: r => formatMoney(r.lingguTotalWage) },
  { id: 'totalWage', label: '总工资（元）', group: 'wage', type: 'money', decimals: 2, editable: false, hideable: true, width: 13, get: r => formatMoney(r.totalWage) },
  // 2026-12-21：本月绩效合计 = 管理绩效 + 满勤绩效 + 计件绩效 + 节假日绩效 − 绩效考核扣除（系统自动、只读，不重复计入总工资）
  { id: 'monthlyPerfTotal', label: '本月绩效合计（元）', group: 'wage', type: 'money', decimals: 2, editable: false, hideable: true, width: 15, get: r => formatMoney(r.monthlyPerfTotal) },
];

/** 全部静态列 id（默认顺序） */
const ALL_COLUMN_IDS: StaticWageColumnId[] = TOTAL_WAGE_COLUMNS.map(c => c.id as StaticWageColumnId);

/** 不可隐藏列（行标识） */
export const NON_HIDEABLE_IDS: StaticWageColumnId[] = ['seq', 'name'];

/** 是否为自定义列 id */
function isCustomColumnId(id: string): boolean {
  return id.startsWith(WAGE_CUSTOM_COL_PREFIX);
}

/**
 * 生成自定义列的列定义（2026-10-14 需求 4②）。
 * 可逐格录入（edit-money），元、2 位小数；取值来自 row.customValues[colId]。
 */
export function buildCustomColumnDef(col: IWageCustomColumn): ITotalWageColumnDef {
  const colId = col.id;
  // 2026-12-21：列名已自带单位括号（如「前面剩余（小时）」「前面剩余（元）」）不再重复追加「（元）」
  const rawName = String(col.name ?? '').trim();
  const hasUnit = /[（(][^（）()]+[）)]\s*$/.test(rawName);
  const baseName = hasUnit ? rawName : `${rawName}（元）`;
  return {
    id: `${WAGE_CUSTOM_COL_PREFIX}${colId}` as TotalWageColumnId,
    label: col.includeInTotal
      ? `${baseName}${col.subtract ? '·减项' : '·计合计'}`
      : baseName,
    group: 'wage',
    type: 'edit-money',
    decimals: 2,
    editable: true,
    hideable: true,
    width: 13,
    get: r => formatMoney(r.customValues?.[colId] ?? 0),
  };
}

/** 批量生成自定义列定义（保持定义顺序） */
export function buildCustomColumnDefs(cols: IWageCustomColumn[]): ITotalWageColumnDef[] {
  // 2026-12-21：同名「本月绩效合计」自定义列已由系统内置只读列替代，不再重复出列
  return activeWageCustomColumns(cols).map(buildCustomColumnDef);
}

/** 从自定义列 id 反解原始 id（供写入值用） */
export function customColIdOf(columnId: string): string {
  return parseWageCustomColumnId(columnId);
}

// ==================== 鲜菇采收岗位列（2026-10-19 新增） ====================

/** 岗位产量列前缀（id = `hp:岗位名`） */
export const POSITION_QTY_PREFIX = 'hp:';
/** 岗位金额列前缀（id = `hw:岗位名`） */
export const POSITION_WAGE_PREFIX = 'hw:';

/** 是否为岗位列（产量 / 金额） */
export function isPositionColumnId(id: string): boolean {
  return typeof id === 'string'
    && (id.startsWith(POSITION_QTY_PREFIX) || id.startsWith(POSITION_WAGE_PREFIX));
}

/** 从岗位列 id 反解岗位名 */
export function positionNameOf(id: string): string {
  return id.replace(POSITION_QTY_PREFIX, '').replace(POSITION_WAGE_PREFIX, '');
}

/**
 * 生成「计件产量 / 金额」列定义（产量 + 金额成对）
 *
 * 2026-10-19 首版只覆盖鲜菇采收岗位；2026-12-03 起扩展到**全部阶段**的岗位
 * （装袋 / 接种 / 搔菌 / 喷水 / 上架 / 鲜菇采收 / 鲜菇包装 / 切根包装 …），
 * 由「工资核算总表-列设置」逐列勾选显隐，实现动态增减。
 *  - `hp:<岗位>` 产量列：按岗位单位取整（件/袋/箱/架 → 整数，其余 1 位小数）
 *  - `hw:<岗位>` 金额列：元，2 位小数
 * 只生成传入 names 中、且在 prices 里配置过的岗位。
 */
export function buildPositionColumnDefs(
  prices: Array<{ name: string; unit: string }>,
  names: string[],
): ITotalWageColumnDef[] {
  const defs: ITotalWageColumnDef[] = [];
  for (const name of names) {
    const p = prices.find(x => x.name === name);
    if (!p) continue;
    const unit = p.unit || 'kg';
    const isInt = unit === '件' || unit === '袋' || unit === '箱' || unit === '架';
    defs.push({
      id: `${POSITION_QTY_PREFIX}${name}`,
      label: `${name}产量(${unit})`,
      group: 'wage',
      type: isInt ? 'int' : 'float1',
      decimals: isInt ? 0 : 1,
      editable: false,
      hideable: true,
      width: 13,
      get: r => (isPieceModeVisible(r.mode)
        ? (isInt ? formatInt(r.positionQty?.[name] ?? 0) : formatFloat1(r.positionQty?.[name] ?? 0))
        : ''),
    });
    defs.push({
      id: `${POSITION_WAGE_PREFIX}${name}`,
      label: `${name}金额（元）`,
      group: 'wage',
      type: 'money',
      decimals: 2,
      editable: false,
      hideable: true,
      width: 13,
      get: r => (isPieceModeVisible(r.mode) ? formatMoney(r.positionWage?.[name] ?? 0) : ''),
    });
  }
  return defs;
}

/** @deprecated 2026-12-03 起改用 `buildGroupedPositionColumnDefs`（按阶段归并） */
export const buildHarvestPositionColumnDefs = buildPositionColumnDefs;

/**
 * 生成「按阶段归并」的计件产量 / 金额列（2026-12-03 用户定案；2026-12-05 调整排序）
 *
 * 与 `buildPositionColumnDefs`（一个岗位一列）的区别：
 *  - 入参是**列分组**（一列可含多个岗位），如「搔菌」= 搔菌操作工 + 上架机操作员；
 *  - 列值 = 组内各岗位产量（金额）之和；
 *  - 列上带 `stageLabel`，供「列设置」按阶段分节勾选、整段显隐。
 *
 * 2026-12-05 用户口径：**所有产量列排完，再依次排对应的金额列**（不再产量/金额成对穿插）。
 */
export function buildGroupedPositionColumnDefs(
  groups: IPositionQtyGroup[],
): ITotalWageColumnDef[] {
  const qtyDefs: ITotalWageColumnDef[] = [];
  const wageDefs: ITotalWageColumnDef[] = [];
  for (const g of groups) {
    const unit = (g.unit || '件').trim() || '件';
    const isInt = unit === '件' || unit === '袋' || unit === '箱' || unit === '架';
    const hint = g.names.length > 1
      ? `含：${g.names.join('、')}`
      : (g.names[0] ? `岗位：${g.names[0]}` : undefined);
    const qtyOf = (r: TotalWageRow) => g.names.reduce(
      (s, n) => s + (typeof r.positionQty?.[n] === 'number' ? r.positionQty[n] : 0),
      0,
    );
    /**
     * 合计口径（2026-12-03 按天去重）：同一阶段同一天同一岗位只算一份。
     * 例：二阶段 5 人各 59208/天 → 行上各显示 59208，合计 = 59208/天。
     */
    const qtyDedupOf = (r: TotalWageRow) => g.names.reduce(
      (s, n) => s + (typeof r.positionQtyDedup?.[n] === 'number'
        ? r.positionQtyDedup[n]
        : (typeof r.positionQty?.[n] === 'number' ? r.positionQty[n] : 0)),
      0,
    );
    const wageOf = (r: TotalWageRow) => g.names.reduce(
      (s, n) => s + (typeof r.positionWage?.[n] === 'number' ? r.positionWage[n] : 0),
      0,
    );
    qtyDefs.push({
      id: `${POSITION_QTY_PREFIX}${g.key}`,
      label: `${g.label}产量(${unit})`,
      group: 'wage',
      // 2026-12-05：产量可能是分摊小数（3.33 袋 / 6.66 件），统一自适应显示 2 位小数，
      // 否则「3 袋 × 0.8 = 2.40」与金额 2.67 对不上（用户报的「切根袋装产量与单价有差异」）。
      type: isInt ? 'int' : 'float1',
      decimals: 2,
      editable: false,
      hideable: true,
      width: 13,
      stageLabel: g.stageLabel,
      hint,
      get: r => (isPieceModeVisible(r.mode) ? formatQtyAuto(qtyOf(r)) : ''),
      totalGet: r => (isPieceModeVisible(r.mode) ? qtyDedupOf(r) : 0),
    });
    wageDefs.push({
      id: `${POSITION_WAGE_PREFIX}${g.key}`,
      label: `${g.label}金额（元）`,
      group: 'wage',
      type: 'money',
      decimals: 2,
      editable: false,
      hideable: true,
      width: 13,
      stageLabel: g.stageLabel,
      hint,
      get: r => (isPieceModeVisible(r.mode) ? formatMoney(wageOf(r)) : ''),
    });
  }
  return [...qtyDefs, ...wageDefs];
}

/** 是否为自定义列（含未知/已删除的自定义列） */
export function isCustomWageColumn(columnId: string): boolean {
  return isCustomColumnId(columnId);
}

/** 列配置 */
export interface IColumnConfig {
  order: TotalWageColumnId[];
  hidden: TotalWageColumnId[];
}

/** 默认列配置：全部显示、默认顺序 */
export const DEFAULT_COLUMN_CONFIG: IColumnConfig = {
  order: [...ALL_COLUMN_IDS],
  hidden: [],
};

/** localStorage key（user 作用域；设置项，随上传/下载同步） */
export const COLUMN_CONFIG_KEY = 'total_wage_columns_v2';

/** 加载列配置（坏数据回退默认；剔除未知 id；补全缺失 id；强制 seq/name 可见） */
export function loadColumnConfig(): IColumnConfig {
  try {
    const raw = localStorage.getItem(getUserScopedKey(COLUMN_CONFIG_KEY));
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<IColumnConfig>;
      const known = new Set<string>(ALL_COLUMN_IDS);
      const isKnown = (id: string) => known.has(id) || isCustomColumnId(id) || isPositionColumnId(id);
      const order: TotalWageColumnId[] = [];
      if (Array.isArray(parsed.order)) {
        for (const id of parsed.order) {
          if (typeof id === 'string' && isKnown(id) && !order.includes(id)) order.push(id as TotalWageColumnId);
        }
      }
      for (const id of ALL_COLUMN_IDS) {
        if (!order.includes(id)) order.push(id);
      }
      const nonHideable = new Set<string>(NON_HIDEABLE_IDS);
      const hidden: TotalWageColumnId[] = [];
      if (Array.isArray(parsed.hidden)) {
        for (const id of parsed.hidden) {
          if (typeof id === 'string' && isKnown(id) && !nonHideable.has(id) && !hidden.includes(id as TotalWageColumnId)) {
            hidden.push(id as TotalWageColumnId);
          }
        }
      }
      return { order, hidden };
    }
  } catch { /* ignore */ }
  return { order: [...ALL_COLUMN_IDS], hidden: [] };
}

/** 保存列配置 */
export function saveColumnConfig(c: IColumnConfig): void {
  try {
    const nonHideable = new Set<string>(NON_HIDEABLE_IDS);
    const known = new Set<string>(ALL_COLUMN_IDS);
    const isKnown = (id: string) => known.has(id) || isCustomColumnId(id) || isPositionColumnId(id);
    const safe: IColumnConfig = {
      order: c.order.filter(id => typeof id === 'string' && isKnown(id)),
      hidden: c.hidden.filter(id => typeof id === 'string' && isKnown(id) && !nonHideable.has(id)),
    };
    localStorage.setItem(getUserScopedKey(COLUMN_CONFIG_KEY), JSON.stringify(safe));
  } catch { /* ignore */ }
}

/** 恢复默认列配置（仅重置列配置，不清空人工列数据） */
export function resetColumnConfig(): IColumnConfig {
  const def: IColumnConfig = { order: [...ALL_COLUMN_IDS], hidden: [] };
  saveColumnConfig(def);
  return def;
}
