/**
 * 扫码登记（壹朵蘑菇入职登记表）与人才库的桥接服务
 *
 * 背景（2026-10-18）：
 *   外部人员微信扫码填写后，数据只写入服务端 MySQL 的 person_registrations，
 *   人才库读的是本地 hrm_talent_data，两者原本没有通路，导致「扫码填写后
 *   人才库看不到人」。本模块负责：
 *     1. 拉取服务端登记记录（管理员接口）；
 *     2. 把「待处理」记录去重后写入人才库（本地持久化 + 现有同步链路）；
 *     3. 回写登记状态为 processed，避免重复导入。
 *
 * 去重规则：手机号优先；无手机号时用身份证号。
 * 同时会跳过「已在员工库」的人，避免已入职人员重复进人才库。
 */

import { getSessionToken } from '@/services/authService';
import { getServerBaseUrl } from '@/services/serverApi';
import { type ITalent } from '@/data/hrm';
import {
  loadTalents,
  saveTalents,
  loadEmployees,
  calculateGenderFromIdCard,
  calculateAgeFromIdCard,
} from '@/data/hrmService';
import { formatDateYmd } from '@/lib/dateFormat';

export interface RegisterItem {
  id: number;
  name: string;
  phone: string;
  idCard?: string;
  /** 年龄（2026-10-18 起登记表必填） */
  age?: number | null;
  address?: string;
  /** 简历附件原文件名（无附件为空） */
  resumeName?: string;
  /** 简历附件大小（字节） */
  resumeSize?: number;
  /** 是否带简历附件（MySQL 返回 0/1） */
  hasResume?: number | boolean;
  source?: string;
  status: 'pending' | 'processed' | 'ignored';
  createdAt: string;
  processedAt?: string | null;
}

export interface ImportResult {
  /** 新增进人才库的人数 */
  added: number;
  /** 因已存在（人才库/员工库）而跳过的人数 */
  skipped: number;
  /** 新加入人才库的姓名 */
  names: string[];
}

const apiUrl = (path: string) => `${getServerBaseUrl()}${path}`;

const authHeaders = (): Record<string, string> => {
  const token = getSessionToken() || '';
  return token ? { 'X-Session-Token': token } : {};
};

/** 拉取扫码登记记录（管理员） */
export async function fetchRegistrations(
  status: 'all' | 'pending' | 'processed' | 'ignored' = 'all',
  pageSize = 200
): Promise<RegisterItem[]> {
  const res = await fetch(
    apiUrl(`/api/public/admin/list?status=${status}&pageSize=${pageSize}`),
    { headers: authHeaders() }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.message || `HTTP ${res.status}`);
  }
  return (data.items || []) as RegisterItem[];
}

/** 更新登记记录状态 */
export async function setRegistrationStatus(
  id: number,
  status: 'pending' | 'processed' | 'ignored'
): Promise<void> {
  const res = await fetch(apiUrl(`/api/public/admin/${id}/status`), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ status }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.message || `HTTP ${res.status}`);
  }
}

/** 删除登记记录 */
export async function removeRegistration(id: number): Promise<void> {
  const res = await fetch(apiUrl(`/api/public/admin/${id}`), {
    method: 'DELETE',
    headers: authHeaders(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.message || `HTTP ${res.status}`);
  }
}

/**
 * 下载/查阅简历附件（2026-10-18）
 * 用 X-Session-Token 取 blob 后触发浏览器下载，避免把令牌暴露在 URL 里。
 */
export async function downloadRegistrationResume(item: RegisterItem): Promise<void> {
  const res = await fetch(apiUrl(`/api/public/admin/${item.id}/resume`), {
    headers: authHeaders(),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.message || `HTTP ${res.status}`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  // 优先用接口返回的文件名，其次用登记记录里的原文件名
  const disposition = res.headers.get('Content-Disposition') || '';
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  const plainMatch = /filename="?([^";]+)"?/i.exec(disposition);
  let name = item.resumeName || `简历_${item.name}.pdf`;
  if (utf8Match) {
    try { name = decodeURIComponent(utf8Match[1]); } catch { /* ignore */ }
  } else if (plainMatch) {
    try { name = decodeURIComponent(plainMatch[1]); } catch { name = plainMatch[1]; }
  }
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const normPhone = (v: string | undefined) => String(v || '').replace(/\s|-/g, '');
const normIdCard = (v: string | undefined) => String(v || '').trim().toUpperCase();

/** 由登记记录构造一条人才库记录 */
function toTalent(item: RegisterItem): ITalent {
  const idCard = normIdCard(item.idCard);
  const gender = (calculateGenderFromIdCard(idCard) || '男') as '男' | '女';
  // 2026-10-18：登记表年龄必填，优先用填写值；旧记录回退身份证推算
  const age = Number(item.age) > 0 ? Number(item.age) : (calculateAgeFromIdCard(idCard) || 0);
  const created = item.createdAt ? new Date(item.createdAt) : new Date();
  const resumeNote = item.resumeName ? `简历附件：${item.resumeName}（HRM扫码登记，可在扫码登记记录中下载）` : '';

  return {
    id: `tal_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: item.name,
    gender,
    phone: normPhone(item.phone),
    idCard,
    age,
    registerDate: formatDateYmd(created),
    handler: '扫码登记',
    hireDate: '',
    address: item.address || '',
    householdAddress: '',
    emergencyContact: '',
    emergencyPhone: '',
    resignStatus: '在职',
    remarks: resumeNote,
    isHired: false,
    department: '',
    position: '',
    supervisor: '',
    bankAccount: '',
    bankName: '',
    isRegularEmployee: false,
    regularizationDate: '',
    resignationProcessStatus: '未办理',
    employmentRecord: '',
    attendanceMachineStatus: '未录入',
    clockInStart: '',
    clockInEnd: '',
  };
}

/**
 * 把待处理登记批量转入人才库（同步执行，调用后立即落 localStorage）
 *
 * @param items 待导入的登记记录（一般传 pending 列表）
 * @returns 新增/跳过统计
 */
export function importRegistrationsToTalents(items: RegisterItem[]): ImportResult {
  const talents = loadTalents();
  const employees = loadEmployees();

  const talentPhones = new Set(talents.map((t) => normPhone(t.phone)).filter(Boolean));
  const talentIds = new Set(talents.map((t) => normIdCard(t.idCard)).filter(Boolean));
  const employeePhones = new Set(employees.map((e) => normPhone(e.phone)).filter(Boolean));
  const employeeIds = new Set(employees.map((e) => normIdCard(e.idCard)).filter(Boolean));

  let added = 0;
  let skipped = 0;
  const names: string[] = [];

  for (const item of items) {
    const phone = normPhone(item.phone);
    const idCard = normIdCard(item.idCard);

    // 无手机号无法建人才档案（后端本来就要求手机号，这里兜底）
    if (!phone) {
      skipped += 1;
      continue;
    }

    const exists =
      talentPhones.has(phone) ||
      (!!idCard && talentIds.has(idCard)) ||
      employeePhones.has(phone) ||
      (!!idCard && employeeIds.has(idCard));

    if (exists) {
      skipped += 1;
      continue;
    }

    const talent = toTalent(item);
    talents.push(talent);
    talentPhones.add(phone);
    if (idCard) talentIds.add(idCard);
    added += 1;
    names.push(talent.name);
  }

  if (added > 0) saveTalents(talents);
  return { added, skipped, names };
}

/**
 * 同步一次：拉 pending → 导入人才库 → 标记 processed
 *
 * 并发安全：导入前按手机号/身份证去重，即使多端同时同步也不会产生重复人才。
 * 标记状态失败不影响已导入的数据（下次同步会因去重而跳过）。
 */
export async function syncPendingRegistrations(): Promise<ImportResult> {
  const pending = await fetchRegistrations('pending');
  if (pending.length === 0) return { added: 0, skipped: 0, names: [] };

  const result = importRegistrationsToTalents(pending);

  // 并发标记为已处理，单条失败不阻塞（下次同步靠去重兜底）
  await Promise.allSettled(
    pending.map((it) => setRegistrationStatus(it.id, 'processed'))
  );

  return result;
}
