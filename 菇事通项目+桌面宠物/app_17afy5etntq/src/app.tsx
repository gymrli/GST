import { Suspense, lazy, useEffect, useState, type ReactNode } from 'react';
import { Routes, Route, Navigate, useNavigate, useLocation } from "react-router-dom";
import { Toaster } from 'sonner';
import { Layout, BsmDataProvider, useAppData } from "@/components/Layout";
import RouteErrorBoundary from '@/components/RouteErrorBoundary';
import { startVersionCheck } from '@/services/versionCheck';
import MaintenancePage from '@/pages/MaintenancePage/MaintenancePage';
import { useServerStatus } from '@/hooks/useServerStatus';
import { Loader2 } from 'lucide-react';
import { RouteTransition } from '@/components/RouteTransition';
import KeepAliveRoutes, { type IKeepAlivePage } from '@/components/KeepAliveRoutes';
import { useAppServiceInit } from '@/services/appInit';
import { handleTokenFromUrl, getCurrentUser } from '@/services/authService';
import { flushPendingUserData, switchUserReset } from '@/services/userDataReset';
import { initUserStorage } from '@/services/userStorageManager';
import { logLogin, syncOperationsOnLogin } from '@/services/operationLog';
import { isMobileDevice, getMobileAppUrl } from '@/lib/deviceDetect';
import { isElectron } from '@/lib/platform';
import {
  PersonnelPageSkeleton,
  AttendancePageSkeleton,
  BsmPersonnelPageSkeleton,
  BsmAttendancePageSkeleton,
  PieceworkPageSkeleton,
  StageProductionPageSkeleton,
  DashboardPageSkeleton,
  ExcelFunctionsPageSkeleton,
  TalentPoolSkeleton,
  EmployeeManagementSkeleton,
} from '@/components/skeletons';

/* SafeRoute 为统一路由容器（错误边界 + 懒加载骨架），在所有 Route 上复用属预期设计 */
/* eslint-disable @lark-apaas/no-duplicate-route-component */

/**
 * 空闲预加载（2026-12-19 性能优化）
 * 首屏稳定后，趁空闲逐个把各功能页面的代码块提前加载并解析完，
 * 第一次点菜单切页时就不用再等分块下载/解析（桌面端读本地文件解析、网页端下载都受益）。
 * 只加载页面模块、不挂载组件，所以不会触发任何数据加载或计算；每次只加载一个，不抢首屏资源。
 */
const PRELOAD_PAGE_MODULES: Array<() => Promise<unknown>> = [
  () => import('@/pages/AttendancePage/AttendancePage'),
  () => import('@/pages/PieceworkPage/PieceworkPage'),
  () => import('@/pages/BsmPieceworkPage/BsmPieceworkPage'),
  () => import('@/pages/PersonnelPage/PersonnelPage'),
  () => import('@/pages/TotalWagePage/TotalWagePage'),
  () => import('@/pages/DashboardPage/DashboardPage'),
  () => import('@/pages/PurchasePage/PurchasePage'),
  () => import('@/pages/StageProductionPage/StageProductionPage'),
  () => import('@/pages/ProductionMonitorPage/ProductionMonitorPage'),
  () => import('@/pages/HRMPage/EmployeeManagement'),
  () => import('@/pages/HRMPage/TalentPool'),
  () => import('@/pages/ProjectLabPage/ProjectLabPage'),
  () => import('@/pages/DigitalManagementPage'),
  () => import('@/pages/OpinionBoxPage/OpinionBoxPage'),
  () => import('@/pages/SettingsPage/SettingsPage'),
  () => import('@/pages/CompanyNoticePage/CompanyNoticePage'),
  () => import('@/pages/AiAssistantPage/AiAssistantPage'),
  () => import('@/pages/AttendanceRewardPage/AttendanceRewardPage'),
];

let pagePreloadStarted = false;
function preloadMainPagesInIdle(): void {
  if (pagePreloadStarted || typeof window === 'undefined') return;
  pagePreloadStarted = true;
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  const scheduleIdle = (cb: () => void) => {
    if (typeof w.requestIdleCallback === 'function') w.requestIdleCallback(cb, { timeout: 3000 });
    else setTimeout(cb, 300);
  };
  let i = 0;
  const step = () => {
    if (i >= PRELOAD_PAGE_MODULES.length) return;
    const loader = PRELOAD_PAGE_MODULES[i++];
    Promise.resolve()
      .then(loader)
      .catch(() => {})
      .finally(() => {
        // 每个之间留点空档，避免连续占用主线程
        setTimeout(() => scheduleIdle(step), 250);
      });
  };
  // 首屏彻底稳定后再开始（避免和启动时的接口请求 / 本地数据读取抢资源）
  setTimeout(() => scheduleIdle(step), 2500);
}

const NotFoundPage = lazy(() => import('@/pages/NotFoundPage/NotFoundPage'));
const PersonnelPage = lazy(() => import('@/pages/PersonnelPage/PersonnelPage'));
const AttendancePage = lazy(() => import('@/pages/AttendancePage/AttendancePage'));
const PieceworkPage = lazy(() => import('@/pages/PieceworkPage/PieceworkPage'));
// 2026-12-27 新增：双孢菇生产部专属「产能数据」（采菇工计件工资，口径同 Excel 11 月汇总表）
const BsmPieceworkPage = lazy(() => import('@/pages/BsmPieceworkPage/BsmPieceworkPage'));
const StageProductionPage = lazy(() => import('@/pages/StageProductionPage/StageProductionPage'));
const ExcelFunctionsPage = lazy(() => import('@/pages/ExcelFunctionsPage/ExcelFunctionsPage'));
const DashboardPage = lazy(() => import('@/pages/DashboardPage/DashboardPage'));
const TalentPoolPage = lazy(() => import('@/pages/HRMPage/TalentPool'));
const EmployeeManagementPage = lazy(() => import('@/pages/HRMPage/EmployeeManagement'));
const DingTalkCallbackPage = lazy(() => import('@/pages/DingTalkCallbackPage'));
const ProductionMonitorPage = lazy(() => import('@/pages/ProductionMonitorPage/ProductionMonitorPage'));
const DigitalManagementPage = lazy(() => import('@/pages/DigitalManagementPage'));
const OpinionBoxPage = lazy(() => import('@/pages/OpinionBoxPage/OpinionBoxPage'));
const ProjectLabPage = lazy(() => import('@/pages/ProjectLabPage/ProjectLabPage'));
const TotalWagePage = lazy(() => import('@/pages/TotalWagePage/TotalWagePage'));
const PurchasePage = lazy(() => import('@/pages/PurchasePage/PurchasePage'));
// 2026-12-07 新增：设置 / 企业通知
const SettingsPage = lazy(() => import('@/pages/SettingsPage/SettingsPage'));
const CompanyNoticePage = lazy(() => import('@/pages/CompanyNoticePage/CompanyNoticePage'));
// 2026-12-20 新增二级功能模块：AI 助手对话页
const AiAssistantPage = lazy(() => import('@/pages/AiAssistantPage/AiAssistantPage'));
// 2026-12-21 新增二级功能模块：满勤评优（满勤绩效 + 优秀员工评选）
const AttendanceRewardPage = lazy(() => import('@/pages/AttendanceRewardPage/AttendanceRewardPage'));
// 独立悬浮窗口页面（人员出勤查询 / 待完成任务备忘录）：桌面端以系统级窗口打开，
// 故必须挂在 Layout 之外——不带侧边栏与主界面外壳
const AttendanceQueryWindowPage = lazy(() => import('@/pages/FloatWindowPage/AttendanceQueryWindowPage'));
const TaskMemoWindowPage = lazy(() => import('@/pages/FloatWindowPage/TaskMemoWindowPage'));
// 2026-12-12：双孢菇生产部的同款独立窗口（人员出勤查询 / 任务备忘录）
const BsmAttendanceQueryWindowPage = lazy(() => import('@/pages/FloatWindowPage/BsmAttendanceQueryWindowPage'));
const BsmTaskMemoWindowPage = lazy(() => import('@/pages/FloatWindowPage/BsmTaskMemoWindowPage'));
const AiAssistantWindowPage = lazy(() => import('@/pages/FloatWindowPage/AiAssistantWindowPage'));

function PageLoading() {
  return (
    <div className="flex items-center justify-center h-full">
      <div className="text-center space-y-3">
        <Loader2 className="mx-auto size-6 text-primary animate-spin" />
        <p className="text-sm text-muted-foreground">正在打开页面...</p>
      </div>
    </div>
  );
}

/**
 * 远程登录 token 处理 Hook
 *
 * 处理远程服务器登录后重定向到本地客户端的场景：
 *   远程登录 → redirect_to: http://100.71.118.3:5173/#/excel-functions?token=xxx
 *   本地客户端加载 → 提取 URL 中的 token → 验证 → 持久化会话 → 跳转 excel-functions
 *
 * 同时处理已登录用户的欢迎跳转：
 *   - 未指定路径（根路径）且有登录会话 → 跳转 excel-functions（保留操作记录的入口页）
 */
function useRemoteTokenHandler() {
  const navigate = useNavigate();
  const location = useLocation();
  const [handled, setHandled] = useState(false);

  useEffect(() => {
    if (handled) return;

    const handleToken = async () => {
      // 检查 URL 中是否携带 token（远程登录重定向）
      const hash = window.location.hash || '';
      const hasTokenInUrl = hash.includes('token=');

      if (hasTokenInUrl) {
        // 切换用户保护：本地数据按用户隔离，若与上个登录用户不同，先清理旧用户残留再进入，
        // 避免新用户看到旧用户数据。注意：数据传输为手动模式，此处不会自动上传；
        // flushPendingUserData 仅为兼容保留的空实现。
        const prevUser = getCurrentUser();
        if (prevUser) {
          await flushPendingUserData().catch(() => {});
        }
        // 验证 token 并持久化会话
        const user = await handleTokenFromUrl();
        if (user) {
          if (prevUser && prevUser.id !== user.id) {
            // 用户已变更：清空旧用户本地数据并重载（会话保留，重载后以新用户身份进入）
            await switchUserReset();
            return;
          }
          // 记录登录操作日志（便于跨设备同步识别）
          logLogin();
          // 登录后从服务器拉取用户的历史操作记录（双向同步）
          syncOperationsOnLogin().catch(() => {});
          // 跳转到 excel-functions 页面（保留操作记录的入口页）
          navigate('/excel-functions', { replace: true });
        }
        setHandled(true);
        return;
      }

      // 检查当前是否在根路径且已登录 → 跳转 excel-functions
      const isRootPath = location.pathname === '/' || location.pathname === '';
      const currentUser = getCurrentUser();
      if (isRootPath && currentUser) {
        navigate('/excel-functions', { replace: true });
      }

      setHandled(true);
    };

    handleToken().catch(() => setHandled(true));
  }, [handled, navigate, location.pathname]);

  return { handled };
}

export default function App() {
  const inElectron = isElectron();

  // Web 环境下：移动设备自动跳转到移动端前端
  // 登录成功后若从根路径登录页跳转至 PC 端，此处会再次识别并导向移动端
  if (!inElectron && isMobileDevice()) {
    window.location.assign(getMobileAppUrl());
    return null;
  }

  // Electron 桌面端直接渲染主界面，避免在 App 层和 Layout 层重复做服务器状态探测。
  // Web 环境仍保留服务器检测和维护页。
  if (inElectron) {
    return <AppRoutes />;
  }

  return <WebAppGate />;
}

function WebAppGate() {
  const { isRunning, isChecking } = useServerStatus();

  // Web 环境下，正在探测服务器状态时显示加载页面
  if (isChecking) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-gradient-to-br from-muted to-muted gap-4">
        <Loader2 className="size-8 text-primary animate-spin" />
        <p className="text-sm text-muted-foreground">正在检测服务器状态...</p>
      </div>
    );
  }

  // Web 环境下，服务器未启动时显示完整的维护页面（无侧边栏）
  if (!isRunning) {
    return <MaintenancePage />;
  }

  return <AppRoutes />;
}

/**
 * 产能数据路由分派（2026-12-27）
 *
 * 侧边栏「双孢菇生产部 → 产能数据」的 key 仍是 `piecework`（权限 area 不变），
 * 但双孢菇的产能口径与鹿茸菇完全不同（采菇工 × 品种 × 日），故按 department 分派：
 *   - 'bsm' → 双孢菇专属 `BsmPieceworkPage`（口径同 Excel 11 月汇总表）
 *   - 'lr'  → 原 `PieceworkPage`（鹿茸菇，行为零改动）
 */
function PieceworkDepartmentDispatch() {
  const { department } = useAppData();
  return department === 'bsm' ? <BsmPieceworkPage /> : <PieceworkPage />;
}

/**
 * 主界面页面表（2026-11-06 Keep-Alive）
 *
 * 必须定义在**模块级**：元素引用保持稳定，`KeepAliveRoutes` 内部缓存才能跨路由存活；
 * 若写在 AppRoutes 里每次渲染都会重建元素，缓存页会被误判为新元素而重新挂载。
 */
const MAIN_PAGES: IKeepAlivePage[] = [
  {
    path: 'personnel',
    element: <SafeRoute fallback={<PersonnelPageSkeleton />}><PersonnelPage /></SafeRoute>,
  },
  {
    path: 'attendance',
    element: <SafeRoute fallback={<AttendancePageSkeleton />}><AttendancePage /></SafeRoute>,
  },
  {
    path: 'bsm-personnel',
    element: <SafeRoute fallback={<BsmPersonnelPageSkeleton />}><BsmDataProvider><PersonnelPage /></BsmDataProvider></SafeRoute>,
  },
  {
    path: 'bsm-attendance',
    element: <SafeRoute fallback={<BsmAttendancePageSkeleton />}><BsmDataProvider><AttendancePage /></BsmDataProvider></SafeRoute>,
  },
  {
    path: 'piecework',
    // 2026-12-27：按部门分派（bsm → 双孢菇产能数据；lr → 原鹿茸菇产能数据页）
    element: <SafeRoute fallback={<PieceworkPageSkeleton />}><BsmDataProvider><PieceworkDepartmentDispatch /></BsmDataProvider></SafeRoute>,
  },
  {
    path: 'stage-production',
    element: <SafeRoute fallback={<StageProductionPageSkeleton />}><StageProductionPage /></SafeRoute>,
  },
  {
    // 2026-12-21 新增二级功能模块：满勤评优
    path: 'attendance-reward',
    element: <SafeRoute fallback={<PageLoading />}><AttendanceRewardPage /></SafeRoute>,
  },
  {
    path: 'dashboard',
    element: <SafeRoute fallback={<DashboardPageSkeleton />}><DashboardPage /></SafeRoute>,
  },
  {
    path: 'excel-functions',
    element: <SafeRoute fallback={<ExcelFunctionsPageSkeleton />}><ExcelFunctionsPage /></SafeRoute>,
  },
  {
    path: 'hrm-talent',
    element: <SafeRoute fallback={<TalentPoolSkeleton />}><TalentPoolPage /></SafeRoute>,
  },
  {
    path: 'hrm-employee',
    element: <SafeRoute fallback={<EmployeeManagementSkeleton />}><EmployeeManagementPage /></SafeRoute>,
  },
  {
    path: 'production-monitor',
    element: <SafeRoute fallback={<PageLoading />}><ProductionMonitorPage /></SafeRoute>,
  },
  {
    path: 'digital-manage',
    element: <SafeRoute fallback={<PageLoading />}><DigitalManagementPage /></SafeRoute>,
  },
  {
    path: 'opinion-box',
    element: <SafeRoute fallback={<PageLoading />}><OpinionBoxPage /></SafeRoute>,
  },
  {
    path: 'total-wage',
    element: <SafeRoute fallback={<PageLoading />}><TotalWagePage /></SafeRoute>,
  },
  {
    path: 'project-lab',
    element: <SafeRoute fallback={<PageLoading />}><ProjectLabPage /></SafeRoute>,
  },
  {
    // 2026-12-06 新增一级功能模块：耗材申购
    path: 'purchase',
    element: <SafeRoute fallback={<PageLoading />}><PurchasePage /></SafeRoute>,
  },
  {
    // 2026-12-07 新增：企业通知 / 设置
    path: 'company-notice',
    element: <SafeRoute fallback={<PageLoading />}><CompanyNoticePage /></SafeRoute>,
  },
  {
    path: 'settings',
    element: <SafeRoute fallback={<PageLoading />}><SettingsPage /></SafeRoute>,
  },
  {
    // 2026-12-20 新增二级功能模块：AI 助手（多轮对话，密钥按账号加密保存）
    path: 'ai-assistant',
    element: <SafeRoute fallback={<PageLoading />}><AiAssistantPage /></SafeRoute>,
  },
];

/** 一次性页面（离开即卸载，不保留现场）：钉钉回调 */
const EXTRA_PAGES: IKeepAlivePage[] = [
  {
    path: 'callback/dingtalk',
    element: <SafeRoute fallback={<PageLoading />}><DingTalkCallbackPage /></SafeRoute>,
  },
];

/**
 * 用户存储初始化（幂等）
 *
 * 原实现直接在组件函数体里调用 initUserStorage()，每次渲染都会执行一次
 * 存储命名空间切换。这里用模块级闸门保证「整个进程只初始化一次」，
 * 同时保留「先于任何业务数据读取」的时序要求（仍在首帧渲染期间执行）。
 */
let userStorageInitialized = false;
function ensureUserStorageInitialized(): void {
  if (userStorageInitialized) return;
  userStorageInitialized = true;
  initUserStorage();
}

function AppRoutes() {
  // 用户存储初始化：按当前会话把 IndexedDB/localStorage 切到对应用户的独立空间
  // （必须先于任何业务数据读取执行，保证登录用户读到自己的本地数据）
  ensureUserStorageInitialized();
  // 启动全局服务：离线队列定时同步、运算缓存断点续传
  useAppServiceInit();
  // 处理远程登录后 URL 中的 token，并跳转到 excel-functions 页面
  useRemoteTokenHandler();
  // 版本漂移检测：页面停留期间服务器发布新版本时提示刷新（避免懒加载分块 404 白屏）
  useEffect(() => {
    startVersionCheck();
    preloadMainPagesInIdle();
  }, []);
  // 已登录用户默认进入 excel-functions（保留操作记录的入口页），未登录进入 personnel
  const indexRedirect = getCurrentUser() ? '/excel-functions' : '/personnel';
  return (
    <RouteTransition>
      {/* 全局 toast 容器（sonner）：此前从未挂载，所有 toast 提示均不可见，现统一挂载于路由根部 */}
      <Toaster
        position="top-center"
        theme="light"
        richColors
        closeButton
        style={{ zIndex: 9999 }}
      />
      <Routes>
      <Route element={<Layout />}>
        <Route index element={<Navigate to={indexRedirect} replace />} />
        {/* 2026-11-06：主界面所有页面收进单一 catch-all 路由，由 KeepAliveRoutes 统一挂载，
            **切页只切显示、不卸载** → 查询条件 / 搜索词 / 日期 / Tab / 滚动位置全部保留。 */}
        <Route path="*" element={
          <KeepAliveRoutes
            pages={MAIN_PAGES}
            extras={EXTRA_PAGES}
            indexRedirect={indexRedirect}
            /* 2026-12-19：缓存上限从 8 提到 20（覆盖全部功能页），
               避免切过 8 个菜单后最早打开的页面被淘汰、再切回来又要重新加载计算 */
            maxCached={20}
            notFound={<SafeRoute fallback={<PageLoading />}><NotFoundPage /></SafeRoute>}
          />
        } />
      </Route>

      {/* 独立窗口路由（无 Layout 外壳）：仅由 Electron 独立窗口 / 浏览器标签直开进入。
          桌面端从左侧「鹿茸菇生产部」菜单打开时走主进程新建窗口，不经过这里的主界面导航。 */}
      <Route path="float/attendance-query" element={
        <SafeRoute fallback={<PageLoading />}>
          <AttendanceQueryWindowPage />
        </SafeRoute>
      } />
      <Route path="float/task-memo" element={
        <SafeRoute fallback={<PageLoading />}>
          <TaskMemoWindowPage />
        </SafeRoute>
      } />
      {/* 2026-12-12：双孢菇生产部复刻的两个独立窗口（数据与鹿茸菇完全隔离） */}
      <Route path="float/bsm-attendance-query" element={
        <SafeRoute fallback={<PageLoading />}>
          <BsmAttendanceQueryWindowPage />
        </SafeRoute>
      } />
      <Route path="float/bsm-task-memo" element={
        <SafeRoute fallback={<PageLoading />}>
          <BsmTaskMemoWindowPage />
        </SafeRoute>
      } />
      {/* 2026-12-24：AI 助手独立悬浮窗（程序窗体之外的系统窗口） */}
      <Route path="float/ai-assistant" element={
        <SafeRoute fallback={<PageLoading />}>
          <AiAssistantWindowPage />
        </SafeRoute>
      } />
    </Routes>
    </RouteTransition>
  );
}

/** 路由容器：错误边界（防白屏/分块失效自动刷新） + Suspense 懒加载骨架屏 */
function SafeRoute({ fallback, children }: { fallback: ReactNode; children: ReactNode }) {
  return (
    <RouteErrorBoundary>
      <Suspense fallback={fallback}>
        {children}
      </Suspense>
    </RouteErrorBoundary>
  );
}
