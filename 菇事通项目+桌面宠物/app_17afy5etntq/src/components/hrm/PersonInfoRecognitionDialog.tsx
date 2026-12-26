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
import { FileText, ScanLine, CheckCircle2, UserPlus, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { parsePersonInfoText, type ParsedPersonInfo } from '@/services/personBatchParser';
import { calculateGenderFromIdCard, calculateAgeFromIdCard } from '@/data/hrmService';
import { type IEmployee } from '@/data/personnel';

interface PersonInfoRecognitionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employees: IEmployee[];
  /**
   * 应用识别结果
   * - `existing`：档案里已有人 → 只补空字段（电话/身份证/性别/年龄），不覆盖已有内容
   * - `created`：档案里没有 → 新增，缺电话/身份证时留空
   */
  onApply: (payload: {
    existing: { employeeId: string; name: string; phone: string; idCard: string; gender?: '男' | '女'; age?: number }[];
    created: { name: string; phone: string; idCard: string; gender: '男' | '女'; age: number }[];
  }) => void;
}

interface Row extends ParsedPersonInfo {
  /** 命中的员工 id（空 = 新增） */
  employeeId: string;
  /** 已存在时为「补充：xxx」提示 */
  action: string;
  /** 由身份证推出的性别 / 年龄（展示用） */
  gender?: '男' | '女';
  age?: number;
}

export default function PersonInfoRecognitionDialog({
  open,
  onOpenChange,
  employees,
  onApply,
}: PersonInfoRecognitionDialogProps) {
  const [text, setText] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [checked, setChecked] = useState<Set<number>>(new Set());

  const handleRecognize = useCallback(() => {
    if (!text.trim()) {
      toast.error('请先粘贴人员信息文本');
      return;
    }
    const parsed = parsePersonInfoText(text);
    if (parsed.length === 0) {
      toast.warning('未识别到人员信息，请检查文本格式');
      setRows([]);
      setChecked(new Set());
      return;
    }

    const next: Row[] = parsed.map((p) => {
      const emp = employees.find((e) => e.name === p.name);
      const gender = p.idCard.length === 18 ? calculateGenderFromIdCard(p.idCard) ?? undefined : undefined;
      const age = p.idCard.length === 18 ? calculateAgeFromIdCard(p.idCard) ?? undefined : undefined;
      if (emp) {
        const adds: string[] = [];
        if (p.phone && !emp.phone) adds.push('电话');
        if (p.idCard && !emp.idCard) adds.push('身份证');
        return {
          ...p,
          employeeId: emp.id,
          action: adds.length > 0 ? `补充${adds.join('、')}` : '档案已完整，无需补充',
          gender,
          age,
        };
      }
      return { ...p, employeeId: '', action: '新增人员', gender, age };
    });

    setRows(next);
    // 默认全选：能被解析出来的基本都是要处理的
    setChecked(new Set(next.map((_, i) => i)));
    toast.success(`识别到 ${next.length} 位人员信息`);
  }, [text, employees]);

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
      toast.error('请至少勾选一位人员');
      return;
    }
    const existing = picked
      .filter((r) => r.employeeId)
      .map((r) => ({
        employeeId: r.employeeId,
        name: r.name,
        phone: r.phone,
        idCard: r.idCard,
        gender: r.gender,
        age: r.age,
      }));
    const created = picked
      .filter((r) => !r.employeeId)
      .map((r) => ({
        name: r.name,
        phone: r.phone,
        idCard: r.idCard,
        gender: r.gender || '男',
        age: r.age ?? 18,
      }));
    onApply({ existing, created });
    const parts: string[] = [];
    if (existing.length > 0) parts.push(`补充 ${existing.length} 位`);
    if (created.length > 0) parts.push(`新增 ${created.length} 位`);
    toast.success(parts.join('，'));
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
      <DialogContent className="max-w-[720px] max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ScanLine className="size-4" /> 人员信息识别
          </DialogTitle>
          <DialogDescription>
            每行一位，支持「姓名 电话 身份证」或「姓名 电话」两种写法（空格/逗号/Tab 分隔均可）。
            已建档的只补空字段，不覆盖已有内容；档案里没有的按新增处理。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <label className="text-xs font-medium text-muted-foreground flex items-center gap-1">
              <FileText className="size-3.5" /> 人员信息文本
            </label>
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={'粘贴人员信息，例如：\n邬菊平\t15025751826\t513523197302156147\n张三 13800138000'}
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
              <div className="max-h-[260px] overflow-y-auto">
                {rows.length === 0 ? (
                  <div className="px-3 py-6 text-center text-xs text-muted-foreground">未识别到人员信息</div>
                ) : (
                  <table className="w-full text-xs">
                    <thead className="bg-muted/30 sticky top-0">
                      <tr>
                        <th className="w-10 px-3 py-2 text-left font-medium">选</th>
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
                          <td className="px-3 py-2">{r.name || '-'}</td>
                          <td className="px-3 py-2 font-mono">{r.phone || '-'}</td>
                          <td className="px-3 py-2 font-mono">{r.idCard || '-'}</td>
                          <td className="px-3 py-2">
                            {r.employeeId ? (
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
