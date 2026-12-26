import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { useAppData } from '@/components/Layout';
import {
  calcDailyOutput,
  type IFinishedProductRecord,
} from '@/data/personnel';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Combobox } from '@/components/ui/combobox';
import {
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Plus, Trash2, Download, Upload, Warehouse, Save, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';
import { handleCellKeyDown } from '@/utils/tableNavigation';

const YEAR_OPTIONS = [2024, 2025, 2026, 2027, 2028];
const MONTH_OPTIONS = Array.from({ length: 12 }, (_, i) => i + 1);
const STORAGE_KEY = 'finished_product_storage_data';

function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

/** 生成唯一ID */
function genId(): string {
  return `fp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// ==================== 智能导入辅助函数 ====================

/** 规范化文本：去空格、去单位、转小写 */
function normalizeText(text: unknown): string {
  return String(text || '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[（(].*?[)）]/g, '')
    .replace(/[*]/g, '')
    .toLowerCase();
}

/** 检测表头行：扫描前15行，返回最可能是表头的行索引 */
function detectHeaderRow(rows: unknown[][]): { index: number; row: unknown[] } | null {
  if (rows.length < 2) return null;

  const keywordPatterns = [
    /库房|仓库|库号|厂房/, /日期|时间|入库/, /菇|蘑|菌/,
    /产量|kg|千克|公斤/, /部门|科室|车间/,
  ];

  let bestIndex = -1;
  let bestScore = -Infinity;

  for (let i = 0; i < Math.min(15, rows.length); i++) {
    const row = rows[i];
    if (!row || row.length < 2) continue;

    const cells = row.map(c => String(c || '').trim()).filter(Boolean);
    if (cells.length === 0) continue;

    const fullText = cells.join(' ');
    let score = 0;

    keywordPatterns.forEach(p => {
      if (p.test(fullText)) score += 2;
    });

    cells.forEach(cell => {
      if (/菇|蘑|菌/.test(cell)) score += 3;
    });

    let numericCount = 0;
    let nonEmptyCount = 0;
    row.forEach(cell => {
      const s = String(cell || '').trim();
      if (!s) return;
      nonEmptyCount++;
      const num = Number(s);
      if (!isNaN(num) && String(num) === s) numericCount++;
    });
    if (nonEmptyCount > 0 && numericCount / nonEmptyCount > 0.5) {
      score -= 5;
    }

    if (nonEmptyCount < 2) score -= 10;
    score -= i * 0.1;

    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }

  if (bestIndex < 0) return null;
  return { index: bestIndex, row: rows[bestIndex] };
}

/** 解析Excel日期 */
function parseDateCell(cellValue: unknown, fallbackYear: number, fallbackMonth: number): string | null {
  if (cellValue == null || cellValue === '') return null;

  if (typeof cellValue === 'number' && cellValue > 1 && cellValue < 50000) {
    const excelEpoch = new Date(Date.UTC(1899, 11, 30));
    const date = new Date(excelEpoch.getTime() + cellValue * 24 * 60 * 60 * 1000);
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
  }

  const str = String(cellValue).trim();
  if (!str) return null;

  let m = str.match(/^(\d{4})[-\/年](\d{1,2})[-\/月](\d{1,2})[日]?$/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;

  m = str.match(/^(\d{1,2})[-\/月](\d{1,2})[日]?$/);
  if (m) return `${fallbackYear}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;

  m = str.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;

  m = str.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日?$/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;

  return null;
}

/** 解析数值 */
function parseNumberCell(cellValue: unknown): number {
  if (cellValue == null || cellValue === '') return 0;
  const num = Number(String(cellValue).trim());
  return isNaN(num) ? 0 : Number(num.toFixed(2));
}

export default function FinishedProductStorage() {
  const { mushroomConfig, numberConfig } = useAppData();

  const [year, setYear] = useState(2026);
  const [month, setMonth] = useState(7);
  const [dayInput, setDayInput] = useState('');
  const [records, setRecords] = useState<IFinishedProductRecord[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved);
    } catch { /* ignore */ }
    return [];
  });
  const [isAutoSaving, setIsAutoSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const mushroomTypes = useMemo(() => mushroomConfig.types, [mushroomConfig]);

  const day = useMemo(() => {
    const trimmed = dayInput.trim();
    if (trimmed === '') return null;
    const num = parseInt(trimmed, 10);
    if (isNaN(num) || num < 1 || num > getDaysInMonth(year, month)) return null;
    return num;
  }, [dayInput, year, month]);

  const dateStr = useMemo(
    () => day ? `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` : '',
    [year, month, day]
  );

  // 当月手动记录
  const monthRecords = useMemo(() => {
    const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;
    return records.filter((r) => r.date.startsWith(monthPrefix));
  }, [records, year, month]);

  // 当日显示记录
  const dayRecords = useMemo(() => {
    if (!dateStr) return [];
    return monthRecords.filter((r) => r.date === dateStr);
  }, [monthRecords, dateStr]);

  // 当月所有记录（按日期+库房号排序）
  const sortedMonthRecords = useMemo(() => {
    return [...monthRecords].sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return a.warehouseNumber.localeCompare(b.warehouseNumber);
    });
  }, [monthRecords]);

  /** 生成库房号下拉选项：优先使用 warehouseNumbers（库房间号设置+批量生成缓存） */
  const warehouseOptions = useMemo(() => {
    const options: { value: string; label: string }[] = [];
    const seen = new Set<string>();

    // 优先使用 warehouseNumbers（来自库房间号设置 + 批量生成缓存）
    numberConfig.warehouseNumbers.forEach((w) => {
      if (!seen.has(w)) {
        seen.add(w);
        options.push({
          value: w,
          label: w,
        });
      }
    });

    // 兼容旧数据：从 pairs 中补充
    numberConfig.pairs.forEach((p) => {
      if (!seen.has(p.warehouseNumber)) {
        seen.add(p.warehouseNumber);
        options.push({
          value: p.warehouseNumber,
          label: p.warehouseNumber,
        });
      }
    });

    return options;
  }, [numberConfig]);

  // 添加记录
  const handleAdd = useCallback(() => {
    if (!dateStr) {
      toast.warning('请先选择日期');
      return;
    }
    const emptyMushrooms: Record<string, number> = {};
    mushroomTypes.forEach((mt) => { emptyMushrooms[mt.id] = 0; });
    const newRecord: IFinishedProductRecord = {
      id: genId(),
      date: dateStr,
      warehouseNumber: '',
      mushrooms: emptyMushrooms,
      department: '生产部',
    };
    setRecords((prev) => [...prev, newRecord]);
  }, [dateStr, mushroomTypes]);

  // 修改库房号
  const handleWarehouseChange = useCallback((id: string, warehouseNumber: string) => {
    setRecords((prev) => prev.map((r) =>
      r.id === id ? { ...r, warehouseNumber } : r
    ));
  }, []);

  // 修改菇类产量
  const handleMushroomChange = useCallback((id: string, mushroomTypeId: string, value: number) => {
    setRecords((prev) => prev.map((r) =>
      r.id === id ? { ...r, mushrooms: { ...r.mushrooms, [mushroomTypeId]: value } } : r
    ));
  }, []);

  // 删除记录
  const handleDelete = useCallback((id: string) => {
    setRecords((prev) => prev.filter((r) => r.id !== id));
  }, []);

  // 自动保存（3s 防抖）
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => {
      setIsAutoSaving(true);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
      setTimeout(() => setIsAutoSaving(false), 600);
    }, 3000);
    return () => {
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, [records]);

  // 手动保存
  const handleSave = useCallback(() => {
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    setIsAutoSaving(true);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
    setTimeout(() => setIsAutoSaving(false), 600);
    toast.success('数据已保存');
  }, [records]);

  // 导入Excel（智能识别表头）
  const handleImport = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (evt) => {
        try {
          const data = evt.target?.result;
          const workbook = XLSX.read(data, { type: 'array' });
          const sheet = workbook.Sheets[workbook.SheetNames[0]];
          const rows: unknown[][] = XLSX.utils.sheet_to_json(sheet, { header: 1 });
          if (rows.length < 2) {
            toast.error('文件内容为空');
            if (fileInputRef.current) fileInputRef.current.value = '';
            return;
          }

          // 智能识别表头
          const headerInfo = detectHeaderRow(rows);
          if (!headerInfo) {
            toast.error('无法识别表头，请检查文件格式');
            if (fileInputRef.current) fileInputRef.current.value = '';
            return;
          }

          const headerRow = headerInfo.row;
          let warehouseCol = -1;
          let dateCol = -1;
          const mushroomMap = new Map<number, string>();

          for (let i = 0; i < headerRow.length; i++) {
            const rawText = String(headerRow[i] || '').trim();
            if (!rawText) continue;
            const normText = normalizeText(rawText);

            // 库房号列
            if (warehouseCol === -1 && /库房|仓库|库号|厂房/.test(rawText) && !/部门|车间/.test(rawText)) {
              warehouseCol = i;
              continue;
            }
            // 日期列
            if (dateCol === -1 && /日期|时间|入库/.test(rawText)) {
              dateCol = i;
              continue;
            }
            // 菇类列
            for (const mt of mushroomTypes) {
              if (mushroomMap.has(i)) break;
              if (normText.includes(mt.name.toLowerCase()) || normText.includes(mt.id.toLowerCase())) {
                mushroomMap.set(i, mt.id);
                break;
              }
              if (mt.name.toLowerCase().includes(normText) && normText.length >= 1) {
                mushroomMap.set(i, mt.id);
                break;
              }
            }
          }

          if (mushroomMap.size === 0) {
            toast.error('未找到菇类产量列，请检查表头是否包含菇类名称');
            if (fileInputRef.current) fileInputRef.current.value = '';
            return;
          }

          // 解析数据行
          const importedRecords: IFinishedProductRecord[] = [];
          const existingIds = new Set(records.map(r => `${r.warehouseNumber}_${r.date}`));
          const warehouseMap = new Map<string, string>();
          numberConfig.pairs.forEach(p => warehouseMap.set(p.warehouseNumber, p.warehouseNumber));
          numberConfig.warehouseNumbers.forEach(w => warehouseMap.set(w, w));

          for (let i = headerInfo.index + 1; i < rows.length; i++) {
            const row = rows[i];
            if (!row || row.length === 0) continue;

            // 仓库号
            let warehouseNumber = '';
            if (warehouseCol >= 0 && row[warehouseCol] != null) {
              warehouseNumber = String(row[warehouseCol]).trim();
            }
            if (!warehouseNumber || warehouseNumber === '0' || warehouseNumber === '-') continue;

            // 日期
            let date: string | null = null;
            if (dateCol >= 0 && row[dateCol] != null) {
              date = parseDateCell(row[dateCol], year, month);
            }
            if (!date) {
              const fallbackDate = `${year}-${String(month).padStart(2, '0')}`;
              date = `${fallbackDate}-01`;
            }

            // 跳过重复
            const recordKey = `${warehouseNumber}_${date}`;
            if (existingIds.has(recordKey)) continue;

            // 菇类产量
            const mushrooms: Record<string, number> = {};
            mushroomTypes.forEach(mt => { mushrooms[mt.id] = 0; });
            mushroomMap.forEach((mushroomId, colIndex) => {
              if (colIndex < row.length) {
                mushrooms[mushroomId] = parseNumberCell(row[colIndex]);
              }
            });

            const total = calcDailyOutput(mushrooms);
            if (total === 0) continue; // 跳过全空行

            const newRecord: IFinishedProductRecord = {
              id: genId(),
              date,
              warehouseNumber,
              mushrooms,
              department: '生产部',
            };
            importedRecords.push(newRecord);
            existingIds.add(recordKey);
          }

          if (importedRecords.length === 0) {
            toast.warning('未找到可导入的新数据（可能已存在或数据为空）');
          } else {
            setRecords(prev => [...prev, ...importedRecords]);
            toast.success(`成功导入 ${importedRecords.length} 条记录`);
          }
        } catch (err: any) {
          toast.error(`导入失败：${err?.message || '请检查文件格式'}`);
        }
        if (fileInputRef.current) fileInputRef.current.value = '';
      };
      reader.readAsArrayBuffer(file);
    },
    [records, mushroomTypes, year, month, numberConfig]
  );

  // 导出Excel（交叉表格式：库房号横向展开，日期纵向排列）
  const handleExport = useCallback(() => {
    const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;
    const allRecords = monthRecords;

    if (allRecords.length === 0) {
      toast.warning('当月暂无数据可导出');
      return;
    }

    // 收集所有库房号（按自然顺序排序）
    const warehouseSet = new Set<string>();
    allRecords.forEach((r) => {
      if (r.warehouseNumber) warehouseSet.add(r.warehouseNumber);
    });
    const warehouses = Array.from(warehouseSet).sort((a, b) => {
      // 尝试按数字排序，否则按字符串
      const na = parseInt(a, 10);
      const nb = parseInt(b, 10);
      if (!isNaN(na) && !isNaN(nb)) return na - nb;
      return a.localeCompare(b);
    });

    // 收集所有日期（按时间排序）
    const dateSet = new Set<string>();
    allRecords.forEach((r) => dateSet.add(r.date));
    const dates = Array.from(dateSet).sort();

    const mtCount = mushroomTypes.length;
    const colsPerWarehouse = mtCount + 1; // 各菇类 + 总入库量

    const wb = XLSX.utils.book_new();
    const wsData: (string | number)[][] = [];

    // === 第1行：库房号 | 1仓(合并) | 2仓(合并) | ... ===
    const row1: (string | number)[] = [];
    row1.push('库房号'); // A1
    row1.push('');       // B1（与 A1 合并）
    warehouses.forEach((wh) => {
      row1.push(wh);
      for (let i = 1; i < colsPerWarehouse; i++) row1.push('');
    });
    wsData.push(row1);

    // === 第2行：序号 | 入库日期 | A菇(kg) | B菇(kg) | C菇(kg) | 总入库量(kg) | ... ===
    const row2: (string | number)[] = ['序号', '入库日期'];
    warehouses.forEach(() => {
      mushroomTypes.forEach((mt) => row2.push(`${mt.name}(kg)`));
      row2.push('总入库量(kg)');
    });
    wsData.push(row2);

    // === 数据行 ===
    // 构建查询索引: key = warehouse_date
    const recordIndex = new Map<string, IFinishedProductRecord>();
    allRecords.forEach((r) => {
      recordIndex.set(`${r.warehouseNumber}_${r.date}`, r);
    });

    // 合计累积
    const grandTotals: Record<string, Record<string, number>> = {}; // warehouse -> { mushroomId: sum, total: sum }
    warehouses.forEach((wh) => {
      grandTotals[wh] = {};
      mushroomTypes.forEach((mt) => { grandTotals[wh][mt.id] = 0; });
      grandTotals[wh]['__total__'] = 0;
    });

    dates.forEach((date, idx) => {
      const dataRow: (string | number)[] = [idx + 1, date];
      warehouses.forEach((wh) => {
        const rec = recordIndex.get(`${wh}_${date}`);
        if (rec) {
          mushroomTypes.forEach((mt) => {
            const val = rec.mushrooms[mt.id] || 0;
            dataRow.push(val);
            grandTotals[wh][mt.id] += val;
          });
          const total = calcDailyOutput(rec.mushrooms);
          dataRow.push(total);
          grandTotals[wh]['__total__'] += total;
        } else {
          mushroomTypes.forEach(() => dataRow.push(0));
          dataRow.push(0);
        }
      });
      wsData.push(dataRow);
    });

    // === 合计行 ===
    const totalRow: (string | number)[] = ['合计', ''];
    warehouses.forEach((wh) => {
      mushroomTypes.forEach((mt) => {
        totalRow.push(Number(grandTotals[wh][mt.id].toFixed(2)));
      });
      totalRow.push(Number(grandTotals[wh]['__total__'].toFixed(2)));
    });
    wsData.push(totalRow);

    const ws = XLSX.utils.aoa_to_sheet(wsData);

    // === 合并单元格 ===
    const merges: XLSX.Range[] = [];
    // 第1行 A1:B1 合并（"库房号"）
    merges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: 1 } });
    // 第1行每个仓库名称合并
    warehouses.forEach((wh, wIdx) => {
      const startCol = 2 + wIdx * colsPerWarehouse;
      const endCol = startCol + colsPerWarehouse - 1;
      merges.push({ s: { r: 0, c: startCol }, e: { r: 0, c: endCol } });
    });
    // 第2行 A2:B2 合并（序号/入库日期也合并，与截图一致）
    // 实际上截图中第1行"库房号"跨2列，第2行才是序号和入库日期各自独立，不合并
    ws['!merges'] = merges;

    // === 列宽 ===
    const cols: { wch: number }[] = [
      { wch: 6 },  // 序号
      { wch: 14 }, // 入库日期
    ];
    warehouses.forEach(() => {
      mushroomTypes.forEach(() => cols.push({ wch: 10 }));
      cols.push({ wch: 12 }); // 总入库量
    });
    ws['!cols'] = cols;

    XLSX.utils.book_append_sheet(wb, ws, '成品入库');
    XLSX.writeFile(wb, `成品入库_${monthPrefix}.xlsx`);
    toast.success('导出成功');
  }, [monthRecords, mushroomTypes, year, month]);

  return (
    <div className="flex flex-col h-full bg-background">
      {/* 工具栏 */}
      <div className="shrink-0 border-b border-border bg-card px-4 py-3">
        <div className="flex items-center gap-2 flex-wrap">
          <h3 className="text-sm font-semibold text-foreground mr-1">成品入库</h3>

          <Select value={String(year)} onValueChange={(v) => { setYear(Number(v)); setDayInput(''); }}>
            <SelectTrigger className="w-[80px] h-7 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              {YEAR_OPTIONS.map((y) => <SelectItem key={y} value={String(y)} className="text-xs">{y}年</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={String(month)} onValueChange={(v) => { setMonth(Number(v)); setDayInput(''); }}>
            <SelectTrigger className="w-[70px] h-7 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              {MONTH_OPTIONS.map((m) => <SelectItem key={m} value={String(m)} className="text-xs">{m}月</SelectItem>)}
            </SelectContent>
          </Select>

          <div className="flex items-center gap-1">
            <span className="text-xs text-muted-foreground">日</span>
            <input
              type="number"
              min={1}
              max={getDaysInMonth(year, month)}
              value={dayInput}
              onChange={(e) => setDayInput(e.target.value)}
              placeholder="日期"
              className="w-20 h-7 px-2 text-xs border border-border rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          <span className={`text-xs px-2 py-0.5 rounded ${!day ? 'bg-info/10 text-info border border-info/25' : 'bg-success/10 text-success border border-success/25'}`}>
            {!day ? `${year}年${month}月（当月汇总，共 ${sortedMonthRecords.length} 条）` : dateStr}
          </span>

          <div className="flex-1" />

          {/* 自动保存状态 */}
          <span className={`text-xs px-2 py-0.5 rounded flex items-center gap-1 transition-colors ${isAutoSaving ? 'bg-warning/10 text-warning border border-warning/25' : 'bg-success/10 text-success border border-success/25'}`}>
            {isAutoSaving ? (
              <><Loader2 className="size-3 animate-spin" />自动保存中</>
            ) : (
              <><Save className="size-3" />已自动保存</>
            )}
          </span>

          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs gap-1"
            onClick={handleSave}
          >
            <Save className="size-3" />
            保存
          </Button>

          <label className="cursor-pointer">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls"
              onChange={handleImport}
              className="hidden"
            />
            <Button size="sm" variant="outline" className="h-7 text-xs gap-1" asChild>
              <span>
                <Upload className="size-3" />
                导入Excel
              </span>
            </Button>
          </label>

          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs gap-1"
            onClick={handleAdd}
            disabled={!day}
          >
            <Plus className="size-3" />
            新增入库
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs gap-1"
            onClick={handleExport}
            disabled={monthRecords.length === 0}
          >
            <Download className="size-3" />
            导出Excel
          </Button>
        </div>
      </div>

      {/* 表格 */}
      <ScrollArea className="flex-1">
        <div className="p-4">
          {!day && sortedMonthRecords.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-muted-foreground gap-3">
              <Warehouse className="size-12" />
              <p className="text-sm">当月暂无成品入库数据</p>
            </div>
          ) : day && dayRecords.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-muted-foreground gap-3">
              <Warehouse className="size-12" />
              <p className="text-sm">该日期暂无成品入库数据</p>
              <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={handleAdd}>
                <Plus className="size-3" />新增入库
              </Button>
            </div>
          ) : (
            <div className="border rounded-md overflow-hidden">
              <table className="w-full caption-bottom text-sm border-collapse">
                <TableHeader>
                  <TableRow className="bg-card">
                    <TableHead className="w-12 text-center">序号</TableHead>
                    <TableHead className="min-w-[120px] text-center">库房号</TableHead>
                    <TableHead className="min-w-[100px] text-center">入库日期</TableHead>
                    {mushroomTypes.map((mt) => (
                      <TableHead key={mt.id} className="min-w-[100px] text-center">{mt.name}(kg)</TableHead>
                    ))}
                    <TableHead className="min-w-[120px] text-center">总入库量(kg)</TableHead>
                    {day && <TableHead className="w-12 text-center">操作</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(day ? dayRecords : sortedMonthRecords).map((rec, idx) => {
                    const total = calcDailyOutput(rec.mushrooms);
                    return (
                      <TableRow key={rec.id} className="group">
                        <TableCell className="text-center">{idx + 1}</TableCell>
                        <TableCell className="text-center">
                          {day ? (
                            <Combobox
                              options={warehouseOptions}
                              value={rec.warehouseNumber || ''}
                              onValueChange={(v) => handleWarehouseChange(rec.id, v)}
                              placeholder="选择库房"
                              searchPlaceholder="搜索库房号..."
                              triggerClassName="w-40 h-7 text-xs mx-auto"
                              allowCustom
                            />
                          ) : (
                            <span className="text-xs">{rec.warehouseNumber || '-'}</span>
                          )}
                        </TableCell>
                        <TableCell className="text-center text-xs">{rec.date}</TableCell>
                        {mushroomTypes.map((mt) => (
                          <TableCell key={mt.id} className="text-center">
                            {day ? (
                              <input
                                type="number"
                                min="0" step="0.1"
                                value={rec.mushrooms[mt.id] || 0}
                                onChange={(e) => handleMushroomChange(rec.id, mt.id, Number(e.target.value))}
                                onKeyDown={(e) => handleCellKeyDown(e, (val) => handleMushroomChange(rec.id, mt.id, Number(val)))}
                                className="w-20 px-2 py-1 text-xs border rounded bg-background focus:outline-none focus:ring-1 focus:ring-ring text-center"
                              />
                            ) : (
                              <span className="text-xs">{rec.mushrooms[mt.id] || 0}</span>
                            )}
                          </TableCell>
                        ))}
                        <TableCell className="text-center font-medium">{total}</TableCell>
                        {day && (
                          <TableCell className="text-center">
                            <button
                              onClick={() => handleDelete(rec.id)}
                              className="p-1 text-muted-foreground hover:text-destructive transition-colors opacity-0 group-hover:opacity-100"
                              title="删除"
                            >
                              <Trash2 className="size-3" />
                            </button>
                          </TableCell>
                        )}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </table>
            </div>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}