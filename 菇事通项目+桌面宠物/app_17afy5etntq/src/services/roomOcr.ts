/**
 * 生育室管理·文字识别解析服务（2026-09-27 新增）
 *
 * 解析「鹿茸菇三阶段搔菌」日报文本（图片 OCR 识别结果或手工粘贴文本），
 * 文字模板（用户 2026-09-27 提供）：
 *
 *   yyyy年mm月dd日鹿茸菇三阶段搔菌：        ← 日期识别为「入库日期」（年月日多格式兼容）
 *   总数量****袋
 *   入xxx号生育室****袋                      ← xxx号 = 生育室对应库房号；****袋 = 该库房入库数量
 *   污染报废***袋
 *   未接种报废***袋
 *   总报废***袋
 *   报废率**%
 *   移出位置
 *   **-**
 *   接种日期
 *   mm月dd日****袋培养周期**天               ← mm月dd日 = 入库批次对应的接种日期；
 *   mm月dd日****袋培养周期**天               ← ****袋 = 该接种日期对应的入库数量
 *   mm月dd日****袋培养周期**天
 *
 * 容错口径：
 *   - 复用 ocrService.normalizeOcrText 同款归一（全角→半角、中文标点→空格、常见误识别字符）；
 *   - 日期支持 yyyy年mm月dd日 / yyyy-mm-dd / yyyy.mm.dd / yyyy/mm/dd（年可省略时按当前年）；
 *   - 库房号行容忍「进入/入/移入 … 号生育室/库房/棚」+ 数字 + 袋；
 *   - 接种日期行容忍 OCR 噪声（培养周期数字缺失→null）。
 *
 * 库房号 → 房间下标映射（2026-10-07 编号更正后）：'101号'..'118号' → 下标 0..17、
 * '201号'..'218号' → 下标 18..35；兼容历史编号 '102号'..'137号' / '1号'..'36号'（仅当新编号未命中时兜底）。
 */

/** 单条接种日期解析结果 */
export interface IScratchInoculationLine {
  /** 月（1..12） */
  month: number;
  /** 日（1..31） */
  day: number;
  /** 展示原串（如 '6/11'，写入生育室卡接种日期输入框） */
  dateRaw: string;
  /** 对应该接种日期的入库数量（袋） */
  qty: number;
  /** 培养周期（天）；OCR 缺失为 null */
  cycleDays: number | null;
}

/** 搔菌日报解析结果 */
export interface IScratchReport {
  /** 入库日期（ISO yyyy-MM-dd）；未识别为 null */
  inStockDate: string | null;
  /** 总数量（袋）；未识别为 null */
  totalQty: number | null;
  /** 入库分配：库房号 → 数量（袋） */
  rooms: { roomNo: number; qty: number }[];
  /** 污染报废（袋） */
  scrapPollution: number | null;
  /** 未接种报废（袋） */
  scrapUninoculated: number | null;
  /** 总报废（袋） */
  scrapTotal: number | null;
  /** 报废率（原样字符串，如 '3.2%'） */
  scrapRate: string | null;
  /** 移出位置（原样字符串） */
  moveOutPosition: string | null;
  /** 接种日期行（按出现顺序） */
  inoculations: IScratchInoculationLine[];
}

/** 文本归一（与 ocrService.normalizeOcrText 同款规则，独立实现避免循环依赖） */
function normalizeText(text: string): string {
  return String(text ?? '')
    .replace(/[：﹕]/g, ':')
    .replace(/[＃]/g, '#')
    .replace(/[，、；;]/g, ' ')
    .replace(/[|｜]/g, ' ')
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[．。]/g, '.')
    .replace(/[—–－]/g, '-')
    .replace(/(?<=\d)[oO°](?=\d)/g, '0')
    .replace(/(?<=\d)[lI](?=\d)/g, '1')
    .replace(/[ \t]{2,}/g, ' ');
}

/** 解析日期 token（多格式）：返回 ISO yyyy-MM-dd 或 null */
export function parseFlexibleDate(raw: string): string | null {
  const s = normalizeText(raw).trim();
  if (!s) return null;
  // yyyy年mm月dd日 / yyyy-mm-dd / yyyy.mm.dd / yyyy/mm/dd
  let m = s.match(/(\d{4})\s*[年\-/.]\s*(\d{1,2})\s*[月\-/.]\s*(\d{1,2})/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (y >= 2000 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return null;
  }
  // mm月dd日（无年份）：补当前年
  m = s.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日?/);
  if (m) {
    const y = new Date().getFullYear();
    const mo = Number(m[1]);
    const d = Number(m[2]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  return null;
}

/**
 * 解析搔菌日报文本（图片 OCR 结果或手工粘贴文本）。
 * 解析失败的字段为 null/空数组，不抛错（预览界面逐项展示让用户确认）。
 */
export function parseScratchReport(text: string): IScratchReport {
  const normalized = normalizeText(text);
  const lines = normalized.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const joined = normalized.replace(/\s+/g, ' ');

  const out: IScratchReport = {
    inStockDate: null,
    totalQty: null,
    rooms: [],
    scrapPollution: null,
    scrapUninoculated: null,
    scrapTotal: null,
    scrapRate: null,
    moveOutPosition: null,
    inoculations: [],
  };

  // ---- 1. 入库日期：首条「yyyy年mm月dd日 … 搔菌」或全文首个 4 位年日期 ----
  const dateLine = lines.find((l) => /\d{4}\s*[年\-/.]\s*\d{1,2}/.test(l));
  if (dateLine) out.inStockDate = parseFlexibleDate(dateLine);
  if (!out.inStockDate) out.inStockDate = parseFlexibleDate(joined);

  // ---- 2. 总数量 ----
  const totalMatch = joined.match(/总\s*数\s*量\s*([0-9]+(?:\.[0-9]+)?)\s*袋/);
  if (totalMatch) out.totalQty = Number(totalMatch[1]);

  // ---- 3. 入库分配：入 xxx 号生育/库房 **** 袋（多行/同行多条均支持） ----
  const roomRe = /入\s*(\d{1,4})\s*号\s*(?:生育室|库房|棚|室)\s*([0-9]+(?:\.[0-9]+)?)\s*袋/g;
  let rm: RegExpExecArray | null;
  while ((rm = roomRe.exec(joined)) !== null) {
    const roomNo = Number(rm[1]);
    const qty = Number(rm[2]);
    if (Number.isFinite(roomNo) && Number.isFinite(qty) && qty > 0) {
      if (!out.rooms.some((r) => r.roomNo === roomNo)) {
        out.rooms.push({ roomNo, qty });
      }
    }
  }

  // ---- 4. 报废三项 + 报废率 ----
  const scrapP = joined.match(/污染\s*报废\s*([0-9]+(?:\.[0-9]+)?)\s*袋/);
  if (scrapP) out.scrapPollution = Number(scrapP[1]);
  const scrapU = joined.match(/未\s*接\s*种\s*报废\s*([0-9]+(?:\.[0-9]+)?)\s*袋/);
  if (scrapU) out.scrapUninoculated = Number(scrapU[1]);
  const scrapT = joined.match(/(?<![污未])总\s*报\s*废\s*([0-9]+(?:\.[0-9]+)?)\s*袋/);
  if (scrapT) out.scrapTotal = Number(scrapT[1]);
  const rate = joined.match(/报\s*废\s*率\s*([0-9]+(?:\.[0-9]+)?)\s*%?/);
  if (rate) out.scrapRate = `${rate[1]}%`;

  // ---- 5. 移出位置：标签后首个短 token（如 '102-103'） ----
  const moveIdx = joined.indexOf('移出位置');
  if (moveIdx >= 0) {
    const tail = joined.slice(moveIdx + 4, moveIdx + 60);
    const mv = tail.match(/([0-9]{1,4}\s*-\s*[0-9]{1,4})/);
    if (mv) out.moveOutPosition = mv[1].replace(/\s+/g, '');
  }

  // ---- 6. 接种日期行：mm月dd日****袋培养周期**天（接种日期标签之后的所有行） ----
  let inInocSection = false;
  for (const line of lines) {
    if (/接\s*种\s*日\s*期/.test(line)) {
      inInocSection = true;
      continue;
    }
    if (!inInocSection) continue;
    // 模板行：mm月dd日 ****袋 培养周期 ** 天（容忍字符间空格/OCR噪声）
    let m = line.match(
      /(\d{1,2})\s*月\s*(\d{1,2})\s*日?\s*([0-9]+(?:\.[0-9]+)?)\s*袋?\s*(?:培?\s*养?\s*周?\s*期?\s*([0-9]{1,2})\s*天?)?/,
    );
    // 兼容斜杠格式：m/d ****袋 培养周期 ** 天
    if (!m) {
      m = line.match(
        /(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*([0-9]+(?:\.[0-9]+)?)\s*袋?\s*(?:培?\s*养?\s*周?\s*期?\s*([0-9]{1,2})\s*天?)?/,
      );
    }
    if (!m) continue;
    const month = Number(m[1]);
    const day = Number(m[2]);
    const qty = Number(m[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31 || !(qty > 0)) continue;
    out.inoculations.push({
      month,
      day,
      dateRaw: `${month}/${day}`,
      qty,
      cycleDays: m[4] != null ? Number(m[4]) : null,
    });
    if (out.inoculations.length >= 3) break; // 生育室卡仅 3 个批次槽位
  }

  return out;
}

/**
 * 库房号 → 房间下标（0..35）；未命中返回 -1。
 * 优先按当前编号（101~118 → 下标 0..17；201~218 → 下标 18..35，2026-10-07 更正）；
 * 兼容历史编号兜底（102..137 → 下标 0..35；1..36 → 下标 0..35）。
 */
export function roomNoToIndex(roomNo: number): number {
  const n = Number(roomNo);
  if (!Number.isFinite(n)) return -1;
  if (n >= 101 && n <= 118) return n - 101;
  if (n >= 201 && n <= 218) return 18 + (n - 201);
  if (n >= 102 && n <= 137) return n - 102; // 历史编号（2026-09-27 方案）
  if (n >= 1 && n <= 36) return n - 1;       // 历史编号（更早方案）
  return -1;
}
