/**
 * AI 助手 - 模型设置弹窗（2026-12-20）
 *
 * 包含两块：
 *  1. 模型列表：切换当前模型、编辑、删除、添加；
 *  2. 「自定义模型」表单：字段和文案与 Cherry Studio 风格保持一致，
 *     API 格式 / 自定义请求地址（完整 URL 开关）/ API 密钥 / 模型 ID / 模型展示名称 / 高级配置 / 连通性测试。
 */
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  Bot,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Info,
  Link2,
  Loader2,
  Pencil,
  Plus,
  PlugZap,
  Settings2,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { confirmAction } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import {
  aiModelLabel,
  genAiId,
  resolveAiChatUrl,
  testAiModel,
  validateAiModelDraft,
  type AiApiFormat,
  type AiModelConfig,
} from '@/services/aiAssistant';

interface AiModelDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  models: AiModelConfig[];
  activeModelId: string;
  onModelsChange: (models: AiModelConfig[]) => void;
  onActiveModelIdChange: (id: string) => void;
  /** 打开时直接进入「添加模型」表单（首次使用引导） */
  startWithCreate?: boolean;
}

interface FormErrors {
  baseUrl: string;
  apiKey: string;
  modelId: string;
  temperature: string;
  maxTokens: string;
}

const EMPTY_ERRORS: FormErrors = { baseUrl: '', apiKey: '', modelId: '', temperature: '', maxTokens: '' };

export default function AiModelDialog({
  open,
  onOpenChange,
  models,
  activeModelId,
  onModelsChange,
  onActiveModelIdChange,
  startWithCreate,
}: AiModelDialogProps) {
  const [view, setView] = useState<'list' | 'form'>('list');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [apiFormat, setApiFormat] = useState<AiApiFormat>('openai-chat');
  const [baseUrl, setBaseUrl] = useState('');
  const [fullUrl, setFullUrl] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [modelId, setModelId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [temperature, setTemperature] = useState('');
  const [maxTokens, setMaxTokens] = useState('');
  const [errors, setErrors] = useState<FormErrors>(EMPTY_ERRORS);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const editingModel = useMemo(
    () => (editingId ? models.find((m) => m.id === editingId) || null : null),
    [editingId, models]
  );

  const fillForm = (model: AiModelConfig | null) => {
    setApiFormat('openai-chat');
    setBaseUrl(model?.baseUrl || '');
    setFullUrl(Boolean(model?.fullUrl));
    setApiKey(model?.apiKey || '');
    setModelId(model?.modelId || '');
    setDisplayName(model?.displayName || '');
    setTemperature(model && typeof model.temperature === 'number' ? String(model.temperature) : '');
    setMaxTokens(model && typeof model.maxTokens === 'number' ? String(model.maxTokens) : '');
    setAdvancedOpen(Boolean(model && (typeof model.temperature === 'number' || typeof model.maxTokens === 'number')));
    setShowKey(false);
    setErrors(EMPTY_ERRORS);
    setTestResult(null);
    setTesting(false);
  };

  useEffect(() => {
    if (!open) return;
    setEditingId(null);
    fillForm(null);
    setView(startWithCreate ? 'form' : 'list');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, startWithCreate]);

  const openCreateForm = () => {
    setEditingId(null);
    fillForm(null);
    setView('form');
  };

  const openEditForm = (model: AiModelConfig) => {
    setEditingId(model.id);
    fillForm(model);
    setView('form');
  };

  const backToList = () => {
    setView('list');
    setEditingId(null);
    setErrors(EMPTY_ERRORS);
    setTestResult(null);
    setTesting(false);
  };

  /** 校验表单并拼出草稿配置 */
  const validateForm = (): { draft: AiModelConfig | null; errors: FormErrors } => {
    const nextErrors: FormErrors = { ...EMPTY_ERRORS };
    const baseErrors = validateAiModelDraft({ baseUrl, apiKey, modelId });
    nextErrors.baseUrl = baseErrors.baseUrl;
    nextErrors.apiKey = baseErrors.apiKey;
    nextErrors.modelId = baseErrors.modelId;

    let tempValue: number | null = null;
    if (temperature.trim() !== '') {
      const n = Number(temperature);
      if (!Number.isFinite(n) || n < 0 || n > 2) {
        nextErrors.temperature = '温度需为 0 到 2 之间的数字，留空则用模型默认值';
      } else {
        tempValue = n;
      }
    }
    let maxValue: number | null = null;
    if (maxTokens.trim() !== '') {
      const n = Number(maxTokens);
      if (!Number.isFinite(n) || n < 1 || Math.floor(n) !== n) {
        nextErrors.maxTokens = '最大 Token 数需为正整数，留空则用模型默认值';
      } else {
        maxValue = Math.floor(n);
      }
    }
    setErrors(nextErrors);
    const hasError = Object.values(nextErrors).some(Boolean);
    if (hasError) return { draft: null, errors: nextErrors };

    const now = Date.now();
    const draft: AiModelConfig = {
      id: editingModel?.id || genAiId('aimodel'),
      apiFormat,
      baseUrl: baseUrl.trim(),
      fullUrl,
      apiKey: apiKey.trim(),
      modelId: modelId.trim(),
      displayName: displayName.trim().slice(0, 64),
      temperature: tempValue,
      maxTokens: maxValue,
      createdAt: editingModel?.createdAt || now,
      updatedAt: now,
    };
    return { draft, errors: nextErrors };
  };

  const handleTest = async () => {
    const { draft } = validateForm();
    if (!draft) return;
    // 地址格式没问题再测，避免无效请求
    try {
      resolveAiChatUrl(draft);
    } catch (err) {
      setErrors((prev) => ({ ...prev, baseUrl: err instanceof Error ? err.message : '请求地址无效' }));
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const result = await testAiModel(draft);
      setTestResult({ ok: result.ok, message: result.message });
    } catch (err) {
      setTestResult({ ok: false, message: err instanceof Error ? err.message : '连接失败' });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = () => {
    const { draft } = validateForm();
    if (!draft) return;
    let nextModels: AiModelConfig[];
    if (editingModel) {
      nextModels = models.map((m) => (m.id === editingModel.id ? draft : m));
    } else {
      nextModels = [...models, draft];
    }
    onModelsChange(nextModels);
    if (!activeModelId || !nextModels.some((m) => m.id === activeModelId)) {
      onActiveModelIdChange(draft.id);
    }
    const wasEmpty = models.length === 0;
    if (wasEmpty) {
      // 第一个模型添加完成后直接关闭设置，回到对话框即可使用
      toast.success('模型已添加，现在可以开始对话了');
      onOpenChange(false);
      return;
    }
    toast.success(editingModel ? '模型已保存' : '模型已添加');
    backToList();
  };

  const handleReset = () => {
    fillForm(editingModel);
  };

  const handleDelete = async (model: AiModelConfig) => {
    const ok = await confirmAction({
      title: '删除模型',
      description: `确定删除模型「${aiModelLabel(model)}」吗？`,
      impact: '删除后需要重新配置。',
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    const nextModels = models.filter((m) => m.id !== model.id);
    onModelsChange(nextModels);
    if (activeModelId === model.id) {
      onActiveModelIdChange(nextModels[0]?.id || '');
    }
    if (editingId === model.id) backToList();
    toast.success('模型已删除');
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className={cn(
          'p-0 gap-0 overflow-hidden flex flex-col max-h-[90vh]',
          view === 'form' ? 'max-w-[min(540px,calc(100vw-2rem))]' : 'max-w-[min(600px,calc(100vw-2rem))]'
        )}
      >
        <DialogHeader className="flex-row items-center gap-2 border-b px-5 py-3.5 text-left shrink-0">
          {view === 'form' ? (
            <button
              type="button"
              onClick={backToList}
              className="-ml-1 rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              title="返回模型列表"
              aria-label="返回模型列表"
            >
              <ChevronLeft className="size-5" />
            </button>
          ) : (
            <Settings2 className="size-4 text-primary" />
          )}
          <DialogTitle className="flex-1 text-base font-semibold">
            {view === 'form' ? '自定义模型' : 'AI 模型设置'}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {view === 'form' ? '填写兼容 OpenAI 接口的模型信息' : '管理 AI 助手可用的模型'}
          </DialogDescription>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            title="关闭"
            aria-label="关闭"
          >
            <X className="size-4" />
          </button>
        </DialogHeader>

        {view === 'list' ? (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-3">
              {models.length === 0 ? (
                <div className="rounded-lg border border-dashed px-4 py-10 text-center">
                  <div className="mx-auto mb-3 flex size-10 items-center justify-center rounded-full bg-muted">
                    <Bot className="size-5 text-muted-foreground" />
                  </div>
                  <div className="text-sm font-medium">还没有添加模型</div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    点击下方「添加模型」，填写兼容 OpenAI 接口的地址和密钥即可使用。
                  </p>
                </div>
              ) : (
                models.map((model) => (
                  <div key={model.id} className="flex items-start gap-3 rounded-lg border p-3">
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted">
                      <Bot className="size-4 text-primary" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-medium">{aiModelLabel(model)}</span>
                        {activeModelId === model.id && (
                          <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[11px] text-primary">
                            当前使用
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 truncate text-xs text-muted-foreground">模型 ID：{model.modelId}</div>
                      <div className="truncate text-xs text-muted-foreground">{model.baseUrl}</div>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {activeModelId !== model.id && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-xs"
                            onClick={() => onActiveModelIdChange(model.id)}
                          >
                            设为当前
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-xs"
                          onClick={() => openEditForm(model)}
                        >
                          <Pencil className="size-3" />
                          编辑
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs text-destructive hover:text-destructive"
                          onClick={() => { void handleDelete(model); }}
                        >
                          <Trash2 className="size-3" />
                          删除
                        </Button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
            <div className="flex items-center justify-end gap-2 border-t px-5 py-3.5 shrink-0">
              <Button type="button" variant="outline" className="h-9 px-4" onClick={() => onOpenChange(false)}>
                关闭
              </Button>
              <Button type="button" className="h-9 px-4" onClick={openCreateForm}>
                <Plus className="size-4" />
                添加模型
              </Button>
            </div>
          </>
        ) : (
          <form
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(e) => {
              e.preventDefault();
              handleSave();
            }}
          >
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {/* API 格式 */}
              <div className="space-y-1.5">
                <label className="flex items-center gap-1 text-sm font-medium">
                  <span className="text-destructive">*</span>API 格式
                </label>
                <Select value={apiFormat} onValueChange={(v) => setApiFormat(v as AiApiFormat)}>
                  <SelectTrigger className="h-10 w-full">
                    <SelectValue placeholder="选择 API 格式" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="openai-chat">OpenAI Chat Completions 格式</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* 自定义请求地址 */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="ai-model-baseurl" className="flex items-center gap-1 text-sm font-medium">
                    <span className="text-destructive">*</span>自定义请求地址
                  </label>
                  <label className="flex cursor-pointer select-none items-center gap-1.5 text-xs text-muted-foreground">
                    <Link2 className="size-3.5" />
                    <span>完整 URL</span>
                    <Switch
                      checked={fullUrl}
                      onCheckedChange={setFullUrl}
                      aria-label="完整 URL"
                    />
                  </label>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {fullUrl
                    ? '开启后会把填写的地址当作完整请求地址直接使用，不再自动补充 /chat/completions。'
                    : '请填写兼容 OpenAI API 的服务端点地址，不要以斜杠结尾。/chat/completions 将会被补充到你填写的地址末尾。'}
                </p>
                <Input
                  id="ai-model-baseurl"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder={fullUrl ? '例如 https://api.openai.com/v1/chat/completions' : '例如 https://api.openai.com/v1'}
                  className="h-10"
                  aria-invalid={Boolean(errors.baseUrl)}
                  autoComplete="off"
                  spellCheck={false}
                />
                {errors.baseUrl && <p className="text-xs text-destructive">{errors.baseUrl}</p>}
              </div>

              {/* API 密钥 */}
              <div className="space-y-1.5">
                <label htmlFor="ai-model-apikey" className="flex items-center gap-1 text-sm font-medium">
                  <span className="text-destructive">*</span>API 密钥
                </label>
                <div className="relative">
                  <Input
                    id="ai-model-apikey"
                    type={showKey ? 'text' : 'password'}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="请输入 API Key"
                    className="h-10 pr-9"
                    aria-invalid={Boolean(errors.apiKey)}
                    autoComplete="new-password"
                    data-form-type="other"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground transition-colors hover:text-foreground"
                    title={showKey ? '隐藏密钥' : '显示密钥'}
                    aria-label={showKey ? '隐藏密钥' : '显示密钥'}
                  >
                    {showKey ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
                  </button>
                </div>
                {errors.apiKey && <p className="text-xs text-destructive">{errors.apiKey}</p>}
              </div>

              {/* 模型 ID */}
              <div className="space-y-1.5">
                <label htmlFor="ai-model-id" className="flex items-center gap-1 text-sm font-medium">
                  <span className="text-destructive">*</span>模型 ID
                </label>
                <Input
                  id="ai-model-id"
                  value={modelId}
                  onChange={(e) => setModelId(e.target.value)}
                  placeholder="输入模型 ID"
                  className="h-10"
                  aria-invalid={Boolean(errors.modelId)}
                  autoComplete="off"
                  spellCheck={false}
                />
                {errors.modelId && <p className="text-xs text-destructive">{errors.modelId}</p>}
              </div>

              {/* 模型展示名称 */}
              <div className="space-y-1.5">
                <label htmlFor="ai-model-displayname" className="text-sm font-medium">
                  模型展示名称
                </label>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  在模型列表中展示的名称，未设置时默认显示 Model ID。
                </p>
                <div className="relative">
                  <Input
                    id="ai-model-displayname"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value.slice(0, 64))}
                    placeholder="请输入模型展示名称"
                    maxLength={64}
                    className="h-10 pr-12"
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                    {displayName.length}/64
                  </span>
                </div>
              </div>

              {/* 高级配置 */}
              <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
                <CollapsibleTrigger asChild>
                  <button
                    type="button"
                    className="flex items-center gap-1 text-sm font-medium transition-colors hover:text-primary"
                  >
                    高级配置
                    <ChevronRight
                      className={cn('size-4 transition-transform', advancedOpen && 'rotate-90')}
                    />
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent className="pt-2.5">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label htmlFor="ai-model-temperature" className="text-xs font-medium text-muted-foreground">
                        温度（temperature）
                      </label>
                      <Input
                        id="ai-model-temperature"
                        value={temperature}
                        onChange={(e) => setTemperature(e.target.value)}
                        placeholder="留空用默认值"
                        inputMode="decimal"
                        className="h-9"
                        autoComplete="off"
                      />
                      {errors.temperature && <p className="text-[11px] text-destructive">{errors.temperature}</p>}
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="ai-model-maxtokens" className="text-xs font-medium text-muted-foreground">
                        最大 Token 数
                      </label>
                      <Input
                        id="ai-model-maxtokens"
                        value={maxTokens}
                        onChange={(e) => setMaxTokens(e.target.value)}
                        placeholder="留空用默认值"
                        inputMode="numeric"
                        className="h-9"
                        autoComplete="off"
                      />
                      {errors.maxTokens && <p className="text-[11px] text-destructive">{errors.maxTokens}</p>}
                    </div>
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                    温度越高回答越发散（常用 0.7），最大 Token 数限制单次回复长度；不确定时保持留空即可。
                  </p>
                </CollapsibleContent>
              </Collapsible>

              {/* 连通性测试 */}
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-1.5 text-xs leading-relaxed text-muted-foreground">
                    <Info className="mt-0.5 size-3.5 shrink-0" />
                    <span>连通性测试会发起一次真实请求，会消耗少量模型 Token</span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 shrink-0 px-2 text-xs"
                    onClick={handleTest}
                    disabled={testing}
                  >
                    {testing ? <Loader2 className="animate-spin" /> : <PlugZap className="size-3.5" />}
                    {testing ? '测试中…' : '测试连接'}
                  </Button>
                </div>
                {testResult && (
                  <div
                    className={cn(
                      'flex items-start gap-1.5 rounded-md px-2.5 py-2 text-xs',
                      testResult.ok
                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                        : 'bg-destructive/10 text-destructive'
                    )}
                  >
                    {testResult.ok ? (
                      <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" />
                    ) : (
                      <XCircle className="mt-0.5 size-3.5 shrink-0" />
                    )}
                    <span className="break-all">{testResult.message}</span>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t px-5 py-3.5 shrink-0">
              <Button type="button" variant="outline" className="h-9 px-4" onClick={handleReset} disabled={testing}>
                重置
              </Button>
              <Button type="submit" className="h-9 px-4" disabled={testing}>
                {editingModel ? '保存修改' : '添加模型'}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
