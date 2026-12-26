/**
 * 借调核算数据服务（2026-09-25 新增功能模块一）
 *
 * 数据模型：
 *  - 一条借调记录 = 某日的一次借调（借出方 → 借用方），可含多名人员（一次添加多人）。
 *  - 用工总金额（单人单日金额，元）= 借用小时 × 小时单价（2026-09-29 口径调整，
 *    由手动填写改为自动计算）；适用于该条记录的全部人员。
 *  - 预览明细表按「人员 + 用工方」聚合：借用日期多日用「、」连接，用工总金额 = 各日金额之和。
 *
 * 持久化：localStorage（user 作用域），并登记进 userDataBackup BACKUP_ITEMS
 * （production_lending_records 登记为可合并业务数据；production_lending_settings 为设置项）。
 */
import { getUserScopedKey } from './userScopedStorage';

/** 单条借调记录 */
export interface ILendingRecord {
  id: string;
  /** 借用日期（年/月/日拆分存储，便于按月过滤与排序） */
  year: number;
  month: number;
  day: number;
  /** 借出方（当页全局设定，落库到每条记录便于历史追溯） */
  lender: string;
  /** 借用方（用工方） */
  borrower: string;
  /** 借用小时 */
  hours: number;
  /** 人员名单（一次添加多人） */
  members: string[];
  /** 用工总金额（单人单日金额 = 借用小时 × 小时单价，元）。
   *  2026-09-29 口径调整：由「手动填写」改为「小时 × 小时单价」自动计算；
   *  历史记录无 hourlyRate，amount 保留当时手动填写的值，展示/汇总逻辑不变。 */
  amount: number;
  /** 小时单价（元/小时），2026-09-29 新增；历史记录无此字段（展示为 —） */
  hourlyRate?: number;
}

/** 借调核算当页全局设定 */
export interface ILendingSettings {
  lender: string;
  borrower: string;
}

const RECORDS_KEY = 'production_lending_records';
const SETTINGS_KEY = 'production_lending_settings';

export function loadLendingRecords(): ILendingRecord[] {
  try {
    const raw = localStorage.getItem(getUserScopedKey(RECORDS_KEY));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r: any) => r && typeof r.id === 'string' && Array.isArray(r.members))
      .map((r: any) => ({
        id: String(r.id),
        year: Number(r.year) || new Date().getFullYear(),
        month: Number(r.month) || new Date().getMonth() + 1,
        day: Number(r.day) || 1,
        lender: String(r.lender ?? ''),
        borrower: String(r.borrower ?? ''),
        hours: Number(r.hours) || 0,
        members: (r.members as unknown[]).map(m => String(m)).filter(Boolean),
        amount: Number(r.amount) || 0,
        hourlyRate: r.hourlyRate != null && Number.isFinite(Number(r.hourlyRate)) ? Number(r.hourlyRate) : undefined,
      }));
  } catch {
    return [];
  }
}

export function saveLendingRecords(list: ILendingRecord[]): void {
  try {
    localStorage.setItem(getUserScopedKey(RECORDS_KEY), JSON.stringify(list));
  } catch { /* ignore */ }
}

export function loadLendingSettings(): ILendingSettings {
  try {
    const raw = localStorage.getItem(getUserScopedKey(SETTINGS_KEY));
    if (raw) {
      const parsed = JSON.parse(raw);
      return { lender: String(parsed?.lender ?? ''), borrower: String(parsed?.borrower ?? '') };
    }
  } catch { /* ignore */ }
  return { lender: '', borrower: '' };
}

export function saveLendingSettings(s: ILendingSettings): void {
  try {
    localStorage.setItem(getUserScopedKey(SETTINGS_KEY), JSON.stringify(s));
  } catch { /* ignore */ }
}

/** 预览明细行：按「人员 + 用工方」聚合 */
export interface ILendingPreviewRow {
  name: string;
  borrower: string;
  /** 借用日期列表（升序，格式 M月D日） */
  dates: string[];
  /** 合计金额 = 各日用工金额之和 */
  totalAmount: number;
  /** 合计借用小时 */
  totalHours: number;
}

/** 按人聚合预览明细（纯函数） */
export function buildLendingPreview(records: ILendingRecord[]): ILendingPreviewRow[] {
  const map = new Map<string, ILendingPreviewRow>();
  for (const r of records) {
    for (const name of r.members) {
      const key = `${name}__${r.borrower}`;
      if (!map.has(key)) {
        map.set(key, { name, borrower: r.borrower, dates: [], totalAmount: 0, totalHours: 0 });
      }
      const row = map.get(key)!;
      row.dates.push(`${r.month}月${r.day}日`);
      row.totalAmount += r.amount;
      row.totalHours += r.hours;
    }
  }
  return Array.from(map.values())
    .map(r => ({
      ...r,
      totalAmount: Number(r.totalAmount.toFixed(2)),
      totalHours: Number(r.totalHours.toFixed(1)),
      dates: r.dates.sort((a, b) => {
        const pa = a.match(/(\d+)月(\d+)日/);
        const pb = b.match(/(\d+)月(\d+)日/);
        return pa && pb ? (Number(pa[1]) - Number(pb[1])) || (Number(pa[2]) - Number(pb[2])) : 0;
      }),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh'));
}
