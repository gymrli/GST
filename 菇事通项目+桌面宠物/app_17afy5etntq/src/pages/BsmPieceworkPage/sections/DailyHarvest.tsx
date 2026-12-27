/**
 * 页签① 每日采收（对应 Excel「每天采收数据」）
 *
 * 以「一天 × 全员 × 品种」为单位录入：
 *   - 顶部日期条（◀ 日期 ▶ / 今天）+ 当日汇总 + 导入 / 粘贴 / 复制昨日 / 清空当日；
 *   - 表格行 = 在职在前（组别→姓名升序）→ 当月离职（名字标红）→ 更早离职且有当月记录者（只读，查历史）；
 *   - 底部合计行（各品种当日合计 / 当日总产量 / 计件金额）。
 * 写回：`bsm_piecework_records`（IndexedDB，防抖落盘）。
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Copy,
  FileSpreadsheet,
  Search,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';
import { confirmAction } from '@/components/ConfirmDialog';
import { ColumnSettingsPopover } from '@/components/ColumnSettingsPopover';
import { ReadOnlyGate } from '@/components/ReadOnlyGate';
import { Input } from '@/components/ui/input';
import { useChunkedVisibleCount } from '@/hooks/useChunkedVisibleCount';
import { usePermission } from '@/hooks/usePermission';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { monthDays, sumDayByRate, toYmd, type BsmRowScope } from '@/services/bsmPieceworkCalc';
import { resolveNewHireInfo, type BsmNewHireStage } from '@/services/bsmNewHirePolicy';
import {
  parseBsmHarvestPaste,
  parseBsmHarvestWorkbook,
  type IBsmHarvestImportResult,
} from '@/services/bsmHarvestImport';
import { DEFAULT_BSM_RATES, type IBsmPieceRate } from '@/data/bsmPiecework';
import type { IBsmPieceworkDataApi } from '../useBsmPieceworkData';

interface Props {
  data: IBsmPieceworkDataApi;
  tick: number;
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function weekdayOf(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || '');
  if (!m) return '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? '' : WEEKDAYS[d.getDay()];
}

function shortDate(ymd: string): string {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(ymd || '');
  return m ? `${Number(m[1])}-${Number(m[2])}` : ymd;
}

function fmt2(n: number): string {
  return Number.isFinite(n) ? n.toFixed(2) : '0.00';
}

/** 品种默认名（用于「恢复默认名」与「是否已改名」判断） */
function defaultRateName(id: string): string {
  return DEFAULT_BSM_RATES.find((r) => r.id === id)?.name || '';
}

/** 表头设置里的「单价」输入：本地文本 + 失焦/回车提交（避免输入「0.」被吞小数点） */
function RatePriceInput({ value, onCommit }: { value: number; onCommit: (n: number) => void }) {
  const [text, setText] = useState(() => (Number.isFinite(value) ? String(value) : ''));
  const textRef = useRef(text);
  textRef.current = text;
  useEffect(() => {
    if (Number(textRef.current) !== value) setText(Number.isFinite(value) ? String(value) : '');
  }, [value]);
  const commit = () => {
    const n = Number(text);
    const safe = Number.isFinite(n) ? n : 0;
    setText(String(safe));
    onCommit(safe);
  };
  return (
    <Input
      type="number"
      inputMode="decimal"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
      }}
      className="h-7 w-20 text-xs text-right tabular-nums px-1.5"
    />
  );
}

export default function DailyHarvest({ data, tick }: Props) {
  const { month, params, records, workerRows, groupByEmployee, newHirePolicy, newHireOverrides } = data;
  const days = useMemo(() => monthDays(month), [month]);

  // 姓名检索：按姓名包含匹配（去首尾空格，忽略大小写），不改变当日合计口径
  const [keyword, setKeyword] = useState('');
  const kw = keyword.trim().toLowerCase();
  const filteredRows = useMemo(
    () => (kw ? workerRows.filter((r) => String(r.emp.name || '').toLowerCase().includes(kw)) : workerRows),
    [workerRows, kw],
  );
  /** 粘贴 / 导入的姓名匹配池：含当月离职与「之前的离职」，保证历史月份可导入、可查询 */
  const matchPool = useMemo(() => workerRows.map((r) => r.emp), [workerRows]);

  // 选中日：默认落在「本月最近有数据的一天」，没有数据时落在今天（在本月）或月初；
  // 用户点过 ◀/▶/今天 之后以用户选择为准（dayInput）。
  const [dayInput, setDayInput] = useState('');
  const defaultDay = useMemo(() => {
    let latest = '';
    for (const r of records) {
      if (r.date && r.date.startsWith(month) && r.date > latest) latest = r.date;
    }
    if (latest) return latest;
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (today.startsWith(month)) return today;
    return days[0] || '';
  }, [records, month, days]);
  const day = dayInput && dayInput.startsWith(month) ? dayInput : defaultDay;

  const rateCols = useMemo(() => params.rates.filter((r) => r.enabled), [params.rates]);

  // 列设置（缺键=显示）：停用品种不显示；用户又可在「列设置」里临时隐藏某些品种列
  const visibleRateCols = useMemo(
    () => rateCols.filter((r) => data.colVisibility[r.id] !== false),
    [rateCols, data.colVisibility],
  );

  /** 当日：employeeId → quantities（引用稳定，便于行级 memo） */
  const qtyByEmp = useMemo(() => {
    const m = new Map<string, Record<string, number>>();
    for (const r of records) {
      if (r.date === day) m.set(r.employeeId, r.quantities);
    }
    return m;
  }, [records, day]);

  const daySummary = useMemo(
    () => sumDayByRate(records, day, params.rates),
    [records, day, params.rates, tick],
  );

  const recordedCount = qtyByEmp.size;
  const visible = useChunkedVisibleCount(filteredRows.length, 40, 60);

  // —— 稳定回调（用 ref 取最新值，避免每帧重建导致行级 memo 失效）——
  const dataRef = useRef(data);
  dataRef.current = data;
  const dayRef = useRef(day);
  dayRef.current = day;
  const qtyRef = useRef(qtyByEmp);
  qtyRef.current = qtyByEmp;

  const handleCell = useCallback((employeeId: string, rateId: string, raw: string) => {
    const cur = qtyRef.current.get(employeeId) || {};
    const n = Number(raw);
    const next: Record<string, number> = { ...cur };
    if (!Number.isFinite(n) || n <= 0) delete next[rateId];
    else next[rateId] = n;
    dataRef.current.setDayQuantities(dayRef.current, employeeId, next);
  }, []);

  /** 更新品种的名称 / 单价（「表头设置」里改，与「参数与班组」共用同一份 params） */
  const updateRate = useCallback((id: string, patch: Partial<IBsmPieceRate>) => {
    const cur = dataRef.current;
    cur.updateParams({
      ...cur.params,
      rates: cur.params.rates.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    });
  }, []);

  const stepDay = (delta: number) => {
    const idx = days.indexOf(day);
    const next = days[idx + delta];
    if (next) setDayInput(next);
  };

  const handleToday = () => {
    const d = new Date();
    const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (ymd.startsWith(month)) setDayInput(ymd);
    else toast.info('今天不在当前选择的月份内');
  };

  const handleCopyYesterday = () => {
    const idx = days.indexOf(day);
    const prev = days[idx - 1];
    if (!prev) {
      toast.info('已经是本月第一天，没有可复制的上一天');
      return;
    }
    const n = data.copyDay(prev, day);
    if (n > 0) toast.success(`已从 ${shortDate(prev)} 复制 ${n} 条记录`);
    else toast.info(`上一天（${shortDate(prev)}）没有可复制的记录，或当天已存在同人记录`);
  };

  const handleClearDay = async () => {
    if (recordedCount === 0) {
      toast.info('当天没有记录');
      return;
    }
    const ok = await confirmAction({
      title: `清空 ${shortDate(day)} 的全部采收记录？`,
      description: `将删除当天 ${recordedCount} 人的采收数据，删除后不可恢复。`,
      confirmText: '清空',
      danger: true,
    });
    if (!ok) return;
    const removed = data.clearDay(day);
    toast.success(`已清空 ${removed} 条记录`);
  };

  // —— 粘贴 / Excel 导入 ——
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [importPreview, setImportPreview] = useState<{ fileName: string; result: IBsmHarvestImportResult } | null>(null);

  const handlePasteApply = () => {
    const res = parseBsmHarvestPaste(pasteText, matchPool, visibleRateCols, day);
    if (res.records.length === 0) {
      toast.warning(
        res.unmatchedNames.length
          ? `未匹配到任何姓名：${res.unmatchedNames.slice(0, 5).join('、')}`
          : '没有可导入的数据',
      );
      return;
    }
    data.mergeRecords(res.records);
    setPasteOpen(false);
    setPasteText('');
    toast.success(
      `已写入 ${res.records.length} 人（${shortDate(day)}）` +
        (res.unmatchedNames.length ? `，未匹配 ${res.unmatchedNames.length} 个姓名` : ''),
    );
  };

  const handleFile = async (file: File) => {
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const result = parseBsmHarvestWorkbook(wb, matchPool, params.rates);
      setImportPreview({ fileName: file.name, result });
    } catch (err) {
      toast.error(`读取 Excel 失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleImportApply = () => {
    if (!importPreview || importPreview.result.error) return;
    data.mergeRecords(importPreview.result.records);
    toast.success(`已导入 ${importPreview.result.records.length} 条每日记录`);
    setImportPreview(null);
  };

  const canEdit = usePermission().canEdit('piecework');

  return (
    <div className="flex flex-col h-full">
      {/* 工具条 */}
      <div className="shrink-0 flex items-center gap-3 flex-wrap px-4 py-2 border-b border-border bg-card text-xs">
        {/* 姓名检索（统一放在左侧）：只影响列表显示，不改变当日合计口径 */}
        <div className="relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground pointer-events-none" />
          <Input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="姓名检索"
            aria-label="姓名检索"
            className="h-8 w-40 pl-7 pr-6 text-xs"
          />
          {keyword ? (
            <button
              type="button"
              onClick={() => setKeyword('')}
              title="清空检索"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 size-4 flex items-center justify-center rounded text-muted-foreground hover:text-foreground"
            >
              ×
            </button>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => stepDay(-1)}
            className="size-7 flex items-center justify-center rounded-md border border-border hover:bg-accent"
          >
            <ChevronLeft className="size-3.5" />
          </button>
          <span className="w-28 text-center font-medium text-foreground tabular-nums">
            {shortDate(day)} {weekdayOf(day)}
          </span>
          <button
            type="button"
            onClick={() => stepDay(1)}
            className="size-7 flex items-center justify-center rounded-md border border-border hover:bg-accent"
          >
            <ChevronRight className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={handleToday}
            className="h-7 px-2 text-2xs rounded-md border border-border hover:bg-accent"
          >
            今天
          </button>
        </div>
        <span className="text-muted-foreground">
          当日总产量 <b className="ml-1 text-foreground tabular-nums">{fmt2(daySummary.totalKg)}</b> kg
        </span>
        <span className="text-muted-foreground">
          计件金额 <b className="ml-1 text-foreground tabular-nums">{fmt2(daySummary.amount)}</b> 元
        </span>
        <span className="text-muted-foreground">
          已录 <b className="ml-1 text-foreground tabular-nums">{recordedCount}</b>/{workerRows.length} 人
        </span>
        {kw ? (
          <span className="text-2xs text-muted-foreground">筛选出 {filteredRows.length} 人</span>
        ) : null}
        <div className="ml-auto flex items-center gap-2">
          <ColumnSettingsPopover
            groups={[
              {
                title: '品种列（勾选显示 · ✎ 改表头名称）',
                items: rateCols.map((r) => ({
                  key: r.id,
                  label: r.name,
                  hint: `${r.price} 元/kg`,
                  renameKey: r.id,
                  renamed: r.name !== defaultRateName(r.id),
                })),
              },
            ]}
            value={data.colVisibility}
            onToggle={(key) => data.setColVisible(key, data.colVisibility[key] === false)}
            onReset={() => {
              for (const r of rateCols) data.setColVisible(r.id, true);
            }}
            onRename={(colKey, name) => {
              const next = name.trim() || defaultRateName(colKey);
              if (next) updateRate(colKey, { name: next });
            }}
            onResetNames={() => {
              data.updateParams({
                ...params,
                rates: params.rates.map((r) => {
                  const d = defaultRateName(r.id);
                  return d ? { ...r, name: d } : r;
                }),
              });
            }}
          >
            <div className="space-y-1.5">
              <div className="text-2xs font-medium text-muted-foreground">品种单价（元/kg）</div>
              {rateCols.map((r) => (
                <div key={r.id} className="flex items-center gap-2">
                  <span className="text-xs flex-1 truncate" title={r.name}>{r.name}</span>
                  <RatePriceInput
                    value={r.price}
                    onCommit={(v) => updateRate(r.id, { price: v })}
                  />
                </div>
              ))}
            </div>
          </ColumnSettingsPopover>
          <ReadOnlyGate areaKey="piecework" fallback={null}>
            <label className="inline-flex items-center gap-1 h-8 px-3 text-xs rounded-md border border-border bg-background hover:bg-accent cursor-pointer">
              <FileSpreadsheet className="size-3.5" /> 导入Excel
              <input
                type="file"
                accept=".xlsx,.xls"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleFile(f);
                  e.target.value = '';
                }}
              />
            </label>
            <button
              type="button"
              onClick={() => setPasteOpen(true)}
              className="inline-flex items-center gap-1 h-8 px-3 text-xs rounded-md border border-border bg-background hover:bg-accent"
            >
              <ClipboardPaste className="size-3.5" /> 粘贴
            </button>
            <button
              type="button"
              onClick={handleCopyYesterday}
              className="inline-flex items-center gap-1 h-8 px-3 text-xs rounded-md border border-border bg-background hover:bg-accent"
            >
              <Copy className="size-3.5" /> 复制昨日
            </button>
            <button
              type="button"
              onClick={() => void handleClearDay()}
              className="inline-flex items-center gap-1 h-8 px-3 text-xs rounded-md border border-border text-muted-foreground hover:text-destructive hover:border-destructive/40"
            >
              <Trash2 className="size-3.5" /> 清空当日
            </button>
          </ReadOnlyGate>
        </div>
      </div>

      {/* 表格 */}
      <div className="flex-1 overflow-auto">
        <table className="w-full text-xs border-separate border-spacing-0">
          <thead className="sticky top-0 z-10 text-muted-foreground">
            <tr className="bg-muted">
              <th className="sticky left-0 z-20 bg-muted px-2 py-1.5 text-left font-medium border-b border-border whitespace-nowrap">姓名</th>
              <th className="px-2 py-1.5 text-center font-medium border-b border-border">组别</th>
              {visibleRateCols.map((r) => (
                <th key={r.id} className="px-2 py-1.5 text-center font-medium border-b border-border whitespace-nowrap">
                  {r.name}
                  <span className="ml-1 text-2xs opacity-60">{r.price}</span>
                </th>
              ))}
              <th className="px-2 py-1.5 text-right font-medium border-b border-border whitespace-nowrap">今日总产量</th>
              <th className="px-2 py-1.5 text-right font-medium border-b border-border whitespace-nowrap">计件金额</th>
            </tr>
          </thead>
          <tbody>
            {filteredRows.slice(0, visible).map(({ emp, scope }) => (
              <HarvestRow
                key={emp.id}
                empId={emp.id}
                name={emp.name}
                groupNo={groupByEmployee[emp.id] || ''}
                newHireStage={resolveNewHireInfo(emp, day, {
                  settings: newHirePolicy,
                  override: newHireOverrides[emp.id],
                }).stage}
                scope={scope}
                resignDate={toYmd(emp.resignationDate || emp.absenceDate || '')}
                quantities={qtyByEmp.get(emp.id)}
                rateCols={visibleRateCols}
                rates={params.rates}
                readOnly={!canEdit || scope === 'history'}
                onCell={handleCell}
              />
            ))}
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={visibleRateCols.length + 5} className="px-2 py-10 text-center text-muted-foreground">
                  {kw ? `没有匹配「${keyword.trim()}」的采菇工` : '当月没有在职的双孢菇员工，请先在「人员信息」录入人员'}
                </td>
              </tr>
            ) : null}
          </tbody>
          <tfoot className="sticky bottom-0 z-10">
            <tr className="bg-muted text-xs font-medium">
              <td className="sticky left-0 z-20 bg-muted px-2 py-1.5 border-t border-border">合计</td>
              <td className="px-2 py-1.5 border-t border-border" />
              {visibleRateCols.map((r) => (
                <td key={r.id} className="px-2 py-1.5 border-t border-border text-right tabular-nums">
                  {daySummary.byRate[r.id] ? fmt2(daySummary.byRate[r.id]) : '—'}
                </td>
              ))}
              <td className="px-2 py-1.5 border-t border-border text-right tabular-nums">{fmt2(daySummary.totalKg)}</td>
              <td className="px-2 py-1.5 border-t border-border text-right tabular-nums">{fmt2(daySummary.amount)}</td>
            </tr>
          </tfoot>
        </table>
        {filteredRows.length > visible ? (
          <div className="px-4 py-2 text-2xs text-muted-foreground text-center">
            已渲染 {visible} / {filteredRows.length} 行（继续滚动自动加载）
          </div>
        ) : null}
      </div>

      {/* 粘贴弹窗 */}
      <Dialog open={pasteOpen} onOpenChange={setPasteOpen}>
        <DialogContent className="max-w-[720px]">
          <DialogHeader>
            <DialogTitle>粘贴当日采收数据</DialogTitle>
            <DialogDescription>
              从 Excel 复制多行（可含「姓名」列）后粘贴到下方，写入日期：{shortDate(day)}。
              列顺序需与当前显示的品种列一致：{visibleRateCols.map((r) => r.name).join(' / ')}
            </DialogDescription>
          </DialogHeader>
          <textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            rows={12}
            placeholder={'姓名\tA切\t230g\t…\n王海琼\t0\t82.17\t…'}
            className="w-full rounded-md border border-border bg-background p-2 text-xs font-mono"
          />
          <DialogFooter>
            <button
              type="button"
              onClick={() => setPasteOpen(false)}
              className="h-8 px-3 text-xs rounded-md border border-border bg-background hover:bg-accent"
            >
              取消
            </button>
            <button
              type="button"
              disabled={!pasteText.trim()}
              onClick={handlePasteApply}
              className="h-8 px-3 text-xs rounded-md bg-primary text-primary-foreground disabled:opacity-40"
            >
              写入当天
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 导入预览弹窗 */}
      <Dialog open={!!importPreview} onOpenChange={(open) => { if (!open) setImportPreview(null); }}>
        <DialogContent className="max-w-[960px]">
          <DialogHeader>
            <DialogTitle>导入预览{importPreview ? `：${importPreview.fileName}` : ''}</DialogTitle>
            <DialogDescription>
              仅解析「姓名 + 品种 + 日期」列，表尾「合计 / 入库 / 相差」行自动跳过；确认后按「人 + 日」覆盖合并。
            </DialogDescription>
          </DialogHeader>
          {importPreview ? (
            importPreview.result.error ? (
              <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
                {importPreview.result.error}
              </div>
            ) : (
              <div className="space-y-2 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-md border border-border p-2">
                    <div className="text-muted-foreground">识别到的日期</div>
                    <div className="text-foreground tabular-nums">
                      {importPreview.result.dates.length} 天
                      {importPreview.result.dates.length
                        ? `（${importPreview.result.dates[0]} ~ ${importPreview.result.dates[importPreview.result.dates.length - 1]}）`
                        : ''}
                    </div>
                  </div>
                  <div className="rounded-md border border-border p-2">
                    <div className="text-muted-foreground">可写入记录</div>
                    <div className="text-foreground tabular-nums">
                      {importPreview.result.records.length} 条 / {importPreview.result.cellCount} 格
                    </div>
                  </div>
                  <div className="rounded-md border border-border p-2">
                    <div className="text-muted-foreground">识别到的总产量</div>
                    <div className="text-foreground tabular-nums">{fmt2(importPreview.result.totalKg)} kg</div>
                  </div>
                  <div className="rounded-md border border-border p-2">
                    <div className="text-muted-foreground">跳过的列</div>
                    <div className="text-foreground tabular-nums">{importPreview.result.skippedColumns} 列</div>
                  </div>
                </div>
                {importPreview.result.unmatchedNames.length ? (
                  <div className="rounded-md border border-warning/30 bg-warning/10 p-2 text-warning">
                    未匹配姓名（{importPreview.result.unmatchedNames.length}）：
                    {importPreview.result.unmatchedNames.slice(0, 20).join('、')}
                    {importPreview.result.unmatchedNames.length > 20 ? ' …' : ''}
                  </div>
                ) : null}
              </div>
            )
          ) : null}
          <DialogFooter>
            <button
              type="button"
              onClick={() => setImportPreview(null)}
              className="h-8 px-3 text-xs rounded-md border border-border bg-background hover:bg-accent"
            >
              取消
            </button>
            <button
              type="button"
              disabled={!importPreview || !!importPreview.result.error || importPreview.result.records.length === 0}
              onClick={handleImportApply}
              className="h-8 px-3 text-xs rounded-md bg-primary text-primary-foreground disabled:opacity-40"
            >
              确认导入
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const EMPTY_QTY: Record<string, number> = {};

/** 单行（memo）：只有本人 quantities 变化才重渲染 */
const HarvestRow = memo(function HarvestRow({
  empId,
  name,
  groupNo,
  newHireStage,
  scope,
  resignDate,
  quantities,
  rateCols,
  rates,
  readOnly,
  onCell,
}: {
  empId: string;
  name: string;
  groupNo: string;
  /** 新人政策阶段（自动识别）：phase1=一期 phase2=二期 ended=已转正 none=不在政策内 */
  newHireStage: BsmNewHireStage;
  /** 行范围：active 在职 / resigned 当月离职（名字标红）/ history 之前的离职（只读） */
  scope: BsmRowScope;
  resignDate: string;
  quantities: Record<string, number> | undefined;
  rateCols: IBsmPieceRate[];
  rates: IBsmPieceRate[];
  readOnly: boolean;
  onCell: (empId: string, rateId: string, raw: string) => void;
}) {
  const q = quantities || EMPTY_QTY;
  let totalKg = 0;
  let amount = 0;
  for (const r of rates) {
    const kg = Number(q[r.id]) || 0;
    if (kg > 0) {
      totalKg += kg;
      amount += kg * r.price;
    }
  }
  return (
    <tr className="hover:bg-primary/[0.03]">
      <td
        className={`sticky left-0 z-[1] bg-card px-2 py-1 border-b border-border whitespace-nowrap ${
          scope === 'resigned'
            ? 'font-medium text-destructive'
            : scope === 'history'
              ? 'text-muted-foreground'
              : 'text-foreground'
        }`}
      >
        <span className="inline-flex items-center gap-1">
          {name}
          {scope === 'resigned' ? (
            <span
              className="text-2xs px-1 rounded bg-destructive/10 text-destructive border border-destructive/20"
              title={`当月离职（${resignDate || '日期未填'}），本月仍计算工资`}
            >
              离职
            </span>
          ) : null}
          {scope === 'history' ? (
            <span
              className="text-2xs px-1 rounded bg-muted text-muted-foreground border border-border"
              title="之前已离职 · 仅可查询历史采收数据（只读）"
            >
              历史
            </span>
          ) : null}
          {newHireStage === 'phase1' ? (
            <span
              className="text-2xs px-1 rounded bg-info/10 text-info border border-info/20"
              title="新人政策 · 一期（入职起 30 天内）"
            >
              一期
            </span>
          ) : null}
          {newHireStage === 'phase2' ? (
            <span
              className="text-2xs px-1 rounded bg-success/10 text-success border border-success/20"
              title="新人政策 · 二期（入职第 31 天起，至转正结束）"
            >
              二期
            </span>
          ) : null}
        </span>
      </td>
      <td className="px-2 py-1 border-b border-border text-center text-muted-foreground">{groupNo || '—'}</td>
      {rateCols.map((rate) => (
        <td key={rate.id} className="px-1 py-0.5 border-b border-border">
          {readOnly ? (
            <span className="block px-1.5 py-1 text-center tabular-nums text-foreground">
              {q[rate.id] ? q[rate.id].toFixed(2) : '—'}
            </span>
          ) : (
            <input
              // 失焦提交（受控数字框会在输入「82.」时把小数点吞掉）；
              // key 随外部值变化 → 复制昨日 / 清空 / 撤销后输入框自动刷新
              key={`${empId}_${rate.id}_${q[rate.id] ?? ''}`}
              type="number"
              inputMode="decimal"
              defaultValue={q[rate.id] ? String(q[rate.id]) : ''}
              onBlur={(e) => onCell(empId, rate.id, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
              className="w-full min-w-[64px] h-7 text-xs text-center tabular-nums bg-background border border-border rounded px-1 outline-none focus:ring-1 focus:ring-primary [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
          )}
        </td>
      ))}
      <td className="px-2 py-1 border-b border-border text-right tabular-nums text-foreground">
        {totalKg > 0 ? totalKg.toFixed(2) : '—'}
      </td>
      <td className="px-2 py-1 border-b border-border text-right tabular-nums text-foreground">
        {amount > 0 ? amount.toFixed(2) : '—'}
      </td>
    </tr>
  );
});

