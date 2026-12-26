/**
 * 数字化管理（独立页面，2026-09-21 迭代）
 *
 * 原「数字化一览」区块自生产监测看板整体迁出为独立导航页（路由 digital-manage，
 * 导航项位于「监测看板」之后）。三页签结构与功能不变（复用 DigitalOverviewSection）：
 *   ① 生育室管理（RoomCardsSection） ② 每日生产 ③ 人工成本。
 *
 * 数据口径：
 *   - 快照取数走共享 Hook services/monitorSnapshot.useMonitorSnapshot（与监测看板
 *     同一实现：编辑者本地打包 / 只读角色 ro_cache 桥接），不复制逻辑；
 *   - 本页时间选择自建（默认本月、月粒度），不随监测看板的月份选择变化；
 *   - 权限门控复用 production-monitor / stage-production 既有 area 口径（最小侵入，
 *     不新增 areaKey）：editable = canEdit('production-monitor') || canEdit('stage-production')。
 *
 * UI：农业科技风只作用于本页页头/页签/容器框架——深绿→翠绿渐变页头 + 科技网格/
 * 叶片点缀；内部色块均使用语义 token（bg-card / border-border 等）+ 绿色强调色，
 * 明暗主题均兼容。
 */

import { useMemo, useState } from 'react';
import { Sprout, Leaf, Cpu, RotateCw, Clock, Upload } from 'lucide-react';
import { usePermission } from '@/hooks/usePermission';
import DigitalOverviewSection from '@/pages/ProductionMonitorPage/sections/DigitalOverviewSection';
import { useMonitorSnapshot } from '@/services/monitorSnapshot';
import { ModuleRefreshButton } from '@/components/ModuleRefreshButton';
import { useModuleRefresh } from '@/hooks/useModuleRefresh';

/** 本页时间状态：仅月粒度（页签②③按整月展示，与原看板月模式一致） */
function currentMonthKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export default function DigitalManagementPage() {
  const { canEdit } = usePermission();
  // 快照：与监测看板共用同一份共享 Hook（勿在本页复制桥接/打包逻辑）
  const {
    snapshot,
    useBridge,
    refreshBridge,
    bridgeLoading,
    fetchedAtLabel,
    uploadedAtLabel,
    bridgePayloadMissing,
  } = useMonitorSnapshot();

  // 编辑权与原数字化一览挂载点一致（不新增 areaKey，最小侵入）
  const editable = canEdit('production-monitor') || canEdit('stage-production');

  // 本页自建时间选择：默认本月、月粒度，不随监测看板月份选择变化
  const [month, setMonth] = useState<string>(currentMonthKey);
  /**
   * 模块级刷新：按当前所选月份的内存记录重算本页三块派生结果
   * （生育室卡的月度汇总、每日生产合计、人工成本分摊）。
   * 只触发一次重算渲染，不写回、不上传、不改任何录入数据；
   * 与右上角「刷新」的区别：那个是去云端取最新快照，这里只做本地重算。
   */
  const { refresh: handleModuleRefresh } = useModuleRefresh();
  const selectedPeriod = useMemo(
    () => ({ month, day: null as string | null, granularity: 'month' as const }),
    [month],
  );

  return (
    <div className="flex flex-col h-full bg-background overflow-hidden">
      {/* ===== 农业科技风页头：深绿→翠绿渐变 + 科技网格 + 叶片点缀 ===== */}
      <div className="shrink-0 relative overflow-hidden border-b border-border page-header-brand">
        {/* 科技网格点缀（白色细网格，低透明度不干扰内容） */}
        <div
          aria-hidden
          className="absolute inset-0 opacity-[0.12] pointer-events-none"
          style={{
            backgroundImage:
              'linear-gradient(rgba(255,255,255,0.9) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.9) 1px, transparent 1px)',
            backgroundSize: '28px 28px',
          }}
        />
        {/* 叶脉/科技元素装饰图标（仅装饰，pointer-events-none） */}
        <Leaf aria-hidden className="absolute -right-2 -top-3 size-24 text-white/10 rotate-45 pointer-events-none" />
        <Cpu aria-hidden className="absolute right-24 top-2 size-10 text-white/10 -rotate-12 pointer-events-none" />

        <div className="relative px-4 py-3 flex items-center gap-4 flex-wrap">
          <div className="flex items-center gap-2">
            <Sprout className="size-5 text-white" />
            <h3 className="text-lg font-semibold text-white leading-tight">数字化管理</h3>
            <span className="text-xs text-white/90 bg-white/15 px-2 py-0.5 rounded backdrop-blur-sm">
              生育室 · 生产 · 成本
            </span>
          </div>

          <div className="flex items-center gap-2 ml-auto flex-wrap">
            {useBridge && (
              <>
                {fetchedAtLabel && (
                  <span
                    className="flex items-center gap-1 text-xs text-white/90 bg-white/10 border border-white/25 px-2 py-1 rounded backdrop-blur-sm"
                    title="只读快照数据截至时间"
                  >
                    <Clock className="size-3" />
                    数据截至 {fetchedAtLabel}
                  </span>
                )}
                {uploadedAtLabel && (
                  <span
                    className="flex items-center gap-1 text-xs text-white/90 bg-white/10 border border-white/25 px-2 py-1 rounded backdrop-blur-sm shrink-0"
                    title="文员客户端最近一次上传快照时间"
                  >
                    <Upload className="size-3" />
                    文员上传 {uploadedAtLabel}
                  </span>
                )}
                <button
                  onClick={() => { void refreshBridge(); }}
                  disabled={bridgeLoading}
                  className="flex items-center gap-1 h-8 px-2.5 text-xs rounded-md border border-white/30 bg-white/10 text-white hover:bg-white/20 backdrop-blur-sm transition-colors disabled:opacity-50"
                  title="获取最新查阅数据（鹿茸菇阶段计件）"
                >
                  <RotateCw className={`size-3.5 ${bridgeLoading ? 'animate-spin' : ''}`} />
                  刷新
                </button>
              </>
            )}
            {/* 模块级刷新：只按当前内存记录重算本页派生结果（不取云、不写库、不上传）。
                放在 bridge 条件之外，保证任何角色/环境下都有这个入口。 */}
            <ModuleRefreshButton
              moduleLabel="数字化管理"
              onRefresh={handleModuleRefresh}
              className="border-white/30 bg-white/10 text-white hover:bg-white/20 backdrop-blur-sm"
              title="按当前内存记录重算本页派生结果（不取云、不写库、不上传）"
            />
            {/* 本页自建月份选择（月粒度；不影响监测看板的时间状态） */}
            <input
              type="month"
              value={month}
              onChange={(e) => { if (e.target.value) setMonth(e.target.value); }}
              className="h-8 px-2 text-xs rounded-md border border-white/30 bg-white/90 text-success focus:outline-none focus:ring-2 focus:ring-white/50"
              title="选择月份（每日生产 / 人工成本页签按所选月份展示）"
            />
          </div>
        </div>
      </div>

      {/* ===== 主内容区（语义 token 容器，明暗主题兼容） ===== */}
      <div className="flex-1 overflow-auto p-4 space-y-6">
        {/* 桥接数据缺失时显式提示（口径与监测看板一致，不静默降级） */}
        {bridgePayloadMissing && (
          <div className="text-xs bg-warning/10 text-warning border border-warning/25 rounded-md px-3 py-2">
            ⚠ 尚未获取到鹿茸菇生产文员的阶段计件记录（快照中该部分为空）
            ，请点击右上角「刷新」重新获取；若仍为空，请文员账号登录新版后执行一次「上传数据」。
          </div>
        )}

        {/* 三页签功能区（生育室管理 / 每日生产 / 人工成本），结构与功能与原挂载一致 */}
        <DigitalOverviewSection
          selectedPeriod={selectedPeriod}
          snapshot={snapshot}
          editable={editable}
        />

        {/* 数据来源说明 */}
        <section className="text-xs text-muted-foreground bg-muted/30 rounded-lg p-3">
          <p>说明：本页为数字化管理页面，生育室管理卡数据由有编辑权限的角色录入；每日生产 / 人工成本随上方所选月份展示。</p>
          <p className="mt-1">只读角色看到的是文员端最近一次上传的数据快照，如需修改数据请前往对应功能模块操作。</p>
        </section>
      </div>
    </div>
  );
}
