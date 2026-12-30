/**
 * 工资条（微信扫码查看）弹窗（2026-12-24 新增）
 * ------------------------------------------------------------------
 * 流程：
 *   1. 在「总工资核算」页点「工资条」→ 选择本月工资条要展示的列（默认精选核心列）；
 *   2. 点「生成并发布」→ 服务端为每人生成随机口令，返回专属查询链接；
 *   3. 本弹窗把链接渲染成二维码：
 *        · 打印 / 导出 PDF：每人一张小卡片，可打印裁剪或发到微信群；
 *        · 导出链接表（Excel）：姓名 + 专属链接；
 *        · 复制全部链接：方便逐个粘贴发给员工；
 *   4. 员工微信扫码 → 打开 https://liyuancan.cn/payslip/?t=xxx →
 *      输入「姓名 + 手机号后 4 位」校验后查看本人工资条。
 *
 * 安全：只上传手机号后 4 位用于校验，不上传完整手机号 / 身份证；
 *       同月重新发布或撤销后，旧二维码立即失效。
 */
import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import * as XLSX from 'xlsx';
import { AlertTriangle, CheckCircle2, Copy, FileSpreadsheet, Printer, QrCode, RefreshCw, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { confirmAction } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import type { IEmployee } from '@/data/personnel';
import type { TotalWageRow } from './totalWageCalc';
import { COLUMN_GROUP_LABELS, PAYSLIP_GROUP_LABELS, formatMoney, type ITotalWageColumnDef, type PayslipGroup } from './wageColumns';
import {
  PAYSLIP_MASTER_URL,
  payslipApi,
  type IPayslipLine,
  type IPayslipLink,
  type IPayslipPublishPerson,
  type IPayslipBatch,
} from '@/services/payslip';

interface PayslipDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  year: number;
  month: number;
  /** 当月全部核算行（与表格同源） */
  rows: TotalWageRow[];
  /** 人员档案（取手机号后 4 位做校验） */
  employees: IEmployee[];
  /** 当前可见列（供选择工资条展示哪些列） */
  columns: ITotalWageColumnDef[];
}

/** 默认展示的核心列（出勤 + 工资；不含内部单价 / 性别 / 核算方式等管理口径） */
const DEFAULT_COL_IDS = [
  'pieceAttendDays',
  'totalAttendHours',
  'moveWage',
  'teamLeaderBonus',
  'fullAttendanceBonus',
  'pieceBonus',
  'holidayBonus',
  'perfDeduction',
  'monthlyPerfTotal',
  'pieceWage',
  'lingguTimedDays',
  'lingguTimedHours',
  'lingguAttendPay',
  'lingguTimedPay',
  'shuangbaoAttendDays',
  'shuangbaoAttendPay',
  'lingguTotalWage',
  'totalWage',
];

/** 按当前可见列筛出默认勾选列 */
function defaultColsOf(columns: ITotalWageColumnDef[]): string[] {
  const visible = new Set(columns.map(c => c.id as string));
  return DEFAULT_COL_IDS.filter(id => visible.has(id));
}

/** 工资条展示分组：出勤 / 计件信息 / 计件金额 / 其他工资 */
function payslipGroupOf(id: string): PayslipGroup {
  if (id === 'pieceAttendDays' || id === 'overtimeHours' || id === 'totalAttendHours' || id === 'hourlyRate') {
    return 'attendance';
  }
  if (id === 'monthlyPieceQty' || id === 'moveQuantity') {
    return 'pieceInfo';
  }
  if (id === 'pieceWage' || id === 'moveWage') {
    return 'pieceAmount';
  }
  return 'otherWage';
}

/** 生成每人二维码 dataURL 映射（token → dataURL） */
async function buildQrMap(list: IPayslipLink[]): Promise<Record<string, string>> {
  const map: Record<string, string> = {};
  await Promise.all(
    list.map(async (it) => {
      try {
        map[it.token] = await QRCode.toDataURL(it.url, { width: 260, margin: 1, errorCorrectionLevel: 'M' });
      } catch {
        /* 单张失败不影响其它人 */
      }
    }),
  );
  return map;
}

function escHtml(s: string): string {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function monthLabelOf(monthKey: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey);
  return m ? `${m[1]}年${parseInt(m[2], 10)}月` : monthKey;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 兜底 execCommand */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '0';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/** 打开打印窗口（每人一张卡片，可打印或另存为 PDF） */
function openPrintWindow(list: IPayslipLink[], qrMap: Record<string, string>, monthKey: string, title: string): boolean {
  const win = window.open('', '_blank', 'width=980,height=760');
  if (!win) return false;
  const monthLabel = monthLabelOf(monthKey);
  const cards = list
    .map((it) => {
      const dept = [it.department, it.position].filter(Boolean).join(' · ');
      const qr = qrMap[it.token] || '';
      return `
        <div class="card">
          <div class="brand">壹朵蘑菇 · ${escHtml(monthLabel)}工资条</div>
          <div class="name">${escHtml(it.name)}</div>
          <div class="dept">${escHtml(dept || ' ')}</div>
          ${qr ? `<img class="qr" src="${qr}" alt="二维码" />` : '<div class="qr empty">二维码生成中</div>'}
          <div class="tip">微信扫码 · 输入姓名 + 手机号后4位查看</div>
        </div>`;
    })
    .join('');
  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>${escHtml(title)} · 工资条二维码</title>
<style>
  @page { size: A4; margin: 8mm; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 8mm; font-family: "Microsoft YaHei", "PingFang SC", sans-serif; color: #1d2b24; background: #fff; }
  .bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
  .bar h1 { font-size: 16px; margin: 0; }
  .bar p { font-size: 12px; color: #666; margin: 4px 0 0; }
  .bar button { height: 34px; padding: 0 16px; border: 0; border-radius: 6px; background: #1f7a4d; color: #fff; font-size: 13px; cursor: pointer; }
  .grid { display: grid; grid-template-columns: repeat(3, 62mm); gap: 4mm; justify-content: flex-start; }
  .card { width: 62mm; height: 52mm; border: 1px dashed #aab8b0; border-radius: 3mm; padding: 2.6mm 3mm; display: flex; flex-direction: column; align-items: center; justify-content: flex-start; page-break-inside: avoid; break-inside: avoid; overflow: hidden; }
  .brand { font-size: 8px; color: #1f7a4d; letter-spacing: .5px; }
  .name { font-size: 14px; font-weight: 700; margin-top: 1mm; line-height: 1.2; }
  .dept { font-size: 8px; color: #667; margin-top: .6mm; max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .qr { width: 26mm; height: 26mm; margin-top: 1.4mm; display: block; }
  .qr.empty { border: 1px solid #ddd; font-size: 8px; color: #999; display: flex; align-items: center; justify-content: center; }
  .tip { font-size: 7px; color: #667; margin-top: 1mm; text-align: center; line-height: 1.3; }
  @media print {
    body { padding: 0; }
    .no-print { display: none !important; }
  }
</style>
</head>
<body>
  <div class="bar no-print">
    <div>
      <h1>${escHtml(title)} · 工资条二维码（共 ${list.length} 人）</h1>
      <p>点击右侧按钮打印；在打印窗口选择「另存为 PDF」即可导出电子版。每人一张，请勿混发。</p>
    </div>
    <button type="button" onclick="window.print()">打印 / 另存为 PDF</button>
  </div>
  <div class="grid">${cards}</div>
</body>
</html>`;
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
  setTimeout(() => {
    try {
      win.print();
    } catch {
      /* 用户可手动点打印 */
    }
  }, 500);
  return true;
}

/** 打开总二维码打印窗口（一张公告海报，可打印张贴或另存为 PDF 发群） */
function openMasterPrintWindow(qr: string): boolean {
  const win = window.open('', '_blank', 'width=760,height=860');
  if (!win) return false;
  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>工资条查询 · 总二维码</title>
<style>
  @page { size: A4; margin: 10mm; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 10mm; font-family: "Microsoft YaHei", "PingFang SC", sans-serif; color: #1d2b24; background: #fff; }
  .bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
  .bar p { font-size: 12px; color: #666; margin: 0; }
  .bar button { height: 34px; padding: 0 16px; border: 0; border-radius: 6px; background: #1f7a4d; color: #fff; font-size: 13px; cursor: pointer; }
  .sheet { width: 150mm; margin: 0 auto; border: 2px solid #1f7a4d; border-radius: 4mm; padding: 10mm 8mm; text-align: center; page-break-inside: avoid; break-inside: avoid; }
  .brand { font-size: 12px; color: #1f7a4d; letter-spacing: 2px; }
  .title { font-size: 26px; font-weight: 800; margin-top: 3mm; }
  .qr { width: 78mm; height: 78mm; margin: 6mm auto 0; display: block; }
  .steps { margin: 6mm auto 0; text-align: left; font-size: 15px; line-height: 2; max-width: 110mm; }
  .steps b { color: #16603b; }
  .tip { margin-top: 5mm; padding: 3mm 4mm; border-radius: 2.5mm; background: #fff8e6; border: 1px solid #f0d78c; color: #8a5a00; font-size: 13px; font-weight: 700; line-height: 1.6; }
  .foot { margin-top: 4mm; font-size: 11px; color: #667; line-height: 1.7; }
  @media print {
    body { padding: 0; }
    .no-print { display: none !important; }
  }
</style>
</head>
<body>
  <div class="bar no-print">
    <p>点击右侧按钮打印；在打印窗口选择「另存为 PDF」即可导出电子版。可张贴在车间公告栏或发到员工群。</p>
    <button type="button" onclick="window.print()">打印 / 另存为 PDF</button>
  </div>
  <div class="sheet">
    <div class="brand">壹朵蘑菇 办公系统</div>
    <div class="title">工资条查询</div>
    ${qr ? `<img class="qr" src="${qr}" alt="工资条查询二维码" />` : ''}
    <div class="steps">
      <div><b>1.</b> 微信扫一扫上方二维码</div>
      <div><b>2.</b> 输入本人「姓名 + 手机号后 4 位」</div>
      <div><b>3.</b> 查看最新下发月份的本人工资条</div>
    </div>
    <div class="tip">仅可查看本人工资条，请勿代查或转发他人信息。</div>
    <div class="foot">数据由壹朵蘑菇 办公系统生成，如有疑问请联系生产文员。</div>
  </div>
</body>
</html>`;
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
  setTimeout(() => {
    try {
      win.print();
    } catch {
      /* 用户可手动点打印 */
    }
  }, 500);
  return true;
}

export default function PayslipDialog({
  open,
  onOpenChange,
  year,
  month,
  rows,
  employees,
  columns,
}: PayslipDialogProps) {
  const monthKey = `${year}-${String(month).padStart(2, '0')}`;
  const monthLabel = `${year}年${month}月`;

  /** 可选列：出勤 + 工资（基础信息作为工资条表头，不放进明细） */
  const selectableColumns = useMemo(
    () => columns.filter(c => c.group === 'attendance' || c.group === 'wage'),
    [columns],
  );
  const groupedColumns = useMemo(() => {
    const map = new Map<string, ITotalWageColumnDef[]>();
    for (const c of selectableColumns) {
      const pg = payslipGroupOf(c.id as string);
      const list = map.get(pg) || [];
      list.push(c);
      map.set(pg, list);
    }
    return map;
  }, [selectableColumns]);

  const [selectedCols, setSelectedCols] = useState<string[]>([]);
  const [loadingBatch, setLoadingBatch] = useState(false);
  const [published, setPublished] = useState<IPayslipBatch | null>(null);
  const [qrMap, setQrMap] = useState<Record<string, string>>({});
  const [qrLoading, setQrLoading] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [masterQr, setMasterQr] = useState('');

  // 总二维码（临时使用）：打开弹窗生成一次
  useEffect(() => {
    if (!open) return;
    let alive = true;
    QRCode.toDataURL(PAYSLIP_MASTER_URL, { width: 320, margin: 1, errorCorrectionLevel: 'M' })
      .then((url) => {
        if (alive) setMasterQr(url);
      })
      .catch(() => {
        /* 失败时保留占位 */
      });
    return () => {
      alive = false;
    };
  }, [open]);

  // 打开弹窗 / 切月：重置并按已发布批次恢复列选择
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setSelectedCols(defaultColsOf(columns));
    setPublished(null);
    setQrMap({});
    setQrLoading(false);
    setPublishing(false);
    setRevoking(false);
    setLoadingBatch(true);

    payslipApi
      .getBatch(monthKey)
      .then((batch) => {
        if (!alive || !batch.published) return;
        setPublished(batch);
        // 已发布批次：按批次记录的列名恢复勾选，保证「重新生成」口径一致
        const labelToId = new Map(selectableColumns.map(c => [c.label, c.id as string]));
        const restored: string[] = [];
        for (const col of batch.columns || []) {
          const id = labelToId.get(col.label);
          if (id && !restored.includes(id)) restored.push(id);
        }
        if (restored.length > 0) setSelectedCols(restored);
        if (batch.list.length > 0) {
          setQrLoading(true);
          void buildQrMap(batch.list).then((m) => {
            if (!alive) return;
            setQrMap(m);
            setQrLoading(false);
          });
        }
      })
      .catch((err: any) => {
        if (alive) toast.error(err?.message || '读取本月工资条发布状态失败');
      })
      .finally(() => {
        if (alive) setLoadingBatch(false);
      });

    return () => {
      alive = false;
    };
    // 仅在打开 / 切月时加载；columns 变化不重置用户选择
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, monthKey]);

  /** 组装发布数据：匹配档案手机号后 4 位；无手机号的人跳过并提示 */
  const built = useMemo(() => {
    const empById = new Map<string, IEmployee>();
    const empByName = new Map<string, IEmployee>();
    for (const e of employees) {
      if (e.id) empById.set(e.id, e);
      const k = (e.name || '').trim();
      if (k && !empByName.has(k)) empByName.set(k, e);
    }
    const selectedSet = new Set(selectedCols);
    const cols = selectableColumns.filter(c => selectedSet.has(c.id as string));
    const items: IPayslipPublishPerson[] = [];
    const noPhone: string[] = [];

    for (const r of rows) {
      const name = (r.name || '').trim();
      if (!name) continue;
      const emp = empById.get(r.employeeId) || empByName.get(name);
      const digits = String(emp?.phone || '').replace(/\D/g, '');
      const tail = digits.length >= 4 ? digits.slice(-4) : '';
      if (tail.length !== 4) {
        noPhone.push(name);
        continue;
      }
      const lines: IPayslipLine[] = [];
      for (const col of cols) {
        const raw = col.get(r);
        const value = raw == null ? '' : String(raw).trim();
        if (!value || value === '-') continue;
        lines.push({ label: col.label, value, group: col.group });
      }
      items.push({
        employeeKey: emp?.id || r.employeeId || name,
        name,
        empNo: emp?.id || r.employeeId || '',
        department: r.department || emp?.department || '',
        position: r.position || emp?.position || '',
        phoneTail: tail,
        items: lines,
        total: formatMoney(r.totalWage),
      });
    }
    return { items, noPhone, cols };
  }, [rows, employees, selectableColumns, selectedCols]);

  const publishList = published?.list || [];

  const toggleCol = (id: string) => {
    setSelectedCols(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const handlePublish = async () => {
    if (publishing) return;
    if (built.cols.length === 0) {
      toast.error('请至少勾选一列要展示的内容');
      return;
    }
    if (built.items.length === 0) {
      toast.error('当前月份没有可生成工资条的人员（所有人员都缺少手机号）');
      return;
    }
    if (published?.published) {
      const ok = await confirmAction({
        title: '重新发布工资条',
        description: `「${monthLabel}」工资条已发布过。重新生成会换发新的二维码，之前发出的二维码将全部失效。`,
        confirmText: '继续发布',
        danger: true,
      });
      if (!ok) return;
    }
    setPublishing(true);
    try {
      const res = await payslipApi.publish({
        month: monthKey,
        title: `${monthLabel}工资条`,
        columns: built.cols.map(c => ({ label: c.label, group: c.group })),
        items: built.items,
      });
      const next: IPayslipBatch = {
        month: monthKey,
        published: true,
        title: res.title,
        columns: built.cols.map(c => ({ label: c.label, group: c.group })),
        itemCount: res.itemCount,
        createdBy: '',
        publishedAt: res.publishedAt,
        baseUrl: res.baseUrl,
        list: res.list,
      };
      setPublished(next);
      setQrMap({});
      setQrLoading(true);
      const map = await buildQrMap(res.list);
      setQrMap(map);
      setQrLoading(false);
      toast.success(`已生成 ${res.itemCount} 人的工资条二维码`);
      if (res.skipped && res.skipped.length > 0) {
        toast.warning(`有 ${res.skipped.length} 人因缺少手机号被跳过`);
      }
    } catch (err: any) {
      toast.error(err?.message || '发布失败，请稍后重试');
    } finally {
      setPublishing(false);
      setQrLoading(false);
    }
  };

  const handleRevoke = async () => {
    if (revoking) return;
    const ok = await confirmAction({
      title: '撤销工资条',
      description: `确定撤销「${monthLabel}」的工资条吗？`,
      impact: '撤销后所有已发出的二维码立即失效。',
      confirmText: '撤销',
      danger: true,
    });
    if (!ok) return;
    setRevoking(true);
    try {
      await payslipApi.revoke(monthKey);
      setPublished(null);
      setQrMap({});
      toast.success('已撤销本月工资条');
    } catch (err: any) {
      toast.error(err?.message || '撤销失败，请稍后重试');
    } finally {
      setRevoking(false);
    }
  };

  const handleCopyOne = async (it: IPayslipLink) => {
    const ok = await copyText(it.url);
    if (ok) toast.success(`已复制 ${it.name} 的工资条链接`);
    else toast.error('复制失败，请手动复制');
  };

  const handleCopyAll = async () => {
    if (publishList.length === 0) return;
    const text = publishList.map(it => `${it.name}\t${it.url}`).join('\n');
    const ok = await copyText(text);
    if (ok) toast.success(`已复制 ${publishList.length} 人的工资条链接`);
    else toast.error('复制失败，请手动复制');
  };

  const handleExportLinks = () => {
    if (publishList.length === 0) return;
    const aoa: string[][] = [
      ['序号', '姓名', '工号', '部门', '岗位', '核验方式', '工资条链接'],
      ...publishList.map((it, i) => [
        String(i + 1),
        it.name,
        it.empNo || '',
        it.department || '',
        it.position || '',
        '姓名 + 手机号后4位',
        it.url,
      ]),
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [{ wch: 6 }, { wch: 12 }, { wch: 14 }, { wch: 18 }, { wch: 16 }, { wch: 20 }, { wch: 72 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '工资条链接');
    XLSX.writeFile(wb, `${monthKey}工资条链接表.xlsx`);
    toast.success('已导出链接表');
  };

  const handlePrint = () => {
    if (publishList.length === 0) return;
    if (qrLoading) {
      toast.info('二维码生成中，请稍候…');
      return;
    }
    const ok = openPrintWindow(publishList, qrMap, monthKey, `${monthLabel}工资条`);
    if (!ok) toast.error('浏览器拦截了新窗口，请允许弹窗后重试');
  };

  const handlePrintMaster = () => {
    if (!masterQr) {
      toast.info('二维码生成中，请稍候…');
      return;
    }
    const ok = openMasterPrintWindow(masterQr);
    if (!ok) toast.error('浏览器拦截了新窗口，请允许弹窗后重试');
  };

  const handleCopyMaster = async () => {
    const ok = await copyText(PAYSLIP_MASTER_URL);
    if (ok) toast.success('已复制总二维码链接');
    else toast.error('复制失败，请手动复制');
  };

  const colPicker = (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium">工资条展示列</span>
        <span className="text-[11px] text-muted-foreground">已选 {built.cols.length} 列</span>
        <div className="flex-1" />
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-6 text-[11px] px-2"
          onClick={() => setSelectedCols(defaultColsOf(columns))}
        >
          恢复默认列
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-6 text-[11px] px-2"
          onClick={() => setSelectedCols(selectableColumns.map(c => c.id as string))}
        >
          全选
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-6 text-[11px] px-2"
          onClick={() => setSelectedCols([])}
        >
          清空
        </Button>
      </div>
      <div className="max-h-52 overflow-y-auto rounded-md border border-border p-2 space-y-2 bg-muted/20">
        {Array.from(groupedColumns.entries()).map(([group, cols]) => (
          <div key={group}>
            <div className="text-[11px] font-semibold text-muted-foreground mb-1">
              {PAYSLIP_GROUP_LABELS[group as PayslipGroup] || group}
            </div>
            <div className="flex flex-wrap gap-1">
              {cols.map((col) => {
                const id = col.id as string;
                const checked = selectedCols.includes(id);
                return (
                  <label
                    key={id}
                    className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] cursor-pointer select-none ${
                      checked
                        ? 'border-primary/40 bg-primary/10 text-primary'
                        : 'border-border bg-background text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <input
                      type="checkbox"
                      name={`payslip-col-${id}`}
                      className="size-3 accent-primary"
                      checked={checked}
                      onChange={() => toggleCol(id)}
                    />
                    {col.label}
                  </label>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );

  const publishButton = (
    <Button
      size="sm"
      className="h-8 text-xs"
      disabled={publishing || loadingBatch || built.items.length === 0 || built.cols.length === 0}
      onClick={handlePublish}
      title={
        built.items.length === 0
          ? '当前没有可生成工资条的人员'
          : published?.published
            ? '重新发布将换发新二维码，旧二维码失效'
            : '发布后为每人生成专属二维码'
      }
    >
      {publishing ? (
        <>
          <RefreshCw className="size-3.5 mr-1 animate-spin" /> 正在生成…
        </>
      ) : (
        <>
          <QrCode className="size-3.5 mr-1" />
          {published?.published ? '重新生成并发布（旧二维码失效）' : `生成并发布（${built.items.length} 人）`}
        </>
      )}
    </Button>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[880px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-1.5 text-sm">
            <QrCode className="size-4" /> 工资条（微信扫码查看）
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-3 text-xs">
          <div className="rounded-md border border-border bg-muted/30 px-3 py-2 leading-relaxed text-muted-foreground">
            <div className="font-medium text-foreground mb-1">
              {monthLabel} · 当前范围 {built.items.length} 人
              {built.noPhone.length > 0 ? `（另有 ${built.noPhone.length} 人缺少手机号，无法生成）` : ''}
            </div>
            <div>
              生成后每人一个专属二维码：员工用微信扫码，输入「姓名 + 手机号后 4 位」即可查看本人工资条。
              不发短信、不调用钉钉付费接口、零费用；二维码可打印裁剪发放，也可复制链接逐个发送。
            </div>
          </div>

          {built.noPhone.length > 0 && (
            <div className="flex items-start gap-1.5 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-[11px] text-warning">
              <AlertTriangle className="size-3.5 shrink-0 mt-0.5" />
              <div>
                以下人员档案里没有手机号（至少需要手机号后 4 位校验），本次不会生成工资条：
                <span className="font-medium"> {built.noPhone.join('、')}</span>
                <div className="text-muted-foreground mt-0.5">请先在「人员信息」中补录手机号后再重新生成。</div>
              </div>
            </div>
          )}

          {/* 总二维码（临时使用）：不区分个人，凭姓名 + 手机后 4 位查最新下发月份 */}
          <div className="rounded-md border border-border bg-background px-3 py-2">
            <div className="flex items-center gap-3">
              {masterQr ? (
                <img
                  src={masterQr}
                  alt="工资条总二维码"
                  className="w-24 h-24 rounded border border-border shrink-0"
                />
              ) : (
                <div className="w-24 h-24 rounded border border-border bg-muted animate-pulse flex items-center justify-center text-[10px] text-muted-foreground shrink-0">
                  生成中…
                </div>
              )}
              <div className="flex-1 min-w-0 space-y-1">
                <div className="font-medium">
                  总二维码（临时使用）
                  <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">
                    不区分个人 · 查最新下发月份
                  </span>
                </div>
                <div className="text-[11px] text-muted-foreground leading-relaxed">
                  员工用微信扫码后，输入「姓名 + 手机号后 4 位」，即可查看最新下发月份的本人工资条。
                  适合临时集中发放；长期正式发放建议使用下方每人专属二维码。
                </div>
                <div className="text-[10px] text-muted-foreground break-all">链接：{PAYSLIP_MASTER_URL}</div>
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-[11px]"
                    onClick={handlePrintMaster}
                    disabled={!masterQr}
                  >
                    <Printer className="size-3 mr-1" /> 打印 / 导出 PDF
                  </Button>
                  <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={handleCopyMaster}>
                    <Copy className="size-3 mr-1" /> 复制链接
                  </Button>
                </div>
              </div>
            </div>
          </div>

          {loadingBatch ? (
            <div className="py-8 text-center text-muted-foreground">正在读取本月工资条状态…</div>
          ) : published?.published ? (
            <>
              <div className="flex flex-wrap items-center gap-2 rounded-md border border-primary/25 bg-primary/5 px-3 py-2">
                <CheckCircle2 className="size-4 text-primary shrink-0" />
                <span className="font-medium text-primary">
                  {monthLabel}已发布 · {published.itemCount} 人
                </span>
                <span className="text-[11px] text-muted-foreground">
                  {published.publishedAt
                    ? `更新时间 ${new Date(published.publishedAt).toLocaleString('zh-CN', { hour12: false })}`
                    : ''}
                </span>
                <div className="flex-1" />
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-[11px] border-destructive/30 text-destructive hover:bg-destructive/10"
                  disabled={revoking}
                  onClick={handleRevoke}
                  title="撤销后所有已发出的二维码立即失效"
                >
                  <Trash2 className="size-3 mr-1" /> {revoking ? '撤销中…' : '撤销本月发布'}
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" className="h-8 text-xs" onClick={handlePrint} disabled={qrLoading}>
                  <Printer className="size-3.5 mr-1" />
                  {qrLoading ? '二维码生成中…' : '打印 / 导出 PDF 二维码'}
                </Button>
                <Button size="sm" variant="outline" className="h-8 text-xs" onClick={handleExportLinks}>
                  <FileSpreadsheet className="size-3.5 mr-1" /> 导出链接表（Excel）
                </Button>
                <Button size="sm" variant="outline" className="h-8 text-xs" onClick={handleCopyAll}>
                  <Copy className="size-3.5 mr-1" /> 复制全部链接
                </Button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 max-h-[42vh] overflow-y-auto pr-1">
                {publishList.map((it) => {
                  const qr = qrMap[it.token];
                  const dept = [it.department, it.position].filter(Boolean).join(' · ');
                  return (
                    <div
                      key={it.token}
                      className="rounded-lg border border-border bg-background p-2 flex flex-col items-center gap-1"
                    >
                      <div className="text-xs font-semibold truncate w-full text-center" title={it.name}>
                        {it.name}
                      </div>
                      <div
                        className="text-[10px] text-muted-foreground truncate w-full text-center"
                        title={dept}
                      >
                        {dept || '\u00a0'}
                      </div>
                      {qr ? (
                        <img src={qr} alt={`${it.name} 的工资条二维码`} className="w-28 h-28 rounded" />
                      ) : (
                        <div className="w-28 h-28 rounded bg-muted animate-pulse flex items-center justify-center text-[10px] text-muted-foreground">
                          {qrLoading ? '生成中…' : '二维码缺失'}
                        </div>
                      )}
                      <button
                        type="button"
                        className="text-[10px] text-primary hover:underline inline-flex items-center gap-1"
                        onClick={() => handleCopyOne(it)}
                      >
                        <Copy className="size-2.5" /> 复制链接
                      </button>
                    </div>
                  );
                })}
              </div>

              <details className="rounded-md border border-border px-3 py-2">
                <summary className="cursor-pointer text-[11px] font-medium text-muted-foreground select-none">
                  调整工资条展示列 / 重新生成（旧二维码会失效）
                </summary>
                <div className="mt-2 space-y-2">
                  {colPicker}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-muted-foreground">
                      确认无误后再点右侧按钮；点「生成并发布」会要求二次确认。
                    </span>
                    {publishButton}
                  </div>
                </div>
              </details>
            </>
          ) : (
            <>
              {colPicker}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-muted-foreground">
                  提示：员工扫描后需输入「姓名 + 手机号后 4 位」，通过校验才会显示工资条。
                </span>
                {publishButton}
              </div>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
