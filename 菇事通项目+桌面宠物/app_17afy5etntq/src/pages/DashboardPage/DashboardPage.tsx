import { useState, useMemo, useCallback, useRef, useEffect, Suspense, lazy, useTransition } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppData } from '@/components/Layout';
import { ModuleRefreshButton } from '@/components/ModuleRefreshButton';
import { PageHeader } from '@/components/layout/PageHeader';
import { useModuleRefresh } from '@/hooks/useModuleRefresh';
import {
  calcDailyOutput,
  type IPieceworkRecord,
  type IFinishedProductRecord,
} from '@/data/personnel';
import { runVerification, loadFinishedProductRecords } from '@/services/dataVerification';
import {
  CalendarDays, ChevronDown, X, Filter, CheckCircle2, RotateCw, Clock,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  getAllYearFiles,
  type YearFileEntry,
} from '@/services/multiYearFileService';
import { usePermission } from '@/hooks/usePermission';
import { usePageActivation } from '@/hooks/usePageActive';
import {
  shouldUseBridgeData,
  useReadonlyBridge,
  formatFetchedAt,
  type ICapacityDataSnapshot,
} from '@/services/readonlyDataBridge';

const ProductionStatsPanel = lazy(() => import('./sections/ProductionStatsPanel'));
const HarvestPlanPanel = lazy(() => import('./sections/HarvestPlanPanel'));
const HarvestCostPanel = lazy(() => import('./sections/HarvestCostPanel'));
const ActualHarvestPanel = lazy(() => import('./sections/ActualHarvestPanel'));
// 2026-12-12 新增：双孢菇「员工一览」（复刻监测看板，数据只用双孢菇）
const BsmStaffOverview = lazy(() => import('./sections/BsmStaffOverview'));

const YEAR_OPTIONS = [2024, 2025, 2026, 2027, 2028];
const MONTH_OPTIONS = Array.from({ length: 12 }, (_, i) => i + 1);

/** 菇类默认颜色映射（当菇类未配置 color 时使用） */
const MUSHROOM_COLORS = [
  '#3b82f6', '#22c55e', '#f59e0b', '#ef4444',
  '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16',
];

function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

export default function DashboardPage() {
  const navigate = useNavigate();
  const { employees, attendanceRecords, pieceworkRecords, mushroomConfig, numberConfig, bsmEmployees, bsmAttendanceRecords, setBsmEmployees } = useAppData();

  // ===== 权限与只读数据桥接（R1-4 / Q10：Boos-OA 复用本页作为"双孢菇生产数据监测"） =====
  const { role: permRole } = usePermission();
  const isBoosOa = permRole === 'boos_oa';
  const useBridgeCap = shouldUseBridgeData('capacity_data');
  const { snapshot: capSnapshot, refresh: refreshCap, loading: capLoading } = useReadonlyBridge('capacity_data');
  const capFetchedAtLabel = useBridgeCap ? formatFetchedAt('capacity_data') : '';
  // 只读角色/Boos-OA：计件记录 / 双孢菇人员 / 库房入库均取自 ro_cache 快照（只读渲染）；
  // 编辑者/文员端维持本地数据源，统计口径不变
  const capPayload: ICapacityDataSnapshot | null = useBridgeCap
    ? ((capSnapshot?.payload as ICapacityDataSnapshot | undefined) ?? null)
    : null;
  const effectivePieceworkRecords = capPayload ? capPayload.pieceworkRecords : pieceworkRecords;
  const effectiveBsmEmployees = capPayload ? capPayload.bsmEmployees : bsmEmployees;

  // 合并鹿茸菇 + 双孢菇两个部门的员工数据仅用于数据核对（runVerification）；
  // 部门筛选/统计一律以双孢菇部门为准（R2-2：部门下拉仅列双孢菇部门）
  const allEmployees = useMemo(() => [...employees, ...effectiveBsmEmployees], [employees, effectiveBsmEmployees]);

  // === 筛选状态 ===
  const [selectedDepts, setSelectedDepts] = useState<string[]>([]);
  const [deptDropdownOpen, setDeptDropdownOpen] = useState(false);
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [month, setMonth] = useState(() => new Date().getMonth() + 1);
  const [dayInput, setDayInput] = useState('');
  const [isPending, startTransition] = useTransition();
  /**
   * 模块级刷新：按当前所选年月/日报日的现有记录重算看板派生结果
   * （日产量、出勤率、人效、成本分摊、图表数据）。
   * 只触发一次重算渲染，不写回、不上传、不改任何录入数据。
   */
  const { refresh: handleModuleRefresh } = useModuleRefresh();
  const deptDropdownRef = useRef<HTMLDivElement>(null);

  // === 多年文件管理 ===
  const [yearFiles, setYearFiles] = useState<YearFileEntry[]>(() => getAllYearFiles());

  // 当前选中年份是否有对应文件
  const availableYearOptions = useMemo(() => {
    return Array.from(new Set([...YEAR_OPTIONS, ...yearFiles.map((item) => item.year), year]))
      .sort((a, b) => a - b);
  }, [yearFiles, year]);

  // === 库房成品入库记录（实际采收面板数据源；focus/storage 变化时刷新） ===
  const [storageTick, setStorageTick] = useState(0);
  const storageRecords = useMemo<IFinishedProductRecord[]>(
    () => loadFinishedProductRecords(),
    // storageTick 变化时重新读取（focus/storage 事件触发）
    [storageTick],
  );
  // 2026-11-06 Keep-Alive：从别的主界面页面切回时重新读取（页面不再随路由卸载，
  // focus/storage 事件覆盖不到「同窗口内切页」这种场景）
  usePageActivation(() => setStorageTick((k) => k + 1));

  useEffect(() => {
    const bump = () => setStorageTick((k) => k + 1);
    window.addEventListener('focus', bump);
    window.addEventListener('storage', bump);
    return () => {
      window.removeEventListener('focus', bump);
      window.removeEventListener('storage', bump);
    };
  }, []);

  // === 上传数据弹窗已移除（管理数据表入口删除，2026-09-19） ===

  const day = useMemo(() => {
    const trimmed = dayInput.trim();
    if (trimmed === '') return null;
    const num = parseInt(trimmed, 10);
    if (isNaN(num) || num < 1 || num > getDaysInMonth(year, month)) return null;
    return num;
  }, [dayInput, year, month]);

  const isDailyMode = day !== null;
  const dateStr = day ? `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` : '';
  const monthStr = `${year}-${String(month).padStart(2, '0')}`;

  // 部门列表（R2-2：仅双孢菇部门，数据源=双孢菇人员清单中出现的部门；Boos-OA/只读角色取快照）
  const departments = useMemo(() => {
    const deptSet = new Set<string>();
    effectiveBsmEmployees.forEach((e) => {
      if (e.department) deptSet.add(e.department);
    });
    return Array.from(deptSet).sort();
  }, [effectiveBsmEmployees]);

  // 点击外部关闭部门下拉
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (deptDropdownRef.current && !deptDropdownRef.current.contains(e.target as Node)) {
        setDeptDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // === 筛选后的员工（仅双孢菇人员） ===
  const filteredEmployees = useMemo(() => {
    if (selectedDepts.length === 0) return effectiveBsmEmployees;
    return effectiveBsmEmployees.filter((e) => selectedDepts.includes(e.department));
  }, [effectiveBsmEmployees, selectedDepts]);

  const filteredEmployeeIds = useMemo(() => {
    return new Set(filteredEmployees.map((e) => e.id));
  }, [filteredEmployees]);

  // === 产能统计 ===
  const productionStats = useMemo(() => {
    const filteredRecords = effectivePieceworkRecords.filter((r) => {
      if (!filteredEmployeeIds.has(r.employeeId)) return false;
      if (isDailyMode) return r.date === dateStr;
      return r.date.startsWith(monthStr);
    });

    // 按菇类汇总产量
    const mushrooms: Record<string, number> = {};
    mushroomConfig.types.forEach((mt) => { mushrooms[mt.id] = 0; });

    filteredRecords.forEach((r) => {
      if (r.roomOutputs && r.roomOutputs.length > 0) {
        r.roomOutputs.forEach((ro) => {
          mushroomConfig.types.forEach((mt) => {
            mushrooms[mt.id] += ro.mushrooms[mt.id] || 0;
          });
        });
      } else {
        mushroomConfig.types.forEach((mt) => {
          mushrooms[mt.id] += r.mushrooms[mt.id] || 0;
        });
      }
    });

    // 保留两位小数
    mushroomConfig.types.forEach((mt) => {
      mushrooms[mt.id] = Number(mushrooms[mt.id].toFixed(2));
    });

    const totalOutput = calcDailyOutput(mushrooms);

    // 构建图表数据
    const chartData = mushroomConfig.types.map((mt, idx) => ({
      name: mt.name,
      value: mushrooms[mt.id] || 0,
      color: mt.color || MUSHROOM_COLORS[idx % MUSHROOM_COLORS.length],
      id: mt.id,
    }));

    const pieData = chartData
      .filter((d) => d.value > 0)
      .map((d) => ({
        name: d.name,
        value: d.value,
        color: d.color,
      }));

    return { mushrooms, totalOutput, chartData, pieData };
  }, [effectivePieceworkRecords, filteredEmployeeIds, mushroomConfig, isDailyMode, dateStr, monthStr]);

  // === 异常数据统计（与数据核对页共用真实成品入库比对逻辑） ===
  const anomalyCount = useMemo(() => {
    if (!isDailyMode || !day) return 0;

    try {
      const verificationResults = runVerification(
        dateStr,
        '全部',
        loadFinishedProductRecords(),
        effectivePieceworkRecords,
        allEmployees,
        mushroomConfig,
        numberConfig,
      );
      return verificationResults.filter((r) => !r.totalMatch).length;
    } catch {
      return 0;
    }
  }, [isDailyMode, day, dateStr, effectivePieceworkRecords, allEmployees, mushroomConfig, numberConfig]);

  // === 跳转数据核对 ===
  const handleJumpToVerify = useCallback(() => {
    if (!isDailyMode) {
      toast.warning('请先选择具体日期，再查看异常数据');
      return;
    }
    // 存储跳转参数到 sessionStorage，供 PieceworkPage 读取
    sessionStorage.setItem('dashboard_jump_verify', JSON.stringify({
      year,
      month,
      day,
      departments: selectedDepts,
    }));
    navigate('/piecework');
    toast.info('已跳转至数据核对页面');
  }, [isDailyMode, year, month, day, selectedDepts, navigate]);

  // === 部门多选操作 ===
  const toggleDept = useCallback((dept: string) => {
    setSelectedDepts((prev) =>
      prev.includes(dept) ? prev.filter((d) => d !== dept) : [...prev, dept]
    );
  }, []);

  const clearDepts = useCallback(() => setSelectedDepts([]), []);

  const selectAllDepts = useCallback(() => setSelectedDepts([...departments]), [departments]);

  return (
    <div className="flex flex-col h-full bg-background overflow-hidden">
      <PageHeader
        title={isBoosOa ? '双孢菇生产数据监测' : '双孢菇数据分析'}
        subtitle="产能、采收与成本的部门级只读分析看板"
        tone="brand"
      />
      {/* 顶部工具栏 */}
      <div className="shrink-0 border-b border-border bg-card px-4 py-3">
        <div className="flex items-center gap-3 flex-wrap">
          {useBridgeCap && (
            <>
              {capFetchedAtLabel && (
                <span
                  className="flex items-center gap-1 h-8 px-2 text-xs text-muted-foreground"
                  title="只读快照数据截至时间"
                >
                  <Clock className="size-3" />
                  数据截至 {capFetchedAtLabel}
                </span>
              )}
              <button
                onClick={() => { void refreshCap(); }}
                disabled={capLoading}
                className="flex items-center gap-1.5 h-8 px-3 text-xs border border-border rounded-md bg-background hover:bg-accent transition-colors disabled:opacity-50"
                title="获取最新查阅数据（双孢菇产能数据）"
              >
                <RotateCw className={`size-3.5 ${capLoading ? 'animate-spin' : ''}`} />
                刷新
              </button>
            </>
          )}

          {/* 部门多选 */}
          <div className="relative" ref={deptDropdownRef}>
            <button
              onClick={() => setDeptDropdownOpen(!deptDropdownOpen)}
              className="flex items-center gap-1.5 h-8 px-3 text-xs border border-border rounded-md bg-background hover:bg-accent transition-colors min-w-[140px]"
            >
              <Filter className="size-3.5 text-muted-foreground" />
              <span className={selectedDepts.length > 0 ? 'text-foreground' : 'text-muted-foreground'}>
                {selectedDepts.length > 0 ? `已选 ${selectedDepts.length} 个部门` : '选择部门'}
              </span>
              <ChevronDown className={`size-3 text-muted-foreground transition-transform ${deptDropdownOpen ? 'rotate-180' : ''}`} />
            </button>

            {deptDropdownOpen && (
              <div className="absolute top-full left-0 mt-1 w-48 bg-card border border-border rounded-md shadow-lg z-50 py-2">
                <div className="px-3 py-1.5 border-b border-border flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">部门筛选</span>
                  <button onClick={clearDepts} className="text-xs text-primary hover:underline">
                    清空
                  </button>
                </div>
                <div className="max-h-48 overflow-y-auto py-1">
                  {departments.map((dept) => (
                    <label
                      key={dept}
                      className="flex items-center gap-2 px-3 py-1.5 hover:bg-muted cursor-pointer text-xs"
                    >
                      <input
                        type="checkbox"
                        checked={selectedDepts.includes(dept)}
                        onChange={() => toggleDept(dept)}
                        className="size-3.5 rounded border-border"
                      />
                      <span className="text-foreground">{dept}</span>
                    </label>
                  ))}
                </div>
                <div className="px-3 py-1.5 border-t border-border">
                  <button onClick={selectAllDepts} className="text-xs text-primary hover:underline w-full text-left">
                    全选
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 已选部门标签 */}
          {selectedDepts.length > 0 && (
            <div className="flex items-center gap-1 flex-wrap">
              {selectedDepts.map((dept) => (
                <span
                  key={dept}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-2xs bg-primary/10 text-primary border border-primary/20"
                >
                  {dept}
                  <button onClick={() => toggleDept(dept)} className="hover:text-primary/70">
                    <X className="size-2.5" />
                  </button>
                </span>
              ))}
            </div>
          )}

          {/* 年 */}
          <div className="flex items-center gap-1">
            <CalendarDays className="size-3.5 text-muted-foreground" />
            <select
              value={year}
              onChange={(e) => { startTransition(() => { setYear(Number(e.target.value)); setDayInput(''); }); }}
              className="h-8 px-2 text-xs border border-border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-primary"
            >
              {availableYearOptions.map((y) => <option key={y} value={y}>{y}年</option>)}
            </select>
          </div>

          {/* 月 */}
          <select
            value={month}
            onChange={(e) => { startTransition(() => { setMonth(Number(e.target.value)); setDayInput(''); }); }}
            className="h-8 px-2 text-xs border border-border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-primary"
          >
            {MONTH_OPTIONS.map((m) => <option key={m} value={m}>{m}月</option>)}
          </select>

          {/* 日 */}
          <div className="flex items-center gap-1">
            <span className="text-xs text-muted-foreground">日</span>
            <input
              type="number"
              min={1}
              max={getDaysInMonth(year, month)}
              value={dayInput}
              onChange={(e) => setDayInput(e.target.value)}
              placeholder={`1-${getDaysInMonth(year, month)}`}
              className="w-20 h-8 px-2 text-xs border border-border rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          {/* 模式标签 */}
          <span className={`text-xs px-2 py-0.5 rounded ${isDailyMode ? 'bg-success/10 text-success border border-success/25' : 'bg-info/10 text-info border border-info/25'}`}>
            {isDailyMode ? `${dateStr} 日报` : `${year}年${month}月 月报`}
          </span>

          <ModuleRefreshButton moduleLabel="看板分析" onRefresh={handleModuleRefresh} />

          {yearFiles.length > 0 && (
            <span
              className="flex items-center gap-1 h-8 px-2 text-xs text-muted-foreground"
              title={`已上传 ${yearFiles.length} 个年度数据文件`}
            >
              <CheckCircle2 className="size-3.5 text-success shrink-0" />
              <span>{yearFiles.length} 个年度数据</span>
            </span>
          )}
        </div>
      </div>

      {/* 主内容区域 */}
      <div className="flex-1 overflow-auto p-4 space-y-6">
        {/* 员工一览（2026-12-12：复刻鹿茸菇监测看板，数据只用双孢菇人员 + 双孢菇出勤） */}
        {!isBoosOa && (
          <Suspense fallback={<div className="h-32 animate-pulse bg-muted/30 rounded-lg" />}>
            <BsmStaffOverview
              employees={effectiveBsmEmployees}
              attendanceRecords={bsmAttendanceRecords}
              year={year}
              month={month}
              day={day}
              onSaveEmployee={(emp) => {
                // 只写双孢菇人员数组，避免影响鹿茸菇档案
                setBsmEmployees((prev) => prev.map((e) => (e.id === emp.id ? emp : e)));
              }}
              editable={!useBridgeCap}
            />
          </Suspense>
        )}

        {/* 采收计划（R2-3：年度 + 季/月/周/日四级推算） */}
        <Suspense fallback={<div className="h-40 animate-pulse bg-muted/30 rounded-lg" />}>
          <HarvestPlanPanel year={year} month={month} />
        </Suspense>

        {/* 实际采收（R2-5：日/周/月/季/年 + 计划完成率） */}
        <Suspense fallback={<div className="h-40 animate-pulse bg-muted/30 rounded-lg" />}>
          <ActualHarvestPanel
            year={year}
            month={month}
            day={day}
            storageRecords={capPayload ? capPayload.finishedProductStorage : storageRecords}
          />
        </Suspense>

        {/* 采收成本（R2-4：每日/每周/月度用工成本/年度） */}
        <Suspense fallback={<div className="h-40 animate-pulse bg-muted/30 rounded-lg" />}>
          <HarvestCostPanel
            year={year}
            month={month}
            day={day}
            pieceworkRecords={effectivePieceworkRecords}
            mushroomConfig={mushroomConfig}
            employees={effectiveBsmEmployees}
            attendanceRecords={bsmAttendanceRecords}
          />
        </Suspense>

        {/* 产能信息（保留：菇类产量占比/柱图/异常数据入口） */}
        <Suspense fallback={<div className="h-80 animate-pulse bg-muted/30 rounded-lg" />}>
          <ProductionStatsPanel
            totalOutput={productionStats.totalOutput}
            chartData={productionStats.chartData}
            pieData={productionStats.pieData}
            isDailyMode={isDailyMode}
            anomalyCount={anomalyCount}
            onJumpToVerify={handleJumpToVerify}
          />
        </Suspense>
      </div>
    </div>
  );
}
