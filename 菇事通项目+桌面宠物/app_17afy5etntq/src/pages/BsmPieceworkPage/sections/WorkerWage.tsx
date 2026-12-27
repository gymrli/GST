/**
 * 页签② 采菇工工资（对应 Excel「采菇工工资」表）
 *
 * 两行表头（一期 / 二期 / 补贴 / 手工 / 合计），底部合计行，列序与 Excel A–W 一致。
 * 计算全部在 `bsmPieceworkCalc`（纯函数）；本组件只做展示与手工列录入。
 */
import { useMemo, useState } from 'react';
import { Download, Search } from 'lucide-react';
import { ReadOnlyGate } from '@/components/ReadOnlyGate';
import { Input } from '@/components/ui/input';
import { useChunkedVisibleCount } from '@/hooks/useChunkedVisibleCount';
import {
  buildWageRows,
  resolveMonthlyFactor,
  resolveTotalTons,
  sumWarehouseKg,
  summarizeHarvest,
  sumWageTotals,
  type IBsmWageRow,
} from '@/services/bsmPieceworkCalc';
import { exportBsmPieceworkFile } from '@/services/bsmPieceworkExport';
import type { IBsmPieceworkDataApi } from '../useBsmPieceworkData';

interface Props {
  data: IBsmPieceworkDataApi;
  /** 模块刷新令牌：变化时强制重算派生结果（不写回任何数据） */
  tick: number;
}

const SOURCE_LABEL: Record<string, string> = {
  warehouse: '入库合计',
  harvest: '采收合计',
  manual: '手工填数',
};

/** 金额：保留 2 位；非数显示「—」 */
function fmtMoney(n: number): string {
  if (!Number.isFinite(n)) return '—';
  return n.toFixed(2);
}

function fmtDays(n: number): string {
  if (!Number.isFinite(n)) return '—';
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

export default function WorkerWage({ data, tick }: Props) {
  const { month, params, records, employees, attendance, groupByEmployee, warehouseMonths, wageManual, scopeByEmployee, newHirePolicy } = data;
  const rates = params.rates;

  const harvestMap = useMemo(
    () => summarizeHarvest(records, month, rates),
    // tick 参与依赖：点「刷新」时强制按当前记录重算
    [records, month, rates, tick],
  );

  const harvestKg = useMemo(
    () => [...harvestMap.values()].reduce((s, v) => s + v.totalKg, 0),
    [harvestMap],
  );

  const warehouseKg = useMemo(() => sumWarehouseKg(warehouseMonths[month] || null), [warehouseMonths, month]);

  const totalTons = resolveTotalTons({
    source: params.totalTonsSource,
    warehouseKg,
    harvestKg,
    manualTons: params.manualTotalTons,
  });
  const factor = resolveMonthlyFactor(totalTons, params.monthlyTiers);

  const rows = useMemo(() => {
    return buildWageRows({
      employees,
      attendance,
      harvestMap,
      params,
      factor,
      month,
      // 组别：优先「人员信息 › 子部门」，无子部门回退手工组别（见 useBsmPieceworkData）
      groupByEmployee,
      manualByKey: wageManual,
      // 一期天数与「新人政策 › 政策设置」联动（E/F 列、H/K 口径同步变化）
      policyPhase1Days: newHirePolicy.phase1Days,
    });
  }, [employees, attendance, harvestMap, params, factor, month, groupByEmployee, wageManual, newHirePolicy, tick]);

  const totals = useMemo(() => sumWageTotals(rows), [rows]);

  // 姓名检索（统一放在左侧）：只筛列表显示；底部合计行仍为全月口径
  const [keyword, setKeyword] = useState('');
  const kw = keyword.trim().toLowerCase();
  const filteredRows = useMemo(
    () => (kw ? rows.filter((r) => String(r.name || '').toLowerCase().includes(kw)) : rows),
    [rows, kw],
  );
  const visible = useChunkedVisibleCount(filteredRows.length, 60, 60);

  const handleExport = () => {
    // 「导出文件」：一个工作簿两张子表 —— 每日明细（子表1）+ 采菇工工资合计（子表2）
    exportBsmPieceworkFile({
      rows,
      totals,
      meta: {
        month,
        totalTons,
        factor,
        sourceLabel: SOURCE_LABEL[params.totalTonsSource] || params.totalTonsSource,
      },
      records,
      rates: params.rates,
      workers: employees.map((e) => ({ id: e.id, name: e.name, groupNo: groupByEmployee[e.id] || '' })),
    });
  };

  const manualField = (
    r: IBsmWageRow,
    field: 'excellent' | 'teamQuality' | 'referral' | 'actingLeader',
    v: number,
  ) => {
    data.setWageManualField(month, r.employeeId, { [field]: v });
  };

  const thBase = 'px-2 py-1 font-medium border-b border-border whitespace-nowrap';

  return (
    <div className="flex flex-col h-full">
      {/* 汇总条 */}
      <div className="shrink-0 flex items-center gap-4 flex-wrap px-4 py-2 border-b border-border bg-card text-xs">
        {/* 姓名检索（统一放在左侧） */}
        <div className="relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground pointer-events-none" />
          <Input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="姓名检索"
            aria-label="采菇工工资姓名检索"
            className="h-8 w-40 pl-7 pr-6 text-xs"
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
        <span className="text-muted-foreground">
          当月总产量
          <b className="ml-1 text-foreground tabular-nums">{totalTons.toFixed(2)} 吨</b>
          <span className="ml-1 text-2xs">（{SOURCE_LABEL[params.totalTonsSource] || params.totalTonsSource}）</span>
        </span>
        <span className="text-muted-foreground">
          阶梯系数 <b className="ml-1 text-foreground tabular-nums">{factor}</b>
        </span>
        <span className="text-muted-foreground">
          人数 <b className="ml-1 text-foreground tabular-nums">{rows.length}</b>
        </span>
        <span className="text-muted-foreground">
          计件合计 <b className="ml-1 text-foreground tabular-nums">{fmtMoney(totals.pieceAmount)}</b>
        </span>
        <span className="text-muted-foreground">
          出勤补贴合计 <b className="ml-1 text-foreground tabular-nums">{fmtMoney(totals.attendPayTotal)}</b>
        </span>
        <span className="text-muted-foreground">
          工资合计 <b className="ml-1 text-foreground tabular-nums">{fmtMoney(totals.total)}</b>
        </span>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-1 h-8 px-3 text-xs rounded-md border border-border bg-background hover:bg-accent"
          >
            <Download className="size-3.5" /> 导出文件
          </button>
        </div>
      </div>

      {/* 表格 */}
      <div className="flex-1 overflow-auto">
        <table className="w-full text-[13px] text-foreground border-separate border-spacing-0">
          <thead className="sticky top-0 z-10 text-muted-foreground">
            <tr className="bg-muted">
              <th rowSpan={2} className={`${thBase} sticky left-0 z-20 bg-muted text-left`}>姓名</th>
              <th rowSpan={2} className={`${thBase} text-center`}>组别</th>
              <th rowSpan={2} className={`${thBase} text-center`}>入职日期</th>
              <th rowSpan={2} className={`${thBase} text-center`}>离职日期</th>
              <th rowSpan={2} className={`${thBase} text-center`}>一期截止</th>
              <th rowSpan={2} className={`${thBase} text-center`}>二期起算</th>
              <th rowSpan={2} className={`${thBase} text-right`}>计件工资</th>
              <th colSpan={3} className="px-2 py-1 text-center font-medium border-b border-border">一期</th>
              <th colSpan={3} className="px-2 py-1 text-center font-medium border-b border-border">二期</th>
              <th colSpan={3} className="px-2 py-1 text-center font-medium border-b border-border">补贴</th>
              <th colSpan={4} className="px-2 py-1 text-center font-medium border-b border-border">手工</th>
              <th rowSpan={2} className={`${thBase} text-right`}>合计（元）</th>
              <th rowSpan={2} className={`${thBase} text-left`}>核对</th>
              <th rowSpan={2} className={`${thBase} text-left`}>备注</th>
            </tr>
            <tr className="bg-muted">
              <th className={`${thBase} text-right`}>出勤天数</th>
              <th className={`${thBase} text-right`}>出勤补贴</th>
              <th className={`${thBase} text-right`}>产量补贴</th>
              <th className={`${thBase} text-right`}>出勤天数</th>
              <th className={`${thBase} text-right`}>出勤补贴</th>
              <th className={`${thBase} text-right`}>产量补贴</th>
              <th className={`${thBase} text-right`}>全勤补贴</th>
              <th className={`${thBase} text-right`}>总出勤</th>
              <th className={`${thBase} text-right`}>出勤补贴合计</th>
              <th className={`${thBase} text-right`}>优秀员工奖</th>
              <th className={`${thBase} text-right`}>班组品质奖</th>
              <th className={`${thBase} text-right`}>老带新</th>
              <th className={`${thBase} text-right`}>代理组长</th>
            </tr>
          </thead>
          <tbody>
            {filteredRows.slice(0, visible).map((r) => (
              <tr key={r.employeeId} className="hover:bg-primary/[0.04]">
                <td
                  className={`sticky left-0 z-[1] bg-card px-2 py-1 border-b border-border whitespace-nowrap ${
                    scopeByEmployee[r.employeeId] === 'resigned' ? 'font-medium text-destructive' : 'text-foreground'
                  }`}
                >
                  {r.name}
                </td>
                <td className="px-2 py-1 border-b border-border text-center text-foreground/70">{r.groupNo || '—'}</td>
                <td className="px-2 py-1 border-b border-border text-center text-foreground/70 whitespace-nowrap">{r.hireDate || '—'}</td>
                <td className="px-2 py-1 border-b border-border text-center text-foreground/70 whitespace-nowrap">{r.resignDate || '—'}</td>
                <td className="px-2 py-1 border-b border-border text-center text-foreground/70 whitespace-nowrap">{r.phase1End || '—'}</td>
                <td className="px-2 py-1 border-b border-border text-center text-foreground/70 whitespace-nowrap">{r.phase2Start || '—'}</td>
                <td className="px-2 py-1 border-b border-border text-right tabular-nums text-foreground">{fmtMoney(r.pieceAmount)}</td>
                <td className="px-2 py-1 border-b border-border text-right tabular-nums">{r.hireDate ? fmtDays(r.phase1Days) : '—'}</td>
                <td className="px-2 py-1 border-b border-border text-right tabular-nums">{r.hireDate ? fmtMoney(r.phase1AttendPay) : '—'}</td>
                <td className="px-2 py-1 border-b border-border text-right tabular-nums">{r.hireDate ? fmtMoney(r.phase1YieldPay) : '—'}</td>
                <td className="px-2 py-1 border-b border-border text-right tabular-nums">{r.hireDate ? fmtDays(r.phase2Days) : '—'}</td>
                <td className="px-2 py-1 border-b border-border text-right tabular-nums">{r.hireDate ? fmtMoney(r.phase2AttendPay) : '—'}</td>
                <td className="px-2 py-1 border-b border-border text-right tabular-nums">{r.hireDate ? fmtMoney(r.phase2YieldPay) : '—'}</td>
                <td className="px-2 py-1 border-b border-border text-right tabular-nums">{r.hireDate ? fmtMoney(r.fullAttendBonus) : '—'}</td>
                <td className="px-2 py-1 border-b border-border text-right tabular-nums">{r.hireDate ? fmtDays(r.totalDays) : '—'}</td>
                <td className="px-2 py-1 border-b border-border text-right tabular-nums">{r.hireDate ? fmtMoney(r.attendPayTotal) : '—'}</td>
                <td className="px-1 py-1 border-b border-border">
                  <ManualCell value={r.excellent} onCommit={(v) => manualField(r, 'excellent', v)} />
                </td>
                <td className="px-1 py-1 border-b border-border">
                  <ManualCell value={r.teamQuality} onCommit={(v) => manualField(r, 'teamQuality', v)} />
                </td>
                <td className="px-1 py-1 border-b border-border">
                  <ManualCell value={r.referral} onCommit={(v) => manualField(r, 'referral', v)} />
                </td>
                <td className="px-1 py-1 border-b border-border">
                  <ManualCell value={r.actingLeader} onCommit={(v) => manualField(r, 'actingLeader', v)} />
                </td>
                <td className="px-2 py-1 border-b border-border text-right tabular-nums font-medium text-foreground">{fmtMoney(r.total)}</td>
                <td className="px-2 py-1 border-b border-border text-left">
                  {r.warning ? (
                    <span className="text-2xs px-1.5 py-0.5 rounded bg-warning/10 text-warning border border-warning/20 whitespace-nowrap">{r.warning}</span>
                  ) : null}
                </td>
                <td className="px-1 py-1 border-b border-border">
                  <ReadOnlyGate areaKey="piecework" fallback={<span className="text-xs text-muted-foreground">{r.remark || ''}</span>}>
                    <Input
                      value={r.remark}
                      onChange={(e) => data.setWageManualField(month, r.employeeId, { remark: e.target.value })}
                      className="h-7 w-full min-w-[90px] text-xs px-1.5"
                    />
                  </ReadOnlyGate>
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={23} className="px-2 py-10 text-center text-muted-foreground">
                  当月没有在职的双孢菇员工，或尚未在「人员信息」录入人员
                </td>
              </tr>
            ) : filteredRows.length === 0 ? (
              <tr>
                <td colSpan={23} className="px-2 py-10 text-center text-muted-foreground">
                  没有匹配「{keyword.trim()}」的采菇工
                </td>
              </tr>
            ) : null}
          </tbody>
          <tfoot className="sticky bottom-0 z-10">
            <tr className="bg-muted text-[13px] font-medium">
              <td className="sticky left-0 z-20 bg-muted px-2 py-1.5 border-t border-border">合计</td>
              <td className="px-2 py-1.5 border-t border-border" colSpan={5} />
              <td className="px-2 py-1.5 border-t border-border text-right tabular-nums">{fmtMoney(totals.pieceAmount)}</td>
              <td className="px-2 py-1.5 border-t border-border text-right tabular-nums">{fmtDays(totals.phase1Days)}</td>
              <td className="px-2 py-1.5 border-t border-border text-right tabular-nums">{fmtMoney(totals.phase1AttendPay)}</td>
              <td className="px-2 py-1.5 border-t border-border text-right tabular-nums">{fmtMoney(totals.phase1YieldPay)}</td>
              <td className="px-2 py-1.5 border-t border-border text-right tabular-nums">{fmtDays(totals.phase2Days)}</td>
              <td className="px-2 py-1.5 border-t border-border text-right tabular-nums">{fmtMoney(totals.phase2AttendPay)}</td>
              <td className="px-2 py-1.5 border-t border-border text-right tabular-nums">{fmtMoney(totals.phase2YieldPay)}</td>
              <td className="px-2 py-1.5 border-t border-border text-right tabular-nums">{fmtMoney(totals.fullAttendBonus)}</td>
              <td className="px-2 py-1.5 border-t border-border text-right tabular-nums">{fmtDays(totals.totalDays)}</td>
              <td className="px-2 py-1.5 border-t border-border text-right tabular-nums">{fmtMoney(totals.attendPayTotal)}</td>
              <td className="px-2 py-1.5 border-t border-border text-right tabular-nums">{fmtMoney(totals.excellent)}</td>
              <td className="px-2 py-1.5 border-t border-border text-right tabular-nums">{fmtMoney(totals.teamQuality)}</td>
              <td className="px-2 py-1.5 border-t border-border text-right tabular-nums">{fmtMoney(totals.referral)}</td>
              <td className="px-2 py-1.5 border-t border-border text-right tabular-nums">{fmtMoney(totals.actingLeader)}</td>
              <td className="px-2 py-1.5 border-t border-border text-right tabular-nums">{fmtMoney(totals.total)}</td>
              <td className="px-2 py-1.5 border-t border-border" colSpan={2} />
            </tr>
          </tfoot>
        </table>
        {filteredRows.length > visible ? (
          <div className="px-4 py-2 text-2xs text-muted-foreground text-center">
            已渲染 {visible} / {filteredRows.length} 行（继续滚动自动加载）
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** 手工奖励列输入（只读角色降级为文本） */
function ManualCell({ value, onCommit }: { value: number; onCommit: (n: number) => void }) {
  return (
    <ReadOnlyGate
      areaKey="piecework"
      fallback={<span className="text-xs tabular-nums text-foreground">{value ? value.toFixed(2) : '—'}</span>}
    >
      <Input
        // 失焦提交：受控数字框输入「12.」时小数点会被吞掉；key 随值变化刷新外部改动
        key={`m_${value}`}
        type="number"
        inputMode="decimal"
        defaultValue={value ? String(value) : ''}
        onBlur={(e) => onCommit(Number(e.target.value) || 0)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
        }}
        className="h-7 w-full min-w-[64px] text-xs text-right tabular-nums px-1.5"
        placeholder="—"
      />
    </ReadOnlyGate>
  );
}
