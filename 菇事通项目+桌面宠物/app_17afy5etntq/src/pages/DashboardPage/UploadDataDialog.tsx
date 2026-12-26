import { useState, useCallback } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Upload, Trash2, FolderOpen, Calendar, Loader2, CheckCircle2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  getAllYearFiles,
  addYearFiles,
  removeYearFile,
  type YearFileEntry,
} from '@/services/multiYearFileService';

interface UploadDataDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onFilesUpdated: () => void;
}

export default function UploadDataDialog({
  open,
  onOpenChange,
  onFilesUpdated,
}: UploadDataDialogProps) {
  const [files, setFiles] = useState<YearFileEntry[]>(() => getAllYearFiles());
  const [selectedYears, setSelectedYears] = useState<Set<number>>(new Set());
  const [uploading, setUploading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const refreshFiles = useCallback(() => {
    setFiles(getAllYearFiles());
    setSelectedYears(new Set());
    onFilesUpdated();
  }, [onFilesUpdated]);

  const handleUpload = useCallback(async () => {
    setUploading(true);
    try {
      const isElectron = typeof window !== 'undefined' && !!(window as any).electronAPI?.isElectron;

      if (isElectron && (window as any).electronAPI?.selectExcelFiles) {
        const result = await (window as any).electronAPI.selectExcelFiles();
        if (!result?.success || !Array.isArray(result.filePaths) || result.filePaths.length === 0) {
          if (result?.canceled) {
            toast.info('已取消选择');
          } else {
            toast.error('选择文件失败');
          }
          return;
        }
        const selected = result.filePaths.map((filePath: string) => ({
          filePath,
          fileName: filePath.split(/[\\/]/).pop() || filePath,
        }));
        const validFiles = selected.filter((item) => {
          const match = item.fileName.match(/(\d{4})\s*年/);
          return match !== null;
        });
        if (validFiles.length === 0) {
          toast.error('未识别到年份，请选择文件名包含"2026年...汇总表"的 Excel 文件');
          return;
        }
        addYearFiles(validFiles);
        toast.success(`已添加 ${validFiles.length} 个年度数据文件`);
      } else {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.xlsx,.xls';
        input.multiple = true;
        input.style.display = 'none';
        document.body.appendChild(input);

        input.addEventListener('change', async () => {
          const fileList = input.files ? Array.from(input.files) : [];
          document.body.removeChild(input);

          if (fileList.length === 0) {
            toast.info('已取消选择');
            return;
          }

          const validFiles = fileList.filter((file) => {
            const match = file.name.match(/(\d{4})\s*年/);
            return match !== null;
          });

          const invalidCount = fileList.length - validFiles.length;

          if (validFiles.length === 0) {
            toast.error('未识别到年份，请选择文件名包含"2026年...汇总表"的 Excel 文件');
            return;
          }

          validFiles.forEach((file) => addYearFiles([file]));
          toast.success(
            `已添加 ${validFiles.length} 个年度数据文件` +
            (invalidCount > 0 ? `（忽略 ${invalidCount} 个未识别年份的文件）` : ''),
          );
          refreshFiles();
        });

        input.click();
        setUploading(false);
        return;
      }

      refreshFiles();
    } catch (err: any) {
      toast.error(`上传失败：${err.message || '未知错误'}`);
    } finally {
      setUploading(false);
    }
  }, [refreshFiles]);

  const handleRemove = useCallback(async (year: number) => {
    removeYearFile(year);
    toast.success(`${year}年数据已删除`);
    refreshFiles();
  }, [refreshFiles]);

  const handleSelectAll = useCallback(() => {
    if (selectedYears.size === files.length) {
      setSelectedYears(new Set());
    } else {
      setSelectedYears(new Set(files.map((f) => f.year)));
    }
  }, [files, selectedYears]);

  const toggleYear = useCallback((year: number) => {
    setSelectedYears((prev) => {
      const next = new Set(prev);
      if (next.has(year)) {
        next.delete(year);
      } else {
        next.add(year);
      }
      return next;
    });
  }, []);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    setTimeout(() => {
      refreshFiles();
      setRefreshing(false);
      toast.success('文件列表已刷新');
    }, 300);
  }, [refreshFiles]);

  const formatDate = (ts: number) => {
    const d = new Date(ts);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  const allSelected = files.length > 0 && selectedYears.size === files.length;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[720px]">
        <DialogHeader>
          <DialogTitle>数据表管理</DialogTitle>
          <DialogDescription>
            上传年度汇总表文件，支持同时上传多个年份文件，系统将自动识别年份
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* 操作栏 */}
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              onClick={handleUpload}
              disabled={uploading}
              variant="default"
              size="sm"
              className="flex items-center gap-1.5"
            >
              {uploading ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Upload className="size-4" />
              )}
              {uploading ? '上传中' : '上传新数据'}
            </Button>

            <Button
              onClick={handleRefresh}
              variant="outline"
              size="sm"
              className="flex items-center gap-1.5"
              disabled={refreshing}
            >
              <Loader2 className={`size-4 ${refreshing ? 'animate-spin' : ''}`} />
              刷新列表
            </Button>

            {files.length > 0 && (
              <Button
                onClick={handleSelectAll}
                variant="outline"
                size="sm"
                className="flex items-center gap-1.5"
              >
                {allSelected ? '取消全选' : '全选'}
              </Button>
            )}

            {selectedYears.size > 0 && (
              <span className="text-xs text-muted-foreground ml-auto">
                已选 {selectedYears.size} 个年份，可用于后续数据分析
              </span>
            )}
          </div>

          {/* 文件列表 */}
          {files.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center border border-dashed rounded-lg">
              <FolderOpen className="size-10 text-muted-foreground mb-3" />
              <div className="text-sm text-foreground font-medium mb-1">暂无上传的数据文件</div>
              <div className="text-xs text-muted-foreground mb-4">
                请点击「上传新数据」添加年度汇总表
              </div>
              <Button
                onClick={handleUpload}
                size="sm"
                className="flex items-center gap-1.5"
              >
                <Upload className="size-4" />
                选择文件
              </Button>
            </div>
          ) : (
            <div className="border rounded-lg overflow-hidden">
              <div className="bg-muted/30 px-4 py-2 border-b flex items-center justify-between">
                <span className="text-xs font-medium text-muted-foreground">
                  已上传文件（{files.length}）
                </span>
                <span className="text-2xs text-muted-foreground">
                  勾选后可用于后续数据分析
                </span>
              </div>
              <div className="max-h-80 overflow-y-auto divide-y">
                {files.map((file) => (
                  <div
                    key={file.year}
                    className="flex items-center gap-3 px-4 py-3 hover:bg-muted/30 transition-colors"
                  >
                    <Checkbox
                      checked={selectedYears.has(file.year)}
                      onCheckedChange={() => toggleYear(file.year)}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <Calendar className="size-3.5 text-primary shrink-0" />
                        <span className="text-sm font-medium text-foreground">
                          {file.year}年
                        </span>
                        <span className="text-2xs px-1.5 py-0.5 rounded bg-primary/10 text-primary">
                          可用
                        </span>
                      </div>
                      <div className="text-xs text-muted-foreground truncate mt-0.5">
                        {file.fileName}
                      </div>
                      <div className="text-2xs text-muted-foreground mt-0.5">
                        上传于 {formatDate(file.uploadedAt)}
                      </div>
                    </div>
                    <button
                      onClick={() => handleRemove(file.year)}
                      className="p-2 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded transition-colors"
                      title="删除此年份数据"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 统计信息 */}
          {files.length > 0 && (
            <div className="flex items-center gap-4 text-xs text-muted-foreground">
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="size-3.5 text-success" />
                共 {files.length} 个年份数据
              </div>
              {files.length > 1 && (
                <div className="flex items-center gap-1.5">
                  <Calendar className="size-3.5 text-info" />
                  年份范围：{Math.min(...files.map((f) => f.year))} - {Math.max(...files.map((f) => f.year))}
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}