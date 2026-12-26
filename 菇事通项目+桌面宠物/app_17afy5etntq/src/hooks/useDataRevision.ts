import { useEffect, useState } from 'react';
import { DATA_REVISION_KEY, readDataRevision } from '@/services/dataRevision';

/**
 * 订阅全局数据修订号
 *
 * 独立窗口（Electron 系统窗口 / 同源其它窗口）用它感知主窗口的业务数据变更：
 *   - 轻量轮询（默认 2s）：file:// 下跨窗口 storage 事件不可靠，必须有兜底；
 *   - storage 事件 / 窗口聚焦 / 页面可见：命中时不等到下一个轮询周期即刷新。
 *
 * @param intervalMs 轮询间隔（毫秒）
 * @returns 当前修订号；数值变化即代表需要重读数据
 */
export function useDataRevision(intervalMs = 2000): number {
  const [revision, setRevision] = useState<number>(() => readDataRevision());

  useEffect(() => {
    const tick = () => {
      setRevision((prev) => {
        const cur = readDataRevision();
        return cur === prev ? prev : cur;
      });
    };

    const timer = window.setInterval(tick, intervalMs);
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key.includes(DATA_REVISION_KEY)) tick();
    };

    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', tick);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', tick);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [intervalMs]);

  return revision;
}
