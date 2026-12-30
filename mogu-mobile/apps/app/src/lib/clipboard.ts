/**
 * 复制文本到剪贴板（2026-12-15 新增）
 * ------------------------------------------------------------------
 * - 手机网页端（HTTPS）优先走 navigator.clipboard.writeText；
 * - 不可用时降级为隐藏 textarea + document.execCommand('copy')（旧 WebView / 非安全上下文）；
 * - 原生端（无 document）返回 false，由调用方提示用户长按文字手动复制。
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 继续走降级方案 */
  }
  try {
    if (typeof document !== 'undefined' && document.body) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      ta.style.left = '-9999px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    }
  } catch {
    /* 忽略，返回 false */
  }
  return false;
}
