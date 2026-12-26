/**
 * 本地后台计算调度器
 *
 * 需求来源（2026-09-15 阶段计件前段重建）：
 *   工资等批量重计算不再阻塞 UI 渲染——调度到浏览器空闲时段（requestIdleCallback）
 *   执行，同一 key 的任务自动去重（只保留最新一份），避免重复计算与过期写回。
 *
 * 特性：
 *   - 任务按 key 登记：同一 key 重复调度时仅执行最后一次（天然防抖 + 防陈旧写回）
 *   - 空闲时执行：不与用户交互（点击/输入/日期跳转）争抢主线程
 *   - 超时兜底：即使页面持续繁忙，最迟 500ms 内也会执行，避免计算被饿死
 *   - 任务内部应使用函数式 setState（prev => next），保证与最新状态一致
 */

type BackgroundTask = () => void;

/** 已登记待执行的任务（key → task，同 key 只保留最新） */
const pendingTasks = new Map<string, BackgroundTask>();

/** 是否已安排本轮执行 */
let flushScheduled = false;

function flushTasks(): void {
  flushScheduled = false;
  if (pendingTasks.size === 0) return;
  // 取出本轮全部任务执行（每个 key 只保留最新一份）
  const tasks = Array.from(pendingTasks.values());
  pendingTasks.clear();
  for (const task of tasks) {
    try {
      task();
    } catch (err) {
      // 后台计算失败不影响主流程，任务会在下次调度时重试
      console.warn('[BackgroundCalc] 后台计算任务执行失败:', err);
    }
  }
}

function scheduleFlush(): void {
  if (flushScheduled) return;
  flushScheduled = true;
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(flushTasks, { timeout: 500 });
  } else {
    setTimeout(flushTasks, 32);
  }
}

/**
 * 调度一个后台计算任务
 *
 * @param key 任务标识（同一 key 的旧任务会被新任务覆盖，避免陈旧计算写回）
 * @param task 任务体（建议内部使用函数式 setState）
 */
export function scheduleBackgroundCalc(key: string, task: BackgroundTask): void {
  pendingTasks.set(key, task);
  scheduleFlush();
}

/** 取消指定 key 的待执行任务（组件卸载时调用，防止卸载后写回） */
export function cancelBackgroundCalc(key: string): void {
  pendingTasks.delete(key);
}
