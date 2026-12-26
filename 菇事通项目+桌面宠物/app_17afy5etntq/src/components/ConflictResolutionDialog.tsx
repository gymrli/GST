import { type ConflictInfo } from '@/services/conflictDetector';
import { useDialogDrag } from '@/hooks/useDialogDrag';

/**
 * 数据冲突解决弹窗
 *
 * 当检测到本地数据与服务器数据冲突时弹出，
 * 用户可选择：覆盖服务器 / 保留服务器版本 / 稍后处理
 */
interface ConflictResolutionDialogProps {
  open: boolean;
  conflictInfo: ConflictInfo | null;
  onOverwrite: () => void;
  onKeepServer: () => void;
  onLater: () => void;
}

export default function ConflictResolutionDialog({
  open,
  conflictInfo,
  onOverwrite,
  onKeepServer,
  onLater,
}: ConflictResolutionDialogProps) {
  const dragRef = useDialogDrag<HTMLDivElement>();
  if (!open || !conflictInfo) return null;

  const tableLabel = getTableLabel(conflictInfo.table);
  const newerBySeconds = Math.round(conflictInfo.serverNewerBy / 1000);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50">
      <div ref={dragRef} className="w-[90%] max-w-md bg-card rounded-lg border border-border shadow-xl p-6 space-y-4">
        {/* 标题（拖动把手） */}
        <div data-slot="dialog-header" className="flex items-center gap-2 cursor-move select-none">
          <span className="text-warning text-lg">⚠</span>
          <h3 className="text-lg font-semibold text-foreground">数据冲突</h3>
        </div>

        {/* 冲突说明 */}
        <div className="space-y-2 text-sm text-muted-foreground">
          <p>
            <span className="font-medium text-foreground">{tableLabel}</span>
            数据已被其他终端修改。
          </p>
          <p>服务器版本比本地版本新约 <span className="font-medium text-warning">{newerBySeconds} 秒</span>。</p>
          <p className="text-xs">请选择处理方式：</p>
        </div>

        {/* 按钮区 */}
        <div className="flex flex-col gap-2 pt-2">
          <button
            onClick={onOverwrite}
            className="w-full h-9 px-4 text-sm font-medium rounded-md bg-destructive text-white hover:bg-destructive transition-colors"
          >
            覆盖服务器数据
          </button>
          <button
            onClick={onKeepServer}
            className="w-full h-9 px-4 text-sm font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
          >
            保留服务器版本
          </button>
          <button
            onClick={onLater}
            className="w-full h-9 px-4 text-sm font-medium rounded-md border border-border text-foreground hover:bg-muted transition-colors"
          >
            稍后处理
          </button>
        </div>
      </div>
    </div>
  );
}

/** 数据表中文名映射 */
function getTableLabel(table: string): string {
  const labels: Record<string, string> = {
    employees: '员工信息',
    attendance_records: '考勤记录',
    piecework_records: '计件记录',
    mushroom_config: '菇类配置',
    shift_config: '班次配置',
    room_production_config: '出菇房配置',
    number_config: '编号配置',
    bsm_employees: '双孢菇员工',
    bsm_attendance_records: '双孢菇考勤',
  };
  return labels[table] || table;
}