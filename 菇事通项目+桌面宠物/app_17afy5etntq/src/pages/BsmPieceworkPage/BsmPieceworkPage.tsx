/**
 * 双孢菇生产部 · 产能数据（二级模块）
 *
 * 口径来源：Excel《双孢菇11月工资汇总》四张表，详见
 * `docs/方案-双孢菇产能数据-UI与功能设计-20261227.md`。
 *
 * 6 个页签（录入 → 看结果 → 查依据 → 查政策 → 做核对 → 改参数）：
 *   ① 每日采收  ② 采菇工工资  ③ 出勤明细  ④ 新人政策  ⑤ 数据核对  ⑥ 参数
 *
 * 数据隔离：只用双孢菇数据（bsmEmployees / bsmAttendanceRecords / bsm_piecework_records），
 * 与鹿茸菇 `piecework_records` 完全无关。
 */
import { useRef, useState } from 'react';
import { PageHeader } from '@/components/layout/PageHeader';
import { ModuleRefreshButton } from '@/components/ModuleRefreshButton';
import MonthPicker from '@/components/MonthPicker';
import { useModuleRefresh } from '@/hooks/useModuleRefresh';
import { usePermission } from '@/hooks/usePermission';
import { useBsmPieceworkData } from './useBsmPieceworkData';
import DailyHarvest from './sections/DailyHarvest';
import WorkerWage from './sections/WorkerWage';
import AttendanceMatrix from './sections/AttendanceMatrix';
import NewHirePolicy from './sections/NewHirePolicy';
import WarehouseCheck from './sections/WarehouseCheck';
import ParamsAndGroups from './sections/ParamsAndGroups';

const TABS = [
  { key: 'daily', label: '每日采收' },
  { key: 'wage', label: '采菇工工资' },
  { key: 'attendance', label: '出勤明细' },
  { key: 'newhire', label: '新人政策' },
  { key: 'warehouse', label: '数据核对' },
  { key: 'params', label: '参数' },
] as const;

type TabKey = (typeof TABS)[number]['key'];

export default function BsmPieceworkPage() {
  const data = useBsmPieceworkData();
  const { tick, refresh } = useModuleRefresh();
  const { isReadOnlyMode } = usePermission();

  const [activeTab, setActiveTab] = useState<TabKey>('daily');
  // 「政策设置」弹窗（新人政策页签；按钮在页头与刷新并排）
  const [policyOpen, setPolicyOpen] = useState(false);
  // 已挂载不卸载（沿用 PieceworkPage 写法：切回不丢滚动位置与输入态）
  const mountedTabs = useRef<Set<string>>(new Set(['daily']));

  const handleTabChange = (key: TabKey) => {
    mountedTabs.current.add(key);
    setActiveTab(key);
  };

  return (
    <div className="flex flex-col h-full bg-background">
      <PageHeader
        title="产能数据"
        subtitle="按日录入采收 → 自动生成采菇工工资（口径同 Excel 11 月汇总表）"
        deptLabel="双孢菇生产部"
        badge={
          isReadOnlyMode ? (
            <span className="text-2xs px-1.5 py-0.5 rounded bg-white/20 text-white">只读</span>
          ) : undefined
        }
        tone="brand"
        tabs={
          <div className="flex items-center gap-1">
            {TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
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
        }
        refresh={
          <div className="flex items-center gap-2">
            {activeTab === 'newhire' ? (
              <button
                type="button"
                onClick={() => setPolicyOpen(true)}
                className="h-8 px-3 text-xs rounded-md border border-white/40 bg-white/10 text-white hover:bg-white/20"
              >
                政策设置
              </button>
            ) : null}
            <ModuleRefreshButton moduleLabel="产能数据" onRefresh={refresh} />
          </div>
        }
        meta={
          <div className="flex items-center gap-2">
            <span className="text-2xs text-white/70">月份</span>
            <MonthPicker value={data.month} onChange={data.setMonth} />
          </div>
        }
      />

      <div className="flex-1 overflow-hidden">
        {TABS.map((tab) => {
          if (!mountedTabs.current.has(tab.key)) return null;
          const isActive = activeTab === tab.key;
          return (
            <div
              key={tab.key}
              style={{ display: isActive ? 'block' : 'none' }}
              className="h-full overflow-hidden"
            >
              {tab.key === 'daily' && <DailyHarvest data={data} tick={tick} />}
              {tab.key === 'wage' && <WorkerWage data={data} tick={tick} />}
              {tab.key === 'attendance' && <AttendanceMatrix data={data} tick={tick} />}
              {tab.key === 'newhire' && (
                <NewHirePolicy data={data} tick={tick} settingsOpen={policyOpen} onSettingsOpenChange={setPolicyOpen} />
              )}
              {tab.key === 'warehouse' && <WarehouseCheck data={data} tick={tick} />}
              {tab.key === 'params' && <ParamsAndGroups data={data} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}
