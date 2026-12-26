/**
 * 项目实验室 —— 公式栏
 * 2026-10-16：编辑输入迁移至 CellEditorInput（函数模糊补全）。
 */

import React, { useEffect, useState } from 'react';
import { indexToColName } from '@/services/projectLab/formulaEngine';
import CellEditorInput from './CellEditorInput';

interface FormulaBarProps {
  selected: { r: number; c: number } | null;
  raw: string;
  readOnly: boolean;
  onSubmit: (raw: string) => void;
}

export default function FormulaBar({ selected, raw, readOnly, onSubmit }: FormulaBarProps) {
  const [value, setValue] = useState(raw);
  const refText = selected ? `${indexToColName(selected.c)}${selected.r + 1}` : '';

  // 选中单元格变化时同步显示其原始输入
  useEffect(() => {
    setValue(raw);
  }, [selected, raw]);

  const commit = () => {
    if (readOnly) return;
    if (value !== raw) onSubmit(value);
  };

  const isFormula = value.startsWith('=');

  return (
    <div className="shrink-0 flex items-center gap-2 px-2 py-1.5 bg-muted/40 border border-border rounded-md">
      <span className="w-16 shrink-0 text-center text-xs font-medium text-muted-foreground bg-background border border-border rounded px-1 py-1">
        {refText || '—'}
      </span>
      <span className="shrink-0 text-xs text-muted-foreground font-mono" title="插入函数">
        fx
      </span>
      <div className="relative flex-1">
        <CellEditorInput
          value={value}
          onChange={setValue}
          onCommit={() => {
            commit();
            (document.activeElement as HTMLElement | null)?.blur?.();
          }}
          onCancel={() => setValue(raw)}
          disabled={readOnly || !selected}
          placeholder={selected ? '输入数值 / 文本，或 = 开头写公式（键入字母模糊补全函数）' : '请先选中单元格'}
          className="w-full text-xs px-2 py-1 rounded bg-background border border-border text-foreground focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-50"
        />
        {isFormula && (
          <span className="absolute right-2 top-1/2 -translate-y-1/2 text-2xs text-primary bg-primary/10 px-1.5 py-0.5 rounded pointer-events-none">
            公式模式
          </span>
        )}
      </div>
    </div>
  );
}
