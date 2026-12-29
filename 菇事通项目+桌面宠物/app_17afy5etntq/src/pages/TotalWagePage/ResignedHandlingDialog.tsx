/**
 * 离职人员处理弹窗（2026-12-29 新增）
 *
 * 背景：总工资核算的「删除所选」只把姓名写进 localStorage: total_wage_excluded
 * （按月份键 YYYY-M 归档），删除后页面上没有任何恢复入口，误删 / 离职人员需要
 * 重新核对时只能手工清 localStorage。本弹窗补齐两个方向的操作：
 *
 *   ① 当月离职人员：自动列出人员信息里离职日期落在当月（或早于当月）的人员，
 *      勾选后可一键「删除出总表」（写入 total_wage_excluded）。
 *   ② 已删除（排除）名单：按月份分组列出全部历史被删除人员，
 *      可单选 / 多选 / 全选后「恢复到工资核算总表」（从 total_wage_excluded 移除）。
 *
 * 说明：
 *   - 恢复只影响「人员是否参与当月核算」，不改动任何考勤 / 计件 / 人工列数据。
 *   - 已删除名单里存的是姓名（不是 employeeId），因此按姓名匹配人员信息取部门 / 岗位；
 *     人员信息里已查无此人的（历史上被删档）仍允许恢复，仅显示为「已不在人员信息」。
 *   - 恢复后会顺带切到该名单所属月份吗？不会：恢复只改存储，月份由用户在主表选，
 *     避免「点了恢复但表格还是空」的误解，弹窗内直接给出所属月份列。
 */
import { useEffect, useMemo, useState } from 'react';
import { RotateCcw, UserMinus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { isEmployeeResigned, parseResignationDate, type IEmployee } from '@/data/personnel';

/** excluded 存储结构：{ 'YYYY-M': { 姓名: true } }（monthKey 沿用页面 `${year}-${month}`） */
export type ExcludedStore = Record<string, Record<string, boolean>>;

interface ResignedHandlingDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 全部人员（用于取部门 / 岗位 / 离职日期） */
  employees: IEmployee[];
  /** 当前主表选中的年月（只用于标注，不限制删除 / 恢复范围） */
  year: number;
  month: number;
  /** 当前年月键，与页面 monthKey 完全一致（`${year}-${month}`，不补零） */
  monthKey: string;
  /** 已删除（排除）人员存储 */
  excluded: ExcludedStore;
  /** 删除：把这些姓名写入指定月份的排除名单 */
  onDelete: (monthKey: string, names: string[]) => void;
  /** 恢复：从各月份排除名单中移除这些姓名（monthKey → 姓名[]） */
  onRestore: (targets: Record<string, string[]>) => void;
}

/** 月份键排序用：'2026-3' / '2026-12' → [2026, 3] / [2026, 12] */
function parseMonthKey(key: string): [number, number] {
  const [y, m] = key.split('-').map(v => Number(v) || 0);
  return [y, m];
}

export default function ResignedHandlingDialog({
  open,
  onOpenChange,
  employees,
  year,
  month,
  monthKey,
  excluded,
  onDelete,
  onRestore,
}: ResignedHandlingDialogProps) {
  /** 当月离职人员勾选 */
  const [deleteChecked, setDeleteChecked] = useState<Set<string>>(new Set());
  /** 已删除名单勾选（key = `${monthKey}||${姓名}`） */
  const [restoreChecked, setRestoreChecked] = useState<Set<string>>(new Set());
  /** 已删除名单姓名检索 */
  const [restoreKeyword, setRestoreKeyword] = useState('');
  /** 离职人员姓名检索 */
  const [resignKeyword, setResignKeyword] = useState('');

  /** 每次打开重置勾选，避免上次的残留选择被误删 / 误恢复 */
  useEffect(() => {
    if (!open) return;
    setDeleteChecked(new Set());
    setRestoreChecked(new Set());
    setRestoreKeyword('');
    setResignKeyword('');
  }, [open, monthKey]);

  /** 姓名 → 人员信息（离职判定 / 部门 / 岗位 / 离职日期） */
  const empByName = useMemo(() => {
    const map = new Map<string, IEmployee>();
    for (const e of employees) {
      const n = (e.name || '').trim();
      if (n && !map.has(n)) map.set(n, e);
    }
    return map;
  }, [employees]);

  /**
   * 当月离职人员候选
   *
   * 判定口径：
   *   - 人员信息里填了有效「离职日期」→ 离职日期 ≤ 当月最后一天（即当月已离职，含更早离职的）；
   *   - 没填离职日期但「脱岗日期」有效 → 同样按离职处理（用户 2026-10-19 定案，与工资核算口径一致）。
   * 已被删除出当月总表的人不再重复列出（否则会出现「删了还在候选里」）。
   */
  const resignedCandidates = useMemo(() => {
    const monthEnd = new Date(year, month, 0).getTime();
    const excludedThisMonth = excluded[monthKey] || {};
    const out: Array<{ name: string; department: string; position: string; resignDate: string; isAbsent: boolean }> = [];
    for (const e of employees) {
      const name = (e.name || '').trim();
      if (!name) continue;
      if (excludedThisMonth[name]) continue;
      const resign = parseResignationDate(e.resignationDate || '');
      const absent = parseResignationDate(e.absenceDate || '');
      const d = resign ?? absent;
      if (!d) continue;
      if (d.getTime() > monthEnd) continue; // 当月还没离职 → 不属于本月离职人员
      out.push({
        name,
        department: e.department || '',
        position: e.position || '',
        resignDate: (e.resignationDate || e.absenceDate || '').trim(),
        isAbsent: !resign && !!absent,
      });
    }
    return out.sort((a, b) => {
      if (a.department !== b.department) return a.department.localeCompare(b.department, 'zh-CN');
      return a.name.localeCompare(b.name, 'zh-CN');
    });
  }, [employees, excluded, monthKey, year, month]);

  const resignFiltered = useMemo(() => {
    const q = resignKeyword.trim();
    if (!q) return resignedCandidates;
    return resignedCandidates.filter(r => r.name.includes(q) || r.department.includes(q));
  }, [resignedCandidates, resignKeyword]);

  /** 已删除名单（按月份分组，月份倒序：新的在前） */
  const excludedGroups = useMemo(() => {
    const q = restoreKeyword.trim();
    const groups: Array<{ monthKey: string; names: string[] }> = [];
    for (const [mk, map] of Object.entries(excluded)) {
      const names = Object.keys(map || {})
        .filter(n => !q || n.includes(q))
        .sort((a, b) => a.localeCompare(b, 'zh-CN'));
      if (names.length > 0) groups.push({ monthKey: mk, names });
    }
    groups.sort((a, b) => {
      const [ay, am] = parseMonthKey(a.monthKey);
      const [by, bm] = parseMonthKey(b.monthKey);
      if (ay !== by) return by - ay;
      return bm - am;
    });
    return groups;
  }, [excluded, restoreKeyword]);

  const restoreTotal = useMemo(
    () => excludedGroups.reduce((s, g) => s + g.names.length, 0),
    [excludedGroups],
  );

  const toggle = (setter: React.Dispatch<React.SetStateAction<Set<string>>>, key: string) => {
    setter(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  const allResignChecked =
    resignFiltered.length > 0 && resignFiltered.every(r => deleteChecked.has(r.name));
  const toggleAllResign = () => {
    setDeleteChecked(prev => {
      const next = new Set(prev);
      if (allResignChecked) resignFiltered.forEach(r => next.delete(r.name));
      else resignFiltered.forEach(r => next.add(r.name));
      return next;
    });
  };

  const restoreKeys = useMemo(
    () => excludedGroups.flatMap(g => g.names.map(n => `${g.monthKey}||${n}`)),
    [excludedGroups],
  );
  const allRestoreChecked = restoreKeys.length > 0 && restoreKeys.every(k => restoreChecked.has(k));
  const toggleAllRestore = () => {
    setRestoreChecked(prev => {
      const next = new Set(prev);
      if (allRestoreChecked) restoreKeys.forEach(k => next.delete(k));
      else restoreKeys.forEach(k => next.add(k));
      return next;
    });
  };

  /** 删除：写入当月排除名单 */
  const handleDelete = () => {
    if (deleteChecked.size === 0) return;
    const names = Array.from(deleteChecked);
    onDelete(monthKey, names);
    toast.success(`已将 ${names.length} 名离职人员删除出 ${year}年${month}月工资核算总表`);
    setDeleteChecked(new Set());
  };

  /** 恢复：按月份分组从排除名单移除 */
  const handleRestore = () => {
    if (restoreChecked.size === 0) return;
    const targets: Record<string, string[]> = {};
    for (const k of restoreChecked) {
      const [mk, name] = k.split('||');
      if (!mk || !name) continue;
      (targets[mk] ||= []).push(name);
    }
    const count = Object.values(targets).reduce((s, v) => s + v.length, 0);
    onRestore(targets);
    toast.success(`已恢复 ${count} 名人员到工资核算总表`);
    setRestoreChecked(new Set());
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[880px] max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserMinus className="size-4" /> 离职人员处理 · {year}年{month}月
          </DialogTitle>
        </DialogHeader>

        {/* ===== ① 当月离职人员 → 删除出总表 ===== */}
        <div className="rounded-md border border-border">
          <div className="flex items-center gap-2 px-3 py-2 border-b border-border bg-muted/40">
            <span className="text-xs font-semibold">① 当月离职人员（可勾选删除出总表）</span>
            <span className="text-2xs text-muted-foreground">
              共 {resignedCandidates.length} 人
            </span>
            <div className="flex-1" />
            <div className="relative w-40 shrink-0">
              <Input
                value={resignKeyword}
                onChange={e => setResignKeyword(e.target.value)}
                placeholder="姓名/部门检索"
                className="h-7 text-xs"
              />
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              disabled={resignFiltered.length === 0}
              onClick={toggleAllResign}
            >
              {allResignChecked ? '取消全选' : '全选'}
            </Button>
          </div>
          <div className="max-h-52 overflow-auto divide-y divide-border/60">
            {resignFiltered.length === 0 ? (
              <div className="px-3 py-4 text-xs text-muted-foreground text-center">
                {resignedCandidates.length === 0
                  ? `${year}年${month}月没有待处理的离职人员`
                  : '无匹配检索条件的人员'}
              </div>
            ) : (
              resignFiltered.map(r => {
                // 项目约定：Checkbox 用 id + 独立 label[htmlFor]，点击姓名文字也能勾选
                const inputId = `resigned-del-${r.name}`;
                return (
                  <div
                    key={r.name}
                    className="flex items-center gap-2 px-3 py-1.5 text-xs hover:bg-muted/30"
                  >
                    <Checkbox
                      id={inputId}
                      checked={deleteChecked.has(r.name)}
                      onCheckedChange={() => toggle(setDeleteChecked, r.name)}
                    />
                    <label htmlFor={inputId} className="font-medium w-20 shrink-0 truncate cursor-pointer select-none">
                      {r.name}
                    </label>
                    <span className="text-muted-foreground w-32 shrink-0 truncate">{r.department || '—'}</span>
                    <span className="text-muted-foreground w-24 shrink-0 truncate">{r.position || '—'}</span>
                    <span className="text-destructive">
                      {r.isAbsent ? '脱岗' : '离职'} {r.resignDate}
                    </span>
                  </div>
                );
              })
            )}
          </div>
          <div className="flex items-center gap-2 px-3 py-2 border-t border-border">
            <span className="text-2xs text-muted-foreground">
              删除后写入当月排除名单（total_wage_excluded），可随时在下方 ② 恢复
            </span>
            <div className="flex-1" />
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 text-xs border-destructive/25 text-destructive hover:bg-destructive/10"
              disabled={deleteChecked.size === 0}
              onClick={handleDelete}
            >
              删除所选（{deleteChecked.size}）
            </Button>
          </div>
        </div>

        {/* ===== ② 已删除名单 → 恢复 ===== */}
        <div className="rounded-md border border-border">
          <div className="flex items-center gap-2 px-3 py-2 border-b border-border bg-muted/40">
            <span className="text-xs font-semibold">② 已删除名单（可单选/多选恢复到总表）</span>
            <span className="text-2xs text-muted-foreground">共 {restoreTotal} 人</span>
            <div className="flex-1" />
            <div className="relative w-40 shrink-0">
              <Input
                value={restoreKeyword}
                onChange={e => setRestoreKeyword(e.target.value)}
                placeholder="姓名检索"
                className="h-7 text-xs"
              />
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              disabled={restoreKeys.length === 0}
              onClick={toggleAllRestore}
            >
              {allRestoreChecked ? '取消全选' : '全选'}
            </Button>
          </div>
          <div className="max-h-64 overflow-auto divide-y divide-border/60">
            {excludedGroups.length === 0 ? (
              <div className="px-3 py-4 text-xs text-muted-foreground text-center">
                {restoreKeyword.trim() ? '无匹配姓名的已删除人员' : '暂无被删除人员'}
              </div>
            ) : (
              excludedGroups.map(g => (
                <div key={g.monthKey} className="py-1">
                  <div className="px-3 py-1 text-2xs text-muted-foreground">
                    {g.monthKey.replace('-', '年')}月（{g.names.length} 人）
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 px-3 pb-1">
                    {g.names.map((n, idx) => {
                      const key = `${g.monthKey}||${n}`;
                      const emp = empByName.get(n);
                      const resigned = emp ? isEmployeeResigned(emp) : false;
                      // 月份键 + 姓名可能含特殊字符，id 用稳定序号，避免 htmlFor 撞名
                      const inputId = `resigned-restore-${g.monthKey}-${idx}`;
                      return (
                        <div
                          key={key}
                          className="flex items-center gap-1.5 text-xs"
                          title={
                            emp
                              ? `${emp.department || '—'} / ${emp.position || '—'}${resigned ? '（人员信息已标记离职）' : ''}`
                              : '人员信息中已无此姓名'
                          }
                        >
                          <Checkbox
                            id={inputId}
                            checked={restoreChecked.has(key)}
                            onCheckedChange={() => toggle(setRestoreChecked, key)}
                          />
                          <label
                            htmlFor={inputId}
                            className={`cursor-pointer select-none ${emp ? '' : 'text-muted-foreground'}`}
                          >
                            {n}
                          </label>
                          {emp && resigned && <span className="text-2xs text-destructive">离职</span>}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
          <div className="flex items-center gap-2 px-3 py-2 border-t border-border">
            <span className="text-2xs text-muted-foreground">
              恢复只把姓名从排除名单移除，不改动考勤/计件/人工列数据；恢复后请切到对应月份查看
            </span>
            <div className="flex-1" />
            <Button
              type="button"
              size="sm"
              className="h-7 text-xs"
              disabled={restoreChecked.size === 0}
              onClick={handleRestore}
            >
              <RotateCcw className="size-3.5 mr-1" /> 恢复所选（{restoreChecked.size}）
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
