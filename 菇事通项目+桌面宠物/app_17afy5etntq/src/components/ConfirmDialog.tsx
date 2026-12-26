/**
 * 统一确认层（2026-12-18 UI 收口 · 交互一致）
 *
 * 背景：全项目存在 3 套确认方式（Radix AlertDialog、业务预览弹窗、原生
 * confirm/prompt 共 15 处）。原生弹窗在 Electron 里样式不可控、
 * 长文案会被截断、无法说明「影响范围」。
 *
 * 本组件提供两种命令式调用，**只负责确认/取输入，不承担任何业务逻辑**：
 *   const ok = await confirmAction({ title: '确定删除？', impact: '删除后不可恢复', danger: true });
 *   const name = await promptAction({ title: '重命名实验区', defaultValue: wb.name });
 *
 * 用法约束：
 *   - `<ConfirmDialogHost />` 只挂一次（Layout 根节点）；
 *   - 调用处需要 `await`，因此所在 handler 必须是 async（仅改声明，不改流程）；
 *   - 同一时刻只展示一个确认框，后来的请求排队。
 */
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, HelpCircle } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

export interface ConfirmOptions {
  title: string;
  /** 说明正文 */
  description?: string;
  /** 影响提示（红色小字，用于不可恢复操作） */
  impact?: string;
  confirmText?: string;
  cancelText?: string;
  /** 危险操作：确认按钮用 destructive 样式 */
  danger?: boolean;
}

export interface PromptOptions {
  title: string;
  description?: string;
  defaultValue?: string;
  placeholder?: string;
  confirmText?: string;
  cancelText?: string;
  /** 为空时是否禁止提交 */
  required?: boolean;
}

type Request =
  | { kind: 'confirm'; options: ConfirmOptions; resolve: (ok: boolean) => void }
  | { kind: 'prompt'; options: PromptOptions; resolve: (value: string | null) => void };

let queue: Request[] = [];
let notify: (() => void) | null = null;

function enqueue(req: Request) {
  queue = [...queue, req];
  notify?.();
}

/** 确认：返回 true = 用户确认，false = 取消 */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    enqueue({ kind: 'confirm', options, resolve });
  });
}

/** 文本输入：返回输入值（已 trim），取消返回 null */
export function promptAction(options: PromptOptions): Promise<string | null> {
  return new Promise<string | null>((resolve) => {
    enqueue({ kind: 'prompt', options, resolve });
  });
}

/** 宿主：全局挂载一次 */
export function ConfirmDialogHost() {
  const [current, setCurrent] = useState<Request | null>(null);
  const [value, setValue] = useState('');
  const valueRef = useRef('');

  useEffect(() => {
    notify = () => setCurrent(queue[0] ?? null);
    notify();
    return () => {
      notify = null;
    };
  }, []);

  useEffect(() => {
    if (current?.kind === 'prompt') {
      const initial = current.options.defaultValue ?? '';
      setValue(initial);
      valueRef.current = initial;
    }
  }, [current]);

  const settle = (result: boolean | string | null) => {
    if (!current) return;
    if (current.kind === 'confirm') current.resolve(result === true);
    else current.resolve(typeof result === 'string' ? result : null);
    queue = queue.slice(1);
    setCurrent(queue[0] ?? null);
  };

  if (!current) return null;

  const isPrompt = current.kind === 'prompt';
  const o = current.options;
  const title = o.title;
  const description = 'description' in o ? o.description : undefined;

  return (
    <AlertDialog open onOpenChange={(open) => { if (!open) settle(false); }}>
      <AlertDialogContent className="max-w-[460px]">
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-start gap-2 text-base">
            {('danger' in o && o.danger) ? (
              <AlertTriangle className="size-5 text-destructive shrink-0 mt-0.5" />
            ) : (
              <HelpCircle className="size-5 text-info shrink-0 mt-0.5" />
            )}
            <span className="leading-snug">{title}</span>
          </AlertDialogTitle>
          {description && (
            <AlertDialogDescription className="text-xs leading-relaxed whitespace-pre-line pl-7">
              {description}
            </AlertDialogDescription>
          )}
          {('impact' in o && o.impact) && (
            <p className="pl-7 text-2xs text-destructive leading-relaxed">{o.impact}</p>
          )}
        </AlertDialogHeader>

        {isPrompt && (
          <div className="pl-7 space-y-1.5">
            <Label className="text-xs">内容</Label>
            <Input
              autoFocus
              value={value}
              placeholder={current.options.placeholder}
              onChange={(e) => {
                setValue(e.target.value);
                valueRef.current = e.target.value;
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  const v = valueRef.current.trim();
                  if (!v && current.options.required !== false) return;
                  settle(v);
                }
              }}
            />
          </div>
        )}

        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => settle(false)}>
            {o.cancelText ?? '取消'}
          </AlertDialogCancel>
          <AlertDialogAction
            className={cn(
              ('danger' in o && o.danger) && 'bg-destructive text-destructive-foreground hover:bg-destructive/90',
            )}
            onClick={(e) => {
              if (!isPrompt) {
                settle(true);
                return;
              }
              const v = valueRef.current.trim();
              if (!v && current.options.required !== false) {
                e.preventDefault();
                return;
              }
              settle(v);
            }}
          >
            {o.confirmText ?? '确定'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export default ConfirmDialogHost;
