import { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppData } from '@/components/Layout';
import {
  calcMonthlyAttendance,
  calcLeaveBalance,
  MONTHLY_LEAVE_QUOTA_DAYS,
  LEAVE_BALANCE_POSITIONS,
} from '@/data/personnel';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Users,
  Search,
  Building2,
  ChevronDown,
  X,
  Download,
  CalendarClock,
} from 'lucide-react';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';
import { sortEmployeesByDepartmentAndPosition } from '@/data/employeeSort';
import DepartmentFilterButton from './DepartmentFilterButton';

const YEAR_OPTIONS = [2024, 2025, 2026, 2027, 2028];
const MONTH_OPTIONS = Array.from({ length: 12 }, (_, i) => i + 1);

/** 部门颜色映射 */
const DEPT_COLORS: Record<string, string> = {
  生产部: 'border-l-blue-500',
  仓储部: 'border-l-amber-500',
  质检部: 'border-l-emerald-500',
  行政部: 'border-l-purple-500',
  财务部: 'border-l-rose-500',
};

function getDeptColor(dept: string) {
  return DEPT_COLORS[dept] || 'border-l-slate-400';
}

export default function LeaveAttendance() {
  const { employees, attendanceRecords } = useAppData();
  const navigate = useNavigate();
  const [year, setYear] = useState<number>(2026);
  const [month, setMonth] = useState<number>(7);
  const [searchName, setSearchName] = useState<string>('');

  /**
   * 假期累计（2026-12-13 新增）
   *
   * 文员及以上人员（文员 / 班长 / 主管）每月 4 天调休额度，**请假日也占用额度**；
   * 余额跨月结转。点击按钮在**当前页展开**明细表，不跳新页面。
   */
  const [showLeaveBalance, setShowLeaveBalance] = useState(false);

  /** 部门多选筛选：空数组表示全部 */
  const [selectedDepartments, setSelectedDepartments] = useState<string[]>([]);
  /** 底部统计栏的部门筛选（2026-11-29，与其他页卡独立、不联动） */
  const [deptFilter, setDeptFilter] = useState('');
  const [deptDropdownOpen, setDeptDropdownOpen] = useState(false);
  const deptDropdownRef = useRef<HTMLDivElement>(null);

  /** 点击外部关闭下拉 */
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (deptDropdownRef.current && !deptDropdownRef.current.contains(e.target as Node)) {
        setDeptDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const monthlyData = useMemo(
    () => calcMonthlyAttendance(attendanceRecords, employees, year, month),
    [attendanceRecords, employees, year, month]
  );

  /**
   * 默认排名（2026-12-21）
   *  - 在职人员：沿用「人员明细」默认排序（鹿茸菇生产部 → 一阶段 → 二阶段 → 三阶段 → 四阶段，
   *    子部门内按岗位 → 入职日期 → 姓名）；
   *  - 离职人员：排在在职人员之后，按离职日期降序（最近离职的在前）。
   */
  const sortedMonthlyData = useMemo(() => {
    const empById = new Map(employees.map((e) => [e.id, e]));
    const isResignedEmp = (id: string) => !!(empById.get(id)?.resignationDate || '').trim();
    const activeRank = new Map(
      sortEmployeesByDepartmentAndPosition(
        employees.filter((e) => !(e.resignationDate || '').trim()),
      ).map((e, i) => [e.id, i]),
    );
    return [...monthlyData].sort((a, b) => {
      const ra = isResignedEmp(a.employeeId);
      const rb = isResignedEmp(b.employeeId);
      if (ra !== rb) return ra ? 1 : -1;
      if (!ra) {
        const pa = activeRank.get(a.employeeId) ?? Number.MAX_SAFE_INTEGER;
        const pb = activeRank.get(b.employeeId) ?? Number.MAX_SAFE_INTEGER;
        return pa - pb;
      }
      const ea = empById.get(a.employeeId);
      const eb = empById.get(b.employeeId);
      const da = (ea?.resignationDate || '').trim();
      const db = (eb?.resignationDate || '').trim();
      if (da !== db) return db.localeCompare(da);
      return (ea?.name || '').localeCompare(eb?.name || '', 'zh-CN');
    });
  }, [monthlyData, employees]);

  /** 所有部门列表 */
  const departments = useMemo(() => {
    const set = new Set(employees.map((e) => e.department));
    return Array.from(set).sort();
  }, [employees]);

  /** 部门筛选后的数据 */
  const filteredData = useMemo(() => {
    let data = sortedMonthlyData;
    if (selectedDepartments.length > 0) {
      data = data.filter((item) => {
        const emp = employees.find((e) => e.id === item.employeeId);
        return emp && selectedDepartments.includes(emp.department);
      });
    }
    if (deptFilter) {
      data = data.filter((item) => {
        const emp = employees.find((e) => e.id === item.employeeId);
        if (!emp) return false;
        return deptFilter === '未分配'
          ? !(emp.department || '').trim()
          : (emp.department || '') === deptFilter;
      });
    }
    return data;
  }, [sortedMonthlyData, selectedDepartments, employees, deptFilter]);

  /** 姓名搜索同时过滤卡片和表格 */
  const searchFilteredData = useMemo(() => {
    if (!searchName.trim()) return filteredData;
    const keyword = searchName.trim().toLowerCase();
    return filteredData.filter((item) => {
      const name = employees.find((e) => e.id === item.employeeId)?.name ?? '';
      return name.toLowerCase().includes(keyword);
    });
  }, [filteredData, searchName, employees]);

  const getEmployeeName = (employeeId: string) =>
    employees.find((e) => e.id === employeeId)?.name ?? employeeId;

  /**
   * 假期累计明细（文员以上人员）
   *
   * 跟随本页的部门多选与姓名搜索筛选；年月跟随页面的年月选择器。
   */
  const leaveBalanceRows = useMemo(() => {
    const all = calcLeaveBalance(attendanceRecords, employees, year, month);
    let rows = all;
    if (selectedDepartments.length > 0) {
      rows = rows.filter((r) => selectedDepartments.includes(r.department));
    }
    if (searchName.trim()) {
      const kw = searchName.trim().toLowerCase();
      rows = rows.filter((r) => r.name.toLowerCase().includes(kw));
    }
    return rows;
  }, [attendanceRecords, employees, year, month, selectedDepartments, searchName]);

  /** 表头月份文案：当月 / 上月（跨年时带年份） */
  const currentMonthLabel = `${year}年${month}月`;
  const prevMonthLabel = month === 1 ? `${year - 1}年12月` : `${year}年${month - 1}月`;

  const getEmployeeDepartment = (employeeId: string) =>
    employees.find((e) => e.id === employeeId)?.department ?? '-';

  /**
   * 导出Excel（2026-12-21 拆分为「导出在职人员」「导出离职人员」）
   * 导出顺序与页面卡片默认排名一致，并跟随当前的部门/姓名筛选。
   */
  const handleExportExcel = useCallback((scope: 'active' | 'resigned') => {
    const scopeLabel = scope === 'active' ? '在职人员' : '离职人员';
    const scopedData = searchFilteredData.filter((item) => {
      const emp = employees.find((e) => e.id === item.employeeId);
      const resigned = !!(emp?.resignationDate || '').trim();
      return scope === 'resigned' ? resigned : !resigned;
    });
    if (scopedData.length === 0) {
      toast.error(`没有可导出的${scopeLabel}`);
      return;
    }

    // 构建文件名
    const deptPart = selectedDepartments.length > 0
      ? selectedDepartments.join('')
      : '全部部门';
    const fileName = `${deptPart}${month}月出勤情况统计表（${scopeLabel}）.xlsx`;

    // 表头
    const headers = ['姓名', '部门', '实际出勤（日）', '调休（日）', '加班（小时）', '请假（日）'];

    // 数据行
    const rows = scopedData.map((item) => {
      const emp = employees.find((e) => e.id === item.employeeId);
      return [
        emp?.name ?? item.employeeId,
        emp?.department ?? '-',
        item.presentDays,
        item.restDays ?? 0,
        item.totalOvertimeHours,
        item.leaveDays,
      ];
    });

    // 合计行
    const totalRow = [
      '合计',
      '',
      scopedData.reduce((s, i) => s + i.presentDays, 0),
      scopedData.reduce((s, i) => s + (i.restDays ?? 0), 0),
      scopedData.reduce((s, i) => s + i.totalOvertimeHours, 0),
      scopedData.reduce((s, i) => s + i.leaveDays, 0),
    ];

    const ws = XLSX.utils.aoa_to_sheet([headers, ...rows, totalRow]);
    ws['!cols'] = [
      { wch: 12 },
      { wch: 12 },
      { wch: 12 },
      { wch: 12 },
      { wch: 12 },
      { wch: 12 },
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, scope === 'active' ? '在职人员' : '离职人员');
    XLSX.writeFile(wb, fileName);
    toast.success(`已导出：${fileName}`);
  }, [searchFilteredData, selectedDepartments, month, employees]);

  return (
    <div className="flex flex-col h-full gap-4 p-4 overflow-hidden">
      {/* 顶部标题与筛选 */}
      <div className="flex flex-col gap-3 shrink-0">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-foreground">假勤统计</h2>
            <p className="text-sm text-muted-foreground mt-0.5">
              {year}年{month}月考勤情况
            </p>
          </div>
          <div className="flex items-center gap-3">
            {/* 导出Excel：分为在职人员、离职人员两个入口（2026-12-21） */}
            <button
              onClick={() => handleExportExcel('active')}
              className="flex items-center gap-1.5 px-3 h-8 text-xs border rounded-md bg-background hover:bg-accent transition-colors"
              title="导出在职人员假勤统计 Excel"
            >
              <Download className="size-3.5 text-muted-foreground" />
              导出在职人员
            </button>
            <button
              onClick={() => handleExportExcel('resigned')}
              className="flex items-center gap-1.5 px-3 h-8 text-xs border rounded-md bg-background hover:bg-accent transition-colors"
              title="导出离职人员假勤统计 Excel（按离职日期降序）"
            >
              <Download className="size-3.5 text-muted-foreground" />
              导出离职人员
            </button>
            {/* 姓名搜索——只关联卡片 */}
            <div className="relative">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
              <Input
                value={searchName}
                onChange={(e) => setSearchName(e.target.value)}
                placeholder="搜索姓名切换卡片..."
                className="pl-7 h-8 w-[180px] text-xs"
              />
            </div>
            {/* 年月选择 */}
            <div className="flex items-center gap-2">
              <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
                <SelectTrigger className="w-[90px] h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {YEAR_OPTIONS.map((y) => (
                    <SelectItem key={y} value={String(y)}>{y}年</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={String(month)} onValueChange={(v) => setMonth(Number(v))}>
                <SelectTrigger className="w-[80px] h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {MONTH_OPTIONS.map((m) => (
                    <SelectItem key={m} value={String(m)}>{m}月</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>

        {/* 部门多选筛选 */}
        <div className="flex items-center gap-1.5" ref={deptDropdownRef}>
          <Building2 className="size-3.5 text-muted-foreground" />
          <div className="relative">
            {/* 触发按钮 */}
            <button
              onClick={() => setDeptDropdownOpen((v) => !v)}
              className="flex items-center gap-1.5 px-3 h-8 text-xs border rounded-md bg-background hover:bg-accent transition-colors min-w-[120px]"
            >
              <span className="text-muted-foreground">
                {selectedDepartments.length === 0
                  ? '全部部门'
                  : `已选 ${selectedDepartments.length} 个部门`}
              </span>
              <ChevronDown className={`size-3 transition-transform ${deptDropdownOpen ? 'rotate-180' : ''}`} />
            </button>

            {/* 下拉面板 */}
            {deptDropdownOpen && (
              <div className="absolute top-full left-0 mt-1 z-50 w-48 bg-card border rounded-md shadow-lg py-2">
                <div className="px-3 py-1.5 border-b border-border">
                  <button
                    onClick={() => setSelectedDepartments([])}
                    className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                  >
                    全部部门
                  </button>
                </div>
                <div className="max-h-48 overflow-y-auto py-1">
                  {departments.map((dept) => (
                    <label
                      key={dept}
                      className="flex items-center gap-2 px-3 py-1.5 cursor-pointer hover:bg-accent transition-colors"
                    >
                      <Checkbox
                        checked={selectedDepartments.includes(dept)}
                        onCheckedChange={(checked) => {
                          setSelectedDepartments((prev) =>
                            checked
                              ? [...prev, dept]
                              : prev.filter((d) => d !== dept)
                          );
                        }}
                      />
                      <span className="text-xs">{dept}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 假期累计：文员以上人员每月 4 天调休额度（含请假）—— 点击在当前页展开明细 */}
          <button
            onClick={() => setShowLeaveBalance((v) => !v)}
            className={`flex items-center gap-1.5 px-3 h-8 text-xs border rounded-md transition-colors shrink-0 ${
              showLeaveBalance
                ? 'bg-primary text-primary-foreground border-primary'
                : 'bg-background hover:bg-accent'
            }`}
            title={`文员以上人员（${LEAVE_BALANCE_POSITIONS.join('、')}）每月 ${MONTHLY_LEAVE_QUOTA_DAYS} 天调休额度（含请假），余额跨月结转`}
          >
            <CalendarClock className="size-3.5" />
            假期累计
          </button>

          {/* 已选部门标签 */}
          {selectedDepartments.length > 0 && (
            <div className="flex items-center gap-1 flex-wrap">
              {selectedDepartments.map((dept) => (
                <span
                  key={dept}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-2xs font-medium bg-primary/10 text-primary border border-primary/20"
                >
                  {dept}
                  <button
                    onClick={() => setSelectedDepartments((prev) => prev.filter((d) => d !== dept))}
                    className="hover:text-destructive transition-colors"
                    title="移除"
                  >
                    <X className="size-2.5" />
                  </button>
                </span>
              ))}
              <button
                onClick={() => setSelectedDepartments([])}
                className="text-2xs text-muted-foreground hover:text-foreground transition-colors ml-1"
              >
                清空
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 假期累计明细（2026-12-13 新增）：点击「假期累计」后在当前页展开，不跳新页面 */}
      {showLeaveBalance && (
        <div className="shrink-0 rounded-lg border border-border bg-card">
          <div className="flex items-center justify-between px-3 py-2 border-b border-border">
            <div className="flex items-baseline gap-2">
              <h3 className="text-sm font-semibold text-foreground">假期累计</h3>
              <span className="text-2xs text-muted-foreground">
                文员以上人员（{LEAVE_BALANCE_POSITIONS.join('、')}）每月 {MONTHLY_LEAVE_QUOTA_DAYS} 天调休额度（含请假），余额跨月结转
              </span>
            </div>
            <span className="text-2xs text-muted-foreground">共 {leaveBalanceRows.length} 人</span>
          </div>

          {leaveBalanceRows.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-muted-foreground">
              当前筛选下没有符合条件的「文员 / 班长 / 主管」人员
            </div>
          ) : (
            <div className="max-h-[42vh] overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-card">
                  <tr className="border-b border-border text-muted-foreground">
                    <th className="text-left font-medium px-3 py-2">姓名</th>
                    <th className="text-left font-medium px-3 py-2">部门</th>
                    <th className="text-left font-medium px-3 py-2">岗位</th>
                    <th className="text-right font-medium px-3 py-2">{prevMonthLabel}剩余（天）</th>
                    <th className="text-right font-medium px-3 py-2">{currentMonthLabel}剩余（天）</th>
                    <th className="text-right font-medium px-3 py-2">总剩余未调休（天）</th>
                  </tr>
                </thead>
                <tbody>
                  {leaveBalanceRows.map((row) => {
                    const negative = row.totalRemaining < 0;
                    return (
                      <tr key={row.employeeId} className="border-b border-border/60 last:border-0 hover:bg-accent/40">
                        <td className="px-3 py-1.5 font-medium text-foreground">{row.name}</td>
                        <td className="px-3 py-1.5 text-muted-foreground">{row.department || '-'}</td>
                        <td className="px-3 py-1.5 text-muted-foreground">{row.position || '-'}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums text-muted-foreground">
                          {row.prevMonthRemaining}
                        </td>
                        <td className="px-3 py-1.5 text-right tabular-nums text-foreground">
                          {row.currentMonthRemaining}
                        </td>
                        <td className={`px-3 py-1.5 text-right tabular-nums font-semibold ${negative ? 'text-destructive' : 'text-primary'}`}>
                          {row.totalRemaining}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="px-3 py-1.5 border-t border-border text-2xs text-muted-foreground">
            口径：每月额度 {MONTHLY_LEAVE_QUOTA_DAYS} 天；调休与请假均占用额度；未调休天数可结转至下月；
            累计起点取「入职月份」与「最早有考勤记录的月份」中的较晚者，避免历史无数据月份虚增余额。
          </div>
        </div>
      )}

      {/* 员工假勤统计卡片网格——响应式：单行1~4张，超出滚动 */}
      {searchFilteredData.length > 0 && (
        <div className="flex-1 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 content-start pb-4">
          {searchFilteredData.map((item) => {
            const emp = employees.find((e) => e.id === item.employeeId);
            const isResigned = !!emp?.resignationDate;
            return (
            <Card
              key={item.employeeId}
              className={`border-0 shadow-sm border-l-4 w-full ${getDeptColor(getEmployeeDepartment(item.employeeId))} hover:shadow-md transition-shadow ${isResigned ? 'opacity-70' : ''}`}
            >
              <CardContent className="p-4">
                {/* 姓名与部门 */}
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2">
                    <Users className={`size-4 ${isResigned ? 'text-destructive' : 'text-muted-foreground'}`} />
                    <button
                      className={`text-base font-bold hover:underline cursor-pointer ${isResigned ? 'text-destructive' : 'text-primary'}`}
                      onClick={() => navigate(`/attendance?name=${encodeURIComponent(getEmployeeName(item.employeeId))}`)}
                      title="点击查看该人员智能考勤详情"
                    >
                      {getEmployeeName(item.employeeId)}
                      {isResigned && <span className="ml-1 text-2xs text-destructive font-normal">(离职)</span>}
                    </button>
                  </div>
                  <div className="flex items-center gap-1 text-xs text-muted-foreground bg-muted px-2 py-1 rounded">
                    <Building2 className="size-3" />
                    {getEmployeeDepartment(item.employeeId)}
                  </div>
                </div>
                {/* 四项数据——横向排列 */}
                <div className="grid grid-cols-4 gap-2">
                  <div className="flex flex-col items-center py-2 rounded bg-success/10">
                    <span className="text-2xs text-success mb-1">实际出勤（日）</span>
                    <span className="text-lg font-bold text-success">{item.presentDays}</span>
                  </div>
                  <div className="flex flex-col items-center py-2 rounded bg-primary/10">
                    <span className="text-2xs text-primary mb-1">调休（日）</span>
                    <span className="text-lg font-bold text-primary">{item.restDays ?? 0}</span>
                  </div>
                  <div className="flex flex-col items-center py-2 rounded bg-info/10">
                    <span className="text-2xs text-info mb-1">加班（小时）</span>
                    <span className="text-lg font-bold text-info">{item.totalOvertimeHours}</span>
                  </div>
                  <div className="flex flex-col items-center py-2 rounded bg-info/10">
                    <span className="text-2xs text-info mb-1">请假（日）</span>
                    <span className="text-lg font-bold text-info">{item.leaveDays}</span>
                  </div>
                </div>
              </CardContent>
            </Card>
            );
          })}
        </div>
      )}

      {/* 底部统计（2026-11-29）：右侧部门筛选，位于分页区位置；三个页卡各自独立、不联动 */}
      <div className="shrink-0 pt-2 border-t border-border text-xs text-muted-foreground flex items-center justify-between gap-2">
        <span>共 {searchFilteredData.length} 人</span>
        <DepartmentFilterButton
          employees={employees}
          value={deptFilter}
          onChange={setDeptFilter}
          extraDepartments={['未分配']}
        />
      </div>
    </div>
  );
}
