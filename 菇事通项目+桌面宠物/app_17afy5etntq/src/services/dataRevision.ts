/**
 * 全局数据修订号（跨窗口变更感知）
 *
 * 背景：
 *   「人员出勤查询」「待完成任务备忘录」支持以独立窗口形式打开
 *   （桌面端 = Electron 系统窗口，Web 端 = 应用内可拖动悬浮窗）。
 *   独立窗口与主窗口没有共享的 React 内存态；IndexedDB 写入既不会触发
 *   同窗口事件，file:// 场景下跨窗口 storage 事件也不可靠。
 *
 * 方案：
 *   约定「业务数据落盘后调用 bumpDataRevision()」，把当前时间戳写入一个
 *   体积极小的 localStorage key；其它窗口只需轮询/监听这一个小 key，
 *   数值变化即代表「该重读业务数据了」。
 *
 * 注意：本 key 不参与业务备份（不属于业务数据，仅是变更信号）。
 */

const REVISION_KEY = 'mogu_data_revision';

/** 读取当前修订号（读不到返回 0） */
export function readDataRevision(): number {
  try {
    const raw = localStorage.getItem(REVISION_KEY);
    if (!raw) return 0;
    const n = Number(raw);
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

/** 业务数据变更后调用：刷新修订号（时间戳保证单调变化） */
export function bumpDataRevision(): void {
  try {
    localStorage.setItem(REVISION_KEY, String(Date.now()));
  } catch {
    /* 写失败不影响主流程 */
  }
}

/** 修订号 localStorage key（供监听方匹配 storage 事件用） */
export const DATA_REVISION_KEY = REVISION_KEY;
