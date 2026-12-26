/**
 * AI 助手可调用的本机工具 + 加班文本 AI 纠错
 *
 * 安全边界：
 * - 读取微信群消息是只读的（不发消息、不自动回复、不改微信文件）。
 * - 填入加班识别输入框只填文本，不触发识别、不写库；写库仍由人工点「识别加班」→ 确认。
 * - AI 纠错只返回建议，必须经人工在弹窗里核对确认后才替换输入框内容。
 */
import {
  aiModelLabel,
  callAiOnce,
  type AiModelConfig,
  type AiToolResult,
  type AiToolSpec,
} from '@/services/aiAssistant';
import { getUserScopedKey } from '@/services/userScopedStorage';

export const WECHAT_OVERTIME_GROUP = '黔江菌厂早会群(生产招聘)';
/** AI 助手把加班文本填入输入框时广播的事件名（考勤页监听） */
export const OVERTIME_FILL_EVENT = 'mogu:fill-overtime-text';
/** 考勤页未挂载时的暂存键（考勤页挂载后读取并清除） */
export const OVERTIME_FILL_STORAGE_KEY = 'overtime_ai_fill_text_v1';

export const AI_TOOL_LABELS: Record<string, string> = {
  fetch_wechat_group_messages: '从微信群读取加班消息',
  fill_overtime_input: '填入加班批量识别输入框',
};

export const AI_TOOL_SPECS: AiToolSpec[] = [
  {
    type: 'function',
    function: {
      name: 'fetch_wechat_group_messages',
      description:
        '只读读取本机微信「黔江菌厂早会群(生产招聘)」当天（或最近）的群消息，返回每条消息的时间、发送人、正文。不会发送消息、不会修改微信数据。仅在桌面客户端、微信已登录且窗口未最小化时可用。',
      parameters: {
        type: 'object',
        properties: {
          group: { type: 'string', description: '群名，默认「黔江菌厂早会群(生产招聘)」' },
          count: { type: 'number', description: '读取最近多少条消息，默认 10，范围 1~30' },
          todayOnly: { type: 'boolean', description: '是否只取当天消息，默认 true' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fill_overtime_input',
      description:
        '把整理好的加班文本填入「智能考勤 → 智能识别 → 加班批量识别」的共用输入框并打开该分区。只填入，不识别、不写库，仍需用户人工核对后点「识别加班」预览并确认才会写入。',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: '要填入的加班文本，保留原文里的日期、部门/阶段、姓名、小时数' },
        },
        required: ['text'],
      },
    },
  },
];

const AI_TOOL_SYSTEM_PROMPT = `你可以调用本机工具帮用户完成工作：
- fetch_wechat_group_messages：只读读取本机微信群里当天的消息（不会发消息、不改微信数据）。
- fill_overtime_input：把整理好的加班文本填入「智能考勤 → 智能识别 → 加班批量识别」输入框，只填入不写库。

处理加班消息时请遵守：
1. 用户要求读取群消息时，先调用 fetch_wechat_group_messages，不要编造消息内容；
2. 整理文本时忠实保留原文里的日期、部门/阶段、姓名、小时数；遇到可能识别不准的字标注「待核对」，不要擅自增删人员或修改小时数；
3. 需要填入加班识别输入框时，把整理好的文本通过 fill_overtime_input 填入，并提醒用户到「智能考勤 → 智能识别 → 加班批量识别」人工核对后再点「识别加班」；
4. 你没有任何写入考勤数据的工具，绝不能声称已经写库成功。`;

/** 生成带当天日期的工具使用规则（追加到系统提示词） */
export function buildAiToolSystemPrompt(): string {
  const now = new Date();
  const ymd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const week = '日一二三四五六'[now.getDay()];
  return `${AI_TOOL_SYSTEM_PROMPT}\n当前日期：${ymd}（星期${week}）`;
}

const WECHAT_ERROR_HINTS: Record<string, string> = {
  group_mismatch: '微信当前打开的不是「黔江菌厂早会群(生产招聘)」，请先在微信里点开该群再试',
  no_wechat_window: '没有找到微信窗口，请先登录并打开微信',
  ocr_unavailable: '本机文字识别服务没有启动，请先启动后再试',
  missing_dependency: '本机取数脚本缺少依赖（需要 Python 的 pillow），请联系管理员',
  python_unavailable: '本机没有找到可用的 Python 环境，请联系管理员',
  script_missing: '客户端缺少取数脚本，请升级或重新安装客户端',
};

function formatWechatError(error?: string, detail?: string): string {
  const key = (error || '').trim();
  const hint = WECHAT_ERROR_HINTS[key];
  if (hint) return detail ? `${hint}（${detail}）` : hint;
  return detail ? `读取微信群消息失败：${detail}` : `读取微信群消息失败${key ? `（${key}）` : ''}`;
}

/** 执行 AI 助手发起的工具调用（全部为本机只读/仅填输入框操作） */
export async function executeAiTool(name: string, rawArgs: Record<string, unknown>): Promise<AiToolResult> {
  if (name === 'fetch_wechat_group_messages') {
    const api = (
      window as unknown as {
        electronAPI?: {
          wechat?: {
            fetchGroupMessages?: (options?: { group?: string; count?: number; todayOnly?: boolean }) => Promise<any>;
          };
        };
      }
    ).electronAPI?.wechat?.fetchGroupMessages;
    if (typeof api !== 'function') {
      return {
        ok: false,
        content: JSON.stringify({ ok: false, error: '该功能仅在桌面客户端可用' }),
        summary: '仅桌面客户端可用',
      };
    }
    const group = typeof rawArgs.group === 'string' && rawArgs.group.trim() ? rawArgs.group.trim() : WECHAT_OVERTIME_GROUP;
    const rawCount = Number(rawArgs.count);
    const count = Math.min(30, Math.max(1, Number.isFinite(rawCount) ? Math.floor(rawCount) : 10));
    const todayOnly = rawArgs.todayOnly === undefined ? true : Boolean(rawArgs.todayOnly);
    try {
      const res = await api({ group, count, todayOnly });
      if (!res?.success) {
        const msg = formatWechatError(res?.error, res?.detail);
        return {
          ok: false,
          content: JSON.stringify({ ok: false, error: res?.error || 'failed', hint: msg }),
          summary: msg,
        };
      }
      const messages: any[] = Array.isArray(res.messages) ? res.messages : [];
      const lines = messages.map((m, i) => {
        const time = typeof m?.time === 'string' ? m.time : '';
        const sender = typeof m?.sender === 'string' ? m.sender : '';
        const text = typeof m?.text === 'string' ? m.text : '';
        return `【第${i + 1}条】时间：${time || '未知'}｜发送人：${sender || '未知'}｜正文：\n${text}`;
      });
      const formatted = messages.length
        ? `已读取群「${res.group || group}」${todayOnly ? '当天' : '最近'} ${messages.length} 条消息（按时间从新到旧，原文如下）：\n\n${lines.join('\n\n')}`
        : `群「${res.group || group}」暂时没有读到消息。`;
      return { ok: true, content: formatted, summary: `读取到 ${messages.length} 条群消息` };
    } catch (err) {
      const msg = formatWechatError('unexpected', err instanceof Error ? err.message : String(err));
      return {
        ok: false,
        content: JSON.stringify({ ok: false, error: 'unexpected', hint: msg }),
        summary: msg,
      };
    }
  }

  if (name === 'fill_overtime_input') {
    const text = typeof rawArgs.text === 'string' ? rawArgs.text.trim() : '';
    if (!text) {
      return {
        ok: false,
        content: JSON.stringify({ ok: false, error: 'text 不能为空' }),
        summary: '没有可填入的文本',
      };
    }
    if (text.length > 20000) {
      return {
        ok: false,
        content: JSON.stringify({ ok: false, error: '文本过长（超过 20000 字），未填入' }),
        summary: '文本过长，未填入',
      };
    }
    try {
      localStorage.setItem(getUserScopedKey(OVERTIME_FILL_STORAGE_KEY), text);
    } catch {
      // ignore
    }
    window.dispatchEvent(new CustomEvent(OVERTIME_FILL_EVENT, { detail: { text } }));
    return {
      ok: true,
      content: JSON.stringify({
        ok: true,
        message: '已填入输入框并打开加班批量识别分区；还需要用户人工核对后点「识别加班」预览并确认才会写入。',
      }),
      summary: `已填入输入框（${text.length} 字），等待人工核对`,
    };
  }

  return {
    ok: false,
    content: JSON.stringify({ ok: false, error: `未知工具：${name}` }),
    summary: `未知工具：${name}`,
  };
}

/* ==================== 加班文本 AI 纠错 ==================== */

export interface AiOvertimeChange {
  from: string;
  to: string;
  reason: string;
}

export interface AiOvertimeCorrection {
  correctedText: string;
  changes: AiOvertimeChange[];
  uncertain: string[];
  modelLabel: string;
}

const OVERTIME_CORRECT_SYSTEM_PROMPT = `你是「壹朵蘑菇 办公系统」的加班文本校对助手。用户会给你一段从微信群复制/识别来的加班文本，以及一份人员姓名表。

你的任务只是纠错（OCR 错字、断行、标点、明显的同音姓名错字），必须遵守：
1. 不增删任何人员，不改变任何人的加班小时数、日期、部门/阶段；拿不准的不要改。
2. 只修正明显错误的字词和因换行被拆开的姓名/词语；括号备注、部门分段保留。
3. 姓名优先对照「人员姓名表」；表里没有的名字保持原文，不要硬套相近姓名。
4. 严格只输出一个 JSON 对象，不要输出 Markdown 代码块或额外解释，格式：
{"correctedText":"纠错后的完整文本","changes":[{"from":"原词","to":"改后词","reason":"原因"}],"uncertain":["拿不准的原文片段或姓名"]}
5. 如果没有需要修改的地方，correctedText 就原样返回原文，changes 为空数组。`;

function parseAiJsonObject(reply: string): { correctedText: string; changes: AiOvertimeChange[]; uncertain: string[] } | null {
  let text = (reply || '').trim();
  if (!text) return null;
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  const tryParse = (s: string): any => {
    try {
      return JSON.parse(s);
    } catch {
      return null;
    }
  };
  let obj = tryParse(text);
  if (!obj) {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) obj = tryParse(text.slice(start, end + 1));
  }
  if (!obj || typeof obj !== 'object') return null;
  const correctedText = typeof obj.correctedText === 'string' ? obj.correctedText : '';
  if (!correctedText.trim()) return null;
  const changes: AiOvertimeChange[] = Array.isArray(obj.changes)
    ? obj.changes
        .map((c: any) => ({
          from: typeof c?.from === 'string' ? c.from : '',
          to: typeof c?.to === 'string' ? c.to : '',
          reason: typeof c?.reason === 'string' ? c.reason : '',
        }))
        .filter((c: AiOvertimeChange) => c.from || c.to)
    : [];
  const uncertain: string[] = Array.isArray(obj.uncertain)
    ? obj.uncertain.filter((u: any): u is string => typeof u === 'string' && u.trim().length > 0)
    : [];
  return { correctedText, changes, uncertain };
}

/**
 * 调用当前 AI 模型对加班文本给出纠错建议。
 * 只返回建议结果，不直接改输入框、不写库；由考勤页弹窗交给人工核对确认。
 */
export async function correctOvertimeTextWithAi(
  model: AiModelConfig,
  text: string,
  options?: { employeeNames?: string[] },
): Promise<AiOvertimeCorrection> {
  const names = Array.from(new Set((options?.employeeNames || []).map((n) => n.trim()).filter(Boolean))).slice(0, 800);
  const roster = names.length ? names.join('、') : '（未提供姓名表）';
  const userPrompt = `请校对下面这段加班文本。\n\n【人员姓名表・供对照纠错】\n${roster}\n\n【待校对原文】\n${text}`;
  const reply = await callAiOnce(model, [{ role: 'user', content: userPrompt }], {
    systemExtra: OVERTIME_CORRECT_SYSTEM_PROMPT,
    maxTokens: 3000,
    timeoutMs: 90000,
  });
  const parsed = parseAiJsonObject(reply);
  if (parsed) {
    return { ...parsed, modelLabel: aiModelLabel(model) };
  }
  // 模型没按 JSON 返回时，把整段回复当作建议文本，仍需人工逐字对照确认
  const fallback = reply.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim() || text;
  return {
    correctedText: fallback,
    changes: [],
    uncertain: ['AI 没有按标准格式返回修改清单，请直接对照原文逐字核对'],
    modelLabel: aiModelLabel(model),
  };
}
