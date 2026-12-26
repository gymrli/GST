import React from 'react';
import { Link2, CornerDownRight } from 'lucide-react';
import type { Workbook } from '@/services/projectLabStore';
import { scanLinks } from '@/services/projectLab/views';

interface LinkPanelProps {
  workbook: Workbook;
  onJump: (toSheetName: string, toCellKey: string) => void;
}

export default function LinkPanel({ workbook, onJump }: LinkPanelProps) {
  const links = scanLinks(workbook);

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="shrink-0 flex items-center gap-1 px-3 py-2 border-b border-border">
        <Link2 className="size-3.5 text-muted-foreground" />
        <span className="text-xs font-semibold text-muted-foreground">关联项</span>
        {links.length > 0 && (
          <span className="ml-auto text-2xs text-muted-foreground">{links.length} 处跨表引用</span>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-2">
        {links.length === 0 ? (
          <div className="text-xs text-muted-foreground px-2 py-6 text-center leading-relaxed">
            暂无跨表关联。<br />
            在任意单元格写入形如 <code className="px-1 bg-muted rounded">=Sheet2!A1</code> 或{' '}
            <code className="px-1 bg-muted rounded">='实验数据'!B2</code> 的公式，<br />
            即可建立「表单关联项」，并在此一键跳转。
          </div>
        ) : (
          <ul className="space-y-1">
            {links.map((lk, i) => (
              <li key={i}>
                <button
                  onClick={() => onJump(lk.toSheet, lk.toCellKey)}
                  className="w-full text-left rounded-md border border-border bg-muted/20 hover:bg-muted px-2 py-1.5 text-xs"
                  title={`跳转到 ${lk.toSheet}!${lk.toCellRef}`}
                >
                  <div className="flex items-center gap-1 text-foreground">
                    <span className="font-medium">{lk.fromSheet}!{lk.fromCellRef}</span>
                    <CornerDownRight className="size-3 text-muted-foreground" />
                    <span className="font-medium text-primary">{lk.toSheet}!{lk.toCellRef}</span>
                  </div>
                  <div className="mt-0.5 truncate text-muted-foreground font-mono">{lk.formula}</div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
