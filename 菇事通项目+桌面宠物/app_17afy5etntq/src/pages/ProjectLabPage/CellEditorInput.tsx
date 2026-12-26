/**
 * 单元格 / 公式栏共用的编辑输入框：内置公式函数模糊补全。
 *
 * 触发：值以 = 开头且末尾 token 为字母序列（如 `=su`）→ 弹出候选（前缀优先、包含其次）。
 * 键盘：↑/↓ 切换候选；Enter/Tab 补全（再次 Enter 由父层提交）；Esc 先关候选、再取消编辑。
 * 鼠标：候选项 mousedown preventDefault（避免输入框失焦），click 补全。
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FUNCTION_NAMES } from '@/services/projectLab/formulaEngine';

interface Token {
  token: string;
  start: number;
}

/** 提取公式上下文中的尾部函数名 token（= 之后、末尾连续字母；以 ( 结尾视为已补全，不弹候选） */
export function extractFnToken(v: string): Token | null {
  if (!v.startsWith('=')) return null;
  if (v.endsWith('(')) return null;
  const m = /[A-Za-z]+$/.exec(v);
  if (!m || m[0].length < 1) return null;
  return { token: m[0], start: m.index };
}

function filterFns(query: string): string[] {
  const q = query.toLowerCase();
  const starts: string[] = [];
  const includes: string[] = [];
  for (const name of FUNCTION_NAMES) {
    const n = name.toLowerCase();
    if (n.startsWith(q)) starts.push(name);
    else if (n.includes(q)) includes.push(name);
  }
  return [...starts, ...includes].slice(0, 8);
}

interface Props {
  value: string;
  onChange: (v: string) => void;
  /** Enter（无候选时）/ 失焦 提交；down=true 表示提交后光标下移 */
  onCommit: (down?: boolean) => void;
  /** Esc（候选已关闭时）取消编辑 */
  onCancel: () => void;
  /** Tab（无候选时）提交并右移 */
  onTab?: () => void;
  autoFocus?: boolean;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  /**
   * 聚焦时是否全选文本。
   * - 双击进入编辑 → true（全选，便于整体替换）
   * - 键盘输入单字符启动编辑 → false（光标置末尾，继续输入追加）
   */
  selectAllOnFocus?: boolean;
}

export default function CellEditorInput({
  value,
  onChange,
  onCommit,
  onCancel,
  onTab,
  autoFocus,
  placeholder,
  className,
  disabled,
  selectAllOnFocus = true,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState(false); // Esc 关闭候选后不再弹出，直至输入变化

  const token = useMemo(() => (disabled ? null : extractFnToken(value)), [value, disabled]);
  const candidates = useMemo(() => (token ? filterFns(token.token) : []), [token]);
  const open = candidates.length > 0 && !dismissed;
  const exactHit = !!token && candidates[0]?.toLowerCase() === token.token.toLowerCase();

  // 候选 token 变化时重置高亮与抑制态
  useEffect(() => {
    setActive(0);
    setDismissed(false);
  }, [token?.token]);

  // 自动聚焦
  useEffect(() => {
    if (autoFocus && inputRef.current) {
      inputRef.current.focus();
      if (selectAllOnFocus) {
        inputRef.current.select();
      } else {
        // 键盘输入启动：光标置末尾，继续输入追加而非覆盖
        const len = inputRef.current.value.length;
        inputRef.current.setSelectionRange(len, len);
      }
    }
  }, [autoFocus, selectAllOnFocus]);

  const applyCandidate = (name: string) => {
    if (!token) return;
    onChange(value.slice(0, token.start) + name + '(');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (open) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActive((a) => (a + 1) % candidates.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActive((a) => (a - 1 + candidates.length) % candidates.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        applyCandidate(candidates[active]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setDismissed(true);
        return;
      }
    } else {
      if (e.key === 'Enter') {
        e.preventDefault();
        onCommit(true);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
        return;
      }
      if (e.key === 'Tab' && onTab) {
        e.preventDefault();
        onTab();
        return;
      }
    }
  };

  return (
    <div className="relative w-full">
      <input
        ref={inputRef}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => onCommit(false)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        className={className}
        spellCheck={false}
      />
      {open && (
        <div className="absolute left-0 top-full z-50 mt-0.5 w-64 max-h-56 overflow-auto rounded-md border border-border bg-popover shadow-lg py-1">
          {candidates.map((name, i) => {
            const q = token!.token.toLowerCase();
            const idx = name.toLowerCase().indexOf(q);
            const highlight =
              idx >= 0 ? (
                <>
                  {name.slice(0, idx)}
                  <span className="text-primary font-semibold">{name.slice(idx, idx + q.length)}</span>
                  {name.slice(idx + q.length)}
                </>
              ) : (
                name
              );
            return (
              <div
                key={name}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyCandidate(name)}
                onMouseEnter={() => setActive(i)}
                className={[
                  'flex items-center gap-1.5 px-2 py-1 text-xs cursor-pointer',
                  i === active ? 'bg-primary/15' : 'hover:bg-muted',
                ].join(' ')}
              >
                <span className="text-2xs text-muted-foreground border border-border rounded px-1">fx</span>
                <span className="font-mono">{highlight}</span>
              </div>
            );
          })}
          <div className="px-2 py-1 text-2xs text-muted-foreground border-t border-border">
            ↑↓ 选择 · Enter/Tab 补全 · Esc 关闭
          </div>
        </div>
      )}
    </div>
  );
}
