import { useState, useEffect, useRef, createContext, useContext, useCallback, useMemo, lazy, Suspense, Fragment, type PointerEvent as ReactPointerEvent } from 'react';
import { Outlet, useNavigate, useLocation } from 'react-router-dom';
// 使用相对路径（避免 moduleResolution bundler 下 @/assets/*.png 类型声明失效）
import logoIcon from '../assets/logo.png';
import lrMushroomIcon from '../assets/lr-mushroom-icon.png';
import bsmMushroomIcon from '../assets/bsm-mushroom-icon.png';
import hrmIcon from '../assets/hrm-icon.jpg';
import {
  Users,
  CalendarCheck,
  Calculator,
  LayoutDashboard,
  TableProperties,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  HelpCircle,
  Info,
  LogIn,
  ShieldCheck,
  Server,
  Wrench,
  RefreshCw,
  Monitor,
  Factory,
  UserCircle,
  Activity,
  UploadCloud,
  CloudDownload,
  Sprout,
  Package,
  Database,
  CalendarSearch,
  ClipboardList,
  FlaskConical,
  Inbox,
  ShoppingCart,
  Megaphone,
  HardHat,
  GripVertical,
  X,
  Sparkles,
  Award,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { isElectron } from '@/lib/platform';
import AiFloatingAssistant from '@/components/ai/AiFloatingAssistant';
import {
  DEFAULT_MUSHROOM_CONFIG,
  DEFAULT_SHIFT_CONFIG,
  DEFAULT_ROOM_PRODUCTION_CONFIG,
  DEFAULT_NUMBER_CONFIG,
  migratePieceworkRecord,
  migrateMushroomConfig,
  migrateShiftConfig,
  migrateRoomProductionConfig,
  migrateNumberConfig,
  type IEmployee,
  type IAttendanceRecord,
  type IPieceworkRecord,
  type IMushroomConfig,
  type IShiftConfig,
  type IRoomProductionConfig,
  type INumberConfig,
  type IWarehouseRoomPair,
  normalizeEmployeeList,
} from '@/data/personnel';
import { Button } from '@/components/ui/button';
import { refreshAgesFromIdCard } from '@/data/hrmService';
// 2026-11-06：帮助 / 关于 / 下载客户端 / 反馈按钮 改为同步导入。
// 这四个都是侧边栏常驻入口的小弹窗（合计 < 45KB），走懒加载的唯一收益是首屏小几十 KB，
// 代价却是「页面停留期间发布新版本 → 旧 index 引用的分包 hash 已被删除 → 点『关于』404」。
// 同步打进主包后，这类弹窗不会再出现加载失败。
import HelpDialog from '@/components/HelpDialog';
import { ConfirmDialogHost } from '@/components/ConfirmDialog';
import { CommandPalette, openCommandPalette } from '@/components/CommandPalette';
import NavOrderDialog from '@/components/NavOrderDialog';
import { loadNavOrder, saveNavOrder, clearNavOrder, sortByNavOrder, sortGroupsByNavOrder, type NavOrderState } from '@/services/navOrder';
import { useDataRestoreListener } from '@/hooks/useDataRestoreListener';
import AboutDialog from '@/components/AboutDialog';
import DownloadClientDialog from '@/components/DownloadClientDialog';
import OpsViewBar from '@/components/ops/OpsViewBar';
import FullBackupDialog from '@/components/FullBackupDialog';
import { isFullBackupAccount } from '@/services/opsView';
// 2026-12-20：AI 助手作为二级功能模块（独立页面 /ai-assistant），入口固定显示在 HRM管理 分组下方
const LoginDialog = lazy(async () => {
  const m = await import('@/components/LoginDialog');
  return { default: m.LoginDialog };
});
const ServerManageDialog = lazy(() => import('@/components/ServerManageDialog'));
const AttendanceConflictDialog = lazy(() => import('@/components/AttendanceConflictDialog'));
const ThemeDialog = lazy(() => import('@/components/ThemeDialog'));
import { loadTheme, applyTheme } from '@/services/themeService';
import { useServerStatus } from '@/hooks/useServerStatus';
import { toast } from 'sonner';
import { PIECEWORK_STORAGE_ERROR_EVENT } from '@/data/stagePiecework';
import { initLogCollector, stopLogCollector } from '@/services/logCollector';
import { getStorageAdapter, type StorageAdapter } from '@/services/storageAdapter';
import { useDebouncedStorage } from '@/hooks/useDebouncedStorage';
import { DATA_UPDATED_EVENT } from '@/services/incrementalSyncService';
// 2026-11-25：改完考勤/计件后自动上传（90s 防抖），手机端不用再等文员手动点「上传数据」
import { markDataChanged } from '@/services/changeAutoUpload';
// 上传弹窗展示「目标服务器」：必须跟随运行时实际生效的通道，不能写死公网域名
import { getServerDisplayAddress } from '@/services/serverApi';
import { useRoutePreload } from '@/hooks/useRoutePreload';
import { usePanelCatalog } from '@/hooks/usePanelCatalog';
import { useReadonlyUiGuard } from '@/hooks/useReadonlyUiGuard';
import { isWriteBlocked, notifyBlockedWrite } from '@/services/readonlyMode';
import { hasGroupPermission, hasAreaPermission, parseRole, getRoleLabel, type NavGroupId } from '@/services/rolePermissions';
import {
  getCurrentUser,
  refreshSessionUser,
  logout as authLogout,
  readRawSession,
  getSessionValidityState,
  getSessionExpiredMs,
  SESSION_GRACE_MS,
  type UserInfo,
} from '@/services/authService';
import { getNetStatus, subscribeNetStatus, useNetStatus } from '@/services/netStatus';
import OfflineBanner from '@/components/OfflineBanner';
const BackupExportImportDialog = lazy(() => import('@/components/BackupExportImportDialog'));
// 应用内悬浮窗宿主（Web 端 / 桌面端独立窗口不可用时的兜底形态）
const FloatingFeatureHost = lazy(() => import('@/components/float/FloatingFeatureHost'));
import { openFloatFeature, isFloatFeatureKey, type FloatFeatureKey } from '@/services/floatWindowBridge';
import { bumpDataRevision } from '@/services/dataRevision';
import { notifyUserSessionChanged } from '@/services/userSessionStore';
import { SESSION_STORAGE_KEY } from '@/services/sessionKey';
import { logoutWithReset } from '@/services/userDataReset';
import {
  uploadAllUserData,
  downloadAllUserData,
  checkPublicServerHealth,
  fetchReadonlyDataForRole,
  detectUnsyncedChanges,
  type UploadProgress,
  type DownloadProgress,
  type UploadRiskReport,
} from '@/services/userDataBackup';
import {
  isReadonlyRole,
  currentBridgeRole,
  useReadonlyBridgeAutoFetch,
} from '@/services/readonlyDataBridge';

// 从独立文件导入并重新导出，避免 HMR 时 Context 引用不一致
import { AppDataContext, type AppDataContextType } from '@/context/AppDataContext';
import { PersonnelContext, type PersonnelContextType } from '@/context/PersonnelContext';
import { ProductionContext, type ProductionContextType } from '@/context/ProductionContext';
import { BsmContext, type BsmContextType } from '@/context/BsmContext';
export { AppDataContext, useAppData, type AppDataContextType } from '@/context/AppDataContext';
export { usePersonnelData } from '@/context/PersonnelContext';
export { useProductionData } from '@/context/ProductionContext';
export { useBsmData } from '@/context/BsmContext';

// === 帮助/关于/登录/服务器管理/下载客户端弹窗上下文 ===
export interface DialogContextType {
  helpOpen: boolean;
  setHelpOpen: (open: boolean) => void;
  aboutOpen: boolean;
  setAboutOpen: (open: boolean) => void;
  loginOpen: boolean;
  setLoginOpen: (open: boolean) => void;
  serverManageOpen: boolean;
  setServerManageOpen: (open: boolean) => void;
  downloadClientOpen: boolean;
  setDownloadClientOpen: (open: boolean) => void;
  themeOpen: boolean;
  setThemeOpen: (open: boolean) => void;
  /** 2026-12-24：退出登录收进「设置」页，复用 Layout 的登出前未上传保护 */
  logout: () => Promise<void>;
  isLoggedIn: boolean;
}

export const DialogContext = createContext<DialogContextType>({
  helpOpen: false,
  setHelpOpen: () => {},
  aboutOpen: false,
  setAboutOpen: () => {},
  loginOpen: false,
  setLoginOpen: () => {},
  serverManageOpen: false,
  setServerManageOpen: () => {},
  downloadClientOpen: false,
  setDownloadClientOpen: () => {},
  themeOpen: false,
  setThemeOpen: () => {},
  logout: async () => {},
  isLoggedIn: false,
});

export const useDialogs = () => useContext(DialogContext);

/**
 * 轻量级网络状态指示器（netStatus 服务版本）
 *
 * 2026-XX 离线门禁改造：改用 netStatus 服务（navigator.onLine + 30s 服务端心跳），
 * 判定口径与 OfflineBanner / 离线模式一致：onLine=true 且心跳可达才算在线，
 * 防止「假在线 Wi-Fi」误导。数据传输是否成功仍以手动上传/下载的服务器返回为准。
 */
function NetworkIndicator({ sidebarCollapsed }: { sidebarCollapsed: boolean }) {
  const net = useNetStatus();

  return (
    <div className="flex items-center gap-2.5 px-2.5 py-1.5 text-xs">
      <span className={cn(
        'size-2 rounded-full shrink-0',
        net.online ? 'bg-success' : 'bg-destructive animate-pulse'
      )} />
      {!sidebarCollapsed && (
        <span className={net.online ? 'text-muted-foreground' : 'text-destructive font-medium'}>
          {net.online ? '服务器正常' : '服务器未连接'}
        </span>
      )}
    </div>
  );
}

/**
 * 「AI 助手」侧边栏入口（2026-12-20）
 *
 * 二级功能模块：点击跳转到独立页面 /ai-assistant（不再弹窗）。
 * 可见性由页面级权限 area = 'ai-assistant' 决定，服务端可单独关闭。
 */
function AiAssistantNavEntry({
  collapsed,
  active,
  onOpen,
}: {
  collapsed: boolean;
  active: boolean;
  onOpen: () => void;
}) {
  if (collapsed) {
    return (
      <div className="pt-2">
        <button
          type="button"
          data-nav-item="ai-assistant"
          onClick={onOpen}
          className={cn(
            'flex h-9 w-full items-center justify-center rounded-md transition-colors',
            active ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
          )}
          title="AI 助手：内置对话助手"
          aria-label="AI 助手"
        >
          <Sparkles className="size-4" />
        </button>
      </div>
    );
  }
  return (
    <button
      type="button"
      data-nav-item="ai-assistant"
      onClick={onOpen}
      className={cn(
        'flex w-full items-center gap-2.5 rounded-md border border-border/60 px-2.5 py-2 text-xs transition-colors',
        active ? 'bg-primary/10 text-primary font-medium' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
      )}
      title="AI 助手：内置对话助手"
    >
      <Sparkles className="size-4 shrink-0 text-primary" />
      <span className="min-w-0 flex-1 truncate text-left">AI 助手</span>
    </button>
  );
}

// === 导航配置 ===
/**
 * 导航项
 *
 * `children`（2026-12-08）：三级子项。只有「双孢菇生产部 → 数据分析 → 看板分析」
 * 这种"一级标题下再分一层"的场景用得到，父项点击只展开子项、不做路由跳转。
 */
interface INavItem {
  key: string;
  label: string;
  icon: any;
  children?: { key: string; label: string; icon: any; to?: string }[];
  /** 点击后实际跳转的地址（默认 `/<key>`），用于「生产耗材」这类带筛选参数的快捷入口 */
  to?: string;
}

const NAV_GROUPS: { groupId: NavGroupId; label: string; iconSrc?: string; items: INavItem[] }[] = [
  {
    groupId: 'lr_production',
    label: '鹿茸菇生产部',
    iconSrc: lrMushroomIcon,
    items: [
      { key: 'personnel', label: '人员信息', icon: Users },
      { key: 'attendance', label: '智能考勤', icon: CalendarCheck },
      { key: 'stage-production', label: '阶段计件', icon: Factory },
      // 2026-09-25 新增功能模块二：总工资核算
      { key: 'total-wage', label: '工资核算', icon: Calculator },
      // 2026-12-21 新增二级功能模块：满勤评优（满勤绩效 + 优秀员工评选）
      { key: 'attendance-reward', label: '满勤评优', icon: Award },
      // 2026-10-13 新增：两个「独立窗口」功能（点击直接开窗，不切换主界面路由）
      { key: 'attendance-query', label: '出勤查询', icon: CalendarSearch },
      { key: 'task-memo', label: '任务记录', icon: ClipboardList },
      /**
       * 2026-12-08（docx 最新排版）：生产监测收为二级「生产监测」，其下三级
       * 「监测看板 / 数字化管理」；企业通知同理（通知管理 / 意见管理）。
       *
       * 权限口径不变：各项 area→group 映射保持原样（production_monitor / company_notice），
       * `hasAreaPermission` 仍按原分组判定，只是显示层级变了。
       */
      {
        key: 'production-monitor-group',
        label: '生产监测',
        icon: Activity,
        children: [
          { key: 'production-monitor', label: '监测看板', icon: Activity },
          { key: 'digital-manage', label: '数字化管理', icon: Sprout },
        ],
      },
      {
        key: 'company-notice-group',
        label: '企业通知',
        icon: Megaphone,
        children: [
          { key: 'company-notice', label: '通知管理', icon: Megaphone },
          { key: 'opinion-box', label: '意见管理', icon: Inbox },
        ],
      },
      // 2026-12-08：原一级模块「生产申购计划」并入鹿茸菇生产部，作为二级功能模块。
      // 2026-12-15：移除「生产耗材 / 劳保耗材」两个带 act=export 的导出快捷入口，
      // 仅保留「申购计划」（打印/导出统一在申购计划页面内操作，避免侧边栏一点就弹导出）。
      {
        key: 'purchase-group',
        label: '生产申购计划',
        icon: ShoppingCart,
        children: [
          { key: 'purchase', label: '申购计划', icon: ShoppingCart },
        ],
      },
    ],
  },
  {
    groupId: 'bsm_production',
    label: '双孢菇生产部',
    iconSrc: bsmMushroomIcon,
    items: [
      { key: 'bsm-personnel', label: '人员信息', icon: Users },
      { key: 'bsm-attendance', label: '智能考勤', icon: CalendarCheck },
      // 2026-12-12：复刻鹿茸菇的「出勤查询 / 任务记录」两个独立窗口功能。
      // 面板组件同一套，数据源与备忘录存储键都切到双孢菇（bsm-*），与鹿茸菇互不可见。
      { key: 'bsm-attendance-query', label: '出勤查询', icon: CalendarSearch },
      { key: 'bsm-task-memo', label: '任务记录', icon: ClipboardList },
      { key: 'piecework', label: '产能数据', icon: Calculator },
      // 2026-12-08（docx 侧边栏排版）：「双孢菇数据分析」由一级模块降为二级「数据分析」，
      // 其下挂三级「看板分析」。area key 仍是 dashboard，权限仍按 analysis 分组判定。
      {
        key: 'analysis-group',
        label: '数据分析',
        icon: LayoutDashboard,
        children: [{ key: 'dashboard', label: '看板分析', icon: LayoutDashboard }],
      },
    ],
  },
  {
    groupId: 'hrm',
    label: 'HRM管理',
    iconSrc: hrmIcon,
    items: [
      { key: 'hrm-talent', label: '意向人才库', icon: Users },
      { key: 'hrm-employee', label: '员工管理', icon: UserCircle },
    ],
  },
  // 2026-10-16 新增：独立功能模块（实验区 / 多维表格 / 公式内核）
  // 2026-10-16 迭代：「表格函数」自综合分析迁入本组，排在项目实验室下方（便于查询管理）
  // 2026-11-12 用户口径：本组（原「综合分析2 / 实验室」）更名为「功能试验室」，
  // 与上方「双孢菇数据分析」组为两个独立模块，展开/收缩状态互不联动。
  {
    groupId: 'lab',
    label: '功能试验室',
    items: [
      { key: 'project-lab', label: '项目实验室', icon: FlaskConical },
      { key: 'excel-functions', label: '表格函数', icon: TableProperties },
    ],
  },
];

// === 侧边栏长按拖拽排序（2026-12-07） ===
type NavDragKind = 'group' | 'item';
interface NavDragSession {
  kind: NavDragKind;
  groupId: string;
  itemKey?: string;
  startX: number;
  startY: number;
  active: boolean;
  timer: number | null;
  moveHandler?: (e: PointerEvent) => void;
  endHandler?: (e: PointerEvent) => void;
}

// === 常量 ===
const EMPLOYEES_STORAGE_KEY = 'personnel_employees_data';
const ATTENDANCE_STORAGE_KEY = 'personnel_attendance_data';
const PIECEWORK_STORAGE_KEY = 'piecework_records_data';
const MUSHROOM_CONFIG_KEY = 'mushroom_config_data';
const SHIFT_CONFIG_KEY = 'shift_config_data';
const ROOM_PRODUCTION_KEY = 'room_production_data';
const NUMBER_CONFIG_KEY = 'number_config_data';
const SIDEBAR_WIDTH_KEY = 'app_sidebar_width';
// 双孢菇生产部独立数据存储 key
const BSM_EMPLOYEES_STORAGE_KEY = 'bsm_personnel_employees_data';
const BSM_ATTENDANCE_STORAGE_KEY = 'bsm_personnel_attendance_data';
/** 已废弃的岗位评定 localStorage key（清理旧数据用，不再读取） */
const DEPRECATED_POSITION_EVAL_KEYS = [
  'position_eval_edited_data',
  'position_eval_stages_data',
  'position_eval_data_version',
];

export const Layout = () => {
  const navigate = useNavigate();
  const location = useLocation();

  /**
   * 2026-12-20：程序运维「只读查看指定用户」期间的界面写入口守卫。
   * 新增/添加/编辑/删除/导入/上传/一键生成/批量/保存 类按钮一律置灰禁用，
   * 悬停给出原因；伪按钮（div/li）点击由捕获阶段拦截并提示。
   * 正常账号下本 hook 什么也不做。
   * 传入当前路由标识（= 功能区 area key），供 READONLY_EDITABLE_AREAS 按模块放行。
   */
  const readonlyAreaKey = location.pathname.replace(/^\/+/, '').split('/')[0] || '';
  useReadonlyUiGuard(readonlyAreaKey);

  // 共享数据
  // 注意：员工初始为空（不再使用 INITIAL_EMPLOYEES 演示数据）。新装电脑首启时
  // IndexedDB / localStorage 都为空，因此默认空数组 + 空考勤，由用户自行录入。
  const [employees, setEmployeesState] = useState<IEmployee[]>([]);
  /**
   * 人员写入统一出口（2026-12-17）：
   * 每次写入都做一次「同一人去重」，避免状态识别 / 人员信息识别 / 批量新增等
   * 多条写入路径把同一个人重复建档（列表里同一人出现多次、勾选两个人只算 1 个）。
   * 归一化是无重复即返回原数组引用的幂等纯函数，不会引起额外渲染。
   */
  const setEmployees = useCallback<React.Dispatch<React.SetStateAction<IEmployee[]>>>((action) => {
    setEmployeesState((prev) => {
      const next = typeof action === 'function'
        ? (action as (p: IEmployee[]) => IEmployee[])(prev)
        : action;
      return normalizeEmployeeList(next);
    });
  }, []);
  const [attendanceRecords, setAttendanceRecords] = useState<IAttendanceRecord[]>([]);
  const [pieceworkRecords, setPieceworkRecords] = useState<IPieceworkRecord[]>([]);
  const [mushroomConfig, setMushroomConfig] = useState<IMushroomConfig>(DEFAULT_MUSHROOM_CONFIG);
  const [shiftConfig, setShiftConfig] = useState<IShiftConfig>(DEFAULT_SHIFT_CONFIG);
  const [roomProductionConfig, setRoomProductionConfig] = useState<IRoomProductionConfig>(DEFAULT_ROOM_PRODUCTION_CONFIG);
  const [numberConfig, setNumberConfig] = useState<INumberConfig>(DEFAULT_NUMBER_CONFIG);
  // 双孢菇生产部独立数据
  const [bsmEmployees, setBsmEmployeesState] = useState<IEmployee[]>([]);
  /** 双孢菇人员写入统一出口（同上：每次写入都去重，防止重复建档） */
  const setBsmEmployees = useCallback<React.Dispatch<React.SetStateAction<IEmployee[]>>>((action) => {
    setBsmEmployeesState((prev) => {
      const next = typeof action === 'function'
        ? (action as (p: IEmployee[]) => IEmployee[])(prev)
        : action;
      return normalizeEmployeeList(next);
    });
  }, []);
  const [bsmAttendanceRecords, setBsmAttendanceRecords] = useState<IAttendanceRecord[]>([]);
  const [storageLoaded, setStorageLoaded] = useState(false);

  // B2 考勤 SSOT 加载门闩：IndexedDB 为唯一事实源，加载完成前考勤 UI 处于加载态
  // （禁止编辑），消除"用户先编辑 → 异步 IDB 数据到达后覆盖 state"的丢失窗口。
  const [attendanceReady, setAttendanceReady] = useState(false);
  const [bsmAttendanceReady, setBsmAttendanceReady] = useState(false);

  /**
   * 人员数据加载门闩（2026-12-17）
   *
   * 与考勤同一模式：员工表（鹿茸菇 employees / 双孢菇 bsm_employees）在 IDB
   * 真正加载完成前**不得写回**。旧实现只用 storageLoaded 兜底，而 storageLoaded
   * 在第一批加载后就置真、员工表要等到第二/第三批才读完 —— 中间这段时间的
   * employees=[] 会被防抖持久化写进 IDB（覆盖真实数据），随后第二批又读到这个
   * 空数组并把它当成有效数据，形成「启动即清空」的竞态。
   */
  const [employeesReady, setEmployeesReady] = useState(false);
  const [bsmEmployeesReady, setBsmEmployeesReady] = useState(false);

  // 侧边栏
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    try {
      const saved = localStorage.getItem(SIDEBAR_WIDTH_KEY);
      return saved ? parseInt(saved) : 220;
    } catch {
      return 220;
    }
  });
  // 导航分组展开状态：**按 groupId 分别记录**（2026-11-12 明确）
  // 早期按 group.label 作 key，一旦两个分组重名（如都叫「综合分析」）展开状态就会互相串；
  // 改为 groupId 后，「双孢菇数据分析」与「功能试验室」两组的展开/收缩彻底独立。
  const [expandedNavGroups, setExpandedNavGroups] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(NAV_GROUPS.map((group) => [group.groupId as string, false]))
  );

  // 侧边栏收起（56px 图标栏）时的「玻璃停靠栏」浮层（2026-12-06 交互升级）
  // 用户口径：一级模块被收起后，点击一级模块以侧边弹窗形式展示；点下一个时收起上一个。
  // 同一时刻只允许一个浮层（单一 state 天然互斥）。
  const [navFlyout, setNavFlyout] = useState<{ groupId: string; top: number } | null>(null);
  const flyoutRef = useRef<HTMLDivElement | null>(null);

  // 路由变化 / 侧边栏展开 / Esc / 点击空白 → 关闭浮层
  useEffect(() => {
    setNavFlyout(null);
  }, [location.pathname, sidebarCollapsed]);

  useEffect(() => {
    if (!navFlyout) return;
    const onPointerDown = (e: MouseEvent) => {
      if (flyoutRef.current && !flyoutRef.current.contains(e.target as Node)) setNavFlyout(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNavFlyout(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [navFlyout]);

  /** 将所有导航分组折叠（登录进入系统后功能区默认收起） */
  const collapseAllNavGroups = () =>
    setExpandedNavGroups(Object.fromEntries(NAV_GROUPS.map((group) => [group.groupId as string, false])));

  // 弹窗
  const [helpOpen, setHelpOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [serverManageOpen, setServerManageOpen] = useState(false);
  const [downloadClientOpen, setDownloadClientOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  // .mogubak 备份包导出/导入弹窗（离线可用的数据迁移通道）
  const [backupPkgOpen, setBackupPkgOpen] = useState(false);
  // 数据库整合菜单（2026-09-29：上传数据/下载数据/备份包 三合一入口）
  const [dbMenuOpen, setDbMenuOpen] = useState(false);


  // 用户数据备份弹窗
  const [dataBackupDialog, setDataBackupDialog] = useState<{ open: boolean; mode: 'upload' | 'download' }>({ open: false, mode: 'upload' });
  const [backupInProgress, setBackupInProgress] = useState(false);
  const [backupProgress, setBackupProgress] = useState<{ phase: string; message: string; current: number; total: number } | null>(null);
  const [backupResult, setBackupResult] = useState<{ success: boolean; message: string } | null>(null);
  // v0.3.86：强制全量上传（忽略哈希跳过），用于服务端快照落后/被覆盖后的修复
  const [forceFullUpload, setForceFullUpload] = useState(false);
  // 2026-09-22 上传历史数据保护：风险确认弹窗（resolve(true)=仍要上传覆盖，resolve(false)=取消上传）
  const [uploadRiskState, setUploadRiskState] = useState<{
    report: UploadRiskReport;
    resolve: (ok: boolean) => void;
  } | null>(null);
  const resolveUploadRisk = useCallback((ok: boolean) => {
    setUploadRiskState((prev) => {
      prev?.resolve(ok);
      return null;
    });
  }, []);
  // ============== 需求0 离线门禁：启动会话判定 ==============
  //
  // 旧实现 useState(() => getCurrentUser()) 配合 getCurrentUser 的「过期即删会话」，
  // 会导致：会话过期 + 离线启动时用户被静默踢回游客空间（本地数据失联）。
  // 现按四态判定（会话永不因「读取」而删除，删除只保留在显式 logout 与远程 401 路径）：
  //   - valid                    → 正常进入；
  //   - expired + online         → 先按会话 user 进入，由 refreshSessionUser（挂载即跑）重新校验；
  //   - expired + offline ≤7天   → 「离线过期模式」：保留会话 user 可用，顶部黄色警示条提示；
  //   - expired + offline >7天   → 拦截，停留登录引导（绝不静默落游客空间）；
  //   - missing                  → 现状游客态（离线时登录入口提示「首次登录需联网」）。
  // 注意（2026-09-30 修复）：netStatus.online 现为「确认离线」语义——
  // 仅当 navigator.onLine=false 或连续 2 次心跳失败时才置 false，首次探测完成前视为在线，
  // 因此这里不会因单次抖动/首次探测未完成而误拦截启动。
  const [startupBlocked, setStartupBlocked] = useState(() => {
    const raw = readRawSession();
    if (!raw) return false;
    if (getSessionValidityState() !== 'expired') return false;
    return !getNetStatus().online && (getSessionExpiredMs() ?? 0) > SESSION_GRACE_MS;
  });

  // 当前登录用户信息（用于侧边栏显示和登录态切换）
  const [currentUser, setCurrentUser] = useState<UserInfo | null>(() => {
    const raw = readRawSession();
    if (!raw) return null; // missing → 游客态
    const validity = getSessionValidityState();
    if (validity === 'valid') return raw.user;
    // expired：
    if (getNetStatus().online) return raw.user; // 在线 → 交由 refreshSessionUser 重新校验
    if ((getSessionExpiredMs() ?? 0) <= SESSION_GRACE_MS) return raw.user; // 离线宽限期内 → 离线过期模式
    return null; // 离线超宽限期 → 拦截（startupBlocked 已在上方置位）
  });
  // 全量备份入口：仅【李远灿】账户显示（必须放在 currentUser 声明之后）
  const canFullBackup = !!currentUser && isFullBackupAccount();

  // 全量备份弹窗（仅【李远灿】账户显示入口）
  const [fullBackupOpen, setFullBackupOpen] = useState(false);

  // 离线过期宽限模式：网络恢复在线时立即重新校验会话（不等 30s 周期）
  useEffect(() => {
    let wasOnline = getNetStatus().online;
    return subscribeNetStatus((s) => {
      if (s.online && !wasOnline) {
        wasOnline = true;
        const raw = readRawSession();
        if (raw && getSessionValidityState() === 'expired') {
          void refreshSessionUser().then((user) => {
            if (user) {
              setCurrentUser(user);
              setStartupBlocked(false);
            } else if (!getCurrentUser()) {
              // 远程 401 → 会话已被清除，回到登录态（不静默降级游客空间以外的状态）
              setCurrentUser(null);
              setStartupBlocked(false);
              toast.error('登录已失效，请重新登录');
            }
          });
        } else if (raw && getCurrentUser()) {
          // 会话有效但此前离线未刷新 → 恢复在线后同样立即校验
          void refreshSessionUser().then((user) => {
            if (user) setCurrentUser(user);
          });
        }
      } else if (!s.online) {
        wasOnline = false;
      }
    });
  }, []);

  /** 是否在 Electron 桌面客户端环境（判定口径统一见 lib/platform） */
  const inElectron = isElectron();

  // R1-4 / D1-8：Boos-OA 登录后静默获取两路查阅数据（网页端与桌面端一致；
  // 桌面端登录后同样静默预取，手动「下载数据」仍可用。
  // 登录后 / 窗口聚焦时，ro_cache 缺失或超过 30 分钟才真正请求；失败静默，首次轻提示）。
  useReadonlyBridgeAutoFetch(!!currentUser && currentBridgeRole() === 'boos_oa');

  // 监听登录态变化（跨标签页通过 storage 事件同步）
  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === SESSION_STORAGE_KEY) {
        // 同步订阅中心，保证权限/菜单等消费方都能刷新
        notifyUserSessionChanged();
        setCurrentUser(getCurrentUser());
        // 数据上传已改为人工手动模式：登录态变化不再自动上传离线操作日志
      }
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  // 当前页面可见时，刷新登录态（处理同标签页登录后的状态更新）
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        notifyUserSessionChanged();
        setCurrentUser(getCurrentUser());
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  // 定时同步账号权限：管理员在后台修改角色 / 角色权限后，
  // 各端无需重新登录即可自动生效（30 秒校验一次 + 窗口聚焦/切前台时立即校验）
  //
  // 使用统一的 refreshSessionUser()：
  //   - 按会话来源选择校验地址（远程会话 → 远程认证服务器；本地会话 → 本地服务器）
  //   - 网络异常/服务器错误时保持登录态，绝不因此强制下线
  //   - 仅当远程会话被服务器明确判定无效（401）时才退出登录态
  useEffect(() => {
    let cancelled = false;
    const SYNC_INTERVAL = 30 * 1000;

    const syncSessionPermissions = async () => {
      if (cancelled) return;
      const before = getCurrentUser();
      const user = await refreshSessionUser();
      if (cancelled) return;
      if (user) {
        const permChanged =
          JSON.stringify(before?.permissions || {}) !== JSON.stringify(user.permissions || {});
        const roleChanged = !!before && before.role !== user.role;
        setCurrentUser(user);
        if (before && (permChanged || roleChanged)) {
          toast.success('账号权限已更新，功能菜单已刷新');
          if (roleChanged) collapseAllNavGroups();
        }
      } else if (!getCurrentUser()) {
        // refreshSessionUser 返回 null 只发生在「会话不存在/已被清除」：
        //   - 远程会话被服务器判定无效（401）→ 会话已删除 → 同步退出登录态；
        //   - 离线过期宽限模式下（getCurrentUser 因过期返回 null）被 401 清除时同样命中，
        //     不能以 before（过期时为 null）作为门槛，否则界面残留登录态。
        setCurrentUser(null);
        setStartupBlocked(false);
        toast.error('登录已失效，请重新登录');
      }
      // user 为 null 且会话仍在（网络抖动）→ 保持现状，下轮重试
    };

    syncSessionPermissions();
    const timer = window.setInterval(syncSessionPermissions, SYNC_INTERVAL);
    const onVisible = () => {
      if (document.visibilityState === 'visible') syncSessionPermissions();
    };
    // 桌面客户端（Electron）：窗口重新获得焦点时立即校验，缩短权限变更的感知时延
    const onFocus = () => syncSessionPermissions();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
    };
  }, []);


  // 角色/权限变化后的路由守卫：
  // 管理员下调角色导致当前页面失去权限时（如 鹿茸菇文员 → 人事部），
  // 自动跳转到新角色仍可访问的第一个页面，而不是停留在无权页面（也无需重新登录）
  useEffect(() => {
    if (!currentUser) return;
    const pathname = location.pathname || '';
    // 非功能区路由（钉钉回调等）不参与守卫
    if (pathname.startsWith('/callback')) return;
    const segment = pathname.replace(/^\//, '').split('/')[0];
    if (!segment) return;

    const ownerGroup = NAV_GROUPS.find((g) =>
      g.items.some(
        (it) => it.key === segment || (it.children || []).some((c) => c.key === segment),
      ),
    );
    if (!ownerGroup) return; // 不在导航分组内（未知路由）→ 交给路由自身兜底
    // 2026-12-08：页面挂在哪个分组不等于权限按哪个分组判定（如「意见管理」挂在鹿茸菇生产部下，
    // 但 area 仍归属 company_notice）。这里改用页面级权限，避免拥有页面权限却被守卫踢走。
    if (hasAreaPermission(currentUser.role, segment, currentUser.permissions)) return;

    /** 取分组内第一个「真正能跳转」的页面（父项可能只有 children，没有自己的路由） */
    const firstLeafKeyOf = (g: (typeof NAV_GROUPS)[number]): string | undefined => {
      for (const it of g.items) {
        if (it.children && it.children.length > 0) {
          const child = it.children.find((c) => hasAreaPermission(currentUser.role, c.key, currentUser.permissions));
          if (child) return child.key;
          continue;
        }
        if (hasAreaPermission(currentUser.role, it.key, currentUser.permissions)) return it.key;
      }
      return undefined;
    };
    const fallback = NAV_GROUPS
      .filter((g) => hasGroupPermission(currentUser.role, g.groupId, currentUser.permissions))
      .map(firstLeafKeyOf)
      .find(Boolean);
    if (fallback && fallback !== segment) {
      toast.info('当前角色的访问权限已变更，已切换到可访问页面');
      navigate(`/${fallback}`, { replace: true });
    }
  }, [currentUser, location.pathname, navigate]);

  // 侧边栏分组：以后端面板目录（GET /api/auth/panel-catalog）叠加本地 NAV_GROUPS 为准；
  // 后端/网络异常、离线、401、空响应时自动回退本地 NAV_GROUPS（绝不空白）。
  const { groups: panelGroups } = usePanelCatalog(NAV_GROUPS);

  // ===== 侧边栏功能模块手动排序（2026-11-29） =====
  const [navOrder, setNavOrder] = useState<NavOrderState>(() => loadNavOrder());
  const [navOrderOpen, setNavOrderOpen] = useState(false);
  // 备份包导入 / 下载还原后重新读取排序记忆
  useDataRestoreListener(() => setNavOrder(loadNavOrder()));
  /** 应用排序记忆后的分组（记忆里没有的新模块保持原顺序追加在末尾） */
  const orderedPanelGroups = useMemo(
    () => sortGroupsByNavOrder(panelGroups, navOrder.groupOrder).map((group) => ({
      ...group,
      items: sortByNavOrder(group.items, navOrder.groups[group.groupId]),
    })),
    [panelGroups, navOrder],
  );

  /**
   * 「AI 助手」入口固定显示在 HRM管理 分组正下方（2026-12-20，独立页面 /ai-assistant）。
   * 判定与下方分组渲染同一口径：组内至少有一个当前角色可见的项才会渲染该组；
   * HRM管理 整组不可见时，入口退到导航列表末尾，保证入口不丢。
   */
  const hrmGroupVisible = useMemo(() => {
    const g = orderedPanelGroups.find((x) => x.groupId === 'hrm');
    if (!g || !currentUser) return false;
    return g.items.some((it) => {
      if (it.children && it.children.length > 0) {
        return it.children.some((c) => hasAreaPermission(currentUser.role, c.key, currentUser.permissions));
      }
      return hasAreaPermission(currentUser.role, it.key, currentUser.permissions);
    });
  }, [orderedPanelGroups, currentUser]);

  /** AI 助手入口可见性：走页面级权限（area = ai-assistant，未登录时默认可见） */
  const canUseAiAssistant = useMemo(
    () => !currentUser || hasAreaPermission(currentUser.role, 'ai-assistant', currentUser.permissions),
    [currentUser],
  );

  /** 侧栏「长按可拖动排序」一次性提示（2026-12-18：提升拖拽排序的可发现性） */
  const [navHintVisible, setNavHintVisible] = useState<boolean>(() => {
    try {
      return !localStorage.getItem('app_nav_drag_hint_seen');
    } catch {
      return false;
    }
  });
  const dismissNavHint = useCallback(() => {
    setNavHintVisible(false);
    try {
      localStorage.setItem('app_nav_drag_hint_seen', '1');
    } catch {
      /* 记忆失败不影响使用 */
    }
  }, []);

  /**
   * 命令面板条目（2026-12-18）：与侧栏同一口径按角色权限过滤，
   * 只做导航，不重复判定逻辑、不引入任何新数据。
   */  const paletteItems = useMemo(() => {
    if (!currentUser) return [];
    const out: { key: string; label: string; group: string; icon?: any }[] = [];
    for (const group of orderedPanelGroups) {
      for (const item of group.items) {
        if (item.children && item.children.length > 0) {
          for (const child of item.children) {
            if (hasAreaPermission(currentUser.role, child.key, currentUser.permissions)) {
              out.push({ key: child.key, label: `${item.label} · ${child.label}`, group: group.label, icon: child.icon });
            }
          }
          continue;
        }
        if (hasAreaPermission(currentUser.role, item.key, currentUser.permissions)) {
          out.push({ key: item.key, label: item.label, group: group.label, icon: item.icon });
        }
      }
    }
    return out;
  }, [orderedPanelGroups, currentUser]);

  // ===== 长按左键拖拽排序（2026-12-07）=====  // 一级模块可自由排序；二级模块仅能在所属一级模块内排序（不允许跨区域）。
  const navDragSessionRef = useRef<NavDragSession | null>(null);
  const suppressNavClickRef = useRef(false);
  const [navDragVisual, setNavDragVisual] = useState<{ kind: NavDragKind; groupId: string; itemKey?: string } | null>(null);
  const [navDropTarget, setNavDropTarget] = useState<string | null>(null);

  const cleanupNavDrag = () => {
    const session = navDragSessionRef.current;
    if (session) {
      if (session.timer !== null) window.clearTimeout(session.timer);
      if (session.moveHandler) window.removeEventListener('pointermove', session.moveHandler);
      if (session.endHandler) {
        window.removeEventListener('pointerup', session.endHandler);
        window.removeEventListener('pointercancel', session.endHandler);
      }
    }
    document.body.classList.remove('nav-dragging');
    navDragSessionRef.current = null;
    setNavDragVisual(null);
    setNavDropTarget(null);
  };

  const applyNavReorder = (kind: NavDragKind, groupId: string, targetGroupId: string, targetItemKey?: string) => {
    if (kind === 'group') {
      const ids: string[] = orderedPanelGroups.map((g) => g.groupId as string);
      const from = ids.indexOf(groupId);
      const to = ids.indexOf(targetGroupId);
      if (from < 0 || to < 0 || from === to) return;
      ids.splice(to, 0, ids.splice(from, 1)[0]);
      const next: NavOrderState = { ...navOrder, version: 1, groups: navOrder.groups, groupOrder: ids };
      setNavOrder(next);
      saveNavOrder(next);
      toast.success('已调整一级模块顺序');
      return;
    }
    const group = orderedPanelGroups.find((g) => g.groupId === groupId);
    if (!group || !targetItemKey || targetItemKey === navDragSessionRef.current?.itemKey) return;
    const keys = group.items.map((it) => it.key);
    const from = keys.indexOf(navDragSessionRef.current?.itemKey || '');
    const to = keys.indexOf(targetItemKey);
    if (from < 0 || to < 0 || from === to) return;
    keys.splice(to, 0, keys.splice(from, 1)[0]);
    const next: NavOrderState = {
      ...navOrder,
      version: 1,
      groups: { ...navOrder.groups, [groupId]: keys },
    };
    setNavOrder(next);
    saveNavOrder(next);
    toast.success('已调整模块顺序');
  };

  /**
   * 长按 380ms 后进入拖拽；未到时间就移动（>8px）视为普通点击/滚动，不拦截。
   * 拖拽结束后短暂抑制 click，避免排序动作顺带触发模块跳转。
   */
  const beginNavLongPress = (
    e: ReactPointerEvent<HTMLElement>,
    kind: NavDragKind,
    groupId: string,
    itemKey?: string,
  ) => {
    if (e.button !== 0 || navDragSessionRef.current) return;
    const session: NavDragSession = {
      kind,
      groupId,
      itemKey,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
      timer: null,
    };

    const resolveTarget = (x: number, y: number): string | null => {
      const el = document.elementFromPoint(x, y) as HTMLElement | null;
      if (!el) return null;
      if (kind === 'group') {
        const target = el.closest('[data-nav-group]') as HTMLElement | null;
        const id = target?.getAttribute('data-nav-group') || '';
        return id && id !== groupId ? id : null;
      }
      const target = el.closest('[data-nav-item]') as HTMLElement | null;
      const raw = target?.getAttribute('data-nav-item') || '';
      const [targetGroupId, key] = raw.split('|');
      return targetGroupId === groupId && key && key !== itemKey ? raw : null;
    };

    const onMove = (ev: PointerEvent) => {
      const current = navDragSessionRef.current;
      if (!current || current !== session) return;
      if (!current.active) {
        if (Math.hypot(ev.clientX - current.startX, ev.clientY - current.startY) > 8) {
          // 未达到长按时长就移动：取消长按，保持正常点击/滚动行为
          cleanupNavDrag();
        }
        return;
      }
      ev.preventDefault();
      setNavDropTarget(resolveTarget(ev.clientX, ev.clientY));
    };

    const onUp = (ev: PointerEvent) => {
      const current = navDragSessionRef.current;
      if (!current || current !== session) return;
      const wasActive = current.active;
      if (wasActive) {
        const target = resolveTarget(ev.clientX, ev.clientY);
        if (kind === 'group' && target) {
          applyNavReorder('group', groupId, target);
        } else if (kind === 'item' && target) {
          const [targetGroupId, targetKey] = target.split('|');
          applyNavReorder('item', current.groupId, targetGroupId, targetKey);
        }
      }
      cleanupNavDrag();
      if (wasActive) {
        // click 会在 pointerup 之后触发；拖拽结束后短暂忽略一次点击
        window.setTimeout(() => { suppressNavClickRef.current = false; }, 50);
      }
    };

    session.moveHandler = onMove;
    session.endHandler = onUp;
    session.timer = window.setTimeout(() => {
      const current = navDragSessionRef.current;
      if (!current || current !== session) return;
      current.active = true;
      current.timer = null;
      suppressNavClickRef.current = true;
      document.body.classList.add('nav-dragging');
      setNavDragVisual({ kind, groupId, itemKey });
    }, 380);

    navDragSessionRef.current = session;
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  useEffect(() => () => cleanupNavDrag(), []);


  /**
   * 处理退出登录（2026-09-29 修复 3：登出前未上传保护）
   * 先只读检测是否有变更未上传的业务数据；有则弹窗提醒（默认先上传），
   * 用户明确选择「仍要退出」才继续。检测失败不阻塞登出。
   */
  const [logoutGuard, setLogoutGuard] = useState<{ count: number; labels: string[] } | null>(null);

  /** 真正执行退出（清共享残留 → 登出 → 重载） */
  const doLogout = useCallback(() => {
    toast.success('正在退出登录…');
    logoutWithReset(() => {
      authLogout();
      setCurrentUser(null);
    });
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      const report = await detectUnsyncedChanges();
      if (report.count > 0) {
        setLogoutGuard({ count: report.count, labels: report.labels });
        return;
      }
    } catch { /* 检测异常不阻塞登出 */ }
    doLogout();
  }, [doLogout]);

  /** 处理登录成功：登录进入系统后，所有功能区默认为收起状态 */
  const handleLoginSuccess = () => {
    setCurrentUser(getCurrentUser());
    collapseAllNavGroups();
  };


  // 执行用户数据备份操作
  const handleBackupConfirm = async () => {
    if (backupInProgress) return;
    setBackupInProgress(true);
    setBackupResult(null);
    setBackupProgress({ phase: 'start', message: '正在连接公网服务器...', current: 0, total: 1 });

    try {
      const healthy = await checkPublicServerHealth();
      if (!healthy) {
        setBackupResult({ success: false, message: '公网服务器不可达：已自动重试仍未连通，请检查本机网络（或稍后重试）' });
        setBackupInProgress(false);
        return;
      }

      if (dataBackupDialog.mode === 'upload') {
        const res = await uploadAllUserData((p) => {
          setBackupProgress({ phase: p.phase, message: p.message, current: p.current, total: p.total });
        }, {
          // 2026-09-22 上传保护：检测到将覆盖/消除服务器历史（跨月）数据时弹窗确认，取消则中止上传
          onRiskConfirm: (report) => new Promise<boolean>((resolve) => {
            setUploadRiskState({ report, resolve });
          }),
          // v0.3.86：勾选后忽略「与上次哈希一致」的跳过逻辑，全量重传一次
          forceFullUpload,
        });
        setBackupResult({ success: res.success, message: res.message });
      } else {
        // 只读角色/Boos-OA 分流（2026-09-19 需求二）：仅拉取查阅快照到 ro_cache，
        // 不写本机业务数据 → 不执行 cancelStorage / downloadAllUserData / reloadFromStorage
        if (isReadonlyRole()) {
          const res = await fetchReadonlyDataForRole((p) => {
            setBackupProgress({ phase: p.phase, message: p.message, current: p.current, total: p.total });
          });
          setBackupResult({ success: res.success, message: res.message });
          return; // finally 仍会复位 backupInProgress，无副作用
        }

        // v0.1.996 修复：还原前必须【丢弃】在途的防抖写入。
        // 否则还原写盘后，flushStorage 会把陈旧的内存态再写回存储，
        // 把刚还原的人员/考勤数据覆盖掉。
        cancelStorage();

        const res = await downloadAllUserData((p) => {
          setBackupProgress({ phase: p.phase, message: p.message, current: p.current, total: p.total });
        });
        setBackupResult({ success: res.success, message: res.message });

        if (res.success) {
          // 还原完成后重新从本地存储加载全部表数据，UI 实时刷新，无需手动刷页面。
          // 注意：必须读回「还原后的存储」，因此顺序为 先 cancel 在途写入 → 还原 → 重新加载。
          try {
            await reloadFromStorage([
              'employees',
              'attendance_records',
              'piecework_records',
              'mushroom_config',
              'shift_config',
              'room_production_config',
              'number_config',
              'bsm_employees',
              'bsm_attendance_records',
            ]);
            // 还原后打开考勤编辑门闩（数据已就绪）
            setAttendanceReady(true);
            setBsmAttendanceReady(true);
            toast.success('数据已从服务器恢复并刷新', { duration: 4000 });
          } catch {
            toast.success('数据已从服务器恢复，请手动刷新页面查看');
          }
        }
      }
    } catch (err: any) {
      setBackupResult({ success: false, message: `操作失败：${err?.message || '未知错误'}` });
    } finally {
      setBackupInProgress(false);
    }
  };

  // 关闭备份弹窗
  const handleBackupClose = () => {
    if (backupInProgress) return;
    setDataBackupDialog({ open: false, mode: 'upload' });
    setBackupProgress(null);
    setBackupResult(null);
    // v0.3.86：避免下次打开时沿用上次的「强制全量上传」勾选
    setForceFullUpload(false);
  };
  const storageRef = useRef<StorageAdapter>(getStorageAdapter());

  // B2：考勤 localStorage 镜像 key（只写不读；仅 IDB 不可用降级分支读取）
  const mirrorAttendanceToLocalStorage = useCallback((storeName: string, data: unknown) => {
    try {
      if (storeName === 'attendance_records') {
        localStorage.setItem(ATTENDANCE_STORAGE_KEY, JSON.stringify(data));
      } else if (storeName === 'bsm_attendance_records') {
        localStorage.setItem(BSM_ATTENDANCE_STORAGE_KEY, JSON.stringify(data));
      }
    } catch { /* 镜像写失败不影响主流程 */ }
  }, []);

  const { debouncedSave, flush: flushStorage, cancel: cancelStorage } = useDebouncedStorage(storageRef.current, 300, {
    // B2：IDB 写成功后在同一次 flush 内同步写 localStorage 镜像（与 IDB 数据一致，永不陈旧）
    onSaveSuccess: (entries) => {
      let floatingWindowRelevant = false;
      for (const entry of entries) {
        if (entry.storeName === 'attendance_records' || entry.storeName === 'bsm_attendance_records') {
          mirrorAttendanceToLocalStorage(entry.storeName, entry.data);
        }
        // 独立窗口「人员出勤查询」直读这两张表 → 落盘后广播修订号，供独立窗口重读
        // （2026-12-12 起含双孢菇：bsm_* 独立窗口同样依赖修订号感知主窗口改动）
        if (
          entry.storeName === 'employees'
          || entry.storeName === 'attendance_records'
          || entry.storeName === 'bsm_employees'
          || entry.storeName === 'bsm_attendance_records'
        ) {
          floatingWindowRelevant = true;
        }
      }
      if (floatingWindowRelevant) bumpDataRevision();
    },
    // B2：IDB 写失败可见告警，不静默回退到陈旧镜像
    onSaveError: (entries) => {
      const names = Array.from(new Set(entries.map((e) => e.storeName)));
      if (names.includes('attendance_records') || names.includes('bsm_attendance_records')) {
        toast.error('本地考勤数据保存失败，请勿关闭程序并联系管理员', { duration: 8000 });
      } else {
        toast.error('本地数据保存失败，正在自动重试', { duration: 5000 });
      }
    },
  });
  const { preload } = useRoutePreload();

  // 服务器状态
  const { isRunning: serverRunning } = useServerStatus();

  // 网络状态（离线时上传/下载按钮置灰；备份包导出/导入不受影响）
  const netStatus = useNetStatus();

  // 监听 Electron 菜单消息
  useEffect(() => {
    const handleMenuMessage = (_event: any, channel: string) => {
      if (channel === 'menu-help') setHelpOpen(true);
      if (channel === 'menu-settings') navigate('/settings');
      if (channel === 'menu-about') setAboutOpen(true);
      if (channel === 'menu-login') setLoginOpen(true);
      if (channel === 'menu-theme') setThemeOpen(true);
      if (channel === 'menu-upload-user-data') setDataBackupDialog({ open: true, mode: 'upload' });
      if (channel === 'menu-download-user-data') setDataBackupDialog({ open: true, mode: 'download' });
    };
    // Electron preload 注入的监听器
    const w = window as any;
    if (w.electronAPI?.onMenuMessage) {
      w.electronAPI.onMenuMessage(handleMenuMessage);
    }
    return () => {
      // 必须摘除：preload 每次调用都会追加 ipcRenderer 监听，
      // 旧实现返回空函数，重挂后同一频道会有多份回调（弹窗重复弹出）
      w.electronAPI?.removeMenuListeners?.();
    };
  }, []);

  // 启动时应用已保存的主题
  useEffect(() => {
    applyTheme(loadTheme());
  }, []);

  /**
   * 计件记录本地写入失败提示（2026-11-24）
   *
   * 阶段计件记录已涨到 2.1M 字符（≈4.3MB），接近 Chromium 单 origin 约 5MB 的
   * localStorage 配额。旧实现把 QuotaExceeded 静默吞掉，用户只会发现「刚录的产量没了」
   * 或「下载数据后计件记录缺了一截」。现在一律弹提示，并给出可操作的处置建议。
   */
  useEffect(() => {
    const handleStorageError = (e: Event) => {
      const detail = (e as CustomEvent<{ chars?: number; releasedBackup?: boolean }>).detail || {};
      const mb = ((Number(detail.chars) || 0) * 2) / 1024 / 1024;
      toast.error(
        `计件记录未能保存到本机（${mb.toFixed(1)}MB，本地存储空间不足）` +
        (detail.releasedBackup ? '；已自动清理历史迁移备份' : '') +
        '。请先「上传数据」备份，再导出/归档历史月份后重试，否则本次录入会丢失。',
        { duration: 15000 },
      );
    };
    window.addEventListener(PIECEWORK_STORAGE_ERROR_EVENT, handleStorageError);
    return () => window.removeEventListener(PIECEWORK_STORAGE_ERROR_EVENT, handleStorageError);
  }, []);

  // 从 localStorage 降级加载（IndexedDB 不可用时的后备方案）
  const loadFromLocalStorage = useCallback(() => {
    try {
      // 清理已废弃的岗位评定 localStorage key（功能已删除，旧数据残留清理）
      DEPRECATED_POSITION_EVAL_KEYS.forEach(k => localStorage.removeItem(k));

      const savedEmployees = localStorage.getItem(EMPLOYEES_STORAGE_KEY);
      if (savedEmployees) {
        const parsed = JSON.parse(savedEmployees) as IEmployee[];
        if (Array.isArray(parsed) && parsed.length > 0) setEmployees(parsed);
      }
      const savedAttendance = localStorage.getItem(ATTENDANCE_STORAGE_KEY);
      if (savedAttendance) {
        const parsed = JSON.parse(savedAttendance) as IAttendanceRecord[];
        if (Array.isArray(parsed)) setAttendanceRecords(parsed);
      }
      // 注意：不再生成 2026-07 演示考勤（避免空客户端自填充假数据）。
      const savedPiecework = localStorage.getItem(PIECEWORK_STORAGE_KEY);
      if (savedPiecework) {
        try {
          const parsed = JSON.parse(savedPiecework);
          if (Array.isArray(parsed)) {
            setPieceworkRecords(parsed.map((r: any) => migratePieceworkRecord(r)).filter(Boolean) as IPieceworkRecord[]);
          }
        } catch { /* ignore */ }
      }
      const savedMushroomConfig = localStorage.getItem(MUSHROOM_CONFIG_KEY);
      if (savedMushroomConfig) {
        try {
          const parsed = JSON.parse(savedMushroomConfig);
          if (parsed && typeof parsed === 'object') setMushroomConfig(migrateMushroomConfig(parsed));
        } catch { /* ignore */ }
      }
      const savedShiftConfig = localStorage.getItem(SHIFT_CONFIG_KEY);
      if (savedShiftConfig) {
        try {
          const parsed = JSON.parse(savedShiftConfig);
          if (parsed && typeof parsed === 'object') setShiftConfig(migrateShiftConfig(parsed));
        } catch { /* ignore */ }
      }
      const savedRoomProduction = localStorage.getItem(ROOM_PRODUCTION_KEY);
      if (savedRoomProduction) {
        try {
          const parsed = JSON.parse(savedRoomProduction);
          if (parsed && typeof parsed === 'object') setRoomProductionConfig(migrateRoomProductionConfig(parsed));
        } catch { /* ignore */ }
      }
      const savedNumberConfig = localStorage.getItem(NUMBER_CONFIG_KEY);
      if (savedNumberConfig) {
        try {
          const parsed = JSON.parse(savedNumberConfig);
          if (parsed && typeof parsed === 'object') setNumberConfig(migrateNumberConfig(parsed));
        } catch { /* ignore */ }
      }
      const savedBsmEmployees = localStorage.getItem(BSM_EMPLOYEES_STORAGE_KEY);
      if (savedBsmEmployees) {
        try {
          const parsed = JSON.parse(savedBsmEmployees) as IEmployee[];
          if (Array.isArray(parsed)) {
            const refreshed = refreshAgesFromIdCard(parsed);
            if (refreshed !== parsed) {
              // 年龄有变动 → 立即写回，下次打开直接是新值
              try { localStorage.setItem(BSM_EMPLOYEES_STORAGE_KEY, JSON.stringify(refreshed)); } catch { /* ignore */ }
            }
            setBsmEmployees(refreshed);
          }
        } catch { /* ignore */ }
      }
      const savedBsmAttendance = localStorage.getItem(BSM_ATTENDANCE_STORAGE_KEY);
      if (savedBsmAttendance) {
        const parsed = JSON.parse(savedBsmAttendance) as IAttendanceRecord[];
        if (Array.isArray(parsed)) setBsmAttendanceRecords(parsed);
      }
      // 注意：不再生成 bsm 演示考勤（与 lr 同步，避免假数据填充）。
    } catch {
      // ignore
    }
  }, []);

  // 加载保存数据（IndexedDB + localStorage 降级）
  /** 重新从存储适配器加载指定表数据（增量同步后触发） */
  const reloadFromStorage = useCallback(async (tables: string[]) => {
    try {
      const adapter = storageRef.current;
      for (const table of tables) {
        switch (table) {
          case "employees": {
            const data = await adapter.loadData("employees", "all");
            if (data) setEmployees(data);
            break;
          }
          case "attendance_records": {
            const data = await adapter.loadData("attendance_records", "all");
            if (data) setAttendanceRecords(data);
            break;
          }
          case "piecework_records": {
            const data = await adapter.loadData("piecework_records", "all");
            if (data) setPieceworkRecords(data);
            break;
          }
          case "mushroom_config": {
            const data = await adapter.loadData("mushroom_config", "current");
            if (data) setMushroomConfig(migrateMushroomConfig(data));
            break;
          }
          case "shift_config": {
            const data = await adapter.loadData("shift_config", "current");
            if (data) setShiftConfig(migrateShiftConfig(data));
            break;
          }
          case "room_production_config": {
            const data = await adapter.loadData("room_production_config", "current");
            if (data) setRoomProductionConfig(migrateRoomProductionConfig(data));
            break;
          }
          case "number_config": {
            const data = await adapter.loadData("number_config", "current");
            if (data) setNumberConfig(migrateNumberConfig(data));
            break;
          }
          case "bsm_employees": {
            const data = await adapter.loadData("bsm_employees", "all");
            if (data) setBsmEmployees(data);
            break;
          }
          case "bsm_attendance_records": {
            const data = await adapter.loadData("bsm_attendance_records", "all");
            if (data) setBsmAttendanceRecords(data);
            break;
          }
        }
      }
    } catch {
      // 静默失败
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    const loadData = async () => {
      try {
        const adapter = storageRef.current;
        await adapter.init();

        // 清理已废弃的岗位评定 localStorage key（功能已删除）
        DEPRECATED_POSITION_EVAL_KEYS.forEach(k => localStorage.removeItem(k));

        if (cancelled) return;

        // 第二批次（使用 setTimeout 0 避免阻塞主线程渲染）
        setTimeout(async () => {
          if (cancelled) return;
          try {
            const [loadedEmployees, loadedMushroom, loadedShift, loadedRoomProduction, loadedNumber] = await Promise.all([
              adapter.loadData('employees', 'all'),
              adapter.loadData('mushroom_config', 'current'),
              adapter.loadData('shift_config', 'current'),
              adapter.loadData('room_production_config', 'current'),
              adapter.loadData('number_config', 'current'),
            ]);

            if (cancelled) return;

            // employees：IndexedDB 无有效数据时从 localStorage 镜像恢复
            // 注意：空数组 [] 是 truthy，不能再用 `if (loadedEmployees)` 判空，
            // 否则「IDB 只有空数组、镜像才是唯一数据源」的场景永远恢复不出来。
            if (Array.isArray(loadedEmployees) && loadedEmployees.length > 0) {
              setEmployees(loadedEmployees);
            } else {
              const savedEmployees = localStorage.getItem(EMPLOYEES_STORAGE_KEY);
              if (savedEmployees) {
                try {
                  const parsed = JSON.parse(savedEmployees);
                  if (Array.isArray(parsed) && parsed.length > 0) {
                    void adapter.saveData('employees', 'all', parsed);
                    setEmployees(parsed);
                  }
                } catch { /* ignore */ }
              }
            }
            // 员工表读取结束（无论有数据与否）→ 打开写回门闩
            setEmployeesReady(true);

            // mushroom_config
            if (loadedMushroom) {
              setMushroomConfig(migrateMushroomConfig(loadedMushroom));
            } else {
              const saved = localStorage.getItem(MUSHROOM_CONFIG_KEY);
              if (saved) {
                try {
                  const parsed = JSON.parse(saved);
                  if (parsed && typeof parsed === 'object') {
                    adapter.saveData('mushroom_config', 'current', parsed);
                    setMushroomConfig(migrateMushroomConfig(parsed));
                  }
                } catch { /* ignore */ }
              }
            }

            // shift_config
            if (loadedShift) {
              setShiftConfig(migrateShiftConfig(loadedShift));
            } else {
              const saved = localStorage.getItem(SHIFT_CONFIG_KEY);
              if (saved) {
                try {
                  const parsed = JSON.parse(saved);
                  if (parsed && typeof parsed === 'object') {
                    adapter.saveData('shift_config', 'current', parsed);
                    setShiftConfig(migrateShiftConfig(parsed));
                  }
                } catch { /* ignore */ }
              }
            }

            // room_production_config
            if (loadedRoomProduction) {
              setRoomProductionConfig(migrateRoomProductionConfig(loadedRoomProduction));
            } else {
              const saved = localStorage.getItem(ROOM_PRODUCTION_KEY);
              if (saved) {
                try {
                  const parsed = JSON.parse(saved);
                  if (parsed && typeof parsed === 'object') {
                    adapter.saveData('room_production_config', 'current', parsed);
                    setRoomProductionConfig(migrateRoomProductionConfig(parsed));
                  }
                } catch { /* ignore */ }
              }
            }

            // number_config
            if (loadedNumber) {
              setNumberConfig(migrateNumberConfig(loadedNumber));
            } else {
              const saved = localStorage.getItem(NUMBER_CONFIG_KEY);
              if (saved) {
                try {
                  const parsed = JSON.parse(saved);
                  if (parsed && typeof parsed === 'object') {
                    adapter.saveData('number_config', 'current', parsed);
                    setNumberConfig(migrateNumberConfig(parsed));
                  }
                } catch { /* ignore */ }
              }
            }

            // 第三批次（使用 requestIdleCallback 在浏览器空闲时加载次要数据）
            const startTertiary = async () => {
              if (cancelled) return;
              try {
                const [loadedAttendance, loadedPiecework, loadedBsmEmployees, loadedBsmAttendance] = await Promise.all([
                  adapter.loadData('attendance_records', 'all'),
                  adapter.loadData('piecework_records', 'all'),
                  adapter.loadData('bsm_employees', 'all'),
                  adapter.loadData('bsm_attendance_records', 'all'),
                ]);

                if (cancelled) return;

                // attendance_records（IndexedDB 为 SSOT）
                if (loadedAttendance) {
                  setAttendanceRecords(loadedAttendance);
                  // 自愈：用 IDB 新数据回写 localStorage 陈旧镜像（只写不读）
                  mirrorAttendanceToLocalStorage('attendance_records', loadedAttendance);
                } else {
                  const savedAttendance = localStorage.getItem(ATTENDANCE_STORAGE_KEY);
                  if (savedAttendance) {
                    try {
                      const parsed = JSON.parse(savedAttendance);
                      if (Array.isArray(parsed) && parsed.length > 0) {
                        // IDB 无数据时从 localStorage 迁移（一次性）
                        adapter.saveData('attendance_records', 'all', parsed);
                        setAttendanceRecords(parsed);
                      }
                    } catch { /* ignore */ }
                  } else {
                    // 注意：不再生成 2026-07 演示考勤（避免空客户端自填充假数据）。
                  }
                }
                // B2：考勤数据加载完成，打开编辑门闩（无论是否有数据）
                setAttendanceReady(true);

                // piecework_records
                if (loadedPiecework) {
                  setPieceworkRecords(loadedPiecework);
                } else {
                  const savedPiecework = localStorage.getItem(PIECEWORK_STORAGE_KEY);
                  if (savedPiecework) {
                    try {
                      const parsed = JSON.parse(savedPiecework);
                      if (Array.isArray(parsed)) {
                        const migrated = parsed.map((r: any) => migratePieceworkRecord(r)).filter(Boolean) as IPieceworkRecord[];
                        adapter.saveData('piecework_records', 'all', migrated);
                        setPieceworkRecords(migrated);
                      }
                    } catch { /* ignore */ }
                  }
                }

                // bsm_employees（同样：空数组 [] 不能当作有效数据，否则镜像兜底永不执行）
                if (Array.isArray(loadedBsmEmployees) && loadedBsmEmployees.length > 0) {
                  const list = loadedBsmEmployees as IEmployee[];
                  const refreshed = refreshAgesFromIdCard(list);
                  if (refreshed !== list) {
                    try { adapter.saveData('bsm_employees', 'all', refreshed); } catch { /* ignore */ }
                  }
                  setBsmEmployees(refreshed);
                } else {
                  const savedBsm = localStorage.getItem(BSM_EMPLOYEES_STORAGE_KEY);
                  if (savedBsm) {
                    try {
                      const parsed = JSON.parse(savedBsm) as IEmployee[];
                      if (Array.isArray(parsed) && parsed.length > 0) {
                        const refreshed = refreshAgesFromIdCard(parsed);
                        if (refreshed !== parsed) {
                          try { localStorage.setItem(BSM_EMPLOYEES_STORAGE_KEY, JSON.stringify(refreshed)); } catch { /* ignore */ }
                        }
                        void adapter.saveData('bsm_employees', 'all', refreshed);
                        setBsmEmployees(refreshed);
                      }
                    } catch { /* ignore */ }
                  }
                }
                // 双孢菇员工表读取结束 → 打开写回门闩
                setBsmEmployeesReady(true);

                // bsm_attendance_records（IndexedDB 为 SSOT）
                if (loadedBsmAttendance) {
                  setBsmAttendanceRecords(loadedBsmAttendance);
                  // 自愈：用 IDB 新数据回写 localStorage 陈旧镜像（只写不读）
                  mirrorAttendanceToLocalStorage('bsm_attendance_records', loadedBsmAttendance);
                } else {
                  const savedBsmAttendance = localStorage.getItem(BSM_ATTENDANCE_STORAGE_KEY);
                  if (savedBsmAttendance) {
                    const parsed = JSON.parse(savedBsmAttendance) as IAttendanceRecord[];
                    if (Array.isArray(parsed) && parsed.length > 0) {
                      adapter.saveData('bsm_attendance_records', 'all', parsed);
                      setBsmAttendanceRecords(parsed);
                    }
                  } else {
                    // 注意：不再生成 bsm 演示考勤（与 lr 同步，避免假数据填充）。
                  }
                }
                // B2：bsm 考勤数据加载完成，打开编辑门闩
                setBsmAttendanceReady(true);
              } catch { /* ignore */ } finally {
                // 加载异常也要放行写回（降级为可编辑），避免门闩永远关闭导致改动无法保存
                if (!cancelled) {
                  setAttendanceReady(true);
                  setBsmAttendanceReady(true);
                  setEmployeesReady(true);
                  setBsmEmployeesReady(true);
                }
              }
            };

            if ('requestIdleCallback' in window) {
              (window as any).requestIdleCallback(startTertiary);
            } else {
              setTimeout(startTertiary, 100);
            }

            setStorageLoaded(true);
          } catch { /* ignore */ }
        }, 0);
      } catch {
        // IndexedDB 不可用时降级到 localStorage
        loadFromLocalStorage();
        setStorageLoaded(true);
        // 降级模式下无加载窗口，直接打开考勤门闩
        setAttendanceReady(true);
        setBsmAttendanceReady(true);
        setEmployeesReady(true);
        setBsmEmployeesReady(true);
      }
    };

    loadData();
    return () => { cancelled = true; };
  }, []);

  // 防抖持久化：使用 IndexedDB + 防抖机制保存数据
  // B2：考勤写入须等 IDB（SSOT）加载完成（attendanceReady），避免启动阶段把
  // 初始空数组/中间态写入 IDB 造成数据覆盖。
  // 2026-12-17：员工表同样加就绪门闩（employeesReady / bsmEmployeesReady），
  // 两个部门各自独立 —— 鹿茸菇的数据不会因为双孢菇还没加载完而被门闩拖住或反向覆盖。
  useEffect(() => {
    if (!storageLoaded || !employeesReady) return;
    debouncedSave('employees', 'all', employees);
    markDataChanged('employees', employees);
  }, [employees, storageLoaded, employeesReady, debouncedSave]);

  useEffect(() => {
    if (!storageLoaded || !attendanceReady) return;
    debouncedSave('attendance_records', 'all', attendanceRecords);
    markDataChanged('attendance_records', attendanceRecords);
  }, [attendanceRecords, storageLoaded, attendanceReady, debouncedSave]);

  useEffect(() => {
    if (!storageLoaded || !bsmAttendanceReady) return;
    debouncedSave('bsm_attendance_records', 'all', bsmAttendanceRecords);
    markDataChanged('bsm_attendance_records', bsmAttendanceRecords);
  }, [bsmAttendanceRecords, storageLoaded, bsmAttendanceReady, debouncedSave]);

  useEffect(() => {
    if (!storageLoaded) return;
    debouncedSave('piecework_records', 'all', pieceworkRecords);
    markDataChanged('piecework_records', pieceworkRecords);
  }, [pieceworkRecords, storageLoaded, debouncedSave]);

  useEffect(() => {
    if (!storageLoaded) return;
    debouncedSave('mushroom_config', 'current', mushroomConfig);
  }, [mushroomConfig, storageLoaded, debouncedSave]);

  useEffect(() => {
    if (!storageLoaded) return;
    debouncedSave('shift_config', 'current', shiftConfig);
  }, [shiftConfig, storageLoaded, debouncedSave]);

  useEffect(() => {
    if (!storageLoaded) return;
    debouncedSave('room_production_config', 'current', roomProductionConfig);
  }, [roomProductionConfig, storageLoaded, debouncedSave]);

  useEffect(() => {
    if (!storageLoaded) return;
    debouncedSave('number_config', 'current', numberConfig);
  }, [numberConfig, storageLoaded, debouncedSave]);

  useEffect(() => {
    if (!storageLoaded || !bsmEmployeesReady) return;
    debouncedSave('bsm_employees', 'all', bsmEmployees);
  }, [bsmEmployees, storageLoaded, bsmEmployeesReady, debouncedSave]);

  // 应用关闭前 flush 所有待保存数据
  useEffect(() => {
    const handleBeforeUnload = () => {
      flushStorage();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      flushStorage();
    };
  }, [flushStorage]);

  // B2：30 秒兜底 flush——防抖窗口（≤2s）内的数据周期性强制落盘，
  // 覆盖进程被强杀（无 beforeunload）场景，最大限度减少丢失窗口。
  useEffect(() => {
    if (!storageLoaded) return;
    const timer = setInterval(() => {
      flushStorage();
    }, 30 * 1000);
    return () => clearInterval(timer);
  }, [storageLoaded, flushStorage]);

  // 增量同步拉取到服务器变更后：flush 本地待写数据，再重新加载受影响的表
  useEffect(() => {
    const handleDataUpdated = (e: Event) => {
      const detail = (e as CustomEvent<{ changedTables?: string[] }>).detail;
      const changedTables = detail?.changedTables;
      if (!Array.isArray(changedTables) || changedTables.length === 0) return;
      flushStorage();
      void reloadFromStorage(changedTables);
    };
    window.addEventListener(DATA_UPDATED_EVENT, handleDataUpdated);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, handleDataUpdated);
  }, [flushStorage, reloadFromStorage]);

  // 保存侧边栏宽度
  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth));
    } catch {
      // ignore
    }
  }, [sidebarWidth]);

  // === 初始化日志收集器（数据传输已改为纯手动，不再自动启动同步） ===
  useEffect(() => {
    if (!storageLoaded) return;
    // 首屏渲染完成后再启动日志收集，避免系统打开时被日志/同步/网络探测拖慢。
    const startupTimer = setTimeout(() => {
      initLogCollector();
    }, 3000);
    return () => {
      clearTimeout(startupTimer);
      stopLogCollector();
    };
  }, [storageLoaded]);

  const refreshData = useCallback(() => {
    // 重置为「空 + 默认配置」，不再 demo 填充假人员/假考勤（避免再次出现 8 个 mock 员工）
    setEmployees([]);
    setAttendanceRecords([]);
    setShiftConfig(DEFAULT_SHIFT_CONFIG);
    setRoomProductionConfig(DEFAULT_ROOM_PRODUCTION_CONFIG);
    setNumberConfig(DEFAULT_NUMBER_CONFIG);
    setBsmEmployees([]);
    setBsmAttendanceRecords([]);

    const adapter = storageRef.current;
    adapter.saveData('employees', 'all', []).catch(() => {});
    adapter.saveData('attendance_records', 'all', []).catch(() => {});
    adapter.saveData('piecework_records', 'all', []).catch(() => {});
    adapter.saveData('mushroom_config', 'current', DEFAULT_MUSHROOM_CONFIG).catch(() => {});
    adapter.saveData('shift_config', 'current', DEFAULT_SHIFT_CONFIG).catch(() => {});
    adapter.saveData('room_production_config', 'current', DEFAULT_ROOM_PRODUCTION_CONFIG).catch(() => {});
    adapter.saveData('number_config', 'current', DEFAULT_NUMBER_CONFIG).catch(() => {});
    adapter.saveData('bsm_employees', 'all', []).catch(() => {});
    adapter.saveData('bsm_attendance_records', 'all', []).catch(() => {});

    // 清理已废弃的岗位评定 localStorage key
    DEPRECATED_POSITION_EVAL_KEYS.forEach(k => localStorage.removeItem(k));
    localStorage.setItem(EMPLOYEES_STORAGE_KEY, JSON.stringify([]));
    localStorage.setItem(ATTENDANCE_STORAGE_KEY, JSON.stringify([]));
    localStorage.setItem(SHIFT_CONFIG_KEY, JSON.stringify(DEFAULT_SHIFT_CONFIG));
    localStorage.setItem(ROOM_PRODUCTION_KEY, JSON.stringify(DEFAULT_ROOM_PRODUCTION_CONFIG));
    localStorage.setItem(NUMBER_CONFIG_KEY, JSON.stringify(DEFAULT_NUMBER_CONFIG));
    localStorage.setItem(BSM_EMPLOYEES_STORAGE_KEY, JSON.stringify([]));
    localStorage.setItem(BSM_ATTENDANCE_STORAGE_KEY, JSON.stringify([]));
    toast.info('数据已重置为默认值');
  }, []);

  // 侧边栏拖拽调整宽度
  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = sidebarWidth;

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const delta = moveEvent.clientX - startX;
      const newWidth = Math.max(160, Math.min(400, startWidth + delta));
      setSidebarWidth(newWidth);
    };

    const handleMouseUp = () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  // 当前激活的导航项
  const currentPath = location.pathname.replace(/^\//, '') || 'personnel';

  /** 应用内悬浮窗（Web 端/桌面独立窗口不可用时的兜底）：当前展开的功能 */
  const [inlineFloatFeature, setInlineFloatFeature] = useState<FloatFeatureKey | null>(null);

  /**
   * 打开「独立窗口」功能
   *   - Electron 桌面端 → 主进程新建系统级窗口（可拖到桌面任意位置）
   *   - Web 端 → 应用内可拖动悬浮窗，不阻塞主界面操作
   */
  const openFloatingFeature = useCallback(async (key: FloatFeatureKey) => {
    const mode = await openFloatFeature(key);
    if (mode === 'inline') setInlineFloatFeature(key);
  }, []);

  /**
   * 点击导航项
   *
   * 2026-12-08：改为接收整个 item —— 「生产耗材 / 劳保耗材」这类快捷入口需要带筛选参数
   * 跳到申购计划页（`to: '/purchase?cat=...&act=export'`），不能再简单拼 `/<key>`。
   */
  const handleNavClick = (item: INavItem | string) => {
    const key = typeof item === 'string' ? item : item.key;
    // 独立窗口类功能项：点击直接开窗，不切换主界面路由
    // （鹿茸菇 attendance-query / task-memo；双孢菇 bsm-attendance-query / bsm-task-memo）
    if (isFloatFeatureKey(key)) {
      void openFloatingFeature(key);
      return;
    }
    const to = typeof item === 'string' ? `/${key}` : (item.to || `/${key}`);
    navigate(to);
  };

  /** 三级子项展开状态（2026-12-08：仅「双孢菇生产部 → 数据分析」用到） */
  const [expandedSubNav, setExpandedSubNav] = useState<Record<string, boolean>>({});
  const toggleSubNav = (key: string) => {
    setExpandedSubNav((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleNavGroup = (groupId: string) => {
    setExpandedNavGroups((prev) => ({
      ...prev,
      [groupId]: prev[groupId] === false,
    }));
  };

  /**
   * 只读会话下的数据写入守卫（2026-12-20）
   *
   * 包装向下分发的 setState：只读查看期间，任何通过上下文改业务数据的调用
   * 都直接变成空操作并留下 console 记录 —— 避免出现「点了看起来变了、
   * 刷新又没了」的假禁用（典型：智能考勤点格子、看板里改人员）。
   * 载入数据走的是 Layout 内部的原始 setState，不受影响。
   */
  const guardSetter = useCallback(
    <T,>(label: string, setter: React.Dispatch<React.SetStateAction<T>>) =>
      ((action: React.SetStateAction<T>) => {
        if (isWriteBlocked()) {
          notifyBlockedWrite('数据写入', label);
          return;
        }
        setter(action);
      }) as React.Dispatch<React.SetStateAction<T>>,
    [],
  );

  const setEmployeesRO = useMemo(() => guardSetter('人员信息', setEmployees), [guardSetter, setEmployees]);
  const setAttendanceRO = useMemo(() => guardSetter('智能考勤', setAttendanceRecords), [guardSetter, setAttendanceRecords]);
  const setPieceworkRO = useMemo(() => guardSetter('计件记录', setPieceworkRecords), [guardSetter, setPieceworkRecords]);
  const setMushroomConfigRO = useMemo(() => guardSetter('菌菇配置', setMushroomConfig), [guardSetter, setMushroomConfig]);
  const setShiftConfigRO = useMemo(() => guardSetter('班次配置', setShiftConfig), [guardSetter, setShiftConfig]);
  const setRoomProductionRO = useMemo(() => guardSetter('产能配置', setRoomProductionConfig), [guardSetter, setRoomProductionConfig]);
  const setNumberConfigRO = useMemo(() => guardSetter('编号配置', setNumberConfig), [guardSetter, setNumberConfig]);
  const setBsmEmployeesRO = useMemo(() => guardSetter('双孢菇人员信息', setBsmEmployees), [guardSetter, setBsmEmployees]);
  const setBsmAttendanceRO = useMemo(() => guardSetter('双孢菇智能考勤', setBsmAttendanceRecords), [guardSetter, setBsmAttendanceRecords]);

  const navContext = useMemo(
    () => ({
      employees,
      setEmployees: setEmployeesRO,
      attendanceRecords,
      setAttendanceRecords: setAttendanceRO,
      pieceworkRecords,
      setPieceworkRecords: setPieceworkRO,
      mushroomConfig,
      setMushroomConfig: setMushroomConfigRO,
      shiftConfig,
      setShiftConfig: setShiftConfigRO,
      roomProductionConfig,
      setRoomProductionConfig: setRoomProductionRO,
      numberConfig,
      setNumberConfig: setNumberConfigRO,
      refreshData,
      bsmEmployees,
      setBsmEmployees: setBsmEmployeesRO,
      bsmAttendanceRecords,
      setBsmAttendanceRecords: setBsmAttendanceRO,
      attendanceReady,
      bsmAttendanceReady,
      department: 'lr' as const,
    }),
    [employees, attendanceRecords, pieceworkRecords, mushroomConfig, shiftConfig, roomProductionConfig, numberConfig, refreshData, bsmEmployees, bsmAttendanceRecords, attendanceReady, bsmAttendanceReady,
      setEmployeesRO, setAttendanceRO, setPieceworkRO, setMushroomConfigRO, setShiftConfigRO, setRoomProductionRO, setNumberConfigRO, setBsmEmployeesRO, setBsmAttendanceRO]
  );

  // 弹窗开关上下文：memo 化，避免每次切页（Layout 因 useLocation 重渲染）
  // 都产生新的 value 对象，导致所有 useDialog() 消费组件无谓重渲染
  const dialogContextValue = useMemo(
    () => ({
      helpOpen, setHelpOpen,
      aboutOpen, setAboutOpen,
      loginOpen, setLoginOpen,
      serverManageOpen, setServerManageOpen,
      downloadClientOpen, setDownloadClientOpen,
      themeOpen, setThemeOpen,
      logout: handleLogout,
      isLoggedIn: !!currentUser,
    }),
    [helpOpen, aboutOpen, loginOpen, serverManageOpen, downloadClientOpen, themeOpen, handleLogout, currentUser]
  );

  const personnelContext = useMemo<PersonnelContextType>(
    () => ({ employees, setEmployees: setEmployeesRO, attendanceRecords, setAttendanceRecords: setAttendanceRO }),
    [employees, attendanceRecords, setEmployeesRO, setAttendanceRO]
  );

  const productionContext = useMemo<ProductionContextType>(
    () => ({
      pieceworkRecords, setPieceworkRecords: setPieceworkRO,
      mushroomConfig, setMushroomConfig: setMushroomConfigRO,
      shiftConfig, setShiftConfig: setShiftConfigRO,
      roomProductionConfig, setRoomProductionConfig: setRoomProductionRO,
      numberConfig, setNumberConfig: setNumberConfigRO,
    }),
    [pieceworkRecords, mushroomConfig, shiftConfig, roomProductionConfig, numberConfig,
      setPieceworkRO, setMushroomConfigRO, setShiftConfigRO, setRoomProductionRO, setNumberConfigRO]
  );

  const bsmContextValue = useMemo<BsmContextType>(
    () => ({ bsmEmployees, setBsmEmployees: setBsmEmployeesRO, bsmAttendanceRecords, setBsmAttendanceRecords: setBsmAttendanceRO }),
    [bsmEmployees, bsmAttendanceRecords, setBsmEmployeesRO, setBsmAttendanceRO]
  );

  return (
    <PersonnelContext.Provider value={personnelContext}>
        <ProductionContext.Provider value={productionContext}>
          <BsmContext.Provider value={bsmContextValue}>
            <AppDataContext.Provider value={navContext}>
              <DialogContext.Provider value={dialogContextValue}>
        <div className="flex h-screen bg-background overflow-hidden app-shell-grid">
          {/* 左侧导航栏 */}
          <aside
            className="side-mycelium flex flex-col border-r border-border bg-card h-full shrink-0 transition-all duration-200"
            style={{ width: sidebarCollapsed ? 56 : sidebarWidth }}
          >
            {/* Logo 区域 */}
            <div className="flex items-center gap-2 px-3 h-12 border-b border-border shrink-0">
              <img
                src={logoIcon}
                alt="壹朵蘑菇 办公系统"
                className="size-7 rounded-md object-contain shrink-0"
              />
              {!sidebarCollapsed && (
                <div className="min-w-0">
                  <h1 className="text-sm font-semibold text-foreground truncate leading-tight bg-clip-text text-transparent brand-grad-bg">
                    壹朵蘑菇
                  </h1>
                  <p className="text-2xs text-muted-foreground truncate leading-tight">
                    办公系统
                  </p>
                </div>
              )}
            </div>

            {/* 导航菜单 */}
            {!sidebarCollapsed && navHintVisible && currentUser && (
              <div className="mx-2 mt-2 rounded-md border border-border/60 bg-muted/40 px-2 py-1.5 text-2xs text-muted-foreground flex items-start gap-1.5">
                <GripVertical className="size-3 shrink-0 mt-0.5" />
                <span className="flex-1 leading-relaxed">长按模块名 1 秒可拖动排序（首次使用提示）</span>
                <button
                  type="button"
                  onClick={dismissNavHint}
                  title="不再提示"
                  aria-label="不再提示"
                  className="shrink-0 hover:text-foreground transition-colors"
                >
                  <X className="size-3" />
                </button>
              </div>
            )}
            <nav className="flex-1 overflow-y-auto py-2 px-2 space-y-0.5">
              {orderedPanelGroups.map((group, groupIndex) => {
                // 2026-12-20：每个分组包一层 Fragment，「AI 助手」入口紧跟在 HRM管理 分组后面
                const groupEl = (() => {
                    // 组内项按 canView 过滤（与管理端预览 / 页面 gate 一致）：
                    // 独立窗口类功能项（attendance-query / task-memo）同样参与过滤；
                    // 带 children 的父项（数据分析）没有自己的页面，只要子项有可见的就显示。
                    const visibleItems = group.items.filter((it) => {
                      if (!currentUser) return false;
                      if (it.children && it.children.length > 0) {
                        return it.children.some((c) => hasAreaPermission(currentUser.role, c.key, currentUser.permissions));
                      }
                      return hasAreaPermission(currentUser.role, it.key, currentUser.permissions);
                    });

                    /**
                     * 分组是否显示（2026-12-08 调整）
                     *
                     * 原来是「组没权限 → 整组不渲染」。生产监测并入鹿茸菇生产部后，
                     * 这三个入口的 area 仍挂在 `production_monitor` 分组下判定，
                     * 而 HR / 劳务这类角色没有「鹿茸菇生产部」组权限 —— 若继续只看组权限，
                     * 他们就会彻底看不到监测看板（功能丢失）。
                     * 所以现在：**组本身有权限，或组内还有可见项 → 就显示**。
                     */
                    const isGroupAllowed = !!currentUser && (
                      hasGroupPermission(currentUser?.role, group.groupId, currentUser?.permissions)
                      || visibleItems.length > 0
                    );
                    if (!isGroupAllowed) return null;
                    if (visibleItems.length === 0) return null; // 组内无任何可见项 → 整组不渲染

                    const isGroupExpanded = sidebarCollapsed ? true : expandedNavGroups[group.groupId] !== false;
                    // 上方留白：取「本组之前仍可见的分组数」决定间距，避免隐藏组留下的空档
                    const visiblePrevCount = orderedPanelGroups
                      .slice(0, groupIndex)
                      .filter((g) => !!currentUser && hasGroupPermission(currentUser?.role, g.groupId, currentUser?.permissions))
                      .length;

                    // ===== 图标栏模式（侧边栏收起）：一级模块只显示图标，点击弹出「玻璃停靠栏」 =====
                    if (sidebarCollapsed) {
                      const anyActive = visibleItems.some((it) => it.key === currentPath);
                      const GroupIcon = visibleItems[0]?.icon ?? Package;
                      const isOpen = navFlyout?.groupId === group.groupId;
                      return (
                        <div key={group.groupId} className={cn(visiblePrevCount > 0 ? 'pt-2' : '')}>
                          <button
                            type="button"
                            data-nav-group={group.groupId}
                            className={cn(
                              'w-full h-9 rounded-md flex items-center justify-center transition-colors relative',
                              anyActive || isOpen
                                ? 'bg-primary/15 text-primary'
                                : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                              navDragVisual?.kind === 'group' && navDragVisual.groupId === group.groupId && 'opacity-40 ring-2 ring-primary/40',
                              navDropTarget === group.groupId && 'ring-2 ring-primary/60',
                            )}
                            title={group.label}
                            aria-haspopup="menu"
                            aria-expanded={isOpen}
                            onPointerDown={(e) => beginNavLongPress(e, 'group', group.groupId)}
                            onClick={(e) => {
                              if (suppressNavClickRef.current) return;
                              const rect = e.currentTarget.getBoundingClientRect();
                              setNavFlyout((prev) =>
                                prev?.groupId === group.groupId ? null : { groupId: group.groupId, top: rect.top }
                              );
                            }}
                          >
                            {'iconSrc' in group && group.iconSrc ? (
                              <img src={group.iconSrc} alt="" className="size-5 rounded object-cover shrink-0" />
                            ) : (
                              <GroupIcon className="size-4 shrink-0" />
                            )}
                          </button>
                        </div>
                      );
                    }

                    return (
                      <div key={group.groupId} className={cn(visiblePrevCount > 0 ? 'pt-3' : '')}>
                        <button
                          type="button"
                          data-nav-group={group.groupId}
                          className={cn(
                            // 2026-11-06 用户口径：一级标题字号 > 二级标题字号
                            'w-full flex items-center justify-between gap-2 px-2.5 pb-1.5 pt-1 text-sm font-semibold rounded-md transition-colors',
                            'text-foreground/75 hover:bg-muted hover:text-foreground',
                            navDragVisual?.kind === 'group' && navDragVisual.groupId === group.groupId && 'opacity-40 ring-2 ring-primary/40',
                            navDropTarget === group.groupId && 'ring-2 ring-primary/60',
                          )}
                          onPointerDown={(e) => beginNavLongPress(e, 'group', group.groupId)}
                          onClick={() => {
                            if (suppressNavClickRef.current) return;
                            toggleNavGroup(group.groupId);
                          }}
                          aria-expanded={isGroupExpanded}
                          title={`${isGroupExpanded ? '收起' : '展开'}${group.label}`}
                        >
                          <span className="min-w-0 flex items-center gap-1.5 truncate">
                            {'iconSrc' in group && group.iconSrc && (
                              <img
                                src={group.iconSrc}
                                alt=""
                                className="size-[18px] rounded-sm object-cover shrink-0"
                              />
                            )}
                            <span className="truncate">{group.label}</span>
                          </span>
                          <ChevronDown
                            className={cn(
                              'size-3 transition-transform',
                              isGroupExpanded ? 'rotate-0' : '-rotate-90'
                            )}
                          />
                        </button>
                        {isGroupExpanded && (
                          // nav-stagger：展开时子项按 index 错落复现（CSS 见 index.css）
                          <div className="space-y-0.5 nav-stagger">
                            {visibleItems.map((item, itemIndex) => {
                              const hasChildren = !!item.children && item.children.length > 0;
                              const subOpen = !!expandedSubNav[item.key];
                              const isActive = currentPath === item.key
                                || (hasChildren && (item.children || []).some((c) => c.key === currentPath));
                              const Icon = item.icon;
                              return (
                                <div key={item.key}>
                                <button
                                  data-nav-item={`${group.groupId}|${item.key}`}
                                  style={{ animationDelay: `${Math.min(itemIndex, 12) * 26}ms` }}
                                  className={cn(
                                    'w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs transition-colors',
                                    isActive
                                      ? 'bg-primary/10 text-primary font-medium nav-active nav-fluid relative'
                                      : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                                    navDragVisual?.kind === 'item' && navDragVisual.groupId === group.groupId && navDragVisual.itemKey === item.key
                                      && 'opacity-40 ring-2 ring-primary/40',
                                    navDropTarget === `${group.groupId}|${item.key}` && 'ring-2 ring-primary/60',
                                  )}
                                  onPointerDown={(e) => beginNavLongPress(e, 'item', group.groupId, item.key)}
                                  onClick={() => {
                                    if (suppressNavClickRef.current) return;
                                    // 带三级子项的父项：点击只展开/收起，不做路由跳转
                                    if (hasChildren) {
                                      toggleSubNav(item.key);
                                      return;
                                    }
                                    handleNavClick(item);
                                  }}
                                  onMouseEnter={() => { if (!hasChildren) preload(item.key); }}
                                  onFocus={() => { if (!hasChildren) preload(item.key); }}
                                  aria-expanded={hasChildren ? subOpen : undefined}
                                  title={item.label}
                                >
                                  <Icon className="size-4 shrink-0" />
                                  {/* 2026-11-06 用户口径：二级项只显示二级标题，不再带「一级标题 > 」前缀 */}
                                  <span className="min-w-0 flex-1 truncate text-left">{item.label}</span>
                                  {hasChildren && (
                                    <ChevronDown
                                      className={cn('size-3 shrink-0 transition-transform', subOpen ? 'rotate-0' : '-rotate-90')}
                                    />
                                  )}
                                </button>
                                {hasChildren && subOpen && (
                                  <div className="mt-0.5 space-y-0.5 nav-stagger">
                                    {(item.children || [])
                                      .filter((c) => !currentUser || hasAreaPermission(currentUser.role, c.key, currentUser.permissions))
                                      .map((child) => {
                                      const ChildIcon = child.icon;
                                      const childActive = currentPath === child.key;
                                      return (
                                        <button
                                          key={child.key}
                                          data-nav-item={`${group.groupId}|${child.key}`}
                                          className={cn(
                                            'w-full flex items-center gap-2 pl-7 pr-2.5 py-1.5 rounded-md text-2xs transition-colors',
                                            childActive
                                              ? 'bg-primary/10 text-primary font-medium nav-active nav-fluid relative'
                                              : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                                          )}
                                          onClick={() => {
                                            if (suppressNavClickRef.current) return;
                                            handleNavClick(child);
                                          }}
                                          onMouseEnter={() => preload(child.key)}
                                          onFocus={() => preload(child.key)}
                                          title={child.label}
                                        >
                                          <ChildIcon className="size-3.5 shrink-0" />
                                          <span className="min-w-0 truncate">{child.label}</span>
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                })();
                return (
                  <Fragment key={group.groupId}>
                    {groupEl}
                    {group.groupId === 'hrm' && groupEl !== null && canUseAiAssistant && (
                      <AiAssistantNavEntry
                        collapsed={sidebarCollapsed}
                        active={currentPath === 'ai-assistant'}
                        onOpen={() => navigate('/ai-assistant')}
                      />
                    )}
                  </Fragment>
                );
              })}
              {/* HRM管理 整组对当前角色不可见时：AI 助手入口退到导航列表末尾 */}
              {!hrmGroupVisible && canUseAiAssistant && (
                <AiAssistantNavEntry
                  collapsed={sidebarCollapsed}
                  active={currentPath === 'ai-assistant'}
                  onOpen={() => navigate('/ai-assistant')}
                />
              )}
            </nav>

            {/* 底部工具按钮（2026-12-24 精简：关于 → 用户名 → 数据库 → 服务器检测；
                全量备份收进「数据库」，模块排序/快速跳转收进「关于」，退出登录收进「设置」） */}
            <div className="border-t border-border px-2 py-2 space-y-0.5">
              <button
                data-feedback-about-anchor
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-sm text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                onClick={() => setAboutOpen(true)}
                title="关于（含模块排序、快速跳转）"
              >
                <Info className="size-4 shrink-0" />
                {!sidebarCollapsed && <span>关于</span>}
              </button>
              {currentUser ? (
                <>
                  <div
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-sm bg-primary/5 text-primary transition-colors"
                    title={`已登录：${currentUser.display_name || currentUser.username}（${currentUser.role}）`}
                  >
                    <UserCircle className="size-4 shrink-0" />
                    {!sidebarCollapsed && (
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-xs">
                          {currentUser.display_name || currentUser.username}
                        </div>
                        <div className="text-2xs text-muted-foreground truncate">
                          {getRoleLabel(currentUser.role, currentUser.role_name)}
                        </div>
                      </div>
                    )}
                  </div>
                  {/* 数据库：上传数据 / 下载数据 / 备份包 / 全量备份，点击弹出整合菜单 */}
                  <button
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-sm text-muted-foreground hover:bg-muted hover:text-foreground transition-colors disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                    onClick={() => setDbMenuOpen(true)}
                    title="数据库（上传数据 / 下载数据 / 备份包 / 全量备份）"
                  >
                    <Database className="size-4 shrink-0" />
                    {!sidebarCollapsed && <span>数据库</span>}
                  </button>
                </>
              ) : (
                <button
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-sm text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                  onClick={() => setLoginOpen(true)}
                  title={netStatus.online ? '登录' : '登录（首次登录需联网）'}
                >
                  <LogIn className="size-4 shrink-0" />
                  {!sidebarCollapsed && <span>登录</span>}
                </button>
              )}
              {/* 网络状态指示器：手动模式下仅作为参考标识，使用 navigator.onLine 同步读取 */}
              <NetworkIndicator sidebarCollapsed={sidebarCollapsed} />
              {/* 2026-09-29：网页端「服务器管理」入口移除显示（代码保留，ServerManageDialog 与
                  serverManageOpen 状态未删；维护兜底页中的入口保留，仅在服务探测失败时可达） */}
              {/* 下载客户端按钮：仅网页版显示，客户端中隐藏 */}
              {!inElectron && (
                <button
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-sm text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                  onClick={() => setDownloadClientOpen(true)}
                  title="下载客户端（提示：仅支持win64位系统）"
                >
                  <Monitor className="size-4 shrink-0" />
                  {!sidebarCollapsed && <span>下载客户端</span>}
                </button>
              )}
            </div>

            {/* 折叠/展开按钮 */}
            <div className="border-t border-border px-2 py-1.5 flex justify-center">
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
              >
                {sidebarCollapsed ? (
                  <ChevronsRight className="size-3.5" />
                ) : (
                  <ChevronsLeft className="size-3.5" />
                )}
              </Button>
            </div>
          </aside>

          {/* ===== 一级模块「玻璃停靠栏」（侧边栏收起时点击图标弹出）===== */}
          {sidebarCollapsed && navFlyout && (() => {
            const group = orderedPanelGroups.find((g) => g.groupId === navFlyout.groupId);
            if (!group || !currentUser) return null;
            const items = group.items.filter((it) => {
              if (!currentUser) return false;
              if (it.children && it.children.length > 0) {
                return it.children.some((c) => hasAreaPermission(currentUser.role, c.key, currentUser.permissions));
              }
              return hasAreaPermission(currentUser.role, it.key, currentUser.permissions);
            });
            if (items.length === 0) return null;
            // 带三级子项的父项展开后多算两行高度，避免浮层被底部裁掉
            const subRows = items.reduce(
              (n, it) => n + (it.children && expandedSubNav[it.key] ? it.children.length : 0),
              0,
            );
            const panelHeight = 56 + (items.length + subRows) * 34;
            const top = Math.max(8, Math.min(navFlyout.top, window.innerHeight - panelHeight - 12));
            return (
              <div
                ref={flyoutRef}
                role="menu"
                className="nav-glass-dock fixed z-50 w-52 rounded-xl border border-border/70 shadow-2xl p-1.5"
                style={{ left: 60, top }}
              >
                <div className="px-2 pb-1.5 pt-1 text-2xs font-semibold text-muted-foreground flex items-center gap-1.5">
                  {'iconSrc' in group && group.iconSrc && (
                    <img src={group.iconSrc} alt="" className="size-4 rounded-sm object-cover shrink-0" />
                  )}
                  <span className="truncate">{group.label}</span>
                </div>
                <div className="space-y-0.5 nav-stagger">
                  {items.map((item, idx) => {
                    const Icon = item.icon;
                    const hasChildren = !!item.children && item.children.length > 0;
                    const isActive = currentPath === item.key
                      || (hasChildren && (item.children || []).some((c) => c.key === currentPath));
                    return (
                      <button
                        key={item.key}
                        type="button"
                        role="menuitem"
                        data-nav-item={`${group.groupId}|${item.key}`}
                        style={{ animationDelay: `${Math.min(idx, 12) * 24}ms` }}
                        className={cn(
                          'w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs transition-colors text-left',
                          isActive
                            ? 'bg-primary/15 text-primary font-medium'
                            : 'text-foreground/85 hover:bg-muted hover:text-foreground',
                          navDragVisual?.kind === 'item' && navDragVisual.groupId === group.groupId && navDragVisual.itemKey === item.key
                            && 'opacity-40 ring-2 ring-primary/40',
                          navDropTarget === `${group.groupId}|${item.key}` && 'ring-2 ring-primary/60',
                        )}
                        onPointerDown={(e) => beginNavLongPress(e, 'item', group.groupId, item.key)}
                        onClick={() => {
                          if (suppressNavClickRef.current) return;
                          setNavFlyout(null);
                          // 图标栏浮层里不做二级展开：带子项的父项直接进第一个子页面（看板分析）
                          handleNavClick(hasChildren ? (item.children![0]) : item);
                        }}
                        onMouseEnter={() => { if (!hasChildren) preload(item.key); }}
                      >
                        <Icon className="size-4 shrink-0" />
                        <span className="min-w-0 truncate">{item.label}</span>
                        {hasChildren && <ChevronDown className="size-3 shrink-0 -rotate-90 opacity-60" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          {/* 拖拽调整条 */}
          {!sidebarCollapsed && (
            <div
              className="w-1 cursor-col-resize bg-transparent hover:bg-primary/30 active:bg-primary/50 transition-colors shrink-0"
              onMouseDown={handleMouseDown}
            />
          )}

          {/* 右侧内容区域 */}
          <main className="flex-1 overflow-hidden flex flex-col">
            {/* 程序运维 · 只读查看指定用户数据操作条（仅程序运维或查看中显示） */}
            <OpsViewBar />
            {/* 全局离线/离线过期宽限横幅（在线时不渲染） */}
            <OfflineBanner />
            {/* 2026-12-12：桌面端不再用「本地 5173 dev server 是否运行」做功能门禁。
                桌面客户端加载的是打包后的 dist，数据全部走远程服务器，
                5173 启动与否跟功能可用性无关；维护页门禁只在 Web 端保留（见 app.tsx 的 WebAppGate）。 */}
            {(!inElectron || serverRunning) ? (
              <div className={cn('relative flex-1 overflow-hidden flex flex-col min-h-0', !currentUser && 'pointer-events-none select-none')}>
                <div className={cn('flex-1 overflow-hidden flex flex-col min-h-0', !currentUser && 'opacity-40 grayscale')}>
                  <Outlet />
                </div>
                {/* 统一确认层（2026-12-18 UI 收口）：全局单例，替代原生 confirm/prompt */}
                <ConfirmDialogHost />
                {/* 全局命令面板（Ctrl/Cmd+K）：仅导航，不做写操作 */}
                <CommandPalette items={paletteItems} enabled={!!currentUser} />
                {/* 2026-12-24：AI 助手悬浮窗模式（不弹遮罩、不影响其它功能操作） */}
                {currentUser && canUseAiAssistant && <AiFloatingAssistant />}
                {/* 未登录遮罩：所有功能区灰色不可编辑，提示登录（遮罩自身恢复可点击，否则「立即登录」按钮无法按下） */}
                {!currentUser && (
                  <div className="absolute inset-0 z-10 flex items-center justify-center bg-background/50 pointer-events-auto">
                    <div className="flex flex-col items-center gap-4 max-w-sm text-center px-6 py-8 rounded-xl border border-border bg-card shadow-sm">
                      <div className="size-14 rounded-full bg-muted flex items-center justify-center">
                        <LogIn className="size-6 text-muted-foreground" />
                      </div>
                      <div className="space-y-1">
                        <h2 className="text-lg font-semibold text-foreground">
                          {startupBlocked ? '需要联网校验' : '尚未登录'}
                        </h2>
                        <p className="text-sm text-muted-foreground">
                          {startupBlocked
                            ? '登录会话已过期超过 7 天且当前处于离线状态，为保护数据安全需联网后重新登录校验'
                            : '请先登录后再使用系统功能'}
                        </p>
                        {!currentUser && !startupBlocked && !netStatus.online && (
                          <p className="text-xs text-warning">当前处于离线状态：首次登录需联网</p>
                        )}
                      </div>
                      <Button onClick={() => setLoginOpen(true)}>
                        <LogIn className="size-4" />
                        立即登录
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center bg-gradient-to-br from-muted to-muted overflow-auto">
                <div className="flex flex-col items-center gap-6 max-w-md text-center px-6">
                  {/* 图标 */}
                  <div className="relative">
                    <div className="size-20 rounded-2xl bg-warning/15 flex items-center justify-center">
                      <Wrench className="size-10 text-warning" />
                    </div>
                    <div className="absolute -bottom-1 -right-1 size-7 rounded-full bg-destructive border-4 border-border flex items-center justify-center">
                      <span className="text-2xs font-bold text-white">!</span>
                    </div>
                  </div>

                  {/* 标题 */}
                  <div className="space-y-2">
                    <h1 className="text-2xl font-bold text-foreground">功能维护中.....</h1>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      本地开发服务器尚未启动，系统功能暂时不可用。
                      <br />
                      请点击侧边栏「服务器管理」启动服务器。
                    </p>
                  </div>

                  {/* 状态卡片 */}
                  <div className="w-full bg-card rounded-lg border border-border p-4 space-y-3 shadow-sm">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Server className="size-4 text-muted-foreground/80" />
                        <span className="text-sm font-medium text-foreground/85">服务器状态</span>
                      </div>
                      <span className="text-xs px-2.5 py-1 rounded-full font-medium bg-destructive/10 text-destructive border border-destructive/25">
                        未启动
                      </span>
                    </div>
                    <div className="text-xs text-muted-foreground/80 bg-muted rounded px-3 py-2">
                      服务器启动后，系统功能将自动恢复可用。
                    </div>
                  </div>

                  {/* 操作按钮 */}
                  <div className="flex items-center gap-3 w-full">
                    <button
                      onClick={() => setServerManageOpen(true)}
                      className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
                    >
                      <Server className="size-4" />
                      服务器管理
                    </button>
                    <button
                      onClick={() => window.location.reload()}
                      className="flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg border border-border text-muted-foreground hover:bg-muted transition-colors"
                    >
                      <RefreshCw className="size-4" />
                      刷新状态
                    </button>
                  </div>
                </div>
              </div>
            )}
          </main>
        </div>

        {/* 弹窗 */}
        <Suspense fallback={null}>
          {helpOpen && <HelpDialog open={helpOpen} onOpenChange={setHelpOpen} />}
          {/* 侧边栏功能模块排序（2026-11-29）：保存即持久化，随备份包导出/导入 */}
          <NavOrderDialog
            open={navOrderOpen}
            onOpenChange={setNavOrderOpen}
            groups={orderedPanelGroups.filter((g) => g.items.length > 0).map((g) => ({
              groupId: g.groupId,
              label: g.label,
              items: g.items.map((it) => ({ key: it.key, label: it.label })),
            }))}
            order={navOrder}
            onSave={(next) => {
              // 弹窗只调整组内顺序，保留长按拖拽产生的一级模块顺序
              const merged: NavOrderState = { ...next, groupOrder: navOrder.groupOrder };
              setNavOrder(merged);
              saveNavOrder(merged);
              toast.success('侧边栏排序已保存');
            }}
            onReset={() => {
              setNavOrder({ version: 1, groups: {}, groupOrder: [] });
              clearNavOrder();
              toast.success('已恢复默认排序');
            }}
          />
          {aboutOpen && (
            <AboutDialog
              open={aboutOpen}
              onOpenChange={setAboutOpen}
              onOpenNavOrder={() => { setAboutOpen(false); setNavOrderOpen(true); }}
              onOpenQuickJump={() => { setAboutOpen(false); openCommandPalette(); }}
            />
          )}
          {downloadClientOpen && <DownloadClientDialog open={downloadClientOpen} onOpenChange={setDownloadClientOpen} />}
          {/* 意见反馈入口已并入「帮助 → 意见反馈」标签页，不再显示悬浮按钮 */}
          {/* 全量备份弹窗：仅【李远灿】可打开 */}
          {canFullBackup && (
            <FullBackupDialog open={fullBackupOpen} onOpenChange={setFullBackupOpen} />
          )}
          {/* 独立窗口功能的应用内悬浮态（可拖动、可缩放、非模态，不阻塞主界面其它操作） */}
          {inlineFloatFeature && (
            <FloatingFeatureHost
              active={inlineFloatFeature}
              onClose={() => setInlineFloatFeature(null)}
            />
          )}
          {loginOpen && <LoginDialog open={loginOpen} onOpenChange={setLoginOpen} onLoginSuccess={handleLoginSuccess} />}
          {serverManageOpen && <ServerManageDialog open={serverManageOpen} onOpenChange={setServerManageOpen} />}
          {themeOpen && <ThemeDialog open={themeOpen} onOpenChange={setThemeOpen} />}
          {/* .mogubak 备份包导出/导入弹窗（离线可用的数据迁移通道） */}
          {backupPkgOpen && <BackupExportImportDialog open={backupPkgOpen} onOpenChange={setBackupPkgOpen} />}
          {/* 数据库整合菜单（2026-09-29：上传数据/下载数据/备份包 三合一入口） */}
          {dbMenuOpen && (
            <div
              className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50"
              onClick={() => setDbMenuOpen(false)}
            >
              <div
                className="w-[90%] max-w-sm bg-card rounded-lg border border-border shadow-xl p-5 space-y-3"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-semibold text-foreground flex items-center gap-2">
                    <Database className="size-5 text-primary" />
                    数据库
                  </h3>
                  <button
                    onClick={() => setDbMenuOpen(false)}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    ✕
                  </button>
                </div>
                <p className="text-xs text-muted-foreground">选择要执行的数据操作：</p>
                <div className="space-y-2">
                  <button
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-md border border-border text-left transition-colors hover:bg-muted disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                    onClick={() => { setDbMenuOpen(false); setDataBackupDialog({ open: true, mode: 'upload' }); }}
                  >
                    <span className="size-8 rounded-md bg-primary/10 text-primary flex items-center justify-center shrink-0">
                      <UploadCloud className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-foreground">上传数据</span>
                      <span className="block text-xs text-muted-foreground truncate">
                        {netStatus.online ? '业务数据 + 操作日志 → 服务器备份' : '当前离线，仍可尝试'}
                      </span>
                    </span>
                  </button>
                  <button
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-md border border-border text-left transition-colors hover:bg-muted disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                    onClick={() => { setDbMenuOpen(false); setDataBackupDialog({ open: true, mode: 'download' }); }}
                  >
                    <span className="size-8 rounded-md bg-info/10 text-info flex items-center justify-center shrink-0">
                      <CloudDownload className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-foreground">下载数据</span>
                      <span className="block text-xs text-muted-foreground truncate">
                        {netStatus.online ? '从服务器下载历史数据并合并到本地' : '当前离线，仍可尝试'}
                      </span>
                    </span>
                  </button>
                  <button
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-md border border-border text-left transition-colors hover:bg-muted"
                    onClick={() => { setDbMenuOpen(false); setBackupPkgOpen(true); }}
                  >
                    <span className="size-8 rounded-md bg-warning/10 text-warning flex items-center justify-center shrink-0">
                      <Package className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-foreground">备份包（导出/导入）</span>
                      <span className="block text-xs text-muted-foreground truncate">
                        .mogubak 本机文件，离线可用（含当前用户全部数据）
                      </span>
                    </span>
                  </button>
                  {/* 2026-12-24：全量备份从左下角收进「数据库」（仅【李远灿】账户显示） */}
                  {canFullBackup && (
                    <button
                      className="w-full flex items-center gap-3 px-3 py-2.5 rounded-md border border-border text-left transition-colors hover:bg-muted"
                      onClick={() => { setDbMenuOpen(false); setFullBackupOpen(true); }}
                    >
                      <span className="size-8 rounded-md bg-success/10 text-success flex items-center justify-center shrink-0">
                        <ShieldCheck className="size-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium text-foreground">全量备份</span>
                        <span className="block text-xs text-muted-foreground truncate">
                          一个用户一个备份文件夹，仅【李远灿】账户可用
                        </span>
                      </span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
          {/* B2：考勤同步冲突裁决弹窗（自监听冲突事件，无冲突时不渲染） */}
          <AttendanceConflictDialog />
          {/* 用户数据备份弹窗（手动上传/下载业务数据+操作日志） */}
          {dataBackupDialog.open && (
            <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50">
              <div className="w-[90%] max-w-md bg-card rounded-lg border border-border shadow-xl p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-semibold text-foreground">
                    {dataBackupDialog.mode === 'upload' ? '上传用户数据' : '下载历史数据'}
                  </h3>
                  <button
                    onClick={handleBackupClose}
                    disabled={backupInProgress}
                    className="text-muted-foreground hover:text-foreground disabled:opacity-50"
                  >
                    ✕
                  </button>
                </div>

                {!backupInProgress && !backupResult && (
                  <div className="space-y-3">
                    <div className="flex items-start gap-2 p-3 bg-warning/10 border border-warning/25 rounded-md">
                      <span className="text-warning text-lg">⚠</span>
                      <div className="text-sm text-warning">
                        <p className="font-medium">操作提示</p>
                        <p className="mt-1 text-warning">可能占用时间较长，建议闲暇时进行上传/下载记录。</p>
                        <p className="mt-1 text-warning">目标服务器：{getServerDisplayAddress()}</p>
                      </div>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {dataBackupDialog.mode === 'upload'
                        ? '将当前登录用户的操作历史数据和业务数据上传至公网服务器进行备份。'
                        : isReadonlyRole()
                          ? '将从公网服务器获取查阅数据快照（只读），仅用于监测看板/双孢菇数据分析展示，不写入本机业务数据、不影响自身备份。'
                          : '将当前登录用户的历史操作数据和业务数据从公网服务器下载至本地客户端。'}
                    </p>
                    {dataBackupDialog.mode === 'upload' && (
                      <label className="flex items-start gap-2 p-3 rounded-md border border-border cursor-pointer hover:bg-muted/50">
                        <input
                          type="checkbox"
                          className="mt-0.5 size-4 shrink-0"
                          checked={forceFullUpload}
                          onChange={(e) => setForceFullUpload(e.target.checked)}
                        />
                        <span className="text-sm text-foreground">
                          <span className="font-medium">强制全量上传</span>
                          <span className="block mt-1 text-xs text-muted-foreground">
                            忽略「数据未变更」判断，把所有业务数据重新上传一遍。仅当服务器数据落后于本机、或怀疑上次上传未真正生效时勾选。
                          </span>
                        </span>
                      </label>
                    )}
                    <div className="flex gap-3 pt-2">
                      <button
                        onClick={handleBackupConfirm}
                        className="flex-1 h-9 px-4 text-sm font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
                      >
                        确认操作
                      </button>
                      <button
                        onClick={handleBackupClose}
                        className="flex-1 h-9 px-4 text-sm font-medium rounded-md border border-border text-foreground hover:bg-muted transition-colors"
                      >
                        取消
                      </button>
                    </div>
                    {/* .mogubak 备份包入口（本机文件，离线可用的数据迁移通道） */}
                    <div className="pt-1 border-t border-border">
                      <button
                        onClick={() => { setDataBackupDialog({ open: false, mode: 'upload' }); setBackupPkgOpen(true); }}
                        className="w-full h-8 mt-2 text-xs text-muted-foreground hover:text-primary transition-colors flex items-center justify-center gap-1.5"
                        title="导出/导入 .mogubak 备份包（无需联网）"
                      >
                        <Package className="size-3.5" />
                        导出/导入备份包（.mogubak，离线可用）
                      </button>
                    </div>
                  </div>
                )}

                {backupInProgress && backupProgress && (
                  <div className="space-y-3">
                    <div className="flex items-center gap-2">
                      <div className="size-4 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                      <span className="text-sm text-foreground">{backupProgress.message}</span>
                    </div>
                    <div className="h-2 bg-muted rounded-full overflow-hidden">
                      <div
                        className="h-full bg-primary transition-all duration-300"
                        style={{ width: `${backupProgress.total > 0 ? (backupProgress.current / backupProgress.total) * 100 : 0}%` }}
                      />
                    </div>
                  </div>
                )}

                {backupResult && (
                  <div className="space-y-3">
                    <div className={cn(
                      'p-3 rounded-md border',
                      backupResult.success
                        ? 'bg-success/10 border-success/25 text-success'
                        : 'bg-destructive/10 border-destructive/25 text-destructive'
                    )}>
                      <p className="text-sm font-medium">{backupResult.success ? '操作成功' : '操作失败'}</p>
                      <p className="text-sm mt-1 opacity-90">{backupResult.message}</p>
                    </div>
                    <button
                      onClick={handleBackupClose}
                      className="w-full h-9 px-4 text-sm font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
                    >
                      关闭
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
          {/* 2026-09-29 修复 3：登出前未上传保护弹窗（默认引导先上传，明确确认后才退出） */}
          {logoutGuard && (
            <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50">
              <div className="w-[90%] max-w-md bg-card rounded-lg border border-border shadow-xl p-6 space-y-4">
                <div className="flex items-start gap-2">
                  <span className="text-warning text-xl leading-none">⚠</span>
                  <h3 className="text-lg font-semibold text-foreground">退出登录前提醒：有数据尚未上传</h3>
                </div>
                <div className="text-sm text-warning bg-warning/10 border border-warning/25 rounded-md p-3 space-y-1">
                  <p>
                    检测到 <span className="font-medium">{logoutGuard.count}</span> 项业务数据有变更但尚未上传到服务器：
                  </p>
                  <p className="font-medium break-words">{logoutGuard.labels.slice(0, 8).join('、')}{logoutGuard.labels.length > 8 ? ' 等' : ''}</p>
                  <p className="pt-1">直接退出后这些数据仍保留在本机、再次登录可读回；但建议先「上传数据」同步到服务器，防止本机数据意外丢失。</p>
                </div>
                <div className="flex gap-3">
                  <button
                    onClick={() => { setLogoutGuard(null); setDataBackupDialog({ open: true, mode: 'upload' }); }}
                    className="flex-1 h-9 px-4 text-sm font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
                  >
                    先上传数据（推荐）
                  </button>
                  <button
                    onClick={() => { setLogoutGuard(null); doLogout(); }}
                    className="flex-1 h-9 px-4 text-sm font-medium rounded-md border border-border text-foreground hover:bg-muted transition-colors"
                  >
                    仍要退出
                  </button>
                </div>
                <button
                  onClick={() => setLogoutGuard(null)}
                  className="w-full h-8 text-xs text-muted-foreground hover:text-foreground transition-colors"
                >
                  取消
                </button>
              </div>
            </div>
          )}
          {/* 2026-09-22 上传历史数据保护：覆盖/消除风险确认弹窗（默认取消，确认后才继续上传） */}
          {uploadRiskState && (
            <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50">
              <div className="w-[90%] max-w-md bg-card rounded-lg border border-border shadow-xl p-6 space-y-4">
                <div className="flex items-start gap-2">
                  <span className="text-destructive text-xl leading-none">⚠</span>
                  <h3 className="text-lg font-semibold text-foreground">上传前确认：检测到历史数据将被覆盖</h3>
                </div>
                <div className="text-sm text-destructive bg-destructive/10 border border-destructive/25 rounded-md p-3 space-y-1">
                  <p>本次上传会使服务器上以下「本地已不存在」的数据被覆盖消除（可能为跨月历史记录）：</p>
                  <ul className="list-disc list-inside space-y-0.5 mt-1">
                    {uploadRiskState.report.entries.map((entry) => (
                      <li key={entry.dataType}>
                        <span className="font-medium">{entry.label}</span>
                        ：{entry.missingCount} 条
                        {entry.missingMonths.length > 0 && (
                          <span className="text-destructive">
                            （{entry.missingMonths.slice(0, 6).join('、')}{entry.missingMonths.length > 6 ? ' 等' : ''}月）
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                  <p className="pt-1 font-medium">共 {uploadRiskState.report.totalMissing} 条。若这些数据仍需要，请先「下载数据」合并本地后再上传。</p>
                </div>
                <div className="flex gap-3">
                  <button
                    onClick={() => resolveUploadRisk(true)}
                    className="flex-1 h-9 px-4 text-sm font-medium rounded-md bg-destructive text-white hover:bg-destructive transition-colors"
                  >
                    仍要上传（覆盖）
                  </button>
                  <button
                    onClick={() => resolveUploadRisk(false)}
                    className="flex-1 h-9 px-4 text-sm font-medium rounded-md border border-border text-foreground hover:bg-muted transition-colors"
                  >
                    取消上传（推荐）
                  </button>
                </div>
              </div>
            </div>
          )}
        </Suspense>
      </DialogContext.Provider>
            </AppDataContext.Provider>
          </BsmContext.Provider>
        </ProductionContext.Provider>
      </PersonnelContext.Provider>
  );
};

/**
 * 双孢菇生产部数据提供者
 *
 * 在 Layout 提供的基础 AppDataContext + PersonnelContext 之上，将
 * employees / attendanceRecords 替换为双孢菇生产部独立的数据，
 * 其余共享数据保持不变。内部页面（PersonnelPage / AttendancePage）
 * 无需感知部门差异，自动读取对应数据。
 */
export function BsmDataProvider({ children }: { children: React.ReactNode }) {
  const appCtx = useContext(AppDataContext);
  const personnelCtx = useContext(PersonnelContext);
  if (!appCtx || !personnelCtx) {
    return <>{children}</>;
  }

  const bsmAppCtx: AppDataContextType = {
    ...appCtx,
    employees: appCtx.bsmEmployees,
    setEmployees: appCtx.setBsmEmployees,
    attendanceRecords: appCtx.bsmAttendanceRecords,
    setAttendanceRecords: appCtx.setBsmAttendanceRecords,
    // 双孢菇部门视图下，考勤门闩对应 bsm 数据的加载状态
    attendanceReady: appCtx.bsmAttendanceReady,
    department: 'bsm',
  };

  const bsmPersonnelCtx: PersonnelContextType = {
    employees: appCtx.bsmEmployees,
    setEmployees: appCtx.setBsmEmployees,
    attendanceRecords: appCtx.bsmAttendanceRecords,
    setAttendanceRecords: appCtx.setBsmAttendanceRecords,
  };

  return (
    <AppDataContext.Provider value={bsmAppCtx}>
      <PersonnelContext.Provider value={bsmPersonnelCtx}>
        {children}
      </PersonnelContext.Provider>
    </AppDataContext.Provider>
  );
}
