/**
 * AI 助手 · 学习与记忆（2026-12-20 新增）
 * ------------------------------------------------------------------
 * 规则：只记忆「程序逻辑与操作方法」，绝不记忆业务数据（人名、工资、考勤、产量等）。
 * 学习文件统一缓存在云服务器数据库，按用户补充 + 对话后自动提炼。
 * 提示文案：内核已启用AI助手进行学习，AI仅优化程序，不会改动和收集您的工作数据。
 */
import { getAuthBaseUrl, getSessionToken, refreshSessionUser } from './authService';
import { withAppKeyHeaders } from './appKey';
import { callAiOnce, type AiChatMessage, type AiModelConfig } from './aiAssistant';

export const AI_LEARNING_NOTICE = '内核已启用AI助手进行学习，AI仅优化程序，不会改动和收集您的工作数据。';

export interface AiLearningNote {
  id: number;
  category: string;
  title: string;
  content: string;
  source: string;
  createdByName: string;
  createdAt: string;
}

interface LearningListResponse {
  success?: boolean;
  notes?: Array<Record<string, unknown>>;
  message?: string;
  error?: string;
}

interface LearningMutationResponse {
  success?: boolean;
  note?: Record<string, unknown>;
  message?: string;
  error?: string;
}

function learningUrl(id?: number): string {
  const base = `${getAuthBaseUrl()}/api/ai/learning`;
  return id != null ? `${base}/${id}` : base;
}

function mapNote(raw: Record<string, unknown>): AiLearningNote {
  return {
    id: Number(raw.id ?? 0),
    category: String(raw.category ?? 'operation'),
    title: String(raw.title ?? ''),
    content: String(raw.content ?? ''),
    source: String(raw.source ?? 'manual'),
    createdByName: String(raw.created_by_name ?? raw.createdByName ?? ''),
    createdAt: String(raw.created_at ?? raw.createdAt ?? ''),
  };
}

async function authedFetch(url: string, init: RequestInit): Promise<Response> {
  const token = getSessionToken();
  if (!token) throw new Error('登录状态不完整，请重新登录后再试');
  const doFetch = (t: string) =>
    fetch(url, {
      ...init,
      headers: withAppKeyHeaders(url, {
        'Content-Type': 'application/json',
        ...(init.headers as Record<string, string> | undefined),
        'x-session-token': t,
      }),
    });
  let resp = await doFetch(token);
  if (resp.status === 401) {
    const user = await refreshSessionUser();
    const retryToken = getSessionToken();
    if (user && retryToken) resp = await doFetch(retryToken);
  }
  return resp;
}

/** 脱敏：去除/掩码手机号、身份证号、银行卡号等，且限制长度（只保留逻辑与操作） */
export function sanitizeLearningContent(input: string, maxLen = 2000): string {
  let text = String(input ?? '');
  text = text.replace(/\d{17}[\dXx]/g, '[已脱敏]');
  text = text.replace(/\b\d{16,19}\b/g, '[已脱敏]');
  text = text.replace(/\b1[3-9]\d{9}\b/g, '[已脱敏]');
  text = text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[已脱敏]');
  text = text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (text.length > maxLen) text = text.slice(0, maxLen);
  return text;
}

/** 获取云端学习文件（全部条目） */
export async function listAiLearningNotes(): Promise<AiLearningNote[]> {
  const resp = await authedFetch(learningUrl(), { method: 'GET' });
  const json = (await resp.json().catch(() => null)) as LearningListResponse | null;
  if (!resp.ok || !json?.success) {
    if (resp.status === 403) throw new Error('当前账号无查看学习文件的权限');
    throw new Error(json?.message || json?.error || `获取学习文件失败（HTTP ${resp.status}）`);
  }
  return (json.notes || [])
    .filter((n) => n && typeof n === 'object')
    .map(mapNote)
    .filter((n) => n.id > 0 && n.content);
}

/** 手动添加一条学习记忆（只记逻辑和操作） */
export async function addAiLearningNote(params: {
  content: string;
  title?: string;
  category?: string;
  source?: 'manual' | 'auto';
}): Promise<AiLearningNote> {
  const content = sanitizeLearningContent(params.content);
  if (!content) throw new Error('学习内容不能为空');
  const title = sanitizeLearningContent(params.title || '', 120);
  const resp = await authedFetch(learningUrl(), {
    method: 'POST',
    body: JSON.stringify({
      content,
      title,
      category: params.category || 'operation',
      source: params.source || 'manual',
    }),
  });
  const json = (await resp.json().catch(() => null)) as LearningMutationResponse | null;
  if (!resp.ok || !json?.success || !json.note) {
    throw new Error(json?.message || json?.error || `保存学习记忆失败（HTTP ${resp.status}）`);
  }
  return mapNote(json.note);
}

/** 删除一条学习记忆 */
export async function deleteAiLearningNote(id: number): Promise<void> {
  const resp = await authedFetch(learningUrl(id), { method: 'DELETE' });
  const json = (await resp.json().catch(() => null)) as LearningMutationResponse | null;
  if (!resp.ok || !json?.success) {
    throw new Error(json?.message || json?.error || `删除学习记忆失败（HTTP ${resp.status}）`);
  }
}

/* ---------------- 系统提示词注入（带短缓存） ---------------- */

let cachedNotes: AiLearningNote[] | null = null;
let cachedAt = 0;
const CACHE_TTL = 60_000;

export function invalidateAiLearningCache(): void {
  cachedNotes = null;
  cachedAt = 0;
}

/** 拉取学习文件并拼成系统提示补充段（失败时静默返回空串，不影响正常对话） */
export async function getAiLearningSystemExtra(force = false): Promise<string> {
  try {
    const now = Date.now();
    if (force || !cachedNotes || now - cachedAt > CACHE_TTL) {
      cachedNotes = await listAiLearningNotes();
      cachedAt = now;
    }
    if (!cachedNotes.length) return '';
    const lines = cachedNotes
      .slice(0, 60)
      .map((n) => `- ${n.title ? `${n.title}：` : ''}${n.content}`)
      .join('\n');
    return [
      '【已学习到的程序逻辑与操作（只含逻辑和操作，不含任何业务数据）】',
      lines,
      '回答时请遵循以上已学习的逻辑与操作习惯；不要询问或记录任何用户的具体业务数据。',
    ].join('\n');
  } catch {
    return '';
  }
}

/* ---------------- 对话后自动提炼学习 ---------------- */

const EXTRACT_PROMPT = [
  '你是「菇事通」办公系统的学习整理助手。',
  '请从下面这段对话里，只提炼「与程序逻辑、业务流程、操作步骤、口径规则、界面使用方式」有关的要点。',
  '严格禁止记录任何业务数据：人名、手机号、工资、考勤、产量、金额、客户、账号密码等一律不写。',
  '要求：',
  '1. 只输出 1-3 条要点，每条以 "- " 开头，单条不超过 120 字；',
  '2. 只写可复用的逻辑或操作结论，不写寒暄、不写一次性问答内容；',
  '3. 如果没有值得长期记住的逻辑或操作，只回复：NONE',
].join('\n');

/** 从一轮对话中自动提炼逻辑/操作要点并写入云端学习文件（失败静默） */
export async function extractLearningFromConversation(
  model: AiModelConfig,
  userText: string,
  assistantText: string,
): Promise<number> {
  const u = (userText || '').trim();
  const a = (assistantText || '').trim();
  if (!u || !a || a.length < 10) return 0;
  try {
    const raw = await callAiOnce(
      model,
      [
        {
          role: 'user',
          content: `用户说：${u.slice(0, 800)}\n\n助手回复：${a.slice(0, 1500)}`,
        },
      ],
      { systemExtra: EXTRACT_PROMPT, maxTokens: 400, timeoutMs: 45000 },
    );
    const reply = (raw || '').trim();
    if (!reply || /^NONE$/i.test(reply)) return 0;
    const lines = reply
      .split(/\r?\n/)
      .map((l) => l.replace(/^[-*•\d.、\s]+/, '').trim())
      .filter((l) => l.length >= 6 && !/^NONE$/i.test(l))
      .slice(0, 3);
    let saved = 0;
    for (const line of lines) {
      const content = sanitizeLearningContent(line, 300);
      if (!content) continue;
      try {
        await addAiLearningNote({
          content,
          title: '',
          category: 'auto',
          source: 'auto',
        });
        saved++;
      } catch {
        // 单条失败忽略
      }
    }
    if (saved > 0) invalidateAiLearningCache();
    return saved;
  } catch {
    return 0;
  }
}

export type { AiChatMessage };
