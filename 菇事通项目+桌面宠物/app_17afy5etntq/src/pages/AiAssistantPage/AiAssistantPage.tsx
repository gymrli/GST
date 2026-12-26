/**
 * AI 助手（2026-12-20 新增二级功能模块）
 *
 * 一个页面承载完整的多轮对话：
 *   - 接口设置为 OpenAI 兼容的「接口地址 / 密钥 / 模型名」，保存后即可对话；
 *   - 密钥按登录账号加密保存（不明文落地），并随现有备份包上传，换设备登录同一账号可直接继续用；
 *   - 对话记录按账号保存在本机，可单条删除或一键清空；
 *   - 请求失败给出人话提示和下一步动作。
 */
import { Sparkles, PictureInPicture2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/layout/PageHeader';
import AiChatPanel from '@/components/ai/AiChatPanel';
import { AI_OPEN_FLOATING_EVENT } from '@/components/ai/AiFloatingAssistant';

export default function AiAssistantPage() {
  const navigate = useNavigate();
  /** 2026-12-24：双模式切换——切到悬浮窗模式并回到看板，边聊天边操作其它功能 */
  const switchToFloating = () => {
    window.dispatchEvent(new Event(AI_OPEN_FLOATING_EVENT));
    navigate('/');
  };

  return (
    <div className="flex flex-col h-full bg-background overflow-hidden">
      <PageHeader
        title="AI 助手"
        subtitle="多轮对话 · 兼容 OpenAI 接口 · 密钥按登录账号加密保存"
        icon={<Sparkles className="size-5" />}
        tone="indigo"
        meta={<span>对话记录仅保存在本机</span>}
        secondary={
          <button
            type="button"
            onClick={switchToFloating}
            className="flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors shrink-0"
            title="切换为悬浮窗模式：不占用整页，可继续操作其它功能"
          >
            <PictureInPicture2 className="size-3.5" />
            悬浮窗模式
          </button>
        }
      />
      <div className="flex-1 min-h-0 p-4">
        <div className="h-full min-h-0 overflow-hidden rounded-xl border border-border bg-card">
          <AiChatPanel />
        </div>
      </div>
    </div>
  );
}
