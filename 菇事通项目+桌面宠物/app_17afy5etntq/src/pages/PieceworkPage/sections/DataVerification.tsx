import { useState, useMemo, useCallback } from 'react';
import { useAppData } from '@/components/Layout';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { ClipboardCheck, AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';
import {
  loadFinishedProductRecords,
  runVerification,
  type IRoomCompareResult,
} from '@/services/dataVerification';

const YEAR_OPTIONS = [2024, 2025, 2026, 2027, 2028];
const MONTH_OPTIONS = Array.from({ length: 12 }, (_, i) => i + 1);

function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

/** 数据核对独立功能页：成品入库真实录入 vs 员工产能计件比对 */
export default function DataVerification() {
  const { employees, pieceworkRecords, mushroomConfig, numberConfig } = useAppData();

  const [year, setYear] = useState(2026);
  const [month, setMonth] = useState(7);
  const [dayInput, setDayInput] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('全部');
  const [results, setResults] = useState<IRoomCompareResult[]>([]);
  const [hasChecked, setHasChecked] = useState(false);

  // 获取部门列表
  const departments = useMemo(() => {
    const deptSet = new Set<string>();
    employees.forEach((e) => {
      if (e.department) deptSet.add(e.department);
    });
    return Array.from(deptSet).sort();
  }, [employees]);

  const day = useMemo(() => {
    const trimmed = dayInput.trim();
    if (trimmed === '') return null;
    const num = parseInt(trimmed, 10);
    if (isNaN(num) || num < 1 || num > getDaysInMonth(year, month)) return null;
    return num;
  }, [dayInput, year, month]);

  // 执行核对：真实成品入库数据 vs 员工产能计件（生育室号→库房号映射后比对）
  const handleCheck = useCallback(() => {
    if (!day) {
      toast.warning('请选择日期');
      return;
    }

    const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

    // 读取成品入库真实录入数据（FinishedProductStorage 写入）
    const finishedProductRecords = loadFinishedProductRecords();

    const compareResults = runVerification(
      dateStr,
      departmentFilter,
      finishedProductRecords,
      pieceworkRecords,
      employees,
      mushroomConfig,
      numberConfig,
    );

    setResults(compareResults);
    setHasChecked(true);

    if (compareResults.length === 0) {
      toast.info('未找到匹配的数据', {
        description: '请确认所选日期在「成品入库」中已有录入数据，且编号设置已配置库房号/生育室号关联',
      });
    } else {
      const matchCount = compareResults.filter((r) => r.totalMatch).length;
      toast.success(`核对完成，共 ${compareResults.length} 个房间，${matchCount} 个完全匹配`);
    }
  }, [day, year, month, departmentFilter, employees, pieceworkRecords, mushroomConfig, numberConfig]);

  return (
    <div className="flex flex-col h-full min-h-0 bg-background overflow-hidden">
      {/* 顶部工具栏 */}
      <div className="shrink-0 border-b border-border bg-card px-4 py-3">
        <div className="flex items-center gap-3 flex-wrap">
          <h3 className="text-sm font-semibold text-foreground mr-1">数据核对</h3>

          {/* 部门选择 */}
          <div className="flex items-center gap-1">
            <span className="text-xs text-muted-foreground">部门</span>
            <Select value={departmentFilter} onValueChange={setDepartmentFilter}>
              <SelectTrigger className="w-28 h-7 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="全部" className="text-xs">全部</SelectItem>
                {departments.map((dept) => (
                  <SelectItem key={dept} value={dept} className="text-xs">{dept}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* 年 */}
          <div className="flex items-center gap-1">
            <span className="text-xs text-muted-foreground">年</span>
            <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
              <SelectTrigger className="w-20 h-7 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {YEAR_OPTIONS.map((y) => (
                  <SelectItem key={y} value={String(y)} className="text-xs">{y}年</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* 月 */}
          <div className="flex items-center gap-1">
            <span className="text-xs text-muted-foreground">月</span>
            <Select value={String(month)} onValueChange={(v) => setMonth(Number(v))}>
              <SelectTrigger className="w-20 h-7 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MONTH_OPTIONS.map((m) => (
                  <SelectItem key={m} value={String(m)} className="text-xs">{m}月</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* 日 */}
          <div className="flex items-center gap-1">
            <span className="text-xs text-muted-foreground">日</span>
            <input
              type="number"
              min={1}
              max={getDaysInMonth(year, month)}
              value={dayInput}
              onChange={(e) => setDayInput(e.target.value)}
              placeholder="日期"
              className="w-20 h-7 px-2 text-xs border border-border rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          {/* 核对按钮 */}
          <Button
            size="sm"
            className="h-7 text-xs gap-1"
            onClick={handleCheck}
          >
            <ClipboardCheck className="size-3.5" />
            核对
          </Button>
        </div>
      </div>

      {/* 主区内容（页面级滚动：显式 overflow-y-auto，不依赖父链 h-full） */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="p-4 space-y-4">
          {!hasChecked && (
            <div className="flex flex-col items-center justify-center py-20 text-muted-foreground gap-3">
              <ClipboardCheck className="size-12" />
              <p className="text-sm">请选择部门、日期后点击"核对"按钮</p>
              <p className="text-xs text-muted-foreground/60">将成品入库数据与员工产能计件数据进行比对</p>
            </div>
          )}

          {hasChecked && results.length === 0 && (
            <div className="flex flex-col items-center justify-center py-20 text-muted-foreground gap-3">
              <AlertTriangle className="size-12" />
              <p className="text-sm">未找到匹配的核对数据</p>
              <p className="text-xs text-muted-foreground/60">请检查所选日期是否有数据</p>
            </div>
          )}

          {results.map((result) => (
            <VerificationCard key={result.warehouseNumber} result={result} />
          ))}
        </div>
      </div>
    </div>
  );
}

/** 核对标识卡组件（单表 4 列结构：左右两栏逐行对齐，异常高亮作用于整行两侧） */
function VerificationCard({ result }: { result: IRoomCompareResult }) {
  const hasAnomaly = !result.totalMatch;

  return (
    <div className={`rounded-lg border ${hasAnomaly ? 'border-warning/25 bg-warning/5' : 'border-border bg-card'} shadow-sm`}>
      {/* 卡片标题 */}
      <div className={`flex items-center gap-2 px-4 py-2.5 border-b ${hasAnomaly ? 'border-warning/25' : 'border-border'}`}>
        {hasAnomaly ? (
          <AlertTriangle className="size-4 text-warning shrink-0" />
        ) : (
          <ClipboardCheck className="size-4 text-success shrink-0" />
        )}
        <span className="text-sm font-medium text-foreground">
          库房号：{result.warehouseNumber}
          <span className="ml-1.5 text-xs text-muted-foreground font-normal">（含关联生育室）</span>
        </span>
        {hasAnomaly && (
          <span className="text-xs text-warning bg-warning/15 px-2 py-0.5 rounded-full ml-auto">
            数据异常
          </span>
        )}
        {result.totalMatch && (
          <span className="text-xs text-success bg-success/15 px-2 py-0.5 rounded-full ml-auto">
            数据一致
          </span>
        )}
      </div>

      {/* 双栏对比内容：合并为单个 table，每字段一行 4 格（项目|左值|项目|右值），行对齐由表格天然保证 */}
      <div className="p-3">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="text-muted-foreground">
              <th className="text-left py-1 pr-2 font-normal w-[22%]">成品入库项目</th>
              <th className="text-right py-1 pr-4 font-normal w-[28%]">数据</th>
              <th className="text-left py-1 pr-2 font-normal w-[22%]">计件项目</th>
              <th className="text-right py-1 font-normal w-[28%]">数据</th>
            </tr>
          </thead>
          <tbody>
            {result.fields.map((field, idx) => {
              const isAnomaly = !field.isMatch;
              return (
                <tr
                  key={idx}
                  className={isAnomaly ? 'bg-warning/20' : ''}
                >
                  <td className={`py-1 pr-2 ${isAnomaly ? 'text-destructive font-medium' : 'text-foreground'}`}>
                    {field.label}
                  </td>
                  <td className={`text-right py-1 pr-4 tabular-nums ${isAnomaly ? 'text-destructive font-medium' : 'text-foreground'}`}>
                    {field.leftValue}
                  </td>
                  <td className={`py-1 pr-2 ${isAnomaly ? 'text-destructive font-medium' : 'text-foreground'}`}>
                    {field.label}
                  </td>
                  <td className={`text-right py-1 tabular-nums ${isAnomaly ? 'text-destructive font-medium' : 'text-foreground'}`}>
                    {field.rightValue}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
