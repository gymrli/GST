/**
 * AI 助手对话面板（2026-12-20）
 *
 * 原为弹窗形态，现作为「AI 助手」功能页的主体（页面外壳由 AiAssistantPage 提供）：
 *  - 左侧：本机对话记录（可单条删除 / 一键清空）
 *  - 右侧：聊天区 + 模型选择 + 模型设置入口
 *
 * 数据只存本机、按当前登录用户隔离；API 密钥由 services/aiAssistant 按账号加密后落盘。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ClipboardEvent as ReactClipboardEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
} from 'react';
import { toast } from 'sonner';
import {
  AlertCircle,
  Bot,
  Brain,
  Check,
  Copy,
  KeyRound,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  Settings2,
  Sparkles,
  Square,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { confirmAction } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import AiMarkdown from '@/components/ai/AiMarkdown';
import AiModelDialog from '@/components/ai/AiModelDialog';
import AiLearningDialog from '@/components/ai/AiLearningDialog';
import {
  AI_LEARNING_NOTICE,
  extractLearningFromConversation,
  getAiLearningSystemExtra,
} from '@/services/aiLearning';
import { isOpsViewActive } from '@/services/opsView';
import {
  aiModelLabel,
  clearAiConversations,
  formatAiListTime,
  genAiId,
  humanizeAiError,
  isAiAbortError,
  loadAiActiveModelId,
  loadAiConversations,
  loadAiModels,
  makeConversationTitle,
  saveAiActiveModelId,
  saveAiConversations,
  saveAiModels,
  runAiChatWithTools,
  streamAiChat,
  validateAiModelDraft,
  type AiChatMessage,
  type AiConversation,
  type AiModelConfig,
} from '@/services/aiAssistant';
import {
  AI_TOOL_LABELS,
  AI_TOOL_SPECS,
  buildAiToolSystemPrompt,
  executeAiTool,
} from '@/services/aiTools';

/** 「点击获取 API Key」跳转地址（默认用电脑默认浏览器打开） */
const AI_KEY_APPLY_URL = 'https://maas.antdigital.com/invite/ZVB4CMX8';

const AI_SUGGESTIONS = [
  '读取今天微信群的加班消息，整理成加班文本并填入加班批量识别输入框',
  '满勤评优各页签分别怎么用？数据从哪里来？',
  '阶段计件、鲜菇采收和总工资核算之间是怎么关联的？',
  '帮我写一份简洁的放假通知',
  '把下面这段话润色得更正式一些',
  '用表格对比几种方案的优缺点',
  '帮我列一份本周工作计划',
];

/** 单条消息最多携带的粘贴图片数（避免请求体积过大） */
const MAX_PASTE_IMAGES = 4;
/** 粘贴图片压缩后的最长边（像素），兼顾截图文字清晰度与请求速度 */
const MAX_IMAGE_SIDE = 1600;

/** 把剪贴板图片压成 JPEG data URL，降低发给视觉模型的请求体积 */
function compressImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('图片格式无法识别'));
      img.onload = () => {
        try {
          const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('无法处理图片'));
            return;
          }
          // 白底填充，避免透明 PNG 转 JPEG 后变黑
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/jpeg', 0.86));
        } catch (err) {
          reject(err instanceof Error ? err : new Error('图片处理失败'));
        }
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

interface AiChatPanelProps {
  className?: string;
  /** 2026-12-24：悬浮窗紧凑模式（隐藏左侧对话记录栏与部分辅助入口，把空间留给聊天） */
  compact?: boolean;
}

export default function AiChatPanel({ className, compact = false }: AiChatPanelProps) {
  const [models, setModels] = useState<AiModelConfig[]>([]);
  const [activeModelId, setActiveModelId] = useState('');
  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState('');
  const [input, setInput] = useState('');
  /** 待发送的粘贴图片（data URL），发送成功后清空 */
  const [pendingImages, setPendingImages] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsStartCreate, setSettingsStartCreate] = useState(false);
  const [learningOpen, setLearningOpen] = useState(false);
  const [copiedId, setCopiedId] = useState('');
  const [isComposing, setIsComposing] = useState(false);
  const [toolsEnabled, setToolsEnabled] = useState(true);

  const abortRef = useRef<AbortController | null>(null);
  const conversationsRef = useRef<AiConversation[]>([]);
  const saveTimerRef = useRef<number | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  const activeModel = useMemo(
    () => models.find((m) => m.id === activeModelId) || null,
    [models, activeModelId]
  );

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === activeConvId) || null,
    [conversations, activeConvId]
  );

  const schedulePersist = useCallback(() => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveAiConversations(conversationsRef.current);
      saveTimerRef.current = null;
    }, 500);
  }, []);

  const flushPersist = useCallback(() => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    saveAiConversations(conversationsRef.current);
  }, []);

  // 进入页面时加载模型（密钥需要解密，异步）与本地对话记录；
  // 首次使用还没有模型时直接弹出「自定义模型」表单
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const loadedModels = await loadAiModels();
      if (cancelled) return;
      setModels(loadedModels);
      const savedActiveId = loadAiActiveModelId();
      const validActiveId = loadedModels.some((m) => m.id === savedActiveId)
        ? savedActiveId
        : loadedModels[0]?.id || '';
      setActiveModelId(validActiveId);
      const loadedConvs = loadAiConversations();
      setConversations(loadedConvs);
      conversationsRef.current = loadedConvs;
      setActiveConvId((prev) => (prev && loadedConvs.some((c) => c.id === prev) ? prev : loadedConvs[0]?.id || ''));
      if (loadedModels.length === 0) {
        setSettingsStartCreate(true);
        setSettingsOpen(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // 卸载时：保存对话、停止未完成的生成
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      saveAiConversations(conversationsRef.current);
      abortRef.current?.abort();
    };
  }, []);

  // 2026-12-24：多窗口（主界面 + 独立悬浮窗）同步对话记录：
  // 其它窗口写入对话记录后，本窗口重新读取，避免两边看到不同内容或互相覆盖。
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (!e.key || !e.key.includes('ai_assistant_conversations_v1')) return;
      if (sending) return; // 本窗口正在生成回复时不打断
      const loaded = loadAiConversations();
      conversationsRef.current = loaded;
      setConversations(loaded);
      setActiveConvId((prev) => (prev && loaded.some((c) => c.id === prev) ? prev : loaded[0]?.id || ''));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [sending]);

  // 新消息 / 流式输出时自动滚到底部
  const lastMessage = activeConv?.messages[activeConv.messages.length - 1];
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [activeConvId, activeConv?.messages.length, lastMessage?.content, lastMessage?.reasoning, lastMessage?.toolLog?.length, sending]);

  const handleModelsChange = useCallback((next: AiModelConfig[]) => {
    setModels(next);
    void saveAiModels(next);
    setActiveModelId((prev) => {
      const nextActive = next.some((m) => m.id === prev) ? prev : next[0]?.id || '';
      saveAiActiveModelId(nextActive);
      return nextActive;
    });
  }, []);

  const handleSelectModel = (id: string) => {
    setActiveModelId(id);
    saveAiActiveModelId(id);
  };

  const openModelSettings = (createForm: boolean) => {
    setSettingsStartCreate(createForm);
    setSettingsOpen(true);
  };

  /** 用电脑默认浏览器打开「获取 API Key」页面 */
  const openApiKeyPage = () => {
    const api = (window as unknown as { electronAPI?: { openExternal?: (url: string) => Promise<unknown> } }).electronAPI;
    if (api?.openExternal) {
      void api.openExternal(AI_KEY_APPLY_URL).catch(() => {
        window.open(AI_KEY_APPLY_URL, '_blank', 'noopener,noreferrer');
      });
      return;
    }
    window.open(AI_KEY_APPLY_URL, '_blank', 'noopener,noreferrer');
  };

  /** 关闭模型设置后重新读取（首次添加 / 密钥变更后立即生效） */
  const handleSettingsOpenChange = (next: boolean) => {
    setSettingsOpen(next);
    if (next) return;
    setSettingsStartCreate(false);
    void (async () => {
      const loadedModels = await loadAiModels();
      setModels(loadedModels);
      setActiveModelId((prev) => {
        const savedActiveId = loadAiActiveModelId();
        const nextActive =
          prev && loadedModels.some((m) => m.id === prev)
            ? prev
            : loadedModels.some((m) => m.id === savedActiveId)
              ? savedActiveId
              : loadedModels[0]?.id || '';
        if (nextActive !== prev) saveAiActiveModelId(nextActive);
        return nextActive;
      });
    })();
  };

  /** 更新某条助手消息（流式增量时高频调用，先更新界面，落盘做节流） */
  const updateAssistantMessage = useCallback(
    (convId: string, msgId: string, patch: Partial<AiChatMessage>, flush: boolean) => {
      setConversations((prev) => {
        const next = prev.map((c) =>
          c.id === convId
            ? {
                ...c,
                messages: c.messages.map((m) => (m.id === msgId ? { ...m, ...patch } : m)),
                updatedAt: Date.now(),
              }
            : c
        );
        conversationsRef.current = next;
        return next;
      });
      if (flush) {
        window.setTimeout(() => saveAiConversations(conversationsRef.current), 0);
      } else {
        schedulePersist();
      }
    },
    [schedulePersist]
  );

  /** 真正发起一次流式请求并回填到指定助手消息上 */
  const streamReply = useCallback(
    async (
      convId: string,
      assistantMsgId: string,
      model: AiModelConfig,
      history: Array<Pick<AiChatMessage, 'role' | 'content' | 'images'>>
    ) => {
      setSending(true);
      const controller = new AbortController();
      abortRef.current = controller;

      let acc = '';
      let accReasoning = '';
      const toolLog: string[] = [];
      const pushToolLog = (line: string) => {
        toolLog.push(line);
        updateAssistantMessage(convId, assistantMsgId, { toolLog: [...toolLog] }, false);
      };
      try {
        // 读取云端学习文件，把已学习的逻辑/操作注入系统提示（失败不影响对话）
        const learningExtra = await getAiLearningSystemExtra();
        const runPlain = async (extra?: string) => {
          return streamAiChat({
            model,
            messages: history.slice(-20),
            systemExtra: extra,
            signal: controller.signal,
            onDelta: (chunk) => {
              acc += chunk;
              updateAssistantMessage(convId, assistantMsgId, { content: acc }, false);
            },
            onReasoning: (chunk) => {
              accReasoning += chunk;
              updateAssistantMessage(convId, assistantMsgId, { reasoning: accReasoning }, false);
            },
          });
        };

        let full = '';
        if (toolsEnabled) {
          try {
            const toolExtra = [learningExtra, buildAiToolSystemPrompt()].filter(Boolean).join('\n\n') || undefined;
            full = await runAiChatWithTools({
              model,
              messages: history.slice(-20),
              systemExtra: toolExtra,
              tools: AI_TOOL_SPECS,
              signal: controller.signal,
              onDelta: (chunk) => {
                acc += chunk;
                updateAssistantMessage(convId, assistantMsgId, { content: acc }, false);
              },
              onReasoning: (chunk) => {
                accReasoning += chunk;
                updateAssistantMessage(convId, assistantMsgId, { reasoning: accReasoning }, false);
              },
              executeTool: async (name, args) => {
                const label = AI_TOOL_LABELS[name] || name;
                pushToolLog(`正在调用工具：${label}…`);
                const result = await executeAiTool(name, args);
                pushToolLog(`${result.ok ? '工具完成' : '工具未完成'}：${result.summary}`);
                return result;
              },
            });
          } catch (err) {
            // 个别模型不支持 tools 参数：第一次请求就被拒时自动退回普通流式对话
            const msg = err instanceof Error ? err.message : String(err ?? '');
            const toolsUnsupported =
              toolLog.length === 0 &&
              !isAiAbortError(err) &&
              /HTTP\s*(400|422)/i.test(msg) &&
              /tool|function|工具|未知|invalid|unsupported|不支持/i.test(msg);
            if (!toolsUnsupported) throw err;
            pushToolLog('当前模型不支持工具调用，已自动切换为普通对话');
            acc = '';
            accReasoning = '';
            updateAssistantMessage(convId, assistantMsgId, { content: '', reasoning: '' }, false);
            full = await runPlain(learningExtra || undefined);
          }
        } else {
          full = await runPlain(learningExtra || undefined);
        }
        const finalText = acc.trim() ? acc : full;
        if (!finalText.trim()) {
          updateAssistantMessage(
            convId,
            assistantMsgId,
            { content: '', error: '模型没有返回正文内容。下一步：在「模型设置」确认模型 ID 是否支持对话接口，或换一个模型再试。' },
            true
          );
        } else {
          updateAssistantMessage(convId, assistantMsgId, { content: finalText, error: undefined }, true);
          // 对话后自动提炼「逻辑与操作」写入云端学习文件（只记逻辑不记数据，失败静默）
          const lastUser = [...history].reverse().find((m) => m.role === 'user')?.content || '';
          if (lastUser && !isOpsViewActive()) {
            void extractLearningFromConversation(model, lastUser, finalText);
          }
        }
      } catch (err) {
        if (isAiAbortError(err)) {
          if (acc.trim()) {
            updateAssistantMessage(convId, assistantMsgId, { content: acc, error: undefined }, true);
          } else {
            updateAssistantMessage(convId, assistantMsgId, { content: '（已停止生成）', error: undefined }, true);
          }
        } else {
          updateAssistantMessage(convId, assistantMsgId, { content: acc, error: humanizeAiError(err) }, true);
        }
      } finally {
        abortRef.current = null;
        setSending(false);
        window.setTimeout(() => textareaRef.current?.focus(), 0);
      }
    },
    [toolsEnabled, updateAssistantMessage]
  );

  const sendMessage = useCallback(
    (overrideText?: string) => {
      const text = (overrideText ?? input).trim();
      const attachedImages = pendingImages;
      if ((!text && attachedImages.length === 0) || sending) return;

      const model = models.find((m) => m.id === activeModelId) || models[0] || null;
      if (!model) {
        toast.warning('还没有可用模型，请先添加模型');
        openModelSettings(true);
        return;
      }
      const draftErrors = validateAiModelDraft(model);
      const firstError = draftErrors.baseUrl || draftErrors.apiKey || draftErrors.modelId;
      if (firstError) {
        toast.warning(`当前模型配置不完整：${firstError}`);
        openModelSettings(false);
        return;
      }
      if (activeModelId !== model.id) {
        setActiveModelId(model.id);
        saveAiActiveModelId(model.id);
      }

      setInput('');
      setPendingImages([]);
      const now = Date.now();
      const userMsg: AiChatMessage = {
        id: genAiId('msg'),
        role: 'user',
        content: text,
        images: attachedImages.length > 0 ? attachedImages : undefined,
        createdAt: now,
      };
      const assistantMsg: AiChatMessage = {
        id: genAiId('msg'),
        role: 'assistant',
        content: '',
        createdAt: now + 1,
        modelLabel: aiModelLabel(model),
      };

      const existing = conversationsRef.current.find((c) => c.id === activeConvId) || null;
      const history: Array<Pick<AiChatMessage, 'role' | 'content' | 'images'>> = [];
      if (existing) {
        for (const m of existing.messages) {
          if (m.role === 'assistant' && m.error) continue;
          if (m.content.trim() || (m.images && m.images.length > 0)) {
            history.push({ role: m.role, content: m.content, images: m.images });
          }
        }
      }
      history.push({ role: 'user', content: text, images: userMsg.images });

      let convId: string;
      let nextList: AiConversation[];
      if (existing) {
        convId = existing.id;
        nextList = conversationsRef.current.map((c) =>
          c.id === convId
            ? { ...c, messages: [...c.messages, userMsg, assistantMsg], updatedAt: now }
            : c
        );
      } else {
        convId = genAiId('conv');
        const newConv: AiConversation = {
          id: convId,
          title: makeConversationTitle(text || '图片消息'),
          messages: [userMsg, assistantMsg],
          createdAt: now,
          updatedAt: now,
        };
        nextList = [newConv, ...conversationsRef.current];
        setActiveConvId(convId);
      }
      nextList = nextList.sort((a, b) => b.updatedAt - a.updatedAt);
      conversationsRef.current = nextList;
      setConversations(nextList);
      saveAiConversations(nextList);

      void streamReply(convId, assistantMsg.id, model, history);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeConvId, activeModelId, input, models, pendingImages, sending, streamReply]
  );

  const stopGeneration = () => {
    abortRef.current?.abort();
  };

  /** 重新生成最后一条回复：删掉最后一条助手消息后按同样的上下文重发 */
  const regenerateLast = () => {
    if (sending) return;
    const conv = conversationsRef.current.find((c) => c.id === activeConvId) || null;
    if (!conv) return;
    const last = conv.messages[conv.messages.length - 1];
    if (!last || last.role !== 'assistant') return;
    const model = models.find((m) => m.id === activeModelId) || models[0] || null;
    if (!model) {
      toast.warning('还没有可用模型，请先添加模型');
      openModelSettings(true);
      return;
    }
    const baseMessages = conv.messages.slice(0, -1);
    let lastUserIndex = -1;
    for (let i = baseMessages.length - 1; i >= 0; i -= 1) {
      if (baseMessages[i].role === 'user') {
        lastUserIndex = i;
        break;
      }
    }
    if (lastUserIndex < 0) return;
    const history: Array<Pick<AiChatMessage, 'role' | 'content' | 'images'>> = [];
    for (const m of baseMessages.slice(0, lastUserIndex + 1)) {
      if (m.role === 'assistant' && m.error) continue;
      if (m.content.trim() || (m.images && m.images.length > 0)) {
        history.push({ role: m.role, content: m.content, images: m.images });
      }
    }
    const assistantMsg: AiChatMessage = {
      id: genAiId('msg'),
      role: 'assistant',
      content: '',
      createdAt: Date.now(),
      modelLabel: aiModelLabel(model),
    };
    const nextList = conversationsRef.current
      .map((c) =>
        c.id === conv.id
          ? { ...c, messages: [...baseMessages, assistantMsg], updatedAt: Date.now() }
          : c
      )
      .sort((a, b) => b.updatedAt - a.updatedAt);
    conversationsRef.current = nextList;
    setConversations(nextList);
    saveAiConversations(nextList);
    void streamReply(conv.id, assistantMsg.id, model, history);
  };

  const startNewChat = () => {
    if (sending) {
      toast.info('正在生成回复，请先停止或等待完成');
      return;
    }
    setActiveConvId('');
    setInput('');
    setPendingImages([]);
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  };

  const switchConversation = (id: string) => {
    if (id === activeConvId) return;
    if (sending) {
      toast.info('正在生成回复，请先停止或等待完成');
      return;
    }
    setActiveConvId(id);
  };

  const deleteConversation = async (id: string, event?: ReactMouseEvent) => {
    event?.stopPropagation();
    if (sending && activeConvId === id) {
      toast.info('当前对话正在生成回复，请先停止后再删除');
      return;
    }
    const ok = await confirmAction({
      title: '删除对话',
      description: '确定删除这个对话吗？',
      impact: '删除后无法恢复。',
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    const next = conversationsRef.current.filter((c) => c.id !== id);
    conversationsRef.current = next;
    setConversations(next);
    saveAiConversations(next);
    if (activeConvId === id) setActiveConvId(next[0]?.id || '');
    toast.success('对话已删除');
  };

  /** 一键清空本机全部对话记录（不影响模型与密钥配置） */
  const clearAllConversations = async () => {
    if (sending) {
      toast.info('正在生成回复，请先停止或等待完成');
      return;
    }
    if (conversationsRef.current.length === 0) {
      toast.info('当前没有对话记录');
      return;
    }
    const ok = await confirmAction({
      title: '清空对话记录',
      description: '确定清空本机保存的全部对话记录吗？',
      impact: '清空后无法恢复（模型配置与密钥不受影响）。',
      confirmText: '清空',
      danger: true,
    });
    if (!ok) return;
    conversationsRef.current = [];
    setConversations([]);
    setActiveConvId('');
    clearAiConversations();
    toast.success('对话记录已清空');
  };

  const copyText = async (msgId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(msgId);
      window.setTimeout(() => setCopiedId((prev) => (prev === msgId ? '' : prev)), 1500);
    } catch {
      toast.error('复制失败，请手动选中文字复制');
    }
  };

  /** 在光标位置插入文本（粘贴图片时若剪贴板同时带文字，一并插入） */
  const insertTextAtCursor = (text: string) => {
    const ta = textareaRef.current;
    if (!ta) {
      setInput((prev) => prev + text);
      return;
    }
    const start = ta.selectionStart ?? input.length;
    const end = ta.selectionEnd ?? start;
    setInput((prev) => prev.slice(0, start) + text + prev.slice(end));
    window.setTimeout(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.selectionStart = start + text.length;
      el.selectionEnd = start + text.length;
    }, 0);
  };

  /** 压缩并追加粘贴的图片，最多保留 MAX_PASTE_IMAGES 张 */
  const attachPastedImages = async (files: File[]) => {
    const remain = MAX_PASTE_IMAGES - pendingImages.length;
    if (remain <= 0) {
      toast.warning(`一条消息最多附带 ${MAX_PASTE_IMAGES} 张图片`);
      return;
    }
    const accepted = files.slice(0, remain);
    if (files.length > remain) {
      toast.warning(`一条消息最多附带 ${MAX_PASTE_IMAGES} 张图片，已保留前 ${remain} 张`);
    }
    try {
      const compressed = await Promise.all(accepted.map((f) => compressImageFile(f)));
      setPendingImages((prev) => [...prev, ...compressed].slice(0, MAX_PASTE_IMAGES));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '图片处理失败，请换一张再试');
    }
  };

  /** 支持直接粘贴截图/图片，同时保留剪贴板里的文字 */
  const handlePaste = (e: ReactClipboardEvent<HTMLTextAreaElement>) => {
    if (sending) return;
    const cd = e.clipboardData;
    if (!cd) return;
    const files: File[] = [];
    if (cd.items) {
      for (const item of Array.from(cd.items)) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) files.push(f);
        }
      }
    }
    if (files.length === 0 && cd.files) {
      for (const f of Array.from(cd.files)) {
        if (f.type.startsWith('image/')) files.push(f);
      }
    }
    if (files.length === 0) return;
    e.preventDefault();
    const pastedText = cd.getData('text/plain');
    if (pastedText) insertTextAtCursor(pastedText);
    void attachPastedImages(files);
  };

  const handleTextareaKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !isComposing && !(e.nativeEvent as unknown as { isComposing?: boolean }).isComposing) {
      e.preventDefault();
      sendMessage();
    }
  };

  const inputPlaceholder = activeModel
    ? `向 ${aiModelLabel(activeModel)} 提问…（Enter 发送，Shift+Enter 换行，可直接粘贴图片）`
    : '请先添加模型，然后输入你的问题…';

  return (
    <>
      <div className={cn('flex h-full min-h-0 w-full', className)}>
        {/* 左侧：对话记录（悬浮窗紧凑模式下隐藏） */}
        {!compact && (
        <aside className="flex w-56 shrink-0 flex-col border-r bg-muted/20 min-h-0 max-sm:hidden">
          <div className="flex items-center justify-between gap-2 p-3">
            <span className="text-sm font-semibold">对话记录</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs"
              onClick={startNewChat}
            >
              <Plus className="size-3.5" />
              新对话
            </Button>
          </div>
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-2">
            {conversations.length === 0 ? (
              <div className="px-2 py-6 text-center text-xs text-muted-foreground">暂无历史对话</div>
            ) : (
              conversations.map((conv) => (
                <div
                  key={conv.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => switchConversation(conv.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      switchConversation(conv.id);
                    }
                  }}
                  className={cn(
                    'group flex cursor-pointer items-start gap-1.5 rounded-md px-2 py-2 text-xs transition-colors',
                    conv.id === activeConvId
                      ? 'bg-primary/10 text-foreground'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                  )}
                >
                  <MessageSquare className="mt-0.5 size-3.5 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate">{conv.title}</div>
                    <div className="mt-0.5 truncate text-[10px] opacity-70">
                      {formatAiListTime(conv.updatedAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => { void deleteConversation(conv.id, e); }}
                    className="rounded p-0.5 opacity-0 transition-opacity hover:bg-background hover:text-destructive group-hover:opacity-100"
                    title="删除对话"
                    aria-label="删除对话"
                  >
                    <Trash2 className="size-3" />
                  </button>
                </div>
              ))
            )}
          </div>
          <div className="space-y-2 border-t px-3 py-2 text-[10px] leading-relaxed text-muted-foreground">
            <p>对话记录只保存在本机，API 密钥已按登录账号加密保存。</p>
            <button
              type="button"
              onClick={() => { void clearAllConversations(); }}
              className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="size-3" />
              清空对话记录
            </button>
          </div>
        </aside>
        )}

        {/* 右侧：聊天区 */}
        <section className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* 顶部栏 */}
          <header className={cn('flex shrink-0 items-center gap-2 border-b', compact ? 'h-10 px-2' : 'h-12 px-4')}>
            {!compact && (
              <div className="flex items-center gap-1.5 text-sm font-semibold">
                <Sparkles className="size-4 text-primary" />
                <span>AI 助手</span>
              </div>
            )}
            <div className={cn('flex min-w-0 items-center gap-1.5', !compact && 'ml-2')}>
              {models.length > 0 ? (
                <Select value={activeModelId || undefined} onValueChange={handleSelectModel}>
                  <SelectTrigger
                    className={cn('h-8 w-auto gap-1.5 text-xs', compact ? 'min-w-[120px] max-w-[160px]' : 'min-w-[150px] max-w-[260px]')}
                    title="切换模型"
                  >
                    <Bot className="size-3.5 shrink-0 text-primary" />
                    <SelectValue placeholder="选择模型" />
                  </SelectTrigger>
                  <SelectContent>
                    {models.map((m) => (
                      <SelectItem key={m.id} value={m.id} className="text-xs">
                        {aiModelLabel(m)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <button
                  type="button"
                  onClick={() => openModelSettings(true)}
                  className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <KeyRound className="size-3.5" />
                  添加模型
                </button>
              )}
              {!compact && (
                <button
                  type="button"
                  onClick={openApiKeyPage}
                  className="shrink-0 whitespace-nowrap text-xs font-medium text-primary underline underline-offset-2 transition-colors hover:text-primary/80"
                  title="在浏览器中打开获取 API Key 页面"
                >
                  点击获取API Key
                </button>
              )}
            </div>
            <div className="flex-1" />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={cn('h-8 gap-1.5 px-2 text-xs', toolsEnabled ? 'text-primary' : 'text-muted-foreground')}
              onClick={() => setToolsEnabled((v) => !v)}
              title="允许 AI 调用本机工具：只读读取微信群消息、把整理好的加班文本填入加班批量识别输入框（只填入，不识别、不写库）"
            >
              <Wrench className="size-3.5" />
              {!compact && <>工具调用：{toolsEnabled ? '开' : '关'}</>}
            </Button>
            {!compact && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 gap-1.5 px-2 text-xs text-muted-foreground"
                onClick={() => setLearningOpen(true)}
                title="查看 AI 学习记忆（只记逻辑和操作，不记业务数据）"
              >
                <Brain className="size-3.5" />
                学习记忆
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8 max-sm:flex"
              onClick={startNewChat}
              title="新对话"
            >
              <Plus className="size-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8"
              onClick={() => openModelSettings(false)}
              title="模型设置"
            >
              <Settings2 className="size-4" />
            </Button>
          </header>

          {/* 学习提示（固定展示；悬浮窗紧凑模式省略） */}
          {!compact && (
            <div className="flex shrink-0 items-center gap-1.5 border-b bg-primary/5 px-4 py-1.5 text-[11px] leading-snug text-muted-foreground">
              <Brain className="size-3.5 shrink-0 text-primary" />
              <span>{AI_LEARNING_NOTICE}</span>
            </div>
          )}

          {/* 消息区 */}
          <div ref={scrollRef} className={cn('min-h-0 flex-1 overflow-y-auto', compact ? 'space-y-4 px-3 py-3' : 'space-y-5 px-4 py-4')}>
            {!activeConv ? (
              <div className="flex h-full flex-col items-center justify-center px-6 py-8 text-center">
                {models.length === 0 ? (
                  <div className="max-w-sm space-y-4">
                    <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-primary/10">
                      <KeyRound className="size-5 text-primary" />
                    </div>
                    <div>
                      <div className="text-base font-semibold">还没有配置 AI 模型</div>
                      <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                        按提示填写接口地址、API 密钥和模型 ID，保存后即可开始对话。
                      </p>
                    </div>
                    <Button type="button" onClick={() => openModelSettings(true)}>
                      <Plus className="size-4" />
                      添加模型
                    </Button>
                  </div>
                ) : (
                  <div className="w-full max-w-xl space-y-5">
                    <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-primary/10">
                      <Sparkles className="size-5 text-primary" />
                    </div>
                    <div>
                      <div className="text-lg font-semibold">有什么可以帮你？</div>
                      <p className="mt-1 text-sm text-muted-foreground">
                        当前模型：{activeModel ? aiModelLabel(activeModel) : '未选择'}
                      </p>
                    </div>
                    {!compact && (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {AI_SUGGESTIONS.map((suggestion) => (
                          <button
                            key={suggestion}
                            type="button"
                            onClick={() => sendMessage(suggestion)}
                            className="rounded-lg border bg-muted/20 px-3 py-2.5 text-left text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                          >
                            {suggestion}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              activeConv.messages.map((msg, index) => {
                const isLast = index === activeConv.messages.length - 1;
                if (msg.role === 'user') {
                  return (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-[82%] space-y-1.5">
                        {msg.images && msg.images.length > 0 && (
                          <div className="flex flex-wrap justify-end gap-1.5">
                            {msg.images.map((src, i) => (
                              <img
                                key={i}
                                src={src}
                                alt="用户发送的图片"
                                className="max-h-40 max-w-[180px] rounded-lg border border-border object-cover"
                              />
                            ))}
                          </div>
                        )}
                        {msg.content && (
                          <div className="whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm leading-relaxed text-primary-foreground">
                            {msg.content}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                }
                const isStreamingThis = sending && isLast;
                return (
                  <div key={msg.id} className="flex gap-2.5">
                    <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10">
                      <Sparkles className="size-3.5 text-primary" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                        <span>{msg.modelLabel || 'AI 助手'}</span>
                        <span>
                          {new Date(msg.createdAt).toLocaleTimeString('zh-CN', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                      {msg.toolLog && msg.toolLog.length > 0 && (
                        <div className="space-y-1 rounded-md border bg-muted/30 px-2.5 py-1.5 text-[11px] leading-relaxed text-muted-foreground">
                          {msg.toolLog.map((line, i) => (
                            <div key={i} className="flex items-start gap-1.5">
                              <Wrench className="mt-0.5 size-3 shrink-0 text-primary" />
                              <span className="break-all">{line}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      {msg.reasoning && (
                        <details className="rounded-md border bg-muted/30 px-2.5 py-1.5 text-xs text-muted-foreground">
                          <summary className="cursor-pointer select-none">思考过程</summary>
                          <div className="mt-1.5 whitespace-pre-wrap break-words">{msg.reasoning}</div>
                        </details>
                      )}
                      {msg.content ? (
                        <div className="rounded-lg bg-muted/40 px-3 py-2">
                          <AiMarkdown content={msg.content} />
                          {isStreamingThis && (
                            <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse rounded-sm bg-foreground/60 align-middle" />
                          )}
                        </div>
                      ) : isStreamingThis ? (
                        <div className="inline-flex items-center gap-1.5 rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                          <Loader2 className="size-3.5 animate-spin" />
                          {msg.toolLog && msg.toolLog.length > 0 ? '正在调用工具…' : '正在思考…'}
                        </div>
                      ) : null}
                      {msg.error && (
                        <div className="flex items-start gap-1.5 rounded-md bg-destructive/10 px-2.5 py-2 text-xs text-destructive">
                          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                          <span className="break-all">{msg.error}</span>
                        </div>
                      )}
                      {!isStreamingThis && (msg.content || msg.error) && (
                        <div className="flex items-center gap-1">
                          {msg.content && (
                            <button
                              type="button"
                              onClick={() => copyText(msg.id, msg.content)}
                              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                            >
                              {copiedId === msg.id ? (
                                <>
                                  <Check className="size-3" />
                                  已复制
                                </>
                              ) : (
                                <>
                                  <Copy className="size-3" />
                                  复制
                                </>
                              )}
                            </button>
                          )}
                          {isLast && (
                            <button
                              type="button"
                              onClick={regenerateLast}
                              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                            >
                              <RefreshCw className="size-3" />
                              重新生成
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* 输入区 */}
          <footer className={cn('shrink-0 border-t', compact ? 'p-2' : 'p-3')}>
            <div className="rounded-xl border bg-background transition-colors focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/20">
              {pendingImages.length > 0 && (
                <div className="flex flex-wrap gap-2 px-3 pt-2.5">
                  {pendingImages.map((src, idx) => (
                    <div key={idx} className="relative">
                      <img
                        src={src}
                        alt="待发送图片"
                        className="size-16 rounded-md border border-border object-cover"
                      />
                      <button
                        type="button"
                        aria-label="移除图片"
                        disabled={sending}
                        onClick={() => setPendingImages((prev) => prev.filter((_, i) => i !== idx))}
                        className="absolute -right-1.5 -top-1.5 flex size-4 items-center justify-center rounded-full border bg-background text-muted-foreground shadow-sm transition-colors hover:text-foreground disabled:opacity-50"
                      >
                        <X className="size-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <Textarea
                ref={textareaRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onPaste={handlePaste}
                onKeyDown={handleTextareaKeyDown}
                onCompositionStart={() => setIsComposing(true)}
                onCompositionEnd={() => setIsComposing(false)}
                placeholder={inputPlaceholder}
                disabled={sending}
                rows={2}
                className="max-h-[160px] min-h-[52px] resize-none overflow-y-auto border-0 bg-transparent px-3 py-2.5 text-sm shadow-none focus-visible:ring-0 disabled:opacity-60"
              />
              <div className="flex items-center justify-between gap-2 px-2 pb-2">
                <span className="text-[11px] text-muted-foreground">
                  {sending ? '正在生成回复…' : '内容由 AI 生成，仅供参考'}
                </span>
                {sending ? (
                  <Button type="button" size="sm" variant="outline" className="h-8 px-3 text-xs" onClick={stopGeneration}>
                    <Square className="size-3.5" />
                    停止
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    className="h-8 px-3 text-xs"
                    onClick={() => sendMessage()}
                    disabled={!input.trim() && pendingImages.length === 0}
                  >
                    <Send className="size-3.5" />
                    发送
                  </Button>
                )}
              </div>
            </div>
          </footer>
        </section>
      </div>

      {/* AI 学习记忆弹窗 */}
      <AiLearningDialog open={learningOpen} onOpenChange={setLearningOpen} />

      {/* 模型设置弹窗 */}
      <AiModelDialog
        open={settingsOpen}
        onOpenChange={handleSettingsOpenChange}
        models={models}
        activeModelId={activeModelId}
        onModelsChange={handleModelsChange}
        onActiveModelIdChange={handleSelectModel}
        startWithCreate={settingsStartCreate}
      />
    </>
  );
}
