/**
 * 双孢菇 · 员工一览（2026-12-12 新增）
 *
 * 用户口径：在「双孢菇生产部 → 数据分析 → 看板分析」的**采收计划上方**
 * 复刻鹿茸菇「生产监测 → 监测看板 → 员工一览」，但
 * **只取双孢菇的人员数据与出勤信息**，与鹿茸菇完全隔离，各自负责各自模块。
 *
 * 口径与鹿茸菇版逐项对齐（同一套判定，只是数据源不同）：
 *  - 离职人数：月粒度 = 所选月离职；日粒度 = 所选日当天离职
 *    数值与展开名单条数恒等（同源 resignedRows.length）
 *  - 在职人数：基准日 = 日粒度取所选日、月粒度取所选月最后一天；
 *    「离职日期严格大于基准日」视为在职（离职当天算已离职）
 *  - 出勤人数：日粒度取所选日、月粒度取北京时间今天，状态为 full / half
 *  - 本月入职 / 离职率 / 留存率：固定按所选月份，不随粒度切换
 *
 * 数据隔离：本组件**只接收** props 里的 bsm 数组，内部不读全局 storage，
 * 也不引用鹿茸菇的任何存储 key，因此两个部门的数据不会互相串。
 */
import { useMemo, useState } from 'react';
import { Users, ChevronDown, UserMinus, ClipboardCopy, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import {
  isEmployeeActiveOn,
  parseResignationDate,
  type IAttendanceRecord,
  type IEmployee,
} from '@/data/personnel';
import { toDateKey } from '@/services/planChain';
import { calcStaffMonthlyStats, formatPercent } from '@/pages/ProductionMonitorPage/staffMonthlyStats';
import ResignedEmployeeDialog, {
  type IResignedRow,
} from '@/pages/ProductionMonitorPage/sections/ResignedEmployeeDialog';

interface BsmStaffOverviewProps {
  /** 双孢菇人员档案（bsmEmployees，或只读桥接快照里的双孢菇人员） */
  employees: IEmployee[];
  /** 双孢菇考勤记录 */
  attendanceRecords: IAttendanceRecord[];
  year: number;
  month: number;
  /** 日粒度下的所选日（1-31）；null = 月粒度 */
  day: number | null;
  /** 离职名单里编辑保存 → 写回双孢菇人员数组 */
  onSaveEmployee: (emp: IEmployee) => void;
  /** Boos-OA 等角色隐藏（沿用监测看板的门控） */
  hidden?: boolean;
  /** 离职名单是否可编辑（只读角色 / 桥接快照模式 → false） */
  editable?: boolean;
}

type ExpandKey = 'resigned' | 'active' | 'present' | 'hired';

/**
 * 员工一览统计（纯函数，便于单测与交叉验证）
 *
 * 口径与鹿茸菇监测看板逐项一致，只是数据源限定为传入的双孢菇数组。
 */
export function calcBsmStaffOverview(input: {
  employees: IEmployee[];
  attendanceRecords: IAttendanceRecord[];
  year: number;
  month: number;
  day: number | null;
}): {
  resignedCount: number;
  activeCount: number;
  presentCount: number;
  dayMode: boolean;
  activeRows: IEmployee[];
  presentRows: IEmployee[];
  resignedRows: IResignedRow[];
} {
  const { employees, attendanceRecords, year, month, day } = input;
  const dayMode = day !== null && day >= 1;

  const resignedRows: IResignedRow[] = employees
    .filter((e) => {
      const d = parseResignationDate(e.resignationDate || '');
      if (!d) return false;
      if (d.getFullYear() !== year || d.getMonth() + 1 !== month) return false;
      return dayMode ? d.getDate() === day : true;
    })
    .map((emp) => ({ emp, source: 'bsm' as const }))
    .sort((a, b) => {
      const d = (a.emp.resignationDate || '').localeCompare(b.emp.resignationDate || '');
      return d !== 0 ? d : (a.emp.name || '').localeCompare(b.emp.name || '', 'zh-CN');
    });

  const now = new Date();
  const todayKey = toDateKey(now.getFullYear(), now.getMonth() + 1, now.getDate());
  const refDay = dayMode ? (day as number) : new Date(year, month, 0).getDate();

  const activeRows = employees.filter((e) => isEmployeeActiveOn(e, year, month, refDay));
  const presentKey = dayMode ? toDateKey(year, month, day as number) : todayKey;
  const presentRecords = attendanceRecords.filter(
    (r) => r.date === presentKey && (r.status === 'full' || r.status === 'half'),
  );
  const presentIds = new Set(presentRecords.map((r) => r.employeeId));
  const presentRows = employees.filter((e) => presentIds.has(e.id));

  return {
    resignedCount: resignedRows.length,
    activeCount: activeRows.length,
    presentCount: presentRecords.length,
    dayMode,
    activeRows,
    presentRows,
    resignedRows,
  };
}

/** 双孢菇人员日报（精简版：部门/岗位分组 + 有离职异动时逐条列出） */
function buildBsmDailyReport(input: {
  employees: IEmployee[];
  attendanceRecords: IAttendanceRecord[];
  year: number;
  month: number;
  day: number;
}): string {
  const { employees, attendanceRecords, year, month, day } = input;
  const scope = employees;
  const dayKey = toDateKey(year, month, day);
  const prev = new Date(year, month - 1, day - 1);
  const yesterdayKey = toDateKey(prev.getFullYear(), prev.getMonth() + 1, prev.getDate());

  const isActiveOnKey = (e: IEmployee, key: string) => {
    const d = parseResignationDate(e.resignationDate || '');
    if (!d) return true;
    return toDateKey(d.getFullYear(), d.getMonth() + 1, d.getDate()) > key;
  };

  const resigned = scope.filter((e) => {
    const d = parseResignationDate(e.resignationDate || '');
    return !!d && toDateKey(d.getFullYear(), d.getMonth() + 1, d.getDate()) === dayKey;
  });
  const hired = scope.filter((e) => {
    const d = parseResignationDate(e.hireDate || '');
    return !!d && toDateKey(d.getFullYear(), d.getMonth() + 1, d.getDate()) === dayKey;
  });
  const absentRecords = new Set(
    attendanceRecords
      .filter((r) => r.date === dayKey && r.status === 'absent')
      .map((r) => r.employeeId),
  );
  const absent = scope.filter((e) => absentRecords.has(e.id) && isActiveOnKey(e, dayKey));

  const yesterdayActive = scope.filter((e) => isActiveOnKey(e, yesterdayKey)).length;
  const todayActive = yesterdayActive - resigned.length - absent.length + hired.length;
  const activeRows = scope.filter((e) => isActiveOnKey(e, dayKey));
  const male = activeRows.filter((e) => e.gender === '男').length;
  const female = activeRows.filter((e) => e.gender === '女').length;

  const byDept = new Map<string, number>();
  for (const e of activeRows) {
    const key = (e.department || '未填部门').trim() || '未填部门';
    byDept.set(key, (byDept.get(key) || 0) + 1);
  }

  const [y, m, d] = dayKey.split('-');
  const lines: string[] = [];
  lines.push(`${Number(y)}/${Number(m)}/${Number(d)}｜双孢菇人员日报`);
  lines.push('');
  lines.push(`双孢菇生产部：${activeRows.length}人`);
  for (const [dept, count] of [...byDept.entries()].sort((a, b) => a[0].localeCompare(b[0], 'zh-CN'))) {
    lines.push(`  ${dept}：${count}人`);
  }
  lines.push('');
  lines.push(
    `昨日在职 ${yesterdayActive} 人 · 异动 ${resigned.length + absent.length} 人 · 新入职 ${hired.length} 人 · 今日在职 ${todayActive} 人 · 男 ${male} / 女 ${female}`,
  );
  lines.push('');
  lines.push('📌离职 & 异动');
  lines.push(`离职：${resigned.length ? resigned.map((e) => e.name).join('、') : '无'}`);
  lines.push(`脱岗：${absent.length ? absent.map((e) => e.name).join('、') : '无'}`);
  lines.push('');
  lines.push('📌新入职');
  lines.push(`新入职：${hired.length ? hired.map((e) => e.name).join('、') : '无'}`);
  return lines.join('\n');
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* 回退 */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export default function BsmStaffOverview({
  employees,
  attendanceRecords,
  year,
  month,
  day,
  onSaveEmployee,
  hidden,
  editable = true,
}: BsmStaffOverviewProps) {
  const [expand, setExpand] = useState<ExpandKey | null>(null);
  const [resignOpen, setResignOpen] = useState(false);

  /** 统计（离职 / 在职 / 出勤，含展开名单），与鹿茸菇监测看板同口径 */
  const overview = useMemo(
    () => calcBsmStaffOverview({ employees, attendanceRecords, year, month, day }),
    [employees, attendanceRecords, year, month, day],
  );
  const stats = overview;
  const resignedRows = overview.resignedRows;

  const monthly = useMemo(
    () => calcStaffMonthlyStats(employees, year, month, { isInScope: () => true }),
    [employees, year, month],
  );

  // ===== 员工一览新增卡片（2026-12-17 用户需求，仅双孢菇数据）=====
  // 在职男工 / 在职女工：双孢菇在职人员（基准日与在职人数卡一致）；
  // 今日出勤率 = 今日出勤人数 ÷ 今日在职人数；本月出勤率 = 本月出勤人数（按人去重，且月末仍在职）÷ 本月末在职人数。
  const genderAttendance = useMemo(() => {
    const now = new Date();
    const todayY = now.getFullYear();
    const todayM = now.getMonth() + 1;
    const todayD = now.getDate();
    const todayKey = toDateKey(todayY, todayM, todayD);

    const maleCount = stats.activeRows.filter((e) => (e.gender || '').trim() === '男').length;
    const femaleCount = stats.activeRows.filter((e) => (e.gender || '').trim() === '女').length;

    const todayActiveIds = new Set(
      employees.filter((e) => isEmployeeActiveOn(e, todayY, todayM, todayD)).map((e) => e.id),
    );
    const todayPresentIds = new Set<string>();
    for (const r of attendanceRecords) {
      if (
        r.date === todayKey &&
        (r.status === 'full' || r.status === 'half') &&
        todayActiveIds.has(r.employeeId)
      ) {
        todayPresentIds.add(r.employeeId);
      }
    }

    const monthKey = `${year}-${String(month).padStart(2, '0')}`;
    const monthLastDay = new Date(year, month, 0).getDate();
    const monthEndActiveIds = new Set(
      employees.filter((e) => isEmployeeActiveOn(e, year, month, monthLastDay)).map((e) => e.id),
    );
    const monthPresentIds = new Set<string>();
    for (const r of attendanceRecords) {
      if (
        r.date.startsWith(`${monthKey}-`) &&
        (r.status === 'full' || r.status === 'half') &&
        monthEndActiveIds.has(r.employeeId)
      ) {
        monthPresentIds.add(r.employeeId);
      }
    }

    return {
      maleCount,
      femaleCount,
      monthKey,
      todayActiveCount: todayActiveIds.size,
      todayPresentCount: todayPresentIds.size,
      monthActiveCount: monthEndActiveIds.size,
      monthPresentCount: monthPresentIds.size,
      todayRate: todayActiveIds.size > 0 ? todayPresentIds.size / todayActiveIds.size : null,
      monthRate: monthEndActiveIds.size > 0 ? monthPresentIds.size / monthEndActiveIds.size : null,
    };
  }, [stats.activeRows, employees, attendanceRecords, year, month]);

  const handleCopyReport = async () => {
    const d = stats.dayMode ? (day as number) : new Date(year, month, 0).getDate();
    const text = buildBsmDailyReport({ employees, attendanceRecords, year, month, day: d });
    const ok = await copyText(text);
    if (ok) toast.success('双孢菇人员日报已复制到剪贴板');
    else toast.error('复制失败，请手动选中文本复制');
  };

  if (hidden) return null;

  const expandMeta =
    expand === 'resigned'
      ? {
          title: stats.dayMode ? '当日离职人员' : '当月离职人员',
          tone: 'text-destructive',
          bg: 'bg-destructive/10',
          border: 'border-destructive/25',
          rows: resignedRows.map((r) => r.emp),
        }
      : expand === 'active'
        ? {
            title: stats.dayMode ? '当日在职人员' : '当前在职人员',
            tone: 'text-info',
            bg: 'bg-info/10',
            border: 'border-info/25',
            rows: stats.activeRows,
          }
        : expand === 'present'
          ? {
              title: stats.dayMode ? '当日出勤人员' : '今日出勤人员',
              tone: 'text-success',
              bg: 'bg-success/10',
              border: 'border-success/25',
              rows: stats.presentRows,
            }
          : expand === 'hired'
            ? {
                title: '本月入职人员',
                tone: 'text-primary',
                bg: 'bg-primary/10',
                border: 'border-primary/25',
                rows: monthly.hiredRows,
              }
            : null;

  return (
    <section>
      <div className="bg-card border border-border rounded-lg p-4">
        <div className="flex items-center gap-2 mb-3">
          <Users className="size-4 text-primary" />
          <span className="text-sm font-medium text-foreground">员工一览</span>
          <span className="text-2xs text-muted-foreground">双孢菇生产部（数据与鹿茸菇隔离）</span>
          <button
            type="button"
            onClick={handleCopyReport}
            className="ml-auto flex items-center gap-1 h-7 px-2.5 text-xs border border-border rounded-md bg-background hover:bg-accent transition-colors"
            title="生成「双孢菇人员日报」纯文本并复制到剪贴板"
          >
            <ClipboardCopy className="size-3.5" />
            复制日报
          </button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <button
            type="button"
            onClick={() => setExpand((prev) => (prev === 'resigned' ? null : 'resigned'))}
            aria-expanded={expand === 'resigned'}
            className={
              'text-center p-2 bg-destructive/10 rounded transition-all hover:bg-destructive/15 hover:ring-1 hover:ring-destructive/40 focus:outline-none group ' +
              (expand === 'resigned' ? 'ring-1 ring-destructive/40' : '')
            }
            title={`${stats.dayMode ? '所选日期当天离职的员工数' : '所选月份内离职日期已登记的员工数'}（点击展开人员信息）`}
          >
            <div className="text-xl font-bold text-destructive group-hover:underline underline-offset-2">{stats.resignedCount}</div>
            <div className="text-xs text-destructive flex items-center justify-center gap-0.5">
              {stats.dayMode ? '当日离职人数' : '当月离职人数'}
              <UserMinus className="size-3 opacity-70" />
              <ChevronDown className={'size-3 transition-transform ' + (expand === 'resigned' ? 'rotate-180' : '')} />
            </div>
          </button>

          <button
            type="button"
            onClick={() => setExpand((prev) => (prev === 'active' ? null : 'active'))}
            aria-expanded={expand === 'active'}
            className={
              'text-center p-2 bg-info/10 rounded transition-all hover:bg-info/15 hover:ring-1 hover:ring-info/40 focus:outline-none ' +
              (expand === 'active' ? 'ring-1 ring-info/40' : '')
            }
            title={(stats.dayMode ? '所选日期当天在职的员工数（离职日期晚于该日）' : '所选月份最后一天仍在职的员工数') + '（点击展开人员信息）'}
          >
            <div className="text-xl font-bold text-info">{stats.activeCount}</div>
            <div className="text-xs text-info flex items-center justify-center gap-0.5">
              {stats.dayMode ? '当日在职人数' : '当前在职人数'}
              <ChevronDown className={'size-3 opacity-70 transition-transform ' + (expand === 'active' ? 'rotate-180' : '')} />
            </div>
          </button>

          <button
            type="button"
            onClick={() => setExpand((prev) => (prev === 'present' ? null : 'present'))}
            aria-expanded={expand === 'present'}
            className={
              'text-center p-2 bg-success/10 rounded transition-all hover:bg-success/15 hover:ring-1 hover:ring-success/40 focus:outline-none ' +
              (expand === 'present' ? 'ring-1 ring-success/40' : '')
            }
            title={(stats.dayMode ? '所选日期「出勤」+「半天」状态的人数合计' : '智能考勤：北京时间今天的「出勤」+「半天」状态人数合计') + '（点击展开人员信息）'}
          >
            <div className="text-xl font-bold text-success">{stats.presentCount}</div>
            <div className="text-xs text-success flex items-center justify-center gap-0.5">
              {stats.dayMode ? '当日出勤人数' : '今日出勤人数'}
              <ChevronDown className={'size-3 opacity-70 transition-transform ' + (expand === 'present' ? 'rotate-180' : '')} />
            </div>
          </button>

          <button
            type="button"
            onClick={() => setExpand((prev) => (prev === 'hired' ? null : 'hired'))}
            aria-expanded={expand === 'hired'}
            className={
              'text-center p-2 bg-primary/10 rounded transition-all hover:bg-primary/15 hover:ring-1 hover:ring-primary/40 focus:outline-none group ' +
              (expand === 'hired' ? 'ring-1 ring-primary/40' : '')
            }
            title={`本月入职人数：入职日期落在 ${monthly.monthKey} 的双孢菇人员数（点击展开人员信息）`}
          >
            <div className="text-xl font-bold text-primary group-hover:underline underline-offset-2">{monthly.hiredCount}</div>
            <div className="text-xs text-primary flex items-center justify-center gap-0.5">
              本月入职人数
              <ChevronDown className={'size-3 opacity-70 transition-transform ' + (expand === 'hired' ? 'rotate-180' : '')} />
            </div>
          </button>
          <div
            className="text-center p-2 bg-warning/10 rounded"
            title={`本月离职率 = 本月离职 ÷ (月初在职 + 本月入职)\n= ${monthly.resignedCount} ÷ (${monthly.monthStartActive} + ${monthly.hiredCount}) = ${formatPercent(monthly.turnoverRate)}`}
          >
            <div className="text-xl font-bold text-warning">
              {monthly.rateBase > 0 ? formatPercent(monthly.turnoverRate) : '—'}
            </div>
            <div className="text-xs text-warning">本月离职率</div>
          </div>

          {/* 2026-12-17 新增：在职男工 / 在职女工 / 今日出勤率 / 本月出勤率（「本月留存率」卡已按用户要求移除） */}
          <div
            className="text-center p-2 bg-info/10 rounded"
            title="双孢菇生产部在职人员中性别为「男」的人数（基准日与在职人数卡一致）"
          >
            <div className="text-xl font-bold text-info">{genderAttendance.maleCount}</div>
            <div className="text-xs text-info">在职男工数量</div>
          </div>
          <div
            className="text-center p-2 bg-primary/10 rounded"
            title="双孢菇生产部在职人员中性别为「女」的人数（基准日与在职人数卡一致）"
          >
            <div className="text-xl font-bold text-primary">{genderAttendance.femaleCount}</div>
            <div className="text-xs text-primary">在职女工数量</div>
          </div>
          <div
            className="text-center p-2 bg-success/10 rounded"
            title={`今日出勤率 = 今日出勤人数 ÷ 今日在职人数\n= ${genderAttendance.todayPresentCount} ÷ ${genderAttendance.todayActiveCount} = ${genderAttendance.todayRate === null ? '—' : formatPercent(genderAttendance.todayRate)}\n统计范围：双孢菇生产部；出勤按考勤「出勤」+「半天」计，按人去重`}
          >
            <div className="text-xl font-bold text-success">
              {genderAttendance.todayRate === null ? '—' : formatPercent(genderAttendance.todayRate)}
            </div>
            <div className="text-xs text-success">今日出勤率</div>
          </div>
          <div
            className="text-center p-2 bg-warning/10 rounded"
            title={`本月出勤率 = 本月出勤人数（按人去重）÷ 本月末在职人数\n= ${genderAttendance.monthPresentCount} ÷ ${genderAttendance.monthActiveCount} = ${genderAttendance.monthRate === null ? '—' : formatPercent(genderAttendance.monthRate)}\n统计范围：双孢菇生产部 · ${genderAttendance.monthKey}；出勤按考勤「出勤」+「半天」计，仅统计月末仍在职人员`}
          >
            <div className="text-xl font-bold text-warning">
              {genderAttendance.monthRate === null ? '—' : formatPercent(genderAttendance.monthRate)}
            </div>
            <div className="text-xs text-warning">本月出勤率</div>
          </div>
        </div>

        {/* 原位展开名单 */}
        {expandMeta && (
          <div className={`mt-3 rounded-lg border ${expandMeta.border} ${expandMeta.bg} overflow-hidden`}>
            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-border/60">
              <div className={`text-xs font-medium ${expandMeta.tone}`}>
                {expandMeta.title}
                <span className="ml-1.5 text-muted-foreground font-normal">共 {expandMeta.rows.length} 人</span>
              </div>
              <div className="flex items-center gap-2">
                {expand === 'resigned' && (
                  <button
                    type="button"
                    onClick={() => setResignOpen(true)}
                    className="h-6 px-2 text-2xs border border-border rounded bg-background hover:bg-accent transition-colors"
                    title="打开离职名单抽屉（可查询 / 导出 / 编辑离职手续）"
                  >
                    名单详情
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setExpand(null)}
                  className="h-6 px-2 text-2xs text-muted-foreground hover:text-foreground transition-colors"
                >
                  收起
                </button>
              </div>
            </div>
            <div className="max-h-72 overflow-auto">
              {expandMeta.rows.length === 0 ? (
                <div className="px-3 py-6 text-center text-2xs text-muted-foreground">该口径下暂无人员</div>
              ) : (
                <table className="w-full table-fixed text-2xs border-collapse">
                  <thead className="sticky top-0 z-10 bg-background/95 backdrop-blur shadow-[0_1px_0_0_hsl(var(--border))]">
                    <tr className="text-muted-foreground align-middle">
                      <th className="w-20 px-2 py-1.5 text-left font-medium border-b border-border/60 whitespace-nowrap">姓名</th>
                      <th className="w-12 px-2 py-1.5 text-center font-medium border-b border-border/60 whitespace-nowrap">性别</th>
                      <th className="px-2 py-1.5 text-left font-medium border-b border-border/60 whitespace-nowrap">部门</th>
                      <th className="w-32 px-2 py-1.5 text-left font-medium border-b border-border/60 whitespace-nowrap">联系电话</th>
                      <th className="w-24 px-2 py-1.5 text-center font-medium border-b border-border/60 whitespace-nowrap">入职时间</th>
                      <th className="w-24 px-2 py-1.5 text-center font-medium border-b border-border/60 whitespace-nowrap">离职时间</th>
                    </tr>
                  </thead>
                  <tbody>
                    {expandMeta.rows.map((emp) => (
                      <tr key={emp.id} className="hover:bg-background/60 align-middle">
                        <td className="h-8 px-2 align-middle border-b border-border/40 font-medium text-foreground truncate whitespace-nowrap" title={emp.name}>{emp.name}</td>
                        <td className="h-8 px-2 align-middle border-b border-border/40 text-center whitespace-nowrap">{emp.gender || '—'}</td>
                        <td className="h-8 px-2 align-middle border-b border-border/40 truncate whitespace-nowrap" title={emp.department}>{emp.department || '—'}</td>
                        <td className="h-8 px-2 align-middle border-b border-border/40 tabular-nums whitespace-nowrap">{emp.phone || '—'}</td>
                        <td className="h-8 px-2 align-middle border-b border-border/40 text-center tabular-nums whitespace-nowrap">{emp.hireDate || '—'}</td>
                        <td className="h-8 px-2 align-middle border-b border-border/40 text-center tabular-nums whitespace-nowrap">{emp.resignationDate || emp.absenceDate || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        <div className="mt-2 text-2xs text-muted-foreground">
          {monthly.monthKey}：月初在职 {monthly.monthStartActive} 人 + 本月入职 {monthly.hiredCount} 人
          = 分母 {monthly.rateBase} 人；本月离职 {monthly.resignedCount} 人 → 月末在职 {monthly.monthEndActive} 人
          <span className="ml-1">（仅统计双孢菇人员档案，与鹿茸菇生产部互不影响）</span>
        </div>
      </div>

      <ResignedEmployeeDialog
        open={resignOpen}
        onOpenChange={setResignOpen}
        periodLabel={`${monthly.monthKey} ${stats.dayMode ? `当日（${day} 日）` : '当月'}离职`}
        monthKey={monthly.monthKey}
        dayKey={stats.dayMode && day ? toDateKey(year, month, day) : null}
        rows={resignedRows}
        editable={editable}
        onSave={(emp) => onSaveEmployee(emp)}
      />

      {/* 数据源提示：桥接快照为空时提醒（与监测看板同风格） */}
      {employees.length === 0 && (
        <div className="mt-2 flex items-start gap-1.5 text-2xs text-warning">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
          <span>还没有读到双孢菇人员档案：请先在「双孢菇生产部 → 人员信息」录入或上传数据。</span>
        </div>
      )}
    </section>
  );
}
