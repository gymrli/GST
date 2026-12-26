import { useMemo, useCallback } from 'react';
import { Settings2 } from 'lucide-react';
import ColumnConfigDialog, {
  type ColumnConfig,
  type ColumnConfigAddSelect,
} from '@/components/hrm/ColumnConfigDialog';

/**
 * 产能数据三页专用「表头设置」适配层（2026-10-18 需求 二-1）
 *
 * 目标：各功能模块中的表头设置统一按照 HRM 管理中的表头设置（ColumnConfigDialog），
 * 但各模块之间互相不影响——三页各自持有独立 data_type 的显隐/改名/自定义列配置，
 * 本组件只做「页面列模型 ↔ ColumnConfig[]」的双向映射，不引入任何共享状态。
 *
 * 映射规则：
 *   - 分组固定列 → key（菇类逐类型列 key = `组键:typeId`），visible 取显隐表
 *     （逐菇类键缺省回退旧「组开关」键，缺省 = 显示）；
 *   - 自定义列 → isCustom: true，key = 列 id，弹窗内可改名/显隐/删除（删除前按
 *     getCustomColDataCount 提示已有数据）；
 *   - 保存时输出语义化 diff（显隐全量键 + 改名/增/删/显隐变化的自定义列），由页面
 *     回写到各自既有持久层（useColSettings / useColRenames / useCustomColumns）。
 */

export interface PieceworkGroupItem {
  /** 显隐组键（菇类组为组键，逐类型行共用，配 mushroomTypeId 区分） */
  key: string;
  /** 当前显示名（经改名层解析后的 label） */
  label: string;
  /** 改名键（随 setRename 使用；不传 = 该行不可改名） */
  renameKey?: string;
  mushroomTypeId?: string;
  /** 可选说明（如「仅日模式显示」） */
  hint?: string;
  /** 旧面板的「已自定义名」标记（统一弹窗不再使用，仅为兼容旧 JSX 传入） */
  renamed?: boolean;
}

export interface PieceworkGroup {
  title: string;
  items: PieceworkGroupItem[];
}

export interface PieceworkCustomColumn {
  id: string;
  name: string;
  visible: boolean;
}

/** 保存 diff（页面侧据此回写各自持久层） */
export interface PieceworkColumnSaveData {
  /** 固定列显隐（菇类逐类型键为 `组键:typeId`；全量键值，页面侧 merge 即可） */
  visibility: Record<string, boolean>;
  /** 与打开时显示名不同的固定列改名 */
  renames: { renameKey: string; name: string; mushroomTypeId?: string }[];
  /** 新增自定义列（名称，按新增顺序） */
  customAdded: string[];
  /** 删除的自定义列 id */
  customRemoved: string[];
  /** 改名的自定义列 */
  customRenamed: { id: string; name: string }[];
  /** 显隐变化的自定义列 */
  customVisibility: { id: string; visible: boolean }[];
}

interface PieceworkColumnConfigDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 分组列清单（菇类组需逐类型展开，行 key 共用组键 + mushroomTypeId） */
  groups: PieceworkGroup[];
  /** 当前显隐值（缺键 = 显示） */
  visibility: Record<string, boolean>;
  /** 自定义列（含隐藏的，弹窗内统一管理） */
  customColumns: PieceworkCustomColumn[];
  /** 自定义列已有数据行数（删除前提示用） */
  getCustomColDataCount?: (colId: string) => number;
  /** 恢复默认名（清空改名层） */
  onResetNames?: () => void;
  /** 新增表单附加受控下拉（RoomProduction 班次） */
  addSelects?: ColumnConfigAddSelect[];
  /** 新增名称输入占位文案 */
  addPlaceholder?: string;
  /** 保存回调（弹窗自动关闭） */
  onSave: (data: PieceworkColumnSaveData) => void;
}

/** 菇类逐类型列的弹窗内唯一 key */
function configKeyOf(item: PieceworkGroupItem): string {
  return item.mushroomTypeId ? `${item.key}:${item.mushroomTypeId}` : item.key;
}

export function PieceworkColumnConfigDialog({
  open,
  onOpenChange,
  groups,
  visibility,
  customColumns,
  getCustomColDataCount,
  onResetNames,
  addSelects,
  addPlaceholder,
  onSave,
}: PieceworkColumnConfigDialogProps) {
  /** 页面列模型 → ColumnConfig[]（弹窗在 open 变化时自行以该数组重置内部状态） */
  const columns: ColumnConfig[] = useMemo(() => {
    const fixed: ColumnConfig[] = groups.flatMap((g) =>
      g.items.map((item) => {
        const ck = configKeyOf(item);
        const visible = item.mushroomTypeId
          ? visibility[ck] ?? visibility[item.key] ?? true
          : visibility[item.key] ?? true;
        return {
          key: ck,
          label: item.label,
          required: false,
          visible,
          hint: item.hint,
        };
      })
    );
    const custom: ColumnConfig[] = customColumns.map((c) => ({
      key: c.id,
      label: c.name,
      required: false,
      visible: c.visible,
      isCustom: true,
    }));
    return [...fixed, ...custom];
  }, [groups, visibility, customColumns]);

  const handleSave = useCallback(
    (cols: ColumnConfig[]) => {
      // 固定列：显隐全量 + 改名 diff
      const visibilityPatch: Record<string, boolean> = {};
      const renames: PieceworkColumnSaveData['renames'] = [];
      groups.forEach((g) => {
        g.items.forEach((item) => {
          const ck = configKeyOf(item);
          const final = cols.find((c) => c.key === ck);
          if (!final) return;
          // 菇类逐类型键写入 `组键:typeId`；普通列写组键本身
          if (item.mushroomTypeId) visibilityPatch[ck] = final.visible;
          else visibilityPatch[item.key] = final.visible;
          if (item.renameKey && final.label !== item.label) {
            renames.push({
              renameKey: item.renameKey,
              name: final.label,
              mushroomTypeId: item.mushroomTypeId,
            });
          }
        });
      });

      // 自定义列：增/删/改名/显隐 diff
      const initialCustom = new Map(customColumns.map((c) => [c.id, c]));
      const customAdded: string[] = [];
      const customRenamed: { id: string; name: string }[] = [];
      const customVisibility: { id: string; visible: boolean }[] = [];
      const seen = new Set<string>();
      cols.forEach((c) => {
        if (!c.isCustom) return;
        seen.add(c.key);
        const orig = initialCustom.get(c.key);
        if (!orig) {
          customAdded.push(c.label);
        } else {
          if (orig.name !== c.label) customRenamed.push({ id: c.key, name: c.label });
          if (orig.visible !== c.visible) customVisibility.push({ id: c.key, visible: c.visible });
        }
      });
      const customRemoved: string[] = [];
      initialCustom.forEach((_, id) => {
        if (!seen.has(id)) customRemoved.push(id);
      });

      onSave({ visibility: visibilityPatch, renames, customAdded, customRemoved, customRenamed, customVisibility });
    },
    [groups, customColumns, onSave]
  );

  return (
    <>
      <button
        onClick={() => onOpenChange(true)}
        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors"
      >
        <Settings2 className="size-3.5" />
        表头设置
        {customColumns.length > 0 && (
          <span className="ml-1 inline-flex items-center justify-center h-4 min-w-4 px-1 rounded-full bg-primary text-primary-foreground text-2xs font-bold">
            {customColumns.length}
          </span>
        )}
      </button>

      <ColumnConfigDialog
        open={open}
        onOpenChange={onOpenChange}
        columns={columns}
        onSave={handleSave}
        allowAddCustom
        disableReorder
        simpleAddMode
        addSelects={addSelects}
        addPlaceholder={addPlaceholder}
        onResetNames={onResetNames}
        getColumnDataCount={getCustomColDataCount}
      />
    </>
  );
}
