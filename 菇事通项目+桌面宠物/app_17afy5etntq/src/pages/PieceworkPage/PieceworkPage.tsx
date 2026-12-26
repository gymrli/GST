import { useState, useRef } from 'react';
import EmployeePiecework from './sections/EmployeePiecework';
import RoomProduction from './sections/RoomProduction';
import ProductionAnalysis from './sections/ProductionAnalysis';
import PieceworkSettings from './sections/PieceworkSettings';
import FinishedProductStorage from './sections/FinishedProductStorage';
import DataVerification from './sections/DataVerification';
import PerformanceAudit from './sections/PerformanceAudit';
import NumberSettings from './sections/NumberSettings';
import HarvestPlanSettings from './sections/HarvestPlanSettings';
import { ModuleRefreshButton } from '@/components/ModuleRefreshButton';
import { PageHeader } from '@/components/layout/PageHeader';
import { useModuleRefresh } from '@/hooks/useModuleRefresh';

const TABS = [
  { key: 'employee', label: '员工产能计件' },
  { key: 'room', label: '厂房育室产能' },
  { key: 'analysis', label: '产能数据集成' },
  { key: 'storage', label: '成品入库' },
  { key: 'verify', label: '数据核对' },
  { key: 'performance', label: '绩效核算' },
  { key: 'harvest-plan', label: '年度采收计划' },
  { key: 'numbers', label: '编号设置' },
  { key: 'settings', label: '基础设置' },
];

const TAB_COMPONENTS: Record<string, React.ComponentType> = {
  employee: EmployeePiecework,
  room: RoomProduction,
  analysis: ProductionAnalysis,
  storage: FinishedProductStorage,
  verify: DataVerification,
  performance: PerformanceAudit,
  'harvest-plan': HarvestPlanSettings,
  numbers: NumberSettings,
  settings: PieceworkSettings,
};

export default function PieceworkPage() {
  const [activeTab, setActiveTab] = useState('employee');
  const mountedTabs = useRef<Set<string>>(new Set(['employee']));

  const handleTabChange = (key: string) => {
    mountedTabs.current.add(key);
    setActiveTab(key);
  };

  /**
   * 模块级刷新：按当前记录重算当前页签的派生结果（产量合计、人均、绩效/工资预估、
   * 数据核对差异、入库汇总等）。做法是给各页签内容换 key 重新挂载，
   * 不写回、不上传、不改任何一条计件记录。
   */
  const { tick: refreshTick, refresh: handleModuleRefresh } = useModuleRefresh();

  return (
    <div className="flex flex-col h-full bg-background">
      <PageHeader
        title="产能数据"
        subtitle="按岗位/房间录入产能与计件数据，含成品入库与绩效审核"
        tone="brand"
        tabs={(
          <div className="flex items-center gap-1">
            {TABS.map((tab) => (
              <button
                key={tab.key}
                onClick={() => handleTabChange(tab.key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  activeTab === tab.key
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}
        refresh={<ModuleRefreshButton moduleLabel="产能数据" onRefresh={handleModuleRefresh} />}
      />

      <div className="flex-1 overflow-hidden">
        {TABS.map((tab) => {
          if (!mountedTabs.current.has(tab.key)) return null;
          const Comp = TAB_COMPONENTS[tab.key];
          const isActive = activeTab === tab.key;
          return (
            <div
              key={`${tab.key}-${refreshTick}`}
              style={{ display: isActive ? 'block' : 'none' }}
              className="h-full"
            >
              <Comp />
            </div>
          );
        })}
      </div>
    </div>
  );
}
