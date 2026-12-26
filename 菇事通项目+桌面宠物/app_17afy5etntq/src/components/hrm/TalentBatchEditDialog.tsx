/**
 * 人才批量修改弹窗（2026-10-18 新增）
 *
 * 配合意向人才库的多选（复选框列）使用：
 * 勾选要修改的字段 → 填写目标值 → 应用到所有选中人员。
 * 未勾选的字段保持各人原值不动。
 *
 * 字段分两类：
 *  - 关联信息：部门（联动部门列表）、职位/岗位、直属主管
 *  - 非关联信息：入职日期、转正时间、离职日期、离职状态、是否转正、备注
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { toast } from 'sonner';
import { ListChecks } from 'lucide-react';
import { type ITalent } from '@/data/hrm';
import { getDepartmentList } from '@/data/hrmService';
import { formatDateYmd } from '@/lib/dateFormat';

/** 可批量修改的字段定义 */
interface BatchFieldDef {
  key: string;
  label: string;
  kind: 'text' | 'date' | 'select';
  options?: string[];
  /** 应用到人才对象时如何写值 */
  apply: (talent: ITalent, value: string) => void;
}

const BATCH_FIELDS: BatchFieldDef[] = [
  {
    key: 'department', label: '部门', kind: 'select',
    apply: (t, v) => { t.department = v; },
  },
  {
    key: 'position', label: '职位/岗位', kind: 'text',
    apply: (t, v) => { t.position = v; },
  },
  {
    key: 'supervisor', label: '直属主管', kind: 'text',
    apply: (t, v) => { t.supervisor = v; },
  },
  {
    key: 'hireDate', label: '入职日期', kind: 'date',
    apply: (t, v) => { t.hireDate = v; },
  },
  {
    key: 'regularizationDate', label: '转正时间', kind: 'date',
    apply: (t, v) => { t.regularizationDate = v; },
  },
  {
    key: 'resignDate', label: '离职日期', kind: 'date',
    apply: (t, v) => { t.resignDate = v; },
  },
  {
    key: 'resignStatus', label: '离职状态', kind: 'select', options: ['在职', '离职'],
    apply: (t, v) => { t.resignStatus = v as '在职' | '离职'; },
  },
  {
    key: 'isRegularEmployee', label: '是否转正', kind: 'select', options: ['是', '否'],
    // 与导入口径一致：是否转正同时写 isRegularEmployee / isHired
    apply: (t, v) => {
      const flag = v === '是';
      t.isRegularEmployee = flag;
      t.isHired = flag;
    },
  },
  {
    key: 'remarks', label: '备注', kind: 'text',
    apply: (t, v) => { t.remarks = v; },
  },
];

interface TalentBatchEditDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 当前勾选的人才（用于展示数量与姓名预览） */
  selected: ITalent[];
  /** 应用修改：patch 已按勾选字段构建，由页面统一写库 */
  onApply: (patch: Partial<ITalent>) => void;
}

export default function TalentBatchEditDialog({
  open,
  onOpenChange,
  selected,
  onApply,
}: TalentBatchEditDialogProps) {
  const [enabled, setEnabled] = useState<Record<string, boolean>>({});
  const [values, setValues] = useState<Record<string, string>>({});

  // 每次打开重置为全不勾选
  useEffect(() => {
    if (open) {
      setEnabled({});
      setValues({});
    }
  }, [open]);

  const departments = useMemo(() => getDepartmentList(), []);

  const enabledCount = BATCH_FIELDS.filter((f) => enabled[f.key]).length;

  const previewNames = useMemo(() => {
    const names = selected.slice(0, 5).map((t) => t.name);
    return names.length < selected.length ? `${names.join('、')} 等 ${selected.length} 人` : names.join('、');
  }, [selected]);

  const handleApply = () => {
    if (enabledCount === 0) {
      toast.error('请先勾选要修改的字段');
      return;
    }
    // 校验：勾选的字段必须填值（备注允许清空）
    for (const f of BATCH_FIELDS) {
      if (!enabled[f.key]) continue;
      if (f.key !== 'remarks' && !String(values[f.key] ?? '').trim()) {
        toast.error(`「${f.label}」已勾选但未填写内容`);
        return;
      }
    }

    const patch: Partial<ITalent> = {};
    const sample: ITalent = {} as ITalent;
    for (const f of BATCH_FIELDS) {
      if (!enabled[f.key]) continue;
      const raw = String(values[f.key] ?? '').trim();
      // 日期统一格式化为 yyyy-mm-dd（手工输入 2026/1/3 等也能纠正）
      const v = f.kind === 'date' ? formatDateYmd(raw) : raw;
      if (f.kind === 'date' && !v) {
        toast.error(`「${f.label}」日期格式无法识别`);
        return;
      }
      f.apply(sample, v);
    }
    Object.assign(patch, sample);
    onApply(patch);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[520px] max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ListChecks className="size-5 text-primary" />
            批量修改（已选 {selected.length} 人）
          </DialogTitle>
        </DialogHeader>

        <div className="text-sm text-muted-foreground">
          选中：<span className="text-foreground font-medium">{previewNames || '未选择'}</span>
        </div>
        <p className="text-xs text-muted-foreground -mt-1">
          只修改下方勾选的字段，未勾选的保持每人原值。
        </p>

        <div className="border border-border rounded-lg divide-y divide-border">
          {BATCH_FIELDS.map((f) => (
            <div key={f.key} className="flex items-center gap-3 px-3 py-2">
              <Checkbox
                id={`batch-${f.key}`}
                checked={!!enabled[f.key]}
                onCheckedChange={(c) => setEnabled((p) => ({ ...p, [f.key]: !!c }))}
              />
              {/* 2026-11-06：原来用 htmlFor 指向 Radix Checkbox 的 id（落在 button 上），
                  Chromium 判定为「label for 非表单元素」报错 → 改为 span + 点击切换本行开关 */}
              <Label
                className="w-20 shrink-0 text-sm cursor-pointer"
                onClick={() => setEnabled((p) => ({ ...p, [f.key]: !p[f.key] }))}
              >
                {f.label}
              </Label>
              <div className="flex-1">
                {f.kind === 'select' && f.key === 'department' ? (
                  <Select
                    value={values[f.key] || ''}
                    onValueChange={(v) => setValues((p) => ({ ...p, [f.key]: v }))}
                    disabled={!enabled[f.key]}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="选择部门" />
                    </SelectTrigger>
                    <SelectContent>
                      {departments.map((d) => (
                        <SelectItem key={d} value={d}>{d}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : f.kind === 'select' ? (
                  <Select
                    value={values[f.key] || ''}
                    onValueChange={(v) => setValues((p) => ({ ...p, [f.key]: v }))}
                    disabled={!enabled[f.key]}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder={`选择${f.label}`} />
                    </SelectTrigger>
                    <SelectContent>
                      {(f.options || []).map((o) => (
                        <SelectItem key={o} value={o}>{o}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    type={f.kind === 'date' ? 'date' : 'text'}
                    value={values[f.key] || ''}
                    onChange={(e) => setValues((p) => ({ ...p, [f.key]: e.target.value }))}
                    disabled={!enabled[f.key]}
                    placeholder={f.key === 'remarks' ? '留空 = 清空备注' : `输入${f.label}`}
                  />
                )}
              </div>
            </div>
          ))}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleApply} disabled={enabledCount === 0 || selected.length === 0}>
            应用到 {selected.length} 人
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
