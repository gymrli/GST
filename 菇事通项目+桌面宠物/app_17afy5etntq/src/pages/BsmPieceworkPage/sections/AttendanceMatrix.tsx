/**
 * 页签③ 出勤明细（对应 Excel「采菇工出勤」）
 *
 * 只读汇总表（逐日出勤明细在「智能考勤」维护，本页不写考勤）：
 *   - 一期出勤天数 / 二期出勤天数：与工资表 H / K 同源（√=1、◎=0.5）；
 *   - 是否已满两期：一期、二期出勤均 ≥ 当月应有出勤天数。
 *     应有 = 当月与各期区间的交集（离职日当天起不再计入）；
 *     某期在当月之前已结束 → 视为该期已满过；某期在当月尚未开始 → 视为未满。
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import {
  calcAttendDays,
  calcPhaseExpectedDays,
  monthRange,
  resolvePhaseBoundaries,
  toYmd,
} from '@/services/bsmPieceworkCalc';
import type { IBsmPieceworkDataApi } from '../useBsmPieceworkData';

interface Props {
  data: IBsmPieceworkDataApi;
  tick: number;
}

/** 天数展示：整数不带小数，0.5 保留一位 */
function fmtDay(n: number): string {
  if (!n) return '—';
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

export default function AttendanceMatrix({ data, tick }: Props) {
  const navigate = useNavigate();
  const { month, employees, attendance, newHirePolicy } = data;

  const rows = useMemo(() => {
    const { start } = monthRange(month);
    return employees.map((emp) => {
      const hireDate = toYmd(emp.hireDate);
      const resignDate = toYmd(emp.resignationDate || emp.absenceDate || '');
      const { phase1End, phase2Start } = resolvePhaseBoundaries(hireDate, newHirePolicy.phase1Days);
      const reg = toYmd(emp.regularizationDate);
      const phase2End = reg && hireDate && reg > hireDate ? reg : '';
      const phase1Days = hireDate ? calcAttendDays(attendance, emp.id, month, hireDate, phase1End) : 0;
      const phase2Days = hireDate ? calcAttendDays(attendance, emp.id, month, phase2Start, '') : 0;
      // 当月应有出勤（一期 / 二期区间与当月的交集；离职日当天起不计入）
      const expected = hireDate
        ? calcPhaseExpectedDays({ month, hireDate, resignDate, phase1End, phase2Start, phase2End })
        : { phase1: 0, phase2: 0 };
      const phase1Full =
        expected.phase1 > 0
          ? phase1Days >= expected.phase1
          : !!start && !!phase1End && phase1End < start; // 一期在当月之前已结束 → 已满过
      const phase2Full =
        expected.phase2 > 0
          ? phase2Days >= expected.phase2
          : !!start && !!phase2End && phase2End <= start; // 二期（转正）在当月之前已结束 → 已满过
      return { emp, phase1Days, phase2Days, expected, full: phase1Full && phase2Full };
    });
  }, [employees, attendance, month, tick, newHirePolicy]);

  // 姓名检索（统一放在左侧）
  const [keyword, setKeyword] = useState('');
  const kw = keyword.trim().toLowerCase();
  const filteredRows = useMemo(
    () => (kw ? rows.filter((r) => String(r.emp.name || '').toLowerCase().includes(kw)) : rows),
    [rows, kw],
  );

  return (
    <div className="flex flex-col h-full">
      <div className="shrink-0 flex items-center gap-3 flex-wrap px-4 py-2 border-b border-border bg-card text-xs">
        <div className="relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground pointer-events-none" />
          <Input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="姓名检索"
            aria-label="出勤明细姓名检索"
            className="h-8 w-36 pl-7 pr-6 text-xs"
          />
          {keyword ? (
            <button
              type="button"
              onClick={() => setKeyword('')}
              title="清空检索"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 size-4 flex items-center justify-center rounded text-muted-foreground hover:text-foreground"
            >
              ×
            </button>
          ) : null}
        </div>
        {kw ? <span className="text-2xs text-muted-foreground">筛选出 {filteredRows.length} 人</span> : null}
        <span className="text-muted-foreground">数据来自「智能考勤」（只读）。修改请前往</span>
        <button
          type="button"
          onClick={() => navigate('/bsm-attendance')}
          className="h-7 px-2 text-2xs rounded-md border border-border bg-background hover:bg-accent text-info"
        >
          智能考勤 →
        </button>
        <span className="ml-auto text-2xs text-muted-foreground">共 {rows.length} 人</span>
      </div>

      <div className="flex-1 overflow-auto">
        <table className="w-full text-[13px] text-foreground border-separate border-spacing-0">
          <thead className="sticky top-0 z-10 text-muted-foreground">
            <tr className="bg-muted">
              <th className="sticky left-0 z-20 bg-muted px-2 py-1.5 text-left font-medium border-b border-border whitespace-nowrap">姓名</th>
              <th className="px-2 py-1.5 text-right font-medium border-b border-border whitespace-nowrap">一期出勤天数</th>
              <th className="px-2 py-1.5 text-right font-medium border-b border-border whitespace-nowrap">二期出勤天数</th>
              <th className="px-2 py-1.5 text-center font-medium border-b border-border whitespace-nowrap">是否已满两期</th>
            </tr>
          </thead>
          <tbody>
            {filteredRows.map(({ emp, phase1Days, phase2Days, expected, full }) => (
              <tr key={emp.id} className="hover:bg-primary/[0.03]">
                <td className="sticky left-0 z-[1] bg-card px-2 py-1.5 border-b border-border whitespace-nowrap text-foreground">
                  {emp.name}
                </td>
                <td
                  className="px-2 py-1.5 border-b border-border text-right tabular-nums"
                  title={expected.phase1 > 0 ? `当月应有 ${expected.phase1} 天` : '一期在当月之前已结束（视为已满过）'}
                >
                  {fmtDay(phase1Days)}
                </td>
                <td
                  className="px-2 py-1.5 border-b border-border text-right tabular-nums"
                  title={expected.phase2 > 0 ? `当月应有 ${expected.phase2} 天` : '二期在当月尚未开始或已结束'}
                >
                  {fmtDay(phase2Days)}
                </td>
                <td className="px-2 py-1.5 border-b border-border text-center">
                  {full ? (
                    <span className="font-medium text-success" title="一期、二期出勤均达到当月应有天数">
                      已满
                    </span>
                  ) : (
                    <span className="text-muted-foreground" title="一期或二期出勤尚未达到当月应有天数">
                      未满
                    </span>
                  )}
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-2 py-10 text-center text-muted-foreground">
                  当月没有在职的双孢菇员工
                </td>
              </tr>
            ) : filteredRows.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-2 py-10 text-center text-muted-foreground">
                  没有匹配「{keyword.trim()}」的人员
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
