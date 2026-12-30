import { Fragment, useState, useMemo, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { CSSProperties } from 'react';
import {
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ChevronLeft, ChevronRight, ChevronFirst, ChevronLast, Info } from 'lucide-react';
import { Download, FileSpreadsheet, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import { MonthPicker } from '@/components/DatePicker';
import { formatMonthYm } from '@/lib/dateFormat';
import { useDataRestoreListener } from '@/hooks/useDataRestoreListener';
import {
  getAllStagePieceworkConfigs,
  type AnyStagePieceworkRecord,
  type IStagePieceworkRecord,
  type IHarvestRecord,
  type StageKey,
  type StagePositionPrices,
  type IHarvestGroup,
  isHarvestRecord,
  isHardSharePosition,
  isMultiHeadcountPosition,
  isPhase3SharedPosition,
  isDownMachinePosition,
  collectIndividualQtyKeys,
  makeQtyShareKey,
  isRecordExcludedFromLeaderAvg,
  isRecordExcludedFromPieceWage,
  convertQuantity,
  type PieceworkUnit,
  resolveEnabledHarvestPositions,
  calcHarvestGroupWageDetail,
  HARVEST_MAIN_POSITION,
  HARVEST_PACK_POSITION,
  loadWageCalcMode,
  loadTeamLeaderSettings,
  positionPricesForMonth,
  leaderCoefficientOf,
  roleIncludesDownMachineAvg,
  TEAM_LEADER_CHANGED_EVENT,
  type WageCalcMode,
  type ITeamLeaderSettings,
} from '@/data/stagePiecework';
import { downloadStyledExcel, downloadStyledExcelMultiSheet, type StyledSheetPayload, type StyledMerge } from '@/utils/styledStageExport';
import { useStagePieceworkNames, useAllStagePieceworkConfigs } from '@/services/stagePieceworkNames';
import { usePersonnelData } from '@/components/Layout';
import { parseResignationDate, type IEmployee, type IAttendanceRecord } from '@/data/personnel';
import { calcLeaderWageMonthly, leaderRecordFilterOf, leaderPoolOf, STAGE_KEY_OF_STAGE_LABEL } from '@/services/teamLeaderWage';
import {
  HARVEST_AB_GROUPS,
  HARVEST_AB_GROUP_KEYS,
  HARVEST_AB_SPLIT_CHANGED_EVENT,
  calcHarvestAbLeaderWageMonthly,
  harvestAbLeaderGroupOfEmployee,
  isHarvestAbSplitEnabled,
} from '@/services/harvestAbSplit';
import { buildLeaderBaseExclusions } from '@/services/leaderBaseExclusions';
import { productionStageOf } from '@/services/performanceSettings';
import { computeWageAttendLookup } from '@/pages/TotalWagePage/wageAttendLookup';
import DutyRangeDialog from './DutyRangeDialog';
import {
  DUTY_RANGES_CHANGED_EVENT,
  dayDutyOf,
  defaultLeaderRange,
  dutySummaryOf,
  getDutyRange,
  isEmptyRange,
  loadDutyRanges,
  notifyDutyRangesChanged,
  saveDutyRanges,
  setDutyRange,
  type IDutyRange,
  type IDutyRangeStore,
} from '@/services/dutyRanges';
import { calcTimedDayAmounts, loadTimedSettings, prevMonthOf } from '@/pages/TotalWagePage/timedCalc';
import {
  resolveDutyPair,
  resolveDutyCell,
  dutyCellExportValue,
  leaderMonthTotalWithExclusions,
  type IDutyInfo,
  type DutyCell,
} from '@/services/dutyDisplay';
import { buildDutyInfoMap, DEPT_LABEL_OF_STAGE } from '@/services/dutyInfoBuild';
import { resolveLeaderRoleConflicts } from '@/services/leaderRoleResolve';
import {
  TEMPORARY_LEADER_CHANGED_EVENT,
  loadTemporaryLeaderSettings,
  temporaryLeaderEntriesOfMonth,
  temporaryLeaderIncludesDownMachineAvg,
  temporaryPieceConflictDays,
  temporaryRoleLabel,
  type ITemporaryLeaderSettings,
} from '@/services/temporaryLeader';

interface MonthlySummaryTableProps {
  records: AnyStagePieceworkRecord[];
  prices: StagePositionPrices;
  harvestGroups: IHarvestGroup[];
}

const PAGE_SIZES = [10, 20, 50, 100];

/** 获取指定月份实际天数（2/4/6/9/11 月不再渲染多余的 31 列） */
function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

/** 解析姓名搜索输入：支持空格、逗号、顿号分隔多人姓名 */
function parseNameSearch(input: string): string[] {
  if (!input.trim()) return [];
  return input
    .split(/[,，、\s]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** 逐日格内容渲染（2026-11-22：产量 / 计时文字 / 系数金额 / 斜杠 / 空） */
function DutyCellView({ cell }: { cell: DutyCell }) {
  if (cell.kind === 'empty') return null;
  if (cell.kind === 'slash') return <span className="text-muted-foreground/50">/</span>;
  if (cell.kind === 'text') return <span className="text-2xs text-muted-foreground">{cell.text}</span>;
  if (cell.kind === 'money') return <>{cell.value.toFixed(2)}</>;
  return <>{Number(cell.value.toFixed(2)).toString()}</>;
}

/** 通用阶段月度汇总行 */
/** 2026-10-18：以下汇总/sheet 构建函数加 export，供总工资核算页「工资核算明细表」多子表导出复用 */
export interface CommonSummaryRow {
  name: string;
  position: string;
  price: number;      // 单价
  unit: string;       // 单位
  dailyQuantity: Map<number, number>; // day -> 当日产量（前段交叉表用）
  /** day -> 当日计件金额（2026-11-24：每日「金额」列） */
  dailyWage?: Map<number, number>;
  totalQuantity: number;
  totalWage: number;
}

/** 鲜菇采收月度汇总行（交叉表） */
export interface HarvestSummaryRow {
  name: string;
  position: string;
  price: number;
  /**
   * day -> 个人当日产量（kg）
   *
   * 2026-10-20 口径：**个人每日产量 = 个人产能 + 单人鲜菇包装件数 × 规格(kg/件)**
   * 详见 `computeHarvestSummary()`。
   */
  dailyYield: Map<number, number>;
  /**
   * day -> 岗位 -> 个人当日分摊量（2026-10-22 新增，导出「每日期 × 岗位」子列用）
   *
   * 口径与 `calcHarvestGroupWageDetail` 完全一致：
   * 鲜菇采收 = 批一÷组人数 + 批二÷未请假人数；鲜菇包装 = 件数÷参与分摊人数（件）；其他岗位 = 组产量÷未请假人数。
   */
  positionQty?: Map<number, Record<string, number>>;
  /**
   * day -> 岗位 -> 个人当日分摊金额（2026-11-24 新增，每日「岗位金额」列）
   *
   * 直接取 `calcHarvestGroupWageDetail` 的 `detail[pos].wage`，
   * 与页面「岗位产量汇总」及计件工资同口径（含 ② 排除归零）。
   */
  positionWage?: Map<number, Record<string, number>>;
  totalWage: number;
}

/**
 * 导出用「每日期岗位列」顺序（2026-10-22）
 *
 * 取所有组别「已设置显示的岗位」并集，再按岗位/单价设置里的顺序排列；
 * 组别未配置时回退到内置三岗位中已配置单价者。
 */
export function resolveHarvestExportPositions(
  groups: IHarvestGroup[],
  prices: StagePositionPrices,
): string[] {
  const priceList = prices.harvest || [];
  const enabled = new Set<string>();
  for (const g of groups) {
    for (const n of resolveEnabledHarvestPositions(g.enabledPositions, priceList)) enabled.add(n);
  }
  if (enabled.size === 0) {
    for (const n of resolveEnabledHarvestPositions(undefined, priceList)) enabled.add(n);
  }
  const ordered = priceList.map(p => p.name).filter(n => enabled.has(n));
  for (const n of enabled) if (!ordered.includes(n)) ordered.push(n);
  return ordered;
}

/** 鲜菇采收 · 岗位日产量汇总行（2026-10-19） */
export interface HarvestPositionDailyRow {
  position: string;
  unit: string;
  price: number;
  /** 规格 kg/件（按件岗位） */
  specKgPerPiece?: number;
  /** byDay[0] = 1 号 */
  byDay: number[];
  total: number;
}

/**
 * 计算鲜菇采收各岗位的日产量汇总（组级产量按日累加，不按人拆分）。
 * 口径与 calcHarvestGroupWageDetail 一致：鲜菇采收=批一+批二、鲜菇包装=批一+批二、其余=批一+批二。
 */
export function computeHarvestPositionDaily(
  records: AnyStagePieceworkRecord[],
  groups: IHarvestGroup[],
  prices: StagePositionPrices,
  year: number,
  month: number,
): HarvestPositionDailyRow[] {
  const daysInMonth = getDaysInMonth(year, month);
  const hp = prices.harvest || [];
  const groupDay = new Map<string, IHarvestRecord[]>();
  for (const r of records) {
    if (!isHarvestRecord(r) || r.year !== year || r.month !== month) continue;
    const key = `${r.groupId}__${r.day}`;
    if (!groupDay.has(key)) groupDay.set(key, []);
    groupDay.get(key)!.push(r);
  }

  const acc = new Map<string, number[]>();
  for (const [key, rows] of groupDay) {
    const gid = key.split('__')[0];
    const grp = groups.find(g => g.id === gid);
    const enabled = resolveEnabledHarvestPositions(grp?.enabledPositions, hp);
    const first = rows[0];
    const day = first.day;
    for (const pos of enabled) {
      const y = pos === HARVEST_MAIN_POSITION
        ? (first.batchPrimaryTotalYield || 0) + (first.batchSecondaryTotalYield || 0)
        : pos === HARVEST_PACK_POSITION
          ? Math.max(0, Math.floor(first.freshPackPieces || 0))
            + Math.max(0, Math.floor(first.freshPackSecondaryPieces || 0))
          : Math.max(0, first.positionYields?.[pos] || 0)
            + Math.max(0, first.positionSecondaryYields?.[pos] || 0);
      if (!acc.has(pos)) acc.set(pos, new Array(daysInMonth).fill(0));
      const arr = acc.get(pos)!;
      if (day >= 1 && day <= daysInMonth) arr[day - 1] += y;
    }
  }

  const order = (n: string) => {
    const i = hp.findIndex(p => p.name === n);
    return i < 0 ? 999 : i;
  };
  return Array.from(acc.entries())
    .sort((a, b) => order(a[0]) - order(b[0]) || a[0].localeCompare(b[0], 'zh'))
    .map(([position, byDay]) => {
      const meta = hp.find(p => p.name === position);
      return {
        position,
        unit: meta?.unit || 'kg',
        price: meta?.price || 0,
        specKgPerPiece: meta?.specKgPerPiece,
        byDay,
        total: Number(byDay.reduce((s, v) => s + v, 0).toFixed(2)),
      };
    });
}

/** 根据岗位查单价 */
/**
 * 冻结列（2026-11-25 用户需求；2026-12-20 列结构调整）
 *
 * 「月度计件预览总表」横向滚动查看 31 个日期列时，左侧这些列**固定不动**：
 * 序号 / 姓名 / 岗位 / 当月计件出勤（天）/ 当月非计件计时（小时）/ 个人当月总产量（采收表为四个岗位总产量列）。
 *
 * 左侧偏移量为兜底值（表头实测偏移优先，见 useFrozenLefts）：
 *   w-10 = 40px（序号）、w-20 = 80px（姓名/岗位）、w-28 = 112px（计件出勤）、
 *   w-32 = 128px（非计件计时）、w-24 = 96px（总产量列）
 */
const FROZEN_LEFT = {
  index: 0,
  name: 40,
  position: 120,
  /** 「当月计件出勤（天）」列起始位置 */
  attend: 200,
  /** 「当月非计件计时（小时）」列起始位置 */
  timed: 312,
  /** 「个人当月总产量」列起始位置 */
  qty: 440,
} as const;
/** 表尾班/组长行的底色（与 TableRow 的 bg-info/5 视觉对齐，冻结单元格必须不透明） */
const LEADER_ROW_BG = '#eff6ff';
/** 采收表各岗位总产量列宽度（w-24） */
const FROZEN_HARVEST_COL_W = 96;
/** 采收表固定列兜底偏移：序号/姓名/岗位/计件出勤/非计件计时 + 四个岗位总产量 */
const HARVEST_FROZEN_FALLBACK = [
  FROZEN_LEFT.index,
  FROZEN_LEFT.name,
  FROZEN_LEFT.position,
  FROZEN_LEFT.attend,
  FROZEN_LEFT.timed,
  FROZEN_LEFT.qty,
  FROZEN_LEFT.qty + FROZEN_HARVEST_COL_W,
  FROZEN_LEFT.qty + FROZEN_HARVEST_COL_W * 2,
  FROZEN_LEFT.qty + FROZEN_HARVEST_COL_W * 3,
];

/**
 * 鲜菇采收「各类总产量」固定岗位列（2026-12-20 用户确认）
 *
 * 固定输出四个岗位列，即使某岗位未启用也保留列头；单位优先取岗位单价配置，缺省内置默认。
 */
const HARVEST_TOTAL_DEFS: Array<{ name: string; unit: string }> = [
  { name: HARVEST_MAIN_POSITION, unit: 'kg' },
  { name: HARVEST_PACK_POSITION, unit: '件' },
  { name: '切根包装', unit: '件' },
  { name: '切根袋装包装', unit: '袋' },
];

/** 构建鲜菇采收固定四个岗位总产量列（含单位），供页面表与导出共用 */
export function resolveHarvestTotalColumns(
  prices?: StagePositionPrices,
  positionInfos?: Array<{ name: string; unit: string }>,
  positionRows?: HarvestPositionDailyRow[],
): Array<{ name: string; unit: string }> {
  const priceList = prices?.harvest || [];
  return HARVEST_TOTAL_DEFS.map(def => {
    const hitPrice = priceList.find(p => p.name === def.name);
    const hitInfo = positionInfos?.find(p => p.name === def.name);
    const hitRow = positionRows?.find(p => p.position === def.name);
    const unit = String(hitPrice?.unit || hitInfo?.unit || hitRow?.unit || '').trim() || def.unit;
    return { name: def.name, unit };
  });
}

/** 新增列 / 导出取数参数（计件出勤天 + 非计件计时小时） */
export interface WageAttendLookupLike {
  pieceAttendDays?: Map<string, number>;
  nonPieceHours?: Map<string, number>;
}

/** 数值显示：保留至多两位小数并去尾 0；无值显示 0 */
function fmtLookupNum(v: number | undefined): string {
  const n = Number(v || 0);
  if (!Number.isFinite(n) || Math.abs(n) < 1e-9) return '0';
  return String(Number(n.toFixed(2)));
}

/** 导出数值：Map 中没有此人返回空串，有则返回去尾 0 的数值 */
function lookupExportNum(map: Map<string, number> | undefined, name: string): number | '' {
  if (!map || !map.has(name)) return '';
  const n = Number(map.get(name) || 0);
  if (!Number.isFinite(n) || Math.abs(n) < 1e-9) return 0;
  return Number(n.toFixed(2));
}

/** 冻结单元格样式：sticky 定位 + 不透明底色（否则滚动时内容会透上来） */
function frozenStyle(left: number, header = false, bg = 'hsl(var(--card))'): CSSProperties {
  return {
    position: 'sticky',
    left,
    zIndex: header ? 20 : 5,
    backgroundColor: bg,
  };
}

/**
 * 量出「冻结列」各自的真实左偏移（2026-11-25）
 *
 * 表格是 auto 布局，列宽会被表头文字/内容撑开（如「鲜菇采收单价(元/kg)」远宽于 96px），
 * 所以不能用写死的偏移量，必须按实际渲染宽度累加，否则冻结列会互相压盖。
 *
 * 用法：把 `setRef(i)` 依次挂到表头的前 N 个单元格，正文用 `lefts[i]` 作为 sticky left。
 */
function useFrozenLefts(count: number) {
  const refs = useRef<Array<HTMLTableCellElement | null>>([]);
  const [lefts, setLefts] = useState<number[]>([]);
  useLayoutEffect(() => {
    const measure = () => {
      const next: number[] = [];
      let acc = 0;
      for (let i = 0; i < count; i++) {
        const el = refs.current[i];
        next.push(Math.round(acc * 100) / 100);
        acc += el ? el.getBoundingClientRect().width : 0;
      }
      setLefts(prev =>
        prev.length === next.length && prev.every((v, i) => Math.abs(v - next[i]) < 0.5) ? prev : next,
      );
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    for (let i = 0; i < count; i++) {
      const el = refs.current[i];
      if (el) ro?.observe(el);
    }
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [count]);
  /** 表头单元格 ref 工厂 */
  const setRef = (i: number) => (el: HTMLTableCellElement | null) => {
    refs.current[i] = el;
  };
  return { lefts, setRef };
}

function findPrice(prices: StagePositionPrices, stageKey: StageKey, position: string): { price: number; unit: string } {
  const list = prices[stageKey] || [];
  const found = list.find(p => p.name === position);
  if (found) return { price: found.price, unit: found.unit };
  // 兜底：第一个岗位
  const first = list[0];
  return first ? { price: first.price, unit: first.unit } : { price: 0, unit: '' };
}

/**
 * 判定员工「是否在职」（月度总表是否在职列口径，用户确认 2026-09-21 定稿）：
 * 数据来源 = 鹿茸菇生产部-人员信息：
 *   - 未离职（无有效离职日期）→ 是；
 *   - 已离职（有有效离职日期）→ 否。
 * 不再按所选月判定「月内任一天在职」（原口径废弃）。
 */
function isEmployeeActive(resignationDate: string | undefined): boolean {
  return !parseResignationDate(resignationDate || '');
}

// ============ 班/组长行（2026-10-14 需求 3②：月度计件预览总表-班组长关联项） ============

/** 月度预览总表表尾追加的班/组长行 */
export interface LeaderSummaryRow {
  name: string;
  /** '班长' | '小组长' | '临时班长' | '临时组长' */
  role: string;
  /** day → 当日工资 */
  dailyWage: Map<number, number>;
  /** 当月合计工资（元） */
  totalWage: number;
  /**
   * 本人实际使用的系数（2026-12-08 新增，仅用于页面提示与核对）
   *
   * 固定班/组长取「本人逐人系数 → 角色级系数」的结果；临时任职取任职条目的系数。
   */
  coefficient?: number;
  /**
   * 原部门计件冲突日（2026-12-09，仅临时任职行）
   *
   * 用户口径：原部门计件 与 临时任职只能保持一个，冲突时**原部门计件优先**。
   * 这些日期不再按「临时部门人均 × 系数」计，格子里显示「计件」标记，
   * 实际金额走人员明细行的原部门计件。
   */
  conflictDays?: Set<number>;
}

/**
 * 阶段 → 班/组长归属阶段（按人员部门后缀匹配）。
 * 用户 2026-10-14 定案：四阶段（鲜菇采收 + 烘干包装）的班/组长**只在鲜菇采收页签**显示；
 * 第一~三阶段各对应本页签；烘干包装 / 鲜菇包装 不显示。
 */
function leaderStageOf(stageKey: StageKey): string {
  switch (stageKey) {
    case 'phase1': return '一阶段';
    case 'phase2': return '二阶段';
    case 'phase3': return '三阶段';
    case 'harvest': return '四阶段';
    default: return '';
  }
}

/** 计算某阶段当月要追加的班/组长行（班长 + 小组长，各自系数） */
export function computeLeaderRows(args: {
  stageKey: StageKey;
  year: number;
  month: number;
  employees: IEmployee[];
  attendanceRecords: IAttendanceRecord[];
  records: AnyStagePieceworkRecord[];
  teamLeader: ITeamLeaderSettings;
  /** 岗位单价配置（2026-10-24：判定「①不参与班组长每日平均值」） */
  prices?: StagePositionPrices;
  /** 鲜菇采收组别配置（2026-10-24：组级①勾选） */
  harvestGroups?: IHarvestGroup[];
  /**
   * 临时班/组长任职（2026-12-08）
   *
   * 用户报的问题：在「岗位/单价设置 → 临时班/组长」填了人（如四阶段 缪美云 12/07-12/20），
   * 月度计件预览总表里既看不到这个人，也没有他的金额。
   * 原因：这里原来只遍历「固定班长 / 固定小组长」名单，临时任职完全没参与。
   * 现在把「临时部门 = 当前页签阶段」的临时任职人员也追加为表尾行，
   * 角色显示「临时班长 / 临时组长」，逐日金额 = 当日该阶段计件人均 × 系数（仅出勤日）。
   */
  temporaryLeader?: ITemporaryLeaderSettings;
  /**
   * 鲜菇采收 A/B 分组制度开关（2026-12-17，默认关闭）
   *
   * 打开后追加「分拣班长A / 分拣班长B」两行：逐日金额 = 本组员工当日平均工资 × 系数。
   * 关闭时本函数行为与原来完全一致（不追加任何行）。
   */
  harvestAbSplitEnabled?: boolean;
}): LeaderSummaryRow[] {
  const target = leaderStageOf(args.stageKey);
  if (!target) return [];
  /**
   * 2026-12-09 用户定案：临时组长 / 固定组长不影响当前阶段班长的工资计算。
   *
   * 本阶段在册的班/组长本人（固定整月、临时仅任职日）不计入当日人均基数，
   * 基数只由普通计件员工构成，避免「组长产量抬高班长工资」。
   */
  const leaderExclusion = buildLeaderBaseExclusions({
    year: args.year,
    month: args.month,
    employees: args.employees,
    teamLeader: args.teamLeader,
    temporaryLeader: args.temporaryLeader,
  }).get(args.stageKey);
  /**
   * 2026-11-24：一人只能担任一个角色。
   *
   * 历史数据里若某人同时进了「班长」和「小组长」两个名单，这里先归一
   * （档案岗位含「班长」→ 保留班长，否则保留小组长），否则表尾会出现两行同名，
   * 用户会误以为重复录入。
   */
  const { settings: resolvedLeader } = resolveLeaderRoleConflicts(args.teamLeader, args.employees);
  /**
   * 2026-11-25 用户定案（最终口径，鲜菇采收）：
   *   组长当日计件金额 =（鲜菇采收人均 + 采收下架人均）÷ 2 × **组长系数**
   *   班长当日计件金额 =（鲜菇采收人均 + 采收下架人均）÷ 2 × **班长系数**
   *
   * 注意：班长**不再**叠乘组长系数（当天口径按用户 22:54 更正为各自独立乘基数）。
   * 系数优先取「本人逐人系数」（班/组长设置里一行一位），没配则回退角色级系数。
   */
  const coefOf = (role: 'monitor' | 'groupLeader', name: string): number => {
    const setting = role === 'monitor' ? resolvedLeader.monitor : resolvedLeader.groupLeader;
    return leaderCoefficientOf(setting, name);
  };
  const roles: Array<{ role: string; roleKey: 'monitor' | 'groupLeader'; leaders: string[] }> = [
    { role: '班长', roleKey: 'monitor', leaders: resolvedLeader.monitor.leaders },
    { role: '小组长', roleKey: 'groupLeader', leaders: resolvedLeader.groupLeader.leaders },
  ];
  /** 2026-10-24：岗位/组别勾选 ① → 不计入平均值（分子与分母都排除） */
  const isExcludedFromAvg = (r: AnyStagePieceworkRecord): boolean =>
    isRecordExcludedFromLeaderAvg(r, args.prices, args.harvestGroups);
  const out: LeaderSummaryRow[] = [];
  for (const r of roles) {
    for (const name of r.leaders) {
      const emp = args.employees.find(e => (e.name || '').trim() === name);
      const dept = emp?.department ?? '';
      if (productionStageOf(dept) !== target) continue;
      /**
       * 2026-12-05 用户开关：鲜菇采收班/组长基数是否并入「下架机操作员」当日人均。
       * 班长 / 小组长各自独立（`stage_team_leader_settings.<role>.includeDownMachineAvg`，默认包含）。
       */
      const includeDown = roleIncludesDownMachineAvg(
        r.roleKey === 'monitor' ? resolvedLeader.monitor : resolvedLeader.groupLeader,
      );
      const res = calcLeaderWageMonthly({
        leaderName: name,
        department: dept,
        year: args.year,
        month: args.month,
        stageRecords: args.records,
        employees: args.employees,
        attendanceRecords: args.attendanceRecords,
        coefficient: coefOf(r.roleKey, name),
        isExcludedFromAvg,
        /**
         * 2026-11-14 用户定案（2026-11-22 修订）：
         *  - 鲜菇采收 → 采收记录 +「下架机操作员」（烘干包装）都进基数，
         *    但**分池各自求人均再平均**：（采收人均 + 下架机人均）÷ 2；
         *    2026-12-05 起可由班/组长设置关闭 → 变为只算采收人均；
         *  - 其它阶段 → 只看本阶段（清空该阶段数据后班组长工资立即归零）。
         */
        recordFilter: leaderRecordFilterOf(args.stageKey, includeDown),
        poolOf: leaderPoolOf(args.stageKey, includeDown),
        leaderExclusion,
        // 2026-12-09：按记录所在阶段归属（跨部门计件进「干活部门」基数）
        recordStageOnly: true,
      });
      out.push({
        name,
        role: r.role,
        dailyWage: res.daily,
        totalWage: res.total,
        coefficient: coefOf(r.roleKey, name),
      });
    }
  }

  /**
   * 2026-12-17 新增（默认关闭）：鲜菇采收 A/B 分组制度 · 分拣班长行
   *
   * 开关打开时，档案部门属于「四阶段-A组 / 四阶段-B组」的分拣班长各追加一行：
   *   逐日金额 = 本组员工当日平均工资 × 系数（保留下架平均开关）；
   *   当月合计 = Σ 出勤日金额；总工资 = 该合计 + 「班长绩效（元）」列的绩效金额。
   * 这些人在原循环里因部门后缀不是「四阶段」而被跳过，所以这里不会出现同名两行。
   */
  if (args.stageKey === 'harvest' && args.harvestAbSplitEnabled) {
    const includeDownForAb = roleIncludesDownMachineAvg(resolvedLeader.monitor);
    const listedLeaderNames = resolvedLeader.monitor.leaders;
    for (const key of HARVEST_AB_GROUP_KEYS) {
      for (const emp of args.employees) {
        if (harvestAbLeaderGroupOfEmployee(emp, listedLeaderNames) !== key) continue;
        const name = (emp.name || '').trim();
        if (!name || out.some(o => o.name === name)) continue;
        const coefficient = leaderCoefficientOf(resolvedLeader.monitor, name);
        const res = calcHarvestAbLeaderWageMonthly({
          leaderName: name,
          group: key,
          year: args.year,
          month: args.month,
          stageRecords: args.records,
          employees: args.employees,
          attendanceRecords: args.attendanceRecords,
          coefficient,
          includeDownMachineAvg: includeDownForAb,
          isExcludedFromAvg,
          teamLeader: resolvedLeader,
        });
        out.push({
          name,
          role: HARVEST_AB_GROUPS[key].leaderPosition,
          dailyWage: res.daily,
          totalWage: res.total,
          coefficient,
        });
      }
    }
  }

  /**
   * 2026-12-08：追加「临时班/组长」行
   *
   * 只追加「临时部门 = 当前页签阶段」的任职（四阶段的临时组长只出现在鲜菇采收页），
   * 且已经在固定班长/小组长名单里的不再重复（保存时本就有冲突拦截，这里防历史脏数据）。
   * 同一个人在一个月里可能配了多段任职（如上旬 / 下旬各一段），按姓名合并成一行。
   */
  const leaderStageLabel = leaderStageOf(args.stageKey);
  const fixedNames = new Set(out.map(o => o.name));
  const tempRows = new Map<string, LeaderSummaryRow>();
  if (leaderStageLabel && args.temporaryLeader) {
    const tempIncludesDown = temporaryLeaderIncludesDownMachineAvg(args.temporaryLeader);
    /**
     * 2026-12-09 用户定案：原部门计件 与 临时任职二选一，**原部门计件优先**。
     * 冲突日不产生临时任职金额，格子显示「计件」标记（金额走人员明细行）。
     */
    const tempConflictDays = temporaryPieceConflictDays({
      settings: args.temporaryLeader,
      records: args.records as never,
      year: args.year,
      month: args.month,
    });
    for (const te of temporaryLeaderEntriesOfMonth(args.temporaryLeader, args.year, args.month)) {
      const name = (te.entry.name || '').trim();
      if (!name) continue;
      if (fixedNames.has(name)) continue;
      if ((te.entry.department || '').trim() !== leaderStageLabel) continue;
      const tempStageKey = STAGE_KEY_OF_STAGE_LABEL[te.entry.department] as StageKey | undefined;
      const res = calcLeaderWageMonthly({
        leaderName: name,
        department: te.entry.department,
        departmentMatcher: (d) => productionStageOf(d) === leaderStageLabel,
        year: args.year,
        month: args.month,
        stageRecords: args.records,
        employees: args.employees,
        attendanceRecords: args.attendanceRecords,
        coefficient: te.entry.coefficient,
        isExcludedFromAvg,
        recordFilter: tempStageKey ? leaderRecordFilterOf(tempStageKey, tempIncludesDown) : undefined,
        poolOf: tempStageKey ? leaderPoolOf(tempStageKey, tempIncludesDown) : undefined,
        leaderExclusion,
        // 2026-12-09：临时任职基数按「临时部门当日实际计件的人」算（跨部门来帮工的一并计入）
        recordStageOnly: true,
      });
      // 只取本条任职区间内的日期（同月多段任职各算各的）
      const conflictOf = tempConflictDays.get(name);
      const daily = new Map<number, number>();
      let total = 0;
      for (const [d, v] of res.daily) {
        if (d < te.fromDay || d > te.toDay) continue;
        // 冲突日：原部门计件优先 → 不产生临时任职金额
        if (conflictOf?.has(d)) continue;
        daily.set(d, Number(v) || 0);
        total += Number(v) || 0;
      }
      /** 本条任职区间内的冲突日（即使当天没有临时金额，也要留标记） */
      const conflictInRange = new Set<number>();
      if (conflictOf) {
        for (const d of conflictOf) {
          if (d >= te.fromDay && d <= te.toDay) conflictInRange.add(d);
        }
      }
      const existed = tempRows.get(name);
      if (existed) {
        for (const [d, v] of daily) existed.dailyWage.set(d, v);
        existed.totalWage = Number((existed.totalWage + total).toFixed(2));
        if (conflictInRange.size > 0) {
          if (!existed.conflictDays) existed.conflictDays = new Set<number>();
          for (const d of conflictInRange) existed.conflictDays.add(d);
        }
      } else {
        tempRows.set(name, {
          name,
          role: temporaryRoleLabel(te.role),
          dailyWage: daily,
          totalWage: Number(total.toFixed(2)),
          coefficient: te.entry.coefficient,
          conflictDays: conflictInRange.size > 0 ? conflictInRange : undefined,
        });
      }
    }
  }
  // 临时任职行追在固定班/组长后面（用户核对时先看固定、再看临时）
  out.push(...Array.from(tempRows.values()).sort((a, b) => a.name.localeCompare(b.name, 'zh')));

  return out.sort((a, b) =>
    a.role === b.role ? a.name.localeCompare(b.name, 'zh') : a.role === '班长' ? -1 : 1,
  );
}

/**
 * 明细行去重（2026-11-24 用户需求）：某人本月已是班/组长（表尾有角色行）时，
 * 明细区若还留着一条「全月零产量、零工资」的历史残留记录，就会出现同名两行
 * （如范占波：11/04 采收18组一条全 0 记录 + 表尾小组长行）。
 *
 * 只剔除**完全没有数据**的残留行；真有产量/工资的明细行照常保留，不丢数据。
 * 页面与导出共用本函数，保证两边行数一致。
 */
export function dropLeaderGhostRows<T extends { name: string; totalWage: number }>(
  rows: T[],
  leaderRows: LeaderSummaryRow[],
  totalQtyOf: (row: T) => number,
): T[] {
  if (rows.length === 0 || leaderRows.length === 0) return rows;
  const leaders = new Set(leaderRows.map(l => l.name));
  return rows.filter(r => {
    if (!leaders.has(r.name)) return true;
    const qty = totalQtyOf(r);
    return qty > 0.004 || Math.abs(r.totalWage) > 0.004;
  });
}

/** 表尾班/组长行渲染（与人员明细行同列数） */
function LeaderRowCells({
  leader,
  index,
  daysInMonth,
  onPreviewName,
  dutyInfo,
  onDutyName,
  fixedDash = 2,
  harvest = false,
  harvestDayColSpan,
  frozenLefts,
}: {
  leader: LeaderSummaryRow;
  index: number;
  daysInMonth: number;
  onPreviewName: (name: string) => void;
  /** 薪资强制设定（2026-11-22）：班组长日期显示系数金额、计时日期显示包月计时金额 */
  dutyInfo?: Map<string, IDutyInfo>;
  /** 点击姓名 → 打开薪资核算设定弹窗 */
  onDutyName?: (name: string) => void;
  /** 总产量占位列数（阶段表 = 1 个人当月总产量；采收表 = 4 个岗位总产量） */
  fixedDash?: number;
  /** 2026-11-25：表尾行同样冻结左侧列；采收表每日格需跨 N 个岗位列，需要区分口径 */
  harvest?: boolean;
  /** 2026-12-20：采收表每日格跨列数（= 启用岗位数）；阶段表不传 */
  harvestDayColSpan?: number;
  /** 表头实测的冻结列左偏移（与明细行同一组值，保证上下对齐） */
  frozenLefts?: number[];
}) {
  const info = dutyInfo?.get(leader.name);
  /** 冻结列的左侧偏移（2026-11-25）：用表头实测值，保证与明细行严格对齐 */
  const fzl = (i: number, fallback: number) => frozenLefts?.[i] ?? fallback;
  /**
   * 2026-11-24：尾列 = 每日格子金额之和（有强制设定时），与用户核对口径一致；
   * 无强制设定时 = 原合计（两者本就相等）。
   * 2026-12-09：冲突日（原部门计件优先）从合计中剔除，保证「合计 = 临时任职金额之和」。
   */
  const monthTotal = leaderMonthTotalWithExclusions({
    info,
    daysInMonth,
    fallbackTotal: leader.totalWage,
    leaderDaily: leader.dailyWage,
    excludeDays: leader.conflictDays,
  });
  return (
    <>
      <TableCell className="text-center text-muted-foreground" style={frozenStyle(fzl(0, FROZEN_LEFT.index), false, LEADER_ROW_BG)}>{index}</TableCell>
      <TableCell style={frozenStyle(fzl(1, FROZEN_LEFT.name), false, LEADER_ROW_BG)}>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onDutyName?.(leader.name)}
            className="hover:underline cursor-pointer text-left"
            title="点击设定薪资核算逻辑（计时出勤日期 / 班组长日期）并重算"
          >
            {leader.name}
          </button>
          <button
            type="button"
            onClick={() => onPreviewName(leader.name)}
            className="text-muted-foreground/60 hover:text-primary"
            title="查看人员信息"
          >
            <Info className="size-3" />
          </button>
        </div>
      </TableCell>
      <TableCell className="font-medium text-primary" style={frozenStyle(fzl(2, FROZEN_LEFT.position), false, LEADER_ROW_BG)}>{leader.role}</TableCell>
      {/* 2026-12-20：当月计件出勤（天）/ 当月非计件计时（小时）占位 */}
      {Array.from({ length: 2 }, (_, pi) => (
        <TableCell
          key={`dash-attend-${pi}`}
          className="text-center text-muted-foreground"
          style={frozenStyle(fzl(3 + pi, pi === 0 ? FROZEN_LEFT.attend : FROZEN_LEFT.timed), false, LEADER_ROW_BG)}
        >
          —
        </TableCell>
      ))}
      {/* 个人当月总产量 / 各岗位总产量占位 */}
      {Array.from({ length: fixedDash }, (_, pi) => {
        const fallback = FROZEN_LEFT.qty + pi * FROZEN_HARVEST_COL_W;
        return (
          <TableCell
            key={`dash-qty-${pi}`}
            className="text-center text-muted-foreground"
            style={frozenStyle(fzl(5 + pi, fallback), false, LEADER_ROW_BG)}
          >
            —
          </TableCell>
        );
      })}
      {Array.from({ length: daysInMonth }, (_, d) => {
        const day = d + 1;
        /**
         * 2026-12-09：当日已在原部门计件 → 原部门计件优先，临时任职当日不生效。
         * 金额走人员明细行的原部门计件，这里只留一个「计件」标记，避免两处重复显示同一笔钱。
         */
        if (leader.conflictDays?.has(day)) {
          return (
            <TableCell
              key={d}
              colSpan={harvest ? Math.max(1, harvestDayColSpan ?? fixedDash) : undefined}
              className="text-center tabular-nums border-l border-border/60"
            >
              <span
                className="inline-flex items-center rounded border border-warning/25 bg-warning/10 px-1 py-0.5 text-2xs font-medium text-warning"
                title="当日已在原部门计件：按原部门计件数据计发，临时班/组长任职不生效（二者只取一个，原部门计件优先）"
              >
                计件
              </span>
            </TableCell>
          );
        }
        const cell = resolveDutyCell({
          info,
          day,
          isLeaderRow: true,
          leaderWage: leader.dailyWage.get(day),
        });
        return (
          <TableCell
            key={d}
            // 2026-11-26：采收表表头每日期跨 N 个岗位列，班/组长行须同口径，
            // 否则新增的「日期」行与班组长行无法对齐；阶段表每日 1 列，保持原样。
            colSpan={harvest ? Math.max(1, harvestDayColSpan ?? fixedDash) : undefined}
            className="text-center tabular-nums border-l border-border/60"
          >
            <DutyCellView cell={cell} />
          </TableCell>
        );
      })}
      <TableCell className="text-right font-semibold text-info tabular-nums">
        {monthTotal.toFixed(2)}
      </TableCell>
    </>
  );
}

/** 计算某普通阶段某月的通用汇总行（页面 memo 与一键导出核算明细表共用，2026-09-21 抽取） */
export function computeStageSummary(
  records: AnyStagePieceworkRecord[],
  prices: StagePositionPrices,
  stageKey: StageKey,
  year: number,
  month: number,
  wageCalcMode: WageCalcMode = loadWageCalcMode(),
): CommonSummaryRow[] {
  const stageRecords = records.filter(
    r => !isHarvestRecord(r) && r.stageKey === stageKey && r.year === year && r.month === month,
  ) as IStagePieceworkRecord[];

  // 个人产量均分（2026-10-07 需求 4.1，静默计算，不影响录入时的共享产量）：
  //   「一岗多人」岗位（岗位固定单价模式下）与「元/架」硬共享产量岗位，多人同行记录同一共享产量，
  //   个人产量 = 当日产量 ÷ 当日该岗位实际出勤人数（非调休行数）；
  //   「一岗多人」仅在核算方式为「岗位固定单价」时按共享产量核算，与工资算法保持一致。
  const calcMode = loadWageCalcMode();
  /** 2026-11-11：以「各自产量」核算的 日|岗位 键集合（移库转运可切换） */
  const individualQtyKeys = collectIndividualQtyKeys(stageRecords, stageKey);
  const isSharePosition = (position: string): boolean => {
    const p = prices[stageKey]?.find(x => x.name === position);
    /**
     * 第三阶段（2026-10-25 修订）：岗位单价设置里配了「一岗多人」或「元/架」硬共享的岗位，
     * 仍按当日在岗人数均分（与工资口径一致）；其余未分组记录是单人产量。
     */
    if (stageKey === 'phase3') return isPhase3SharedPosition(p);
    // 2026-11-25：采收下架（下架机操作员）强制共享：个人产量 = 产量(袋)÷12÷出勤人数
    // 2026-11-26：采收下架恒共享（产量÷12÷出勤人数），不看「一岗多人」配置
    if (isDownMachinePosition(position)) return true;
    return isHardSharePosition(p) || (calcMode === 'position' && isMultiHeadcountPosition(p));
  };
  /** 记录级判定：小组行（第三阶段搔菌 / 自定义小组分区）的个人产量已在组内均分，不再二次均分 */
  const isShareRecord = (r: IStagePieceworkRecord): boolean =>
    !r.groupId && isSharePosition(r.position) &&
    // 2026-11-11：「各自产量」模式的共享岗位（移库转运），每行产量即个人产量，不再均分
    // 2026-11-26：采收下架不认「各自产量」（与工资口径对齐）
    (!individualQtyKeys.has(makeQtyShareKey(r.year, r.month, r.day, r.position))
      || isDownMachinePosition(r.position));
  const attendCountByDayPosition = new Map<string, number>();
  for (const r of stageRecords) {
    if (r.isOnLeave || !isShareRecord(r)) continue;
    const k = `${r.day}|${r.position}`;
    attendCountByDayPosition.set(k, (attendCountByDayPosition.get(k) || 0) + 1);
  }
  /**
   * 个人产量口径（2026-11-25 用户定案）
   *
   * 录入默认单位「袋」，岗位单价是「元/框」（1 框 = 12 袋），因此：
   *   1. 先把当日产量换算到**单价单位**（袋 → 框 ÷12）；
   *   2. 共享岗位（一岗多人 / 元·架）再 ÷ 当日该岗位出勤人数：
   *      单人产量 = 产量（袋）÷ 12 ÷ 计件人数  →「框」
   *      单人工资 = 产量（袋）÷ 12 × 单价（元/框）÷ 计件人数（工资在录入时已按此计算）
   * 这样「个人当月总产量」列的数字与「单价（元/框）」在同一单位下可直接相乘核对。
   */
  const personalQuantity = (r: IStagePieceworkRecord): number => {
    const pp = findPrice(prices, stageKey, r.position);
    const unit = (pp?.unit || r.unit) as PieceworkUnit;
    const converted = r.unit && unit
      ? convertQuantity(r.quantity, r.unit as PieceworkUnit, unit)
      : r.quantity;
    if (!isShareRecord(r)) return converted;
    const n = attendCountByDayPosition.get(`${r.day}|${r.position}`) || 1;
    return converted / Math.max(1, n);
  };

  const groupMap = new Map<string, CommonSummaryRow>();
  for (const r of stageRecords) {
    const key = `${r.name}__${r.position}`;
    if (!groupMap.has(key)) {
      const pp = findPrice(prices, stageKey, r.position);
      groupMap.set(key, {
        name: r.name,
        position: r.position,
        price: pp.price,
        unit: pp.unit,
        dailyQuantity: new Map(),
        dailyWage: new Map(),
        totalQuantity: 0,
        totalWage: 0,
      });
    }
    const row = groupMap.get(key)!;
    const qty = personalQuantity(r);
    row.totalQuantity += qty;
    const prevDay = row.dailyQuantity.get(r.day) ?? 0;
    row.dailyQuantity.set(r.day, prevDay + qty);
    // 2026-11-24：每日金额列 = 当日该行计件工资（含共享分摊 / ②排除归零的真实核算值）
    const prevWage = row.dailyWage.get(r.day) ?? 0;
    row.dailyWage.set(r.day, prevWage + (Number(r.dailyWage) || 0));
    row.totalWage += r.dailyWage;
  }
  return Array.from(groupMap.values()).map(r => ({
    ...r,
    totalQuantity: Number(r.totalQuantity.toFixed(2)),
    totalWage: Number(r.totalWage.toFixed(2)),
  })).sort(compareByPositionThenName);
}

/**
 * 月度总表默认排序（2026-09-22 口径）：
 *  1. 岗位名称为「数据采集」的人员排在最前；
 *  2. 其余按岗位名称分组聚集（同岗位显示在一起，岗位名升序）；
 *  3. 同一岗位内按姓名升序。
 */
const PREVIEW_FIRST_POSITION = '数据采集';
function compareByPositionThenName(
  a: { position: string; name: string },
  b: { position: string; name: string },
): number {
  const pa = a.position === PREVIEW_FIRST_POSITION ? 0 : 1;
  const pb = b.position === PREVIEW_FIRST_POSITION ? 0 : 1;
  if (pa !== pb) return pa - pb;
  const byPosition = a.position.localeCompare(b.position, 'zh');
  if (byPosition !== 0) return byPosition;
  return a.name.localeCompare(b.name, 'zh');
}

/** 计算鲜菇采收某月的汇总行（交叉表；页面 memo 与一键导出核算明细表共用，2026-09-21 抽取） */
export function computeHarvestSummary(
  records: AnyStagePieceworkRecord[],
  prices: StagePositionPrices,
  year: number,
  month: number,
  /** 组别配置（2026-10-22 新增）：用于按组解出「已设置显示的岗位」，导出逐日岗位子列 */
  harvestGroups?: IHarvestGroup[],
): HarvestSummaryRow[] {
  const harvestRecords = records.filter(
    r => isHarvestRecord(r) && r.year === year && r.month === month,
  ) as IHarvestRecord[];

  // 「鲜菇包装」规格 kg/件（2026-10-20 需求）：未配置（≤0/NaN）时该部分不计入个人产量
  const packMeta = (prices.harvest || []).find(p => p.name === HARVEST_PACK_POSITION);
  const packSpecKg = Number.isFinite(packMeta?.specKgPerPiece)
    ? Math.max(0, packMeta?.specKgPerPiece || 0)
    : 0;

  /**
   * 预计算「组-日」级元数据（2026-10-20 修复展示错乱）
   *
   * 组级共享值（批次产能 / 包装件数）一律取**当日该组首行**：
   * 旧实现用「最后一条未请假行」覆盖 secondaryTotal，请假态一切换数值就会漂移，
   * 且全员请假时直接归零，导致同一天在不同人身上算出不同产能。
   */
  interface DayMeta {
    primaryTotal: number;
    secondaryTotal: number;
    /** 鲜菇包装·批次一（下班前）件数 */
    packPieces: number;
    /** 鲜菇包装·批次二（下班后）件数（2026-11-05） */
    packPieces2: number;
    groupSize: number;
    /** 未请假人数（批次二的分母） */
    presentCount: number;
    /** 参与鲜菇包装分摊的人数（未请假且 freshPackAffectsWage !== false） */
    packCount: number;
  }
  const dayMeta = new Map<string, DayMeta>();
  /** 组内「人-日」去重：同一人当天重复录入不应把组人数算大（否则产能被摊薄） */
  const countedOnce = new Set<string>();
  for (const r of harvestRecords) {
    const k = `${r.year}-${r.month}-${r.day}__${r.groupId}`;
    if (r.name) {
      const personKey = `${k}__${r.name}`;
      if (countedOnce.has(personKey)) continue;
      countedOnce.add(personKey);
    }
    let m = dayMeta.get(k);
    if (!m) {
      m = {
        primaryTotal: r.batchPrimaryTotalYield || 0,
        secondaryTotal: r.batchSecondaryTotalYield || 0,
        packPieces: Math.max(0, Math.floor(r.freshPackPieces || 0)),
        packPieces2: Math.max(0, Math.floor(r.freshPackSecondaryPieces || 0)),
        groupSize: 0,
        presentCount: 0,
        packCount: 0,
      };
      dayMeta.set(k, m);
    }
    m.groupSize += 1;
    if (!r.isOnLeave) m.presentCount += 1;
    // 2026-12-30：与 calcHarvestGroupWageDetail 同口径——提前下班（isOnLeave）的人不参与下班后包装分摊
    if (!r.isOnLeave && r.freshPackAffectsWage !== false) m.packCount += 1;
  }

  /**
   * 个人当日产量（kg）＝ 个人产能 + 单人鲜菇包装件数 × 规格
   *
   *  - 个人产能 =「鲜菇采收」岗位分摊量
   *      = 批次一总产能 ÷ 组人数（全员均分）
   *      + 批次二总产能 ÷ 未请假人数（仅未请假人员）
   *  - 单人件数 = 批一件数 ÷ 组人数（全员，含提前下班）
   *              + 批二件数 ÷ 未提前下班人数（仅未标记「鲜菇包装记录」的人）
   *  - 规格未配置（≤0）时包装部分按 0 计
   */
  const personalYieldOf = (r: IHarvestRecord, meta: DayMeta | undefined): number => {
    if (!meta || meta.groupSize <= 0) return 0;
    let kg = meta.primaryTotal / meta.groupSize;
    if (!r.isOnLeave && meta.presentCount > 0) {
      kg += meta.secondaryTotal / meta.presentCount;
    }
    if (packSpecKg > 0) {
      // 批一：全员均分（提前下班的人照拿）
      kg += (meta.packPieces / meta.groupSize) * packSpecKg;
      // 批二：只分给未提前下班的人（未请假且未在包装环节提前下班）
      if (!r.isOnLeave && r.freshPackAffectsWage !== false && meta.packCount > 0) {
        kg += (meta.packPieces2 / meta.packCount) * packSpecKg;
      }
    }
    return kg;
  };

  // 按人聚合（去掉组别，仅按姓名+岗位汇总）
  const byName = new Map<string, HarvestSummaryRow>();
  /**
   * 岗位名归一（2026-10-20）：历史记录里存在「鲜菇采收工」这类旧岗位名，
   * 与当前岗位「鲜菇采收」不同名，会导致同一个人被拆成两行（预览表看起来「错乱」）。
   * 仅在**价格表里查不到该岗位名**时才归一到内置岗位，避免误伤用户自定义岗位。
   */
  const priceNames = new Set((prices.harvest || []).map(p => p.name));
  const resolvePosition = (pos: string): string => {
    const s = String(pos || '').trim();
    if (!s || priceNames.has(s)) return s;
    if (s.startsWith(HARVEST_MAIN_POSITION)) return HARVEST_MAIN_POSITION;
    if (s.startsWith(HARVEST_PACK_POSITION)) return HARVEST_PACK_POSITION;
    return s;
  };
  /** 人-日-组 去重：同一人在同一组同一天只记一次，避免重复行把产量成倍放大 */
  const seen = new Set<string>();
  /**
   * 2026-10-24：②不参与本人计件工资计算的记录 → 当日工资按 0 展示
   * （产量 dailyYield 照常累计，用于数据记录/监测展示）
   */
  const wageOfRecord = (r: IHarvestRecord): number =>
    (isRecordExcludedFromPieceWage(r, prices, harvestGroups) ? 0 : (r.dailyWage || 0));

  for (const r of harvestRecords) {
    if (!r.name) continue;
    const position = resolvePosition(r.position);
    const key = `${r.name}__${position}`;
    if (!byName.has(key)) {
      const pp = findPrice(prices, 'harvest', position);
      byName.set(key, {
        name: r.name,
        position,
        price: pp.price,
        dailyYield: new Map(),
        totalWage: 0,
      });
    }
    const acc = byName.get(key)!;
    const dedupeKey = `${key}__${r.day}__${r.groupId}`;
    if (seen.has(dedupeKey)) {
      acc.totalWage += wageOfRecord(r);
      continue;
    }
    seen.add(dedupeKey);
    const meta = dayMeta.get(`${r.year}-${r.month}-${r.day}__${r.groupId}`);
    const personal = personalYieldOf(r, meta);
    const prev = acc.dailyYield.get(r.day) ?? 0;
    acc.dailyYield.set(r.day, prev + personal);
    acc.totalWage += wageOfRecord(r);
  }

  /**
   * 人-日-岗位 个人分摊量（2026-10-22 新增）
   *
   * 导出的鲜菇采收子表要求「每个日期下按已设置显示的岗位分列」，
   * 这里复用 calcHarvestGroupWageDetail，保证与页面岗位工资口径完全一致。
   */
  const positionQtyByKey = new Map<string, Map<number, Record<string, number>>>();
  /** 2026-11-24：每日每岗位金额（同一次 detail 计算里顺带收集） */
  const positionWageByKey = new Map<string, Map<number, Record<string, number>>>();
  if (harvestGroups) {
    const groupById = new Map(harvestGroups.map(g => [g.id, g]));
    const byGroupDay = new Map<string, IHarvestRecord[]>();
    for (const r of harvestRecords) {
      const k = `${r.day}__${r.groupId}`;
      const list = byGroupDay.get(k);
      if (list) list.push(r);
      else byGroupDay.set(k, [r]);
    }
    const mainPrice = findPrice(prices, 'harvest', HARVEST_MAIN_POSITION).price;
    for (const dayRows of byGroupDay.values()) {
      if (dayRows.length === 0) continue;
      const g = groupById.get(dayRows[0].groupId);
      const enabled = resolveEnabledHarvestPositions(g?.enabledPositions, prices.harvest || []);
      if (enabled.length === 0) continue;
      const detailMap = calcHarvestGroupWageDetail(dayRows, mainPrice, {
        prices: prices.harvest,
        enabledPositions: enabled,
        group: g,
      });
      for (const r of dayRows) {
        const detail = detailMap.get(r.id)?.detail;
        if (!detail) continue;
        const position = resolvePosition(r.position);
        const key = `${r.name}__${position}`;
        let byDay = positionQtyByKey.get(key);
        if (!byDay) { byDay = new Map(); positionQtyByKey.set(key, byDay); }
        const rec = byDay.get(r.day) ?? {};
        for (const [pos, v] of Object.entries(detail)) {
          rec[pos] = Number(((rec[pos] || 0) + v.qty).toFixed(2));
        }
        byDay.set(r.day, rec);

        let byDayWage = positionWageByKey.get(key);
        if (!byDayWage) { byDayWage = new Map(); positionWageByKey.set(key, byDayWage); }
        const wageRec = byDayWage.get(r.day) ?? {};
        for (const [pos, v] of Object.entries(detail)) {
          wageRec[pos] = Number(((wageRec[pos] || 0) + v.wage).toFixed(2));
        }
        byDayWage.set(r.day, wageRec);
      }
    }
  }

  return Array.from(byName.values())
    .sort(compareByPositionThenName)
    .map(r => ({
      ...r,
      positionQty: positionQtyByKey.get(`${r.name}__${r.position}`),
      positionWage: positionWageByKey.get(`${r.name}__${r.position}`),
      totalWage: Number(r.totalWage.toFixed(2)),
    }));
}

export default function MonthlySummaryTable({ records, prices: basePrices, harvestGroups }: MonthlySummaryTableProps) {
  const [year, setYear] = useState(new Date().getFullYear());
  const [month, setMonth] = useState(new Date().getMonth() + 1);
  /**
   * 2026-12-06：单价按月版本化 —— 汇总一律使用「所看月份」当时保存的单价，
   * 之后重新设置单价不会回头改变历史月份的金额。
   */
  const prices = useMemo(
    () => positionPricesForMonth(year, month),
    [year, month, basePrices],
  );
  const [activeStage, setActiveStage] = useState<StageKey>('phase1');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [nameSearch, setNameSearch] = useState('');
  // 分区名称自定义（2026-09-29）：阶段页卡/空态文案/导出标题跟随自定义名称
  const { displayName: stageDisplayName, names: stageNames } = useStagePieceworkNames();
  // 2026-11-12：全量分区（内置 + 自定义）——阶段 Tab 与一键导出实时跟随
  const stageConfigs = useAllStagePieceworkConfigs();

  // ========== 员工列表（是否在职列 / 个人信息预览数据源） ==========
  // 2026-09-22 修复：改用 usePersonnelData（与人员信息页同源，鹿茸菇生产部 personnel_employees_data）。
  // 此前误用 hrmService.loadEmployees（HRM 员工库，另一套存储）导致所有姓名匹配不到。
  // Context 响应式：人员信息页增删改后本页实时同步，无需切换月份/阶段刷新。
  // 考勤记录（班/组长当日工资的前提：本人当日需出勤/半天，2026-10-14）
  const { employees, attendanceRecords } = usePersonnelData();
  // 姓名 → 是否在职；重名以先录入者为准，匹配不到的行展示「—」
  const employeeStatusMap = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const emp of employees) {
      if (!emp.name || map.has(emp.name)) continue;
      map.set(emp.name, isEmployeeActive(emp.resignationDate));
    }
    return map;
  }, [employees]);

  // ========== 个人信息预览（2026-09-22）：点击姓名列弹出，数据源 = 人员信息 ==========
  // 姓名 → 人员档案；重名以先录入者为准
  const employeeInfoMap = useMemo(() => {
    const map = new Map<string, IEmployee>();
    for (const emp of employees) {
      if (emp.name && !map.has(emp.name)) map.set(emp.name, emp);
    }
    return map;
  }, [employees]);
  const [previewName, setPreviewName] = useState<string | null>(null);
  const previewEmp = previewName ? employeeInfoMap.get(previewName) : undefined;

  // ========== 普通阶段汇总 ==========
  // 核算方式（人员固定单价 / 岗位固定单价）影响一岗多人岗位的个人产量均分口径，纳入依赖实时刷新
  const calcMode: WageCalcMode = loadWageCalcMode();
  const commonSummary: CommonSummaryRow[] = useMemo(() => {
    if (activeStage === 'harvest') return [];
    return computeStageSummary(records, prices, activeStage, year, month, calcMode);
  }, [records, prices, activeStage, year, month, calcMode]);

  // ========== 鲜菇采收汇总（交叉表） ==========
  const harvestSummary: HarvestSummaryRow[] = useMemo(() => {
    if (activeStage !== 'harvest') return [];
    // 2026-11-24：必须传 harvestGroups，否则拿不到逐日逐岗位明细（单价/金额列会全空）
    return computeHarvestSummary(records, prices, year, month, harvestGroups);
  }, [records, prices, harvestGroups, activeStage, year, month]);

  const daysInMonth = getDaysInMonth(year, month);

  // ========== 鲜菇采收 · 各岗位日产量汇总（2026-10-19） ==========
  const harvestPositionDaily: HarvestPositionDailyRow[] = useMemo(() => {
    if (activeStage !== 'harvest') return [];
    return computeHarvestPositionDaily(records, harvestGroups, prices, year, month);
  }, [records, harvestGroups, prices, activeStage, year, month]);

  // ========== 班/组长设置（2026-10-14）：岗位/单价设置弹窗改动后经事件实时刷新 ==========
  const [teamLeader, setTeamLeader] = useState<ITeamLeaderSettings>(() => loadTeamLeaderSettings());
  useEffect(() => {
    const reload = () => setTeamLeader(loadTeamLeaderSettings());
    window.addEventListener(TEAM_LEADER_CHANGED_EVENT, reload);
    return () => window.removeEventListener(TEAM_LEADER_CHANGED_EVENT, reload);
  }, []);
  // 2026-12-19：备份还原后重载班/组长设置（该状态不监听 storage，需显式订阅还原事件）
  const reloadTeamLeaderFromRestore = useCallback(() => {
    setTeamLeader(loadTeamLeaderSettings());
  }, []);
  useDataRestoreListener(reloadTeamLeaderFromRestore);

  /**
   * 鲜菇采收 A/B 分组制度开关（2026-12-17，默认关闭）
   *
   * 在「鲜菇采收计件 → 组别配置」里切换，保存后广播事件，本表立即增减
   * 「分拣班长A / 分拣班长B」两行；关闭时完全维持原口径。
   */
  const [harvestAbSplitEnabled, setHarvestAbSplitEnabled] = useState<boolean>(
    () => isHarvestAbSplitEnabled(),
  );
  useEffect(() => {
    const reload = () => setHarvestAbSplitEnabled(isHarvestAbSplitEnabled());
    window.addEventListener(HARVEST_AB_SPLIT_CHANGED_EVENT, reload);
    window.addEventListener('storage', reload);
    return () => {
      window.removeEventListener(HARVEST_AB_SPLIT_CHANGED_EVENT, reload);
      window.removeEventListener('storage', reload);
    };
  }, []);

  // ========== 班/组长行（2026-10-14 需求 3②：月度计件预览总表-班组长关联项） ==========
  // 只在第一~三阶段与鲜菇采收页签显示（leaderStageOf 对烘干包装/鲜菇包装返回 ''）。
  // 口径与「总工资核算-班组长列」同源（calcLeaderWageMonthly）：本人当日出勤/半天为前提，
  // 当日工资 = 本部门当日计件员工平均日工资（不含本人）× 角色系数。
  /** 导出用岗位列（2026-10-22）：随组别岗位勾选变化 */
  const harvestExportPositions = useMemo(
    () => resolveHarvestExportPositions(harvestGroups, prices),
    [harvestGroups, prices],
  );
  /**
   * 采收岗位单价元信息（2026-11-24 新增）
   *
   * 预览表「单价」区按岗位各出一列（鲜菇采收 / 鲜菇包装 / 切根包装 …），
   * 顺序与每日岗位列一致；新增采收计件岗位后自动多一列。
   */
  const harvestPositionInfos = useMemo(
    () => harvestExportPositions.map(name => {
      const meta = (prices.harvest || []).find(p2 => p2.name === name);
      return { name, price: meta?.price ?? 0, unit: meta?.unit || 'kg' };
    }),
    [harvestExportPositions, prices],
  );

  /** 鲜菇采收「各类总产量」固定四个岗位列（含单位） */
  const harvestTotalColumns = useMemo(
    () => resolveHarvestTotalColumns(prices, harvestPositionInfos, harvestPositionDaily),
    [prices, harvestPositionInfos, harvestPositionDaily],
  );

  // ========== 人员薪资强制设定（2026-11-22） ==========
  const [dutyStore, setDutyStore] = useState<IDutyRangeStore>(() => loadDutyRanges());
  /** 2026-12-07：临时班/组长任职（设置页保存后预览表自动刷新） */
  const [temporaryLeader, setTemporaryLeader] = useState<ITemporaryLeaderSettings>(
    () => loadTemporaryLeaderSettings(),
  );
  useEffect(() => {
    const reload = () => setTemporaryLeader(loadTemporaryLeaderSettings());
    window.addEventListener(TEMPORARY_LEADER_CHANGED_EVENT, reload);
    window.addEventListener('storage', reload);
    return () => {
      window.removeEventListener(TEMPORARY_LEADER_CHANGED_EVENT, reload);
      window.removeEventListener('storage', reload);
    };
  }, []);
  useEffect(() => {
    const reload = () => setDutyStore(loadDutyRanges());
    window.addEventListener(DUTY_RANGES_CHANGED_EVENT, reload);
    window.addEventListener('storage', reload);
    return () => {
      window.removeEventListener(DUTY_RANGES_CHANGED_EVENT, reload);
      window.removeEventListener('storage', reload);
    };
  }, []);
  /** 正在设定的人员（null = 弹窗关闭） */
  const [dutyName, setDutyName] = useState<string | null>(null);
  /** 弹窗内「班组长日期」默认值（上月已是班组长 → 整月） */
  const [dutyDefaultLeader, setDutyDefaultLeader] = useState<{ from?: number; to?: number }>({});
  const dutyMonth = useMemo(
    () => dutyStore[`${year}-${month}`] || {},
    [dutyStore, year, month],
  );

  /** 核算明细表新增列取数（2026-12-20）：当月计件出勤（天）+ 当月非计件计时（小时），与总工资页同口径 */
  const [wageLookupTick, setWageLookupTick] = useState(0);
  useEffect(() => {
    const bump = () => setWageLookupTick(t => t + 1);
    window.addEventListener('storage', bump);
    document.addEventListener('visibilitychange', bump);
    return () => {
      window.removeEventListener('storage', bump);
      document.removeEventListener('visibilitychange', bump);
    };
  }, []);
  const wageAttendLookup = useMemo(() => {
    try {
      return computeWageAttendLookup({
        year,
        month,
        employees,
        attendanceRecords,
        stageRecords: records,
        prices,
        harvestGroups,
        names: stageNames,
      });
    } catch (err) {
      console.error('核算明细表新增列取数失败', err);
      return { pieceAttendDays: new Map<string, number>(), nonPieceHours: new Map<string, number>() };
    }
  }, [
    year, month, employees, attendanceRecords, records, prices, harvestGroups, stageNames,
    dutyStore, temporaryLeader, harvestAbSplitEnabled, teamLeader, wageLookupTick,
  ]);

  /**
   * 表尾班/组长行（2026-12-08：临时任职也一并算进来）
   *
   * 依赖 `temporaryLeader`，所以在临时班/组长设置保存后（事件触发 state 更新）
   * 这一行会立即重算，不会出现"设置完预览表还是旧的"。
   */
  const leaderRowsForStage = useCallback((stageKey: StageKey): LeaderSummaryRow[] => computeLeaderRows({
    stageKey,
    year,
    month,
    employees,
    attendanceRecords,
    records,
    teamLeader,
    prices,
    harvestGroups,
    temporaryLeader,
    // 2026-12-17：A/B 分组制度开关（关闭时 computeLeaderRows 不进该分支）
    harvestAbSplitEnabled,
  }), [year, month, employees, attendanceRecords, records, teamLeader, prices, harvestGroups, temporaryLeader, harvestAbSplitEnabled]);

  const leaderRows: LeaderSummaryRow[] = useMemo(
    () => leaderRowsForStage(activeStage),
    [leaderRowsForStage, activeStage],
  );

  /** 逐人显示数据（2026-11-22）：出勤日 / 部门归口 / 强制计时金额 / 强制班组长系数金额 */
  const dutyInfo = useMemo<Map<string, IDutyInfo>>(() => {
    const names = new Set<string>();
    for (const r of commonSummary) names.add(r.name);
    for (const r of harvestSummary) names.add(r.name);
    for (const l of leaderRows) names.add(l.name);
    return buildDutyInfoMap({
      stageKey: activeStage,
      year,
      month,
      names,
      dutyMonth,
      employees,
      attendanceRecords,
      records,
      prices,
      harvestGroups,
      groupLeaderCoefficient: Number(teamLeader.groupLeader.coefficient) || 0,
      timedSettings: loadTimedSettings(),
      temporaryLeader,
    });
  }, [
    commonSummary, harvestSummary, leaderRows, dutyMonth, employees, attendanceRecords,
    records, prices, harvestGroups, activeStage, year, month, teamLeader.groupLeader.coefficient,
    temporaryLeader,
  ]);

  /** 打开设定弹窗：无已保存设定时，把班组长日期默认成整月（上月已是班组长） */
  const openDutyDialog = useCallback((name: string) => {
    setDutyName(name);
    const saved = getDutyRange(dutyStore, year, month, name);
    if (!isEmptyRange(saved)) { setDutyDefaultLeader({}); return; }
    let was = teamLeader.monitor.leaders.includes(name) || teamLeader.groupLeader.leaders.includes(name);
    if (!was) {
      const prev = prevMonthOf(year, month);
      const prevRows = computeLeaderRows({
        stageKey: activeStage, year: prev.year, month: prev.month,
        employees, attendanceRecords, records, teamLeader, prices, harvestGroups,
      });
      was = prevRows.some(r => r.name === name && r.totalWage > 0);
    }
    setDutyDefaultLeader(defaultLeaderRange(was, daysInMonth));
  }, [
    dutyStore, year, month, teamLeader, employees, attendanceRecords, records,
    prices, harvestGroups, activeStage, daysInMonth,
  ]);

  /** 保存设定并广播重算 */
  const handleDutySave = useCallback((range: IDutyRange) => {
    if (!dutyName) return;
    const next = setDutyRange(dutyStore, year, month, dutyName, range);
    setDutyStore(next);
    saveDutyRanges(next);
    notifyDutyRangesChanged();
    toast.success(`已保存「${dutyName}」的薪资设定，当日显示与工资核算已按新口径重算`);
  }, [dutyName, dutyStore, year, month]);

  // ========== 姓名搜索过滤 ==========
  const searchNames = useMemo(() => parseNameSearch(nameSearch), [nameSearch]);
  /**
   * 2026-11-24：明细行去重 —— 某人本月已是班/组长（表尾有角色行）时，
   * 明细区若只剩一条「零产量零工资」的历史残留记录就不再显示，避免同名两行。
   */
  const visibleCommon = useMemo(
    () => dropLeaderGhostRows(
      commonSummary,
      leaderRows,
      r => Array.from(r.dailyQuantity.values()).reduce((s, v) => s + v, 0),
    ),
    [commonSummary, leaderRows],
  );
  const visibleHarvest = useMemo(
    () => dropLeaderGhostRows(
      harvestSummary,
      leaderRows,
      r => Array.from(r.dailyYield.values()).reduce((s, v) => s + v, 0),
    ),
    [harvestSummary, leaderRows],
  );
  const filteredCommon = useMemo(() => {
    if (searchNames.length === 0) return visibleCommon;
    return visibleCommon.filter((r) =>
      searchNames.some((kw) => r.name.includes(kw)),
    );
  }, [visibleCommon, searchNames]);
  const filteredHarvest = useMemo(() => {
    if (searchNames.length === 0) return visibleHarvest;
    return visibleHarvest.filter((r) =>
      searchNames.some((kw) => r.name.includes(kw)),
    );
  }, [visibleHarvest, searchNames]);

  // ========== 分页 ==========
  const isHarvest = activeStage === 'harvest';
  const totalRows = isHarvest ? filteredHarvest.length : filteredCommon.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedHarvest = useMemo<HarvestSummaryRow[]>(() => {
    const start = (safePage - 1) * pageSize;
    return filteredHarvest.slice(start, start + pageSize);
  }, [filteredHarvest, safePage, pageSize]);
  const pagedCommon = useMemo<CommonSummaryRow[]>(() => {
    const start = (safePage - 1) * pageSize;
    return filteredCommon.slice(start, start + pageSize);
  }, [filteredCommon, safePage, pageSize]);

  // ========== 导出 ==========
  const handleExport = useCallback(async () => {
    try {
      if (activeStage === 'harvest') {
        await exportHarvestMonthly(filteredHarvest, year, month, leaderRows, harvestPositionDaily, harvestExportPositions, dutyInfo, harvestPositionInfos, harvestTotalColumns, wageAttendLookup);
      } else {
        await exportStageCrossMonthly(activeStage, filteredCommon, year, month, employeeStatusMap, stageDisplayName(activeStage), leaderRows, dutyInfo, wageAttendLookup);
      }
    } catch (err) {
      console.error('导出失败', err);
      toast.error('导出失败，请重试');
    }
  }, [activeStage, filteredHarvest, filteredCommon, year, month, employeeStatusMap, stageDisplayName, leaderRows, harvestPositionDaily, harvestExportPositions, dutyInfo, harvestPositionInfos, harvestTotalColumns, wageAttendLookup]);

  // ========== 一键导出核算明细表（2026-09-21）：6 个阶段各一个子表，文件名「{月}月核算明细表.xlsx」 ==========
  // 与姓名搜索无关：始终导出所选月份全量核算数据；某阶段无数据时该子表仅含标题与表头
  const handleExportAll = useCallback(async () => {
    try {
      const sheets: StyledSheetPayload[] = [];
      const timedSettings = loadTimedSettings();
      for (const cfg of stageConfigs) {
        const stageLeaderRows = leaderRowsForStage(cfg.key);
        const isHarvest = cfg.key === 'harvest';
        // 2026-11-24：与页面一致 —— 已是班组长的人若明细只剩零产量残留行，不再重复导出
        const stageRows = isHarvest
          ? dropLeaderGhostRows(
              computeHarvestSummary(records, prices, year, month, harvestGroups),
              stageLeaderRows,
              r => Array.from(r.dailyYield.values()).reduce((s, v) => s + v, 0),
            )
          : dropLeaderGhostRows(
              computeStageSummary(records, prices, cfg.key, year, month, calcMode),
              stageLeaderRows,
              r => Array.from(r.dailyQuantity.values()).reduce((s, v) => s + v, 0),
            );
        // 2026-11-22：导出与页面显示一致（计时金额 / 系数金额 /「计时」/「/」/ 空值）
        const names = new Set<string>();
        for (const r of stageRows) names.add(r.name);
        for (const l of stageLeaderRows) names.add(l.name);
        const info = buildDutyInfoMap({
          stageKey: cfg.key,
          year,
          month,
          names,
          dutyMonth,
          employees,
          attendanceRecords,
          records,
          prices,
          harvestGroups,
          groupLeaderCoefficient: Number(teamLeader.groupLeader.coefficient) || 0,
          timedSettings,
          temporaryLeader,
        });
        if (isHarvest) {
          sheets.push(buildHarvestSheet(
            stageRows as HarvestSummaryRow[],
            year, month, stageLeaderRows,
            computeHarvestPositionDaily(records, harvestGroups, prices, year, month),
            harvestExportPositions,
            info,
            harvestPositionInfos,
            harvestTotalColumns,
            wageAttendLookup,
          ));
        } else {
          sheets.push(buildStageSheet(
            cfg.key,
            stageRows as CommonSummaryRow[],
            year, month, employeeStatusMap, stageDisplayName(cfg.key), stageLeaderRows, info,
            wageAttendLookup,
          ));
        }
      }
      await downloadStyledExcelMultiSheet({ fileName: `${month}月核算明细表.xlsx`, sheets });
      toast.success(`${month}月核算明细表已导出（${sheets.length} 个阶段子表）`);
    } catch (err) {
      console.error('一键导出核算明细表失败', err);
      toast.error('导出失败，请重试');
    }
  }, [records, prices, year, month, employeeStatusMap, stageDisplayName, calcMode, leaderRowsForStage, harvestGroups, harvestExportPositions, harvestPositionInfos, harvestTotalColumns, wageAttendLookup, stageConfigs, dutyMonth, employees, attendanceRecords, teamLeader.groupLeader.coefficient, temporaryLeader]);

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* 工具栏 */}
      <div className="shrink-0 flex flex-wrap items-center gap-2 px-3 py-2 border-b border-border bg-card">
        <MonthPicker
          year={year}
          month={month}
          onMonthChange={({ year: y, month: m }) => { setYear(y); setMonth(m); setPage(1); }}
        />
        {/* 姓名搜索 */}
        <div className="relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground pointer-events-none" />
          <input
            type="text"
            value={nameSearch}
            onChange={(e) => { setNameSearch(e.target.value); setPage(1); }}
            placeholder="姓名搜索（多人用空格/逗号分隔）"
            className="h-8 w-56 pl-7 pr-7 rounded-md border border-border bg-background text-xs placeholder:text-muted-foreground/70 focus:outline-none focus:ring-1 focus:ring-primary"
          />
          {nameSearch && (
            <button
              onClick={() => { setNameSearch(''); setPage(1); }}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              title="清除"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
        <div className="flex-1" />
        {/* 一键导出核算明细表：6 个阶段各一个子表（不受姓名搜索影响） */}
        <Button size="sm" variant="outline" className="h-8 text-xs" onClick={handleExportAll}>
          <FileSpreadsheet className="size-3.5 mr-1" /> 一键导出核算明细表
        </Button>
        <Button size="sm" variant="outline" className="h-8 text-xs" onClick={handleExport} disabled={totalRows === 0 && leaderRows.length === 0}>
          <Download className="size-3.5 mr-1" /> 导出当前表
        </Button>
      </div>

      {/* 阶段 Tab 栏 */}
      <div className="shrink-0 border-b border-border bg-muted/30 px-3">
        <div className="flex flex-wrap items-center gap-1 py-1.5">
          {stageConfigs.map(cfg => {
            const active = activeStage === cfg.key;
            return (
              <button
                key={cfg.key}
                onClick={() => { setActiveStage(cfg.key); setPage(1); }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                {stageDisplayName(cfg.key).replace('计件', '')}
              </button>
            );
          })}
        </div>
      </div>

      {/* 表格 */}
      <div className="flex-1 overflow-auto">
        {totalRows === 0 && leaderRows.length === 0 ? (
          <div className="flex items-center justify-center h-full text-muted-foreground text-sm py-12">
            {searchNames.length > 0
              ? `${year}年${month}月「${stageDisplayName(activeStage)}」未找到姓名包含「${searchNames.join('、')}」的记录`
              : `${year}年${month}月「${stageDisplayName(activeStage)}」暂无数据`}
          </div>
        ) : isHarvest ? (
          <HarvestTable
            rows={pagedHarvest}
            allRows={filteredHarvest}
            daysInMonth={daysInMonth}
            employeeStatusMap={employeeStatusMap}
            onPreviewName={setPreviewName}
            leaderRows={leaderRows}
            positionDaily={harvestPositionDaily}
            positionInfos={harvestPositionInfos}
            dutyInfo={dutyInfo}
            onDutyName={openDutyDialog}
            pieceAttendDays={wageAttendLookup.pieceAttendDays}
            nonPieceHours={wageAttendLookup.nonPieceHours}
            totalColumns={harvestTotalColumns}
          />
        ) : (
          <StageCrossTable
            rows={pagedCommon}
            allRows={filteredCommon}
            daysInMonth={daysInMonth}
            employeeStatusMap={employeeStatusMap}
            onPreviewName={setPreviewName}
            leaderRows={leaderRows}
            dutyInfo={dutyInfo}
            onDutyName={openDutyDialog}
            pieceAttendDays={wageAttendLookup.pieceAttendDays}
            nonPieceHours={wageAttendLookup.nonPieceHours}
          />
        )}
      </div>

      {/* 分页 */}
      {totalRows > 0 && (
        <div className="shrink-0 flex items-center justify-between px-3 py-2 border-t border-border bg-card text-xs">
          <div className="flex items-center gap-2 text-muted-foreground">
            <span>共 {totalRows} 条</span>
            <span>|</span>
            <span>每页</span>
            <select
              className="h-6 rounded border border-border bg-background px-1 text-xs"
              value={pageSize}
              onChange={e => { setPageSize(Number(e.target.value)); setPage(1); }}
            >
              {PAGE_SIZES.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
            <span>条</span>
          </div>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" className="h-6 w-6" disabled={safePage === 1} onClick={() => setPage(1)}>
              <ChevronFirst className="size-3" />
            </Button>
            <Button variant="outline" size="icon" className="h-6 w-6" disabled={safePage === 1} onClick={() => setPage(p => Math.max(1, p - 1))}>
              <ChevronLeft className="size-3" />
            </Button>
            <span className="px-2 tabular-nums">{safePage} / {totalPages}</span>
            <Button variant="outline" size="icon" className="h-6 w-6" disabled={safePage === totalPages} onClick={() => setPage(p => Math.min(totalPages, p + 1))}>
              <ChevronRight className="size-3" />
            </Button>
            <Button variant="outline" size="icon" className="h-6 w-6" disabled={safePage === totalPages} onClick={() => setPage(totalPages)}>
              <ChevronLast className="size-3" />
            </Button>
          </div>
        </div>
      )}

      {/* 薪资核算设定弹窗（2026-11-22）：点击姓名触发，可强制指定计时出勤日期 / 班组长日期 */}
      <DutyRangeDialog
        open={dutyName !== null}
        onOpenChange={(v) => { if (!v) setDutyName(null); }}
        name={dutyName || ''}
        year={year}
        month={month}
        daysInMonth={daysInMonth}
        range={dutyName ? getDutyRange(dutyStore, year, month, dutyName) : undefined}
        defaultLeader={dutyDefaultLeader}
        stageLabel={stageDisplayName(activeStage)}
        isLeader={!!dutyName && (teamLeader.monitor.leaders.includes(dutyName) || teamLeader.groupLeader.leaders.includes(dutyName))}
        onSave={handleDutySave}
      />

      {/* 个人信息预览弹窗（2026-09-22）：点击姓名列触发，数据源 = 人员信息 */}
      <Dialog open={previewName !== null} onOpenChange={(open) => { if (!open) setPreviewName(null); }}>
        <DialogContent className="w-[400px]">
          <DialogHeader>
            <DialogTitle>个人信息{previewName ? `（${previewName}）` : ''}</DialogTitle>
          </DialogHeader>
          {previewEmp ? (
            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs py-1">
              <div><span className="text-muted-foreground">姓名：</span>{previewEmp.name}</div>
              <div><span className="text-muted-foreground">性别：</span>{previewEmp.gender}</div>
              <div><span className="text-muted-foreground">年龄：</span>{previewEmp.age}</div>
              <div><span className="text-muted-foreground">联系电话：</span>{previewEmp.phone || '—'}</div>
              <div><span className="text-muted-foreground">主部门：</span>{previewEmp.department || '—'}</div>
              <div><span className="text-muted-foreground">职位/岗位：</span>{previewEmp.position || '—'}</div>
              <div><span className="text-muted-foreground">直属主管：</span>{previewEmp.supervisor || '—'}</div>
              <div><span className="text-muted-foreground">入职日期：</span>{previewEmp.hireDate || '—'}</div>
              <div>
                <span className="text-muted-foreground">是否在职：</span>
                {isEmployeeActive(previewEmp.resignationDate)
                  ? <span className="text-success">是（在职）</span>
                  : <span className="text-destructive">否（不在职）</span>}
              </div>
              <div>
                <span className="text-muted-foreground">离职日期：</span>
                {previewEmp.resignationDate || '—'}
              </div>
              <div className="col-span-2"><span className="text-muted-foreground">备注：</span>{previewEmp.remarks || '—'}</div>
            </div>
          ) : (
            <div className="text-xs text-muted-foreground py-2">
              人员信息中未匹配到「{previewName}」，无法展示个人信息。
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ============ 阶段交叉表（第一~三阶段/烘干包装/鲜菇包装，与鲜菇采收展示效果一致） ============
function StageCrossTable({
  rows,
  allRows,
  daysInMonth,
  employeeStatusMap,
  onPreviewName,
  leaderRows = [],
  dutyInfo,
  onDutyName,
  pieceAttendDays,
  nonPieceHours,
}: {

  rows: CommonSummaryRow[];
  /** 全量行（用于合计行计算） */
  allRows: CommonSummaryRow[];
  daysInMonth: number;
  /** 姓名 → 是否在职（未离职→是、已离职→否）；匹配不到显示「—」 */
  employeeStatusMap: Map<string, boolean>;
  /** 点击姓名右侧小图标 → 预览个人信息（2026-09-22） */
  onPreviewName: (name: string) => void;
  /** 表尾追加的班/组长行（2026-10-14） */
  leaderRows?: LeaderSummaryRow[];
  /** 各岗位日产量汇总（2026-10-19） */
  positionDaily?: HarvestPositionDailyRow[];
  /** 薪资强制设定 + 出勤/部门归口（2026-11-22，逐日格显示口径） */
  dutyInfo?: Map<string, IDutyInfo>;
  /** 点击姓名 → 打开薪资核算设定弹窗（2026-11-22） */
  onDutyName?: (name: string) => void;
  /** 2026-12-20：姓名 → 当月计件出勤（天）（总工资页同口径） */
  pieceAttendDays?: Map<string, number>;
  /** 2026-12-20：姓名 → 当月非计件计时录入合计（小时） */
  nonPieceHours?: Map<string, number>;
}) {
  /**
   * 冻结列（2026-12-20 列结构调整）：序号 / 姓名 / 岗位 / 当月计件出勤（天）/ 当月非计件计时（小时）/ 个人当月总产量
   * 横向滚动看每日列时固定不动；偏移量按表头实测宽度累加，避免列宽被文字撑开导致错位。
   */
  const FROZEN_FALLBACK = [FROZEN_LEFT.index, FROZEN_LEFT.name, FROZEN_LEFT.position, FROZEN_LEFT.attend, FROZEN_LEFT.timed, FROZEN_LEFT.qty];
  const { lefts: frozenLefts, setRef: setFrozenRef } = useFrozenLefts(FROZEN_FALLBACK.length);
  const fz = (i: number) => frozenLefts[i] ?? FROZEN_FALLBACK[i] ?? 0;

  // 共班折算（2026-09-26 线上热修回灌）：单位为「架」的行，当日产量 ÷ 当日报产人数，
  // 防止共班多人重复报数虚高个人总产量与全员合计；其他单位保持原值。
  const dayReporterCount = useMemo(() => {
    const arr = new Array(daysInMonth).fill(0);
    for (const r of allRows) {
      for (const day of r.dailyQuantity.keys()) {
        if (day >= 1 && day <= daysInMonth) arr[day - 1] += 1;
      }
    }
    return arr;
  }, [allRows, daysInMonth]);
  const adjustedQty = useCallback((r: CommonSummaryRow) =>
    Array.from(r.dailyQuantity.entries()).reduce(
      (s, [d, v]) =>
        s + (r.unit === '架' && d >= 1 && d <= daysInMonth && dayReporterCount[d - 1] > 0
          ? v / dayReporterCount[d - 1]
          : v),
      0,
    ), [dayReporterCount, daysInMonth]);
  // 个人当月总产量（共班折算后）
  const personalTotals = rows.map(adjustedQty);
  // 班/组长工资合计（2026-10-14：计入表尾合计行的「合计工资」列）
  // 2026-11-24：与表尾行同口径 —— 有强制设定（计时日/班组长日）时取每日金额之和
  const leaderWageTotal = leaderRows.reduce(
    (s, r) => s + leaderMonthTotalWithExclusions({
      info: dutyInfo?.get(r.name),
      daysInMonth,
      fallbackTotal: r.totalWage,
      leaderDaily: r.dailyWage,
      excludeDays: r.conflictDays,
    }),
    0,
  );
  // 全员合计（共班折算后）
  const grandTotal = allRows.reduce((s, r) => s + adjustedQty(r), 0);
  // 每日合计（基于全量）
  const dailyGrandTotals = useMemo(() => {
    const arr = new Array(daysInMonth).fill(0);
    for (const r of allRows) {
      for (const [day, v] of r.dailyQuantity) {
        if (day >= 1 && day <= daysInMonth) arr[day - 1] += v;
      }
    }
    return arr;
  }, [allRows, daysInMonth]);
  const grandWage = allRows.reduce((s, r) => s + r.totalWage, 0);
  /** 2026-12-20：新增两列的全员合计 */
  const attendTotal = allRows.reduce((s, r) => s + (Number(pieceAttendDays?.get(r.name)) || 0), 0);
  const timedHoursTotal = allRows.reduce((s, r) => s + (Number(nonPieceHours?.get(r.name)) || 0), 0);
  /**
   * 2026-11-24 用户定案：**页面恢复上一版单列展示**（每日只显示一列），
   * 「产量 + 金额」并列的两列只出现在导出文件里（见 buildStageSheet）。
   */
  return (
    <table className="w-full h-full text-2xs whitespace-nowrap">
      <TableHeader className="sticky top-0 bg-card z-10">
        <TableRow className="border-b border-border">
          <TableHead ref={setFrozenRef(0)} className="w-10 text-center" style={frozenStyle(fz(0), true)}>序号</TableHead>
          <TableHead ref={setFrozenRef(1)} className="w-20" style={frozenStyle(fz(1), true)}>姓名</TableHead>
          <TableHead ref={setFrozenRef(2)} className="w-20" style={frozenStyle(fz(2), true)}>岗位</TableHead>
          <TableHead ref={setFrozenRef(3)} className="w-28 text-center" style={frozenStyle(fz(3), true)} title="与总工资核算页「计件出勤（天）」同口径">当月计件出勤（天）</TableHead>
          <TableHead ref={setFrozenRef(4)} className="w-32 text-center" style={frozenStyle(fz(4), true)} title="非计件计时录入中该员工当月录入合计小时">当月非计件计时（小时）</TableHead>
          <TableHead ref={setFrozenRef(5)} className="w-24 text-center" style={frozenStyle(fz(5), true)}>个人当月总产量</TableHead>
          {Array.from({ length: daysInMonth }, (_, d) => (
            <TableHead key={d} className="w-16 text-center border-l border-border">{d + 1}号</TableHead>
          ))}
          <TableHead
            className="w-24 text-right border-l border-border"
            title="个人当月计件工资合计（含班/组长系数金额）；强制设为「计时出勤」的日子按包月计时金额计入"
          >
            计件工资(元)
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r, i) => {
          return (
          <TableRow key={`${r.name}-${r.position}-${i}`} className="border-b border-border/50 hover:bg-muted/30">
            <TableCell className="text-center text-muted-foreground" style={frozenStyle(fz(0))}>{i + 1}</TableCell>
            <TableCell style={frozenStyle(fz(1))}>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onDutyName?.(r.name)}
                  className={`hover:underline cursor-pointer text-left ${employeeStatusMap.get(r.name) === false ? 'text-destructive font-medium' : ''}`}
                  title="点击设定薪资核算逻辑（计时出勤日期 / 班组长日期）并重算"
                >
                  {r.name}
                </button>
                <button
                  type="button"
                  onClick={() => onPreviewName(r.name)}
                  className="text-muted-foreground/60 hover:text-primary"
                  title="查看人员信息"
                >
                  <Info className="size-3" />
                </button>
              </div>
            </TableCell>
            <TableCell style={frozenStyle(fz(2))}>{r.position}</TableCell>
            <TableCell className="text-center tabular-nums" style={frozenStyle(fz(3))}>
              {fmtLookupNum(pieceAttendDays?.get(r.name))}
            </TableCell>
            <TableCell className="text-center tabular-nums" style={frozenStyle(fz(4))}>
              {fmtLookupNum(nonPieceHours?.get(r.name))}
            </TableCell>
            <TableCell
              className="text-center tabular-nums font-semibold text-success"
              style={frozenStyle(fz(5))}
            >
              {(dutyInfo?.get(r.name)?.deptMatched ?? true) ? personalTotals[i].toFixed(2) : ''}
              {/* 单位跟随岗位单价配置动态显示（2026-09-26 热修回灌：不再写死「袋」） */}
              <span className="ml-0.5 text-2xs font-normal text-muted-foreground">{r.unit || ''}</span>
            </TableCell>
            {Array.from({ length: daysInMonth }, (_, d) => {
              const day = d + 1;
              const cell = resolveDutyCell({
                info: dutyInfo?.get(r.name),
                day,
                isLeaderRow: false,
                qty: r.dailyQuantity.get(day),
              });
              return (
                <TableCell key={d} className="text-center tabular-nums border-l border-border/60">
                  <DutyCellView cell={cell} />
                </TableCell>
              );
            })}
            <TableCell className="text-right font-semibold text-primary tabular-nums">
              {(dutyInfo?.get(r.name)?.deptMatched ?? true) ? r.totalWage.toFixed(2) : ''}
            </TableCell>
          </TableRow>
          );
        })}
        {/* 班/组长行（表尾追加，2026-10-14） */}
        {leaderRows.map((lr, i) => (
          <TableRow key={`leader-${lr.role}-${lr.name}-${i}`} className="border-b border-border/50 bg-info/5 hover:bg-info/10">
            <LeaderRowCells
              leader={lr}
              index={rows.length + i + 1}
              daysInMonth={daysInMonth}
              onPreviewName={onPreviewName}
              dutyInfo={dutyInfo}
              onDutyName={onDutyName}
              fixedDash={1}
              frozenLefts={frozenLefts}
            />
          </TableRow>
        ))}
        {/* 合计行 */}
        <TableRow className="bg-warning/10 border-t-2 border-warning/25 font-semibold">
          <TableCell
            colSpan={3}
            className="text-right pr-3 text-warning"
            style={{ position: 'sticky', left: 0, zIndex: 5, backgroundColor: '#fffbeb' }}
          >
            合计（{allRows.length}人）
          </TableCell>
          <TableCell className="text-right tabular-nums text-warning">{fmtLookupNum(attendTotal)}</TableCell>
          <TableCell className="text-right tabular-nums text-warning">{fmtLookupNum(timedHoursTotal)}</TableCell>
          <TableCell className="text-right tabular-nums text-success">{Number(grandTotal.toFixed(2))}</TableCell>
          {dailyGrandTotals.map((v, d) => (
            <TableCell key={d} className="text-center tabular-nums text-warning border-l border-warning/25">
              {v > 0 ? Number(v.toFixed(2)).toString() : ''}
            </TableCell>
          ))}
          <TableCell
            className="text-right tabular-nums text-primary"
            title={leaderRows.length > 0 ? `含班/组长工资 ${leaderWageTotal.toFixed(2)} 元` : undefined}
          >
            {Number((grandWage + leaderWageTotal).toFixed(2)).toString()}
          </TableCell>
        </TableRow>
      </TableBody>
    </table>
  );
}

// ============ 鲜菇采收交叉表 ============
function HarvestTable({
  rows,
  allRows,
  daysInMonth,
  employeeStatusMap,
  onPreviewName,
  leaderRows = [],
  positionDaily = [],
  positionInfos,
  dutyInfo,
  onDutyName,
  pieceAttendDays,
  nonPieceHours,
  totalColumns,
}: {
  rows: HarvestSummaryRow[];
  /** 全量行（用于合计行：所有鲜菇采收工的总产量） */
  allRows: HarvestSummaryRow[];
  daysInMonth: number;
  /** 姓名 → 是否在职（未离职→是、已离职→否）；匹配不到显示「—」 */
  employeeStatusMap: Map<string, boolean>;
  /** 点击姓名右侧小图标 → 预览个人信息（2026-09-22） */
  onPreviewName: (name: string) => void;
  /** 表尾追加的班/组长行（2026-10-14） */
  leaderRows?: LeaderSummaryRow[];
  /** 各岗位日产量汇总（2026-10-19） */
  positionDaily?: HarvestPositionDailyRow[];
  /**
   * 采收岗位列（2026-11-24）：单价列与每日「岗位 × 产量/金额」子列的顺序与元信息。
   * 顺序来自组别「已设置显示的岗位」∪ 岗位单价设置，新增采收计件岗位后自动多一列。
   */
  positionInfos?: Array<{ name: string; price: number; unit: string }>;
  /** 薪资强制设定 + 出勤/部门归口（2026-11-22） */
  dutyInfo?: Map<string, IDutyInfo>;
  /** 点击姓名 → 打开薪资核算设定弹窗（2026-11-22） */
  onDutyName?: (name: string) => void;
  /** 2026-12-20：姓名 → 当月计件出勤（天）（总工资页同口径） */
  pieceAttendDays?: Map<string, number>;
  /** 2026-12-20：姓名 → 当月非计件计时录入合计（小时） */
  nonPieceHours?: Map<string, number>;
  /** 2026-12-20：固定四个岗位总产量列（含单位）；缺省按岗位单价元信息兜底 */
  totalColumns?: Array<{ name: string; unit: string }>;
}) {
  /**
   * 岗位列（2026-11-24）：优先用父级传入的单价元信息；
   * 缺省时按数据里出现过的岗位兜底（鲜菇采收恒在首位）。
   */
  const positions = useMemo<Array<{ name: string; price: number; unit: string }>>(() => {
    if (positionInfos && positionInfos.length > 0) return positionInfos;
    const set = new Set<string>([HARVEST_MAIN_POSITION]);
    for (const r of rows) {
      for (const rec of r.positionQty?.values() ?? []) {
        for (const k of Object.keys(rec)) set.add(k);
      }
    }
    return Array.from(set).map(name => {
      const meta = positionDaily.find(p => p.position === name);
      return { name, price: meta?.price ?? 0, unit: meta?.unit || 'kg' };
    });
  }, [positionInfos, rows, positionDaily]);
  const posCount = Math.max(1, positions.length);

  // 2026-12-20：固定四个岗位总产量列（本月鲜菇采收 / 鲜菇包装 / 切根包装 / 切根袋装包装）
  const totalCols = useMemo(
    () => (totalColumns && totalColumns.length > 0
      ? totalColumns
      : resolveHarvestTotalColumns(undefined, positionInfos, positionDaily)),
    [totalColumns, positionInfos, positionDaily],
  );
  /** 个人当月各岗位总产量：按日累加岗位明细；无明细的日子回退到「鲜菇采收」列 */
  const posTotalsOfRow = useCallback((r: HarvestSummaryRow): Record<string, number> => {
    const out: Record<string, number> = {};
    for (let d = 1; d <= daysInMonth; d++) {
      const dayQty = r.positionQty?.get(d);
      if (dayQty) {
        for (const col of totalCols) out[col.name] = (out[col.name] || 0) + Number(dayQty[col.name] || 0);
      } else {
        const fb = Number(r.dailyYield.get(d) || 0);
        if (fb) out[HARVEST_MAIN_POSITION] = (out[HARVEST_MAIN_POSITION] || 0) + fb;
      }
    }
    return out;
  }, [daysInMonth, totalCols]);
  const rowPosTotals = useMemo(() => rows.map(posTotalsOfRow), [rows, posTotalsOfRow]);
  const allPosTotals = useMemo(() => allRows.map(posTotalsOfRow), [allRows, posTotalsOfRow]);

  /**
   * 冻结列（2026-12-20 列结构调整）：
   * 序号 / 姓名 / 岗位 / 当月计件出勤（天）/ 当月非计件计时（小时）/ 四个岗位总产量（共 9 列）
   * 偏移量按表头实测宽度累加。
   */
  const frozenCount = 3 + 2 + totalCols.length;
  const { lefts: frozenLefts, setRef: setFrozenRef } = useFrozenLefts(frozenCount);
  const fz = (i: number) => frozenLefts[i] ?? HARVEST_FROZEN_FALLBACK[i] ?? (FROZEN_LEFT.qty + i * FROZEN_HARVEST_COL_W);

  // 班/组长工资合计（2026-10-14：计入表尾合计行的「合计工资」列）
  // 2026-11-24：与表尾行同口径 —— 有强制设定（计时日/班组长日）时取每日金额之和
  const leaderWageTotal = leaderRows.reduce(
    (s, r) => s + leaderMonthTotalWithExclusions({
      info: dutyInfo?.get(r.name),
      daysInMonth,
      fallbackTotal: r.totalWage,
      leaderDaily: r.dailyWage,
      excludeDays: r.conflictDays,
    }),
    0,
  );
  // 每日各岗位产量 / 金额合计（2026-11-24，基于全量；按岗位列拆分）
  const dailyPosQty = useMemo(() => {
    const out = positions.map(() => new Array(daysInMonth).fill(0));
    for (const r of allRows) {
      for (const [day, rec] of r.positionQty ?? new Map<number, Record<string, number>>()) {
        if (day < 1 || day > daysInMonth) continue;
        positions.forEach((p, pi) => { out[pi][day - 1] += Number(rec[p.name] || 0); });
      }
    }
    return out;
  }, [allRows, positions, daysInMonth]);
  /**
   * 2026-11-24：页面已恢复「每日只显示产量」，**不在这里算每日金额合计**；
   * 金额列与合计只出现在导出文件（buildHarvestSheet 内部按 positionWage 汇总）。
   */
  const grandWage = allRows.reduce((s, r) => s + r.totalWage, 0);
  /** 2026-12-20：新增两列 + 四个岗位总产量列的全员合计 */
  const attendTotal = allRows.reduce((s, r) => s + (Number(pieceAttendDays?.get(r.name)) || 0), 0);
  const timedHoursTotal = allRows.reduce((s, r) => s + (Number(nonPieceHours?.get(r.name)) || 0), 0);
  const posColGrand = totalCols.map(col => allPosTotals.reduce((s, t) => s + (Number(t[col.name]) || 0), 0));
  return (
    <>
    <table className="w-full h-full text-2xs whitespace-nowrap">
      <TableHeader className="sticky top-0 bg-card z-10">
        <TableRow className="border-b border-border">
          <TableHead ref={setFrozenRef(0)} rowSpan={2} className="w-10 text-center align-middle" style={frozenStyle(fz(0), true)}>序号</TableHead>
          <TableHead ref={setFrozenRef(1)} rowSpan={2} className="w-20 align-middle" style={frozenStyle(fz(1), true)}>姓名</TableHead>
          <TableHead ref={setFrozenRef(2)} rowSpan={2} className="w-20 align-middle" style={frozenStyle(fz(2), true)}>岗位</TableHead>
          <TableHead
            ref={setFrozenRef(3)}
            rowSpan={2}
            className="w-28 text-center align-middle"
            style={frozenStyle(fz(3), true)}
            title="与总工资核算页「计件出勤（天）」同口径"
          >
            当月计件出勤（天）
          </TableHead>
          <TableHead
            ref={setFrozenRef(4)}
            rowSpan={2}
            className="w-32 text-center align-middle"
            style={frozenStyle(fz(4), true)}
            title="非计件计时录入中该员工当月录入合计小时"
          >
            当月非计件计时（小时）
          </TableHead>
          {/* 2026-12-20：固定四个岗位总产量列（未启用岗位也保留列头） */}
          {totalCols.map((col, ci) => (
            <TableHead
              key={`total-${col.name}`}
              rowSpan={2}
              ref={setFrozenRef(5 + ci)}
              className="w-24 text-center align-middle border-l border-border leading-tight"
              style={{ ...frozenStyle(fz(5 + ci), true), whiteSpace: 'normal' }}
              title={`个人当月「${col.name}」总产量`}
            >
              <div>本月{col.name}</div>
              <div className="text-2xs font-normal text-muted-foreground">({col.unit})</div>
            </TableHead>
          ))}
          {Array.from({ length: daysInMonth }, (_, d) => (
            <TableHead key={d} colSpan={posCount} className="text-center border-l border-border">{d + 1}号</TableHead>
          ))}
          <TableHead
            className="w-24 text-right border-l border-border"
            title="个人当月计件工资合计（含班/组长系数金额）；强制设为「计时出勤」的日子按包月计时金额计入"
          >
            计件工资(元)
          </TableHead>
        </TableRow>
        <TableRow className="border-b border-border">
          {Array.from({ length: daysInMonth }, (_, d) => (
            <Fragment key={d}>
              {/* 2026-11-24：页面每日期只显示各岗位产量（金额列仅在导出文件里） */}
              {positions.map((p, pi) => (
                <TableHead
                  key={`qh-${pi}`}
                  className={pi === 0 ? 'w-20 text-center border-l border-border' : 'w-20 text-center'}
                >
                  {p.name}
                </TableHead>
              ))}
            </Fragment>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r, i) => {
          return (
          <TableRow key={`${r.name}-${r.position}-${i}`} className="border-b border-border/50 hover:bg-muted/30">
            <TableCell className="text-center text-muted-foreground" style={frozenStyle(fz(0))}>{i + 1}</TableCell>
            <TableCell style={frozenStyle(fz(1))}>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onDutyName?.(r.name)}
                  className={`hover:underline cursor-pointer text-left ${employeeStatusMap.get(r.name) === false ? 'text-destructive font-medium' : ''}`}
                  title="点击设定薪资核算逻辑（计时出勤日期 / 班组长日期）并重算"
                >
                  {r.name}
                </button>
                <button
                  type="button"
                  onClick={() => onPreviewName(r.name)}
                  className="text-muted-foreground/60 hover:text-primary"
                  title="查看人员信息"
                >
                  <Info className="size-3" />
                </button>
              </div>
            </TableCell>
            <TableCell style={frozenStyle(fz(2))}>{r.position}</TableCell>
            <TableCell className="text-center tabular-nums" style={frozenStyle(fz(3))}>
              {fmtLookupNum(pieceAttendDays?.get(r.name))}
            </TableCell>
            <TableCell className="text-center tabular-nums" style={frozenStyle(fz(4))}>
              {fmtLookupNum(nonPieceHours?.get(r.name))}
            </TableCell>
            {/* 2026-12-20：个人当月四个岗位总产量 */}
            {totalCols.map((col, ci) => {
              const v = Number(rowPosTotals[i]?.[col.name] || 0);
              return (
                <TableCell
                  key={`pt-${col.name}`}
                  className="text-center tabular-nums font-semibold text-success border-l border-border/60"
                  style={frozenStyle(fz(5 + ci))}
                >
                  {(dutyInfo?.get(r.name)?.deptMatched ?? true) ? Number(v.toFixed(2)).toString() : ''}
                </TableCell>
              );
            })}
            {Array.from({ length: daysInMonth }, (_, d) => {
              const day = d + 1;
              const fallback = r.dailyYield.get(day);
              const dayQty = r.positionQty?.get(day);
              const pair = resolveDutyPair({
                info: dutyInfo?.get(r.name),
                day,
                isLeaderRow: false,
                qty: fallback,
              });
              /**
               * 2026-11-24：页面只显示 N 个岗位产量（金额列仅在导出文件里）；
               * 「计时日 / 班组长日 / 未出勤 / 非本部门」是整人整日口径 → 只写在第一个岗位列。
               */
              const override = pair.qty.kind !== 'qty';
              return (
                <Fragment key={d}>
                  {positions.map((p, pi) => {
                    const cls = pi === 0
                      ? 'text-center tabular-nums border-l border-border/60'
                      : 'text-center tabular-nums';
                    if (override) {
                      return (
                        <TableCell key={`q-${pi}`} className={cls}>
                          {pi === 0 ? <DutyCellView cell={pair.qty} /> : null}
                        </TableCell>
                      );
                    }
                    // 无岗位明细（历史记录 / 未配组别）时，首列与鲜菇采收列回退个人当日产量
                    const v = dayQty?.[p.name]
                      ?? (pi === 0 || p.name === HARVEST_MAIN_POSITION ? fallback : undefined);
                    return (
                      <TableCell key={`q-${pi}`} className={cls}>
                        {v !== undefined && v !== null && v !== 0 ? Number(Number(v).toFixed(2)).toString() : ''}
                      </TableCell>
                    );
                  })}
                </Fragment>
              );
            })}
            <TableCell className="text-right font-semibold text-primary tabular-nums">
              {(dutyInfo?.get(r.name)?.deptMatched ?? true) ? r.totalWage.toFixed(2) : ''}
            </TableCell>
          </TableRow>
          );
        })}
        {/**
         * 2026-11-26 需求：班/组长行上方新增「日期」单元格行。
         * 班组长行在表尾，核对每日系数金额时离顶部「1号…月末」表头很远，
         * 故在其正上方重复一行日期表头（左侧固定列写「日期」，每个日期写「N号」）。
         * 仅在存在班组长行时插入；列数与表头严格一致（固定 5+N 列 + 每日 N 列 + 末列）。
         * 配套：LeaderRowCells 在 harvest 模式下每日单元格也跨 N 列，保证上下对齐。
         */}
        {leaderRows.length > 0 && (
          <TableRow className="border-y border-border bg-muted/50">
            {Array.from({ length: frozenCount }, (_, ci) => (
              <TableCell
                key={`ldf-${ci}`}
                className="text-center text-2xs font-medium text-muted-foreground"
                style={frozenStyle(fz(ci), false, 'hsl(var(--muted))')}
              >
                {ci === 0 ? '日期' : ''}
              </TableCell>
            ))}
            {Array.from({ length: daysInMonth }, (_, d) => (
              <TableCell
                key={`ld-${d}`}
                colSpan={posCount}
                className="text-center text-2xs font-medium text-muted-foreground border-l border-border"
              >
                {d + 1}号
              </TableCell>
            ))}
            <TableCell className="text-2xs" />
          </TableRow>
        )}
        {/* 班/组长行（表尾追加，2026-10-14） */}
        {leaderRows.map((lr, i) => (
          <TableRow key={`leader-${lr.role}-${lr.name}-${i}`} className="border-b border-border/50 bg-info/5 hover:bg-info/10">
            <LeaderRowCells
              leader={lr}
              index={rows.length + i + 1}
              daysInMonth={daysInMonth}
              onPreviewName={onPreviewName}
              dutyInfo={dutyInfo}
              onDutyName={onDutyName}
              fixedDash={totalCols.length}
              harvest
              harvestDayColSpan={posCount}
              frozenLefts={frozenLefts}
            />
          </TableRow>
        ))}
        {/* 合计行：所有鲜菇采收工的总产量 */}
        <TableRow className="bg-warning/10 border-t-2 border-warning/25 font-semibold">
          <TableCell
            colSpan={3}
            className="text-right pr-3 text-warning"
            style={{ position: 'sticky', left: 0, zIndex: 5, backgroundColor: '#fffbeb' }}
          >
            合计（{allRows.length}人）
          </TableCell>
          <TableCell className="text-right tabular-nums text-warning">{fmtLookupNum(attendTotal)}</TableCell>
          <TableCell className="text-right tabular-nums text-warning">{fmtLookupNum(timedHoursTotal)}</TableCell>
          {totalCols.map((col, ci) => (
            <TableCell
              key={`tt-${col.name}`}
              className="text-right tabular-nums text-success border-l border-warning/25"
            >
              {Number(posColGrand[ci].toFixed(2)).toString()}
            </TableCell>
          ))}
          {Array.from({ length: daysInMonth }, (_, d) => (
            <Fragment key={d}>
              {positions.map((p, pi) => (
                <TableCell
                  key={`tq-${pi}`}
                  className={pi === 0
                    ? 'text-center tabular-nums text-warning border-l border-warning/25'
                    : 'text-center tabular-nums text-warning'}
                >
                  {dailyPosQty[pi][d] > 0 ? Number(dailyPosQty[pi][d].toFixed(2)).toString() : ''}
                </TableCell>
              ))}
            </Fragment>
          ))}
          <TableCell
            className="text-right tabular-nums text-primary"
            title={leaderRows.length > 0 ? `含班/组长工资 ${leaderWageTotal.toFixed(2)} 元` : undefined}
          >
            {(grandWage + leaderWageTotal).toFixed(2)}
          </TableCell>
        </TableRow>
      </TableBody>
    </table>

    {positionDaily.length > 0 && (
      <div className="mt-4 border-t-2 border-success/25">
        <div className="px-2 py-1.5 text-xs font-semibold text-success bg-success/10 sticky left-0">
          岗位产量汇总（日，组级合计）
        </div>
        <table className="w-full text-2xs whitespace-nowrap">
          <TableHeader className="bg-card">
            <TableRow className="border-b border-border">
              <TableHead className="w-10 text-center">#</TableHead>
              <TableHead className="w-28">岗位</TableHead>
              <TableHead className="w-16 text-right">单价</TableHead>
              <TableHead className="w-24 text-right">当月合计</TableHead>
              {Array.from({ length: daysInMonth }, (_, d) => (
                <TableHead key={d} className="w-12 text-center">{d + 1}号</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {positionDaily.map((p, i) => {
              const digits = p.unit === '件' || p.unit === '袋' || p.unit === '箱' || p.unit === '架' ? 0 : 2;
              return (
                <TableRow key={p.position} className="border-b border-border/50">
                  <TableCell className="text-center text-muted-foreground">{i + 1}</TableCell>
                  <TableCell>
                    {p.position}
                    <span className="text-muted-foreground">（{p.unit}）</span>
                    {p.unit === '件' && (p.specKgPerPiece || 0) > 0 && (
                      <span className="text-2xs text-muted-foreground ml-1">规格 {p.specKgPerPiece}kg/件</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{p.price.toFixed(4)}</TableCell>
                  <TableCell className="text-right tabular-nums font-semibold text-success">
                    {p.total.toFixed(digits)}{p.unit}
                  </TableCell>
                  {p.byDay.map((v, d) => (
                    <TableCell key={d} className="text-center tabular-nums">
                      {v > 0 ? v.toFixed(digits) : ''}
                    </TableCell>
                  ))}
                </TableRow>
              );
            })}
          </TableBody>
        </table>
      </div>
    )}
    </>
  );
}

// ============ 导出函数 ============

/** 构建阶段交叉表 sheet 载荷（单阶段导出与一键导出核算明细表共用，2026-09-21 抽取）
 *  nameLabel：分区名称自定义传入的显示名（2026-09-29），缺省回退配置 label */
export function buildStageSheet(
  stageKey: StageKey,
  rows: CommonSummaryRow[],
  year: number,
  month: number,
  employeeStatusMap: Map<string, boolean>,
  nameLabel?: string,
  leaderRows: LeaderSummaryRow[] = [],
  /**
   * 逐人显示数据（2026-11-22）：传了即按页面口径导出
   *（计时日输出计时金额、"未出勤"输出「/」、出勤无产量输出「计时」、非本部门输出空）
   */
  dutyInfo?: Map<string, IDutyInfo>,
  /** 2026-12-20：新增列取数（当月计件出勤天 / 当月非计件计时小时） */
  lookup?: WageAttendLookupLike,
): StyledSheetPayload {
  const cfg = getAllStagePieceworkConfigs().find(c => c.key === stageKey);
  const label = `${nameLabel || cfg?.label || stageKey}月度计件预览总表`;
  const daysInMonth = getDaysInMonth(year, month);
  /**
   * 2026-12-20：固定列结构调整为
   * 序号 / 姓名 / 岗位 / 当月计件出勤（天）/ 当月非计件计时（小时）/ 个人当月总产量
   * （删除「是否在职」「单价」两列）。
   * 每个日期拆成「产量 / 金额」两列，固定列 6 个 + 每日 2 列 + 末列「计件工资(元)」。
   */
  const headerRow1: (string | number)[] = ['序号', '姓名', '岗位', '当月计件出勤（天）', '当月非计件计时（小时）', '个人当月总产量'];
  const headerRow2: (string | number)[] = ['', '', '', '', '', ''];
  void employeeStatusMap;
  for (let d = 1; d <= daysInMonth; d++) {
    headerRow1.push(`${d}号`, '');
    headerRow2.push('产量', '金额');
  }
  headerRow1.push('计件工资(元)');
  headerRow2.push('');

  // 2026-10-22：按要求删除子表标题行「XX月度计件预览总表」与「年月」行，表头置顶
  const data: (string | number | null)[][] = [headerRow1, headerRow2];
  const merges: StyledMerge[] = [];
  for (let c = 0; c < 6; c++) merges.push({ startRow: 0, startCol: c, endRow: 1, endCol: c });
  for (let d = 0; d < daysInMonth; d++) {
    const startCol = 6 + d * 2;
    merges.push({ startRow: 0, startCol, endRow: 0, endCol: startCol + 1 });
  }
  const stageLastCol = 6 + daysInMonth * 2;
  merges.push({ startRow: 0, startCol: stageLastCol, endRow: 1, endCol: stageLastCol });

  let grandTotalYield = 0;
  let grandTotalWage = 0;
  const dailyGrand = new Array(daysInMonth).fill(0);
  /** 每日金额合计（2026-11-24） */
  const dailyGrandWage = new Array(daysInMonth).fill(0);
  // 共班折算（2026-09-26 热修回灌）：单位为「架」的行，当日产量 ÷ 当日报产人数。
  // 折算仅作用于「个人当月总产量」与合计行总产量；每日明细单元格与每日合计保持原始值（与线上热修口径一致）。
  const dayReporterCount = new Array(daysInMonth).fill(0);
  for (const r of rows) {
    for (const day of r.dailyQuantity.keys()) {
      if (day >= 1 && day <= daysInMonth) dayReporterCount[day - 1] += 1;
    }
  }
  const adjustedQty = (r: CommonSummaryRow) =>
    Array.from(r.dailyQuantity.entries()).reduce(
      (s, [d, v]) =>
        s + (r.unit === '架' && d >= 1 && d <= daysInMonth && dayReporterCount[d - 1] > 0
          ? v / dayReporterCount[d - 1]
          : v),
      0,
    );

  rows.forEach((r, i) => {
    const personalTotal = adjustedQty(r);
    grandTotalYield += personalTotal;
    grandTotalWage += r.totalWage;
    const deptMatched = dutyInfo?.get(r.name)?.deptMatched ?? true;
    const row: (string | number | null)[] = [
      i + 1,
      r.name,
      r.position,
      lookupExportNum(lookup?.pieceAttendDays, r.name),
      lookupExportNum(lookup?.nonPieceHours, r.name),
      deptMatched ? Number(personalTotal.toFixed(2)) : '',
    ];
    for (let d = 1; d <= daysInMonth; d++) {
      const v = r.dailyQuantity.get(d);
      const w = r.dailyWage?.get(d);
      if (v !== undefined) dailyGrand[d - 1] += v;
      if (w !== undefined) dailyGrandWage[d - 1] += w;
      if (dutyInfo) {
        // 与页面同口径：产量列 + 金额列
        const pair = resolveDutyPair({
          info: dutyInfo.get(r.name), day: d, isLeaderRow: false, qty: v, wage: w,
        });
        row.push(dutyCellExportValue(pair.qty), dutyCellExportValue(pair.money));
      } else {
        row.push(v !== undefined ? Number(v.toFixed(2)) : '');
        row.push(w !== undefined && w > 0 ? Number(w.toFixed(2)) : '');
      }
    }
    row.push(deptMatched ? r.totalWage : '');
    data.push(row);
  });

  // 班/组长行（表尾追加，2026-10-14）：岗位列显示角色；单价/个人当月总产量列留空
  leaderRows.forEach((lr, i) => {
    // 2026-11-24：尾列与页面同口径 —— 有强制设定时 = 每日格子金额之和
    // 2026-12-09：冲突日（原部门计件优先）剔除出临时任职合计
    const lrTotal = leaderMonthTotalWithExclusions({
      info: dutyInfo?.get(lr.name),
      daysInMonth,
      fallbackTotal: lr.totalWage,
      leaderDaily: lr.dailyWage,
      excludeDays: lr.conflictDays,
    });
    grandTotalWage += lrTotal;
    const row: (string | number | null)[] = [
      rows.length + i + 1,
      lr.name,
      lr.role, '', '', '',
    ];
    for (let d = 1; d <= daysInMonth; d++) {
      const v = lr.dailyWage.get(d);
      if (dutyInfo) {
        const pair = resolveDutyPair({
          info: dutyInfo.get(lr.name), day: d, isLeaderRow: true, leaderWage: v,
        });
        row.push(dutyCellExportValue(pair.qty), dutyCellExportValue(pair.money));
      } else {
        // 班组长没有产量：产量列恒空，金额写在金额列
        row.push('');
        row.push(v !== undefined ? Number(v.toFixed(2)) : '');
      }
    }
    row.push(Number(lrTotal.toFixed(2)));
    data.push(row);
  });

  // 合计行（2026-12-20：新增两列同样出合计）
  const attendTotalExport = rows.reduce((s, r) => s + (Number(lookup?.pieceAttendDays?.get(r.name)) || 0), 0);
  const timedTotalExport = rows.reduce((s, r) => s + (Number(lookup?.nonPieceHours?.get(r.name)) || 0), 0);
  const totalRow: (string | number | null)[] = [
    '', '合计', `${rows.length}人`,
    lookup?.pieceAttendDays ? Number(attendTotalExport.toFixed(2)) : '',
    lookup?.nonPieceHours ? Number(timedTotalExport.toFixed(2)) : '',
    Number(grandTotalYield.toFixed(2)),
  ];
  for (let d = 0; d < daysInMonth; d++) {
    totalRow.push(dailyGrand[d] > 0 ? Number(dailyGrand[d].toFixed(2)) : '');
    totalRow.push(dailyGrandWage[d] > 0 ? Number(dailyGrandWage[d].toFixed(2)) : '');
  }
  totalRow.push(Number(grandTotalWage.toFixed(2)));
  data.push(totalRow);

  const cols = [
    { width: 6 }, { width: 12 }, { width: 14 }, { width: 22 }, { width: 24 }, { width: 18 },
  ];
  for (let d = 1; d <= daysInMonth; d++) cols.push({ width: 9 }, { width: 11 });
  cols.push({ width: 14 });

  return {
    sheetName: (nameLabel || cfg?.label || stageKey).replace('计件', '') || stageKey,
    data,
    columns: cols,
    merges,
    freeze: { xSplit: 6, ySplit: 2 },
    headerRowIndices: [0, 1],
    totalRowIndices: [data.length - 1],
  };
}

/** 构建鲜菇采收交叉表 sheet 载荷（单阶段导出与一键导出核算明细表共用，2026-09-21 抽取） */
export function buildHarvestSheet(
  rows: HarvestSummaryRow[],
  year: number,
  month: number,
  leaderRows: LeaderSummaryRow[] = [],
  /** 各岗位日产量汇总（2026-10-19，可选；追加在合计行下方） */
  positionRows: HarvestPositionDailyRow[] = [],
  /**
   * 每个日期下要展开的岗位列（2026-10-22 新增）
   *
   * 传入「组别里已设置显示的岗位」顺序；新增采收计件岗位后，每个日期会自动多一列。
   * 缺省时按数据中实际出现的岗位兜底。
   */
  positionNames?: string[],
  /** 逐人显示数据（2026-11-22）：传了即按页面口径导出（计时金额 / 系数金额 / 「计时」/「/」/ 空） */
  dutyInfo?: Map<string, IDutyInfo>,
  /** 岗位单价元信息（2026-11-24）：单价列与每日「岗位金额」列表头用；缺省按 positionRows 兜底 */
  positionInfos?: Array<{ name: string; price: number; unit: string }>,
  /** 2026-12-20：固定四个岗位总产量列（含单位）；缺省按岗位单价元信息兜底 */
  totalColumns?: Array<{ name: string; unit: string }>,
  /** 2026-12-20：新增列取数（当月计件出勤天 / 当月非计件计时小时） */
  lookup?: WageAttendLookupLike,
): StyledSheetPayload {
  const daysInMonth = getDaysInMonth(year, month);

  // 岗位列顺序：调用方给定 > 数据中出现的岗位（鲜菇采收恒在首位）
  const positions: string[] = (() => {
    if (positionNames && positionNames.length > 0) return positionNames;
    const set = new Set<string>([HARVEST_MAIN_POSITION]);
    for (const r of rows) {
      for (const rec of r.positionQty?.values() ?? []) {
        for (const k of Object.keys(rec)) set.add(k);
      }
    }
    return Array.from(set);
  })();
  const posCount = Math.max(1, positions.length);
  /** 2026-12-20：固定四个岗位总产量列（本月鲜菇采收 / 鲜菇包装 / 切根包装 / 切根袋装包装） */
  const totalCols = totalColumns && totalColumns.length > 0
    ? totalColumns
    : resolveHarvestTotalColumns(undefined, positionInfos, positionRows);
  /** 每日期列数（2026-11-24：N 个岗位产量 + N 个岗位金额 = 2N） */
  const perDayCols = daysInMonth * posCount * 2;
  /** 固定区列数（2026-12-20）：序号 / 姓名 / 岗位 / 计件出勤 / 非计件计时 / 四个岗位总产量 */
  const fixedCols = 3 + 2 + totalCols.length;
  /** 岗位单价元信息：优先用调用方传入，其次用岗位日汇总，最后兜底 0 元 / kg */
  const priceMetaOf = (pos: string) => {
    const hit = positionInfos?.find(p => p.name === pos);
    if (hit) return hit;
    const r2 = positionRows.find(p => p.position === pos);
    return { name: pos, price: r2?.price ?? 0, unit: r2?.unit || 'kg' };
  };
  void priceMetaOf;

  // 两行表头：第 1 行固定列 + 四个岗位总产量 + 日期（跨 2N 列合并）；第 2 行 N 个岗位名 + N 个「岗位金额」
  const headerRow1: (string | number)[] = ['序号', '姓名', '岗位', '当月计件出勤（天）', '当月非计件计时（小时）'];
  const headerRow2: (string | number)[] = ['', '', '', '', ''];
  for (const col of totalCols) {
    headerRow1.push(`本月${col.name}(${col.unit})`);
    headerRow2.push('');
  }
  for (let d = 1; d <= daysInMonth; d++) {
    headerRow1.push(`${d}号`);
    for (let i = 1; i < posCount * 2; i++) headerRow1.push('');
    for (const pos of positions) headerRow2.push(pos);
    for (const pos of positions) headerRow2.push(`${pos}金额`);
  }
  headerRow1.push('计件工资(元)');
  headerRow2.push('');

  // 2026-10-22：删除标题行与年月行，表头直接置顶；口径说明行也一并删除
  const data: (string | number | null)[][] = [headerRow1, headerRow2];

  const merges: StyledMerge[] = [];
  for (let c = 0; c < fixedCols; c++) merges.push({ startRow: 0, startCol: c, endRow: 1, endCol: c });
  for (let d = 0; d < daysInMonth; d++) {
    const startCol = fixedCols + d * posCount * 2;
    merges.push({ startRow: 0, startCol, endRow: 0, endCol: startCol + posCount * 2 - 1 });
  }
  const lastCol = fixedCols + perDayCols;
  merges.push({ startRow: 0, startCol: lastCol, endRow: 1, endCol: lastCol });

  let grandTotalWage = 0;
  const dailyGrand = new Array(daysInMonth).fill(0);
  const dailyPosGrand = positions.map(() => new Array(daysInMonth).fill(0));
  /** 每日各岗位金额合计（2026-11-24） */
  const dailyPosWageGrand = positions.map(() => new Array(daysInMonth).fill(0));
  /** 2026-12-20：四个岗位总产量列的全员合计 */
  const posColGrand = totalCols.map(() => 0);

  rows.forEach((r, i) => {
    grandTotalWage += r.totalWage;
    const deptMatched = dutyInfo?.get(r.name)?.deptMatched ?? true;
    /** 个人当月各岗位总产量：按日累加岗位明细；无明细的日子回退到「鲜菇采收」列 */
    const posTotals: Record<string, number> = {};
    for (let d = 1; d <= daysInMonth; d++) {
      const dayQty = r.positionQty?.get(d);
      if (dayQty) {
        for (const col of totalCols) posTotals[col.name] = (posTotals[col.name] || 0) + Number(dayQty[col.name] || 0);
      } else {
        const fb = Number(r.dailyYield.get(d) || 0);
        if (fb) posTotals[HARVEST_MAIN_POSITION] = (posTotals[HARVEST_MAIN_POSITION] || 0) + fb;
      }
    }
    totalCols.forEach((col, ci) => { posColGrand[ci] += Number(posTotals[col.name] || 0); });
    /** 固定区：序号 / 姓名 / 岗位 / 计件出勤 / 非计件计时 / 四个岗位总产量 */
    const row: (string | number | null)[] = [
      i + 1,
      r.name,
      r.position,
      lookupExportNum(lookup?.pieceAttendDays, r.name),
      lookupExportNum(lookup?.nonPieceHours, r.name),
      ...totalCols.map(col => (deptMatched ? Number((posTotals[col.name] || 0).toFixed(2)) : '')),
    ];
    for (let d = 1; d <= daysInMonth; d++) {
      const dayQty = r.positionQty?.get(d);
      const dayWage = r.positionWage?.get(d);
      const fallback = r.dailyYield.get(d);
      if (fallback !== undefined) dailyGrand[d - 1] += fallback;
      /**
       * 2026-11-24：每个日期先 N 个岗位产量、再 N 个岗位金额。
       * 「计时日 / 班组长日 / 未出勤 / 非本部门」是**整人整日**口径 → 只写在首个岗位列。
       */
      const pair = dutyInfo
        ? resolveDutyPair({ info: dutyInfo.get(r.name), day: d, isLeaderRow: false, qty: fallback })
        : null;
      const dutyOverrides = !!pair && pair.qty.kind !== 'qty';
      positions.forEach((pos, pi) => {
        if (dutyOverrides) { row.push(pi === 0 ? dutyCellExportValue(pair!.qty) : ''); return; }
        // 无岗位明细（历史记录）时，首个岗位列与鲜菇采收列回退用个人当日产量
        const v = dayQty?.[pos]
          ?? (pi === 0 || pos === HARVEST_MAIN_POSITION ? fallback : undefined);
        if (v !== undefined && v !== null) dailyPosGrand[pi][d - 1] += Number(v);
        row.push(v === undefined || v === null ? '' : Number(Number(v).toFixed(2)));
      });
      positions.forEach((pos, pi) => {
        if (dutyOverrides) { row.push(pi === 0 ? dutyCellExportValue(pair!.money) : ''); return; }
        const w = dayWage?.[pos];
        if (w !== undefined) dailyPosWageGrand[pi][d - 1] += w;
        row.push(w !== undefined && w > 0 ? Number(w.toFixed(2)) : '');
      });
    }
    row.push(deptMatched ? r.totalWage : '');
    data.push(row);
  });

  /**
   * 2026-11-26 需求：鲜菇采收表尾「班/组长」行的上方新增一行「日期」单元格。
   *
   * 班组长行在表格最底部，离顶部「1号…月末」日期表头很远，核对每日系数金额时
   * 需要来回滚动。这里在**第一个班组长行正上方**重复一行日期表头：
   *   - 左侧固定列区合并成一个单元格，写「日期」；
   *   - 每个日期分组（跨 2N 列）合并，写「N号」；
   *   - 末列「计件工资(元)」留空。
   * 仅在存在班组长行时插入，无班组长数据时保持原有导出结构不变。
   */
  let leaderDateRowIndex = -1;
  if (leaderRows.length > 0) {
    leaderDateRowIndex = data.length;
    const dateRow: (string | number | null)[] = [];
    for (let c = 0; c < fixedCols; c++) dateRow.push(c === 0 ? '日期' : '');
    for (let d = 1; d <= daysInMonth; d++) {
      dateRow.push(`${d}号`);
      for (let i = 1; i < posCount * 2; i++) dateRow.push('');
    }
    dateRow.push(''); // 计件工资(元)
    data.push(dateRow);
    // 左侧固定列区合并为一个「日期」单元格
    merges.push({ startRow: leaderDateRowIndex, startCol: 0, endRow: leaderDateRowIndex, endCol: fixedCols - 1 });
    // 每个日期分组跨 2N 列合并
    for (let d = 0; d < daysInMonth; d++) {
      const c = fixedCols + d * posCount * 2;
      merges.push({ startRow: leaderDateRowIndex, startCol: c, endRow: leaderDateRowIndex, endCol: c + posCount * 2 - 1 });
    }
  }

  // 班/组长行（表尾追加，2026-10-14）：岗位列显示角色；单价/个人当月总产量列留空
  leaderRows.forEach((lr, i) => {
    // 2026-11-24：尾列与页面同口径 —— 有强制设定时 = 每日格子金额之和
    // 2026-12-09：冲突日（原部门计件优先）剔除出临时任职合计
    const lrTotal = leaderMonthTotalWithExclusions({
      info: dutyInfo?.get(lr.name),
      daysInMonth,
      fallbackTotal: lr.totalWage,
      leaderDaily: lr.dailyWage,
      excludeDays: lr.conflictDays,
    });
    grandTotalWage += lrTotal;
    const row: (string | number | null)[] = [rows.length + i + 1, lr.name, lr.role];
    // 计件出勤 / 非计件计时 / 四个岗位总产量留空
    for (let pi = 0; pi < fixedCols - 3; pi++) row.push('');
    for (let d = 1; d <= daysInMonth; d++) {
      const v = lr.dailyWage.get(d);
      const pair = dutyInfo
        ? resolveDutyPair({ info: dutyInfo.get(lr.name), day: d, isLeaderRow: true, leaderWage: v })
        : null;
      // 班/组长没有产量：产量区只首个岗位列可能显示「计时」/「/」
      for (let pi = 0; pi < posCount; pi++) {
        row.push(pair && pi === 0 ? dutyCellExportValue(pair.qty) : '');
      }
      // 金额区：整人整日口径 → 写在首个岗位的金额列
      for (let pi = 0; pi < posCount; pi++) {
        if (pair) row.push(pi === 0 ? dutyCellExportValue(pair.money) : '');
        else row.push(pi === 0 && v !== undefined ? Number(v.toFixed(2)) : '');
      }
    }
    row.push(Number(lrTotal.toFixed(2)));
    data.push(row);
  });

  // 合计行（2026-12-20：新增两列 + 四个岗位总产量列同样出合计）
  const attendTotalExport = rows.reduce((s, r) => s + (Number(lookup?.pieceAttendDays?.get(r.name)) || 0), 0);
  const timedTotalExport = rows.reduce((s, r) => s + (Number(lookup?.nonPieceHours?.get(r.name)) || 0), 0);
  const totalRow: (string | number | null)[] = [
    '', '合计', `${rows.length}人`,
    lookup?.pieceAttendDays ? Number(attendTotalExport.toFixed(2)) : '',
    lookup?.nonPieceHours ? Number(timedTotalExport.toFixed(2)) : '',
    ...posColGrand.map(v => Number(v.toFixed(2))),
  ];
  for (let d = 0; d < daysInMonth; d++) {
    positions.forEach((_, pi) => {
      const v = dailyPosGrand[pi][d];
      totalRow.push(v > 0 ? Number(v.toFixed(2)) : '');
    });
    positions.forEach((_, pi) => {
      const w = dailyPosWageGrand[pi][d];
      totalRow.push(w > 0 ? Number(w.toFixed(2)) : '');
    });
  }
  totalRow.push(Number(grandTotalWage.toFixed(2)));
  const totalRowIndex = data.length;
  data.push(totalRow);

  // 岗位产量汇总（2026-10-19）：追加在合计行下方，行=岗位、列=日期
  if (positionRows.length > 0) {
    data.push([]);
    data.push(['岗位产量汇总（组级合计）']);
    const posHeader: (string | number)[] = ['岗位', '单位', '单价(元)', '规格(kg/件)', '当月合计'];
    for (let d = 1; d <= daysInMonth; d++) posHeader.push(`${d}号`);
    data.push(posHeader);
    for (const p of positionRows) {
      const digits = p.unit === '件' || p.unit === '袋' || p.unit === '箱' || p.unit === '架' ? 0 : 2;
      const row: (string | number | null)[] = [
        p.position, p.unit, p.price, p.specKgPerPiece ?? '',
        Number(p.total.toFixed(digits)),
      ];
      for (let d = 0; d < daysInMonth; d++) {
        const v = p.byDay[d] || 0;
        row.push(v > 0 ? Number(v.toFixed(digits)) : '');
      }
      data.push(row);
    }
  }

  const cols: { width: number }[] = [
    { width: 6 }, { width: 12 }, { width: 14 }, { width: 22 }, { width: 24 },
    ...totalCols.map(() => ({ width: 18 })),
    ...Array.from({ length: daysInMonth * posCount }, () => ({ width: 9 })),
    ...Array.from({ length: daysInMonth * posCount }, () => ({ width: 11 })),
    { width: 14 },
  ];

  return {
    sheetName: '鲜菇采收',
    data,
    columns: cols,
    merges,
    freeze: { xSplit: fixedCols, ySplit: 2 },
    // 2026-11-26：班组长行上方的「日期」行也用表头样式（加粗/底色），便于核对
    headerRowIndices: leaderDateRowIndex >= 0 ? [0, 1, leaderDateRowIndex] : [0, 1],
    totalRowIndices: [totalRowIndex],
  };
}

/** 阶段月度导出（第一~三阶段/烘干包装/鲜菇包装）：与鲜菇采收相同的交叉表格式 */
async function exportStageCrossMonthly(
  stageKey: StageKey,
  rows: CommonSummaryRow[],
  year: number,
  month: number,
  employeeStatusMap: Map<string, boolean>,
  nameLabel?: string,
  leaderRows: LeaderSummaryRow[] = [],
  dutyInfo?: Map<string, IDutyInfo>,
  lookup?: WageAttendLookupLike,
) {
  const cfg = getAllStagePieceworkConfigs().find(c => c.key === stageKey);
  const label = `${nameLabel || cfg?.label || stageKey}月度计件预览总表`;
  const sheet = buildStageSheet(stageKey, rows, year, month, employeeStatusMap, nameLabel, leaderRows, dutyInfo, lookup);
  await downloadStyledExcel({
    fileName: `${label}_${year}${String(month).padStart(2, '0')}.xlsx`,
    ...sheet,
  });
  toast.success(`${label}已导出`);
}

async function exportHarvestMonthly(
  rows: HarvestSummaryRow[],
  year: number,
  month: number,
  leaderRows: LeaderSummaryRow[] = [],
  positionRows: HarvestPositionDailyRow[] = [],
  positionNames: string[] = [],
  dutyInfo?: Map<string, IDutyInfo>,
  positionInfos?: Array<{ name: string; price: number; unit: string }>,
  totalColumns?: Array<{ name: string; unit: string }>,
  lookup?: WageAttendLookupLike,
) {
  const label = '鲜菇采收月度计件预览总表';
  const sheet = buildHarvestSheet(rows, year, month, leaderRows, positionRows, positionNames, dutyInfo, positionInfos, totalColumns, lookup);
  await downloadStyledExcel({
    fileName: `${label}_${year}${String(month).padStart(2, '0')}.xlsx`,
    ...sheet,
  });
  toast.success(`${label}已导出`);
}
