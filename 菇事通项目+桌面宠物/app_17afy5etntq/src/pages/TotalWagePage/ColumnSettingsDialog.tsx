/**
 * 总工资核算页：列设置面板（2026-10-04 增量；2026-10-14 扩展自定义列）
 *
 * 能力：
 *   - 按分组（基础信息栏 / 出勤信息栏 / 工资核算栏）勾选列显隐；姓名/序号勾选框禁用（不可隐藏）。
 *   - 原生 HTML5 draggable 拖拽排序（零外部依赖，仅 transform/opacity 反馈）。
 *   - 一键恢复默认（仅重置列配置，不清空人工列数据）。
 *   - **自定义列管理（2026-10-14 需求 4②）**：新增 / 删除 / 改名；勾选「计入合计」后可选择加项或减项。
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { GripVertical, Plus, RotateCcw, Trash2 } from 'lucide-react';
import {
  COLUMN_GROUP_LABELS,
  NON_HIDEABLE_IDS,
  TOTAL_WAGE_COLUMNS,
  buildCustomColumnDefs,
  resetColumnConfig,
  type ColumnGroup,
  type IColumnConfig,
  type ITotalWageColumnDef,
  type TotalWageColumnId,
} from './wageColumns';
import {
  activeWageCustomColumns,
  createWageCustomColumnId,
  toWageCustomColumnId,
  type IWageCustomColumn,
} from '@/services/totalWageCustomColumns';

interface ColumnSettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  config: IColumnConfig;
  onChange: (config: IColumnConfig) => void;
  /** 自定义列定义（2026-10-14） */
  customColumns: IWageCustomColumn[];
  /** 自定义列定义变更 */
  onCustomColumnsChange: (cols: IWageCustomColumn[]) => void;
  /** 鲜菇采收岗位列（产量/金额，2026-10-19 动态生成） */
  positionColumns?: ITotalWageColumnDef[];
}

const GROUP_ORDER: ColumnGroup[] = ['basic', 'attendance', 'wage'];
const NON_HIDEABLE = new Set<string>(NON_HIDEABLE_IDS);

/** 静态列 id → 列定义 */
const STATIC_DEF_BY_ID = new Map<TotalWageColumnId, ITotalWageColumnDef>(
  TOTAL_WAGE_COLUMNS.map(c => [c.id as TotalWageColumnId, c]),
);

export default function ColumnSettingsDialog({
  open,
  onOpenChange,
  config,
  onChange,
  customColumns,
  onCustomColumnsChange,
  positionColumns = [],
}: ColumnSettingsDialogProps) {
  const [order, setOrder] = useState<TotalWageColumnId[]>(config.order);
  const [hidden, setHidden] = useState<Set<TotalWageColumnId>>(new Set(config.hidden));
  // 2026-12-21：同名「本月绩效合计」自定义列已由系统内置只读列替代，不再展示/管理
  const visibleCustomColumns = useMemo(() => activeWageCustomColumns(customColumns), [customColumns]);
  const replacedCustomCount = customColumns.length - visibleCustomColumns.length;
  // 拖拽反馈：正在拖动的列 id（仅用于透明度/样式）
  const [draggingId, setDraggingId] = useState<TotalWageColumnId | null>(null);
  const dragIdRef = useRef<TotalWageColumnId | null>(null);

  // 打开弹窗或外部配置变化时同步本地草稿
  useEffect(() => {
    if (open) {
      setOrder(config.order);
      setHidden(new Set(config.hidden));
      setDraggingId(null);
    }
  }, [open, config]);

  /** id → 列定义（静态 + 自定义） */
  const defById = useMemo(() => {
    const map = new Map<TotalWageColumnId, ITotalWageColumnDef>(STATIC_DEF_BY_ID);
    for (const d of buildCustomColumnDefs(customColumns)) map.set(d.id, d);
    for (const d of positionColumns) map.set(d.id, d);
    return map;
  }, [customColumns, positionColumns]);

  /** 补齐未登记进 order 的自定义列（新增列自动出现在末尾） */
  const normalizedOrder = useMemo<TotalWageColumnId[]>(() => {
    const o = [...order];
    for (const c of visibleCustomColumns) {
      const id = toWageCustomColumnId(c.id) as TotalWageColumnId;
      if (!o.includes(id)) o.push(id);
    }
    // 岗位列缺失时插入到「计件工资」之后，保证在列设置里也能显隐/排序
    const missingPos = positionColumns.map(d => d.id).filter(id => !o.includes(id));
    if (missingPos.length > 0) {
      const idx = o.indexOf('pieceWage' as TotalWageColumnId);
      if (idx >= 0) o.splice(idx + 1, 0, ...missingPos);
      else o.push(...missingPos);
    }
    return o.filter(id => defById.has(id));
  }, [order, visibleCustomColumns, defById, positionColumns]);

  const commit = (nextOrder: TotalWageColumnId[], nextHidden: Set<TotalWageColumnId>) => {
    onChange({ order: nextOrder, hidden: Array.from(nextHidden) });
  };

  const toggleVisible = (id: TotalWageColumnId, visible: boolean) => {
    const next = new Set(hidden);
    if (visible) next.delete(id);
    else if (!NON_HIDEABLE.has(id)) next.add(id);
    // 不可隐藏列强制可见
    for (const nid of NON_HIDEABLE_IDS) next.delete(nid);
    setHidden(next);
    commit(normalizedOrder, next);
  };

  const handleDragStart = (id: TotalWageColumnId) => {
    dragIdRef.current = id;
    setDraggingId(id);
  };

  const handleDragEnd = () => {
    dragIdRef.current = null;
    setDraggingId(null);
  };

  const handleDropOn = (targetId: TotalWageColumnId) => {
    const from = dragIdRef.current;
    dragIdRef.current = null;
    setDraggingId(null);
    if (!from || from === targetId) return;
    const next = normalizedOrder.filter(x => x !== from);
    const idx = next.indexOf(targetId);
    if (idx < 0) next.push(from);
    else next.splice(idx, 0, from);
    setOrder(next);
    commit(next, hidden);
  };

  const handleReset = () => {
    const def = resetColumnConfig();
    setOrder(def.order);
    setHidden(new Set(def.hidden));
    onChange(def);
  };

  // ===== 自定义列管理 =====
  const handleAddCustom = () => {
    const next: IWageCustomColumn[] = [
      ...customColumns,
      { id: createWageCustomColumnId(), name: `自定义列${visibleCustomColumns.length + 1}`, includeInTotal: false },
    ];
    onCustomColumnsChange(next);
    const id = toWageCustomColumnId(next[next.length - 1].id) as TotalWageColumnId;
    setOrder(prev => [...prev, id]);
  };

  const handleRemoveCustom = (id: string) => {
    onCustomColumnsChange(customColumns.filter(c => c.id !== id));
    const colId = toWageCustomColumnId(id) as TotalWageColumnId;
    const nextOrder = order.filter(x => x !== colId);
    const nextHidden = new Set(hidden);
    nextHidden.delete(colId);
    setOrder(nextOrder);
    setHidden(nextHidden);
    commit(nextOrder, nextHidden);
  };

  const handleUpdateCustom = (id: string, patch: Partial<IWageCustomColumn>) => {
    onCustomColumnsChange(customColumns.map(c => (c.id === id ? { ...c, ...patch } : c)));
  };

  /** 批量显隐（按阶段一键全选 / 清空用，只提交一次配置） */
  const toggleMany = (ids: TotalWageColumnId[], visible: boolean) => {
    const next = new Set(hidden);
    for (const id of ids) {
      if (visible) next.delete(id);
      else if (!NON_HIDEABLE.has(id)) next.add(id);
    }
    for (const nid of NON_HIDEABLE_IDS) next.delete(nid);
    setHidden(next);
    commit(normalizedOrder, next);
  };

  /** 单列行（产量列 / 普通列共用） */
  const renderColumnRow = (col: ITotalWageColumnDef) => (
    <div
      key={col.id}
      draggable
      onDragStart={() => handleDragStart(col.id)}
      onDragEnd={handleDragEnd}
      onDragOver={e => e.preventDefault()}
      onDrop={() => handleDropOn(col.id)}
      className={`flex items-start gap-2 rounded px-1.5 py-1 hover:bg-muted/50 ${
        draggingId === col.id ? 'opacity-40' : ''
      }`}
    >
      <span
        className="cursor-grab active:cursor-grabbing text-muted-foreground pt-0.5"
        title="拖动调整列顺序"
      >
        <GripVertical className="size-3.5" />
      </span>
      <Checkbox
        className="mt-0.5"
        checked={!hidden.has(col.id)}
        disabled={!col.hideable}
        onCheckedChange={v => toggleVisible(col.id, v === true)}
        title={col.hideable ? '勾选显示 / 取消隐藏' : '行标识列，不可隐藏'}
      />
      <span className="text-xs leading-5">
        {col.label}
        {col.hint && (
          <span className="ml-1 text-2xs text-muted-foreground">{col.hint}</span>
        )}
        {!col.hideable && (
          <span className="ml-1 text-2xs text-muted-foreground">（不可隐藏）</span>
        )}
      </span>
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[720px] max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>列设置</DialogTitle>
          <DialogDescription className="text-xs">
            勾选即显示/隐藏；拖动左侧手柄调整列顺序；姓名/序号不可隐藏。仅重置列配置，不清空人工录入数据。
            自定义列默认不计入总工资合计，勾选「计入合计」后才参与加减。
            「工资核算栏」里的计件产量列已<strong className="text-foreground">按阶段归并</strong>
            （一阶段装袋；二阶段接种；三阶段搔菌含上架、喷水；四阶段鲜菇采收/鲜菇包装/切根包装/下架），
            可按阶段一键全选或清空。二阶段各岗位的当日产量都算进「接种产量」，转库另见「移库产量（架）」。
            产量按<strong className="text-foreground">天去重</strong>：同一阶段同一天同一岗位只算一份
            （如二阶段 5 人各 59208/天，各行仍显示 59208，合计只算 59208/天），金额列仍按人累加。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          {/* 自定义列管理 */}
          <div className="rounded-lg border border-border p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">自定义列</span>
              <Button variant="outline" size="sm" className="h-6 text-xs" onClick={handleAddCustom}>
                <Plus className="size-3 mr-1" /> 新增自定义列
              </Button>
            </div>
            {replacedCustomCount > 0 && (
              <p className="text-2xs text-muted-foreground">
                「本月绩效合计」已升级为系统自动计算列（见下方「其他工资列」，只读、不再需要手动录入），原同名自定义列已停用。
              </p>
            )}
            {visibleCustomColumns.length === 0 ? (
              <p className="text-2xs text-muted-foreground">暂无自定义列。新增后可逐人录入数值，并选择是否计入总工资合计。</p>
            ) : (
              <div className="space-y-1.5">
                {visibleCustomColumns.map(c => (
                  <div key={c.id} className="flex items-center gap-2">
                    <Input
                      value={c.name}
                      onChange={e => handleUpdateCustom(c.id, { name: e.target.value })}
                      className="h-7 text-xs flex-1"
                      placeholder="列名称"
                    />
                    <label className="flex items-center gap-1 text-2xs text-muted-foreground whitespace-nowrap">
                      <Checkbox
                        checked={c.includeInTotal}
                        onCheckedChange={v => handleUpdateCustom(c.id, { includeInTotal: v === true })}
                      />
                      计入合计
                    </label>
                    <select
                      className="h-7 rounded-md border border-input bg-transparent px-1 text-2xs disabled:opacity-40"
                      value={c.subtract ? 'sub' : 'add'}
                      disabled={!c.includeInTotal}
                      onChange={e => handleUpdateCustom(c.id, { subtract: e.target.value === 'sub' })}
                      title={c.includeInTotal ? '计入方式：加项 / 减项' : '勾选「计入合计」后可选择加项或减项'}
                    >
                      <option value="add">加项</option>
                      <option value="sub">减项</option>
                    </select>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6"
                      onClick={() => handleRemoveCustom(c.id)}
                      title="删除该自定义列（已录入的数值仍保留在本地存储）"
                    >
                      <Trash2 className="size-3 text-destructive" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {GROUP_ORDER.map(group => {
            const cols = normalizedOrder
              .map(id => defById.get(id))
              .filter((c): c is ITotalWageColumnDef => !!c && c.group === group);
            if (cols.length === 0) return null;
            if (group !== 'wage') {
              return (
                <div key={group} className="rounded-lg border border-border p-3 space-y-1.5">
                  <div className="text-xs font-semibold text-foreground">{COLUMN_GROUP_LABELS[group]}</div>
                  {cols.map(renderColumnRow)}
                </div>
              );
            }
            // 工资核算栏：计件产量 / 金额列按阶段分节（2026-12-03），其余列照常
            const qtyCols = cols.filter(c => !!c.stageLabel);
            const plainCols = cols.filter(c => !c.stageLabel);
            const stageSections: Array<{ label: string; cols: ITotalWageColumnDef[] }> = [];
            for (const c of qtyCols) {
              const last = stageSections[stageSections.length - 1];
              if (last && last.label === c.stageLabel) last.cols.push(c);
              else stageSections.push({ label: c.stageLabel as string, cols: [c] });
            }
            return (
              <div key={group} className="rounded-lg border border-border p-3 space-y-1.5">
                <div className="text-xs font-semibold text-foreground">{COLUMN_GROUP_LABELS[group]}</div>

                {stageSections.map(sec => {
                  const ids = sec.cols.map(c => c.id);
                  const allVisible = sec.cols.every(c => !hidden.has(c.id));
                  return (
                    <div key={sec.label} className="rounded-md border border-border/70 bg-muted/30 p-2 space-y-0.5">
                      <div className="flex items-center justify-between gap-2 px-1">
                        <span className="text-2xs font-semibold text-foreground/80">
                          {sec.label} · 计件产量列
                          <span className="ml-1 font-normal text-muted-foreground">（{sec.cols.length} 列）</span>
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            className="text-2xs px-1.5 h-5 rounded border border-border bg-card hover:bg-muted disabled:opacity-40"
                            disabled={allVisible}
                            onClick={() => toggleMany(ids, true)}
                            title={`显示${sec.label}的全部产量 / 金额列`}
                          >
                            全选
                          </button>
                          <button
                            type="button"
                            className="text-2xs px-1.5 h-5 rounded border border-border bg-card hover:bg-muted disabled:opacity-40"
                            disabled={sec.cols.every(c => hidden.has(c.id))}
                            onClick={() => toggleMany(ids, false)}
                            title={`隐藏${sec.label}的全部产量 / 金额列（数据仍保留）`}
                          >
                            清空
                          </button>
                        </div>
                      </div>
                      {sec.cols.map(renderColumnRow)}
                    </div>
                  );
                })}

                {plainCols.length > 0 && (
                  <div className="space-y-1.5">
                    {stageSections.length > 0 && (
                      <div className="text-2xs font-semibold text-foreground/70 px-1 pt-1">其他工资列</div>
                    )}
                    {plainCols.map(renderColumnRow)}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <DialogFooter className="flex items-center justify-between">
          <Button variant="outline" size="sm" className="h-7 text-xs" onClick={handleReset}>
            <RotateCcw className="size-3.5 mr-1" /> 恢复默认
          </Button>
          <Button size="sm" className="h-7 text-xs" onClick={() => onOpenChange(false)}>
            完成
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
