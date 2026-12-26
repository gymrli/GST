import { useState, useEffect, useCallback, useMemo, lazy, Suspense } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ModuleRefreshButton } from '@/components/ModuleRefreshButton';
import { PageHeader } from '@/components/layout/PageHeader';
import { useModuleRefresh } from '@/hooks/useModuleRefresh';
import { Settings, ClipboardList, X, Plus, Pencil, Trash2 } from 'lucide-react';
import {
  loadHarvestGroups,
  loadStagePieceworkRecordsV2,
  saveStagePieceworkRecordsV2,
  loadPositionPrices,
  savePositionPrices,
  ensureWageFormulaMigration,
  loadWageFormulaMode,
  saveWageFormulaMode,
  recalcAllPositionModeRecords,
  loadWageCalcMode,
  loadCustomStageZones,
  saveCustomStageZones,
  type IStagePieceworkRecord,
  type IHarvestRecord,
  type AnyStagePieceworkRecord,
  type StagePositionPrices,
  type StageKey,
  type IHarvestGroup,
  type WageFormula,
  type ICustomStageZone,
} from '@/data/stagePiecework';
import { createDebouncedPersist } from '@/utils/debouncedPersist';
import { useDataRestoreListener } from '@/hooks/useDataRestoreListener';
import { usePageState } from '@/hooks/usePageState';
import { useStagePieceworkNames, useAllStagePieceworkConfigs } from '@/services/stagePieceworkNames';
import { useAppData } from '@/components/Layout';
import {
  HARVEST_AB_GROUPS,
  HARVEST_AB_GROUP_KEYS,
  HARVEST_AB_SPLIT_CHANGED_EVENT,
  harvestAbMemberNamesOf,
  harvestAbOwnerOfGroupMembers,
  isHarvestAbSplitEnabled,
  isHarvestBlankRowName,
  type HarvestAbGroupKey,
} from '@/services/harvestAbSplit';
import PositionPriceSettings from './sections/PositionPriceSettings';
import { planPositionBackfill, applyPositionBackfill } from '@/services/positionBackfill';

// 懒加载子组件
const StagePieceworkTable = lazy(() => import('./sections/StagePieceworkTable'));
const HarvestPieceworkTable = lazy(() => import('./sections/HarvestPieceworkTable'));
const MonthlySummaryTable = lazy(() => import('./sections/MonthlySummaryTable'));
const StageAnnualPlanSettings = lazy(() => import('./sections/StageAnnualPlanSettings'));
const LendingPanel = lazy(() => import('./sections/LendingPanel'));

/** 主 tab 定义 */
const MAIN_TABS = [
  { key: 'front', label: '前段' },
  { key: 'back', label: '后段' },
  { key: 'monthly', label: '月度计件预览总表' },
  { key: 'lending', label: '借调核算' },
] as const;

type MainTabKey = typeof MAIN_TABS[number]['key'];

export default function StageProductionPage() {
  /**
   * 模块级刷新：按当前内存中的阶段计件 / 采收记录重算当前分区表格的派生列
   * （产量合计、人均、工资预估等）。做法是给内容区换 key 重新挂载，
   * 不写回、不上传、不改动任何一条计件记录。
   */
  const { tick: refreshTick, refresh: handleModuleRefresh } = useModuleRefresh();

  // 2026-11-06：主/子 Tab 改为跨路由保留 —— 去智能考勤核完考勤再回来，还停在刚才录入的阶段页
  const [activeMainTab, setActiveMainTab] = usePageState<MainTabKey>('stage:mainTab', 'front');
  const [activeFrontTab, setActiveFrontTab] = usePageState<StageKey>('stage:frontTab', 'phase1');
  /**
   * 后段子页签（2026-12-17：开启「鲜菇采收 A/B 分组制度」后会出现
   * `harvest-ab-a` / `harvest-ab-b` 两个合成页签，因此这里用 string 保存）。
   */
  const [activeBackTab, setActiveBackTab] = usePageState<string>('stage:backTab', 'harvest');
  // 首屏就把「恢复出来的主 Tab」标记为已挂载，否则 monthly/lending 会被懒挂载守卫拦成空白
  const [mountedTabs, setMountedTabs] = useState<Set<string>>(() => new Set(['front', activeMainTab]));
  // 分区名称自定义（2026-09-29）：前段/后段子页卡名称可改，默认用配置 label
  const { displayName: stageDisplayName } = useStagePieceworkNames();
  // 2026-11-12：全量分区（内置 + 自定义），页签实时跟随自定义分区增删
  const allStageConfigs = useAllStagePieceworkConfigs();
  const frontSubTabs = useMemo(() => allStageConfigs.filter(c => c.section === 'front'), [allStageConfigs]);
  const backSubTabs = useMemo(() => allStageConfigs.filter(c => c.section === 'back'), [allStageConfigs]);

  /**
   * 鲜菇采收 A/B 分组制度开关（2026-12-17，默认关闭）
   *
   * 开启后后段页签由「鲜菇采收」拆成「鲜菇采收A组」「鲜菇采收B组」两页；
   * 关闭时页签结构、记录归属、导出列与改动前完全一致（不产生任何合成页签）。
   */
  const [abSplitEnabled, setAbSplitEnabled] = useState<boolean>(() => isHarvestAbSplitEnabled());
  useEffect(() => {
    const reload = () => setAbSplitEnabled(isHarvestAbSplitEnabled());
    window.addEventListener(HARVEST_AB_SPLIT_CHANGED_EVENT, reload);
    window.addEventListener('storage', reload);
    return () => {
      window.removeEventListener(HARVEST_AB_SPLIT_CHANGED_EVENT, reload);
      window.removeEventListener('storage', reload);
    };
  }, []);

  /** 合成页签 key ↔ A/B 分组 */
  const AB_TAB_KEY: Record<HarvestAbGroupKey, string> = { A: 'harvest-ab-a', B: 'harvest-ab-b' };
  const abGroupOfBackTab = useCallback((key: string): HarvestAbGroupKey | undefined => {
    if (key === AB_TAB_KEY.A) return 'A';
    if (key === AB_TAB_KEY.B) return 'B';
    return undefined;
  }, []);

  /**
   * 后段页签列表（带显示名）
   *
   * 关闭态 = 与原来逐一对应；开启态 = 把「鲜菇采收」替换成 A/B 两个页签
   * （其余分区顺序、页签 key 都不变）。
   */
  const backTabItems = useMemo(() => {
    const items: Array<{ key: string; label: string }> = backSubTabs.map(t => ({
      key: t.key as string,
      label: stageDisplayName(t.key),
    }));
    if (!abSplitEnabled) return items;
    const out: Array<{ key: string; label: string }> = [];
    for (const it of items) {
      if (it.key === 'harvest') {
        for (const k of HARVEST_AB_GROUP_KEYS) {
          out.push({ key: AB_TAB_KEY[k], label: HARVEST_AB_GROUPS[k].pageName });
        }
      } else {
        out.push(it);
      }
    }
    return out;
  }, [backSubTabs, abSplitEnabled, stageDisplayName]);

  /**
   * 2026-11-13：页签状态是跨路由保留的（`stage:frontTab`），分区被删除后 key 会残留。
   * 此时 activeXxxTab 指向一个已不存在的分区，表格拿不到配置就会崩 —— 检测到无效即回退到该段第一个分区。
   */
  useEffect(() => {
    if (activeMainTab === 'front' && frontSubTabs.length > 0 && !frontSubTabs.some(t => t.key === activeFrontTab)) {
      setActiveFrontTab(frontSubTabs[0].key);
    }
    if (activeMainTab !== 'back') return;
    /**
     * 2026-12-17：A/B 开关切换时把当前页签映射到对应页，避免落到其它分区。
     *  - 开启：原本停在「鲜菇采收」→ 默认进 A 组页；
     *  - 关闭：原本停在 A/B 组页 → 回到「鲜菇采收」整页。
     */
    if (abSplitEnabled && activeBackTab === 'harvest') {
      setActiveBackTab(AB_TAB_KEY.A);
      return;
    }
    if (!abSplitEnabled && (activeBackTab === AB_TAB_KEY.A || activeBackTab === AB_TAB_KEY.B)) {
      setActiveBackTab('harvest');
      return;
    }
    if (backSubTabs.length > 0 && !backTabItems.some(t => t.key === activeBackTab)) {
      setActiveBackTab(backTabItems[0]?.key ?? backSubTabs[0].key);
    }
  }, [activeMainTab, frontSubTabs, backSubTabs, backTabItems, activeFrontTab, activeBackTab, setActiveFrontTab, setActiveBackTab, abSplitEnabled, AB_TAB_KEY.A, AB_TAB_KEY.B]);

  // ===== 自定义分区管理（2026-11-12） =====
  const [zonesOpen, setZonesOpen] = useState(false);
  const [zones, setZones] = useState<ICustomStageZone[]>(() => loadCustomStageZones());
  /** 人员档案（2026-12-17：A/B 分页按员工部门后缀判定记录归属） */
  const { employees } = useAppData();
  /** 编辑中的分区（null=新增；表单字段） */
  const [zoneForm, setZoneForm] = useState<{ key: string | null; label: string; section: 'front' | 'back'; mode: 'individual' | 'group' } | null>(null);

  const persistZones = useCallback((next: ICustomStageZone[]) => {
    setZones(next);
    saveCustomStageZones(next);
  }, []);

  const openZoneAdd = useCallback(() => {
    setZoneForm({ key: null, label: '', section: activeMainTab === 'back' ? 'back' : 'front', mode: 'individual' });
  }, [activeMainTab]);

  const openZoneEdit = useCallback((z: ICustomStageZone) => {
    setZoneForm({ key: z.key, label: z.label, section: z.section, mode: z.mode });
  }, []);

  const submitZoneForm = useCallback(() => {
    if (!zoneForm) return;
    const label = zoneForm.label.trim();
    if (!label) { toast.info('请填写分区名称'); return; }
    if (zoneForm.key) {
      // 编辑：改名称 / 计算方式（section 不允许改，避免历史记录跨段迁移）
      persistZones(zones.map(z => z.key === zoneForm.key ? { ...z, label, mode: zoneForm.mode } : z));
      toast.success(`分区「${label}」已保存`);
    } else {
      const key = `custom_${Date.now()}`;
      persistZones([...zones, { key, label, section: zoneForm.section, mode: zoneForm.mode, createdAt: Date.now() }]);
      toast.success(`分区「${label}」已添加，可在「岗位/单价设置」中配置岗位与单价`);
    }
    setZoneForm(null);
  }, [zoneForm, zones, persistZones]);

  const removeZone = useCallback((z: ICustomStageZone) => {
    // 保留该分区的历史记录与单价配置（重新添加同 key 概率极低，数据不会被误删）
    persistZones(zones.filter(x => x.key !== z.key));
    toast.success(`分区「${z.label}」已删除（其历史记录与单价配置仍保留在数据中）`);
  }, [zones, persistZones]);

  // 数据状态（records = 通用 IStagePieceworkRecord[] + Harvest 专用 IHarvestRecord[] 混合数组）
  const [records, setRecords] = useState<AnyStagePieceworkRecord[]>(() => {
    const groups = loadHarvestGroups();
    return loadStagePieceworkRecordsV2(groups);
  });
  const [prices, setPrices] = useState<StagePositionPrices>(() => loadPositionPrices());
  const [settingsOpen, setSettingsOpen] = useState(false);

  /**
   * 已有计件数据的月份（2026-12-06）：保存某月单价时，先把这些历史月份按当时单价钉住，
   * 保证「重新设置单价」不会回头改变已核算月份。
   */
  const pieceworkMonthKeys = useMemo(() => {
    const set = new Set<string>();
    for (const r of records) {
      if (!r.year || !r.month) continue;
      set.add(`${r.year}-${String(r.month).padStart(2, '0')}`);
    }
    return Array.from(set);
  }, [records]);
  // R3-4：装袋/搔菌/采收年度计划录入弹窗
  const [planOpen, setPlanOpen] = useState(false);
  const [harvestGroups, setHarvestGroups] = useState<IHarvestGroup[]>(() => loadHarvestGroups());
  // F2：工资公式版本（v1 维持旧公式 / v2 新公式），在岗位设置中切换
  const [wageFormula, setWageFormula] = useState<WageFormula>(() => loadWageFormulaMode());

  /** 切换工资公式版本：持久化并对历史一岗多人记录按新公式全量重算（可切回，重算幂等） */
  const handleSetWageFormula = useCallback((formula: WageFormula) => {
    setWageFormula(formula);
    saveWageFormulaMode(formula);
    setRecords(prev => recalcAllPositionModeRecords(prev, prices, formula));
    toast.success(formula === 'v2'
      ? '已切换为「新公式」：每人工资 = 产量 × 岗位单价 ÷ 当日实际出勤人数（历史记录已全量重算）'
      : '已切换为「维持旧公式」：单人单价 = 岗位单价 × 配置人数 ÷ 当日出勤人数（历史记录已按旧公式重算）');
  }, [prices]);

  // 持久化（统一保存混合数组）
  // B1 修复：records 全量序列化写 localStorage 改为 500ms 防抖 + 空闲时执行，
  // 避免点击日期等交互路径上触发同步大对象序列化造成卡顿。
  const recordsPersist = useMemo(
    () => createDebouncedPersist<AnyStagePieceworkRecord[]>(saveStagePieceworkRecordsV2, { delay: 500 }),
    [],
  );
  useEffect(() => { recordsPersist.schedule(records); }, [records, recordsPersist]);
  // 组件卸载 / 窗口关闭前强制落盘，防抖窗口内强杀不丢数据
  useEffect(() => {
    const handleBeforeUnload = () => recordsPersist.flush();
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      recordsPersist.flush();
    };
  }, [recordsPersist]);

  useEffect(() => { savePositionPrices(prices); }, [prices]);

  /**
   * v0.1.996：下载数据还原后的重载。
   * 先丢弃在途的防抖写入（否则陈旧内存态会把刚还原的数据覆盖回去），
   * 再重新从 localStorage 读取阶段计件记录 / 岗位单价 / 采收分组。
   * v0.1.997：一并重载工资公式模式（设置项现在也参与上传/下载还原）。
   */
  const reloadFromRestore = useCallback(() => {
    recordsPersist.cancel();
    const groups = loadHarvestGroups();
    setHarvestGroups(groups);
    setRecords(loadStagePieceworkRecordsV2(groups));
    setPrices(loadPositionPrices());
    setWageFormula(loadWageFormulaMode());
    // 2026-12-19：自定义分区 / A/B 开关也参与备份还原，一并重载（否则内存态陈旧）
    setZones(loadCustomStageZones());
    setAbSplitEnabled(isHarvestAbSplitEnabled());
  }, [recordsPersist]);
  useDataRestoreListener(reloadFromRestore);

  // F2：一次性工资公式迁移（首检时备份原记录并对历史一岗多人记录全量重算）
  useEffect(() => {
    const migrated = ensureWageFormulaMigration(records, prices);
    if (migrated) {
      setRecords(migrated); // 触发 records 持久化与子组件刷新
    }
    // 仅需在挂载后执行一次（records/prices 变化时无需重复迁移，函数内部有版本标记短路）
  }, []);

  /** 通用 records 供 StagePieceworkTable 使用（过滤掉 harvest 专用结构） */
  const commonRecords = useMemo<IStagePieceworkRecord[]>(
    () => records.filter(r => r.stageKey !== 'harvest') as IStagePieceworkRecord[],
    [records],
  );
  /** harvest 专用 records 供 HarvestPieceworkTable 使用 */
  const harvestRecords = useMemo<IHarvestRecord[]>(
    () => records.filter(r => r.stageKey === 'harvest' && typeof (r as any).groupId === 'string') as IHarvestRecord[],
    [records],
  );

  /**
   * A/B 分页的记录范围（2026-12-17）
   *
   * 归属判定唯一依据 = **记录人名 → 人员档案部门后缀**（四阶段-A组 / 四阶段-B组）：
   *   - 关闭态：`abScopeNames = null`，`records` 原样传入（含记录顺序），与改动前一致；
   *   - 开启态：只把本组人员的记录交给采收页；空名占位行按「小组配置组员归属」决定归属
   *     （跨组/无组员的小组 → 两页都不显示，不猜）。
   * 这里只做**取数范围**过滤，不修改任何记录的字段；写回时把非本组记录原样拼回，
   * 因此 A 页编辑不会动 B 页的任何一条数据。
   */
  const abGroupOfActiveBackTab = abSplitEnabled ? abGroupOfBackTab(activeBackTab) : undefined;
  const abScopeNames = useMemo(
    () => (abSplitEnabled && abGroupOfActiveBackTab
      ? harvestAbMemberNamesOf(abGroupOfActiveBackTab, employees as never)
      : null),
    [abSplitEnabled, abGroupOfActiveBackTab, employees],
  );
  /** 本页「空名占位行」可显示的小组（组员全部归属本组才认，跨组不猜） */
  const abBlankGroupIds = useMemo(() => {
    if (!abScopeNames || !abGroupOfActiveBackTab) return null;
    const ids = new Set<string>();
    for (const g of harvestGroups) {
      if (harvestAbOwnerOfGroupMembers(g.members, employees as never) === abGroupOfActiveBackTab) ids.add(g.id);
    }
    return ids;
  }, [abScopeNames, abGroupOfActiveBackTab, harvestGroups, employees]);
  const isInAbScope = useCallback((r: IHarvestRecord): boolean => {
    if (!abScopeNames) return true;
    const nm = (r.name || '').trim();
    if (abScopeNames.has(nm)) return true;
    return isHarvestBlankRowName(nm) && !!abBlankGroupIds?.has(r.groupId);
  }, [abScopeNames, abBlankGroupIds]);
  const scopedHarvestRecords = useMemo(
    () => (abScopeNames ? harvestRecords.filter(isInAbScope) : harvestRecords),
    [harvestRecords, abScopeNames, isInAbScope],
  );

  // records setter 类型桥接
  // 【React #185 修复（2026-09-21）】幂等更新器（如 StagePieceworkTable 的 recalcBackDayRows）
  // 在无变化时返回 prev 原引用，此处若仍无条件展开，顶层 records 必然产生新引用，
  // 会经 commonRecords → recordsByDate → Effect B 的触发链形成无限更新环。
  // 修复：更新器返回与当前子数组引用相等时直接返回 prev（React 对同引用 setState bail out），环即断。
  // 真有变化的路径（增/删/改行）产出的是新数组，不受影响。
  const setCommonRecords = useCallback<React.Dispatch<React.SetStateAction<IStagePieceworkRecord[]>>>(
    (updater) => setRecords(prev => {
      const common = prev.filter(r => r.stageKey !== 'harvest') as IStagePieceworkRecord[];
      const harvest = prev.filter(r => r.stageKey === 'harvest');
      const nextCommon = typeof updater === 'function' ? (updater as any)(common) : updater;
      if (nextCommon === common) return prev; // 引用相等 bail out，防止 #185 无限环
      return [...nextCommon, ...harvest] as AnyStagePieceworkRecord[];
    }),
    [setRecords],
  );
  const setHarvestRecords = useCallback<React.Dispatch<React.SetStateAction<IHarvestRecord[]>>>(
    (updater) => setRecords(prev => {
      const common = prev.filter(r => r.stageKey !== 'harvest');
      const harvest = prev.filter(r => r.stageKey === 'harvest') as IHarvestRecord[];
      const nextHarvest = typeof updater === 'function' ? (updater as any)(harvest) : updater;
      if (nextHarvest === harvest) return prev; // 引用相等 bail out，防止 #185 无限环
      return [...common, ...nextHarvest] as AnyStagePieceworkRecord[];
    }),
    [setRecords],
  );

  /**
   * 采收页写回（2026-12-17）
   *
   * 关闭态：直接透传 `setHarvestRecords`（行为与改动前完全一致）；
   * 开启态：只替换本页 A/B 范围内的记录，范围外记录**原样保留**（不丢、不改字段）。
   */
  const setScopedHarvestRecords = useCallback<React.Dispatch<React.SetStateAction<IHarvestRecord[]>>>(
    (updater) => {
      if (!abScopeNames) { setHarvestRecords(updater); return; }
      setHarvestRecords(prev => {
        const inScope = prev.filter(isInAbScope);
        const nextScope = typeof updater === 'function'
          ? (updater as (s: IHarvestRecord[]) => IHarvestRecord[])(inScope)
          : updater;
        if (nextScope === inScope) return prev;
        const outScope = prev.filter(r => !isInAbScope(r));
        return [...outScope, ...nextScope] as IHarvestRecord[];
      });
    },
    [abScopeNames, isInAbScope, setHarvestRecords],
  );

  /**
   * 岗位改名后的历史记录岗位名「双向查补」（2026-12-15）
   *
   * 在「岗位/单价设置」保存某月配置后调用：
   *  ① 同 id 岗位改了名称 → 该月历史记录里的旧岗位名同步成新岗位名；
   *  ② 岗位名为空/已失效的记录 → 按「岗位默认人员」名单反查并补全岗位名；
   * 同时重算被补全行的日工资，避免出现「只有人名、缺岗位名、工资按岗位单价算不出」。
   */
  const handleBackfillAfterPriceSave = useCallback((payload: {
    monthKey: string;
    before: StagePositionPrices;
    after: StagePositionPrices;
  }): { updated: number; skipped: number } => {
    const [y, m] = payload.monthKey.split('-').map(Number);
    if (!y || !m) return { updated: 0, skipped: 0 };
    const plan = planPositionBackfill({
      records,
      year: y,
      month: m,
      before: payload.before,
      after: payload.after,
    });
    if (plan.updates.length === 0) return { updated: 0, skipped: plan.skipped.length };
    const opts = { wageCalcMode: loadWageCalcMode(), wageFormula: loadWageFormulaMode() };
    setRecords(prev => applyPositionBackfill(prev, plan, payload.after, opts));
    return { updated: plan.updates.length, skipped: plan.skipped.length };
  }, [records]);

  const handleMainTabChange = (key: MainTabKey) => {
    setActiveMainTab(key);
    setMountedTabs(prev => new Set(prev).add(key));
  };

  /**
   * 后段页签 → 真实阶段 key（2026-12-17）
   *
   * A/B 合成页签都映射到 'harvest'；其它页签原样返回；
   * 关闭态下 `activeBackTab` 恒为真实 key，行为与改动前一致。
   */
  const backStageKey: StageKey | null = useMemo(() => {
    if (activeBackTab === AB_TAB_KEY.A || activeBackTab === AB_TAB_KEY.B || activeBackTab === 'harvest') return 'harvest';
    return backSubTabs.some(t => t.key === activeBackTab) ? (activeBackTab as StageKey) : null;
  }, [activeBackTab, backSubTabs, AB_TAB_KEY.A, AB_TAB_KEY.B]);

  // 确定当前显示的阶段
  const currentStageKey = activeMainTab === 'front' ? activeFrontTab : activeMainTab === 'back' ? backStageKey : null;

  const CONTENT_SKELETON = (
    <div className="flex items-center justify-center h-40 animate-pulse bg-muted/30 rounded-lg text-muted-foreground text-sm">
      加载中...
    </div>
  );

  return (
    <div className="flex flex-col h-full bg-background">
      {/* 页头：渐变标题条 + Tab/操作条 */}
      <PageHeader
        title="阶段计件"
        subtitle="按前段/后段/采收分区录入计件，生成当日记录并核对工资分摊"
        icon={<Settings className="size-5" />}
        tone="brand"
        tabs={(
          <div className="flex items-center gap-1">
            {MAIN_TABS.map(tab => (
              <button
                key={tab.key}
                onClick={() => handleMainTabChange(tab.key)}
                className={`px-4 py-1.5 text-sm font-semibold rounded-md transition-colors ${
                  activeMainTab === tab.key
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}
        refresh={<ModuleRefreshButton moduleLabel="阶段计件" onRefresh={handleModuleRefresh} />}
        secondary={(
          <>
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs"
              onClick={() => setPlanOpen(true)}
            >
              <ClipboardList className="size-3.5 mr-1" /> 年度计划
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs"
              onClick={() => setSettingsOpen(true)}
            >
              <Settings className="size-3.5 mr-1" /> 岗位/单价设置
            </Button>
          </>
        )}
      />

      {/* 子 tab 栏（前段/后段） */}
      {(activeMainTab === 'front' || activeMainTab === 'back') && (
        <div className="shrink-0 border-b border-border bg-muted/30 px-4">
          <div className="flex items-center gap-1 py-1.5">
            {(activeMainTab === 'front'
              ? frontSubTabs.map(t => ({ key: t.key as string, label: stageDisplayName(t.key) }))
              : backTabItems
            ).map(tab => {
              const active = activeMainTab === 'front' ? activeFrontTab === tab.key : activeBackTab === tab.key;
              return (
                <button
                  key={tab.key}
                  onClick={() => {
                    if (activeMainTab === 'front') setActiveFrontTab(tab.key);
                    else setActiveBackTab(tab.key);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    active
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
            {/* 新增自定义分区（2026-11-12）：默认归属当前分段 */}
            <button
              onClick={() => { setZonesOpen(true); openZoneAdd(); }}
              className="px-2 py-1.5 text-xs font-medium rounded-md text-muted-foreground hover:bg-muted hover:text-foreground inline-flex items-center gap-1"
              title="新增自定义分区计件"
            >
              <Plus className="size-3.5" /> 新增分区
            </button>
          </div>
        </div>
      )}

      {/* 内容区（key 里带刷新令牌：点「刷新」时整块按当前记录重新挂载重算，不写任何数据） */}
      <div className="flex-1 overflow-hidden" key={`${activeMainTab}-${activeFrontTab}-${activeBackTab}-${refreshTick}`}>
        {/* 前段子 tab 内容 */}
        {activeMainTab === 'front' && currentStageKey && (
          <Suspense fallback={CONTENT_SKELETON}>
            <StagePieceworkTable
              key={activeFrontTab}
              stageKey={activeFrontTab}
              records={commonRecords}
              setRecords={setCommonRecords}
              prices={prices}
              harvestRecords={harvestRecords}
              wageFormula={wageFormula}
            />
          </Suspense>
        )}

        {/* 后段子 tab 内容（harvest 用专用表，其他用通用表） */}
        {activeMainTab === 'back' && currentStageKey && (
          <Suspense fallback={CONTENT_SKELETON}>
            {backStageKey === 'harvest' ? (
              <HarvestPieceworkTable
                /* 2026-12-17：A/B 页签各挂一份（key 带分组，切换即重挂载）；关闭态 key 与原来一致 */
                key={`harvest-${abGroupOfActiveBackTab ?? 'all'}`}
                records={scopedHarvestRecords}
                setRecords={setScopedHarvestRecords}
                prices={prices}
                allRecords={records}
                abGroup={abGroupOfActiveBackTab}
              />
            ) : (
              <StagePieceworkTable
                key={backStageKey}
                stageKey={backStageKey}
                records={commonRecords}
                setRecords={setCommonRecords}
                prices={prices}
                harvestRecords={harvestRecords}
                wageFormula={wageFormula}
              />
            )}
          </Suspense>
        )}

        {/* 月度预览总表 */}
        {activeMainTab === 'monthly' && mountedTabs.has('monthly') && (
          <Suspense fallback={CONTENT_SKELETON}>
            <MonthlySummaryTable records={records} prices={prices} harvestGroups={harvestGroups} />
          </Suspense>
        )}

        {/* 借调核算（2026-09-25 新增功能模块一） */}
        {activeMainTab === 'lending' && mountedTabs.has('lending') && (
          <Suspense fallback={CONTENT_SKELETON}>
            <LendingPanel />
          </Suspense>
        )}
      </div>

      {/* 岗位/单价设置弹窗 */}
      <PositionPriceSettings
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        prices={prices}
        onSave={setPrices}
        wageFormula={wageFormula}
        onWageFormulaChange={handleSetWageFormula}
        recordMonthKeys={pieceworkMonthKeys}
        onBackfillMonthRecords={handleBackfillAfterPriceSave}
      />

      {/* 自定义分区管理弹窗（2026-11-12） */}
      {zonesOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50">
          <div className="w-[92%] max-w-xl bg-card rounded-lg border border-border shadow-xl overflow-hidden flex flex-col">
            <div className="flex items-center justify-between px-4 py-3 border-b border-border">
              <h3 className="text-sm font-semibold text-foreground">自定义分区计件</h3>
              <button onClick={() => { setZonesOpen(false); setZoneForm(null); }} className="text-muted-foreground hover:text-foreground" title="关闭">
                <X className="size-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-auto p-4 space-y-3">
              {/* 分区列表 */}
              {zones.length === 0 && !zoneForm && (
                <div className="text-xs text-muted-foreground py-6 text-center">
                  还没有自定义分区。点击下方「新增分区」，选择计算方式后即可在页签中使用。
                </div>
              )}
              {zones.map(z => (
                <div key={z.key} className="flex items-center gap-2 rounded-md border border-border px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-foreground truncate">{z.label}</div>
                    <div className="text-2xs text-muted-foreground">
                      {z.section === 'front' ? '前段' : '后段'} · {z.mode === 'group' ? '小组模式（小组产量均摊、单价共享，产量÷小组人数×单价=个人工资）' : '单人模式（产量×单价=个人工资）'}
                    </div>
                  </div>
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openZoneEdit(z)} title="编辑">
                    <Pencil className="size-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive hover:text-destructive" onClick={() => removeZone(z)} title="删除分区">
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              ))}
              {/* 新增 / 编辑表单 */}
              {zoneForm && (
                <div className="rounded-md border border-primary/40 bg-primary/5 px-3 py-3 space-y-2.5">
                  <div className="text-xs font-semibold text-foreground">{zoneForm.key ? '编辑分区' : '新增分区'}</div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground w-20 shrink-0">分区名称</span>
                    <input
                      value={zoneForm.label}
                      onChange={e => setZoneForm({ ...zoneForm, label: e.target.value })}
                      placeholder="如：菌渣处理计件"
                      className="h-7 flex-1 rounded-md border border-border bg-background px-2 text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground w-20 shrink-0">归属分段</span>
                    {zoneForm.key ? (
                      <span className="text-xs text-foreground">{zoneForm.section === 'front' ? '前段' : '后段'}（不可修改）</span>
                    ) : (
                      <div className="flex gap-1">
                        {(['front', 'back'] as const).map(s => (
                          <button
                            key={s}
                            onClick={() => setZoneForm({ ...zoneForm, section: s })}
                            className={`px-3 py-1 text-xs rounded-md border ${zoneForm.section === s ? 'bg-primary text-primary-foreground border-primary' : 'text-muted-foreground border-border hover:bg-muted'}`}
                          >
                            {s === 'front' ? '前段' : '后段'}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex items-start gap-2">
                    <span className="text-xs text-muted-foreground w-20 shrink-0 pt-1">计算方式</span>
                    <div className="flex-1 grid grid-cols-2 gap-2">
                      <button
                        onClick={() => setZoneForm({ ...zoneForm, mode: 'individual' })}
                        className={`text-left px-3 py-2 rounded-md border text-xs ${zoneForm.mode === 'individual' ? 'bg-primary text-primary-foreground border-primary' : 'text-muted-foreground border-border hover:bg-muted'}`}
                      >
                        <div className="font-semibold">单人模式</div>
                        <div className="text-2xs mt-0.5 opacity-80">添加当日默认人员；工资 = 产量 × 单价</div>
                      </button>
                      <button
                        onClick={() => setZoneForm({ ...zoneForm, mode: 'group' })}
                        className={`text-left px-3 py-2 rounded-md border text-xs ${zoneForm.mode === 'group' ? 'bg-primary text-primary-foreground border-primary' : 'text-muted-foreground border-border hover:bg-muted'}`}
                      >
                        <div className="font-semibold">小组模式</div>
                        <div className="text-2xs mt-0.5 opacity-80">添加当日默认小组的组员；小组产量均摊、单价共享，工资 = 产量 ÷ 小组人数 × 单价</div>
                      </button>
                    </div>
                  </div>
                  <div className="text-2xs text-muted-foreground leading-relaxed">
                    添加分区后，请到「岗位/单价设置」中配置该分区的岗位名称、计件绩效、共享单价、计件单位、班组长平均、个人工资是否计入与默认人员（小组模式在计件页的「小组配置」中维护组员）。
                  </div>
                  <div className="flex justify-end gap-2 pt-1">
                    <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setZoneForm(null)}>取消</Button>
                    <Button size="sm" className="h-7 text-xs" onClick={submitZoneForm}>保存</Button>
                  </div>
                </div>
              )}
              {!zoneForm && (
                <div className="flex justify-start">
                  <Button variant="outline" size="sm" className="h-7 text-xs" onClick={openZoneAdd}>
                    <Plus className="size-3.5 mr-1" /> 新增分区
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 年度计划录入弹窗（R3-4：装袋/搔菌/采收三项） */}
      {planOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50">
          <div className="w-[92%] max-w-3xl max-h-[85vh] bg-card rounded-lg border border-border shadow-xl overflow-hidden flex flex-col">
            <div className="flex items-center justify-between px-4 py-3 border-b border-border">
              <h3 className="text-sm font-semibold text-foreground">年度计划</h3>
              <button
                onClick={() => setPlanOpen(false)}
                className="text-muted-foreground hover:text-foreground"
                title="关闭"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-auto">
              <Suspense
                fallback={
                  <div className="p-8 text-center text-sm text-muted-foreground">加载中...</div>
                }
              >
                <StageAnnualPlanSettings />
              </Suspense>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
