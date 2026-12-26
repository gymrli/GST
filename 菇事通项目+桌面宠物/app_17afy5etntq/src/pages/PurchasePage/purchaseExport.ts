/**
 * 耗材申购：导出 Excel / 打印 A4 横向（2026-12-06 新增）
 *
 * 需求口径：
 *   - 按「归属申购」筛选导出或打印（生产耗材 / 劳保耗材 / 自定义类别）；
 *   - **每行都要带参考图片**，图片以缩略图嵌入；
 *   - A4 **横向**，页脚固定「制表：　　厂长审核：」。
 *
 * 打印走隐藏 iframe 方案（与项目实验室一致）：不调用 window.open，
 * 规避浏览器弹窗拦截与 Electron setWindowOpenHandler 的 deny。
 */

import { formatMoney, itemTotal, materialLabelOf, type IPurchaseItem } from '@/data/purchaseRequest';

export interface IPurchaseDocOptions {
  /** 单据标题，如「生产耗材申购计划」 */
  title: string;
  /** 副标题（可选，如「2026-12-06 打印」） */
  subtitle?: string;
}

/** 转义 HTML */
function esc(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function todayLabel(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 打印用 HTML（A4 横向） */
export function buildPurchasePrintHtml(items: IPurchaseItem[], opts: IPurchaseDocOptions): string {
  const total = items.reduce((s, it) => s + itemTotal(it), 0);
  const rows = items
    .map((it, i) => {
      const img = it.image
        ? `<img src="${it.image}" alt="" style="height:54px;max-width:96px;object-fit:contain;display:block;margin:0 auto;" />`
        : '<span style="color:#bbb;">—</span>';
      const link = it.link
        ? `<span style="word-break:break-all;font-size:9px;">${esc(it.link)}</span>`
        : '';
      return `<tr>
        <td class="c">${i + 1}</td>
        <td>${esc(it.name)}</td>
        <td>${esc(it.spec)}</td>
        <td class="r">${it.quantity || ''}</td>
        <td class="c">${esc(it.unit)}</td>
        <td class="r">${it.price ? formatMoney(it.price) : ''}</td>
        <td class="c img">${img}</td>
        <td class="r">${itemTotal(it) ? formatMoney(itemTotal(it)) : ''}</td>
        <td class="c">${esc(it.category)}</td>
        <td class="c">${esc(it.expectedDate)}</td>
        <td>${link}</td>
      </tr>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8" />
<title>${esc(opts.title)}</title>
<style>
  @page { size: A4 landscape; margin: 10mm 8mm 16mm 8mm; }
  * { box-sizing: border-box; }
  body { font-family: "Microsoft YaHei", "PingFang SC", SimSun, sans-serif; color: #000; margin: 0; }
  h1 { font-size: 17px; text-align: center; margin: 0 0 2px; letter-spacing: 2px; }
  .sub { text-align: center; font-size: 10px; color: #555; margin-bottom: 6px; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th, td { border: 1px solid #333; padding: 3px 4px; font-size: 10px; vertical-align: middle; }
  th { background: #eee; font-weight: 600; text-align: center; }
  td.c { text-align: center; }
  td.r { text-align: right; }
  td.img { padding: 2px; text-align: center; }
  tfoot td { font-weight: 600; }
  #footer { position: fixed; left: 0; right: 0; bottom: 0; font-size: 10px; padding: 0 4mm; }
  #footer span { margin-right: 60px; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
</style></head>
<body>
  <h1>${esc(opts.title)}</h1>
  <div class="sub">${esc(opts.subtitle || `打印日期：${todayLabel()}　共 ${items.length} 项`)}</div>
  <table>
    <colgroup>
      <col style="width:4%" /><col style="width:14%" /><col style="width:11%" />
      <col style="width:6%" /><col style="width:5%" /><col style="width:7%" />
      <col style="width:12%" /><col style="width:8%" /><col style="width:8%" />
      <col style="width:9%" /><col style="width:16%" />
    </colgroup>
    <thead>
      <tr>
        <th>序号</th><th>名称</th><th>规格</th><th>数量</th><th>单位</th><th>单价</th>
        <th>参考图片</th><th>总价</th><th>归属申购</th><th>期望到货</th><th>备用链接</th>
      </tr>
    </thead>
    <tbody>${rows || '<tr><td colspan="11" class="c" style="padding:16px;color:#888;">暂无数据</td></tr>'}</tbody>
    <tfoot>
      <tr>
        <td colspan="7" style="text-align:right;">合计</td>
        <td class="r">${formatMoney(total)}</td>
        <td colspan="3"></td>
      </tr>
    </tfoot>
  </table>
  <div id="footer">
    <span>制表：＿＿＿＿＿＿</span><span>厂长审核：＿＿＿＿＿＿</span>
  </div>
</body></html>`;
}

/** 隐藏 iframe 打印（失败抛出，由调用方提示） */
export function printPurchaseSheet(items: IPurchaseItem[], opts: IPurchaseDocOptions): void {
  const html = buildPurchasePrintHtml(items, opts);
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
  document.body.appendChild(iframe);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try {
      iframe.remove();
    } catch {
      /* ignore */
    }
  };

  const doc = iframe.contentDocument;
  if (!doc) {
    cleanup();
    throw new Error('当前环境不支持打印');
  }
  doc.open();
  doc.write(html);
  doc.close();

  let printed = false;
  const doPrint = () => {
    if (printed) return;
    printed = true;
    const w = iframe.contentWindow;
    if (!w) {
      cleanup();
      return;
    }
    try {
      w.addEventListener('afterprint', cleanup, { once: true });
      w.focus();
      w.print();
      setTimeout(cleanup, 60000);
    } catch {
      cleanup();
    }
  };

  // 等参考图片都解码完成再打印，否则首屏图片可能空白
  const imgs = Array.from(doc.images || []);
  const pending = imgs.filter((img) => !img.complete);
  if (pending.length === 0) {
    setTimeout(doPrint, 120);
  } else {
    let left = pending.length;
    const onDone = () => {
      left -= 1;
      if (left <= 0) setTimeout(doPrint, 120);
    };
    pending.forEach((img) => {
      img.addEventListener('load', onDone);
      img.addEventListener('error', onDone);
    });
    // 兜底：图片异常/超大时 6 秒后强制打印
    setTimeout(doPrint, 6000);
  }
}

/** 导出 Excel（A4 横向 + 图片嵌入） */
export async function exportPurchaseExcel(
  items: IPurchaseItem[],
  opts: IPurchaseDocOptions,
): Promise<void> {
  // exceljs 体积较大（约 0.9MB），改为点导出时才加载，避免打开页面就解析整个库
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  wb.creator = '菇事通';
  const ws = wb.addWorksheet('耗材申购', {
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.5, header: 0.2, footer: 0.2 },
    },
    views: [{ state: 'frozen', ySplit: 2 }],
  });

  const headers = ['序号', '名称', '规格', '数量', '单位', '单价', '参考图片', '总价', '归属申购', '期望到货', '备用链接'];
  const widths = [6, 26, 20, 10, 8, 10, 16, 12, 12, 14, 30];
  widths.forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });

  // 标题行
  ws.mergeCells(1, 1, 1, headers.length);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = opts.title;
  titleCell.font = { bold: true, size: 14 };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 26;

  // 表头
  const headerRow = ws.getRow(2);
  headers.forEach((h, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = h;
    cell.font = { bold: true, size: 10 };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFEFEF' } };
    cell.border = {
      top: { style: 'thin' }, left: { style: 'thin' },
      bottom: { style: 'thin' }, right: { style: 'thin' },
    };
  });

  const thinBorder = {
    top: { style: 'thin' as const }, left: { style: 'thin' as const },
    bottom: { style: 'thin' as const }, right: { style: 'thin' as const },
  };

  let rowIndex = 3;
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i];
    const row = ws.getRow(rowIndex);
    row.height = 46; // 给图片留高度
    const values: (string | number)[] = [
      i + 1,
      it.name,
      it.spec,
      it.quantity || '',
      it.unit,
      it.price || '',
      '', // 图片列占位
      itemTotal(it) || '',
      it.category,
      it.expectedDate,
      it.link,
    ];
    values.forEach((v, c) => {
      const cell = row.getCell(c + 1);
      cell.value = v;
      cell.border = thinBorder;
      cell.font = { size: 10 };
      cell.alignment = {
        horizontal: c === 1 || c === 2 || c === 10 ? 'left' : 'center',
        vertical: 'middle',
        wrapText: c === 1 || c === 2 || c === 10,
      };
      if (c === 7) cell.numFmt = '#,##0.00';
    });

    // 参考图片：等比缩放后居中插入（最大 90×40 px）
    if (it.image && /^data:image\//.test(it.image)) {
      try {
        const base64 = it.image.split(',')[1] || '';
        const ext = /^data:image\/png/i.test(it.image) ? 'png' : 'jpeg';
        const imageId = wb.addImage({ base64, extension: ext as 'png' | 'jpeg' });
        ws.addImage(imageId, {
          tl: { col: 6.15, row: rowIndex - 1 + 0.12 },
          ext: { width: 90, height: 42 },
          editAs: 'oneCell',
        });
      } catch {
        /* 图片损坏不影响导出主体 */
      }
    }
    rowIndex += 1;
  }

  // 合计行
  const total = items.reduce((s, it) => s + itemTotal(it), 0);
  const totalRow = ws.getRow(rowIndex);
  totalRow.getCell(1).value = '合计';
  ws.mergeCells(rowIndex, 1, rowIndex, 7);
  totalRow.getCell(1).alignment = { horizontal: 'right', vertical: 'middle' };
  totalRow.getCell(8).value = total;
  totalRow.getCell(8).numFmt = '#,##0.00';
  for (let c = 1; c <= headers.length; c += 1) {
    const cell = totalRow.getCell(c);
    cell.font = { bold: true, size: 10 };
    cell.border = thinBorder;
    cell.alignment = cell.alignment || { vertical: 'middle' };
  }

  // 页脚：制表 / 厂长审核
  ws.headerFooter.oddFooter = '&L制表：____________&R厂长审核：____________';

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${opts.title}_${todayLabel()}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** 默认单据标题：按归属申购生成「XX耗材申购计划」 */
export function defaultDocTitle(category: string | null): string {
  if (!category) return '耗材申购计划表';
  return `${materialLabelOf(category)}申购计划表`;
}
