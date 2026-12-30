import { useState, useMemo, useCallback, useEffect, useRef, memo, Fragment } from 'react';
import type { ReactNode } from 'react';
import { formatDateYmd, formatMonthYm } from '@/lib/dateFormat';
import { usePageState } from '@/hooks/usePageState';
import { NameInput } from './NameInput';
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from '@/components/ui/table';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Download, Plus, Trash2, AlertTriangle, Search, X, Users, Zap, RotateCcw, Eraser, ClipboardCheck, Wrench } from 'lucide-react';
import { toast } from 'sonner';
import DatePicker from '@/components/DatePicker';
import {
  allUnitValues,
  getStageConfigByKey,
  BAGS_PER_BASKET,
  isIntegerCountUnit,
  convertQuantity,
  type StageKey,
  type StagePositionPrices,
  type IStagePieceworkRecord,
  type IHarvestRecord,
  type PieceworkUnit,
  type DefaultQuantityMap,
  type WageCalcMode,
  type WageFormula,
  type IPositionPrice,
  calcDailyWage,
  calcDailyWageRaw,
  calcPositionModeWageRaw,
  calcFrontRecordWageRaw,
  calcHardShareWageRaw,
  calcPersonAttendHours,
  allocateWageCents,
  splitGroupYieldTwoBatch,
  isMultiHeadcountPosition,
  isHardSharePosition,
  isDownMachinePosition,
  calcDownMachineWageRaw,
  isPhase3SharedPosition,
  isPhase3OneDecimalPosition,
  toNonNegativeQty1,
  collectIndividualQtyKeys,
  computeQtyShareSwitchQuantities,
  makeQtyShareKey,
  type QtyShareMode,
  isValidOverridePrice,
  loadDefaultQuantities,
  saveDefaultQuantities,
  getStageEntryUnit,
  saveStageEntryUnit,
  makeDefaultQuantityKey,
  getInheritedPhase2Default,
  getPrevDay,
  loadWageCalcMode,
  saveWageCalcMode,
  loadWageFormulaMode,
  positionPricesForMonth,
  loadHarvestGroups,
  loadTeamLeaderSettings,
  loadStageZoneGroups,
  saveStageZoneGroups,
  isGroupModeStageKey,
  isCustomStageZoneKey,
  isRecordExcludedFromLeaderAvg,
  isRecordExcludedFromPieceWage,
  type IHarvestGroup,
} from '@/data/stagePiecework';
import { scheduleBackgroundCalc } from '@/utils/backgroundCalc';
import { computeLeaderRows } from './MonthlySummaryTable';
import { calcDayPieceAverage } from '@/services/teamLeaderWage';
import { buildLeaderBaseExclusions } from '@/services/leaderBaseExclusions';
import {
  loadTemporaryLeaderSettings,
  temporaryLeaderEntriesOfMonth,
} from '@/services/temporaryLeader';
import { useDataRestoreListener } from '@/hooks/useDataRestoreListener';
import { useStagePieceworkNames } from '@/services/stagePieceworkNames';
import { useAppData } from '@/components/Layout';
import { isEmployeeActiveOn, parseResignationDate } from '@/data/personnel';
import {
  buildStageDayAdditions,
  resolveStageDayDefaultQuantity,
  classifyStageDayWorker,
  GEN_SKIP_GROUP_LABEL,
  buildStageDaySkipText,
  type StageDaySkipReason,
} from '@/services/stageDayGeneration';
import {
  scanDayCleanupCandidates,
  applyDayCleanup,
  CLEANUP_REASON_LABEL,
  type IDayCleanupCandidate,
} from '@/services/stageDayCleanup';
import StageDayPreviewDialog, { buildGeneratePreviewItems, type IStageDayPreviewItem } from '@/components/StageDayPreviewDialog';
import { checkStagePiecework, type IStageCheckResult } from '@/services/stagePieceCheck';
import StagePieceCheckDialog from './StagePieceCheckDialog';
import { aggregateWagePerHour, bagsToBaskets, qtyToBags } from '@/services/stageWagePerHour';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { inferStageFromPosition } from '@/data/employeeSort';
import {
  planPositionBackfill,
  applyPositionBackfill,
  type IPositionBackfillPlan,
} from '@/services/positionBackfill';
import { downloadStyledExcel } from '@/utils/styledStageExport';
import { detachRecordsFromDeletedGroup, isDeletedGroupId } from '@/services/groupDuplicates';
import {
  loadPhase3Groups,
  savePhase3Groups,
  didPhase3GroupsLoadFail,
  isScratchGroupPosition,
  isHiddenQuickFillPosition,
  loadDayYieldModes,
  saveDayYieldModes,
  dayYieldModeKey,
  yieldModeOnDay,
  addMemberToGroup,
  removeMemberFromGroup,
  P3_DEFAULT_MEMBERS,
  type IPhase3Group,
  type Phase3YieldMode,
  type Phase3DayYieldModes,
} from '@/data/stagePhase3Groups';

/**
 * 行级单价覆盖（2026-09-22 需求 1）：岗位/单价/默认人员设置中的单价为默认单价，
 * 单日核算时可在行上修改（仅影响该行工资）。
 * 不适用：一岗多人岗位（multiHeadcount ≥ 2，单价由岗位固定单价模式统一管理）。
 */
function rowPriceOverride(r: IStagePieceworkRecord, posCfg?: IPositionPrice): number | undefined {
  if (!posCfg || isMultiHeadcountPosition(posCfg)) return undefined;
  return isValidOverridePrice(r.unitPrice) ? r.unitPrice : undefined;
}

function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

/**
 * 整数录入键拦截（2026-10-25 第三阶段）：
 * 小组产量、未分组记录产量均为「件数」口径，只允许非负整数——
 * 在键入层直接拦掉小数、负号与指数（避免「12.5 → 12 → 再输入 5 变成 125」的取整抖动）。
 */
function blockNonIntegerKey(e: { key: string; preventDefault: () => void }): void {
  if (['.', ',', '-', '+', 'e', 'E'].includes(e.key)) e.preventDefault();
}

/** 转非负整数（NaN / 负数 / 小数 → 安全值） */
function toNonNegativeInt(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0;
  return Math.floor(v);
}

/**
 * 第三阶段组产量取值精度：喷水可录 1 位小数（2026-12-30），其余岗位仍为整数。
 * 集中在一个函数里，避免输入、均分、重算各处口径不一致。
 */
function parseP3GroupYield(v: number, position: string | undefined | null): number {
  return isPhase3OneDecimalPosition(position) ? toNonNegativeQty1(v) : toNonNegativeInt(v);
}

/** 组产量均分时是否按整数单位（袋/架/箱/件）商+余数拆分；喷水按小数均分 */
function isYieldIntegerUnit(unit: string, position: string | undefined | null): boolean {
  return isIntegerCountUnit(unit) && !isPhase3OneDecimalPosition(position);
}

/**
 * 人工产量的取值（2026-11-22）：保留两位小数。
 *
 * 第一/第二阶段的「每日默认产量」允许 0.01 步长（见默认产量输入框 step），
 * 行内手工产量必须同精度，否则小数产量会被整数截断导致工资偏差。
 * 第三阶段输入框仍拦小数，实际存入的依旧是整数。
 */
function toNonNegativeQty(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0;
  return Math.round(v * 100) / 100;
}

/**
 * 数量输入框（2026-12-22，对齐鲜菇采收）：
 * - 数值为 0 时显示为空，仅以灰色占位「0」虚化提示默认值；
 * - 输入过程中保留原始文本（如 "1." / 删除后的空串），失焦后再按实际数值展示，
 *   避免删空立刻弹回 0、输入中间态被 parseFloat 吞掉。
 */
function ZeroQtyInput({
  value,
  onValueChange,
  parse = raw => toNonNegativeQty(Number(raw)),
  className,
  onBlur,
  placeholder = '0',
  ...rest
}: Omit<React.ComponentProps<typeof Input>, 'value' | 'onChange' | 'type' | 'placeholder'> & {
  value: number;
  onValueChange: (v: number) => void;
  parse?: (raw: string) => number;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft !== null ? draft : (value > 0 ? String(value) : '');
  return (
    <Input
      {...rest}
      type="number"
      value={shown}
      placeholder={placeholder}
      className={cn(className, 'placeholder:text-muted-foreground/50')}
      onChange={e => {
        const raw = e.target.value;
        setDraft(raw);
        onValueChange(raw === '' ? 0 : parse(raw));
      }}
      onBlur={e => {
        setDraft(null);
        onBlur?.(e);
      }}
    />
  );
}

/**
 * 记录所属小组已从「小组配置」删除时的统一显示名（2026-11-22 恢复）
 *
 * 用户删除小组后，当天的既有记录仍会保留（不静默删数据），但它不再是一个"组"：
 * 卡片/行上必须明确标注为「已删除的小组」，而不是回退成内部 id（`hg-3`）或「未命名小组」。
 */
const DELETED_GROUP_LABEL = '已删除的小组';

/**
 * 小组卡片「组产量」的录入口径（2026-11-14 用户确认：录入的数量就是袋数）
 *
 * - 岗位单价单位配成「框」时，默认仍按**袋**录入（一框 = 12 袋，框数只做展示换算）；
 *   2026-11-29：第三阶段也支持车间批量单位，由调用方把 `bagBoxUnit` 传成当前车间单位。
 * - 其它单位（架/件/kg/吨）保持岗位配置不变。
 *
 * 注意：工资仍按「录入数量 × 岗位单价」计算（单价视为元/袋），单位只影响展示与袋/框换算。
 */
function groupEntryUnit(unit: string | undefined, bagBoxUnit: PieceworkUnit = '袋'): PieceworkUnit {
  if (!unit) return bagBoxUnit;
  return unit === '框' || unit === '袋' ? bagBoxUnit : (unit as PieceworkUnit);
}

/**
 * 该岗位的组产量是否「跟随合计」（= 所有成员当日总产量，2026-11-14 / 2026-12-03 修正）
 *
 * 场景：上架机操作工的产量 = 各小组当天产出的总和（把各组袋子统一上架），
 * 因此卡片默认取「所有成员当日总产量」，可手动修正（改一次后固化）。
 *
 * 2026-12-03 修正：此前把「一岗多人 / 元·架」共享岗位也当成跟随型，
 * 结果这些小组自己录入的组产量会被「其他小组之和」覆盖掉（合计逻辑有误）。
 * 现在只按岗位名判定——只有「上架」类岗位才是跟随合计的派生岗位。
 */
function isDerivedGroupYieldPosition(posName: string, _posCfg?: IPositionPrice): boolean {
  if (!posName) return false;
  return /上架/.test(posName);
}

/**
 * 第三阶段「搔菌普工」岗位判定（2026-12-18 用户口径）
 *
 * 用户原话：「每日默认产量 = 搔菌普工计件袋数之和」，并确认
 * **岗位名精确等于「搔菌普工」**才算，不再用 `/搔菌|摇菌|刮菌|掘菌/` 的宽匹配。
 *
 * 原因：第三阶段从头到尾是同一批菌袋在流转——
 *   搔菌普工（真正产生当日袋数）→ 上架机操作员（上架）→ 喷水 → 搔菌叉车工（下架/转运）。
 * 只有「搔菌普工」是当日新增产出；上架、下架（叉车）、喷水、转运都是同一批袋子再数一遍，
 * 宽匹配会把「搔菌叉车工」所在小组的组产量也算进默认产量，导致产量虚高。
 */
function isScratchWorkerPosition(posName: string | undefined | null): boolean {
  return (posName ?? '').trim() === '搔菌普工';
}

/**
 * 第三阶段「搔菌叉车工」岗位判定（2026-12-18 用户口径）
 *
 * 叉车工单独挂一个小组、按组产量录入，数量即该小组的组产量；
 * 用途：页头「今日报废」= 搔菌叉车工数量 − 上架机操作员共享数量。
 */
function isScratchForkliftPosition(posName: string | undefined | null): boolean {
  return /叉车/.test(posName ?? '');
}

/** 阶段岗位价格项（pickPositionForEmployee 的最小结构） */
interface IPosLike {
  id: string;
  name: string;
  price: number;
  unit: PieceworkUnit;
}

/**
 * 根据员工档案岗位匹配阶段计件岗位（一键添加时自动分配岗位）
 * 1) 岗位名完全一致；2) 去掉"工/员"后缀后互相包含（如 烘干包装工 → 烘干工）；3) 兜底第一个岗位
 */
function pickPositionForEmployee(empPosition: string, stagePrices: IPosLike[]): IPosLike | undefined {
  if (stagePrices.length === 0) return undefined;
  const pos = (empPosition || '').trim();
  if (!pos) return stagePrices[0];
  const exact = stagePrices.find(p => p.name === pos);
  if (exact) return exact;
  const norm = (s: string) => (s || '').replace(/[工员]$/, '');
  const nb = norm(pos);
  for (const p of stagePrices) {
    const na = norm(p.name);
    if (na && nb && (nb.includes(na) || na.includes(nb))) return p;
  }
  return stagePrices[0];
}

/** 解析姓名搜索输入：支持空格、逗号、顿号分隔多人姓名 */
function parseNameSearch(input: string): string[] {
  if (!input.trim()) return [];
  return input
    .split(/[,，、\s]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** 自定义小组分区的成员分组条目（2026-12-24）：同一个人在各岗位的行走同一行 */
interface IGroupMemberEntry {
  key: string;
  name: string;
  rows: IStagePieceworkRecord[];
  seq: number;
}

/**
 * 自定义小组分区（2026-12-24，对齐鲜菇采收计件小组）：
 * 把「每人 × 每岗位」的行按人合并成一条；优先按 memberId，旧数据按姓名归并，空名行各自独立。
 */
function buildGroupMemberEntries(rows: IStagePieceworkRecord[]): IGroupMemberEntry[] {
  const map = new Map<string, IGroupMemberEntry>();
  for (const r of rows.slice().sort((a, b) => a.seq - b.seq)) {
    const nm = (r.name || '').trim();
    // 归并键：优先 memberId；旧数据按姓名归并；空名行各自独立
    const lookupKey = r.memberId ? `m:${r.memberId}` : (nm ? `n:${nm}` : `r:${r.id}`);
    const hit = map.get(lookupKey);
    if (hit) hit.rows.push(r);
    else {
      /**
       * 显示 key 固定取首行 id（不随姓名输入变化）：
       * 旧数据还没回填 memberId 时，改名不会改变 React key，输入框不会每打一个字就失焦。
       */
      const stableKey = r.memberId ? `m:${r.memberId}` : `r:${r.id}`;
      map.set(lookupKey, { key: stableKey, name: r.name || '', rows: [r], seq: r.seq });
    }
  }
  return Array.from(map.values()).sort((a, b) => a.seq - b.seq);
}

interface StagePieceworkTableProps {
  stageKey: StageKey;
  records: IStagePieceworkRecord[];
  setRecords: React.Dispatch<React.SetStateAction<IStagePieceworkRecord[]>>;
  prices: StagePositionPrices;
  /** 鲜菇采收记录（烘干包装计件的每日默认产量联动用） */
  harvestRecords?: IHarvestRecord[];
  /** 工资公式版本（v1 旧公式 / v2 新公式），由页面级状态下发（岗位设置中可切换） */
  wageFormula?: WageFormula;
}

export default function StagePieceworkTable({
  stageKey,
  records,
  setRecords,
  prices: basePrices,
  harvestRecords,
  wageFormula: wageFormulaProp,
}: StagePieceworkTableProps) {
  // 2026-11-13：自定义分区（custom_*）不在内置表里，裸 find + `!` 会拿到 undefined，
  // 紧接着 cfg.section 就抛 "reading 'section'" 把整页打进 ErrorBoundary。统一走带兜底的查找。
  const cfg = getStageConfigByKey(stageKey);
  const today = new Date();
  // 2026-11-06：录入日期与姓名搜索跨路由保留（去智能考勤核考勤再回来，仍是刚才那一天）
  // 日期键在「阶段计件」与「鲜菇采收」之间共享，保证来回切页看到的是同一个工作日。
  const [year, setYear] = usePageState<number>('stage:year', () => today.getFullYear());
  const [month, setMonth] = usePageState<number>('stage:month', () => today.getMonth() + 1);
  const [day, setDay] = usePageState<number>('stage:day', () => today.getDate());
  /**
   * 2026-12-06：单价按月版本化 —— 每日计件按「所看月份」当时保存的单价核算，
   * 之后重新设置单价不会回头改变历史月份已算出的金额。
   */
  const prices = useMemo(
    () => positionPricesForMonth(year, month),
    [year, month, basePrices],
  );
  const [nameSearch, setNameSearch] = usePageState<string>('stage:nameSearch', '');
  // 核算方式：person=人员固定单价（默认）；position=岗位固定单价（一岗多人，按当日实际出勤分摊）
  const [wageCalcMode, setWageCalcMode] = useState<WageCalcMode>(() => loadWageCalcMode());
  // 工资公式版本：优先使用页面级状态（岗位设置切换后全页生效），兜底读本地配置
  const [wageFormulaLocal] = useState<WageFormula>(() => loadWageFormulaMode());
  const wageFormula: WageFormula = wageFormulaProp ?? wageFormulaLocal;

  // 取系统员工数据 + 考勤数据，用于按当前选定日期过滤已离职/调休/请假/缺勤人员
  const { employees, attendanceRecords } = useAppData();
  // 后段阶段（烘干包装/鲜菇包装）：人员联想仅在「四阶段」人员（岗位推断为四阶段）中模糊匹配
  const isBackStage = cfg.section === 'back';
  // 前段（第一/二/三阶段）：2026-09-15 重建的统一计件规则——
  //  - 行产量由「每日默认产能」统一驱动（不可单独编辑）
  //  - 单人单岗：工资 = 产量 × 岗位单价
  //  - 一岗多人：工资 = 岗位单价 × 产量 ÷ 当日在岗人数（与后段鲜菇采收逻辑一致）
  const isFrontStage = cfg.section === 'front';
  // 当日在职员工姓名列表：用于 datalist 模糊辅助输入（不包含已离职人员）
  // 2026-12-21：四阶段岗位过滤只对内置后段分区生效；自定义「新增计件区」不限制岗位阶段，
  // 否则岗位推断不到四阶段的员工会被筛掉，下拉里搜不到人。
  const activeEmployeeNames = useMemo(
    () => employees
      .filter(e => isEmployeeActiveOn(e, year, month, day))
      .filter(e => !isBackStage || isCustomStageZoneKey(stageKey) || inferStageFromPosition(e.position) === 4)
      .map(e => e.name)
      .filter(Boolean) as string[],
    [employees, year, month, day, isBackStage, stageKey],
  );
  // 全部在职员工姓名（2026-12-21）：小组配置「添加组员」候选口径，与「岗位/单价设置 → 默认人员」一致——
  // 没有离职日期即视为在职，不受所看日期和岗位阶段影响。
  const inServiceEmployeeNames = useMemo(
    () => employees.filter(e => !e.resignationDate).map(e => e.name).filter(Boolean) as string[],
    [employees],
  );

  const stagePrices = prices[stageKey] || [];
  /** 根据岗位名快速查找单价配置 */
  const findPriceCfg = useCallback((posName: string) => stagePrices.find(p => p.name === posName), [stagePrices]);

  // ============ 产量计件单位（袋 / 框）：单车间批量设置（2026-11-29） ============
  /**
   * 需求：一阶段至三阶段、新增分区、后段采收下架/其他产能计件中，
   * 只要岗位单价是「元/袋」「元/框」，就允许按车间（当前分区）批量指定
   * 本车间产量按「袋」还是「框」录入：
   *  - 设为「框」：录入的产量按框单价（= 袋价 × 12）计算；
   *  - 设为「袋」：录入的产量按袋单价计算。
   * 工资换算由 calcDailyWage 内的 袋↔框 convertQuantity 完成，这里只需统一切换行单位。
   */
  const [stageUnit, setStageUnit] = useState<PieceworkUnit>(() => getStageEntryUnit(stageKey));
  /**
   * 行内「单位」下拉选项（2026-12-03）：内置 8 个 + 岗位/单价设置里维护的自定义单位。
   * 依赖 prices：在设置弹窗里新增单位后 prices 变化，重开页面即能看到。
   */
  const unitOptions = useMemo(() => allUnitValues(), [prices]);
  /** 该分区是否存在「元/袋」「元/框」岗位（前段默认有） */
  const supportsBagBoxUnit = useMemo(
    () => isFrontStage || stagePrices.some(p => p.unit === '袋' || p.unit === '框'),
    [isFrontStage, stagePrices],
  );
  const handleSetStageUnit = useCallback((unit: PieceworkUnit) => {
    if (unit !== '袋' && unit !== '框') return;
    setStageUnit(unit);
    saveStageEntryUnit(stageKey, unit);
    // 2026-11-29：切换单位时同步换算已录入数量，保证「袋数 ↔ 框数」是同一批实物，
    // 不会因为切到「框」把原来的 100 袋当成 100 框（12 倍多算工资）。
    const factor = unit === '框' ? 1 / BAGS_PER_BASKET : BAGS_PER_BASKET;
    const round2 = (v: number) => Math.round(v * 100) / 100;
    setRecords(prev => {
      let changed = false;
      const next = prev.map(r => {
        if (r.stageKey !== stageKey || r.year !== year || r.month !== month || r.day !== day) return r;
        // 仅「元/袋」「元/框」岗位参与批量单位切换；吨/kg/架/件等保持岗位自身单位
        const posUnit = prices[stageKey]?.find(p => p.name === r.position)?.unit;
        if (posUnit && posUnit !== '袋' && posUnit !== '框') return r;
        if (r.unit === unit) return r;
        changed = true;
        if (r.groupId) {
          // 小组行（第三阶段）：行单位 + 组产量一起换算，工资由 recalcFrontDayRows 重算
          return {
            ...r,
            unit,
            groupYield: round2((r.groupYield || 0) * factor),
            groupSecondaryYield: round2((r.groupSecondaryYield || 0) * factor),
          };
        }
        const updated = { ...r, unit, quantity: round2((r.quantity || 0) * factor) };
        updated.dailyWage = updated.isOnLeave
          ? 0
          : calcDailyWage(updated.quantity, updated.position, stageKey, prices, unit);
        return updated;
      });
      return changed ? next : prev;
    });
  }, [stageKey, year, month, day, prices, setRecords]);

  /**
   * 小组产量行的录入口径（2026-11-29）：**以行自身单位为准**。
   * 切换到「框」时只改当日行的 unit，历史行保留当时的袋/框口径，
   * 这样重算历史工资不会因为今天切了单位而被 12 倍放大/缩小。
   * 老数据行单位缺失时，按岗位配置 + 当前车间单位兜底。
   */
  const groupRowEntryUnit = useCallback(
    (row: Pick<IStagePieceworkRecord, 'unit'>, posCfg?: { unit?: string }): PieceworkUnit => {
      if (row.unit === '袋' || row.unit === '框') return row.unit;
      return groupEntryUnit(posCfg?.unit, stageUnit);
    },
    [stageUnit],
  );

  /**
   * 新增/生成行时的计件单位：袋/框跟随「本车间批量单位」，
   * 其它单位（吨/kg/计价等）保持岗位自身配置不变。
   */
  const entryUnitFor = useCallback((posUnit?: PieceworkUnit): PieceworkUnit => {
    if (!posUnit || posUnit === '袋' || posUnit === '框') return stageUnit;
    return posUnit;
  }, [stageUnit]);

  // ============ 每小时人均产值所需的「当日出勤小时」查表（2026-11-14） ============
  /**
   * 姓名 → 员工 id（同名取第一个，与后段鲜菇采收同口径，仅用于把计件行的姓名关联到考勤）
   */
  const employeeIdByName = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of employees) {
      const n = e.name?.trim();
      if (n && !m.has(n)) m.set(n, e.id);
    }
    return m;
  }, [employees]);

  /** 员工 id → 选定日期的考勤记录 */
  const attendanceByEmployeeToday = useMemo(() => {
    const m = new Map<string, (typeof attendanceRecords)[number]>();
    const key = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    for (const rec of attendanceRecords) {
      if (rec.date !== key) continue;
      m.set(rec.employeeId, rec);
    }
    return m;
  }, [attendanceRecords, year, month, day]);

  /**
   * 某人当日出勤总小时：8 + 加班（考勤表；半天 4 + 加班；请假/调休/缺勤/无考勤 = 0）。
   * 第三阶段小组卡片与「当日阶段总量」的「元/小时·人」共用这一个分母口径。
   */
  const personAttendHoursOf = useCallback((name: string | undefined): number => {
    const n = name?.trim();
    if (!n) return 0;
    const id = employeeIdByName.get(n);
    const rec = id ? attendanceByEmployeeToday.get(id) : undefined;
    return calcPersonAttendHours(rec);
  }, [employeeIdByName, attendanceByEmployeeToday]);

  /**
   * 某人当日考勤状态（2026-11-14）：给小组卡片「提前下班」勾选做提示——
   * 考勤为 half（半天）的人大概率就是提前下班，卡片上给一键标记入口，不自动改工资。
   */
  const attendanceStatusOf = useCallback((name: string | undefined): string => {
    const n = name?.trim();
    if (!n) return 'none';
    const id = employeeIdByName.get(n);
    const rec = id ? attendanceByEmployeeToday.get(id) : undefined;
    return rec?.status || 'none';
  }, [employeeIdByName, attendanceByEmployeeToday]);


  // ============ 检测计件（2026-11-13：从「鲜菇采收计件」推广到全部计件分区） ============
  /**
   * 点击「检测计件」：智能考勤 ↔ 本分区当日记录逐人比对
   *   ① 已出勤但无产量：本分区岗位对应的在职人员，当日出勤/半天但产量工资均为 0；
   *   ② 未出勤但有产量：当日调休/请假/缺勤/无记录却拿到产量或工资。
   * 仅弹窗提示，不改数据。采收分区仍走其专用弹窗（组别 + 切根口径）。
   */
  const [checkOpen, setCheckOpen] = useState(false);
  const [checkResult, setCheckResult] = useState<IStageCheckResult | null>(null);

  const handleCheckPiecework = useCallback(() => {
    if (!employees || employees.length === 0) {
      toast.warning('尚未加载人员信息，无法比对考勤；请先确认人员信息已同步');
      return;
    }
    const result = checkStagePiecework({
      stageKey,
      stageLabel: cfg.label,
      year, month, day,
      employees,
      attendanceRecords,
      records,
      positions: stagePrices,
    });
    setCheckResult(result);
    setCheckOpen(true);
    if (result.attendedNoYield.length === 0 && result.absentWithYield.length === 0) {
      toast.success('检测完成：未发现出勤与产量不一致的记录');
    } else {
      toast.warning(
        `检测完成：已出勤无产量 ${result.attendedNoYield.length} 人，未出勤有产量 ${result.absentWithYield.length} 人`,
      );
    }
  }, [employees, attendanceRecords, records, stagePrices, stageKey, cfg.label, year, month, day]);

  // ============ 岗位名称双向查补（2026-12-15） ============
  /**
   * 修改岗位名称后，当月历史记录里可能出现「只有人名、岗位名空白/旧名」的行，
   * 工资因为按岗位名称匹配岗位单价而算不出来。
   * 这里按「岗位/单价设置 → 默认人员」名单反向匹配姓名，补全对应日期的岗位名称并重算工资；
   * 先弹窗预览（可查看待补/未匹配明细），确认后才写入。
   */
  const [backfillPlan, setBackfillPlan] = useState<IPositionBackfillPlan | null>(null);

  const handleOpenPositionBackfill = useCallback(() => {
    const plan = planPositionBackfill({ records, year, month, after: prices, stageKey });
    if (plan.updates.length === 0 && plan.skipped.length === 0) {
      toast.info(`${year}年${month}月「${cfg.label}」没有缺岗位名称的记录，无需查补`);
      return;
    }
    setBackfillPlan(plan);
  }, [records, year, month, prices, stageKey, cfg.label]);

  const handleConfirmPositionBackfill = useCallback(() => {
    if (!backfillPlan) return;
    const plan = backfillPlan;
    setRecords(prev => applyPositionBackfill(prev, plan, prices, { wageCalcMode, wageFormula }) as IStagePieceworkRecord[]);
    toast.success(`已按岗位默认人员补全 ${plan.updates.length} 条记录的岗位名称，并重算对应工资`);
    setBackfillPlan(null);
  }, [backfillPlan, prices, wageCalcMode, wageFormula, setRecords]);

  // ==================== 「小组模式」（第三阶段搔菌 / 自定义小组分区，2026-11-12 泛化） ====================
  /** 是否第三阶段（仅第三阶段启用搔菌小组特例：岗位名含「搔菌」） */
  const isPhase3Stage = stageKey === 'phase3';
  /** 是否小组模式分区：第三阶段 + mode='group' 的自定义分区 */
  const isGroupStage = isGroupModeStageKey(stageKey);
  /** 小组岗位名（岗位名含「搔菌」，如「搔菌操作工」）；无该岗位则不启用小组模式 */
  const groupPosition = useMemo(
    () => (isPhase3Stage ? stagePrices.find(p => isScratchGroupPosition(p.name))?.name ?? '' : ''),
    [isPhase3Stage, stagePrices],
  );
  /**
   * 小组模式的岗位解析：小组配置了 enabledPositions 用之；
   * 否则第三阶段回退「搔菌岗位」，自定义分区回退「该分区全部岗位」。
   */
  const resolveGroupPositions = useCallback((g: IPhase3Group): string[] => {
    if (isPhase3Stage) {
      const configured = (g.enabledPositions ?? []).map(s => s.trim()).filter(Boolean);
      if (configured.length > 0) return configured;
      return groupPosition ? [groupPosition] : [];
    }
    /**
     * 自定义小组分区（2026-12-24 修正）：岗位列完全跟随「岗位/单价设置」当前的岗位列表。
     * 岗位设置里增加/删除/改名岗位后，明细表列自动增减（单岗位 1 列、多岗位多列）；
     * 不再受小组配置里旧的岗位勾选影响（旧勾选会残留已删岗位、挡住新加岗位）。
     */
    return stagePrices.map(p => (p.name || '').trim()).filter(Boolean);
  }, [isPhase3Stage, groupPosition, stagePrices]);
  /** 小组配置（第三阶段独立存储 stage_phase3_scratch_groups；自定义分区存 stage_zone_groups） */
  const [p3Groups, setP3Groups] = useState<IPhase3Group[]>(() => loadStageZoneGroups(stageKey));
  /**
   * 「共享产量 / 独立产量」按天记录（2026-12-05）
   *
   * 原来是组级设置（写在组配置的 yieldMode 上），切一次会把**所有日期**的口径都改掉，
   * 历史工资跟着变。现在只记「哪一天 + 哪个组」用了哪种口径，其它日期保持原状
   * （无记录 = 共享产量，与 2026-12-03 之前完全一致）。
   */
  const [dayYieldModes, setDayYieldModes] = useState<Phase3DayYieldModes>(() => loadDayYieldModes());
  const [p3GroupDialogOpen, setP3GroupDialogOpen] = useState(false);
  const [p3EditGroups, setP3EditGroups] = useState<IPhase3Group[]>([]);
  /** 添加组员弹窗（2026-10-25：姓名联想，参照后段鲜菇采收组别配置） */
  const [p3AddMemberOpen, setP3AddMemberOpen] = useState(false);
  const [p3AddMemberGroupId, setP3AddMemberGroupId] = useState('');
  const [p3MemberPick, setP3MemberPick] = useState('');
  /**
   * 小组配置落盘（2026-12-03 加固）
   *
   * 原实现是「挂载即回写」：`useEffect(() => saveStageZoneGroups(...), [p3Groups])`。
   * 一旦加载环节回落到默认组（压缩存储 / 数据损坏导致解析失败），
   * 这个回写就会把**默认 6 组**写进存储，用户的真实组员名单被就地销毁 ——
   * 历史记录虽然还在（按 groupId 归属），但卡片会变成「已删除的小组」/空组，看起来像"历史被改了"。
   *
   * 现在两道闸：
   *   ① 首次渲染不写（只有真正改动后才落盘）；
   *   ② 第三阶段若加载失败，宁可不写，也不拿默认值覆盖。
   */
  const groupsPersistArmedRef = useRef(false);
  useEffect(() => {
    if (!isGroupStage) return;
    if (!groupsPersistArmedRef.current) {
      groupsPersistArmedRef.current = true;
      return;
    }
    if (stageKey === 'phase3' && didPhase3GroupsLoadFail()) return;
    saveStageZoneGroups(stageKey, p3Groups);
  }, [p3Groups, isGroupStage, stageKey]);

  /**
   * 姓名联想候选（2026-10-25）：在职人员 ∪ 小组默认组员。
   * 小组组员可能不在人员信息里（手工录入），也要能被行内姓名联想搜到。
   */
  const nameCandidates = useMemo(() => {
    if (!isGroupStage) return activeEmployeeNames;
    // 2026-12-21：小组模式（第三阶段 / 自定义小组分区）的组员候选改为「全部在职员工」，
    // 不再按所选日期和四阶段岗位过滤，保证新增计件区小组配置能搜到全部在职人员。
    const set = new Set<string>(inServiceEmployeeNames);
    for (const g of p3Groups) {
      for (const m of g.members) {
        const nm = (m || '').trim();
        if (nm) set.add(nm);
      }
    }
    return Array.from(set);
  }, [isGroupStage, activeEmployeeNames, inServiceEmployeeNames, p3Groups]);

  /**
   * 全量记录的日期索引：key = `${year}-${month}-${day}`（不分阶段，单次遍历建好）。
   * dayRecords / duplicateNames 共享本索引，替代各自的全量 filter 扫描——
   * 切换日期时从 Map O(1) 取数，消除每次切日期 / 每次 records 变化的 O(N) 重复扫描。
   */
  const recordsByDate = useMemo(() => {
    const m = new Map<string, IStagePieceworkRecord[]>();
    for (const r of records) {
      const k = `${r.year}-${r.month}-${r.day}`;
      const arr = m.get(k);
      if (arr) arr.push(r);
      else m.set(k, [r]);
    }
    return m;
  }, [records]);

  /** 当前阶段+日期的记录 */
  const dayRecords = useMemo(() => {
    return (recordsByDate.get(`${year}-${month}-${day}`) || [])
      .filter(r => r.stageKey === stageKey)
      .sort((a, b) => a.seq - b.seq);
  }, [recordsByDate, stageKey, year, month, day]);

  // ============ 一岗多人：当日各岗位实际出勤人数（非调休，含顶岗） ============
  const attendCountByPosition = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of dayRecords) {
      if (r.isOnLeave) continue;
      m.set(r.position, (m.get(r.position) || 0) + 1);
    }
    return m;
  }, [dayRecords]);

  // ============ 产量录入方式（2026-11-11，仅「元/架」共享产量岗位） ============
  /**
   * 以「各自产量」核算的 `日|岗位` 键集合。
   * 组内任意一行标记 individual → 整组按各自产量核算（后补/新增行自动继承，无需逐行打标）。
   */
  const individualQtyKeys = useMemo(
    () => collectIndividualQtyKeys(records, stageKey),
    [records, stageKey],
  );
  /** 可切换「共享 / 各自」产量的岗位（单位「架」的共享岗位，如移库转运） */
  const qtyModePositions = useMemo(() => {
    const seen = new Set<string>();
    // 已配置的「元/架」岗位（即使当日还没录入也显示，便于先选方式再录人）
    for (const p of stagePrices) {
      if (isHardSharePosition(p)) seen.add(p.name);
    }
    // 兜底：单价配置里已删、但当日仍有记录的岗位
    for (const r of dayRecords) {
      if (r.position && seen.has(r.position)) continue;
      const p = stagePrices.find(x => x.name === r.position);
      if (p && isHardSharePosition(p)) seen.add(r.position);
    }
    return Array.from(seen);
  }, [dayRecords, stagePrices]);

  /**
   * 新建行的产量录入方式继承（2026-11-11）：
   * 当日该岗位已切换为「各自产量」时，新增/批量生成的行自动打上 individual 标记，
   * 避免整组标记行被删光后新行「退回共享」导致工资口径错乱。
   */
  const inheritQtyShareMode = useCallback((position: string): QtyShareMode | undefined => {
    const posCfg = stagePrices.find(p => p.name === position);
    if (!posCfg || !isHardSharePosition(posCfg)) return undefined;
    return individualQtyKeys.has(makeQtyShareKey(year, month, day, position)) ? 'individual' : undefined;
  }, [stagePrices, individualQtyKeys, year, month, day]);

  /**
   * 「独立产量」小组 id 集合（2026-12-03 新增，2026-12-05 改为**按天**）
   *
   * 独立产量 = 每人行内录入自己的产量，工资 = 个人产量 × 单价（不按组产量均分）。
   * 只取**当前选中日期**的按天记录；没有记录的日期一律视为「共享产量」，
   * 因此切换只影响当天，历史日期口径不变。
   */
  const individualGroupIds = useMemo(() => {
    const set = new Set<string>();
    for (const g of p3Groups) {
      if (yieldModeOnDay(dayYieldModes, year, month, day, g.id) === 'individual') set.add(g.id);
    }
    return set;
  }, [p3Groups, dayYieldModes, year, month, day]);

  /**
   * 该行是否属于「独立产量」小组（第三阶段）
   *
   * 独立产量小组的行：产量即个人产量，卡片上的组产量只是合计展示，不参与均分。
   */
  const isIndividualGroupRow = useCallback(
    (r: { groupId?: string }): boolean => !!r.groupId && individualGroupIds.has(r.groupId),
    [individualGroupIds],
  );

  /**
   * 该行是否是「跟随型」派生岗位（上架机操作工等：组产量 = 其他小组当日合计）
   *
   * 2026-12-03：独立产量小组不参与派生——每个人的产量就是自己干的活，
   * 不存在「跟随其他小组合计」，因此独立产量小组里的上架机行按普通个人产量核算。
   */
  const isDerivedYieldRow = useCallback(
    (r: { groupId?: string; position: string }): boolean =>
      !isIndividualGroupRow(r)
      && isDerivedGroupYieldPosition(r.position, findPriceCfg(r.position)),
    [isIndividualGroupRow, findPriceCfg],
  );


  /**
   * 第三阶段：当日记录按小组拆分（2026-10-25 卡片式明细）
   *  - ordered：按配置顺序的全部小组（含尚未生成记录的组，便于先录组产量）
   *  - byGroup：小组 → 当日行；ungrouped：未挂小组的行（其他岗位）
   */
  const p3DayView = useMemo(() => {
    if (!isGroupStage) return null;
    const byGroup = new Map<string, IStagePieceworkRecord[]>();
    const ungrouped: IStagePieceworkRecord[] = [];
    for (const r of dayRecords) {
      if (r.groupId) {
        const arr = byGroup.get(r.groupId);
        if (arr) arr.push(r);
        else byGroup.set(r.groupId, [r]);
      } else {
        ungrouped.push(r);
      }
    }
    const ordered: IPhase3Group[] = [];
    const seen = new Set<string>();
    for (const g of p3Groups) {
      const hasRows = byGroup.has(g.id);
      const hasMembers = g.members.some(m => (m || '').trim());
      if (!hasRows && !hasMembers) continue;
      ordered.push(g);
      seen.add(g.id);
    }
    for (const id of byGroup.keys()) {
      /**
       * 记录所属小组已从「小组配置」里删除（2026-11-22）：
       * 旧实现命名为「未命名小组」，用户会误以为「删了还留着 / 又冒出一个新组」。
       * 现在明确标为「已删除的小组」，卡片上给出说明与「转为未分组」入口；
       * 记录与工资口径保持不变（仍按组产量分摊），绝不静默删除数据。
       */
      if (!seen.has(id)) ordered.push({ id, name: DELETED_GROUP_LABEL, members: [] });
    }
    return { ordered, byGroup, ungrouped };
  }, [isGroupStage, dayRecords, p3Groups]);

  /**
   * 第三阶段「当日阶段总量」（2026-11-14 需求）
   *
   *   - 总产量（袋）：全部非调休行产量归一到「袋」后求和。
   *     小组行的个人产量之和 === 组产量（均分时余数已分摊），所以不会重复计数；
   *   - 总工资（元）：全部非调休行当日工资之和（「② 不参与本人计件工资」的行已在上游归零）；
   *   - 当日平均每小时产值（元/小时·人）：总工资 ÷ 全部出勤人员出勤小时之和。
   *     出勤小时 = 8 + 加班（半天 4 + 加班；请假/调休/缺勤 = 0），未出勤者不进分子分母。
   *
   * 单位不是「袋/框」的岗位不计入袋口径（改在 skippedUnits 里提示），避免件/kg/架混算。
   */
  const p3StageDayTotal = useMemo(() => {
    if (!isPhase3Stage) return null;
    let bags = 0;
    let wage = 0;
    let skippedUnits = 0;
    /** 跟随型岗位（上架机等，产量=其他小组之和）的行数：计工资、不计总产量，避免重复计数 */
    let derivedRows = 0;
    for (const r of dayRecords) {
      if (r.isOnLeave) continue;
      // 2026-12-24：② 不参与本人计件工资（岗位 / 小组勾选）→ 当日总工资 / 每小时人均产值里按 0 计
      if (!isRecordExcludedFromPieceWage(r, prices, undefined, p3Groups)) {
        wage += Number(r.dailyWage) || 0;
      }
      /**
       * 总产量口径（2026-11-14 用户确认）：**只统计小组产量**。
       *  - 未分组记录（数据采集 / 上架记录 / 处理老菌皮…）不计入总产量；
       *  - 跟随型岗位（上架机操作员等，产量 = 其他小组合计）也不计入，
       *    否则同一批袋子会被算两遍。
       * 工资不区分：上面已按全部非调休行累加。
       */
      if (!r.groupId) continue;
      /**
       * 跟随型岗位（上架机）无论所在小组是共享还是独立产量，产量都与各小组是同一批袋子，
       * 一律不计入「总产量」，否则同一批袋子算两遍。
       */
      if (isDerivedGroupYieldPosition(r.position, findPriceCfg(r.position))) {
        derivedRows += 1;
        continue;
      }
      // 2026-11-14：小组行按录入口径折算成袋（2026-11-29：跟随本车间袋/框单位）
      const b = qtyToBags(r.quantity, groupRowEntryUnit(r), BAGS_PER_BASKET);
      if (b > 0) bags += b;
      else if ((Number(r.quantity) || 0) > 0) skippedUnits += 1;
    }
    /**
     * 2026-12-24：自定义小组分区是「每人 × 每岗位」各一行，
     * 算每小时人均产值时要按人合并，否则同一个人的出勤小时会被算多遍。
     */
    const perHourRows = (() => {
      if (!isCustomStageZoneKey(stageKey)) {
        return dayRecords
          .filter(r => !r.isOnLeave)
          .map(r => ({
            name: r.name,
            wage: isRecordExcludedFromPieceWage(r, prices, undefined, p3Groups) ? 0 : (Number(r.dailyWage) || 0),
          }));
      }
      const map = new Map<string, { name: string; wage: number }>();
      for (const r of dayRecords) {
        if (r.isOnLeave) continue;
        const nm = (r.name || '').trim();
        const key = r.memberId ? `m:${r.memberId}` : (nm ? `n:${nm}` : `r:${r.id}`);
        const w = isRecordExcludedFromPieceWage(r, prices, undefined, p3Groups) ? 0 : (Number(r.dailyWage) || 0);
        const hit = map.get(key);
        if (hit) hit.wage += w;
        else map.set(key, { name: r.name, wage: w });
      }
      return Array.from(map.values());
    })();
    const perHour = aggregateWagePerHour(perHourRows, personAttendHoursOf);
    return {
      bags: Number(bags.toFixed(2)),
      baskets: bagsToBaskets(bags, BAGS_PER_BASKET),
      wage: Number(wage.toFixed(2)),
      perHour: perHour.perHour,
      hours: perHour.hours,
      laborCount: perHour.laborCount,
      skippedUnits,
      derivedRows,
    };
  }, [isPhase3Stage, stageKey, dayRecords, personAttendHoursOf, findPriceCfg, groupRowEntryUnit, prices, p3Groups]);

  /**
   * 第三阶段「按小组 + 岗位去重」的袋数汇总（2026-12-18）
   *
   * 组产量在组内每行冗余同一份，所以「同组 + 同岗位」只能算一次：
   *  - 共享产量小组：取 `groupYield + groupSecondaryYield`（批次一 + 批次二）；
   *  - 独立产量小组：组产量只是展示值，改取该组该岗位各行个人产量之和；
   *  - 按录入口径折算成袋（岗位单位配成「框」时，卡片录入的是袋数）。
   *
   * 普工之和（每日默认产量）、叉车工数量（今日报废）共用这一份取数函数。
   */
  const sumGroupedPositionBags = useCallback((match: (position: string) => boolean): number => {
    const seen = new Set<string>();
    let bags = 0;
    for (const r of dayRecords) {
      if (r.isOnLeave || !r.groupId) continue;
      if (!match(r.position)) continue;
      const key = `${r.groupId}|${r.position}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const cfg = findPriceCfg(r.position);
      const total = individualGroupIds.has(r.groupId)
        ? dayRecords
            .filter(x => x.groupId === r.groupId && x.position === r.position && !x.isOnLeave)
            .reduce((s, x) => s + (Number(x.quantity) || 0), 0)
        : parseP3GroupYield(r.groupYield || 0, r.position) + parseP3GroupYield(r.groupSecondaryYield || 0, r.position);
      bags += qtyToBags(total, groupRowEntryUnit(r, cfg), BAGS_PER_BASKET);
    }
    return Math.round(bags);
  }, [dayRecords, individualGroupIds, findPriceCfg, groupRowEntryUnit]);

  /**
   * 第三阶段「搔菌普工计件袋数之和」（袋）
   *
   * 口径（2026-12-18 用户定案）：
   *  - **只统计岗位名精确等于「搔菌普工」的行**（`isScratchWorkerPosition`）。
   *    上架机操作员（上架，跟随型，产量=搔菌量）、搔菌叉车工（下架/转运）、喷水
   *    都是同一批袋子再数一遍，一律不计入；
   *  - 取数见 `sumGroupedPositionBags`（按「小组 + 岗位」去重、批次一 + 批次二、折袋）。
   *
   * 用途：工具栏「每日默认产量」只读展示；「一键录入上架产量」按此值写入上架机组；
   * 「搔菌比上架多/少 N 袋」的差额也按同一份求和结果计算（用户要求三处共用）。
   *
   * 注意：本值会写回持久化的「每日默认产量」（见下方 effect），未分组行的默认产量随之变化。
   */
  const p3GroupsYieldTotal = useMemo(
    () => (isPhase3Stage ? sumGroupedPositionBags(isScratchWorkerPosition) : 0),
    [isPhase3Stage, sumGroupedPositionBags],
  );

  /**
   * 「上架机操作员」当日组产量（袋，2026-11-14）
   *
   * 取派生岗位（isDerivedGroupYieldPosition：上架机 / 元·架共享等）的组产量，
   * 每个「小组 + 岗位」只取一次。用于和「总产量（各小组之和，不含上架机）」对比，
   * 把「默认产量」与「实际上架产量」的差异摆到明面上——正常应为 0。
   */
  const p3StandYield = useMemo(() => {
    if (!isPhase3Stage) return { total: 0, rowCount: 0, positions: [] as string[] };
    const seen = new Set<string>();
    const positions = new Set<string>();
    let bags = 0;
    let rowCount = 0;
    for (const r of dayRecords) {
      if (r.isOnLeave || !r.groupId) continue;
      if (!isDerivedYieldRow(r)) continue;
      rowCount += 1;
      /**
       * 2026-12-03：上架类岗位允许同一天挂在两个小组（都等于「所有成员总产量」），
       * 对比「总产量」时按岗位去重，避免同一批袋子算两遍。
       */
      if (seen.has(r.position)) continue;
      seen.add(r.position);
      positions.add(r.position);
      const total = parseP3GroupYield(r.groupYield || 0, r.position) + parseP3GroupYield(r.groupSecondaryYield || 0, r.position);
      bags += qtyToBags(total, groupRowEntryUnit(r, findPriceCfg(r.position)), BAGS_PER_BASKET);
    }
    return { total: Math.round(bags), rowCount, positions: Array.from(positions) };
  }, [isPhase3Stage, dayRecords, isDerivedYieldRow, findPriceCfg, groupRowEntryUnit]);

  /**
   * 第三阶段「搔菌叉车工」数量（袋，2026-12-18 用户口径）
   *
   * 叉车工单独挂一个小组、按组产量录入，取数与普工/上架同口径
   * （见 `sumGroupedPositionBags`：共享组取组产量 + 批次二，独立产量组取各行之和）。
   * 用途：页头「今日报废」= 本值 − 上架机操作员共享数量。
   */
  const p3ForkliftYield = useMemo(
    () => (isPhase3Stage ? sumGroupedPositionBags(isScratchForkliftPosition) : 0),
    [isPhase3Stage, sumGroupedPositionBags],
  );

  /**
   * 今日报废（袋，2026-12-18 用户口径）
   *
   * = 搔菌叉车工数量（其单独小组的组产量）− 上架机操作员的共享产量。
   * 结果为负时**如实显示负数**（不截断为 0），悬停里给出两个来源数量。
   */
  const p3ScrapBags = useMemo(
    () => (isPhase3Stage ? p3ForkliftYield - p3StandYield.total : 0),
    [isPhase3Stage, p3ForkliftYield, p3StandYield.total],
  );

  /**
   * 第三阶段「班/组长当日工资」（2026-11-14 需求）
   *
   * 口径与「工资核算总表 第 14 列」「月度计件预览总表-班组长行」完全一致（同一个纯函数）：
   *   本人当日工资 = 本人所属部门（阶段）当日计件员工平均工资 × 系数
   *   前提：本人当日考勤为出勤/半天，否则当日为 0。
   * 系数与名单在「岗位/单价设置 → 班/组长设置」维护（loadTeamLeaderSettings）。
   *
   * 注意：这部分金额**不并入**上面的「总工资」（那是人员计件工资合计），
   * 单独一行展示，避免把班组长工资重复算进「元/小时·人」的分母口径里。
   */
  const p3LeaderDay = useMemo(() => {
    const empty = { total: 0, items: [] as Array<{ name: string; role: string; coef: number; wage: number }> };
    if (!isPhase3Stage) return empty;
    const teamLeader = loadTeamLeaderSettings();
    // 2026-12-08：临时班/组长也算班组长工资，别因为固定名单为空就整块不显示
    const temporaryLeader = loadTemporaryLeaderSettings();
    const hasTempThisStage = temporaryLeaderEntriesOfMonth(temporaryLeader, year, month)
      .some(te => (te.entry.department || '').trim() === '三阶段');
    if (
      teamLeader.monitor.leaders.length === 0 &&
      teamLeader.groupLeader.leaders.length === 0 &&
      !hasTempThisStage
    ) return empty;
    const rows = computeLeaderRows({
      stageKey, year, month,
      employees, attendanceRecords, records, teamLeader, prices, temporaryLeader,
    });
    const items = rows
      .map(r => ({
        name: r.name,
        role: r.role,
        coef: r.coefficient
          ?? (r.role === '班长' ? teamLeader.monitor.coefficient : teamLeader.groupLeader.coefficient),
        wage: r.dailyWage.get(day) ?? 0,
      }))
      .filter(i => i.wage > 0);
    return { total: Number(items.reduce((s, i) => s + i.wage, 0).toFixed(2)), items };
  }, [isPhase3Stage, stageKey, year, month, day, employees, attendanceRecords, records, prices]);

  /**
   * 当日计件平均工资（2026-11-22 新增标识）
   *
   * 口径与「班/组长工资」的基数完全一致（teamLeaderWage.calcLeaderWageMonthly）：
   *   当日计件平均工资 = 当日该阶段计件工资合计 ÷ 当日计件人数（按姓名去重）
   *   - 调休行、外包人员不进分子分母；
   *   - 勾选「① 不参与班组长每日平均值」的岗位/小组，分子分母都排除；
   *   - 勾选「② 不参与本人计件工资」的行工资已为 0，照常计入分母。
   * 用途：页面上直接给出「班组长工资 = 本值 × 系数」的基数，便于当场核对。
   */
  const dayPieceAvg = useMemo(() => {
    /**
     * 2026-12-09：班/组长本人不进基数（固定整月、临时仅任职日），
     * 与「月度计件预览总表 / 总工资核算 第 14 列」同一口径，
     * 保证标识旁边的「班组长工资 = 本值 × 系数」对得上。
     */
    const leaderExclusion = buildLeaderBaseExclusions({
      year, month, employees,
      teamLeader: loadTeamLeaderSettings(),
      temporaryLeader: loadTemporaryLeaderSettings(),
    }).get(stageKey);
    const res = calcDayPieceAverage({
      records: dayRecords,
      year, month, day,
      isExcludedFromAvg: (r) => isRecordExcludedFromLeaderAvg(
        r, prices, undefined, isPhase3Stage ? p3Groups : undefined,
      ),
      leaderExclusion,
    });
    return { wage: res.wage, count: res.count, avg: res.perCapita };
  }, [dayRecords, year, month, day, prices, isPhase3Stage, p3Groups, employees, stageKey]);

  /**
   * 录入某个小组（某岗位）的「组产量」→ 组内按非调休人数均分个人产量，并立即重算工资。
   *
   * 口径（2026-10-25 立，2026-11-14 加「提前下班」两批次）：
   *  - 批次一 `groupYield`（下班前）：组内非调休人员**全员**均分，提前下班的人照拿；
   *  - 批次二 `groupSecondaryYield`（下班后）：只分给**未提前下班**的人（与鲜菇采收同口径）；
   *  - 个人产量 = 批一 ÷ N + (未提前下班 ? 批二 ÷ M : 0)，工资 = 个人产量 × 岗位单价。
   */
  const applyGroupYield = useCallback((
    groupId: string,
    position: string,
    rawYield: number,
    kind: 'primary' | 'secondary' = 'primary',
    opts?: {
      /** 只重算均分与工资，不改「跟随其他小组合计」状态（加人时使用，2026-11-14） */
      preserveDerived?: boolean;
    },
  ) => {
    /**
     * 独立产量小组（2026-12-03）：组产量只是各行产量的合计展示，
     * 任何「写组产量 → 均分」的入口在这里一律不生效，避免把个人产量冲掉。
     */
    if (individualGroupIds.has(groupId)) return;
    // 2026-12-30：喷水产量允许 1 位小数，其余第三阶段岗位仍取整
    const total = parseP3GroupYield(rawYield, position);
    setRecords(prev => {
      const rows = prev
        .filter(r =>
          r.stageKey === stageKey && r.year === year && r.month === month && r.day === day
          && r.groupId === groupId && (!position || r.position === position),
        )
        .sort((a, b) => a.seq - b.seq);
      if (rows.length === 0) return prev;
      const base = rows[0];
      const primary = kind === 'primary' ? total : parseP3GroupYield(base.groupYield || 0, position);
      const secondary = kind === 'secondary' ? total : parseP3GroupYield(base.groupSecondaryYield || 0, position);
      const stagePriceList = prices[stageKey] || [];
      const posCfg = stagePriceList.find(p => p.name === position);
      /**
       * 录入口径（2026-11-14 修正，2026-11-29 支持框/袋切换）：
       * 卡片录入的值就是「行单位」的数量；工资计算里再自动 袋→框 换算。
       */
      const entryUnit = groupRowEntryUnit(base, posCfg);
      // 2026-11-12：整数单位（袋/架/箱/件）产量按「商 + 余数」均分；
      // 小数单位按「分」均分，两者合计都与组产量严格一致。
      // 2026-11-14：两批次（下班前全员 / 下班后仅未提前下班）分别均分后相加。
      const { qtyById, rawQtyById } = splitGroupYieldTwoBatch({
        primary,
        secondary,
        rows,
        integerUnit: isYieldIntegerUnit(entryUnit, position),
        // 2026-12-24：自定义计件区（如烘干包装）对齐鲜菇采收，按人数等额小数均分，不按整数商余分
        evenDecimal: isCustomStageZoneKey(stageKey),
      });
      // 未取整金额先汇总，再按「分」守恒分摊：Σ 各行工资 === round2(组产量 × 单价)
      const entries = rows.filter(r => !r.isOnLeave).map(r => ({
        row: r,
        key: 'group',
        raw: calcDailyWageRaw(
          rawQtyById.get(r.id) ?? qtyById.get(r.id) ?? 0, r.position, stageKey, prices, entryUnit,
          rowPriceOverride(r, stagePriceList.find(p => p.name === r.position)),
        ),
      }));
      const wageById = allocateWageCents(entries);
      let changed = false;
      const next = prev.map(r => {
        if (!(r.stageKey === stageKey && r.year === year && r.month === month && r.day === day
          && r.groupId === groupId && (!position || r.position === position))) {
          return r;
        }
        const quantity = r.isOnLeave ? 0 : (qtyById.get(r.id) ?? 0);
        const wage = r.isOnLeave ? 0 : (wageById.get(r.id) ?? 0);
        if (r.groupYield !== primary || (r.groupSecondaryYield || 0) !== secondary
          || Math.abs(r.quantity - quantity) > 0.004 || Math.abs(r.dailyWage - wage) > 0.004
          || (kind === 'primary' && !opts?.preserveDerived && r.groupYieldManual !== true)) {
          changed = true;
          return {
            ...r,
            groupYield: primary,
            groupSecondaryYield: secondary,
            // 人工修正批次一 → 固化，不再跟随「其他小组合计产量」（2026-11-14）
            // preserveDerived：加人触发的重算不改跟随状态（2026-11-14）
            ...(kind === 'primary' && !opts?.preserveDerived ? { groupYieldManual: true } : {}),
            quantity,
            dailyWage: wage,
          };
        }
        return r;
      });
      return changed ? next : prev;
    });
  }, [stageKey, year, month, day, prices, setRecords, groupRowEntryUnit, individualGroupIds]);

  /**
   * 小组卡片内「加人」（2026-11-14，对齐鲜菇采收计件的「加人」按钮）
   *
   * 在已展示的小组卡片里直接插一行，让这个人参与当天的组产量均分；
   * **不改**小组配置里的默认组员名单（配置名单只决定每天自动带出谁）。
   * 岗位取该组当日已有行的岗位（多岗位小组取第一行），单位取录入口径（框→袋）。
   */
  const appendRowToP3Group = useCallback((groupId: string) => {
    if (!isGroupStage) return;
    const group = p3Groups.find(g => g.id === groupId);
    if (!group) return;
    const groupRows = dayRecords.filter(r => r.groupId === groupId);
    const customZone = isCustomStageZoneKey(stageKey);
    const pricePositions = resolveGroupPositions(group);
    const position = (customZone ? pricePositions[0] : groupRows[0]?.position) || pricePositions[0];
    if (!position) {
      toast.info(customZone
        ? '该分区还没有配置岗位：请先在「岗位/单价设置」里添加岗位'
        : '该小组还没有配置岗位：请先在小组配置里勾选岗位');
      return;
    }
    const base = groupRows.find(r => r.position === position);
    let seq = (dayRecords.length > 0 ? Math.max(...dayRecords.map(r => r.seq)) : 0) + 1;
    const memberId = `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    /** 自定义小组分区（2026-12-24）：加人 = 该成员在当前岗位设置的全部岗位各加一行，按人合并显示 */
    const targetPositions = customZone ? pricePositions : [position];
    const newRows: IStagePieceworkRecord[] = targetPositions.map((pos, idx) => {
      const baseRow = groupRows.find(r => r.position === pos) || (pos === position ? base : undefined);
      const entryUnit = groupEntryUnit(findPriceCfg(pos)?.unit, stageUnit);
      return {
        id: `sp-p3a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${idx}`,
        stageKey, year, month, day, seq: seq + idx,
        name: '',
        position: pos,
        quantity: 0,
        unit: entryUnit,
        dailyWage: 0,
        isOnLeave: false,
        isSubstitute: false,
        groupId,
        groupYield: baseRow?.groupYield || 0,
        groupSecondaryYield: baseRow?.groupSecondaryYield || 0,
        earlyLeave: false,
        ...(customZone ? { memberId } : {}),
        ...(baseRow?.groupYieldManual ? { groupYieldManual: true as const } : {}),
      };
    });
    setRecords(prev => [...prev, ...newRows]);
    // 组产量已有值时立即按「人数 +1」重新均分；不改派生岗位的「跟随合计」状态
    if (customZone) {
      for (const pos of targetPositions) {
        const sample = groupRows.find(r => r.position === pos);
        const gy = sample?.groupYield || 0;
        const gy2 = sample?.groupSecondaryYield || 0;
        if (gy > 0) applyGroupYield(groupId, pos, gy, 'primary', { preserveDerived: true });
        if (gy2 > 0) applyGroupYield(groupId, pos, gy2, 'secondary', { preserveDerived: true });
      }
    } else {
      const gy = base?.groupYield || 0;
      if (gy > 0) applyGroupYield(groupId, position, gy, 'primary', { preserveDerived: true });
    }
    toast.success(`已在「${group.name}」加一行：填好姓名即可参与当日分产量`);
  }, [
    isGroupStage, p3Groups, dayRecords, resolveGroupPositions, findPriceCfg,
    stageKey, year, month, day, setRecords, applyGroupYield, stageUnit,
  ]);

  /**
   * 生成本组当日记录（2026-11-14，对齐鲜菇采收计件的同名按钮）
   *
   * 只针对这一组：按「小组配置的默认组员 × 该组启用岗位」建行，
   * 严格口径复用 classifyStageDayWorker（离职 / 当日调休请假缺勤 / 当日无考勤 / 已在当日出现的都跳过）。
   * 行产量置 0，等卡片上的「组产量」录入后由均分逻辑回填。
   */
  const generateGroupDayP3 = useCallback((groupId: string) => {
    if (!isGroupStage) return;
    const group = p3Groups.find(g => g.id === groupId);
    if (!group) return;
    const positions = resolveGroupPositions(group);
    if (positions.length === 0) {
      toast.info(isCustomStageZoneKey(stageKey)
        ? '该分区还没有配置岗位：请先在「岗位/单价设置」里添加岗位'
        : '该小组还没有配置岗位：请先在小组配置里勾选岗位');
      return;
    }
    const existing = dayRecords.filter(r => r.groupId === groupId);
    if (existing.length > 0) {
      toast.info(`${group.name} 当日已有记录，未重新生成（如需按考勤刷新请先「清空本组成果」）`);
      return;
    }
    const members = group.members.map(m => (m || '').trim()).filter(Boolean);
    if (members.length === 0) {
      toast.info('该小组还没有默认组员：请先「添加组员」配置，或用卡片上的「加人」直接加一行');
      return;
    }

    const taken = new Set(dayRecords.map(r => (r.name || '').trim()).filter(Boolean));
    /**
     * 本组当日已有的姓名（2026-12-03）
     *
     * 上架类岗位允许同一天挂在两个小组：同一个人可能既在一组上架、又在二组上架，
     * 因此这类岗位只做「组内防重」，不因「当日别的小组已有同名」跳过。
     */
    const takenInGroup = new Set(
      dayRecords.filter(r => r.groupId === groupId).map(r => (r.name || '').trim()).filter(Boolean),
    );
    let seq = dayRecords.length > 0 ? Math.max(...dayRecords.map(r => r.seq)) : 0;
    const adds: IStagePieceworkRecord[] = [];
    const skipNames: string[] = [];
    const customZone = isCustomStageZoneKey(stageKey);

    if (customZone) {
      /**
       * 自定义小组分区（2026-12-24，对齐鲜菇采收计件小组）：
       * 按「每个成员 × 每个启用岗位」各生成一行，同一成员的多行共用一个 memberId，
       * 界面上按人合并显示成一行（每个岗位一列，首行录组产量、其余显示人均分摊）。
       * 同一成员只按姓名防重一次，不会因为第二个岗位又被 taken 拦住。
       */
      for (const nm of members) {
        const cls = classifyStageDayWorker({
          name: nm, employees, attendanceRecords, year, month, day,
          takenNames: taken,
        });
        if (cls.kind === 'skip') { skipNames.push(nm); continue; }
        taken.add(nm);
        takenInGroup.add(nm);
        const memberId = `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        for (const pos of positions) {
          const entryUnit = groupEntryUnit(findPriceCfg(pos)?.unit, stageUnit);
          seq += 1;
          adds.push({
            id: `sp-p3g-${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${seq}`,
            stageKey, year, month, day, seq,
            name: nm,
            position: pos,
            quantity: 0,
            unit: entryUnit,
            dailyWage: 0,
            isOnLeave: false,
            isSubstitute: false,
            groupId,
            groupYield: 0,
            groupSecondaryYield: 0,
            earlyLeave: false,
            memberId,
          });
        }
      }
    } else {
      for (const pos of positions) {
        const entryUnit = groupEntryUnit(findPriceCfg(pos)?.unit, stageUnit);
        const crossGroupAllowed = isDerivedGroupYieldPosition(pos, findPriceCfg(pos));
        for (const nm of members) {
          const cls = classifyStageDayWorker({
            name: nm, employees, attendanceRecords, year, month, day,
            takenNames: crossGroupAllowed ? takenInGroup : taken,
          });
          if (cls.kind === 'skip') { skipNames.push(nm); continue; }
          taken.add(nm); // 组内 / 跨岗位防重
          takenInGroup.add(nm);
          seq += 1;
          adds.push({
            id: `sp-p3g-${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${seq}`,
            stageKey, year, month, day, seq,
            name: nm,
            position: pos,
            quantity: 0,
            unit: entryUnit,
            dailyWage: 0,
            isOnLeave: false,
            isSubstitute: false,
            groupId,
            groupYield: 0,
            groupSecondaryYield: 0,
            earlyLeave: false,
          });
        }
      }
    }

    if (adds.length === 0) {
      toast.info(`没有可生成的人员${skipNames.length > 0 ? `（已离职/调休/缺勤/无考勤/已存在：${skipNames.join('、')}）` : ''}`);
      return;
    }
    setRecords(prev => [...prev, ...adds]);
    toast.success(`已在「${group.name}」生成 ${adds.length} 行${skipNames.length > 0 ? `，跳过 ${skipNames.length} 人` : ''}`);
  }, [
    isGroupStage, p3Groups, resolveGroupPositions, dayRecords, employees, attendanceRecords,
    year, month, day, stageKey, setRecords, findPriceCfg, stageUnit,
  ]);

  /** 清空本组成果（2026-11-14）：删掉该组当日的全部行（产量与工资一并清掉，点一下即执行） */
  const clearGroupDayP3 = useCallback((groupId: string) => {
    if (!isGroupStage) return;
    const group = p3Groups.find(g => g.id === groupId);
    const rows = dayRecords.filter(r => r.groupId === groupId);
    if (rows.length === 0) return;
    const label = group?.name || '该小组';
    setRecords(prev => prev.filter(r => !(r.groupId === groupId
      && r.stageKey === stageKey && r.year === year && r.month === month && r.day === day)));
    toast.success(`已清空「${label}」当日 ${rows.length} 行记录`);
  }, [isGroupStage, p3Groups, dayRecords, stageKey, year, month, day, setRecords]);

  /**
   * 自定义小组分区：自动补齐「每人 × 每个岗位」的行 + 回填 memberId（2026-12-24 修正）
   *
   * 背景：升级前生成的行每人只有第一岗位一行；之后在「岗位/单价设置」里新增岗位也不会有对应行，
   * 导致明细表缺列、组产量无处可录、当日工资合计算不全。
   * 现在只要当天已有记录，就按当前岗位设置把每位成员缺的岗位行补上（产量 0、显示为 0），
   * 并把旧数据按人补上稳定的 memberId（改名不再丢焦点、各岗位始终算同一个人）。
   * 只处理共享产量小组；独立产量仍用原逐行录入表。
   */
  useEffect(() => {
    if (!isGroupStage || !isCustomStageZoneKey(stageKey) || !p3DayView) return;
    const positions = stagePrices.map(p => (p.name || '').trim()).filter(Boolean);
    if (positions.length === 0) return;
    const sharedGroups = p3DayView.ordered.filter(g => !individualGroupIds.has(g.id));
    const needsWork = sharedGroups.some(g => {
      const rows = p3DayView.byGroup.get(g.id) || [];
      if (rows.length === 0) return false;
      return buildGroupMemberEntries(rows).some(m =>
        !m.rows[0].memberId || positions.some(pos => !m.rows.some(r => r.position === pos)));
    });
    if (!needsWork) return;

    /** 补齐后需要按原组产量重新均分的「组 + 岗位」（仅当该岗位本来已有组产量） */
    const resplit: Array<{ groupId: string; pos: string; primary: number; secondary: number }> = [];

    setRecords(prev => {
      const dayRows = prev.filter(r => r.stageKey === stageKey && r.year === year && r.month === month && r.day === day);
      const byGroup = new Map<string, IStagePieceworkRecord[]>();
      for (const r of dayRows) {
        if (!r.groupId) continue;
        const arr = byGroup.get(r.groupId);
        if (arr) arr.push(r);
        else byGroup.set(r.groupId, [r]);
      }
      let seq = dayRows.length > 0 ? Math.max(...dayRows.map(r => r.seq)) : 0;
      const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const adds: IStagePieceworkRecord[] = [];
      const memberPatches = new Map<string, string>();
      const resplitKeys = new Set<string>();
      let midSeq = 0;
      for (const g of sharedGroups) {
        const rows = byGroup.get(g.id);
        if (!rows || rows.length === 0) continue;
        for (const m of buildGroupMemberEntries(rows)) {
          let memberId = m.rows[0].memberId;
          if (!memberId) {
            midSeq += 1;
            memberId = `m-${stamp}-${midSeq}`;
            for (const r of m.rows) memberPatches.set(r.id, memberId);
          }
          const havePositions = new Set(m.rows.map(r => r.position));
          for (const pos of positions) {
            if (havePositions.has(pos)) continue;
            seq += 1;
            adds.push({
              id: `sp-p3m-${stamp}-${seq}`,
              stageKey, year, month, day, seq,
              name: m.name,
              position: pos,
              quantity: 0,
              unit: groupEntryUnit(findPriceCfg(pos)?.unit, stageUnit),
              dailyWage: 0,
              isOnLeave: false,
              isSubstitute: false,
              groupId: g.id,
              groupYield: 0,
              groupSecondaryYield: 0,
              earlyLeave: false,
              memberId,
            });
            const sample = rows.find(r => r.position === pos);
            const primary = Math.max(0, sample?.groupYield || 0);
            const secondary = Math.max(0, sample?.groupSecondaryYield || 0);
            if (primary > 0 || secondary > 0) {
              const k = `${g.id}|||${pos}`;
              if (!resplitKeys.has(k)) {
                resplitKeys.add(k);
                resplit.push({ groupId: g.id, pos, primary, secondary });
              }
            }
          }
        }
      }
      if (adds.length === 0 && memberPatches.size === 0) return prev;
      const patched = memberPatches.size === 0
        ? prev
        : prev.map(r => {
            const mid = memberPatches.get(r.id);
            return mid ? { ...r, memberId: mid } : r;
          });
      return [...patched, ...adds];
    });

    // 补齐行后人数变化，按原组产量重新均分（下一帧 updater 会拿到刚补的行）
    for (const y of resplit) {
      if (y.primary > 0) applyGroupYield(y.groupId, y.pos, y.primary, 'primary', { preserveDerived: true });
      if (y.secondary > 0) applyGroupYield(y.groupId, y.pos, y.secondary, 'secondary', { preserveDerived: true });
    }
  }, [
    isGroupStage, stageKey, year, month, day, p3DayView, individualGroupIds,
    stagePrices, findPriceCfg, stageUnit, setRecords, applyGroupYield,
  ]);

  /**
   * 自定义小组分区（如「烘干包装计件」）的当日明细表（2026-12-24）
   *
   * 格式、输入、计算方式与鲜菇采收计件小组对齐：
   *  - 一人一行，每个启用岗位各占一列（产量）＋一列「记录（提前下班）」；
   *  - 每个岗位首个成员那行可输入组产量，其余成员显示人均分摊值；
   *  - 当日计件工资合计 = 该人各岗位行工资之和；操作列删除该人（含各岗位行）。
   * 计算复用 applyGroupYield（按非调休人数均分、两批次、按分守恒），与卡片口径一致。
   */
  const renderCustomGroupHarvestTable = useCallback((
    g: IPhase3Group,
    rows: IStagePieceworkRecord[],
    positions: string[],
  ) => {
    const members = buildGroupMemberEntries(rows);
    const visiblePositionSet = new Set(positions);
    /** 与鲜菇采收计件小组同口径：② 不参与本人计件工资（组级或岗位级）显示 0 */
    const displayWageOf = (r: IStagePieceworkRecord): number =>
      (g.excludePieceWage || isRecordExcludedFromPieceWage(r, prices))
        ? 0
        : (Number(r.dailyWage) || 0);
    const updateMemberRows = (m: IGroupMemberEntry, patch: Partial<IStagePieceworkRecord>) => {
      const ids = new Set(m.rows.map(r => r.id));
      setRecords(prev => prev.map(r => (ids.has(r.id) ? { ...r, ...patch } : r)));
    };
    const deleteMember = (m: IGroupMemberEntry) => {
      const ids = new Set(m.rows.map(r => r.id));
      const saved = m.rows.map(r => ({
        position: r.position,
        primary: toNonNegativeInt(r.groupYield || 0),
        secondary: toNonNegativeInt(r.groupSecondaryYield || 0),
      }));
      setRecords(prev => prev.filter(r => !ids.has(r.id)));
      // 人数变化后按剩余组产量重新均分（不改派生岗位的跟随状态）
      for (const y of saved) {
        if (y.primary > 0) applyGroupYield(g.id, y.position, y.primary, 'primary', { preserveDerived: true });
        if (y.secondary > 0) applyGroupYield(g.id, y.position, y.secondary, 'secondary', { preserveDerived: true });
      }
    };
    return (
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-center">序号</TableHead>
              <TableHead className="text-center">组别</TableHead>
              <TableHead className="text-center">姓名</TableHead>
              {positions.map(pos => {
                const sample = rows.find(r => r.position === pos);
                const cfgUnit = sample?.unit || findPriceCfg(pos)?.unit || '袋';
                const unit = groupEntryUnit(cfgUnit, stageUnit);
                const spec = findPriceCfg(pos)?.specKgPerPiece ?? 0;
                return (
                  <Fragment key={pos}>
                    <TableHead className="text-center">
                      {pos}（{unit === '件' && spec > 0 ? `${spec}kg/件` : unit}）
                    </TableHead>
                    <TableHead
                      className="text-center"
                      title={`提前下班：勾选后该员工照拿「${pos}」批次一（下班前）产量，但不参与批次二（下班后）产量分摊`}
                    >
                      {pos}记录
                      <div className="text-2xs font-normal text-muted-foreground">提前下班</div>
                    </TableHead>
                  </Fragment>
                );
              })}
              <TableHead className="text-center">当日计件工资合计(元)</TableHead>
              <TableHead className="text-center">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {members.map((m, idx) => {
              // 当日计件工资合计：只汇总当前岗位设置里的岗位行（与表头列一致），按已保存的当日工资相加
              const memberWage = m.rows.reduce(
                (s, r) => s + ((!r.isOnLeave && visiblePositionSet.has(r.position)) ? displayWageOf(r) : 0),
                0,
              );
              return (
                <TableRow key={m.key} className="border-b border-border/40">
                  <TableCell className="text-center text-muted-foreground">{idx + 1}</TableCell>
                  <TableCell className="text-center text-xs font-semibold text-info whitespace-nowrap">{g.name}</TableCell>
                  <TableCell className="[&_input]:text-center">
                    <NameInput
                      value={m.name}
                      employeeNames={activeEmployeeNames}
                      onChange={v => updateMemberRows(m, { name: v })}
                      placeholder="姓名"
                    />
                  </TableCell>
                  {positions.map(pos => {
                    const posRows = rows.filter(r => r.position === pos);
                    const posPresent = posRows.filter(r => !r.isOnLeave);
                    const divisor = Math.max(1, posPresent.length);
                    const posYield = Math.max(0, posRows[0]?.groupYield || 0);
                    const posSecondary = Math.max(0, posRows[0]?.groupSecondaryYield || 0);
                    /** 单位以当前「岗位/单价设置」为准（设置里改了单位/新增岗位，列头和人均立即跟着变） */
                    const cfgUnit = findPriceCfg(pos)?.unit || posRows[0]?.unit || '袋';
                    const posUnit: PieceworkUnit = cfgUnit === '袋' || cfgUnit === '框'
                      ? cfgUnit
                      : groupEntryUnit(cfgUnit, stageUnit);
                    const perCapita = posYield / divisor;
                    const perCapitaText = `${Number(perCapita.toFixed(2))}${posUnit}`;
                    const row = m.rows.find(r => r.position === pos);
                    /** 首行录组产量：优先取已有该岗位行的第一人；该岗位刚新增还没行时也允许第一位成员先录入 */
                    const editorMember = members.find(mm => mm.rows.some(r => r.position === pos)) || members[0];
                    const isEditor = !!editorMember && editorMember.key === m.key;
                    const hasEarly = posRows.some(r => r.earlyLeave);
                    return (
                      <Fragment key={pos}>
                        <TableCell className="text-center">
                          {isEditor ? (
                            <>
                              <ZeroQtyInput
                                name={`custom-group-yield-${g.id}-${pos}`}
                                aria-label={`${g.name} ${pos}组产量`}
                                inputMode="numeric"
                                min={0}
                                step={1}
                                value={posYield}
                                onValueChange={v => applyGroupYield(g.id, pos, v)}
                                parse={raw => Math.max(0, Math.floor(Number(raw) || 0))}
                                onKeyDown={e => {
                                  if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(e.key)) e.preventDefault();
                                  blockNonIntegerKey(e);
                                }}
                                onWheel={e => { (e.target as HTMLInputElement).blur(); }}
                                className="h-7 w-full max-w-[110px] mx-auto text-xs text-center [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                                placeholder={hasEarly ? '下班前' : '0'}
                                title={hasEarly
                                  ? `${g.name}：批次一（下班前）组产量（${posUnit}），按组内 ${divisor} 名非调休人员均分，提前下班的人照拿；个人产量 = 下班前产量 ÷ ${divisor}`
                                  : `${g.name}：组产量为人工录入的非负整数（${posUnit}），按组内 ${divisor} 名非调休人员均分（个人产量 = 组产量 ÷ ${divisor}），工资 = 个人产量 × 岗位单价`}
                              />
                              <div className="text-2xs text-muted-foreground">{perCapitaText}</div>
                            </>
                          ) : row ? (
                            <span className="text-muted-foreground text-2xs">{perCapitaText}</span>
                          ) : (
                            <span className="text-muted-foreground/50 text-2xs" />
                          )}
                        </TableCell>
                        <TableCell className="text-center">
                          <Checkbox
                            checked={row?.earlyLeave === true}
                            disabled={!row || row.isOnLeave || (posYield <= 0 && posSecondary <= 0)}
                            onCheckedChange={v => {
                              if (!row) return;
                              const nextVal = v === true;
                              setRecords(prev => prev.map(x => (x.id === row.id ? { ...x, earlyLeave: nextVal } : x)));
                              applyGroupYield(g.id, pos, posYield, 'primary', { preserveDerived: true });
                            }}
                            aria-label={`${m.name || '未填姓名'}${pos}记录（提前下班）`}
                            title="勾选 = 该员工在本岗位提前下班：照拿批次一（下班前）产量，不参与批次二（下班后）分摊"
                          />
                        </TableCell>
                      </Fragment>
                    );
                  })}
                  <TableCell className="text-center font-semibold text-primary">
                    {memberWage.toFixed(2)}
                  </TableCell>
                  <TableCell className="text-center">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6"
                      onClick={() => deleteMember(m)}
                      title="删除这个人（含其在本组各岗位的行）"
                    >
                      <Trash2 className="size-3 text-destructive" />
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    );
  }, [setRecords, applyGroupYield, activeEmployeeNames, findPriceCfg, stageUnit, prices]);

  /** 打开组别配置 */
  const openP3GroupDialog = useCallback(() => {
    setP3EditGroups(p3Groups.map(g => ({ ...g, members: [...g.members] })));
    setP3GroupDialogOpen(true);
  }, [p3Groups]);

  /** 添加组员弹窗 */
  const openP3AddMember = useCallback((groupId: string) => {
    setP3AddMemberGroupId(groupId);
    setP3MemberPick('');
    setP3AddMemberOpen(true);
  }, []);

  /**
   * 把人员加入当前小组（2026-11-22 修复「加不上」）
   *
   * 小组配置弹窗编辑的是临时副本 `p3EditGroups`（点「保存」才提交），
   * 而上一版把「添加组员」写进了外层 `p3Groups`：
   *   ① 弹窗内 chips 渲染的是 `p3EditGroups` → 点了名字界面毫无变化（看起来「加不上」）；
   *   ② 点「保存」时 `setP3Groups(p3EditGroups)` 又把它覆盖回去 → 刚加的组员直接丢失。
   * 现在**两边同时写**：chips 立刻出现（编辑态可见），`p3Groups` 的持久化 effect 也同步落盘，
   * 即使点「取消」也不会丢人。组员人数不限（2026-12-20 去掉每组 4 人上限）；重名直接拦截。
   */
  const addP3Member = useCallback((name: string) => {
    const nm = name.trim();
    const gid = p3AddMemberGroupId;
    if (!nm || !gid) return;
    // 前置校验放在 updater 外：StrictMode 下 updater 可能执行两次，里面 toast 会重复弹
    const current = p3EditGroups.find(g => g.id === gid) ?? p3Groups.find(g => g.id === gid);
    const probe = addMemberToGroup(current ? [current] : [], gid, nm);
    if (!probe.changed) {
      toast.warning(probe.reason === 'duplicate'
        ? '该组员已在当前小组'
        : '小组不存在，请重新打开「小组配置」');
      return;
    }
    setP3EditGroups(prev => addMemberToGroup(prev, gid, nm).groups);
    setP3Groups(prev => addMemberToGroup(prev, gid, nm).groups);
    setP3MemberPick('');
  }, [p3AddMemberGroupId, p3EditGroups, p3Groups]);

  /** 从小组移除组员（同样双写：编辑副本立即反映，落盘同步） */
  const removeP3Member = useCallback((groupId: string, name: string) => {
    setP3EditGroups(prev => removeMemberFromGroup(prev, groupId, name));
    setP3Groups(prev => removeMemberFromGroup(prev, groupId, name));
  }, []);

  /**
   * 一键录入上架产量（2026-11-14；2026-12-18 口径改为「搔菌普工计件袋数之和」）
   *
   * 把「搔菌普工计件袋数之和」一次性写进「上架机操作员」小组的组产量。
   * 识别口径：小组岗位名含「上架」优先，其次小组名含「上架」。
   * 写入后该组视为人工值（groupYieldManual=true），不再自动跟随其他小组，
   * 便于个别日手工修正；需要重新按合计覆盖时再点一次即可。
   */
  const handleFillStandYield = useCallback(() => {
    if (!isPhase3Stage) return;
    const groupsWithPos = p3Groups.map(g => ({ g, positions: resolveGroupPositions(g) }));
    /**
     * 2026-12-03：上架类岗位允许同一天挂在两个小组 → 这里把**所有**上架小组一起填，
     * 而不是只填第一个（否则第二组永远拿不到合计值）。
     */
    const targets = groupsWithPos
      .map(item => ({ ...item, pos: item.positions.find(p => /上架/.test(p)) }))
      .filter(item => !!item.pos);
    if (targets.length === 0) {
      toast.info('未找到「上架机操作员」小组：请先在「小组配置」里新建该小组并勾选上架岗位');
      return;
    }
    const filled: string[] = [];
    let skippedNote = '';
    for (const target of targets) {
      const pos = target.pos as string;
      const hasRows = dayRecords.some(r => r.groupId === target.g.id && r.position === pos);
      if (!hasRows) {
        skippedNote += `「${target.g.name}」当日还没有记录；`;
        continue;
      }
      if (individualGroupIds.has(target.g.id)) {
        skippedNote += `「${target.g.name}」本日是独立产量小组，需逐人录入；`;
        continue;
      }
      // 合计值按「袋」统计；目标小组若按「框」录入，先折算成框数再写入
      const targetRow = dayRecords.find(r => r.groupId === target.g.id && r.position === pos);
      const targetUnit = targetRow ? groupRowEntryUnit(targetRow, findPriceCfg(pos)) : stageUnit;
      const fillValue = targetUnit === '框'
        ? Math.round(p3GroupsYieldTotal / BAGS_PER_BASKET)
        : p3GroupsYieldTotal;
      applyGroupYield(target.g.id, pos, fillValue);
      filled.push(target.g.name);
    }
    if (filled.length === 0) {
      toast.info(skippedNote || '该小组当日还没有记录：请先点「一键生成当日记录」，再录上架产量');
      return;
    }
    if (p3GroupsYieldTotal <= 0) {
      toast.info('当日还没有「搔菌普工」的组产量，先在搔菌小组卡片里录入组产量');
      return;
    }
    toast.success(`已把搔菌普工计件袋数之和 ${p3GroupsYieldTotal} 袋录入「${filled.join('、')}」的组产量${skippedNote ? `（${skippedNote.replace(/；$/, '')}）` : ''}`);
  }, [isPhase3Stage, p3Groups, resolveGroupPositions, dayRecords, applyGroupYield, p3GroupsYieldTotal, groupRowEntryUnit, findPriceCfg, stageUnit]);

  /** 保存组别配置 */
  const saveP3Groups = useCallback(() => {
    // 产量核算方式已改为「按天」记录（2026-12-05），不再写进组配置：
    // 保存组别配置只动组名 / 组员 / 岗位勾选，口径由 dayYieldModes 单独负责。
    const next = p3EditGroups.map(g => ({
      ...g,
      name: g.name.trim() || '未命名小组',
      // 组级 yieldMode 已废弃（会让所有日期一起变），统一清空避免误用
      yieldMode: undefined,
    }));
    setP3Groups(next);
    setP3GroupDialogOpen(false);
    toast.success('小组配置已保存');
  }, [p3EditGroups]);

  /**
   * 卡片上直接切换「共享产量 / 独立产量」（2026-12-03 用户要求；2026-12-05 改为按天）
   *
   * 只写「当前日期 + 当前组」这一条记录：其它日期（含历史）口径不受影响。
   */
  const setGroupYieldMode = useCallback((groupId: string, mode: Phase3YieldMode) => {
    const key = dayYieldModeKey(year, month, day, groupId);
    setDayYieldModes(prev => {
      if (prev[key] === mode) return prev;
      const next = { ...prev, [key]: mode };
      saveDayYieldModes(next);
      return next;
    });
  }, [year, month, day]);

  /** 切换核算方式（持久化，跨页面生效） */
  const handleSetCalcMode = useCallback((m: WageCalcMode) => {    setWageCalcMode(m);
    saveWageCalcMode(m);
    if (m === 'position') {
      toast.info('已切换为「岗位固定单价」：仅对岗位/单价设置中启用「一岗多人」的岗位生效，工资按当日实际出勤人数动态分摊');
    }
  }, []);

  /**
   * 后段当日行重算（纯函数更新器，模式对齐 recalcFrontDayRows）：
   *  - 调休行 → dailyWage = 0
   *  - 非调休：
   *    - 岗位固定单价模式且该岗位启用「一岗多人」→ calcPositionModeWage
   *      （出勤人数从 prev 统计，含顶岗，保证与行数据一致性）
   *    - 其余 → calcDailyWage（产量 × 岗位单价，含单位换算）
   *  - 工资 = Number(w.toFixed(2))，与原值差 > 0.004 才更新
   * 性能：仅处理当日行（数量级 = 当日行数）；幂等：无变化返回 prev 原引用（StrictMode 安全）。
   * 定义位置：须在 Effect A / Effect B 之前（deps 在 render 时求值，避免 TDZ）。
   */
  const recalcBackDayRows = useCallback((prev: IStagePieceworkRecord[]): IStagePieceworkRecord[] => {
    // 先统计当日各岗位非调休出勤人数（含顶岗）
    const attend = new Map<string, number>();
    for (const r of prev) {
      if (r.stageKey !== stageKey || r.year !== year || r.month !== month || r.day !== day || r.isOnLeave) continue;
      attend.set(r.position, (attend.get(r.position) || 0) + 1);
    }
    // 2026-11-11：当日被切换为「各自产量」的 `日|岗位`（组内任一行标记即整组生效）
    // 说明：只收当日行，避免每次编辑都对全量记录建 Set
    const individualKeys = new Set<string>();
    for (const r of prev) {
      if (r.qtyShareMode !== 'individual') continue;
      if (r.stageKey !== stageKey || r.year !== year || r.month !== month || r.day !== day) continue;
      individualKeys.add(makeQtyShareKey(r.year, r.month, r.day, r.position));
    }
    const stagePriceList = prices[stageKey] || [];
    const dayRows = prev.filter(r =>
      r.stageKey === stageKey && r.year === year && r.month === month && r.day === day,
    );
    if (dayRows.length === 0) return prev;

    /**
     * 2026-11-12：共享核算（一岗多人 / 元·架）先取未取整金额，再按分守恒分摊，
     * 保证 Σ 各行工资 === round2(产量 × 单价)，不再逐行取整后累加产生尾差。
     */
    const entries = dayRows.map(r => {
      if (r.isOnLeave) return { row: r, key: null as string | null, raw: 0 };
      const posCfg = stagePriceList.find(p => p.name === r.position);
      // 2026-11-11：「各自产量」模式下每行产量独立 → 工资 = 本人产量 × 单价（不做均分）
      const isIndividual = individualKeys.has(makeQtyShareKey(r.year, r.month, r.day, r.position));
      /**
       * 2026-11-26：采收下架（下架机操作员）走专用公式 —— 产量÷12×单价÷当日出勤人数。
       * 不再依赖「一岗多人」(multiHeadcount) 配置：该配置一旦缺失/被关闭，
       * 旧实现会掉进普通单人公式（产量÷12×单价），表现为「没除人数」。
       */
      if (isDownMachinePosition(r.position)) {
        return {
          row: r,
          key: `d:${r.position}`,
          raw: calcDownMachineWageRaw({
            quantity: r.quantity,
            positionName: r.position,
            stageKey,
            prices,
            recordUnit: r.unit,
            attendCount: attend.get(r.position) || 0,
          }),
        };
      }
      if (wageCalcMode === 'position' && isMultiHeadcountPosition(posCfg)) {
        return {
          row: r,
          key: `p:${r.position}`,
          raw: calcPositionModeWageRaw({
            quantity: r.quantity,
            positionName: r.position,
            stageKey,
            prices,
            recordUnit: r.unit,
            attendCount: attend.get(r.position) || 0,
            formula: wageFormula,
          }),
        };
      }
      if (isHardSharePosition(posCfg) && !isIndividual) {
        // 硬共享产量（2026-09-22 口径）：元/架岗位共享产量（产量均分、单价不变），单价可按行覆盖
        return {
          row: r,
          key: `h:${r.position}`,
          raw: calcHardShareWageRaw({
            quantity: r.quantity,
            positionName: r.position,
            stageKey,
            prices,
            recordUnit: r.unit,
            attendCount: attend.get(r.position) || 0,
            overridePrice: rowPriceOverride(r, posCfg),
          }),
        };
      }
      return {
        row: r,
        key: null,
        raw: calcDailyWageRaw(r.quantity, r.position, stageKey, prices, r.unit, rowPriceOverride(r, posCfg)),
      };
    });
    const wageById = allocateWageCents(entries);

    let changed = false;
    const next = prev.map(r => {
      // 仅当日行参与重算（数量级 = 当日行数，非全量）
      if (r.stageKey !== stageKey || r.year !== year || r.month !== month || r.day !== day) return r;
      const wage = wageById.get(r.id) ?? 0;
      if (Math.abs(wage - r.dailyWage) > 0.004) {
        changed = true;
        return { ...r, dailyWage: wage };
      }
      return r;
    });
    return changed ? next : prev;
  }, [stageKey, year, month, day, wageCalcMode, wageFormula, prices]);

  // ============ 核算方式工资重算 ============
  // 岗位固定单价模式：按当前公式版本计算——
  //   v1（旧公式）：单人单价 = 岗位固定单价 × 配置人数 ÷ 当日实际出勤人数
  //   v2（新公式）：单人单价 = 岗位固定单价 ÷ 当日实际出勤人数（总额守恒）
  // 工资随当日同岗位出勤人数（增删行/调休切换）自动联动；切回人员固定单价时按岗位单价重算。
  //
  // 【性能关键（2026-09-20 日期点击卡死修复）】原实现 deps 含 records——后段两个页卡上
  // 任何一次 records 变化（行编辑/跨阶段数据经 setCommonRecords 重建数组）都会对
  // 本阶段全部历史记录做一遍 O(N) 重算，切日期时连续触发导致页面卡死。
  // 现拆为两个 effect：
  //   Effect A「全量重算」：仅当核算方式/工资公式/单价配置变化（或挂载）时执行，
  //     不依赖 records（updater 内从 prev 统计出勤人数）。
  //   Effect B「当日增量重算」：仅重算当前日期的行，数量级为当日行数，微秒级完成。
  //     触发链：切换日期 / 核算方式 / 单价变化直接触发；一键添加（handleOneClickAdd）/
  //     添加行 / 默认人员 / 删除行 / 调休切换等 records 变化经 recordsByDate
  //     （useMemo deps=[records]）的 Map 引用变化触发本 effect 兜底当日重算，
  //     同时消除数据还原场景的次级风险。
  // Effect A「全量重算」：仅配置变化 / 挂载时执行
  useEffect(() => {
    // 前段走重建后的统一计件规则（日内即时重算 + 后台全量重算），不再使用核算方式开关
    if (isFrontStage) return;
    setRecords(prev => {
      // 统计本阶段每个 日期+岗位 的实际出勤人数
      const counts = new Map<string, number>();
      for (const r of prev) {
        if (r.stageKey !== stageKey || r.isOnLeave) continue;
        const k = `${r.year}-${r.month}-${r.day}__${r.position}`;
        counts.set(k, (counts.get(k) || 0) + 1);
      }
      const stagePriceList = prices[stageKey] || [];
      // 2026-11-11：被切换为「各自产量」的 日|岗位（组内任一行标记即整组生效）
      const individualKeys = collectIndividualQtyKeys(prev, stageKey);
      // 2026-11-12：未取整金额 → 按「日期 + 核算组」按分守恒分摊（Σ 与手算总量逐分一致）
      const entries = prev.filter(r => r.stageKey === stageKey).map(r => {
        if (r.isOnLeave) return { row: r, key: null as string | null, raw: 0 };
        const posCfg = stagePriceList.find(p => p.name === r.position);
        const dayKey = `${r.year}-${r.month}-${r.day}`;
        const isIndividual = individualKeys.has(makeQtyShareKey(r.year, r.month, r.day, r.position));
        if (isDownMachinePosition(r.position)) {
          return {
            row: r,
            key: `d:${dayKey}|${r.position}`,
            raw: calcDownMachineWageRaw({
              quantity: r.quantity,
              positionName: r.position,
              stageKey,
              prices,
              recordUnit: r.unit,
              attendCount: counts.get(`${dayKey}__${r.position}`) || 0,
            }),
          };
        }
        if (wageCalcMode === 'position' && isMultiHeadcountPosition(posCfg)) {
          return {
            row: r,
            key: `p:${dayKey}|${r.position}`,
            raw: calcPositionModeWageRaw({
              quantity: r.quantity,
              positionName: r.position,
              stageKey,
              prices,
              recordUnit: r.unit,
              attendCount: counts.get(`${dayKey}__${r.position}`) || 0,
              formula: wageFormula,
            }),
          };
        }
        if (isHardSharePosition(posCfg) && !isIndividual) {
          return {
            row: r,
            key: `h:${dayKey}|${r.position}`,
            raw: calcHardShareWageRaw({
              quantity: r.quantity,
              positionName: r.position,
              stageKey,
              prices,
              recordUnit: r.unit,
              attendCount: counts.get(`${dayKey}__${r.position}`) || 0,
              overridePrice: rowPriceOverride(r, posCfg),
            }),
          };
        }
        return {
          row: r,
          key: null,
          raw: calcDailyWageRaw(r.quantity, r.position, stageKey, prices, r.unit, rowPriceOverride(r, posCfg)),
        };
      });
      const wageById = allocateWageCents(entries);
      let changed = false;
      const next = prev.map(r => {
        if (r.stageKey !== stageKey) return r;
        const wage = wageById.get(r.id) ?? 0;
        if (Math.abs(wage - r.dailyWage) > 0.004) {
          changed = true;
          return { ...r, dailyWage: wage };
        }
        return r;
      });
      return changed ? next : prev;
    });
    // 注意：不依赖 records——配置变化时 updater 从 prev（最新全量）取数，无需外部 records
  }, [isFrontStage, wageCalcMode, wageFormula, prices, stageKey, setRecords]);

  // Effect B「当日增量重算」：切换日期 / 核算方式 / 单价变化时仅重算当前阶段的当日行
  //（一键添加 / 添加行 / 默认人员 / 删除行 / 调休切换 / 编辑 / 换单位等 records 变化经
  // recordsByDate 引用变化触发本 effect，兜底后段当日行工资重算——包括编辑路径单行
  // 重算与统一重算的分摊口径差异兜底）。
  // 实现复用 recalcBackDayRows（纯函数更新器，幂等：无变化返回 prev 原引用，不触发额外渲染）。
  useEffect(() => {
    if (isFrontStage) return;
    void recordsByDate; // 仅作 records 触发链依赖（见上方注释与 deps），无实际读取
    setRecords(recalcBackDayRows);
  }, [isFrontStage, recalcBackDayRows, recordsByDate, setRecords]);

  // ============ 每日默认产量（按 阶段|年-月-日 持久化） ============
  const [defaultQuantityMap, setDefaultQuantityMap] = useState<DefaultQuantityMap>(() => loadDefaultQuantities());
  const defaultQtyKey = makeDefaultQuantityKey(stageKey, year, month, day);
  const defaultQuantity = defaultQuantityMap[defaultQtyKey] ?? 0;

  /**
   * 切换「袋/框」单位时把当日默认产量一起换算（2026-11-29）。
   * 第三阶段默认产量由小组组产量派生，不在这里换算。
   */
  const prevStageUnitRef = useRef<PieceworkUnit>(stageUnit);
  useEffect(() => {
    const prev = prevStageUnitRef.current;
    prevStageUnitRef.current = stageUnit;
    if (prev === stageUnit || isPhase3Stage) return;
    const factor = stageUnit === '框' ? 1 / BAGS_PER_BASKET : BAGS_PER_BASKET;
    const key = makeDefaultQuantityKey(stageKey, year, month, day);
    setDefaultQuantityMap(prevMap => {
      const cur = prevMap[key];
      if (!cur) return prevMap;
      const next = { ...prevMap, [key]: Math.round(cur * factor * 100) / 100 };
      saveDefaultQuantities(next);
      return next;
    });
  }, [stageUnit, isPhase3Stage, stageKey, year, month, day]);

  /**
   * 设置当前日期+阶段的默认产量
   *
   * A3（触发点 1 · 写入即生成）：在第一阶段页卡保存/修改当日默认产量（>0）后，
   * 立即为第二阶段当日生成行。生成结果在 setRecords 外计算；写入用基于 prev 的守卫更新器
   * （当日已有 phase2 行则返回 prev 原引用），StrictMode 与重复触发安全，计数不用闭包累加。
   */
  const handleSetDefaultQuantity = useCallback((rawQty: number) => {
    // 第三阶段（2026-10-25）：计件产量为件数口径，每日默认产量统一取非负整数
    const qty = stageKey === 'phase3' ? toNonNegativeInt(rawQty) : rawQty;
    setDefaultQuantityMap(prev => {
      const next = { ...prev, [defaultQtyKey]: qty };
      saveDefaultQuantities(next);
      return next;
    });
    if (stageKey === 'phase1' && qty > 0) {
      const dayKey = `${year}-${month}-${day}`;
      const sameDayAll = recordsByDate.get(dayKey) || [];
      if (!sameDayAll.some(r => r.stageKey === 'phase2')) {
        const receipt = buildStageDayAdditions({
          stageKey: 'phase2',
          year, month, day,
          prices,
          employees,
          attendanceRecords,
          existingNames: new Set<string>(),
          baseSeq: 0,
          idPrefix: 'sp-gen-p2',
          defaultQuantity: resolveStageDayDefaultQuantity('phase2', year, month, day),
        });
        if (receipt.additions.length > 0) {
          setRecords(prev => {
            if (prev.some(r => r.stageKey === 'phase2' && r.year === year && r.month === month && r.day === day)) {
              return prev; // 守卫幂等：已有当日 phase2 行则不重复追加
            }
            return [...prev, ...receipt.additions];
          });
          toast.info(`已自动生成第二阶段当日记录，共 ${receipt.additions.length} 人`);
        }
      }
    }
  }, [defaultQtyKey, stageKey, year, month, day, recordsByDate, prices, employees, attendanceRecords, setRecords]);

  /**
   * 第三阶段（2026-11-14）：每日默认产量 = 各小组组产量之和（只读派生值）。
   *
   * 工具栏不再允许手工编辑，这里把派生值写回持久化存储，
   * 让未分组记录（处理老菌皮 / 数据采集等）继续沿用同一个默认产量；
   * 值相同则跳过，避免无意义写入与重渲染。
   */
  useEffect(() => {
    if (!isPhase3Stage) return;
    if (defaultQuantity === p3GroupsYieldTotal) return;
    handleSetDefaultQuantity(p3GroupsYieldTotal);
  }, [isPhase3Stage, p3GroupsYieldTotal, defaultQuantity, handleSetDefaultQuantity]);

  /**
   * A3（触发点 2 · 进入页卡兜底）：进入（切换到）第二阶段页卡时，若当日仍无第二阶段记录，
   * 且第一阶段当日默认产量 > 0，则兜底补生成一次。
   * 幂等：生成结果在 updater 外计算；写入用基于 prev 的守卫（已有当日 phase2 行则返回 prev）；
   * 无前置（第一阶段产量为 0/未设置）或已有记录 → 静默不生成。
   */
  useEffect(() => {
    if (stageKey !== 'phase2') return;
    const dayKey = `${year}-${month}-${day}`;
    const sameDayAll = recordsByDate.get(dayKey) || [];
    if (sameDayAll.some(r => r.stageKey === 'phase2')) return;
    const phase1Today = defaultQuantityMap[makeDefaultQuantityKey('phase1', year, month, day)] ?? 0;
    if (phase1Today <= 0) return;
    const receipt = buildStageDayAdditions({
      stageKey: 'phase2',
      year, month, day,
      prices,
      employees,
      attendanceRecords,
      existingNames: new Set<string>(),
      baseSeq: 0,
      idPrefix: 'sp-gen-p2',
      defaultQuantity: resolveStageDayDefaultQuantity('phase2', year, month, day),
    });
    if (receipt.additions.length === 0) return;
    setRecords(prev => {
      if (prev.some(r => r.stageKey === 'phase2' && r.year === year && r.month === month && r.day === day)) {
        return prev; // 守卫幂等
      }
      return [...prev, ...receipt.additions];
    });
    toast.info(`已自动生成第二阶段当日记录，共 ${receipt.additions.length} 人`);
  }, [stageKey, year, month, day, recordsByDate, defaultQuantityMap, prices, employees, attendanceRecords, setRecords]);

  // v0.1.997：下载数据还原后，内存态里的每日默认产量会过期（陈旧值还可能被回写覆盖），
  // 这里订阅还原事件重新从 localStorage 读取。
  const reloadDefaultQuantities = useCallback(() => {
    setDefaultQuantityMap(loadDefaultQuantities());
    setHarvestGroupList(loadHarvestGroups()); // 同步刷新采收组别（含零售/赠送异常组标记，2026-09-22 需求 2）
    // 2026-12-19：小组配置/默认组员、按天产量口径、产量计件单位（袋/框）也参与备份还原
    setP3Groups(loadStageZoneGroups(stageKey));
    setDayYieldModes(loadDayYieldModes());
    setStageUnit(getStageEntryUnit(stageKey));
  }, [stageKey]);
  useDataRestoreListener(reloadDefaultQuantities);

  // 采收组别配置（含 isException 异常组标记；供烘干默认产量扣除计算）
  const [harvestGroupList, setHarvestGroupList] = useState<IHarvestGroup[]>(() => loadHarvestGroups());

  // ============ 烘干包装：每日默认产量联动鲜菇采收 ============
  // 口径与鲜菇采收页「当日合计采菇」一致：当日各组（批次一+批次二）之和，组级共享每组取一条
  const harvestDayTotalYield = useMemo(() => {
    if (stageKey !== 'drying' || !harvestRecords) return 0;
    const seenGroups = new Set<string>();
    let sum = 0;
    for (const r of harvestRecords) {
      if (r.year !== year || r.month !== month || r.day !== day) continue;
      if (seenGroups.has(r.groupId)) continue;
      seenGroups.add(r.groupId);
      sum += (r.batchPrimaryTotalYield || 0) + (r.batchSecondaryTotalYield || 0);
    }
    return Number(sum.toFixed(2));
  }, [harvestRecords, stageKey, year, month, day]);

  // 2026-09-22 需求 2：烘干默认产量须扣除「鲜菇零售/赠送等异常记录组」的当日产量
  //（这些菇未进入烘干工序）。异常组在「鲜菇采收计件-组别配置」中标记。
  const exceptionGroupIds = useMemo(
    () => new Set(harvestGroupList.filter(g => g.isException).map(g => g.id)),
    [harvestGroupList],
  );
  const exceptionDayYield = useMemo(() => {
    if (stageKey !== 'drying' || !harvestRecords || exceptionGroupIds.size === 0) return 0;
    const seenGroups = new Set<string>();
    let sum = 0;
    for (const r of harvestRecords) {
      if (r.year !== year || r.month !== month || r.day !== day) continue;
      if (!exceptionGroupIds.has(r.groupId) || seenGroups.has(r.groupId)) continue;
      seenGroups.add(r.groupId);
      sum += (r.batchPrimaryTotalYield || 0) + (r.batchSecondaryTotalYield || 0);
    }
    return Number(sum.toFixed(2));
  }, [harvestRecords, stageKey, year, month, day, exceptionGroupIds]);
  /** 烘干联动默认产量 = 当日采收合计 − 异常组当日产量（不扣成负数） */
  const dryingDeduction = stageKey === 'drying' ? Math.min(exceptionDayYield, harvestDayTotalYield) : 0;
  const autoHarvestDefault = stageKey === 'drying'
    ? Number(Math.max(0, harvestDayTotalYield - dryingDeduction).toFixed(2))
    : 0;

  // ============ F1：前段第二阶段默认产量继承第一阶段昨日 ============
  // 未手动设置时，默认取第一阶段昨日（D-1）的生效产能；昨日无记录或为 0 → 视为空。
  // 读取即计算（由 defaultQuantityMap 派生），昨日补录/修改时本值自动刷新。
  const inheritedPhase2Default = useMemo(() => {
    if (stageKey !== 'phase2') return undefined;
    return getInheritedPhase2Default(defaultQuantityMap, year, month, day);
  }, [stageKey, defaultQuantityMap, year, month, day]);
  const inheritedPhase2Source = useMemo(() => {
    if (stageKey !== 'phase2' || inheritedPhase2Default === undefined) return '';
    const pd = getPrevDay(year, month, day);
    return `${pd.year}-${String(pd.month).padStart(2, '0')}-${String(pd.day).padStart(2, '0')}`;
  }, [stageKey, inheritedPhase2Default, year, month, day]);

  /**
   * 生效的每日默认产量：手动设置优先；
   * - 烘干包装未手动设置时自动取鲜菇采收当日合计采菇重量（现有联动）；
   * - 第二阶段未手动设置时自动继承第一阶段昨日产能（F1，无值则为空）。
   */
  const effectiveDefaultQuantity = defaultQuantity > 0
    ? defaultQuantity
    : (stageKey === 'phase2'
        ? (inheritedPhase2Default ?? 0)
        : autoHarvestDefault);

  // ============ 前段重建：统一计件规则（2026-09-15） ============
  /**
   * 前段当日行重算（纯函数更新器）：
   *  - 非调休行产量 = 每日默认产能（产能 > 0 时同步；无产能的历史日期保留原产量）
   *  - 工资 = calcFrontRecordWage（单人单岗：产量×单价；一岗多人：单价×产量÷在岗人数；
   *          第三阶段例外：共享只走「小组产量」，未分组记录按单人产量核算）
   *  - 在岗人数 = 当日同岗位非调休行数（含顶岗），在更新器内从 prev 统计保证一致性
   * 幂等：重复执行结果一致，无变化返回原数组引用。
   */
  const recalcFrontDayRows = useCallback((prev: IStagePieceworkRecord[]): IStagePieceworkRecord[] => {
    const attend = new Map<string, number>();
    for (const r of prev) {
      if (r.stageKey !== stageKey || r.year !== year || r.month !== month || r.day !== day || r.isOnLeave) continue;
      attend.set(r.position, (attend.get(r.position) || 0) + 1);
    }
    const cap = effectiveDefaultQuantity;
    const stagePriceList = prices[stageKey] || [];
    const dayRows = prev.filter(r =>
      r.stageKey === stageKey && r.year === year && r.month === month && r.day === day,
    );
    if (dayRows.length === 0) return prev;

    /**
     * 小组行产量：按「小组 + 岗位」把组产量均分。
     * 2026-11-12：整数单位（袋/架/箱/件）走「商 + 余数」，小数单位按「分」均分，
     * 合计严格等于组产量（替代原 `(gy / cnt).toFixed(2)`）。
     */
    const qtyById = new Map<string, number>();
    /** 2026-12-24：未取整个人产量（自定义计件区等额均分时，工资按未取整值计算） */
    const rawQtyById = new Map<string, number>();
    const groupYieldById = new Map<string, number>();
    /** 批次二（下班后）组产量：组内每行冗余同一份，随重算一并回写（2026-11-14） */
    const groupSecondaryById = new Map<string, number>();
    const groupBuckets = new Map<string, IStagePieceworkRecord[]>();
    for (const r of dayRows) {
      if (r.isOnLeave || !r.groupId) continue;
      const k = `${r.groupId}__${r.position}`;
      const arr = groupBuckets.get(k);
      if (arr) arr.push(r); else groupBuckets.set(k, [r]);
    }
    /** 第三阶段：各小组当日合计产量（袋），供「上架机操作工」这类岗位派生默认值 */
    const groupBagTotal = new Map<string, number>();
    if (stageKey === 'phase3') {
      for (const rows of groupBuckets.values()) {
        const gid = rows[0].groupId || '';
        const cfg = stagePriceList.find(p => p.name === rows[0].position);
        // 跟随型岗位（上架机）自身不计入，否则「A 取 B 的和、B 又取 A 的和」会互相放大
        if (isDerivedGroupYieldPosition(rows[0].position, cfg)) continue;
        /**
         * 2026-12-03：合计 = 该组所有成员的总产量。
         *  - 共享产量小组：组产量本身就等于组员产量之和（均分时余数已摊平）；
         *  - 独立产量小组：组产量是派生值，直接按各行个人产量求和，避免拿到上一轮旧值。
         */
        const total = individualGroupIds.has(gid)
          ? qtyToBags(
              rows.reduce((s, r) => s + (r.isOnLeave ? 0 : toNonNegativeQty(r.quantity)), 0),
              groupRowEntryUnit(rows[0], cfg),
              BAGS_PER_BASKET,
            )
          : qtyToBags(
              parseP3GroupYield(rows[0].groupYield || 0, rows[0].position),
              groupRowEntryUnit(rows[0], cfg),
              BAGS_PER_BASKET,
            );
        groupBagTotal.set(gid, (groupBagTotal.get(gid) || 0) + total);
      }
    }
    /** 其他小组当日合计产量（袋）：派生岗位的默认组产量 */
    const otherGroupsBags = (gid: string): number => {
      let sum = 0;
      for (const [k, v] of groupBagTotal) if (k !== gid) sum += v;
      return Math.round(sum);
    };
    for (const rows of groupBuckets.values()) {
      const sorted = rows.slice().sort((a, b) => a.seq - b.seq);
      const bucketGroupId = sorted[0].groupId || '';
      const posCfg = stagePriceList.find(p => p.name === sorted[0].position);
      const entryUnit = groupRowEntryUnit(sorted[0], posCfg);
      /**
       * 独立产量小组（2026-12-03）：
       * 每人行内录入自己的产量，工资 = 个人产量 × 单价，**不做均分**；
       * groupYield 只作为「组产量合计」展示与月度总产量口径，由各行产量求和派生（不参与核算）。
       */
      if (individualGroupIds.has(bucketGroupId)) {
        const sum = sorted.reduce((s, r) => s + (r.isOnLeave ? 0 : toNonNegativeQty(r.quantity)), 0);
        // 2026-12-30：喷水按 1 位小数汇总（其余整数单位仍四舍五入）
        const groupSum = isPhase3OneDecimalPosition(sorted[0].position)
          ? toNonNegativeQty1(sum)
          : isIntegerCountUnit(entryUnit) ? Math.round(sum) : toNonNegativeQty(sum);
        sorted.forEach(r => {
          qtyById.set(r.id, r.isOnLeave ? 0 : toNonNegativeQty(r.quantity));
          groupYieldById.set(r.id, groupSum);
          groupSecondaryById.set(r.id, 0);
        });
        continue;
      }
      const manual = sorted.some(r => r.groupYieldManual === true);
      /**
       * 批次一（下班前）组产量：
       *  - 派生岗位（上架机操作工 / 共享产量岗位）且未人工修正 → 默认取「其他小组当日合计产量（袋）」，
       *    行单位是「框」时折算成框数写入；
       *  - 其余取卡片上人工录入的值。
       */
      const derivedBags = stageKey === 'phase3' && !manual && isDerivedGroupYieldPosition(sorted[0].position, posCfg)
        ? otherGroupsBags(bucketGroupId)
        : undefined;
      const gy = derivedBags !== undefined
        ? (entryUnit === '框' ? Math.round(derivedBags / BAGS_PER_BASKET) : derivedBags)
        : parseP3GroupYield(sorted[0].groupYield || 0, sorted[0].position);
      /** 批次二（下班后）组产量：只在有人提前下班时才有值（2026-11-14） */
      const gy2 = parseP3GroupYield(sorted[0].groupSecondaryYield || 0, sorted[0].position);
      // 两批次均分：批一全员（提前下班照拿）+ 批二仅未提前下班（与鲜菇采收同口径）
      const { qtyById: groupQty, rawQtyById: groupRawQty } = splitGroupYieldTwoBatch({
        primary: gy,
        secondary: gy2,
        rows: sorted,
        // 录入口径：以行单位为准（框/袋），整数单位按「商 + 余数」均分；喷水按 1 位小数口径分摊
        integerUnit: isYieldIntegerUnit(entryUnit, sorted[0].position),
        // 2026-12-24：自定义计件区对齐鲜菇采收，按人数等额小数均分
        evenDecimal: isCustomStageZoneKey(stageKey),
      });
      sorted.forEach(r => {
        qtyById.set(r.id, groupQty.get(r.id) ?? 0);
        rawQtyById.set(r.id, groupRawQty.get(r.id) ?? groupQty.get(r.id) ?? 0);
        groupYieldById.set(r.id, gy);
        groupSecondaryById.set(r.id, gy2);
      });
    }

    /** 逐行未取整金额 + 分摊组键（同组按「分」守恒分摊，Σ 与手算总量一致） */
    const entries = dayRows.map(r => {
      if (r.isOnLeave) return { row: r, key: null as string | null, raw: 0 };
      const posCfg = stagePriceList.find(p => p.name === r.position);
      if (r.groupId) {
        // 小组行：产量只跟随小组产量，工资 = 个人产量 × 岗位单价（不再按在岗人数二次分摊）
        const q = rawQtyById.get(r.id) ?? qtyById.get(r.id) ?? 0;
        return {
          row: r,
          key: `g:${r.groupId}|${r.position}`,
          raw: calcDailyWageRaw(
            q, r.position, stageKey, prices, groupRowEntryUnit(r, posCfg),
            rowPriceOverride(r, posCfg),
          ),
        };
      }
      /**
       * 未分组记录的「人工产量」：默认取每日默认产量；
       * 行内录入后（manualQuantity=true）保持人工值。
       * 2026-11-22：由「仅第三阶段」放开到**所有前段阶段**（第一/第二阶段个人产量可手工修正）。
       */
      const manualQty = r.manualQuantity === true;
      // 第三阶段默认产量是按「袋」派生的（各小组组产量之和），行单位是框时要先换算，避免 12 倍多算
      const capInRowUnit = isPhase3Stage && r.unit === '框' ? cap / BAGS_PER_BASKET : cap;
      const q = manualQty
        ? (isPhase3OneDecimalPosition(r.position) ? toNonNegativeQty1(r.quantity) : toNonNegativeQty(r.quantity))
        : (capInRowUnit > 0 ? capInRowUnit : r.quantity);
      qtyById.set(r.id, q);
      // 共享产量岗位（一岗多人 / 元·架）：同一天同岗位按分守恒；其余逐行取整
      const shared = stageKey === 'phase3'
        ? isPhase3SharedPosition(posCfg)
        : isMultiHeadcountPosition(posCfg) || isHardSharePosition(posCfg);
      return {
        row: r,
        key: shared ? `s:${r.position}` : null,
        raw: calcFrontRecordWageRaw({
          quantity: q,
          positionName: r.position,
          stageKey,
          prices,
          recordUnit: r.unit,
          attendCount: attend.get(r.position) || 0,
          overridePrice: rowPriceOverride(r, posCfg),
        }),
      };
    });
    const wageById = allocateWageCents(entries);

    let changed = false;
    const next = prev.map(r => {
      if (r.stageKey !== stageKey || r.year !== year || r.month !== month || r.day !== day) return r;
      if (r.isOnLeave) {
        if (r.quantity !== 0 || r.dailyWage !== 0) {
          changed = true;
          return { ...r, quantity: 0, dailyWage: 0 };
        }
        return r;
      }
      const quantity = qtyById.get(r.id) ?? r.quantity;
      const groupYield = groupYieldById.get(r.id);
      const groupSecondaryYield = groupSecondaryById.get(r.id);
      const wage = wageById.get(r.id) ?? 0;
      const gyChanged = groupYield !== undefined && r.groupYield !== groupYield;
      const gy2Changed = groupSecondaryYield !== undefined && (r.groupSecondaryYield || 0) !== groupSecondaryYield;
      if (gyChanged || gy2Changed || r.quantity !== quantity || Math.abs(wage - r.dailyWage) > 0.004) {
        changed = true;
        return groupYield !== undefined
          ? { ...r, groupYield, groupSecondaryYield, quantity, dailyWage: wage }
          : { ...r, quantity, dailyWage: wage };
      }
      return r;
    });
    return changed ? next : prev;
  }, [stageKey, year, month, day, prices, effectiveDefaultQuantity, groupRowEntryUnit, isPhase3Stage, individualGroupIds]);

  // 每日默认产能变化 / 切换日期 / 切换袋框单位 → 即时同步当日行（产量 + 工资，仅当日行数量级，微秒级完成）
  useEffect(() => {
    if (!isFrontStage) return;
    setRecords(recalcFrontDayRows);
  }, [isFrontStage, recalcFrontDayRows, setRecords, stageUnit]);

  /**
   * 批量标记「提前下班」（2026-11-14）
   *
   * 用于「考勤显示半天」的一键标记：只改标记，工资仍由重算决定——
   * 这些人继续拿批次一（下班前）均分，只是不再参与批次二（下班后）。
   */
  const markEarlyLeave = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    const set = new Set(ids);
    setRecords(prev => recalcFrontDayRows(prev.map(r => (
      set.has(r.id) ? { ...r, earlyLeave: true } : r
    ))));
  }, [setRecords, recalcFrontDayRows]);

  // ============ 生成 / 清理「先预览再执行」（2026-10-04 B 线） ============
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewMode, setPreviewMode] = useState<'generate' | 'cleanup'>('generate');
  const [previewItems, setPreviewItems] = useState<IStageDayPreviewItem[]>([]);
  const [previewDefaultChecked, setPreviewDefaultChecked] = useState<string[]>([]);
  /** 待执行生成数据：updater 外预计算，确认后按勾选姓名过滤执行（StrictMode 双调用安全） */
  const pendingGenRef = useRef<{ additions: IStagePieceworkRecord[]; skipText: string } | null>(null);
  /** 待执行清理数据：候选行（rowId + 原因） */
  const pendingCleanupRef = useRef<{ candidates: IDayCleanupCandidate[] } | null>(null);
  /** B4-2 防打扰：已自动弹窗/已取消的候选签名，同签名不再自动弹（取消后不再重弹） */
  const autoCleanupSigRef = useRef<string>('');

  /** 关闭弹窗：清空待执行数据（取消即视为「本次不执行」，绝不静默写入/删除） */
  const handlePreviewOpenChange = useCallback((v: boolean) => {
    if (!v) {
      pendingGenRef.current = null;
      pendingCleanupRef.current = null;
    }
    setPreviewOpen(v);
  }, []);

  /** 生成确认：仅对勾选人员执行追加（守卫式更新器基于 prev；updater 内不出现预计算副作用） */
  const confirmGenerate = useCallback((checkedNames: string[]) => {
    const pending = pendingGenRef.current;
    pendingGenRef.current = null;
    setPreviewOpen(false);
    if (!pending || checkedNames.length === 0) return;
    const checked = new Set(checkedNames);
    const additions = pending.additions.filter((a) => checked.has((a.name || '').trim()));
    if (additions.length === 0) {
      toast.info('未勾选任何人员，本次未生成');
      return;
    }
    setRecords((prev) => {
      // 守卫：与当日本阶段同名行去重，绝不覆盖/重复人工修改
      const existing = new Set(
        prev
          .filter((r) => r.stageKey === stageKey && r.year === year && r.month === month && r.day === day)
          .map((r) => (r.name || '').trim())
          .filter(Boolean),
      );
      const fresh = additions
        .filter((a) => !existing.has((a.name || '').trim()))
        .map((a) => {
          const m = inheritQtyShareMode(a.position);
          return m && a.qtyShareMode !== m ? { ...a, qtyShareMode: m } : a;
        });
      if (fresh.length === 0) return prev;
      const next = [...prev, ...fresh];
      return isFrontStage ? recalcFrontDayRows(next) : recalcBackDayRows(next);
    });
    toast.success(`已生成 ${additions.length} 人${pending.skipText}`);
    // B2-5：写入后由下方自动清理检测 effect（依赖 dayRecords ← recordsByDate）立即复核当日候选
  }, [stageKey, year, month, day, isFrontStage, setRecords, recalcFrontDayRows, recalcBackDayRows, inheritQtyShareMode]);

  /** 清理确认：仅删除勾选行（applyDayCleanup 幂等，序号不重排），删除后统一重算当日行 */
  const confirmCleanup = useCallback((checkedNames: string[]) => {
    const pending = pendingCleanupRef.current;
    pendingCleanupRef.current = null;
    setPreviewOpen(false);
    if (!pending || checkedNames.length === 0) return;
    const checked = new Set(checkedNames);
    const hit = pending.candidates.filter((c) => checked.has(c.name));
    if (hit.length === 0) return;
    const rowIds = hit.map((c) => c.rowId);
    // B4-2：清理执行后记录「剩余候选」签名——用户取消勾选的剩余候选不再自动重弹
    const remainingIds = pending.candidates
      .filter((c) => !checked.has(c.name))
      .map((c) => c.rowId)
      .sort();
    autoCleanupSigRef.current = `${stageKey}|${year}-${month}-${day}|${remainingIds.join(',')}`;
    const reasonCounts = new Map<IDayCleanupCandidate['reason'], number>();
    for (const c of hit) reasonCounts.set(c.reason, (reasonCounts.get(c.reason) || 0) + 1);
    const reasonText = Array.from(reasonCounts.entries())
      .map(([r, n]) => `${CLEANUP_REASON_LABEL[r]} ${n} 人`)
      .join('、');
    setRecords((prev) => {
      const next = applyDayCleanup(prev, rowIds);
      if (next === prev) return prev; // 幂等：无命中返回原引用
      return isFrontStage ? recalcFrontDayRows(next) : recalcBackDayRows(next);
    });
    toast.success(`已清理 ${hit.length} 人（${reasonText}）；工资已重算`);
  }, [stageKey, year, month, day, isFrontStage, setRecords, recalcFrontDayRows, recalcBackDayRows]);

  /** 打开清理预览（自动/手动共用；manualOpen 仅用于是否记录签名，当前统一记录） */
  const openCleanupPreview = useCallback((candidates: IDayCleanupCandidate[]) => {
    autoCleanupSigRef.current = `${stageKey}|${year}-${month}-${day}|${candidates.map((c) => c.rowId).sort().join(',')}`;
    pendingCleanupRef.current = { candidates };
    setPreviewMode('cleanup');
    setPreviewItems(
      candidates.map((c) => ({
        name: c.name,
        position: c.position,
        hasData: c.hasData,
        group: CLEANUP_REASON_LABEL[c.reason],
        selectable: true,
        note: c.hasData ? c.dataLabel : undefined,
      })),
    );
    setPreviewDefaultChecked(candidates.map((c) => c.name));
    setPreviewOpen(true);
  }, [stageKey, year, month, day]);

  /** B5 手动入口：点击即扫描并弹窗（签名已记录于 openCleanupPreview，不受自动弹限制） */
  const handleManualCleanup = useCallback(() => {
    const candidates = scanDayCleanupCandidates({
      year, month, day,
      rows: dayRecords,
      employees,
      attendanceRecords,
    });
    if (candidates.length === 0) {
      toast.info('当日无需要清理的记录');
      return;
    }
    openCleanupPreview(candidates);
  }, [dayRecords, employees, attendanceRecords, openCleanupPreview, year, month, day]);

  /**
   * B4 自动清理检测（三触发时机取并集）：
   *  1) 进入/切换页卡、日期变化（挂载 + stageKey/年月日依赖）；
   *  2) 生成写入后（dayRecords ← recordsByDate ← records 引用变化）；
   *  3) 考勤数据变化后（attendanceRecords 依赖）。
   *
   * 【防循环说明】本 effect 内只 set 弹窗数据、绝不写 records/attendanceRecords；
   * dayRecords/employees/attendanceRecords 的引用不因弹窗开合而变化，effect 不会自触发；
   * 「已提示签名」ref（stageKey|日期|候选 rowId 排序 join）保证同候选集只自动弹一次——
   * 取消关闭后签名已记录不再重弹；清理确认后记录「剩余候选」签名，未勾选的剩余项不重弹。
   */
  useEffect(() => {
    if (dayRecords.length === 0) return;
    const candidates = scanDayCleanupCandidates({
      year, month, day,
      rows: dayRecords,
      employees,
      attendanceRecords,
    });
    if (candidates.length === 0) return;
    const sig = `${stageKey}|${year}-${month}-${day}|${candidates.map((c) => c.rowId).sort().join(',')}`;
    if (autoCleanupSigRef.current === sig) return;
    openCleanupPreview(candidates);
  }, [dayRecords, employees, attendanceRecords, stageKey, year, month, day, openCleanupPreview]);

  /** 打开生成预览（三个手动入口共用）：预计算 additions + 预览条目，再弹窗 */
  const openGeneratePreview = useCallback(
    (p: {
      adds: Array<{ name: string; position?: string; quantity?: number; unit?: string; undetermined?: boolean }>;
      skips: Array<{ name: string; position?: string; reason: StageDaySkipReason }>;
      additions: IStagePieceworkRecord[];
    }) => {
      const { items, defaultChecked } = buildGeneratePreviewItems(
        p.adds,
        p.skips.map((s) => ({ name: s.name, position: s.position, group: GEN_SKIP_GROUP_LABEL[s.reason] })),
      );
      pendingGenRef.current = { additions: p.additions, skipText: buildStageDaySkipText(p.skips) };
      setPreviewMode('generate');
      setPreviewItems(items);
      setPreviewDefaultChecked(defaultChecked);
      setPreviewOpen(true);
    },
    [],
  );

  // 全量工资重算（挂载 / 单价配置变化）：调度到本地后台空闲时段执行，不阻塞页面交互
  useEffect(() => {
    if (!isFrontStage) return;
    const key = `front-wage-recalc-${stageKey}`;
    scheduleBackgroundCalc(key, () => {
      setRecords(prev => {
        const stagePriceList = prices[stageKey] || [];
        /** 按天判定「独立产量」：口径与页面选中日期无关，只看该记录自己那天的设置（2026-12-05） */
        const isIndividualOn = (groupId: string | undefined, y: number, m: number, d: number): boolean =>
          yieldModeOnDay(dayYieldModes, y, m, d, groupId) === 'individual';
        const counts = new Map<string, number>();
        /** 小组行按「日期 + 小组 + 岗位」分桶，用于重新均分产量 */
        const groupBuckets = new Map<string, IStagePieceworkRecord[]>();
        for (const r of prev) {
          if (r.stageKey !== stageKey || r.isOnLeave) continue;
          const dayKey = `${r.year}-${r.month}-${r.day}`;
          const ck = `${dayKey}__${r.position}`;
          counts.set(ck, (counts.get(ck) || 0) + 1);
          if (r.groupId) {
            const gk = `${dayKey}__${r.groupId}__${r.position}`;
            const arr = groupBuckets.get(gk);
            if (arr) arr.push(r); else groupBuckets.set(gk, [r]);
          }
        }
        // 2026-11-12：历史小组行产量按月整体重算（整数单位商 + 余数），与组产量严格同源
        const qtyById = new Map<string, number>();
        /** 2026-12-24：未取整个人产量（自定义计件区等额均分时，工资按未取整值计算） */
        const rawQtyById = new Map<string, number>();
        const groupYieldById = new Map<string, number>();
        /** 批次二（下班后）组产量（2026-11-14） */
        const groupSecondaryById = new Map<string, number>();
        /** 第三阶段：各「日期 + 小组」当日合计产量（袋），供上架机操作工这类派生岗位取值 */
        const groupBagTotal = new Map<string, number>();
        if (stageKey === 'phase3') {
          for (const rows of groupBuckets.values()) {
            const gid = `${rows[0].year}-${rows[0].month}-${rows[0].day}__${rows[0].groupId}`;
            const cfg = stagePriceList.find(p => p.name === rows[0].position);
            // 跟随型岗位（上架机）自身不计入合计（避免自己加自己，2026-12-03）
            if (isDerivedGroupYieldPosition(rows[0].position, cfg)) continue;
            // 独立产量小组按各行个人产量求和；共享产量小组取组产量（两者同源，2026-12-03）
            const total = isIndividualOn(rows[0].groupId, rows[0].year, rows[0].month, rows[0].day)
              ? qtyToBags(
                  rows.reduce((s, r) => s + (r.isOnLeave ? 0 : toNonNegativeQty(r.quantity)), 0),
                  groupRowEntryUnit(rows[0], cfg),
                  BAGS_PER_BASKET,
                )
              : qtyToBags(
                  parseP3GroupYield(rows[0].groupYield || 0, rows[0].position),
                  groupRowEntryUnit(rows[0], cfg),
                  BAGS_PER_BASKET,
                );
            groupBagTotal.set(gid, (groupBagTotal.get(gid) || 0) + total);
          }
        }
        const otherGroupsBags = (gid: string): number => {
          let sum = 0;
          for (const [k, v] of groupBagTotal) if (k !== gid) sum += v;
          return Math.round(sum);
        };
        for (const rows of groupBuckets.values()) {
          const sorted = rows.slice().sort((a, b) => a.seq - b.seq);
          const posCfg = stagePriceList.find(p => p.name === sorted[0].position);
          const entryUnit = groupRowEntryUnit(sorted[0], posCfg);
          /**
           * 独立产量小组（2026-12-03）：全月重算同样不得把个人产量均分掉——
           * 每人产量保持人工值，组产量回落为组员合计（只做展示）。
           */
          if (sorted[0].groupId && isIndividualOn(sorted[0].groupId, sorted[0].year, sorted[0].month, sorted[0].day)) {
            const sum = sorted.reduce((s, r) => s + (r.isOnLeave ? 0 : toNonNegativeQty(r.quantity)), 0);
            // 2026-12-30：喷水按 1 位小数汇总
            const groupSum = isPhase3OneDecimalPosition(sorted[0].position)
              ? toNonNegativeQty1(sum)
              : isIntegerCountUnit(entryUnit) ? Math.round(sum) : toNonNegativeQty(sum);
            sorted.forEach(r => {
              qtyById.set(r.id, r.isOnLeave ? 0 : toNonNegativeQty(r.quantity));
              groupYieldById.set(r.id, groupSum);
              groupSecondaryById.set(r.id, 0);
            });
            continue;
          }
          const manual = sorted.some(r => r.groupYieldManual === true);
          const derivedBags = stagePriceList && stageKey === 'phase3' && !manual && isDerivedGroupYieldPosition(sorted[0].position, posCfg)
            ? otherGroupsBags(`${sorted[0].year}-${sorted[0].month}-${sorted[0].day}__${sorted[0].groupId}`)
            : undefined;
          const gy = derivedBags !== undefined
            ? (entryUnit === '框' ? Math.round(derivedBags / BAGS_PER_BASKET) : derivedBags)
            : parseP3GroupYield(sorted[0].groupYield || 0, sorted[0].position);
          const gy2 = parseP3GroupYield(sorted[0].groupSecondaryYield || 0, sorted[0].position);
          // 组产量（两批次）都为 0 的历史行保持原产量/工资（避免把未录组产量的旧数据清零）
          if (gy <= 0 && gy2 <= 0) continue;
          // 2026-11-14：两批次均分（批一全员 / 批二仅未提前下班），与当日重算同一入参口径
          const { qtyById: groupQty, rawQtyById: groupRawQty } = splitGroupYieldTwoBatch({
            primary: gy,
            secondary: gy2,
            rows: sorted,
            integerUnit: isYieldIntegerUnit(entryUnit, sorted[0].position),
            // 2026-12-24：自定义计件区对齐鲜菇采收，按人数等额小数均分
            evenDecimal: isCustomStageZoneKey(stageKey),
          });
          sorted.forEach(r => {
            qtyById.set(r.id, groupQty.get(r.id) ?? 0);
            rawQtyById.set(r.id, groupRawQty.get(r.id) ?? groupQty.get(r.id) ?? 0);
            groupYieldById.set(r.id, gy);
            groupSecondaryById.set(r.id, gy2);
          });
        }
        // 未取整金额 → 按核算组（小组 / 当日同岗位共享）按分守恒分摊
        const entries = prev.filter(r => r.stageKey === stageKey).map(r => {
          if (r.isOnLeave) return { row: r, key: null as string | null, raw: 0 };
          const posCfg = stagePriceList.find(p => p.name === r.position);
          const dayKey = `${r.year}-${r.month}-${r.day}`;
          if (r.groupId) {
            const q = rawQtyById.get(r.id) ?? qtyById.get(r.id) ?? r.quantity;
            return {
              row: r,
              key: `g:${dayKey}|${r.groupId}|${r.position}`,
              raw: calcDailyWageRaw(q, r.position, stageKey, prices, groupRowEntryUnit(r, posCfg), rowPriceOverride(r, posCfg)),
            };
          }
          const shared = stageKey === 'phase3'
            ? isPhase3SharedPosition(posCfg)
            : isMultiHeadcountPosition(posCfg) || isHardSharePosition(posCfg);
          return {
            row: r,
            key: shared ? `s:${dayKey}|${r.position}` : null,
            raw: calcFrontRecordWageRaw({
              quantity: r.quantity,
              positionName: r.position,
              stageKey,
              prices,
              recordUnit: r.unit,
              attendCount: counts.get(`${dayKey}__${r.position}`) || 0,
              overridePrice: rowPriceOverride(r, posCfg),
            }),
          };
        });
        const wageById = allocateWageCents(entries);
        let changed = false;
        const next = prev.map(r => {
          if (r.stageKey !== stageKey) return r;
          const wage = wageById.get(r.id) ?? 0;
          const quantity = qtyById.get(r.id) ?? r.quantity;
          const groupYield = groupYieldById.get(r.id);
          const groupSecondaryYield = groupSecondaryById.get(r.id);
          const gyChanged = groupYield !== undefined && r.groupYield !== groupYield;
          const gy2Changed = groupSecondaryYield !== undefined && (r.groupSecondaryYield || 0) !== groupSecondaryYield;
          if (gyChanged || gy2Changed || r.quantity !== quantity || Math.abs(wage - r.dailyWage) > 0.004) {
            changed = true;
            return groupYield !== undefined
              ? { ...r, groupYield, groupSecondaryYield, quantity, dailyWage: wage }
              : { ...r, quantity, dailyWage: wage };
          }
          return r;
        });
        return changed ? next : prev;
      });
    });
  }, [isFrontStage, stageKey, prices, setRecords, dayYieldModes]);

  /** 应用默认产量到当前所有非调休行 */
  const handleApplyDefaultToAll = useCallback(() => {
    if (effectiveDefaultQuantity <= 0) {
      toast.info('请先输入大于 0 的默认产量');
      return;
    }
    if (dayRecords.length === 0) {
      toast.info('当日暂无记录');
      return;
    }
    // 第三阶段小组行产量由「小组产量」决定，不参与一键套用默认产量（2026-10-25 修复）
    // 2026-11-11：「各自产量」的共享岗位（移库转运）逐人录入，同样不套用统一默认产量
    const isIndividualRow = (r: IStagePieceworkRecord) =>
      individualQtyKeys.has(makeQtyShareKey(r.year, r.month, r.day, r.position));
    const nonLeaveCount = dayRecords.filter(r => !r.isOnLeave && !r.groupId && !isIndividualRow(r)).length;
    if (nonLeaveCount === 0) {
      toast.info('当日暂无可套用默认产量的记录（小组行产量请在小组卡片录入）');
      return;
    }
    setRecords(prev => {
      const mapped = prev.map(r => {
        if (r.stageKey !== stageKey || r.year !== year || r.month !== month || r.day !== day) return r;
        if (r.isOnLeave) return r; // 调休行不应用
        if (r.groupId) return r; // 小组行：产量只跟随「小组产量」（2026-10-25）
        if (isIndividualRow(r)) return r; // 各自产量：逐人录入，不套用默认值（2026-11-11）
        // 2026-09-22 需求 2：烘干包装默认产量单位为 kg——人员产量联动仅对单价（元/kg）岗位生效，
        // 其它单位（元/框等）岗位的产量不被默认产量覆盖
        if (stageKey === 'drying') {
          const posCfg = prices[stageKey]?.find(p => p.name === r.position);
          if (posCfg?.unit !== 'kg') return r;
        }
        // 2026-11-21：「应用」视为显式统一覆盖 → 清除行内人工产量标记，全部回到默认产量口径
        return { ...r, quantity: effectiveDefaultQuantity, manualQuantity: false };
      });
      // 前段 / 后段都统一重算当日行（人工产量清除后工资须同步，否则会残留旧金额）
      return isFrontStage ? recalcFrontDayRows(mapped) : recalcBackDayRows(mapped);
    });
    toast.success(`已将当日 ${nonLeaveCount} 条非调休记录的产量设为 ${effectiveDefaultQuantity}`);
  }, [effectiveDefaultQuantity, dayRecords, stageKey, year, month, day, setRecords, prices, isFrontStage, recalcFrontDayRows, recalcBackDayRows, individualQtyKeys]);

  /**
   * 切换「元/架」共享产量岗位的产量录入方式（2026-11-11）
   *
   * 粒度：当前日期 + 岗位（整组同步）。切换时保持当日工资总额不突变：
   *  - → 各自产量：原共享总量按当前在岗人数均分，作为每人的初始产量（可再逐人修改）；
   *  - → 共享产量：把各人产量求和作为共享总量，同步到组内每一行。
   * 整数单位（架/袋/件）按「商 + 余数摊到前几行」均分，避免四舍五入造成总额漂移。
   */
  const handleSetQtyShareMode = useCallback((position: string, mode: QtyShareMode) => {
    const key = makeQtyShareKey(year, month, day, position);
    const rows = dayRecords.filter(r => r.position === position);
    if (rows.filter(r => !r.isOnLeave).length === 0) {
      toast.info(`当日暂无「${position}」的出勤记录，请先添加人员并录入产量`);
      return;
    }
    const currentMode: QtyShareMode = individualQtyKeys.has(key) ? 'individual' : 'shared';
    if (currentMode === mode) return;
    const posCfg = prices[stageKey]?.find(p => p.name === position);
    const integerUnit = posCfg ? isIntegerCountUnit(posCfg.unit) : false;
    const total = currentMode === 'shared'
      ? rows.filter(r => !r.isOnLeave).reduce((max, r) => Math.max(max, r.quantity || 0), 0)
      : rows.filter(r => !r.isOnLeave).reduce((s, r) => s + (r.quantity || 0), 0);
    const headcount = rows.filter(r => !r.isOnLeave).length;

    setRecords(prev => {
      // 按界面顺序取当日同岗位行，与 rows 一一对应
      const nextQty = computeQtyShareSwitchQuantities({
        rows: rows.map(r => ({ isOnLeave: r.isOnLeave, quantity: r.quantity || 0 })),
        from: currentMode,
        to: mode,
        integerUnit,
      });
      const qtyById = new Map(rows.map((r, i) => [r.id, nextQty[i]]));
      const next = prev.map(r => {
        if (r.stageKey !== stageKey || r.year !== year || r.month !== month ||
            r.day !== day || r.position !== position) return r;
        return { ...r, qtyShareMode: mode, quantity: qtyById.get(r.id) ?? r.quantity };
      });
      return recalcBackDayRows(next);
    });

    const unit = posCfg?.unit || '';
    toast.success(mode === 'individual'
      ? `「${position}」已改为「各自产量」：原 ${total} ${unit} 按 ${headcount} 人均分作为初始值，请逐人核对修改`
      : `「${position}」已改为「共享产量」：当日合计 ${total} ${unit}，按 ${headcount} 人共享均分核算`);
  }, [dayRecords, individualQtyKeys, year, month, day, stageKey, prices, setRecords, recalcBackDayRows]);

  /**
   * 2026-12-24：记录级「② 不参与本人计件工资计算」判定（岗位 ∪ 鲜菇采收组别 ∪ 第三阶段/自定义小组）
   * 明细行「当日工资」、小组「组工资合计 / 元·小时·人」、当日合计工资、月度汇总预览统一按它归零展示；
   * 产量与记录照常保存展示，只是本人计件工资按 0 计。
   */
  const isWageExcludedOfRecord = useCallback(
    (r: IStagePieceworkRecord): boolean => {
      if (isRecordExcludedFromPieceWage(r, prices, harvestGroupList, isGroupStage ? p3Groups : undefined)) return true;
      // 自定义小组分区（非 phase3）的记录：按 groupId 直接查当前分区小组的「② 不参与本人计件工资」
      if (isGroupStage && r.groupId) {
        return p3Groups.find(g => g.id === r.groupId)?.excludePieceWage === true;
      }
      return false;
    },
    [prices, harvestGroupList, isGroupStage, p3Groups],
  );

  /** 月度汇总（按姓名聚合，含每日明细） */
  const monthlySummary = useMemo(() => {
    const monthRecords = records.filter(r => r.stageKey === stageKey && r.year === year && r.month === month);

    // 个人产量均分（2026-10-07 需求 4.1，静默计算，不影响录入时的共享产量）：
    //   一岗多人（岗位固定单价模式下）与「元/架」硬共享产量岗位，多人同一共享产量，
    //   个人产量 = 当日产量 ÷ 当日该岗位实际出勤人数（非调休行数）。
    const isSharePos = (position: string): boolean => {
      const p = prices[stageKey]?.find(x => x.name === position);
      /**
       * 第三阶段（2026-10-25 修订）：岗位单价设置里配了「一岗多人」或「元/架」硬共享的岗位，
       * 仍按当日在岗人数均分（与工资口径一致）；其余未分组记录是单人产量。
       */
      if (stageKey === 'phase3') return isPhase3SharedPosition(p);
      // 2026-11-25：采收下架强制共享（见 ensureDownMachinePosition）
      if (isDownMachinePosition(position)) return true;
      return isHardSharePosition(p) || (wageCalcMode === 'position' && isMultiHeadcountPosition(p));
    };
    /** 记录级判定：第三阶段小组行的个人产量已在组内均分，不再二次均分 */
    const isShareRecord = (r: IStagePieceworkRecord): boolean =>
      // 2026-11-12：小组行（第三阶段搔菌 / 自定义小组分区）个人产量已在组内均分，不再二次均分
      !r.groupId && isSharePos(r.position) &&
      // 2026-11-11：「各自产量」模式下每行产量即个人产量，不再均分
      // 2026-11-26：采收下架不认「各自产量」（工资恒按共享口径），否则产量与工资会不一致
      (!individualQtyKeys.has(makeQtyShareKey(r.year, r.month, r.day, r.position))
        || isDownMachinePosition(r.position));
    const attendMap = new Map<string, number>();
    for (const r of monthRecords) {
      if (r.isOnLeave || !isShareRecord(r)) continue;
      const k = `${r.day}|${r.position}`;
      attendMap.set(k, (attendMap.get(k) || 0) + 1);
    }
    const personalQty = (r: IStagePieceworkRecord): number => {
      if (r.isOnLeave) return 0;
      // 2026-11-25：录入默认「袋」，单价多为「元/框」→ 先换算到单价单位再均分，
      // 个人产量（框）= 产量（袋）÷ 12 ÷ 当日在岗人数，与工资口径一致。
      const cfg = prices[stageKey]?.find(p => p.name === r.position);
      const targetUnit = (cfg?.unit || r.unit) as PieceworkUnit;
      const converted = r.unit && targetUnit
        ? convertQuantity(r.quantity, r.unit as PieceworkUnit, targetUnit)
        : r.quantity;
      if (!isShareRecord(r)) return converted;
      return converted / Math.max(1, attendMap.get(`${r.day}|${r.position}`) || 1);
    };

    // 按姓名聚合
    const groupMap = new Map<string, {
      name: string;
      totalQty: number;
      totalWage: number;
      /** 当月各岗位出现次数（取次数最多者为主岗位，供月度汇总预览分组用） */
      posCount: Map<string, number>;
      /** 每日记录：day -> { position, quantity, wage } */
      daily: Map<number, { position: string; quantity: number; wage: number; isOnLeave?: boolean }>;
    }>();
    for (const r of monthRecords) {
      const n = r.name?.trim();
      if (!n) continue;
      if (!groupMap.has(n)) {
        groupMap.set(n, { name: n, totalQty: 0, totalWage: 0, posCount: new Map(), daily: new Map() });
      }
      const row = groupMap.get(n)!;
      // 调休人员产量/工资为 0；共享岗位按当日出勤人数均分个人产量
      const qty = personalQty(r);
      // 2026-12-24：② 不参与本人计件工资 → 月度汇总里工资同样按 0 计（产量照常累计）
      const wage = r.isOnLeave ? 0 : (isWageExcludedOfRecord(r) ? 0 : r.dailyWage);
      row.totalQty += qty;
      row.totalWage += wage;
      const posName = (r.position || '').trim();
      if (posName) row.posCount.set(posName, (row.posCount.get(posName) || 0) + 1);
      row.daily.set(r.day, { position: r.position, quantity: qty, wage, isOnLeave: r.isOnLeave });
    }
    return Array.from(groupMap.values()).map(r => ({
      ...r,
      position: Array.from(r.posCount.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '',
      totalQty: Number(r.totalQty.toFixed(2)),
      totalWage: Number(r.totalWage.toFixed(2)),
    })).sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  }, [records, stageKey, year, month, prices, wageCalcMode, individualQtyKeys, isWageExcludedOfRecord]);

  /** 姓名搜索过滤 */
  const searchNames = useMemo(() => parseNameSearch(nameSearch), [nameSearch]);
  const filteredMonthly = useMemo(() => {
    if (searchNames.length === 0) return monthlySummary;
    return monthlySummary.filter(r => searchNames.some(kw => r.name.includes(kw)));
  }, [monthlySummary, searchNames]);

  /** 添加行 */
  const handleAddRow = useCallback(() => {
    const nextSeq = dayRecords.length > 0 ? Math.max(...dayRecords.map(r => r.seq)) + 1 : 1;
    const initPosition = stagePrices[0]?.name || '';
    // 2026-09-22 需求 2：烘干包装默认产量单位为 kg——仅单价（元/kg）岗位联动默认产量
    const initPosCfg = stagePrices[0];
    const kgLinked = stageKey !== 'drying' || initPosCfg?.unit === 'kg';
    const initQuantity = kgLinked && effectiveDefaultQuantity > 0 ? effectiveDefaultQuantity : 0;
    // 前段/后段统一：袋/框跟随本车间批量单位，其它单位保持岗位配置
    const initUnit: PieceworkUnit = entryUnitFor(stagePrices[0]?.unit);
    /** 2026-11-11：当日该岗位若为「各自产量」，新行同样打标（切换岗位后由 recalc 兜底） */
    const inheritedMode = inheritQtyShareMode(initPosition);
    const newRecord: IStagePieceworkRecord = {
      id: `sp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      stageKey,
      year,
      month,
      day,
      seq: nextSeq,
      name: '',
      position: initPosition,
      quantity: initQuantity,
      unit: initUnit,
      dailyWage: calcDailyWage(initQuantity, initPosition, stageKey, prices, initUnit),
      isOnLeave: false,
      isSubstitute: false,
      // 2026-11-11：当日该岗位若为「各自产量」，新行同样打标
      ...(inheritedMode ? { qtyShareMode: inheritedMode } : {}),
    };
    // 前段：添加后按统一规则重算当日行；后段：添加后即时重算当日行工资
    //（新行会改变同岗在岗人数，影响一岗多人分摊；新增行工资由统一重算得出，而非仅靠预填值）
    setRecords(prev => (isFrontStage
      ? recalcFrontDayRows([...prev, newRecord])
      : recalcBackDayRows([...prev, newRecord])));
  }, [dayRecords, stageKey, year, month, day, stagePrices, setRecords, effectiveDefaultQuantity, prices, isFrontStage, recalcFrontDayRows, recalcBackDayRows, inheritQtyShareMode]);

  /** 按岗位默认人员批量添加（2026-10-04：严格口径 + 先预览再执行） */
  const handleAddDefaultWorkers = useCallback((positionName: string) => {
    const posCfg = findPriceCfg(positionName);
    const defaults = posCfg?.defaultWorkers?.filter(Boolean) || [];
    if (defaults.length === 0) {
      toast.info(`岗位「${positionName}」未设置默认人员`);
      return;
    }
    // 严格口径逐人归类（A2 单一真源）：已离职 → 调休/请假/缺勤 → 无考勤记录 → 已存在
    const existingNames = new Set(
      dayRecords.map((r) => (r.name || '').trim()).filter(Boolean) as string[],
    );
    const initQuantity = effectiveDefaultQuantity > 0 ? effectiveDefaultQuantity : 0;
    // 前段/后段统一：袋/框跟随本车间批量单位，其它单位保持岗位配置
    const initUnit: PieceworkUnit = entryUnitFor(posCfg?.unit);
    const adds: Array<{ name: string; position: string; quantity: number; unit: PieceworkUnit; undetermined: boolean }> = [];
    const skips: Array<{ name: string; position: string; reason: StageDaySkipReason }> = [];
    const seen = new Set<string>();
    for (const wn of defaults) {
      const name = wn.trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      const cls = classifyStageDayWorker({
        name, employees, attendanceRecords, year, month, day, takenNames: existingNames,
      });
      if (cls.kind === 'skip') {
        skips.push({ name, position: positionName, reason: cls.reason });
        continue;
      }
      adds.push({
        name,
        position: positionName,
        quantity: initQuantity,
        unit: initUnit,
        undetermined: cls.kind === 'undetermined',
      });
    }
    if (adds.length === 0) {
      // 无任何可新增候选 → 沿用现有 toast 文案，不弹窗
      const skipParts: string[] = [];
      const cnt = (r: StageDaySkipReason) => skips.filter((s) => s.reason === r).length;
      if (cnt('existing') > 0) skipParts.push(`${cnt('existing')} 人已存在`);
      if (cnt('resigned') > 0) skipParts.push(`${cnt('resigned')} 人已离职`);
      if (cnt('absent-explicit') > 0) skipParts.push(`${cnt('absent-explicit')} 人当日调休/请假/缺勤`);
      if (cnt('no-record') > 0) skipParts.push(`${cnt('no-record')} 人当日无考勤记录`);
      toast.info(`没有可添加的人员${skipParts.length > 0 ? `：${skipParts.join('、')}` : ''}`);
      return;
    }
    // 预览 → 确认 → 执行：additions 在 updater 外预计算，确认后仅追加勾选人员
    const baseSeq = dayRecords.length > 0 ? Math.max(...dayRecords.map((r) => r.seq)) : 0;
    openGeneratePreview({
      adds,
      skips,
      additions: adds.map((a, i) => ({
        id: `sp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${i + 1}`,
        stageKey,
        year,
        month,
        day,
        seq: baseSeq + i + 1,
        name: a.name,
        position: a.position,
        quantity: a.quantity,
        unit: a.unit,
        dailyWage: calcDailyWage(a.quantity, a.position, stageKey, prices, a.unit),
        isOnLeave: false,
        isSubstitute: false,
      })),
    });
  }, [dayRecords, findPriceCfg, stageKey, year, month, day, employees, attendanceRecords, effectiveDefaultQuantity, prices, isFrontStage, openGeneratePreview]);

  /**
   * 一键添加（后段：烘干包装/鲜菇包装专用）—— 2026-10-04：严格口径 + 先预览再执行
   *
   * 候选人员 = 「四阶段」在职人员（岗位推断为四阶段，与人员联想同一池）。
   * 严格口径（classifyStageDayWorker 单一真源）：
   *  - 已离职 → 跳过；当日考勤 rest/leave/absent → 跳过；
   *  - 当日无考勤记录 → 也跳过（Q1）；当日已存在 → 跳过；
   *  - 姓名无法匹配档案（本池按档案遍历，不会出现）→ 保留提示。
   * 岗位自动分配：按员工档案岗位与阶段岗位名匹配，产量填入每日默认产量。
   */
  const handleOneClickAdd = useCallback(() => {
    const pool = employees.filter(e =>
      e.name &&
      isEmployeeActiveOn(e, year, month, day) &&
      inferStageFromPosition(e.position) === 4,
    );
    if (pool.length === 0) {
      toast.info('未找到四阶段在职人员，请先在人事档案中维护四阶段岗位（烘干包装/切根分选/叉车等）');
      return;
    }
    const existingNames = new Set(dayRecords.map(r => (r.name || '').trim()).filter(Boolean) as string[]);
    const initQuantity = effectiveDefaultQuantity > 0 ? effectiveDefaultQuantity : 0;
    const adds: Array<{ name: string; position: string; quantity: number; unit: PieceworkUnit; undetermined: boolean }> = [];
    const skips: Array<{ name: string; position: string; reason: StageDaySkipReason }> = [];
    for (const emp of pool) {
      const name = emp.name.trim();
      const cls = classifyStageDayWorker({
        name, employees, attendanceRecords, year, month, day, takenNames: existingNames,
      });
      if (cls.kind === 'skip') {
        skips.push({ name, position: emp.position, reason: cls.reason });
        continue;
      }
      const posCfg = pickPositionForEmployee(emp.position, stagePrices);
      // 2026-09-22 需求 2：烘干包装默认产量单位为 kg——仅单价（元/kg）岗位联动默认产量
      const kgLinked = stageKey !== 'drying' || posCfg?.unit === 'kg';
      adds.push({
        name,
        position: posCfg?.name || '',
        quantity: kgLinked ? initQuantity : 0,
        unit: entryUnitFor(posCfg?.unit),
        undetermined: cls.kind === 'undetermined',
      });
    }
    if (adds.length === 0) {
      // 无任何可添加候选 → 沿用现有 toast 文案，不弹窗
      const skipParts: string[] = [];
      const cnt = (r: StageDaySkipReason) => skips.filter((s) => s.reason === r).length;
      if (cnt('existing') > 0) skipParts.push(`${cnt('existing')} 人已存在`);
      if (cnt('resigned') > 0) skipParts.push(`${cnt('resigned')} 人已离职`);
      if (cnt('absent-explicit') > 0) skipParts.push(`${cnt('absent-explicit')} 人当日调休/请假/缺勤`);
      if (cnt('no-record') > 0) skipParts.push(`${cnt('no-record')} 人当日无考勤记录`);
      toast.info(`没有可添加的人员${skipParts.length > 0 ? `：${skipParts.join('、')}` : ''}`);
      return;
    }
    // 预览 → 确认 → 执行
    const baseSeq = dayRecords.length > 0 ? Math.max(...dayRecords.map(r => r.seq)) : 0;
    openGeneratePreview({
      adds,
      skips,
      additions: adds.map((a, i) => ({
        id: `sp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${i + 1}`,
        stageKey,
        year,
        month,
        day,
        seq: baseSeq + i + 1,
        name: a.name,
        position: a.position,
        quantity: a.quantity,
        unit: a.unit,
        dailyWage: calcDailyWage(a.quantity, a.position, stageKey, prices, a.unit),
        isOnLeave: false,
        isSubstitute: false,
      })),
    });
  }, [employees, dayRecords, stageKey, year, month, day, attendanceRecords, effectiveDefaultQuantity, prices, stagePrices, openGeneratePreview]);

  /**
   * 一键生成当日记录（前段：第一/二/三阶段专用，A2/A4）—— 2026-10-04：严格口径 + 先预览再执行
   *
   * 走 buildStageDayAdditions（内部已切换为严格口径：无考勤记录也跳过，Q1）。
   * 流程：点击 → 计算候选（不写库）→ 弹窗预览 → 确认后仅追加勾选人员。
   * 无任何候选 → 沿用现有 toast 文案，不弹窗。
   * 2026-11-12：自定义分区（前段/后段）同样开放一键生成。
   */
  const handleOneClickGenerateDay = useCallback(() => {
    if (!isFrontStage && !isCustomStageZoneKey(stageKey)) return;
    const frontStageKey = stageKey;
    /**
     * 2026-11-12：小组模式 = 第三阶段搔菌岗位 或 mode='group' 的自定义分区。
     * 该（些）岗位不再按「岗位默认人员」逐人生成，而是按小组配置的默认组员生成。
     */
    const groupModeOn = isGroupStage && (isPhase3Stage ? !!groupPosition : true);
    /**
     * 小组待生成任务：每个小组 × 该组「岗位设置」里勾选的岗位。
     * 组员 = 配置的默认组员（当日生成时自动带入，离职/调休/缺勤仍会被跳过）。
     */
    const groupJobs: Array<{ groupId: string; position: string; unit: PieceworkUnit }> = [];
    if (groupModeOn) {
      for (const g of p3Groups) {
        if (g.members.filter(m => (m || '').trim()).length === 0) continue;
        for (const pos of resolveGroupPositions(g)) {
          const cfg = findPriceCfg(pos);
          if (!cfg) continue; // 岗位已在「岗位/单价」中删除 → 跳过
          // 录入口径：袋/框跟随本车间批量单位（2026-11-29 第三阶段也支持框），
          // 工资计算时再自动 袋→框 换算（2026-11-14 修正单价 12 倍偏差）
          groupJobs.push({ groupId: g.id, position: pos, unit: groupEntryUnit(cfg.unit, stageUnit) });
        }
      }
    }
    /** 小组模式下：被小组接管的岗位不再走「岗位默认人员」生成，避免重复建行 */
    const groupOwnedPositions = new Set(groupJobs.map(j => j.position));
    const pricesForGen: StagePositionPrices = groupModeOn
      ? { ...prices, [stageKey]: (prices[stageKey] || []).filter(p => !groupOwnedPositions.has(p.name)) }
      : prices;
    const hasDefaultWorkers = (pricesForGen[frontStageKey] || []).some(p => (p.defaultWorkers || []).some(n => (n || '').trim()));
    if (!hasDefaultWorkers && groupJobs.length === 0) {
      toast.info('未配置岗位默认人员（第三阶段搔菌岗位请先在「小组配置」中添加组员），请先在设置中维护');
      return;
    }
    const existingNames = new Set(dayRecords.map(r => (r.name || '').trim()).filter(Boolean) as string[]);
    const baseSeq = dayRecords.length > 0 ? Math.max(...dayRecords.map(r => r.seq)) : 0;
    const receipt = buildStageDayAdditions({
      stageKey: frontStageKey,
      year, month, day,
      prices: pricesForGen,
      employees,
      attendanceRecords,
      existingNames,
      baseSeq,
      idPrefix: `sp-gen-${frontStageKey}`,
      defaultQuantity: effectiveDefaultQuantity > 0 ? effectiveDefaultQuantity : 0,
    });

    // ===== 小组模式：按「小组配置」的默认组员 × 岗位建成行（产量留 0，由卡片上的「组产量」统一录入后均分） =====
    const taken = new Set<string>(existingNames);
    for (const a of receipt.additions) taken.add((a.name || '').trim());
    const groupAdds: Array<{ name: string; groupId: string; position: string; unit: PieceworkUnit; undetermined: boolean }> = [];
    const groupSkips: Array<{ name: string; position: string; reason: StageDaySkipReason }> = [];
    for (const job of groupJobs) {
      const group = p3Groups.find(g => g.id === job.groupId);
      const members = (group?.members ?? []).map(m => (m || '').trim()).filter(Boolean);
      for (const nm of members) {
        const cls = classifyStageDayWorker({
          name: nm, employees, attendanceRecords, year, month, day, takenNames: taken,
        });
        if (cls.kind === 'skip') {
          groupSkips.push({ name: nm, position: job.position, reason: cls.reason });
          continue;
        }
        groupAdds.push({
          name: nm, groupId: job.groupId, position: job.position,
          // 单位取「录入口径」：卡片按袋录入，行内数量就是袋数，
          // 工资由 calcDailyWageRaw 按 袋→框 换算后再乘岗位单价（2026-11-14）
          unit: job.unit, undetermined: cls.kind === 'undetermined',
        });
      }
    }

    if (receipt.additions.length === 0 && groupAdds.length === 0) {
      const skipParts: string[] = [];
      if (receipt.skippedResigned > 0) skipParts.push(`${receipt.skippedResigned} 人已离职`);
      if (receipt.skippedNotPresent > 0) skipParts.push(`${receipt.skippedNotPresent} 人当日调休/请假/缺勤`);
      if (receipt.skippedNoRecord > 0) skipParts.push(`${receipt.skippedNoRecord} 人当日无考勤记录`);
      if (receipt.skippedExisting > 0) skipParts.push(`${receipt.skippedExisting} 人已存在`);
      if (groupSkips.length > 0) skipParts.push(`${groupSkips.length} 人小组内跳过`);
      toast.info(`没有可生成的人员${skipParts.length > 0 ? `（${skipParts.join('、')}）` : ''}`);
      return;
    }

    const baseSeq2 = baseSeq + receipt.additions.length;
    const groupAdditions: IStagePieceworkRecord[] = groupAdds.map((a, i) => ({
      id: `sp-p3g-${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${i + 1}`,
      stageKey,
      year, month, day,
      seq: baseSeq2 + i + 1,
      name: a.name,
      position: a.position,
      quantity: 0,
      unit: a.unit as IStagePieceworkRecord['unit'],
      dailyWage: 0,
      isOnLeave: false,
      isSubstitute: false,
      groupId: a.groupId,
      groupYield: 0,
      /** 批次二（下班后）组产量（2026-11-14）：生成时置 0，录入组产量后由重算回写 */
      groupSecondaryYield: 0,
      earlyLeave: false,
    }));

    // 预览 → 确认 → 执行（additions 已由 buildStageDayAdditions 预计算，含一岗多人分摊工资）
    openGeneratePreview({
      adds: [
        ...receipt.pendingAdds.map(a => ({
          name: a.name,
          position: a.position,
          quantity: a.quantity,
          unit: a.unit,
          undetermined: a.undetermined,
        })),
        ...groupAdds.map(a => ({
          name: a.name,
          position: a.position,
          quantity: 0,
          unit: a.unit,
          undetermined: a.undetermined,
        })),
      ],
      skips: [...receipt.skippedDetail, ...groupSkips],
      additions: [...receipt.additions, ...groupAdditions],
    });
  }, [isFrontStage, stageKey, stagePrices, dayRecords, year, month, day, prices, employees, attendanceRecords, effectiveDefaultQuantity, openGeneratePreview, isGroupStage, isPhase3Stage, groupPosition, p3Groups, resolveGroupPositions, findPriceCfg]);

  /** 更新行 */
  const handleUpdateRecord = useCallback((id: string, field: keyof IStagePieceworkRecord, rawValue: string | number | boolean) => {    setRecords(prev => {
      let value = rawValue;
      // R0（2026-09-20）：袋/架/箱单位数量须为非负整数（架/箱与袋口径一致，isIntegerCountUnit 统一判定）
      if (field === 'quantity' && typeof value === 'number') {
        const target0 = prev.find(r => r.id === id);
        const p3OneDecimal = stageKey === 'phase3' && isPhase3OneDecimalPosition(target0?.position);
        // 第三阶段未分组记录：人工录入产量为非负整数（2026-10-25）；2026-12-30 起喷水允许 1 位小数
        if (target0 && stageKey === 'phase3' && !target0.groupId) {
          value = p3OneDecimal ? toNonNegativeQty1(value) : toNonNegativeInt(value);
        } else if (target0 && !p3OneDecimal && isIntegerCountUnit(target0.unit)) {
          value = Math.max(0, Math.floor(value));
        }
      }
      // === 重复人员检测：修改姓名时，同日跨阶段同名检查 ===
      if (field === 'name' && typeof value === 'string' && value.trim()) {
        const target = prev.find(r => r.id === id);
        if (target) {
          const newName = value.trim();
          if (newName !== target.name?.trim()) {
            const dup = prev.find(r =>
              r.id !== id &&
              r.stageKey !== stageKey && // 跨阶段
              r.year === target.year &&
              r.month === target.month &&
              r.day === target.day &&
              !r.isSubstitute && // 顶岗人员不参与重复判定
              r.name?.trim() === newName,
            );
            if (dup) {
              // 跨阶段重名提示：dup.stageKey 可能是自定义分区，走带兜底的查找
              const cfg2 = getStageConfigByKey(dup.stageKey);
              toast.warning(`【重复】${newName} 已在【${cfg2?.label || dup.stageKey}】当日登记，同一人同一天不允许出现在两个阶段`);
            }
          }
        }
      }

      // === F2：一岗多人岗位共用产量——手动修改任一行产量时，同 日期+岗位 的所有非调休行同步为同一值（不按人数拆分） ===
      // === 硬共享产量（2026-09-22 口径）：元/架岗位共享产量——不设置一岗多人也同步共享值，产量按出勤人数均分、单价不变 ===
      // 2026-10-25 修订：第三阶段只有「一岗多人 / 元·架硬共享」岗位保留跨行同步（共享产量），
      // 其余未分组记录为单人产量、互不影响；小组行产量由「小组产量」驱动，不在此同步。
      if (field === 'quantity' && typeof value === 'number') {
        const target = prev.find(r => r.id === id);
        const posCfg = target ? prices[stageKey]?.find(p => p.name === target.position) : undefined;
        const shareable = !!target && !target.isOnLeave && !target.groupId;
        const isMultiSync = shareable && isMultiHeadcountPosition(posCfg) &&
          (stageKey === 'phase3' || wageCalcMode === 'position');
        // 2026-11-11：「各自产量」模式下每行产量独立，禁止跨行同步（否则一改就把别人的产量覆盖掉）
        const isHardSharePos = shareable && !isMultiSync && isHardSharePosition(posCfg);
        const isIndividualGroup = isHardSharePos && !!target && prev.some(r =>
          r.qtyShareMode === 'individual' &&
          r.stageKey === stageKey &&
          r.year === target.year && r.month === target.month && r.day === target.day &&
          r.position === target.position,
        );
        const isHardShareSync = isHardSharePos && !isIndividualGroup;
        if (isMultiSync || isHardShareSync) {
          // 该岗位当日实际出勤人数（非调休行数，含顶岗）
          const attend = prev.filter(r =>
            r.stageKey === stageKey &&
            r.year === target.year && r.month === target.month && r.day === target.day &&
            r.position === target.position && !r.isOnLeave,
          ).length;
          // 2026-11-12：共享产量同步后按分守恒分摊，Σ 与「产量 × 单价」严格一致
          const targets = prev.filter(r =>
            r.stageKey === stageKey &&
            r.year === target.year && r.month === target.month && r.day === target.day &&
            r.position === target.position && !r.isOnLeave,
          );
          const entries = targets.map(r => ({
            row: r,
            key: 'sync',
            raw: isMultiSync
              ? calcPositionModeWageRaw({
                  quantity: value,
                  positionName: r.position,
                  stageKey,
                  prices,
                  recordUnit: r.unit,
                  attendCount: attend,
                  formula: wageFormula,
                })
              : calcHardShareWageRaw({
                  quantity: value,
                  positionName: r.position,
                  stageKey,
                  prices,
                  recordUnit: r.unit,
                  attendCount: attend,
                  overridePrice: rowPriceOverride(r, posCfg),
                }),
          }));
          const wageById = allocateWageCents(entries);
          return prev.map(r => {
            if (r.stageKey !== stageKey ||
                r.year !== target.year || r.month !== target.month || r.day !== target.day ||
                r.position !== target.position || r.isOnLeave) return r;
            // 未分组记录：同步产量同样视为人工产量（不再跟随每日默认产量）
            // 2026-11-21：放开到第一/第二阶段（共享产量岗位同步后同样固化）
            const manual = !r.groupId ? { manualQuantity: true as const } : {};
            return { ...r, quantity: value, dailyWage: wageById.get(r.id) ?? 0, ...manual };
          });
        }
      }

      const next = prev.map(r => {
        if (r.id !== id) return r;
        const updated = { ...r, [field]: value };
        // 未分组记录：行内人工改写产量 → 标记人工值，此后不再跟随每日默认产量
        // 2026-11-21：放开到第一/第二阶段（个人产量可手工修正）
        if (field === 'quantity' && !r.groupId) {
          updated.manualQuantity = true;
        }
        // 调休切换：产量/工资归零
        if (field === 'isOnLeave') {
          if (value === true) {
            updated.quantity = 0;
            updated.dailyWage = 0;
            // 调休期间产量归零 → 取消人工标记，恢复出勤后重新跟随每日默认产量
            updated.manualQuantity = false;
          } else {
            updated.dailyWage = calcDailyWage(r.quantity, r.position, stageKey, prices, r.unit);
          }
        }
        // 岗位/产量变动：非调休时重算工资
        if (field === 'position' || field === 'quantity') {
          if (!updated.isOnLeave) {
            updated.dailyWage = calcDailyWage(
              field === 'quantity' ? (value as number) : r.quantity,
              field === 'position' ? (value as string) : r.position,
              stageKey,
              prices,
              updated.unit,
            );
          } else {
            updated.dailyWage = 0;
          }
        }
        return updated;
      });
      // 前段：任何字段变化后按统一规则重算当日行（岗位/调休/顶岗变化会改变同岗在岗人数，影响一岗多人分摊）
      // 后段：同样即时统一重算当日行，保证编辑后当日所有行工资与出勤/单价口径即时同步
      return isFrontStage ? recalcFrontDayRows(next) : recalcBackDayRows(next);
    });
  }, [setRecords, stageKey, prices, wageCalcMode, wageFormula, isFrontStage, isPhase3Stage, recalcFrontDayRows, recalcBackDayRows]);

  /**
   * 把「已删除小组」的当日记录转为未分组记录（2026-11-22）
   *
   * 背景：小组配置删除后，该组当天的既有记录仍保留（不静默删数据），
   * 会以「已删除的小组」卡片呈现。用户若想彻底清理，点卡片上的「转为未分组」：
   *   - 清空 groupId / 组产量 / 提前下班标记；
   *   - 产量保留为人工值（manualQuantity），避免被「每日默认产量」覆盖；
   *   - 立即按单人产量重算当日工资。
   * 只处理**当前日期**的记录，历史月份数据不受影响。
   */
  const detachDeletedGroup = useCallback((groupId: string) => {
    setRecords(prev => recalcFrontDayRows(
      detachRecordsFromDeletedGroup(prev, { stageKey, year, month, day, groupId }),
    ));
    toast.success('已转为「未分组记录」：组归属已清除，个人产量保留为人工值');
  }, [setRecords, stageKey, year, month, day, recalcFrontDayRows]);

  /**
   * 恢复为「每日默认产量」（2026-10-25 第三阶段未分组记录）：
   * 清除行内人工产量标记 → 立即按当前每日默认产量重算该行产量与工资。
   */
  const handleResetManualQuantity = useCallback((id: string) => {
    setRecords(prev => recalcFrontDayRows(prev.map(r => (
      r.id === id ? { ...r, manualQuantity: false } : r
    ))));
  }, [setRecords, recalcFrontDayRows]);

  /** 切换单位：同时按新单位重算工资（袋↔框 换算会影响工资） */
  const handleUnitChange = useCallback((id: string, unit: PieceworkUnit) => {
    setRecords(prev => {
      const next = prev.map(r => {
        if (r.id !== id) return r;
        const updated = { ...r, unit };
        if (!updated.isOnLeave) {
          updated.dailyWage = calcDailyWage(updated.quantity, updated.position, stageKey, prices, unit);
        } else {
          updated.dailyWage = 0;
        }
        return updated;
      });
      // 后段：换单位后统一重算当日行（岗位固定单价模式下一岗多人分摊口径同步）
      return isFrontStage ? next : recalcBackDayRows(next);
    });
  }, [setRecords, stageKey, prices, isFrontStage, recalcBackDayRows]);

  /** 行级单价覆盖（2026-09-22 需求 1）：修改/清除当日行单价（仅影响该行工资；一岗多人岗位不可修改） */
  const handlePriceOverride = useCallback((id: string, value: number | null) => {
    setRecords(prev => {
      const target = prev.find(r => r.id === id);
      if (!target) return prev;
      const posCfg = prices[stageKey]?.find(p => p.name === target.position);
      const allowed = !!posCfg && !isMultiHeadcountPosition(posCfg);
      const next = prev.map(r => {
        if (r.id !== id) return r;
        if (!allowed || value === null) {
          const { unitPrice: _removed, ...rest } = r;
          return rest as IStagePieceworkRecord;
        }
        return { ...r, unitPrice: value };
      });
      // 统一重算当日行工资（行级单价覆盖已在各重算路径生效）
      return isFrontStage ? recalcFrontDayRows(next) : recalcBackDayRows(next);
    });
  }, [setRecords, prices, stageKey, isFrontStage, recalcFrontDayRows, recalcBackDayRows]);

  /** 删除行 */
  const handleDeleteRow = useCallback((id: string) => {
    setRecords(prev => {
      const next = prev.filter(r => r.id !== id);
      // 前段：删除后按统一规则重算当日行；后段：删除后即时重算当日行（在岗人数变化，影响一岗多人分摊）
      return isFrontStage ? recalcFrontDayRows(next) : recalcBackDayRows(next);
    });
  }, [setRecords, isFrontStage, recalcFrontDayRows, recalcBackDayRows]);

  // ============ 导出：计件明细表 ============
  // 文件名：年月日计件明细表
  // 列：序号、姓名、总产量、选定月/1日（岗位、产量、工资）…至选定月/30_31日（岗位、产量、工资）
  const handleExportDetail = async () => {
    const daysInMonth = getDaysInMonth(year, month);
    const rows = filteredMonthly.length > 0 ? filteredMonthly : monthlySummary;
    if (rows.length === 0) {
      toast.warning('暂无数据可导出');
      return;
    }
    const data: (string | number | null)[][] = [];
    data.push([`${cfg.label}计件明细表`]);
    // P1-9：导出年月/日期列统一 yyyy-mm / yyyy-mm-dd（仅输出侧）
    data.push([`年月：${formatMonthYm(`${year}-${month}`)}`]);
    data.push([]);

    // 表头：序号、姓名、总产量、每日三列（岗位、产量、工资）
    const header: (string | number)[] = ['序号', '姓名', '总产量'];
    for (let d = 1; d <= daysInMonth; d++) {
      const dYmd = formatDateYmd(`${year}-${month}-${d}`);
      header.push(`${dYmd}-岗位`, `${dYmd}-产量`, `${dYmd}-工资`);
    }
    data.push(header);

    rows.forEach((r, i) => {
      const row: (string | number | null)[] = [i + 1, r.name, r.totalQty];
      for (let d = 1; d <= daysInMonth; d++) {
        const dd = r.daily.get(d);
        if (dd) {
          if (dd.isOnLeave) {
            row.push('调休', 0, 0);
          } else {
            row.push(dd.position, dd.quantity, dd.wage);
          }
        } else {
          row.push('', '', '');
        }
      }
      data.push(row);
    });

    // 合计行
    const totalQty = rows.reduce((s, r) => s + r.totalQty, 0);
    const totalWage = rows.reduce((s, r) => s + r.totalWage, 0);
    const totalRow: (string | number | null)[] = ['', '合计', Number(totalQty.toFixed(2)), Number(totalWage.toFixed(2))];
    for (let d = 1; d <= daysInMonth; d++) totalRow.push('', '', '');
    data.push(totalRow);

    const cols: { width: number }[] = [{ width: 6 }, { width: 12 }, { width: 10 }];
    for (let d = 1; d <= daysInMonth; d++) cols.push({ width: 12 }, { width: 10 }, { width: 10 });

    await downloadStyledExcel({
      fileName: `${year}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}计件明细表.xlsx`,
      sheetName: '计件明细',
      data,
      columns: cols,
      freeze: { xSplit: 3, ySplit: 4 },
      titleRowIndices: [0],
      headerRowIndices: [3],
      totalRowIndices: [data.length - 1],
    });
    toast.success('计件明细表已导出');
  };

  // ============ 导出：计件月度汇总核对表 ============
  // 文件名：年月（对应阶段）计件汇总核对表
  // 表头两行：
  //   第一行：序号(合并2行) 姓名(合并2行) 总产量(合并2行) 合计工资(合并2行) 每日日期(合并2列：产量、工资)
  //   第二行：(空) (空) (空) (空) 产量 工资 ...（每天重复）
  const handleExportMonthlyVerification = async () => {
    const daysInMonth = getDaysInMonth(year, month);
    const rows = filteredMonthly.length > 0 ? filteredMonthly : monthlySummary;
    if (rows.length === 0) {
      toast.warning('暂无数据可导出');
      return;
    }
    const data: (string | number | null)[][] = [];
    data.push([`${cfg.label}计件月度汇总核对表`]);
    // P1-9：导出年月/日期列统一 yyyy-mm / yyyy-mm-dd（仅输出侧）
    data.push([`年月：${formatMonthYm(`${year}-${month}`)}`]);
    data.push([]);

    // 表头第一行：序号、姓名、总产量、合计工资、每日日期（占两列）
    const headerRow1: (string | number)[] = ['序号', '姓名', '总产量', '合计工资'];
    for (let d = 1; d <= daysInMonth; d++) {
      headerRow1.push(formatDateYmd(`${year}-${month}-${d}`), '');
    }
    data.push(headerRow1);

    // 表头第二行：前4列空（与第一行合并），每日下方为"产量"、"工资"
    const headerRow2: (string | number)[] = ['', '', '', ''];
    for (let d = 1; d <= daysInMonth; d++) {
      headerRow2.push('产量', '工资');
    }
    data.push(headerRow2);

    rows.forEach((r, i) => {
      const row: (string | number | null)[] = [i + 1, r.name, r.totalQty, r.totalWage];
      for (let d = 1; d <= daysInMonth; d++) {
        const dd = r.daily.get(d);
        if (dd) {
          if (dd.isOnLeave) {
            row.push(0, 0);
          } else {
            row.push(Number(dd.quantity.toFixed(2)), dd.wage);
          }
        } else {
          row.push('', '');
        }
      }
      data.push(row);
    });

    // 合计行
    const totalRow: (string | number | null)[] = ['', '合计',
      Number(rows.reduce((s, r) => s + r.totalQty, 0).toFixed(2)),
      Number(rows.reduce((s, r) => s + r.totalWage, 0).toFixed(2)),
    ];
    for (let d = 1; d <= daysInMonth; d++) totalRow.push('', '');
    data.push(totalRow);

    // 合并单元格：前4列纵向合并（表头第一行 + 第二行）
    const merges: { startRow: number; startCol: number; endRow: number; endCol: number }[] = [];
    const headerRow1Idx = 3; // 第一行表头在 data 中的索引（0:标题, 1:年月, 2:空行, 3:表头1）
    const headerRow2Idx = 4;
    for (let c = 0; c < 4; c++) {
      merges.push({ startRow: headerRow1Idx, startCol: c, endRow: headerRow2Idx, endCol: c });
    }
    // 每日日期横向合并（产量 + 工资两列）
    for (let d = 1; d <= daysInMonth; d++) {
      const startCol = 4 + (d - 1) * 2;
      merges.push({ startRow: headerRow1Idx, startCol, endRow: headerRow1Idx, endCol: startCol + 1 });
    }

    const cols: { width: number }[] = [{ width: 6 }, { width: 12 }, { width: 10 }, { width: 12 }];
    for (let d = 1; d <= daysInMonth; d++) cols.push({ width: 10 }, { width: 10 });

    await downloadStyledExcel({
      fileName: `${year}${String(month).padStart(2, '0')}（${cfg.label.replace('计件', '')}）计件汇总核对表.xlsx`,
      sheetName: '月度汇总核对',
      data,
      columns: cols,
      merges,
      freeze: { xSplit: 4, ySplit: 5 },
      titleRowIndices: [0],
      headerRowIndices: [3, 4],
      totalRowIndices: [data.length - 1],
    });
    toast.success('月度汇总核对表已导出');
  };

  const daysInMonth = getDaysInMonth(year, month);

  // ============ 当日跨阶段重复人员检测 ============
  // 从 recordsByDate 索引取当日全阶段数组（O(1) 取数），替代全量 records 扫描
  // 分区名称自定义（2026-09-29）：提示中的阶段名跟随自定义名称
  const { displayName: stageDisplayName } = useStagePieceworkNames();
  const duplicateNames: Array<{ name: string; stages: string[] }> = useMemo(() => {
    const dayAllStages = recordsByDate.get(`${year}-${month}-${day}`) || [];
    const nameToStages = new Map<string, Set<string>>();
    for (const r of dayAllStages) {
      const n = r.name?.trim();
      if (!n) continue;
      if (r.isSubstitute) continue; // 顶岗不参与重复判定
      // 2026-11-14：外包可在多个车间干活，不参与跨模块重复判定（用户定案）
      if (r.isOutsourced) continue;
      const label = stageDisplayName(r.stageKey);
      if (!nameToStages.has(n)) nameToStages.set(n, new Set());
      nameToStages.get(n)!.add(label);
    }
    const dups: Array<{ name: string; stages: string[] }> = [];
    for (const [name, ss] of nameToStages) {
      if (ss.size > 1) dups.push({ name, stages: Array.from(ss).sort() });
    }
    return dups;
  }, [recordsByDate, year, month, day, stageDisplayName]);

  // ============ 当日同阶段内重复人员检测（非顶岗） ============
  /**
   * 2026-12-03：上架类岗位允许同一天挂在两个小组（各自核算），
   * 同一个人也可能同时出现在两个小组的上架岗位上——这类行不再报「重复」。
   */
  const sameStageDupNames = useMemo(() => {
    const set = new Set<string>();
    const byName = new Map<string, IStagePieceworkRecord[]>();
    for (const r of dayRecords) {
      if (r.isSubstitute) continue;
      const n = r.name?.trim();
      if (!n) continue;
      const arr = byName.get(n);
      if (arr) arr.push(r); else byName.set(n, [r]);
    }
    for (const [n, rows] of byName) {
      if (rows.length < 2) continue;
      const allUpRack = rows.every(r => isDerivedGroupYieldPosition(r.position, findPriceCfg(r.position)));
      if (allUpRack) continue;
      set.add(n);
    }
    return set;
  }, [dayRecords, findPriceCfg]);

  // 月度汇总预览 JSX 记忆化：仅在月度数据/搜索词/月份变化时重渲（约 人数×天数 个单元格），
  // 切换日期（day）时不再重复渲染该区域——日期跳转性能关键优化
  const monthlyPreviewNode = useMemo(() => {
    if (monthlySummary.length === 0) return null;
    /** 第三阶段（2026-12-18 用户需求）：月度汇总预览改为「月度计件预览总表」式样 ——
     *  固定列（序号/姓名/岗位/是否在职/单价/个人当月总产量）+ 每日「产量 | 金额」两列 +
     *  按岗位分组小计（XX合计 N人）+ 总合计，表头两行冻结。其余阶段保持原样。 */
    const isPhase3 = stageKey === 'phase3';
    const renderPhase3Table = () => {
      const statusMap = new Map<string, boolean>();
      for (const emp of employees) {
        if (!emp.name || statusMap.has(emp.name)) continue;
        statusMap.set(emp.name, !parseResignationDate(emp.resignationDate || ''));
      }
      const cfgList = prices[stageKey] || [];
      const orderIdx = new Map<string, number>();
      cfgList.forEach((p, i) => orderIdx.set(p.name, i));
      const groupMap = new Map<string, typeof filteredMonthly>();
      for (const r of filteredMonthly) {
        const key = (r.position || '').trim() || '未填写岗位';
        const arr = groupMap.get(key);
        if (arr) arr.push(r); else groupMap.set(key, [r]);
      }
      const groupKeys = Array.from(groupMap.keys()).sort((a, b) => {
        const ia = orderIdx.has(a) ? orderIdx.get(a)! : 9999;
        const ib = orderIdx.has(b) ? orderIdx.get(b)! : 9999;
        if (ia !== ib) return ia - ib;
        return a.localeCompare(b, 'zh');
      });
      const num = (v: number) => (Math.abs(v) < 1e-9 ? '' : Number(v.toFixed(2)));
      const sumDaily = (rows: typeof filteredMonthly) => {
        const q = new Array<number>(daysInMonth).fill(0);
        const w = new Array<number>(daysInMonth).fill(0);
        for (const r of rows) {
          for (let d = 1; d <= daysInMonth; d++) {
            const dd = r.daily.get(d);
            if (!dd || dd.isOnLeave) continue;
            q[d - 1] += dd.quantity;
            w[d - 1] += dd.wage;
          }
        }
        return { q, w };
      };
      const grand = sumDaily(filteredMonthly);
      const grandQty = filteredMonthly.reduce((s, r) => s + r.totalQty, 0);
      const grandWage = filteredMonthly.reduce((s, r) => s + r.totalWage, 0);
      let seq = 0;
      return (
        <div className="overflow-auto max-h-[62vh]">
          <table className="w-full text-2xs whitespace-nowrap">
            <thead className="sticky top-0 z-20 bg-card">
              <tr className="border-b border-border">
                <th rowSpan={2} className="w-9 px-1 py-1.5 text-center font-medium border-b border-border">序号</th>
                <th rowSpan={2} className="w-16 px-1 py-1.5 text-left font-medium border-b border-border">姓名</th>
                <th rowSpan={2} className="w-20 px-1 py-1.5 text-left font-medium border-b border-border">岗位</th>
                <th rowSpan={2} className="w-14 px-1 py-1.5 text-center font-medium border-b border-border">是否在职</th>
                <th rowSpan={2} className="w-20 px-1 py-1.5 text-center font-medium border-b border-border">单价</th>
                <th rowSpan={2} className="w-20 px-1 py-1.5 text-center font-medium border-b border-border">个人当月总产量</th>
                {Array.from({ length: daysInMonth }, (_, d) => (
                  <th key={d} colSpan={2} className="px-1 py-1.5 text-center font-medium border-b border-l border-border">{d + 1}号</th>
                ))}
                <th rowSpan={2} className="w-20 px-1 py-1.5 text-right font-medium border-b border-l border-border">计件工资(元)</th>
              </tr>
              <tr className="border-b border-border">
                {Array.from({ length: daysInMonth }, (_, d) => (
                  <Fragment key={d}>
                    <th className="w-10 px-1 py-1 text-center font-normal text-muted-foreground border-l border-border/60">产量</th>
                    <th className="w-10 px-1 py-1 text-center font-normal text-muted-foreground">金额</th>
                  </Fragment>
                ))}
              </tr>
            </thead>
            <tbody>
              {groupKeys.map(key => {
                const rows = groupMap.get(key)!;
                const sub = sumDaily(rows);
                const subQty = rows.reduce((s, r) => s + r.totalQty, 0);
                const subWage = rows.reduce((s, r) => s + r.totalWage, 0);
                const cfg = cfgList.find(p => p.name === key);
                return (
                  <Fragment key={key}>
                    {rows.map(r => {
                      seq += 1;
                      const has = statusMap.has(r.name);
                      const active = statusMap.get(r.name);
                      return (
                        <tr key={`${key}-${r.name}`} className="border-b border-border/50 hover:bg-muted/20">
                          <td className="px-1 py-1 text-center text-muted-foreground">{seq}</td>
                          <td className="px-1 py-1">{r.name}</td>
                          <td className="px-1 py-1">{r.position || '—'}</td>
                          <td className="px-1 py-1 text-center">
                            {has ? (active ? <span className="text-success">是</span> : <span className="text-destructive">否</span>) : '—'}
                          </td>
                          <td className="px-1 py-1 text-center tabular-nums">{cfg ? `${cfg.price}元/${cfg.unit}` : '—'}</td>
                          <td className="px-1 py-1 text-center font-semibold text-success tabular-nums">{Number(r.totalQty.toFixed(2))}</td>
                          {Array.from({ length: daysInMonth }, (_, d) => {
                            const dd = r.daily.get(d + 1);
                            return (
                              <Fragment key={d}>
                                <td className="px-1 py-1 text-center tabular-nums border-l border-border/40">
                                  {dd ? (dd.isOnLeave ? <span className="text-muted-foreground/80">休</span> : Number(dd.quantity.toFixed(2))) : ''}
                                </td>
                                <td className="px-1 py-1 text-center tabular-nums text-muted-foreground">
                                  {dd && !dd.isOnLeave && dd.wage > 0 ? Number(dd.wage.toFixed(2)) : ''}
                                </td>
                              </Fragment>
                            );
                          })}
                          <td className="px-1 py-1 text-right font-semibold text-primary tabular-nums border-l border-border/60">{Number(r.totalWage.toFixed(2))}</td>
                        </tr>
                      );
                    })}
                    <tr className="border-b border-border bg-muted/30 font-semibold">
                      <td className="px-1 py-1" />
                      <td className="px-1 py-1" colSpan={2}>{key}合计</td>
                      <td className="px-1 py-1 text-center tabular-nums">{rows.length}人</td>
                      <td className="px-1 py-1" />
                      <td className="px-1 py-1 text-center tabular-nums">{Number(subQty.toFixed(2))}</td>
                      {Array.from({ length: daysInMonth }, (_, d) => (
                        <Fragment key={d}>
                          <td className="px-1 py-1 text-center tabular-nums border-l border-border/40">{num(sub.q[d])}</td>
                          <td className="px-1 py-1 text-center tabular-nums text-muted-foreground">{num(sub.w[d])}</td>
                        </Fragment>
                      ))}
                      <td className="px-1 py-1 text-right tabular-nums text-primary border-l border-border/60">{Number(subWage.toFixed(2))}</td>
                    </tr>
                  </Fragment>
                );
              })}
              <tr className="border-t-2 border-border bg-warning/10 font-semibold">
                <td className="px-1 py-1" />
                <td className="px-1 py-1" colSpan={2}>合计</td>
                <td className="px-1 py-1 text-center tabular-nums">{filteredMonthly.length}人</td>
                <td className="px-1 py-1" />
                <td className="px-1 py-1 text-center tabular-nums text-success">{Number(grandQty.toFixed(2))}</td>
                {Array.from({ length: daysInMonth }, (_, d) => (
                  <Fragment key={d}>
                    <td className="px-1 py-1 text-center tabular-nums border-l border-border/40">{num(grand.q[d])}</td>
                    <td className="px-1 py-1 text-center tabular-nums text-muted-foreground">{num(grand.w[d])}</td>
                  </Fragment>
                ))}
                <td className="px-1 py-1 text-right tabular-nums text-primary border-l border-border/60">{Number(grandWage.toFixed(2))}</td>
              </tr>
            </tbody>
          </table>
        </div>
      );
    };
    return (
      <div className="mt-2 border-t-2 border-border">
        <div className="px-3 py-1.5 bg-muted/30 flex items-center gap-2 flex-wrap">
          <span className="text-xs font-semibold text-muted-foreground">
            月度汇总预览（{year}年{month}月）
          </span>
          <div className="relative">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 size-3 text-muted-foreground pointer-events-none" />
            <input
              type="text"
              value={nameSearch}
              onChange={(e) => setNameSearch(e.target.value)}
              placeholder="姓名搜索"
              className="h-6 w-40 pl-6 pr-6 rounded-md border border-border bg-background text-2xs placeholder:text-muted-foreground/70 focus:outline-none focus:ring-1 focus:ring-primary"
            />
            {nameSearch && (
              <button
                onClick={() => setNameSearch('')}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                title="清除"
              >
                <X className="size-3" />
              </button>
            )}
          </div>
          <span className="text-2xs text-muted-foreground">共 {filteredMonthly.length} 人</span>
        </div>
        {isPhase3 ? renderPhase3Table() : (
        <div className="overflow-x-auto">
          <table className="w-full text-2xs whitespace-nowrap">
            <TableHeader className="sticky top-0 bg-card">
              <TableRow className="border-b border-border">
                <TableHead className="w-8 text-center">序号</TableHead>
                <TableHead className="w-20">姓名</TableHead>
                <TableHead className="w-16 text-right">总产量</TableHead>
                <TableHead className="w-20 text-right">总工资(元)</TableHead>
                {Array.from({ length: daysInMonth }, (_, d) => (
                  <TableHead key={d} className="w-14 text-center">{d + 1}日</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredMonthly.map((r, i) => (
                <TableRow key={i} className="border-b border-border/50 hover:bg-muted/20">
                  <TableCell className="text-center text-muted-foreground">{i + 1}</TableCell>
                  <TableCell>{r.name}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.totalQty}</TableCell>
                  <TableCell className="text-right font-semibold text-primary tabular-nums">{r.totalWage.toFixed(2)}</TableCell>
                  {Array.from({ length: daysInMonth }, (_, d) => {
                    const dd = r.daily.get(d + 1);
                    return (
                      <TableCell key={d} className="text-center tabular-nums">
                        {dd ? (dd.isOnLeave ? <span className="text-muted-foreground/80">休</span> : dd.quantity.toFixed(2)) : ''}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
              <TableRow className="border-t-2 border-border bg-muted/20 font-semibold">
                <TableCell colSpan={2} className="text-right">合计</TableCell>
                <TableCell className="text-right tabular-nums">
                  {Number(filteredMonthly.reduce((s, r) => s + r.totalQty, 0).toFixed(2))}
                </TableCell>
                <TableCell className="text-right text-primary tabular-nums">
                  {Number(filteredMonthly.reduce((s, r) => s + r.totalWage, 0).toFixed(2)).toFixed(2)}
                </TableCell>
                {Array.from({ length: daysInMonth }, (_, d) => {
                  const dayTotal = filteredMonthly.reduce((s, r) => s + (r.daily.get(d + 1)?.quantity || 0), 0);
                  return (
                    <TableCell key={d} className="text-center tabular-nums text-muted-foreground">
                      {dayTotal > 0 ? Number(dayTotal.toFixed(2)) : ''}
                    </TableCell>
                  );
                })}
              </TableRow>
            </TableBody>
          </table>
        </div>
        )}
      </div>
    );
  }, [monthlySummary, filteredMonthly, daysInMonth, nameSearch, year, month, stageKey, employees, prices]);

  /**
   * 当日记录表格（2026-10-25 抽出）：
   * 普通阶段直接铺满页面；第三阶段改为「每组一张卡片」，卡内复用同一套列与行组件。
   */
  const renderRecordTable = (rows: IStagePieceworkRecord[], opts?: { stickyHeader?: boolean; hideGroupBadge?: boolean; emptyText?: string; quantityEditable?: boolean; showEarlyLeave?: boolean }) => (
    <table className="w-full text-xs">
      <TableHeader className={opts?.stickyHeader ? 'sticky top-0 bg-card z-10' : 'bg-muted/20'}>
        <TableRow className="border-b border-border">
          <TableHead className="w-10 text-center">序号</TableHead>
          <TableHead className="w-32">姓名</TableHead>
          <TableHead className="w-28">岗位</TableHead>
          <TableHead className="w-28 text-right">单价（元）</TableHead>
          <TableHead className="w-24 text-right">产量</TableHead>
          <TableHead className="w-24 text-center">计件单位</TableHead>
          <TableHead className="w-28 text-right">当日工资（元）</TableHead>
          {opts?.showEarlyLeave && (
            <TableHead
              className="w-20 text-center"
              title="提前下班（2026-11-14）：勾选后本人只拿「下班前产量」的均分，不再参与「下班后产量」的均分"
            >
              提前下班
            </TableHead>
          )}
          <TableHead className="w-16 text-center" title="外包（2026-11-14 替代「调休/顶岗」）：工资与产量照常计算，但不计入班组长每日平均工资">外包</TableHead>
          <TableHead className="w-10"></TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 && (
          <TableRow>
            <TableCell colSpan={opts?.showEarlyLeave ? 10 : 9} className="text-center text-muted-foreground py-6">
              {opts?.emptyText || '暂无数据，点击"添加"录入计件记录'}
            </TableCell>
          </TableRow>
        )}
        {rows.map(r => (
          <PieceworkRow
            key={r.id}
            record={r}
            priceCfg={findPriceCfg(r.position)}
            isDup={sameStageDupNames.has(r.name?.trim())}
            isFrontStage={isFrontStage}
            hideShareBadge={isPhase3Stage && !isPhase3SharedPosition(findPriceCfg(r.position))}
            qtyIndividual={individualQtyKeys.has(makeQtyShareKey(r.year, r.month, r.day, r.position))}
            wageExcluded={isWageExcludedOfRecord(r)}
            quantityEditable={!!opts?.quantityEditable && (!r.groupId || individualGroupIds.has(r.groupId))}
            qtyIntegerOnly={isPhase3Stage}
            showEarlyLeave={!!opts?.showEarlyLeave}
            isHalfDay={!!opts?.showEarlyLeave && attendanceStatusOf(r.name) === 'half'}
            groupLabel={opts?.hideGroupBadge ? '' : (r.groupId ? (p3Groups.find(g => g.id === r.groupId)?.name || DELETED_GROUP_LABEL) : '')}
            wageCalcMode={wageCalcMode}
            wageFormula={wageFormula}
            attendCount={attendCountByPosition.get(r.position) || 0}
            stagePrices={stagePrices}
            employeeNames={nameCandidates}
            unitOptions={unitOptions}
            onUpdate={handleUpdateRecord}
            onUnitChange={handleUnitChange}
            onPriceOverride={handlePriceOverride}
            onDelete={handleDeleteRow}
            onQuantityReset={handleResetManualQuantity}
          />
        ))}
      </TableBody>
    </table>
  );

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* 工具栏 */}
      <div className="shrink-0 flex items-center gap-2 px-3 py-2 border-b border-border bg-card flex-wrap">
        <DatePicker
          year={year}
          month={month}
          day={day}
          onDateChange={({ year: y, month: m, day: d }) => {
            setYear(y); setMonth(m); setDay(d);
          }}
        />

        {/* 检测计件（2026-11-13：全部计件分区可用）：选定日期的考勤 ↔ 本分区计件产量一致性检测 */}
        <Button
          variant="outline"
          size="sm"
          className="h-8 text-xs border-destructive/25 text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={handleCheckPiecework}
          title={`检测选定日：①已出勤但无产量（本分区岗位对应的在职人员，当日出勤/半天，在${cfg.label}中产量与工资均为 0）②未出勤但有产量（调休/请假/缺勤/无考勤记录却参与了计件）`}
        >
          <ClipboardCheck className="size-3.5 mr-1" /> 检测计件
        </Button>

        {duplicateNames.length > 0 && (
          <div className="inline-flex items-start gap-1.5 px-3 py-1 rounded-md bg-warning/10 border border-warning/25 text-warning text-xs" title="跨阶段重复人员明细">
            <AlertTriangle className="size-3.5 mt-0.5 shrink-0 text-warning" />
            <div className="flex flex-wrap items-center gap-1">
              <span className="font-semibold">跨阶段重复（{duplicateNames.length}）：</span>
              {duplicateNames.map(d => (
                <span key={d.name} className="inline-flex items-center gap-1 bg-warning/15 rounded px-1.5 py-0.5">
                  <span className="font-medium">{d.name}</span>
                  <span className="text-warning text-2xs">[{d.stages.join('、')}]</span>
                </span>
              ))}
            </div>
          </div>
        )}

        {/* 每日默认产量：统一输入后，新增行/默认人员自动填入，可单独修改；烘干包装自动联动鲜菇采收当日合计采菇重量 */}
        <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-info/10 border border-info/25 text-xs">
          <span className="text-muted-foreground whitespace-nowrap">每日默认产量：</span>
          {isPhase3Stage ? (
            /**
             * 第三阶段（2026-11-14 用户口径；2026-12-18 改为「搔菌普工」口径）：这里不再可编辑，
             * 动态展示「搔菌普工计件袋数之和」。
             */
            <span
              className="inline-flex items-center gap-1 h-7 px-1"
              title={'第三阶段：每日默认产量 = 搔菌普工计件袋数之和（袋）\n'
                + `= ${p3GroupsYieldTotal} 袋 ÷ ${BAGS_PER_BASKET} 袋/框 ≈ ${(p3GroupsYieldTotal / BAGS_PER_BASKET).toFixed(2)} 框\n`
                + '口径（2026-12-18）：只算岗位名精确等于「搔菌普工」的行；\n'
                + '上架机操作员（上架）、搔菌叉车工（下架/转运）、喷水都是同一批袋子再数一遍，一律不计入。\n'
                + '独立产量小组按成员产量之和统计；此值只读'}
            >
              <b className="tabular-nums text-sm">{p3GroupsYieldTotal || 0}</b>
              <span className="text-muted-foreground">袋</span>
              <span className="text-2xs text-muted-foreground tabular-nums">
                ≈ {(p3GroupsYieldTotal / BAGS_PER_BASKET).toFixed(2)} 框
              </span>
            </span>
          ) : (
            <ZeroQtyInput
              value={effectiveDefaultQuantity}
              onValueChange={handleSetDefaultQuantity}
              parse={isPhase3Stage ? (raw => Math.max(0, Math.floor(Number(raw) || 0))) : (raw => toNonNegativeQty(Number(raw)))}
              onKeyDown={(e) => {
                if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(e.key)) e.preventDefault();
                // 第三阶段：默认产量与小组产量同为整数口径，键入层拦掉小数/负号
                if (isPhase3Stage) blockNonIntegerKey(e);
              }}
              onWheel={(e) => { (e.target as HTMLInputElement).blur(); }}
              min={0}
              step={isPhase3Stage ? 1 : 0.01}
              placeholder={stageKey === 'phase2' && defaultQuantity <= 0 && inheritedPhase2Default === undefined ? '无第一阶段昨日数据' : '0'}
              className="h-7 text-xs text-right w-20 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
              title={stageKey === 'phase2' && defaultQuantity <= 0 && inheritedPhase2Default !== undefined
                ? `继承自第一阶段 ${inheritedPhase2Source}（可手动覆盖）`
                : isPhase3Stage
                  ? '第三阶段（整数产量）：未分组记录的产量默认取此值，也可在行内人工录入整数覆盖；小组行产量由卡片上的「组产量」决定，不受此项影响'
                  : isFrontStage
                    ? '前段统一规则：修改默认产量即自动更新当日所有「未人工修正」的行（单人单岗=单价×产能；一岗多人=单价×产能÷在岗人数，袋→框换算自动进行）；行内手工录入过的产量会被保留，可在行上点「默认」恢复'
                    : '设置后，新增记录的产量默认填入此值；点击右侧「应用」可批量覆盖当日所有非调休行的产量'}
            />
          )}
          {!isPhase3Stage && <span className="text-muted-foreground whitespace-nowrap">{stageUnit}</span>}
          {stageKey === 'drying' && defaultQuantity <= 0 && autoHarvestDefault > 0 && (
            <span
              className="whitespace-nowrap text-2xs text-success bg-success/10 border border-success/25 rounded px-1.5 py-0.5"
              title={`自动取「鲜菇采收计件」当日合计采菇重量（各组批次一+批次二之和），已扣除零售/赠送等异常组 ${dryingDeduction} kg。在左侧输入框手动填写后以手动值优先`}
            >
              采收联动 {autoHarvestDefault} kg
            </span>
          )}
          {stageKey === 'drying' && dryingDeduction > 0 && (
            <span
              className="whitespace-nowrap text-2xs text-warning bg-warning/10 border border-warning/25 rounded px-1.5 py-0.5"
              title={`已扣除「鲜菇零售/赠送等异常记录组」当日产量 ${dryingDeduction} kg（该部分未进行烘干，不参与烘干包装计件）`}
            >
              已扣除未进行烘干的产量 {dryingDeduction} kg
            </span>
          )}
          {stageKey === 'phase2' && defaultQuantity <= 0 && inheritedPhase2Default !== undefined && (
            <span
              className="whitespace-nowrap text-2xs text-info bg-info/10 border border-info/25 rounded px-1.5 py-0.5"
              title={`继承自第一阶段 ${inheritedPhase2Source}（可手动覆盖）`}
            >
              继承第一阶段昨日
            </span>
          )}
          {cfg.section === 'front' && !isPhase3Stage && effectiveDefaultQuantity > 0 && (
            <span
              className="text-muted-foreground whitespace-nowrap"
              title={stageUnit === '框'
                ? `框数 × ${BAGS_PER_BASKET} = 袋数`
                : `袋装产量 ÷ ${BAGS_PER_BASKET} = 框数`}
            >
              ≈ <span className="font-medium text-foreground tabular-nums">
                {stageUnit === '框'
                  ? (effectiveDefaultQuantity * BAGS_PER_BASKET).toFixed(0)
                  : (effectiveDefaultQuantity / BAGS_PER_BASKET).toFixed(2)}
              </span> {stageUnit === '框' ? '袋' : '框'}
            </span>
          )}
          {/* 第三阶段：一键把「其他小组合计」写进「上架机操作员」的组产量（2026-11-14） */}
          {isPhase3Stage && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-2xs px-2 border-info/25 text-info hover:bg-info/10 hover:text-info"
              onClick={handleFillStandYield}
              title={`识别小组「上架机操作员」，把它当日组产量一次性设为「搔菌普工计件袋数之和」（当前 ${p3GroupsYieldTotal} 袋）。写入后该组转为人工值，不再自动跟随；需要重新按合计覆盖时再点一次`}
            >
              一键录入上架产量
            </Button>
          )}
          {/* 前段：产量自动跟随默认产能，无需手动应用 */}
          {!isFrontStage && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-2xs px-2"
              onClick={handleApplyDefaultToAll}
              title="将当日所有非调休记录的产量批量设为默认产量"
            >
              应用
            </Button>
          )}
        </div>

        {/* 2026-11-29：本车间产量计件单位（袋 / 框）批量设置——岗位单价含「元/袋」「元/框」时显示；
            第三阶段小组产量同样跟随此单位（小组行按行单位录入与核算） */}
        {supportsBagBoxUnit && (
          <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-success/10 border border-success/25 text-xs">
            <span className="text-muted-foreground whitespace-nowrap">产量计件单位：</span>
            <div className="inline-flex items-center rounded-md border border-border bg-background overflow-hidden text-2xs">
              {(['袋', '框'] as const).map(u => (
                <button
                  key={u}
                  type="button"
                  onClick={() => handleSetStageUnit(u)}
                  className={`h-6 px-2.5 transition-colors ${stageUnit === u ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}
                  title={u === '框'
                    ? `设为「框」：本车间录入的产量按框单价计算（1 框 = ${BAGS_PER_BASKET} 袋）`
                    : '设为「袋」：本车间录入的产量按袋单价计算'}
                >
                  {u}
                </button>
              ))}
            </div>
            <span className="text-2xs text-muted-foreground whitespace-nowrap">作用于本车间当日全部记录</span>
          </div>
        )}

        {/* 2026-11-11：单位「架」共享产量岗位（移库转运）可按日选择产量录入方式 */}
        {!isFrontStage && qtyModePositions.map(pos => {
          const isIndividual = individualQtyKeys.has(makeQtyShareKey(year, month, day, pos));
          const attend = attendCountByPosition.get(pos) || 0;
          return (
            <div
              key={pos}
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-warning/10 border border-warning/25 text-xs"
            >
              <span className="text-muted-foreground whitespace-nowrap">{pos} 产量：</span>
              <div className="inline-flex items-center rounded-md border border-border bg-background overflow-hidden text-2xs">
                <button
                  type="button"
                  onClick={() => handleSetQtyShareMode(pos, 'shared')}
                  className={`h-6 px-2 transition-colors ${!isIndividual ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}
                  title="共享产量：多人共用一份总产量，个人产量 = 总量 ÷ 当日在岗人数，工资 = 个人产量 × 单价"
                >
                  共享产量
                </button>
                <button
                  type="button"
                  onClick={() => handleSetQtyShareMode(pos, 'individual')}
                  className={`h-6 px-2 transition-colors ${isIndividual ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}
                  title="各自产量：每人单独录入自己当日产量，工资 = 本人产量 × 单价（不做均分）"
                >
                  各自产量
                </button>
              </div>
              <span className="text-2xs text-muted-foreground whitespace-nowrap">
                {isIndividual
                  ? '每人独立录入，工资 = 本人产量 × 单价'
                  : attend > 0 ? `个人产量 = 总量 ÷ ${attend} 人` : '当日暂无记录'}
              </span>
            </div>
          );
        })}
        <div className="flex-1" />
        {/* 核算方式切换：仅后段使用；前段走重建后的统一规则（单人单岗=产量×单价，一岗多人=单价×产量÷在岗人数） */}
        {!isFrontStage && (
        <div
          className="inline-flex items-center rounded-md border border-border bg-background overflow-hidden text-2xs"
          title="岗位固定单价（一岗多人）：新公式下 单人单价 = 岗位固定单价 ÷ 当日实际出勤人数（工资总额 = 产量×岗位单价，守恒）；可在「岗位/单价设置」中切换为旧公式（× 配置人数）。仅对启用一岗多人并配置人数（2~10人）的岗位生效"
        >
          <button
            type="button"
            onClick={() => handleSetCalcMode('person')}
            className={`h-7 px-2 transition-colors ${wageCalcMode === 'person' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}
          >
            人员固定单价
          </button>
          <button
            type="button"
            onClick={() => handleSetCalcMode('position')}
            className={`h-7 px-2 transition-colors ${wageCalcMode === 'position' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}
          >
            岗位固定单价
          </button>
        </div>
        )}
        {(isFrontStage || isCustomStageZoneKey(stageKey)) && (
          <Button
            size="sm"
            variant="outline"
            className="h-8 text-xs"
            onClick={handleOneClickGenerateDay}
            title="按各岗位默认人员一键生成当日记录；小组模式分区改按小组生成（组别配置的组员）；自动跳过已离职与当日调休/请假/缺勤人员"
          >
            <Zap className="size-3.5 mr-1" /> 一键生成当日记录
          </Button>
        )}
        {/* 2026-10-25：第三阶段搔菌「小组配置」（独立于后段鲜菇采收组别） */}
        {isGroupStage && (isPhase3Stage ? !!groupPosition : true) && (
          <Button
            size="sm"
            variant="outline"
            className="h-8 text-xs"
            onClick={openP3GroupDialog}
            title={`配置小组：组名、组员（姓名联想）、岗位设置、工资核算①②；组员即当日默认组员，生成时自动带入。与后段鲜菇采收组别互不同步`}
          >
            <Users className="size-3.5 mr-1" /> 小组配置
          </Button>
        )}
        {isBackStage && (
          <Button
            size="sm"
            variant="outline"
            className="h-8 text-xs"
            onClick={handleOneClickAdd}
            title="按智能考勤一键添加四阶段出勤人员；调休/请假/缺勤人员自动跳过，不参与当日计件核算"
          >
            <Zap className="size-3.5 mr-1" /> 一键添加
          </Button>
        )}
        {/* 岗位名称双向查补：修改岗位名称后，按岗位默认人员补全当月历史记录缺/旧岗位名 */}
        <Button
          size="sm"
          variant="outline"
          className="h-8 text-xs"
          onClick={handleOpenPositionBackfill}
          title="双向查补：扫描本月本阶段「岗位名为空 / 岗位名已不在当前设置中」的记录，按岗位/单价设置里各岗位的「默认人员」名单补全对应日期的岗位名称，并按岗位单价重算工资（先预览再确认）"
        >
          <Wrench className="size-3.5 mr-1" /> 岗位查补
        </Button>
        {/* B5 手动兜底：按当日考勤清理已生成记录（弹窗逐人勾选，绝不静默删除） */}
        <Button
          size="sm"
          variant="outline"
          className="h-8 text-xs"
          onClick={handleManualCleanup}
          title="按当日考勤扫描已生成记录，弹窗逐人勾选清理不应存在的行（含数据行会橙色高亮标注）"
        >
          <Eraser className="size-3.5 mr-1" /> 按考勤清理当日记录
        </Button>
        <Button size="sm" variant="outline" className="h-8 text-xs" onClick={handleAddRow}>
          <Plus className="size-3.5 mr-1" /> 添加
        </Button>
        <Button size="sm" variant="outline" className="h-8 text-xs" onClick={handleExportDetail}>
          <Download className="size-3.5 mr-1" /> 导出明细
        </Button>
        <Button size="sm" variant="outline" className="h-8 text-xs" onClick={handleExportMonthlyVerification}>
          <Download className="size-3.5 mr-1" /> 导出月度核对
        </Button>
      </div>

      {/* 当日计件平均工资（2026-11-22 新增标识）：与班/组长工资基数同口径，便于当场核对「平均 × 系数」 */}
      {(dayPieceAvg.count > 0 || (isPhase3Stage && (p3GroupsYieldTotal > 0 || p3StandYield.total > 0 || p3ForkliftYield > 0))) && (
        <div className="px-3 pt-2 flex flex-wrap items-center gap-2">
          {dayPieceAvg.count > 0 && (
            <span
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-info/10 border border-info/25 text-info text-xs font-medium"
              title={[
                `当日计件平均工资 = 当日本阶段计件工资合计 ${dayPieceAvg.wage.toFixed(2)} 元 ÷ 当日计件人数 ${dayPieceAvg.count} 人 = ${dayPieceAvg.avg.toFixed(2)} 元/人`,
                '班/组长当日工资 = 本值 × 系数（系数与名单：岗位/单价设置 → 班/组长设置）',
                '口径：排除调休行与外包人员；勾选「① 不参与班组长每日平均值」的岗位/小组，分子分母都不计入；「② 不参与本人计件工资」的行工资为 0，仍计入人数',
              ].join('\n')}
            >
              <span className="size-1.5 rounded-full bg-info" />
              当日计件平均工资
              <b className="tabular-nums">{dayPieceAvg.avg.toFixed(2)}</b> 元/人
              <span className="text-2xs font-normal text-info/80 border-l border-info/25 pl-1.5">
                {dayPieceAvg.count} 人 · 合计 {dayPieceAvg.wage.toFixed(2)} 元
              </span>
            </span>
          )}
          {/* 今日报废（2026-12-18 用户口径）= 搔菌叉车工数量 − 上架机操作员共享产量；负数如实显示 */}
          {isPhase3Stage && (p3ForkliftYield > 0 || p3StandYield.total > 0) && (
            <span
              className={cn(
                'inline-flex items-center gap-1 px-3 py-1 rounded-md border text-xs font-medium',
                p3ScrapBags < 0
                  ? 'bg-destructive/10 border-destructive/25 text-destructive'
                  : 'bg-warning/10 border-warning/25 text-warning',
              )}
              title={[
                `搔菌叉车工数量（其单独小组的组产量）${p3ForkliftYield} 袋`,
                `上架机操作员共享数量 ${p3StandYield.total} 袋`,
              ].join('\n')}
            >
              今日报废：<b className="tabular-nums">{p3ScrapBags}</b> 袋
            </span>
          )}
          {/* 第三阶段差额袋数（2026-12-18 用户口径）= 搔菌普工计件袋数之和 − 上架机操作员共享数量 */}
          {isPhase3Stage && (p3GroupsYieldTotal > 0 || p3StandYield.total > 0) && (() => {
            const diff = p3GroupsYieldTotal - p3StandYield.total;
            const text = diff > 0
              ? `搔菌比上架多 ${diff} 袋`
              : diff < 0
                ? `搔菌比上架少 ${Math.abs(diff)} 袋`
                : '搔菌与上架一致';
            return (
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 px-3 py-1 rounded-md border text-xs font-medium',
                  diff === 0
                    ? 'bg-info/10 border-info/25 text-info'
                    : 'bg-warning/10 border-warning/25 text-warning',
                )}
                title={[
                  `搔菌普工计件袋数之和 ${p3GroupsYieldTotal} 袋`,
                  `上架机操作员共享数量 ${p3StandYield.total} 袋`,
                ].join('\n')}
              >
                {text}
              </span>
            );
          })()}
        </div>
      )}

      {/* ====== 明细区 ====== */}
      <div className="flex-1 overflow-auto">
        {/* 第三阶段：按组卡片（2026-10-25，参照后段鲜菇采收组别） */}
        {p3DayView ? (
          <div className="p-3 space-y-3">
            {/* 当日阶段总量（2026-11-14）：总产量（袋/框）+ 总工资 + 当日平均每小时产值 */}
            {p3StageDayTotal && (
              <div className="rounded-xl border border-primary/20 bg-primary/5 px-3 py-2 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs">
                <span className="font-semibold">当日阶段总量</span>
                <span
                  className="text-muted-foreground whitespace-nowrap"
                  title={'总产量 = 当日所有工序的成员产量之和（袋），含搔菌 / 喷水 / 下架 / 叉车转运等\n'
                    + '不含「上架机操作员」这类跟随型岗位（它的产量本身就是各小组合计），也不含未分组记录\n'
                    + '注意：多个工序是同一批袋子在流转，所以这个数会大于左侧「每日默认产量」（那一项只算搔菌普工）'}
                >
                  总产量{' '}
                  <b className="text-foreground tabular-nums">{p3StageDayTotal.bags}</b> 袋
                  {p3StageDayTotal.baskets > 0 && (
                    <span
                      className="ml-1 text-2xs"
                      title={`${p3StageDayTotal.bags} 袋 ÷ ${BAGS_PER_BASKET} 袋/框 = ${p3StageDayTotal.baskets} 框`}
                    >
                      ≈ {p3StageDayTotal.baskets} 框
                    </span>
                  )}
                </span>
                {/* 上架数量（2026-11-14；2026-12-18 起只展示数量，差额改在「当日计件平均工资」右侧单独展示） */}
                {p3StandYield.rowCount > 0 && (() => {
                  const posLabel = p3StandYield.positions[0] || '上架机';
                  return (
                    <span
                      className="whitespace-nowrap rounded border px-1.5 py-0.5 text-2xs text-info bg-info/10 border-info/25"
                      title={[
                        `${p3StandYield.positions.join('、') || posLabel} 当日组产量（共享数量）${p3StandYield.total} 袋`,
                        `搔菌普工计件袋数之和（= 左侧每日默认产量）${p3GroupsYieldTotal} 袋`,
                      ].join('\n')}
                    >
                      {posLabel}产量{' '}
                      <b className="tabular-nums">{p3StandYield.total}</b> 袋
                    </span>
                  );
                })()}
                <span className="text-muted-foreground whitespace-nowrap">
                  总工资 <b className="text-foreground tabular-nums">{p3StageDayTotal.wage.toFixed(2)}</b> 元
                </span>
                {/* 班/组长当日工资（2026-11-14）：系数与名单取自「岗位/单价设置 → 班/组长设置」 */}
                {p3LeaderDay.total > 0 && (
                  <>
                    <span
                      className="whitespace-nowrap font-medium text-info"
                      title={[
                        '班/组长当日工资 = 本人所属部门（阶段）当日计件员工平均工资 × 系数',
                        '系数与名单：岗位/单价设置 → 班/组长设置；本人当日需出勤/半天，否则当日为 0',
                        ...p3LeaderDay.items.map(i => `${i.role} ${i.name}：系数 ${i.coef} → ${i.wage.toFixed(2)} 元`),
                      ].join('\n')}
                    >
                      班组长工资 <b className="tabular-nums">+{p3LeaderDay.total.toFixed(2)}</b> 元
                      <span className="ml-1 text-2xs text-muted-foreground">（{p3LeaderDay.items.length} 人）</span>
                    </span>
                    <span className="whitespace-nowrap text-muted-foreground">
                      工资合计（含班组长）{' '}
                      <b className="text-foreground tabular-nums">
                        {(p3StageDayTotal.wage + p3LeaderDay.total).toFixed(2)}
                      </b> 元
                    </span>
                  </>
                )}
                <span
                  className="whitespace-nowrap font-medium text-success"
                  title={[
                    `当日平均每小时产值 = 当日阶段工资之和 ${p3StageDayTotal.wage.toFixed(2)} 元 ÷ 当日出勤人员出勤小时之和 ${p3StageDayTotal.hours} 小时 = ${p3StageDayTotal.perHour.toFixed(2)} 元/小时·人`,
                    `出勤 ${p3StageDayTotal.laborCount} 人；出勤小时 = 8 + 加班（考勤表；半天 4 + 加班；请假/调休/缺勤 = 0，不计入分子分母）`,
                    `工资口径：全部非调休行「当日工资」（② 不参与本人计件工资者为 0）`,
                  ].join('\n')}
                >
                  当日平均每小时产值{' '}
                  <b className="tabular-nums">{p3StageDayTotal.perHour.toFixed(2)}</b> 元/小时·人
                </span>
                <span className="text-2xs text-muted-foreground whitespace-nowrap">
                  出勤 {p3StageDayTotal.laborCount} 人 · {p3StageDayTotal.hours} 小时
                </span>
                {p3StageDayTotal.skippedUnits > 0 && (
                  <span
                    className="text-2xs text-warning bg-warning/10 border border-warning/25 rounded px-1.5 py-0.5 whitespace-nowrap"
                    title="这些行的产量单位不是「袋/框」（如件、kg、架），与袋数无定义换算，未计入「总产量（袋）」；工资照常计入"
                  >
                    另有 {p3StageDayTotal.skippedUnits} 行非袋/框单位未计入总产量
                  </span>
                )}
                {p3StageDayTotal.derivedRows > 0 && (
                  <span
                    className="text-2xs text-info bg-info/10 border border-info/25 rounded px-1.5 py-0.5 whitespace-nowrap"
                    title="上架机操作工等「跟随型」岗位的产量 = 所有成员当日总产量，与小组产量是同一批袋子；工资照常计入，产量不重复累计"
                  >
                    {p3StageDayTotal.derivedRows} 行跟随型岗位未计入总产量
                  </span>
                )}
              </div>
            )}
            {p3DayView.ordered.map(g => {
              const rows = (p3DayView.byGroup.get(g.id) || []).slice().sort((a, b) => a.seq - b.seq);
              const presentRows = rows.filter(r => !r.isOnLeave);
              /** 提前下班的人（2026-11-14）：仍拿批次一（下班前）均分，不参与批次二（下班后） */
              const earlyLeaveRows = presentRows.filter(r => r.earlyLeave);
              /** 考勤显示「半天」但还没标提前下班的人：卡片上给一键标记入口（不自动改工资） */
              const halfNotMarked = presentRows.filter(
                r => !r.earlyLeave && attendanceStatusOf(r.name) === 'half',
              );
              /** 该小组「当天」的产量核算方式（2026-12-05 按天）：独立产量 = 每人各自录入，不做均分 */
              const groupIsIndividual = individualGroupIds.has(g.id);
              /**
               * 自定义小组分区（2026-12-24）：共享产量时改用鲜菇采收计件小组式表格
               * （一人一行、每岗位一列产量 + 一列提前下班记录）；独立产量仍用原逐行录入表。
               */
              const customHarvestLayout = isCustomStageZoneKey(stageKey) && !groupIsIndividual;
              const memberEntries = customHarvestLayout ? buildGroupMemberEntries(rows) : [];
              /** 自定义小组分区按「人」去重（一人多岗位行不能把提前下班/考勤半天人数翻倍） */
              const earlyLeaveNames = customHarvestLayout
                ? Array.from(new Set(
                    memberEntries
                      .filter(m => m.rows.some(r => !r.isOnLeave && r.earlyLeave))
                      .map(m => m.name || '未填姓名'),
                  ))
                : earlyLeaveRows.map(r => r.name || '未填姓名');
              const halfMemberRows = customHarvestLayout
                ? memberEntries
                    .filter(m => attendanceStatusOf(m.name) === 'half'
                      && m.rows.some(r => !r.isOnLeave && !r.earlyLeave))
                    .flatMap(m => m.rows.filter(r => !r.isOnLeave && !r.earlyLeave))
                : halfNotMarked;
              const halfNames = customHarvestLayout
                ? Array.from(new Set(halfMemberRows.map(r => r.name || '未填姓名')))
                : halfNotMarked.map(r => r.name || '未填姓名');
              const customPeopleCount = customHarvestLayout
                ? memberEntries.filter(m => m.rows.some(r => !r.isOnLeave)).length
                : presentRows.length;
              /**
               * 岗位列 = 当前「岗位/单价设置」里的全部岗位（2026-12-24 修正）：
               * 不再按「当天有没有这岗位的行」过滤——设置里增减岗位，明细列自动增减，没录入的显示 0/留空。
               */
              const positions = resolveGroupPositions(g);
              const visiblePositionSet = new Set(positions);
              /** 与鲜菇采收计件小组同口径：② 不参与本人计件工资（组级或岗位级）算 0 */
              const displayWageOf = (r: IStagePieceworkRecord): number =>
                (g.excludePieceWage || isWageExcludedOfRecord(r))
                  ? 0
                  : (Number(r.dailyWage) || 0);
              /** 自定义小组分区的组工资合计：只汇总当前岗位列（与明细表「当日计件工资合计」相加一致） */
              const customWageTotal = memberEntries.reduce(
                (s, m) => s + m.rows.reduce(
                  (ms, r) => ms + ((!r.isOnLeave && visiblePositionSet.has(r.position)) ? displayWageOf(r) : 0),
                  0,
                ),
                0,
              );
              const wageTotal = customHarvestLayout
                ? customWageTotal
                : rows.reduce((s, r) => s + (r.isOnLeave ? 0 : displayWageOf(r)), 0);
              /**
               * 当组每小时人均产值（2026-11-14）：当组出勤人员工资之和 ÷ 出勤小时之和。
               * 口径与后段鲜菇采收一致，未出勤者不进分子分母。
               * 2026-12-24：自定义小组分区按人合并（一人多岗位行不能把小时算多遍）。
               */
              const groupPerHour = aggregateWagePerHour(
                customHarvestLayout
                  ? memberEntries
                      .filter(m => m.rows.some(r => !r.isOnLeave))
                      .map(m => ({
                        name: m.name,
                        wage: m.rows.reduce(
                          (s, r) => s + ((!r.isOnLeave && visiblePositionSet.has(r.position)) ? displayWageOf(r) : 0),
                          0,
                        ),
                      }))
                  : presentRows.map(r => ({ name: r.name, wage: displayWageOf(r) })),
                personAttendHoursOf,
              );
              const groupDone = rows.length > 0;
              /** 该小组已从「小组配置」删除（2026-11-22）：记录保留，但不再是可配置的组 */
              const isDeletedGroup = isDeletedGroupId(g.id, p3Groups);
              return (
                <div key={g.id} className={cn(
                  'rounded-xl border bg-card shadow-sm overflow-hidden',
                  isDeletedGroup ? 'border-warning/25' : 'border-border',
                )}>
                  {/* 组头：组名 / 在岗人数 / 组产量 / 组工资合计 */}
                  <div className={cn(
                    'flex flex-wrap items-center gap-2 px-3 py-2 border-b border-border',
                    isDeletedGroup
                      ? 'bg-warning/10'
                      : (presentRows.length < rows.length ? 'bg-warning/10' : 'bg-muted/60'),
                  )}>
                    <Users className="size-4 text-muted-foreground" />
                    <h3 className="text-sm font-semibold">{g.name}</h3>
                    {/* 产量核算方式（2026-12-03 新增，2026-12-05 改为按天）：
                        只对**当前这一天**生效，切换到其它日期各自独立，历史不受影响 */}
                    <div
                      className="inline-flex rounded-md border border-border overflow-hidden shrink-0"
                      title={groupIsIndividual
                        ? '独立产量（当天）：每人产量在下方明细「产量」列单独录入，个人金额 = 个人产量 × 单价，不做均分。卡片上的「组产量合计」只是成员合计\n只对当前这一天生效，切换日期互不影响'
                        : '共享产量（当天）：卡片录入一个组产量，组内非调休人员均分，个人金额 = 组产量 ÷ 小组人数 × 单价\n只对当前这一天生效，切换日期互不影响'}
                    >
                      {([
                        ['shared', '共享产量'],
                        ['individual', '独立产量'],
                      ] as Array<[Phase3YieldMode, string]>).map(([mode, text]) => {
                        const active = (groupIsIndividual ? 'individual' : 'shared') === mode;
                        return (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => {
                              if (active) return;
                              setGroupYieldMode(g.id, mode);
                              toast.success(`「${g.name}」本日（${month}月${day}日）已改为${text}核算`, {
                                description: mode === 'individual'
                                  ? '仅今天改为逐人录入产量，其它日期保持原样；已有记录不会删除'
                                  : '仅今天恢复组产量录入、组内按非调休人数均分；其它日期保持原样',
                              });
                            }}
                            className={cn(
                              'px-1.5 h-5 text-2xs leading-none transition-colors whitespace-nowrap',
                              active
                                ? (mode === 'individual'
                                  ? 'bg-primary text-white'
                                  : 'bg-foreground/70 text-white')
                                : 'bg-card text-muted-foreground hover:bg-muted',
                            )}
                            title={mode === 'shared'
                              ? '共享产量：卡片录入一个组产量，组内非调休人员均分；个人金额 = 组产量 ÷ 小组人数 × 单价'
                              : '独立产量：每人产量在明细里各自录入，互不影响；个人金额 = 个人产量 × 单价'}
                          >
                            {text}
                          </button>
                        );
                      })}
                    </div>
                    {isDeletedGroup && (
                      <>
                        <span
                          className="text-2xs px-1.5 py-0.5 rounded bg-warning/20 text-warning whitespace-nowrap"
                          title={'该小组已从「小组配置」中删除，但其当日记录仍保留（不会静默删除数据）。\n'
                            + '当前仍按组产量分摊计算工资；如需清理，可点右侧「转为未分组」把这些行变成单人记录（产量保留为人工值）。'}
                        >
                          配置已删除 · 记录保留
                        </span>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-6 text-2xs border-warning/25 text-warning hover:bg-warning/15"
                          onClick={() => detachDeletedGroup(g.id)}
                          title="把该组当日记录转为「未分组记录」：清空组归属，每个人按自己的产量核算（产量保留为人工值）"
                        >
                          转为未分组
                        </Button>
                      </>
                    )}
                    <span
                      className="text-2xs px-1.5 py-0.5 rounded bg-muted text-muted-foreground"
                      title={`默认组员 ${g.members.length} 人：${g.members.join('、') || '未配置'}`}
                    >
                      {groupDone
                        ? (customHarvestLayout
                          ? `${memberEntries.filter(m => m.rows.some(r => !r.isOnLeave)).length} 人`
                          : `${presentRows.length}/${rows.length} 人在岗`)
                        : `默认组员 ${g.members.length} 人`}
                    </span>
                    {!groupIsIndividual && earlyLeaveNames.length > 0 && (
                      <span
                        className="text-2xs px-1.5 py-0.5 rounded bg-warning/15 text-warning border border-warning/25 whitespace-nowrap"
                        title={`提前下班 ${earlyLeaveNames.length} 人：${earlyLeaveNames.join('、')}\n勾选前：个人产量 = 组产量 ÷ ${customPeopleCount}\n勾选后：个人产量 = 下班前产量 ÷ ${customPeopleCount} + 下班后产量 ÷ ${customPeopleCount - earlyLeaveNames.length}`}
                      >
                        {earlyLeaveNames.length} 人提前下班
                      </span>
                    )}
                    {!groupIsIndividual && halfMemberRows.length > 0 && (
                      <button
                        type="button"
                        onClick={() => markEarlyLeave(halfMemberRows.map(r => r.id))}
                        className="text-2xs px-1.5 py-0.5 rounded bg-warning/10 text-warning border border-dashed border-warning/25 hover:bg-warning/15 whitespace-nowrap"
                        title={[
                          `考勤显示当日半天（提前下班）：${halfNames.join('、')}`,
                          '点击后这些人仍拿「下班前产量」的均分，但不再参与「下班后产量」的均分',
                          '不会自动生效——工资口径变动必须先由你确认（与「生成/清理先预览」同一原则）',
                        ].join('\n')}
                      >
                        考勤半天 {halfNames.length} 人 · 标记提前下班
                      </button>
                    )}
                    {g.excludePieceWage && (
                      <span className="text-2xs px-1 rounded bg-muted text-foreground/85" title="② 不参与本人计件工资计算（产量与记录照常展示）">
                        ② 不计本人计件
                      </span>
                    )}
                    {g.excludeLeaderAvg && (
                      <span className="text-2xs px-1 rounded bg-muted text-foreground/85" title="① 不参与班组长每日平均值工资计算">
                        ① 不计平均值
                      </span>
                    )}
                    {/* 2026-11-14：去掉 flex-1 占位——wrapping 容器里 flex:1 1 0% 会把后续项全挤到下一行，
                        组产量 / 下班后 / 组工资合计 因此被拆成好几行。改由「组工资合计」ml-auto 右对齐。 */}
                    {/* 当组每小时人均产值（2026-11-14）：与后段鲜菇采收同口径；当日未生成行时不显示，避免误读为「产值为 0」 */}
                    {rows.length > 0 && (
                      <span
                        className="text-2xs px-1.5 py-0.5 rounded bg-success/10 text-success border border-success/25 whitespace-nowrap tabular-nums"
                        title={[
                          `当组每小时人均产值 = 当组出勤人员工资之和 ${groupPerHour.wage.toFixed(2)} 元 ÷ 出勤人员出勤小时之和 ${groupPerHour.hours} 小时 = ${groupPerHour.perHour.toFixed(2)} 元/小时·人（出勤 ${groupPerHour.laborCount} 人）`,
                          '工资口径：各行「当日工资」（② 不参与本人计件工资者为 0）',
                          '出勤小时 = 8 + 加班（考勤表；半天 4 + 加班；请假/调休/缺勤 = 0，不计入分子分母）',
                        ].join('\n')}
                      >
                        {groupPerHour.perHour.toFixed(2)} 元/小时·人
                      </span>
                    )}
                    {positions.map(pos => {
                      const posRows = rows.filter(r => r.position === pos);
                      const posPresent = posRows.filter(r => !r.isOnLeave);
                      const cnt = posPresent.length;
                      /** 该岗位提前下班人数（2026-11-14）：>0 时才展开「下班后产量」录入框 */
                      const earlyCnt = posPresent.filter(r => r.earlyLeave).length;
                      const stayCnt = cnt - earlyCnt;
                      const total = posRows[0]?.groupYield || 0;
                      const total2 = posRows[0]?.groupSecondaryYield || 0;
                      /** 2026-12-30：喷水允许录 1 位小数，其余第三阶段岗位仍为整数口径 */
                      const oneDecimalPos = isPhase3OneDecimalPosition(pos);
                      const label = pos === groupPosition ? '组产量' : `${pos}产量`;
                      /** 录入口径 = 行单位（袋/框跟随本车间批量单位） */
                      /** 单位以当前「岗位/单价设置」为准（设置里改了单位/新增岗位，列头和人均立即跟着变） */
                    const cfgUnit = findPriceCfg(pos)?.unit || posRows[0]?.unit || '袋';
                      const posUnit: PieceworkUnit = cfgUnit === '袋' || cfgUnit === '框'
                        ? cfgUnit
                        : groupEntryUnit(cfgUnit, stageUnit);
                      const isBagUnit = cfgUnit === '袋' || cfgUnit === '框';
                      const posBags = qtyToBags(total, posUnit, BAGS_PER_BASKET);
                      const posBags2 = qtyToBags(total2, posUnit, BAGS_PER_BASKET);
                      /** 该岗位产量是否「跟随合计」（上架机操作工等派生岗位，未人工修正时） */
                      const derived = isDerivedGroupYieldPosition(pos, findPriceCfg(pos))
                        && !posRows.some(r => r.groupYieldManual);
                      /**
                       * 独立产量小组（2026-12-03）：没有「组产量」录入口，
                       * 这里只显示成员产量合计（派生值），真正的产量在下方明细里逐人录入。
                       */
                      if (groupIsIndividual) {
                        return (
                          <div key={pos} className="flex flex-wrap items-center gap-1 text-2xs">
                            <span className="text-muted-foreground whitespace-nowrap">{label}合计</span>
                            <span
                              className="font-mono tabular-nums text-foreground/80 px-1"
                              title={`独立产量：${pos} 的合计 = 本组成员各自录入的产量之和（仅展示，不参与均分）\n个人金额 = 个人产量 × 单价`}
                            >
                              {total || 0}
                            </span>
                            <span className="text-muted-foreground whitespace-nowrap">
                              {posUnit}
                              {isBagUnit && posBags > 0 && (
                                <span
                                  className="ml-1 text-2xs"
                                  title={posUnit === '框'
                                    ? `${total} 框 × ${BAGS_PER_BASKET} 袋/框`
                                    : `${posBags} 袋 ÷ ${BAGS_PER_BASKET} 袋/框`}
                                >
                                  ≈ {posUnit === '框' ? posBags : bagsToBaskets(posBags, BAGS_PER_BASKET)} {posUnit === '框' ? '袋' : '框'}
                                </span>
                              )}
                              {cnt > 0 && <span className="ml-1">· {cnt} 人</span>}
                            </span>
                            <span
                              className="text-2xs px-1 rounded bg-primary/10 text-primary border border-primary/25 whitespace-nowrap"
                              title="独立产量：请在下方明细的「产量」列逐人录入本人产量，工资 = 个人产量 × 单价"
                            >
                              逐人录入
                            </span>
                          </div>
                        );
                      }
                      return (
                        <div key={pos} className="flex flex-wrap items-center gap-1 text-2xs">
                          {/* 自定义小组分区（2026-12-24）：组产量改到下方表格首行录入，这里只保留「下班后」批次二 */}
                          {!customHarvestLayout && (
                            <>
                              <span className="text-muted-foreground whitespace-nowrap">{label}</span>
                              <ZeroQtyInput
                                name={`p3-group-yield-${g.id}-${pos}`}
                                aria-label={`${g.name} ${label}`}
                                inputMode={oneDecimalPos ? 'decimal' : 'numeric'}
                                min={0}
                                step={oneDecimalPos ? 0.1 : 1}
                                disabled={posRows.length === 0}
                                value={total}
                                onValueChange={v => applyGroupYield(g.id, pos, v)}
                                parse={raw => (oneDecimalPos ? toNonNegativeQty1(Number(raw) || 0) : Math.max(0, Math.floor(Number(raw) || 0)))}
                                onKeyDown={e => {
                                  if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(e.key)) e.preventDefault();
                                  if (!oneDecimalPos) blockNonIntegerKey(e);
                                }}
                                onWheel={e => { (e.target as HTMLInputElement).blur(); }}
                                className="h-6 w-20 text-right text-xs [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                                placeholder={posRows.length === 0 ? '待生成' : (earlyCnt > 0 ? '下班前' : '0')}
                                title={posRows.length === 0
                                  ? '请先用「一键生成当日记录」按默认组员生成行'
                                  : `${derived ? `默认值 = 所有成员当日总产量（袋）${total}，可手动修正；修正后不再自动跟随\n` : ''}`
                                    + (earlyCnt > 0
                                      ? `${g.name}：批次一 = 下班前产量（${posUnit}），按组内 ${cnt} 名非调休人员均分（提前下班 ${earlyCnt} 人照拿）；个人产量 = 下班前产量 ÷ ${cnt}` + (total2 > 0 ? ` + 下班后产量 ÷ ${stayCnt}` : '')
                                      : `${g.name}：组产量为人工录入的${oneDecimalPos ? '非负数字（最多 1 位小数）' : '非负整数'}（${posUnit}），按组内 ${cnt} 名非调休人员均分（个人产量 = 组产量 ÷ ${cnt}），工资 = 个人产量 × 岗位单价`)
                                    + (posUnit === '框'
                                      ? `\n产量单位：框（1 框 = ${BAGS_PER_BASKET} 袋），录入框数即按框单价计算`
                                      : isBagUnit
                                        ? `\n产量单位：袋（1 框 = ${BAGS_PER_BASKET} 袋），现场按框点数的可填「框数 × ${BAGS_PER_BASKET}」`
                                        : '')}
                              />
                              <span className="text-muted-foreground whitespace-nowrap">
                                {posUnit}
                                {isBagUnit && posBags > 0 && (
                                  <span
                                    className="ml-1 text-2xs"
                                    title={posUnit === '框'
                                      ? `${total} 框 × ${BAGS_PER_BASKET} 袋/框`
                                      : `${posBags} 袋 ÷ ${BAGS_PER_BASKET} 袋/框`}
                                  >
                                    ≈ {posUnit === '框' ? posBags : bagsToBaskets(posBags, BAGS_PER_BASKET)} {posUnit === '框' ? '袋' : '框'}
                                  </span>
                                )}
                                {cnt > 0 && <span className="ml-1">÷{cnt}人</span>}
                              </span>
                              {derived && (
                                <span
                                  className="text-2xs px-1 rounded bg-info/15 text-info whitespace-nowrap"
                                  title={`该岗位默认产量 = 所有成员当日总产量（袋）；直接改数字即改为人工值，之后不再自动跟随`}
                                >
                                  跟随合计
                                </span>
                              )}
                            </>
                          )}
                          {/* 有人员提前下班才出现：批次二（下班后）产量，只分给未提前下班的人（2026-11-14） */}
                          {earlyCnt > 0 && (
                            <span className="inline-flex items-center gap-1 rounded border border-warning/25 bg-warning/10 px-1 py-0.5 ml-1">
                              <span className="text-warning whitespace-nowrap">下班后</span>
                              <ZeroQtyInput
                                name={`p3-group-yield2-${g.id}-${pos}`}
                                aria-label={`${g.name} ${pos} 下班后产量`}
                                inputMode={oneDecimalPos ? 'decimal' : 'numeric'}
                                min={0}
                                step={oneDecimalPos ? 0.1 : 1}
                                value={total2}
                                onValueChange={v => applyGroupYield(g.id, pos, v, 'secondary')}
                                parse={raw => (oneDecimalPos ? toNonNegativeQty1(Number(raw) || 0) : Math.max(0, Math.floor(Number(raw) || 0)))}
                                onKeyDown={e => {
                                  if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(e.key)) e.preventDefault();
                                  if (!oneDecimalPos) blockNonIntegerKey(e);
                                }}
                                onWheel={e => { (e.target as HTMLInputElement).blur(); }}
                                className="h-6 w-20 text-right text-xs border-warning/25 bg-warning/5 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                                placeholder="0"
                                title={`批次二（下班后）产量：只分给未提前下班的 ${Math.max(1, stayCnt)} 人，每人 = 下班后产量 ÷ ${Math.max(1, stayCnt)}\n提前下班的人不拿这一笔（下班前那份照拿）`}
                              />
                              <span className="text-warning whitespace-nowrap">
                                {posUnit}
                                {isBagUnit && posBags2 > 0 && (
                                  <span
                                    className="ml-1 text-2xs"
                                    title={posUnit === '框'
                                      ? `${total2} 框 × ${BAGS_PER_BASKET} 袋/框`
                                      : `${posBags2} 袋 ÷ ${BAGS_PER_BASKET} 袋/框`}
                                  >
                                    ≈ {posUnit === '框' ? posBags2 : bagsToBaskets(posBags2, BAGS_PER_BASKET)} {posUnit === '框' ? '袋' : '框'}
                                  </span>
                                )}
                                <span className="ml-1">÷{Math.max(1, stayCnt)}人</span>
                              </span>
                            </span>
                          )}
                        </div>
                      );
                    })}
                    <span className="text-xs whitespace-nowrap ml-auto">
                      组工资合计 <b className="text-primary tabular-nums">{wageTotal.toFixed(2)}</b> 元
                    </span>
                    {/* 卡片内操作（2026-11-14，对齐鲜菇采收计件）：
                        未生成 → 「生成本组当日记录」；已生成 → 「加人」+「清空本组成果」 */}
                    {rows.length === 0 ? (
                      <Button
                        size="sm"
                        className="h-6 text-xs bg-success hover:bg-success text-white"
                        onClick={() => generateGroupDayP3(g.id)}
                        title={`按「${g.name}」小组配置的默认组员 × 启用岗位生成当日记录\n离职 / 当日调休请假缺勤 / 无考勤 / 已在当日出现的都会跳过`}
                      >
                        <Plus className="size-3 mr-1" /> 生成本组当日记录
                      </Button>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-6 text-xs"
                          onClick={() => appendRowToP3Group(g.id)}
                          title={`在「${g.name}」当日卡片里直接加一行（不改小组配置里的默认组员）\n加完填好姓名即参与当日分产量：个人产量 = 组产量 ÷ 在岗人数\n新组员的默认名单要留到明天，请用「小组配置」里的「添加组员」`}
                        >
                          <Plus className="size-3 mr-1" /> 加人
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 text-xs text-destructive hover:text-destructive"
                          onClick={() => clearGroupDayP3(g.id)}
                          title={`删除「${g.name}」当日的全部记录（产量与工资一并清掉），点一下即执行`}
                        >
                          <Trash2 className="size-3 mr-1" /> 清空本组成果
                        </Button>
                      </>
                    )}
                  </div>
                  {rows.length === 0 ? (
                    <div className="px-3 py-4 text-2xs text-muted-foreground">
                      当日暂无记录。默认组员：{g.members.length > 0 ? g.members.join('、') : `（未配置，默认 ${P3_DEFAULT_MEMBERS} 人/组）`}
                      —— 点右上角「生成本组当日记录」按默认组员带入，或直接「加人」手工加一行。
                    </div>
                  ) : customHarvestLayout ? (
                    renderCustomGroupHarvestTable(g, rows, positions)
                  ) : (
                    renderRecordTable(rows, {
                      hideGroupBadge: true,
                      // 独立产量小组：产量逐人录入；「提前下班」只影响份额均分，独立产量下无意义 → 不显示
                      quantityEditable: groupIsIndividual,
                      showEarlyLeave: !groupIsIndividual,
                    })
                  )}
                </div>
              );
            })}

            {/* 未挂小组的其他岗位行 */}
            {p3DayView.ungrouped.length > 0 && (
              <div className="rounded-xl border border-border bg-card shadow-sm overflow-hidden">
                <div className="px-3 py-2 border-b border-border bg-muted/60 flex items-center gap-2">
                  <span className="text-xs font-semibold">未分组记录（{p3DayView.ungrouped.length}）</span>
                  <span className="text-2xs text-muted-foreground">
                    产量默认取「每日默认产量」，也可在行内直接录入（整数；喷水支持 1 位小数）
                  </span>
                </div>
                {renderRecordTable(
                  p3DayView.ungrouped.slice().sort((a, b) => a.seq - b.seq),
                  { quantityEditable: true },
                )}
              </div>
            )}

            {p3DayView.ordered.length === 0 && p3DayView.ungrouped.length === 0 && (
              <div className="text-center text-muted-foreground py-10 text-xs">
                暂无数据，点击「一键生成当日记录」按小组默认组员生成，或点「添加」手工录入
              </div>
            )}
          </div>
        ) : (
          // 2026-11-22：第一/第二阶段个人产量也允许手工修正（录入后固化为人工值，可一键恢复默认）
          renderRecordTable(dayRecords, { stickyHeader: true, quantityEditable: isFrontStage })
        )}

        {/* 岗位默认人员快速填充 */}
        {stagePrices.length > 0 && (
          <div className="px-3 py-2 border-t border-border bg-muted/10">
            <div className="flex items-center gap-1.5 mb-1">
              <Users className="size-3.5 text-muted-foreground" />
              <span className="text-xs font-medium text-muted-foreground">按岗位默认人员快速填充：</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {(isPhase3Stage ? stagePrices.filter(p => !isHiddenQuickFillPosition(p.name)) : stagePrices).map(p => (
                <Button
                  key={p.id}
                  variant="outline"
                  size="sm"
                  className="h-7 text-2xs px-2"
                  onClick={() => handleAddDefaultWorkers(p.name)}
                  title={p.defaultWorkers?.length ? `默认人员：${p.defaultWorkers.join('、')}` : '未设置默认人员'}
                >
                  <Plus className="size-3 mr-1" />
                  {p.name}
                  {p.defaultWorkers?.length ? `(${p.defaultWorkers.length})` : ''}
                </Button>
              ))}
            </div>
          </div>
        )}

        {/* 当日小计 */}
        {dayRecords.length > 0 && (
          <div className="px-3 py-2 border-t border-border bg-muted/20 text-xs text-right">
            当日合计工资：<span className="font-semibold text-primary">
              {dayRecords.reduce((s, r) => s + (r.isOnLeave ? 0 : (isWageExcludedOfRecord(r) ? 0 : r.dailyWage)), 0).toFixed(2)}
            </span> 元
          </div>
        )}

        {/* 月度汇总预览（JSX 已记忆化，切换日期不重渲） */}
        {monthlyPreviewNode}
      </div>

      {/* ====== 第三阶段搔菌 · 小组配置（2026-10-25；与后段鲜菇采收组别互不同步） ====== */}
      <Dialog open={p3GroupDialogOpen} onOpenChange={setP3GroupDialogOpen}>
        <DialogContent className="max-w-[720px] max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Users className="size-4 text-primary" /> {stageDisplayName(stageKey)} 小组配置
            </DialogTitle>
            <DialogDescription className="text-xs">
              组员 = 该组每天的默认组员（生成时自动带入）；勾选的岗位参与计件计算。
              每组可选「共享产量」或「独立产量」：共享 = 卡片录入组产量、组内按非调休人数均分
              （个人金额 = 组产量 ÷ 小组人数 × 单价）；独立 = 明细里逐人录入本人产量
              （个人金额 = 个人产量 × 单价，不做均分）。
              共享产量下有人提前下班时，勾选该行「提前下班」并录入卡片上的「下班后」产量——这一笔只分给没提前下班的人，
              提前下班的人仍照拿「下班前」那份（与后段鲜菇采收同口径）。
              本配置与后段「鲜菇采收组别」完全独立，组名与设置互不影响。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {p3EditGroups.map(g => {
              const positions = resolveGroupPositions(g);
              return (
                <div key={g.id} className="rounded-lg border border-border p-3 space-y-2">
                  {/* 组名 */}
                  <div className="flex items-center gap-2">
                    <Label className="text-xs text-muted-foreground w-16 shrink-0">组名</Label>
                    <Input
                      value={g.name}
                      name={`p3g-name-${g.id}`}
                      aria-label="小组名称"
                      onChange={e => setP3EditGroups(prev => prev.map(x => x.id === g.id ? { ...x, name: e.target.value } : x))}
                      className="h-8 text-sm"
                      placeholder="如：搔菌一组"
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 ml-auto shrink-0"
                      onClick={() => setP3EditGroups(prev => prev.filter(x => x.id !== g.id))}
                      title="删除该小组（已生成的记录不受影响）"
                    >
                      <Trash2 className="size-4 text-destructive" />
                    </Button>
                  </div>

                  {/* 组员：姓名 chips + 添加组员（姓名联想） */}
                  <div className="flex flex-wrap items-center gap-2">
                    <Label className="text-xs text-muted-foreground w-16 shrink-0">组员</Label>
                    <div className="flex flex-wrap gap-1.5">
                      {g.members.length === 0 && (
                        <span className="text-2xs text-muted-foreground py-1 px-1">未配置（默认 {P3_DEFAULT_MEMBERS} 人/组，点「添加组员」配置）</span>
                      )}
                      {g.members.map(m => (
                        <div key={m} className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs">
                          <span>{m}</span>
                          <button
                            type="button"
                            onClick={() => removeP3Member(g.id, m)}
                            className="text-muted-foreground hover:text-destructive"
                            aria-label={`移除 ${m}`}
                          >
                            <Trash2 className="size-3" />
                          </button>
                        </div>
                      ))}
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-6 text-xs"
                        onClick={() => openP3AddMember(g.id)}
                      >
                        <Plus className="size-3 mr-1" /> 添加组员
                      </Button>
                      <span className="text-2xs text-muted-foreground ml-1">（已选 {g.members.length} 人 · 人数不限，默认 {P3_DEFAULT_MEMBERS} 人/组）</span>
                    </div>
                  </div>
                  <p className="text-2xs text-muted-foreground pl-[72px]">
                    组员 = 该组每天的<strong className="text-foreground">默认组员</strong>（人数不限，默认 {P3_DEFAULT_MEMBERS} 人/组）：「一键生成当日记录」时自动带入，
                    离职 / 调休 / 请假 / 缺勤人员自动跳过（可再手工补人）。
                  </p>

                  {/* 产量核算方式已移到每日小组卡片上切换（2026-12-03 用户要求） */}
                  <p className="text-2xs text-muted-foreground pl-[72px]">
                    「共享产量 / 独立产量」不在这里配置，直接在
                    <strong className="text-foreground">每日小组卡片的组头上</strong>切换——点一下即时保存，之后每天沿用，随时可再切。
                  </p>


                  {/* 岗位设置：第三阶段按小组勾选；自定义分区自动跟随「岗位/单价设置」 */}
                  {isPhase3Stage ? (
                    <>
                      <div className="flex items-start gap-2">
                        <Label className="text-xs text-muted-foreground w-16 shrink-0 pt-1">岗位设置</Label>
                        <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                          {stagePrices.map(p => {
                            const checked = positions.includes(p.name);
                            return (
                              <label key={p.id || p.name} className="inline-flex items-center gap-1 text-2xs cursor-pointer">
                                <Checkbox
                                  checked={checked}
                                  onCheckedChange={v => {
                                    const next = v === true
                                      ? Array.from(new Set([...positions, p.name]))
                                      : positions.filter(n => n !== p.name);
                                    setP3EditGroups(prev => prev.map(x => x.id === g.id ? { ...x, enabledPositions: next } : x));
                                  }}
                                />
                                <span>{p.name}</span>
                                <span className="text-muted-foreground">{p.price} 元/{p.unit}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                      <p className="text-2xs text-muted-foreground pl-[72px]">
                        勾选的岗位参与计件计算（工资 = 岗位单价 × 岗位产量，组内按非调休人数均分），并在明细卡片显示该岗位的「组产量」录入框。
                      </p>
                    </>
                  ) : (
                    <p className="text-2xs text-muted-foreground pl-[72px]">
                      岗位列自动跟随「岗位/单价设置」：设置里有几个岗位，明细表就显示几列
                      （当前：{positions.length > 0 ? positions.join('、') : '未配置岗位'}）；新增或删除岗位后会自动增减列，没录入的显示为 0。
                    </p>
                  )}

                  {/* 工资核算 */}
                  <div className="flex items-start gap-2">
                    <Label className="text-xs text-muted-foreground w-16 shrink-0 pt-1">工资核算</Label>
                    <div className="flex flex-col gap-1">
                      <label className="inline-flex items-center gap-1.5 text-2xs cursor-pointer">
                        <Checkbox
                          checked={!!g.excludeLeaderAvg}
                          onCheckedChange={v => setP3EditGroups(prev => prev.map(x => x.id === g.id ? { ...x, excludeLeaderAvg: v === true } : x))}
                        />
                        <span>① 不参与班组长每日平均工资计算</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 text-2xs cursor-pointer">
                        <Checkbox
                          checked={!!g.excludePieceWage}
                          onCheckedChange={v => setP3EditGroups(prev => prev.map(x => x.id === g.id ? { ...x, excludePieceWage: v === true } : x))}
                        />
                        <span>② 不参与本人计件工资计算</span>
                      </label>
                      <span className="text-2xs text-muted-foreground">
                        勾选后本组人员的产量与记录照常保存并展示（数据记录 / 监测模块），但不进入对应工资核算：
                        ① 只把当日工资排除在班组长平均值之外；② 本人计件工资恒为 0。
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              onClick={() => setP3EditGroups(prev => ([
                ...prev,
                { id: `p3g-${Date.now()}`, name: `搔菌${prev.length + 1}组`, members: [] },
              ]))}
            >
              <Plus className="size-3 mr-1" /> 新增小组
            </Button>
            <p className="text-2xs text-muted-foreground">
              提示：组员留空的小组不会生成记录；与后段「鲜菇采收组别」完全独立，组名、组员与岗位设置互不影响。
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setP3GroupDialogOpen(false)}>取消</Button>
            <Button onClick={saveP3Groups}>保存</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ====== 添加组员（姓名联想，参照后段鲜菇采收） ====== */}
      <Dialog open={p3AddMemberOpen} onOpenChange={setP3AddMemberOpen}>
        <DialogContent className="max-w-[480px]">
          <DialogHeader>
            <DialogTitle>
              添加组员{(() => {
                const g = p3EditGroups.find(x => x.id === p3AddMemberGroupId);
                return g ? `（${g.name || '未命名小组'} · 已选 ${g.members.length} 人）` : '（从人员信息）';
              })()}
            </DialogTitle>
            <DialogDescription className="text-xs">
              输入姓名关键字联想搜索，点名字即加入当前小组（人数不限，默认 {P3_DEFAULT_MEMBERS} 人/组，点一次立即生效）。
              小组配置的名单只是「当日默认组员」：当天要让新组员参与计件，加完后点一次「一键生成当日记录」补行即可。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Input
              placeholder="输入姓名关键字"
              name="p3-member-pick"
              aria-label="输入姓名关键字"
              value={p3MemberPick}
              onChange={e => setP3MemberPick(e.target.value)}
              autoFocus
            />
            <div className="max-h-56 overflow-auto rounded-md border border-border divide-y divide-border/60">
              {(() => {
                // 以「小组配置弹窗的编辑副本」为准（2026-11-21：刚加的组员要立即从候选里消失）
                const editing = p3EditGroups.find(g => g.id === p3AddMemberGroupId)
                  ?? p3Groups.find(g => g.id === p3AddMemberGroupId);
                const used = new Set(editing?.members ?? []);
                const kw = p3MemberPick.trim();
                const list = nameCandidates
                  .filter(n => !used.has(n))
                  .filter(n => !kw || n.includes(kw) || kw.includes(n));
                if (list.length === 0) {
                  return (
                    <div className="px-3 py-2 text-2xs text-muted-foreground">
                      {nameCandidates.length === 0
                        ? '人员信息里没有在职员工（未填离职日期即视为在职），请先到「人员信息」维护人员档案'
                        : kw
                          ? '无匹配人员，可换个关键字'
                          : '候选人员已全部在本组'}
                    </div>
                  );
                }
                return list.map(n => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => addP3Member(n)}
                    className="block w-full text-left px-3 py-1.5 text-xs hover:bg-muted"
                  >
                    {n}
                  </button>
                ));
              })()}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setP3AddMemberOpen(false)}>关闭</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ====== 生成/清理共用预览确认弹窗（B1/B4：先预览再执行，绝不静默写入/删除） ====== */}
      <StageDayPreviewDialog
        open={previewOpen}
        onOpenChange={handlePreviewOpenChange}
        mode={previewMode}
        stageLabel={cfg.label}
        dateLabel={`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`}
        items={previewItems}
        defaultCheckedNames={previewDefaultChecked}
        onConfirm={previewMode === 'generate' ? confirmGenerate : confirmCleanup}
      />

      {/* ====== 岗位名称双向查补预览弹窗（先预览再写入） ====== */}
      <Dialog open={!!backfillPlan} onOpenChange={o => { if (!o) setBackfillPlan(null); }}>
        <DialogContent className="max-w-[720px] max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>岗位名称双向查补 · {cfg.label}（{year}年{month}月）</DialogTitle>
            <DialogDescription>
              修改岗位名称后，当月历史记录里岗位名为空或仍是旧岗位名的行，会因匹配不到岗位单价而算不出工资。
              系统按「岗位/单价设置 → 默认人员」名单反查姓名，补全对应日期的岗位名称并按岗位单价重算工资。
            </DialogDescription>
          </DialogHeader>
          {backfillPlan && (
            <div className="space-y-3">
              {backfillPlan.updates.length > 0 ? (
                <div>
                  <div className="text-xs font-medium text-foreground mb-1.5">
                    将补全 {backfillPlan.updates.length} 条记录：
                  </div>
                  <div className="max-h-56 overflow-auto rounded-md border border-border">
                    <table className="w-full text-xs">
                      <thead className="bg-muted/50 sticky top-0">
                        <tr className="text-left text-muted-foreground">
                          <th className="py-1.5 px-2 font-medium">日期</th>
                          <th className="py-1.5 px-2 font-medium">姓名</th>
                          <th className="py-1.5 px-2 font-medium">原岗位名称</th>
                          <th className="py-1.5 px-2 font-medium">补全为</th>
                          <th className="py-1.5 px-2 font-medium">依据</th>
                        </tr>
                      </thead>
                      <tbody>
                        {backfillPlan.updates.map(u => (
                          <tr key={u.recordId} className="border-t border-border/50">
                            <td className="py-1 px-2 whitespace-nowrap">{u.month}月{u.day}日</td>
                            <td className="py-1 px-2">{u.name}</td>
                            <td className="py-1 px-2 text-muted-foreground">{u.oldPosition || '（空）'}</td>
                            <td className="py-1 px-2 text-success font-medium">{u.newPosition}</td>
                            <td className="py-1 px-2 text-2xs text-muted-foreground">
                              {u.source === 'rename' ? '岗位改名同步' : '岗位默认人员'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <div className="text-xs text-warning bg-warning/10 border border-warning/25 rounded-md px-3 py-2">
                  没有可自动补全的记录：以下记录未在岗位「默认人员」名单中匹配到唯一岗位。
                </div>
              )}
              {backfillPlan.skipped.length > 0 && (
                <div>
                  <div className="text-xs font-medium text-foreground mb-1.5">
                    未匹配 {backfillPlan.skipped.length} 条（需先到「岗位/单价设置」维护对应岗位的默认人员，或手工选择岗位）：
                  </div>
                  <div className="max-h-40 overflow-auto rounded-md border border-border">
                    <table className="w-full text-xs">
                      <thead className="bg-muted/50 sticky top-0">
                        <tr className="text-left text-muted-foreground">
                          <th className="py-1.5 px-2 font-medium">日期</th>
                          <th className="py-1.5 px-2 font-medium">姓名</th>
                          <th className="py-1.5 px-2 font-medium">当前岗位名称</th>
                          <th className="py-1.5 px-2 font-medium">原因</th>
                        </tr>
                      </thead>
                      <tbody>
                        {backfillPlan.skipped.map(s => (
                          <tr key={s.recordId} className="border-t border-border/50">
                            <td className="py-1 px-2 whitespace-nowrap">{s.month}月{s.day}日</td>
                            <td className="py-1 px-2">{s.name}</td>
                            <td className="py-1 px-2 text-muted-foreground">{s.oldPosition || '（空）'}</td>
                            <td className="py-1 px-2 text-2xs text-warning">
                              {s.reason === 'ambiguous' ? '命中多个岗位默认人员' : '不在任何岗位默认人员中'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setBackfillPlan(null)}>取消</Button>
            <Button
              onClick={handleConfirmPositionBackfill}
              disabled={!backfillPlan || backfillPlan.updates.length === 0}
            >
              确认补全{backfillPlan && backfillPlan.updates.length > 0 ? `（${backfillPlan.updates.length} 条）` : ''}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ====== 检测计件结果弹窗（2026-11-13 全分区通用） ====== */}
      <StagePieceCheckDialog
        open={checkOpen}
        onOpenChange={setCheckOpen}
        result={checkResult}
      />
    </div>
  );
}

/** 姓名输入（使用原生 datalist 模糊辅助，统一候选来自人员信息） */
/**
 * 计件表格行（memo 化）：
 * 仅当本行记录、单价配置、出勤人数、核算方式等自身 props 变化时才重渲。
 * 收益：单行编辑（改名/产量/调休/顶岗/删除）时不再触发全表几十行重渲。
 */
const PieceworkRow = memo(function PieceworkRow({
  record: r,
  priceCfg,
  isDup,
  isFrontStage,
  hideShareBadge,
  qtyIndividual,
  wageExcluded,
  quantityEditable,
  qtyIntegerOnly,
  showEarlyLeave,
  isHalfDay,
  groupLabel,
  wageCalcMode,
  wageFormula,
  attendCount,
  stagePrices,
  employeeNames,
  unitOptions,
  onUpdate,
  onUnitChange,
  onPriceOverride,
  onDelete,
  onQuantityReset,
}: {
  record: IStagePieceworkRecord;
  priceCfg: IPositionPrice | undefined;
  isDup: boolean;
  /** 前段：产量/单位由每日默认产能统一驱动（只读），工资按统一规则计算 */
  isFrontStage: boolean;
  /**
   * 隐藏「岗 / 共」共享标记（2026-10-25）：第三阶段的**单人岗位**不共享，
   * 配了「一岗多人 / 元·架」的共享岗位仍显示（= 保留共享计算）。
   */
  hideShareBadge?: boolean;
  /**
   * 「各自产量」模式（2026-11-11）：元/架共享岗位（移库转运）当日切换为各自录入后，
   * 本行产量即个人产量，单价列不再按共享均分显示（工资 = 本人产量 × 单价）。
   */
  qtyIndividual?: boolean;
  /**
   * 2026-12-24：② 不参与本人计件工资（岗位 / 鲜菇采收组别 / 第三阶段小组任一勾选）
   * 勾选后本人当日工资显示 0.00（产量与记录照常展示），与总工资核算口径一致。
   */
  wageExcluded?: boolean;
  /**
   * 前段允许行内人工改产量（2026-10-25 第三阶段未分组记录；2026-11-22 放开到第一/第二阶段）：
   * 默认取「每日默认产量」，人工录入后以人工值为准。
   */
  quantityEditable?: boolean;
  /**
   * 人工产量只接受整数（2026-11-22）：
   * 第三阶段录入的是「袋」（整数）；第一/第二阶段沿用「每日默认产量」的 0.01 步长，允许小数。
   */
  qtyIntegerOnly?: boolean;
  /**
   * 显示「提前下班」列（2026-11-14，仅第三阶段小组卡片）：
   * 勾选后本人仍拿批次一（下班前）均分，但不再参与批次二（下班后）产量均分。
   */
  showEarlyLeave?: boolean;
  /** 当日考勤为半天（2026-11-14）：提示可标记为「提前下班」 */
  isHalfDay?: boolean;
  /** 小组模式：所属小组名（2026-10-25 第三阶段搔菌；空 = 非小组行） */
  groupLabel?: string;
  wageCalcMode: WageCalcMode;
  wageFormula: WageFormula;
  attendCount: number;
  stagePrices: IPositionPrice[];
  employeeNames: string[];
  /** 单位下拉选项（内置 + 岗位/单价设置里维护的自定义单位，2026-12-03） */
  unitOptions: string[];
  onUpdate: (id: string, field: keyof IStagePieceworkRecord, value: string | number | boolean) => void;
  onUnitChange: (id: string, unit: PieceworkUnit) => void;
  /** 行级单价覆盖（仅普通岗位；value=null 恢复默认单价） */
  onPriceOverride: (id: string, value: number | null) => void;
  onDelete: (id: string) => void;
  /** 清除人工产量、恢复为每日默认产量（第三阶段未分组记录） */
  onQuantityReset?: (id: string) => void;
}) {
  return (
    <TableRow className={`border-b border-border/50 hover:bg-muted/30 ${r.isOnLeave ? 'bg-muted/60' : ''}`}>
      <TableCell className="text-center text-muted-foreground">{r.seq}</TableCell>
      <TableCell>
        <div className="flex items-center gap-1">
          <NameInput
            value={r.name}
            employeeNames={employeeNames}
            onChange={v => onUpdate(r.id, 'name', v)}
          />
          {r.isOnLeave && (
            <Badge variant="secondary" className="h-5 px-1 text-2xs bg-muted text-muted-foreground shrink-0">调休</Badge>
          )}
          {r.isSubstitute && (
            <Badge variant="secondary" className="h-5 px-1 text-2xs bg-info/15 text-info shrink-0">顶岗</Badge>
          )}
          {isHalfDay && (
            <Badge
              variant="secondary"
              className="h-5 px-1 text-2xs bg-warning/15 text-warning shrink-0"
              title="考勤显示当日半天（提前下班）：勾选右侧「提前下班」后，只拿下班前产量的均分"
            >
              半天
            </Badge>
          )}
          {groupLabel && (
            <Badge
              variant="secondary"
              className="h-5 px-1 text-2xs bg-success/10 text-success shrink-0"
              title={`${groupLabel}：个人产量 = 组产量 ÷ 组内非调休人数`}
            >
              {groupLabel}
            </Badge>
          )}
          {isDup && (
            <span title="该人员当日重复出现">
              <AlertTriangle className="size-3.5 text-warning shrink-0" />
            </span>
          )}
        </div>
      </TableCell>
      <TableCell>
        <PositionSelect
          value={r.position}
          stagePrices={stagePrices}
          onChange={v => onUpdate(r.id, 'position', v)}
        />
      </TableCell>
      <TableCell className="text-right text-muted-foreground">
        {(() => {
          if (!priceCfg) return '—';
          /**
           * 第三阶段小组行（2026-11-14 修正）
           *
           * 卡片上按「袋」录入组产量，但岗位单价是按「框」配置的（如 0.09 元/框）。
           * 核算链路是：个人产量 = 组产量(袋) ÷ 人数 → 工资 = 个人产量 ÷ 12(袋/框) × 单价，
           * **单价在工资里从不按人数再除一次**。所以单价列必须照抄岗位配置，
           * 之前显示「单价 ÷ 出勤人数」才会出现「设置 0.09 元/框、表格显示 0.03」的错位。
           */
          const isP3GroupRow = !!r.groupId && r.stageKey === 'phase3';
          /** 单价单位：一律按岗位配置单位展示（小组行同样，保证与设置页一致） */
          const priceUnit = priceCfg.unit;
          /** 小组行「录入口径」以行单位为准（袋/框跟随本车间批量单位） */
          const entryUnit = isP3GroupRow && (r.unit === '袋' || r.unit === '框')
            ? r.unit
            : isP3GroupRow
              ? groupEntryUnit(priceCfg.unit)
              : priceCfg.unit;
          const entryHint = isP3GroupRow && entryUnit !== priceCfg.unit
            ? `；卡片按「${entryUnit}」录入组产量，工资自动按 1 ${priceCfg.unit} = ${BAGS_PER_BASKET} ${entryUnit} 换算（≈${(priceCfg.price / BAGS_PER_BASKET).toFixed(6)} 元/${entryUnit}）`
            : '';
          // 一岗多人岗位：显示动态单人单价（前段统一规则 / 后段岗位固定单价模式）
          // v2（新公式）：单人单价 = 岗位单价 ÷ 当日在岗人数（总额守恒）
          // v1（旧公式，仅后段核算方式开关）：单人单价 = 岗位单价 × 配置人数 ÷ 当日出勤人数
          // 小组行不适用：组内已按人数均分产量，单价不应再除一次（2026-11-14）
          if (
            !isP3GroupRow && !hideShareBadge
            && (
              isDownMachinePosition(r.position)
              || ((isFrontStage || wageCalcMode === 'position') && isMultiHeadcountPosition(priceCfg))
            )
          ) {
            const attend = attendCount;
            // 2026-11-26：下架机恒按 v2（单价 ÷ 出勤人数），与工资公式开关无关
            const isV1 = !isFrontStage && wageFormula === 'v1' && !isDownMachinePosition(r.position);
            const eff = attend > 0
              ? (isV1 ? (priceCfg.price * (priceCfg.multiHeadcount || 0)) / attend : priceCfg.price / attend)
              : 0;
            const title = isV1
              ? `岗位固定单价 ${priceCfg.price} 元/${priceUnit} × 配置 ${priceCfg.multiHeadcount} 人 ÷ 当日实际出勤 ${attend} 人 = ${eff.toFixed(4)} 元/${priceUnit}`
              : `岗位单价 ${priceCfg.price} 元/${priceUnit} ÷ 当日在岗 ${attend} 人 = ${eff.toFixed(4)} 元/${priceUnit}（单人工资 = 单价 × 产量 ÷ 在岗人数，总额守恒）`;
            return (
              <span
                className="font-mono text-success"
                title={title}
              >
                {eff.toFixed(4)}<span className="text-2xs ml-0.5">/{priceUnit}</span>
                <span className="ml-1 text-2xs px-1 rounded bg-success/15 text-success align-middle">岗</span>
              </span>
            );
          }
          if (!hideShareBadge && isHardSharePosition(priceCfg) && qtyIndividual) {
            // 2026-11-11：「各自产量」模式——每行产量独立，单价列按普通岗位显示
            return (
              <PriceOverrideCell
                defaultPrice={priceCfg.price}
                unit={priceUnit}
                overrideValue={r.unitPrice}
                onCommit={v => onPriceOverride(r.id, v)}
                badge={
                  <span
                    className="shrink-0 text-2xs px-1 rounded bg-info/15 text-info align-middle"
                    title="各自产量：每人单独录入当日产量，工资 = 本人产量 × 单价（不做均分）"
                  >
                    各
                  </span>
                }
                title={`各自产量核算：工资 = 本人产量 × 单价（不做均分）。默认单价 ${priceCfg.price.toFixed(4)} 元/${priceUnit}，点击单价可修改（仅影响本行当日工资核算）`}
              />
            );
          }
          // 硬共享产量（2026-09-22 口径）：元/架岗位核算为共享产量、不共享单价——
          // 单人产量 = 产量 ÷ 当日共同出勤人数，工资 = 单人产量 × 单价；单价默认取岗位设置，可按行修改（一岗多人除外）
          if (!hideShareBadge && isHardSharePosition(priceCfg)) {
            const attend = attendCount;
            return (
              <PriceOverrideCell
                defaultPrice={priceCfg.price}
                unit={priceUnit}
                overrideValue={r.unitPrice}
                onCommit={v => onPriceOverride(r.id, v)}
                badge={
                  <span
                    className="shrink-0 text-2xs px-1 rounded bg-warning/15 text-warning align-middle"
                    title="共享产量岗位：产量按当日共同出勤人数均分，单价不变"
                  >
                    共
                  </span>
                }
                title={`共享产量核算：当日共同出勤 ${attend} 人，每人产量 = 总产量 ÷ ${attend}，工资 = 单人产量 × 单价（共享产量，不共享单价）。默认单价 ${priceCfg.price.toFixed(4)} 元/${priceUnit}，点击单价可修改（仅影响本行当日工资核算）`}
              />
            );
          }
          // 普通岗位（非一岗多人/非硬共享）：默认取岗位配置单价，可按行覆盖（仅影响本行当日核算）
          return (
            <PriceOverrideCell
              defaultPrice={priceCfg.price}
              unit={priceUnit}
              overrideValue={r.unitPrice}
              onCommit={v => onPriceOverride(r.id, v)}
              title={`默认单价 ${priceCfg.price.toFixed(4)} 元/${priceUnit}，点击单价可修改（仅影响本行当日工资核算）${entryHint}`}
            />
          );
        })()}
      </TableCell>
      <TableCell className="text-right">
        {quantityEditable ? (() => {
          /**
           * 2026-12-30：第三阶段默认整数口径，但「喷水」允许输入 1 位小数；
           * 其余阶段 / 岗位沿用原逻辑（前段 0.01，后段 0.01）。
           */
          const oneDecimal = !!qtyIntegerOnly && isPhase3OneDecimalPosition(r.position);
          const integerOnly = !!qtyIntegerOnly && !oneDecimal;
          return (
          <div className="flex items-center justify-end gap-1">
            <ZeroQtyInput
              name={`qty-${r.id}`}
              value={r.isOnLeave ? 0 : (r.quantity || 0)}
              onValueChange={v => onUpdate(r.id, 'quantity', v)}
              parse={integerOnly
                ? (raw => Math.max(0, Math.floor(Number(raw) || 0)))
                : oneDecimal
                  ? (raw => toNonNegativeQty1(Number(raw) || 0))
                  : (raw => toNonNegativeQty(Number(raw)))}
              inputMode={integerOnly ? 'numeric' : 'decimal'}
              min={0}
              step={integerOnly ? 1 : oneDecimal ? 0.1 : 0.01}
              disabled={r.isOnLeave}
              onKeyDown={e => {
                if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(e.key)) e.preventDefault();
                // 第三阶段只有喷水可录小数（1 位），其余岗位仍拦掉小数/负号
                if (integerOnly) blockNonIntegerKey(e);
                else if (oneDecimal && ['-', '+', 'e', 'E', ','].includes(e.key)) e.preventDefault();
              }}
              onWheel={e => { (e.target as HTMLInputElement).blur(); }}
              className="h-7 text-xs text-right w-20 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
              placeholder={r.isOnLeave ? '0' : (r.groupId ? '0' : (r.manualQuantity ? '0' : '默认'))}
              title={r.groupId
                ? `独立产量小组：本行产量 = 本人当日产量，工资 = 个人产量 × 单价（${oneDecimal ? '1 位小数' : integerOnly ? '整数' : '两位小数'}，不影响其他成员）`
                : r.manualQuantity
                  ? `已人工录入产量${oneDecimal ? '（1 位小数）' : integerOnly ? '（整数）' : ''}：修改上方「每日默认产量」不会覆盖本行；点右侧 ↺ 恢复为默认产量`
                  : `未人工录入时跟随上方「每日默认产量」；直接输入${oneDecimal ? '数字（最多 1 位小数）' : integerOnly ? '整数' : '数字'}即改为人工产量`}
            />
            {!r.groupId && r.manualQuantity && !r.isOnLeave && (
              <button
                type="button"
                onClick={() => onQuantityReset?.(r.id)}
                className="shrink-0 flex items-center gap-0.5 text-2xs px-1 h-5 rounded bg-warning/15 text-warning hover:bg-warning/20"
                title="清除人工产量，恢复为「每日默认产量」"
              >
                <RotateCcw className="size-2.5" />默认
              </button>
            )}
          </div>
          );
        })() : isFrontStage ? (
          // 前段：产量由「每日默认产能」统一驱动，只读展示
          <span
            className="block text-right font-mono tabular-nums pr-1 text-foreground/80"
            title={r.groupId
              ? (r.earlyLeave
                  ? '提前下班：个人产量 = 下班前产量 ÷ 组内非调休人数（不参与下班后产量的均分）'
                  : Number(r.groupSecondaryYield) > 0
                    ? '个人产量 = 下班前产量 ÷ 组内非调休人数 + 下班后产量 ÷ 未提前下班人数'
                    : '小组行：个人产量 = 小组产量 ÷ 组内非调休人数（在上方「小组产量」中录入组产量）')
              : '产量由上方「每日默认产量」统一决定，修改默认产量即自动更新全部行'}
          >
            {r.isOnLeave ? 0 : (r.quantity || '—')}
          </span>
        ) : (
          <ZeroQtyInput
            value={r.isOnLeave ? 0 : (r.quantity || 0)}
            onValueChange={v => onUpdate(r.id, 'quantity', v)}
            className="h-7 text-xs text-right w-20"
            step="0.01"
            disabled={r.isOnLeave}
            title={qtyIndividual
              ? '「各自产量」模式：本行产量即该人员当日产量，工资 = 本人产量 × 单价（修改不会影响其他人）'
              : isHardSharePosition(priceCfg)
                ? '「共享产量」模式：本行填写当日总量，同岗位所有人的产量自动同步，工资按当日在岗人数均分'
                : undefined}
          />
        )}
      </TableCell>
      <TableCell className="text-center">
        {isFrontStage ? (
          // 前段：计件单位跟随本车间批量单位（袋/框），袋→框换算在工资计算中自动进行
          <span className="text-muted-foreground">
            {r.unit || '袋'}
          </span>
        ) : (
          <Select
            value={r.unit}
            onValueChange={v => onUnitChange(r.id, v as PieceworkUnit)}
          >
            <SelectTrigger className="h-7 text-xs w-20">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {unitOptions.map(u => <SelectItem key={u} value={u}>{u}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
      </TableCell>
      <TableCell
        className="text-right font-medium"
        title={wageExcluded
          ? '该岗位或小组勾选了「② 不参与本人计件工资计算」：本人计件工资按 0 计（产量与记录照常展示）'
          : undefined}
      >
        {(wageExcluded ? 0 : r.dailyWage).toFixed(2)}
      </TableCell>
      {showEarlyLeave && (
        <TableCell className="text-center">
          <Checkbox
            checked={!!r.earlyLeave}
            onCheckedChange={(v) => onUpdate(r.id, 'earlyLeave', v === true)}
            disabled={!!r.isOnLeave}
            title={r.isOnLeave
              ? '调休人员产量/工资已为 0，不参与任何分摊'
              : r.earlyLeave
                ? '已标记提前下班：下班前产量照拿，下班后产量不再分给本人（再次点击取消）'
                : `勾选 = 本人在本岗位提前下班：下班前产量照拿，下班后产量不再分给本人${isHalfDay ? '\n考勤显示当日半天，建议勾选' : ''}`}
          />
        </TableCell>
      )}
      <TableCell className="text-center">
        {/* 外包（2026-11-14）：替代原「调休/顶岗」两列——工资照常算，只是不进班组长平均 */}
        <Checkbox
          checked={!!r.isOutsourced}
          onCheckedChange={(v) => onUpdate(r.id, 'isOutsourced', v === true)}
          title={r.isOutsourced
            ? '外包人员：产量与工资照常计算，但不计入班组长每日平均工资（也不参与跨模块重复判定）'
            : '勾选 = 外包人员：产量与工资照常计算，但不计入班组长每日平均工资'}
        />
      </TableCell>
      <TableCell>
        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6"
          onClick={() => onDelete(r.id)}
        >
          <Trash2 className="size-3 text-destructive" />
        </Button>
      </TableCell>
    </TableRow>
  );
});

/**
 * 单价单元格（2026-09-22 口径修订）：默认以纯文本显示单价（与 0.3.11 版式一致，不占额外宽度、
 * 不挤压姓名/岗位等列）；点击后就地变为输入框修改行级单价——失焦/回车提交，Esc 取消；
 * 已覆盖时 amber 高亮 + ↺ 恢复岗位默认单价。
 */
function PriceOverrideCell({
  defaultPrice,
  unit,
  overrideValue,
  onCommit,
  badge,
  title,
}: {
  defaultPrice: number;
  unit: string;
  overrideValue?: number;
  onCommit: (value: number | null) => void;
  badge?: ReactNode;
  title: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const skipCommitRef = useRef(false);
  const overridden = isValidOverridePrice(overrideValue);
  const effPrice = overridden ? overrideValue! : defaultPrice;

  const commit = () => {
    if (skipCommitRef.current) {
      skipCommitRef.current = false;
      setEditing(false);
      return;
    }
    const v = parseFloat(draft);
    onCommit(isNaN(v) ? null : v);
    setEditing(false);
  };

  const startEdit = () => {
    setDraft(String(effPrice));
    setEditing(true);
  };

  if (editing) {
    return (
      <div className="flex items-center justify-end gap-1">
        <Input
          autoFocus
          type="number"
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={e => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') { skipCommitRef.current = true; setEditing(false); }
          }}
          className="h-6 text-xs text-right w-[4.5rem] font-mono"
          step="0.0001"
          title={title}
        />
        <span className="text-2xs text-muted-foreground shrink-0">/{unit}</span>
        {badge}
        {overridden && (
          <button
            type="button"
            className="shrink-0 p-0.5 rounded hover:bg-warning/15"
            title="恢复默认单价"
            onClick={() => { onCommit(null); setEditing(false); }}
          >
            <RotateCcw className="size-3 text-warning" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex items-center justify-end gap-1">
      <span
        role="button"
        tabIndex={0}
        onClick={startEdit}
        onKeyDown={e => { if (e.key === 'Enter') startEdit(); }}
        className={`font-mono cursor-text border-b border-dotted ${
          overridden ? 'text-warning border-warning/25' : 'border-transparent hover:border-muted-foreground'
        }`}
        title={title}
      >
        {effPrice.toFixed(4)}
      </span>
      <span className="text-2xs ml-0.5 text-muted-foreground">/{unit}</span>
      {badge}
      {overridden && (
        <button
          type="button"
          className="shrink-0 p-0.5 rounded hover:bg-warning/15"
          title="恢复默认单价"
          onClick={() => onCommit(null)}
        >
          <RotateCcw className="size-3 text-warning" />
        </button>
      )}
    </div>
  );
}

/** 岗位选择（仅显示岗位名称；单价在独立"单价"列显示） */
function PositionSelect({
  value,
  stagePrices,
  onChange,
}: {
  value: string;
  stagePrices: { id: string; name: string; price: number; unit: string }[];
  onChange: (v: string) => void;
}) {
  if (stagePrices.length === 0) {
    return <Input value={value} onChange={e => onChange(e.target.value)} className="h-7 text-xs w-28" placeholder="先设置岗位" />;
  }
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="h-7 text-xs w-28">
        <SelectValue placeholder="选择岗位" />
      </SelectTrigger>
      <SelectContent>
        {stagePrices.map(p => (
          <SelectItem key={p.id} value={p.name}>{p.name}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
