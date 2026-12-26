/**
 * 全局服务初始化钩子
 *
 * 数据传输重构（2026-09-13）：用户的「上传数据 / 下载数据」仍是手动入口
 * （侧边栏按钮 / 客户端菜单），全量增量上传与冲突检测只在用户点击时执行。
 *
 * 2026-12-12 修订：这里只启动「同步队列消费者」(dataSyncService)。
 *   capacityCache 等模块通过 enqueueSync 把改动写进 mogu_sync_queue，
 *   之前没有任何地方启动队列轮询，导致这些入队项永远躺在 localStorage 里传不出去。
 *   队列为空时 processQueue 直接返回，不会产生任何网络请求，也不影响首屏。
 *
 * 设计原则：
 *   - 不启动全量快照同步 / 定时拉取（这些仍由用户手动触发）
 *   - 只消费已经入队的增量项
 */

import { useEffect } from 'react';
import { startDataSync, stopDataSync } from './dataSyncService';

/**
 * 应用级初始化 Hook
 *
 * 在 App 根组件中调用一次即可。
 */
export function useAppServiceInit(): void {
  useEffect(() => {
    // 启动同步队列消费（空队列=空转，不发请求）
    startDataSync();
    return () => {
      stopDataSync();
    };
  }, []);
}

/**
 * 初始化函数（非 Hook 版本，供非组件环境调用）
 */
export function initAppServices(): () => void {
  startDataSync();
  return () => {
    stopDataSync();
  };
}
