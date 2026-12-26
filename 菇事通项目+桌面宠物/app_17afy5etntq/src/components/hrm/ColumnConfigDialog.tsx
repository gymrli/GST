import { useState, useEffect, useCallback } from 'react';
import { GripVertical, Eye, EyeOff, ArrowUp, ArrowDown, Pencil, Trash2, Plus, Check, X } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

export type ColumnType = 'text' | 'date' | 'number';

export interface ColumnConfig {
  key: string;
  label: string;
  required: boolean;
  visible: boolean;
  disabled?: boolean;
  isCustom?: boolean;
  /** 自定义表头的输入类型（文本/日期/数值），内置列固定为 text */
  type?: ColumnType;
  /** 可选说明（如「仅日模式显示」），渲染在名称右侧的灰色小字 */
  hint?: string;
}

/** 极简新增表单的附加下拉（如产能页自定义列的「班次」选择），由调用方受控 */
export interface ColumnConfigAddSelect {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}

interface ColumnConfigDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  columns: ColumnConfig[];
  onSave: (columns: ColumnConfig[]) => void;
  onRenderCustomCell?: (key: string, value: any, row: any) => React.ReactNode;
  /**
   * 是否允许「新增表头」（自定义列）。
   * 只有后端有对应字段、能真正存值的页面才给开（如人员信息页没有自定义列存储，传 false）。
   */
  allowAddCustom?: boolean;
  /**
   * 是否允许用户自行勾选「必填项」（2026-10-17 新增）
   *
   * 只有录入弹窗真正做了动态必填校验的页面才允许开：
   * 开了之后，用户在表头设置里勾选的列，新增/编辑时会强制校验非空。
   * HRM 员工管理、意向人才库两页传 true；人员信息页暂不开放（保持只读展示）。
   */
  allowToggleRequired?: boolean;
  /**
   * 返回某列已有数据的行数（用于删除前提示）。
   * 不传则删除时不做数据检查。
   */
  getColumnDataCount?: (key: string) => number;
  /**
   * 隐藏拖拽排序与上下移动按钮（2026-10-18 统一表头设置）。
   * 列顺序由页面表格结构固定的模块（产能数据三页）使用；HRM 各页不传，行为不变。
   */
  disableReorder?: boolean;
  /**
   * 极简新增表单（2026-10-18 统一表头设置）：隐藏「信息块/输入类型」选择，只填名称。
   * 产能页自定义列均为数值/文本输入，无需类型选择。
   */
  simpleAddMode?: boolean;
  /** 极简新增表单的附加受控下拉（配合 simpleAddMode，如 RoomProduction 的班次） */
  addSelects?: ColumnConfigAddSelect[];
  /** 新增表头名称输入框的占位文案（缺省「请输入表头名称」） */
  addPlaceholder?: string;
  /** 提供「恢复默认名」按钮：一键清空改名层（产能页改名层一键还原用） */
  onResetNames?: () => void;
}

interface NewColumnData {
  key: string;
  label: string;
  section: string;
  type: ColumnType;
}

const SECTION_OPTIONS = ['基本信息', '工作信息', '银行信息', '联系信息', '其他'];
const TYPE_OPTIONS: { value: ColumnType; label: string }[] = [
  { value: 'text', label: '文本内容' },
  { value: 'date', label: '日期内容' },
  { value: 'number', label: '数值内容' },
];

export default function ColumnConfigDialog({
  open,
  onOpenChange,
  columns: initialColumns,
  onSave,
  allowAddCustom = true,
  allowToggleRequired = false,
  getColumnDataCount,
  disableReorder = false,
  simpleAddMode = false,
  addSelects,
  addPlaceholder,
  onResetNames,
}: ColumnConfigDialogProps) {
  const [columns, setColumns] = useState<ColumnConfig[]>(initialColumns);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editingValue, setEditingValue] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{ index: number; count: number } | null>(null);
  const [newColumn, setNewColumn] = useState<NewColumnData>({ key: '', label: '', section: '基本信息', type: 'text' });

  /**
   * 每次打开弹窗都以父组件最新列配置为准（2026-10-17 修复）
   *
   * 旧写法只在首次挂载时初始化 state，父组件的 columnConfigs 变化（如别的入口改了列、
   * 或上一轮新增了自定义列）不会同步进来，弹窗里显示的会是过期数据。
   */
  useEffect(() => {
    if (open) {
      setColumns(initialColumns.map((c) => ({ ...c })));
      setDragIndex(null);
      setEditingIndex(null);
      setEditingValue('');
      setShowAddForm(false);
      setNewColumn({ key: '', label: '', section: '基本信息', type: 'text' });
    }
  }, [open]);

  const handleSave = useCallback(() => {
    onSave(columns);
    onOpenChange(false);
  }, [columns, onSave, onOpenChange]);

  const handleReset = useCallback(() => {
    setColumns(initialColumns.map((c) => ({ ...c })));
  }, [initialColumns]);

  /**
   * 切换显示/隐藏（2026-10-17：隐藏一列时同步取消其必填）
   *
   * 隐藏的列在录入表单里未必有填写入口，若保留必填会导致「永远填不进去、永远存不了」；
   * 故这里的口径是：**隐藏 → 自动取消必填**（仅在开启必填勾选的页面生效，其余页面保持旧行为）。
   */
  const toggleVisible = useCallback(
    (index: number) => {
      setColumns((prev) => {
        const next = [...prev];
        const target = next[index];
        if (target.disabled) return prev;
        const visible = !target.visible;
        next[index] = {
          ...target,
          visible,
          required: !visible && allowToggleRequired ? false : target.required,
        };
        return next;
      });
    },
    [allowToggleRequired]
  );

  /**
   * 切换「是否必填」（2026-10-17 新增）
   *
   * 勾选必填时**自动把该列设为可见**——不可见的列无法填写，留着必填只会把录入卡死。
   * disabled 列（序号，按下标算出来的派生列）没有填写入口，不允许设必填。
   */
  const toggleRequired = useCallback((index: number) => {
    setColumns((prev) => {
      const next = [...prev];
      const target = next[index];
      if (target.disabled) return prev;
      const required = !target.required;
      next[index] = {
        ...target,
        required,
        visible: required ? true : target.visible,
      };
      return next;
    });
  }, []);

  const moveUp = useCallback((index: number) => {
    setColumns((prev) => {
      if (index <= 0) return prev;
      const next = [...prev];
      [next[index - 1], next[index]] = [next[index], next[index - 1]];
      return next;
    });
  }, []);

  const moveDown = useCallback((index: number) => {
    setColumns((prev) => {
      if (index >= prev.length - 1) return prev;
      const next = [...prev];
      [next[index + 1], next[index]] = [next[index], next[index + 1]];
      return next;
    });
  }, []);

  const handleDragStart = (index: number) => {
    setDragIndex(index);
  };

  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    if (dragIndex === null || dragIndex === index) return;
    setColumns((prev) => {
      const next = [...prev];
      const [dragged] = next.splice(dragIndex, 1);
      next.splice(index, 0, dragged);
      return next;
    });
    setDragIndex(index);
  };

  const handleDragEnd = () => {
    setDragIndex(null);
  };

  const startEdit = (index: number) => {
    setEditingIndex(index);
    setEditingValue(columns[index].label);
  };

  const confirmEdit = () => {
    if (editingIndex !== null && editingValue.trim()) {
      setColumns((prev) => {
        const next = [...prev];
        next[editingIndex] = { ...next[editingIndex], label: editingValue.trim() };
        return next;
      });
    }
    setEditingIndex(null);
    setEditingValue('');
  };

  const cancelEdit = () => {
    setEditingIndex(null);
    setEditingValue('');
  };

  const handleDelete = (index: number) => {
    const col = columns[index];
    const count = getColumnDataCount ? getColumnDataCount(col.key) : 0;
    if (count > 0) {
      setPendingDelete({ index, count });
      return;
    }
    setColumns((prev) => prev.filter((_, i) => i !== index));
  };

  const confirmDelete = () => {
    if (pendingDelete === null) return;
    setColumns((prev) => prev.filter((_, i) => i !== pendingDelete.index));
    setPendingDelete(null);
  };

  const handleAdd = () => {
    if (!newColumn.label.trim()) return;
    const key = newColumn.key.trim() || `custom_${Date.now()}`;
    const newCol: ColumnConfig = {
      key,
      label: newColumn.label.trim(),
      required: false,
      visible: true,
      isCustom: true,
      type: simpleAddMode ? 'text' : newColumn.type,
    };
    setColumns((prev) => [...prev, newCol]);
    setNewColumn({ key: '', label: '', section: '基本信息', type: 'text' });
    setShowAddForm(false);
  };

  const cancelAdd = () => {
    setShowAddForm(false);
    setNewColumn({ key: '', label: '', section: '基本信息', type: 'text' });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[480px]">
        <DialogHeader>
          <DialogTitle>表头设置</DialogTitle>
        </DialogHeader>

        <div className="py-2 space-y-3">
          <div className="flex items-center justify-between text-xs text-muted-foreground px-1">
            <span>{disableReorder ? '勾选或点击行尾图标调整各列显示' : (<>拖动 <GripVertical className="inline size-3" /> 调整顺序</>)}</span>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-destructive/60"></span>必填项
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-success/60"></span>补充项
              </span>
            </div>
          </div>

          {allowToggleRequired && (
            <div className="mx-1 rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-2xs leading-relaxed text-muted-foreground">
              点击行尾的 <span className="mx-0.5 inline-flex h-4 w-4 translate-y-0.5 items-center justify-center rounded border border-destructive/25 bg-destructive/10 text-2xs font-medium text-destructive">必</span>
              {' '}可自行勾选必填项：勾选后该列自动显示，新增/编辑资料时必须填写才可保存；
              隐藏某一列会自动取消它的必填。
            </div>
          )}

          {allowAddCustom && (
            <>
              <div className="flex justify-end">
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1"
                  onClick={() => setShowAddForm(true)}
                >
                  <Plus className="size-4" />
                  新增表头
                </Button>
              </div>

              {showAddForm && (
                <div className="bg-muted/30 rounded-lg border border-border p-3 space-y-3">
                  <div className="text-sm font-medium">新增表头</div>
                  {simpleAddMode ? (
                    <>
                      <div className="flex items-end gap-2">
                        {(addSelects || []).map((sel) => (
                          <div key={sel.label} className="space-y-2">
                            <Label className="text-xs">{sel.label}</Label>
                            <select
                              className="h-9 rounded-md border border-input bg-background px-2 py-1 text-sm shadow-sm"
                              value={sel.value}
                              onChange={(e) => sel.onChange(e.target.value)}
                            >
                              {sel.options.map((o) => (
                                <option key={o.value} value={o.value}>{o.label}</option>
                              ))}
                            </select>
                          </div>
                        ))}
                        <div className="space-y-2 flex-1 min-w-0">
                          <Label className="text-xs">表头名称</Label>
                          <Input
                            value={newColumn.label}
                            onChange={(e) => setNewColumn({ ...newColumn, label: e.target.value })}
                            placeholder={addPlaceholder || '请输入表头名称'}
                            onKeyDown={(e) => { if (e.key === 'Enter') handleAdd(); }}
                          />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2">
                        <Button variant="outline" size="sm" onClick={cancelAdd}>
                          取消
                        </Button>
                        <Button size="sm" onClick={handleAdd}>
                          确认新增
                        </Button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-2">
                      <Label className="text-xs">信息块</Label>
                      <select
                        className="w-full h-9 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm"
                        value={newColumn.section}
                        onChange={(e) => setNewColumn({ ...newColumn, section: e.target.value })}
                      >
                        {SECTION_OPTIONS.map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-2">
                      <Label className="text-xs">输入类型</Label>
                      <select
                        className="w-full h-9 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm"
                        value={newColumn.type}
                        onChange={(e) => setNewColumn({ ...newColumn, type: e.target.value as ColumnType })}
                      >
                        {TYPE_OPTIONS.map((t) => (
                          <option key={t.value} value={t.value}>{t.label}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                      <div className="space-y-2">
                        <Label className="text-xs">表头名称</Label>
                        <Input
                          value={newColumn.label}
                          onChange={(e) => setNewColumn({ ...newColumn, label: e.target.value })}
                          placeholder="请输入表头名称"
                        />
                      </div>
                      <div className="flex justify-end gap-2">
                        <Button variant="outline" size="sm" onClick={cancelAdd}>
                          取消
                        </Button>
                        <Button size="sm" onClick={handleAdd}>
                          确认新增
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </>
          )}

          <div className="max-h-[350px] overflow-y-auto space-y-1 pr-1">
            {columns.map((col, index) => (
              <div
                key={col.key}
                draggable={!col.disabled && !disableReorder}
                onDragStart={() => handleDragStart(index)}
                onDragOver={(e) => handleDragOver(e, index)}
                onDragEnd={handleDragEnd}
                className={cn(
                  'flex items-center gap-2 px-3 py-2 rounded-md border transition-colors',
                  col.required && col.visible && 'bg-destructive/10 border-destructive/25',
                  !col.required && col.visible && 'bg-success/10 border-success/25',
                  !col.visible && 'bg-muted/50',
                  dragIndex === index && 'opacity-50'
                )}
              >
                {!disableReorder && (
                  <GripVertical className="size-4 text-muted-foreground cursor-grab active:cursor-grabbing shrink-0" />
                )}
                
                {editingIndex === index ? (
                  <div className="flex items-center gap-1 flex-1">
                    <Input
                      size={1}
                      className="h-7 text-sm"
                      value={editingValue}
                      onChange={(e) => setEditingValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') confirmEdit();
                        if (e.key === 'Escape') cancelEdit();
                      }}
                      autoFocus
                    />
                    <Button variant="ghost" size="icon" className="h-7 w-7" onClick={confirmEdit}>
                      <Check className="size-3 text-success" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-7 w-7" onClick={cancelEdit}>
                      <X className="size-3 text-destructive" />
                    </Button>
                  </div>
                ) : (
                  <span
                    className={cn(
                      'text-sm font-medium flex-1 flex items-center gap-1',
                      !col.visible && 'text-muted-foreground line-through'
                    )}
                  >
                    {col.label}
                    {col.required && (
                      <span className="text-destructive">*</span>
                    )}
                    {col.isCustom && (
                      <span className="text-xs bg-info/15 text-info px-1.5 py-0.5 rounded">自定义</span>
                    )}
                    {col.disabled && (
                      <span className="text-xs text-muted-foreground">（不可隐藏）</span>
                    )}
                    {col.hint && (
                      <span className="text-2xs font-normal text-muted-foreground whitespace-nowrap">{col.hint}</span>
                    )}
                  </span>
                )}

                <div className="flex items-center gap-1">
                  {allowToggleRequired && (
                    col.disabled ? (
                      <span className="w-7" />
                    ) : (
                      <button
                        type="button"
                        className={cn(
                          'h-7 w-7 inline-flex items-center justify-center rounded-md border text-2xs font-medium transition-colors',
                          col.required
                            ? 'border-destructive/25 bg-destructive/10 text-destructive hover:bg-destructive/15'
                            : 'border-input text-muted-foreground hover:bg-muted'
                        )}
                        onClick={() => toggleRequired(index)}
                        title={col.required ? '取消必填' : '设为必填'}
                        aria-pressed={col.required}
                      >
                        必
                      </button>
                    )
                  )}
                  {!disableReorder && (
                    <>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        onClick={() => moveUp(index)}
                        disabled={index === 0}
                      >
                        <ArrowUp className="size-3" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        onClick={() => moveDown(index)}
                        disabled={index === columns.length - 1}
                      >
                        <ArrowDown className="size-3" />
                      </Button>
                    </>
                  )}
                  {col.disabled ? (
                    <span className="w-7" />
                  ) : (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      onClick={() => toggleVisible(index)}
                      title={col.visible ? '隐藏' : '显示'}
                    >
                      {col.visible ? (
                        <Eye className="size-4 text-foreground" />
                      ) : (
                        <EyeOff className="size-4 text-muted-foreground" />
                      )}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    onClick={() => startEdit(index)}
                    title="编辑名称"
                  >
                    <Pencil className="size-3 text-muted-foreground" />
                  </Button>
                  {col.isCustom && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 hover:bg-destructive/15"
                      onClick={() => handleDelete(index)}
                      title="删除"
                    >
                      <Trash2 className="size-3 text-destructive" />
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        <DialogFooter>
          {onResetNames && (
            <Button variant="ghost" className="mr-auto" onClick={onResetNames}>
              恢复默认名
            </Button>
          )}
          <Button variant="outline" onClick={handleReset}>
            重置
          </Button>
          <Button onClick={handleSave}>
            保存
          </Button>
        </DialogFooter>
      </DialogContent>

      {/* 删除表头确认（有数据时提示） */}
      <Dialog open={!!pendingDelete} onOpenChange={(o) => !o && setPendingDelete(null)}>
        <DialogContent className="w-[400px]">
          <DialogHeader>
            <DialogTitle>确认删除表头</DialogTitle>
            <DialogDescription>
              该表头下已有 <b className="text-foreground">{pendingDelete?.count}</b> 条数据。
              删除后这些数据将不再展示（数据本身仍保留）。是否确认删除？
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingDelete(null)}>取消</Button>
            <Button variant="destructive" onClick={confirmDelete}>确认删除</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}
