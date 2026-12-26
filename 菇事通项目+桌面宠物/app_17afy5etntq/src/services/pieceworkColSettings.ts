/**
 * 产能数据三页「表头自定义设置」——配置读写与持久化（三页共用唯一模块）
 *
 * 数据模型：各页列显隐以「组开关」形式的 JSON 对象存 localStorage（user 作用域）：
 *   - piecework_col_visibility           员工产能计件（EmployeePiecework）
 *   - production_analysis_col_visibility 产能数据集成（ProductionAnalysis，主表+班次表共用）
 *   - room_production_col_visibility     厂房生育室产能（RoomProduction，沿用现有键名）
 *   - room_production_custom_columns     厂房生育室产能自定义列定义（沿用现有键名）
 *
 * 约定：
 *   - 缺键 = 显示；读取时与默认值合并，未来加列零迁移。
 *   - 菇类列一律存「组开关」（mushrooms / mushroomsKg / mushroomsPct / dayMushrooms /
 *     nightMushrooms），绝不逐菇类存键，菇类动态增减不影响配置结构。
 *   - 兼容迁移：登录态下 scoped 键缺失时回退读旧裸键，命中则幂等写回 scoped 键
 *     （配合 userScopedStorage.migrateLegacyKeysForUser 覆盖两种升级时序）。
 *   - 非法 JSON 静默返回默认值，不抛错、不阻塞渲染。
 */

import { getUserScopedKey } from '@/services/userScopedStorage';

/** 列显隐配置：列键 -> 是否显示（缺键视为显示） */
export type ColVisibility = Record<string, boolean>;

/**
 * 逐菇类显隐读取（2026-10-18 统一表头设置）
 *
 * 优先读逐列键 `组键:typeId`（新统一弹窗逐菇类开关写入）；
 * 缺省回退旧「组开关」键（存量配置兼容），再缺省 = 显示。
 */
export function isMushroomColVisible(
  visibility: ColVisibility,
  groupKey: string,
  typeId: string
): boolean {
  const perKey = `${groupKey}:${typeId}`;
  if (perKey in visibility) return visibility[perKey] !== false;
  return visibility[groupKey] !== false;
}

/** 员工产能计件默认显隐（序号/姓名为锁定列，不入配置） */
export const PIECEWORK_DEFAULT_VISIBILITY: ColVisibility = {
  department: true,
  shift: true,
  roomNumber: true,
  mushrooms: true,
  output: true,
  wage: true,
};

/** 产能数据集成默认显隐（日期为锁定列，不入配置；菇类产量/占比两组独立开关） */
export const ANALYSIS_DEFAULT_VISIBILITY: ColVisibility = {
  factory: true,
  totalOutput: true,
  mushroomsKg: true,
  mushroomsPct: true,
};

/** 厂房生育室产能默认显隐（维持现有 9 键；roomNumber 虽存于此但不入设置面板——锁定列） */
export const ROOM_DEFAULT_VISIBILITY: ColVisibility = {
  roomNumber: true,
  harvestDate: true,
  totalOutput: true,
  dayTotal: true,
  dayMushrooms: true,
  dayExtra: true,
  nightTotal: true,
  nightMushrooms: true,
  nightExtra: true,
};

/** RoomProduction 自定义列定义（结构维持现状不变） */
export interface CustomColumn {
  id: string;
  name: string;
  shift: 'day' | 'night' | 'base';
  visible: boolean;
}

// data_type 常量（与 userDataBackup.ts BACKUP_ITEMS 注册名保持一致）
export const DATA_TYPE_PIECEWORK_COL_VISIBILITY = 'piecework_col_visibility';
export const DATA_TYPE_ANALYSIS_COL_VISIBILITY = 'production_analysis_col_visibility';
export const DATA_TYPE_ROOM_COL_VISIBILITY = 'room_production_col_visibility';
export const DATA_TYPE_ROOM_CUSTOM_COLUMNS = 'room_production_custom_columns';

/** RoomProduction 手动输入数据（v0.1.998 纳入同步）：切根重量列名（裸字符串）与两个数值表 */
export const DATA_TYPE_ROOM_EXTRA_COL_NAME = 'room_production_extra_col_name';
export const DATA_TYPE_ROOM_EXTRA_COL_VALUES = 'room_production_extra_col_values';
export const DATA_TYPE_ROOM_CUSTOM_COL_VALUES = 'room_production_custom_col_values';
/** 旧版裸键（存量用户迁移来源） */
export const LEGACY_ROOM_EXTRA_COL_NAME_KEY = 'room_production_extra_col_name';
export const LEGACY_ROOM_EXTRA_COL_VALUES_KEY = 'room_production_extra_col_values';
export const LEGACY_ROOM_CUSTOM_COL_VALUES_KEY = 'room_production_custom_col_values';

/** 安全读取 localStorage（Electron/隐私模式等异常场景静默降级） */
function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** 安全写入 localStorage */
function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore：写失败不影响页面使用（仅本设备持久化降级）
  }
}

/** 解析显隐 JSON 对象；非法结构返回 null */
function parseVisibilityObject(raw: string): ColVisibility | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as ColVisibility;
    }
  } catch {
    // 非法 JSON，按缺省处理
  }
  return null;
}

/**
 * 读取列显隐配置（与默认值合并，缺键=显示）
 *
 * 1) 优先读 user 作用域键（未登录自动落到裸键）
 * 2) scoped 键缺失时回退读旧裸键（存量用户迁移），命中则幂等写回 scoped 键
 * 3) 非法 JSON 静默返回默认值
 */
export function loadColVisibility(dataType: string, defaults: ColVisibility): ColVisibility {
  const scopedKey = getUserScopedKey(dataType);
  const raw = readStorage(scopedKey);
  if (raw != null) {
    const parsed = parseVisibilityObject(raw);
    return parsed ? { ...defaults, ...parsed } : { ...defaults };
  }
  // 登录态下 scoped 键缺失：回退读裸键并幂等迁移
  if (scopedKey !== dataType) {
    const legacy = readStorage(dataType);
    if (legacy != null) {
      const parsed = parseVisibilityObject(legacy);
      if (parsed) {
        writeStorage(scopedKey, legacy);
        return { ...defaults, ...parsed };
      }
    }
  }
  return { ...defaults };
}

/** 保存列显隐配置（同步写 localStorage，体积极小无需防抖） */
export function saveColVisibility(dataType: string, value: ColVisibility): void {
  writeStorage(getUserScopedKey(dataType), JSON.stringify(value));
}

/** 校验自定义列数组结构；非法返回 null */
function parseCustomColumns(raw: string): CustomColumn[] | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const cols: CustomColumn[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') return null;
      const c = item as Partial<CustomColumn>;
      if (
        typeof c.id !== 'string' ||
        typeof c.name !== 'string' ||
        (c.shift !== 'day' && c.shift !== 'night' && c.shift !== 'base') ||
        typeof c.visible !== 'boolean'
      ) {
        return null;
      }
      cols.push({ id: c.id, name: c.name, shift: c.shift, visible: c.visible });
    }
    return cols;
  } catch {
    return null;
  }
}

/** 读取 RoomProduction 自定义列定义（同样带旧裸键回退迁移） */
export function loadCustomColumns(): CustomColumn[] {
  const scopedKey = getUserScopedKey(DATA_TYPE_ROOM_CUSTOM_COLUMNS);
  const raw = readStorage(scopedKey);
  if (raw != null) {
    return parseCustomColumns(raw) ?? [];
  }
  if (scopedKey !== DATA_TYPE_ROOM_CUSTOM_COLUMNS) {
    const legacy = readStorage(DATA_TYPE_ROOM_CUSTOM_COLUMNS);
    if (legacy != null) {
      const parsed = parseCustomColumns(legacy);
      if (parsed) {
        writeStorage(scopedKey, legacy);
        return parsed;
      }
    }
  }
  return [];
}

/** 保存 RoomProduction 自定义列定义 */
export function saveCustomColumns(cols: CustomColumn[]): void {
  writeStorage(getUserScopedKey(DATA_TYPE_ROOM_CUSTOM_COLUMNS), JSON.stringify(cols));
}

// ============================================================
// v0.1.998：RoomProduction 手动输入数据纳入同步
//   - room_production_extra_col_name     切根重量列名（裸字符串，还原走 raw 分支）
//   - room_production_extra_col_values   { `${roomNumber}_${'day'|'night'}`: number }
//   - room_production_custom_col_values  { `${roomNumber}_${shift}_${colId}`: number }
// 兼容策略与显隐配置一致：优先 scoped 键，缺失回退旧裸键并幂等迁移。
// ============================================================

/**
 * 校验自定义列字符串表结构：所有值必须是 string；number 存量（历史版本按数字录入）
 * 规范为 String(v) 以兼容；其他类型拒绝。非法返回 null。
 */
function parseStringMap(raw: string): Record<string, string> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string') {
        out[k] = v;
      } else if (typeof v === 'number') {
        out[k] = String(v); // 存量数字兼容：规范化为字符串
      } else {
        return null;
      }
    }
    return out;
  } catch {
    return null;
  }
}

/** 校验数值表结构：所有值必须是有限数字；非法返回 null */
function parseNumberMap(raw: string): Record<string, number> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    for (const v of Object.values(parsed as Record<string, unknown>)) {
      if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    }
    return parsed as Record<string, number>;
  } catch {
    return null;
  }
}

/** 读取切根重量列名（裸字符串；scoped 缺失回退旧裸键并迁移；空值返回 null 由调用方取默认名） */
export function loadRoomExtraColName(): string | null {
  const scopedKey = getUserScopedKey(DATA_TYPE_ROOM_EXTRA_COL_NAME);
  const raw = readStorage(scopedKey);
  if (raw != null) return raw;
  if (scopedKey !== DATA_TYPE_ROOM_EXTRA_COL_NAME) {
    const legacy = readStorage(LEGACY_ROOM_EXTRA_COL_NAME_KEY);
    if (legacy != null) {
      writeStorage(scopedKey, legacy);
      return legacy;
    }
  }
  return null;
}

/** 保存切根重量列名（裸字符串，与业务读取约定一致，不做 JSON 包装） */
export function saveRoomExtraColName(name: string): void {
  writeStorage(getUserScopedKey(DATA_TYPE_ROOM_EXTRA_COL_NAME), name);
}

/** 通用字符串表读取（带旧裸键回退迁移） */
function loadStringValueMap(dataType: string, legacyKey: string): Record<string, string> {
  const scopedKey = getUserScopedKey(dataType);
  const raw = readStorage(scopedKey);
  if (raw != null) {
    return parseStringMap(raw) ?? {};
  }
  if (scopedKey !== dataType) {
    const legacy = readStorage(legacyKey);
    if (legacy != null) {
      const parsed = parseStringMap(legacy);
      if (parsed) {
        writeStorage(scopedKey, legacy);
        return parsed;
      }
    }
  }
  return {};
}

/** 通用字符串表保存 */
function saveStringValueMap(dataType: string, values: Record<string, string>): void {
  writeStorage(getUserScopedKey(dataType), JSON.stringify(values));
}

/** 通用数值表读取（带旧裸键回退迁移） */
function loadNumberMap(dataType: string, legacyKey: string): Record<string, number> {
  const scopedKey = getUserScopedKey(dataType);
  const raw = readStorage(scopedKey);
  if (raw != null) {
    return parseNumberMap(raw) ?? {};
  }
  if (scopedKey !== dataType) {
    const legacy = readStorage(legacyKey);
    if (legacy != null) {
      const parsed = parseNumberMap(legacy);
      if (parsed) {
        writeStorage(scopedKey, legacy);
        return parsed;
      }
    }
  }
  return {};
}

/** 通用数值表保存 */
function saveNumberMap(dataType: string, values: Record<string, number>): void {
  writeStorage(getUserScopedKey(dataType), JSON.stringify(values));
}

/** 读取切根重量数值表：{ `${roomNumber}_${'day'|'night'}`: number } */
export function loadRoomExtraColValues(): Record<string, number> {
  return loadNumberMap(DATA_TYPE_ROOM_EXTRA_COL_VALUES, LEGACY_ROOM_EXTRA_COL_VALUES_KEY);
}

/** 保存切根重量数值表 */
export function saveRoomExtraColValues(values: Record<string, number>): void {
  saveNumberMap(DATA_TYPE_ROOM_EXTRA_COL_VALUES, values);
}

/** 读取自定义列数值表：{ `${roomNumber}_${shift}_${colId}`: number } */
export function loadRoomCustomColValues(): Record<string, number> {
  return loadNumberMap(DATA_TYPE_ROOM_CUSTOM_COL_VALUES, LEGACY_ROOM_CUSTOM_COL_VALUES_KEY);
}

/** 保存自定义列数值表 */
export function saveRoomCustomColValues(values: Record<string, number>): void {
  saveNumberMap(DATA_TYPE_ROOM_CUSTOM_COL_VALUES, values);
}

// ============================================================
// task3：列名映射（改名层）+ 简化自定义列（另两页）+ 数值表通用读写
//
// 新增 7 个 data_type（新键均无旧裸键存量，存量用户缺键 = 默认名 + 无自定义列，
// 零迁移）：读写统一走 getUserScopedKey(dataType)，非法 JSON 静默降级。
// ============================================================

/** 列名映射：固定列扁平键 + 菇类列「组键 -> typeId」两层（防菇类增删后配置漂移） */
export interface ColRenames {
  /** 固定列键 -> 自定义名（空串/缺键 = 默认名） */
  columns: Record<string, string>;
  /** 组键（mushrooms / mushroomsKg / mushroomsPct / dayMushrooms / nightMushrooms）-> typeId -> 自定义名 */
  mushrooms: Record<string, Record<string, string>>;
}

/** 空映射（无任何自定义名） */
export const EMPTY_COL_RENAMES: ColRenames = { columns: {}, mushrooms: {} };

/** 简化自定义列定义（EmployeePiecework / ProductionAnalysis 专用，无班次概念） */
export interface SimpleCustomColumn {
  id: string;
  name: string;
  visible: boolean;
}

// data_type 常量（与 userDataBackup.ts BACKUP_ITEMS 注册名保持一致）
export const DATA_TYPE_PIECEWORK_COL_RENAMES = 'piecework_col_renames';
export const DATA_TYPE_PIECEWORK_CUSTOM_COLUMNS = 'piecework_custom_columns';
export const DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES = 'piecework_custom_col_values';
export const DATA_TYPE_ANALYSIS_COL_RENAMES = 'production_analysis_col_renames';
export const DATA_TYPE_ANALYSIS_CUSTOM_COLUMNS = 'production_analysis_custom_columns';
export const DATA_TYPE_ANALYSIS_CUSTOM_COL_VALUES = 'production_analysis_custom_col_values';
export const DATA_TYPE_ROOM_COL_RENAMES = 'room_production_col_renames';

/**
 * 统一显示名解析：表头渲染 / 面板 label / 导出表头三处唯一取名入口
 *
 * 自定义名为整串替换（含单位后缀）；清空或纯空白 = 恢复默认名。
 *
 * @param defaultName    默认显示串（调用方按当前模式/组别传入）
 * @param renames        列名映射（null/undefined = 全部默认名）
 * @param colKey         固定列键，或菇类组键（传 mushroomTypeId 时）
 * @param mushroomTypeId 菇类 typeId（菇类列必传）
 */
export function getDisplayName(
  defaultName: string,
  renames: ColRenames | null | undefined,
  colKey: string,
  mushroomTypeId?: string
): string {
  if (!renames) return defaultName;
  const raw = mushroomTypeId
    ? renames.mushrooms?.[colKey]?.[mushroomTypeId]
    : renames.columns?.[colKey];
  const trimmed = raw?.trim();
  return trimmed ? trimmed : defaultName;
}

/** 校验列名映射 JSON 结构；非法返回 null */
function parseColRenames(raw: string): ColRenames | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const obj = parsed as Partial<ColRenames>;
    const isStrMap = (v: unknown): v is Record<string, string> =>
      !!v && typeof v === 'object' && !Array.isArray(v);
    return {
      columns: isStrMap(obj.columns) ? obj.columns : {},
      mushrooms: isStrMap(obj.mushrooms) ? obj.mushrooms : {},
    };
  } catch {
    return null;
  }
}

/** 读取列名映射（与空默认合并；新键无旧裸键存量，无需回退迁移） */
export function loadColRenames(dataType: string): ColRenames {
  const raw = readStorage(getUserScopedKey(dataType));
  if (raw == null) return { columns: {}, mushrooms: {} };
  const parsed = parseColRenames(raw);
  return parsed ? { columns: { ...parsed.columns }, mushrooms: { ...parsed.mushrooms } } : { columns: {}, mushrooms: {} };
}

/** 保存列名映射 */
export function saveColRenames(dataType: string, renames: ColRenames): void {
  writeStorage(getUserScopedKey(dataType), JSON.stringify(renames));
}

/** 校验简化自定义列数组结构（id/name/visible 均须存在且类型正确）；非法返回 null */
function parseSimpleCustomColumns(raw: string): SimpleCustomColumn[] | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const cols: SimpleCustomColumn[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') return null;
      const c = item as Partial<SimpleCustomColumn>;
      if (
        typeof c.id !== 'string' ||
        typeof c.name !== 'string' ||
        typeof c.visible !== 'boolean'
      ) {
        return null;
      }
      cols.push({ id: c.id, name: c.name, visible: c.visible });
    }
    return cols;
  } catch {
    return null;
  }
}

/** 读取简化自定义列定义（新键无旧裸键存量，无需回退迁移） */
export function loadSimpleCustomColumns(dataType: string): SimpleCustomColumn[] {
  const raw = readStorage(getUserScopedKey(dataType));
  if (raw == null) return [];
  return parseSimpleCustomColumns(raw) ?? [];
}

/** 保存简化自定义列定义 */
export function saveSimpleCustomColumns(dataType: string, cols: SimpleCustomColumn[]): void {
  writeStorage(getUserScopedKey(dataType), JSON.stringify(cols));
}

/** 读取自定义列字符串表（EmployeePiecework / ProductionAnalysis 专用；新键无旧裸键存量，legacy 传自身即无回退） */
export function loadColValueMap(dataType: string): Record<string, string> {
  return loadStringValueMap(dataType, dataType);
}

/** 保存自定义列字符串表 */
export function saveColValueMap(dataType: string, values: Record<string, string>): void {
  saveStringValueMap(dataType, values);
}
