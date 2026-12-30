import { useState, useMemo, useCallback, useEffect, useRef, Fragment } from 'react';
import { NameInput } from './NameInput';
import { usePageState } from '@/hooks/usePageState';
import { useDataRestoreListener } from '@/hooks/useDataRestoreListener';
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Download, Plus, Trash2, Users, Settings2, Wheat, AlertTriangle, Search, X, Zap, Eraser, Package, ChevronUp, ChevronDown, ClipboardCheck, Coins, Trophy } from 'lucide-react';
import { toast } from 'sonner';
import DatePicker from '@/components/DatePicker';
import { formatMonthYm } from '@/lib/dateFormat';
import {
  type IHarvestGroup,
  type IHarvestRecord,
  type IHarvestPositionDetail,
  type StagePositionPrices,
  type IPositionPrice,
  DEFAULT_HARVEST_GROUPS,
  loadHarvestGroups,
  saveHarvestGroups,
  calcHarvestGroupWageDetail,
  resolveEnabledHarvestPositions,
  getHarvestPackPiecePrice,
  computeHarvestDaySummary,
  isRecordExcludedFromPieceWage,
  isRecordExcludedFromLeaderAvg,
  type AnyStagePieceworkRecord,
  HARVEST_MAIN_POSITION,
  HARVEST_PACK_POSITION,
  POSITION_WORK_DEFAULT,
  POSITION_BASE_HOURS,
  ATTEND_DAY_START,
  resolvePositionWorkTime,
  calcWorkHours,
  calcPersonAttendHours,
  calcPersonPositionHours,
  buildEfficiency,
  type IPositionWorkTime,
  loadTeamLeaderSettings,
  positionPricesForMonth,
  roleIncludesDownMachineAvg,
  TEAM_LEADER_CHANGED_EVENT,
} from '@/data/stagePiecework';
import { cn } from '@/lib/utils';
import { useAppData } from '@/components/Layout';
import { buildLeaderBaseExclusions } from '@/services/leaderBaseExclusions';
import { loadTemporaryLeaderSettings } from '@/services/temporaryLeader';
import { isEmployeeActiveOn } from '@/data/personnel';
import { classifyStageDayWorker, GEN_SKIP_GROUP_LABEL, buildStageDaySkipText, type StageDaySkipReason } from '@/services/stageDayGeneration';
import {
  scanHarvestCleanupCandidates,
  applyDayCleanup,
  CLEANUP_REASON_LABEL,
  type IDayCleanupCandidate,
  type IHarvestCleanupScan,
} from '@/services/stageDayCleanup';
import StageDayPreviewDialog, { buildGeneratePreviewItems, type IStageDayPreviewItem } from '@/components/StageDayPreviewDialog';
import HarvestPieceCheckDialog from './HarvestPieceCheckDialog';
import { checkHarvestPiecework, type IHarvestCheckResult } from '@/services/harvestPieceCheck';
import { downloadStyledExcel } from '@/utils/styledStageExport';
import { detectCrossGroupDuplicates, groupNameMapOfExisting } from '@/services/groupDuplicates';
import { calcDayPieceAverage, leaderPoolOf, leaderRecordFilterOf, DOWN_MACHINE_POSITION_PREFIX } from '@/services/teamLeaderWage';
import {
  HARVEST_AB_GROUPS,
  HARVEST_AB_GROUP_KEYS,
  HARVEST_AB_SPLIT_CHANGED_EVENT,
  buildHarvestAbLeaderExclusion,
  harvestAbLeaderGroupOfEmployee,
  harvestAbMemberNamesOf,
  HARVEST_BLANK_ROW_NAME_PREFIX as BLANK_ROW_NAME_PREFIX,
  isHarvestAbSplitEnabled,
  saveHarvestAbSplitEnabled,
  type HarvestAbGroupKey,
} from '@/services/harvestAbSplit';

/** 产能值精确到 1 位小数（四舍五入） */
function to1d(n: number): number {
  return Number(n.toFixed(1));
}

/**
 * 空名占位行的预览伪姓名前缀（2026-10-04 QA 必修 1 回归恢复）：
 * 占位行不是"人"，是留给人工填写的空白槽位——全组未出勤/未配置组员时仍可生成，
 * 与 Q1「未出勤人员不出现在组中」不冲突（未出勤者不占用槽位，只提供空槽）。
 * 伪姓名仅用于预览勾选（唯一化），确认落库时剥离为空名。
 * 2026-12-17：字面量已下沉到 services/harvestAbSplit（A/B 分页判定占位行归属用），
 * 本文件以别名 `BLANK_ROW_NAME_PREFIX` 沿用同一个常量，避免两处各写一份。
 */

/** 解析字符串为数字（仅做基础校验：空→0、非数字→0、负数→0；不四舍五入） */
function parseYieldRaw(v: string): number {
  const trimmed = v.trim();
  if (!trimmed) return 0;
  const n = Number(trimmed);
  if (!isFinite(n)) return 0;
  return Math.max(0, n);
}

/** 解析字符串为 1 位小数的产能值（最终保存/展示时用） */
function parseYield(v: string): number {
  return to1d(parseYieldRaw(v));
}

/**
 * 产能输入专用 className：
 * - 去除 number 类型的上下箭头（不允许控件微调）
 * - 去除 inputmode + 滚轮调整
 */
const YIELD_INPUT_CLS =
  '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none';

/**
 * 阻止方向键/翻页键对 number 输入框的微调，确保产能只能手工键入。
 */
function preventArrowAdjust(e: React.KeyboardEvent<HTMLInputElement>) {
  if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(e.key)) {
    e.preventDefault();
  }
}

/**
 * 产量/件数输入框（2026-12-20 需求）：
 * - 数值为 0 时显示为空，仅以灰色占位「0」虚化提示默认值；
 * - 输入过程中保留原始文本（如 "1." / 删除后的空串），失焦后再按实际数值展示，避免删空立刻弹回 0。
 */
function ZeroQtyInput({
  value,
  onValueChange,
  parse = parseYieldRaw,
  className,
  onBlur,
  ...rest
}: Omit<React.ComponentProps<typeof Input>, 'value' | 'onChange' | 'type' | 'placeholder'> & {
  value: number;
  onValueChange: (v: number) => void;
  parse?: (raw: string) => number;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft !== null ? draft : (value > 0 ? String(value) : '');
  return (
    <Input
      {...rest}
      type="number"
      value={shown}
      placeholder="0"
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

interface HarvestPieceworkTableProps {
  records: IHarvestRecord[];
  setRecords: React.Dispatch<React.SetStateAction<IHarvestRecord[]>>;
  prices: StagePositionPrices;
  /**
   * 全量计件记录（含烘干包装/下架机操作员，2026-11-22）
   *
   * 只用于「当日计件平均工资」标识：班组长基数 =（采收人均 + 下架机人均）÷ 2，
   * 缺了它就算不出下架机那半份。不传 = 只用采收记录（旧行为）。
   */
  allRecords?: AnyStagePieceworkRecord[];
  /**
   * A/B 分组分页（2026-12-17 新增，与开关 `stage_harvest_ab_split_enabled` 同源）
   *
   * 不传 = 原「鲜菇采收」整页（关闭态，行为与改动前逐项一致）；
   * 传 'A' / 'B' = 只呈现该组（四阶段-A组 / 四阶段-B组）在册员工的记录，
   * 组员生成、添加组员候选、当日指标、导出都按本组范围取数；
   * **不改动任何已保存记录的字段**，也不自动改归属。
   */
  abGroup?: HarvestAbGroupKey;
}

/** 生成行 id */
function genId() {
  return `hr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

export default function HarvestPieceworkTable({
  records,
  setRecords,
  prices: basePrices,
  allRecords,
  abGroup,
}: HarvestPieceworkTableProps) {
  const today = new Date();
  // 2026-11-06：录入日期跨路由保留（与阶段计件共用同一组键，来回切页保持同一天）
  const [year, setYear] = usePageState<number>('stage:year', () => today.getFullYear());
  const [month, setMonth] = usePageState<number>('stage:month', () => today.getMonth() + 1);
  const [day, setDay] = usePageState<number>('stage:day', () => today.getDate());
  /**
   * 2026-12-06：单价按月版本化 —— 采收计件按「所看月份」当时保存的单价核算，
   * 之后重新设置单价不会回头改变历史月份的金额与分摊产量。
   */
  const prices = useMemo(
    () => positionPricesForMonth(year, month),
    [year, month, basePrices],
  );

  // 组别配置（独立 localStorage 持久化）
  const [groups, setGroups] = useState<IHarvestGroup[]>(() => loadHarvestGroups());
  // 2026-12-19：备份还原后重载组别配置（含各组默认组员）
  const reloadHarvestGroups = useCallback(() => {
    setGroups(loadHarvestGroups());
  }, []);
  useDataRestoreListener(reloadHarvestGroups);
  const [groupDialogOpen, setGroupDialogOpen] = useState(false);
  const [editGroups, setEditGroups] = useState<IHarvestGroup[]>([]);
  /** 批量岗位设置（2026-11-05）：一键分别添加所有组中的岗位设置 */
  const [batchPositions, setBatchPositions] = useState<string[]>([]);
  /** 批量上下班时间（2026-11-05）：每个岗位一对开始/结束时间，可一键应用到全部组 */
  const [batchTimes, setBatchTimes] = useState<Record<string, IPositionWorkTime>>({});
  /**
   * 岗位时间作用的日期（2026-11-07）
   *
   * 组别配置里的开始/结束时间改为**按日期缓存**：默认 = 当前页面选中的日期，
   * 在该日期下设置后写入 group.positionTimesByDate[date]，
   * 切到该日期再次打开组别配置即可回填调阅；不同日期互不影响。
   */
  const [batchTimeDate, setBatchTimeDate] = useState<string>('');

  const [addMemberDialogOpen, setAddMemberDialogOpen] = useState(false);
  const [activeGroupId, setActiveGroupId] = useState<string>('');
  const [newMemberPick, setNewMemberPick] = useState('');

  // 鲜菇采收工单价默认配置
  const harvestPrices = prices.harvest || [];
  const defaultPosition = harvestPrices[0]?.name || '鲜菇采收工';
  const pricePerKg = harvestPrices.find(p => p.unit === 'kg')?.price ?? harvestPrices[0]?.price ?? 3.5;
  /**
   * 鲜菇包装（件）单价（2026-10-19 新增；2026-10-25 修正取价来源）
   * **只取本页「岗位/单价设置 → 鲜菇采收 → 鲜菇包装」的单价（元/件）**，
   * 不再回退【其他产能计件（鲜菇包装计件）】里的同名岗位，避免两处单价不一致算错。
   * 未配置单价时为 0，页面提示先到「岗位/单价」里填单价。
   */
  const packPrice = getHarvestPackPiecePrice(prices);

  /**
   * 按组重算工资 + 岗位明细（2026-10-19）
   *
   * 工资规则见 calcHarvestGroupWageDetail；返回 Map 同时带 total（当日工资）与 detail（各岗位产量/个人产量/金额），
   * detail 会写回记录，供「总工资核算」按岗位拆列与导出使用。
   */
  const calcGroupWages = useCallback((groupRows: IHarvestRecord[]) => {
    const gid = groupRows[0]?.groupId;
    const grp = groups.find(g => g.id === gid);
    return calcHarvestGroupWageDetail(groupRows, pricePerKg, {
      prices: harvestPrices,
      enabledPositions: grp?.enabledPositions,
      group: grp,
      packPrice,
    });
  }, [groups, harvestPrices, pricePerKg, packPrice]);

  /** 某组启用的岗位（未配置时默认 鲜菇采收/鲜菇包装/切根分选） */
  const enabledPositionsOf = useCallback(
    (g?: IHarvestGroup) => resolveEnabledHarvestPositions(g?.enabledPositions, harvestPrices),
    [harvestPrices],
  );

  /** 某岗位的配置（单位/规格/单价） */
  const positionMetaOf = useCallback((name: string): IPositionPrice | undefined =>
    harvestPrices.find(p => p.name === name), [harvestPrices]);

  /**
   * 展示用当日工资（2026-10-24）：
   * 岗位或本组勾选「②不参与本人计件工资计算」→ 显示 0（产量照常展示），
   * 与总工资核算、月度计件预览总表口径保持一致。
   */
  const displayWageOf = useCallback((r: IHarvestRecord): number =>
    isRecordExcludedFromPieceWage(r, prices, groups) ? 0 : (r.dailyWage || 0), [groups, prices]);

  // 姓名搜索：多人模糊匹配，命中则显示该人所在整组
  const [nameSearch, setNameSearch] = useState('');

  // ============ 生成 / 清理「先预览再执行」（2026-10-04 B 线） ============
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewMode, setPreviewMode] = useState<'generate' | 'cleanup'>('generate');
  const [previewItems, setPreviewItems] = useState<IStageDayPreviewItem[]>([]);
  const [previewDefaultChecked, setPreviewDefaultChecked] = useState<string[]>([]);
  /** 待执行生成数据：updater 外预计算，确认后按勾选姓名过滤执行（StrictMode 双调用安全） */
  const pendingGenRef = useRef<{ additions: IHarvestRecord[]; skipText: string; groupCount: number } | null>(null);
  /** 待执行清理数据：候选行（rowId + 原因） */
  const pendingCleanupRef = useRef<{ candidates: IDayCleanupCandidate[] } | null>(null);
  /** B4-2 防打扰：已自动弹窗/已取消的候选签名，同签名不再自动弹（取消后不再重弹） */
  const autoCleanupSigRef = useRef<string>('');

  // ============ 检测计件 / 调取记录（2026-11-11 需求） ============
  /** 检测结果弹窗开关 + 结果（null = 未检测过） */
  const [checkOpen, setCheckOpen] = useState(false);
  const [checkResult, setCheckResult] = useState<IHarvestCheckResult | null>(null);

  // ============ 2026-12-09 用户需求 ============
  /** 顶部「当日指标」折叠容器（默认收起，点击标题展开） */
  const [statsOpen, setStatsOpen] = useState(false);
  /** 小组单小时效率排名弹窗 */
  const [rankOpen, setRankOpen] = useState(false);

  // 2026-12-01 修复：原先「挂载即保存」，一旦 loadHarvestGroups 读取失败回落默认 12 组，
  // 会立刻把默认值写回 localStorage，把用户的真实组别配置覆盖掉（历史记录随即变孤儿）。
  // 现在只在用户点「组别配置 → 保存」时落盘（见 saveGroups 内的 saveHarvestGroups）。

  // 取系统员工数据 + 考勤数据，用于按当前选定日期过滤已离职/调休/请假/缺勤人员
  const { employees, attendanceRecords } = useAppData();

  /**
   * A/B 分组分页的人员范围（2026-12-17）
   *
   * 归属判定唯一依据 = **员工档案部门后缀**（四阶段-A组 / 四阶段-B组），
   * 不做姓名猜测、不按组别配置反推、也不改任何已保存记录。
   * `null` = 关闭态（整页 = 全部采收人员，行为与改动前一致）。
   */
  const abScope = abGroup ? HARVEST_AB_GROUPS[abGroup] : null;
  const abScopeNames = useMemo(
    () => (abGroup ? harvestAbMemberNamesOf(abGroup, employees as never) : null),
    [abGroup, employees],
  );
  /** 组员名单在 A/B 页里按人员范围收窄（关闭态原样返回） */
  const scopedMembersOf = useCallback(
    (g: IHarvestGroup): string[] => (abScopeNames ? g.members.filter(m => abScopeNames.has((m || '').trim())) : g.members),
    [abScopeNames],
  );

  // 当日在职员工姓名列表：用于 datalist 模糊辅助输入和"添加组员"对话框（不包含已离职人员）
  const activeEmployeeNames = useMemo(
    () => employees
      .filter(e => isEmployeeActiveOn(e, year, month, day))
      .filter(e => !abScopeNames || abScopeNames.has((e.name || '').trim()))
      .map(e => e.name)
      .filter(Boolean),
    [employees, year, month, day, abScopeNames],
  );

  // ============ 效率分母口径（2026-11-06） ============
  /**
   * 出勤小时来源：考勤表当日记录
   *   个人出勤总小时 = 8 + 加班小时（半天 = 4 + 加班；调休/请假/缺勤 = 0；无记录按 8 小时兜底）
   * 岗位有效小时 = 个人出勤区间 [07:30, 07:30+出勤总小时] 与「组别配置 → 该岗位开始/结束时间」的交集；
   *   结束时间留空 = 自动（直接等于个人出勤总小时）。
   */
  const dayDateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  /** 当日考勤：employeeId → 记录 */
  const attendanceByEmployeeToday = useMemo(() => {
    const m = new Map<string, { status?: string; overtimeHours?: number }>();
    for (const rec of attendanceRecords) {
      if (rec.date !== dayDateStr) continue;
      m.set(rec.employeeId, rec);
    }
    return m;
  }, [attendanceRecords, dayDateStr]);
  /** 姓名 → 员工 id（同名取第一个，仅用于把采收记录里的姓名关联到考勤） */
  const employeeIdByName = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of employees) {
      const n = e.name?.trim();
      if (n && !m.has(n)) m.set(n, e.id);
    }
    return m;
  }, [employees]);

  /** 某人当日出勤总小时（8 + 加班，含半天/请假等口径） */
  const personAttendHoursOf = useCallback((name: string | undefined): number => {
    const n = name?.trim();
    if (!n) return 0;
    const id = employeeIdByName.get(n);
    const rec = id ? attendanceByEmployeeToday.get(id) : undefined;
    return calcPersonAttendHours(rec);
  }, [employeeIdByName, attendanceByEmployeeToday]);

  /**
   * 某人在某岗位的有效出勤小时（受组别配置的开始/结束时间约束）
   * 2026-11-07：时间按「日期」取 —— 先在 positionTimesByDate[当日] 找，
   * 没有再回退组级通用 positionTimes，最后默认 07:30/自动。
   */
  const personPositionHoursOf = useCallback(
    (name: string | undefined, group: IHarvestGroup | undefined, position: string): number =>
      calcPersonPositionHours(
        personAttendHoursOf(name),
        resolvePositionWorkTime(group, position, dayDateStr),
      ),
    [personAttendHoursOf, dayDateStr],
  );

  // ============ 当日数据（按组别分组展示） ============
  const dayRecordsByGroup = useMemo(() => {
    const todayRecs = records
      .filter(r => r.stageKey === 'harvest' && r.year === year && r.month === month && r.day === day)
      .sort((a, b) => {
        // 组别顺序 -> seq
        const gIdxA = groups.findIndex(g => g.id === a.groupId);
        const gIdxB = groups.findIndex(g => g.id === b.groupId);
        if (gIdxA !== gIdxB) return gIdxA - gIdxB;
        return a.seq - b.seq;
      });
    const map = new Map<string, IHarvestRecord[]>();
    for (const r of todayRecs) {
      if (!map.has(r.groupId)) map.set(r.groupId, []);
      map.get(r.groupId)!.push(r);
    }
    return map;
  }, [records, year, month, day, groups]);

  /**
   * A/B 页要展示的采收组（2026-12-17）
   *
   * 关闭态 = 全部组（原样）；
   * 开启态 = 该组配置的成员里**有本页在册人员**，或本页范围内已有当日记录的组。
   * 既不改组别配置、也不给记录重新归属；配置了跨组人员的组会在两页都出现，
   * 页头会明确提示「跨组」，由人工把组员按 A/B 分开配置。
   */
  const scopedGroups = useMemo(() => {
    if (!abScopeNames) return groups;
    return groups.filter(g => scopedMembersOf(g).some(m => (m || '').trim())
      || (dayRecordsByGroup.get(g.id)?.length ?? 0) > 0);
  }, [groups, abScopeNames, scopedMembersOf, dayRecordsByGroup]);

  /**
   * A/B 页的「跨组 / 未归组」提示（2026-12-17）
   *
   * 规则（不猜、不改归属）：
   *   - 小组里配了不属于本组的人员 → 提示「跨组」，本页只呈现/生成本组人员；
   *   - 采收记录的人员档案部门既不是 A 组也不是 B 组（如老的「鹿茸菇生产部：四阶段」、无档案）→
   *     两页都不呈现，单独计数提示；记录本身原样保留，去人员档案补部门后自动归位。
   */
  const abCrossGroupNames = useMemo(() => {
    if (!abScopeNames) return [] as string[];
    return scopedGroups
      .filter(g => g.members.some(m => (m || '').trim() && !abScopeNames.has((m || '').trim())))
      .map(g => g.name);
  }, [scopedGroups, abScopeNames]);

  const abUnassignedCount = useMemo(() => {
    if (!abScopeNames) return 0;
    const allAbNames = new Set<string>([
      ...harvestAbMemberNamesOf('A', employees as never),
      ...harvestAbMemberNamesOf('B', employees as never),
    ]);
    const src = allRecords && allRecords.length > 0 ? allRecords : (records as AnyStagePieceworkRecord[]);
    let count = 0;
    for (const r of src) {
      if (r.stageKey !== 'harvest' || r.year !== year || r.month !== month) continue;
      const nm = (r.name || '').trim();
      if (!nm) continue;
      if (!allAbNames.has(nm)) count += 1;
    }
    return count;
  }, [abScopeNames, allRecords, records, employees, year, month]);

  /** 本组分拣班长姓名（档案岗位含「分拣班长」或已在班/组长设置的班长名单里） */
  const abLeaderNames = useMemo(() => {
    if (!abGroup) return [] as string[];
    const listed = loadTeamLeaderSettings().monitor.leaders;
    return employees
      .filter(e => harvestAbLeaderGroupOfEmployee(e as never, listed) === abGroup)
      .map(e => (e.name || '').trim())
      .filter(Boolean);
  }, [abGroup, employees]);

  /**
   * 小组单小时效率排名（2026-12-09 用户需求）
   *
   * 每组一行，按「组每小时人均产值（元/小时·人）」从高到低排序。
   * 口径与组别卡片头部徽章**完全一致**（工资之和 ÷ 出勤小时之和），避免排名与卡片对不上：
   *   - 工资 = 各行「当日工资」（勾选「② 不参与本人计件工资」者为 0）；
   *   - 出勤小时 = 8 + 加班（考勤表；半天 4 + 加班；请假/调休/缺勤 = 0）；
   *   - 出勤小时为 0 的人不进分子也不进分母。
   * 只统计当日有记录（有人上工）的组；无记录的组排在最后并显示「—」。
   */
  const groupHourlyRanking = useMemo(() => {
    const rows: Array<{
      groupId: string;
      groupName: string;
      names: string;
      yieldKg: number;
      wage: number;
      hours: number;
      perHour: number;
      laborCount: number;
      hasData: boolean;
    }> = [];
    for (const g of scopedGroups) {
      const rs = dayRecordsByGroup.get(g.id) || [];
      const first = rs[0];
      const yieldKg = Math.max(0, first?.batchPrimaryTotalYield || 0)
        + Math.max(0, first?.batchSecondaryTotalYield || 0);
      let wage = 0;
      let hours = 0;
      let labor = 0;
      for (const r of rs) {
        const h = personAttendHoursOf(r.name);
        if (h <= 0) continue;
        wage += displayWageOf(r);
        hours += h;
        labor += 1;
      }
      const eff = buildEfficiency(wage, hours, labor);
      rows.push({
        groupId: g.id,
        groupName: g.name,
        names: rs.map(r => (r.name || '').trim()).filter(Boolean).join('、')
          || scopedMembersOf(g).join('、'),
        yieldKg: Number(yieldKg.toFixed(1)),
        wage: Number(wage.toFixed(2)),
        hours: eff.hours,
        perHour: eff.perHour,
        laborCount: labor,
        hasData: rs.length > 0,
      });
    }
    return rows.sort((a, b) => {
      if (a.hasData !== b.hasData) return a.hasData ? -1 : 1;
      return b.perHour - a.perHour;
    });
  }, [scopedGroups, scopedMembersOf, dayRecordsByGroup, personAttendHoursOf, displayWageOf]);

  /**
   * 本月各组产量合计 + 排名（2026-12-12 用户需求）
   *
   * 「本月排名」= 本月各组组员产量之和从高到低的名次：
   *   - 产量口径与当日一致：每组每日取一条组级共享值（批一 + 批二），再按日累加到本月；
   *   - 仅统计本月有产量的组，无产量的组不计名次（表格里显示「—」）；
   *   - 与「当日排名」互不影响：当日按效率系数排，本月按产量排。
   */
  const groupMonthYield = useMemo(() => {
    /** groupId → (day → 当日组产量) */
    const byGroup = new Map<string, Map<number, number>>();
    for (const r of records) {
      if (r.stageKey !== 'harvest' || r.year !== year || r.month !== month) continue;
      let perDay = byGroup.get(r.groupId);
      if (!perDay) {
        perDay = new Map<number, number>();
        byGroup.set(r.groupId, perDay);
      }
      // 组级共享：同日同组只取第一次出现的记录，绝不按人数累加
      if (perDay.has(r.day)) continue;
      perDay.set(
        r.day,
        Math.max(0, r.batchPrimaryTotalYield || 0) + Math.max(0, r.batchSecondaryTotalYield || 0),
      );
    }
    const totals = new Map<string, number>();
    for (const [gid, perDay] of byGroup) {
      let sum = 0;
      for (const v of perDay.values()) sum += v;
      totals.set(gid, Number(sum.toFixed(1)));
    }
    const ranked = [...totals.entries()]
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1]);
    const rankMap = new Map<string, number>();
    ranked.forEach(([gid], i) => rankMap.set(gid, i + 1));
    return { rankMap, totalMap: totals };
  }, [records, year, month]);

  // ============ 检测计件 / 调取记录（2026-11-11 需求） ============
  /**
   * 点击「检测计件」：
   *   ① 智能考勤当日出勤（出勤/半天）且档案岗位为「切根分选工」的人员
   *      → 与当日采收计件记录逐人比对 → 未取到切根产量者列名单；
   *   ② 反向：当日未出勤（调休/请假/缺勤/无记录）却在计件里参与切根产量的人。
   * 仅弹窗提示，不改数据。
   */
  const handleCheckPiecework = useCallback(() => {
    if (!employees || employees.length === 0) {
      toast.warning('尚未加载人员信息，无法比对考勤；请先确认人员信息已同步');
      return;
    }
    const groupNameById = new Map(groups.map(g => [g.id, g.name]));
    const result = checkHarvestPiecework({
      year, month, day,
      employees,
      attendanceRecords,
      records,
      groupNameById,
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
  }, [employees, attendanceRecords, records, groups, year, month, day]);

  // ============ 预览/清理状态机（生成与清理共用弹窗，先预览再执行） ============

  /** 关闭弹窗：清空待执行数据（取消即视为「本次不执行」，绝不静默写入/删除） */
  const handlePreviewOpenChange = useCallback((v: boolean) => {
    if (!v) {
      pendingGenRef.current = null;
      pendingCleanupRef.current = null;
    }
    setPreviewOpen(v);
  }, []);

  /** 生成确认：仅追加勾选人员（守卫式更新器基于 prev；组内已有当日记录则不重复追加） */
  const confirmGenerate = useCallback((checkedNames: string[]) => {
    const pending = pendingGenRef.current;
    pendingGenRef.current = null;
    setPreviewOpen(false);
    if (!pending || checkedNames.length === 0) return;
    const checked = new Set(checkedNames);
    const additions = pending.additions
      .filter((a) => checked.has((a.name || '').trim()))
      // 空名占位行：伪姓名仅用于预览勾选，落库时剥离为空名（由人工填写）
      .map((a) => (a.name.startsWith(BLANK_ROW_NAME_PREFIX) ? { ...a, name: '' } : a));
    if (additions.length === 0) {
      toast.info('未勾选任何人员，本次未生成');
      return;
    }
    setRecords((prev) => {
      // 守卫：组内当日已有记录则不重复追加（幂等，绝不覆盖人工修改）
      const dayKeys = new Set(additions.map((a) => `${a.groupId}_${a.year}_${a.month}_${a.day}`));
      const groupHasRows = new Set<string>();
      for (const r of prev) {
        if (r.stageKey !== 'harvest') continue;
        const k = `${r.groupId}_${r.year}_${r.month}_${r.day}`;
        if (dayKeys.has(k)) groupHasRows.add(k);
      }
      const fresh = additions.filter((a) => !groupHasRows.has(`${a.groupId}_${a.year}_${a.month}_${a.day}`));
      if (fresh.length === 0) return prev;
      const next = [...prev, ...fresh];
      // 按组+日重算工资（新行批次总产量=0，工资保持 0；统一重算保证口径一致）
      const groupDayMap = new Map<string, IHarvestRecord[]>();
      for (const r of next) {
        if (r.stageKey !== 'harvest') continue;
        const key = `${r.groupId}_${r.year}_${r.month}_${r.day}`;
        if (!groupDayMap.has(key)) groupDayMap.set(key, []);
        groupDayMap.get(key)!.push(r);
      }
      const wageUpdates = new Map<string, { total: number; detail: Record<string, IHarvestPositionDetail> }>();
      for (const [, groupRows] of groupDayMap) {
        const m = calcGroupWages(groupRows);
        for (const [rid, w] of m) wageUpdates.set(rid, w);
      }
      return next.map((r) => (wageUpdates.has(r.id)
        ? { ...r, dailyWage: wageUpdates.get(r.id)!.total, positionDetail: wageUpdates.get(r.id)!.detail }
        : r));
    });
    toast.success(`已为 ${pending.groupCount} 个组生成 ${additions.length} 行记录${pending.skipText}`);
    // B2-5：写入后由下方自动清理检测 effect（依赖 dayRecordsByGroup ← records）立即复核当日候选
  }, [calcGroupWages, setRecords]);

  /** 打开清理预览（自动/手动共用；同时记录签名 → 取消后不再自动重弹） */
  const openCleanupPreview = useCallback((scan: IHarvestCleanupScan) => {
    autoCleanupSigRef.current = `harvest|${year}-${month}-${day}|${scan.candidates.map((c) => c.rowId).sort().join(',')}`;
    pendingCleanupRef.current = { candidates: scan.candidates };
    setPreviewMode('cleanup');
    const items: IStageDayPreviewItem[] = scan.candidates.map((c) => ({
      name: c.name,
      position: c.position,
      hasData: c.hasData,
      group: CLEANUP_REASON_LABEL[c.reason],
      selectable: true,
      note: c.hasData ? c.dataLabel : undefined,
    }));
    // 「组内仅剩 1 人」提示项：灰显、不可勾选、不参与执行
    for (const b of scan.blocked) {
      items.push({
        name: b.name,
        position: b.position,
        group: '组内仅剩 1 人，不可清理',
        selectable: false,
        note: b.groupName ? `组别：${b.groupName}` : undefined,
      });
    }
    setPreviewItems(items);
    setPreviewDefaultChecked(scan.candidates.map((c) => c.name));
    setPreviewOpen(true);
  }, [year, month, day]);

  /** B5 手动兜底：点击即扫描并弹窗（无候选 → toast，不弹窗） */
  const handleManualCleanup = useCallback(() => {
    const dayRows = Array.from(dayRecordsByGroup.values()).flat();
    if (dayRows.length === 0) {
      toast.info('当日无需要清理的记录');
      return;
    }
    const groupNames = new Map(groups.map((g) => [g.id, g.name] as const));
    const scan = scanHarvestCleanupCandidates({
      year, month, day, rows: dayRows, employees, attendanceRecords, groupNames,
    });
    if (scan.candidates.length === 0 && scan.blocked.length === 0) {
      toast.info('当日无需要清理的记录');
      return;
    }
    if (scan.candidates.length === 0) {
      toast.info('当日无需要清理的记录（存在「组内仅剩 1 人」的不可清理行，详见预览）');
      openCleanupPreview(scan);
      return;
    }
    openCleanupPreview(scan);
  }, [dayRecordsByGroup, groups, employees, attendanceRecords, openCleanupPreview, year, month, day]);

  /** 清理确认：仅删除勾选行（applyDayCleanup 幂等），随后按组重算工资（组级共享总量保留在剩余行上） */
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
    autoCleanupSigRef.current = `harvest|${year}-${month}-${day}|${remainingIds.join(',')}`;
    const reasonCounts = new Map<IDayCleanupCandidate['reason'], number>();
    for (const c of hit) reasonCounts.set(c.reason, (reasonCounts.get(c.reason) || 0) + 1);
    const reasonText = Array.from(reasonCounts.entries())
      .map(([r, n]) => `${CLEANUP_REASON_LABEL[r]} ${n} 人`)
      .join('、');
    setRecords((prev) => {
      const next = applyDayCleanup(prev, rowIds);
      if (next === prev) return prev; // 幂等：无命中返回原引用
      // 对受影响 组+日 重算工资（删行不丢组级总量：batchPrimary/SecondaryTotalYield 在剩余行上冗余保留）
      const groupDayMap = new Map<string, IHarvestRecord[]>();
      for (const r of next) {
        if (r.stageKey !== 'harvest') continue;
        const key = `${r.groupId}_${r.year}_${r.month}_${r.day}`;
        if (!groupDayMap.has(key)) groupDayMap.set(key, []);
        groupDayMap.get(key)!.push(r);
      }
      const wageUpdates = new Map<string, { total: number; detail: Record<string, IHarvestPositionDetail> }>();
      for (const [, groupRows] of groupDayMap) {
        const m = calcGroupWages(groupRows);
        for (const [rid, w] of m) wageUpdates.set(rid, w);
      }
      return next.map((r) => (wageUpdates.has(r.id)
        ? { ...r, dailyWage: wageUpdates.get(r.id)!.total, positionDetail: wageUpdates.get(r.id)!.detail }
        : r));
    });
    toast.success(`已清理 ${hit.length} 人（${reasonText}）；工资已重算`);
  }, [year, month, day, calcGroupWages, setRecords]);

  /**
   * B4 自动清理检测（三触发时机取并集）：
   *  1) 进入/切换到本页卡、日期变化（挂载 + 年月日依赖）；
   *  2) 生成写入后（dayRecordsByGroup ← records 引用变化）；
   *  3) 考勤数据变化后（attendanceRecords 依赖）。
   *
   * 【防循环说明】effect 内只 set 弹窗数据、绝不写 records/attendanceRecords；
   * dayRecordsByGroup/employees/attendanceRecords 的引用不因弹窗开合而变化，effect 不会自触发；
   * 「已提示签名」ref（harvest|日期|候选 rowId 排序 join）保证同候选集只自动弹一次——
   * 取消关闭后签名已记录不再重弹；清理确认后记录「剩余候选」签名，未勾选的剩余项不重弹。
   */
  useEffect(() => {
    const dayRows = Array.from(dayRecordsByGroup.values()).flat();
    if (dayRows.length === 0) return;
    const groupNames = new Map(groups.map((g) => [g.id, g.name] as const));
    const scan = scanHarvestCleanupCandidates({
      year, month, day, rows: dayRows, employees, attendanceRecords, groupNames,
    });
    if (scan.candidates.length === 0) return; // 仅 blocked 提示项时不在进页卡路径自动弹（无候选可清理）
    const sig = `harvest|${year}-${month}-${day}|${scan.candidates.map((c) => c.rowId).sort().join(',')}`;
    if (autoCleanupSigRef.current === sig) return;
    openCleanupPreview(scan);
  }, [dayRecordsByGroup, groups, employees, attendanceRecords, year, month, day, openCleanupPreview]);

  // ============ 当日全组合计产能（批次一 + 批次二） ============
  const dailyTotalYield = useMemo(() => {
    let sum = 0;
    for (const rows of dayRecordsByGroup.values()) {
      if (rows.length === 0) continue;
      // 同组同日的 batchPrimaryTotalYield / batchSecondaryTotalYield 是组级共享，取第一条即可
      const first = rows[0];
      sum += (first.batchPrimaryTotalYield || 0) + (first.batchSecondaryTotalYield || 0);
    }
    return to1d(sum);
  }, [dayRecordsByGroup]);

  // ============ 当日鲜菇包装 / 人工汇总（2026-10-20 需求） ============
  /**
   * 与组头部那三个徽章同源，但口径是**当日全部组**：
   *   - 鲜菇包装重量 = Σ(组包装件数 × 规格 kg/件)，规格取自「鲜菇包装」岗位设置；
   *     未配置规格时按 0 计，界面显示「—」并在 title 里提示去配置；
   *   - 包装计件人工 / 采收人工按**姓名去重**计数（排除请假人员）——
   *     当日存在跨组重复人员时（工具栏有告警），直接累加人次会虚高。
   */
  const dailyHarvestSummary = useMemo(() => {
    const specKg = positionMetaOf(HARVEST_PACK_POSITION)?.specKgPerPiece || 0;
    return {
      ...computeHarvestDaySummary(dayRecordsByGroup.values(), specKg),
      specKg,
      hasSpec: specKg > 0,
    };
  }, [dayRecordsByGroup, positionMetaOf]);

  /**
   * 当日各计件岗位产量合计（2026-11-05 需求）
   *
   * 「每新增一个计件岗位则自动新增一个当日计件产量合计」——
   * 除鲜菇采收（已有「当日合计采菇」）与鲜菇包装（已有「当日鲜菇包装」）外，
   * 岗位/单价设置里存在的每个岗位都自动生成一条「当日+岗位名称：**件」合计徽标。
   * 口径：当日各组组级产量之和（鲜菇采收=批次一+批次二、鲜菇包装=件数、其余=批次一+批次二）。
   * 2026-11-05 追加：同时给出「件/小时」效率 = 产量 ÷ 出勤总小时。
   */
  const dailyExtraPositionTotals = useMemo(() => {
    const extras = harvestPrices.filter(
      p => p.name !== HARVEST_MAIN_POSITION && p.name !== HARVEST_PACK_POSITION,
    );
    return extras.map(p => {
      let total = 0;
      let hours = 0;
      let labor = 0;
      for (const [gid, rows] of dayRecordsByGroup.entries()) {
        if (rows.length === 0) continue;
        const g = groups.find(x => x.id === gid);
        const first = rows[0];
        total += Math.max(0, first.positionYields?.[p.name] || 0);
        total += Math.max(0, first.positionSecondaryYields?.[p.name] || 0);
        // 参与人数 / 出勤总小时 = 未请假且未在该岗位提前下班的人，按各人当日实际出勤小时累加
        for (const r of rows) {
          if (r.isOnLeave || r.positionLeaveFlags?.[p.name] === true) continue;
          const h = personPositionHoursOf(r.name, g, p.name);
          if (h > 0) labor += 1;
          hours += h;
        }
      }
      return {
        name: p.name,
        unit: p.unit || 'kg',
        total: Number(total.toFixed(2)),
        ...buildEfficiency(total, hours, labor),
      };
    });
  }, [dayRecordsByGroup, harvestPrices, groups, personPositionHoursOf]);

  /**
   * 当日采收效率（2026-11-05 用户口径）
   *
   *   当日采收效率 = 当日采收总产量(kg) ÷ 当日采收人员出勤总小时
   *   出勤总小时 = Σ(各组未请假人数 × 该组「鲜菇采收」岗位单人工时)
   *
   * 单人工时 = 组别配置里设置的开始/结束时间之差（默认 08:00-16:00 = 8 小时，
   * 加班就把结束时间往后调，时长自然包含加班）。
   */
  const dailyHarvestEfficiency = useMemo(() => {
    let output = 0;
    let hours = 0;
    let labor = 0;
    for (const [gid, rows] of dayRecordsByGroup.entries()) {
      if (rows.length === 0) continue;
      const g = groups.find(x => x.id === gid);
      const first = rows[0];
      output += Math.max(0, first.batchPrimaryTotalYield || 0) + Math.max(0, first.batchSecondaryTotalYield || 0);
      // 逐人累加：出勤总小时 = 8 + 加班（受「鲜菇采收」岗位开始/结束时间约束）
      for (const r of rows) {
        if (r.isOnLeave) continue;
        const h = personPositionHoursOf(r.name, g, HARVEST_MAIN_POSITION);
        if (h > 0) labor += 1;
        hours += h;
      }
    }
    return buildEfficiency(output, hours, labor);
  }, [dayRecordsByGroup, groups, personPositionHoursOf]);

  /** 当日鲜菇包装效率 = 包装件数 ÷ 包装计件人员出勤总小时（件/小时） */
  const dailyPackEfficiency = useMemo(() => {
    let output = 0;
    let hours = 0;
    let labor = 0;
    for (const [gid, rows] of dayRecordsByGroup.entries()) {
      if (rows.length === 0) continue;
      const g = groups.find(x => x.id === gid);
      const pieces = Math.max(0, Math.floor(rows[0].freshPackPieces || 0))
        + Math.max(0, Math.floor(rows[0].freshPackSecondaryPieces || 0));
      output += pieces;
      // 逐人累加：出勤总小时 = 8 + 加班（受「鲜菇包装」岗位开始/结束时间约束）
      for (const r of rows) {
        if (r.isOnLeave || r.freshPackAffectsWage === false) continue;
        const h = personPositionHoursOf(r.name, g, HARVEST_PACK_POSITION);
        if (h > 0) labor += 1;
        hours += h;
      }
    }
    return buildEfficiency(output, hours, labor);
  }, [dayRecordsByGroup, groups, personPositionHoursOf]);

  /**
   * 当日平均每小时产值（2026-11-11 需求 2）
   *
   *   当日平均每小时产值 = 当日采收人员工资之和 ÷ 当日所有组别总人数的出勤小时之和
   *
   * 工资口径：各行「当日工资」（与表格「当日工资」列同源，勾选「不参与本人计件工资」者为 0）；
   * 出勤小时口径：个人当日出勤总小时 = 8 + 加班（考勤表；半天 4 + 加班；请假/调休/缺勤 = 0），
   *   不做岗位时间交集 —— 因为工资是全天口径，分母也要全天。
   */
  const dailyWagePerHour = useMemo(() => {
    let wage = 0;
    let hours = 0;
    let labor = 0;
    for (const rows of dayRecordsByGroup.values()) {
      for (const r of rows) {
        const h = personAttendHoursOf(r.name);
        if (h <= 0) continue;
        wage += displayWageOf(r);
        hours += h;
        labor += 1;
      }
    }
    return { ...buildEfficiency(wage, hours, labor), wage: Number(wage.toFixed(2)) };
  }, [dayRecordsByGroup, personAttendHoursOf, displayWageOf]);

  // ============ 当日跨组重复人员检测 ============
  const duplicateNames: Array<{ name: string; groups: string[] }> = useMemo(() => {
    const flat: Array<{ name?: string; groupId?: string }> = [];
    for (const rows of dayRecordsByGroup.values()) flat.push(...rows);
    return detectCrossGroupDuplicates(flat, groups);
  }, [dayRecordsByGroup, groups]);

  /**
   * 当日计件平均工资（2026-11-22 用户需求）
   *
   * 口径 = 班组长基数：（当日「鲜菇采收」人均工资 + 当日「下架机操作员」人均工资）÷ 2。
   *   - 两个池子各自按姓名去重求人均，再取简单平均（不是合成一个分母）；
   *   - 某个池子当天没人 → 只用另一个池；
   *   - 调休行 / 外包人员 / 勾选「① 不参与班组长每日平均值」的记录不进分子分母。
   * 下架机记录来自烘干包装模块，因此要用父级传入的 `allRecords`。
   */
  /**
   * 2026-12-05 用户开关：鲜菇采收小组长基数「包含 / 不包含下架平均值」。
   * 开关在「岗位/单价设置 → 班/组长设置 → 小组长」，这里跟随它展示当日基数，
   * 保证「当日计件平均工资」标识与实际班组长工资同口径。
   */
  const [includeDownAvg, setIncludeDownAvg] = useState<boolean>(
    () => roleIncludesDownMachineAvg(loadTeamLeaderSettings().groupLeader),
  );
  useEffect(() => {
    const reload = () => setIncludeDownAvg(roleIncludesDownMachineAvg(loadTeamLeaderSettings().groupLeader));
    window.addEventListener(TEAM_LEADER_CHANGED_EVENT, reload);
    return () => window.removeEventListener(TEAM_LEADER_CHANGED_EVENT, reload);
  }, []);

  /**
   * 鲜菇采收 A/B 分组制度开关（2026-12-17 新增，默认不启用）
   *
   * 开关位置：本页「组别配置」弹窗最上方。
   * 打开后：分拣班长A/B 的工资改为「本组（四阶段-A组 / B组）员工每日平均工资 × 系数之和」，
   * 总工资 = 该合计 + 班长绩效；关闭时全部走原口径（三阶段、主管、四阶段普通班组长均不受影响）。
   */
  const [abSplitEnabled, setAbSplitEnabled] = useState<boolean>(() => isHarvestAbSplitEnabled());
  useEffect(() => {
    const reload = () => setAbSplitEnabled(isHarvestAbSplitEnabled());
    window.addEventListener(HARVEST_AB_SPLIT_CHANGED_EVENT, reload);
    return () => window.removeEventListener(HARVEST_AB_SPLIT_CHANGED_EVENT, reload);
  }, []);
  const toggleAbSplit = useCallback((checked: boolean) => {
    setAbSplitEnabled(checked);
    saveHarvestAbSplitEnabled(checked);
    toast.success(checked
      ? '已启用「鲜菇采收 A/B 分组制度」：分拣班长A/B 按本组员工每日平均工资×系数之和计薪'
      : '已关闭「鲜菇采收 A/B 分组制度」：恢复原有班组长计薪口径');
  }, []);

  const dayPieceAvg = useMemo(() => {
    const pool = allRecords && allRecords.length > 0 ? allRecords : (records as AnyStagePieceworkRecord[]);
    /**
     * A/B 分组页（2026-12-17）：当日基数只取本组在册人员（+ 可选下架机池），
     * 与「分拣班长A/B = 本组员工每日平均工资 × 系数」完全同口径。
     */
    if (abGroup && abScopeNames) {
      return calcDayPieceAverage({
        records: pool,
        year, month, day,
        recordFilter: (r) => {
          if (r.stageKey === 'harvest') return abScopeNames.has((r.name || '').trim());
          return includeDownAvg
            && typeof r.position === 'string'
            && r.position.startsWith(DOWN_MACHINE_POSITION_PREFIX);
        },
        isExcludedFromAvg: (r) => isRecordExcludedFromLeaderAvg(r, prices, groups),
        poolOf: leaderPoolOf('harvest', includeDownAvg),
        leaderExclusion: buildHarvestAbLeaderExclusion({
          group: abGroup,
          employees: employees as never,
          teamLeader: loadTeamLeaderSettings(),
        }),
      });
    }
    /**
     * 2026-12-09：班/组长本人不进基数（固定整月、临时仅任职日），
     * 保证「当日计件平均工资」标识与实际的班/组长工资基数是同一个数。
     */
    const leaderExclusion = buildLeaderBaseExclusions({
      year, month, employees,
      teamLeader: loadTeamLeaderSettings(),
      temporaryLeader: loadTemporaryLeaderSettings(),
    }).get('harvest');
    return calcDayPieceAverage({
      records: pool,
      year, month, day,
      recordFilter: leaderRecordFilterOf('harvest', includeDownAvg),
      isExcludedFromAvg: (r) => isRecordExcludedFromLeaderAvg(r, prices, groups),
      poolOf: leaderPoolOf('harvest', includeDownAvg),
      leaderExclusion,
    });
  }, [allRecords, records, year, month, day, prices, groups, includeDownAvg, employees, abGroup, abScopeNames]);

  // ============ 姓名搜索：命中组别集合（命中任一成员 → 整组显示） ============
  const { searchKeywords, matchedGroupIds } = useMemo(() => {
    const keywords = nameSearch
      .split(/[,，、\s]+/)
      .map(s => s.trim())
      .filter(s => s.length > 0);
    if (keywords.length === 0) {
      return { searchKeywords: [] as string[], matchedGroupIds: null as Set<string> | null };
    }
    const matched = new Set<string>();
    for (const group of groups) {
      // 1) 已录入当日记录中的人员
      const rows = dayRecordsByGroup.get(group.id) || [];
      let hit = false;
      for (const r of rows) {
        const n = r.name?.trim();
        if (!n) continue;
        if (keywords.some(kw => n.includes(kw))) { hit = true; break; }
      }
      // 2) 配置的默认组员（组内还未生成本日记录时也能被搜到）
      if (!hit) {
        for (const m of group.members) {
          const n = m.trim();
          if (!n) continue;
          if (keywords.some(kw => n.includes(kw))) { hit = true; break; }
        }
      }
      if (hit) matched.add(group.id);
    }
    return { searchKeywords: keywords, matchedGroupIds: matched };
  }, [nameSearch, groups, dayRecordsByGroup]);

  // ============ 工具函数（v2 批次化） ============

  /** 创建指定组默认 N 条空行（组人数默认组.members 长度 || 3）—— 2026-10-04：严格口径 + 先预览再执行 */
  const ensureGroupRows = useCallback((groupId: string) => {
    const group = groups.find(g => g.id === groupId);
    if (!group) return;
    const existing = dayRecordsByGroup.get(groupId) || [];
    if (existing.length > 0) {
      toast.info(`${group.name} 当日已有记录，未重新生成（如需按考勤刷新请先清空本组成果）`);
      return;
    }
    const groupMembers = scopedMembersOf(group).filter(m => (m || '').trim());
    const groupSize = Math.max(3, Math.min(4, groupMembers.length || 3));
    // 严格口径逐人归类（A2 单一真源，Q1：无考勤记录也跳过）
    const existingNames = new Set(
      existing.map(r => (r.name || '').trim()).filter(Boolean) as string[],
    );
    const adds: Array<{ name: string; position: string; undetermined: boolean; blank?: boolean }> = [];
    const skips: Array<{ name: string; position: string; reason: StageDaySkipReason }> = [];
    for (const m of groupMembers) {
      const name = m.trim();
      if (!name) continue;
      const cls = classifyStageDayWorker({
        name, employees, attendanceRecords, year, month, day, takenNames: existingNames,
      });
      if (cls.kind === 'skip') {
        skips.push({ name, position: defaultPosition, reason: cls.reason });
        continue;
      }
      existingNames.add(name); // 同组防重
      adds.push({ name, position: defaultPosition, undetermined: cls.kind === 'undetermined' });
    }
    // 空名占位兜底（QA 必修 1 回归恢复）：全组未出勤 / 未配置组员时仍生成 groupSize 条空名占位行，
    // 纳入预览可勾选（2026-12-15 起默认不勾选、按需勾选，不计入跳过原因计数），用户勾选才生成——不再无预览直接写库
    if (adds.length === 0) {
      for (let i = 0; i < groupSize; i++) {
        adds.push({
          name: `${BLANK_ROW_NAME_PREFIX} ${i + 1}）`,
          position: defaultPosition,
          undetermined: false,
          blank: true,
        });
      }
    }
    // 跨组重复姓名 → 作为预览附加说明（不阻断）
    const otherGroupRows: Array<{ name?: string; groupId?: string }> = [];
    for (const [gid, rows] of dayRecordsByGroup.entries()) {
      if (gid === groupId) continue;
      otherGroupRows.push(...rows);
    }
    const usedNames = groupNameMapOfExisting(otherGroupRows, groups); // name -> groupName
    const { items, defaultChecked } = buildGeneratePreviewItems(
      adds.map(a => ({ name: a.name, position: a.position, undetermined: a.undetermined })),
      skips.map(s => ({ name: s.name, position: s.position, group: GEN_SKIP_GROUP_LABEL[s.reason] })),
    );
    for (const it of items) {
      if (it.name.startsWith(BLANK_ROW_NAME_PREFIX)) {
        it.group = '空行占位（人工填写）';
        it.note = '按需勾选：生成空白行，人工填写姓名与产量';
        continue;
      }
      const gName = usedNames.get(it.name);
      if (gName) it.note = `已在「${gName}」当日登记，请确认`;
    }
    // 2026-12-15：空行占位默认关闭（不勾选），录入人员按自己需求勾选新增空白行
    const defaultCheckedNoBlank = defaultChecked.filter(n => !n.startsWith(BLANK_ROW_NAME_PREFIX));
    pendingGenRef.current = {
      additions: adds.map((a, i) => ({
        id: genId(),
        stageKey: 'harvest',
        year, month, day,
        groupId,
        seq: i + 1,
        name: a.name,
        position: defaultPosition,
        unit: 'kg',
        hasLeave: false,
        isOnLeave: false,
        baseGroupYield: 0,
        personalYield: 0,
        overtimeTotalYield: 0,
        batchPrimaryTotalYield: 0,
        batchSecondaryTotalYield: 0,
        freshPackPieces: 0,
        freshPackAffectsWage: true,
        dailyWage: 0,
      })),
      skipText: buildStageDaySkipText(skips),
      groupCount: 1,
    };
    setPreviewMode('generate');
    setPreviewItems(items);
    setPreviewDefaultChecked(defaultCheckedNoBlank);
    setPreviewOpen(true);
  }, [groups, dayRecordsByGroup, year, month, day, defaultPosition, setRecords, employees, attendanceRecords, scopedMembersOf]);

  /**
   * 一键生成鲜菇采收计件当日记录 —— 2026-10-04：严格口径 + 先预览再执行
   *
   *  - 遍历所有采收组；当日已有记录的组跳过；
   *  - 配置了组员的组按严格口径逐人归类（Q1：无考勤记录也跳过；无法匹配档案 → 归入「无法判定（保留）」，仍可勾选生成）；
   *  - 空名占位兜底（QA 必修 1）：全组未出勤 / 未配置组员 → 仍生成 groupSize 条空行占位（预览可勾选），
   *    保证当天可人工录入（含顶岗人员）；占位行不计入跳过原因计数；
   *  - 点击 → 计算候选（不写库）→ 弹窗预览 → 确认后仅追加勾选行；
   *  - 无任何可生成候选（全部组当日已有记录）→ 沿用现有 toast 文案，不弹窗。
   */
  const generateAllGroupRows = useCallback(() => {
    if (groups.length === 0) {
      toast.warning('未配置采收组别，请先在「组别配置」中添加');
      return;
    }
    if (scopedGroups.length === 0) {
      toast.warning(`本页（${abScope?.pageName ?? '鲜菇采收'}）暂时没有可生成的小组：组员档案部门需为「${abScope?.department ?? ''}」`);
      return;
    }

    // 跨组重复姓名预警（基于已有当日记录；作为预览附加说明，不阻断）
    const allDayRows: Array<{ name?: string; groupId?: string }> = [];
    for (const rows of dayRecordsByGroup.values()) allDayRows.push(...rows);
    const usedNamesAcrossGroups = groupNameMapOfExisting(allDayRows, groups); // name -> groupName

    let skippedExisting = 0;
    let blankSeq = 0; // 占位行伪姓名全局计数（预览内唯一）
    const adds: Array<{ name: string; position: string; undetermined: boolean; groupId: string; groupSeq: number }> = [];
    const skips: Array<{ name: string; position: string; reason: StageDaySkipReason }> = [];

    for (const group of scopedGroups) {
      // 用 dayRecordsByGroup（派生快照）判断当日是否已有记录，避免在 updater 内累加
      const existing = dayRecordsByGroup.get(group.id) || [];
      if (existing.length > 0) {
        skippedExisting += 1;
        continue;
      }
      const groupMembers = scopedMembersOf(group).filter(m => (m || '').trim());
      const existingNames = new Set(
        existing.map(r => (r.name || '').trim()).filter(Boolean) as string[],
      );
      const groupSize = Math.max(3, Math.min(4, groupMembers.length || 3));
      let groupAddCount = 0;
      for (const m of groupMembers) {
        if (groupAddCount >= groupSize) break;
        const name = m.trim();
        if (!name) continue;
        const cls = classifyStageDayWorker({
          name, employees, attendanceRecords, year, month, day, takenNames: existingNames,
        });
        if (cls.kind === 'skip') {
          skips.push({ name, position: defaultPosition, reason: cls.reason });
          continue;
        }
        existingNames.add(name); // 同组防重
        groupAddCount += 1;
        adds.push({ name, position: defaultPosition, undetermined: cls.kind === 'undetermined', groupId: group.id, groupSeq: groupAddCount });
      }
      // 空名占位兜底（QA 必修 1 回归恢复）：该组无可生成人员（全组未出勤 / 未配置组员）
      // → 仍提供 groupSize 条空名占位行（纳入预览、2026-12-15 起默认不勾选、按需勾选），避免当天无法录入
      if (groupAddCount === 0) {
        for (let i = 0; i < groupSize; i++) {
          blankSeq += 1;
          adds.push({
            name: `${BLANK_ROW_NAME_PREFIX} ${blankSeq}）`,
            position: defaultPosition,
            undetermined: false,
            groupId: group.id,
            groupSeq: i + 1,
          });
        }
      }
    }

    if (adds.length === 0) {
      // 无任何可生成候选（仅当日已有记录的组）→ 沿用现有 toast 文案，不弹窗
      if (skippedExisting === scopedGroups.length) {
        toast.info('所有采收组当日记录均已存在，无需生成（如需按考勤刷新请先清空本组成果）');
      } else {
        toast.info(`没有可生成的人员${buildStageDaySkipText(skips)}`);
      }
      return;
    }

    const { items, defaultChecked } = buildGeneratePreviewItems(
      adds.map(a => ({ name: a.name, position: a.position, undetermined: a.undetermined })),
      skips.map(s => ({ name: s.name, position: s.position, group: GEN_SKIP_GROUP_LABEL[s.reason] })),
    );
    for (const it of items) {
      if (it.name.startsWith(BLANK_ROW_NAME_PREFIX)) {
        it.group = '空行占位（人工填写）';
        it.note = '按需勾选：生成空白行，人工填写姓名与产量';
        continue;
      }
      const gName = usedNamesAcrossGroups.get(it.name);
      if (gName) it.note = `已在「${gName}」当日登记，请确认`;
    }
    // 2026-12-15：空行占位默认关闭（不勾选），录入人员按自己需求勾选新增空白行
    const defaultCheckedNoBlank = defaultChecked.filter(n => !n.startsWith(BLANK_ROW_NAME_PREFIX));
    pendingGenRef.current = {
      additions: adds.map(a => ({
        id: genId(),
        stageKey: 'harvest',
        year, month, day,
        groupId: a.groupId,
        seq: a.groupSeq,
        name: a.name,
        position: defaultPosition,
        unit: 'kg',
        hasLeave: false,
        isOnLeave: false,
        baseGroupYield: 0,
        personalYield: 0,
        overtimeTotalYield: 0,
        batchPrimaryTotalYield: 0,
        batchSecondaryTotalYield: 0,
        freshPackPieces: 0,
        freshPackAffectsWage: true,
        dailyWage: 0,
      })),
      skipText: buildStageDaySkipText(skips),
      groupCount: new Set(adds.map(a => a.groupId)).size,
    };
    setPreviewMode('generate');
    setPreviewItems(items);
    setPreviewDefaultChecked(defaultCheckedNoBlank);
    setPreviewOpen(true);
  }, [groups, scopedGroups, scopedMembersOf, abScope, dayRecordsByGroup, year, month, day, defaultPosition, employees, attendanceRecords]);

  /** 应用 patch 到同组同日所有行（用于设置批次总产量时同步所有人） */
  const applyPatchToGroup = useCallback((
    groupId: string,
    mutator: (r: IHarvestRecord) => Partial<IHarvestRecord>,
  ) => {
    setRecords(prev => {
      const groupRows = prev.filter(r =>
        r.groupId === groupId && r.year === year && r.month === month && r.day === day,
      );
      if (groupRows.length === 0) return prev;
      const next = prev.map(r => {
        if (r.groupId !== groupId || r.year !== year || r.month !== month || r.day !== day) return r;
        return { ...r, ...mutator(r) };
      });
      const updatedGroup = next.filter(r =>
        r.groupId === groupId && r.year === year && r.month === month && r.day === day,
      );
      const wageMap = calcGroupWages(updatedGroup);
      return next.map(r => wageMap.has(r.id) ? { ...r, dailyWage: wageMap.get(r.id)!.total, positionDetail: wageMap.get(r.id)!.detail } : r);
    });
  }, [year, month, day, calcGroupWages, setRecords]);

  /** 设置某岗位的组级当日产量（组内冗余同步 + 立即重算工资） */
  const setPositionYield = useCallback((groupId: string, position: string, val: number) => {
    const isPack = position === HARVEST_PACK_POSITION;
    const v = isPack
      ? Math.max(0, Math.floor(Number(val) || 0))
      : to1d(Math.max(0, Number(val) || 0));
    applyPatchToGroup(groupId, (r) => ({
      ...(isPack ? { freshPackPieces: v } : {}),
      positionYields: { ...(r.positionYields || {}), [position]: v },
    }));
  }, [applyPatchToGroup]);

  /**
   * 设置某岗位「批次二（下班后）」的组级产量（2026-11-05）
   *
   * 与鲜菇采收的「总产能二」同构：只分给未在该岗位提前下班的人；
   * 批次一（positionYields）不受影响，提前下班者仍拿批次一。
   */
  const setPositionSecondaryYield = useCallback((groupId: string, position: string, val: number) => {
    const v = to1d(Math.max(0, Number(val) || 0));
    applyPatchToGroup(groupId, (r) => ({
      positionSecondaryYields: { ...(r.positionSecondaryYields || {}), [position]: v },
    }));
  }, [applyPatchToGroup]);

  /** 单元格级编辑（单条修改后按组重算） */
  const updateField = useCallback((id: string, patch: Partial<IHarvestRecord>) => {
    setRecords(prev => {
      const target = prev.find(r => r.id === id);
      if (!target) return prev;

      // === 重复人员检测：修改姓名时，同日跨组同名检查 ===
      if ('name' in patch && patch.name && patch.name !== target.name) {
        const newName = patch.name.trim();
        if (newName) {
          const dup = prev.find(r =>
            r.id !== target.id &&
            r.stageKey === 'harvest' &&
            r.year === target.year &&
            r.month === target.month &&
            r.day === target.day &&
            r.groupId !== target.groupId &&
            r.name?.trim() === newName,
          );
          if (dup) {
            const g = groups.find(x => x.id === dup.groupId);
            // 2026-11-21：dup 属于已删除的组（配置里已无该组）→ 不再提示，避免暴露组 id 与误报
            if (g) {
              toast.warning(`【重复】${newName} 已在【${g.name}】当日出现，同一人同一天不允许出现在两个组`);
            }
          }
        }
      }

      let next = prev.map(r => r.id === id ? { ...r, ...patch } : r);
      // 若修改批次总产量 → 同步组内所有人
      if ('batchPrimaryTotalYield' in patch || 'batchSecondaryTotalYield' in patch) {
        next = next.map(r => {
          if (r.groupId !== target.groupId || r.year !== target.year || r.month !== target.month || r.day !== target.day) return r;
          return { ...r, batchPrimaryTotalYield: target.batchPrimaryTotalYield, batchSecondaryTotalYield: target.batchSecondaryTotalYield };
        });
      }
      const groupRows = next.filter(r =>
        r.groupId === target.groupId && r.year === target.year && r.month === target.month && r.day === target.day,
      );
      const wageMap = calcGroupWages(groupRows);
      return next.map(r => wageMap.has(r.id) ? { ...r, dailyWage: wageMap.get(r.id)!.total, positionDetail: wageMap.get(r.id)!.detail } : r);
    });
  }, [calcGroupWages, setRecords, groups]);

  /** 切换「本组有无请假」 */
  const toggleGroupHasLeave = useCallback((groupId: string, hasLeave: boolean) => {
    setRecords(prev => {
      const sameScope = prev.filter(r =>
        r.groupId === groupId && r.stageKey === 'harvest' &&
        r.year === year && r.month === month && r.day === day,
      );
      const scopeIds = new Set(sameScope.map(r => r.id));
      const next = prev.map(r => {
        if (!scopeIds.has(r.id)) return r;
        if (hasLeave) {
          return {
            ...r,
            hasLeave: true,
            // 批次一总产量保留当前值
            batchPrimaryTotalYield: r.batchPrimaryTotalYield || r.baseGroupYield || 0,
          };
        }
        return {
          ...r,
          hasLeave: false,
          isOnLeave: false,
          batchSecondaryTotalYield: 0,
        };
      });
      const nextRows = next.filter(r => scopeIds.has(r.id));
      const wageMap = calcGroupWages(nextRows);
      return next.map(r => wageMap.has(r.id) ? { ...r, dailyWage: wageMap.get(r.id)!.total, positionDetail: wageMap.get(r.id)!.detail } : r);
    });
  }, [year, month, day, calcGroupWages, setRecords]);

  /** 删除组内行 */
  const deleteRow = useCallback((id: string) => {
    setRecords(prev => {
      const target = prev.find(r => r.id === id);
      if (!target) return prev;
      const next = prev.filter(r => r.id !== id);
      const restGroupRows = next.filter(r =>
        r.groupId === target.groupId && r.year === target.year && r.month === target.month && r.day === target.day,
      );
      const wageMap = calcGroupWages(restGroupRows);
      return next.map(r => wageMap.has(r.id) ? { ...r, dailyWage: wageMap.get(r.id)!.total, positionDetail: wageMap.get(r.id)!.detail } : r);
    });
  }, [calcGroupWages, setRecords]);

  /** 为组追加一个空行 */
  const appendRowToGroup = useCallback((groupId: string) => {
    setRecords(prev => {
      const groupRows = prev.filter(r =>
        r.groupId === groupId && r.year === year && r.month === month && r.day === day,
      );
      const seq = groupRows.length > 0 ? Math.max(...groupRows.map(r => r.seq)) + 1 : 1;
      const firstRow = groupRows[0];
      const newRow: IHarvestRecord = {
        id: genId(),
        stageKey: 'harvest',
        year, month, day,
        groupId,
        seq,
        name: '',
        position: defaultPosition,
        unit: 'kg',
        hasLeave: firstRow?.hasLeave || false,
        isOnLeave: false,
        baseGroupYield: firstRow?.batchPrimaryTotalYield || 0,
        personalYield: 0,
        overtimeTotalYield: firstRow?.batchSecondaryTotalYield || 0,
        batchPrimaryTotalYield: firstRow?.batchPrimaryTotalYield || 0,
        batchSecondaryTotalYield: firstRow?.batchSecondaryTotalYield || 0,
        freshPackPieces: firstRow?.freshPackPieces || 0,
        freshPackSecondaryPieces: firstRow?.freshPackSecondaryPieces || 0,
        freshPackAffectsWage: true,
        // 组级共享的岗位产量随行冗余（组内每行同一份），避免新增行成为首行时丢数
        positionYields: { ...(firstRow?.positionYields || {}) },
        positionSecondaryYields: { ...(firstRow?.positionSecondaryYields || {}) },
        dailyWage: 0,
      };
      const next = [...prev, newRow];
      const newGroupRows = next.filter(r =>
        r.groupId === groupId && r.year === year && r.month === month && r.day === day,
      );
      const wageMap = calcGroupWages(newGroupRows);
      return next.map(r => wageMap.has(r.id) ? { ...r, dailyWage: wageMap.get(r.id)!.total, positionDetail: wageMap.get(r.id)!.detail } : r);
    });
  }, [year, month, day, defaultPosition, calcGroupWages, setRecords]);

  /** 删除整组当日数据 */
  const clearGroupDay = useCallback((groupId: string) => {
    setRecords(prev => prev.filter(r => !(r.groupId === groupId && r.year === year && r.month === month && r.day === day)));
  }, [year, month, day, setRecords]);

  /** 设置批次总产量（组级）并重新计算工资 */
  const setBatchPrimaryTotal = useCallback((groupId: string, val: number) => {
    const v = to1d(Math.max(0, val));
    applyPatchToGroup(groupId, () => ({ batchPrimaryTotalYield: v, baseGroupYield: v }));
  }, [applyPatchToGroup]);

  const setBatchSecondaryTotal = useCallback((groupId: string, val: number) => {
    const v = to1d(Math.max(0, val));
    applyPatchToGroup(groupId, () => ({ batchSecondaryTotalYield: v, overtimeTotalYield: v }));
  }, [applyPatchToGroup]);

  /**
   * 设置「鲜菇包装（件）」组级共享产量（2026-10-19 新增）
   * 与批次产量同口径：只填整数件，组内每行冗余同步一份，改完自动重算工资。
   */
  const setFreshPackPieces = useCallback((groupId: string, val: number) => {
    const v = Math.max(0, Math.floor(Number(val) || 0));
    applyPatchToGroup(groupId, () => ({ freshPackPieces: v }));
  }, [applyPatchToGroup]);

  /**
   * 设置「鲜菇包装 · 批次二（下班后）件数」（2026-11-05 新增）
   * 与鲜菇采收/切根分选同口径：只分给未在包装环节提前下班的人。
   */
  const setFreshPackSecondaryPieces = useCallback((groupId: string, val: number) => {
    const v = Math.max(0, Math.floor(Number(val) || 0));
    applyPatchToGroup(groupId, () => ({ freshPackSecondaryPieces: v }));
  }, [applyPatchToGroup]);

  // ============ 导出（task5 P0-7：选定月每日明细一键导出） ============

  /**
   * 一键导出选定月每日明细（单工作表）：
   *  - 列固定 7 列：序号、组别、是否提前下班、姓名、人均产能、当日工资、所属日期
   *  - 每员工每日仅一行；无小组小计行、无批次二"自动识别"附加行（工资已在批次一汇总）
   *  - 按日期升序 → 组别次序 → seq 排列，序号全月连续
   *  - 人均产能沿用批次一口径：当日该组批次一总产量 ÷ 当日该组行数
   *  - 文件名：鲜菇采收每日明细_YYYYMM.xlsx；首行表头 + 冻结首行
   */
  const handleExportDetail = async () => {
    const monthRecords = records.filter(
      r => r.stageKey === 'harvest' && r.year === year && r.month === month,
    );
    if (monthRecords.length === 0) {
      toast.info(`${year}年${month}月暂无鲜菇采收记录`);
      return;
    }

    // 组别次序（groups 数组顺序；未配置组别的记录排到最后）
    const groupOrder = new Map<string, number>(groups.map((g, i) => [g.id, i] as const));

    // 排序：日期升序 → 组别次序 → seq
    const sorted = monthRecords.slice().sort((a, b) =>
      a.day - b.day ||
      (groupOrder.get(a.groupId) ?? Number.MAX_SAFE_INTEGER) - (groupOrder.get(b.groupId) ?? Number.MAX_SAFE_INTEGER) ||
      a.seq - b.seq,
    );

    // 当日每组行数（人均产能分母：当日该组全部行数）
    const groupDayCount = new Map<string, number>();
    for (const r of monthRecords) {
      const key = `${r.groupId}_${r.day}`;
      groupDayCount.set(key, (groupDayCount.get(key) || 0) + 1);
    }

    const pad = (n: number) => String(n).padStart(2, '0');
    const data: (string | number | null)[][] = [
      ['序号', '组别', '采收记录（提前下班）', '姓名', '人均产能(kg)', '鲜菇包装(件)', '鲜菇包装记录（提前下班）', '当日计件工资合计(元)', '所属日期'],
    ];

    let serial = 0;
    const recordedDays = new Set<number>();
    for (const r of sorted) {
      serial += 1;
      recordedDays.add(r.day);
      const n = groupDayCount.get(`${r.groupId}_${r.day}`) || 1;
      const primaryTotal = r.batchPrimaryTotalYield || 0;
      const perCapita = n > 0 ? primaryTotal / n : 0;
      data.push([
        serial,
        groups.find(g => g.id === r.groupId)?.name || '已删除的小组',
        r.isOnLeave ? '是' : '否',
        r.name || '',
        Number(perCapita.toFixed(1)),
        Math.max(0, Math.floor(r.freshPackPieces || 0)) + Math.max(0, Math.floor(r.freshPackSecondaryPieces || 0)),
        // 2026-11-05：口径改为「提前下班」（原「影响个人工资」取反），与界面一致
        r.freshPackAffectsWage === false ? '是' : '否',
        Number(displayWageOf(r).toFixed(2)),
        `${year}-${pad(month)}-${pad(r.day)}`,
      ]);
    }

    await downloadStyledExcel({
      fileName: `鲜菇采收每日明细_${year}${pad(month)}.xlsx`,
      sheetName: '鲜菇采收每日明细',
      data,
      columns: [
        { width: 8 },   // 序号
        { width: 14 },  // 组别
        { width: 14 },  // 是否提前下班
        { width: 12 },  // 姓名
        { width: 14 },  // 人均产能(kg)
        { width: 14 },  // 鲜菇包装(件)
        { width: 16 },  // 包装影响个人工资
        { width: 14 },  // 当日工资(元)
        { width: 14 },  // 所属日期
      ],
      freeze: { xSplit: 0, ySplit: 1 },
      titleRowIndices: [],
      headerRowIndices: [0],
    });

    // 汇总 toast：导出天数与行数 + 无记录日提示（P1-3）
    const daysInMonth = new Date(year, month, 0).getDate();
    const now = new Date();
    const isCurrentMonth = now.getFullYear() === year && now.getMonth() + 1 === month;
    const lastRelevantDay = isCurrentMonth ? now.getDate() : daysInMonth;
    const noRecordDays: number[] = [];
    for (let d = 1; d <= lastRelevantDay; d++) {
      if (!recordedDays.has(d)) noRecordDays.push(d);
    }
    toast.success(
      `已导出 ${year}年${month}月 每日明细：${recordedDays.size} 天共 ${serial} 行` +
      (noRecordDays.length > 0 ? `；无记录日期：${noRecordDays.map(d => `${d}日`).join('、')}` : ''),
    );
  };

  const handleExportMonthly = async () => {
    const monthData = records.filter(r => r.stageKey === 'harvest' && r.year === year && r.month === month);
    if (monthData.length === 0) {
      toast.info('当月暂无鲜菇采收记录');
      return;
    }

    // 岗位 -> 单价 映射（按 harvestPrices 配置，找不到用默认 pricePerKg）
    const positionPriceMap = new Map<string, number>();
    for (const p of harvestPrices) {
      if (p.unit === 'kg') positionPriceMap.set(p.name, p.price);
    }

    // 按组分组（保持 groups 顺序）
    const groupRowsMap = new Map<string, IHarvestRecord[]>();
    for (const g of groups) groupRowsMap.set(g.id, []);
    for (const r of monthData) {
      if (!groupRowsMap.has(r.groupId)) groupRowsMap.set(r.groupId, []);
      groupRowsMap.get(r.groupId)!.push(r);
    }

    // 交叉表表头：序号、姓名、岗位、单价、组别、1号..31号、合计工资
    const daysInMonth = 31;
    const headerRow: (string | number)[] = ['序号', '姓名', '岗位', '单价(元/kg)', '组别'];
    for (let d = 1; d <= daysInMonth; d++) headerRow.push(`${d}号`);
    headerRow.push('合计工资(元)');

    const data: (string | number | null)[][] = [];
    const totalRowIndices: number[] = [];
    data.push(['月度鲜菇采收计件汇总表']);
    // P1-9：导出年月统一 yyyy-mm（仅输出侧）
    data.push([`年月：${formatMonthYm(`${year}-${month}`)}`]);
    data.push([]);
    data.push(headerRow);

    let grandTotalWage = 0;
    let seq = 0;

    for (const group of groups) {
      const rows = groupRowsMap.get(group.id) || [];
      if (rows.length === 0) continue;

      // 预计算：该组每日的批次二总产能与未请假人数，用于分摊
      const dayMeta = new Map<number, { secondaryTotal: number; remainingCount: number; groupSize: number }>();
      for (const r of rows) {
        const m = dayMeta.get(r.day) || { secondaryTotal: 0, remainingCount: 0, groupSize: 0 };
        m.groupSize += 1;
        if (!r.isOnLeave) {
          m.secondaryTotal = r.batchSecondaryTotalYield || 0; // 组级共享，取任意一条即可
          m.remainingCount += 1;
        }
        dayMeta.set(r.day, m);
      }

      // 按人员聚合（同名合并）
      const byName = new Map<string, {
        name: string;
        position: string;
        price: number;
        groupName: string;
        dailyYield: Map<number, number>; // 日 -> 个人产能(kg)
        totalWage: number;
      }>();

      for (const r of rows) {
        if (!r.name) continue;
        if (!byName.has(r.name)) {
          const price = positionPriceMap.get(r.position) ?? pricePerKg;
          byName.set(r.name, {
            name: r.name,
            position: r.position,
            price,
            groupName: group.name,
            dailyYield: new Map(),
            totalWage: 0,
          });
        }
        const acc = byName.get(r.name)!;
        const meta = dayMeta.get(r.day)!;
        const primaryShare = meta.groupSize > 0 ? (r.batchPrimaryTotalYield || 0) / meta.groupSize : 0;
        let personal = primaryShare;
        if (!r.isOnLeave && meta.remainingCount > 0) {
          personal += (meta.secondaryTotal || 0) / meta.remainingCount;
        }
        // 同一天可能多条记录（理论上不会），取较大值
        const prev = acc.dailyYield.get(r.day) ?? 0;
        acc.dailyYield.set(r.day, prev + personal);
        acc.totalWage += displayWageOf(r);
      }

      // 输出每个人员一行
      for (const p of byName.values()) {
        seq += 1;
        const row: (string | number | null)[] = [seq, p.name, p.position, p.price, p.groupName];
        for (let d = 1; d <= daysInMonth; d++) {
          const v = p.dailyYield.get(d);
          row.push(v === undefined ? '' : Number(v.toFixed(2)));
        }
        row.push(Number(p.totalWage.toFixed(2)));
        data.push(row);
        grandTotalWage += p.totalWage;
      }

      // 组合计行
      const groupTotalRow: (string | number | null)[] = ['', '', '组合计', '', group.name];
      for (let d = 1; d <= daysInMonth; d++) {
        let daySum = 0;
        for (const p of byName.values()) {
          const v = p.dailyYield.get(d);
          if (v !== undefined) daySum += v;
        }
        groupTotalRow.push(daySum > 0 ? Number(daySum.toFixed(2)) : '');
      }
      const groupWage = Array.from(byName.values()).reduce((s, p) => s + p.totalWage, 0);
      groupTotalRow.push(Number(groupWage.toFixed(2)));
      totalRowIndices.push(data.length);
      data.push(groupTotalRow);
      data.push([]); // 空行分隔
    }

    // 总合计行
    const grandRow: (string | number | null)[] = ['', '', '总合计', '', ''];
    for (let d = 1; d <= daysInMonth; d++) grandRow.push('');
    grandRow.push(Number(grandTotalWage.toFixed(2)));
    totalRowIndices.push(data.length);
    data.push(grandRow);

    const cols = [
      { width: 6 },   // 序号
      { width: 12 },  // 姓名
      { width: 14 },  // 岗位
      { width: 10 },  // 单价
      { width: 12 },  // 组别
    ];
    for (let d = 1; d <= daysInMonth; d++) cols.push({ width: 9 });
    cols.push({ width: 12 }); // 合计工资

    await downloadStyledExcel({
      fileName: `月度鲜菇采收汇总表_${year}${String(month).padStart(2, '0')}.xlsx`,
      sheetName: '月度汇总',
      data,
      columns: cols,
      freeze: { xSplit: 5, ySplit: 4 },
      titleRowIndices: [0],
      headerRowIndices: [3],
      totalRowIndices,
    });
    toast.success('鲜菇采收月度汇总已导出');
  };

  // ============ 组别配置对话框 ============
  /** 从某个组取某日期的岗位时间（日期缓存 → 组级通用 → 默认） */
  const timesOfDate = (g: IHarvestGroup | undefined, date: string): Record<string, IPositionWorkTime> => {
    const out: Record<string, IPositionWorkTime> = {};
    for (const p of harvestPrices) {
      out[p.name] = {
        ...(g?.positionTimesByDate?.[date]?.[p.name] || g?.positionTimes?.[p.name] || POSITION_WORK_DEFAULT),
      };
    }
    return out;
  };

  const openGroupDialog = () => {
    setEditGroups(JSON.parse(JSON.stringify(groups)));
    // 批量岗位默认值 = 所有组已启用岗位的并集，便于「一键应用到全部组」
    const union = new Set<string>();
    for (const g of groups) {
      for (const p of enabledPositionsOf(g)) union.add(p);
    }
    setBatchPositions(Array.from(union));
    // 2026-11-07：岗位时间默认作用于「当前页面选中的日期」，并回填该日期已缓存的时间
    setBatchTimeDate(dayDateStr);
    const src = groups.find(g => g.positionTimesByDate?.[dayDateStr]) || groups[0];
    setBatchTimes(timesOfDate(src, dayDateStr));
    setGroupDialogOpen(true);
  };

  /** 切换「岗位时间」作用的日期（2026-11-07）：重新载入该日期已缓存的时间 */
  const changeBatchTimeDate = (date: string) => {
    if (!date) return;
    setBatchTimeDate(date);
    const src = editGroups.find(g => g.positionTimesByDate?.[date]) || editGroups[0] || groups[0];
    const next = timesOfDate(src, date);
    setBatchTimes(next);
    const cached = !!src?.positionTimesByDate?.[date];
    toast.info(
      cached
        ? `已载入 ${date} 已保存的岗位时间，可直接修改后点「应用到全部组」`
        : `${date} 尚未单独设置过岗位时间，当前显示组级通用时间（修改并应用后仅对该日期生效）`,
    );
  };

  /** 组别自定义排序（2026-11-05）：上移 / 下移（数组顺序即界面与导出顺序） */
  const moveGroup = (gid: string, dir: -1 | 1) => {
    setEditGroups(prev => {
      const i = prev.findIndex(g => g.id === gid);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = prev.slice();
      const [item] = next.splice(i, 1);
      next.splice(j, 0, item);
      return next;
    });
  };

  /**
   * 一键分别添加所有组中的岗位设置（2026-11-05）
   *
   * 2026-11-07：写入选定日期（batchTimeDate）专属的岗位时间层，
   * 不再覆盖组级通用时间 —— 保证「设某天只影响某天」，其它日期沿用原配置。
   */
  const applyBatchPositionsToAll = () => {
    if (editGroups.length === 0) { toast.info('请先添加组别'); return; }
    const date = batchTimeDate || dayDateStr;
    const times: Record<string, IPositionWorkTime> = {};
    for (const n of batchPositions) {
      times[n] = { ...(batchTimes[n] || POSITION_WORK_DEFAULT) };
    }
    setEditGroups(prev => prev.map(g => {
      const byDate = { ...(g.positionTimesByDate || {}) };
      byDate[date] = { ...(byDate[date] || {}), ...times };
      return { ...g, enabledPositions: [...batchPositions], positionTimesByDate: byDate };
    }));
    toast.success(`已把 ${batchPositions.length} 个岗位设置与 ${date} 的上下班时间应用到全部 ${editGroups.length} 个组`);
  };

  const saveGroups = () => {
    // 校验
    for (const g of editGroups) {
      if (!g.name.trim()) { toast.error('存在未填写组名的组别'); return; }
    }
    setGroups(editGroups);
    // 只有用户主动保存才落盘（挂载时不再回写默认值，防止覆盖真实配置）
    saveHarvestGroups(editGroups);
    // 岗位显示设置可能变更 → 按新口径重算当日已生成记录的工资
    setRecords(prev => {
      const scope = prev.filter(r => r.year === year && r.month === month && r.day === day);
      if (scope.length === 0) return prev;
      const byGroup = new Map<string, IHarvestRecord[]>();
      for (const r of scope) {
        const key = r.groupId;
        if (!byGroup.has(key)) byGroup.set(key, []);
        byGroup.get(key)!.push(r);
      }
      const detailMap = new Map<string, { total: number; detail: Record<string, IHarvestPositionDetail> }>();
      for (const [gid, rows] of byGroup) {
        const grp = editGroups.find(g => g.id === gid);
        const m = calcHarvestGroupWageDetail(rows, pricePerKg, {
          prices: harvestPrices,
          enabledPositions: grp?.enabledPositions,
          group: grp,
          packPrice,
        });
        for (const [rid, v] of m) detailMap.set(rid, v);
      }
      return prev.map(r => detailMap.has(r.id)
        ? { ...r, dailyWage: detailMap.get(r.id)!.total, positionDetail: detailMap.get(r.id)!.detail }
        : r);
    });
    setGroupDialogOpen(false);
    toast.success('鲜菇采收组别已保存（各日期的岗位时间分别缓存，互不影响）');
  };

  const addGroup = () => {
    const n = editGroups.length + 1;
    setEditGroups(prev => [...prev, { id: `hg-${Date.now()}`, name: `采收${['一','二','三','四','五','六','七','八'][n-1]||n}组`, members: [] }]);
  };

  const removeGroup = (gid: string) => {
    setEditGroups(prev => prev.filter(g => g.id !== gid));
  };

  // 打开添加成员选择对话框
  const openAddMember = (gid: string) => {
    setActiveGroupId(gid);
    setNewMemberPick('');
    setAddMemberDialogOpen(true);
  };

  const addMemberToGroup = (name: string) => {
    if (!name.trim()) return;
    setEditGroups(prev => prev.map(g => {
      if (g.id !== activeGroupId) return g;
      if (g.members.includes(name)) { toast.warning('该组员已存在'); return g; }
      if (g.members.length >= 4) { toast.warning('每组最多 4 人'); return g; }
      return { ...g, members: [...g.members, name] };
    }));
    setNewMemberPick('');
  };

  const removeMemberFromGroup = (gid: string, mName: string) => {
    setEditGroups(prev => prev.map(g => g.id === gid ? { ...g, members: g.members.filter(m => m !== mName) } : g));
  };

  // ============ 渲染 ============
  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* A/B 分组分页说明条（2026-12-17，仅开启 A/B 分组制度时出现；关闭态不渲染任何东西） */}
      {abScope && (
        <div className="shrink-0 px-3 py-1.5 border-b border-border bg-primary/5 text-2xs text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="font-semibold text-primary">{abScope.pageName}</span>
          <span>在册部门：{abScope.department}</span>
          <span>本页在册 {abScopeNames?.size ?? 0} 人</span>
          <span>管理岗位：{abScope.leaderPosition}{abLeaderNames.length > 0 ? `（${abLeaderNames.join('、')}）` : '（未识别，请检查人员档案岗位）'}</span>
          {abCrossGroupNames.length > 0 && (
            <span className="text-warning">
              跨组提示：{abCrossGroupNames.join('、')} 含非本组组员，本页只呈现/生成本组人员（组员配置未改动）
            </span>
          )}
          {abUnassignedCount > 0 && (
            <span className="text-destructive">
              本月另有 {abUnassignedCount} 条采收记录的人员档案部门不属于 A/B 组，未在本页呈现（记录未改动）
            </span>
          )}
        </div>
      )}
      {/* 顶部工具栏 */}
      <div className="shrink-0 flex flex-wrap items-center gap-2 px-3 py-2 border-b border-border bg-card">
        <DatePicker
          year={year}
          month={month}
          day={day}
          onDateChange={({ year: y, month: m, day: d }) => { setYear(y); setMonth(m); setDay(d); }}
        />

        {/* 检测计件 / 调取记录（2026-11-11 需求）：选定日期的考勤 ↔ 采收计件产量一致性检测 */}
        <Button
          variant="outline"
          size="sm"
          className="h-8 text-xs border-destructive/25 text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={handleCheckPiecework}
          title="检测选定日：①已出勤但无产量（智能考勤中岗位为切根分选工的当日出勤人员，在采收计件中未取到切根产量）②未出勤但有产量（调休/请假/缺勤/无考勤记录却参与了计件产量）"
        >
          <ClipboardCheck className="size-3.5 mr-1" /> 检测计件
        </Button>

        <Button variant="outline" size="sm" className="h-8 text-xs" onClick={openGroupDialog}>
          <Settings2 className="size-3.5 mr-1" /> 组别配置
        </Button>

        {/* 2026-12-09 用户需求：小组单小时效率排名（当日，从高到低） */}
        <Button
          variant="outline"
          size="sm"
          className="h-8 text-xs border-warning/25 text-warning hover:bg-warning/10 hover:text-warning"
          onClick={() => setRankOpen(true)}
          title="按当日各组「效率系数（元/小时·人）」从高到低排名：组产量、效率系数、小组人数、本月排名（口径与组别卡片徽章一致）"
        >
          <Trophy className="size-3.5 mr-1" /> 组效率排名
        </Button>

        {/* 一键生成鲜菇采收计件当日记录：产量由人工核对填写 */}
        <Button
          variant="default"
          size="sm"
          className="h-8 text-xs bg-primary hover:bg-primary/90"
          onClick={generateAllGroupRows}
          title="按已配置组别一次性生成当日空行记录（先弹窗预览名单，确认后执行；无考勤记录者也跳过）"
        >
          <Zap className="size-3.5 mr-1" /> 一键生成当日记录
        </Button>

        {/* B5 手动兜底：按当日考勤清理已生成记录（弹窗逐人勾选，绝不静默删除） */}
        <Button
          variant="outline"
          size="sm"
          className="h-8 text-xs"
          onClick={handleManualCleanup}
          title="按当日考勤扫描已生成记录，弹窗逐人勾选清理不应存在的行（组内仅剩 1 人时禁止清理）"
        >
          <Eraser className="size-3.5 mr-1" /> 按考勤清理当日记录
        </Button>

        {/* 姓名搜索框 */}
        <div className="relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground pointer-events-none" />
          <input
            type="text"
            value={nameSearch}
            onChange={(e) => setNameSearch(e.target.value)}
            placeholder="搜索人员（显示命中人员所在整组；多人用空格/逗号分隔）"
            className="h-8 w-80 pl-7 pr-7 rounded-md border border-border bg-background text-xs placeholder:text-muted-foreground/70 focus:outline-none focus:ring-1 focus:ring-primary"
          />
          {nameSearch && (
            <button
              onClick={() => setNameSearch('')}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              title="清除搜索"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
        {/* 2026-12-09 用户需求：当日指标卡片统一收进一个容器，点击标题展开 / 收起 */}
        <button
          type="button"
          onClick={() => setStatsOpen(v => !v)}
          className={cn(
            'inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border text-xs font-medium transition-colors',
            statsOpen
              ? 'border-primary/40 bg-primary/10 text-primary'
              : 'border-border bg-background text-muted-foreground hover:text-foreground hover:bg-muted/50',
          )}
          title={statsOpen ? '收起当日指标' : '展开当日指标（每小时产值、产量、人工、计件均价）'}
        >
          {statsOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          当日指标
          <span className="font-normal tabular-nums text-success">
            {dailyWagePerHour.perHour.toFixed(2)} 元/小时·人
          </span>
        </button>

        <div
          className={cn(
            'w-full flex flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-muted/20 p-2',
            !statsOpen && 'hidden',
          )}
        >
        <div
          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-success/10 border border-success/25 text-success text-xs font-medium"
          title={`当日平均每小时产值 = 当日采收人员工资之和 ${dailyWagePerHour.wage.toFixed(2)} 元 ÷ 当日所有组别出勤人员出勤小时之和 ${dailyWagePerHour.hours} 小时 = ${dailyWagePerHour.perHour.toFixed(2)} 元/小时·人（出勤 ${dailyWagePerHour.laborCount} 人）\n工资口径：各行「当日工资」（勾选不参与本人计件工资者为 0）\n出勤小时 = 8 + 加班（考勤表；半天 4 + 加班；请假/调休/缺勤 = 0）`}
        >
          <Coins className="size-3.5" />
          当日平均每小时产值：
          <span className="font-semibold tabular-nums">{dailyWagePerHour.perHour.toFixed(2)}</span>
          <span className="text-success">元/小时·人</span>
        </div>

        {matchedGroupIds !== null && (
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-primary/10 border border-primary/30 text-primary text-xs font-medium">
            <Users className="size-3.5" />
            命中 {matchedGroupIds.size} 组
          </div>
        )}

        <div
          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-success/10 border border-success/25 text-success text-xs font-medium"
          title={`当日人均采收效率（全员合计口径）= 当日采收总产量 ${dailyHarvestEfficiency.output} kg ÷ 采收人员出勤总小时 ${dailyHarvestEfficiency.hours} 小时 = ${dailyHarvestEfficiency.perHour} kg/人·小时（${dailyHarvestEfficiency.laborCount} 人）\n含义：平均「1 人干 1 小时」的采菇量，不是每小时总产量\n出勤总小时 = Σ 每人当日出勤总小时 = 8 + 加班小时（考勤表），并与「鲜菇采收」开始/结束时间取交集`}
        >
          <Wheat className="size-3.5" />
          当日合计采菇：
          <span className="font-semibold tabular-nums">{dailyTotalYield}</span>
          <span className="text-success">kg</span>
          <span className="text-success/90 border-l border-success/25 pl-1.5">
            人均采收 <span className="font-semibold tabular-nums">{dailyHarvestEfficiency.perHour.toFixed(2)}</span> kg/人·小时
          </span>
        </div>

        {/* 2026-10-20 需求：当日鲜菇包装重量 / 包装计件人工 / 合计采收人工
            —— 原先只有组头部的组级数字，翻到工具栏看不到当日整体口径 */}
        <div
          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-info/10 border border-info/25 text-info text-xs font-medium"
          title={
            dailyHarvestSummary.hasSpec
              ? `各组鲜菇包装 ${dailyHarvestSummary.pieces} 件 × 规格 ${dailyHarvestSummary.specKg} kg/件`
              : '尚未配置「鲜菇包装」的规格（kg/件），请到「岗位/单价/规格设置」里填写'
          }
        >
          <Package className="size-3.5" />
          当日鲜菇包装：
          <span className="font-semibold tabular-nums">
            {dailyHarvestSummary.packWeightKg > 0 ? `${dailyHarvestSummary.packWeightKg.toFixed(2)} kg` : '—'}
          </span>
          <span className="text-info/90 border-l border-info/25 pl-1.5">
            <span className="font-semibold tabular-nums">{dailyPackEfficiency.output}</span> 件；
            人均包装 <span className="font-semibold tabular-nums">{dailyPackEfficiency.perHour.toFixed(2)}</span> 件/人·小时
          </span>
        </div>

        <div
          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-success/10 border border-success/25 text-success text-xs font-medium"
          title="当日参与鲜菇包装计件的人员数（按姓名去重，不含请假人员）"
        >
          <Users className="size-3.5" />
          当日鲜菇包装计件人工：
          <span className="font-semibold tabular-nums">{dailyHarvestSummary.packLaborCount}</span>
          <span className="text-success">人</span>
        </div>

        {/* 每新增一个计件岗位 → 自动出现一条「当日+岗位名称」合计（2026-11-05） */}
        {dailyExtraPositionTotals.map(p => (
          <div
            key={p.name}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-muted border border-border text-foreground/85 text-xs font-medium"
            title={`当日各组「${p.name}」产量合计 ${p.total} ${p.unit} ÷ 参与人员出勤总小时 ${p.hours} 小时 = ${p.perHour} ${p.unit}/人·小时（${p.laborCount} 人）\n含义：平均「1 人干 1 小时」的${p.name}产量，不是每小时总产量\n出勤总小时 = Σ 每人当日出勤总小时（8 + 加班，考勤表），并与该岗位开始/结束时间取交集`}
          >
            <Package className="size-3.5" />
            当日{p.name}：
            <span className="font-semibold tabular-nums">{p.total}</span>
            <span className="text-muted-foreground">{p.unit}</span>
            <span className="text-muted-foreground border-l border-border pl-1.5">
              人均 <span className="font-semibold tabular-nums">{p.perHour.toFixed(2)}</span> {p.unit}/人·小时
            </span>
          </div>
        ))}

        <div
          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-warning/10 border border-warning/25 text-warning text-xs font-medium"
          title="当日实际参与鲜菇采收的人员数（按姓名去重，不含请假人员）"
        >
          <Wheat className="size-3.5" />
          当日合计采收人工：
          <span className="font-semibold tabular-nums">{dailyHarvestSummary.harvestLaborCount}</span>
          <span className="text-warning">人</span>
        </div>

        {dayPieceAvg.count > 0 && (
          <div
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-info/10 border border-info/25 text-info text-xs font-medium"
            title={[
              '班/组长当日工资 = 本值 × 系数（系数与名单：岗位/单价设置 → 班/组长设置）',
              includeDownAvg
                ? '基数 =（当日「鲜菇采收」人均工资 + 当日「下架机操作员」人均工资）÷ 2（两个池子各自按姓名去重求人均，再取平均）'
                : '基数 = 当日「鲜菇采收」人均工资（**不包含下架平均值**：班/组长设置里小组长开关已关闭）',
              ...dayPieceAvg.pools.map(p => `${p.key === 'harvest' ? '采收' : '下架机'}：工资合计 ${p.wage.toFixed(2)} 元 ÷ ${p.count} 人 = ${p.perCapita.toFixed(2)} 元/人`),
              '口径：排除调休行、外包人员；勾选「① 不参与班组长每日平均值」的岗位/组别分子分母都不计；某个池子当天无人时只用另一个池',
            ].join('\n')}
          >
            <Coins className="size-3.5" />
            当日计件平均工资
            <span className="font-semibold tabular-nums">{dayPieceAvg.perCapita.toFixed(2)}</span> 元/人
            <span className="text-2xs font-normal text-info/80 border-l border-info/25 pl-1.5">
              {dayPieceAvg.pools
                .map(p => `${p.key === 'harvest' ? '采收' : '下架机'} ${p.perCapita.toFixed(2)}（${p.count} 人）`)
                .join(' · ')}
            </span>
          </div>
        )}
        </div>

        {duplicateNames.length > 0 && (
          <div className="inline-flex items-start gap-1.5 px-3 py-1 rounded-md bg-warning/10 border border-warning/25 text-warning text-xs" title="重复人员明细">
            <AlertTriangle className="size-3.5 mt-0.5 shrink-0 text-warning" />
            <div className="flex flex-wrap items-center gap-1">
              <span className="font-semibold">跨组重复人员（{duplicateNames.length}）：</span>
              {duplicateNames.map(d => (
                <span key={d.name} className="inline-flex items-center gap-1 bg-warning/15 rounded px-1.5 py-0.5">
                  <span className="font-medium">{d.name}</span>
                  <span className="text-warning text-2xs">[{d.groups.join('、')}]</span>
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="flex-1" />

        <Button
          variant="outline"
          size="sm"
          className="h-8 text-xs"
          onClick={handleExportDetail}
          title={`一键导出 ${year}年${month}月 每日明细（单工作表、无小组小计行）`}
        >
          <Download className="size-3.5 mr-1" /> 导出明细
        </Button>
        <Button variant="outline" size="sm" className="h-8 text-xs" onClick={handleExportMonthly}>
          <Download className="size-3.5 mr-1" /> 导出汇总
        </Button>
      </div>

        {/* 组别卡片列表 */}
      <div className="flex-1 overflow-auto px-3 py-3 space-y-4">
        {scopedGroups
          .filter(group => matchedGroupIds === null || matchedGroupIds.has(group.id))
          .map(group => {
          const groupRows = dayRecordsByGroup.get(group.id) || [];
          const hasLeave = groupRows[0]?.hasLeave || false;
          /**
           * 组员显示名单（2026-12-17）：
           * 关闭态原样用 `group.members`（含空名占位，与改动前逐字一致）；
           * A/B 页只显示本页在册人员。
           */
          const headerMembers = abScopeNames
            ? scopedMembersOf(group).filter(m => (m || '').trim())
            : group.members;
          // A1b：显示分母改为「实际行数优先」，与工资分摊 recalcHarvestWages（N=rows.length）口径一致
          const groupSize = groupRows.length > 0
            ? groupRows.length
            : ((abScopeNames ? headerMembers.length : group.members.length) || 3);
          const firstRow = groupRows[0];

          // 批次参数
          const primaryTotal = firstRow?.batchPrimaryTotalYield || 0;
          const secondaryTotal = firstRow?.batchSecondaryTotalYield || 0;
          const remainingCount = groupRows.filter(r => !r.isOnLeave).length;
          /**
           * 任一岗位存在「提前下班」标记 → 即使本组无人请假，也要展开批次二（下班后）产量行，
           * 否则切根分选等岗位「提前下班之后其他人做的产量」无处录入（2026-11-05）。
           */
          const hasPositionLeave = groupRows.some(r =>
            Object.values(r.positionLeaveFlags || {}).some(Boolean),
          );
          /** 有人在「鲜菇包装」环节提前下班 → 也要展开批次二，否则下班后的件数没处录 */
          const hasPackLeave = groupRows.some(r => r.freshPackAffectsWage === false);
          const showBatch2 = (hasLeave || hasPositionLeave || hasPackLeave) && remainingCount > 0;
          const primaryPerCapita = groupSize > 0 ? primaryTotal / groupSize : 0;
          const secondaryPerCapita = remainingCount > 0 ? secondaryTotal / remainingCount : 0;

          // 鲜菇包装（件）：批次化（2026-11-05）——批一（下班前）全员均分，批二（下班后）仅未提前下班的人
          const packPieces = Math.max(0, Math.floor(firstRow?.freshPackPieces || 0));
          const packPieces2 = Math.max(0, Math.floor(firstRow?.freshPackSecondaryPieces || 0));
          // 2026-12-30：批二人数 = 未请假（未提前下班）且未在包装环节提前下班的人（与 calcHarvestGroupWageDetail 同口径）
          const packAffectCount = groupRows.filter(r => !r.isOnLeave && r.freshPackAffectsWage !== false).length;
          /** 批一人均 = 批一件数 ÷ 组内总人数（提前下班的人照拿） */
          const packPerCapita = groupSize > 0 ? packPieces / groupSize : 0;
          /** 批二人均 = 批二件数 ÷ 未提前下班人数 */
          const packPerCapita2 = packAffectCount > 0 ? packPieces2 / packAffectCount : 0;
          // 2026-10-19 需求 4：当日鲜菇包装重量 / 包装计件人工 / 合计采收人工
          const packSpecKg = positionMetaOf(HARVEST_PACK_POSITION)?.specKgPerPiece || 0;
          const packWeightKg = packSpecKg > 0 ? (packPieces + packPieces2) * packSpecKg : 0;
          const harvestLaborCount = groupRows.filter(r => !r.isOnLeave).length;
          /**
           * 当组每小时人均产值（2026-11-11 需求 1）
           *
           *   组每小时人均产值 = 当组当日出勤人员工资之和 ÷ 出勤人员出勤小时之和
           *
           * 工资 = 各行「当日工资」（不参与本人计件工资者为 0）；
           * 出勤小时 = 8 + 加班（考勤表；半天 4 + 加班；请假/调休 = 0，因此不计入分子分母）。
           */
          const groupWagePerHour = (() => {
            let wage = 0;
            let hours = 0;
            let labor = 0;
            for (const r of groupRows) {
              const h = personAttendHoursOf(r.name);
              if (h <= 0) continue;
              wage += displayWageOf(r);
              hours += h;
              labor += 1;
            }
            return { ...buildEfficiency(wage, hours, labor), wage: Number(wage.toFixed(2)) };
          })();

          // ===== 岗位显示设置（2026-10-19）：鲜菇采收走批次列，鲜菇包装走原有列，其余岗位动态加列 =====
          const enabledPositions = enabledPositionsOf(group);
          const showPackCol = enabledPositions.includes(HARVEST_PACK_POSITION);
          const extraPositions = enabledPositions.filter(
            (p) => p !== HARVEST_MAIN_POSITION && p !== HARVEST_PACK_POSITION,
          );
          /** 批次列(序/组/姓名/人均/采收/采收记录) 之后的动态岗位列数：每岗位 = 产量列 + 记录列 */
          const dynamicColSpan = extraPositions.length * 2 + (showPackCol ? 2 : 0);

          /**
           * 单组各岗位效率（2026-11-06 用户口径）
           *
           *   当组某岗位效率 = 该岗位产量 ÷ 参与该岗位人员的**当日实际出勤总小时**
           *   个人出勤总小时 = 8 + 加班小时（考勤表；半天 4+加班；调休/请假/缺勤 = 0）
           *   再与组别配置里该岗位的开始/结束时间取交集（结束时间留空 = 按考勤自动推算）
           *
           * 采收、鲜菇包装、切根分选及任何自定义新增岗位各自独立计算，互不混用分母。
           */
          const buildGroupPositionEfficiency = (
            position: string,
            output: number,
            skip?: (r: IHarvestRecord) => boolean,
          ) => {
            let hours = 0;
            let labor = 0;
            for (const r of groupRows) {
              if (skip && skip(r)) continue;
              const h = personPositionHoursOf(r.name, group, position);
              if (h > 0) labor += 1;
              hours += h;
            }
            return buildEfficiency(output, hours, labor);
          };
          const groupEfficiency = buildGroupPositionEfficiency(
            HARVEST_MAIN_POSITION,
            Math.max(0, primaryTotal) + Math.max(0, secondaryTotal),
            (r) => r.isOnLeave,
          );
          const groupPackEfficiency = showPackCol
            ? buildGroupPositionEfficiency(
                HARVEST_PACK_POSITION,
                packPieces + packPieces2,
                (r) => r.isOnLeave || r.freshPackAffectsWage === false,
              )
            : null;
          const groupExtraEfficiencies = extraPositions.map((pos) => {
            const meta = positionMetaOf(pos);
            const out = Math.max(0, firstRow?.positionYields?.[pos] || 0)
              + Math.max(0, firstRow?.positionSecondaryYields?.[pos] || 0);
            return {
              name: pos,
              unit: meta?.unit || 'kg',
              ...buildGroupPositionEfficiency(
                pos,
                out,
                (r) => r.isOnLeave || r.positionLeaveFlags?.[pos] === true,
              ),
            };
          });

          return (
            <div key={group.id} className="rounded-xl border border-border bg-card shadow-sm overflow-hidden">
              {/* 组别头部 */}
              <div className={cn(
                "flex flex-wrap items-center gap-3 px-4 py-2 border-b border-border",
                hasLeave ? 'bg-warning/10' : 'bg-muted/60',
              )}>
                <div className="flex items-center gap-2">
                  <Users className="size-4 text-muted-foreground" />
                  <h3 className="text-sm font-semibold">{group.name}</h3>
                  {group.isException && (
                    <span
                      className="text-2xs px-1 rounded bg-warning/15 text-warning align-middle"
                      title="异常记录组（鲜菇零售/赠送等），产量不参与烘干包装默认产量联动"
                    >
                      异常组
                    </span>
                  )}
                  {/* 2026-10-24：不参与工资核算标记（数据照常展示，仅工资按 0 计） */}
                  {(group.excludePieceWage || group.excludeLeaderAvg) && (
                    <span
                      className="text-2xs px-1 rounded bg-muted text-foreground/85 align-middle"
                      title={[
                        group.excludeLeaderAvg ? '① 不参与班组长每日平均值工资计算' : '',
                        group.excludePieceWage ? '② 不参与本人计件工资计算' : '',
                      ].filter(Boolean).join('；') + '（产量与记录照常展示）'}
                    >
                      {group.excludePieceWage && group.excludeLeaderAvg
                        ? '不参与工资核算'
                        : group.excludePieceWage
                          ? '不参与计件工资'
                          : '不参与平均值'}
                    </span>
                  )}
                  <span className="text-2xs text-muted-foreground">
                    {/* 2026-12-01 修复：组员名单是「当前配置的默认组员」，调阅历史日期时与当天实际
                        录入的人往往不一致（班组 11-29 整体换过组），照原样显示会被误认为「数据串组」。
                        因此有当日记录时优先显示当天实际的人。 */}
                    {groupRows.length > 0
                      ? `本日 ${groupRows.length} 人：${groupRows.map(r => r.name || '未填写').join('、')}`
                      : headerMembers.length > 0
                        ? `默认 ${headerMembers.length} 人：${headerMembers.join('、')}`
                        : `默认 ${groupSize} 人`}
                  </span>
                  {/* 鲜菇包装（件）：批次化提示（2026-11-05 与鲜菇采收同口径） */}
                  {(packPieces > 0 || packPieces2 > 0) && (
                    <span
                      className={cn(
                        'text-2xs px-1.5 py-0.5 rounded',
                        packPrice > 0 ? 'bg-success/10 text-success' : 'bg-warning/10 text-warning',
                      )}
                      title={
                        packPrice > 0
                          ? `批一（下班前）${packPieces} 件 ÷ ${groupSize} 人 = ${packPerCapita.toFixed(2)} 件/人；批二（下班后）${packPieces2} 件 ÷ ${packAffectCount} 人 = ${packPerCapita2.toFixed(2)} 件/人；单价 ${packPrice} 元/件`
                          : '尚未配置「鲜菇包装」岗位单价，请到「岗位/单价」里填写（元/件）'
                      }
                    >
                      鲜菇包装 批一 {packPieces} 件{packPieces2 > 0 ? ` / 批二 ${packPieces2} 件` : ''}
                      {packPrice > 0 ? `（${packPrice} 元/件）` : '（未设单价）'}
                    </span>
                  )}
                  {/* 2026-11-11 需求 1：组头徽章改为「元/小时·人」每小时人均产值
                      原「当日鲜菇包装 / 包装计件人工 / 合计采收人工 / 组人均采收·包装·其他岗位」
                      不再直接展示，改为悬浮明细（title），界面只留产值一个数字 */}
                  <span
                    className="text-2xs px-2 py-0.5 rounded bg-success/15 text-success font-semibold tabular-nums cursor-help"
                    title={[
                      `当组每小时人均产值 = 当组出勤人员工资之和 ${groupWagePerHour.wage.toFixed(2)} 元 ÷ 出勤人员出勤小时之和 ${groupWagePerHour.hours} 小时 = ${groupWagePerHour.perHour.toFixed(2)} 元/小时·人（出勤 ${groupWagePerHour.laborCount} 人）`,
                      '工资口径：各行「当日工资」（勾选不参与本人计件工资者为 0）',
                      '出勤小时 = 8 + 加班（考勤表；半天 4 + 加班；请假/调休/缺勤 = 0）',
                      `参考·当日鲜菇包装 ${packWeightKg > 0 ? `${packWeightKg.toFixed(2)} kg` : '—'}（${packPieces + packPieces2} 件 × ${packSpecKg > 0 ? packSpecKg : '未配置'} kg/件）`,
                      `参考·鲜菇包装计件人工 ${packAffectCount} 人；采收人工 ${harvestLaborCount} 人`,
                      `参考·组人均采收 ${groupEfficiency.perHour.toFixed(2)} kg/人·小时`,
                      groupPackEfficiency ? `参考·组人均包装 ${groupPackEfficiency.perHour.toFixed(2)} 件/人·小时` : '',
                      ...groupExtraEfficiencies.map((e) => `参考·组人均${e.name} ${e.perHour.toFixed(2)} ${e.unit}/人·小时`),
                    ].filter(Boolean).join('\n')}
                  >
                    {groupWagePerHour.perHour.toFixed(2)} 元/小时·人
                  </span>
                </div>

                {groupRows.length === 0 ? (
                  <div className="ml-auto flex items-center gap-2">
                    <Button size="sm" variant="default" className="h-7 text-xs" onClick={() => ensureGroupRows(group.id)}>
                      <Plus className="size-3 mr-1" /> 生成本组当日记录
                    </Button>
                  </div>
                ) : (
                  <>
                    {/* 本组有无员工请假 */}
                    <div className="flex items-center gap-1.5 ml-2">
                      <span className="text-xs text-muted-foreground">当日有无员工请假：</span>
                      <Select
                        value={hasLeave ? 'yes' : 'no'}
                        onValueChange={v => toggleGroupHasLeave(group.id, v === 'yes')}
                      >
                        <SelectTrigger className="h-7 text-xs w-20">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="no">无</SelectItem>
                          <SelectItem value="yes">有</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="ml-auto flex items-center gap-2">
                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => appendRowToGroup(group.id)}>
                        <Plus className="size-3 mr-1" /> 加人
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 text-xs text-destructive hover:text-destructive"
                        onClick={() => clearGroupDay(group.id)}
                      >
                        <Trash2 className="size-3 mr-1" /> 清空本组成果
                      </Button>
                    </div>
                  </>
                )}
              </div>

              {/* 表格：按批次 × 人员展开 */}
              {groupRows.length > 0 ? (
                <div className="overflow-x-auto">
                  {/* 2026-11-06：table-fixed + 列不设宽度 → 各项水平平均分布；所有单元格居中对齐 */}
                  <table className="w-full text-xs border-collapse table-fixed [&_th]:whitespace-normal">
                    <TableHeader className="bg-muted/40">
                      <TableRow className="border-b border-border">
                        <TableHead className="text-center">序</TableHead>
                        <TableHead className="text-center">组别</TableHead>
                        <TableHead className="text-center">姓名</TableHead>
                        <TableHead className="text-center">人均产能(kg)</TableHead>
                        <TableHead className="text-center">鲜菇采收（kg）</TableHead>
                        {/* 采收记录 = 原「是否提前下班」（2026-11-05 改名，行为与升级前一致） */}
                        <TableHead
                          className="text-center"
                          title="提前下班：勾选后该员工不计入批次二（采收）产量分摊，也不计采收工资（功能与升级前「是否提前下班」完全一致）"
                        >
                          采收记录
                          <div className="text-2xs font-normal text-muted-foreground">提前下班</div>
                        </TableHead>
                        {showPackCol && (
                          <>
                            <TableHead className="text-center">
                              鲜菇包装（{packSpecKg > 0 ? `${packSpecKg}kg/件` : '件'}）
                            </TableHead>
                            <TableHead
                              className="text-center"
                              title="提前下班：勾选后该员工不参与鲜菇包装件数均分，也不计包装工资（等价于原「影响个人工资」取消勾选）"
                            >
                              鲜菇包装记录
                              <div className="text-2xs font-normal text-muted-foreground">提前下班</div>
                            </TableHead>
                          </>
                        )}
                        {/* 自定义岗位（切根分选等）：岗位产量列 + 对应「记录」列（2026-11-05） */}
                        {extraPositions.map(pos => {
                          const meta = positionMetaOf(pos);
                          const unit = meta?.unit || 'kg';
                          const spec = meta?.specKgPerPiece || 0;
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
                      {/* 批次一（总产能一）：全员参与，每人一行 */}
                      {groupRows.map((r) => {
                        const isLeaveRow = r.isOnLeave;
                        return (
                          <TableRow key={`${r.id}-batch1`} className={cn(
                            "border-b border-border/40",
                            isLeaveRow && "bg-warning/5",
                          )}>
                            <TableCell className="text-center text-muted-foreground">{r.seq}</TableCell>
                            <TableCell className="text-center text-sm font-semibold text-primary">{group.name}</TableCell>
                            <TableCell className="[&_input]:text-center">
                              <NameInput
                                value={r.name}
                                employeeNames={activeEmployeeNames}
                                onChange={v => updateField(r.id, { name: v })}
                                placeholder="姓名"
                              />
                            </TableCell>
                            <TableCell className="text-center text-muted-foreground">
                              {primaryPerCapita.toFixed(2)}
                            </TableCell>
                            <TableCell className="text-center">
                              {/* 批次一总产量：合并单元格（rowSpan），仅第一个人编辑；仅允许 1 位小数，禁用控件微调 */}
                              {r.seq === 1 ? (
                                <div className="flex items-end justify-center gap-1">
                                  <ZeroQtyInput
                                    value={primaryTotal}
                                    onValueChange={v => {
                                      // 输入时只解析不四舍五入，避免每次按键 toFixed(1) 导致输入框值被重置
                                      setBatchPrimaryTotal(group.id, v);
                                    }}
                                    onBlur={() => {
                                      // 失焦时四舍五入到 1 位小数并重新计算工资
                                      const current = firstRow?.batchPrimaryTotalYield || 0;
                                      const rounded = to1d(current);
                                      if (rounded !== current) {
                                        setBatchPrimaryTotal(group.id, rounded);
                                      } else {
                                        // 即便值未变，也确保展示格式正确（强制触发一次格式化）
                                        setBatchPrimaryTotal(group.id, current);
                                      }
                                    }}
                                    onWheel={(e) => { (e.target as HTMLInputElement).blur(); }}
                                    onKeyDown={preventArrowAdjust}
                                    className={cn('h-7 text-xs text-center w-full max-w-[110px]', YIELD_INPUT_CLS)}
                                    step="0.1"
                                    inputMode="decimal"
                                    title="批次一（下班前）总产能（kg）"
                                  />
                                </div>
                              ) : (
                                <span className="text-muted-foreground text-2xs">
                                  {primaryTotal.toFixed(2)}
                                </span>
                              )}
                            </TableCell>
                            {/* 采收记录 = 原「是否提前下班」（2026-11-05 改名，行为不变） */}
                            <TableCell className="text-center">
                              <Checkbox
                                disabled={!hasLeave}
                                checked={r.isOnLeave}
                                onCheckedChange={(v) => updateField(r.id, { isOnLeave: !!v })}
                                aria-label={`${r.name}采收记录（提前下班）`}
                              />
                            </TableCell>
                            {/* 鲜菇包装（件）：组级共享，仅第一行可编辑，整数件；表头显示规格 kg/件 */}
                            {showPackCol && (
                              <>
                                <TableCell className="text-center">
                                  {r.seq === 1 ? (
                                    <ZeroQtyInput
                                      value={packPieces}
                                      onValueChange={v => setFreshPackPieces(group.id, v)}
                                      onWheel={(e) => { (e.target as HTMLInputElement).blur(); }}
                                      onKeyDown={preventArrowAdjust}
                                      className={cn('h-7 text-xs text-center w-full max-w-[100px] mx-auto', YIELD_INPUT_CLS)}
                                      step="1"
                                      min="0"
                                      inputMode="numeric"
                                      title={`批次一（下班前）件数：全员（${groupSize} 人）均分，提前下班的人照拿；单价 ${packPrice} 元/件${packSpecKg > 0 ? `；规格 ${packSpecKg}kg/件` : ''}`}
                                    />
                                  ) : (
                                    <span className="text-muted-foreground text-2xs">{packPerCapita.toFixed(1)}件</span>
                                  )}
                                  {r.seq === 1 && (
                                    <div className="text-2xs text-muted-foreground">
                                      {packPerCapita.toFixed(1)}件
                                    </div>
                                  )}
                                </TableCell>
                                {/*
                                 * 鲜菇包装记录（2026-11-05）：勾选 = 该员工在包装环节提前下班
                                 * （不参与件数均分、不计包装工资）。存储沿用 freshPackAffectsWage 取反，历史数据不变。
                                 */}
                                <TableCell className="text-center">
                                  <Checkbox
                                    checked={r.freshPackAffectsWage === false}
                                    onCheckedChange={(v) => updateField(r.id, { freshPackAffectsWage: v !== true })}
                                    disabled={(packPieces <= 0 && packPieces2 <= 0) || isLeaveRow}
                                    aria-label={`${r.name}鲜菇包装记录（提前下班）`}
                                    title="勾选 = 该员工在包装环节提前下班：照拿批次一（下班前）件数分摊，不参与批次二（下班后）分摊"
                                  />
                                </TableCell>
                              </>
                            )}
                            {/* 自定义岗位（切根分选等）：产量列 + 记录列（勾选 = 该岗位提前下班，2026-11-05） */}
                            {extraPositions.map(pos => {
                              const meta = positionMetaOf(pos);
                              const unit = meta?.unit || 'kg';
                              const isInt = unit === '件' || unit === '袋' || unit === '箱' || unit === '架';
                              const posYield = Math.max(0, firstRow?.positionYields?.[pos] || 0);
                              const posSecondary = Math.max(0, firstRow?.positionSecondaryYields?.[pos] || 0);
                              const posLeftEarly = r.positionLeaveFlags?.[pos] === true;
                              // 批次一（下班前）分母：当日未请假人数（含提前下班者，照拿批一）；与工资核算同口径
                              const divisor = Math.max(1, groupRows.filter(x => !x.isOnLeave).length);
                              const perCapita = posYield / divisor;
                              return (
                                <Fragment key={pos}>
                                  <TableCell className="text-center">
                                    {r.seq === 1 ? (
                                      <ZeroQtyInput
                                        value={posYield}
                                        onValueChange={v => setPositionYield(group.id, pos, v)}
                                        parse={raw => (isInt ? Math.max(0, Math.floor(Number(raw) || 0)) : parseYieldRaw(raw))}
                                        onWheel={(e) => { (e.target as HTMLInputElement).blur(); }}
                                        onKeyDown={preventArrowAdjust}
                                        className={cn('h-7 text-xs text-center w-full max-w-[100px] mx-auto', YIELD_INPUT_CLS)}
                                        step={isInt ? '1' : '0.1'}
                                        min="0"
                                        inputMode={isInt ? 'numeric' : 'decimal'}
                                        title={`批次一（下班前）产量：按未请假 ${divisor} 人分摊（提前下班的人照拿）；单价 ${meta?.price ?? 0} 元/${unit}`}
                                      />
                                    ) : (
                                      <span className="text-muted-foreground text-2xs">
                                        {perCapita.toFixed(unit === '件' ? 0 : 1)}{unit}
                                      </span>
                                    )}
                                    {r.seq === 1 && (
                                      <div className="text-2xs text-muted-foreground">
                                        {perCapita.toFixed(unit === '件' ? 0 : 1)}{unit}
                                      </div>
                                    )}
                                  </TableCell>
                                  <TableCell className="text-center">
                                    <Checkbox
                                      checked={posLeftEarly}
                                      onCheckedChange={(v) => updateField(r.id, {
                                        positionLeaveFlags: { ...(r.positionLeaveFlags || {}), [pos]: v === true },
                                      })}
                                      disabled={isLeaveRow || (posYield <= 0 && posSecondary <= 0)}
                                      aria-label={`${r.name}${pos}记录（提前下班）`}
                                      title="勾选 = 该员工在本岗位提前下班：照拿批次一（下班前）产量，不参与批次二（下班后）分摊"
                                    />
                                  </TableCell>
                                </Fragment>
                              );
                            })}
                            <TableCell className={cn(
                              "text-center font-semibold",
                              isLeaveRow ? "text-warning" : "text-primary",
                            )}>
                              {displayWageOf(r).toFixed(2)}
                            </TableCell>
                            <TableCell className="text-center">
                              <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => deleteRow(r.id)}>
                                <Trash2 className="size-3 text-destructive" />
                              </Button>
                            </TableCell>
                          </TableRow>
                        );
                      })}

                      {/* 批次二（总产能二）：仅未请假人员参与，每人一行；产能列 rowspan 合并 */}
                      {showBatch2 && (() => {
                        const remainingRows = groupRows.filter(r => !r.isOnLeave);
                        const firstRemainingId = remainingRows[0]?.id;
                        return remainingRows.map((r, idx) => (
                          <TableRow key={`${r.id}-batch2`} className="border-b border-border/40 bg-info/5">
                            <TableCell className="text-center text-muted-foreground">{groupSize + idx + 1}</TableCell>
                            <TableCell className="text-center text-sm font-semibold text-info">{group.name}</TableCell>
                            <TableCell className="text-center text-muted-foreground text-2xs">
                              {r.name}（自动识别）
                            </TableCell>
                            <TableCell className="text-center text-muted-foreground">
                              {secondaryPerCapita.toFixed(2)}
                            </TableCell>
                            <TableCell className="text-center">
                              {/* 批次二总产量：合并单元格，仅第一个未请假人编辑；仅允许 1 位小数，禁用控件微调 */}
                              {r.id === firstRemainingId ? (
                                <ZeroQtyInput
                                  value={secondaryTotal}
                                  onValueChange={v => setBatchSecondaryTotal(group.id, v)}
                                  onBlur={() => {
                                    const current = firstRow?.batchSecondaryTotalYield || 0;
                                    const rounded = to1d(current);
                                    setBatchSecondaryTotal(group.id, rounded);
                                  }}
                                  onWheel={(e) => { (e.target as HTMLInputElement).blur(); }}
                                  onKeyDown={preventArrowAdjust}
                                  className={cn('h-7 text-xs text-center w-full max-w-[110px] mx-auto', YIELD_INPUT_CLS)}
                                  step="0.1"
                                  inputMode="decimal"
                                  title="批次二（下班后）总产能（kg）"
                                />
                              ) : (
                                <span className="text-muted-foreground text-2xs">
                                  {secondaryTotal.toFixed(2)}
                                </span>
                              )}
                            </TableCell>
                            <TableCell className="text-center text-muted-foreground text-2xs">否（自动录入）</TableCell>
                            {showPackCol && (
                              <>
                                {/*
                                 * 鲜菇包装 · 批次二（下班后）件数（2026-11-05）
                                 * 与鲜菇采收/切根分选同构：仅「未在包装环节提前下班」的人可录、可分。
                                 */}
                                {(() => {
                                  const remainPackRows = remainingRows.filter(x => x.freshPackAffectsWage !== false);
                                  const packLeftEarly = r.freshPackAffectsWage === false;
                                  const editable = !packLeftEarly && r.id === remainPackRows[0]?.id;
                                  const divisor = Math.max(1, remainPackRows.length);
                                  return (
                                    <>
                                      <TableCell className="text-center">
                                        {editable ? (
                                          <ZeroQtyInput
                                            value={packPieces2}
                                            onValueChange={v => setFreshPackSecondaryPieces(group.id, v)}
                                            onWheel={(e) => { (e.target as HTMLInputElement).blur(); }}
                                            onKeyDown={preventArrowAdjust}
                                            className={cn('h-7 text-xs text-center w-full max-w-[100px] mx-auto', YIELD_INPUT_CLS)}
                                            step="1"
                                            min="0"
                                            inputMode="numeric"
                                            title={`批次二（下班后）件数：只分给未提前下班的 ${divisor} 人；单价 ${packPrice} 元/件${packSpecKg > 0 ? `；规格 ${packSpecKg}kg/件` : ''}`}
                                          />
                                        ) : packLeftEarly ? (
                                          <span className="text-2xs text-warning">不参与</span>
                                        ) : (
                                          <span className="text-muted-foreground text-2xs">
                                            {packPerCapita2.toFixed(1)}件
                                          </span>
                                        )}
                                        {editable && (
                                          <div className="text-2xs text-muted-foreground">
                                            {packPerCapita2.toFixed(1)}件
                                          </div>
                                        )}
                                      </TableCell>
                                      <TableCell className="text-center text-2xs">
                                        {packLeftEarly
                                          ? <span className="text-warning">提前下班</span>
                                          : <span className="text-muted-foreground">—</span>}
                                      </TableCell>
                                    </>
                                  );
                                })()}
                              </>
                            )}
                            {/* 自定义岗位：批次二（下班后）产量，组级共享，仅「首个未提前下班的人」可编（2026-11-05） */}
                            {extraPositions.map(pos => {
                              const meta = positionMetaOf(pos);
                              const unit = meta?.unit || 'kg';
                              const isInt = unit === '件' || unit === '袋' || unit === '箱' || unit === '架';
                              const posSecondary = Math.max(0, firstRow?.positionSecondaryYields?.[pos] || 0);
                              const leftEarly = r.positionLeaveFlags?.[pos] === true;
                              // 批次二分母：未请假且未在本岗位提前下班的人数
                              const remainRows = remainingRows.filter(x => x.positionLeaveFlags?.[pos] !== true);
                              const divisor = Math.max(1, remainRows.length);
                              const perCapita = posSecondary / divisor;
                              const editable = !leftEarly && r.id === remainRows[0]?.id;
                              return (
                                <Fragment key={pos}>
                                  <TableCell className="text-center">
                                    {editable ? (
                                      <ZeroQtyInput
                                        value={posSecondary}
                                        onValueChange={v => setPositionSecondaryYield(group.id, pos, v)}
                                        parse={raw => (isInt ? Math.max(0, Math.floor(Number(raw) || 0)) : parseYieldRaw(raw))}
                                        onWheel={(e) => { (e.target as HTMLInputElement).blur(); }}
                                        onKeyDown={preventArrowAdjust}
                                        className={cn('h-7 text-xs text-center w-full max-w-[100px] mx-auto', YIELD_INPUT_CLS)}
                                        step={isInt ? '1' : '0.1'}
                                        min="0"
                                        inputMode={isInt ? 'numeric' : 'decimal'}
                                        title={`批次二（下班后）产量：按未提前下班 ${divisor} 人分摊；单价 ${meta?.price ?? 0} 元/${unit}`}
                                      />
                                    ) : (
                                      <span className="text-muted-foreground text-2xs">
                                        {leftEarly ? '不参与' : `${perCapita.toFixed(unit === '件' ? 0 : 1)}${unit}`}
                                      </span>
                                    )}
                                    {editable && (
                                      <div className="text-2xs text-muted-foreground">
                                        {perCapita.toFixed(unit === '件' ? 0 : 1)}{unit}
                                      </div>
                                    )}
                                  </TableCell>
                                  <TableCell className="text-center text-2xs">
                                    {leftEarly
                                      ? <span className="text-warning">提前下班</span>
                                      : <span className="text-muted-foreground">—</span>}
                                  </TableCell>
                                </Fragment>
                              );
                            })}
                            <TableCell className="text-center text-muted-foreground text-2xs">
                              已合并至批次一
                            </TableCell>
                            <TableCell className="text-center">
                              <span className="text-muted-foreground text-2xs">—</span>
                            </TableCell>
                          </TableRow>
                        ));
                      })()}

                      {/* 组小计 */}
                      <TableRow className="bg-muted/20 font-semibold border-t-2 border-border">
                        <TableCell colSpan={6 + dynamicColSpan} className="text-center">
                          {group.name} 小计
                        </TableCell>
                        <TableCell className="text-center text-primary">
                          {groupRows.reduce((s, r) => s + displayWageOf(r), 0).toFixed(2)} 元
                        </TableCell>
                        <TableCell className="text-center"></TableCell>
                      </TableRow>
                    </TableBody>
                  </table>
                </div>
              ) : (
                <div className="px-4 py-8 text-xs text-muted-foreground text-center">
                  请点击上方「生成本组当日记录」录入数据
                </div>
              )}
            </div>
          );
        })}

        {scopedGroups.length === 0 && (
          <div className="px-4 py-10 text-center text-sm text-muted-foreground">
            {abScope
              ? `本页（${abScope.pageName}）暂时没有可展示的小组：请到「组别配置」把本组人员（部门为「${abScope.department}」）配进小组。`
              : '还没有采收组别，点击「组别配置」开始创建。'}
          </div>
        )}

        {matchedGroupIds !== null && matchedGroupIds.size === 0 && scopedGroups.length > 0 && (
          <div className="px-4 py-12 text-center space-y-2 text-muted-foreground">
            <div className="text-sm font-medium">
              未找到姓名包含「{searchKeywords.join('、')}」的人员所在组别
            </div>
            <div className="text-xs">
              请尝试调整关键词，或点击右上角「清除搜索」查看全部组别
            </div>
          </div>
        )}
      </div>

      {/* ====== 组别配置对话框 ====== */}
      <Dialog open={groupDialogOpen} onOpenChange={setGroupDialogOpen}>
        <DialogContent className="max-w-[720px] max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle
              className="flex items-center gap-2"
              title={'每采菇组合计 3~4 人。可预先配置默认组员，或录入时单独选择人员姓名。\n岗位时间用于效率计算：单人工时 = 结束 - 开始（默认 07:30 开始、结束留空 = 按考勤自动推算）。\n岗位时间**按日期缓存**：先选「作用日期」再填写，只对该日期生效。'}
            >
              <Settings2 className="size-5 text-primary" /> 鲜菇采收组别配置
            </DialogTitle>
            <DialogDescription className="sr-only">
              每采菇组合计 3~4 人。可预先配置默认组员，或录入时单独选择人员姓名。
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            {/* 鲜菇采收 A/B 分组制度开关（2026-12-17 新增，默认不启用） */}
            <div
              className={`rounded-lg border p-3 space-y-1.5 ${abSplitEnabled ? 'border-primary/50 bg-primary/5' : 'border-dashed border-border bg-muted/20'}`}
              title={'打开后：分拣班长A/B 的工资 = 本组（四阶段-A组 / B组）员工每日平均工资 × 系数之和；\n总工资 = 该合计 + 班长绩效；主管与三阶段结算口径完全不变。\n关闭（默认）时所有计算走原口径。'}
            >
              <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                <Checkbox
                  checked={abSplitEnabled}
                  onCheckedChange={v => toggleAbSplit(v === true)}
                />
                <span>启用「鲜菇采收 A/B 分组制度」工资口径</span>
                <span className={`text-2xs font-normal ${abSplitEnabled ? 'text-primary' : 'text-muted-foreground'}`}>
                  {abSplitEnabled ? '（已启用）' : '（默认关闭）'}
                </span>
              </label>
              <div className="text-2xs text-muted-foreground leading-relaxed pl-6 space-y-0.5">
                {HARVEST_AB_GROUP_KEYS.map(key => {
                  const def = HARVEST_AB_GROUPS[key];
                  return (
                    <div key={key}>
                      · {def.pageName}：人员部门「{def.department}」，管理岗位「{def.leaderPosition}」→
                      每日薪资 = 本组员工当日平均工资 × 系数（保留下架平均开关），逐出勤日累加
                    </div>
                  );
                })}
                <div>· 开启后「后段」页签拆分为「鲜菇采收A组」「鲜菇采收B组」：各页只呈现本组在册员工的记录（按人员档案部门后缀判定，不改动已保存记录的字段）</div>
                <div>· 总工资 = 上述合计 + 班长绩效（元）；主管薪资不变</div>
              </div>
            </div>
            {/* 一键分别添加所有组中的岗位设置 + 上下班时间（2026-11-05） */}
            <div
              className="rounded-lg border border-dashed border-border bg-muted/20 p-3 space-y-2"
              title={'勾选岗位后点「应用到全部组」：每组岗位设置统一为当前勾选，\n并把下面的开始/结束时间一并写入全部组（仍可在下方各组单独调整）。'}
            >
              <div className="flex items-start gap-2">
                <Label className="text-xs text-muted-foreground w-16 shrink-0 pt-1">批量岗位</Label>
                <div className="flex flex-wrap gap-x-3 gap-y-1.5 flex-1">
                  {harvestPrices.map(p => {
                    const checked = batchPositions.includes(p.name);
                    return (
                      <label key={p.name} className="inline-flex items-center gap-1 text-2xs cursor-pointer">
                        <Checkbox
                          checked={checked}
                          onCheckedChange={v => setBatchPositions(prev => (
                            v === true
                              ? Array.from(new Set([...prev, p.name]))
                              : prev.filter(n => n !== p.name)
                          ))}
                        />
                        <span>{p.name}</span>
                        <span className="text-muted-foreground">{p.unit}</span>
                      </label>
                    );
                  })}
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 text-xs shrink-0"
                  onClick={() => {
                    const next: Record<string, IPositionWorkTime> = {};
                    for (const p of harvestPrices) {
                      const cur = batchTimes[p.name] || POSITION_WORK_DEFAULT;
                      next[p.name] = { start: cur.start || POSITION_WORK_DEFAULT.start, end: '' };
                    }
                    setBatchTimes(next);
                    toast.info('已完成：所有岗位结束时间设为「自动」，再点「应用到全部组」写入各组');
                  }}
                  title={`把所有岗位的结束时间清空 = 按考勤自动推算（${ATTEND_DAY_START} + 8 + 加班小时）；再点「应用到全部组」写入各组（仅对当前作用日期生效）`}
                >
                  结束时间全部自动
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs shrink-0"
                  onClick={applyBatchPositionsToAll}
                  title={`把当前勾选的岗位 + 下面的开始/结束时间，一键写入全部组\n（只写入「作用日期」${batchTimeDate || dayDateStr} 这一天的缓存，不影响其它日期）`}
                >
                  应用到全部组
                </Button>
              </div>

              {/* 2026-11-07：岗位时间按日期缓存 —— 先选日期，再填该日期各岗位起止时间 */}
              {/* 2026-11-07 调整：保存/取消 移到本行右侧；文字说明收进「作用日期」悬浮提示 */}
              <div className="flex items-center gap-2 flex-wrap">
                <Label
                  className="text-xs text-muted-foreground w-16 shrink-0 cursor-help"
                  title={`仅对所选日期这一天生效，并按日期分别缓存（默认 = 当前页面选中的日期）。\n换到该日期的页面再打开组别配置，会自动回填当天保存的时间。`}
                >
                  作用日期
                </Label>
                {(() => {
                  const [ty, tm, td] = (batchTimeDate || dayDateStr).split('-').map(Number);
                  const isToday = (batchTimeDate || dayDateStr) === dayDateStr;
                  return (
                    <>
                      <DatePicker
                        year={ty}
                        month={tm}
                        day={td}
                        onDateChange={({ year: y, month: m, day: d }) =>
                          changeBatchTimeDate(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`)
                        }
                        className="h-7 text-xs"
                      />
                      {!isToday && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 text-2xs px-2"
                          onClick={() => changeBatchTimeDate(dayDateStr)}
                          title={`回到当前页面日期 ${dayDateStr}`}
                        >
                          回到当日
                        </Button>
                      )}
                    </>
                  );
                })()}
                <div className="flex-1" />
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() => setGroupDialogOpen(false)}
                >
                  取消
                </Button>
                <Button size="sm" className="h-7 text-xs" onClick={saveGroups}>
                  保存
                </Button>
              </div>

              {/* 每个岗位一对开始/结束时间（24 小时制，10 分钟一档，无秒） */}
              {(['start', 'end'] as const).map(field => (
                <div key={field} className="flex items-start gap-2">
                  <Label className="text-xs text-muted-foreground w-16 shrink-0 pt-1">
                    {field === 'start' ? '开始时间' : '结束时间'}
                  </Label>
                  <div className="flex flex-wrap gap-x-3 gap-y-1.5 flex-1">
                    {harvestPrices.map(p => {
                      const t = batchTimes[p.name] || POSITION_WORK_DEFAULT;
                      const isAutoEnd = field === 'end' && !t.end;
                      return (
                        <label
                          key={p.name}
                          className="inline-flex items-center gap-1 text-2xs"
                          title={`${p.name} · ${field === 'start' ? '开始' : '结束'}时间（24 小时制，10 分钟一档）\n开始默认 ${POSITION_WORK_DEFAULT.start}；结束留空 = 按考勤自动推算（07:30 + 8 + 加班小时）`}
                        >
                          <span className="text-muted-foreground w-16 truncate">{p.name}</span>
                          <Input
                            type="time"
                            step={600}
                            value={t[field]}
                            onChange={e => {
                              // 2026-11-06：结束时间允许留空 = 按考勤自动推算，不再强制回填默认值
                              const v = e.target.value;
                              setBatchTimes(prev => ({
                                ...prev,
                                [p.name]: { ...(prev[p.name] || POSITION_WORK_DEFAULT), [field]: v },
                              }));
                            }}
                            className="h-7 w-[104px] text-xs px-1.5"
                            placeholder={field === 'end' ? '自动' : undefined}
                          />
                          {isAutoEnd && (
                            <span className="text-2xs text-muted-foreground">自动</span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            {editGroups.map(group => (
              <div key={group.id} className="rounded-lg border border-border p-3 space-y-2">
                <div className="flex items-center gap-2">
                  <Label className="text-xs text-muted-foreground w-16">组名</Label>
                  <Input
                    value={group.name}
                    onChange={e => setEditGroups(prev => prev.map(g => g.id === group.id ? { ...g, name: e.target.value } : g))}
                    className="h-8 text-sm"
                    placeholder="如：采收一组"
                  />
                  {/* 组别自定义排序（2026-11-05）：数组顺序 = 界面/导出顺序 */}
                  <div className="flex items-center gap-0.5 ml-auto">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-7"
                      disabled={editGroups.findIndex(g => g.id === group.id) === 0}
                      onClick={() => moveGroup(group.id, -1)}
                      title="上移（组别顺序可自定义）"
                    >
                      <ChevronUp className="size-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-7"
                      disabled={editGroups.findIndex(g => g.id === group.id) === editGroups.length - 1}
                      onClick={() => moveGroup(group.id, 1)}
                      title="下移（组别顺序可自定义）"
                    >
                      <ChevronDown className="size-4" />
                    </Button>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    onClick={() => removeGroup(group.id)}
                  >
                    <Trash2 className="size-4 text-destructive" />
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Label className="text-xs text-muted-foreground w-16 shrink-0">组员</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {group.members.length === 0 && (
                      <span className="text-2xs text-muted-foreground py-1 px-1">未配置（录入时选择）</span>
                    )}
                    {group.members.map(m => (
                      <div key={m} className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs">
                        <span>{m}</span>
                        <button
                          type="button"
                          onClick={() => removeMemberFromGroup(group.id, m)}
                          className="text-muted-foreground hover:text-destructive"
                          aria-label={`移除 ${m}`}
                        >
                          <Trash2 className="size-3" />
                        </button>
                      </div>
                    ))}
                    {group.members.length < 4 && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-6 text-xs"
                        onClick={() => openAddMember(group.id)}
                      >
                        <Plus className="size-3 mr-1" /> 添加组员
                      </Button>
                    )}
                    <span className="text-2xs text-muted-foreground ml-1">（{group.members.length}/4）</span>
                  </div>
                </div>
                {/* 岗位显示设置（2026-10-19）：勾选的岗位参与计件计算并显示产量录入列 */}
                <div
                  className="flex items-start gap-2"
                  title="勾选的岗位参与计件计算（工资 = 岗位单价 × 岗位产量，组内均分），并在鲜菇采收表显示产量列。"
                >
                  <Label className="text-xs text-muted-foreground w-16 shrink-0 pt-1">岗位设置</Label>
                  <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                    {harvestPrices.map(p => {
                      const current = group.enabledPositions ?? enabledPositionsOf(group);
                      const checked = current.includes(p.name);
                      return (
                        <label key={p.name} className="inline-flex items-center gap-1 text-2xs cursor-pointer">
                          <Checkbox
                            checked={checked}
                            onCheckedChange={v => {
                              const next = v === true
                                ? Array.from(new Set([...current, p.name]))
                                : current.filter(n => n !== p.name);
                              setEditGroups(prev => prev.map(g => g.id === group.id ? { ...g, enabledPositions: next } : g));
                            }}
                          />
                          <span>{p.name}</span>
                          <span className="text-muted-foreground">{p.price} 元/{p.unit}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
                {/* 岗位上下班时间（2026-11-05）：单人工时 = 结束 - 开始，用于效率分母 */}
                {/* 2026-11-07：改为按日期缓存，编辑的就是上方所选日期的这一份 */}
                <div
                  className="flex items-start gap-2"
                  title={`效率分母按各岗位的实际出勤小时计算（2026-11-07）：\n当前编辑的是【${batchTimeDate || dayDateStr}】这一天的时间；\n开始时间默认 ${POSITION_WORK_DEFAULT.start}；结束时间留空 = 按考勤自动推算（07:30 + 8 + 加班小时）；\n填写结束时间则以该时刻为上限，与个人出勤区间取交集。`}
                >
                  <Label className="text-xs text-muted-foreground w-16 shrink-0 pt-1">岗位时间</Label>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <span
                      className="text-2xs px-1.5 py-0.5 rounded bg-muted text-muted-foreground tabular-nums"
                      title={`仅对 ${batchTimeDate || dayDateStr} 生效；其它日期沿用各自的配置（未单独配置过的日期沿用组级通用时间）`}
                    >
                      {batchTimeDate || dayDateStr}
                    </span>
                    {harvestPrices
                      .filter(p => (group.enabledPositions ?? enabledPositionsOf(group)).includes(p.name))
                      .map(p => {
                        const dayMap = group.positionTimesByDate?.[batchTimeDate];
                        const t = dayMap?.[p.name] || group.positionTimes?.[p.name] || POSITION_WORK_DEFAULT;
                        const autoEnd = !t.end;
                        const hours = calcWorkHours(t);
                        const patchTime = (patch: Partial<IPositionWorkTime>) => {
                          setEditGroups(prev => prev.map(g => {
                            if (g.id !== group.id) return g;
                            const byDate = { ...(g.positionTimesByDate || {}) };
                            const cur = { ...(byDate[batchTimeDate] || {}) };
                            cur[p.name] = {
                              ...(cur[p.name] || g.positionTimes?.[p.name] || POSITION_WORK_DEFAULT),
                              ...patch,
                            };
                            byDate[batchTimeDate] = cur;
                            return { ...g, positionTimesByDate: byDate };
                          }));
                        };
                        return (
                          <span
                            key={p.name}
                            className="inline-flex items-center gap-1 text-2xs"
                            title={autoEnd
                              ? `${p.name}：结束时间自动 = 07:30 + 8 + 加班小时（按考勤表推算出勤总小时）`
                              : `${p.name}：岗位窗口 ${t.start}~${t.end}，效率分母取个人出勤区间与该窗口的交集`}
                          >
                            <span className="text-muted-foreground">{p.name}</span>
                            <Input
                              type="time"
                              step={600}
                              value={t.start}
                              onChange={e => patchTime({ start: e.target.value || POSITION_WORK_DEFAULT.start })}
                              className="h-6 w-[98px] text-2xs px-1"
                              aria-label={`${p.name}开始时间`}
                            />
                            <span className="text-muted-foreground">~</span>
                            <Input
                              type="time"
                              step={600}
                              value={t.end}
                              onChange={e => patchTime({ end: e.target.value })}
                              className="h-6 w-[98px] text-2xs px-1"
                              aria-label={`${p.name}结束时间`}
                              placeholder="自动"
                            />
                            {autoEnd ? (
                              <button
                                type="button"
                                className="text-2xs px-1 rounded bg-muted text-muted-foreground hover:text-foreground"
                                title={`当前为自动：结束时间 = ${ATTEND_DAY_START} + 8 + 加班小时（按考勤表推算）。点击可改为固定 8 小时窗口`}
                                onClick={() => patchTime({ end: '15:30' })}
                              >
                                自动
                              </button>
                            ) : (
                              <span className={cn('tabular-nums', hours > POSITION_BASE_HOURS ? 'text-warning' : 'text-muted-foreground')}>
                                {hours}h
                              </span>
                            )}
                          </span>
                        );
                      })}
                    {(group.enabledPositions ?? enabledPositionsOf(group)).length === 0 && (
                      <span className="text-2xs text-muted-foreground">先勾选岗位</span>
                    )}
                  </div>
                </div>
                {/* 异常记录组标记：该组产量不参与烘干包装默认产量联动（鲜菇零售/赠送等） */}
                <div className="flex items-center gap-2">
                  <Label
                    className="text-xs text-muted-foreground w-16 shrink-0"
                    title="标记为异常记录组（鲜菇零售/赠送等），其当日产量将从烘干包装的默认产量中扣除"
                  >
                    异常组
                  </Label>
                  <div className="flex items-center gap-1.5">
                    <Checkbox
                      checked={!!group.isException}
                      onCheckedChange={v => setEditGroups(prev => prev.map(g => g.id === group.id ? { ...g, isException: v === true } : g))}
                    />
                    <span className="text-2xs text-muted-foreground">
                      异常记录组（鲜菇零售/赠送等，不参与烘干默认产量）
                    </span>
                  </div>
                </div>
                {/* 工资核算排除（2026-10-24 需求）：可单选/多选，勾选后本组仅保留数据记录与监测展示 */}
                <div
                  className="flex items-start gap-2"
                  title={'勾选后本组人员的产量与记录照常保存并展示（数据记录 / 监测模块），但不进入对应工资核算：\n① 只把当日工资排除在班组长平均值之外；② 本人计件工资恒为 0。'}
                >
                  <Label className="text-xs text-muted-foreground w-16 shrink-0 pt-1">工资核算</Label>
                  <div className="flex flex-col gap-1">
                    <label
                      className="inline-flex items-center gap-1.5 text-2xs cursor-pointer"
                      title="① 不参与班组长每日平均值工资计算：本组当日工资不计入班组长/小组长平均日工资的分子与分母"
                    >
                      <Checkbox
                        checked={!!group.excludeLeaderAvg}
                        onCheckedChange={v => setEditGroups(prev => prev.map(g => g.id === group.id ? { ...g, excludeLeaderAvg: v === true } : g))}
                      />
                      <span>① 不参与班组长每日平均值工资计算</span>
                    </label>
                    <label
                      className="inline-flex items-center gap-1.5 text-2xs cursor-pointer"
                      title="② 不参与本人计件工资计算：本组人员计件工资恒为 0（产量与记录照常展示）"
                    >
                      <Checkbox
                        checked={!!group.excludePieceWage}
                        onCheckedChange={v => setEditGroups(prev => prev.map(g => g.id === group.id ? { ...g, excludePieceWage: v === true } : g))}
                      />
                      <span>② 不参与本人计件工资计算</span>
                    </label>
                  </div>
                </div>
              </div>
            ))}

            <Button variant="outline" size="sm" onClick={addGroup}>
              <Plus className="size-4 mr-1" /> 新增组别
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ====== 从人员信息选择组员对话框 ====== */}
      <Dialog open={addMemberDialogOpen} onOpenChange={setAddMemberDialogOpen}>
        <DialogContent className="max-w-[480px]">
          <DialogHeader>
            <DialogTitle>添加组员（从人员信息）</DialogTitle>
            <DialogDescription className="text-xs">
              输入姓名关键字进行搜索，选择后加入当前组别。
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <div className="relative">
              <Input
                placeholder="输入姓名关键字"
                value={newMemberPick}
                onChange={e => setNewMemberPick(e.target.value)}
              />
            </div>
            {newMemberPick && (
              <div className="max-h-56 overflow-auto rounded-md border border-border divide-y divide-border/60">
                {activeEmployeeNames
                  .filter(n => !newMemberPick || n.includes(newMemberPick) || newMemberPick.includes(n))
                  .slice(0, 50)
                  .map(n => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => addMemberToGroup(n)}
                      className="block w-full text-left px-3 py-1.5 text-xs hover:bg-muted"
                    >
                      {n}
                    </button>
                  ))}
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setAddMemberDialogOpen(false)}>关闭</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ====== 生成/清理共用预览确认弹窗（B1/B4：先预览再执行，绝不静默写入/删除） ====== */}
      <StageDayPreviewDialog
        open={previewOpen}
        onOpenChange={handlePreviewOpenChange}
        mode={previewMode}
        stageLabel="鲜菇采收计件"
        dateLabel={`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`}
        items={previewItems}
        defaultCheckedNames={previewDefaultChecked}
        onConfirm={previewMode === 'generate' ? confirmGenerate : confirmCleanup}
      />

      {/* ====== 检测计件 / 调取记录结果弹窗（2026-11-11） ====== */}
      <HarvestPieceCheckDialog
        open={checkOpen}
        onOpenChange={setCheckOpen}
        result={checkResult}
      />

      {/* ====== 小组效率排名（2026-12-09 需求；2026-12-12 调整列与说明） ====== */}
      <Dialog open={rankOpen} onOpenChange={setRankOpen}>
        <DialogContent className="max-w-[960px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Trophy className="size-4 text-warning" />
              小组效率排名
              <span className="text-xs font-normal text-muted-foreground">
                {year}-{String(month).padStart(2, '0')}-{String(day).padStart(2, '0')}
              </span>
            </DialogTitle>
          </DialogHeader>

          {/* 表头冻结：Table 内层容器默认 overflow-x-auto 会截断 sticky，
              必须传 overflow-visible 让 thead 跟随外层竖向滚动容器吸顶（2026-12-17） */}
          <div className="max-h-[58vh] overflow-auto rounded-md border border-border">
            <Table containerClassName="overflow-visible">
              <TableHeader className="sticky top-0 z-10 bg-card">
                <TableRow>
                  <TableHead className="w-20 text-center">当日排名</TableHead>
                  <TableHead className="min-w-[160px] text-center">姓名</TableHead>
                  <TableHead className="w-24 text-center">组产量(kg)</TableHead>
                  <TableHead
                    className="w-24 text-center"
                    title="效率系数 = 组当日工资之和 ÷ 组出勤小时之和（元/小时·人），与组别卡片头部徽章同口径"
                  >
                    效率系数
                  </TableHead>
                  <TableHead className="w-20 text-center">小组人数</TableHead>
                  <TableHead
                    className="w-20 text-center"
                    title="本月排名：本月各组组员产量之和从高到低的名次"
                  >
                    本月排名
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {groupHourlyRanking.filter(r => r.hasData).length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center text-xs text-muted-foreground py-6">
                      当日还没有任何小组记录，先「一键生成当日记录」或手工录入产量。
                    </TableCell>
                  </TableRow>
                ) : (
                  groupHourlyRanking.filter(r => r.hasData).map((r, i) => {
                    const monthRank = groupMonthYield.rankMap.get(r.groupId) ?? null;
                    return (
                      <TableRow key={r.groupId} className={i === 0 ? 'bg-warning/10' : undefined}>
                        <TableCell className="text-center">
                          <span className={cn(
                            'inline-flex items-center justify-center size-6 rounded-full text-2xs font-semibold tabular-nums',
                            i === 0 ? 'bg-warning/60 text-white'
                              : i === 1 ? 'bg-muted text-foreground'
                                : i === 2 ? 'bg-warning/60 text-warning'
                                  : 'bg-muted text-muted-foreground',
                          )}>
                            {i + 1}
                          </span>
                        </TableCell>
                        <TableCell className="text-center" title={`${r.groupName} · ${r.names || '—'}`}>
                          <div className="text-xs text-foreground">{r.names || '—'}</div>
                          <div className="text-2xs text-muted-foreground">{r.groupName}</div>
                        </TableCell>
                        <TableCell className="text-center tabular-nums text-xs">
                          {r.yieldKg > 0 ? r.yieldKg.toFixed(1) : '—'}
                        </TableCell>
                        <TableCell className="text-center tabular-nums text-sm font-semibold text-success">
                          {r.perHour.toFixed(2)}
                        </TableCell>
                        <TableCell className="text-center tabular-nums text-xs">
                          {r.laborCount > 0 ? `${r.laborCount} 人` : '—'}
                        </TableCell>
                        <TableCell className="text-center">
                          {monthRank ? (
                            <span className="inline-flex items-center justify-center min-w-6 h-6 px-1.5 rounded-full text-2xs font-semibold tabular-nums bg-info/10 text-info border border-info/25">
                              {monthRank}
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setRankOpen(false)}>关闭</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
