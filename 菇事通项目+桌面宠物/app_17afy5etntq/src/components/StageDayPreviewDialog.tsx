/**
 * 生成 / 清理共用「预览确认」弹窗（2026-10-04 增量 B 线 §B1）
 *
 * 零外部依赖：仅复用项目既有 Dialog/Button/Checkbox 原语与 Tailwind token。
 * - mode='generate'：列出将新增人员（可勾选，默认全选）+ 跳过人员（不可勾选，分组展示原因）；
 * - mode='cleanup'：列出按当日考勤不应存在的行（可勾选；hasData 行橙色高亮标注）；
 * - 按 group 分组渲染并显示各组人数；
 * - selectable=false 行灰显且不计入执行；
 * - 全选/全不选仅作用于可勾选行；勾选数为 0 时「确认」禁用；
 * - 内容区 max-h-[70vh] overflow-y-auto，不撑破视口。
 */

import { useEffect, useMemo, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';

/** 预览条目 */
export interface IStageDayPreviewItem {
  name: string;
  position?: string;
  /** 生成预览：预填产量；清理预览：该行当前产量合计 */
  quantity?: number;
  unit?: string;
  /** 清理预览：该行是否已录入产量/工资等业务数据（橙色高亮） */
  hasData?: boolean;
  /** 归类标题，如「已离职」「当日调休/请假/缺勤」「当日无考勤记录」「当日已有记录」「无法判定（保留）」 */
  group: string;
  /** 是否可勾选（「已存在」「无法判定」等仅提示，不可勾选） */
  selectable: boolean;
  /** 附加说明，如「已有产量 12 袋」「已在采收二组当日登记，请确认」 */
  note?: string;
}

export interface IStageDayPreviewDialogProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** 'generate' 生成预览 | 'cleanup' 清理预览 */
  mode: 'generate' | 'cleanup';
  /** 如「鲜菇采收计件」「第一阶段计件」 */
  stageLabel: string;
  /** 如「2026-10-04」 */
  dateLabel: string;
  items: IStageDayPreviewItem[];
  /** 默认勾选项（一般为 selectable 的全部） */
  defaultCheckedNames?: string[];
  onConfirm: (checkedNames: string[]) => void;
}

/** 「将新增人员」分组标题 */
export const GEN_GROUP_ADD = '将新增人员';
/** 「无法判定（保留）」分组标题 */
export const GEN_GROUP_UNDETERMINED = '无法判定（保留）';

/**
 * 构造生成预览条目（纯函数）：
 * adds → 可勾选（默认全选）；undetermined 归入「无法判定（保留）」分组（仍可勾选，保留可添加）。
 */
export function buildGeneratePreviewItems(
  adds: ReadonlyArray<{
    name: string;
    position?: string;
    quantity?: number;
    unit?: string;
    undetermined?: boolean;
  }>,
  skips: ReadonlyArray<{ name: string; position?: string; group: string }>,
): { items: IStageDayPreviewItem[]; defaultChecked: string[] } {
  const items: IStageDayPreviewItem[] = [];
  for (const a of adds) {
    items.push({
      name: a.name,
      position: a.position,
      quantity: a.quantity,
      unit: a.unit,
      group: a.undetermined ? GEN_GROUP_UNDETERMINED : GEN_GROUP_ADD,
      selectable: true,
      note: a.undetermined ? '人员档案中未找到该姓名，请人工确认' : undefined,
    });
  }
  for (const s of skips) {
    items.push({ name: s.name, position: s.position, group: s.group, selectable: false });
  }
  return { items, defaultChecked: adds.map((a) => a.name) };
}

export default function StageDayPreviewDialog({
  open,
  onOpenChange,
  mode,
  stageLabel,
  dateLabel,
  items,
  defaultCheckedNames,
  onConfirm,
}: IStageDayPreviewDialogProps) {
  const [checkedNames, setCheckedNames] = useState<Set<string>>(new Set());

  // 打开时按 defaultCheckedNames 重置勾选（幂等，StrictMode 双执行安全）
  useEffect(() => {
    if (open) setCheckedNames(new Set(defaultCheckedNames ?? []));
    // 仅在 open 变化时重置；defaultCheckedNames 变化必然伴随 open 翻转
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /** 按 group 分组（保持首次出现顺序），每组带人数 */
  const groups = useMemo(() => {
    const order: string[] = [];
    const map = new Map<string, IStageDayPreviewItem[]>();
    for (const it of items) {
      if (!map.has(it.group)) {
        map.set(it.group, []);
        order.push(it.group);
      }
      map.get(it.group)!.push(it);
    }
    return order.map((g) => ({ group: g, items: map.get(g)! }));
  }, [items]);

  const selectableNames = useMemo(
    () => items.filter((i) => i.selectable).map((i) => i.name),
    [items],
  );
  const checkedCount = selectableNames.filter((n) => checkedNames.has(n)).length;

  const toggle = (name: string, v: boolean) => {
    setCheckedNames((prev) => {
      const next = new Set(prev);
      if (v) next.add(name);
      else next.delete(name);
      return next;
    });
  };
  const setAll = (v: boolean) => setCheckedNames(v ? new Set(selectableNames) : new Set());

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[720px]">
        <DialogHeader>
          <DialogTitle className="flex items-baseline gap-2 text-base">
            {mode === 'generate' ? '生成预览确认' : '按考勤清理确认'}
            <span className="text-xs font-normal text-muted-foreground">
              {stageLabel} · {dateLabel}
            </span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            {mode === 'generate'
              ? '请核对名单：勾选的人员将被生成/追加（含数据行不会覆盖，仅追加缺失行）；灰显行仅提示、不执行。'
              : '以下人员按当日考勤不应存在计件记录，请勾选需要清理的行；橙色为含数据行（清理前请人工确认）。'}
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[70vh] overflow-y-auto space-y-3 pr-1">
          {groups.map((g) => {
            const hasDataInGroup = g.items.some((it) => it.hasData);
            return (
              <div key={g.group}>
                <div className="flex items-center gap-1.5 mb-1">
                  <span
                    className={cn(
                      'text-xs font-semibold',
                      hasDataInGroup ? 'text-warning' : 'text-foreground/80',
                    )}
                  >
                    {g.group}
                  </span>
                  <span className="text-2xs text-muted-foreground">（{g.items.length} 人）</span>
                </div>
                <div className="rounded-md border border-border divide-y divide-border/60">
                  {g.items.map((it, idx) => (
                    <div
                      key={`${it.name}-${idx}`}
                      className={cn(
                        'flex items-center gap-2 px-2.5 py-1.5 text-xs',
                        !it.selectable && 'opacity-50',
                        it.hasData && 'bg-warning/10',
                      )}
                    >
                      {it.selectable ? (
                        <Checkbox
                          checked={checkedNames.has(it.name)}
                          onCheckedChange={(v) => toggle(it.name, v === true)}
                          aria-label={`勾选 ${it.name}`}
                        />
                      ) : (
                        <span className="w-4 text-center text-muted-foreground shrink-0">—</span>
                      )}
                      <span className="font-medium w-20 shrink-0 truncate">
                        {it.name || '（空）'}
                      </span>
                      {it.position && (
                        <span className="text-muted-foreground truncate">{it.position}</span>
                      )}
                      <span className="ml-auto text-right text-2xs shrink-0">
                        {it.hasData ? (
                          <span className="text-warning font-medium">
                            含数据：{it.note || '该行已录入产量/工资'}
                          </span>
                        ) : it.note ? (
                          <span className="text-muted-foreground">{it.note}</span>
                        ) : it.quantity !== undefined ? (
                          <span className="text-muted-foreground">
                            预填产量 {it.quantity}
                            {it.unit || ''}
                          </span>
                        ) : null}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
          {items.length === 0 && (
            <div className="text-xs text-muted-foreground text-center py-4">无可操作项</div>
          )}
        </div>

        <DialogFooter className="flex items-center gap-2">
          {selectableNames.length > 0 && (
            <div className="mr-auto flex gap-1.5">
              <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setAll(true)}>
                全选
              </Button>
              <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setAll(false)}>
                全不选
              </Button>
            </div>
          )}
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {mode === 'cleanup' ? '本次不清理' : '取消'}
          </Button>
          <Button
            onClick={() => onConfirm(Array.from(checkedNames))}
            disabled={checkedCount === 0}
          >
            {mode === 'cleanup' ? `确认清理 ${checkedCount} 人` : `确认生成 ${checkedCount} 人`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
