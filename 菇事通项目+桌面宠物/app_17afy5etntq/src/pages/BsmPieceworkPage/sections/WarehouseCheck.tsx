/**
 * 页签④ 数据核对（对应 Excel「每天采收数据」表尾三行：合计 / 入库 / 相差）
 *
 * 口径（方案 Q5）：按「入库品项」成行；一个入库品项可对应多个计件品种
 * （11 月表：C切入库 = C切 + 切根C菇，F菇入库 = F菇 + 切根F菇），
 * 相差 = 入库合计 − 对应计件品种采收合计。未被任何入库品项覆盖的品种单独成行。
 */
import { useMemo, useState } from 'react';
import { Plus, Settings2 } from 'lucide-react';
import { toast } from 'sonner';
import { confirmAction, promptAction } from '@/components/ConfirmDialog';
import { ReadOnlyGate } from '@/components/ReadOnlyGate';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  calcWarehouseDiff,
  sumHarvestByRate,
  sumWarehouseKg,
} from '@/services/bsmPieceworkCalc';
import type { IBsmPieceworkDataApi } from '../useBsmPieceworkData';

interface Props {
  data: IBsmPieceworkDataApi;
  tick: number;
}

const EMPTY_WAREHOUSE = { itemMapping: {} as Record<string, string[]>, quantities: {} as Record<string, number> };

function fmt2(n: number): string {
  return Number.isFinite(n) ? n.toFixed(2) : '0.00';
}

export default function WarehouseCheck({ data, tick }: Props) {
  const { month, params, records, warehouseMonths } = data;
  const rates = params.rates;
  const warehouse = warehouseMonths[month] || EMPTY_WAREHOUSE;
  const [mappingOpen, setMappingOpen] = useState(false);

  const harvestedByRate = useMemo(
    () => sumHarvestByRate(records, month, rates),
    [records, month, rates, tick],
  );

  const diffRows = useMemo(
    () => calcWarehouseDiff(harvestedByRate, warehouse, rates),
    [harvestedByRate, warehouse, rates, tick],
  );

  const harvestedKg = useMemo(
    () => Object.values(harvestedByRate).reduce((s, v) => s + v, 0),
    [harvestedByRate],
  );
  const stockedKg = useMemo(() => sumWarehouseKg(warehouse), [warehouse]);
  const diffKg = stockedKg - harvestedKg;
  const diffRate = harvestedKg > 0 ? diffKg / harvestedKg : 0;

  const setQty = (item: string, kg: number) => {
    const next = { ...warehouse.quantities };
    if (!Number.isFinite(kg) || kg <= 0) delete next[item];
    else next[item] = kg;
    data.setWarehouseMonth(month, { ...warehouse, quantities: next });
  };

  const setMapping = (item: string, rateIds: string[]) => {
    data.setWarehouseMonth(month, {
      ...warehouse,
      itemMapping: { ...warehouse.itemMapping, [item]: rateIds },
    });
  };

  const handleAddItem = async () => {
    const name = await promptAction({
      title: '新增入库品项',
      description: '填写入库品项名（如「A切」「C切」），随后在「映射」里指定它对应的计件品种',
      placeholder: '入库品项名',
      required: true,
      confirmText: '新增',
    });
    if (!name) return;
    if (name in warehouse.quantities) {
      toast.info(`入库品项「${name}」已存在`);
      return;
    }
    data.setWarehouseMonth(month, {
      ...warehouse,
      quantities: { ...warehouse.quantities, [name]: 0 },
    });
  };

  const handleClearMonth = async () => {
    const ok = await confirmAction({
      title: `清空 ${month} 的入库数据？`,
      description: '将删除本月的入库数量与品项映射（采收数据不受影响）。',
      confirmText: '清空',
      danger: true,
    });
    if (!ok) return;
    data.setWarehouseMonth(month, { itemMapping: {}, quantities: {} });
    toast.success('已清空本月入库数据');
  };

  const mappingItems = useMemo(() => {
    const set = new Set<string>([...Object.keys(warehouse.quantities), ...Object.keys(warehouse.itemMapping)]);
    return [...set];
  }, [warehouse]);

  return (
    <div className="flex flex-col h-full">
      <div className="shrink-0 flex items-center gap-4 flex-wrap px-4 py-2 border-b border-border bg-card text-xs">
        <span className="text-muted-foreground">
          采收合计 <b className="ml-1 text-foreground tabular-nums">{fmt2(harvestedKg)}</b> kg
        </span>
        <span className="text-muted-foreground">
          入库合计 <b className="ml-1 text-foreground tabular-nums">{fmt2(stockedKg)}</b> kg
        </span>
        <span className="text-muted-foreground">
          相差 <b className={`ml-1 tabular-nums ${Math.abs(diffKg) < 0.01 ? 'text-success' : 'text-warning'}`}>{fmt2(diffKg)}</b> kg
        </span>
        <span className="text-muted-foreground">
          差异率 <b className={`ml-1 tabular-nums ${Math.abs(diffRate) < 0.0001 ? 'text-success' : 'text-warning'}`}>{(diffRate * 100).toFixed(2)}%</b>
        </span>
        <div className="ml-auto flex items-center gap-2">
          <ReadOnlyGate areaKey="piecework" fallback={null}>
            <button
              type="button"
              onClick={() => setMappingOpen(true)}
              className="inline-flex items-center gap-1 h-8 px-3 text-xs rounded-md border border-border bg-background hover:bg-accent"
            >
              <Settings2 className="size-3.5" /> 映射设置
            </button>
            <button
              type="button"
              onClick={() => void handleAddItem()}
              className="inline-flex items-center gap-1 h-8 px-3 text-xs rounded-md border border-border bg-background hover:bg-accent"
            >
              <Plus className="size-3.5" /> 新增品项
            </button>
            <button
              type="button"
              onClick={() => void handleClearMonth()}
              className="h-8 px-3 text-xs rounded-md border border-border text-muted-foreground hover:text-destructive hover:border-destructive/40"
            >
              清空本月入库
            </button>
          </ReadOnlyGate>
        </div>
      </div>

      <div className="flex-1 overflow-auto">
        <table className="w-full text-xs border-separate border-spacing-0">
          <thead className="sticky top-0 z-10 text-muted-foreground">
            <tr className="bg-muted/90 backdrop-blur">
              <th className="sticky left-0 z-20 bg-muted px-2 py-1.5 text-left font-medium border-b border-border whitespace-nowrap">入库品项</th>
              <th className="px-2 py-1.5 text-left font-medium border-b border-border whitespace-nowrap">对应计件品种</th>
              <th className="px-2 py-1.5 text-right font-medium border-b border-border whitespace-nowrap">采收合计（kg）</th>
              <th className="px-2 py-1.5 text-right font-medium border-b border-border whitespace-nowrap">入库合计（kg）</th>
              <th className="px-2 py-1.5 text-right font-medium border-b border-border whitespace-nowrap">相差（kg）</th>
            </tr>
          </thead>
          <tbody>
            {diffRows.map((row) => (
              <tr key={row.item} className="hover:bg-primary/[0.03]">
                <td className="sticky left-0 z-[1] bg-card px-2 py-1 border-b border-border whitespace-nowrap text-foreground">{row.item}</td>
                <td className="px-2 py-1 border-b border-border text-muted-foreground">
                  {row.rateNames.length ? row.rateNames.join(' + ') : '（未映射，请到「映射设置」指定）'}
                </td>
                <td className="px-2 py-1 border-b border-border text-right tabular-nums">{fmt2(row.harvested)}</td>
                <td className="px-1 py-1 border-b border-border">
                  <ReadOnlyGate
                    areaKey="piecework"
                    fallback={<span className="block px-1.5 text-right tabular-nums">{fmt2(row.stocked)}</span>}
                  >
                    <Input
                      // 失焦提交：受控数字框输入「425.」会吞掉小数点
                      key={`w_${row.item}_${row.stocked}`}
                      type="number"
                      inputMode="decimal"
                      defaultValue={row.stocked ? String(row.stocked) : ''}
                      onBlur={(e) => setQty(row.item, Number(e.target.value) || 0)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
                      }}
                      className="h-7 w-full min-w-[90px] text-xs text-right tabular-nums px-1.5"
                      placeholder="0"
                    />
                  </ReadOnlyGate>
                </td>
                <td className={`px-2 py-1 border-b border-border text-right tabular-nums ${Math.abs(row.diff) < 0.01 ? 'text-success' : 'text-warning'}`}>
                  {fmt2(row.diff)}
                </td>
              </tr>
            ))}
            {diffRows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-2 py-10 text-center text-muted-foreground">
                  当月还没有采收或入库数据
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {/* 映射设置 */}
      <Dialog open={mappingOpen} onOpenChange={setMappingOpen}>
        <DialogContent className="max-w-[720px]">
          <DialogHeader>
            <DialogTitle>入库品项 → 计件品种 映射</DialogTitle>
            <DialogDescription>
              一个入库品项可对应多个计件品种（如 C切 = C切 + 切根C菇）；未勾选的品项在核对时按「同名匹配」兜底。
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[50vh] overflow-y-auto space-y-2">
            {mappingItems.length === 0 ? (
              <div className="text-xs text-muted-foreground">本月还没有入库品项，先在上方「新增品项」或在表格里填入库数量。</div>
            ) : null}
            {mappingItems.map((item) => {
              const selected = warehouse.itemMapping[item] || [];
              return (
                <div key={item} className="rounded-md border border-border p-2">
                  <div className="text-xs font-medium text-foreground mb-1">{item}</div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1">
                    {rates.map((r) => (
                      <label key={r.id} className="flex items-center gap-1 text-2xs text-muted-foreground cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selected.includes(r.id)}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...selected, r.id]
                              : selected.filter((id) => id !== r.id);
                            setMapping(item, next);
                          }}
                        />
                        {r.name}
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          <DialogFooter>
            <button
              type="button"
              onClick={() => setMappingOpen(false)}
              className="h-8 px-3 text-xs rounded-md bg-primary text-primary-foreground"
            >
              完成
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
