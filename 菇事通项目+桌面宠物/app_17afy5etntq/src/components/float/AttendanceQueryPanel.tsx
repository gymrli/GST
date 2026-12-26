/**
 * 人员出勤查询面板（只读）
 *
 * 供「应用内悬浮窗」与「Electron 独立窗口」共用同一套 UI：
 *   - 页签一「按日期查全员」：选定日期 → 全员当日出勤一览（可搜索/按状态筛选）
 *   - 页签二「按姓名查个人」：选定姓名 + 月份 → 该员工整月每日出勤明细与合计
 *
 * 严格只读：面板内不提供任何写入操作（考勤数据只能去「智能考勤」页修改）。
 */

import { useMemo, useState } from 'react';
import { Search, Users, UserSearch, CalendarDays, RotateCcw } from 'lucide-react';
import DatePicker, { MonthPicker } from '@/components/DatePicker';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import {
  ATTENDANCE_STATUS_CONFIG,
  getMonthDays,
  isEmployeeActiveOn,
  type AttendanceStatus,
  type DayPresenceStatus,
  type IAttendanceRecord,
  type IEmployee,
} from '@/data/personnel';
import { loadSortConfig, sortEmployees } from '@/data/employeeSort';

/** 「无记录」的展示配置（与办理出勤状态区分：这是"未录入考勤"） */
const NONE_STATUS_VIEW = { label: '无记录', symbol: '—', color: '#94a3b8', bgColor: '#f8fafc' };

type PresenceKey = DayPresenceStatus;

const STATUS_VIEW: Record<PresenceKey, { label: string; symbol: string; color: string; bgColor: string }> = {
  ...ATTENDANCE_STATUS_CONFIG,
  none: NONE_STATUS_VIEW,
};

const ALL_STATUS_ORDER: PresenceKey[] = ['full', 'half', 'rest', 'leave', 'absent', 'none'];

interface AttendanceQueryPanelProps {
  employees: IEmployee[];
  attendanceRecords: IAttendanceRecord[];
  /** 数据是否已就绪（独立窗口异步读取时用） */
  ready?: boolean;
}

function dateStrOf(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export default function AttendanceQueryPanel({
  employees,
  attendanceRecords,
  ready = true,
}: AttendanceQueryPanelProps) {
  const today = new Date();
  const [tab, setTab] = useState<'day' | 'person'>('day');

  // ---- 按日期查全员 ----
  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth() + 1);
  const [day, setDay] = useState(today.getDate());
  const [keyword, setKeyword] = useState('');
  const [statusFilter, setStatusFilter] = useState<PresenceKey | 'all'>('all');

  // ---- 按姓名查个人 ----
  const [personKeyword, setPersonKeyword] = useState('');
  const [pYear, setPYear] = useState(today.getFullYear());
  const [pMonth, setPMonth] = useState(today.getMonth() + 1);

  // 员工 → 考勤记录索引（同一天多条记录后写覆盖，与智能考勤页取数规则一致）
  const recordsByEmployee = useMemo(() => {
    const map = new Map<string, Map<string, IAttendanceRecord>>();
    for (const r of attendanceRecords) {
      if (!r.employeeId || !r.date) continue;
      let inner = map.get(r.employeeId);
      if (!inner) {
        inner = new Map();
        map.set(r.employeeId, inner);
      }
      inner.set(r.date, r);
    }
    return map;
  }, [attendanceRecords]);

  const sortedEmployees = useMemo(
    () => sortEmployees(employees, loadSortConfig()),
    [employees],
  );

  const dayDateStr = dateStrOf(year, month, day);

  /** 当日全员行（在职 + 当日有记录；含"无记录"状态） */
  const dayRows = useMemo(() => {
    return sortedEmployees
      .filter((emp) => {
        const hasRecord = recordsByEmployee.get(emp.id)?.has(dayDateStr);
        return isEmployeeActiveOn(emp, year, month, day) || !!hasRecord;
      })
      .map((emp) => {
        const rec = recordsByEmployee.get(emp.id)?.get(dayDateStr);
        const status: PresenceKey = (rec?.status as AttendanceStatus) ?? 'none';
        return {
          emp,
          status,
          overtimeHours: rec?.overtimeHours ?? 0,
        };
      });
  }, [sortedEmployees, recordsByEmployee, dayDateStr, year, month, day]);

  const daySummary = useMemo(() => {
    const counts: Record<PresenceKey, number> = { full: 0, half: 0, rest: 0, leave: 0, absent: 0, none: 0 };
    for (const row of dayRows) counts[row.status] += 1;
    return counts;
  }, [dayRows]);

  const filteredDayRows = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return dayRows.filter((row) => {
      if (statusFilter !== 'all' && row.status !== statusFilter) return false;
      if (!kw) return true;
      const emp = row.emp;
      return (
        emp.name.toLowerCase().includes(kw) ||
        (emp.department || '').toLowerCase().includes(kw) ||
        (emp.position || '').toLowerCase().includes(kw)
      );
    });
  }, [dayRows, keyword, statusFilter]);

  /** 姓名匹配（精确优先，其次包含匹配） */
  const matchedEmployee = useMemo(() => {
    const kw = personKeyword.trim();
    if (!kw) return null;
    const exact = employees.find((e) => e.name.trim() === kw);
    if (exact) return exact;
    return employees.find((e) => e.name.includes(kw)) ?? null;
  }, [employees, personKeyword]);

  /** 个人整月明细 */
  const personMonth = useMemo(() => {
    if (!matchedEmployee) return null;
    const monthDays = getMonthDays(pYear, pMonth);
    const inner = recordsByEmployee.get(matchedEmployee.id);
    const cells = monthDays.map((ds) => {
      const rec = inner?.get(ds);
      return {
        date: ds,
        dayNum: Number(ds.slice(-2)),
        status: (rec?.status as PresenceKey) ?? 'none',
        overtimeHours: rec?.overtimeHours ?? 0,
      };
    });
    let presentDays = 0;
    let overtime = 0;
    let rest = 0;
    let leave = 0;
    let absent = 0;
    let none = 0;
    for (const c of cells) {
      if (c.status === 'full') presentDays += 1;
      else if (c.status === 'half') presentDays += 0.5;
      else if (c.status === 'rest') rest += 1;
      else if (c.status === 'leave') leave += 1;
      else if (c.status === 'absent') absent += 1;
      else none += 1;
      overtime += c.overtimeHours || 0;
    }
    return { cells, presentDays, overtime, rest, leave, absent, none };
  }, [matchedEmployee, pYear, pMonth, recordsByEmployee]);

  const dayTotal = dayRows.length;

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* 页签 */}
      <div className="flex items-center gap-1 px-3 pt-2 pb-0 shrink-0 border-b border-border">
        <TabButton active={tab === 'day'} onClick={() => setTab('day')} icon={<Users className="size-3.5" />}>
          按日期查全员
        </TabButton>
        <TabButton active={tab === 'person'} onClick={() => setTab('person')} icon={<UserSearch className="size-3.5" />}>
          按姓名查个人
        </TabButton>
        <div className="flex-1" />
        <span className="text-2xs text-muted-foreground pb-1.5">仅供查询 · 不可修改</span>
      </div>

      {tab === 'day' ? (
        <>
          {/* 筛选行 */}
          <div className="flex flex-wrap items-center gap-2 px-3 py-2 shrink-0 bg-muted/20 border-b border-border">
            <DatePicker
              year={year}
              month={month}
              day={day}
              onDateChange={({ year: y, month: m, day: d }) => {
                setYear(y);
                setMonth(m);
                setDay(d);
              }}
            />
            <div className="relative">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
              <Input
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜索姓名 / 部门 / 岗位"
                className="h-8 w-52 pl-7 text-xs"
              />
            </div>
            <select
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as PresenceKey | 'all')}
              title="按出勤状态筛选"
            >
              <option value="all">全部状态</option>
              {ALL_STATUS_ORDER.map((s) => (
                <option key={s} value={s}>{STATUS_VIEW[s].label}</option>
              ))}
            </select>
            <button
              type="button"
              className="h-8 inline-flex items-center gap-1 rounded-md border border-input px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
              onClick={() => {
                setKeyword('');
                setStatusFilter('all');
              }}
              title="重置筛选"
            >
              <RotateCcw className="size-3.5" />
              重置
            </button>
            <div className="flex-1" />
            <span className="text-xs text-muted-foreground inline-flex items-center gap-1">
              <CalendarDays className="size-3.5" />
              {year}年{month}月{day}日 · 共 <span className="font-semibold text-foreground tabular-nums">{dayTotal}</span> 人
            </span>
          </div>

          {/* 汇总条 */}
          <div className="flex flex-wrap items-center gap-1.5 px-3 py-1.5 shrink-0 border-b border-border">
            {ALL_STATUS_ORDER.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatusFilter((cur) => (cur === s ? 'all' : s))}
                className={cn(
                  'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-2xs border transition-colors',
                  statusFilter === s ? 'ring-1 ring-primary' : 'hover:opacity-80',
                )}
                style={{ backgroundColor: STATUS_VIEW[s].bgColor, color: STATUS_VIEW[s].color, borderColor: `${STATUS_VIEW[s].color}33` }}
                title={`点击筛选「${STATUS_VIEW[s].label}」`}
              >
                <span className="font-medium">{STATUS_VIEW[s].label}</span>
                <span className="font-semibold tabular-nums">{daySummary[s]}</span>
              </button>
            ))}
          </div>

          {/* 明细表 */}
          <div className="flex-1 min-h-0 overflow-auto">
            {!ready ? (
              <EmptyHint text="正在读取数据..." />
            ) : filteredDayRows.length === 0 ? (
              <EmptyHint text={dayRows.length === 0 ? '该日期没有在职人员记录' : '没有符合筛选条件的人员'} />
            ) : (
              <table className="w-full text-xs whitespace-nowrap">
                <thead className="sticky top-0 bg-card z-10">
                  <tr className="border-b border-border text-muted-foreground">
                    <th className="text-center py-2 px-2 w-12 font-medium">序号</th>
                    <th className="text-left py-2 px-2 w-24 font-medium">姓名</th>
                    <th className="text-left py-2 px-2 w-28 font-medium">部门</th>
                    <th className="text-left py-2 px-2 w-32 font-medium">岗位</th>
                    <th className="text-center py-2 px-2 w-24 font-medium">当日状态</th>
                    <th className="text-right py-2 px-2 w-20 font-medium">加班(h)</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDayRows.map((row, i) => {
                    const view = STATUS_VIEW[row.status];
                    return (
                      <tr key={row.emp.id} className="border-b border-border/50 hover:bg-muted/30">
                        <td className="text-center py-1.5 px-2 text-muted-foreground tabular-nums">{i + 1}</td>
                        <td className="py-1.5 px-2 font-medium text-foreground">{row.emp.name}</td>
                        <td className="py-1.5 px-2 text-muted-foreground">{row.emp.department || '—'}</td>
                        <td className="py-1.5 px-2 text-muted-foreground">{row.emp.position || '—'}</td>
                        <td className="py-1.5 px-2 text-center">
                          <span
                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-2xs font-medium"
                            style={{ backgroundColor: view.bgColor, color: view.color }}
                          >
                            <span className="tabular-nums">{view.symbol}</span>
                            {view.label}
                          </span>
                        </td>
                        <td className="py-1.5 px-2 text-right tabular-nums text-muted-foreground">
                          {row.overtimeHours > 0 ? row.overtimeHours : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </>
      ) : (
        <>
          {/* 查询条件 */}
          <div className="flex flex-wrap items-center gap-2 px-3 py-2 shrink-0 bg-muted/20 border-b border-border">
            <div className="relative">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
              <Input
                value={personKeyword}
                onChange={(e) => setPersonKeyword(e.target.value)}
                placeholder="输入姓名"
                list="attendance-query-employee-names"
                className="h-8 w-44 pl-7 text-xs"
              />
              <datalist id="attendance-query-employee-names">
                {sortedEmployees.map((e) => (
                  <option key={e.id} value={e.name} />
                ))}
              </datalist>
            </div>
            <MonthPicker
              year={pYear}
              month={pMonth}
              onMonthChange={({ year: y, month: m }) => {
                setPYear(y);
                setPMonth(m);
              }}
            />
            <div className="flex-1" />
            {matchedEmployee && (
              <span className="text-xs text-muted-foreground">
                {matchedEmployee.department || '—'} · {matchedEmployee.position || '—'}
                {matchedEmployee.resignationDate ? ` · 离职 ${matchedEmployee.resignationDate}` : ''}
              </span>
            )}
          </div>

          {!personKeyword.trim() ? (
            <EmptyHint text="请输入姓名查询该员工当月出勤明细" />
          ) : !matchedEmployee ? (
            <EmptyHint text={`未找到「${personKeyword.trim()}」的人员档案`} />
          ) : personMonth ? (
            <div className="flex-1 min-h-0 overflow-auto">
              {/* 合计 */}
              <div className="flex flex-wrap items-center gap-1.5 px-3 py-2 border-b border-border">
                <StatChip label="出勤(天)" value={personMonth.presentDays} color="#16a34a" />
                <StatChip label="加班(h)" value={personMonth.overtime} color="#2563eb" />
                <StatChip label="调休(天)" value={personMonth.rest} color="#9333ea" />
                <StatChip label="请假(天)" value={personMonth.leave} color="#dc2626" />
                <StatChip label="缺勤(天)" value={personMonth.absent} color="#6b7280" />
                <StatChip label="无记录(天)" value={personMonth.none} color="#94a3b8" />
              </div>

              {/* 每日明细 */}
              <div className="p-3">
                <div className="text-xs text-muted-foreground mb-2">
                  {matchedEmployee.name} · {pYear}年{pMonth}月每日出勤明细
                </div>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(74px,1fr))] gap-1.5">
                  {personMonth.cells.map((c) => {
                    const view = STATUS_VIEW[c.status];
                    return (
                      <div
                        key={c.date}
                        className="rounded-md border px-1.5 py-1 text-center"
                        style={{ backgroundColor: view.bgColor, borderColor: `${view.color}33` }}
                        title={`${c.date}：${view.label}${c.overtimeHours > 0 ? ` · 加班${c.overtimeHours}h` : ''}`}
                      >
                        <div className="text-2xs text-muted-foreground leading-tight">{c.dayNum}日</div>
                        <div className="text-sm font-semibold leading-tight" style={{ color: view.color }}>
                          {view.symbol}
                        </div>
                        {c.overtimeHours > 0 && (
                          <div className="text-2xs leading-tight" style={{ color: view.color }}>
                            +{c.overtimeHours}h
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

function TabButton({
  active,
  onClick,
  icon,
  children,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-1.5 px-3 h-8 text-xs rounded-t-md border-b-2 transition-colors',
        active
          ? 'border-primary text-primary font-medium bg-accent/40'
          : 'border-transparent text-muted-foreground hover:text-foreground hover:bg-accent/30',
      )}
    >
      {icon}
      {children}
    </button>
  );
}

function StatChip({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-2xs border"
      style={{ color, borderColor: `${color}33`, backgroundColor: `${color}12` }}
    >
      {label}
      <span className="font-semibold tabular-nums">{value}</span>
    </span>
  );
}

function EmptyHint({ text }: { text: string }) {
  return (
    <div className="flex-1 flex items-center justify-center p-8">
      <span className="text-xs text-muted-foreground">{text}</span>
    </div>
  );
}
