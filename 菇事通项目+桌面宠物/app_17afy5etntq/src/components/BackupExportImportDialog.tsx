import { useMemo, useRef, useState } from 'react';
import { Archive, CheckCircle2, Download, FileUp, Loader2, Upload, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { useDialogDrag } from '@/hooks/useDialogDrag';
import {
  buildBackupPackage,
  buildAutoBackupBaseName,
  parseBackupPackage,
  type ParsedBackupPackage,
} from '@/services/mogubak';
import {
  getDataTypeLabel,
  restoreBusinessPayload,
  notifyLocalDataRestored,
} from '@/services/userDataBackup';
import type { BackupImportEntryResult } from '@shared/mogubak-contract';

/** 操作日志在备份包中的条目名（随包保存，但不参与「覆盖恢复」） */
const OPERATION_LOGS_TYPE = 'operation_logs';

interface BackupExportImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** 对话框内部步骤 */
type Step = 'choose' | 'exporting' | 'exportDone' | 'importPreview' | 'importing' | 'importDone';

/** 是否在 Electron 桌面客户端环境 */
function inElectron(): boolean {
  return typeof window !== 'undefined' && !!(window as any).electronAPI?.isElectron;
}

/** 格式化字节大小 */
function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

/**
 * 备份包导出/导入对话框（.mogubak）
 *
 * - 导出：collectBusinessData + buildBackupPackage → Electron 存盘 / Web Blob 下载；
 *   离线可用（这是离线环境下的数据迁移通道）。
 * - 导入：选文件 → 解析校验 → 展示包信息 + 按 data_type 勾选（默认全选）→
 *   二次确认 → ① 自动兜底备份当前数据（失败中止）→ ② 只恢复勾选项（覆盖语义）
 *   → ③ 结果报告。
 */
export default function BackupExportImportDialog({ open, onOpenChange }: BackupExportImportDialogProps) {
  const dragRef = useDialogDrag<HTMLDivElement>();
  const [step, setStep] = useState<Step>('choose');
  const [error, setError] = useState<string | null>(null);
  const [busyMessage, setBusyMessage] = useState('');

  // 导出结果
  const [exportResult, setExportResult] = useState<{
    filename: string;
    location: string;
    entries: { dataType: string; count: number }[];
    exportedAt: string;
  } | null>(null);

  // 导入状态
  const [importFilename, setImportFilename] = useState('');
  const [importFilePath, setImportFilePath] = useState<string | null>(null);
  const [importBytes, setImportBytes] = useState<Uint8Array | null>(null);
  const [parsed, setParsed] = useState<ParsedBackupPackage | null>(null);
  const [selectedTypes, setSelectedTypes] = useState<Set<string>>(new Set());
  const [confirmArmed, setConfirmArmed] = useState(false);
  const [importReport, setImportReport] = useState<{
    success: boolean;
    autoBackupLocation: string | null;
    entries: BackupImportEntryResult[];
    skippedNote: string;
    message: string;
  } | null>(null);

  const webFileInputRef = useRef<HTMLInputElement>(null);

  /** 可勾选的业务数据类型（manifest entries 中除操作日志外） */
  const selectableEntries = useMemo(() => {
    if (!parsed) return [];
    return parsed.manifest.entries.filter((e) => e.dataType !== OPERATION_LOGS_TYPE);
  }, [parsed]);

  const logsEntry = useMemo(() => {
    if (!parsed) return null;
    return parsed.manifest.entries.find((e) => e.dataType === OPERATION_LOGS_TYPE) ?? null;
  }, [parsed]);

  const reset = () => {
    setStep('choose');
    setError(null);
    setExportResult(null);
    setImportFilename('');
    setImportFilePath(null);
    setImportBytes(null);
    setParsed(null);
    setSelectedTypes(new Set());
    setConfirmArmed(false);
    setImportReport(null);
  };

  const close = () => {
    onOpenChange(false);
    // 关闭后清状态（等动画结束后再 reset 亦可，这里直接重置）
    reset();
  };

  // ==================== 导出 ====================

  const handleExport = async () => {
    setError(null);
    setStep('exporting');
    setBusyMessage('正在收集本地业务数据并打包...');
    try {
      const built = await buildBackupPackage();
      let location = '';
      if (inElectron() && (window as any).electronAPI?.saveBackupFile) {
        setBusyMessage('请选择备份包保存位置...');
        const res = await (window as any).electronAPI.saveBackupFile({
          defaultName: built.filename,
          data: built.bytes,
        });
        if (!res?.success) {
          if (res?.canceled) {
            setStep('choose');
            return;
          }
          throw new Error(res?.message || '备份包保存失败');
        }
        location = res.filePath || '本地文件';
      } else {
        // Web 端降级：Blob + a[download]
        const blob = new Blob([built.bytes as BlobPart], { type: 'application/zip' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = built.filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        location = '浏览器下载';
      }
      setExportResult({
        filename: built.filename,
        location,
        entries: built.manifest.entries.map((e) => ({ dataType: e.dataType, count: e.count })),
        exportedAt: built.manifest.exportedAt,
      });
      toast.success('备份包已导出');
      setStep('exportDone');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg || '导出失败');
      toast.error(`备份包导出失败：${msg}`);
      setStep('choose');
    }
  };

  // ==================== 导入：选文件 ====================

  const handlePickElectronFile = async () => {
    setError(null);
    try {
      const res = await (window as any).electronAPI?.importBackupFile?.();
      if (!res) throw new Error('当前环境不支持文件选择');
      if (!res.success) {
        if (res.canceled) return;
        throw new Error(res.message || '读取备份包失败');
      }
      applyPickedFile(res.data as Uint8Array, res.filePath as string);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
    }
  };

  const handlePickWebFile = async (file: File) => {
    setError(null);
    try {
      const buf = await file.arrayBuffer();
      applyPickedFile(new Uint8Array(buf), null, file.name);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(`读取备份包失败：${msg}`);
    }
  };

  /** 选定文件后的公共入口：解析校验，成功进入预览（默认全选） */
  const applyPickedFile = (bytes: Uint8Array, filePath: string | null, filename?: string) => {
    try {
      const name = filename || (filePath ? filePath.split(/[\\/]/).pop() || '备份包' : '备份包');
      const result = parseBackupPackage(bytes);
      setImportBytes(bytes);
      setImportFilePath(filePath);
      setImportFilename(name);
      setParsed(result);
      // 默认全选所有业务数据类型
      setSelectedTypes(new Set(result.manifest.entries.map((e) => e.dataType).filter((t) => t !== OPERATION_LOGS_TYPE)));
      setConfirmArmed(false);
      setStep('importPreview');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg || '备份包解析失败');
      toast.error(msg || '备份包解析失败');
    }
  };

  // ==================== 导入：确认与执行 ====================

  const handleConfirmImport = async () => {
    if (!parsed || !importBytes) return;
    if (!confirmArmed) {
      // 二次确认：第一次点击只武装确认态（红字警示）
      setConfirmArmed(true);
      return;
    }
    setConfirmArmed(false);
    setError(null);
    setStep('importing');

    try {
      // ① 自动兜底备份：把当前本地数据先打一份包（失败则中止导入）
      setBusyMessage('正在为当前数据创建自动兜底备份...');
      const autoBase = buildAutoBackupBaseName(importFilename);
      let autoBackupLocation: string | null = null;
      try {
        const autoBuilt = await buildBackupPackage({ baseName: autoBase });
        if (inElectron() && (window as any).electronAPI?.saveBackupFile) {
          // Electron：静默直写到所选备份包同目录（不弹对话框）
          const dir = importFilePath ? importFilePath.replace(/[\\/][^\\/]+$/, '') : '';
          const savePath = dir ? `${dir}\\${autoBuilt.filename}` : undefined;
          const res = await (window as any).electronAPI.saveBackupFile({
            defaultName: autoBuilt.filename,
            data: autoBuilt.bytes,
            savePath,
          });
          if (!res?.success) throw new Error(res?.message || '兜底备份写入失败');
          autoBackupLocation = res.filePath || autoBuilt.filename;
        } else {
          const blob = new Blob([autoBuilt.bytes as BlobPart], { type: 'application/zip' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = autoBuilt.filename;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 5000);
          autoBackupLocation = `浏览器下载（${autoBuilt.filename}）`;
        }
      } catch (autoErr) {
        const msg = autoErr instanceof Error ? autoErr.message : String(autoErr);
        throw new Error(`导入已中止：自动兜底备份失败（${msg}）。本地数据未做任何修改。`);
      }

      // ② 只恢复勾选项（覆盖语义：forceOverwrite，不做本地优先合并）
      const entries: BackupImportEntryResult[] = [];
      const restoredTables: string[] = [];
      const restoredLocalKeys: string[] = [];
      const skippedEmpty: string[] = [];
      const restoredCounts: Record<string, number> = {};

      for (const entry of parsed.manifest.entries) {
        if (entry.dataType === OPERATION_LOGS_TYPE) continue; // 操作日志随包保存，不参与覆盖恢复
        const label = getDataTypeLabel(entry.dataType);
        if (!selectedTypes.has(entry.dataType)) {
          entries.push({ dataType: entry.dataType, success: true, count: 0, error: '未勾选，已跳过' });
          continue;
        }
        setBusyMessage(`正在恢复 ${label}...`);
        try {
          const payload = parsed.payloads[entry.dataType] ?? null;
          const result = await restoreBusinessPayload(entry.dataType, payload, { forceOverwrite: true });
          if (result.skippedEmpty) {
            skippedEmpty.push(label);
            entries.push({ dataType: entry.dataType, success: true, count: 0, error: '备份包中该数据为空，已保留本地数据' });
          } else if (result.restored) {
            restoredCounts[entry.dataType] = result.restoredCount;
            if (result.restoredLocalKey) restoredLocalKeys.push(result.restoredLocalKey);
            else restoredTables.push(entry.dataType);
            entries.push({ dataType: entry.dataType, success: true, count: result.restoredCount });
          } else {
            entries.push({ dataType: entry.dataType, success: false, count: 0, error: '未知数据类型，未恢复' });
          }
        } catch (err) {
          entries.push({
            dataType: entry.dataType,
            success: false,
            count: 0,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      // ③ 广播还原完成：各页面从存储重新加载数据
      if (restoredTables.length > 0 || restoredLocalKeys.length > 0) {
        notifyLocalDataRestored({ restoredTables, restoredLocalKeys, skippedEmpty, restoredCounts });
      }

      const okCount = entries.filter((e) => e.success && e.count > 0).length;
      const failCount = entries.filter((e) => !e.success).length;
      const skippedNote = skippedEmpty.length > 0
        ? `；${skippedEmpty.length} 项备份包数据为空，已保留本地数据`
        : '';
      setImportReport({
        success: failCount === 0,
        autoBackupLocation,
        entries,
        skippedNote,
        message: failCount === 0
          ? `导入完成：成功恢复 ${okCount} 项${skippedNote}`
          : `导入完成但有 ${failCount} 项失败：${entries.filter((e) => !e.success).map((e) => getDataTypeLabel(e.dataType)).join('、')}`,
      });
      toast.success('备份包导入完成');
      setStep('importDone');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg || '导入失败');
      toast.error(msg || '导入失败');
      setStep('importPreview');
    }
  };

  const toggleType = (dataType: string) => {
    setSelectedTypes((prev) => {
      const next = new Set(prev);
      if (next.has(dataType)) next.delete(dataType);
      else next.add(dataType);
      return next;
    });
    setConfirmArmed(false); // 勾选变化后需要重新二次确认
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50">
      <div ref={dragRef} className="w-[90%] max-w-lg bg-card rounded-lg border border-border shadow-xl p-6 space-y-4 max-h-[85vh] overflow-y-auto">
        {/* 标题（拖动把手） */}
        <div data-slot="dialog-header" className="flex items-center justify-between cursor-move select-none">
          <h3 className="text-lg font-semibold text-foreground flex items-center gap-2">
            <Archive className="size-5 text-primary" />
            备份包（.mogubak）
          </h3>
          <button onClick={close} className="text-muted-foreground hover:text-foreground" title="关闭">
            <X className="size-4" />
          </button>
        </div>
        <p className="text-xs text-muted-foreground">
          备份包是本机文件（zip 格式，扩展名 .mogubak），无需联网即可导出/导入，适合离线迁移与冷备份。
        </p>

        {/* 错误提示 */}
        {error && (
          <div className="p-3 rounded-md border border-destructive/25 bg-destructive/10 text-destructive text-sm break-words">
            {error}
          </div>
        )}

        {/* ===== 步骤：选择操作 ===== */}
        {step === 'choose' && (
          <div className="space-y-3">
            <button
              onClick={handleExport}
              className="w-full flex items-center gap-3 p-4 rounded-md border-2 border-primary/30 bg-primary/5 hover:bg-primary/10 hover:border-primary/50 transition-colors text-left"
            >
              <Download className="size-5 text-primary shrink-0" />
              <div>
                <div className="text-sm font-semibold text-foreground">导出备份包</div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  把当前登录用户的全部业务数据+操作日志打包为 .mogubak 文件保存到本机
                </div>
              </div>
            </button>
            <button
              onClick={() => {
                setError(null);
                if (inElectron() && (window as any).electronAPI?.importBackupFile) {
                  void handlePickElectronFile();
                } else {
                  webFileInputRef.current?.click();
                }
              }}
              className="w-full flex items-center gap-3 p-4 rounded-md border-2 border-border bg-muted/30 hover:bg-muted transition-colors text-left"
            >
              <Upload className="size-5 text-foreground/70 shrink-0" />
              <div>
                <div className="text-sm font-semibold text-foreground">导入备份包</div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  选择 .mogubak 文件，按数据类型勾选后覆盖恢复（导入前会自动创建兜底备份）
                </div>
              </div>
            </button>
            {/* Web 端隐藏文件选择器 */}
            <input
              ref={webFileInputRef}
              type="file"
              accept=".mogubak"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void handlePickWebFile(file);
              }}
            />
          </div>
        )}

        {/* ===== 步骤：导出中 ===== */}
        {step === 'exporting' && (
          <div className="flex items-center gap-2 py-8 justify-center">
            <Loader2 className="size-4 animate-spin text-primary" />
            <span className="text-sm text-foreground">{busyMessage}</span>
          </div>
        )}

        {/* ===== 步骤：导出完成 ===== */}
        {step === 'exportDone' && exportResult && (
          <div className="space-y-3">
            <div className="p-3 rounded-md border border-success/25 bg-success/10 text-success text-sm space-y-1">
              <p className="font-medium flex items-center gap-1.5">
                <CheckCircle2 className="size-4" />
                备份包已导出
              </p>
              <p className="break-all">文件：{exportResult.filename}</p>
              <p className="break-all">位置：{exportResult.location}</p>
              <p className="text-xs opacity-80">
                导出时间：{new Date(exportResult.exportedAt).toLocaleString()} · 共 {exportResult.entries.length} 类数据
              </p>
            </div>
            <button onClick={close} className="w-full h-9 px-4 text-sm font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors">
              关闭
            </button>
          </div>
        )}

        {/* ===== 步骤：导入预览（包信息 + 勾选 + 二次确认） ===== */}
        {step === 'importPreview' && parsed && (
          <div className="space-y-3">
            {/* 包信息 */}
            <div className="p-3 rounded-md border border-border bg-muted/30 text-xs space-y-1">
              <p className="font-medium text-foreground text-sm flex items-center gap-1.5">
                <FileUp className="size-4 text-muted-foreground" />
                {importFilename}（{formatBytes(importBytes?.byteLength ?? 0)}）
              </p>
              <p className="text-muted-foreground">
                备份用户：{parsed.manifest.username || '未知'}
                {parsed.manifest.userId !== null ? `（ID: ${parsed.manifest.userId}）` : ''}
                {` · 客户端版本：${parsed.manifest.appVersion || '未知'}`}
              </p>
              <p className="text-muted-foreground">
                导出时间：{new Date(parsed.manifest.exportedAt).toLocaleString()}
              </p>
              {logsEntry && (
                <p className="text-muted-foreground">操作日志：{logsEntry.count} 条（随包保存，不参与覆盖恢复）</p>
              )}
            </div>

            {/* 按类型勾选（默认全选） */}
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">选择要恢复的数据（默认全选）：</p>
              <div className="max-h-44 overflow-y-auto rounded-md border border-border divide-y divide-border">
                {selectableEntries.map((entry) => (
                  <label
                    key={entry.dataType}
                    className="flex items-center gap-2 px-3 py-1.5 text-xs hover:bg-muted/50 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      className="accent-primary"
                      checked={selectedTypes.has(entry.dataType)}
                      onChange={() => toggleType(entry.dataType)}
                    />
                    <span className="text-foreground">{getDataTypeLabel(entry.dataType)}</span>
                    <span className="text-muted-foreground ml-auto">
                      {entry.count > 0 ? `${entry.count} 条` : '空'}
                    </span>
                  </label>
                ))}
                {selectableEntries.length === 0 && (
                  <p className="px-3 py-2 text-xs text-muted-foreground">备份包中没有可恢复的业务数据</p>
                )}
              </div>
              <button
                onClick={() => {
                  if (selectedTypes.size === selectableEntries.length) {
                    setSelectedTypes(new Set());
                  } else {
                    setSelectedTypes(new Set(selectableEntries.map((e) => e.dataType)));
                  }
                  setConfirmArmed(false);
                }}
                className="text-xs text-primary hover:underline"
              >
                {selectedTypes.size === selectableEntries.length ? '取消全选' : '全选'}
              </button>
            </div>

            {/* 红字警告 + 二次确认 */}
            <div className="p-3 rounded-md border border-destructive/25 bg-destructive/10 text-destructive text-sm space-y-2">
              <p className="font-medium">警告：导入将覆盖所选数据</p>
              <p className="text-xs">
                所勾选的数据类型会被备份包内容整体覆盖（本机现有同名数据将被替换）。
                导入前会自动把当前数据兜底备份为
                <span className="font-mono mx-1">{buildAutoBackupBaseName(importFilename)}.mogubak</span>
                （与所选备份包同目录）。
              </p>
              <div className="flex gap-3 pt-1">
                <button
                  onClick={handleConfirmImport}
                  disabled={selectedTypes.size === 0}
                  className={cn(
                    'flex-1 h-9 px-4 text-sm font-medium rounded-md transition-colors',
                    confirmArmed
                      ? 'bg-destructive text-white hover:bg-destructive'
                      : 'bg-primary text-primary-foreground hover:bg-primary/90',
                  )}
                >
                  {confirmArmed ? '再次点击确认覆盖导入' : `确认导入（${selectedTypes.size} 项）`}
                </button>
                <button
                  onClick={reset}
                  className="flex-1 h-9 px-4 text-sm font-medium rounded-md border border-border text-foreground hover:bg-muted transition-colors"
                >
                  取消
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ===== 步骤：导入中 ===== */}
        {step === 'importing' && (
          <div className="flex items-center gap-2 py-8 justify-center">
            <Loader2 className="size-4 animate-spin text-primary" />
            <span className="text-sm text-foreground">{busyMessage}</span>
          </div>
        )}

        {/* ===== 步骤：导入完成（结果报告） ===== */}
        {step === 'importDone' && importReport && (
          <div className="space-y-3">
            <div
              className={cn(
                'p-3 rounded-md border text-sm space-y-1',
                importReport.success
                  ? 'border-success/25 bg-success/10 text-success'
                  : 'border-warning/25 bg-warning/10 text-warning',
              )}
            >
              <p className="font-medium">{importReport.success ? '导入完成' : '导入完成（部分失败）'}</p>
              <p>{importReport.message}</p>
              <p className="text-xs break-all">兜底备份位置：{importReport.autoBackupLocation ?? '未生成'}</p>
            </div>
            <div className="max-h-40 overflow-y-auto rounded-md border border-border divide-y divide-border text-xs">
              {importReport.entries.map((entry) => (
                <div key={entry.dataType} className="flex items-center gap-2 px-3 py-1.5">
                  <span className="text-foreground">{getDataTypeLabel(entry.dataType)}</span>
                  <span
                    className={cn(
                      'ml-auto',
                      entry.success ? 'text-success' : 'text-destructive',
                    )}
                  >
                    {entry.success
                      ? entry.count > 0
                        ? `已恢复 ${entry.count} 条`
                        : '未恢复（空/跳过）'
                      : `失败：${entry.error || '未知错误'}`}
                  </span>
                </div>
              ))}
            </div>
            <button onClick={close} className="w-full h-9 px-4 text-sm font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors">
              关闭
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
