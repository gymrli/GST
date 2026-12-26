/**
 * 内置 AI 助手：模型配置、会话存储与对话请求（2026-12-20）
 *
 * 说明：
 *  - 模型配置与会话记录只存本机、按当前登录用户隔离；
 *  - **API 密钥不明文落地**：用「账号信息派生」的密钥做 AES-GCM 加密后再写入
 *    localStorage（换设备登录同一账号可解密，不依赖设备本地密钥）；
 *  - 加密后的模型配置登记在 userDataBackup 的备份键名表里，随现有备份包一起上传/还原；
 *  - 对话记录只存本机，不参与云端备份，可在页面上清空；
 *  - 桌面端走主进程转发（window.electronAPI.aiChat，绕开跨域限制、支持流式与中止）；
 *  - 网页端用 fetch 直连，接口未放开跨域时给出明确提示。
 */
import { getUserScopedKey, readSessionUserId } from '@/services/userScopedStorage';
import { SESSION_STORAGE_KEY } from '@/services/sessionKey';
import { isElectron } from '@/lib/platform';

const MODELS_KEY = 'ai_assistant_models_v1';
const CONVERSATIONS_KEY = 'ai_assistant_conversations_v1';
const ACTIVE_MODEL_KEY = 'ai_assistant_active_model_v1';

export type AiApiFormat = 'openai-chat';

export interface AiModelConfig {
  id: string;
  apiFormat: AiApiFormat;
  /** 自定义请求地址（未开启「完整 URL」时，末尾会自动补 /chat/completions） */
  baseUrl: string;
  /** 完整 URL：开启后直接把 baseUrl 当作完整请求地址 */
  fullUrl: boolean;
  apiKey: string;
  modelId: string;
  displayName: string;
  /** 高级配置：温度（留空用模型默认值） */
  temperature?: number | null;
  /** 高级配置：最大回复 Token 数（留空用模型默认值） */
  maxTokens?: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  /** 用户粘贴的图片（data URL，随消息一起发送给支持视觉的模型） */
  images?: string[];
  /** 部分推理模型会返回思考过程 */
  reasoning?: string;
  createdAt: number;
  /** 出错时的提示文字 */
  error?: string;
  /** 生成该条回复的模型展示名 */
  modelLabel?: string;
  /** 工具调用过程（展示用，不参与后续对话上下文） */
  toolLog?: string[];
}

export interface AiConversation {
  id: string;
  title: string;
  messages: AiChatMessage[];
  createdAt: number;
  updatedAt: number;
}

export const AI_SYSTEM_PROMPT =
  '你是「菇事通」办公系统内置的 AI 助手。请默认使用简体中文，回答简洁、准确、友好；涉及操作步骤时尽量条理清晰。你还能解答本系统各功能的使用方法、模块之间的关联和计算逻辑。\n\n'
  + '【程序功能知识】\n'
  + '本系统是食用菌（鹿茸菇/双孢菇）生产办公系统，主要模块及关联：\n'
  + '- 人员档案：维护员工部门、岗位、车间/阶段归属、在职状态；是考勤、计件、工资、满勤评优的人员来源。\n'
  + '- 智能考勤：记录出勤、请假、调休、旷工、加班等；考勤用于满勤评优（请假/调休按次统计，有旷工则满勤为 0）及工资核算。\n'
  + '- 阶段计件：按生产阶段（装袋、接种、搔菌、采收等）维护小组与计件单价/产量；小组默认 3 人/组但不限制人数；配置纳入备份包上传/导入；数据汇入总工资。\n'
  + '- 鲜菇采收：按人员/小组录入采收数量与计件；数量默认 0 虚化显示为空，输入过程中保留原文；数据汇入总工资。\n'
  + '- 烘干包装计件：按烘干、包装工序录入计件数量/金额，交互逻辑与鲜菇采收一致；数据汇入总工资。\n'
  + '- 总工资核算：汇总阶段计件、鲜菇采收、烘干包装、计时/月薪、满勤等生成工资表，支持绩效考核扣除（品质处罚/现场处罚/异常报备）和任务备忘录。\n'
  + '- 满勤评优：含「满勤绩效」「优秀员工评选」「绩效考核」「规则与人员归类」四个页签；绩效考核可录入品质/现场处罚与异常报备，明细按金额从大到小排序并可按月份筛选，历史记录可点击修改；各页签内有独立月份选择。\n'
  + '- 其他模块：生产监测看板、采购、意见箱、公司公告、项目实验室/Excel 函数、设置、数据备份/上传（客户端业务数据按 data_type 全量快照上传服务端）。\n'
  + '回答功能使用方法、关联性、逻辑性时，优先依据以上规则，必要时结合当前页面数据或工具查询结果；不确定的细节说明以页面实际口径为准，不要编造。';

/** 已停止生成时抛出的错误（界面上不当作故障提示） */
export class AiAbortError extends Error {
  constructor() {
    super('已停止生成');
    this.name = 'AiAbortError';
  }
}

export function isAiAbortError(err: unknown): boolean {
  return err instanceof AiAbortError || (err instanceof Error && err.name === 'AiAbortError');
}

function readJson<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(getUserScopedKey(key));
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(getUserScopedKey(key), JSON.stringify(value));
  } catch {
    // 存储已满或被禁用时忽略，不影响当前会话
  }
}

/* ============================================================
 * API 密钥加密（2026-12-20）
 *
 * 目标：密钥不以明文出现在 localStorage / 上传的备份包里，
 * 且换设备登录同一账号后能直接解密继续用，所以：
 *   - 派生密钥只用「登录账号信息」（用户 id + 用户名），不含任何设备特征；
 *   - 优先 Web Crypto 的 AES-GCM（PBKDF2 派生）；
 *   - 运行环境没有 SubtleCrypto 时降级为同款账号密钥的流式异或，
 *     保证任何情况下都不明文落地。
 * ============================================================ */

/** 落盘的密钥密文结构 */
interface EncryptedSecret {
  v: number;
  alg: 'AES-GCM' | 'XOR-V1';
  /** AES-GCM 的随机盐向量（base64） */
  iv?: string;
  /** 密文（base64） */
  data: string;
}

/** 从会话里读取用户名（不 import authService，避免循环依赖） */
function readSessionUsername(): string {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return '';
    const session = JSON.parse(raw) as { user?: { username?: string } };
    return typeof session.user?.username === 'string' ? session.user.username : '';
  } catch {
    return '';
  }
}

/** 账号指纹：仅由登录账号信息派生（用户 id + 用户名），换设备不变 */
function accountSecret(): string {
  const userId = readSessionUserId();
  const username = readSessionUsername();
  return `mogu-ai-key-v1|${userId ?? 'anonymous'}|${username || 'anonymous'}`;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function hasWebCrypto(): boolean {
  return typeof crypto !== 'undefined' && !!crypto.subtle && typeof crypto.getRandomValues === 'function';
}

let aesKeyCache: { secret: string; promise: Promise<CryptoKey> } | null = null;

async function getAesKey(secret: string): Promise<CryptoKey> {
  if (aesKeyCache && aesKeyCache.secret === secret) return aesKeyCache.promise;
  const promise = (async () => {
    const enc = new TextEncoder();
    const base = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: enc.encode('mogu-ai-key-salt-v1'), iterations: 60000, hash: 'SHA-256' },
      base,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    );
  })();
  aesKeyCache = { secret, promise };
  return promise;
}

/** 密钥流异或（无 SubtleCrypto 时的兜底，加密解密同一函数） */
function xorBytes(input: Uint8Array, secret: string): Uint8Array {
  let state = 2166136261;
  for (let i = 0; i < secret.length; i += 1) {
    state ^= secret.charCodeAt(i);
    state = Math.imul(state, 16777619) >>> 0;
  }
  const out = new Uint8Array(input.length);
  let block = state || 1;
  for (let i = 0; i < input.length; i += 1) {
    if (i % 4 === 0) {
      block ^= block << 13;
      block ^= block >>> 17;
      block ^= block << 5;
      block >>>= 0;
    }
    out[i] = input[i] ^ ((block >>> ((i % 4) * 8)) & 0xff);
  }
  return out;
}

async function encryptSecret(plain: string): Promise<EncryptedSecret> {
  const secret = accountSecret();
  if (hasWebCrypto()) {
    try {
      const key = await getAesKey(secret);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain));
      return { v: 1, alg: 'AES-GCM', iv: bytesToBase64(iv), data: bytesToBase64(new Uint8Array(cipher)) };
    } catch {
      // 降级到异或实现，绝不把明文写盘
    }
  }
  return { v: 1, alg: 'XOR-V1', data: bytesToBase64(xorBytes(new TextEncoder().encode(plain), secret)) };
}

/** 解密失败（换了账号 / 数据损坏）返回 null，由界面提示重新填写密钥 */
async function decryptSecret(record: EncryptedSecret): Promise<string | null> {
  try {
    const secret = accountSecret();
    if (record.alg === 'AES-GCM') {
      if (!hasWebCrypto() || !record.iv) return null;
      const key = await getAesKey(secret);
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: base64ToBytes(record.iv) },
        key,
        base64ToBytes(record.data),
      );
      return new TextDecoder().decode(plain);
    }
    return new TextDecoder().decode(xorBytes(base64ToBytes(record.data), secret));
  } catch {
    return null;
  }
}

function parseEncryptedSecret(raw: unknown): EncryptedSecret | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const alg = obj.alg === 'AES-GCM' || obj.alg === 'XOR-V1' ? obj.alg : null;
  const data = typeof obj.data === 'string' ? obj.data : '';
  if (!alg || !data) return null;
  return {
    v: typeof obj.v === 'number' ? obj.v : 1,
    alg,
    iv: typeof obj.iv === 'string' ? obj.iv : undefined,
    data,
  };
}

export function genAiId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function aiModelLabel(model: AiModelConfig): string {
  return (model.displayName || '').trim() || model.modelId;
}

/**
 * 读取模型配置（异步：密钥需要解密）
 *
 * 兼容旧版明文数据：读到 apiKey 明文字段时保留本次可用，并立即回写为密文。
 * 解密失败（例如换了账号）时该模型 apiKey 为空，界面会提示重新填写。
 */
export async function loadAiModels(): Promise<AiModelConfig[]> {
  const raw = readJson<unknown>(MODELS_KEY, []);
  if (!Array.isArray(raw)) return [];
  const now = Date.now();
  const list: AiModelConfig[] = [];
  let needMigrate = false;
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id : '';
    const baseUrl = typeof obj.baseUrl === 'string' ? obj.baseUrl : '';
    const modelId = typeof obj.modelId === 'string' ? obj.modelId : '';
    if (!id || !modelId) continue;
    const temperature =
      typeof obj.temperature === 'number' && Number.isFinite(obj.temperature) ? obj.temperature : null;
    const maxTokens =
      typeof obj.maxTokens === 'number' && Number.isFinite(obj.maxTokens) && obj.maxTokens > 0
        ? Math.floor(obj.maxTokens)
        : null;
    // 密钥：优先解密 keyEnc；旧版明文 apiKey 直接可用并标记回写
    let apiKey = '';
    const keyEnc = parseEncryptedSecret(obj.keyEnc);
    if (keyEnc) {
      apiKey = (await decryptSecret(keyEnc)) || '';
    } else if (typeof obj.apiKey === 'string' && obj.apiKey) {
      apiKey = obj.apiKey;
      needMigrate = true;
    }
    list.push({
      id,
      apiFormat: 'openai-chat',
      baseUrl,
      fullUrl: Boolean(obj.fullUrl),
      apiKey,
      modelId,
      displayName: typeof obj.displayName === 'string' ? obj.displayName : '',
      temperature,
      maxTokens,
      createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : now,
      updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : now,
    });
  }
  if (needMigrate) void saveAiModels(list);
  return list;
}

/** 保存模型配置（异步：密钥加密后再落盘，明文不写 localStorage） */
export async function saveAiModels(models: AiModelConfig[]): Promise<void> {
  const records: Array<Record<string, unknown>> = [];
  for (const model of models) {
    const { apiKey, ...rest } = model;
    let keyEnc: EncryptedSecret | null = null;
    if ((apiKey || '').trim()) {
      keyEnc = await encryptSecret(apiKey);
    }
    records.push({ ...rest, keyEnc });
  }
  writeJson(MODELS_KEY, records);
}

export function loadAiConversations(): AiConversation[] {
  const raw = readJson<unknown>(CONVERSATIONS_KEY, []);
  if (!Array.isArray(raw)) return [];
  const list: AiConversation[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id : '';
    if (!id) continue;
    const messagesRaw = Array.isArray(obj.messages) ? obj.messages : [];
    const messages: AiChatMessage[] = [];
    for (const m of messagesRaw) {
      if (!m || typeof m !== 'object') continue;
      const mo = m as Record<string, unknown>;
      const role = mo.role === 'user' ? 'user' : mo.role === 'assistant' ? 'assistant' : null;
      if (!role) continue;
      messages.push({
        id: typeof mo.id === 'string' && mo.id ? mo.id : genAiId('msg'),
        role,
        content: typeof mo.content === 'string' ? mo.content : '',
        images: Array.isArray(mo.images)
          ? mo.images.filter((img): img is string => typeof img === 'string' && img.startsWith('data:image/'))
          : undefined,
        reasoning: typeof mo.reasoning === 'string' && mo.reasoning ? mo.reasoning : undefined,
        error: typeof mo.error === 'string' && mo.error ? mo.error : undefined,
        modelLabel: typeof mo.modelLabel === 'string' && mo.modelLabel ? mo.modelLabel : undefined,
        toolLog: Array.isArray(mo.toolLog)
          ? mo.toolLog.filter((line): line is string => typeof line === 'string' && line.trim().length > 0)
          : undefined,
        createdAt: typeof mo.createdAt === 'number' ? mo.createdAt : Date.now(),
      });
    }
    list.push({
      id,
      title: typeof obj.title === 'string' && obj.title.trim() ? obj.title : '新对话',
      messages,
      createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : Date.now(),
      updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : Date.now(),
    });
  }
  return list.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function saveAiConversations(list: AiConversation[]): void {
  // 最多保留最近 100 个对话，避免本地存储无限膨胀
  writeJson(CONVERSATIONS_KEY, list.slice(0, 100));
}

export function loadAiActiveModelId(): string {
  const raw = readJson<unknown>(ACTIVE_MODEL_KEY, '');
  return typeof raw === 'string' ? raw : '';
}

export function saveAiActiveModelId(id: string): void {
  writeJson(ACTIVE_MODEL_KEY, id);
}

export function makeConversationTitle(text: string): string {
  const oneLine = (text || '').replace(/\s+/g, ' ').trim();
  if (!oneLine) return '新对话';
  return oneLine.length > 22 ? `${oneLine.slice(0, 22)}…` : oneLine;
}

export function formatAiListTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  if (d.toDateString() === now.toDateString()) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return '昨天';
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}/${d.getDate()}`;
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

/** 拼出真正的请求地址：未开「完整 URL」时去掉末尾斜杠再补 /chat/completions */
export function resolveAiChatUrl(model: Pick<AiModelConfig, 'baseUrl' | 'fullUrl'>): string {
  const raw = (model.baseUrl || '').trim();
  if (!raw) throw new Error('请先填写自定义请求地址');
  if (!/^https?:\/\//i.test(raw)) throw new Error('请求地址需要以 http:// 或 https:// 开头');
  if (model.fullUrl) return raw;
  return `${raw.replace(/\/+$/, '')}/chat/completions`;
}

export function validateAiModelDraft(draft: {
  baseUrl: string;
  apiKey: string;
  modelId: string;
}): { baseUrl: string; apiKey: string; modelId: string } {
  const errors = { baseUrl: '', apiKey: '', modelId: '' };
  const url = (draft.baseUrl || '').trim();
  if (!url) errors.baseUrl = '请填写自定义请求地址';
  else if (!/^https?:\/\/\S+/i.test(url)) errors.baseUrl = '地址需要以 http:// 或 https:// 开头';
  if (!(draft.apiKey || '').trim()) errors.apiKey = '请填写 API 密钥';
  if (!(draft.modelId || '').trim()) errors.modelId = '请填写模型 ID';
  return errors;
}

function buildHeaders(model: Pick<AiModelConfig, 'apiKey'>): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${(model.apiKey || '').trim()}`,
  };
}

/** 把带图片的消息转成 OpenAI 兼容的多模态 content（纯文字仍保持字符串，兼容性最好） */
function toApiMessageContent(m: Pick<AiChatMessage, 'content' | 'images'>): string | Array<Record<string, unknown>> {
  const imgs = m.images || [];
  if (imgs.length === 0) return m.content;
  const parts: Array<Record<string, unknown>> = [
    { type: 'text', text: m.content.trim() ? m.content : '请查看图片并回答。' },
  ];
  for (const url of imgs) {
    parts.push({ type: 'image_url', image_url: { url } });
  }
  return parts;
}

function buildPayload(
  model: Pick<AiModelConfig, 'modelId' | 'temperature' | 'maxTokens'>,
  messages: Array<Pick<AiChatMessage, 'role' | 'content' | 'images'>>,
  stream: boolean,
  systemExtra?: string
): string {
  const systemContent = systemExtra && systemExtra.trim()
    ? `${AI_SYSTEM_PROMPT}\n\n${systemExtra.trim()}`
    : AI_SYSTEM_PROMPT;
  const payload: Record<string, unknown> = {
    model: model.modelId.trim(),
    messages: [
      { role: 'system', content: systemContent },
      ...messages.map((m) => ({ role: m.role, content: toApiMessageContent(m) })),
    ],
    stream,
  };
  if (typeof model.temperature === 'number' && Number.isFinite(model.temperature)) {
    payload.temperature = model.temperature;
  }
  if (typeof model.maxTokens === 'number' && Number.isFinite(model.maxTokens) && model.maxTokens > 0) {
    payload.max_tokens = Math.floor(model.maxTokens);
  }
  return JSON.stringify(payload);
}

export function extractAiApiError(raw: string, status?: number): string {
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

/**
 * 把错误翻译成「人话 + 下一步怎么做」（对话界面直接展示）
 *
 * 只做提示文案整理，不改变任何请求行为；原始报错细节仍保留在括号里，方便排查。
 */
export function humanizeAiError(err: unknown): string {
  const text = (err instanceof Error ? err.message : String(err ?? '')).trim();
  if (!text) return '请求没能完成，请稍后重试；若一直失败，请打开「模型设置」检查地址、密钥和模型 ID。';
  const lower = text.toLowerCase();
  const statusMatch = text.match(/HTTP\s*(\d{3})/i);
  const status = statusMatch ? Number(statusMatch[1]) : undefined;
  const detail = text.replace(/^请求失败（HTTP\s*\d{3}）：?/i, '').trim();
  const tail = detail && detail !== text ? `（${detail}）` : '';

  if (/跨域/.test(text)) {
    return `${text}。下一步：优先使用桌面客户端；若必须用网页端，请让接口服务方放开跨域访问。`;
  }
  if (status === 401 || status === 403 || /unauthori[sz]ed|invalid api key|incorrect api key|api[-_ ]?key|鉴权|密钥/.test(lower)) {
    return `密钥没通过校验${tail}。下一步：点右上角「模型设置」→ 编辑当前模型，重新粘贴密钥（注意别多带空格）；如果密钥已被停用，请到模型服务商后台重新生成。`;
  }
  if (status === 404 || /model[^,]{0,20}(not found|not exist|不存在)|no such model/.test(lower)) {
    return `接口地址或模型 ID 对不上${tail}。下一步：在「模型设置」里确认地址（多数服务要填到 /v1）、模型 ID 与服务商文档一致，再点「测试连接」。`;
  }
  if (status === 429 || /rate limit|too many requests|quota|insufficient|余额|额度|欠费/.test(lower)) {
    return `请求太频繁或额度已用完${tail}。下一步：等一会儿再试；长期这样请检查账号余额/额度，或换一个可用的密钥。`;
  }
  if (status && status >= 500) {
    return `AI 服务端出错了（HTTP ${status}）${tail}。下一步：稍后重试；持续失败请换一个接口地址或联系服务商。`;
  }
  if (status === 400 || status === 422 || /bad request|invalid request|参数/.test(lower)) {
    return `请求参数被接口拒绝了${tail}。下一步：在「模型设置」里清空温度、最大 Token 后重试，并确认模型 ID 支持对话接口。`;
  }
  if (/timeout|timed out|超时/.test(lower)) {
    return `连接超时了${tail}。下一步：检查本机网络是否正常，然后点右上角「模型设置 → 测试连接」确认接口能通，再重新发送。`;
  }
  if (/failed to fetch|networkerror|network request failed|econnrefused|enotfound|dns|网络/.test(lower)) {
    return `网络连不上接口${tail}。下一步：确认接口地址可访问、公司网络没拦外网；仍不行请点「模型设置 → 测试连接」看具体报错。`;
  }
  return `请求没能完成${tail || `（${text}）`}。下一步：先点右上角「模型设置 → 测试连接」确认地址与密钥可用，再重新发送。`;
}

/** 清空本机保存的全部对话记录（不影响模型配置） */
export function clearAiConversations(): void {
  writeJson(CONVERSATIONS_KEY, []);
}

export interface AiStreamOptions {
  model: AiModelConfig;
  messages: Array<Pick<AiChatMessage, 'role' | 'content' | 'images'>>;
  /** 追加到系统提示词后面的补充规则（如 AI 学习记忆条目） */
  systemExtra?: string;
  onDelta?: (chunk: string) => void;
  onReasoning?: (chunk: string) => void;
  signal?: AbortSignal;
}

interface ElectronAiChatBridge {
  start: (options: {
    id: string;
    url: string;
    headers?: Record<string, string>;
    body: string;
  }) => Promise<{ success: boolean; content?: string; error?: string; status?: number; aborted?: boolean }>;
  abort: (id: string) => Promise<{ success: boolean }>;
  onEvent: (
    callback: (payload: {
      id: string;
      type: 'delta' | 'reasoning' | 'done' | 'error';
      content?: string;
      error?: string;
      status?: number;
    }) => void
  ) => () => void;
}

function getElectronAiChat(): ElectronAiChatBridge | null {
  if (!isElectron()) return null;
  const bridge = (window as unknown as { electronAPI?: { aiChat?: ElectronAiChatBridge } }).electronAPI?.aiChat;
  return bridge && typeof bridge.start === 'function' ? bridge : null;
}

async function streamViaElectron(bridge: ElectronAiChatBridge, opts: AiStreamOptions): Promise<string> {
  const id = genAiId('req');
  const url = resolveAiChatUrl(opts.model);
  const headers = buildHeaders(opts.model);
  const body = buildPayload(opts.model, opts.messages, true, opts.systemExtra);

  let content = '';
  let aborted = false;
  const off = bridge.onEvent((evt) => {
    if (!evt || evt.id !== id) return;
    if (evt.type === 'delta' && evt.content) {
      content += evt.content;
      opts.onDelta?.(evt.content);
    } else if (evt.type === 'reasoning' && evt.content) {
      opts.onReasoning?.(evt.content);
    }
  });
  const onAbort = () => {
    aborted = true;
    bridge.abort(id).catch(() => {});
  };
  if (opts.signal) {
    if (opts.signal.aborted) onAbort();
    else opts.signal.addEventListener('abort', onAbort);
  }

  try {
    const res = await bridge.start({ id, url, headers, body });
    if (aborted || res?.aborted) throw new AiAbortError();
    if (!res?.success) throw new Error(res?.error || '请求失败，请检查接口地址和模型配置');
    return content;
  } finally {
    off?.();
    opts.signal?.removeEventListener('abort', onAbort);
  }
}

async function streamViaFetch(opts: AiStreamOptions): Promise<string> {
  const url = resolveAiChatUrl(opts.model);
  const headers = buildHeaders(opts.model);
  const body = buildPayload(opts.model, opts.messages, true, opts.systemExtra);

  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', headers, body, signal: opts.signal });
  } catch (err) {
    if (opts.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw new AiAbortError();
    }
    throw new Error('网络请求失败：请检查接口地址和网络连接；如遇到浏览器跨域限制，请在桌面客户端中使用 AI 助手');
  }

  if (!res.ok) {
    const raw = await res.text().catch(() => '');
    throw new Error(extractAiApiError(raw, res.status));
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json') && !contentType.includes('event-stream')) {
    const raw = await res.text();
    let json: any;
    try {
      json = JSON.parse(raw);
    } catch {
      throw new Error('接口返回内容无法解析，请确认接口兼容 OpenAI Chat Completions 格式');
    }
    if (json?.error) throw new Error(extractAiApiError(raw));
    const msg = json?.choices?.[0]?.message || {};
    const reasoning = typeof msg.reasoning_content === 'string' ? msg.reasoning_content : '';
    const text = typeof msg.content === 'string' ? msg.content : '';
    if (reasoning) opts.onReasoning?.(reasoning);
    if (text) opts.onDelta?.(text);
    return text;
  }

  if (!res.body) {
    const raw = await res.text();
    const json = JSON.parse(raw);
    const text = json?.choices?.[0]?.message?.content || '';
    if (text) opts.onDelta?.(String(text));
    return String(text || '');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let content = '';
  let finished = false;

  const handleLine = (line: string): void => {
    if (finished) return;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(':')) return;
    const dataText = trimmed.startsWith('data:')
      ? trimmed.slice(5).trim()
      : trimmed.startsWith('{')
        ? trimmed
        : '';
    if (!dataText) return;
    if (dataText === '[DONE]') {
      finished = true;
      return;
    }
    let json: any;
    try {
      json = JSON.parse(dataText);
    } catch {
      return;
    }
    if (json?.error) {
      throw new Error(extractAiApiError(dataText));
    }
    const delta = json?.choices?.[0]?.delta || json?.choices?.[0]?.message || {};
    const reasoning = delta?.reasoning_content ?? delta?.reasoning;
    if (typeof reasoning === 'string' && reasoning) opts.onReasoning?.(reasoning);
    const text = typeof delta?.content === 'string' ? delta.content : '';
    if (text) {
      content += text;
      opts.onDelta?.(text);
    }
  };

  try {
    while (!finished) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newlineIndex = buffer.indexOf('\n');
      while (newlineIndex !== -1) {
        const line = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + 1);
        handleLine(line);
        if (finished) break;
        newlineIndex = buffer.indexOf('\n');
      }
    }
    if (!finished && buffer.trim()) handleLine(buffer);
  } catch (err) {
    if (opts.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw new AiAbortError();
    }
    throw err;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
  return content;
}

/**
 * 发起一次流式对话，增量通过 onDelta 回调返回，最终返回完整文本。
 * 出错抛出中文错误信息；用户手动停止抛出 AiAbortError。
 */
export async function streamAiChat(opts: AiStreamOptions): Promise<string> {
  const bridge = getElectronAiChat();
  if (bridge) return streamViaElectron(bridge, opts);
  return streamViaFetch(opts);
}

/**
 * 单次非流式调用（供「AI 学习提炼」等后台任务复用）
 * 返回模型回复正文；失败抛中文错误。
 */
export async function callAiOnce(
  model: AiModelConfig,
  messages: Array<Pick<AiChatMessage, 'role' | 'content'>>,
  options?: { systemExtra?: string; maxTokens?: number; timeoutMs?: number }
): Promise<string> {
  const url = resolveAiChatUrl(model);
  const headers = buildHeaders(model);
  const payload: Record<string, unknown> = {
    model: model.modelId.trim(),
    messages: [
      {
        role: 'system',
        content: options?.systemExtra?.trim()
          ? `${AI_SYSTEM_PROMPT}\n\n${options.systemExtra.trim()}`
          : AI_SYSTEM_PROMPT,
      },
      ...messages.map((m) => ({ role: m.role, content: toApiMessageContent(m) })),
    ],
    stream: false,
  };
  if (typeof model.temperature === 'number' && Number.isFinite(model.temperature)) {
    payload.temperature = model.temperature;
  }
  if (typeof options?.maxTokens === 'number' && Number.isFinite(options.maxTokens) && options.maxTokens > 0) {
    payload.max_tokens = Math.floor(options.maxTokens);
  } else if (typeof model.maxTokens === 'number' && Number.isFinite(model.maxTokens) && model.maxTokens > 0) {
    payload.max_tokens = Math.floor(model.maxTokens);
  }
  const body = JSON.stringify(payload);
  const timeoutMs = options?.timeoutMs ?? 60000;

  const parseContent = (raw: string): string => {
    let json: any;
    try {
      json = JSON.parse(raw || '{}');
    } catch {
      throw new Error('接口返回内容无法解析');
    }
    if (json?.error) throw new Error(extractAiApiError(raw));
    const content = json?.choices?.[0]?.message?.content;
    return typeof content === 'string' ? content : '';
  };

  const bridge = getElectronAiChat();
  if (bridge) {
    const httpProxy = (
      window as unknown as {
        electronAPI?: {
          httpProxy?: (options: { url: string; method: string; headers?: Record<string, string>; body?: string }) => Promise<{
            success: boolean;
            status?: number;
            data?: string;
            error?: string;
          }>;
        };
      }
    ).electronAPI?.httpProxy;
    if (!httpProxy) throw new Error('当前客户端不支持后台调用，请升级到新版客户端');
    const res = await withTimeout(httpProxy({ url, method: 'POST', headers, body }), timeoutMs, '请求超时');
    if (!res?.success) throw new Error(res?.error || extractAiApiError(res?.data || '', res?.status));
    return parseContent(res.data || '');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: 'POST', headers, body, signal: controller.signal });
    const raw = await res.text().catch(() => '');
    if (!res.ok) throw new Error(extractAiApiError(raw, res.status));
    return parseContent(raw);
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw new Error('请求超时');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/* ==================== AI 工具调用（2026-12-20 新增） ==================== */

export interface AiToolSpec {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface AiToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface AiToolResult {
  ok: boolean;
  /** 回传给模型的文本内容（建议 JSON 或纯文本） */
  content: string;
  /** 给界面展示的一行摘要 */
  summary: string;
}

export type AiToolExecutor = (name: string, args: Record<string, unknown>) => Promise<AiToolResult>;

export interface AiChatWithToolsOptions {
  model: AiModelConfig;
  messages: Array<Pick<AiChatMessage, 'role' | 'content' | 'images'>>;
  /** 追加到系统提示词后面的补充规则（如 AI 学习记忆 + 工具使用说明） */
  systemExtra?: string;
  tools: AiToolSpec[];
  executeTool: AiToolExecutor;
  onDelta?: (chunk: string) => void;
  onReasoning?: (chunk: string) => void;
  signal?: AbortSignal;
}

interface AiRawChatResult {
  content: string;
  reasoning: string;
  toolCalls: AiToolCall[];
}

/** 工具调用轮次使用非流式请求，一次性拿回完整 message（含 tool_calls） */
async function postAiChatJson(
  model: AiModelConfig,
  apiMessages: Array<Record<string, unknown>>,
  tools: AiToolSpec[] | undefined,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<AiRawChatResult> {
  const url = resolveAiChatUrl(model);
  const headers = buildHeaders(model);
  const payload: Record<string, unknown> = {
    model: model.modelId.trim(),
    messages: apiMessages,
    stream: false,
  };
  if (typeof model.temperature === 'number' && Number.isFinite(model.temperature)) {
    payload.temperature = model.temperature;
  }
  if (typeof model.maxTokens === 'number' && Number.isFinite(model.maxTokens) && model.maxTokens > 0) {
    payload.max_tokens = Math.floor(model.maxTokens);
  }
  if (tools && tools.length > 0) {
    payload.tools = tools;
    payload.tool_choice = 'auto';
  }
  const body = JSON.stringify(payload);
  if (signal?.aborted) throw new AiAbortError();

  const parse = (raw: string, status?: number): AiRawChatResult => {
    let json: any;
    try {
      json = JSON.parse(raw || '{}');
    } catch {
      throw new Error('接口返回内容无法解析');
    }
    if (json?.error) throw new Error(extractAiApiError(raw, status));
    const msg = json?.choices?.[0]?.message || {};
    const content = typeof msg.content === 'string' ? msg.content : '';
    const reasoning =
      typeof msg.reasoning_content === 'string'
        ? msg.reasoning_content
        : typeof msg.reasoning === 'string'
          ? msg.reasoning
          : '';
    let toolCalls: AiToolCall[] = [];
    if (Array.isArray(msg.tool_calls)) {
      toolCalls = msg.tool_calls
        .map((tc: any): AiToolCall | null => {
          const fn = tc?.function || {};
          const name = typeof fn.name === 'string' ? fn.name : '';
          if (!name) return null;
          const args = typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments ?? {});
          return {
            id: typeof tc.id === 'string' && tc.id ? tc.id : genAiId('call'),
            name,
            arguments: args,
          };
        })
        .filter((x: AiToolCall | null): x is AiToolCall => !!x);
    } else if (msg.function_call && typeof msg.function_call.name === 'string') {
      const fn = msg.function_call;
      toolCalls = [
        {
          id: genAiId('call'),
          name: fn.name,
          arguments: typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments ?? {}),
        },
      ];
    }
    return { content, reasoning, toolCalls };
  };

  const bridge = getElectronAiChat();
  if (bridge) {
    const httpProxy = (
      window as unknown as {
        electronAPI?: {
          httpProxy?: (options: { url: string; method: string; headers?: Record<string, string>; body?: string }) => Promise<{
            success: boolean;
            status?: number;
            data?: string;
            error?: string;
          }>;
        };
      }
    ).electronAPI?.httpProxy;
    if (!httpProxy) throw new Error('当前客户端不支持后台调用，请升级到新版客户端');
    const proxyPromise = httpProxy({ url, method: 'POST', headers, body });
    const abortPromise = new Promise<never>((_, reject) => {
      if (!signal) return;
      if (signal.aborted) reject(new AiAbortError());
      else signal.addEventListener('abort', () => reject(new AiAbortError()), { once: true });
    });
    const res = await Promise.race([withTimeout(proxyPromise, timeoutMs, '请求超时'), abortPromise]);
    if (signal?.aborted) throw new AiAbortError();
    if (!res?.success) {
      if (res?.status) throw new Error(extractAiApiError(res.data || '', res.status));
      throw new Error(res?.error || extractAiApiError(res?.data || '', res?.status));
    }
    return parse(res.data || '');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const res = await fetch(url, { method: 'POST', headers, body, signal: controller.signal });
    const raw = await res.text().catch(() => '');
    if (signal?.aborted) throw new AiAbortError();
    if (!res.ok) throw new Error(extractAiApiError(raw, res.status));
    return parse(raw, res.status);
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw new AiAbortError();
    throw err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * 带工具调用能力的对话（最多 6 轮工具调用）。
 *
 * 每轮先用非流式请求让模型决定是否调用工具；工具结果回传后继续下一轮，
 * 直到模型给出最终回答。最终回答通过 onDelta 一次性返回（不逐字流式）。
 */
export async function runAiChatWithTools(opts: AiChatWithToolsOptions): Promise<string> {
  const systemContent = opts.systemExtra && opts.systemExtra.trim()
    ? `${AI_SYSTEM_PROMPT}\n\n${opts.systemExtra.trim()}`
    : AI_SYSTEM_PROMPT;
  const apiMessages: Array<Record<string, unknown>> = [
    { role: 'system', content: systemContent },
    ...opts.messages.slice(-20).map((m) => ({ role: m.role, content: toApiMessageContent(m) })),
  ];
  const maxRounds = 6;
  for (let round = 0; round < maxRounds; round += 1) {
    if (opts.signal?.aborted) throw new AiAbortError();
    const res = await postAiChatJson(opts.model, apiMessages, opts.tools, 90000, opts.signal);
    if (opts.signal?.aborted) throw new AiAbortError();
    if (res.reasoning) opts.onReasoning?.(res.reasoning);
    if (res.toolCalls.length === 0) {
      const finalText = res.content || '';
      if (finalText) opts.onDelta?.(finalText);
      return finalText;
    }
    apiMessages.push({
      role: 'assistant',
      content: res.content || null,
      tool_calls: res.toolCalls.map((tc) => ({
        id: tc.id,
        type: 'function',
        function: { name: tc.name, arguments: tc.arguments },
      })),
    });
    for (const tc of res.toolCalls) {
      if (opts.signal?.aborted) throw new AiAbortError();
      let args: Record<string, unknown> = {};
      if (tc.arguments && tc.arguments.trim()) {
        try {
          const parsed = JSON.parse(tc.arguments);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            args = parsed as Record<string, unknown>;
          }
        } catch {
          args = {};
        }
      }
      let result: AiToolResult;
      try {
        result = await opts.executeTool(tc.name, args);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        result = {
          ok: false,
          content: JSON.stringify({ ok: false, error: message }),
          summary: `工具执行出错：${message}`,
        };
      }
      apiMessages.push({ role: 'tool', tool_call_id: tc.id, content: result.content });
    }
  }
  throw new Error('AI 连续调用工具次数过多，已停止；请把问题拆简单一点再试');
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export interface AiTestResult {
  ok: boolean;
  message: string;
  latencyMs: number;
}

/** 连通性测试：发一次非流式的最小请求，会消耗少量 Token */
export async function testAiModel(model: AiModelConfig): Promise<AiTestResult> {
  const started = Date.now();
  const draftErrors = validateAiModelDraft(model);
  const firstError = draftErrors.baseUrl || draftErrors.apiKey || draftErrors.modelId;
  if (firstError) return { ok: false, message: firstError, latencyMs: 0 };

  let url: string;
  try {
    url = resolveAiChatUrl(model);
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : '请求地址无效', latencyMs: 0 };
  }
  const headers = buildHeaders(model);
  const body = JSON.stringify({
    model: model.modelId.trim(),
    messages: [{ role: 'user', content: '你好，请只回复“OK”' }],
    stream: false,
  });

  const bridge = getElectronAiChat();
  try {
    if (bridge) {
      const httpProxy = (
        window as unknown as {
          electronAPI?: {
            httpProxy?: (options: { url: string; method: string; headers?: Record<string, string>; body?: string }) => Promise<{
              success: boolean;
              status?: number;
              data?: string;
              error?: string;
            }>;
          };
        }
      ).electronAPI?.httpProxy;
      if (!httpProxy) return { ok: false, message: '当前客户端不支持连通性测试，请升级到新版客户端', latencyMs: Date.now() - started };
      const res = await withTimeout(
        httpProxy({ url, method: 'POST', headers, body }),
        30000,
        '连接超时（30 秒无响应）'
      );
      const latencyMs = Date.now() - started;
      if (!res?.success) {
        return { ok: false, message: res?.error || extractAiApiError(res?.data || '', res?.status), latencyMs };
      }
      try {
        const json = JSON.parse(res.data || '{}');
        if (json?.error) return { ok: false, message: extractAiApiError(res.data || '', res.status), latencyMs };
      } catch {
        // 非 JSON 响应但请求成功时也视为连通
      }
      return { ok: true, message: `连接成功（用时 ${latencyMs} 毫秒）`, latencyMs };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const res = await fetch(url, { method: 'POST', headers, body, signal: controller.signal });
      const raw = await res.text().catch(() => '');
      const latencyMs = Date.now() - started;
      if (!res.ok) return { ok: false, message: extractAiApiError(raw, res.status), latencyMs };
      try {
        const json = JSON.parse(raw);
        if (json?.error) return { ok: false, message: extractAiApiError(raw), latencyMs };
      } catch {
        // 忽略非 JSON 响应
      }
      return { ok: true, message: `连接成功（用时 ${latencyMs} 毫秒）`, latencyMs };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    const latencyMs = Date.now() - started;
    if (err instanceof Error && (err.name === 'AbortError' || err.message.includes('超时'))) {
      return { ok: false, message: '连接超时（30 秒无响应）', latencyMs };
    }
    const msg = err instanceof Error ? err.message : '连接失败';
    return {
      ok: false,
      message: /fetch|network/i.test(msg)
        ? '网络请求失败：请检查接口地址和网络连接；如遇到浏览器跨域限制，请在桌面客户端中使用'
        : msg,
      latencyMs,
    };
  }
}
