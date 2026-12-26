/**
 * 包月计时核算（2026-10-19 需求 3.x；2026-10-21 增补部门 / 停产日 / 底薪默认 2800）
 *
 * 名单来源：总工资核算中核算方式 = 包月 / 计时 / 混合 的人员。
 * 数据来源：智能考勤（出勤/半天 = 有效出勤，加班小时 = 计时小时）。
 * 本页是这四项数据唯一可编辑入口，总工资核算只读引用：
 *   计时出勤（天）/ 计时（小时）/ 出勤（元）/ 计时（元）。
 *
 * 2026-10-22 增量：
 *   - 自动采集「其他阶段计件日」：当日出勤/加班不计入计时出勤，显示为「计件」，
 *     天数与超时小时同步到总工资核算的出勤信息栏；支持人工审核修复（关闭自动扣除 / 逐日改判）。
 *
 * 2026-10-23 增量：
 *   - 停产日口径修正：当日有计件记录（任意阶段）→ 按计件核算；
 *     无计件记录 → 正常出勤与加班照常计入计时出勤天数与计时小时。
 *
 * 2026-10-21 增量：
 *   - 新增「部门」列与部门筛选；
 *   - 新增「停产日设定」：选择部门 → 设定停产日期（未设置 = 正常生产），
 *     停产日按当日有无计件记录分别核算（2026-10-23 口径）；
 *   - 底薪默认 2800（可手动修正）。
 */
import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, CheckCircle2, Download, Search, Settings2, Users, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { MonthPicker } from '@/components/DatePicker';
import { toast } from 'sonner';
import { ATTENDANCE_STATUS_CONFIG, type IAttendanceRecord, type IEmployee } from '@/data/personnel';
import { CALC_MODE_LABEL } from './wageColumns';
import {
  computeTimedCalc,
  daysInMonth,
  getPersonConfig,
  loadTimedConfigs,
  loadTimedSettings,
  matchTimedNames,
  patchPersonConfig,
  saveTimedSettings,
  fullAttendDaysOf,
  effectiveFullAttendDaysOf,
  withFullAttendDaysForMonth,
  DEFAULT_BASE_SALARY,
  HOURS_PER_DAY,
  prevMonthOf,
  genderBaseOf,
  hasGenderBaseConfigured,
  type ITimedCalcResult,
  type ITimedCalcSettings,
  type ITimedConfigStore,
  type ITimedPersonConfig,
  type TimedScope,
} from './timedCalc';
import {
  loadStopDates,
  saveStopDates,
  productionStageOf,
  type ProductionStopStore,
} from '@/services/performanceSettings';
import { exportTimedCalcWorkbook } from './wageDetailExport';

interface IProps {
  year: number;
  month: number;
  onMonthChange: (y: number, m: number) => void;
  /** 总工资核算名单（全量，不按姓名查询过滤） */
  rows: Array<{ name: string; mode: string; employeeId?: string }>;
  employees: IEmployee[];
  attendanceRecords: IAttendanceRecord[];
  /** 自动采集：其他阶段计件日（姓名 → 日号集合；2026-10-22） */
  autoPieceDays: Map<string, Set<number>>;
  /** 任意阶段（含本阶段）计件日（姓名 → 日号集合；2026-10-23 停产日判定：有计件 → 计件） */
  pieceDays?: Map<string, Set<number>>;
  /** 设定/底薪变更后通知父级重算总工资 */
  onChanged: () => void;
}

const MODE_OF_TIMED = new Set(['monthly', 'time', 'mixed']);

export default function MonthlyTimedCalcPage({
  year, month, onMonthChange, rows, employees, attendanceRecords, autoPieceDays, pieceDays, onChanged,
}: IProps) {
  /** 包月计时配置 / 满勤天数按月存储：统一使用补零键（YYYY-MM），与手机端查询口径一致 */
  const monthKey = `${year}-${String(month).padStart(2, '0')}`;
  const [settings, setSettings] = useState<ITimedCalcSettings>(() => loadTimedSettings());
  const [configs, setConfigs] = useState<ITimedConfigStore>(() => loadTimedConfigs());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogTargets, setDialogTargets] = useState<string[]>([]);
  /** 姓名批量查询（2026-10-20 需求 4）：支持一次粘贴多个姓名 */
  const [nameQuery, setNameQuery] = useState('');
  /** 2026-10-21：停产日（按月 / 按阶段；与绩效设置共用 perf_stop_dates） */
  const [stopDates, setStopDates] = useState<ProductionStopStore>(() => loadStopDates());
  const [stopDialogOpen, setStopDialogOpen] = useState(false);
  /** 部门筛选（'' = 全部） */
  const [deptFilter, setDeptFilter] = useState('');

  /** 部门候选（人员信息中实际录入的部门，去空去重升序） */
  const departmentOptions = useMemo(
    () => Array.from(new Set(employees.map(e => (e.department || '').trim()).filter(Boolean)))
      .sort((a, b) => a.localeCompare(b, 'zh')),
    [employees],
  );

  // 名单只保留三种核算方式
  const timedRows = useMemo(
    () => rows.filter(r => MODE_OF_TIMED.has(r.mode)),
    [rows],
  );

  // 姓名批量查询结果（双向包含；未命中的关键词单独回报给页面提示）
  const nameQueryResult = useMemo(
    () => matchTimedNames(timedRows.map(r => r.name), nameQuery),
    [timedRows, nameQuery],
  );

  const handleExport = async () => {
    if (visibleResults.length === 0) {
      toast.error('当前查询结果为空，无可导出数据');
      return;
    }
    try {
      await exportTimedCalcWorkbook({ year, month, results: visibleResults });
      toast.success(
        `${month}月-包月计时核算表已导出（${visibleResults.length} 人${
          nameQuery.trim() ? '，按当前查询筛选' : ''
        }）`
      );
    } catch (err) {
      console.error('包月计时核算表导出失败', err);
      toast.error('导出失败，请重试');
    }
  };

  const results = useMemo(
    () => computeTimedCalc({
      year, month, rows: timedRows, employees, attendanceRecords, settings, configs, stopDates, autoPieceDays, pieceDays,
    }),
    [year, month, timedRows, employees, attendanceRecords, settings, configs, stopDates, autoPieceDays, pieceDays],
  );

  /** 姓名查询 + 部门筛选后的可见明细（导出与合计都以它为准） */
  const visibleResults = useMemo(() => {
    const allowed = new Set(nameQueryResult.matched);
    return results.filter(r =>
      allowed.has(r.name) && (!deptFilter || r.department === deptFilter),
    );
  }, [results, nameQueryResult, deptFilter]);

  // 名单变化后清理失效勾选
  useEffect(() => {
    setSelected(prev => {
      const names = new Set(timedRows.map(r => r.name));
      const next = new Set([...prev].filter(n => names.has(n)));
      return next.size === prev.size ? prev : next;
    });
  }, [timedRows]);

  const updateSettings = (patch: Partial<ITimedCalcSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveTimedSettings(next);
    onChanged();
  };

  /**
   * 满勤天数（按月）：写入 fullAttendDaysByMonth[monthKey]，并同步「当前值」。
   * 2026-11-27：满勤天数改按月存储，切换月份时输入框显示的是该月独立值。
   */
  const updateFullAttendDays = (days: number) => {
    const next = withFullAttendDaysForMonth(settings, monthKey, days);
    setSettings(next);
    saveTimedSettings(next);
    onChanged();
  };

  /**
   * 满勤核算功能键（2026-10-28）
   *
   * 约定：核算周期为「次月 1 日核算上月」，因此启用时自动把核算月份切到上月。
   * 口径：计时（小时）= 加班小时 + max(0, 计时出勤 − 满勤天数) × 8；出勤工资封顶在满勤天数。
   */
  const handleToggleFullAttend = (on: boolean) => {
    updateSettings({ fullAttendMode: on });
    if (!on) {
      toast.success('已关闭满勤核算，恢复「加班小时即计时小时」口径');
      return;
    }
    const prev = prevMonthOf(year, month);
    if (prev.year !== year || prev.month !== month) {
      onMonthChange(prev.year, prev.month);
      toast.success(
        `满勤核算已启用：已按「次月 1 日核算上月」切换到 ${prev.year} 年 ${prev.month} 月`
        + `（超出满勤按 ${HOURS_PER_DAY} 小时/天折算，出勤工资封顶满勤天数）`,
      );
    } else {
      toast.success(`满勤核算已启用（超出满勤按 ${HOURS_PER_DAY} 小时/天折算，出勤工资封顶满勤天数）`);
    }
  };

  const setBaseSalary = (name: string, value: number) => {    const next = { ...settings, baseSalaries: { ...settings.baseSalaries, [name]: value } };
    setSettings(next);
    saveTimedSettings(next);
    onChanged();
  };

  /** 清除某人的手动底薪 → 回退到按性别自动填入的默认底薪（2026-10-24） */
  const resetBaseSalary = (name: string) => {
    if (!Object.prototype.hasOwnProperty.call(settings.baseSalaries, name)) return;
    const nextBase = { ...settings.baseSalaries };
    delete nextBase[name];
    const next = { ...settings, baseSalaries: nextBase };
    setSettings(next);
    saveTimedSettings(next);
    onChanged();
  };

  const applyConfigs = (names: string[], cfg: ITimedPersonConfig) => {
    let next = configs;
    for (const n of names) next = patchPersonConfig(next, monthKey, n, cfg);
    setConfigs(next);
    onChanged();
    const extra: string[] = [];
    if (cfg.scope === 'whole') {
      extra.push(cfg.ignoreAutoPiece ? '不自动扣除计件日' : '自动扣除其他阶段计件日');
    }
    if (cfg.restoreDates && cfg.restoreDates.length > 0) extra.push(`恢复计时 ${cfg.restoreDates.length} 天`);
    if (cfg.excludeDates && cfg.excludeDates.length > 0) extra.push(`人工计件 ${cfg.excludeDates.length} 天`);
    toast.success(
      `已设定 ${names.length} 人的出勤计时范围（${cfg.scope === 'whole' ? '整月' : `指定 ${cfg.dates.length} 天`}）` +
      (extra.length > 0 ? `｜${extra.join('，')}` : ''),
    );
  };

  const toggleSelect = (name: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name); else next.add(name);
      return next;
    });
  };
  /** 是否已被包月计时核算接管（与 TotalWagePage 的过滤口径一致） */
  const isApplied = (name: string) =>
    configs[monthKey]?.[name] !== undefined
    || (Number(settings.baseSalaries[name]) || 0) > 0
    || (Number(settings.hourlyRate) || 0) > 0
    // 2026-10-24：设置过男/女工底薪 → 全员按性别底薪接管
    || hasGenderBaseConfigured(settings);

  const allSelected = visibleResults.length > 0 && visibleResults.every(r => selected.has(r.name));
  const toggleSelectAll = () => {
    setSelected(allSelected ? new Set() : new Set(visibleResults.map(r => r.name)));
  };

  const totals = useMemo(() => {
    let base = 0, attDays = 0, hours = 0, attPay = 0, timedPay = 0, pieceDays = 0, pieceHours = 0;
    let overDays = 0, fullHours = 0, offsetHours = 0;
    for (const r of visibleResults) {
      base += r.baseSalary; attDays += r.attendDays; hours += r.totalHours;
      attPay += r.attendPay; timedPay += r.timedPay;
      pieceDays += r.pieceAttendDays; pieceHours += r.pieceOvertimeHours;
      overDays += r.overFullDays; fullHours += r.fullAttendHours; offsetHours += r.offsetHours || 0;
    }
    return {
      base: Math.round(base * 100) / 100,
      attDays: Math.round(attDays * 10) / 10,
      hours: Math.round(hours * 10) / 10,
      attPay: Math.round(attPay * 100) / 100,
      timedPay: Math.round(timedPay * 100) / 100,
      pieceDays: Math.round(pieceDays * 10) / 10,
      pieceHours: Math.round(pieceHours * 10) / 10,
      overDays: Math.round(overDays * 10) / 10,
      fullHours: Math.round(fullHours * 10) / 10,
      offsetHours: Math.round(offsetHours * 10) / 10,
    };
  }, [visibleResults]);

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* 工具栏：月份 + 计时单价 + 满勤天数 + 批量设定 */}
      <div className="shrink-0 flex flex-wrap items-center gap-3 px-4 py-2.5 border-b border-border bg-card">
        <span className="text-sm font-semibold">包月计时核算</span>
        <MonthPicker year={year} month={month} onMonthChange={({ year: y, month: m }) => onMonthChange(y, m)} />
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground">计时单价：</span>
          <Input
            type="number"
            name="timed-hourly-rate"
            aria-label="计时单价（元/小时）"
            step="0.01"
            value={settings.hourlyRate || ''}
            onChange={e => updateSettings({ hourlyRate: parseFloat(e.target.value) || 0 })}
            className="h-7 w-20 text-xs text-right"
            placeholder="0.00"
            title="计时工资 = 计时小时 × 计时单价"
          />
          <span className="text-2xs text-muted-foreground">元/小时</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground">满勤天数：</span>
          <Input
            type="number"
            name="timed-full-attend-days"
            aria-label="满勤天数"
            step="0.5"
            value={fullAttendDaysOf(settings, monthKey) || ''}
            onChange={e => updateFullAttendDays(parseFloat(e.target.value) || 0)}
            className="h-7 w-16 text-xs text-right"
            placeholder="26"
            title="出勤工资 = 底薪 ÷ 满勤天数 × 有效出勤天数（按月分别设置）"
          />
          <span className="text-2xs text-muted-foreground">天</span>
        </div>
        {/* 2026-10-28：满勤核算功能键（默认核算上月；超出满勤折算计件小时 + 出勤工资封顶） */}
        <label
          className={`flex items-center gap-1.5 px-2 h-7 rounded-md border text-xs cursor-pointer select-none transition-colors ${
            settings.fullAttendMode
              ? 'border-primary/40 bg-primary/5 text-foreground font-medium'
              : 'border-border bg-background text-muted-foreground hover:bg-muted/40'
          }`}
          title={
            `满勤核算（默认次月 1 日核算上月）：\n`
            + `· 超出满勤天数 = 计时出勤 − 满勤天数（混合人员已扣除计件天数，不足满勤不倒扣）\n`
            + `· 计时（小时）= 加班小时 + 超出满勤天数 × ${HOURS_PER_DAY}\n`
            + `· 出勤工资封顶在满勤天数，超出部分只走计时小时，避免重复给钱`
          }
        >
          <input
            type="checkbox"
            name="timed-full-attend-mode"
            aria-label="满勤核算"
            className="size-3.5 accent-primary"
            checked={settings.fullAttendMode === true}
            onChange={e => handleToggleFullAttend(e.target.checked)}
          />
          满勤核算
        </label>
        {/* 2026-10-24：男工 / 女工默认底薪（按人员性别自动填入，可在表格逐人手动调整） */}
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground">男工底薪：</span>
          <Input
            type="number"
            name="timed-male-base-salary"
            aria-label="男工底薪"
            step="0.01"
            value={settings.maleBaseSalary ?? ''}
            onChange={e => updateSettings({ maleBaseSalary: e.target.value === '' ? undefined : (parseFloat(e.target.value) || 0) })}
            className="h-7 w-20 text-xs text-right"
            placeholder={String(DEFAULT_BASE_SALARY)}
            title={`男工默认底薪（默认 ${DEFAULT_BASE_SALARY} 元）：未单独填写底薪的男员工按此值计入出勤工资`}
          />
          <span className="text-2xs text-muted-foreground">元</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground">女工底薪：</span>
          <Input
            type="number"
            name="timed-female-base-salary"
            aria-label="女工底薪"
            step="0.01"
            value={settings.femaleBaseSalary ?? ''}
            onChange={e => updateSettings({ femaleBaseSalary: e.target.value === '' ? undefined : (parseFloat(e.target.value) || 0) })}
            className="h-7 w-20 text-xs text-right"
            placeholder={String(DEFAULT_BASE_SALARY)}
            title={`女工默认底薪（默认 ${DEFAULT_BASE_SALARY} 元）：未单独填写底薪的女员工按此值计入出勤工资`}
          />
          <span className="text-2xs text-muted-foreground">元</span>
        </div>
        {/* 2026-10-21：部门筛选 + 停产日设定 */}
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground">部门：</span>
          <select
            name="timed-dept-filter"
            aria-label="部门筛选"
            value={deptFilter}
            onChange={e => setDeptFilter(e.target.value)}
            className="h-7 text-xs border border-border rounded-md bg-background text-foreground px-1.5 max-w-[220px]"
            title="按部门筛选名单；停产日同样按部门设定"
          >
            <option value="">全部部门</option>
            {departmentOptions.map(d => <option key={d} value={d}>{d}</option>)}
          </select>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="h-8 text-xs"
          onClick={() => setStopDialogOpen(true)}
          title="选择部门 → 设定停产日期；未设置停产日期的部门视为正常生产"
        >
          <CalendarDays className="size-3.5 mr-1" /> 停产日设定
        </Button>
        <div className="flex-1" />
        {/* 姓名批量查询（2026-10-20 需求 4）：支持一次粘贴多个姓名 */}
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground">姓名查询：</span>
          <div className="relative">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground pointer-events-none" />
            <Input
              name="timed-name-query"
              aria-label="姓名批量查询"
              value={nameQuery}
              onChange={e => setNameQuery(e.target.value)}
              placeholder="可粘贴多个姓名，空格/逗号分隔"
              className="h-7 w-56 text-xs pl-7 pr-6"
              title="支持一次输入多个姓名（空格/逗号/顿号/分号/换行分隔），按包含匹配过滤名单"
            />
            {nameQuery && (
              <button
                type="button"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                onClick={() => setNameQuery('')}
                title="清空查询"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
          <span className="text-2xs text-muted-foreground whitespace-nowrap">
            {visibleResults.length}/{results.length} 人
            {nameQueryResult.missing.length > 0 && (
              <span className="ml-1 text-warning" title={`未找到：${nameQueryResult.missing.join('、')}`}>
                （未找到 {nameQueryResult.missing.length} 个）
              </span>
            )}
          </span>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="h-8 text-xs"
          disabled={visibleResults.length === 0}
          onClick={handleExport}
          title="导出当前（查询筛选后）的包月计时核算表"
        >
          <Download className="size-3.5 mr-1" /> 导出文件
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-8 text-xs"
          disabled={selected.size === 0}
          onClick={() => { setDialogTargets([...selected]); setDialogOpen(true); }}
          title="对勾选人员统一设定整月或指定日期的出勤计时"
        >
          <Users className="size-3.5 mr-1" /> 批量设定（{selected.size}）
        </Button>
      </div>

      {/* 口径说明 */}
      <div className="shrink-0 px-4 py-1.5 border-b border-border bg-muted/30 text-2xs text-muted-foreground">
        名单：总工资核算中核算方式为「包月 / 计时 / 混合」的人员。出勤计时数据取自智能考勤：有效出勤 = 出勤（1 天）/ 半天（0.5 天），
        计时小时 = 加班小时之和（<b className="text-foreground">当日未出勤但有加班记录时，加班小时照常计入</b>，只不加出勤天数）+ 超出满勤折算（开启「满勤核算」后）。出勤工资 = 底薪 ÷ 满勤天数 × 有效出勤天数（底薪按性别自动填入：
        <b className="text-foreground">男工底薪 / 女工底薪</b>，默认各 {DEFAULT_BASE_SALARY} 元，可在表格逐人手动调整，清空即恢复默认）；
        计时工资 = 计时小时 × 计时单价。
        整月人员统计当月全部有效考勤；指定日期人员只统计所选日期，其余日期按「计件」处理。
        <b className="text-foreground">自动采集</b>：本人所属部门以外的其他阶段当日有计件产量时，该日不计入计时出勤与计时小时，
        显示为「计件」并按计件出勤计入总工资核算出勤信息栏，核算方式自动按「混合」处理；可关闭自动扣除或逐日人工修正。
        <b className="text-foreground">停产日</b>（按部门设定，未设置 = 正常生产）：当日<b className="text-foreground">有计件记录</b>（任意阶段含本阶段）→ 当日按「计件」核算，不计入计时出勤；
        当日<b className="text-foreground">无计件记录</b> → 正常出勤与加班照常计入计时出勤天数与计时小时（产线停产期间上班的照常计出勤工资）。
        <b className="text-foreground">脱岗</b>（人员信息填写了脱岗日期）：本行出勤与计时数据全部为 0，并在总工资核算显示「脱岗」。
        未填底薪且未设计时单价、也未做月度设定的人员，总工资核算暂沿用原有手工录入值（标「未生效」）。
        <br />
        <b className="text-foreground">满勤核算</b>（功能键，默认次月 1 日核算上月）：满勤差 = 计时出勤 − 满勤天数
        （混合人员用<b className="text-foreground">已扣除计件天数</b>的计时出勤判定）。
        ① 差为负（不满满勤）→ 缺口用<b className="text-foreground">加班小时抵扣</b>，按 0.5 天（{HOURS_PER_DAY / 2} 小时）向下取整，
        不足半天的小时保留（例：加班 15 小时、缺 2 天需 16 小时 → 只抵 1.5 天 = 12 小时，剩 3 小时照算）；
        ② 差为正（超出满勤）→ 超出天数 × {HOURS_PER_DAY} 追加进计时小时（例：出勤 27 天、满勤 26 天、加班 6 小时 → 6 + 8 = 14 小时）；
        ③ 出勤工资<b className="text-foreground">封顶在满勤天数</b>，超出部分只走计时小时，避免同一天重复给钱。
      </div>

      {/* 预览表 */}
      <div className="flex-1 overflow-auto px-4 pb-3">
        <table className="w-full text-xs whitespace-nowrap border-collapse">
          <thead className="sticky top-0 z-20">
            <tr className="bg-muted border-b-2 border-border shadow-[0_2px_4px_-2px_rgba(0,0,0,0.15)]">
              <th className="w-8 py-2 px-2 bg-muted" style={{ position: 'sticky', left: 0, zIndex: 30 }}>
                <input
                  type="checkbox"
                  name="timed-select-all"
                  aria-label="全选/全不选"
                  className="size-3.5 accent-primary"
                  checked={allSelected}
                  onChange={toggleSelectAll}
                  title="全选/全不选"
                />
              </th>
              <th className="w-10 py-2 px-2 text-center">序号</th>
              <th className="w-24 py-2 px-2 text-left">姓名</th>
              <th className="w-40 py-2 px-2 text-left">部门</th>
              <th className="w-28 py-2 px-2 text-right">底薪（元）</th>
              <th className="w-20 py-2 px-2 text-center">满勤天数</th>
              <th className="w-20 py-2 px-2 text-center">核算方式</th>
              <th className="w-28 py-2 px-2 text-right">计时出勤（天）</th>
              <th className="w-24 py-2 px-2 text-right" title="计时小时合计：加班小时 + 超出满勤折算（开启「满勤核算」时）；当日未出勤但有加班记录也计入（只不加出勤天数）">计时（小时）</th>
              <th className="w-28 py-2 px-2 text-right" title="其他阶段计件日 + 人工标记计件日的出勤天数（同步至总工资核算「计件出勤」）">计件出勤（天）</th>
              <th className="w-24 py-2 px-2 text-right" title="计件日的加班小时（同步至总工资核算「出勤超时」）">计件超时（小时）</th>
              <th className="w-28 py-2 px-2 text-right">出勤工资（元）</th>
              <th className="w-28 py-2 px-2 text-right">计时工资（元）</th>
              <th className="py-2 px-2 text-left min-w-[620px]">当月计时出勤考勤表</th>
            </tr>
          </thead>
          <tbody>
            {visibleResults.length === 0 ? (
              <tr>
                <td colSpan={14} className="text-center text-muted-foreground py-10">
                  {results.length === 0
                    ? '当月总工资核算名单中没有「包月 / 计时 / 混合」人员'
                    : `没有匹配「${nameQuery.trim() || deptFilter}」的人员`}
                </td>
              </tr>
            ) : (
              visibleResults.map((r, idx) => (
                <tr key={r.name} className={`border-b border-border/50 hover:bg-muted/30 ${selected.has(r.name) ? 'bg-primary/5' : ''}`}>
                  <td className="py-1 px-2 text-center bg-background" style={{ position: 'sticky', left: 0, zIndex: 10 }}>
                    <input
                      type="checkbox"
                      name={`timed-select-${r.name}`}
                      aria-label={`选择 ${r.name}`}
                      className="size-3.5 accent-primary"
                      checked={selected.has(r.name)}
                      onChange={() => toggleSelect(r.name)}
                    />
                  </td>
                  <td className="py-1 px-2 text-center text-muted-foreground">{idx + 1}</td>
                  <td className="py-1 px-2">
                    <button
                      type="button"
                      className="font-medium hover:text-primary hover:underline"
                      title="点击设定该员工的出勤计时范围"
                      onClick={() => { setDialogTargets([r.name]); setDialogOpen(true); }}
                    >
                      {r.name}
                    </button>
                    <span className="ml-1 text-2xs text-muted-foreground">
                      {r.scope === 'whole' ? '整月' : `${r.dates.length} 天`}
                    </span>
                    {r.absent && (
                      <span
                        className="ml-1 text-2xs px-1 rounded bg-warning/10 text-warning"
                        title="脱岗日期已填写：工资核算所有数据为 0（含出勤与计时）"
                      >
                        脱岗 · 工资 0
                      </span>
                    )}
                    {r.autoPieceCount > 0 && (
                      <span
                        className="ml-1 text-2xs px-1 rounded bg-info/10 text-info"
                        title={`其他阶段有计件产量，自动按计件处理 ${r.autoPieceCount} 天（${r.autoPieceDays.join('、')}），不计入计时出勤`}
                      >
                        自动计件 {r.autoPieceCount} 天
                      </span>
                    )}
                    {!isApplied(r.name) && (
                      <span
                        className="ml-1 text-2xs px-1 rounded bg-warning/10 text-warning"
                        title="未填底薪、未设计时单价、也未做月度设定 → 总工资核算暂沿用原有手工录入值"
                      >
                        未生效
                      </span>
                    )}
                    {/* 2026-10-25：本月未匹配到智能考勤记录 → 提示采集/档案问题，而不是误判为「全月缺勤」 */}
                    {!r.absent && r.recordDays === 0 && (
                      <span
                        className="ml-1 text-2xs px-1 rounded bg-destructive/10 text-destructive"
                        title="本月没有匹配到该人员的智能考勤记录：请确认「智能考勤」当月已录入，且人员档案（姓名/工号）与考勤记录一致"
                      >
                        未采集到考勤
                      </span>
                    )}
                  </td>
                  <td className="py-1 px-2 text-muted-foreground">
                    {r.department
                      ? <span title={`停产日归口阶段：${productionStageOf(r.department) || '—'}`}>{r.department}</span>
                      : <span className="text-muted-foreground">—</span>}
                  </td>
                  <td className="py-1 px-2 text-right">
                    <div className="flex items-center justify-end gap-1">
                      {r.gender && (
                        <span
                          className="text-2xs text-muted-foreground shrink-0"
                          title={`性别：${r.gender}；未手动填写底薪时按「${r.gender}工底薪」自动填入`}
                        >
                          {r.gender}
                        </span>
                      )}
                      <Input
                        type="number"
                        name={`timed-base-${r.name}`}
                        aria-label={`${r.name} 底薪`}
                        step="0.01"
                        value={r.baseSalary || ''}
                        onChange={e => {
                          const raw = e.target.value;
                          // 2026-10-24：清空 = 恢复按性别自动填入的默认底薪
                          if (raw === '') { resetBaseSalary(r.name); return; }
                          setBaseSalary(r.name, parseFloat(raw) || 0);
                        }}
                        className="h-6 w-20 text-right text-xs ml-auto"
                        placeholder={String(genderBaseOf(settings, r.gender))}
                        title={
                          `底薪（${r.gender || '未知性别'}）：默认按${r.gender === '女' ? '女工' : '男工'}底薪 `
                          + `${genderBaseOf(settings, r.gender)} 元自动填入，可手动修正；清空输入框恢复默认`
                        }
                      />
                    </div>
                  </td>
                  <td className="py-1 px-2 text-center tabular-nums">{r.fullAttendDays || 0}</td>
                  <td className="py-1 px-2 text-center">{CALC_MODE_LABEL[r.mode as keyof typeof CALC_MODE_LABEL] ?? r.mode}</td>
                  <td className="py-1 px-2 text-right tabular-nums">
                    {r.attendDays}
                    {r.fullAttendGap !== 0 && (
                      <div
                        className={`text-2xs ${r.fullAttendGap < 0 ? 'text-destructive' : 'text-warning'}`}
                        title={
                          r.fullAttendGap < 0
                            ? `满勤差 ${r.fullAttendGap} 天：计时出勤 ${r.attendDays} 天 − 满勤 ${r.fullAttendDays} 天`
                              + `，缺口用加班小时抵扣 ${r.offsetHours}h（按 4 小时/半天向下取整，不足半天的小时保留）`
                            : `满勤差 +${r.fullAttendGap} 天：计时出勤 ${r.attendDays} 天 − 满勤 ${r.fullAttendDays} 天，超出部分按 ${HOURS_PER_DAY} 小时/天折算`
                        }
                      >
                        {r.fullAttendGap < 0 ? `缺 ${Math.abs(r.fullAttendGap)} 天` : `超 ${r.fullAttendGap} 天`}
                      </div>
                    )}
                  </td>
                  <td className="py-1 px-2 text-right tabular-nums">
                    {r.totalHours}
                    {(r.offsetHours > 0 || r.fullAttendHours > 0) && (
                      <div
                        className="text-2xs text-warning"
                        title={
                          `计时小时 = 加班 ${r.overtimeHours}h`
                          + (r.offsetHours > 0 ? ` − 抵扣满勤 ${r.offsetHours}h` : '')
                          + (r.fullAttendHours > 0 ? ` + 满勤折算 ${r.fullAttendHours}h` : '')
                        }
                      >
                        {r.overtimeHours}
                        {r.offsetHours > 0 ? `−${r.offsetHours}` : ''}
                        {r.fullAttendHours > 0 ? `+${r.fullAttendHours}` : ''}
                      </div>
                    )}
                  </td>
                  <td className="py-1 px-2 text-right tabular-nums text-info">{r.pieceAttendDays || 0}</td>
                  <td className="py-1 px-2 text-right tabular-nums text-info">{r.pieceOvertimeHours || 0}</td>
                  <td className="py-1 px-2 text-right tabular-nums">{r.attendPay.toFixed(2)}</td>
                  <td className="py-1 px-2 text-right tabular-nums">{r.timedPay.toFixed(2)}</td>
                  <td className="py-1 px-2 align-top">
                    <DayGrid result={r} />
                  </td>
                </tr>
              ))
            )}
          </tbody>
          {visibleResults.length > 0 && (
            <tfoot>
              <tr className="bg-muted/60 font-semibold border-t-2 border-border">
                <td className="py-1.5 px-2" style={{ position: 'sticky', left: 0, zIndex: 10, background: 'inherit' }} />
                <td className="py-1.5 px-2 text-center">合计</td>
                <td className="py-1.5 px-2">
                  {visibleResults.length} 人
                  {visibleResults.length !== results.length && (
                    <span className="ml-1 font-normal text-muted-foreground">（共 {results.length} 人）</span>
                  )}
                </td>
                <td className="py-1.5 px-2 text-2xs font-normal text-muted-foreground">
                  {deptFilter || '全部部门'}
                </td>
                <td className="py-1.5 px-2 text-right tabular-nums">{totals.base.toFixed(2)}</td>
                <td className="py-1.5 px-2 text-center tabular-nums">{effectiveFullAttendDaysOf(settings, monthKey) || 0}</td>
                <td className="py-1.5 px-2" />
                <td className="py-1.5 px-2 text-right tabular-nums">
                  {totals.attDays.toFixed(1)}
                  {totals.overDays > 0 && (
                    <div className="text-2xs font-normal text-warning">超 {totals.overDays} 天</div>
                  )}
                </td>
                <td className="py-1.5 px-2 text-right tabular-nums">
                  {totals.hours.toFixed(1)}
                  {(totals.fullHours > 0 || totals.offsetHours > 0) && (
                    <div className="text-2xs font-normal text-warning">
                      {totals.offsetHours > 0 ? `抵 −${totals.offsetHours}` : ''}
                      {totals.offsetHours > 0 && totals.fullHours > 0 ? ' / ' : ''}
                      {totals.fullHours > 0 ? `满勤 +${totals.fullHours}` : ''}h
                    </div>
                  )}
                </td>
                <td className="py-1.5 px-2 text-right tabular-nums">{totals.pieceDays.toFixed(1)}</td>
                <td className="py-1.5 px-2 text-right tabular-nums">{totals.pieceHours.toFixed(1)}</td>
                <td className="py-1.5 px-2 text-right tabular-nums">{totals.attPay.toFixed(2)}</td>
                <td className="py-1.5 px-2 text-right tabular-nums">{totals.timedPay.toFixed(2)}</td>
                <td className="py-1.5 px-2 text-2xs font-normal text-muted-foreground">
                  出勤工资 + 计时工资 = {(totals.attPay + totals.timedPay).toFixed(2)} 元
                </td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      <TimedConfigDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        names={dialogTargets}
        year={year}
        month={month}
        configs={configs}
        autoPieceDays={autoPieceDays}
        onApply={applyConfigs}
      />

      {/* 2026-10-21：选择部门 → 设定停产日期（未设置 = 正常生产） */}
      <TimedStopDatesDialog
        open={stopDialogOpen}
        onOpenChange={setStopDialogOpen}
        year={year}
        month={month}
        departments={departmentOptions}
        store={stopDates}
        defaultDept={deptFilter}
        onSaved={next => {
          setStopDates(next);
          setStopDialogOpen(false);
          onChanged();
        }}
      />
    </div>
  );
}

/**
 * 停产日设定弹窗（2026-10-21）
 *
 * 批量设定逻辑（用户定案）：**选择部门 → 设定停产日期**；未设置停产日期 = 正常生产。
 * 存储复用绩效设置的 `perf_stop_dates`（{ [YYYY-M]: { [阶段]: number[] } }），
 * 部门通过 `productionStageOf` 归口到阶段，与总工资核算满勤判定共用同一份数据。
 */
function TimedStopDatesDialog({
  open, onOpenChange, year, month, departments, store, defaultDept, onSaved,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  year: number;
  month: number;
  departments: string[];
  store: ProductionStopStore;
  defaultDept?: string;
  onSaved: (next: ProductionStopStore) => void;
}) {
  const totalDays = daysInMonth(year, month);
  /** 停产日与绩效设置共用 `perf_stop_dates`，保持历史不补零的 YYYY-M 键 */
  const stopMonthKey = `${year}-${month}`;
  const [dept, setDept] = useState('');
  const [dates, setDates] = useState<number[]>([]);

  const readDatesOf = (d: string): number[] => {
    const stage = productionStageOf(d);
    if (!stage) return [];
    return (store[stopMonthKey]?.[stage] || []).slice().sort((a, b) => a - b);
  };

  useEffect(() => {
    if (!open) return;
    const d = defaultDept || departments[0] || '';
    setDept(d);
    setDates(readDatesOf(d));
  }, [open, stopMonthKey]);

  const pickDept = (d: string) => {
    setDept(d);
    setDates(readDatesOf(d));
  };

  const toggleDay = (d: number) => {
    setDates(prev => (prev.includes(d) ? prev.filter(x => x !== d) : [...prev, d].sort((a, b) => a - b)));
  };

  const allDays = Array.from({ length: totalDays }, (_, i) => i + 1);
  const stage = productionStageOf(dept);

  const handleSave = () => {
    if (!dept) { toast.error('请先选择部门'); return; }
    if (!stage) { toast.error('该部门无法归口到阶段，请检查部门名称'); return; }
    const next: ProductionStopStore = {
      ...store,
      [stopMonthKey]: { ...(store[stopMonthKey] || {}), [stage]: dates.slice().sort((a, b) => a - b) },
    };
    saveStopDates(next);
    toast.success(
      dates.length > 0
        ? `${dept}（${stage}）${month} 月停产日已设为 ${dates.length} 天`
        : `${dept}（${stage}）${month} 月已清除停产日（按正常生产计算）`,
    );
    onSaved(next);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[720px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CalendarDays className="size-4" /> 停产日设定
          </DialogTitle>
          <DialogDescription className="text-xs">
            选择部门 → 设定停产日期（{year} 年 {month} 月）。未设置停产日期 = 正常生产。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-2">
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground w-16">部门</span>
            <select
              name="timed-stop-dept"
              aria-label="停产日部门"
              value={dept}
              onChange={e => pickDept(e.target.value)}
              className="h-7 flex-1 text-xs border border-border rounded-md bg-background text-foreground px-1.5"
            >
              {departments.length === 0 && <option value="">（人员信息中暂无部门）</option>}
              {departments.map(d => <option key={d} value={d}>{d}（{productionStageOf(d)}）</option>)}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground w-16">停产日期</span>
            <Button variant="outline" size="sm" className="h-6 text-2xs" onClick={() => setDates(allDays)}>全选</Button>
            <Button variant="outline" size="sm" className="h-6 text-2xs" onClick={() => setDates([])}>清空</Button>
            <span className="text-2xs text-muted-foreground">
              已选 {dates.length} 天{stage ? `｜归口阶段：${stage}` : ''}
            </span>
          </div>

          <div className="grid grid-cols-10 gap-1 pl-[72px]">
            {allDays.map(d => (
              <button
                key={d}
                type="button"
                onClick={() => toggleDay(d)}
                className={`h-6 rounded border text-2xs tabular-nums ${
                  dates.includes(d)
                    ? 'bg-warning text-white border-warning'
                    : 'bg-background border-border text-muted-foreground hover:border-warning/25'
                }`}
              >
                {d}
              </button>
            ))}
          </div>

          <p className="text-2xs text-muted-foreground">
            停产日按当日有无计件记录核算：当日有计件记录（任意阶段）→ 该日按计件处理，不计入计时出勤；
            无计件记录 → 正常出勤与加班照常计入计时出勤天数与计时小时。
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleSave}>保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 逐日考勤网格：整月人员展示每日出勤+加班；指定日期人员其余日期显示「计件」 */
function DayGrid({ result }: { result: ITimedCalcResult }) {
  return (
    <div className="flex flex-wrap gap-1 max-w-[760px]">
      {result.days.map(d => {
        if (d.stop) {
          const stopCfg = d.status ? ATTENDANCE_STATUS_CONFIG[d.status] : null;
          // 2026-10-23：停产日按「当日有无计件记录」分别按计件 / 计时核算
          if (d.piece) {
            return (
              <span
                key={d.day}
                className="inline-flex items-center gap-0.5 rounded border border-info/25 bg-info/10 px-1 py-[1px] text-2xs text-info"
                title={`${d.day} 日：停产日有计件记录 —— 当日按计件核算${stopCfg ? `（考勤：${stopCfg.label}）` : ''}${d.overtime > 0 ? `，加班 ${d.overtime} 小时` : ''}`}
              >
                <span className="tabular-nums">{d.day}</span>
                停产计件
              </span>
            );
          }
          return (
            <span
              key={d.day}
              className="inline-flex items-center gap-0.5 rounded border border-dashed border-warning/25 bg-warning/10 px-1 py-[1px] text-2xs text-warning"
              title={`${d.day} 日：部门停产日，无计件记录 —— ${
                d.counted ? '正常考勤计入计时出勤与计时小时' : '无有效出勤，不计入'
              }${stopCfg ? `（考勤：${stopCfg.label}）` : ''}${d.overtime > 0 ? `，加班 ${d.overtime} 小时` : ''}`}
            >
              <span className="tabular-nums">{d.day}</span>
              {d.counted ? (stopCfg?.symbol ?? '√') : '停产'}
              {d.overtime > 0 && <b className="font-semibold">+{d.overtime}h</b>}
            </span>
          );
        }
        if (d.piece) {
          const auto = d.autoPiece === true;
          return (
            <span
              key={d.day}
              className={
                auto
                  ? 'inline-flex items-center gap-0.5 rounded border border-info/25 bg-info/10 px-1 py-[1px] text-2xs text-info'
                  : 'inline-flex items-center gap-0.5 rounded border border-border/60 bg-muted/40 px-1 py-[1px] text-2xs text-muted-foreground'
              }
              title={
                auto
                  ? `${d.day} 日：其他阶段有计件产量（自动采集）—— 当日出勤与加班不计入包月计时，改计入出勤信息栏`
                  : `${d.day} 日：计件（人工设定，不计入计时出勤）`
              }
            >
              <span className="tabular-nums">{d.day}</span>
              计件
            </span>
          );
        }
        const cfg = d.status ? ATTENDANCE_STATUS_CONFIG[d.status] : null;
        const label = cfg?.label ?? '无记录';
        // 2026-10-25：未出勤但有加班 → 加班小时已计入「计时（小时）」，高亮提示避免误读
        const overtimeOnly = d.overtimeOnly === true;
        return (
          <span
            key={d.day}
            className={`inline-flex items-center gap-0.5 rounded px-1 py-[1px] text-2xs${overtimeOnly ? ' ring-1 ring-inset ring-warning/40' : ''}`}
            style={{
              color: overtimeOnly ? '#b45309' : d.counted ? cfg?.color : '#94a3b8',
              backgroundColor: overtimeOnly ? '#fffbeb' : d.counted ? cfg?.bgColor : '#f1f5f9',
            }}
            title={`${d.day} 日：${label}${d.overtime > 0
              ? overtimeOnly
                ? `，未出勤但有加班 ${d.overtime} 小时 —— 已计入计时（小时），不计出勤天数`
                : `，加班 ${d.overtime} 小时`
              : ''}`}
          >
            <span className="tabular-nums">{d.day}</span>
            {cfg?.symbol ?? '—'}
            {d.overtime > 0 && <b className="font-semibold">+{d.overtime}h</b>}
          </span>
        );
      })}
    </div>
  );
}

/** 单/批量设定弹窗 */
function TimedConfigDialog({
  open, onOpenChange, names, year, month, configs, autoPieceDays, onApply,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  names: string[];
  year: number;
  month: number;
  configs: ITimedConfigStore;
  /** 自动采集：其他阶段计件日（2026-10-22） */
  autoPieceDays: Map<string, Set<number>>;
  onApply: (names: string[], cfg: ITimedPersonConfig) => void;
}) {
  const totalDays = daysInMonth(year, month);
  const monthKey = `${year}-${String(month).padStart(2, '0')}`;
  const [scope, setScope] = useState<TimedScope>('whole');
  const [dates, setDates] = useState<number[]>([]);
  /** 人工审核（2026-10-22）：关闭自动扣除 / 逐日恢复计时 / 逐日标记计件 */
  const [ignoreAutoPiece, setIgnoreAutoPiece] = useState(false);
  const [restoreDates, setRestoreDates] = useState<number[]>([]);
  const [excludeDates, setExcludeDates] = useState<number[]>([]);

  /** 本次目标人员「其他阶段计件日」的并集（用于展示与逐日修正） */
  const autoUnion = useMemo(() => {
    const set = new Set<number>();
    for (const n of names) {
      for (const d of autoPieceDays.get(n) ?? []) set.add(d);
    }
    return set;
  }, [names, autoPieceDays]);

  // 打开时用首个目标人员的现有配置初始化
  useEffect(() => {
    if (!open || names.length === 0) return;
    const cfg = getPersonConfig(configs, monthKey, names[0]);
    setScope(cfg.scope);
    setDates(cfg.dates);
    setIgnoreAutoPiece(cfg.ignoreAutoPiece === true);
    setRestoreDates(cfg.restoreDates || []);
    setExcludeDates(cfg.excludeDates || []);
  }, [open, names.join(','), monthKey]);

  /** 逐日切换「计时 / 计件」（人工审核修复） */
  const togglePieceDay = (d: number) => {
    const autoActive = !ignoreAutoPiece && autoUnion.has(d);
    const isPiece = (autoActive && !restoreDates.includes(d)) || excludeDates.includes(d);
    if (isPiece) {
      if (autoActive) {
        setRestoreDates(prev => (prev.includes(d) ? prev : [...prev, d].sort((a, b) => a - b)));
      } else {
        setExcludeDates(prev => prev.filter(x => x !== d));
      }
      return;
    }
    if (restoreDates.includes(d)) {
      setRestoreDates(prev => prev.filter(x => x !== d));
    } else if (!autoActive) {
      setExcludeDates(prev => (prev.includes(d) ? prev : [...prev, d].sort((a, b) => a - b)));
    }
  };

  const toggleDay = (d: number) => {
    setDates(prev => prev.includes(d) ? prev.filter(x => x !== d) : [...prev, d].sort((a, b) => a - b));
  };

  const allDays = Array.from({ length: totalDays }, (_, i) => i + 1);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[720px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Settings2 className="size-4" /> 出勤计时设定
          </DialogTitle>
          <DialogDescription className="text-xs">
            {names.length === 1 ? `人员：${names[0]}` : `批量设定 ${names.length} 人：${names.slice(0, 6).join('、')}${names.length > 6 ? ' 等' : ''}`}
            （{year} 年 {month} 月）
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-2">
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground w-16">出勤范围</span>
            <Button size="sm" variant={scope === 'whole' ? 'default' : 'outline'} className="h-7 text-xs" onClick={() => setScope('whole')}>
              <CalendarDays className="size-3.5 mr-1" /> 整月
            </Button>
            <Button size="sm" variant={scope === 'dates' ? 'default' : 'outline'} className="h-7 text-xs" onClick={() => setScope('dates')}>
              <CheckCircle2 className="size-3.5 mr-1" /> 指定日期
            </Button>
          </div>

          {scope === 'whole' ? (
            <p className="text-2xs text-muted-foreground pl-[72px]">
              统计当月全部有效考勤（出勤 / 半天）与加班小时。
            </p>
          ) : (
            <div className={scope === 'dates' ? '' : 'opacity-40 pointer-events-none'}>
              <div className="flex items-center gap-2 mb-1.5">
                <span className="text-xs text-muted-foreground w-16">选择日期</span>
                <Button variant="outline" size="sm" className="h-6 text-2xs" onClick={() => setDates(allDays)}>全选</Button>
                <Button variant="outline" size="sm" className="h-6 text-2xs" onClick={() => setDates([])}>清空</Button>
                <span className="text-2xs text-muted-foreground">已选 {dates.length} 天</span>
              </div>
              <div className="grid grid-cols-10 gap-1 pl-[72px]">
                {allDays.map(d => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => toggleDay(d)}
                    className={`h-6 rounded border text-2xs tabular-nums ${
                      dates.includes(d)
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-background border-border text-muted-foreground hover:border-primary/60'
                    }`}
                  >
                    {d}
                  </button>
                ))}
              </div>
              <p className="text-2xs text-muted-foreground pl-[72px] mt-1.5">
                未选中的日期在预览表显示为「计件」，不计入计时出勤天数与计时小时。
              </p>
            </div>
          )}

          {/* 自动采集 + 人工审核（2026-10-22） */}
          <div className="border-t border-border pt-2.5 space-y-1.5">
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                name="timed-auto-piece"
                aria-label="自动扣除其他阶段计件日"
                className="size-3.5 accent-primary"
                checked={!ignoreAutoPiece}
                onChange={e => setIgnoreAutoPiece(!e.target.checked)}
              />
              自动扣除「其他阶段计件日」
              <span className="text-2xs text-muted-foreground">
                （本月共 {autoUnion.size} 天{autoUnion.size > 0 ? `：${[...autoUnion].sort((a, b) => a - b).join('、')}` : ''}）
              </span>
            </label>
            {scope === 'whole' && (
              <>
                <div className="flex items-center gap-2 pl-[22px]">
                  <span className="text-2xs text-muted-foreground">
                    人工审核：点格子切换「计时 / 计件」
                    <span className="ml-1 text-info">蓝底=自动计件</span>
                    <span className="ml-1">灰底=人工计件</span>
                    <span className="ml-1">白底=计时</span>
                  </span>
                  {(restoreDates.length > 0 || excludeDates.length > 0) && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-5 text-2xs px-1.5"
                      onClick={() => { setRestoreDates([]); setExcludeDates([]); }}
                    >
                      清除人工修正
                    </Button>
                  )}
                </div>
                <div className="grid grid-cols-10 gap-1 pl-[22px]">
                  {allDays.map(d => {
                    const autoActive = !ignoreAutoPiece && autoUnion.has(d);
                    const autoPiece = autoActive && !restoreDates.includes(d);
                    const manualPiece = excludeDates.includes(d);
                    const piece = autoPiece || manualPiece;
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() => togglePieceDay(d)}
                        className={`h-6 rounded border text-2xs tabular-nums ${
                          autoPiece
                            ? 'bg-info text-white border-info'
                            : piece
                              ? 'bg-muted text-foreground/85 border-border'
                              : 'bg-background border-border text-muted-foreground hover:border-primary/60'
                        }`}
                        title={
                          autoPiece
                            ? `${d} 日：自动计件（其他阶段有计件产量）—— 点击恢复为计时`
                            : piece
                              ? `${d} 日：人工计件 —— 点击恢复为计时`
                              : `${d} 日：计时 —— 点击标记为计件`
                        }
                      >
                        {d}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button
            onClick={() => {
              if (scope === 'dates' && dates.length === 0) {
                toast.error('请至少选择一个日期');
                return;
              }
              onApply(names, {
                scope,
                dates: scope === 'dates' ? dates : [],
                ignoreAutoPiece,
                restoreDates,
                excludeDates,
              });
              onOpenChange(false);
            }}
          >
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
