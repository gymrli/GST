/**
 * 考勤同步冲突裁决弹窗（B2）
 *
 * 监听 incrementalSyncService 派发的 ATTENDANCE_SYNC_CONFLICT_EVENT：
 * 服务器增量拉取到与本地「同键（员工ID|日期）不同值」的考勤记录时弹出，
 * 由用户逐条或批量选择保留本地 / 采用服务器，**不静默覆盖任何一方**。
 *
 * 「采用服务器」写入本地 SSOT（IndexedDB 'all' 数组）后派发 DATA_UPDATED_EVENT，
 * 触发 Layout 重新加载考勤数据刷新 UI。
 */

import { useEffect, useState, useCallback, useMemo } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { toast } from 'sonner';
import { useDialogDrag } from '@/hooks/useDialogDrag';
import { getStorageAdapter } from '@/services/storageAdapter';
import {
  ATTENDANCE_SYNC_CONFLICT_EVENT,
  DATA_UPDATED_EVENT,
  type AttendanceSyncConflictDetail,
} from '@/services/incrementalSyncService';
import {
  attendanceRecordKey,
  type AttendanceRecordConflict,
  type AttendanceRecordLike,
} from '@/services/conflictDetector';

/** 弹窗内的单条冲突选择状态 */
type ConflictChoice = 'local' | 'server';

const STATUS_LABELS: Record<string, string> = {
  full: '出勤',
  half: '半天',
  rest: '调休',
  leave: '请假',
  absent: '缺勤',
};

function formatRecord(r: AttendanceRecordLike): string {
  const status = STATUS_LABELS[r.status] || r.status;
  const overtime = Number(r.overtimeHours || 0);
  return `${status}${overtime > 0 ? ` / 加班${overtime}h` : ''}`;
}

export default function AttendanceConflictDialog() {
  const dragRef = useDialogDrag<HTMLDivElement>();
  const [conflicts, setConflicts] = useState<AttendanceRecordConflict[] | null>(null);
  const [table, setTable] = useState<'attendance_records' | 'bsm_attendance_records'>('attendance_records');
  const [choices, setChoices] = useState<Record<string, ConflictChoice>>({});

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<AttendanceSyncConflictDetail>).detail;
      if (!detail?.conflicts?.length) return;
      setTable(detail.table);
      setConflicts(detail.conflicts);
      // 默认全部保留本地（安全方向）
      const defaults: Record<string, ConflictChoice> = {};
      for (const c of detail.conflicts) {
        defaults[attendanceRecordKey(c)] = 'local';
      }
      setChoices(defaults);
    };
    window.addEventListener(ATTENDANCE_SYNC_CONFLICT_EVENT, handler);
    return () => window.removeEventListener(ATTENDANCE_SYNC_CONFLICT_EVENT, handler);
  }, []);

  const setAll = useCallback((choice: ConflictChoice) => {
    setChoices((prev) => {
      const next = { ...prev };
      for (const c of conflicts || []) {
        next[attendanceRecordKey(c)] = choice;
      }
      return next;
    });
  }, [conflicts]);

  /** 冲突数量统计 */
  const stats = useMemo(() => {
    const list = conflicts || [];
    const serverCount = list.filter((c) => choices[attendanceRecordKey(c)] === 'server').length;
    return { total: list.length, localCount: list.length - serverCount, serverCount };
  }, [conflicts, choices]);

  const handleClose = useCallback(() => {
    setConflicts(null);
    setChoices({});
  }, []);

  /** 应用用户选择：采用服务器的记录写入本地 SSOT（IndexedDB），保留本地的跳过 */
  const handleConfirm = useCallback(async () => {
    const list = conflicts || [];
    const serverWins = list.filter((c) => choices[attendanceRecordKey(c)] === 'server');
    if (serverWins.length === 0) {
      handleClose();
      return;
    }
    try {
      const adapter = getStorageAdapter();
      const localRecords = ((await adapter.loadData(table, 'all')) || []) as AttendanceRecordLike[];
      const serverByKey = new Map<string, AttendanceRecordLike>();
      for (const c of serverWins) {
        serverByKey.set(attendanceRecordKey(c), c.server);
      }
      const merged = localRecords.map((r) => {
        const win = serverByKey.get(attendanceRecordKey(r));
        return win ? { ...r, ...win } : r;
      });
      await adapter.saveData(table, 'all', merged);
      // 通知 Layout 重新加载考勤数据（UI 刷新）
      window.dispatchEvent(
        new CustomEvent(DATA_UPDATED_EVENT, { detail: { changedTables: [table] } }),
      );
      toast.success(`已采用服务器版本 ${serverWins.length} 条考勤记录`);
    } catch (err) {
      console.error('[AttendanceConflictDialog] 采用服务器版本失败:', err);
      toast.error('采用服务器版本失败，请稍后重试');
    }
    handleClose();
  }, [conflicts, choices, table, handleClose]);

  if (!conflicts || conflicts.length === 0) return null;

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50">
      <div ref={dragRef} className="w-[92%] max-w-2xl bg-card rounded-lg border border-border shadow-xl flex flex-col max-h-[85vh]">
        {/* 标题（拖动把手） */}
        <div data-slot="dialog-header" className="flex items-center gap-2 px-5 pt-4 pb-3 border-b border-border cursor-move select-none">
          <AlertTriangle className="size-5 text-warning shrink-0" />
          <div className="flex-1">
            <h3 className="text-base font-semibold text-foreground">考勤数据同步冲突</h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              本地与服务器存在 {conflicts.length} 条同键不同值的考勤记录（员工+日期），请选择保留哪一方：
            </p>
          </div>
          <button
            onClick={handleClose}
            className="text-muted-foreground hover:text-foreground"
            title="关闭（暂不处理，默认保留本地）"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* 批量操作 */}
        <div className="flex items-center gap-2 px-5 py-2 border-b border-border bg-muted/30">
          <button
            onClick={() => setAll('local')}
            className="h-7 px-3 text-xs rounded-md border border-border hover:bg-muted"
          >
            全部保留本地
          </button>
          <button
            onClick={() => setAll('server')}
            className="h-7 px-3 text-xs rounded-md border border-border hover:bg-muted"
          >
            全部采用服务器
          </button>
          <span className="ml-auto text-2xs text-muted-foreground">
            保留本地 {stats.localCount} 条 · 采用服务器 {stats.serverCount} 条
          </span>
        </div>

        {/* 冲突列表 */}
        <div className="flex-1 overflow-auto px-5 py-2">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-muted-foreground border-b border-border">
                <th className="text-left py-1.5 pr-2">日期</th>
                <th className="text-left py-1.5 pr-2">本地值</th>
                <th className="text-left py-1.5 pr-2">服务器值</th>
                <th className="text-center py-1.5 w-36">保留</th>
              </tr>
            </thead>
            <tbody>
              {conflicts.map((c) => {
                const key = attendanceRecordKey(c);
                return (
                  <tr key={key} className="border-b border-border/50">
                    <td className="py-1.5 pr-2 whitespace-nowrap">{c.date}</td>
                    <td className="py-1.5 pr-2">{formatRecord(c.local)}</td>
                    <td className="py-1.5 pr-2">{formatRecord(c.server)}</td>
                    <td className="py-1.5 text-center">
                      <div className="inline-flex rounded-md border border-border overflow-hidden text-2xs">
                        <button
                          onClick={() => setChoices((p) => ({ ...p, [key]: 'local' }))}
                          className={`px-2 py-0.5 ${choices[key] === 'local' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}
                        >
                          本地
                        </button>
                        <button
                          onClick={() => setChoices((p) => ({ ...p, [key]: 'server' }))}
                          className={`px-2 py-0.5 ${choices[key] === 'server' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}
                        >
                          服务器
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* 底部按钮 */}
        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-border">
          <button
            onClick={handleClose}
            className="h-8 px-4 text-xs rounded-md border border-border hover:bg-muted"
          >
            稍后处理
          </button>
          <button
            onClick={handleConfirm}
            className="h-8 px-4 text-xs rounded-md bg-primary text-primary-foreground hover:bg-primary/90"
          >
            确认应用选择
          </button>
        </div>
      </div>
    </div>
  );
}
