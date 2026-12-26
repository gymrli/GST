/**
 * 数字化一览区块（2026-09-20 迭代 R2；2026-09-21 迭代迁出为独立「数字化管理」页）
 *
 * 内部三页签：
 *   ① 生育室管理 —— 自看板主流程迁入的 RoomCardsSection（36 间 + 一键清除）；
 *     本页签不接收 selectedPeriod → 天然满足"不随月份/日期选择变化"（AC-2-3）。
 *   ② 每日生产 —— 只读明细表（跟随所选月份；日粒度下仍按其所在月展示整月）。
 *   ③ 人工成本 —— 月度人员总工资手动录入 + 前段总成本自动核算对照。
 *
 * 权限：不新增 areaKey，纳入既有 production-monitor / stage-production 口径
 * （编辑权 = canEdit('production-monitor') || canEdit('stage-production')，由父级传入）。
 *
 * 2026-09-21 迁移说明：原挂载于监测看板的挂载点已移除，本组件现由
 * pages/DigitalManagementPage.tsx（路由 digital-manage）独占挂载；
 * 页签切换条同步调整为农业科技风绿色强调色（emerald）。
 */

import { useState } from 'react';
import { Sprout, DoorOpen, CalendarDays, Coins } from 'lucide-react';
import RoomCardsSection from './RoomCardsSection';
import DailyProductionSection from './DailyProductionSection';
import LaborCostSection from './LaborCostSection';
import type { IStagePieceworkSnapshot } from '@/services/monitorStats';

/** 页签标识 */
type OverviewTab = 'rooms' | 'daily' | 'labor';

const TABS: { key: OverviewTab; label: string; icon: typeof DoorOpen }[] = [
  { key: 'rooms', label: '生育室管理', icon: DoorOpen },
  { key: 'daily', label: '每日生产', icon: CalendarDays },
  { key: 'labor', label: '人工成本', icon: Coins },
];

interface DigitalOverviewSectionProps {
  /** 看板时间选择（R1）：页签②③使用；页签①不接收（不随月/日变化） */
  selectedPeriod: {
    month: string;
    day: string | null;
    granularity: 'month' | 'day';
  };
  /** 阶段计件快照（本地打包 / ro_cache 快照同形状） */
  snapshot: IStagePieceworkSnapshot;
  /** 编辑权 = canEdit('production-monitor') || canEdit('stage-production') */
  editable: boolean;
}

export default function DigitalOverviewSection({ selectedPeriod, snapshot, editable }: DigitalOverviewSectionProps) {
  const [tab, setTab] = useState<OverviewTab>('rooms');

  return (
    <section>
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <h4 className="text-sm font-semibold text-foreground flex items-center gap-2">
          <Sprout className="size-4 text-success dark:text-success" />
          数字化一览
        </h4>
        {/* 页签切换（农业科技风：绿色强调色，语义 token 兼容明暗主题） */}
        <div className="flex items-center rounded-md border border-border overflow-hidden">
          {TABS.map((t, i) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`flex items-center gap-1 h-7 px-3 text-xs transition-colors ${i > 0 ? 'border-l border-border' : ''} ${
                tab === t.key
                  ? 'bg-success text-white font-semibold'
                  : 'bg-background text-muted-foreground hover:bg-muted'
              }`}
            >
              <t.icon className="size-3.5" />
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'rooms' && (
        <RoomCardsSection canEdit={editable} />
      )}

      {tab === 'daily' && (
        <DailyProductionSection
          month={selectedPeriod.month}
          snapshot={snapshot}
        />
      )}

      {tab === 'labor' && (
        <LaborCostSection
          month={selectedPeriod.month}
          snapshot={snapshot}
          editable={editable}
        />
      )}
    </section>
  );
}
