/**
 * 绩效考核录入弹窗（扣除 / 处罚）
 *
 * 2026-10-17 修正录入方式（用户需求）：
 *   旧版只有「粘贴模板文本 → 解析」，本次改为默认的**表单录入**：
 *     ① 选择时间（可添加多个日期，同一批人员金额在每个日期各扣一次）
 *     ② 模糊搜索添加人员
 *     ③ 添加金额（支持逐人金额 / 统一金额批量套用）
 *     ④ 确认录入
 *   同时**保留文字识别**（模板文本解析）为第二个页签，两种方式互不影响，
 *   底层都归一到 IParsedDeductionLine[]，走同一套累积逻辑。
 *
 * 2026-10-29 新增「事由内容」录入（用户需求）：
 *   录入时填写事由（如「未按规范穿戴劳保用品」），写入每条扣除明细；
 *   任务备忘录备注按明细重建，逐条显示 `YYYY-MM-DD 事由：xxx，扣 N 元`。
 *
 * 应用后：金额按「月 + 姓名」累积写入扣除记录表，并落到总工资核算页
 * 「绩效考核扣除（元）」列（从鹿茸菇合计工资中减扣）；有累积增量时自动写入任务备忘录。
 */

import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  CalendarDays,
  CheckCircle2,
  ClipboardType,
  Eraser,
  FileText,
  History,
  Pencil,
  Plus,
  Save,
  Search,
  Trash2,
  UserPlus,
  Wand2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  loadPerfDeductions,
  savePerfDeductions,
  parseDeductionText,
  applyParsedDeductions,
  recordDeductionDeltasToMemo,
  recordEditedDeductionsToMemo,
  updatePerfDeductionEntry,
  buildManualDeductionLines,
  summarizeManualDeductions,
  matchNameSuggestions,
  isValidIsoDate,
  normalizePerfCategory,
  PERF_DEDUCTION_CATEGORIES,
  PERF_DEDUCTION_CATEGORY_LABELS,
  type PerfDeductionCategory,
  type PerfDeductionStore,
} from '@/services/perfDeduction';

interface PerfDeductionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 应用成功后回调（供页面重算） */
  onApplied?: () => void;
  /** 已知人员姓名（用于模糊搜索建议 / 提示未匹配人员；为空则不校验） */
  knownNames?: string[];
}

/** 文字识别页签的模板占位 */
const PLACEHOLDER = `2026/10/14；张三、李四、王五；扣除绩效50元/人；事由：未按规范穿戴劳保用品
2026/10/15；赵六扣除绩效30元、钱七扣除绩效20元；事由：交接班记录漏填`;

/** 本地时区的今天，YYYY-MM-DD */
function todayIso(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/** 表单里的一行（金额用字符串存，避免输入「0.」时被数值化打断） */
interface IFormRow {
  name: string;
  amount: string;
}

/** 历史记录扁平化后的一行（entryIndex 为 null 表示旧版「无明细仅合计」整条） */
interface IHistoryRow {
  key: string;
  monthKey: string;
  name: string;
  amount: number;
  reason: string;
  date: string;
  count: number;
  entryIndex: number | null;
  sourceId?: string;
  /** 2026-12-24：类别（与满勤评优绩效考核台账同步） */
  category: PerfDeductionCategory;
}

/** 历史记录编辑草稿 */
interface IHistoryEditDraft {
  key: string;
  monthKey: string;
  originalName: string;
  entryIndex: number | null;
  sourceId?: string;
  name: string;
  amount: string;
  reason: string;
  date: string;
  category: PerfDeductionCategory;
}

/** 旧版汇总记录没有日期，编辑时默认取该月 1 号 */
function fallbackDateOfMonthKey(monthKey: string): string {
  const m = /^(\d{4})-(\d{1,2})$/.exec(monthKey);
  if (!m) return todayIso();
  return `${m[1]}-${m[2].padStart(2, '0')}-01`;
}

export default function PerfDeductionDialog({
  open,
  onOpenChange,
  onApplied,
  knownNames,
}: PerfDeductionDialogProps) {
  const [mode, setMode] = useState<'form' | 'text'>('form');
  const [store, setStore] = useState<PerfDeductionStore>({});

  // ===== 文字识别 =====
  const [text, setText] = useState('');

  // ===== 表单录入 =====
  const [draftDate, setDraftDate] = useState<string>(() => todayIso());
  /** 默认预填「今天」，减少一次点击；用户可加/删日期 */
  const [dates, setDates] = useState<string[]>(() => [todayIso()]);
  const [nameQuery, setNameQuery] = useState('');
  const [rows, setRows] = useState<IFormRow[]>([]);
  const [bulkAmount, setBulkAmount] = useState('');
  /** 事由内容（2026-10-29 新增）：整批共用，写入明细并显示在任务备忘录 */
  const [reason, setReason] = useState('');
  /** 2026-12-24：绩效考核类别（与满勤评优 → 绩效考核统一台账同步；默认历史记录） */
  const [category, setCategory] = useState<PerfDeductionCategory>('history');

  // ===== 历史录入记录（2026-12-17 新增）：按姓名检索 + 预览表 =====
  const [historyQuery, setHistoryQuery] = useState('');
  /** 2026-12-22：点击历史记录后进入修改（防误录） */
  const [editDraft, setEditDraft] = useState<IHistoryEditDraft | null>(null);
  /** 全部月份、全部人员的明细扁平化，附「该姓名累计次数」 */
  const historyAll = useMemo(() => {
    const rows: Array<Omit<IHistoryRow, 'count'>> = [];
    const countMap = new Map<string, number>();
    for (const [monthKey, byName] of Object.entries(store)) {
      for (const [name, p] of Object.entries(byName)) {
        const entries = Array.isArray(p.entries) ? p.entries : [];
        if (entries.length === 0 && p.total > 0) {
          rows.push({
            key: `${monthKey}\u0001${name}\u0001legacy`,
            monthKey,
            name,
            amount: p.total,
            reason: '',
            date: '',
            entryIndex: null,
            category: normalizePerfCategory(p.category) ?? 'history',
          });
          countMap.set(name, (countMap.get(name) ?? 0) + 1);
          continue;
        }
        entries.forEach((e, i) => {
          rows.push({
            key: `${monthKey}\u0001${name}\u0001${i}`,
            monthKey,
            name,
            amount: e.amount,
            reason: (e.reason || '').trim(),
            date: e.date || '',
            entryIndex: i,
            ...(e.sourceId ? { sourceId: e.sourceId } : {}),
            category: normalizePerfCategory(e.category) ?? 'history',
          });
          countMap.set(name, (countMap.get(name) ?? 0) + 1);
        });
      }
    }
    rows.sort((a, b) => b.date.localeCompare(a.date) || b.monthKey.localeCompare(a.monthKey));
    return rows.map(r => ({ ...r, count: countMap.get(r.name) ?? 1 })) as IHistoryRow[];
  }, [store]);

  const historyRows = useMemo(() => {
    const q = historyQuery.trim();
    if (!q) return historyAll;
    return historyAll.filter(r => r.name.includes(q));
  }, [historyAll, historyQuery]);

  const historyTotalAmount = useMemo(
    () => historyRows.reduce((s, r) => s + r.amount, 0),
    [historyRows],
  );

  const startEditHistory = (r: IHistoryRow) => {
    setEditDraft({
      key: r.key,
      monthKey: r.monthKey,
      originalName: r.name,
      entryIndex: r.entryIndex,
      ...(r.sourceId ? { sourceId: r.sourceId } : {}),
      name: r.name,
      amount: String(r.amount),
      reason: r.reason,
      date: r.date || fallbackDateOfMonthKey(r.monthKey),
      category: r.category,
    });
  };

  const handleSaveHistoryEdit = () => {
    if (!editDraft) return;
    const name = editDraft.name.trim();
    if (!name) {
      toast.error('请输入姓名');
      return;
    }
    const amountNum = Number(editDraft.amount);
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      toast.error('请输入大于 0 的考核金额');
      return;
    }
    if (!isValidIsoDate(editDraft.date)) {
      toast.error('请选择有效的考核时间');
      return;
    }
    const result = updatePerfDeductionEntry(
      store,
      { monthKey: editDraft.monthKey, name: editDraft.originalName, entryIndex: editDraft.entryIndex },
      { name, date: editDraft.date, amount: Number(amountNum.toFixed(2)), reason: editDraft.reason, category: editDraft.category },
    );
    if (!result.ok) {
      toast.error(result.error || '修改失败');
      return;
    }
    savePerfDeductions(result.store);
    setStore(result.store);
    const memo = recordEditedDeductionsToMemo(result.affected);
    const memoMsg = memo.updated > 0 ? `，已同步任务备忘录 ${memo.updated} 条` : '';
    toast.success(`已修改历史记录${memoMsg}`);
    setEditDraft(null);
    onApplied?.();
  };

  // 打开时重读存储
  useEffect(() => {
    if (open) {
      setStore(loadPerfDeductions());
      setEditDraft(null);
    }
  }, [open]);

  const allNames = useMemo(
    () => Array.from(new Set((knownNames ?? []).map(n => (n ?? '').trim()).filter(Boolean))),
    [knownNames],
  );

  // ===== 日期操作 =====
  const addDate = (d: string) => {
    const t = (d || '').trim();
    if (!isValidIsoDate(t)) {
      toast.error('请选择有效日期');
      return;
    }
    setDates(prev => (prev.includes(t) ? prev : [...prev, t].sort()));
  };
  const removeDate = (d: string) => setDates(prev => prev.filter(x => x !== d));

  // ===== 人员操作 =====
  const pickedNames = useMemo(() => new Set(rows.map(r => r.name)), [rows]);

  const suggestions = useMemo(
    () =>
      matchNameSuggestions(allNames, nameQuery, 20)
        .filter(n => !pickedNames.has(n))
        .slice(0, 8),
    [allNames, nameQuery, pickedNames],
  );

  const addPerson = (name: string) => {
    const n = (name || '').trim();
    if (!n) return;
    if (pickedNames.has(n)) {
      toast.info(`「${n}」已在名单中`);
      setNameQuery('');
      return;
    }
    setRows(prev => [...prev, { name: n, amount: '' }]);
    setNameQuery('');
  };

  const handleNameKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (suggestions.length > 0) {
      addPerson(suggestions[0]);
    } else if (allNames.length === 0) {
      // 没有人员档案时不拦截，允许直接录姓名
      addPerson(nameQuery);
    }
  };

  const removeRow = (name: string) => setRows(prev => prev.filter(r => r.name !== name));
  const setRowAmount = (name: string, amount: string) =>
    setRows(prev => prev.map(r => (r.name === name ? { ...r, amount } : r)));

  const applyBulkAmount = () => {
    const v = Number(bulkAmount);
    if (!Number.isFinite(v) || v <= 0) {
      toast.error('请输入大于 0 的统一金额');
      return;
    }
    if (rows.length === 0) {
      toast.error('请先添加人员');
      return;
    }
    setRows(prev => prev.map(r => ({ ...r, amount: String(v) })));
    toast.success(`已将 ${v} 元套用到 ${rows.length} 人`);
  };

  // ===== 归一：表单 / 文本 → 解析行 =====
  const numericRows = useMemo(
    () =>
      rows
        .map(r => ({ name: r.name, amount: Number(r.amount) }))
        .filter(r => Number.isFinite(r.amount) && r.amount > 0),
    [rows],
  );

  const formLines = useMemo(
    () => buildManualDeductionLines(dates, numericRows, reason, category),
    [dates, numericRows, reason, category],
  );
  const textLines = useMemo(() => parseDeductionText(text), [text]);

  const activeLines = mode === 'form' ? formLines : textLines;
  const validLines = useMemo(() => activeLines.filter(l => !l.error), [activeLines]);
  const errorLines = useMemo(
    () => (mode === 'text' ? textLines.filter(l => !!l.error) : []),
    [mode, textLines],
  );

  const summary = useMemo(
    () => summarizeManualDeductions(dates, numericRows),
    [dates, numericRows],
  );

  const previewItems = useMemo(() => {
    const map = new Map<string, { monthKey: string; name: string; amount: number }>();
    for (const l of validLines) {
      for (const it of l.items) {
        const key = `${l.monthKey}\u0001${it.name}`;
        const cur = map.get(key);
        if (cur) cur.amount = Number((cur.amount + it.amount).toFixed(2));
        else map.set(key, { monthKey: l.monthKey, name: it.name, amount: it.amount });
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      a.monthKey === b.monthKey ? a.name.localeCompare(b.name, 'zh') : a.monthKey.localeCompare(b.monthKey),
    );
  }, [validLines]);

  const unknownNames = useMemo(() => {
    if (allNames.length === 0) return [];
    const known = new Set(allNames);
    return Array.from(new Set(previewItems.map(p => p.name))).filter(n => !known.has(n));
  }, [previewItems, allNames]);

  /** 历史事由（最近使用过的，供一键复用；2026-10-29） */
  const recentReasons = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const byName of Object.values(store)) {
      for (const p of Object.values(byName)) {
        for (let i = p.entries.length - 1; i >= 0; i -= 1) {
          const r = (p.entries[i].reason || '').trim();
          if (!r || seen.has(r)) continue;
          seen.add(r);
          out.push(r);
          if (out.length >= 6) return out;
        }
      }
    }
    return out;
  }, [store]);

  const resetForm = () => {
    setRows([]);
    setNameQuery('');
    setBulkAmount('');
    setText('');
    setReason('');
    setCategory('history');
  };

  const handleApply = () => {
    if (validLines.length === 0) {
      toast.error(
        mode === 'form'
          ? '请先添加日期与人员金额后再确认'
          : '没有可应用的记录，请先粘贴并确认模板内容',
      );
      return;
    }
    const result = applyParsedDeductions(store, validLines);
    if (result.deltas.length === 0) {
      toast.error('未解析出任何「姓名 + 扣除绩效金额」');
      return;
    }
    savePerfDeductions(result.store);
    setStore(result.store);
    const memo = recordDeductionDeltasToMemo(result.deltas);
    const memoMsg = memo.created + memo.updated > 0
      ? `，并已同步到任务备忘录（新建 ${memo.created} / 更新 ${memo.updated} 条）`
      : '';
    toast.success(`已累积扣除 ${result.deltas.length} 人次${memoMsg}`);
    resetForm();
    setEditDraft(null);
    onApplied?.();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[960px] max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>绩效考核录入（扣除 / 处罚）</DialogTitle>
        </DialogHeader>

        {/* ===== 历史录入记录检索 + 预览表（2026-12-17 新增） ===== */}
        <div className="rounded-md border border-border">
          <div className="flex items-center gap-1 px-2 py-1 text-2xs font-medium bg-muted/50 border-b border-border">
            <History className="size-3" /> 历史录入记录
            <span className="ml-1 font-normal text-muted-foreground">
              共 {historyAll.length} 条
              {historyQuery.trim() && historyRows.length !== historyAll.length
                ? `，检索到 ${historyRows.length} 条`
                : ''}
              ，合计 <span className="text-destructive tabular-nums">{historyTotalAmount.toFixed(2)}</span> 元
              <span className="ml-1 text-muted-foreground/80">（点击某行可修改）</span>
            </span>
            <div className="relative ml-auto w-52">
              <Search className="pointer-events-none absolute left-2 top-1/2 size-3 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={historyQuery}
                onChange={e => setHistoryQuery(e.target.value)}
                placeholder="输入姓名检索历史记录"
                className="h-7 pl-7 pr-7 text-xs"
              />
              {historyQuery !== '' && (
                <button
                  type="button"
                  onClick={() => setHistoryQuery('')}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  title="清空检索"
                >
                  <X className="size-3" />
                </button>
              )}
            </div>
          </div>
          {/* 预览表：固定高度 5 行展示，表头吸顶冻结 */}
          <div className="max-h-[172px] overflow-auto">
            <table className="w-full text-xs border-separate border-spacing-0">
              <thead className="sticky top-0 z-10 bg-muted text-2xs text-muted-foreground">
                <tr>
                  <th className="sticky top-0 bg-muted px-2 py-1.5 text-left font-medium border-b border-border w-24">姓名</th>
                  <th className="sticky top-0 bg-muted px-2 py-1.5 text-center font-medium border-b border-border w-20">类别</th>
                  <th className="sticky top-0 bg-muted px-2 py-1.5 text-right font-medium border-b border-border w-24">考核金额</th>
                  <th className="sticky top-0 bg-muted px-2 py-1.5 text-left font-medium border-b border-border">原因</th>
                  <th className="sticky top-0 bg-muted px-2 py-1.5 text-left font-medium border-b border-border w-28">考核时间</th>
                  <th className="sticky top-0 bg-muted px-2 py-1.5 text-center font-medium border-b border-border w-20">累计次数</th>
                </tr>
              </thead>
              <tbody>
                {historyRows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-2 py-6 text-center text-2xs text-muted-foreground">
                      {historyQuery.trim() ? `未找到姓名包含「${historyQuery.trim()}」的历史记录` : '暂无历史录入记录'}
                    </td>
                  </tr>
                )}
                {historyRows.map(r => (
                  <tr
                    key={r.key}
                    className={`group cursor-pointer ${editDraft?.key === r.key ? 'bg-primary/10' : 'hover:bg-muted/40'}`}
                    onClick={() => startEditHistory(r)}
                    title="点击修改该条记录"
                  >
                    <td className="px-2 py-1 font-medium whitespace-nowrap border-b border-border/50">
                      <span className="inline-flex items-center gap-1">
                        {r.name}
                        <Pencil className="size-3 opacity-0 group-hover:opacity-60" />
                      </span>
                    </td>
                    <td className="px-2 py-1 text-center whitespace-nowrap border-b border-border/50">
                      <span className="text-2xs text-muted-foreground">{PERF_DEDUCTION_CATEGORY_LABELS[r.category]}</span>
                    </td>
                    <td className="px-2 py-1 text-right text-destructive tabular-nums whitespace-nowrap border-b border-border/50">
                      {r.amount.toFixed(2)}
                    </td>
                    <td className="px-2 py-1 text-muted-foreground border-b border-border/50">
                      <span className="line-clamp-1" title={r.reason || ''}>{r.reason || '—'}</span>
                    </td>
                    <td className="px-2 py-1 tabular-nums whitespace-nowrap border-b border-border/50">
                      {r.date || `${r.monthKey}`}
                    </td>
                    <td className="px-2 py-1 text-center tabular-nums whitespace-nowrap border-b border-border/50">
                      {r.count} 次
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* 2026-12-22：选中历史记录后可改姓名/金额/时间/原因，防误录 */}
          {editDraft && (
            <div className="border-t border-border bg-primary/5 px-2 py-2 space-y-1.5">
              <div className="flex items-center gap-1 text-2xs font-medium text-primary">
                <Pencil className="size-3" /> 修改历史记录
                {editDraft.sourceId && (
                  <span className="ml-1 font-normal text-muted-foreground">
                    该记录由「绩效考核」处罚记录联动生成，修改只影响绩效考核扣除
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={editDraft.name}
                  onChange={e => setEditDraft(prev => (prev ? { ...prev, name: e.target.value } : prev))}
                  placeholder="姓名"
                  list="perf-history-edit-names"
                  className="h-7 w-24 text-xs"
                />
                <datalist id="perf-history-edit-names">
                  {allNames.map(n => (
                    <option key={n} value={n} />
                  ))}
                </datalist>
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={editDraft.amount}
                  onChange={e => setEditDraft(prev => (prev ? { ...prev, amount: e.target.value } : prev))}
                  placeholder="金额"
                  className="h-7 w-24 text-xs text-right tabular-nums"
                />
                <Input
                  type="date"
                  value={editDraft.date}
                  onChange={e => setEditDraft(prev => (prev ? { ...prev, date: e.target.value } : prev))}
                  className="h-7 w-36 text-xs"
                />
                <select
                  aria-label="绩效考核类别"
                  value={editDraft.category}
                  onChange={e => setEditDraft(prev => (prev ? { ...prev, category: normalizePerfCategory(e.target.value) ?? 'history' } : prev))}
                  className="h-7 rounded-md border border-input bg-background px-1.5 text-xs"
                >
                  {PERF_DEDUCTION_CATEGORIES.map(c => (
                    <option key={c} value={c}>{PERF_DEDUCTION_CATEGORY_LABELS[c]}</option>
                  ))}
                </select>
                <Input
                  value={editDraft.reason}
                  onChange={e => setEditDraft(prev => (prev ? { ...prev, reason: e.target.value } : prev))}
                  placeholder="原因（可选）"
                  className="h-7 min-w-40 flex-1 text-xs"
                />
                <Button size="sm" className="h-7 text-xs" onClick={handleSaveHistoryEdit}>
                  <Save className="size-3.5 mr-1" /> 保存修改
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => setEditDraft(null)}
                >
                  取消
                </Button>
              </div>
              {editDraft.entryIndex === null && (
                <p className="text-2xs text-muted-foreground">
                  这是一条旧版汇总记录（无明细），保存后会按新内容转为单条明细。
                </p>
              )}
            </div>
          )}
        </div>

        <Tabs
          value={mode}
          onValueChange={v => setMode(v as 'form' | 'text')}
          className="py-1"
        >
          <TabsList className="w-full">
            <TabsTrigger value="form" className="gap-1.5">
              <UserPlus className="size-3.5" /> 表单录入
            </TabsTrigger>
            <TabsTrigger value="text" className="gap-1.5">
              <ClipboardType className="size-3.5" /> 文字识别
            </TabsTrigger>
          </TabsList>

          {/* ================= 表单录入 ================= */}
          <TabsContent value="form" className="space-y-3 pt-2">
            {/* ① 选择时间（可多日期） */}
            <div className="rounded-md border border-border">
              <div className="flex items-center gap-1 px-2 py-1 text-2xs font-medium bg-muted/50 border-b border-border">
                <CalendarDays className="size-3" /> ① 选择时间
                <span className="ml-1 font-normal text-muted-foreground">
                  可添加多个日期，同一批人员的金额在每个日期各计一次
                </span>
              </div>
              <div className="p-2 space-y-2">
                <div className="flex items-center gap-2">
                  <Input
                    type="date"
                    value={draftDate}
                    onChange={e => setDraftDate(e.target.value)}
                    className="h-8 w-44 text-xs"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs"
                    onClick={() => addDate(draftDate)}
                  >
                    <Plus className="size-3.5 mr-1" /> 添加日期
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs"
                    onClick={() => addDate(todayIso())}
                  >
                    今天
                  </Button>
                  <span className="text-2xs text-muted-foreground">
                    已选 {dates.length} 天
                  </span>
                </div>

                {dates.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {dates.map(d => (
                      <span
                        key={d}
                        className="inline-flex items-center gap-1 rounded border border-border bg-background px-2 py-0.5 text-2xs tabular-nums"
                      >
                        {d}
                        <button
                          className="text-muted-foreground hover:text-destructive"
                          onClick={() => removeDate(d)}
                          title="移除该日期"
                        >
                          <X className="size-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-2xs text-warning">请先添加至少一个日期</p>
                )}
              </div>
            </div>

            {/* ② 模糊搜索添加人员 */}
            <div className="rounded-md border border-border">
              <div className="flex items-center gap-1 px-2 py-1 text-2xs font-medium bg-muted/50 border-b border-border">
                <Search className="size-3" /> ② 添加人员
                <span className="ml-1 font-normal text-muted-foreground">
                  输入姓名模糊搜索，点候选或按回车添加
                </span>
              </div>
              <div className="p-2 space-y-2">
                <Input
                  value={nameQuery}
                  onChange={e => setNameQuery(e.target.value)}
                  onKeyDown={handleNameKeyDown}
                  placeholder="输入姓名关键字，如「张」"
                  className="h-8 text-xs"
                />
                {nameQuery.trim() !== '' && (
                  <div className="flex flex-wrap gap-1.5">
                    {suggestions.map(n => (
                      <button
                        key={n}
                        className="inline-flex items-center gap-1 rounded border border-border bg-background px-2 py-0.5 text-2xs hover:border-primary hover:text-primary"
                        onClick={() => addPerson(n)}
                      >
                        <Plus className="size-3" /> {n}
                      </button>
                    ))}
                    {suggestions.length === 0 && (
                      <button
                        className="inline-flex items-center gap-1 rounded border border-warning/25 bg-warning/10 px-2 py-0.5 text-2xs text-warning hover:bg-warning/15"
                        onClick={() => addPerson(nameQuery)}
                        title="人员档案中没有匹配项，仍按输入的姓名录入"
                      >
                        <Plus className="size-3" /> 仍然添加「{nameQuery.trim()}」
                      </button>
                    )}
                  </div>
                )}

                {rows.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {rows.map(r => (
                      <span
                        key={r.name}
                        className="inline-flex items-center gap-1 rounded border border-primary/30 bg-primary/5 px-2 py-0.5 text-2xs text-primary"
                      >
                        {r.name}
                        <button
                          className="hover:text-destructive"
                          onClick={() => removeRow(r.name)}
                          title="从名单移除"
                        >
                          <X className="size-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* ③ 添加金额 */}
            <div className="rounded-md border border-border">
              <div className="flex items-center gap-1 px-2 py-1 text-2xs font-medium bg-muted/50 border-b border-border">
                <Wand2 className="size-3" /> ③ 添加金额
                <span className="ml-1 font-normal text-muted-foreground">
                  逐人填写，或用「统一金额」批量套用
                </span>
              </div>
              <div className="p-2 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    value={bulkAmount}
                    onChange={e => setBulkAmount(e.target.value)}
                    placeholder="统一金额"
                    className="h-8 w-32 text-xs"
                  />
                  {/* 2026-12-24：类别选择（与满勤评优 → 绩效考核统一台账的类别同步） */}
                  <span className="text-2xs text-muted-foreground shrink-0">类别</span>
                  <select
                    aria-label="绩效考核类别"
                    value={category}
                    onChange={e => setCategory(normalizePerfCategory(e.target.value) ?? 'history')}
                    className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                    title="写入满勤评优「绩效考核」台账时显示的类别"
                  >
                    {PERF_DEDUCTION_CATEGORIES.map(c => (
                      <option key={c} value={c}>{PERF_DEDUCTION_CATEGORY_LABELS[c]}</option>
                    ))}
                  </select>
                  <Button variant="outline" size="sm" className="h-8 text-xs" onClick={applyBulkAmount}>
                    应用到全部人员
                  </Button>
                </div>

                {rows.length === 0 ? (
                  <p className="text-2xs text-muted-foreground">请先在 ② 添加人员</p>
                ) : (
                  <div className="max-h-56 overflow-auto divide-y divide-border/60 rounded border border-border/60">
                    {rows.map(r => (
                      <div key={r.name} className="flex items-center gap-2 px-2 py-1">
                        <span className="w-28 shrink-0 truncate text-xs font-medium" title={r.name}>
                          {r.name}
                        </span>
                        <Input
                          type="number"
                          min={0}
                          step="0.01"
                          value={r.amount}
                          onChange={e => setRowAmount(r.name, e.target.value)}
                          placeholder="金额（元）"
                          className="h-7 w-28 text-xs"
                        />
                        <span className="text-2xs text-muted-foreground">元</span>
                        <button
                          className="ml-auto text-muted-foreground hover:text-destructive"
                          onClick={() => removeRow(r.name)}
                          title="删除该人员"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <p className="text-2xs text-muted-foreground">
                  本批将产生 <span className="text-foreground font-medium">{summary.personCount}</span> 人 ×{' '}
                  <span className="text-foreground font-medium">{summary.dayCount}</span> 天 ={' '}
                  <span className="text-foreground font-medium">{summary.entryCount}</span> 条明细，合计{' '}
                  <span className="text-destructive font-medium tabular-nums">{summary.totalAmount.toFixed(2)}</span> 元
                  {mode === 'form' && (
                    <>，类别：<span className="text-foreground font-medium">{PERF_DEDUCTION_CATEGORY_LABELS[category]}</span></>
                  )}
                </p>
              </div>
            </div>

            {/* ④ 事由内容（2026-10-29 新增） */}
            <div className="rounded-md border border-border">
              <div className="flex items-center gap-1 px-2 py-1 text-2xs font-medium bg-muted/50 border-b border-border">
                <FileText className="size-3" /> ④ 事由内容
                <span className="ml-1 font-normal text-muted-foreground">
                  选填；写入扣除明细，并在任务备忘录显示「日期 + 事由」
                </span>
              </div>
              <div className="p-2 space-y-2">
                <Input
                  value={reason}
                  onChange={e => setReason(e.target.value)}
                  placeholder="如：未按规范穿戴劳保用品 / 交接班记录漏填"
                  className="h-8 text-xs"
                  maxLength={80}
                />
                {recentReasons.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-2xs text-muted-foreground">最近事由：</span>
                    {recentReasons.map(r => (
                      <button
                        key={r}
                        className="inline-flex max-w-[220px] items-center gap-1 truncate rounded border border-border bg-background px-2 py-0.5 text-2xs hover:border-primary hover:text-primary"
                        onClick={() => setReason(r)}
                        title={r}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </TabsContent>

          {/* ================= 文字识别 ================= */}
          <TabsContent value="text" className="space-y-3 pt-2">
            <p className="text-2xs text-muted-foreground">
              每行一条，支持两种模板：<br />
              ① <code>2026/10/14；张三、李四、王五；扣除绩效50元/人</code><br />
              ② <code>2026/10/15；赵六扣除绩效30元、钱七扣除绩效20元</code><br />
              金额按「月 + 姓名」累积，自动落到总工资核算「绩效考核扣除（元）」列（从鹿茸菇合计工资中减扣）。
              <br />
              行末可追加 <code>事由：xxx</code>（2026-10-29），会随明细写入任务备忘录。
            </p>

            <textarea
              value={text}
              onChange={e => setText(e.target.value)}
              rows={6}
              placeholder={PLACEHOLDER}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-primary"
            />

            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setText('')}>
                <Eraser className="size-3.5 mr-1" /> 清空
              </Button>
              <span className="text-2xs text-muted-foreground">
                识别到 {validLines.length} 条有效行
                {errorLines.length > 0 ? `，${errorLines.length} 条无法识别` : ''}
              </span>
            </div>

            {errorLines.length > 0 && (
              <div className="rounded-md border border-warning/25 bg-warning/10">
                <div className="px-2 py-1 text-2xs font-medium text-warning border-b border-warning/25">
                  无法识别的行（不会应用）
                </div>
                <div className="max-h-28 overflow-auto divide-y divide-warning/30">
                  {errorLines.map((l, i) => (
                    <div key={i} className="px-2 py-1 text-2xs">
                      <span className="font-mono">{l.raw}</span>
                      <span className="ml-2 text-warning">— {l.error}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </TabsContent>
        </Tabs>

        {/* ===== 共用预览（两种方式都归一到这里） ===== */}
        {previewItems.length > 0 && (
          <div className="rounded-md border border-border">
            <div className="px-2 py-1 text-2xs font-medium bg-muted/50 border-b border-border flex items-center gap-1">
              <CheckCircle2 className="size-3 text-success" /> 即将累积（{previewItems.length} 人次）
              {mode === 'form' && reason.trim() && (
                <span className="ml-1 font-normal text-muted-foreground truncate" title={reason.trim()}>
                  · 事由：{reason.trim()}
                </span>
              )}
            </div>
            <div className="max-h-40 overflow-auto divide-y divide-border/60">
              {previewItems.map(p => {
                const before = store[p.monthKey]?.[p.name]?.total ?? 0;
                const after = Number((before + p.amount).toFixed(2));
                const unknown = allNames.length > 0 && !allNames.includes(p.name);
                return (
                  <div key={`${p.monthKey}-${p.name}`} className="flex items-center gap-3 px-2 py-1 text-xs">
                    <span className="w-20 shrink-0 text-muted-foreground">{p.monthKey}</span>
                    <span className="w-24 shrink-0 font-medium">
                      {p.name}
                      {unknown && <span className="ml-1 text-2xs text-warning">未匹配</span>}
                    </span>
                    <span className="text-destructive tabular-nums">+{p.amount.toFixed(2)}</span>
                    <span className="text-muted-foreground">
                      累积 {before.toFixed(2)} → <span className="text-foreground font-medium">{after.toFixed(2)}</span>
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {unknownNames.length > 0 && (
          <p className="text-2xs text-warning">
            以下姓名未在当前人员信息中匹配到：{unknownNames.join('、')}。仍会累积扣除，请确认姓名无误。
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleApply} disabled={validLines.length === 0}>
            <Wand2 className="size-4 mr-1" /> {mode === 'form' ? '确认录入' : '解析并累积'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
