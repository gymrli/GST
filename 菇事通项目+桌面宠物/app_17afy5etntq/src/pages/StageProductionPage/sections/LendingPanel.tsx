/**
 * 借调核算面板（2026-09-25 新增功能模块一；位于阶段计件主页面「借调核算」Tab）
 *
 * 面板功能：
 *  - 当页全局设定：借出方、借用方（持久化，新记录默认带入）；
 *  - 录入：借用日期、借用小时、用工金额（单人当日工资，手动填写）、人员名单（一次添加多人）；
 *  - 记录列表：按日期倒序展示，可删除；
 *  - 预览明细表：序号、姓名、用工方、借用日期（单人多日期「、」分隔）、合计金额（单人每日工资合计）。
 */
import { useMemo, useState } from 'react';
import { Download, Plus, Trash2, Users } from 'lucide-react';
import * as XLSX from 'xlsx';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import {
  loadLendingRecords,
  saveLendingRecords,
  loadLendingSettings,
  saveLendingSettings,
  buildLendingPreview,
  type ILendingRecord,
} from '@/services/lendingRecords';
import { usePersonnelData } from '@/components/Layout';

export default function LendingPanel() {
  const { employees } = usePersonnelData();
  const [records, setRecords] = useState<ILendingRecord[]>(() => loadLendingRecords());
  const [settings, setSettings] = useState(() => loadLendingSettings());

  // 录入草稿
  const today = new Date();
  const [draftDate, setDraftDate] = useState(
    `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`,
  );
  const [draftHours, setDraftHours] = useState('');
  // 2026-09-29 口径调整：用工金额改为小时单价（元/小时），单人单日金额 = 借用小时 × 小时单价
  const [draftRate, setDraftRate] = useState('');
  const [memberInput, setMemberInput] = useState('');
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);

  // 部门候选：人员信息中出现过的主部门（去重升序）
  const departmentOptions = useMemo(
    () => Array.from(new Set(employees.map(e => e.department).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'zh')),
    [employees],
  );

  // 人员候选：在职工姓名（去重）
  const nameCandidates = useMemo(() => {
    const q = memberInput.trim();
    return Array.from(new Set(employees.map(e => e.name).filter(Boolean)))
      .filter(n => !q || n.includes(q) || q.includes(n))
      .filter(n => !selectedMembers.includes(n))
      .slice(0, 8);
  }, [employees, memberInput, selectedMembers]);

  const updateSettings = (patch: Partial<typeof settings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveLendingSettings(next);
  };

  const addMember = (name: string) => {
    const n = name.trim();
    if (!n) return;
    if (selectedMembers.includes(n)) return;
    setSelectedMembers(prev => [...prev, n]);
    setMemberInput('');
  };

  const handleAddRecord = () => {
    if (!draftDate) { toast.error('请选择借用日期'); return; }
    if (selectedMembers.length === 0) { toast.error('请至少添加一名人员'); return; }
    if (!settings.borrower.trim()) { toast.error('请在全局设定中填写借用方'); return; }
    const [y, m, d] = draftDate.split('-').map(Number);
    if (!y || !m || !d) { toast.error('借用日期格式不正确'); return; }
    const rate = parseFloat(draftRate);
    const hours = parseFloat(draftHours);
    // 用工总金额（单人单日金额）= 借用小时 × 小时单价；两值齐全才计算，缺项按 0
    const computedAmount = Number.isFinite(hours) && Number.isFinite(rate)
      ? Math.round(hours * rate * 100) / 100
      : 0;
    const rec: ILendingRecord = {
      id: `lending-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      year: y, month: m, day: d,
      lender: settings.lender.trim(),
      borrower: settings.borrower.trim(),
      hours: Number.isFinite(hours) ? hours : 0,
      members: [...selectedMembers],
      amount: computedAmount,
      hourlyRate: Number.isFinite(rate) ? rate : undefined,
    };
    const next = [rec, ...records];
    setRecords(next);
    saveLendingRecords(next);
    setSelectedMembers([]);
    setDraftHours('');
    setDraftRate('');
    toast.success(
      computedAmount > 0
        ? `借调记录已添加（${rec.members.length} 人，单人单日 ${computedAmount.toFixed(2)} 元）`
        : `借调记录已添加（${rec.members.length} 人）`,
    );
  };

  const handleDelete = (id: string) => {
    const next = records.filter(r => r.id !== id);
    setRecords(next);
    saveLendingRecords(next);
    toast.success('借调记录已删除');
  };

  const previewRows = useMemo(() => buildLendingPreview(records), [records]);

  // 导出明细表（xlsx，与总工资核算导出同模式）
  const handleExport = () => {
    if (previewRows.length === 0) { toast.error('暂无数据，无法导出'); return; }
    const header = ['序号', '姓名', '用工方', '借用日期', '合计小时', '用工总金额（元）'];
    const body = previewRows.map((r, i) => [
      i + 1,
      r.name,
      r.borrower,
      r.dates.join('、'),
      r.totalHours ? Number(r.totalHours.toFixed(1)) : '',
      Number(r.totalAmount.toFixed(2)),
    ]);
    const totals = [
      '合计',
      `${previewRows.length} 人`,
      '',
      '',
      Number(previewRows.reduce((s, r) => s + r.totalHours, 0).toFixed(1)),
      Number(previewRows.reduce((s, r) => s + r.totalAmount, 0).toFixed(2)),
    ];
    const ws = XLSX.utils.aoa_to_sheet([header, ...body, totals]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '借调核算明细');
    XLSX.writeFile(wb, '借调核算明细表.xlsx');
    toast.success('借调核算明细表已导出');
  };

  return (
    <div className="flex flex-col h-full overflow-auto">
      {/* 全局设定 */}
      <div className="shrink-0 flex flex-wrap items-center gap-3 px-4 py-2.5 border-b border-border bg-card">
        <span className="text-sm font-semibold">借调核算</span>
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground">借出方：</span>
          <Input
            value={settings.lender}
            onChange={e => updateSettings({ lender: e.target.value })}
            list="lending-dept-options"
            className="h-7 w-36 text-xs"
            placeholder="如：鹿茸菇生产部"
          />
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground">借用方：</span>
          <Input
            value={settings.borrower}
            onChange={e => updateSettings({ borrower: e.target.value })}
            list="lending-dept-options"
            className="h-7 w-36 text-xs"
            placeholder="用工方名称"
          />
        </div>
        <datalist id="lending-dept-options">
          {departmentOptions.map(d => <option key={d} value={d} />)}
        </datalist>
        <span className="text-2xs text-muted-foreground" title="借出方/借用方为当页全局设定，保存后新增记录默认带入">
          全局设定自动带入新记录
        </span>
      </div>

      {/* 录入区 */}
      <div className="shrink-0 flex flex-wrap items-end gap-3 px-4 py-3 border-b border-border bg-muted/20">
        <div className="space-y-1">
          <div className="text-2xs text-muted-foreground">借用日期</div>
          <Input type="date" value={draftDate} onChange={e => setDraftDate(e.target.value)} className="h-7 w-36 text-xs" />
        </div>
        <div className="space-y-1">
          <div className="text-2xs text-muted-foreground">借用小时</div>
          <Input type="number" min={0} step="0.5" value={draftHours} onChange={e => setDraftHours(e.target.value)} className="h-7 w-24 text-xs" placeholder="如 8" />
        </div>
        <div className="space-y-1">
          <div className="text-2xs text-muted-foreground">小时单价（元/小时）</div>
          <Input type="number" min={0} step="0.01" value={draftRate} onChange={e => setDraftRate(e.target.value)} className="h-7 w-32 text-xs" placeholder="手动填写" />
        </div>
        <div className="space-y-1">
          <div className="text-2xs text-muted-foreground">用工总金额（单人单日）</div>
          <div className="h-7 w-32 px-2 flex items-center text-xs font-semibold text-primary tabular-nums rounded-md border border-border bg-muted/40" title="用工总金额 = 借用小时 × 小时单价">
            {(() => {
              const h = parseFloat(draftHours);
              const p = parseFloat(draftRate);
              const v = Number.isFinite(h) && Number.isFinite(p) ? Math.round(h * p * 100) / 100 : 0;
              return v > 0 ? `${v.toFixed(2)} 元` : '—';
            })()}
          </div>
        </div>
        <div className="space-y-1 min-w-56">
          <div className="text-2xs text-muted-foreground">人员名单（输入姓名后点「添加」，可一次添加多人）</div>
          <div className="flex items-center gap-1.5">
            <Input
              value={memberInput}
              onChange={e => setMemberInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addMember(memberInput); } }}
              className="h-7 w-40 text-xs"
              placeholder="姓名关键字"
            />
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => addMember(memberInput)}>
              <Plus className="size-3 mr-0.5" /> 添加
            </Button>
          </div>
          {memberInput.trim() && nameCandidates.length > 0 && (
            <div className="flex flex-wrap gap-1 pt-1">
              {nameCandidates.map(n => (
                <button
                  key={n}
                  type="button"
                  onClick={() => addMember(n)}
                  className="text-2xs px-1.5 py-0.5 rounded border border-border hover:bg-muted"
                >
                  {n}
                </button>
              ))}
            </div>
          )}
        </div>
        <Button size="sm" className="h-7 text-xs" onClick={handleAddRecord}>
          <Plus className="size-3 mr-1" /> 添加借调记录
        </Button>
        {selectedMembers.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
            <Users className="size-3.5 text-muted-foreground" />
            {selectedMembers.map(n => (
              <span key={n} className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs">
                {n}
                <button
                  type="button"
                  className="text-muted-foreground hover:text-destructive"
                  aria-label={`移除 ${n}`}
                  onClick={() => setSelectedMembers(prev => prev.filter(m => m !== n))}
                >
                  <Trash2 className="size-3" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* 记录列表 */}
      <div className="shrink-0 px-4 py-2 border-b border-border">
        <div className="text-xs font-medium text-muted-foreground mb-1">借调记录（{records.length} 条）</div>
        {records.length === 0 ? (
          <div className="text-xs text-muted-foreground py-2">暂无记录</div>
        ) : (
          <div className="max-h-40 overflow-auto rounded-md border border-border divide-y divide-border/60">
            {records.map(r => (
              <div key={r.id} className="flex items-center gap-3 px-2 py-1.5 text-xs">
                <span className="text-muted-foreground w-20 shrink-0">{r.month}月{r.day}日</span>
                <span className="w-28 truncate" title={`借出方：${r.lender || '—'}`}>{r.lender || '—'}</span>
                <span className="text-primary w-28 truncate" title={`借用方：${r.borrower}`}>→ {r.borrower}</span>
                <span className="text-muted-foreground w-16 shrink-0">{r.hours ? `${r.hours}h` : '—'}</span>
                <span className="text-muted-foreground w-20 shrink-0">{r.hourlyRate != null ? `${r.hourlyRate} 元/h` : '—'}</span>
                <span className="font-medium w-24 shrink-0 text-right" title="用工总金额 = 借用小时 × 小时单价">{r.amount.toFixed(2)} 元/人</span>
                <span className="flex-1 truncate text-muted-foreground" title={r.members.join('、')}>{r.members.join('、')}</span>
                <Button variant="ghost" size="icon" className="h-6 w-6 shrink-0" onClick={() => handleDelete(r.id)}>
                  <Trash2 className="size-3 text-destructive" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 预览明细表 */}
      <div className="flex-1 px-4 py-3">
        <div className="flex items-center justify-between mb-1.5">
          <div className="text-xs font-medium text-muted-foreground">预览明细表（按人员聚合）</div>
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={handleExport} disabled={previewRows.length === 0}>
            <Download className="size-3 mr-1" /> 导出明细表
          </Button>
        </div>
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="bg-muted/50 border-b border-border">
              <th className="w-12 text-center py-1.5">序号</th>
              <th className="w-24 text-left py-1.5 px-2">姓名</th>
              <th className="w-32 text-left py-1.5 px-2">用工方</th>
              <th className="text-left py-1.5 px-2">借用日期</th>
              <th className="w-28 text-right py-1.5 px-2">用工总金额（元）</th>
            </tr>
          </thead>
          <tbody>
            {previewRows.length === 0 ? (
              <tr><td colSpan={5} className="text-center text-muted-foreground py-6">暂无数据</td></tr>
            ) : (
              previewRows.map((r, i) => (
                <tr key={`${r.name}-${r.borrower}`} className="border-b border-border/50 hover:bg-muted/30">
                  <td className="text-center text-muted-foreground">{i + 1}</td>
                  <td className="py-1.5 px-2 font-medium">{r.name}</td>
                  <td className="py-1.5 px-2 text-primary">{r.borrower}</td>
                  <td className="py-1.5 px-2">{r.dates.join('、')}</td>
                  <td className="py-1.5 px-2 text-right font-semibold text-primary tabular-nums">{r.totalAmount.toFixed(2)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
