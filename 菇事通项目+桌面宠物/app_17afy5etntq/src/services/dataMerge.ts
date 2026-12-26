/**
 * 「下载数据」合并新增纯函数（2026-09-22 用户反馈修复）
 *
 * 背景（用户反馈）：下载数据时会**整体覆盖**本地已有数据，在本地新录入但尚未上传的数据
 * 会被服务器快照直接冲掉（「在原有的基础上不能进行新增数据」）。
 *
 * 修复口径（用户 2026-09-22 定案）：
 *   - 业务数据（人员/考勤/计件/阶段计件/库房/人工成本/每日装袋量等）→ **按主键合并、本地优先**：
 *     同主键保留本地版本，服务器独有记录追加到本地之后，绝不因下载丢失本地新增数据；
 *   - 设置项（岗位单价、每日默认产量、综合烘干率、采收组别、列显隐/自定义列、公式设置等）
 *     → 不参与合并，仍以服务器快照为准（避免本机旧配置污染其它设备）。
 *
 * 本模块为纯函数，无任何 IO，便于 QA 独立交叉验证（docs/qa-0922-merge-download.cjs）。
 */

/** 记录去重键（与 userDataBackup.mergeRecordArrays 既有约定保持一致，并补充库房号/年份） */
export function recordKeyOf(item: unknown): string {
  if (item === null || item === undefined) return `val:${String(item)}`;
  if (typeof item !== 'object') return `val:${String(item)}`;
  const obj = item as Record<string, unknown>;
  if (obj.id !== undefined && obj.id !== null) return `id:${String(obj.id)}`;
  if (obj.employeeId !== undefined) {
    return `ek:${String(obj.employeeId)}|${String(obj.date ?? '')}|${String(obj.groupId ?? '')}`;
  }
  // 生育室管理卡：以「生育室号」为主键
  if (obj.roomNo !== undefined && obj.roomNo !== null) return `room:${String(obj.roomNo)}`;
  // 每日装袋量等按年一条的数据：以「年」为主键
  if (obj.year !== undefined && obj.year !== null) return `year:${String(obj.year)}`;
  // 无稳定主键：退化为整条记录 JSON 去重（同内容不重复写入）
  return `raw:${JSON.stringify(obj)}`;
}

export interface ArrayMergeResult<T> {
  /** 合并结果：本地记录在前（保序），服务器独有记录按原顺序追加 */
  merged: T[];
  /** 服务器独有、被新增进来的记录数 */
  addedCount: number;
  /** 本地原有记录数 */
  keptLocalCount: number;
}

/**
 * 合并两条记录数组：**本地优先**
 *   - 同主键（id / employeeId|date|groupId / roomNo / year / JSON 全等）→ 保留本地版本；
 *   - 服务器独有主键 → 追加（这就是「在原有基础上新增数据」）；
 *   - 本地为空 → 全量取服务器；服务器为空 → 原样保留本地。
 */
export function mergeRecordArraysLocalFirst<T>(
  local: readonly T[] | null | undefined,
  remote: readonly T[] | null | undefined,
): ArrayMergeResult<T> {
  const localArr: readonly T[] = Array.isArray(local) ? local : [];
  const remoteArr: readonly T[] = Array.isArray(remote) ? remote : [];

  const merged: T[] = [...localArr];
  const seen = new Set<string>(localArr.map((it) => recordKeyOf(it)));
  let addedCount = 0;

  for (const item of remoteArr) {
    const key = recordKeyOf(item);
    if (seen.has(key)) continue; // 本地优先：同主键保留本地版本
    seen.add(key);
    merged.push(item);
    addedCount++;
  }

  return { merged, addedCount, keptLocalCount: localArr.length };
}

export interface MapMergeResult {
  /** 合并结果：服务器键为基础，本地同键覆盖（本地优先） */
  merged: Record<string, unknown>;
  /** 服务器独有、被新增进来的键数 */
  addedCount: number;
}

/**
 * 合并两个「键 → 值」映射（如人工成本月度录入 Record<'YYYY-MM', entry>）：**本地优先**
 * 同键保留本地值，服务器独有键追加。
 */
export function mergeKeyedMapsLocalFirst(local: unknown, remote: unknown): MapMergeResult {
  const l = toPlainMap(local);
  const r = toPlainMap(remote);
  const merged: Record<string, unknown> = { ...r, ...l };
  let addedCount = 0;
  for (const key of Object.keys(r)) {
    if (!(key in l)) addedCount++;
  }
  return { merged, addedCount };
}

function toPlainMap(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

export interface PayloadMergeResult {
  merged: unknown;
  addedCount: number;
  /** 采用的合并方式：数组 / 键值映射 / 无法合并时回退为服务器值 */
  mode: 'array' | 'map' | 'replace';
}

/**
 * 业务载荷合并总入口（数组 or 键值映射自动分派）
 *   - 服务器为数组 → 按主键合并（本地优先）；
 *   - 服务器为对象 → 按键合并（本地优先）；
 *   - 其它标量/空值 → 回退为服务器值（无法合并）。
 */
export function mergeBusinessPayload(localPayload: unknown, remotePayload: unknown): PayloadMergeResult {
  if (Array.isArray(remotePayload)) {
    const res = mergeRecordArraysLocalFirst<unknown>(
      Array.isArray(localPayload) ? localPayload : [],
      remotePayload,
    );
    return { merged: res.merged, addedCount: res.addedCount, mode: 'array' };
  }
  if (remotePayload && typeof remotePayload === 'object') {
    const res = mergeKeyedMapsLocalFirst(localPayload, remotePayload);
    return { merged: res.merged, addedCount: res.addedCount, mode: 'map' };
  }
  return { merged: remotePayload, addedCount: 0, mode: 'replace' };
}

// ==================== 上传「历史数据消除」风险检测（2026-09-22 用户需求） ====================

export interface UploadRiskItem {
  /** 服务器上存在、但本次上传快照中不存在（将被覆盖消除）的记录/键数 */
  missingCount: number;
  /** 被消除记录涉及的月份（'YYYY-MM'，升序去重；无法判定月份的记录不列入） */
  missingMonths: string[];
}

/** 从记录中尽力提取月份（year/month 数值字段或 YYYY-MM 开头的日期字符串字段） */
function monthOfRecord(item: unknown): string {
  if (!item || typeof item !== 'object') return '';
  const obj = item as Record<string, unknown>;
  if (typeof obj.year === 'number' && typeof obj.month === 'number') {
    return `${obj.year}-${String(obj.month).padStart(2, '0')}`;
  }
  const dateFields = ['date', 'scratchDate', 'harvestDate', 'inStockDate', 'outDate', 'hireDate', 'resignationDate'];
  for (const field of dateFields) {
    const value = obj[field];
    if (typeof value === 'string' && /^\d{4}-\d{2}/.test(value)) return value.slice(0, 7);
  }
  return '';
}

/** 键值映射键的前缀（与记录主键空间隔离，避免误判） */
const MAP_KEY_PREFIX = 'key:';

/**
 * 计算「本次上传将覆盖消除多少服务器数据」
 *
 * 口径：以本地快照的主键集合为基准，统计服务器快照中**本地已不存在**的记录/键——
 * 这些数据在本次上传后被服务器「最新快照」视图抹除，即用户所说「跨月数据被覆盖/消除」。
 * 无法消除的情况（本地全量包含服务器）返回 0。
 */
export function computeEliminatedRisk(localPayload: unknown, serverPayload: unknown): UploadRiskItem {
  const localKeys = new Set<string>();
  if (Array.isArray(localPayload)) {
    for (const it of localPayload) localKeys.add(recordKeyOf(it));
  } else if (localPayload && typeof localPayload === 'object') {
    for (const key of Object.keys(localPayload as Record<string, unknown>)) {
      localKeys.add(`${MAP_KEY_PREFIX}${key}`);
    }
  }

  const missingMonths = new Set<string>();
  let missingCount = 0;

  const scanRecord = (item: unknown): void => {
    if (localKeys.has(recordKeyOf(item))) return;
    missingCount++;
    const month = monthOfRecord(item);
    if (month) missingMonths.add(month);
  };

  if (Array.isArray(serverPayload)) {
    for (const item of serverPayload) scanRecord(item);
  } else if (serverPayload && typeof serverPayload === 'object') {
    for (const key of Object.keys(serverPayload as Record<string, unknown>)) {
      if (localKeys.has(`${MAP_KEY_PREFIX}${key}`)) continue;
      missingCount++;
      if (/^\d{4}-\d{2}$/.test(key)) missingMonths.add(key);
    }
  }

  return { missingCount, missingMonths: Array.from(missingMonths).sort() };
}
