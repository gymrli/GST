/**
 * 主题设置弹窗
 *
 * 点击「视图 → 主题」菜单后弹出，用户可选择：
 *   1. 背景颜色（白色、暗黑色、黑紫色、墨绿色、淡紫色、淡粉色）
 *   2. 字体颜色（黑、白、绿、红、蓝、粉、紫、橙、黄、青）
 *   3. 显示字体（微软雅黑、宋体、华文云彩、华文琥珀）
 *
 * 主题仅影响界面外观，不影响写入腾讯文档/本地文档等操作。
 */

import { useState, useEffect, useCallback } from 'react';
import { X, Palette, Type, Paintbrush, Check, RotateCcw } from 'lucide-react';
import { useDialogDrag } from '@/hooks/useDialogDrag';
import {
  BACKGROUND_COLORS,
  FONT_COLORS,
  FONT_FAMILIES,
  loadTheme,
  saveTheme,
  applyTheme,
  resetTheme,
  type ThemeSettings,
} from '@/services/themeService';

interface ThemeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export default function ThemeDialog({ open, onOpenChange }: ThemeDialogProps) {
  const [theme, setTheme] = useState<ThemeSettings>(() => loadTheme());
  // 弹窗可拖动（标题栏为把手）
  const dragRef = useDialogDrag<HTMLDivElement>();

  // 打开时重新读取已保存的主题
  useEffect(() => {
    if (open) {
      setTheme(loadTheme());
    }
  }, [open]);

  /** 实时预览：选择某项后立即应用到界面 */
  const handlePreview = useCallback((partial: Partial<ThemeSettings>) => {
    const next = { ...theme, ...partial };
    setTheme(next);
    applyTheme(next);
  }, [theme]);

  /** 确认保存 */
  const handleConfirm = useCallback(() => {
    saveTheme(theme);
    onOpenChange(false);
  }, [theme, onOpenChange]);

  /** 恢复默认 */
  const handleReset = useCallback(() => {
    resetTheme();
    setTheme(loadTheme());
  }, []);

  /** 关闭时恢复到已保存的主题（取消预览） */
  const handleClose = useCallback(() => {
    const saved = loadTheme();
    applyTheme(saved);
    onOpenChange(false);
  }, [onOpenChange]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/40"
      onClick={handleClose}
    >
      <div
        ref={dragRef}
        className="w-full max-w-lg max-h-[85vh] overflow-y-auto bg-card text-card-foreground rounded-lg shadow-xl border border-border"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 标题栏（拖动把手） */}
        <div data-slot="dialog-header" className="flex items-center justify-between px-5 py-3 border-b border-border cursor-move select-none">
          <div className="flex items-center gap-2">
            <Palette className="size-4 text-primary" />
            <h2 className="text-sm font-semibold">主题设置</h2>
            <span className="text-xs text-muted-foreground">仅影响界面外观，不影响文档写入</span>
          </div>
          <button
            onClick={handleClose}
            className="p-1 rounded hover:bg-accent transition-colors"
          >
            <X className="size-4 text-muted-foreground" />
          </button>
        </div>

        {/* 内容区 */}
        <div className="p-5 space-y-5">
          {/* 背景颜色 */}
          <section>
            <div className="flex items-center gap-1.5 mb-2">
              <Paintbrush className="size-3.5 text-muted-foreground" />
              <label className="text-xs font-medium">背景颜色</label>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {BACKGROUND_COLORS.map((bg) => (
                <button
                  key={bg.id}
                  onClick={() => handlePreview({ background: bg.id })}
                  className={`relative flex items-center gap-2 px-3 py-2 rounded-md border transition-all ${
                    theme.background === bg.id
                      ? 'border-primary ring-1 ring-primary/30'
                      : 'border-border hover:border-muted-foreground'
                  }`}
                >
                  <span
                    className="w-5 h-5 rounded border border-border shrink-0"
                    style={{ backgroundColor: bg.value }}
                  />
                  <span className="text-xs">{bg.name}</span>
                  {theme.background === bg.id && (
                    <Check className="absolute top-1 right-1 size-3 text-primary" />
                  )}
                </button>
              ))}
            </div>
          </section>

          {/* 字体颜色 */}
          <section>
            <div className="flex items-center gap-1.5 mb-2">
              <Type className="size-3.5 text-muted-foreground" />
              <label className="text-xs font-medium">字体颜色</label>
            </div>
            <div className="grid grid-cols-5 gap-2">
              {FONT_COLORS.map((fc) => (
                <button
                  key={fc.id}
                  onClick={() => handlePreview({ fontColor: fc.id })}
                  className={`relative flex flex-col items-center gap-1 px-2 py-2 rounded-md border transition-all ${
                    theme.fontColor === fc.id
                      ? 'border-primary ring-1 ring-primary/30'
                      : 'border-border hover:border-muted-foreground'
                  }`}
                >
                  <span
                    className="w-5 h-5 rounded-full border border-border"
                    style={{ backgroundColor: fc.value }}
                  />
                  <span className="text-2xs">{fc.name}</span>
                  {theme.fontColor === fc.id && (
                    <Check className="absolute top-1 right-1 size-3 text-primary" />
                  )}
                </button>
              ))}
            </div>
          </section>

          {/* 显示字体 */}
          <section>
            <div className="flex items-center gap-1.5 mb-2">
              <Type className="size-3.5 text-muted-foreground" />
              <label className="text-xs font-medium">显示字体</label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {FONT_FAMILIES.map((ff) => (
                <button
                  key={ff.id}
                  onClick={() => handlePreview({ fontFamily: ff.id })}
                  className={`relative flex items-center gap-2 px-3 py-2.5 rounded-md border transition-all ${
                    theme.fontFamily === ff.id
                      ? 'border-primary ring-1 ring-primary/30'
                      : 'border-border hover:border-muted-foreground'
                  }`}
                >
                  <span className="text-sm flex-1" style={{ fontFamily: ff.value }}>
                    {ff.name}
                  </span>
                  {theme.fontFamily === ff.id && (
                    <Check className="size-3.5 text-primary shrink-0" />
                  )}
                </button>
              ))}
            </div>
          </section>

          {/* 预览区 */}
          <section className="p-3 rounded-md border border-border bg-background">
            <div className="text-xs text-muted-foreground mb-1.5">预览效果</div>
            <div className="text-sm font-medium">壹朵蘑菇 办公系统 — 岗位综合评定</div>
            <div className="text-xs text-muted-foreground mt-1">配置人数：3 | 设备型号：XY-200 | 劳动强度：中度</div>
          </section>
        </div>

        {/* 底部按钮 */}
        <div className="flex items-center justify-between px-5 py-3 border-t border-border">
          <button
            onClick={handleReset}
            className="flex items-center gap-1.5 px-3 h-8 text-xs border rounded-md bg-background hover:bg-accent transition-colors"
          >
            <RotateCcw className="size-3.5" />
            恢复默认
          </button>
          <div className="flex items-center gap-2">
            <button
              onClick={handleClose}
              className="px-4 h-8 text-xs border rounded-md bg-background hover:bg-accent transition-colors"
            >
              取消
            </button>
            <button
              onClick={handleConfirm}
              className="px-4 h-8 text-xs font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
            >
              确认保存
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
