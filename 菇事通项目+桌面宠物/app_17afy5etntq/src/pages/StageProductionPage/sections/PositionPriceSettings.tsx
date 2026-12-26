import { useState, useEffect, useMemo, useRef } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from '@/components/ui/popover';
import { Check, ChevronDown, Plus, Trash2, Save, X } from 'lucide-react';
import { toast } from 'sonner';
import { Checkbox } from '@/components/ui/checkbox';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import {
  getAllStagePieceworkConfigs,
  fillMissingStagePrices,
  UNIT_VALUES,
  loadCustomUnits,
  addCustomUnit,
  removeCustomUnit,
  MAX_CUSTOM_UNIT_LEN,
  isMultiHeadcountPosition,
  loadDryingRates,
  saveDryingRates,
  makeDryingRateKey,
  getStoredMonthDryingRate,
  loadTeamLeaderSettings,
  saveTeamLeaderSettings,
  loadEmployeePerfSettings,
  saveEmployeePerfSettings,
  type IEmployeePerfSetting,
  HARVEST_PRESET_POSITIONS,
  parseSpecKgPerPiece,
  parsePerfBonus,
  loadRemovedPositions,
  saveRemovedPositions,
  loadStagePieceworkRecords,
  loadPositionPrices,
  loadMonthPositionPrices,
  saveMonthPositionPrices,
  savePositionPricesForMonth,
  currentPositionPriceMonthKey,
  type IMonthPositionPrices,
  type PositionRemovedStore,
  type StageKey,
  type StagePositionPrices,
  type IPositionPrice,
  type PieceworkUnit,
  type WageFormula,
  type DryingRateMap,
  type ITeamLeaderSettings,
  type ITeamLeaderMember,
  type ITeamLeaderRoleSetting,
} from '@/data/stagePiecework';
import {
  applyExclusiveRoleChange,
  resolveLeaderRoleConflicts,
  type ILeaderRoleConflict,
} from '@/services/leaderRoleResolve';
import {
  detectTemporaryLeaderConflicts,
  detectTemporaryPieceConflicts,
  loadTemporaryLeaderSettings,
  makeTemporaryLeaderId,
  saveTemporaryLeaderSettings,
  temporaryRoleLabel,
  type ITemporaryLeaderConflict,
  type ITemporaryLeaderEntry,
  type ITemporaryLeaderSettings,
  type ITemporaryPieceConflictItem,
  type TemporaryLeaderRole,
} from '@/services/temporaryLeader';
import { loadDutyRanges } from '@/services/dutyRanges';
import { PRODUCTION_STAGES } from '@/services/performanceSettings';
import { useAppData } from '@/components/Layout';
import {
  loadStagePieceworkNames,
  saveStagePieceworkNames,
  clearStagePieceworkNames,
  useStagePieceworkNames,
  type StagePieceworkNames,
} from '@/services/stagePieceworkNames';
import {
  buildPositionNameOptions,
  filterPositionNameOptions,
  isPositionInArchive,
  type IPositionNameOption,
} from '@/services/positionNameOptions';

interface PositionPriceSettingsProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  prices: StagePositionPrices;
  onSave: (prices: StagePositionPrices) => void;
  /** 当前工资公式版本（v1 维持旧公式 / v2 新公式） */
  wageFormula?: WageFormula;
  /** 切换工资公式版本（页面级持久化 + 历史记录全量重算） */
  onWageFormulaChange?: (formula: WageFormula) => void;
  /**
   * 已有计件数据的月份（`YYYY-MM`，2026-12-06 新增）
   *
   * 保存某月单价时，会先把这些「已经发生过的月份」按其当前生效单价钉成快照，
   * 保证本次保存不会连带改变历史月份的核算单价。
   */
  recordMonthKeys?: string[];
  /**
   * 某月岗位设置保存后，回填该月历史记录的岗位名称（2026-12-15 双向查补）
   *
   * 传入保存前（改名前）与保存后（改名后）的配置：
   *  - 同 id 岗位改名 → 历史记录旧岗位名同步为新岗位名；
   *  - 历史记录岗位名为空/失效 → 按岗位「默认人员」名单补全。
   * 返回补全条数，用于保存成功提示。
   */
  onBackfillMonthRecords?: (payload: {
    monthKey: string;
    before: StagePositionPrices;
    after: StagePositionPrices;
  }) => { updated: number; skipped: number } | void;
}

/** 本地月份字符串 YYYY-MM */
function currentMonthStr(): string {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * 临时班/组长编辑草稿（2026-12-07）
 *
 * 系数在输入框里保持字符串，避免输入「1.2」过程中被数字转换吞掉小数点；
 * 保存时再转成 number 并做 > 0 校验。
 */
interface ITemporaryLeaderDraftEntry {
  id: string;
  name: string;
  department: string;
  startDate: string;
  endDate: string;
  coefficient: string;
}

interface ITemporaryLeaderDraft {
  monitor: ITemporaryLeaderDraftEntry[];
  groupLeader: ITemporaryLeaderDraftEntry[];
  /** 四阶段临时任职基数是否包含下架机（默认 true） */
  includeDownMachineAvg: boolean;
}

function toTemporaryLeaderDraft(settings: ITemporaryLeaderSettings): ITemporaryLeaderDraft {
  const map = (list: ITemporaryLeaderEntry[]): ITemporaryLeaderDraftEntry[] =>
    list.map(e => ({ ...e, coefficient: String(e.coefficient) }));
  return {
    monitor: map(settings.monitor),
    groupLeader: map(settings.groupLeader),
    includeDownMachineAvg: settings.includeDownMachineAvg !== false,
  };
}

function fromTemporaryLeaderDraft(draft: ITemporaryLeaderDraft): ITemporaryLeaderSettings {
  const map = (list: ITemporaryLeaderDraftEntry[]): ITemporaryLeaderEntry[] =>
    list.map(e => {
      const num = parseFloat(e.coefficient);
      return {
        id: e.id,
        name: e.name.trim(),
        department: e.department,
        startDate: e.startDate,
        endDate: e.endDate,
        coefficient: Number.isFinite(num) && num > 0 ? num : 1,
      };
    });
  return {
    monitor: map(draft.monitor),
    groupLeader: map(draft.groupLeader),
    includeDownMachineAvg: draft.includeDownMachineAvg,
  };
}

/** 保存前的基础校验（缺姓名 / 部门 / 日期 / 系数） */
function validateTemporaryLeaderDraft(draft: ITemporaryLeaderDraft): string[] {
  const errors: string[] = [];
  const roles: Array<[TemporaryLeaderRole, ITemporaryLeaderDraftEntry[]]> = [
    ['monitor', draft.monitor],
    ['groupLeader', draft.groupLeader],
  ];
  for (const [role, list] of roles) {
    const roleLabel = temporaryRoleLabel(role);
    for (const e of list) {
      const name = e.name.trim();
      if (!name) { errors.push(`【${roleLabel}】有未填写姓名的记录`); continue; }
      if (!e.department) errors.push(`【${roleLabel}】${name}：未选择临时部门`);
      if (!e.startDate || !e.endDate) errors.push(`【${roleLabel}】${name}：起止时间未填写完整`);
      else if (e.startDate > e.endDate) errors.push(`【${roleLabel}】${name}：开始日期晚于结束日期`);
      const num = parseFloat(e.coefficient);
      if (!Number.isFinite(num) || num <= 0) errors.push(`【${roleLabel}】${name}：系数必须大于 0`);
    }
  }
  return errors;
}

export default function PositionPriceSettings({
  open,
  onOpenChange,
  prices,
  onSave,
  wageFormula = 'v2',
  onWageFormulaChange,
  recordMonthKeys,
  onBackfillMonthRecords,
}: PositionPriceSettingsProps) {
  const { employees } = useAppData();
  const [form, setForm] = useState<StagePositionPrices>(() => ({
    ...prices,
  }));

  /**
   * 单价保存月份（2026-12-06 新增）
   *
   * 单价按「月份」版本化：保存时写入所选月份的快照；核算某月时优先取该月快照，
   * 因此重新设置单价不会回头改变上个月已经核算的金额。
   */
  const [priceMonth, setPriceMonth] = useState<string>(() => currentPositionPriceMonthKey());
  /** 所选月份「保存前」的生效单价（用于计算本次删除了哪些岗位） */
  const [monthBase, setMonthBase] = useState<StagePositionPrices>(() => prices);

  // 2026-11-12：全量分区（内置 + 自定义）——弹窗每次打开时读取一次
  const allConfigs = useMemo(() => getAllStagePieceworkConfigs(), [open]);

  useEffect(() => {
    if (open) {
      // 打开时默认定位「当月」，并载入该月已保存的单价（无快照则沿用更早月份/旧配置）
      const mo = currentPositionPriceMonthKey();
      setPriceMonth(mo);
      const loaded: StagePositionPrices = JSON.parse(JSON.stringify(loadPositionPrices(mo)));
      setMonthBase(loaded);
      // 自定义分区可能还没有任何岗位 → 补空数组，保证可直接「添加岗位」
      for (const cfg of allConfigs) {
        if (!Array.isArray(loaded[cfg.key])) loaded[cfg.key] = [];
      }
      setForm(loaded);
    }
  }, [open, prices, allConfigs]);

  /** 切换「保存月份」：载入该月已保存的单价（未保存过则沿用更早月份） */
  const handlePriceMonthChange = (v: string) => {
    if (!v) return;
    setPriceMonth(v);
    const loaded: StagePositionPrices = JSON.parse(JSON.stringify(loadPositionPrices(v)));
    setMonthBase(loaded);
    for (const cfg of allConfigs) {
      if (!Array.isArray(loaded[cfg.key])) loaded[cfg.key] = [];
    }
    setForm(loaded);
  };

  /** 该月是否已有单价快照（底部提示用） */
  const monthHasSnapshot = useMemo(
    () => Boolean(loadMonthPositionPrices()[priceMonth]),
    [priceMonth, open],
  );

  /**
   * 渲染与保存统一使用的配置表（2026-11-13 修复「新增自定义分区后整页报错」）
   *
   * 根因：`allConfigs` 在渲染阶段就已包含新加的自定义分区 key，而 `form` 的空数组补全
   * 发生在 effect 里（晚于渲染）。`open` 由 false→true 的那一次渲染中，
   * 直接 `form[cfg.key].length` 就是对 undefined 取 length →
   * "Cannot read properties of undefined (reading 'length')"，整页落进 ErrorBoundary。
   * 内置 6 个分区因 DEFAULT_POSITION_PRICES 恒有值才没暴露。
   *
   * 因此：任何按分区 key 取值的地方都必须走 safeForm，不要再用裸 form[cfg.key]。
   */
  const safeForm = useMemo<StagePositionPrices>(
    () => fillMissingStagePrices(form, allConfigs.map(cfg => cfg.key)),
    [form, allConfigs],
  );

  // 默认人员候选：排除已离职人员（无 resignationDate 视为在职）
  const employeeNames = useMemo(
    () => employees.filter(e => !e.resignationDate).map(e => e.name).filter(Boolean),
    [employees],
  );

  /**
   * 岗位名称候选池（2026-10-29 新增）：主来源 = 人员档案「职位/岗位」，
   * 并并入各阶段已配置岗位名（保证历史/自定义岗位仍可选回）。
   * 纯函数实现见 services/positionNameOptions.ts（有 QA 覆盖）。
   */
  const positionOptions = useMemo<IPositionNameOption[]>(
    () => buildPositionNameOptions(employees, form),
    [employees, form],
  );

  // ===== 当月综合烘干率（监测看板-鹿茸菇烘干入库计算用） =====
  const [rateMonth, setRateMonth] = useState<string>(() => currentMonthStr());
  const [rateInput, setRateInput] = useState<string>('');

  // 打开弹窗时：月份默认当月，回填当月已填写的烘干率（取该月最大 day 的值，未填写则留空）
  useEffect(() => {
    if (open) {
      const mo = currentMonthStr();
      setRateMonth(mo);
      const [y, m] = mo.split('-').map(Number);
      const v = getStoredMonthDryingRate(loadDryingRates(), y, m);
      setRateInput(typeof v === 'number' ? String(v) : '');
    }
  }, [open]);

  /**
   * 立即持久化某月综合烘干率（空字符串表示清除该月填写值）。
   * 以该月 1 日 key 代表当月值（存储结构不变）；写入前先清除该月所有历史按日 key，
   * 避免遗留 key（如历史 `2026-9-19`）因「同月取最大 day」覆盖新值导致「改完不生效」。
   */
  const persistRate = (monthStr: string, raw: string) => {
    const [y, m] = monthStr.split('-').map(Number);
    if (!y || !m) return;
    const next: DryingRateMap = { ...loadDryingRates() };
    const prefix = `${y}-${m}-`;
    for (const k of Object.keys(next)) {
      if (k.startsWith(prefix)) delete next[k];
    }
    const trimmed = raw.trim();
    if (trimmed !== '') {
      const num = Number(trimmed);
      if (!isFinite(num) || num < 0) return;
      next[makeDryingRateKey(y, m, 1)] = Number(num.toFixed(2));
    }
    saveDryingRates(next);
  };

  /** 烘干率输入：只允许数字与一个小数点，最多保留 2 位小数 */
  const handleRateInputChange = (v: string) => {
    if (v === '') {
      setRateInput('');
      persistRate(rateMonth, '');
      return;
    }
    if (!/^\d{0,7}(\.\d{0,2})?$/.test(v)) return;
    setRateInput(v);
    persistRate(rateMonth, v);
  };

  /** 切换烘干率月份：回填该月已填写值（取最大 day，未填写则留空） */
  const handleRateMonthChange = (v: string) => {
    setRateMonth(v);
    if (!v) return;
    const [y, m] = v.split('-').map(Number);
    const val = getStoredMonthDryingRate(loadDryingRates(), y, m);
    setRateInput(typeof val === 'number' ? String(val) : '');
  };

  const handleAddRow = (stageKey: StageKey) => {
    setForm(prev => ({
      ...prev,
      [stageKey]: [
        ...(prev[stageKey] || []),
        {
          id: `pos-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: '',
          price: 0,
          unit: '袋' as PieceworkUnit,
          defaultWorkers: [],
        },
      ],
    }));
  };

  const handleDeleteRow = (stageKey: StageKey, id: string) => {
    setForm(prev => ({
      ...prev,
      [stageKey]: (prev[stageKey] || []).filter(p => p.id !== id),
    }));
  };

  const handleUpdateRow = (stageKey: StageKey, id: string, field: keyof IPositionPrice, value: string | number | string[] | boolean) => {
    setForm(prev => ({
      ...prev,
      [stageKey]: (prev[stageKey] || []).map(p =>
        p.id === id ? { ...p, [field]: value } : p
      ),
    }));
  };

  /** 切换一岗多人启用状态 */
  const handleToggleMulti = (stageKey: StageKey, id: string, enabled: boolean) => {
    setForm(prev => ({
      ...prev,
      [stageKey]: (prev[stageKey] || []).map(p =>
        p.id === id
          ? { ...p, multiHeadcount: enabled ? (p.multiHeadcount && p.multiHeadcount >= 2 ? p.multiHeadcount : 3) : undefined }
          : p,
      ),
    }));
  };

  const handleSave = () => {
    // 校验：岗位名不能为空
    for (const cfg of allConfigs) {
      for (const p of safeForm[cfg.key]) {
        if (!p.name.trim()) {
          toast.error(`${cfg.label}中存在未填写岗位名称的行`);
          return;
        }
      }
    }
    // 2026-10-21：计件绩效归一为整数（默认 0），避免手输小数/负数落到总工资核算
    const normalized: StagePositionPrices = {} as StagePositionPrices;
    for (const cfg of allConfigs) {
      normalized[cfg.key] = safeForm[cfg.key].map(p => ({ ...p, perfBonus: parsePerfBonus(p.perfBonus) }));
    }
    /**
     * 2026-10-25 修复「删除岗位无法保留」：
     * 记录本次被删除的岗位名（各阶段），加载时据此剔除；
     * 同名岗位被重新添加回来时，同步从「已删除」中移除。
     * 2026-12-06：基线改为「所选月份的保存前配置」，避免按历史月份保存时误判删除。
     */
    const removed = loadRemovedPositions();
    const nextRemoved: PositionRemovedStore = { ...removed };
    for (const cfg of allConfigs) {
      const before = new Set((monthBase[cfg.key] || []).map(p => (p.name || '').trim()).filter(Boolean));
      const after = new Set(normalized[cfg.key].map(p => (p.name || '').trim()).filter(Boolean));
      const cur = new Set(nextRemoved[cfg.key] || []);
      let dirty = false;
      for (const name of before) {
        if (!after.has(name) && !cur.has(name)) { cur.add(name); dirty = true; }
      }
      for (const name of after) {
        if (!before.has(name) && cur.has(name)) { cur.delete(name); dirty = true; }
      }
      if (dirty || cur.size > 0) nextRemoved[cfg.key] = Array.from(cur);
    }
    const curKey = currentPositionPriceMonthKey();
    const monthKey = priceMonth || curKey;
    const isCurrentOrFuture = monthKey >= curKey;
    const nowIso = new Date().toISOString();

    /**
     * 2026-12-06：单价按月版本化保存
     *  ① 先把「已经发生过、且还没有快照」的月份按当前生效单价钉住，
     *     这样本次修改不会连带改变历史月份的核算单价；
     *  ② 再把本次编辑写入所选月份的快照；
     *  ③ 只有保存到「当月或未来月份」时才同步全局「当前生效」配置，
     *     保存历史月份时当前页面单价保持不变。
     */
    const store: Record<string, IMonthPositionPrices> = { ...loadMonthPositionPrices() };
    const pinMonths = new Set<string>();
    for (const mk of recordMonthKeys || []) {
      if (/^\d{4}-\d{2}$/.test(mk) && mk < curKey) pinMonths.add(mk);
    }
    // 保存的是「非当月」月份时，把当月口径也钉住，避免当月跟着跳成该月份（或未来月份）的单价
    if (monthKey !== curKey) pinMonths.add(curKey);
    for (const mk of pinMonths) {
      if (store[mk]) continue;
      store[mk] = { prices: loadPositionPrices(mk), removed: loadRemovedPositions(), savedAt: nowIso };
    }
    store[monthKey] = { prices: normalized, removed: nextRemoved, savedAt: nowIso };
    saveMonthPositionPrices(store);

    if (isCurrentOrFuture) {
      saveRemovedPositions(nextRemoved);
      onSave(normalized);
    } else {
      // 只影响所选历史月份：不写全局配置，也不改动当前生效单价
      onSave(loadPositionPrices(curKey));
    }
    /**
     * 2026-12-15 岗位名双向查补：保存后按「改名前配置 → 改名后配置」回填所选月份的历史记录岗位名，
     * 补全后这些行才能按新岗位单价正常计算工资。
     */
    let backfillUpdated = 0;
    try {
      const res = onBackfillMonthRecords?.({ monthKey, before: monthBase, after: normalized });
      if (res && typeof res.updated === 'number') backfillUpdated = res.updated;
    } catch (err) {
      console.error('[PositionPriceSettings] 岗位名称查补失败:', err);
    }

    toast.success(
      `${monthKey} 的岗位/单价设置已保存`
      + (backfillUpdated > 0 ? `，已同步/补全 ${backfillUpdated} 条历史记录的岗位名称并重算工资` : ''),
    );
    onOpenChange(false);
  };

  // ===== 分区名称自定义（2026-09-29）：前段/后段子页卡显示名称 =====
  const { displayName: stageDisplayName } = useStagePieceworkNames();
  const [namesForm, setNamesForm] = useState<StagePieceworkNames>({});
  useEffect(() => {
    if (open) setNamesForm(loadStagePieceworkNames());
  }, [open]);

  /** 修改分区名称：即时持久化（失焦时），留空 = 恢复该分区默认名 */
  const handleNameBlur = (key: StageKey) => {
    saveStagePieceworkNames(namesForm);
    const prev = loadStagePieceworkNames()[key] ?? '';
    const next = namesForm[key]?.trim() ?? '';
    if (prev !== next) {
      toast.success(`分区名称已更新${next ? '' : '（已恢复默认）'}：${stageDisplayName(key)}`);
    }
  };

  /** 一键恢复全部默认分区名称 */
  const handleResetNames = () => {
    clearStagePieceworkNames();
    setNamesForm({});
    toast.success('分区名称已恢复默认');
  };

  // ===== 班/组长设置（2026-10-14 升级）：班长 / 小组长 两套名单 + 两个系数（global，改完即生效） =====
  const [leaderSettings, setLeaderSettings] = useState<ITeamLeaderSettings>(() => loadTeamLeaderSettings());
  /**
   * 员工绩效设置（2026-11-27 新增）：姓名 + 每日绩效金额（元/天）。
   * 改完即生效，合计进「总工资核算 → 计件绩效」列。
   */
  const [employeePerf, setEmployeePerf] = useState<IEmployeePerfSetting[]>(() => loadEmployeePerfSettings());
  /** 员工绩效设置默认收起（2026-12-07 用户口径：此项可收起/展开，默认收起） */
  const [employeePerfCollapsed, setEmployeePerfCollapsed] = useState(true);
  const handleEmployeePerfChange = (next: IEmployeePerfSetting[]) => {
    setEmployeePerf(next);
    saveEmployeePerfSettings(next);
  };
  const [monitorCoefInput, setMonitorCoefInput] = useState<string>('');
  const [groupCoefInput, setGroupCoefInput] = useState<string>('');
  /**
   * 角色冲突清单（2026-11-24）：某人同时在「班长」「小组长」两个名单里。
   * 计算层已按唯一角色出数（不会两行、不会叠加金额），这里只做提示与一键修正。
   */
  const [roleConflicts, setRoleConflicts] = useState<ILeaderRoleConflict[]>([]);
  /** 临时班/组长草稿（2026-12-07）：点「保存临时任职」时才落库，保存前做逻辑冲突拦截 */
  const [tempLeaderDraft, setTempLeaderDraft] = useState<ITemporaryLeaderDraft>(
    () => toTemporaryLeaderDraft(loadTemporaryLeaderSettings()),
  );
  const [tempLeaderConflicts, setTempLeaderConflicts] = useState<ITemporaryLeaderConflict[]>([]);
  /**
   * 2026-12-09（用户定案）：临时任职期间「本人又在原部门有计件」的日期。
   *
   * 口径 = 原部门计件 与 临时任职只能保持一个，冲突时**原部门计件优先**。
   * 这类冲突只做提示，不阻止保存（数据已经发生，按原部门计件结算即可）。
   */
  const [tempPieceConflicts, setTempPieceConflicts] = useState<ITemporaryPieceConflictItem[]>([]);
  useEffect(() => {
    if (open) {
      const s = loadTeamLeaderSettings();
      setLeaderSettings(s);
      setRoleConflicts(resolveLeaderRoleConflicts(s, employees).conflicts);
      setMonitorCoefInput(String(s.monitor.coefficient));
      setGroupCoefInput(String(s.groupLeader.coefficient));
      setTempLeaderDraft(toTemporaryLeaderDraft(loadTemporaryLeaderSettings()));
      setTempLeaderConflicts([]);
      // 2026-12-19：员工绩效设置也参与备份还原，打开时重载避免旧内存态显示/回写
      setEmployeePerf(loadEmployeePerfSettings());
    }
  }, [open, employees]);

  /** 持久化班/组长设置（改完即生效，无需点保存） */
  const persistLeaderSettings = (next: ITeamLeaderSettings) => {
    setLeaderSettings(next);
    saveTeamLeaderSettings(next);
  };
  /** 修改某个角色的系数（班长 / 小组长独立） */
  const handleRoleCoefChange = (role: 'monitor' | 'groupLeader', v: string) => {
    if (role === 'monitor') setMonitorCoefInput(v);
    else setGroupCoefInput(v);
    const num = parseFloat(v);
    if (Number.isFinite(num) && num > 0) {
      persistLeaderSettings({ ...leaderSettings, [role]: { ...leaderSettings[role], coefficient: num } });
    }
  };
  /**
   * 2026-12-05 用户开关：鲜菇采收班/组长基数「包含 / 不包含下架平均值」
   *
   * 只对鲜菇采收（四阶段）生效：包含 =（采收人均 + 下架机人均）÷ 2；
   * 不包含 = 只取采收当日人均。班长 / 小组长各自独立，其它阶段不受影响。
   */
  const handleRoleIncludeDownChange = (role: 'monitor' | 'groupLeader', include: boolean) => {
    persistLeaderSettings({
      ...leaderSettings,
      [role]: { ...leaderSettings[role], includeDownMachineAvg: include },
    });
    toast.success(
      `「${role === 'monitor' ? '班长' : '小组长'}」鲜菇采收基数已设为：${include ? '包含' : '不包含'}下架平均值`,
    );
  };

  /**
   * 修改某个角色的人员名单（2026-11-24 起一人只能担任一个角色）
   *
   * 把某人加进「班长」会自动从「小组长」名单移除（反之亦然），
   * 否则预览表会出现两行同名、总工资会把两份系数金额叠加。
   */
  const handleRoleLeadersChange = (
    role: 'monitor' | 'groupLeader',
    v: string[],
    members?: ITeamLeaderMember[],
  ) => {
    const { settings: next, removedFromOther } = applyExclusiveRoleChange(leaderSettings, role, v, members);
    persistLeaderSettings(next);
    if (removedFromOther.length > 0) {
      const roleLabel = role === 'monitor' ? '班长' : '小组长';
      const otherLabel = role === 'monitor' ? '小组长' : '班长';
      toast.info(`${removedFromOther.join('、')} 已从「${otherLabel}」名单移除（一人只能担任一个角色，现为「${roleLabel}」）`);
    }
    setRoleConflicts(resolveLeaderRoleConflicts(next, employees).conflicts);
  };

  /** 按建议一键修正历史冲突名单（写回存储） */
  const handleFixRoleConflicts = () => {
    const resolved = resolveLeaderRoleConflicts(leaderSettings, employees);
    if (resolved.conflicts.length === 0) return;
    persistLeaderSettings(resolved.settings);
    setRoleConflicts([]);
    toast.success(
      `已修正 ${resolved.conflicts.length} 人的角色冲突：` +
      resolved.conflicts.map(c => `${c.name}→${c.kept === 'monitor' ? '班长' : '小组长'}`).join('、'),
    );
  };

  /**
   * ===== 临时班/组长（2026-12-07 新增）=====
   *
   * 与上方「班/组长设置」并存：固定名单 + 逐人班组长日期保持原逻辑不变。
   * 临时任职保存前会检查「同人同时段多角色 / 重复计酬 / 与固定班组长叠加」，
   * 命中即显示【逻辑冲突】并阻止保存。
   */
  const temporaryDepartmentOptions = useMemo(() => [...PRODUCTION_STAGES], []);
  const changeTempLeaderDraft = (next: ITemporaryLeaderDraft) => {
    setTempLeaderDraft(next);
    setTempLeaderConflicts([]);
    setTempPieceConflicts([]);
  };
  const handleSaveTemporaryLeaders = () => {
    const errors = validateTemporaryLeaderDraft(tempLeaderDraft);
    if (errors.length > 0) {
      toast.error(errors[0]);
      setTempLeaderConflicts([]);
      return;
    }
    const settings = fromTemporaryLeaderDraft(tempLeaderDraft);
    const conflicts = detectTemporaryLeaderConflicts({
      settings,
      teamLeader: leaderSettings,
      dutyRanges: loadDutyRanges(),
    });
    if (conflicts.length > 0) {
      setTempLeaderConflicts(conflicts);
      toast.error(`【逻辑冲突】发现 ${conflicts.length} 项冲突，临时任职未保存`);
      return;
    }
    saveTemporaryLeaderSettings(settings);
    setTempLeaderConflicts([]);
    /**
     * 2026-12-09：检查「任职期间又在原部门干了活」的日期。
     * 这类冲突不影响保存（原部门计件优先，临时任职当日作废），只提示用户去核对。
     */
    let pieces: ITemporaryPieceConflictItem[] = [];
    try {
      pieces = detectTemporaryPieceConflicts({ settings, records: loadStagePieceworkRecords() as never });
    } catch {
      pieces = [];
    }
    setTempPieceConflicts(pieces);
    if (pieces.length > 0) {
      toast.warning(
        `已保存，但发现 ${pieces.length} 天与原部门计件冲突：那些天按原部门计件计发，临时任职不生效`,
      );
    } else {
      toast.success('临时班/组长任职已保存，工资核算将按新口径重算');
    }
  };

  /**
   * 四阶段临时任职基数开关：是否包含下架机操作员人均（2026-12-07）。
   *
   * 与上方固定班/组长的两个「包含下架平均值」开关相互独立；
   * 即时持久化（沿用现有开关的交互），已保存的临时任职条目不受影响，仅更新工资基数口径。
   */
  const handleTempIncludeDownChange = (checked: boolean) => {
    setTempLeaderDraft(prev => ({ ...prev, includeDownMachineAvg: checked }));
    setTempLeaderConflicts([]);
    const saved = loadTemporaryLeaderSettings();
    saveTemporaryLeaderSettings({ ...saved, includeDownMachineAvg: checked });
    toast.success(`临时班/组长四阶段人均已设为：${checked ? '包含' : '不包含'}下架机`);
  };

  // ===== 阶段计件卡片收起/展开（2026-09-29）：仅影响显示，不影响任何数据与保存逻辑 =====
  // 2026-11-06：默认全部收起（弹窗一打开只看到 6 个阶段标题行，避免长列表滚动）
  const allCollapsed = () => new Set<StageKey>(allConfigs.map(c => c.key));
  const [collapsedStages, setCollapsedStages] = useState<Set<StageKey>>(allCollapsed);
  /** 每次打开弹窗都恢复「全部收起」的初始态，不保留上次的展开状态 */
  useEffect(() => {
    if (open) setCollapsedStages(allCollapsed());
  }, [open]);
  /**
   * 2026-12-09：打开弹窗时先扫一遍已保存的临时任职 ——
   * 只要任职期间本人在原部门还有计件记录，就在面板上提示（原部门计件优先）。
   */
  useEffect(() => {
    if (!open) return;
    try {
      const saved = loadTemporaryLeaderSettings();
      setTempPieceConflicts(
        detectTemporaryPieceConflicts({ settings: saved, records: loadStagePieceworkRecords() as never }),
      );
    } catch {
      setTempPieceConflicts([]);
    }
  }, [open]);
  /** 员工绩效设置同样每次打开默认收起（2026-12-07 用户口径） */
  useEffect(() => {
    if (open) setEmployeePerfCollapsed(true);
  }, [open]);
  const toggleStageCollapsed = (key: StageKey) => {
    setCollapsedStages(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[960px] max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>岗位/单价/规格设置</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* 2026-10-29：岗位名称改为「输入 + 档案岗位选择」，避免与人员档案写法不一致导致工资算不出来 */}
          <p className="text-2xs text-muted-foreground">
            岗位名称支持<b className="text-foreground">直接输入或从人员档案「职位/岗位」中选择</b>（输入即模糊搜索；带琥珀色边框表示档案中无此岗位）。
            总工资核算的「计件绩效」与阶段计件工资均按岗位名称匹配人员档案，建议统一从候选里选，避免出现「铲车工 / 铲车司机」这类写法不一致导致漏算。
          </p>
          {/* 顶部两栏：左侧=当月综合烘干率；右侧=工资公式生效范围开关 */}
          <div className="grid grid-cols-1 md:grid-cols-[300px_1fr] gap-3 items-start">
            {/* 当月综合烘干率（监测看板-鹿茸菇烘干/入库计算用） */}
            <div className="rounded-lg border border-border p-3 space-y-2">
              <h4 className="text-sm font-semibold text-foreground">当月综合烘干率</h4>
              <div className="flex items-center gap-2">
                <input
                  type="month"
                  value={rateMonth}
                  onChange={e => handleRateMonthChange(e.target.value)}
                  className="h-7 px-2 text-xs border border-border rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                  title="选择要填写烘干率的月份（默认当月）"
                />
              </div>
              <div className="flex items-center gap-1">
                <Input
                  type="text"
                  inputMode="decimal"
                  value={rateInput}
                  onChange={e => handleRateInputChange(e.target.value)}
                  className="h-7 text-xs w-24"
                  placeholder="如 11.29"
                  title="只能填写数字，最多保留 2 位小数；填写 11.29 表示 11.29%"
                />
                <span className="text-xs text-muted-foreground">%</span>
              </div>
              <p className="text-2xs text-muted-foreground">
                用于监测看板「鹿茸菇烘干入库」：烘干入库量 = 当月鲜菇采收产量 × 当月综合烘干率（当月未填写时沿用最近一次填写月份的值，从未填写时按默认烘干率 11.29% 计）。
                改完即生效（无需点保存）。本设置随「上传数据」同步到服务器，换设备登录后下载即可恢复。
              </p>
            </div>

            {/* F2：工资公式生效范围开关（维持旧公式 / 新公式，切换即对历史记录全量重算） */}
            <div className="rounded-lg border border-border p-3 space-y-2">
            <h4 className="text-sm font-semibold text-foreground">工资公式（一岗多人岗位）</h4>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => wageFormula !== 'v1' && onWageFormulaChange?.('v1')}
                className={`h-7 px-3 rounded-md text-xs border transition-colors ${
                  wageFormula === 'v1'
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'text-muted-foreground hover:bg-muted border-border'
                }`}
              >
                维持旧公式
              </button>
              <button
                type="button"
                onClick={() => wageFormula !== 'v2' && onWageFormulaChange?.('v2')}
                className={`h-7 px-3 rounded-md text-xs border transition-colors ${
                  wageFormula === 'v2'
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'text-muted-foreground hover:bg-muted border-border'
                }`}
              >
                新公式
              </button>
              <span className="text-2xs text-muted-foreground">
                {wageFormula === 'v2'
                  ? '新公式：每人工资 = 产量 × 岗位单价 ÷ 当日实际出勤人数（总额守恒，由出勤人员均摊）'
                  : '旧公式：单人单价 = 岗位单价 × 配置人数 ÷ 当日实际出勤人数'}
              </span>
            </div>
            <p className="text-2xs text-muted-foreground">
              切换公式后，历史所有一岗多人岗位工资记录将按所选公式全量重算（可来回切换，重算幂等）。
              仅对启用「一岗多人」并配置人数的岗位生效。
            </p>
            </div>
          </div>

          {/* 分区名称自定义（2026-09-29）：前段/后段子页卡显示名称，失焦即时生效，留空恢复默认 */}
          <div className="rounded-lg border border-border p-3 space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-foreground">分区名称自定义</h4>
              <Button variant="ghost" size="sm" className="h-6 text-xs" onClick={handleResetNames}>
                恢复默认
              </Button>
            </div>
            <p className="text-2xs text-muted-foreground">
              修改「前段/后段」分页分区（页卡）的显示名称，失焦后立即生效，并同步到月度计件预览总表、监测看板部门名称与导出标题；
              留空显示默认名称。本设置随「上传数据 / 备份包」同步。
            </p>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
              {allConfigs.map(cfg => (
                <div key={cfg.key} className="space-y-1">
                  <label className="text-2xs text-muted-foreground block">
                    {cfg.section === 'front' ? '前段' : '后段'} · {cfg.label}
                  </label>
                  <Input
                    value={namesForm[cfg.key] ?? ''}
                    onChange={e => setNamesForm(prev => ({ ...prev, [cfg.key]: e.target.value }))}
                    onBlur={() => handleNameBlur(cfg.key)}
                    className="h-7 text-xs"
                    placeholder={`默认：${cfg.label}`}
                    maxLength={12}
                    title="留空显示默认名称"
                  />
                </div>
              ))}
            </div>
          </div>

          {/* 班/组长设置（2026-10-14 升级）：班长 / 小组长 两套名单 + 两个系数（global，改完即生效） */}
          <div className="rounded-lg border border-border p-3 space-y-3">
            <h4 className="text-sm font-semibold text-foreground">班/组长设置</h4>
            <p className="text-2xs text-muted-foreground">
              <b className="text-foreground">2026-12-05 开关</b>：
              班长 / 小组长各有一个「鲜菇采收基数」开关 ——
              <b className="text-foreground">包含下架平均值</b>（老口径，默认）＝（采收人均 + 下架机人均）÷ 2；
              <b className="text-foreground">不包含下架平均值</b>＝只取采收当日人均。仅四阶段生效，两者互不影响。
            </p>
            <p className="text-2xs text-muted-foreground">
              <b className="text-foreground">2026-11-25 口径</b>：
              鲜菇采收「组长当日计件金额 =（鲜菇采收人均 + 采收下架人均）÷ 2 × 组长系数」；
              「班长当日计件金额 =（鲜菇采收人均 + 采收下架人均）÷ 2 × 班长系数」（两者各自乘系数，不叠加）。
              其它阶段同样口径，只是基数只取本阶段当日计件人均。前提是本人当日出勤/半天（否则当日为 0）。
              两者工资在「总工资核算」中并入「计件工资（元）」列，并在各阶段「月度计件预览总表」表尾追加显示。
              名单支持<b className="text-foreground">逐人系数</b>（一行一位：姓名 + 系数，可自行增加/删除），
              系数留空则用该角色的基准系数。本设置随「上传数据 / 备份包」同步。
            </p>
            <p className="text-2xs text-muted-foreground">
              <b className="text-foreground">不参与工资核算（2026-10-24 新增，岗位表内可单选/多选）</b>：
              勾选 <b className="text-foreground">①平均值</b> → 该岗位人员当日计件工资不计入班组长/小组长平均日工资（分子与分母都排除）；
              勾选 <b className="text-foreground">②计件工资</b> → 该岗位人员计件工资恒为 0。
              两者都只影响工资核算，产量与记录照常在「数据记录 / 监测看板」展示。后段鲜菇采收还可按「组别配置」整组设置同一口径。
            </p>
            {/* 角色冲突提示（2026-11-24）：一人只能担任一个角色，计算层已按唯一角色出数 */}
            {roleConflicts.length > 0 && (
              <div className="rounded-md border border-warning/25 bg-warning/10 px-2.5 py-2 space-y-1">
                <p className="text-2xs font-semibold text-warning">
                  检测到角色冲突（一人只能担任一个角色）
                </p>
                <ul className="list-disc pl-4 text-2xs text-warning space-y-0.5">
                  {roleConflicts.map(c => (
                    <li key={c.name}>
                      <b>{c.name}</b> 同时出现在「班长」和「小组长」名单，当前按
                      「{c.kept === 'monitor' ? '班长' : '小组长'}」计算（{c.reason}）
                    </li>
                  ))}
                </ul>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-6 text-2xs border-warning/25 text-warning hover:bg-warning/15"
                  onClick={handleFixRoleConflicts}
                >
                  按建议修正名单
                </Button>
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-md border border-border p-2 space-y-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold">班长</span>
                  <span className="text-2xs text-muted-foreground">系数：</span>
                  <Input
                    type="text"
                    inputMode="decimal"
                    value={monitorCoefInput}
                    onChange={e => handleRoleCoefChange('monitor', e.target.value)}
                    className="h-7 text-xs w-20"
                    placeholder="1.1"
                    title="只能填写大于 0 的数字，最多保留 4 位小数"
                  />
                </div>
                {/* 2026-12-05 用户开关：鲜菇采收基数是否并入下架平均值（仅四阶段生效） */}
                <div
                  className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/40 px-2 py-1"
                  title="仅鲜菇采收（四阶段）生效：包含 =（当日采收人均 + 当日下架机人均）÷ 2；不包含 = 只取采收当日人均。其它阶段基数只算本阶段，不受本开关影响"
                >
                  <span className="text-2xs text-muted-foreground">鲜菇采收基数</span>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <Switch
                      checked={leaderSettings.monitor.includeDownMachineAvg !== false}
                      onCheckedChange={v => handleRoleIncludeDownChange('monitor', v)}
                    />
                    <span className={cn(
                      'text-2xs',
                      leaderSettings.monitor.includeDownMachineAvg !== false ? 'text-foreground' : 'text-muted-foreground',
                    )}>
                      {leaderSettings.monitor.includeDownMachineAvg !== false ? '包含下架平均值' : '不包含下架平均值'}
                    </span>
                  </label>
                </div>
                <LeaderMembersEditor
                  role="monitor"
                  label="班长"
                  value={leaderSettings.monitor}
                  employeeNames={employeeNames}
                  onChange={({ leaders, members }) => handleRoleLeadersChange('monitor', leaders, members)}
                />
              </div>
              <div className="rounded-md border border-border p-2 space-y-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold">小组长</span>
                  <span className="text-2xs text-muted-foreground">基准系数：</span>
                  <Input
                    type="text"
                    inputMode="decimal"
                    value={groupCoefInput}
                    onChange={e => handleRoleCoefChange('groupLeader', e.target.value)}
                    className="h-7 text-xs w-20"
                    placeholder="1.1"
                    title="角色基准系数：成员没单独填系数时用它；同时作为班长公式里「× 组长系数」的那一项"
                  />
                </div>
                {/* 2026-12-05 用户开关：小组长基数「包含 / 不包含下架平均值」（仅鲜菇采收生效） */}
                <div
                  className="flex items-center justify-between gap-2 rounded-md border border-info/25 bg-info/10 px-2 py-1"
                  title="仅鲜菇采收（四阶段）生效：包含 =（当日采收人均 + 当日下架机人均）÷ 2；不包含 = 只取采收当日人均。小组长与班长各自独立设置"
                >
                  <span className="text-2xs text-info">鲜菇采收基数</span>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <Switch
                      checked={leaderSettings.groupLeader.includeDownMachineAvg !== false}
                      onCheckedChange={v => handleRoleIncludeDownChange('groupLeader', v)}
                    />
                    <span className={cn(
                      'text-2xs font-medium',
                      leaderSettings.groupLeader.includeDownMachineAvg !== false ? 'text-info' : 'text-muted-foreground',
                    )}>
                      {leaderSettings.groupLeader.includeDownMachineAvg !== false ? '包含下架平均值' : '不包含下架平均值'}
                    </span>
                  </label>
                </div>
                <LeaderMembersEditor
                  role="groupLeader"
                  label="小组长"
                  value={leaderSettings.groupLeader}
                  employeeNames={employeeNames}
                  onChange={({ leaders, members }) => handleRoleLeadersChange('groupLeader', leaders, members)}
                />
              </div>
            </div>
          </div>

          {/* 临时班/组长（2026-12-07）：与固定班/组长设置并存，保存前做逻辑冲突拦截 */}
          <div className="rounded-lg border border-border p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold text-foreground">临时班/组长（临时任职）</h4>
              <div className="flex items-center gap-3">
                <span className="text-2xs text-muted-foreground">与上方固定班/组长设置并存</span>
                <label
                  className="flex items-center gap-1.5 text-2xs text-muted-foreground cursor-pointer"
                  title="四阶段临时班长/临时组长的当日人均基数是否并入下架机操作员；默认包含，与现有班/组长口径一致"
                >
                  <Switch
                    checked={tempLeaderDraft.includeDownMachineAvg}
                    onCheckedChange={handleTempIncludeDownChange}
                  />
                  <span>{tempLeaderDraft.includeDownMachineAvg ? '四阶段人均含下架机' : '四阶段人均不含下架机'}</span>
                </label>
              </div>
            </div>
            <p className="text-2xs text-muted-foreground">
              <b className="text-foreground">2026-12-07 口径</b>：
              填写<b className="text-foreground">姓名 + 临时部门 + 起止时间 + 系数</b>。
              临时任职期间若本人出勤，当日工资 = <b className="text-foreground">临时部门当日计件人均 × 系数</b>；
              当日本人计件记录不再计入计件工资（不重复计酬）。
              保存前会检查与固定班/组长名单、逐人「班组长日期」、计时出勤日期及临时任职之间的冲突，
              命中即显示【逻辑冲突】并阻止保存。
            </p>
            {tempLeaderConflicts.length > 0 && (
              <div className="rounded-md border border-destructive/25 bg-destructive/10 px-2.5 py-2 space-y-1">
                <p className="text-2xs font-semibold text-destructive">
                  【逻辑冲突】以下临时任职与现有计算逻辑冲突，未保存：
                </p>
                <ul className="list-disc pl-4 text-2xs text-destructive space-y-0.5">
                  {tempLeaderConflicts.map(c => (
                    <li key={`${c.kind}-${c.name}-${c.target}-${c.period}`}>{c.message}</li>
                  ))}
                </ul>
              </div>
            )}
            {tempPieceConflicts.length > 0 && (
              <div className="rounded-md border border-warning/25 bg-warning/10 px-2.5 py-2 space-y-1">
                <p className="text-2xs font-semibold text-warning">
                  以下 {tempPieceConflicts.length} 天本人又在原部门有计件记录：
                  <span className="font-normal">
                    按口径「原部门计件与临时任职只取一个」，这些天<b>按原部门计件计发</b>，临时任职不生效。
                  </span>
                </p>
                <ul className="list-disc pl-4 text-2xs text-warning space-y-0.5 max-h-32 overflow-y-auto">
                  {tempPieceConflicts.slice(0, 30).map(c => (
                    <li key={`${c.role}-${c.name}-${c.date}`}>{c.message}</li>
                  ))}
                </ul>
                {tempPieceConflicts.length > 30 && (
                  <p className="text-2xs text-warning">
                    … 另有 {tempPieceConflicts.length - 30} 天未列出
                  </p>
                )}
              </div>
            )}
            <div className="space-y-2">
              <TemporaryLeaderEditor
                role="monitor"
                label="临时班长"
                entries={tempLeaderDraft.monitor}
                employeeNames={employeeNames}
                departmentOptions={temporaryDepartmentOptions}
                onChange={list => changeTempLeaderDraft({ ...tempLeaderDraft, monitor: list })}
              />
              <TemporaryLeaderEditor
                role="groupLeader"
                label="临时组长"
                entries={tempLeaderDraft.groupLeader}
                employeeNames={employeeNames}
                departmentOptions={temporaryDepartmentOptions}
                onChange={list => changeTempLeaderDraft({ ...tempLeaderDraft, groupLeader: list })}
              />
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 text-2xs"
              onClick={handleSaveTemporaryLeaders}
            >
              <Save className="size-3.5 mr-1" /> 保存临时任职
            </Button>
          </div>

          {/* 员工绩效设置（2026-11-27 新增；2026-12-07 改为三列、默认收起） */}
          <div className="rounded-lg border border-border p-3 space-y-2">
            <button
              type="button"
              className="w-full flex items-center justify-between text-left"
              onClick={() => setEmployeePerfCollapsed((v) => !v)}
              title={employeePerfCollapsed ? '点击展开员工绩效设置' : '点击收起员工绩效设置'}
            >
              <span className="flex items-center gap-2 min-w-0">
                <h4 className="text-sm font-semibold text-foreground shrink-0">员工绩效设置</h4>
                <span className="text-2xs text-muted-foreground shrink-0">
                  {employeePerf.length} 人
                </span>
              </span>
              <span className="flex items-center gap-1 shrink-0 ml-2">
                <span className="text-2xs text-muted-foreground/70">
                  {employeePerfCollapsed ? '点击展开' : '点击收起'}
                </span>
                <ChevronDown
                  className={`size-4 text-muted-foreground transition-transform ${employeePerfCollapsed ? '-rotate-90' : ''}`}
                />
              </span>
            </button>
            {!employeePerfCollapsed && (
              <>
                <p className="text-2xs text-muted-foreground">
                  <b className="text-foreground">2026-11-27 口径</b>：
                  一行一位，填「姓名 + 每日绩效金额（元/天）」。
                  当日<b className="text-foreground">有出勤记录</b>才累计；<b className="text-foreground">半天 / 请假 / 调休不计</b>；
                  当天被设为「计时日」不计，「班组长日」照常计。
                  累计金额显示在「总工资核算 → 工资核算总表 → <b className="text-foreground">计件绩效（元）</b>」列，
                  并<b className="text-foreground">替代</b>该员工的岗位计件绩效（未配置的人仍按「岗位计件绩效 × 出勤天数」计算）。
                  本设置随「上传数据 / 备份包」同步。
                </p>
                <EmployeePerfEditor
                  value={employeePerf}
                  employeeNames={employeeNames}
                  onChange={handleEmployeePerfChange}
                />
              </>
            )}
          </div>

          {allConfigs.map(cfg => (
            <div key={cfg.key} className="rounded-lg border border-border p-3 space-y-2">
              {/* 卡片标题行：点击收起/展开（仅显示层，不影响保存逻辑） */}
              <button
                type="button"
                className="w-full flex items-center justify-between text-left group"
                onClick={() => toggleStageCollapsed(cfg.key)}
                title={collapsedStages.has(cfg.key) ? '点击展开该阶段岗位列表' : '点击收起该阶段岗位列表'}
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  <h4 className="text-sm font-semibold text-foreground shrink-0">{stageDisplayName(cfg.key)}</h4>
                  <span className="text-2xs text-muted-foreground shrink-0">{safeForm[cfg.key].length} 个岗位</span>
                  {/* 收起状态下给出岗位摘要，不展开也能看清有哪些岗位 */}
                  {collapsedStages.has(cfg.key) && safeForm[cfg.key].length > 0 && (
                    <span className="text-2xs text-muted-foreground/70 truncate ml-1">
                      {safeForm[cfg.key].slice(0, 6).map(r => r.name || '未命名').join('、')}
                      {safeForm[cfg.key].length > 6 ? ' 等' : ''}
                    </span>
                  )}
                </span>
                <span className="flex items-center gap-1 shrink-0 ml-2">
                  <span className="text-2xs text-muted-foreground/70">
                    {collapsedStages.has(cfg.key) ? '点击展开' : '点击收起'}
                  </span>
                  <ChevronDown
                    className={`size-4 text-muted-foreground transition-transform ${collapsedStages.has(cfg.key) ? '-rotate-90' : ''}`}
                  />
                </span>
              </button>
              {!collapsedStages.has(cfg.key) && (
              <>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground">
                      <th className="text-left py-1 pr-2 w-10">序号</th>
                      <th
                        className="text-left py-1 pr-2"
                        title="来源：人员档案「职位/岗位」列（可模糊搜索选择）；也可直接输入自定义岗位名"
                      >
                        岗位名称
                      </th>
                      <th
                        className="text-left py-1 pr-2 w-24"
                        title="计件绩效（元/人·天）：总工资核算「计件绩效」= 本人当月总出勤天数 × 本人主岗位的本值；整数，默认 0"
                      >
                        计件绩效（元）
                      </th>
                      <th className="text-left py-1 pr-2 w-24">单价（元）</th>
                      <th className="text-left py-1 pr-2 w-24">计件单位</th>
                      <th
                        className="text-center py-1 pr-2 w-14"
                        title="①不参与班组长每日平均值工资计算：勾选后该岗位人员当日计件工资不计入班组长/小组长平均日工资的分子与分母"
                      >
                        ①平均值
                      </th>
                      <th
                        className="text-center py-1 pr-2 w-14"
                        title="②不参与本人计件工资计算：勾选后该岗位人员计件工资恒为 0，产量与记录照常保存并展示在数据记录/监测模块"
                      >
                        ②计件工资
                      </th>
                      {cfg.key === 'harvest' ? (
                        <th
                          className="text-left py-1 pr-2 w-28"
                          title="规格：1 件 = 多少 kg，仅用于折算展示，不参与工资计算"
                        >
                          规格（kg/件）
                        </th>
                      ) : (
                        <>
                          <th className="text-left py-1 pr-2 w-16 text-center" title="启用后可在「岗位固定单价」模式下按 配置人数÷实际出勤人数 动态分摊单价">一岗多人</th>
                          <th className="text-left py-1 pr-2 w-20" title="配置人数（2~10），用于岗位固定单价模式分摊计算">配置人数</th>
                          <th className="text-left py-1 pr-2">默认人员（可多人，空格/逗号分隔）</th>
                        </>
                      )}
                      <th className="w-8"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {safeForm[cfg.key].map((p, idx) => (
                      <tr key={p.id} className="border-b border-border/50">
                        <td className="py-1 pr-2 text-muted-foreground">{idx + 1}</td>
                        <td className="py-1 pr-2">
                          {cfg.key === 'harvest' ? (
                            <HarvestPositionNameCell
                              value={p.name}
                              onChange={v => handleUpdateRow(cfg.key, p.id, 'name', v)}
                              options={positionOptions}
                            />
                          ) : (
                            <PositionNameInput
                              value={p.name}
                              onChange={v => handleUpdateRow(cfg.key, p.id, 'name', v)}
                              options={positionOptions}
                            />
                          )}
                        </td>
                        <td className="py-1 pr-2">
                          <Input
                            type="number"
                            min={0}
                            step="1"
                            value={p.perfBonus ?? 0}
                            onChange={e => handleUpdateRow(cfg.key, p.id, 'perfBonus', parsePerfBonus(e.target.value))}
                            className="h-7 text-xs w-24 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                            title="计件绩效（元/人·天）：本人当月总出勤天数 × 本值，显示到总工资核算「计件绩效（元）」列；整数，默认 0"
                          />
                        </td>
                        <td className="py-1 pr-2">
                          <Input
                            type="number"
                            value={p.price}
                            onChange={e => handleUpdateRow(cfg.key, p.id, 'price', parseFloat(e.target.value) || 0)}
                            className="h-7 text-xs w-24"
                            step="0.0001"
                            title="单价保留4位小数"
                          />
                        </td>
                        <td className="py-1 pr-2">
                          {/* 2026-12-03：改为可维护自定义单位的 UnitSelectCell */}
                          <UnitSelectCell
                            value={p.unit}
                            onChange={v => handleUpdateRow(cfg.key, p.id, 'unit', v as PieceworkUnit)}
                          />
                        </td>
                        {/* 2026-10-24：不参与工资核算两项（可单选/多选） */}
                        <td className="py-1 pr-2 text-center">
                          <Checkbox
                            checked={p.excludeLeaderAvg === true}
                            onCheckedChange={v => handleUpdateRow(cfg.key, p.id, 'excludeLeaderAvg', v === true)}
                            title="①不参与班组长每日平均值工资计算：勾选后该岗位人员的当日计件工资不计入班组长/小组长平均日工资（分子与分母都排除）"
                          />
                        </td>
                        <td className="py-1 pr-2 text-center">
                          <Checkbox
                            checked={p.excludePieceWage === true}
                            onCheckedChange={v => handleUpdateRow(cfg.key, p.id, 'excludePieceWage', v === true)}
                            title="②不参与本人计件工资计算：勾选后该岗位人员计件工资恒为 0；产量与记录照常保存，仅在数据记录/监测模块展示"
                          />
                        </td>
                        {cfg.key === 'harvest' ? (
                          <td className="py-1 pr-2">
                            <div className="flex items-center gap-1">
                              <Input
                                type="text"
                                inputMode="decimal"
                                value={p.specKgPerPiece ? String(p.specKgPerPiece) : ''}
                                onChange={e => {
                                  const raw = e.target.value;
                                  if (raw !== '' && !/^\d{0,4}(\.\d{0,2})?$/.test(raw)) return;
                                  handleUpdateRow(cfg.key, p.id, 'specKgPerPiece', raw === '' ? 0 : Number(raw));
                                }}
                                onBlur={e => {
                                  const n = parseSpecKgPerPiece(e.target.value);
                                  handleUpdateRow(cfg.key, p.id, 'specKgPerPiece', n ?? 0);
                                }}
                                className="h-7 text-xs w-20"
                                placeholder="如 5"
                                title="1 件 = 多少 kg；仅用于折算展示，不参与工资计算"
                              />
                              <span className="text-2xs text-muted-foreground">kg/件</span>
                            </div>
                          </td>
                        ) : (
                          <>
                        <td className="py-1 pr-2 text-center">
                          <Checkbox
                            checked={isMultiHeadcountPosition(p)}
                            onCheckedChange={v => handleToggleMulti(cfg.key, p.id, v === true)}
                            title="启用「一岗多人」岗位固定单价（适用：装袋操作工、接种工、上架机操作工、下架机操作工、烘干包装工等多人岗位）"
                          />
                        </td>
                        <td className="py-1 pr-2">
                          <Input
                            type="number"
                            min={2}
                            max={10}
                            value={p.multiHeadcount ?? ''}
                            disabled={!isMultiHeadcountPosition(p)}
                            onChange={e => {
                              const n = parseInt(e.target.value, 10) || 0;
                              handleUpdateRow(cfg.key, p.id, 'multiHeadcount', Math.min(10, Math.max(2, n)));
                            }}
                            className="h-7 text-xs w-16 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                            placeholder="2-10"
                            title="配置人数（2~10）：单人单价 = 岗位单价 × 配置人数 ÷ 当日实际出勤人数"
                          />
                        </td>
                        <td className="py-1 pr-2">
                          <DefaultWorkersInput
                            value={p.defaultWorkers || []}
                            employeeNames={employeeNames}
                            onChange={v => handleUpdateRow(cfg.key, p.id, 'defaultWorkers', v)}
                          />
                        </td>
                          </>
                        )}
                        <td className="py-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6"
                            onClick={() => handleDeleteRow(cfg.key, p.id)}
                          >
                            <Trash2 className="size-3 text-destructive" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs mt-1"
                onClick={() => handleAddRow(cfg.key)}
              >
                <Plus className="size-3 mr-1" /> 添加岗位
              </Button>
              </>
              )}
            </div>
          ))}
        </div>

        <DialogFooter className="items-center">
          {/* 2026-12-06：单价按月保存 —— 选月份 → 保存以上设置的单价 */}
          <div className="mr-auto flex items-center gap-2 text-xs text-muted-foreground">
            <span className="whitespace-nowrap">保存到月份</span>
            <Input
              type="month"
              value={priceMonth}
              onChange={e => handlePriceMonthChange(e.target.value)}
              className="h-8 w-[9.5rem] text-xs"
              title="单价按月版本化：保存后只影响所选月份（及之后的月份），不会改动已保存的其他月份"
            />
            <span className="whitespace-nowrap text-2xs">
              {monthHasSnapshot ? '该月已有单价' : '该月未单独保存，沿用更早月份'}
            </span>
          </div>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleSave}>
            <Save className="size-4 mr-1" /> 保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 「＋ 新增单位…」占位值（不会与真实单位名冲突） */
const ADD_UNIT_OPTION = '__add_unit__';

/**
 * 计件单位下拉（2026-12-03：支持自定义单位名）
 *
 * 内置 8 个单位 + 用户自定义单位（localStorage `stage_piecework_custom_units`）。
 * 下拉末尾「＋ 新增单位…」打开管理弹窗：可新增 / 删除自定义单位，新增后自动选中。
 *
 * 口径：自定义单位与 袋/框 之间**不做换算**（数量原样 × 单价，等价于 件/架/箱），
 * 数量允许小数（避免把「斤 / 桶」这类的小数抹掉）。
 */
function UnitSelectCell({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [customs, setCustoms] = useState<string[]>(() => loadCustomUnits());
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');

  // 已删除但历史配置仍在用的单位也要能正常显示（否则下拉会空白）
  const builtins = UNIT_VALUES as string[];
  const options = builtins.includes(value) || customs.includes(value) || !value
    ? [...customs]
    : [...customs, value];

  const submit = () => {
    const nm = draft.trim();
    const res = addCustomUnit(nm);
    if (!res.ok) {
      toast.warning(
        res.reason === 'empty' ? '请先输入单位名称'
          : res.reason === 'too-long' ? `单位名称最多 ${MAX_CUSTOM_UNIT_LEN} 个字`
            : res.reason === 'builtin' ? '该单位已在内置列表中，直接选择即可'
              : '该自定义单位已存在',
      );
      return;
    }
    setCustoms(res.list);
    onChange(nm);
    setDraft('');
    setOpen(false);
    toast.success(`已新增计件单位「${nm}」`);
  };

  return (
    <>
      <Select
        value={value}
        onValueChange={v => {
          if (v === ADD_UNIT_OPTION) {
            setDraft('');
            setOpen(true);
            return;
          }
          onChange(v);
        }}
      >
        <SelectTrigger className="h-7 text-xs w-20">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {UNIT_VALUES.map(u => (
            <SelectItem key={u} value={u}>{u}</SelectItem>
          ))}
          {options.length > 0 && (
            <SelectGroup>
              <SelectSeparator />
              <SelectLabel className="text-2xs text-muted-foreground font-normal">自定义单位</SelectLabel>
              {options.map(u => (
                <SelectItem key={u} value={u}>{u}</SelectItem>
              ))}
            </SelectGroup>
          )}
          <SelectSeparator />
          <SelectItem value={ADD_UNIT_OPTION} className="text-primary">
            ＋ 新增单位…
          </SelectItem>
        </SelectContent>
      </Select>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-[480px]">
          <DialogHeader>
            <DialogTitle>自定义计件单位</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Input
                value={draft}
                maxLength={MAX_CUSTOM_UNIT_LEN}
                onChange={e => setDraft(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    submit();
                  }
                }}
                placeholder="例如：桶 / 把 / 斤"
                className="h-8 text-sm"
              />
              <Button size="sm" onClick={submit}>
                <Plus className="size-3.5 mr-1" /> 新增
              </Button>
            </div>
            <p className="text-2xs text-muted-foreground leading-relaxed">
              自定义单位与「袋 / 框」之间不做换算：数量原样参与「数量 × 单价」计算，数量允许小数。
              名称最多 {MAX_CUSTOM_UNIT_LEN} 个字；已保存的历史记录不受新增或删除单位影响。
            </p>
            <div className="text-2xs">
              <div className="text-muted-foreground mb-1">已有自定义单位</div>
              {customs.length === 0 ? (
                <div className="text-muted-foreground">（暂无）</div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {customs.map(u => (
                    <span key={u} className="inline-flex items-center gap-1 rounded-md border border-border px-1.5 py-0.5 bg-muted/40">
                      {u}
                      <button
                        type="button"
                        className="text-muted-foreground hover:text-destructive"
                        title={`删除自定义单位「${u}」（历史记录仍显示原单位名）`}
                        onClick={() => {
                          setCustoms(removeCustomUnit(u));
                          toast.success(`已删除自定义单位「${u}」`);
                        }}
                      >
                        <X className="size-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>关闭</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** 鲜菇采收岗位名称：固定岗位（鲜菇采收/鲜菇包装/切根分选）+ 自定义岗位（自定义亦可从档案岗位选） */
function HarvestPositionNameCell({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  options: PositionOption[];
}) {
  const isPreset = (HARVEST_PRESET_POSITIONS as readonly string[]).includes(value);
  const mode = isPreset ? value : 'custom';

  return (
    <div className="space-y-1">
      <Select
        value={mode}
        onValueChange={v => {
          if (v === 'custom') onChange(isPreset ? '' : value);
          else onChange(v);
        }}
      >
        <SelectTrigger className="h-7 text-xs w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {HARVEST_PRESET_POSITIONS.map(n => (
            <SelectItem key={n} value={n}>{n}</SelectItem>
          ))}
          <SelectItem value="custom">自定义岗位</SelectItem>
        </SelectContent>
      </Select>
      {!isPreset && (
        <PositionNameInput
          value={value}
          onChange={onChange}
          options={options}
          placeholder="自定义岗位名称"
        />
      )}
    </div>
  );
}

/** 岗位候选（来源：人员档案「职位/岗位」+ 已配置岗位） */
type PositionOption = IPositionNameOption;

/**
 * 岗位名称选择输入（2026-10-29 新增）
 * - 支持直接输入（保留历史/自定义岗位名）；
 * - 点击或输入即弹出人员档案「职位/岗位」候选，模糊匹配（双向 includes），点击填入；
 * - 名称不在档案内时输入框标琥珀色，提示工资核算只能按核心词模糊匹配。
 *
 * 之所以改为「从档案选」：计件绩效、岗位单价均按「岗位名称」匹配人员档案的 position，
 * 手输易与档案写法不一致（如 铲车工 / 铲车司机），导致计件绩效算不出来。
 */
function PositionNameInput({
  value,
  onChange,
  options,
  placeholder = '岗位名称',
}: {
  value: string;
  onChange: (v: string) => void;
  options: PositionOption[];
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);
  const q = (value || '').trim();
  const list = useMemo(() => filterPositionNameOptions(options, q), [q, options]);
  const notInArchive = q !== '' && !isPositionInArchive(q, options);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor ref={anchorRef}>
        <Input
          value={value}
          onChange={e => {
            onChange(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          className={cn('h-7 text-xs', notInArchive && 'border-warning/30')}
          placeholder={placeholder}
          autoComplete="off"
          title={
            notInArchive
              ? '该名称不在人员档案「职位/岗位」中：工资核算只能按岗位核心词模糊匹配，建议从下拉候选中选择档案内的岗位名称'
              : '可直接输入，或点击从人员档案「职位/岗位」中选择（支持模糊搜索）'
          }
        />
      </PopoverAnchor>
      <PopoverContent
        className="p-1 w-64"
        align="start"
        sideOffset={2}
        onOpenAutoFocus={e => e.preventDefault()}
        onInteractOutside={e => {
          // 点击输入框本身不关闭下拉（输入框是 anchor，位于 Portal 之外）
          const t = e.target as Node | null;
          if (t && anchorRef.current?.contains(t)) e.preventDefault();
        }}
      >
        <div className="flex items-center justify-between gap-2 border-b border-border/60 px-1.5 pb-1 mb-1">
          <span className="text-2xs text-muted-foreground">人员档案·职位/岗位（{options.length}）</span>
          {notInArchive && <span className="text-2xs text-warning shrink-0">当前名称不在档案中</span>}
        </div>
        <div className="max-h-52 overflow-y-auto">
          {list.length === 0 ? (
            <div className="px-2 py-1.5 text-2xs text-muted-foreground">
              档案中未匹配到岗位，可直接保留当前自定义名称
            </div>
          ) : (
            list.map(o => (
              <button
                key={o.name}
                type="button"
                onMouseDown={e => e.preventDefault()}
                onClick={() => {
                  onChange(o.name);
                  setOpen(false);
                }}
                className={cn(
                  'flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-xs hover:bg-muted',
                  o.name === q && 'bg-primary/10 text-primary font-medium',
                )}
                title={o.inArchive ? `档案岗位，${o.count} 人` : '仅在岗位设置中配置过，档案中无此岗位'}
              >
                <Check className={cn('size-3 shrink-0', o.name === q ? 'opacity-100' : 'opacity-0')} />
                <span className="flex-1 truncate">{o.name}</span>
                {o.inArchive ? (
                  o.count > 0 && <span className="shrink-0 text-2xs text-muted-foreground">{o.count}人</span>
                ) : (
                  <span className="shrink-0 text-2xs text-muted-foreground/70">已配</span>
                )}
              </button>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** 默认人员输入（支持模糊搜索、多人添加、删除标签） */
function DefaultWorkersInput({
  value,
  employeeNames,
  onChange,
}: {
  value: string[];
  employeeNames: string[];
  onChange: (v: string[]) => void;
}) {
  const [inputVal, setInputVal] = useState('');

  const suggestions = useMemo(() => {
    if (!inputVal.trim()) return [];
    const q = inputVal.trim();
    return employeeNames
      .filter(n => n.includes(q) || q.includes(n))
      .slice(0, 8);
  }, [inputVal, employeeNames]);

  const addWorker = (name: string) => {
    const n = name.trim();
    if (!n) return;
    if (value.includes(n)) {
      toast.info(`${n} 已在默认人员列表中`);
      return;
    }
    onChange([...value, n]);
    setInputVal('');
  };

  const removeWorker = (name: string) => {
    onChange(value.filter(n => n !== name));
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap gap-1">
        {value.map(n => (
          <span
            key={n}
            className="inline-flex items-center gap-1 rounded-full bg-primary/10 text-primary text-2xs px-2 py-0.5"
          >
            {n}
            <button
              type="button"
              onClick={() => removeWorker(n)}
              className="hover:text-primary/70"
              title="移除"
            >
              <X className="size-3" />
            </button>
          </span>
        ))}
      </div>
      <div className="relative">
        <Input
          value={inputVal}
          onChange={e => setInputVal(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' || e.key === ',' || e.key === '，') {
              e.preventDefault();
              addWorker(inputVal);
            }
          }}
          onBlur={() => {
            if (inputVal.trim()) addWorker(inputVal);
          }}
          className="h-7 text-xs"
          placeholder="输入姓名，回车添加"
          list={`dw-datalist-${Math.random().toString(36).slice(2, 6)}`}
        />
        {suggestions.length > 0 && inputVal.trim() && (
          <div className="absolute z-30 mt-0.5 min-w-[120px] max-h-40 overflow-auto bg-card border border-border rounded-md shadow-md">
            {suggestions.map(n => (
              <button
                key={n}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  addWorker(n);
                }}
                className="block w-full text-left px-2 py-1 text-xs hover:bg-muted truncate"
              >
                {n}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * 临时班/组长编辑器（2026-12-07 新增）
 *
 * 一行一位：姓名 + 临时部门（四阶段）+ 起止日期 + 系数，可自行增加/删除。
 * 草稿在父组件统一保存，保存前做冲突检测。
 */
function TemporaryLeaderEditor({
  role,
  label,
  entries,
  employeeNames,
  departmentOptions,
  onChange,
}: {
  role: TemporaryLeaderRole;
  label: string;
  entries: ITemporaryLeaderDraftEntry[];
  employeeNames: string[];
  departmentOptions: string[];
  onChange: (next: ITemporaryLeaderDraftEntry[]) => void;
}) {
  const datalistId = `temp-leader-names-${role}`;
  const patch = (id: string, key: keyof ITemporaryLeaderDraftEntry, value: string) => {
    onChange(entries.map(e => (e.id === id ? { ...e, [key]: value } : e)));
  };
  const remove = (id: string) => onChange(entries.filter(e => e.id !== id));
  const add = () => onChange([
    ...entries,
    {
      id: makeTemporaryLeaderId(),
      name: '',
      department: departmentOptions[0] ?? '',
      startDate: '',
      endDate: '',
      coefficient: '1',
    },
  ]);

  return (
    <div className="rounded-md border border-border p-2 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-foreground">{label}</span>
        <span className="text-2xs text-muted-foreground">{entries.length} 条</span>
      </div>
      {entries.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th className="text-left py-1 pr-1">姓名</th>
                <th className="text-left py-1 pr-1">临时部门</th>
                <th className="text-left py-1 pr-1">开始日期</th>
                <th className="text-left py-1 pr-1">结束日期</th>
                <th className="text-left py-1 pr-1 w-16">系数</th>
                <th className="w-6" />
              </tr>
            </thead>
            <tbody>
              {entries.map(e => (
                <tr key={e.id} className="border-b border-border/60 last:border-b-0">
                  <td className="py-1 pr-1">
                    <Input
                      value={e.name}
                      list={datalistId}
                      onChange={ev => patch(e.id, 'name', ev.target.value)}
                      className="h-7 text-xs"
                      placeholder="姓名"
                    />
                  </td>
                  <td className="py-1 pr-1">
                    <select
                      value={e.department}
                      onChange={ev => patch(e.id, 'department', ev.target.value)}
                      className="h-7 w-full min-w-[86px] rounded-md border border-input bg-background px-1 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                    >
                      {departmentOptions.map(d => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </select>
                  </td>
                  <td className="py-1 pr-1">
                    <Input
                      type="date"
                      value={e.startDate}
                      onChange={ev => patch(e.id, 'startDate', ev.target.value)}
                      className="h-7 text-xs px-1"
                    />
                  </td>
                  <td className="py-1 pr-1">
                    <Input
                      type="date"
                      value={e.endDate}
                      onChange={ev => patch(e.id, 'endDate', ev.target.value)}
                      className="h-7 text-xs px-1"
                    />
                  </td>
                  <td className="py-1 pr-1">
                    <Input
                      type="text"
                      inputMode="decimal"
                      value={e.coefficient}
                      onChange={ev => patch(e.id, 'coefficient', ev.target.value)}
                      className="h-7 text-xs px-1"
                      placeholder="1"
                      title="临时任职期间的工资系数（当日人均 × 系数）"
                    />
                  </td>
                  <td className="py-1">
                    <button
                      type="button"
                      onClick={() => remove(e.id)}
                      className="text-muted-foreground hover:text-destructive"
                      title="移除该临时任职"
                    >
                      <X className="size-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <datalist id={datalistId}>
        {employeeNames.map(n => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-7 text-2xs"
        onClick={add}
      >
        + 添加{label}
      </Button>
    </div>
  );
}

/**
 * 班/组长成员编辑器（2026-11-25 用户需求）
 *
 * 「岗位/计件设置 → 班/组长设置」从「一角色一个系数 + 一串姓名」改为
 * **一行一位：姓名 + 本人系数**，可自行增加/删除人员。
 *
 * 计算口径（teamLeaderWage / 月度预览总表 / 总工资第 14 列共用）：
 *   - 本行填了系数 → 用本人系数；
 *   - 留空或非法 → 回退角色级系数（与升级前完全一致，老数据零迁移）。
 */
function LeaderMembersEditor({
  role,
  label,
  value,
  employeeNames,
  onChange,
}: {
  role: 'monitor' | 'groupLeader';
  label: string;
  value: ITeamLeaderRoleSetting;
  employeeNames: string[];
  onChange: (next: { leaders: string[]; members: ITeamLeaderMember[] }) => void;
}) {
  const defaultValue = value.coefficient;
  const draftsOf = (v: ITeamLeaderRoleSetting): Array<{ name: string; coef: string }> => {
    const members = v.members && v.members.length > 0
      ? v.members
      : v.leaders.map(n => ({ name: n, coefficient: v.coefficient }));
    return members.map(m => ({ name: m.name, coef: String(m.coefficient) }));
  };
  const [drafts, setDrafts] = useState<Array<{ name: string; coef: string }>>(() => draftsOf(value));
  /** 最近一次向外发出的成员表（JSON），用于区分「自己改的」与「外部重置」 */
  const emittedRef = useRef('');

  useEffect(() => {
    const incoming = JSON.stringify(
      (value.members && value.members.length > 0
        ? value.members
        : value.leaders.map(n => ({ name: n, coefficient: value.coefficient }))
      ).filter(m => m.name),
    );
    if (incoming !== emittedRef.current) setDrafts(draftsOf(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const push = (next: Array<{ name: string; coef: string }>) => {
    setDrafts(next);
    const map = new Map<string, number>();
    for (const d of next) {
      const name = d.name.trim();
      if (!name) continue;
      const n = parseFloat(d.coef);
      map.set(name, Number.isFinite(n) && n > 0 ? n : defaultValue);
    }
    const members: ITeamLeaderMember[] = Array.from(map, ([name, coefficient]) => ({ name, coefficient }));
    emittedRef.current = JSON.stringify(members);
    onChange({ leaders: members.map(m => m.name), members });
  };

  return (
    <div className="space-y-1">
      <div className="space-y-1">
        {drafts.map((d, i) => (
          <div key={i} className="flex items-center gap-1">
            <Input
              value={d.name}
              list={`leader-names-${role}`}
              onChange={e => {
                const next = drafts.slice();
                next[i] = { ...next[i], name: e.target.value };
                push(next);
              }}
              className="h-7 text-xs flex-1 min-w-0"
              placeholder="姓名"
            />
            <Input
              type="text"
              inputMode="decimal"
              value={d.coef}
              onChange={e => {
                const next = drafts.slice();
                next[i] = { ...next[i], coef: e.target.value };
                push(next);
              }}
              className="h-7 text-xs w-16 shrink-0"
              placeholder={String(defaultValue)}
              title={`本人系数（留空则用角色系数 ${defaultValue}）`}
            />
            <button
              type="button"
              onClick={() => push(drafts.filter((_, k) => k !== i))}
              className="text-muted-foreground hover:text-destructive shrink-0"
              title="移除该人员"
            >
              <X className="size-3.5" />
            </button>
          </div>
        ))}
        <datalist id={`leader-names-${role}`}>
          {employeeNames.map(n => (
            <option key={n} value={n} />
          ))}
        </datalist>
      </div>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-7 text-2xs"
        onClick={() => push([...drafts, { name: '', coef: '' }])}
      >
        + 添加人员
      </Button>
      <p className="text-2xs text-muted-foreground">
        {label}：一行一位，填姓名 + 本人系数；系数留空则用角色系数 {defaultValue}。
      </p>
    </div>
  );
}

/**
 * 员工绩效设置编辑器（2026-11-27 新增）
 *
 * 一行一位：姓名（可从人员档案联想）+ 每日绩效金额（元/天）。
 * 金额留空或 ≤ 0 的条目只保留在草稿里、不落库，避免输入过程中行被删掉。
 */
function EmployeePerfEditor({
  value,
  employeeNames,
  onChange,
}: {
  value: IEmployeePerfSetting[];
  employeeNames: string[];
  onChange: (next: IEmployeePerfSetting[]) => void;
}) {
  const draftsOf = (v: IEmployeePerfSetting[]) => v.map(it => ({ name: it.name, amount: String(it.dailyAmount) }));
  const [drafts, setDrafts] = useState<Array<{ name: string; amount: string }>>(() => draftsOf(value));
  /** 最近一次向外发出的内容，用于区分「自己改的」与「外部重置」 */
  const emittedRef = useRef('');

  useEffect(() => {
    const incoming = JSON.stringify(value.filter(v => v.name));
    if (incoming !== emittedRef.current) setDrafts(draftsOf(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const push = (next: Array<{ name: string; amount: string }>) => {
    setDrafts(next);
    const map = new Map<string, number>();
    for (const d of next) {
      const name = d.name.trim();
      if (!name) continue;
      const amount = parseFloat(d.amount);
      if (!Number.isFinite(amount) || amount <= 0) continue;
      map.set(name, amount);
    }
    const cleaned: IEmployeePerfSetting[] = Array.from(map, ([name, dailyAmount]) => ({ name, dailyAmount }));
    emittedRef.current = JSON.stringify(cleaned);
    onChange(cleaned);
  };

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-1.5">
        {drafts.map((d, i) => (
          <div key={i} className="flex items-center gap-1 min-w-0">
            <Input
              value={d.name}
              list="employee-perf-names"
              onChange={e => {
                const next = drafts.slice();
                next[i] = { ...next[i], name: e.target.value };
                push(next);
              }}
              style={{ width: '7rem' }}
              className="h-7 text-xs shrink-0 min-w-0"
              placeholder="姓名"
              title="姓名（可显示完整姓名，建议不超过 6 个中文字符）"
            />
            <Input
              type="text"
              inputMode="decimal"
              value={d.amount}
              onChange={e => {
                const next = drafts.slice();
                next[i] = { ...next[i], amount: e.target.value };
                push(next);
              }}
              style={{ width: '4.5rem' }}
              className="h-7 text-xs shrink-0"
              placeholder="金额"
              title="每日绩效金额（元/天）；当日出勤才累计，半天/请假/调休不计"
            />
            <button
              type="button"
              onClick={() => push(drafts.filter((_, k) => k !== i))}
              className="text-muted-foreground hover:text-destructive shrink-0"
              title="移除该人员"
            >
              <X className="size-3.5" />
            </button>
          </div>
        ))}
      </div>
      <datalist id="employee-perf-names">
        {employeeNames.map(n => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-7 text-2xs"
        onClick={() => push([...drafts, { name: '', amount: '' }])}
      >
        + 添加员工
      </Button>
    </div>
  );
}
