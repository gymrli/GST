/**
 * 通用防抖持久化工具
 *
 * 解决"每次状态变化都在交互路径上同步序列化大对象并写 localStorage"导致的卡顿
 * （阶段计件日期切换卡顿 B1 的根因）。
 *
 * 特性：
 *  - schedule(value)：合并写入，delay 毫秒内多次调用只保留最新值；
 *  - 真正执行时通过 requestIdleCallback（降级 setTimeout 0）把序列化/写盘
 *    排出交互帧，避免阻塞点击/输入等高优先级渲染；
 *  - flush()：跳过等待立即执行（用于组件卸载 / beforeunload 强制落盘）；
 *  - cancel()：丢弃待写入数据。
 */

export interface DebouncedPersist<T> {
  /** 安排一次防抖写入（delay 内重复调用仅保留最新值） */
  schedule: (value: T) => void;
  /** 立即执行待写入数据（若无待写数据则不执行） */
  flush: () => void;
  /** 丢弃待写入数据 */
  cancel: () => void;
}

interface DebouncedPersistOptions {
  /** 防抖延迟（毫秒），默认 500ms */
  delay?: number;
}

type IdleCb = () => void;

function scheduleIdle(cb: IdleCb): void {
  const w = window as unknown as {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (typeof w.requestIdleCallback === 'function') {
    // timeout 兜底：最迟 800ms 内必须执行，避免长期繁忙导致数据延迟落盘
    w.requestIdleCallback(cb, { timeout: 800 });
  } else {
    setTimeout(cb, 0);
  }
}

/**
 * 创建防抖持久化实例
 *
 * @param fn 真正执行持久化的函数（如 saveStagePieceworkRecordsV2）
 * @param opts 配置项
 */
export function createDebouncedPersist<T>(
  fn: (value: T) => void,
  opts?: DebouncedPersistOptions,
): DebouncedPersist<T> {
  const delay = opts?.delay ?? 500;

  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingValue: T | undefined;
  let hasPending = false;

  const run = () => {
    timer = null;
    if (!hasPending) return;
    const value = pendingValue;
    pendingValue = undefined;
    hasPending = false;
    // 序列化/写盘排出交互帧执行
    scheduleIdle(() => {
      try {
        fn(value as T);
      } catch (err) {
        console.error('[debouncedPersist] 持久化失败:', err);
      }
    });
  };

  return {
    schedule(value: T) {
      pendingValue = value;
      hasPending = true;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(run, delay);
    },
    flush() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (!hasPending) return;
      const value = pendingValue;
      pendingValue = undefined;
      hasPending = false;
      // flush 场景（卸载/关窗）立即同步执行，不走 idle
      try {
        fn(value as T);
      } catch (err) {
        console.error('[debouncedPersist] flush 持久化失败:', err);
      }
    },
    cancel() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      pendingValue = undefined;
      hasPending = false;
    },
  };
}
