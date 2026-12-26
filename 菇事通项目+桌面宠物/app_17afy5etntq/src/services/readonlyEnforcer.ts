/**
 * 只读会话的全局写保护（2026-12-20 新增）
 * ------------------------------------------------------------------
 * 作用：在只读查看会话下，给浏览器 localStorage 装一道「业务键写保护」，
 * 并把「安装/卸载」做成幂等操作。IndexedDB 的写保护直接落在
 * services/indexedDB.ts 与 data/purchaseRequest.ts 的写函数里（集中、清晰），
 * 上传保护落在 services/serverApi.ts 与 services/userDataBackup.ts。
 *
 * 为什么还要在 localStorage 这一层兜底：
 *   业务代码里有几十处直接 localStorage.setItem(业务 key)（计件、绩效、
 *   工资设置、HRM、任务备忘……），逐个改成受控函数风险大；
 *   统一 patch Storage.prototype.setItem/removeItem，只放行「登录态 / 网络 /
 *   外观」这类基础设施键，其余业务键一律拦截并记日志，
 *   即使有漏网的按钮，也只会在内存里闪一下，刷新后数据不变。
 */

import { isReadonlySession, isWriteBlocked, notifyBlockedWrite, READONLY_LOG_PREFIX } from './readonlyMode';

/** 允许写入的本地键白名单（基础设施，不属于业务数据） */
const ALLOWED_LOCAL_KEYS = new Set<string>([
  'mogu_user_session',            // 登录会话（滑动续期必需，否则掉登录）
  'mogu_client_id',               // 客户端标识
  'mogu_client_info',             // 客户端信息
  'mogu_active_server_base_v1',   // 当前服务器地址（网络层）
  'dingtalk_auth_callback',       // 钉钉登录回调暂存
  'dingtalk_config',              // 钉钉对接配置（连接器，非业务数据）
  'app_theme_settings',           // 主题外观
  'app_sidebar_width',            // 侧边栏宽度
  'app_nav_drag_hint_seen',       // 导航拖拽提示已读
  'mogu_chunk_error_auto_reload_at', // 分块自愈刷新冷却
  'mogu_recent_routes',           // 最近访问页面（外观/导航）
  'app_command_recent_pages',     // 命令面板最近项
  'mogu_feedback_btn_position',   // 反馈按钮位置
  'mogu_settings_notifications_enabled_v1', // 通知开关（外观偏好）
  'monitor_period_granularity',   // 监测看板时间粒度（外观偏好）
  'project_lab_mode_v1',          // 实验室模式切换（外观偏好）
  '__storage_probe__',            // 存储可用性探测
]);

/** 允许写入的本地键前缀（缓存 / 窗口位置等非业务数据） */
const ALLOWED_LOCAL_PREFIXES = [
  'ro_cache_',              // 跨用户只读快照缓存
  'mogu_float_win_rect_',   // 浮窗位置
  'mogu_capacity_cache',    // 产能临时缓存（可重建）
];

/** 是否属于需要拦截的业务本地键 */
export function isBusinessLocalKey(key: string): boolean {
  if (!key) return false;
  if (ALLOWED_LOCAL_KEYS.has(key)) return false;
  if (ALLOWED_LOCAL_PREFIXES.some((p) => key.startsWith(p))) return false;
  return true;
}

type SetItemFn = (this: Storage, key: string, value: string) => void;
type RemoveItemFn = (this: Storage, key: string) => void;
type GetItemFn = (this: Storage, key: string) => string | null;

let installed = false;
let origSetItem: SetItemFn | null = null;
let origRemoveItem: RemoveItemFn | null = null;
let origGetItem: GetItemFn | null = null;

/**
 * 被拦截写入的「内存影子值」：
 * 只在本次页面内存里生效，绝不落盘。用来避免一种死循环——
 * 某些页面「先写配置版本号，再读它判断是否已迁移」，写入被拦后读到的永远是旧值，
 * 于是每渲染一次就再写一次，界面卡死、控制台刷屏。
 * 这里让同页面内的后续读取能读到刚才想写的值，循环自然结束，而磁盘上什么都没变。
 */
const blockedShadow = new Map<string, string>();

function isLocalStorageCall(self: Storage): boolean {
  try {
    return self === window.localStorage;
  } catch {
    return false;
  }
}

/** 安装全局 localStorage 写保护（幂等；非只读会话直接跳过） */
export function installReadonlyEnforcer(): void {
  if (installed) return;
  if (!isReadonlySession()) return; // 正常账号：不 patch，零开销
  if (typeof window === 'undefined' || typeof Storage === 'undefined') return;
  installed = true;
  blockedShadow.clear();

  origSetItem = Storage.prototype.setItem;
  origRemoveItem = Storage.prototype.removeItem;
  origGetItem = Storage.prototype.getItem;

  Storage.prototype.setItem = function (key: string, value: string) {
    // 只拦 localStorage；sessionStorage（只读查看目标、页面会话态等）不动
    if (isLocalStorageCall(this) && isWriteBlocked() && isBusinessLocalKey(String(key))) {
      blockedShadow.set(String(key), String(value));
      notifyBlockedWrite('localStorage.setItem', String(key));
      return;
    }
    if (isLocalStorageCall(this)) blockedShadow.delete(String(key));
    return origSetItem!.call(this, key, value);
  };

  Storage.prototype.removeItem = function (key: string) {
    if (isLocalStorageCall(this) && isWriteBlocked() && isBusinessLocalKey(String(key))) {
      notifyBlockedWrite('localStorage.removeItem', String(key));
      return;
    }
    if (isLocalStorageCall(this)) blockedShadow.delete(String(key));
    return origRemoveItem!.call(this, key);
  };

  Storage.prototype.getItem = function (key: string) {
    if (isLocalStorageCall(this) && blockedShadow.has(String(key))) {
      return blockedShadow.get(String(key))!;
    }
    return origGetItem!.call(this, key);
  };

  console.log(`${READONLY_LOG_PREFIX} 只读会话写保护已启用：业务 localStorage / IndexedDB / 上传接口`);
}

/** 卸下写保护（退出只读查看时调用；页面通常会直接刷新，这里仅作兜底） */
export function uninstallReadonlyEnforcer(): void {
  if (!installed) return;
  if (origSetItem) Storage.prototype.setItem = origSetItem;
  if (origRemoveItem) Storage.prototype.removeItem = origRemoveItem;
  if (origGetItem) Storage.prototype.getItem = origGetItem;
  blockedShadow.clear();
  installed = false;
  origSetItem = null;
  origRemoveItem = null;
  origGetItem = null;
}
