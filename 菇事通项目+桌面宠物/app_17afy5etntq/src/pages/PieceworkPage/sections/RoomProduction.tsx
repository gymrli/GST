import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { useAppData } from '@/components/Layout';
import {
  calcRoomProductionFromPiecework,
} from '@/data/personnel';
import {
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from '@/components/ui/table';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Download, Database } from 'lucide-react';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';
import { handleCellKeyDown } from '@/utils/tableNavigation';
import { useColSettings, useColRenames } from '@/hooks/useColSettings';
import { useDataRestoreListener } from '@/hooks/useDataRestoreListener';
import { PieceworkColumnConfigDialog } from '@/components/PieceworkColumnConfigDialog';
import {
  loadCustomColumns,
  saveCustomColumns,
  loadRoomExtraColName,
  saveRoomExtraColName,
  loadRoomExtraColValues,
  saveRoomExtraColValues,
  loadRoomCustomColValues,
  saveRoomCustomColValues,
  ROOM_DEFAULT_VISIBILITY,
  DATA_TYPE_ROOM_COL_VISIBILITY,
  DATA_TYPE_ROOM_COL_RENAMES,
  getDisplayName,
  isMushroomColVisible,
  type CustomColumn,
} from '@/services/pieceworkColSettings';

const YEAR_OPTIONS = [2024, 2025, 2026, 2027, 2028];
const MONTH_OPTIONS = Array.from({ length: 12 }, (_, i) => i + 1);

const DEFAULT_COL_NAME = '切根重量(kg)';

function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

function genCustomColId(): string {
  return 'cc_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

export default function RoomProduction() {
  const {
    pieceworkRecords,
    attendanceRecords,
    mushroomConfig,
  } = useAppData();

  // 查询条件
  const [roomFilter, setRoomFilter] = useState('全部');
  const [year, setYear] = useState(2026);
  const [month, setMonth] = useState(7);
  const [dayInput, setDayInput] = useState('');

  // 自定义列名（默认"切根重量(kg)"，可编辑；user 作用域 + 服务端同步，旧裸键回退迁移）
  // task3：改名入口收敛到「表头设置」面板 ✎，extraColName 机制原样保留
  //（显示名优先级：renames.dayExtra/nightExtra > extraColName > 默认名，零迁移）
  const [extraColName, setExtraColName] = useState(() => {
    return loadRoomExtraColName() || DEFAULT_COL_NAME;
  });

  // 自定义列数值：{ `${roomNumber}_${'day'|'night'}`: number }（user 作用域 + 同步）
  const [extraValues, setExtraValues] = useState<Record<string, number>>(() => loadRoomExtraColValues());

  // 表头动态设置：列可见性（升级为「localStorage(user 作用域) + 服务端同步」，
  // 行为与旧版一致：缺键=显示、读取时与默认值合并、roomNumber 为锁定列不入面板）
  const {
    visibility: colVisibility,
    set: setColVisibility,
  } = useColSettings(DATA_TYPE_ROOM_COL_VISIBILITY, ROOM_DEFAULT_VISIBILITY);

  // 统一表头设置弹窗（2026-10-18 需求 二-1：与 HRM 同款交互，本页配置独立存储）
  const [colCfgOpen, setColCfgOpen] = useState(false);

  // 列名映射（task3）：其余现有列的改名层，表头/面板/导出三处同源取名
  const { renames, setRename, resetRenames } = useColRenames(DATA_TYPE_ROOM_COL_RENAMES);

  /** 显示名快捷函数：统一经 getDisplayName 解析（自定义名优先，空/缺 = 默认名） */
  const dispName = useCallback(
    (defaultName: string, colKey: string, mushroomTypeId?: string) =>
      getDisplayName(defaultName, renames, colKey, mushroomTypeId),
    [renames]
  );

  // === 动态自定义列 ===
  // 列定义（名称/班次/显隐）与数值数据均纳入同步范围
  const [customColumns, setCustomColumns] = useState<CustomColumn[]>(() => loadCustomColumns());

  // 自定义列数值：{ `${roomNumber}_${shift}_${colId}`: number }（user 作用域 + 同步）
  const [customColValues, setCustomColValues] = useState<Record<string, number>>(() => loadRoomCustomColValues());

  // 新增自定义列的临时表单（班次由统一表头设置弹窗的新增表单选择）
  const [newColShift, setNewColShift] = useState<'day' | 'night' | 'base'>('day');

  // 保存自定义列定义（useColSettings 内部已负责列显隐的持久化）
  useEffect(() => {
    saveCustomColumns(customColumns);
  }, [customColumns]);

  // 下载还原后即时重读自定义列定义 + 手动输入数据（列显隐由 useColSettings 内部订阅处理）
  useDataRestoreListener(
    useCallback(() => {
      setCustomColumns(loadCustomColumns());
      setExtraColName(loadRoomExtraColName() || DEFAULT_COL_NAME);
      setExtraValues(loadRoomExtraColValues());
      setCustomColValues(loadRoomCustomColValues());
    }, [])
  );

  // 自动保存（3s 防抖；user 作用域键 + 服务端同步）
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => {
      saveRoomExtraColValues(extraValues);
      saveRoomExtraColName(extraColName);
      saveRoomCustomColValues(customColValues);
    }, 3000);
    return () => {
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, [extraValues, extraColName, customColValues]);

  const mushroomTypes = useMemo(() => mushroomConfig.types, [mushroomConfig]);

  /** 逐菇类显隐（逐列键缺省回退旧组开关，存量配置零迁移） */
  const visibleDayMushroomTypes = useMemo(
    () => mushroomTypes.filter((mt) => isMushroomColVisible(colVisibility, 'dayMushrooms', mt.id)),
    [mushroomTypes, colVisibility]
  );
  const visibleNightMushroomTypes = useMemo(
    () => mushroomTypes.filter((mt) => isMushroomColVisible(colVisibility, 'nightMushrooms', mt.id)),
    [mushroomTypes, colVisibility]
  );

  const day = useMemo(() => {
    const trimmed = dayInput.trim();
    if (trimmed === '') return null;
    const num = parseInt(trimmed, 10);
    if (isNaN(num) || num < 1 || num > getDaysInMonth(year, month)) return null;
    return num;
  }, [dayInput, year, month]);

  const dateStr = useMemo(() => {
    if (!day) return '';
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }, [year, month, day]);

  // 从员工产能计件记录中推导生育室产能汇总
  const summaries = useMemo(
    () =>
      calcRoomProductionFromPiecework(
        pieceworkRecords,
        attendanceRecords,
        mushroomConfig,
        year,
        month,
        day
      ),
    [pieceworkRecords, attendanceRecords, mushroomConfig, year, month, day]
  );

  // 获取所有生育室号（从推导结果中提取）
  const allRoomNumbers = useMemo(() => {
    const set = new Set<string>();
    summaries.forEach((s) => set.add(s.roomNumber));
    return Array.from(set).sort();
  }, [summaries]);

  // 按生育室号筛选
  const filteredSummaries = useMemo(() => {
    if (roomFilter === '全部') return summaries;
    return summaries.filter((s) => s.roomNumber === roomFilter);
  }, [summaries, roomFilter]);

  // 计算当前查询条件下的白班/夜班采菇人数汇总
  const workerCountSummary = useMemo(() => {
    const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;
    const dayWorkerIds = new Set<string>();
    const nightWorkerIds = new Set<string>();

    pieceworkRecords.forEach((r) => {
      if (day) {
        if (r.date !== dateStr) return;
      } else {
        if (!r.date.startsWith(monthPrefix)) return;
      }
      if (!r.remark) return;
      const attendance = attendanceRecords.find(
        (a) => a.employeeId === r.employeeId && a.date === r.date
      );
      if (!attendance || (attendance.status !== 'full' && attendance.status !== 'half')) return;
      if (r.remark.includes('白班')) {
        dayWorkerIds.add(day ? r.employeeId : `${r.date}_${r.employeeId}`);
      }
      if (r.remark.includes('夜班')) {
        nightWorkerIds.add(day ? r.employeeId : `${r.date}_${r.employeeId}`);
      }
    });
    return { day: dayWorkerIds.size, night: nightWorkerIds.size };
  }, [pieceworkRecords, attendanceRecords, day, dateStr, year, month]);

  // 切根重量值操作
  const getExtraValue = useCallback((roomNumber: string, shift: 'day' | 'night') => {
    return extraValues[`${roomNumber}_${shift}`] ?? 0;
  }, [extraValues]);

  const handleExtraValueChange = useCallback((roomNumber: string, shift: 'day' | 'night', value: number) => {
    setExtraValues((prev) => ({ ...prev, [`${roomNumber}_${shift}`]: value }));
  }, []);

  // 自定义列值操作
  const getCustomColValue = useCallback((roomNumber: string, colId: string) => {
    return customColValues[`${roomNumber}_${colId}`] ?? 0;
  }, [customColValues]);

  const handleCustomColValueChange = useCallback((roomNumber: string, colId: string, value: number) => {
    setCustomColValues((prev) => ({ ...prev, [`${roomNumber}_${colId}`]: value }));
  }, []);

  // 删除自定义列
  const handleDeleteCustomCol = useCallback((id: string) => {
    const col = customColumns.find((c) => c.id === id);
    setCustomColumns((prev) => prev.filter((c) => c.id !== id));
    // 清理对应数值
    setCustomColValues((prev) => {
      const next: Record<string, number> = {};
      Object.entries(prev).forEach(([k, v]) => {
        if (!k.endsWith(`_${id}`)) next[k] = v;
      });
      return next;
    });
    if (col) toast.success(`已删除列：${col.name}`);
  }, [customColumns]);

  // 切换自定义列可见性
  const toggleCustomColVisible = useCallback((id: string) => {
    setCustomColumns((prev) => prev.map((c) => c.id === id ? { ...c, visible: !c.visible } : c));
  }, []);

  // 重命名自定义列
  const handleRenameCustomCol = useCallback((id: string, name: string) => {
    setCustomColumns((prev) => prev.map((c) => c.id === id ? { ...c, name } : c));
  }, []);

  /** 自定义列已有数据行数（删除前提示） */
  const getCustomColDataCount = useCallback(
    (colId: string) => Object.keys(customColValues).filter((k) => k.endsWith(`_${colId}`)).length,
    [customColValues]
  );

  /** 统一表头设置保存：显隐/改名/自定义列增删改回写本页持久层 */
  const handleSaveColumnConfig = useCallback(
    (data: {
      visibility: Record<string, boolean>;
      renames: { renameKey: string; name: string; mushroomTypeId?: string }[];
      customAdded: string[];
      customRemoved: string[];
      customRenamed: { id: string; name: string }[];
      customVisibility: { id: string; visible: boolean }[];
    }) => {
      setColVisibility(data.visibility);
      data.renames.forEach((r) => setRename(r.renameKey, r.name, r.mushroomTypeId));
      data.customRemoved.forEach((id) => handleDeleteCustomCol(id));
      data.customAdded.forEach((name) => {
        const newCol: CustomColumn = {
          id: genCustomColId(),
          name,
          shift: newColShift,
          visible: true,
        };
        setCustomColumns((prev) => [...prev, newCol]);
        toast.success(`已新增列：${name}`);
      });
      data.customRenamed.forEach((r) => handleRenameCustomCol(r.id, r.name));
      data.customVisibility.forEach((v) => toggleCustomColVisible(v.id));
    },
    [setColVisibility, setRename, handleDeleteCustomCol, newColShift, handleRenameCustomCol, toggleCustomColVisible]
  );

  // === 导出Excel ===
  const handleExport = useCallback(() => {
    if (filteredSummaries.length === 0) {
      toast.error('暂无数据可导出');
      return;
    }

    const N = filteredSummaries.length;
    const dateLabel = day ? dateStr : `${year}年${month}月`;
    const mushroomCount = mushroomTypes.length;

    // 按班次分组的自定义列
    const baseCustomCols = customColumns.filter((c) => c.shift === 'base' && c.visible);
    const dayCustomCols = customColumns.filter((c) => c.shift === 'day' && c.visible);
    const nightCustomCols = customColumns.filter((c) => c.shift === 'night' && c.visible);

    // === 构建表头 ===
    const header: (string | null)[] = [];
    // 基础列（表头用当前生效显示名：自定义名 > extraColName > 默认名）
    if (colVisibility.roomNumber) header.push('生育室号');
    if (colVisibility.harvestDate) header.push(dispName('采收日期', 'harvestDate'));
    if (colVisibility.totalOutput) header.push(dispName('合计产量(kg)', 'totalOutput'));
    // 基础自定义列
    baseCustomCols.forEach((c) => header.push(`${c.name}(kg)`));

    // 白班
    const dayHeaderStart = header.length;
    header.push(null); // 白班分组标题占位
    if (colVisibility.dayTotal) header.push(dispName('总产量(kg)', 'dayTotal'));
    visibleDayMushroomTypes.forEach((mt) => header.push(dispName(`${mt.name}(kg)`, 'dayMushrooms', mt.id)));
    if (colVisibility.dayExtra) header.push(dispName(extraColName, 'dayExtra'));
    dayCustomCols.forEach((c) => header.push(`${c.name}(kg)`));
    const dayHeaderEnd = header.length - 1;

    // 夜班
    const nightHeaderStart = header.length;
    header.push(null); // 夜班分组标题占位
    if (colVisibility.nightTotal) header.push(dispName('总产量(kg)', 'nightTotal'));
    visibleNightMushroomTypes.forEach((mt) => header.push(dispName(`${mt.name}(kg)`, 'nightMushrooms', mt.id)));
    if (colVisibility.nightExtra) header.push(dispName(extraColName, 'nightExtra'));
    nightCustomCols.forEach((c) => header.push(`${c.name}(kg)`));
    const nightHeaderEnd = header.length - 1;

    const auxCol = header.length;

    // === 白班数据 ===
    let dayGrandTotal = 0;
    let dayExtraTotal = 0;
    const dayMushroomTotals: Record<string, number> = {};
    mushroomTypes.forEach((mt) => { dayMushroomTotals[mt.id] = 0; });
    const dayCustomTotals: Record<string, number> = {};
    dayCustomCols.forEach((c) => { dayCustomTotals[c.id] = 0; });

    const dayDataRows: (string | number)[][] = filteredSummaries.map((s) => {
      const total = s.dayShift?.total ?? 0;
      dayGrandTotal += total;
      dayExtraTotal += getExtraValue(s.roomNumber, 'day');
      dayCustomCols.forEach((c) => {
        dayCustomTotals[c.id] += getCustomColValue(s.roomNumber, c.id);
      });
      mushroomTypes.forEach((mt) => {
        dayMushroomTotals[mt.id] += s.dayShift?.mushrooms[mt.id] || 0;
      });
      const row: (string | number)[] = [];
      if (colVisibility.roomNumber) row.push(s.roomNumber);
      if (colVisibility.harvestDate) row.push('');
      if (colVisibility.totalOutput) row.push(Number(total.toFixed(2)));
      baseCustomCols.forEach((c) => row.push(getCustomColValue(s.roomNumber, c.id)));
      // 白班数据
      if (colVisibility.dayTotal) row.push(Number(total.toFixed(2)));
      visibleDayMushroomTypes.forEach((mt) => row.push(Number((s.dayShift?.mushrooms[mt.id] ?? 0).toFixed(2))));
      if (colVisibility.dayExtra) row.push(getExtraValue(s.roomNumber, 'day'));
      dayCustomCols.forEach((c) => row.push(getCustomColValue(s.roomNumber, c.id)));
      // 夜班数据
      if (colVisibility.nightTotal) row.push(Number((s.nightShift?.total ?? 0).toFixed(2)));
      visibleNightMushroomTypes.forEach((mt) => row.push(Number((s.nightShift?.mushrooms[mt.id] ?? 0).toFixed(2))));
      if (colVisibility.nightExtra) row.push(getExtraValue(s.roomNumber, 'night'));
      nightCustomCols.forEach((c) => row.push(getCustomColValue(s.roomNumber, c.id)));
      return row;
    });

    // 白班合计行
    const dayTotalRow: (string | number)[] = [];
    if (colVisibility.roomNumber) dayTotalRow.push('合计');
    if (colVisibility.harvestDate) dayTotalRow.push('');
    if (colVisibility.totalOutput) dayTotalRow.push(Number(dayGrandTotal.toFixed(2)));
    baseCustomCols.forEach((c) => dayTotalRow.push(''));
    if (colVisibility.dayTotal) dayTotalRow.push(Number(dayGrandTotal.toFixed(2)));
    visibleDayMushroomTypes.forEach((mt) => dayTotalRow.push(Number(dayMushroomTotals[mt.id].toFixed(2))));
    if (colVisibility.dayExtra) dayTotalRow.push(Number(dayExtraTotal.toFixed(2)));
    dayCustomCols.forEach((c) => dayTotalRow.push(Number(dayCustomTotals[c.id].toFixed(2))));
    if (colVisibility.nightTotal) dayTotalRow.push('');
    visibleNightMushroomTypes.forEach(() => dayTotalRow.push(''));
    if (colVisibility.nightExtra) dayTotalRow.push('');
    nightCustomCols.forEach(() => dayTotalRow.push(''));

    const dayTotalRowFull: (string | number | null)[] = [...dayTotalRow];
    while (dayTotalRowFull.length < auxCol) dayTotalRowFull.push(null);
    dayTotalRowFull.push('有效采菇人数', workerCountSummary.day);

    const dayAvg = workerCountSummary.day > 0
      ? Number((dayGrandTotal / workerCountSummary.day).toFixed(2))
      : 0;
    const dayAvgRow: (string | number | null)[] = [];
    while (dayAvgRow.length < auxCol) dayAvgRow.push(null);
    dayAvgRow.push('平均每人采摘(kg)', dayAvg);

    // === 夜班数据 ===
    let nightGrandTotal = 0;
    let nightExtraTotal = 0;
    const nightMushroomTotals: Record<string, number> = {};
    mushroomTypes.forEach((mt) => { nightMushroomTotals[mt.id] = 0; });
    const nightCustomTotals: Record<string, number> = {};
    nightCustomCols.forEach((c) => { nightCustomTotals[c.id] = 0; });

    const nightDataRows: (string | number)[][] = filteredSummaries.map((s) => {
      const total = s.nightShift?.total ?? 0;
      nightGrandTotal += total;
      nightExtraTotal += getExtraValue(s.roomNumber, 'night');
      nightCustomCols.forEach((c) => {
        nightCustomTotals[c.id] += getCustomColValue(s.roomNumber, c.id);
      });
      mushroomTypes.forEach((mt) => {
        nightMushroomTotals[mt.id] += s.nightShift?.mushrooms[mt.id] || 0;
      });
      const row: (string | number)[] = [];
      if (colVisibility.roomNumber) row.push(s.roomNumber);
      if (colVisibility.harvestDate) row.push('');
      if (colVisibility.totalOutput) row.push(Number(total.toFixed(2)));
      baseCustomCols.forEach((c) => row.push(getCustomColValue(s.roomNumber, c.id)));
      if (colVisibility.dayTotal) row.push('');
      visibleDayMushroomTypes.forEach(() => row.push(''));
      if (colVisibility.dayExtra) row.push('');
      dayCustomCols.forEach(() => row.push(''));
      if (colVisibility.nightTotal) row.push(Number(total.toFixed(2)));
      visibleNightMushroomTypes.forEach((mt) => row.push(Number((s.nightShift?.mushrooms[mt.id] ?? 0).toFixed(2))));
      if (colVisibility.nightExtra) row.push(getExtraValue(s.roomNumber, 'night'));
      nightCustomCols.forEach((c) => row.push(getCustomColValue(s.roomNumber, c.id)));
      return row;
    });

    // 夜班合计行
    const nightTotalRow: (string | number)[] = [];
    if (colVisibility.roomNumber) nightTotalRow.push('合计');
    if (colVisibility.harvestDate) nightTotalRow.push('');
    if (colVisibility.totalOutput) nightTotalRow.push(Number(nightGrandTotal.toFixed(2)));
    baseCustomCols.forEach((c) => nightTotalRow.push(''));
    if (colVisibility.dayTotal) nightTotalRow.push('');
    visibleDayMushroomTypes.forEach(() => nightTotalRow.push(''));
    if (colVisibility.dayExtra) nightTotalRow.push('');
    dayCustomCols.forEach(() => nightTotalRow.push(''));
    if (colVisibility.nightTotal) nightTotalRow.push(Number(nightGrandTotal.toFixed(2)));
    visibleNightMushroomTypes.forEach((mt) => nightTotalRow.push(Number(nightMushroomTotals[mt.id].toFixed(2))));
    if (colVisibility.nightExtra) nightTotalRow.push(Number(nightExtraTotal.toFixed(2)));
    nightCustomCols.forEach((c) => nightTotalRow.push(Number(nightCustomTotals[c.id].toFixed(2))));

    const nightTotalRowFull: (string | number | null)[] = [...nightTotalRow];
    while (nightTotalRowFull.length < auxCol) nightTotalRowFull.push(null);
    nightTotalRowFull.push('有效采菇人数', workerCountSummary.night);

    const nightAvg = workerCountSummary.night > 0
      ? Number((nightGrandTotal / workerCountSummary.night).toFixed(2))
      : 0;
    const nightAvgRow: (string | number | null)[] = [];
    while (nightAvgRow.length < auxCol) nightAvgRow.push(null);
    nightAvgRow.push('平均每人采摘(kg)', nightAvg);

    // 合并第一行表头（带分组）
    const headerRow1: (string | null)[] = [];
    const headerRow2: (string | null)[] = [];
    // 基础列
    if (colVisibility.roomNumber) { headerRow1.push('生育室号'); headerRow2.push(null); }
    if (colVisibility.harvestDate) { headerRow1.push(dispName('采收日期', 'harvestDate')); headerRow2.push(null); }
    if (colVisibility.totalOutput) { headerRow1.push(dispName('合计产量(kg)', 'totalOutput')); headerRow2.push(null); }
    baseCustomCols.forEach((c) => { headerRow1.push(`${c.name}(kg)`); headerRow2.push(null); });

    // 白班分组
    const dayGroupCols: (string | null)[] = [];
    if (colVisibility.dayTotal) dayGroupCols.push(dispName('总产量(kg)', 'dayTotal'));
    visibleDayMushroomTypes.forEach((mt) => dayGroupCols.push(dispName(`${mt.name}(kg)`, 'dayMushrooms', mt.id)));
    if (colVisibility.dayExtra) dayGroupCols.push(dispName(extraColName, 'dayExtra'));
    dayCustomCols.forEach((c) => dayGroupCols.push(`${c.name}(kg)`));
    if (dayGroupCols.length > 0) {
      headerRow1.push('白班');
      for (let i = 1; i < dayGroupCols.length; i++) headerRow1.push(null);
      dayGroupCols.forEach((h) => headerRow2.push(h));
    }

    // 夜班分组
    const nightGroupCols: (string | null)[] = [];
    if (colVisibility.nightTotal) nightGroupCols.push(dispName('总产量(kg)', 'nightTotal'));
    visibleNightMushroomTypes.forEach((mt) => nightGroupCols.push(dispName(`${mt.name}(kg)`, 'nightMushrooms', mt.id)));
    if (colVisibility.nightExtra) nightGroupCols.push(dispName(extraColName, 'nightExtra'));
    nightCustomCols.forEach((c) => nightGroupCols.push(`${c.name}(kg)`));
    if (nightGroupCols.length > 0) {
      headerRow1.push('夜班');
      for (let i = 1; i < nightGroupCols.length; i++) headerRow1.push(null);
      nightGroupCols.forEach((h) => headerRow2.push(h));
    }

    // === 组装所有行 ===
    const allRows: (string | number | null)[][] = [
      headerRow1,
      headerRow2,
      ...dayDataRows,
      dayTotalRowFull,
      dayAvgRow,
      [],
      ...nightDataRows,
      nightTotalRowFull,
      nightAvgRow,
    ];

    const ws = XLSX.utils.aoa_to_sheet(allRows);

    const merges: XLSX.Range[] = [];
    // 基础列 rowSpan
    let baseColIdx = 0;
    if (colVisibility.roomNumber) { merges.push({ s: { r: 0, c: baseColIdx }, e: { r: 1, c: baseColIdx } }); baseColIdx++; }
    if (colVisibility.harvestDate) { merges.push({ s: { r: 0, c: baseColIdx }, e: { r: N + 2, c: baseColIdx } }); baseColIdx++; }
    if (colVisibility.totalOutput) { merges.push({ s: { r: 0, c: baseColIdx }, e: { r: 1, c: baseColIdx } }); baseColIdx++; }
    baseCustomCols.forEach(() => { merges.push({ s: { r: 0, c: baseColIdx }, e: { r: 1, c: baseColIdx } }); baseColIdx++; });

    // 白班/夜班合并
    if (dayGroupCols.length > 0) {
      merges.push({ s: { r: 0, c: baseColIdx }, e: { r: 0, c: baseColIdx + dayGroupCols.length - 1 } });
    }
    baseColIdx += dayGroupCols.length;
    if (nightGroupCols.length > 0) {
      merges.push({ s: { r: 0, c: baseColIdx }, e: { r: 0, c: baseColIdx + nightGroupCols.length - 1 } });
    }

    // 日期列合并（day 数据区）
    if (colVisibility.harvestDate && day > 0) {
      const harvestColIdx = colVisibility.roomNumber ? 1 : 0;
      merges.push({ s: { r: 2, c: harvestColIdx }, e: { r: N + 1, c: harvestColIdx } });
    }

    // 日期列合并（night 数据区）
    if (colVisibility.harvestDate && day > 0) {
      const harvestColIdx = colVisibility.roomNumber ? 1 : 0;
      const nightDataStart = N + 4;
      const nightDataEnd = N + 4 + N - 1;
      merges.push({ s: { r: nightDataStart, c: harvestColIdx }, e: { r: nightDataEnd, c: harvestColIdx } });
    }

    ws['!merges'] = merges;

    const colWidths: { wch: number }[] = [];
    if (colVisibility.roomNumber) colWidths.push({ wch: 10 });
    if (colVisibility.harvestDate) colWidths.push({ wch: 20 });
    if (colVisibility.totalOutput) colWidths.push({ wch: 12 });
    baseCustomCols.forEach(() => colWidths.push({ wch: 12 }));
    if (colVisibility.dayTotal) colWidths.push({ wch: 12 });
    visibleDayMushroomTypes.forEach(() => colWidths.push({ wch: 12 }));
    if (colVisibility.dayExtra) colWidths.push({ wch: 14 });
    dayCustomCols.forEach(() => colWidths.push({ wch: 12 }));
    if (colVisibility.nightTotal) colWidths.push({ wch: 12 });
    visibleNightMushroomTypes.forEach(() => colWidths.push({ wch: 12 }));
    if (colVisibility.nightExtra) colWidths.push({ wch: 14 });
    nightCustomCols.forEach(() => colWidths.push({ wch: 12 }));
    colWidths.push({ wch: 16 }, { wch: 10 });
    ws['!cols'] = colWidths;

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '厂房育室产能');
    const fileName = day
      ? `厂房育室产能_${dateStr}.xlsx`
      : `厂房育室产能_${year}年${month}月.xlsx`;
    XLSX.writeFile(wb, fileName);
    toast.success('数据已导出');
  }, [filteredSummaries, mushroomTypes, day, dateStr, year, month, workerCountSummary, extraColName, getExtraValue, customColumns, customColValues, colVisibility, getCustomColValue, dispName]);

  // === 动态列计数 ===
  const dayCustomCols = useMemo(() => customColumns.filter((c) => c.shift === 'day' && c.visible), [customColumns]);
  const nightCustomCols = useMemo(() => customColumns.filter((c) => c.shift === 'night' && c.visible), [customColumns]);
  const baseCustomColsVisible = useMemo(() => customColumns.filter((c) => c.shift === 'base' && c.visible), [customColumns]);

  const visibleDayCols = useMemo(() => {
    let count = 0;
    if (colVisibility.dayTotal) count += 1;
    count += visibleDayMushroomTypes.length;
    if (colVisibility.dayExtra) count += 1;
    count += dayCustomCols.length;
    return count;
  }, [colVisibility, visibleDayMushroomTypes.length, dayCustomCols.length]);

  const visibleNightCols = useMemo(() => {
    let count = 0;
    if (colVisibility.nightTotal) count += 1;
    count += visibleNightMushroomTypes.length;
    if (colVisibility.nightExtra) count += 1;
    count += nightCustomCols.length;
    return count;
  }, [colVisibility, visibleNightMushroomTypes.length, nightCustomCols.length]);

  const totalVisibleColSpan = useMemo(() => {
    let total = 0;
    if (colVisibility.roomNumber) total += 1;
    if (colVisibility.harvestDate) total += 1;
    if (colVisibility.totalOutput) total += 1;
    total += baseCustomColsVisible.length;
    total += visibleDayCols + visibleNightCols;
    return Math.max(total, 1);
  }, [colVisibility, visibleDayCols, visibleNightCols, baseCustomColsVisible.length]);

  // 列可见性辅助变量
  const showRoomNumber = colVisibility.roomNumber;
  const showHarvestDate = colVisibility.harvestDate;
  const showTotalOutput = colVisibility.totalOutput;
  const showDayGroup = visibleDayCols > 0;
  const showNightGroup = visibleNightCols > 0;
  const harvestDateStickyLeft = showRoomNumber ? 96 : 0;

  // 切根重量合计
  const dayExtraSum = useMemo(
    () => filteredSummaries.reduce((sum, s) => sum + getExtraValue(s.roomNumber, 'day'), 0),
    [filteredSummaries, getExtraValue]
  );
  const nightExtraSum = useMemo(
    () => filteredSummaries.reduce((sum, s) => sum + getExtraValue(s.roomNumber, 'night'), 0),
    [filteredSummaries, getExtraValue]
  );

  return (
    <div className="flex flex-col h-full p-4 gap-3 overflow-hidden">
      {/* 工具栏 - 固定不滚动 */}
      <div className="shrink-0 flex flex-col gap-2">
        <div className="flex items-center gap-2">
          {/* 生育室号筛选 */}
          <Select value={roomFilter} onValueChange={setRoomFilter}>
            <SelectTrigger className="w-[140px] h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="全部">全部生育室</SelectItem>
              {allRoomNumbers.map((r) => (
                <SelectItem key={r} value={r}>{r}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* 日期筛选 */}
          <Select value={String(year)} onValueChange={(v) => { setYear(Number(v)); setDayInput(''); }}>
            <SelectTrigger className="w-[80px] h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              {YEAR_OPTIONS.map((y) => <SelectItem key={y} value={String(y)}>{y}年</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={String(month)} onValueChange={(v) => { setMonth(Number(v)); setDayInput(''); }}>
            <SelectTrigger className="w-[70px] h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              {MONTH_OPTIONS.map((m) => <SelectItem key={m} value={String(m)}>{m}月</SelectItem>)}
            </SelectContent>
          </Select>

          <div className="flex items-center gap-1">
            <input
              type="number"
              min={1}
              max={getDaysInMonth(year, month)}
              placeholder="日(可选)"
              value={dayInput}
              onChange={(e) => setDayInput(e.target.value)}
              className="w-[70px] h-8 px-2 text-xs border rounded-md bg-background focus:outline-none focus:ring-2 focus:ring-ring text-center"
            />
          </div>

          <span className={`text-xs px-2 py-0.5 rounded ${day ? 'bg-success/10 text-success border border-success/25' : 'bg-info/10 text-info border border-info/25'}`}>
            {day ? dateStr : `${year}年${month}月汇总`}
          </span>

          {/* 白班/夜班采菇人数显示 */}
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-info/10 border border-info/25">
              <span className="text-xs text-info font-medium">白班采菇人数</span>
              <span className="text-sm font-bold text-info min-w-[20px] text-center">{workerCountSummary.day}</span>
            </div>
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-info/10 border border-info/25">
              <span className="text-xs text-info font-medium">夜班采菇人数</span>
              <span className="text-sm font-bold text-info min-w-[20px] text-center">{workerCountSummary.night}</span>
            </div>
          </div>

          <div className="flex-1" />

          <button
            onClick={handleExport}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors"
          >
            <Download className="size-3.5" />导出数据
          </button>

          {/* 统一表头设置（2026-10-18 二-1：HRM 同款弹窗；生育室号为锁定列不入面板，配置仅本页独立存储） */}
          <PieceworkColumnConfigDialog
            open={colCfgOpen}
            onOpenChange={setColCfgOpen}
            groups={[
              {
                title: '基础',
                items: [
                  {
                    key: 'harvestDate',
                    label: dispName('采收日期', 'harvestDate'),
                    renameKey: 'harvestDate',
                    renamed: dispName('采收日期', 'harvestDate') !== '采收日期',
                  },
                  {
                    key: 'totalOutput',
                    label: dispName('合计产量', 'totalOutput'),
                    renameKey: 'totalOutput',
                    renamed: dispName('合计产量', 'totalOutput') !== '合计产量',
                  },
                ],
              },
              {
                title: '白班',
                items: [
                  {
                    key: 'dayTotal',
                    label: dispName('总产量', 'dayTotal'),
                    renameKey: 'dayTotal',
                    renamed: dispName('总产量', 'dayTotal') !== '总产量',
                  },
                  ...mushroomTypes.map((mt) => {
                    const def = `${mt.name}(kg)`;
                    const label = dispName(def, 'dayMushrooms', mt.id);
                    return {
                      key: 'dayMushrooms',
                      label,
                      renameKey: 'dayMushrooms',
                      mushroomTypeId: mt.id,
                      renamed: label !== def,
                    };
                  }),
                  {
                    key: 'dayExtra',
                    label: dispName(extraColName, 'dayExtra'),
                    renameKey: 'dayExtra',
                    renamed: dispName(extraColName, 'dayExtra') !== extraColName,
                  },
                ],
              },
              {
                title: '夜班',
                items: [
                  {
                    key: 'nightTotal',
                    label: dispName('总产量', 'nightTotal'),
                    renameKey: 'nightTotal',
                    renamed: dispName('总产量', 'nightTotal') !== '总产量',
                  },
                  ...mushroomTypes.map((mt) => {
                    const def = `${mt.name}(kg)`;
                    const label = dispName(def, 'nightMushrooms', mt.id);
                    return {
                      key: 'nightMushrooms',
                      label,
                      renameKey: 'nightMushrooms',
                      mushroomTypeId: mt.id,
                      renamed: label !== def,
                    };
                  }),
                  {
                    key: 'nightExtra',
                    label: dispName(extraColName, 'nightExtra'),
                    renameKey: 'nightExtra',
                    renamed: dispName(extraColName, 'nightExtra') !== extraColName,
                  },
                ],
              },
            ]}
            visibility={colVisibility}
            customColumns={customColumns}
            getCustomColDataCount={getCustomColDataCount}
            onResetNames={resetRenames}
            addPlaceholder="列名，如含水率"
            addSelects={[
              {
                label: '班次',
                value: newColShift,
                options: [
                  { value: 'day', label: '白班' },
                  { value: 'night', label: '夜班' },
                  { value: 'base', label: '基础' },
                ],
                onChange: (v) => setNewColShift(v as 'day' | 'night' | 'base'),
              },
            ]}
            onSave={handleSaveColumnConfig}
          />
        </div>

        {/* 数据来源提示 */}
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Database className="size-3 text-info" />
          <span>数据来源：员工产能计件（生育室房间号 + 备注列班次信息 + 当日出勤状态）</span>
        </div>
      </div>

      {/* 表格 */}
      <div className="flex-1 border rounded-md overflow-hidden flex flex-col">
        <div className="overflow-auto flex-1">
          <table className="w-full caption-bottom text-sm border-collapse">
            <TableHeader>
              <TableRow className="bg-card">
                {/* 基础列 */}
                {showRoomNumber && (
                  <TableHead className="sticky top-0 z-30 bg-card w-24 text-center border-r border-border" style={{ left: 0 }} rowSpan={2}>生育室号</TableHead>
                )}
                {showHarvestDate && (
                  <TableHead className="sticky top-0 z-30 bg-card w-28 text-center border-r border-border" style={{ left: harvestDateStickyLeft }} rowSpan={2}>{dispName('采收日期', 'harvestDate')}</TableHead>
                )}
                {showTotalOutput && (
                  <TableHead className="sticky top-0 z-20 bg-card min-w-[100px] text-center" rowSpan={2}>{dispName('合计产量(kg)', 'totalOutput')}</TableHead>
                )}
                {/* 基础自定义列 */}
                {baseCustomColsVisible.map((c) => (
                  <TableHead key={c.id} className="sticky top-0 z-20 bg-card min-w-[90px] text-center" rowSpan={2}>{c.name}</TableHead>
                ))}
                {/* 白班分组 */}
                {showDayGroup && (
                  <TableHead className="sticky top-0 z-20 bg-info/15 text-center text-info border-l border-info/25" colSpan={visibleDayCols}>白班</TableHead>
                )}
                {/* 夜班分组 */}
                {showNightGroup && (
                  <TableHead className="sticky top-0 z-20 bg-info/15 text-center text-info border-l border-info/25" colSpan={visibleNightCols}>夜班</TableHead>
                )}
              </TableRow>
              <TableRow className="bg-card">
                {showDayGroup && (
                  <>
                    {colVisibility.dayTotal && (
                      <TableHead className="sticky top-7 z-20 bg-info/10 min-w-[90px] text-center border-l border-info/25">{dispName('总产量(kg)', 'dayTotal')}</TableHead>
                    )}
                    {visibleDayMushroomTypes.map((mt) => (
                      <TableHead key={mt.id} className="sticky top-7 z-20 bg-info/10 min-w-[80px] text-center">{dispName(`${mt.name}(kg)`, 'dayMushrooms', mt.id)}</TableHead>
                    ))}
                    {colVisibility.dayExtra && (
                      <TableHead className="sticky top-7 z-20 bg-info/10 min-w-[90px] text-center">
                        {/* 改名入口已收敛到「表头设置」面板 ✎（task3） */}
                        <span>{dispName(extraColName, 'dayExtra')}</span>
                      </TableHead>
                    )}
                    {dayCustomCols.map((c) => (
                      <TableHead key={c.id} className="sticky top-7 z-20 bg-info/10 min-w-[90px] text-center">{c.name}</TableHead>
                    ))}
                  </>
                )}
                {showNightGroup && (
                  <>
                    {colVisibility.nightTotal && (
                      <TableHead className="sticky top-7 z-20 bg-info/10 min-w-[90px] text-center border-l border-info/25">{dispName('总产量(kg)', 'nightTotal')}</TableHead>
                    )}
                    {visibleNightMushroomTypes.map((mt) => (
                      <TableHead key={mt.id} className="sticky top-7 z-20 bg-info/10 min-w-[80px] text-center">{dispName(`${mt.name}(kg)`, 'nightMushrooms', mt.id)}</TableHead>
                    ))}
                    {colVisibility.nightExtra && (
                      <TableHead className="sticky top-7 z-20 bg-info/10 min-w-[90px] text-center">
                        <span>{dispName(extraColName, 'nightExtra')}</span>
                      </TableHead>
                    )}
                    {nightCustomCols.map((c) => (
                      <TableHead key={c.id} className="sticky top-7 z-20 bg-info/10 min-w-[90px] text-center">{c.name}</TableHead>
                    ))}
                  </>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredSummaries.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={totalVisibleColSpan} className="text-center text-muted-foreground py-12">
                    暂无生育室产能数据
                    <div className="text-xs mt-1 text-muted-foreground/70">
                      请先在「员工产能计件」中填写生育室房间号和产量，并在备注中标注班次
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                <>
                  {filteredSummaries.map((s) => (
                    <TableRow key={s.roomNumber} className="group">
                      {showRoomNumber && (
                        <TableCell className="sticky z-10 bg-card text-center font-medium border-r border-border group-hover:bg-muted/50" style={{ left: 0 }}>{s.roomNumber}</TableCell>
                      )}
                      {showHarvestDate && (
                        <TableCell className="sticky z-10 bg-card text-center border-r border-border group-hover:bg-muted/50" style={{ left: harvestDateStickyLeft }}>{s.date}</TableCell>
                      )}
                      {showTotalOutput && (
                        <TableCell className="text-center font-medium text-primary">{s.totalOutput}</TableCell>
                      )}
                      {/* 基础自定义列 */}
                      {baseCustomColsVisible.map((c) => (
                        <TableCell key={c.id} className="text-center">
                          <input
                            type="number"
                            min="0" step="0.1"
                            value={getCustomColValue(s.roomNumber, c.id) || ''}
                            onChange={(e) => handleCustomColValueChange(s.roomNumber, c.id, Number(e.target.value))}
                            className="w-16 px-1 py-0.5 text-xs border rounded bg-card text-center focus:outline-none focus:ring-1 focus:ring-primary"
                            placeholder="-"
                          />
                        </TableCell>
                      ))}
                      {/* 白班数据 */}
                      {showDayGroup && (
                        <>
                          {colVisibility.dayTotal && (
                            <TableCell className="text-center bg-info/5 border-l border-info/25">{s.dayShift?.total ?? '-'}</TableCell>
                          )}
                          {visibleDayMushroomTypes.map((mt) => (
                            <TableCell key={mt.id} className="text-center bg-info/5">
                              {s.dayShift ? (s.dayShift.mushrooms[mt.id] || 0) : '-'}
                            </TableCell>
                          ))}
                          {colVisibility.dayExtra && (
                            <TableCell className="text-center bg-info/5 border-r border-info/25">
                              <input
                                type="number"
                                min="0" step="0.1"
                                value={getExtraValue(s.roomNumber, 'day') || ''}
                                onChange={(e) => handleExtraValueChange(s.roomNumber, 'day', Number(e.target.value))}
                                onKeyDown={(e) => handleCellKeyDown(e, (val) => handleExtraValueChange(s.roomNumber, 'day', Number(val)))}
                                className="w-16 px-1 py-0.5 text-xs border rounded bg-card text-center focus:outline-none focus:ring-1 focus:ring-primary"
                                placeholder="-"
                              />
                            </TableCell>
                          )}
                          {dayCustomCols.map((c) => (
                            <TableCell key={c.id} className="text-center bg-info/5">
                              <input
                                type="number"
                                min="0" step="0.1"
                                value={getCustomColValue(s.roomNumber, c.id) || ''}
                                onChange={(e) => handleCustomColValueChange(s.roomNumber, c.id, Number(e.target.value))}
                                onKeyDown={(e) => handleCellKeyDown(e, (val) => handleCustomColValueChange(s.roomNumber, c.id, Number(val)))}
                                className="w-16 px-1 py-0.5 text-xs border rounded bg-card text-center focus:outline-none focus:ring-1 focus:ring-primary"
                                placeholder="-"
                              />
                            </TableCell>
                          ))}
                        </>
                      )}
                      {/* 夜班数据 */}
                      {showNightGroup && (
                        <>
                          {colVisibility.nightTotal && (
                            <TableCell className="text-center bg-info/5 border-l border-info/25">{s.nightShift?.total ?? '-'}</TableCell>
                          )}
                          {visibleNightMushroomTypes.map((mt) => (
                            <TableCell key={mt.id} className="text-center bg-info/5">
                              {s.nightShift ? (s.nightShift.mushrooms[mt.id] || 0) : '-'}
                            </TableCell>
                          ))}
                          {colVisibility.nightExtra && (
                            <TableCell className="text-center bg-info/5">
                              <input
                                type="number"
                                min="0" step="0.1"
                                value={getExtraValue(s.roomNumber, 'night') || ''}
                                onChange={(e) => handleExtraValueChange(s.roomNumber, 'night', Number(e.target.value))}
                                onKeyDown={(e) => handleCellKeyDown(e, (val) => handleExtraValueChange(s.roomNumber, 'night', Number(val)))}
                                className="w-16 px-1 py-0.5 text-xs border rounded bg-card text-center focus:outline-none focus:ring-1 focus:ring-primary"
                                placeholder="-"
                              />
                            </TableCell>
                          )}
                          {nightCustomCols.map((c) => (
                            <TableCell key={c.id} className="text-center bg-info/5">
                              <input
                                type="number"
                                min="0" step="0.1"
                                value={getCustomColValue(s.roomNumber, c.id) || ''}
                                onChange={(e) => handleCustomColValueChange(s.roomNumber, c.id, Number(e.target.value))}
                                onKeyDown={(e) => handleCellKeyDown(e, (val) => handleCustomColValueChange(s.roomNumber, c.id, Number(val)))}
                                className="w-16 px-1 py-0.5 text-xs border rounded bg-card text-center focus:outline-none focus:ring-1 focus:ring-primary"
                                placeholder="-"
                              />
                            </TableCell>
                          ))}
                        </>
                      )}
                    </TableRow>
                  ))}
                  {/* 合计行 */}
                  <TableRow className="bg-muted/30 font-medium border-t-2 border-border">
                    {showRoomNumber && (
                      <TableCell className="sticky z-10 bg-muted/30 text-center border-r border-border" style={{ left: 0 }}>合计</TableCell>
                    )}
                    {showHarvestDate && (
                      <TableCell className="sticky z-10 bg-muted/30 text-center border-r border-border" style={{ left: harvestDateStickyLeft }}>-</TableCell>
                    )}
                    {showTotalOutput && (
                      <TableCell className="text-center text-primary font-bold">
                        {Number(filteredSummaries.reduce((sum, s) => sum + s.totalOutput, 0).toFixed(2))}
                      </TableCell>
                    )}
                    {/* 基础自定义列合计 */}
                    {baseCustomColsVisible.map((c) => (
                      <TableCell key={c.id} className="text-center font-bold">
                        {Number(filteredSummaries.reduce((sum, s) => sum + getCustomColValue(s.roomNumber, c.id), 0).toFixed(2))}
                      </TableCell>
                    ))}
                    {/* 白班合计 */}
                    {showDayGroup && (
                      <>
                        {colVisibility.dayTotal && (
                          <TableCell className="text-center bg-info/10 border-l border-info/25 font-bold">
                            {Number(filteredSummaries.reduce((sum, s) => sum + (s.dayShift?.total ?? 0), 0).toFixed(2))}
                          </TableCell>
                        )}
                        {visibleDayMushroomTypes.map((mt) => (
                          <TableCell key={mt.id} className="text-center bg-info/10">
                            {Number(filteredSummaries.reduce((sum, s) => sum + (s.dayShift?.mushrooms[mt.id] || 0), 0).toFixed(2))}
                          </TableCell>
                        ))}
                        {colVisibility.dayExtra && (
                          <TableCell className="text-center bg-info/10 border-r border-info/25 font-bold">
                            {Number(dayExtraSum.toFixed(2))}
                          </TableCell>
                        )}
                        {dayCustomCols.map((c) => (
                          <TableCell key={c.id} className="text-center bg-info/10 font-bold">
                            {Number(filteredSummaries.reduce((sum, s) => sum + getCustomColValue(s.roomNumber, c.id), 0).toFixed(2))}
                          </TableCell>
                        ))}
                      </>
                    )}
                    {/* 夜班合计 */}
                    {showNightGroup && (
                      <>
                        {colVisibility.nightTotal && (
                          <TableCell className="text-center bg-info/10 border-l border-info/25 font-bold">
                            {Number(filteredSummaries.reduce((sum, s) => sum + (s.nightShift?.total ?? 0), 0).toFixed(2))}
                          </TableCell>
                        )}
                        {visibleNightMushroomTypes.map((mt) => (
                          <TableCell key={mt.id} className="text-center bg-info/10">
                            {Number(filteredSummaries.reduce((sum, s) => sum + (s.nightShift?.mushrooms[mt.id] || 0), 0).toFixed(2))}
                          </TableCell>
                        ))}
                        {colVisibility.nightExtra && (
                          <TableCell className="text-center bg-info/10 font-bold">
                            {Number(nightExtraSum.toFixed(2))}
                          </TableCell>
                        )}
                        {nightCustomCols.map((c) => (
                          <TableCell key={c.id} className="text-center bg-info/10 font-bold">
                            {Number(filteredSummaries.reduce((sum, s) => sum + getCustomColValue(s.roomNumber, c.id), 0).toFixed(2))}
                          </TableCell>
                        ))}
                      </>
                    )}
                  </TableRow>
                </>
              )}
            </TableBody>
          </table>
        </div>
      </div>

      {/* 采菇人数统计说明 */}
      <div className="shrink-0 text-xs text-muted-foreground bg-muted rounded-md p-3">
        <span className="font-medium text-foreground">数据说明：</span>
        各生育室产能数据来源于「员工产能计件」模块。系统自动从计件记录的生育室房间号、各菇类产量中汇总，并根据备注列的班次信息（白班/夜班）自动分类统计。采菇人数统计条件：备注含班次信息 + 关联采收日期 + 当日出勤状态。「{extraColName}」列及自定义列为手动输入数据，自动保存。
      </div>
    </div>
  );
}
