/**
 * 绩效设置弹窗（2026-10-14 增量；2026-10-21 新增管理绩效）
 *
 * 一个弹窗集中配置四项（用户 2026-10-14 / 2026-10-21 定案放在总工资核算页）：
 *   1、节假日：每月节假日时间段 + 每人每天金额（节假日当天出勤/半天即得该金额，按天累计）；
 *   2、满勤：每月全勤奖基准金额（默认 100 元）；
 *   3、集体停产日期：按阶段（部门）设置每月停产日（非停产日的请假/调休/半天/缺勤每次扣 50，超 2 次全勤奖为 0）；
 *   4、管理绩效（2026-10-21）：预留 10 组，每组 = 人员 + 绩效总金额，
 *      计算 = 绩效总金额 ÷ 当月总天数 × 本人当月出勤天数。
 */

import { useEffect, useMemo, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Plus, Save, Trash2, Copy } from 'lucide-react';
import { toast } from 'sonner';
import {
  loadHolidaySettings,
  saveHolidaySettings,
  loadFullAttendanceSettings,
  saveFullAttendanceSettings,
  loadStopDates,
  saveStopDates,
  loadTeamLeaderBonus,
  saveTeamLeaderBonus,
  TEAM_LEADER_BONUS_MAX_GROUPS,
  FULL_ATTENDANCE_DEFAULT_BASE,
  FULL_ATTENDANCE_DEDUCT_PER_TIME,
  FULL_ATTENDANCE_MAX_VIOLATIONS,
  type HolidaySettingsStore,
  type FullAttendanceSettingsStore,
  type ProductionStopStore,
  type TeamLeaderBonusStore,
  type ITeamLeaderBonusGroup,
  type IHolidayRange,
} from '@/services/performanceSettings';

interface PerformanceSettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 保存成功后回调（供页面重算） */
  onSaved?: () => void;
  /** 可选阶段列表（默认「一/二/三/四阶段」；页面可传入实际部门推断出的阶段） */
  stages?: string[];
  /** 员工姓名候选（管理绩效「人员选择」用；不传则退化为自由输入） */
  employeeNames?: string[];
}

/** 当月字符串 YYYY-MM */
function currentMonthStr(): string {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}`;
}

/** 该月天数 */
function daysInMonthOf(monthStr: string): number {
  const [y, m] = monthStr.split('-').map(Number);
  if (!y || !m) return 31;
  return new Date(y, m, 0).getDate();
}

export default function PerformanceSettingsDialog({
  open,
  onOpenChange,
  onSaved,
  stages,
  employeeNames,
}: PerformanceSettingsDialogProps) {
  const [monthStr, setMonthStr] = useState<string>(() => currentMonthStr());

  const [holiday, setHoliday] = useState<HolidaySettingsStore>({});
  const [fullAtt, setFullAtt] = useState<FullAttendanceSettingsStore>({});
  const [stops, setStops] = useState<ProductionStopStore>({});
  const [teamBonus, setTeamBonus] = useState<TeamLeaderBonusStore>({});

  useEffect(() => {
    if (!open) return;
    setMonthStr(currentMonthStr());
    setHoliday(loadHolidaySettings());
    setFullAtt(loadFullAttendanceSettings());
    setStops(loadStopDates());
    setTeamBonus(loadTeamLeaderBonus());
  }, [open]);

  const stageList = useMemo(() => {
    const base = stages && stages.length > 0 ? stages : ['一阶段', '二阶段', '三阶段', '四阶段'];
    return Array.from(new Set(base.filter(Boolean)));
  }, [stages]);

  const monthKey = useMemo(() => {
    const [y, m] = monthStr.split('-').map(Number);
    return y && m ? `${y}-${m}` : '';
  }, [monthStr]);

  const dim = daysInMonthOf(monthStr);

  // 当前月配置视图
  const ranges: IHolidayRange[] = holiday[monthKey]?.ranges ?? [];
  const amountPerDay = holiday[monthKey]?.amountPerDay ?? 0;
  const baseAmount = fullAtt[monthKey]?.baseAmount ?? FULL_ATTENDANCE_DEFAULT_BASE;
  const stopMap = stops[monthKey] ?? {};
  const bonusGroups: ITeamLeaderBonusGroup[] = teamBonus[monthKey] ?? [];
  /** 人员候选（去重、去空） */
  const nameOptions = useMemo(
    () => Array.from(new Set((employeeNames ?? []).map(s => (s || '').trim()).filter(Boolean))),
    [employeeNames],
  );

  const updateRanges = (next: IHolidayRange[]) => {
    if (!monthKey) return;
    setHoliday(prev => ({ ...prev, [monthKey]: { ranges: next, amountPerDay: prev[monthKey]?.amountPerDay ?? 0 } }));
  };
  const updateAmount = (v: number) => {
    if (!monthKey) return;
    setHoliday(prev => ({ ...prev, [monthKey]: { ranges: prev[monthKey]?.ranges ?? [], amountPerDay: v } }));
  };
  const updateBase = (v: number) => {
    if (!monthKey) return;
    setFullAtt(prev => ({ ...prev, [monthKey]: { baseAmount: v } }));
  };
  const toggleStop = (stage: string, day: number) => {
    if (!monthKey) return;
    setStops(prev => {
      const cur = prev[monthKey] ?? {};
      const list = cur[stage] ?? [];
      const nextList = list.includes(day)
        ? list.filter(d => d !== day)
        : [...list, day].sort((a, b) => a - b);
      return { ...prev, [monthKey]: { ...cur, [stage]: nextList } };
    });
  };

  // ===== ④ 管理绩效（2026-10-21，预留 10 组） =====
  const updateBonusGroups = (next: ITeamLeaderBonusGroup[]) => {
    if (!monthKey) return;
    setTeamBonus(prev => ({ ...prev, [monthKey]: next.slice(0, TEAM_LEADER_BONUS_MAX_GROUPS) }));
  };
  const addBonusGroup = () => {
    if (bonusGroups.length >= TEAM_LEADER_BONUS_MAX_GROUPS) {
      toast.error(`管理绩效最多设置 ${TEAM_LEADER_BONUS_MAX_GROUPS} 组`);
      return;
    }
    updateBonusGroups([
      ...bonusGroups,
      { id: `tlb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, name: '', total: 0 },
    ]);
  };
  const patchBonusGroup = (id: string, patch: Partial<ITeamLeaderBonusGroup>) => {
    updateBonusGroups(bonusGroups.map(g => (g.id === id ? { ...g, ...patch } : g)));
  };
  const removeBonusGroup = (id: string) => {
    updateBonusGroups(bonusGroups.filter(g => g.id !== id));
  };

  /** 上月的存储 key（YYYY-M，与 monthKey 同格式） */
  const prevMonthKey = useMemo(() => {
    const [y, m] = monthStr.split('-').map(Number);
    if (!y || !m) return '';
    const d = new Date(y, m - 2, 1); // 本月 1 号往前推一个月
    return `${d.getFullYear()}-${d.getMonth() + 1}`;
  }, [monthStr]);

  /** 上月已配置的管理绩效（用于「沿用上月绩效」按钮的可用状态与提示） */
  const prevBonusGroups: ITeamLeaderBonusGroup[] = teamBonus[prevMonthKey] ?? [];

  /**
   * 沿用上月绩效（2026-11-14 需求）
   *
   * 把上月的「管理绩效」整套（人员 + 绩效总金额）复制到本月，替换本月现有配置；
   * 只改内存态，点「保存」才落盘（与弹窗里其它设置一致）。
   */
  const applyPrevMonthBonus = () => {
    if (!monthKey) return;
    if (prevBonusGroups.length === 0) {
      toast.info(`${prevMonthKey} 没有配置管理绩效，无法沿用`);
      return;
    }
    updateBonusGroups(prevBonusGroups.map((g, i) => ({
      id: `tlb-${monthKey}-${Date.now()}-${i}`,
      name: g.name,
      total: g.total,
    })));
    toast.success(`已沿用 ${prevMonthKey} 的管理绩效（${prevBonusGroups.length} 组），点「保存」后生效`);
  };

  const handleSave = () => {
    saveHolidaySettings(holiday);
    saveFullAttendanceSettings(fullAtt);
    saveStopDates(stops);
    saveTeamLeaderBonus(teamBonus);
    toast.success(`已保存 ${monthStr} 的绩效设置`);
    onSaved?.();
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[960px] max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>绩效设置（节假日 / 满勤 / 集体停产日期 / 管理绩效）</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* 月份选择（三项设置共用） */}
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">设置月份：</span>
            <input
              type="month"
              value={monthStr}
              onChange={e => setMonthStr(e.target.value)}
              className="h-7 px-2 text-xs border border-border rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            />
            <span className="text-2xs text-muted-foreground">
              四项设置均按月份生效；该月配置后，总工资核算页自动采用系统计算值（未配置的月份保留手工录入值）。
            </span>
          </div>

          {/* ① 节假日 */}
          <div className="rounded-lg border border-border p-3 space-y-2">
            <h4 className="text-sm font-semibold text-foreground">① 节假日绩效</h4>
            <p className="text-2xs text-muted-foreground">
              节假日绩效（元）= 该员工在节假日期间的出勤天数（出勤/半天）× 每人每天金额，系统自动计算。
            </p>
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">每人每天金额（元）：</span>
              <Input
                type="number"
                min={0}
                step="0.01"
                value={amountPerDay || ''}
                onChange={e => updateAmount(parseFloat(e.target.value) || 0)}
                className="h-7 text-xs w-24"
                placeholder="0.00"
              />
            </div>
            <div className="space-y-1">
              <span className="text-xs text-muted-foreground">节假日时间段（可多段，含起止日）：</span>
              {ranges.length === 0 && (
                <div className="text-2xs text-muted-foreground">暂无时间段，点击下方「添加时间段」新增。</div>
              )}
              {ranges.map((r, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className="text-2xs text-muted-foreground w-8">{i + 1}.</span>
                  <Input
                    type="number"
                    min={1}
                    max={dim}
                    value={r.start}
                    onChange={e => {
                      const v = Math.min(dim, Math.max(1, parseInt(e.target.value, 10) || 1));
                      updateRanges(ranges.map((x, j) => (j === i ? { ...x, start: v, end: Math.max(v, x.end) } : x)));
                    }}
                    className="h-7 text-xs w-16"
                  />
                  <span className="text-xs text-muted-foreground">日 至</span>
                  <Input
                    type="number"
                    min={1}
                    max={dim}
                    value={r.end}
                    onChange={e => {
                      const v = Math.min(dim, Math.max(1, parseInt(e.target.value, 10) || 1));
                      updateRanges(ranges.map((x, j) => (j === i ? { ...x, end: v, start: Math.min(v, x.start) } : x)));
                    }}
                    className="h-7 text-xs w-16"
                  />
                  <span className="text-xs text-muted-foreground">日</span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6"
                    onClick={() => updateRanges(ranges.filter((_, j) => j !== i))}
                  >
                    <Trash2 className="size-3 text-destructive" />
                  </Button>
                </div>
              ))}
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={() => updateRanges([...ranges, { start: 1, end: 1 }])}
              >
                <Plus className="size-3 mr-1" /> 添加时间段
              </Button>
            </div>
          </div>

          {/* ② 满勤 */}
          <div className="rounded-lg border border-border p-3 space-y-2">
            <h4 className="text-sm font-semibold text-foreground">② 满勤绩效（全勤奖）</h4>
            <p className="text-2xs text-muted-foreground">
              满勤绩效 = 全勤奖基准 − {FULL_ATTENDANCE_DEDUCT_PER_TIME} × 违规次数；
              违规次数超过 {FULL_ATTENDANCE_MAX_VIOLATIONS} 次时全勤奖直接为 0。
              违规 = 非集体停产日的 请假 / 调休 / 半天 / 缺勤（无考勤记录的日期不计违规）。
            </p>
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">全勤奖基准金额（元）：</span>
              <Input
                type="number"
                min={0}
                step="0.01"
                value={baseAmount || ''}
                onChange={e => updateBase(parseFloat(e.target.value) || 0)}
                className="h-7 text-xs w-24"
                placeholder={String(FULL_ATTENDANCE_DEFAULT_BASE)}
              />
            </div>
          </div>

          {/* ③ 集体停产日期 */}
          <div className="rounded-lg border border-border p-3 space-y-2">
            <h4 className="text-sm font-semibold text-foreground">③ 各阶段集体停产日期</h4>
            <p className="text-2xs text-muted-foreground">
              点击日期切换选中状态（已选 = 该日为集体停产日）。停产日的考勤不参与满勤违规判定。
            </p>
            <div className="space-y-2">
              {stageList.map(stage => {
                const sel = new Set(stopMap[stage] ?? []);
                return (
                  <div key={stage} className="rounded-md border border-border p-2">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-medium">{stage}</span>
                      <span className="text-2xs text-muted-foreground">已选 {sel.size} 天</span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {Array.from({ length: dim }, (_, i) => i + 1).map(d => {
                        const on = sel.has(d);
                        return (
                          <button
                            key={d}
                            type="button"
                            onClick={() => toggleStop(stage, d)}
                            className={`h-6 w-7 rounded text-2xs border transition-colors ${
                              on
                                ? 'bg-primary text-primary-foreground border-primary'
                                : 'bg-background text-muted-foreground border-border hover:bg-muted'
                            }`}
                          >
                            {d}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* ④ 管理绩效（2026-10-21 新增，预留 10 组） */}
          <div className="rounded-lg border border-border p-3 space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-foreground">④ 管理绩效设置</h4>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={applyPrevMonthBonus}
                  disabled={!monthKey || prevBonusGroups.length === 0}
                  title={prevBonusGroups.length === 0
                    ? `${prevMonthKey || '上月'} 没有配置管理绩效，无法沿用`
                    : `把 ${prevMonthKey} 的管理绩效（人员 + 绩效总金额，共 ${prevBonusGroups.length} 组）整套复制到本月，替换当前配置；点「保存」后生效`}
                >
                  <Copy className="size-3 mr-1" /> 沿用上月绩效
                </Button>
                <span className="text-2xs text-muted-foreground">
                  已配置 {bonusGroups.length} / {TEAM_LEADER_BONUS_MAX_GROUPS} 组
                </span>
              </div>
            </div>
            <p className="text-2xs text-muted-foreground">
              按人单组设置：人员绩效（元）= 绩效总金额 ÷ 当月总天数（{dim} 天）× 本人当月出勤天数；
              结果自动显示到总工资核算「管理绩效（元）」列。
            </p>
            <datalist id="perf-bonus-name-options">
              {nameOptions.map(nm => <option key={nm} value={nm} />)}
            </datalist>
            {bonusGroups.length === 0 && (
              <div className="text-2xs text-muted-foreground">暂无管理绩效，点击下方「添加管理绩效」新增。</div>
            )}
            <div className="space-y-1">
              {bonusGroups.map((g, i) => (
                <div key={g.id} className="flex items-center gap-2">
                  <span className="text-2xs text-muted-foreground w-8">{i + 1}.</span>
                  <Input
                    list="perf-bonus-name-options"
                    value={g.name}
                    onChange={e => patchBonusGroup(g.id, { name: e.target.value })}
                    className="h-7 text-xs w-32"
                    placeholder="选择人员"
                  />
                  <span className="text-xs text-muted-foreground">绩效总金额（元）</span>
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    value={g.total || ''}
                    onChange={e => patchBonusGroup(g.id, { total: Math.max(0, parseFloat(e.target.value) || 0) })}
                    className="h-7 text-xs w-28"
                    placeholder="0.00"
                  />
                  <span className="text-2xs text-muted-foreground">
                    ≈ {g.total > 0 && g.name.trim() ? (g.total / dim).toFixed(2) : '0.00'} 元/天
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6"
                    onClick={() => removeBonusGroup(g.id)}
                    title="删除该组"
                  >
                    <Trash2 className="size-3 text-destructive" />
                  </Button>
                </div>
              ))}
            </div>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              disabled={bonusGroups.length >= TEAM_LEADER_BONUS_MAX_GROUPS}
              onClick={addBonusGroup}
            >
              <Plus className="size-3 mr-1" /> 添加管理绩效
            </Button>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleSave}>
            <Save className="size-4 mr-1" /> 保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
