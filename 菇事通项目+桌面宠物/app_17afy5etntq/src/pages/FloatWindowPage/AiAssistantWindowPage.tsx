/**
 * AI 助手 · 独立悬浮窗口页面（2026-12-24 新增）
 *
 * 程序窗体之外的系统级窗口（默认置顶），可拖到桌面任意位置；
 * 与「AI 助手」页面共用同一套对话记录与模型配置。
 */
import { Sparkles } from 'lucide-react';
import FloatWindowShell from './FloatWindowShell';
import AiChatPanel from '@/components/ai/AiChatPanel';

export default function AiAssistantWindowPage() {
  return (
    <FloatWindowShell
      title="AI 助手"
      subtitle="悬浮窗模式 · 可继续操作主界面"
      icon={<Sparkles className="size-4" />}
      defaultPinned
    >
      <AiChatPanel compact />
    </FloatWindowShell>
  );
}
