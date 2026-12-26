/**
 * 只读账号（会话级）开关 + 写保护总闸（2026-12-20 新增）
 * ------------------------------------------------------------------
 * 需求：程序运维「只读查看指定用户数据」期间，全部业务数据只读可见，
 * 任何写入（IndexedDB / 业务 localStorage / 上传接口 / 变更自动上传 /
 * 界面新增编辑删除按钮）都必须被挡下，并在控制台留下可追踪记录。
 *
 * 三层结构：
 *   1. 账号级开关 ← 本文件 isReadonlySession()：当前会话是否为只读账号
 *      （目前唯一来源是「程序运维 · 只读查看指定用户」，见 services/opsView.ts）；
 *   2. 模块级放行 ← 本文件 READONLY_EDITABLE_AREAS：按功能区 area key 配置
 *      「只读期间仍允许编辑」的模块（默认空 = 全部只读）。将来给高管层单独
 *      放开某几个模块，只需把对应 area key 加进这个数组，无需改任何页面；
 *   3. 兜底拦截 ← guardWrite() / notifyBlockedWrite()：所有写入通道的统一闸门，
 *      被拦截时打 console.warn（带序号与来源，便于追踪漏网的写入口）。
 *
 * 注意：正常账号（非只读）下本模块所有判定都直接放行，
 * 不改变任何既有行为。
 */

import { toast } from 'sonner';
import { isOpsViewActive, getOpsViewTarget } from './opsView';

/**
 * 只读期间仍允许编辑的功能区（area key，取值与 rolePermissions.NAV_GROUP_AREAS 一致）。
 *
 * 默认空数组 = 只读期间全部模块禁止编辑（当前需求）。
 * 示例：将来要让高管层在只读账号下仍能编辑「总工资核算」，改成
 *   export const READONLY_EDITABLE_AREAS = ['total-wage'];
 * 即可 —— 页面内的 ReadOnlyGate / usePermission().canEdit 会同步放行，
 * 存储层与上传层的兜底拦截也会按同一个方法判定。
 */
export const READONLY_EDITABLE_AREAS: readonly string[] = [];

/** 控制台前缀（排查漏网写入口时按此关键字过滤） */
export const READONLY_LOG_PREFIX = '[只读拦截]';

/** 被拦截的写入累计次数（控制台/调试用） */
let blockedCount = 0;
/** 已提示过的写入（同一处写入只记一次日志、只提醒一次，避免页面自动补写反复刷屏） */
const notifiedWrites = new Set<string>();
/** 上一次 toast 提示时间（节流，避免刷屏） */
let lastToastAt = 0;
/** 最近一次用户主动操作的时间（用于区分「用户点了」与「页面自动补写」） */
let lastUserActionAt = 0;
/** 兜底拦截挂起层数（> 0 时不拦截，仅用于「载入只读数据」这类必要写入） */
let suspendDepth = 0;

/** 记录一次用户主动操作（点击 / 按键），仅用于决定是否弹提示 */
export function markUserAction(): void {
  lastUserActionAt = Date.now();
}

/** 当前会话是否处于只读模式（账号级开关） */
export function isReadonlySession(): boolean {
  return isOpsViewActive();
}

/** 只读查看的目标用户显示名（非只读模式返回空串） */
export function getReadonlyTargetName(): string {
  return getOpsViewTarget()?.displayName || '';
}

/** 是否处于「写入被拦截」状态（只读且未被临时挂起） */
export function isWriteBlocked(): boolean {
  return isReadonlySession() && suspendDepth === 0;
}

/**
 * 某功能模块在只读期间是否允许编辑
 *
 * @param areaKey 功能区标识（personnel / attendance / stage-production / total-wage …）；
 *                不传视为「公共/未分类」→ 只读期间一律禁止编辑
 */
export function canEditArea(areaKey?: string | null): boolean {
  if (!isReadonlySession()) return true;
  if (!areaKey) return false;
  return READONLY_EDITABLE_AREAS.includes(areaKey);
}

/** 只读模式下给用户看的简短原因（用于按钮 title / toast） */
export function readonlyBlockTip(kind?: string): string {
  const target = getReadonlyTargetName();
  const who = target ? `「${target}」` : '';
  const what = kind ? `「${kind}」` : '数据';
  return `只读查看模式：正在查看${who}的数据，不能修改${what}（如需修改请用自己的账号登录）`;
}

/**
 * 记录一次被拦截的写入
 *
 * @param kind   写入类别（IndexedDB / localStorage / 界面操作 / 上传 …）
 * @param detail 具体对象（store/key/按钮文字等）
 */
export function notifyBlockedWrite(kind: string, detail?: string): void {
  blockedCount += 1;
  const text = detail ? `${kind} → ${detail}` : kind;
  // 同一处写入只提示一次：页面若在渲染循环里反复尝试写入，不会把控制台刷爆
  if (notifiedWrites.has(text)) return;
  notifiedWrites.add(text);
  console.warn(`${READONLY_LOG_PREFIX} 已拦截写入：${text}（同一处写入只提示一次）`);
  const now = Date.now();
  // 页面上线后的自动补写（非用户操作）只记日志，不弹提示，避免一进页面就弹窗
  if (now - lastUserActionAt > 1500) return;
  if (now - lastToastAt < 2500) return;
  lastToastAt = now;
  try {
    toast.warning(readonlyBlockTip(kind === '界面操作' ? undefined : kind));
  } catch {
    /* toast 未挂载时忽略 */
  }
}

/**
 * 写入总闸：允许写入返回 true；只读期间返回 false 并留下记录
 *
 * 所有存储/上传通道在真正落盘/发请求前调用本方法。
 */
export function guardWrite(kind: string, detail?: string): boolean {
  if (!isWriteBlocked()) return true;
  notifyBlockedWrite(kind, detail);
  return false;
}

/** 挂起兜底拦截（仅用于载入只读查看数据本身这类必要写入） */
export function suspendReadonlyGuard(): void {
  suspendDepth += 1;
}

/** 恢复兜底拦截（与 suspendReadonlyGuard 成对调用） */
export function resumeReadonlyGuard(): void {
  suspendDepth = Math.max(0, suspendDepth - 1);
}

/** 当前被拦截的写入次数（调试/自检用） */
export function getBlockedWriteCount(): number {
  return blockedCount;
}
