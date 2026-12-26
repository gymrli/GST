import { useState, useMemo, useCallback } from 'react';
import { useAppData } from '@/components/Layout';
import {
  type IPieceworkRecord,
  type IMushroomConfig,
} from '@/data/personnel';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Download, FileSpreadsheet, Database } from 'lucide-react';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';
import {
  useColSettings,
  useColRenames,
  useCustomColumns,
  useStringMap,
} from '@/hooks/useColSettings';
import { PieceworkColumnConfigDialog } from '@/components/PieceworkColumnConfigDialog';
import {
  DATA_TYPE_ANALYSIS_COL_VISIBILITY,
  DATA_TYPE_ANALYSIS_COL_RENAMES,
  DATA_TYPE_ANALYSIS_CUSTOM_COLUMNS,
  DATA_TYPE_ANALYSIS_CUSTOM_COL_VALUES,
  ANALYSIS_DEFAULT_VISIBILITY,
  getDisplayName,
  isMushroomColVisible,
  type ColVisibility,
  type ColRenames,
  type SimpleCustomColumn,
} from '@/services/pieceworkColSettings';

const YEAR_OPTIONS = [2024, 2025, 2026, 2027, 2028];
const MONTH_OPTIONS = Array.from({ length: 12 }, (_, i) => i + 1);

/** 月度汇总行 */
interface MonthlyRow {
  date: string;
  roomNumber: string;
  totalOutput: number;
  mushrooms: Record<string, number>;
  percentages: Record<string, number>;
}

/** 班次汇总行 */
interface ShiftRow {
  shift: '白班' | '夜班';
  date: string;
  roomNumber: string;
  totalOutput: number;
  mushrooms: Record<string, number>;
  percentages: Record<string, number>;
}

/** 班次分组 */
interface ShiftGroup {
  shift: '白班' | '夜班';
  rows: ShiftRow[];
  totalOutput: number;
  totalMushrooms: Record<string, number>;
}

/** 格式化数字 */
function fmt(n: number): string {
  return Number(n.toFixed(2)).toString();
}

/** 初始化菇类产量对象 */
function initMushrooms(config: IMushroomConfig): Record<string, number> {
  const m: Record<string, number> = {};
  config.types.forEach((mt) => { m[mt.id] = 0; });
  return m;
}

/** 从 remark 提取班次 */
function getShiftFromRemark(remark: string | undefined): '白班' | '夜班' | null {
  if (!remark) return null;
  if (remark.includes('夜班')) return '夜班';
  if (remark.includes('白班')) return '白班';
  return null;
}

/** 聚合月度汇总数据（按日期+厂房，不分班次） */
function aggregateMonthly(
  records: IPieceworkRecord[],
  mushroomConfig: IMushroomConfig,
  year: number,
  month: number
): MonthlyRow[] {
  const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;
  const map = new Map<string, { date: string; roomNumber: string; mushrooms: Record<string, number> }>();

  records.forEach((r) => {
    if (!r.date.startsWith(monthPrefix)) return;

    const addToMap = (date: string, roomNumber: string, mushrooms: Record<string, number>) => {
      const key = `${date}|${roomNumber}`;
      if (!map.has(key)) {
        map.set(key, { date, roomNumber, mushrooms: initMushrooms(mushroomConfig) });
      }
      const entry = map.get(key)!;
      mushroomConfig.types.forEach((mt) => {
        entry.mushrooms[mt.id] = Number((entry.mushrooms[mt.id] + (mushrooms[mt.id] || 0)).toFixed(2));
      });
    };

    if (r.roomOutputs && r.roomOutputs.length > 0) {
      r.roomOutputs.forEach((ro) => {
        if (!ro.roomNumber.trim()) return;
        addToMap(r.date, ro.roomNumber.trim(), ro.mushrooms);
      });
    } else if (r.roomNumber && r.roomNumber.trim()) {
      addToMap(r.date, r.roomNumber.trim(), r.mushrooms);
    }
  });

  return Array.from(map.values())
    .map((v) => {
      const total = mushroomConfig.types.reduce((s, mt) => s + (v.mushrooms[mt.id] || 0), 0);
      const percentages: Record<string, number> = {};
      mushroomConfig.types.forEach((mt) => {
        percentages[mt.id] = total > 0 ? Number(((v.mushrooms[mt.id] || 0) / total * 100).toFixed(2)) : 0;
      });
      return {
        date: v.date,
        roomNumber: v.roomNumber,
        totalOutput: Number(total.toFixed(2)),
        mushrooms: v.mushrooms,
        percentages,
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.roomNumber.localeCompare(b.roomNumber));
}

/** 聚合班次汇总数据（按班次+日期+厂房） */
function aggregateShift(
  records: IPieceworkRecord[],
  mushroomConfig: IMushroomConfig,
  year: number,
  month: number
): ShiftGroup[] {
  const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;
  const map = new Map<string, { shift: '白班' | '夜班'; date: string; roomNumber: string; mushrooms: Record<string, number> }>();

  records.forEach((r) => {
    if (!r.date.startsWith(monthPrefix)) return;
    const shift = getShiftFromRemark(r.remark);
    if (!shift) return;

    const addToMap = (date: string, roomNumber: string, mushrooms: Record<string, number>) => {
      const key = `${shift}|${date}|${roomNumber}`;
      if (!map.has(key)) {
        map.set(key, { shift, date, roomNumber, mushrooms: initMushrooms(mushroomConfig) });
      }
      const entry = map.get(key)!;
      mushroomConfig.types.forEach((mt) => {
        entry.mushrooms[mt.id] = Number((entry.mushrooms[mt.id] + (mushrooms[mt.id] || 0)).toFixed(2));
      });
    };

    if (r.roomOutputs && r.roomOutputs.length > 0) {
      r.roomOutputs.forEach((ro) => {
        if (!ro.roomNumber.trim()) return;
        addToMap(r.date, ro.roomNumber.trim(), ro.mushrooms);
      });
    } else if (r.roomNumber && r.roomNumber.trim()) {
      addToMap(r.date, r.roomNumber.trim(), r.mushrooms);
    }
  });

  // 按班次分组
  const dayRows: ShiftRow[] = [];
  const nightRows: ShiftRow[] = [];

  map.forEach((v) => {
    const total = mushroomConfig.types.reduce((s, mt) => s + (v.mushrooms[mt.id] || 0), 0);
    const percentages: Record<string, number> = {};
    mushroomConfig.types.forEach((mt) => {
      percentages[mt.id] = total > 0 ? Number(((v.mushrooms[mt.id] || 0) / total * 100).toFixed(2)) : 0;
    });
    const row: ShiftRow = {
      shift: v.shift,
      date: v.date,
      roomNumber: v.roomNumber,
      totalOutput: Number(total.toFixed(2)),
      mushrooms: v.mushrooms,
      percentages,
    };
    if (v.shift === '白班') dayRows.push(row);
    else nightRows.push(row);
  });

  dayRows.sort((a, b) => a.date.localeCompare(b.date) || a.roomNumber.localeCompare(b.roomNumber));
  nightRows.sort((a, b) => a.date.localeCompare(b.date) || a.roomNumber.localeCompare(b.roomNumber));

  const groups: ShiftGroup[] = [];

  if (dayRows.length > 0) {
    const totalMushrooms = initMushrooms(mushroomConfig);
    dayRows.forEach((r) => {
      mushroomConfig.types.forEach((mt) => {
        totalMushrooms[mt.id] = Number((totalMushrooms[mt.id] + (r.mushrooms[mt.id] || 0)).toFixed(2));
      });
    });
    groups.push({
      shift: '白班',
      rows: dayRows,
      totalOutput: Number(dayRows.reduce((s, r) => s + r.totalOutput, 0).toFixed(2)),
      totalMushrooms,
    });
  }

  if (nightRows.length > 0) {
    const totalMushrooms = initMushrooms(mushroomConfig);
    nightRows.forEach((r) => {
      mushroomConfig.types.forEach((mt) => {
        totalMushrooms[mt.id] = Number((totalMushrooms[mt.id] + (r.mushrooms[mt.id] || 0)).toFixed(2));
      });
    });
    groups.push({
      shift: '夜班',
      rows: nightRows,
      totalOutput: Number(nightRows.reduce((s, r) => s + r.totalOutput, 0).toFixed(2)),
      totalMushrooms,
    });
  }

  return groups;
}

export default function ProductionAnalysis() {
  const { pieceworkRecords, mushroomConfig } = useAppData();

  const [year, setYear] = useState(2026);
  const [month, setMonth] = useState(7);
  const [activeView, setActiveView] = useState<'monthly' | 'shift'>('monthly');

  const mushroomTypes = useMemo(() => mushroomConfig.types, [mushroomConfig]);

  // 表头显隐设置（仅渲染层；主表+班次表共用一份配置，导出逻辑不受影响）
  const { visibility, set: setVisibility } = useColSettings(
    DATA_TYPE_ANALYSIS_COL_VISIBILITY,
    ANALYSIS_DEFAULT_VISIBILITY
  );

  // 统一表头设置弹窗（2026-10-18 需求 二-1：与 HRM 同款交互，本页配置独立存储）
  const [colCfgOpen, setColCfgOpen] = useState(false);

  /** 逐菇类显隐（逐列键缺省回退旧组开关，存量配置零迁移） */
  const visibleKgMushroomTypes = useMemo(
    () => mushroomTypes.filter((mt) => isMushroomColVisible(visibility, 'mushroomsKg', mt.id)),
    [mushroomTypes, visibility]
  );
  const visiblePctMushroomTypes = useMemo(
    () => mushroomTypes.filter((mt) => isMushroomColVisible(visibility, 'mushroomsPct', mt.id)),
    [mushroomTypes, visibility]
  );

  // 列名映射（task3）：表头 / 面板 label / 导出表头三处同源取名
  const { renames, setRename, resetRenames } = useColRenames(DATA_TYPE_ANALYSIS_COL_RENAMES);
  // 自定义列（task3）：列定义 + 数值表（行键 `${date}`，同一日期多个厂房行共享同一值）
  const {
    columns: customCols,
    addColumn,
    renameColumn: renameCustomCol,
    removeColumn: removeCustomCol,
    toggleVisible: toggleCustomColVisible,
  } = useCustomColumns(DATA_TYPE_ANALYSIS_CUSTOM_COLUMNS);
  const { values: customValues, setValue: setCustomValue, removeByColId } = useStringMap(
    DATA_TYPE_ANALYSIS_CUSTOM_COL_VALUES
  );

  const visibleCustomCols = useMemo(() => customCols.filter((c) => c.visible), [customCols]);

  /** 显示名快捷函数：统一经 getDisplayName 解析（自定义名优先，空/缺 = 默认名） */
  const dispName = useCallback(
    (defaultName: string, colKey: string, mushroomTypeId?: string) =>
      getDisplayName(defaultName, renames, colKey, mushroomTypeId),
    [renames]
  );

  // 删除自定义列时同步清理数值表中以其 id 结尾的键
  const handleDeleteCustomCol = useCallback(
    (id: string) => {
      const col = customCols.find((c) => c.id === id);
      removeCustomCol(id);
      removeByColId(id);
      if (col) toast.success(`已删除列：${col.name}`);
    },
    [customCols, removeCustomCol, removeByColId]
  );

  /** 自定义列已有数据行数（删除前提示） */
  const getCustomColDataCount = useCallback(
    (colId: string) => Object.keys(customValues).filter((k) => k.endsWith(`_${colId}`)).length,
    [customValues]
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
      setVisibility(data.visibility);
      data.renames.forEach((r) => setRename(r.renameKey, r.name, r.mushroomTypeId));
      data.customRemoved.forEach((id) => handleDeleteCustomCol(id));
      data.customAdded.forEach((name) => {
        if (addColumn(name)) toast.success(`已新增列：${name}`);
      });
      data.customRenamed.forEach((r) => renameCustomCol(r.id, r.name));
      data.customVisibility.forEach((v) => toggleCustomColVisible(v.id));
    },
    [setVisibility, setRename, handleDeleteCustomCol, addColumn, renameCustomCol, toggleCustomColVisible]
  );

  /** 自定义列单元格写入：空串/纯空白 = 删除该键（不落存储），否则存原串 */
  const handleCustomCellValue = useCallback(
    (rowKey: string, colId: string, raw: string) => {
      setCustomValue(rowKey, colId, raw);
    },
    [setCustomValue]
  );

  // 月度汇总数据
  const monthlyData = useMemo(
    () => aggregateMonthly(pieceworkRecords, mushroomConfig, year, month),
    [pieceworkRecords, mushroomConfig, year, month]
  );

  // 班次汇总数据
  const shiftGroups = useMemo(
    () => aggregateShift(pieceworkRecords, mushroomConfig, year, month),
    [pieceworkRecords, mushroomConfig, year, month]
  );

  // 月度总合计
  const monthlyGrandTotal = useMemo(() => {
    const m = initMushrooms(mushroomConfig);
    let total = 0;
    monthlyData.forEach((r) => {
      total += r.totalOutput;
      mushroomConfig.types.forEach((mt) => {
        m[mt.id] = Number((m[mt.id] + (r.mushrooms[mt.id] || 0)).toFixed(2));
      });
    });
    return { totalOutput: Number(total.toFixed(2)), mushrooms: m };
  }, [monthlyData, mushroomConfig]);

  /** Excel 导出 */
  const handleExport = useCallback(() => {
    if (monthlyData.length === 0 && shiftGroups.length === 0) {
      toast.error('暂无数据可导出');
      return;
    }

    const wb = XLSX.utils.book_new();
    const mtCount = mushroomTypes.length;

    // ========== 子表1：月度汇总表 ==========
    // 表头用当前生效显示名（自定义名优先，task3 D1/D3；导出全列不跟随显隐）
    const monthlyHeader = ['日期', dispName('厂房', 'factory'), dispName('总产量(kg)', 'totalOutput')];
    mushroomTypes.forEach((mt) => monthlyHeader.push(dispName(`${mt.name}(kg)`, 'mushroomsKg', mt.id)));
    mushroomTypes.forEach((mt) => monthlyHeader.push(dispName(`${mt.name}占比(%)`, 'mushroomsPct', mt.id)));
    visibleCustomCols.forEach((c) => monthlyHeader.push(c.name));

    const monthlyRows: (string | number)[][] = [monthlyHeader];
    monthlyData.forEach((r) => {
      const row: (string | number)[] = [r.date, r.roomNumber, r.totalOutput];
      mushroomTypes.forEach((mt) => row.push(r.mushrooms[mt.id] || 0));
      mushroomTypes.forEach((mt) => row.push(r.percentages[mt.id] || 0));
      // 自定义列：按行键 `${date}` 取值，空则空串
      visibleCustomCols.forEach((c) => {
        const v = customValues[`${r.date}_${c.id}`];
        row.push(v === undefined ? '' : v);
      });
      monthlyRows.push(row);
    });

    // 月度合计行（自定义列按去重日期求和，避免同一日期多厂房行重复累计）
    const monthlyUniqueDates = Array.from(new Set(monthlyData.map((r) => r.date)));
    const monthlyTotalRow: (string | number)[] = ['合计', '-', monthlyGrandTotal.totalOutput];
    mushroomTypes.forEach((mt) => monthlyTotalRow.push(monthlyGrandTotal.mushrooms[mt.id] || 0));
    mushroomTypes.forEach((mt) => {
      const pct = monthlyGrandTotal.totalOutput > 0
        ? Number((((monthlyGrandTotal.mushrooms[mt.id] || 0) / monthlyGrandTotal.totalOutput) * 100).toFixed(2))
        : 0;
      monthlyTotalRow.push(pct);
    });
    visibleCustomCols.forEach((c) => {
      // 值可能为文本：只累加可 parseFloat 的数字
      const sum = monthlyUniqueDates.reduce((s, d) => {
        const n = parseFloat(customValues[`${d}_${c.id}`] ?? '');
        return Number.isFinite(n) ? s + n : s;
      }, 0);
      monthlyTotalRow.push(Number(sum.toFixed(2)));
    });
    monthlyRows.push(monthlyTotalRow);

    const ws1 = XLSX.utils.aoa_to_sheet(monthlyRows);
    ws1['!cols'] = [
      { wch: 12 }, { wch: 10 }, { wch: 12 },
      ...mushroomTypes.map(() => ({ wch: 10 })),
      ...mushroomTypes.map(() => ({ wch: 10 })),
      ...visibleCustomCols.map(() => ({ wch: 12 })),
    ];
    XLSX.utils.book_append_sheet(wb, ws1, '月度汇总表');

    // ========== 子表2：班次汇总表 ==========
    const shiftHeader = ['日期', dispName('厂房', 'factory'), dispName('总产量(kg)', 'totalOutput')];
    mushroomTypes.forEach((mt) => shiftHeader.push(dispName(`${mt.name}(kg)`, 'mushroomsKg', mt.id)));
    mushroomTypes.forEach((mt) => shiftHeader.push(dispName(`${mt.name}占比(%)`, 'mushroomsPct', mt.id)));
    shiftHeader.push('班次');
    // 自定义列追加在「班次」列之后
    visibleCustomCols.forEach((c) => shiftHeader.push(c.name));

    const shiftRows: (string | number | null)[][] = [shiftHeader];

    shiftGroups.forEach((group, gIdx) => {
      // 该班次的数据行
      group.rows.forEach((r) => {
        const row: (string | number)[] = [r.date, r.roomNumber, r.totalOutput];
        mushroomTypes.forEach((mt) => row.push(r.mushrooms[mt.id] || 0));
        mushroomTypes.forEach((mt) => row.push(r.percentages[mt.id] || 0));
        row.push(r.shift);
        visibleCustomCols.forEach((c) => {
          const v = customValues[`${r.date}_${c.id}`];
          row.push(v === undefined ? '' : v);
        });
        shiftRows.push(row);
      });

      // 合计行（自定义列按本班次去重日期求和）
      const groupUniqueDates = Array.from(new Set(group.rows.map((r) => r.date)));
      const totalRow: (string | number)[] = ['合计', '-', group.totalOutput];
      mushroomTypes.forEach((mt) => totalRow.push(group.totalMushrooms[mt.id] || 0));
      mushroomTypes.forEach((mt) => {
        const pct = group.totalOutput > 0
          ? Number((((group.totalMushrooms[mt.id] || 0) / group.totalOutput) * 100).toFixed(2))
          : 0;
        totalRow.push(pct);
      });
      totalRow.push(group.shift);
      visibleCustomCols.forEach((c) => {
        // 值可能为文本：只累加可 parseFloat 的数字
        const sum = groupUniqueDates.reduce((s, d) => {
          const n = parseFloat(customValues[`${d}_${c.id}`] ?? '');
          return Number.isFinite(n) ? s + n : s;
        }, 0);
        totalRow.push(Number(sum.toFixed(2)));
      });
      shiftRows.push(totalRow);

      // 不同班次间空1行（除了最后一个班次）
      if (gIdx < shiftGroups.length - 1) {
        shiftRows.push([]);
      }
    });

    const ws2 = XLSX.utils.aoa_to_sheet(shiftRows);
    ws2['!cols'] = [
      { wch: 12 }, { wch: 10 }, { wch: 12 },
      ...mushroomTypes.map(() => ({ wch: 10 })),
      ...mushroomTypes.map(() => ({ wch: 10 })),
      { wch: 8 },
      ...visibleCustomCols.map(() => ({ wch: 12 })),
    ];
    XLSX.utils.book_append_sheet(wb, ws2, '班次汇总表');

    const fileName = `产量数据分析_${year}年${month}月.xlsx`;
    XLSX.writeFile(wb, fileName);
    toast.success('产量数据分析已导出');
  }, [monthlyData, shiftGroups, monthlyGrandTotal, mushroomTypes, year, month, dispName, visibleCustomCols, customValues]);

  // 表格列宽计算（日期锁定列恒显示，其余按显隐累计；菇类产量/占比逐菇类独立开关；自定义列恒显示）
  const colCount =
    1 +
    (visibility.factory ? 1 : 0) +
    (visibility.totalOutput ? 1 : 0) +
    visibleKgMushroomTypes.length +
    visiblePctMushroomTypes.length +
    visibleCustomCols.length;

  return (
    <div className="flex flex-col h-full bg-background overflow-hidden">
      {/* 顶部工具栏 */}
      <div className="shrink-0 border-b border-border bg-card px-4 py-3">
        <div className="flex items-center gap-3 flex-wrap">
          <h3 className="text-sm font-semibold text-foreground mr-1">产能数据集成</h3>

          {/* 年 */}
          <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
            <SelectTrigger className="w-20 h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {YEAR_OPTIONS.map((y) => (
                <SelectItem key={y} value={String(y)} className="text-xs">{y}年</SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* 月 */}
          <Select value={String(month)} onValueChange={(v) => setMonth(Number(v))}>
            <SelectTrigger className="w-20 h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MONTH_OPTIONS.map((m) => (
                <SelectItem key={m} value={String(m)} className="text-xs">{m}月</SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* 功能区选择 */}
          <Select value={activeView} onValueChange={(v) => setActiveView(v as 'monthly' | 'shift')}>
            <SelectTrigger className="w-36 h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="monthly" className="text-xs">月度汇总表</SelectItem>
              <SelectItem value="shift" className="text-xs">班次汇总表</SelectItem>
            </SelectContent>
          </Select>

          <span className="text-xs px-2 py-0.5 rounded bg-info/10 text-info border border-info/25">
            {year}年{month}月
          </span>

          <div className="flex-1" />

          {/* 统一表头设置（2026-10-18 二-1：HRM 同款弹窗；日期为锁定列不入面板，配置仅本页独立存储） */}
          <PieceworkColumnConfigDialog
            open={colCfgOpen}
            onOpenChange={setColCfgOpen}
            groups={[
              {
                title: '基础',
                items: [
                  {
                    key: 'factory',
                    label: dispName('厂房', 'factory'),
                    renameKey: 'factory',
                    renamed: dispName('厂房', 'factory') !== '厂房',
                  },
                  {
                    key: 'totalOutput',
                    label: dispName('总产量(kg)', 'totalOutput'),
                    renameKey: 'totalOutput',
                    renamed: dispName('总产量(kg)', 'totalOutput') !== '总产量(kg)',
                  },
                ],
              },
              {
                title: '菇类产量(kg)',
                items: mushroomTypes.map((mt) => {
                  const def = `${mt.name}(kg)`;
                  const label = dispName(def, 'mushroomsKg', mt.id);
                  return {
                    key: 'mushroomsKg',
                    label,
                    renameKey: 'mushroomsKg',
                    mushroomTypeId: mt.id,
                    renamed: label !== def,
                  };
                }),
              },
              {
                title: '菇类占比(%)',
                items: mushroomTypes.map((mt) => {
                  const def = `${mt.name}占比(%)`;
                  const label = dispName(def, 'mushroomsPct', mt.id);
                  return {
                    key: 'mushroomsPct',
                    label,
                    renameKey: 'mushroomsPct',
                    mushroomTypeId: mt.id,
                    renamed: label !== def,
                  };
                }),
              },
            ]}
            visibility={visibility}
            customColumns={customCols}
            getCustomColDataCount={getCustomColDataCount}
            onResetNames={resetRenames}
            addPlaceholder="列名，如加班补助"
            onSave={handleSaveColumnConfig}
          />

          {/* 导出按钮 */}
          <button
            onClick={handleExport}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
          >
            <Download className="size-3.5" />
            产量数据分析
          </button>
        </div>
      </div>

      {/* 主内容区域 */}
      <div className="flex-1 overflow-hidden flex flex-col">
        {/* 预览表格 */}
        <div className="flex-1 overflow-auto p-4">
          {activeView === 'monthly' ? (
            <MonthlyTable
              data={monthlyData}
              mushroomTypes={mushroomTypes}
              grandTotal={monthlyGrandTotal}
              colCount={colCount}
              visibility={visibility}
              renames={renames}
              visibleCustomCols={visibleCustomCols}
              customValues={customValues}
              onCustomValueChange={handleCustomCellValue}
            />
          ) : (
            <ShiftTable
              groups={shiftGroups}
              mushroomTypes={mushroomTypes}
              colCount={colCount + 1} // 班次列
              visibility={visibility}
              renames={renames}
              visibleCustomCols={visibleCustomCols}
              customValues={customValues}
              onCustomValueChange={handleCustomCellValue}
            />
          )}
        </div>

        {/* 数据来源说明 */}
        <div className="shrink-0 border-t border-border bg-card px-4 py-2 flex items-center gap-2">
          <Database className="size-3 text-muted-foreground" />
          <span className="text-xs text-muted-foreground">
            数据来源：员工产能计件（按生育室房间号 + 日期汇总）
            {activeView === 'shift' && '；班次信息从备注中提取（白班/夜班）'}
          </span>
        </div>
      </div>
    </div>
  );
}

/** 月度汇总表 */
function MonthlyTable({
  data,
  mushroomTypes,
  grandTotal,
  colCount,
  visibility,
  renames,
  visibleCustomCols,
  customValues,
  onCustomValueChange,
}: {
  data: MonthlyRow[];
  mushroomTypes: IMushroomConfig['types'];
  grandTotal: { totalOutput: number; mushrooms: Record<string, number> };
  colCount: number;
  visibility: ColVisibility;
  renames: ColRenames;
  visibleCustomCols: SimpleCustomColumn[];
  customValues: Record<string, string>;
  onCustomValueChange: (rowKey: string, colId: string, raw: string) => void;
}) {
  if (data.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-muted-foreground gap-3">
        <FileSpreadsheet className="size-12" />
        <p className="text-sm">暂无月度汇总数据</p>
        <p className="text-xs text-muted-foreground/60">
          请先在「员工产能计件」中录入含生育室号的产量数据
        </p>
      </div>
    );
  }

  return (
    <div className="border rounded-lg overflow-hidden">
      <div className="overflow-auto">
        <table className="w-full caption-bottom text-xs border-collapse">
          <thead>
            <tr className="bg-muted/50">
              <th className="px-3 py-2 text-center font-medium border-b border-border sticky top-0 bg-muted/50 min-w-[100px]">日期</th>
              {visibility.factory && (
                <th className="px-3 py-2 text-center font-medium border-b border-border sticky top-0 bg-muted/50 min-w-[80px]">
                  {getDisplayName('厂房', renames, 'factory')}
                </th>
              )}
              {visibility.totalOutput && (
                <th className="px-3 py-2 text-center font-medium border-b border-border sticky top-0 bg-muted/50 min-w-[100px]">
                  {getDisplayName('总产量(kg)', renames, 'totalOutput')}
                </th>
              )}
              {mushroomTypes.filter((mt) => isMushroomColVisible(visibility, 'mushroomsKg', mt.id)).map((mt) => (
                <th key={mt.id} className="px-3 py-2 text-center font-medium border-b border-border sticky top-0 bg-muted/50 min-w-[80px]">
                  {getDisplayName(`${mt.name}(kg)`, renames, 'mushroomsKg', mt.id)}
                </th>
              ))}
              {mushroomTypes.filter((mt) => isMushroomColVisible(visibility, 'mushroomsPct', mt.id)).map((mt) => (
                <th key={`pct-${mt.id}`} className="px-3 py-2 text-center font-medium border-b border-border sticky top-0 bg-muted/50 min-w-[80px]">
                  {getDisplayName(`${mt.name}占比(%)`, renames, 'mushroomsPct', mt.id)}
                </th>
              ))}
              {/* 自定义列表头（追加在占比组之后） */}
              {visibleCustomCols.map((c) => (
                <th key={c.id} className="px-3 py-2 text-center font-medium border-b border-border sticky top-0 bg-muted/50 min-w-[80px]">{c.name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.map((row, idx) => (
              <tr key={`${row.date}-${row.roomNumber}`} className={idx % 2 === 0 ? 'bg-card' : 'bg-muted/20'}>
                <td className="px-3 py-2 text-center border-b border-border">{row.date}</td>
                {visibility.factory && (
                  <td className="px-3 py-2 text-center border-b border-border font-medium">{row.roomNumber}</td>
                )}
                {visibility.totalOutput && (
                  <td className="px-3 py-2 text-center border-b border-border font-semibold text-primary">{fmt(row.totalOutput)}</td>
                )}
                {mushroomTypes.filter((mt) => isMushroomColVisible(visibility, 'mushroomsKg', mt.id)).map((mt) => (
                  <td key={mt.id} className="px-3 py-2 text-center border-b border-border">
                    {fmt(row.mushrooms[mt.id] || 0)}
                  </td>
                ))}
                {mushroomTypes.filter((mt) => isMushroomColVisible(visibility, 'mushroomsPct', mt.id)).map((mt) => (
                  <td key={`pct-${mt.id}`} className="px-3 py-2 text-center border-b border-border text-muted-foreground">
                    {row.percentages[mt.id] || 0}%
                  </td>
                ))}
                {/* 自定义列（行键 `${date}`，同一日期多个厂房行共享同一值） */}
                {visibleCustomCols.map((c) => {
                  const v = customValues[`${row.date}_${c.id}`];
                  return (
                    <td key={c.id} className="px-3 py-2 text-center border-b border-border">
                      <input
                        type="text"
                        inputMode="text"
                        value={v === undefined ? '' : v}
                        onChange={(e) => onCustomValueChange(row.date, c.id, e.target.value)}
                        className="w-16 px-1 py-0.5 text-xs border rounded bg-card text-center focus:outline-none focus:ring-1 focus:ring-primary"
                        placeholder="-"
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
            {/* 合计行（自定义列按去重日期求和，避免同一日期多厂房行重复累计） */}
            <tr className="bg-muted/40 font-semibold">
              <td className="px-3 py-2 text-center border-t-2 border-border">合计</td>
              {visibility.factory && (
                <td className="px-3 py-2 text-center border-t-2 border-border">-</td>
              )}
              {visibility.totalOutput && (
                <td className="px-3 py-2 text-center border-t-2 border-border text-primary">{fmt(grandTotal.totalOutput)}</td>
              )}
              {mushroomTypes.filter((mt) => isMushroomColVisible(visibility, 'mushroomsKg', mt.id)).map((mt) => (
                <td key={mt.id} className="px-3 py-2 text-center border-t-2 border-border">
                  {fmt(grandTotal.mushrooms[mt.id] || 0)}
                </td>
              ))}
              {mushroomTypes.filter((mt) => isMushroomColVisible(visibility, 'mushroomsPct', mt.id)).map((mt) => {
                const pct = grandTotal.totalOutput > 0
                  ? Number((((grandTotal.mushrooms[mt.id] || 0) / grandTotal.totalOutput) * 100).toFixed(2))
                  : 0;
                return (
                  <td key={`pct-${mt.id}`} className="px-3 py-2 text-center border-t-2 border-border text-muted-foreground">
                    {pct}%
                  </td>
                );
              })}
              {visibleCustomCols.map((c) => {
                const uniqueDates = Array.from(new Set(data.map((r) => r.date)));
                // 值可能为文本：只累加可 parseFloat 的数字，无可解析数字时合计为 0
                const sum = uniqueDates.reduce((s, d) => {
                  const n = parseFloat(customValues[`${d}_${c.id}`] ?? '');
                  return Number.isFinite(n) ? s + n : s;
                }, 0);
                return (
                  <td key={c.id} className="px-3 py-2 text-center border-t-2 border-border">
                    {fmt(sum)}
                  </td>
                );
              })}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** 班次汇总表 */
function ShiftTable({
  groups,
  mushroomTypes,
  colCount,
  visibility,
  renames,
  visibleCustomCols,
  customValues,
  onCustomValueChange,
}: {
  groups: ShiftGroup[];
  mushroomTypes: IMushroomConfig['types'];
  colCount: number;
  visibility: ColVisibility;
  renames: ColRenames;
  visibleCustomCols: SimpleCustomColumn[];
  customValues: Record<string, string>;
  onCustomValueChange: (rowKey: string, colId: string, raw: string) => void;
}) {
  if (groups.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-muted-foreground gap-3">
        <FileSpreadsheet className="size-12" />
        <p className="text-sm">暂无班次汇总数据</p>
        <p className="text-xs text-muted-foreground/60">
          请先在「员工产能计件」中录入含生育室号及班次信息（白班/夜班）的产量数据
        </p>
      </div>
    );
  }

  return (
    <div className="border rounded-lg overflow-hidden">
      <div className="overflow-auto">
        <table className="w-full caption-bottom text-xs border-collapse">
          <thead>
            <tr className="bg-muted/50">
              <th className="px-3 py-2 text-center font-medium border-b border-border sticky top-0 bg-muted/50 min-w-[100px]">日期</th>
              {visibility.factory && (
                <th className="px-3 py-2 text-center font-medium border-b border-border sticky top-0 bg-muted/50 min-w-[80px]">
                  {getDisplayName('厂房', renames, 'factory')}
                </th>
              )}
              {visibility.totalOutput && (
                <th className="px-3 py-2 text-center font-medium border-b border-border sticky top-0 bg-muted/50 min-w-[100px]">
                  {getDisplayName('总产量(kg)', renames, 'totalOutput')}
                </th>
              )}
              {mushroomTypes.filter((mt) => isMushroomColVisible(visibility, 'mushroomsKg', mt.id)).map((mt) => (
                <th key={mt.id} className="px-3 py-2 text-center font-medium border-b border-border sticky top-0 bg-muted/50 min-w-[80px]">
                  {getDisplayName(`${mt.name}(kg)`, renames, 'mushroomsKg', mt.id)}
                </th>
              ))}
              {mushroomTypes.filter((mt) => isMushroomColVisible(visibility, 'mushroomsPct', mt.id)).map((mt) => (
                <th key={`pct-${mt.id}`} className="px-3 py-2 text-center font-medium border-b border-border sticky top-0 bg-muted/50 min-w-[80px]">
                  {getDisplayName(`${mt.name}占比(%)`, renames, 'mushroomsPct', mt.id)}
                </th>
              ))}
              <th className="px-3 py-2 text-center font-medium border-b border-border sticky top-0 bg-muted/50 min-w-[60px]">班次</th>
              {/* 自定义列表头（追加在「班次」列之后） */}
              {visibleCustomCols.map((c) => (
                <th key={c.id} className="px-3 py-2 text-center font-medium border-b border-border sticky top-0 bg-muted/50 min-w-[80px]">{c.name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map((group, gIdx) => (
              <>
                {/* 班次标题行 */}
                <tr className="bg-info/10">
                  <td
                    colSpan={colCount}
                    className="px-3 py-1.5 text-xs font-semibold text-primary border-b border-border"
                  >
                    {group.shift}（共 {group.rows.length} 条）
                  </td>
                </tr>
                {/* 数据行 */}
                {group.rows.map((row, rIdx) => (
                  <tr key={`${group.shift}-${row.date}-${row.roomNumber}`} className={rIdx % 2 === 0 ? 'bg-card' : 'bg-muted/20'}>
                    <td className="px-3 py-2 text-center border-b border-border">{row.date}</td>
                    {visibility.factory && (
                      <td className="px-3 py-2 text-center border-b border-border font-medium">{row.roomNumber}</td>
                    )}
                    {visibility.totalOutput && (
                      <td className="px-3 py-2 text-center border-b border-border font-semibold text-primary">{fmt(row.totalOutput)}</td>
                    )}
                    {mushroomTypes.filter((mt) => isMushroomColVisible(visibility, 'mushroomsKg', mt.id)).map((mt) => (
                      <td key={mt.id} className="px-3 py-2 text-center border-b border-border">
                        {fmt(row.mushrooms[mt.id] || 0)}
                      </td>
                    ))}
                    {mushroomTypes.filter((mt) => isMushroomColVisible(visibility, 'mushroomsPct', mt.id)).map((mt) => (
                      <td key={`pct-${mt.id}`} className="px-3 py-2 text-center border-b border-border text-muted-foreground">
                        {row.percentages[mt.id] || 0}%
                      </td>
                    ))}
                    <td className="px-3 py-2 text-center border-b border-border">
                      <span className={`text-xs px-1.5 py-0.5 rounded ${
                        row.shift === '白班'
                          ? 'bg-info/10 text-info border border-info/25'
                          : 'bg-info/10 text-info border border-info/25'
                      }`}>
                        {row.shift}
                      </span>
                    </td>
                    {/* 自定义列（行键 `${date}`，同一日期多个厂房行共享同一值） */}
                    {visibleCustomCols.map((c) => {
                      const v = customValues[`${row.date}_${c.id}`];
                      return (
                        <td key={c.id} className="px-3 py-2 text-center border-b border-border">
                          <input
                            type="text"
                            inputMode="text"
                            value={v === undefined ? '' : v}
                            onChange={(e) => onCustomValueChange(row.date, c.id, e.target.value)}
                            className="w-16 px-1 py-0.5 text-xs border rounded bg-card text-center focus:outline-none focus:ring-1 focus:ring-primary"
                            placeholder="-"
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
                {/* 合计行（自定义列按本班次去重日期求和） */}
                <tr className="bg-muted/40 font-semibold">
                  <td className="px-3 py-2 text-center border-t border-border">合计</td>
                  {visibility.factory && (
                    <td className="px-3 py-2 text-center border-t border-border">-</td>
                  )}
                  {visibility.totalOutput && (
                    <td className="px-3 py-2 text-center border-t border-border text-primary">{fmt(group.totalOutput)}</td>
                  )}
                  {mushroomTypes.filter((mt) => isMushroomColVisible(visibility, 'mushroomsKg', mt.id)).map((mt) => (
                    <td key={mt.id} className="px-3 py-2 text-center border-t border-border">
                      {fmt(group.totalMushrooms[mt.id] || 0)}
                    </td>
                  ))}
                  {mushroomTypes.filter((mt) => isMushroomColVisible(visibility, 'mushroomsPct', mt.id)).map((mt) => {
                    const pct = group.totalOutput > 0
                      ? Number((((group.totalMushrooms[mt.id] || 0) / group.totalOutput) * 100).toFixed(2))
                      : 0;
                    return (
                      <td key={`pct-${mt.id}`} className="px-3 py-2 text-center border-t border-border text-muted-foreground">
                        {pct}%
                      </td>
                    );
                  })}
                  <td className="px-3 py-2 text-center border-t border-border">{group.shift}</td>
                  {visibleCustomCols.map((c) => {
                    const uniqueDates = Array.from(new Set(group.rows.map((r) => r.date)));
                    // 值可能为文本：只累加可 parseFloat 的数字，无可解析数字时合计为 0
                    const sum = uniqueDates.reduce((s, d) => {
                      const n = parseFloat(customValues[`${d}_${c.id}`] ?? '');
                      return Number.isFinite(n) ? s + n : s;
                    }, 0);
                    return (
                      <td key={c.id} className="px-3 py-2 text-center border-t border-border">
                        {fmt(sum)}
                      </td>
                    );
                  })}
                </tr>
                {/* 不同班次间空行 */}
                {gIdx < groups.length - 1 && (
                  <tr><td colSpan={colCount} className="h-3 border-b border-border" /></tr>
                )}
              </>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
