/**
 * 智能批量新增人员（2026-10-19）
 *
 * 模板（每行一个部门，冒号后跟若干组「姓名 电话 身份证」）：
 *   双孢菇：姓名A 电话 身份证号码 姓名B 电话 身份证号码 ；鹿茸菇：姓名C 电话 身份证号码
 *
 * 识别成功后按部门自动归档（部门名会先用已知部门列表归一，
 * 未登记的部门由调用方决定是否自动新增）。
 *
 * 员工管理 / 意向人才库共用；只负责「解析 → 预览 → 下发结果」，
 * 不直接写库，具体落库口径由页面决定。
 */
import { useState, useCallback, useMemo } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { FileText, ScanLine, UserPlus, RefreshCw, CheckCircle2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  parseDepartmentBatchText,
  type ParsedDeptPerson,
} from '@/services/personBatchParser';
import { calculateGenderFromIdCard, calculateAgeFromIdCard } from '@/data/hrmService';

/** 页面传入的现有人员（只用到匹配需要的字段） */
export interface ExistingPerson {
  id: string;
  name: string;
  phone: string;
  idCard: string;
  department: string;
}

/** 新增人员（身份证可推出性别/年龄的一并带上） */
export interface BatchCreatedPerson {
  name: string;
  phone: string;
  idCard: string;
  department: string;
  gender: '男' | '女';
  age: number;
}

/** 已存在人员 → 只补空字段 */
export interface BatchUpdatedPerson {
  id: string;
  name: string;
  phone: string;
  idCard: string;
  department: string;
  gender?: '男' | '女';
  age?: number;
}

export interface SmartBatchApplyPayload {
  created: BatchCreatedPerson[];
  updated: BatchUpdatedPerson[];
  /** 模板里出现、但已知部门列表里没有的部门（调用方决定是否自动登记） */
  newDepartments: string[];
}

interface SmartBatchAddDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 现有人员（用于判断「新增 / 补充」） */
  existing: ExistingPerson[];
  /** 已知部门列表（用于把简称归一成正式部门名） */
  departmentCandidates: string[];
  /** 标题后缀，例如「员工」「人才」 */
  entityLabel?: string;
  onApply: (payload: SmartBatchApplyPayload) => void;
}

interface Row extends ParsedDeptPerson {
  /** 命中的现有人员 id（空 = 新增） */
  personId: string;
  /** 操作说明 */
  action: string;
  /** 该部门是否为新部门（已知列表里没有） */
  isNewDept: boolean;
  gender?: '男' | '女';
  age?: number;
}

const PLACEHOLDER = `双孢菇：张三 13800138000 110101199001011234 李四 13900139000 110101199002022345
鹿茸菇：王五 13700137000 110101199003033456 赵六 13600136000`;

export default function SmartBatchAddDialog({
  open,
  onOpenChange,
  existing,
  departmentCandidates,
  entityLabel = '人员',
  onApply,
}: SmartBatchAddDialogProps) {
  const [text, setText] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [checked, setChecked] = useState<Set<number>>(new Set());

  const candidates = useMemo(() => departmentCandidates ?? [], [departmentCandidates]);

  const handleRecognize = useCallback(() => {
    if (!text.trim()) {
      toast.error(`请先粘贴${entityLabel}信息文本`);
      return;
    }
    const parsed = parseDepartmentBatchText(text, candidates);
    if (parsed.length === 0) {
      toast.warning('未识别到人员信息，请检查文本格式');
      setRows([]);
      setChecked(new Set());
      return;
    }

    const next: Row[] = parsed.map((p) => {
      const isNewDept = !!p.department && !candidates.some((c) => c === p.department);
      const gender =
        p.idCard.length === 18 ? calculateGenderFromIdCard(p.idCard) ?? undefined : undefined;
      const age =
        p.idCard.length === 18 ? calculateAgeFromIdCard(p.idCard) ?? undefined : undefined;

      // 已存在判定：姓名完全相同优先；其次「姓名相同且身份证相同」
      const hit =
        existing.find((e) => e.name && e.name === p.name) ||
        (p.idCard ? existing.find((e) => e.idCard && e.idCard === p.idCard) : undefined);

      if (hit) {
        const adds: string[] = [];
        if (p.phone && !hit.phone) adds.push('电话');
        if (p.idCard && !hit.idCard) adds.push('身份证');
        if (p.department && !hit.department && p.department !== hit.department) adds.push('部门');
        return {
          ...p,
          personId: hit.id,
          action: adds.length > 0 ? `补充${adds.join('、')}` : '档案已完整，无需补充',
          isNewDept,
          gender,
          age,
        };
      }
      return { ...p, personId: '', action: '新增人员', isNewDept, gender, age };
    });

    setRows(next);
    setChecked(new Set(next.map((_, i) => i)));
    toast.success(`识别到 ${next.length} 位${entityLabel}信息`);
  }, [text, candidates, existing, entityLabel]);

  const toggle = (index: number) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const toggleAll = () => {
    if (!rows) return;
    setChecked((prev) => (prev.size === rows.length ? new Set() : new Set(rows.map((_, i) => i))));
  };

  const selectedCount = useMemo(
    () => (rows ? rows.filter((_, i) => checked.has(i)).length : 0),
    [rows, checked]
  );

  const handleApply = () => {
    if (!rows) return;
    const picked = rows.filter((_, i) => checked.has(i));
    if (picked.length === 0) {
      toast.error(`请至少勾选一位${entityLabel}`);
      return;
    }

    const created: BatchCreatedPerson[] = picked
      .filter((r) => !r.personId)
      .map((r) => ({
        name: r.name,
        phone: r.phone,
        idCard: r.idCard,
        department: r.department,
        gender: r.gender || '男',
        age: r.age ?? 18,
      }));
    const updated: BatchUpdatedPerson[] = picked
      .filter((r) => r.personId)
      .map((r) => ({
        id: r.personId,
        name: r.name,
        phone: r.phone,
        idCard: r.idCard,
        department: r.department,
        gender: r.gender,
        age: r.age,
      }));
    // 模板里出现、已知列表里没有的部门（只取被勾选行涉及的）
    const newDepartments = Array.from(
      new Set(picked.filter((r) => r.isNewDept && r.department).map((r) => r.department))
    );

    onApply({ created, updated, newDepartments });

    const parts: string[] = [];
    if (created.length > 0) parts.push(`新增 ${created.length} 位`);
    if (updated.length > 0) parts.push(`补充 ${updated.length} 位`);
    if (newDepartments.length > 0) parts.push(`新部门 ${newDepartments.length} 个`);
    toast.success(parts.length > 0 ? parts.join('，') : '已应用');

    setRows(null);
    setText('');
    setChecked(new Set());
    onOpenChange(false);
  };

  const handleClose = () => {
    setRows(null);
    setText('');
    setChecked(new Set());
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-[960px] max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ScanLine className="size-4" /> 智能批量新增{entityLabel}
          </DialogTitle>
          <DialogDescription>
            每行一个部门，写法：「部门：姓名 电话 身份证 姓名 电话 身份证 …」。
            部门可用简称（如「双孢菇」）自动归一到正式部门名；未登记的部门会自动新增并归档。
            已建档的只补空字段，不覆盖已有内容。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <label className="text-xs font-medium text-muted-foreground flex items-center gap-1">
              <FileText className="size-3.5" /> {entityLabel}信息文本
            </label>
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={PLACEHOLDER}
              rows={8}
              className="font-mono text-xs"
            />
          </div>

          <Button onClick={handleRecognize} className="gap-1.5">
            <ScanLine className="size-4" /> 开始识别
          </Button>

          {rows && (
            <div className="rounded-md border border-border overflow-hidden">
              <div className="px-3 py-2 bg-muted/50 text-xs font-medium border-b border-border flex items-center justify-between">
                <span className="flex items-center gap-2">
                  <Checkbox
                    checked={rows.length > 0 && checked.size === rows.length}
                    onCheckedChange={toggleAll}
                    aria-label="全选"
                  />
                  识别结果（{rows.length} 位，已选 {selectedCount}）
                </span>
                <span className="text-muted-foreground">可取消勾选不需要的行</span>
              </div>
              <div className="max-h-[280px] overflow-y-auto">
                {rows.length === 0 ? (
                  <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                    未识别到{entityLabel}信息
                  </div>
                ) : (
                  <table className="w-full text-xs">
                    <thead className="bg-muted/30 sticky top-0">
                      <tr>
                        <th className="w-10 px-3 py-2 text-left font-medium">选</th>
                        <th className="px-3 py-2 text-left font-medium">部门</th>
                        <th className="px-3 py-2 text-left font-medium">姓名</th>
                        <th className="px-3 py-2 text-left font-medium">电话</th>
                        <th className="px-3 py-2 text-left font-medium">身份证号码</th>
                        <th className="px-3 py-2 text-left font-medium">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r, i) => (
                        <tr key={i} className="border-t border-border/60">
                          <td className="px-3 py-2">
                            <Checkbox
                              checked={checked.has(i)}
                              onCheckedChange={() => toggle(i)}
                              aria-label={`选择 ${r.name || `第 ${i + 1} 行`}`}
                            />
                          </td>
                          <td className="px-3 py-2">
                            {r.department ? (
                              <span className="inline-flex items-center gap-1">
                                {r.department}
                                {r.isNewDept && (
                                  <span className="text-2xs px-1 rounded bg-warning/15 text-warning">
                                    新
                                  </span>
                                )}
                              </span>
                            ) : (
                              <span className="text-muted-foreground">未指定</span>
                            )}
                          </td>
                          <td className="px-3 py-2">{r.name || '-'}</td>
                          <td className="px-3 py-2 font-mono">{r.phone || '-'}</td>
                          <td className="px-3 py-2 font-mono">{r.idCard || '-'}</td>
                          <td className="px-3 py-2">
                            {r.personId ? (
                              <span className="text-success flex items-center gap-1">
                                {r.action.startsWith('补充') ? (
                                  <RefreshCw className="size-3" />
                                ) : (
                                  <CheckCircle2 className="size-3" />
                                )}
                                {r.action}
                              </span>
                            ) : (
                              <span className="text-primary flex items-center gap-1">
                                <UserPlus className="size-3" /> {r.action}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={handleClose}>关闭</Button>
          <Button onClick={handleApply} disabled={!rows || selectedCount === 0}>
            应用{selectedCount > 0 ? `（${selectedCount} 位）` : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
