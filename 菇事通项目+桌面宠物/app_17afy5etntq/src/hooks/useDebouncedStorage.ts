/**
 * 防抖存储 Hook
 *
 * 对 StorageAdapter 的保存操作进行防抖合并，避免频繁写入。
 * 在指定延迟时间内的多次保存请求会合并为一次批量写入。
 *
 * 工作流程：
 *   1. 调用 debouncedSave 将数据标记为"待保存"
 *   2. 启动/重置防抖定时器
 *   3. 定时器到期后批量保存所有待保存数据
 *
 * 特性：
 *   - 组件卸载时自动 flush，防止数据丢失
 *   - 使用 ref 追踪状态，避免组件卸载后的内存泄漏
 *
 * 使用方式：
 *   const storage = StorageFactory.create();
 *   const { debouncedSave, flush, cancel } = useDebouncedStorage(storage);
 *
 *   debouncedSave('employees', '001', { name: '张三' });
 *   debouncedSave('employees', '002', { name: '李四' });
 *   // 300ms 后批量保存两条数据
 */

import { useRef, useEffect, useCallback } from 'react';
import type { StorageAdapter } from '../services/storageAdapter';

/** 存储条目：按 storeName 分组的待保存数据 */
interface PendingEntry {
  /** 存储名称 */
  storeName: string;
  /** 主键 */
  key: string;
  /** 待保存的数据 */
  data: any;
}

/**
 * 防抖存储 Hook
 *
 * @param adapter  存储适配器实例
 * @param delay    防抖延迟（毫秒），默认 300ms
 * @param handlers 可选回调：批量保存成功/失败时触发（供上层做镜像写、错误告警等）
 */
export function useDebouncedStorage(
  adapter: StorageAdapter,
  delay: number = 300,
  handlers?: {
    /** 批量保存成功后触发（参数为本次实际写入的数据） */
    onSaveSuccess?: (entries: PendingEntry[]) => void;
    /** 批量保存失败后触发（数据已重新入队等待重试） */
    onSaveError?: (entries: PendingEntry[], error: unknown) => void;
  },
) {
  /** 防抖定时器 ID */
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** 待保存数据列表 */
  const pendingRef = useRef<PendingEntry[]>([]);

  /** 是否已卸载 */
  const unmountedRef = useRef(false);

  /** 回调引用（避免依赖变化重建 doSave） */
  const handlersRef = useRef(handlers);
  useEffect(() => {
    handlersRef.current = handlers;
  }, [handlers]);

  /**
   * 执行批量保存
   *
   * 将待保存数据按 storeName 分组后，调用 adapter.saveBatch 批量写入。
   */
  const doSave = useCallback(async () => {
    if (unmountedRef.current) return;
    if (pendingRef.current.length === 0) return;

    // 复制并清空待保存列表
    const entries = pendingRef.current.slice();
    pendingRef.current = [];

    // 按 storeName 分组
    const grouped = new Map<string, Map<string, any>>();
    for (const entry of entries) {
      if (!grouped.has(entry.storeName)) {
        grouped.set(entry.storeName, new Map());
      }
      grouped.get(entry.storeName)!.set(entry.key, entry.data);
    }

    // 批量保存每个 store
    try {
      const promises: Promise<void>[] = [];
      for (const [storeName, dataMap] of grouped) {
        promises.push(adapter.saveBatch(storeName, dataMap));
      }
      await Promise.all(promises);
      handlersRef.current?.onSaveSuccess?.(entries);
    } catch (err) {
      console.error('[useDebouncedStorage] batch save failed:', err);
      // 保存失败的数据重新加入队列
      for (const entry of entries) {
        pendingRef.current.push(entry);
      }
      handlersRef.current?.onSaveError?.(entries, err);
      // 重新安排防抖
      scheduleTimer();
    }
  }, [adapter]);

  /**
   * 安排防抖定时器
   */
  const scheduleTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      doSave();
    }, delay);
  }, [doSave, delay]);

  /**
   * 防抖保存数据
   *
   * 将数据标记为"待保存"，启动/重置防抖定时器。
   * 同一 key 的多次调用会覆盖之前的数据。
   *
   * @param storeName 存储名称
   * @param key       主键
   * @param data      待保存的数据
   */
  const debouncedSave = useCallback((storeName: string, key: string, data: any) => {
    // 去重：同一 storeName + key 仅保留最新值
    const existingIndex = pendingRef.current.findIndex(
      (entry) => entry.storeName === storeName && entry.key === key
    );
    if (existingIndex >= 0) {
      pendingRef.current[existingIndex].data = data;
    } else {
      pendingRef.current.push({ storeName, key, data });
    }
    scheduleTimer();
  }, [scheduleTimer]);

  /**
   * 立即保存所有待保存数据
   *
   * 跳过防抖等待，直接执行批量写入。
   */
  const flush = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    doSave();
  }, [doSave]);

  /**
   * 取消待保存的数据
   *
   * 清空所有待保存数据，不执行写入操作。
   */
  const cancel = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    pendingRef.current = [];
  }, []);

  // 组件卸载时自动 flush
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      // 组件卸载前尽可能保存数据
      if (pendingRef.current.length > 0) {
        // 注意：组件卸载期间异步操作可能被中断
        // 这里直接使用 adapter.saveBatch 同步概念，但实际是异步的
        // 我们需要立即触发保存，即使组件即将卸载
        const entries = pendingRef.current.slice();
        pendingRef.current = [];
        const grouped = new Map<string, Map<string, any>>();
        for (const entry of entries) {
          if (!grouped.has(entry.storeName)) {
            grouped.set(entry.storeName, new Map());
          }
          grouped.get(entry.storeName)!.set(entry.key, entry.data);
        }
        for (const [storeName, dataMap] of grouped) {
          adapter.saveBatch(storeName, dataMap).catch(() => {});
        }
      }
    };
  }, [adapter]);

  return {
    debouncedSave,
    flush,
    cancel,
  };
}