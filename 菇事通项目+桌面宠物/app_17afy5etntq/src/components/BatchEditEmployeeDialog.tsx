/**
 * 人员信息 · 【批量功能】弹窗
 *
 * 2026-11-12：鹿茸菇生产部 - 人员信息 - 新增功能 - 批量选择编辑类目内容。
 * 交互：勾选类目（可多选）→ 填值 → 选作用范围（已勾选 / 当前筛选 / 全部）→ 应用。
 * 类目与校验全部走 `services/batchEmployeeEdit`，本组件只管交互与展示。
 */

import { useEffect, useMemo, useState } from 'react';
import { SlidersHorizontal, Info, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Combobox } from '@/components/ui/combobox';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { toast } from 'sonner';
import type { IEmployee } from '@/data/personnel';
import {
  BATCH_EDIT_FIELDS,
  BATCH_SCOPE_OPTIONS,
  buildBatchPatch,
  collectDepartments,
  collectPositions,
  resolveBatchTargets,
  summarizeBatchEdit,
  type BatchEditValues,
  type BatchEditableField,
  type BatchScope,
  type IBatchFieldMeta,
} from '@/services/batchEmployeeEdit';

const SELECT_CLS =
  'flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50 disabled:cursor-not-allowed';

export interface BatchEditEmployeeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employees: IEmployee[];
  filteredIds: ReadonlySet<string>;
  selectedIds: ReadonlySet<string>;
  /** 由调用方落库，返回实际改动人数 */
  onApply: (patch: Partial<IEmployee>, fields: BatchEditableField[], targetIds: string[]) => number;
}

export default function BatchEditEmployeeDialog({
  open,
  onOpenChange,
  employees,
  filteredIds,
  selectedIds,
  onApply,
}: BatchEditEmployeeDialogProps) {
  const [scope, setScope] = useState<BatchScope>('selected');
  const [enabled, setEnabled] = useState<Set<BatchEditableField>>(new Set());
  const [values, setValues] = useState<BatchEditValues>({});

  // 每次打开重置，默认优先作用于已勾选人员
  useEffect(() => {
    if (!open) return;
    setEnabled(new Set());
    setValues({});
    setScope(selectedIds.size > 0 ? 'selected' : 'filtered');
  }, [open]);

  const departments = useMemo(() => collectDepartments(employees), [employees]);
  const positions = useMemo(() => collectPositions(employees), [employees]);

  const targets = useMemo(
    () => resolveBatchTargets(employees, { scope, filteredIds, selectedIds }),
    [employees, scope, filteredIds, selectedIds],
  );

  const scopeCount = (key: BatchScope) =>
    resolveBatchTargets(employees, { scope: key, filteredIds, selectedIds }).length;

  const toggleField = (field: BatchEditableField) => {
    setEnabled((prev) => {
      const next = new Set(prev);
      if (next.has(field)) next.delete(field);
      else next.add(field);
      return next;
    });
  };

  const setValue = (field: BatchEditableField, v: string) => {
    setValues((prev) => ({ ...prev, [field]: v }));
  };

  const handleApply = () => {
    if (targets.length === 0) {
      toast.error('当前作用范围没有人员');
      return;
    }
    const built = buildBatchPatch(values, enabled);
    if (!built.ok) {
      toast.error(built.error || '请检查填写内容');
      return;
    }
    const changed = onApply(built.patch, built.fields, targets);
    if (changed > 0) {
      toast.success(`已批量修改 ${changed} 人：${summarizeBatchEdit(built.fields, changed)}`);
    } else {
      toast.info('未产生变化：目标人员的对应字段已是该值');
    }
    onOpenChange(false);
  };

  const renderControl = (meta: IBatchFieldMeta) => {
    const on = enabled.has(meta.key);
    const value = values[meta.key] ?? '';

    if (meta.kind === 'combobox') {
      const source = meta.source === 'departments' ? departments : positions;
      return (
        <Combobox
          options={source.map((v) => ({ value: v, label: v }))}
          value={value}
          onValueChange={(v) => setValue(meta.key, v)}
          placeholder={meta.source === 'departments' ? '部门选择：选择或输入' : '选择或输入岗位'}
          searchPlaceholder={meta.source === 'departments' ? '搜索部门...' : '搜索岗位...'}
          emptyText="无匹配项，可直接输入"
          disabled={!on}
          allowCustom
          className="w-64"
        />
      );
    }

    if (meta.kind === 'select') {
      return (
        <select
          value={value}
          disabled={!on}
          onChange={(e) => setValue(meta.key, e.target.value)}
          className={SELECT_CLS}
        >
          <option value="">请选择</option>
          {(meta.options ?? []).map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      );
    }

    return (
      <Input
        type={meta.kind === 'date' ? 'date' : meta.kind === 'time' ? 'time' : 'text'}
        value={value}
        disabled={!on}
        onChange={(e) => setValue(meta.key, e.target.value)}
        placeholder={
          meta.kind === 'date'
            ? 'YYYY-MM-DD'
            : meta.kind === 'time'
              ? 'HH:mm'
              : meta.key === 'supervisor'
                ? '主管姓名（可写「班长：姓名」）'
                : ''
        }
      />
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[720px] max-h-[86vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <SlidersHorizontal className="size-5 text-primary" />
            批量功能
            <span className="text-xs font-normal text-muted-foreground">
              批量选择编辑类目内容
            </span>
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-1">
          {/* 作用范围 */}
          <div className="space-y-2">
            <Label className="text-xs">作用范围</Label>
            <div className="flex flex-wrap gap-2">
              {BATCH_SCOPE_OPTIONS.map((opt) => {
                const count = scopeCount(opt.key);
                const active = scope === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    disabled={count === 0}
                    title={opt.hint}
                    onClick={() => setScope(opt.key)}
                    className={[
                      'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                      active
                        ? 'bg-primary text-primary-foreground'
                        : 'border border-border bg-background hover:bg-accent',
                      count === 0 ? 'opacity-40 cursor-not-allowed' : '',
                    ].join(' ')}
                  >
                    {opt.label}
                    <span className={active ? 'text-primary-foreground/80' : 'text-muted-foreground'}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 类目清单 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label className="text-xs">选择要修改的类目（可多选）</Label>
              <span className="text-2xs text-muted-foreground">
                已选 {enabled.size} 项
              </span>
            </div>
            <div className="rounded-md border border-border divide-y divide-border">
              {BATCH_EDIT_FIELDS.map((meta) => {
                const on = enabled.has(meta.key);
                const inputId = `batch-edit-${meta.key}`;
                return (
                  <div key={meta.key} className="px-2.5 py-2">
                    <div className="flex items-center gap-2.5">
                      <Checkbox
                        id={inputId}
                        checked={on}
                        onCheckedChange={() => toggleField(meta.key)}
                      />
                      <label
                        htmlFor={inputId}
                        className="w-24 shrink-0 text-xs cursor-pointer select-none"
                      >
                        {meta.label}
                      </label>
                      <div className="flex-1 min-w-0">{renderControl(meta)}</div>
                    </div>
                    {on && meta.hint && (
                      <p className="mt-1 pl-[104px] text-2xs text-muted-foreground leading-tight">
                        {meta.hint}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* 影响提示：未勾选时给中性引导，勾选后给琥珀色风险提示 */}
          {enabled.size > 0 ? (
            <div className="flex items-start gap-2 rounded-md bg-warning/10 border border-warning/25 px-2.5 py-2 text-2xs text-warning">
              <AlertTriangle className="size-3.5 shrink-0 mt-0.5" />
              <span>
                将把 {enabled.size} 个类目的新值写入{' '}
                <span className="font-semibold">{targets.length}</span> 位人员，保存后立即生效（可在「数据同步」中随人员信息一起备份）。
                留空的日期/时间类目表示清空该字段。
              </span>
            </div>
          ) : (
            <div className="flex items-start gap-2 rounded-md bg-muted/40 border border-border px-2.5 py-2 text-2xs text-muted-foreground">
              <Info className="size-3.5 shrink-0 mt-0.5" />
              <span>
                例：勾选「主部门」选好部门、「岗位」选好岗位，即可把一批人一次性归到同一部门/岗位，不必逐个点开编辑。
              </span>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button onClick={handleApply} disabled={enabled.size === 0 || targets.length === 0}>
            应用到 {targets.length} 人
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
