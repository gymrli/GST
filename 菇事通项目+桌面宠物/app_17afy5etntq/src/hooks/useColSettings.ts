import { useCallback, useEffect, useState } from 'react';
import {
  loadColVisibility,
  saveColVisibility,
  loadColRenames,
  saveColRenames,
  loadSimpleCustomColumns,
  saveSimpleCustomColumns,
  loadColValueMap,
  saveColValueMap,
  type ColVisibility,
  type ColRenames,
  type SimpleCustomColumn,
} from '@/services/pieceworkColSettings';
import { useDataRestoreListener } from '@/hooks/useDataRestoreListener';

/**
 * 列显隐配置 Hook（产能数据三页共用）
 *
 * - 惰性初始化 loadColVisibility（含旧裸键回退迁移）；
 * - toggle/reset 后由 effect 即时持久化（同步 localStorage，体积极小无防抖必要）；
 * - 订阅 useDataRestoreListener：下载还原（LOCAL_DATA_RESTORED_EVENT）与跨标签页
 *   storage 事件后即时重读，无需刷新页面。
 *
 * @param dataType 备份 data_type（同时作为 localStorage 键名）
 * @param defaults 默认显隐（请传入模块级常量，保证引用稳定）
 */
export function useColSettings(
  dataType: string,
  defaults: ColVisibility
): {
  visibility: ColVisibility;
  toggle: (key: string) => void;
  reset: () => void;
  /** 批量合并写入（统一表头设置弹窗保存用；缺键不动，只覆盖传入键） */
  set: (patch: ColVisibility) => void;
} {
  const [visibility, setVisibility] = useState<ColVisibility>(() =>
    loadColVisibility(dataType, defaults)
  );

  const toggle = useCallback((key: string) => {
    setVisibility((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const set = useCallback((patch: ColVisibility) => {
    setVisibility((prev) => ({ ...prev, ...patch }));
  }, []);

  const reset = useCallback(() => {
    setVisibility({ ...defaults });
  }, [defaults]);

  // 配置变更即时持久化（含首次挂载写回，幂等且顺带完成裸键→scoped 键迁移）
  useEffect(() => {
    saveColVisibility(dataType, visibility);
  }, [dataType, visibility]);

  // 下载还原 / 跨标签页修改后即时重读
  useDataRestoreListener(
    useCallback(() => {
      setVisibility(loadColVisibility(dataType, defaults));
    }, [dataType, defaults])
  );

  return { visibility, toggle, reset, set };
}

/**
 * 列名映射 Hook（task3，产能数据三页共用）
 *
 * - 改名只改显示名，数据键（列键/菇类 typeId）不变；
 * - setRename 传空串 = 清除该条映射（恢复默认名）；resetRenames 全量恢复；
 * - 变更即时持久化；订阅 useDataRestoreListener 还原后重读。
 *
 * @param dataType 备份 data_type（同时作为 localStorage 键名）
 */
export function useColRenames(dataType: string): {
  renames: ColRenames;
  setRename: (colKey: string, name: string, mushroomTypeId?: string) => void;
  resetRenames: () => void;
} {
  const [renames, setRenames] = useState<ColRenames>(() => loadColRenames(dataType));

  const setRename = useCallback((colKey: string, name: string, mushroomTypeId?: string) => {
    setRenames((prev) => {
      // 深拷贝两层结构，保证嵌套字段变更能触发 re-render 与持久化 effect
      const next: ColRenames = { columns: { ...prev.columns }, mushrooms: {} };
      for (const [group, map] of Object.entries(prev.mushrooms)) {
        next.mushrooms[group] = { ...map };
      }
      if (mushroomTypeId) {
        const groupMap = { ...(next.mushrooms[colKey] || {}) };
        if (name.trim()) groupMap[mushroomTypeId] = name;
        else delete groupMap[mushroomTypeId]; // 空串 = 清除该条映射
        next.mushrooms[colKey] = groupMap;
      } else {
        if (name.trim()) next.columns[colKey] = name;
        else delete next.columns[colKey];
      }
      return next;
    });
  }, []);

  const resetRenames = useCallback(() => {
    setRenames({ columns: {}, mushrooms: {} });
  }, []);

  // 变更即时持久化（含首次挂载写回，幂等）
  useEffect(() => {
    saveColRenames(dataType, renames);
  }, [dataType, renames]);

  // 下载还原 / 跨标签页修改后即时重读
  useDataRestoreListener(
    useCallback(() => {
      setRenames(loadColRenames(dataType));
    }, [dataType])
  );

  return { renames, setRename, resetRenames };
}

/**
 * 简化自定义列定义 Hook（task3，EmployeePiecework / ProductionAnalysis 共用，无班次概念）
 *
 * - 列 id 用 cc_<timestamp>_<rand> 稳定标识（对齐 RoomProduction genCustomColId）；
 * - 变更即时持久化；订阅 useDataRestoreListener 还原后重读。
 */
export function useCustomColumns(dataType: string): {
  columns: SimpleCustomColumn[];
  addColumn: (name: string) => SimpleCustomColumn | null;
  renameColumn: (id: string, name: string) => void;
  removeColumn: (id: string) => void;
  toggleVisible: (id: string) => void;
} {
  const [columns, setColumns] = useState<SimpleCustomColumn[]>(() =>
    loadSimpleCustomColumns(dataType)
  );

  const addColumn = useCallback((name: string): SimpleCustomColumn | null => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const col: SimpleCustomColumn = {
      id: 'cc_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name: trimmed,
      visible: true,
    };
    setColumns((prev) => [...prev, col]);
    return col;
  }, []);

  const renameColumn = useCallback((id: string, name: string) => {
    setColumns((prev) => prev.map((c) => (c.id === id ? { ...c, name } : c)));
  }, []);

  const removeColumn = useCallback((id: string) => {
    setColumns((prev) => prev.filter((c) => c.id !== id));
  }, []);

  const toggleVisible = useCallback((id: string) => {
    setColumns((prev) => prev.map((c) => (c.id === id ? { ...c, visible: !c.visible } : c)));
  }, []);

  // 变更即时持久化（含首次挂载写回，幂等）
  useEffect(() => {
    saveSimpleCustomColumns(dataType, columns);
  }, [dataType, columns]);

  // 下载还原 / 跨标签页修改后即时重读
  useDataRestoreListener(
    useCallback(() => {
      setColumns(loadSimpleCustomColumns(dataType));
    }, [dataType])
  );

  return { columns, addColumn, renameColumn, removeColumn, toggleVisible };
}

/**
 * 自定义列字符串表 Hook（EmployeePiecework / ProductionAnalysis 共用）
 *
 * - 行键由调用方拼好（稳定 id + 日期字符串，见架构文档 §1.4），本 hook 只负责
 *   `${rowKey}_${colId}` 的最终键拼装与读写；
 * - 值为任意字符串（支持汉字）；setValue 传空串/纯空白 = 删除该键（空值不落存储）；
 * - 变更即时持久化；订阅 useDataRestoreListener 还原后重读
 *   （还原数据中的存量数字由 parseStringMap 规范化为字符串）。
 */
export function useStringMap(dataType: string): {
  values: Record<string, string>;
  setValue: (rowKey: string, colId: string, value: string) => void;
  removeByColId: (colId: string) => void;
} {
  const [values, setValues] = useState<Record<string, string>>(() => loadColValueMap(dataType));

  const setValue = useCallback((rowKey: string, colId: string, value: string) => {
    const key = `${rowKey}_${colId}`;
    setValues((prev) => {
      if (value.trim() === '') {
        // 空串/纯空白 = 删除该键（空值不落存储）
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      }
      if (prev[key] === value) return prev;
      return { ...prev, [key]: value };
    });
  }, []);

  // 删除自定义列时清理以其 id 结尾的全部数值键（对齐 RoomProduction 既有清理逻辑）
  const removeByColId = useCallback((colId: string) => {
    const suffix = `_${colId}`;
    setValues((prev) => {
      const next: Record<string, string> = {};
      let changed = false;
      for (const [k, v] of Object.entries(prev)) {
        if (k.endsWith(suffix)) changed = true;
        else next[k] = v;
      }
      return changed ? next : prev;
    });
  }, []);

  // 变更即时持久化（含首次挂载写回，幂等）
  useEffect(() => {
    saveColValueMap(dataType, values);
  }, [dataType, values]);

  // 下载还原 / 跨标签页修改后即时重读
  useDataRestoreListener(
    useCallback(() => {
      setValues(loadColValueMap(dataType));
    }, [dataType])
  );

  return { values, setValue, removeByColId };
}
