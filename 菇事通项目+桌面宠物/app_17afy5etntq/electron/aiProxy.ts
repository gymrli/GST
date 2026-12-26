/**
 * 内置 AI 助手：主进程流式对话代理（2026-12-20）
 *
 * 渲染进程直接把请求参数交给主进程，由 Node 的 http/https 发起请求：
 *  - 绕开浏览器跨域（CORS）限制，桌面端可直连任意兼容 OpenAI 接口的服务；
 *  - 解析 SSE 流，把增量文本通过 `ai-chat-event` 实时推回窗口；
 *  - 支持中止（`ai-chat-abort`）与 180 秒空闲超时；
 *  - 同样的发送者白名单校验，浮窗/回调页一律拒绝。
 */
import { ipcMain, type WebContents } from 'electron';
import http from 'http';
import https from 'https';

export interface AiChatStartOptions {
  id: string;
  url: string;
  headers?: Record<string, string>;
  body: string;
}

export interface AiChatEventPayload {
  id: string;
  type: 'delta' | 'reasoning' | 'done' | 'error';
  content?: string;
  error?: string;
  status?: number;
}

interface AiChatStartResult {
  success: boolean;
  content?: string;
  error?: string;
  status?: number;
  aborted?: boolean;
}

const activeRequests = new Map<string, { abort: () => void }>();

/** 从接口错误响应里提取一句人能看懂的话 */
export function extractAiErrorMessage(raw: string, status?: number): string {
  let message = '';
  const text = (raw || '').trim();
  if (text) {
    try {
      const parsed = JSON.parse(text);
      const err = parsed?.error;
      if (typeof err === 'string') message = err;
      else if (err && typeof err.message === 'string') message = err.message;
      else if (typeof parsed?.message === 'string') message = parsed.message;
      else if (typeof parsed?.msg === 'string') message = parsed.msg;
      else if (typeof parsed?.detail === 'string') message = parsed.detail;
    } catch {
      message = text;
    }
  }
  message = message.replace(/\s+/g, ' ').trim().slice(0, 300);
  if (status) {
    const prefix = `请求失败（HTTP ${status}）`;
    return message ? `${prefix}：${message}` : prefix;
  }
  return message || '请求失败，请检查接口地址和模型配置';
}

function sendEvent(sender: WebContents, payload: AiChatEventPayload): void {
  try {
    if (!sender.isDestroyed()) sender.send('ai-chat-event', payload);
  } catch {
    // 窗口已销毁时忽略
  }
}

export function setupAiIpc(guard: (sender: WebContents) => boolean): void {
  ipcMain.handle('ai-chat-start', (event, options: AiChatStartOptions): Promise<AiChatStartResult> => {
    if (!guard(event.sender)) return Promise.resolve({ success: false, error: 'forbidden' });

    const id = String(options?.id || '').trim();
    const rawUrl = String(options?.url || '').trim();
    const body = typeof options?.body === 'string' ? options.body : '';
    if (!id) return Promise.resolve({ success: false, error: '缺少请求标识' });

    let target: URL;
    try {
      target = new URL(rawUrl);
      if (target.protocol !== 'http:' && target.protocol !== 'https:') throw new Error('protocol');
    } catch {
      return Promise.resolve({ success: false, error: '请求地址无效，请填写以 http:// 或 https:// 开头的接口地址' });
    }

    const sender = event.sender;
    return new Promise<AiChatStartResult>((resolve) => {
      let settled = false;
      let aborted = false;

      const finish = (result: AiChatStartResult) => {
        if (settled) return;
        settled = true;
        activeRequests.delete(id);
        resolve(result);
      };

      const headers: Record<string, string> = { ...(options.headers || {}) };
      if (!Object.keys(headers).some((k) => k.toLowerCase() === 'accept')) {
        headers.Accept = 'text/event-stream';
      }
      const payload = Buffer.from(body, 'utf8');
      headers['Content-Length'] = String(payload.byteLength);

      const lib = target.protocol === 'https:' ? https : http;
      const req = lib.request(
        {
          protocol: target.protocol,
          hostname: target.hostname,
          port: target.port || undefined,
          path: `${target.pathname}${target.search}`,
          method: 'POST',
          headers,
        },
        (res) => {
          const status = res.statusCode || 0;

          if (status < 200 || status >= 300) {
            let raw = '';
            res.setEncoding('utf8');
            res.on('data', (chunk: string) => {
              if (raw.length < 20000) raw += chunk;
            });
            res.on('end', () => {
              const error = extractAiErrorMessage(raw, status);
              sendEvent(sender, { id, type: 'error', error, status });
              finish({ success: false, error, status });
            });
            res.on('error', (err) => finish({ success: false, error: err.message || '响应读取失败', status }));
            return;
          }

          res.setEncoding('utf8');
          const contentType = String(res.headers['content-type'] || '');

          // 个别服务忽略 stream 参数，直接返回完整 JSON，这里也兼容
          if (contentType.includes('application/json') && !contentType.includes('event-stream')) {
            let raw = '';
            res.on('data', (chunk: string) => {
              raw += chunk;
            });
            res.on('end', () => {
              if (settled) return;
              if (aborted) {
                finish({ success: false, aborted: true });
                return;
              }
              try {
                const json = JSON.parse(raw);
                if (json?.error) {
                  const error = extractAiErrorMessage(raw);
                  sendEvent(sender, { id, type: 'error', error });
                  finish({ success: false, error });
                  return;
                }
                const msg = json?.choices?.[0]?.message || {};
                const reasoning = typeof msg.reasoning_content === 'string' ? msg.reasoning_content : '';
                const text = typeof msg.content === 'string' ? msg.content : '';
                if (reasoning) sendEvent(sender, { id, type: 'reasoning', content: reasoning });
                if (text) sendEvent(sender, { id, type: 'delta', content: text });
                sendEvent(sender, { id, type: 'done' });
                finish({ success: true, content: text });
              } catch {
                finish({ success: false, error: '接口返回内容无法解析，请确认接口兼容 OpenAI Chat Completions 格式' });
              }
            });
            res.on('error', (err) => {
              if (settled) return;
              if (aborted) finish({ success: false, aborted: true });
              else finish({ success: false, error: err.message || '响应读取失败' });
            });
            return;
          }

          let buffer = '';
          let content = '';

          /** 返回 true 表示收到 [DONE]，可以收尾了 */
          const handleLine = (line: string): boolean => {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith(':')) return false;
            const dataText = trimmed.startsWith('data:')
              ? trimmed.slice(5).trim()
              : trimmed.startsWith('{')
                ? trimmed
                : '';
            if (!dataText) return false;
            if (dataText === '[DONE]') return true;
            try {
              const json = JSON.parse(dataText);
              if (json?.error) {
                const error = extractAiErrorMessage(dataText);
                sendEvent(sender, { id, type: 'error', error });
                finish({ success: false, error });
                return false;
              }
              const delta = json?.choices?.[0]?.delta || json?.choices?.[0]?.message || {};
              const reasoning = delta?.reasoning_content ?? delta?.reasoning;
              if (typeof reasoning === 'string' && reasoning) {
                sendEvent(sender, { id, type: 'reasoning', content: reasoning });
              }
              const text = typeof delta?.content === 'string' ? delta.content : '';
              if (text) {
                content += text;
                sendEvent(sender, { id, type: 'delta', content: text });
              }
            } catch {
              // 忽略无法解析的心跳/注释行
            }
            return false;
          };

          const handleDone = () => {
            if (settled) return;
            sendEvent(sender, { id, type: 'done' });
            finish({ success: true, content });
            try {
              res.destroy();
            } catch {
              // ignore
            }
          };

          res.on('data', (chunk: string) => {
            if (settled) return;
            buffer += chunk;
            let newlineIndex = buffer.indexOf('\n');
            while (newlineIndex !== -1) {
              const line = buffer.slice(0, newlineIndex);
              buffer = buffer.slice(newlineIndex + 1);
              if (handleLine(line)) {
                handleDone();
                return;
              }
              if (settled) return;
              newlineIndex = buffer.indexOf('\n');
            }
          });

          res.on('end', () => {
            if (settled) return;
            if (buffer.trim()) handleLine(buffer);
            if (settled) return;
            if (aborted) {
              finish({ success: false, aborted: true });
              return;
            }
            sendEvent(sender, { id, type: 'done' });
            finish({ success: true, content });
          });

          res.on('close', () => {
            if (settled) return;
            if (aborted) {
              finish({ success: false, aborted: true });
              return;
            }
            if (!res.complete) {
              finish({ success: false, error: '连接被中断，请检查网络后重试' });
            }
          });

          res.on('error', (err) => {
            if (settled) return;
            if (aborted) finish({ success: false, aborted: true });
            else finish({ success: false, error: err.message || '响应读取失败' });
          });
        }
      );

      activeRequests.set(id, {
        abort: () => {
          aborted = true;
          try {
            req.destroy();
          } catch {
            // ignore
          }
        },
      });

      req.setTimeout(180000, () => {
        req.destroy(new Error('请求超时（180 秒无响应），请检查网络或接口地址'));
      });

      req.on('error', (err) => {
        if (settled) return;
        if (aborted) finish({ success: false, aborted: true });
        else finish({ success: false, error: err.message || '网络请求失败，请检查接口地址和网络连接' });
      });

      req.end(payload);
    });
  });

  ipcMain.handle('ai-chat-abort', (event, id: string) => {
    if (!guard(event.sender)) return { success: false };
    const entry = activeRequests.get(String(id || ''));
    if (!entry) return { success: false };
    entry.abort();
    return { success: true };
  });
}
