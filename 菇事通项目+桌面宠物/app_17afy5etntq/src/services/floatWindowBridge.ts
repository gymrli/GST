/**
 * 独立窗口桥接
 *
 * 统一「人员出勤查询」「待完成任务备忘录」两个功能的窗体形态：
 *   - Electron 桌面端：调用主进程打开真正的系统级独立窗口
 *     （无边框、可拖到桌面任意位置、可置顶、可最小化）
 *   - Web / 非桌面端：退化为应用内可拖动悬浮窗（FloatingWindow 组件）
 *
 * 渲染侧只需调用 openFloatFeature(key)，由本模块决定走哪条路径。
 */

/**
 * 支持独立窗口的功能键
 *
 * 2026-12-12：按部门复刻一套（bsm-*）。两部门的功能形态完全一致，
 * 区别只在「数据源」与「备忘录存储键」——共用同一套面板组件，
 * 数据各取各的，互不可见。
 */
export type FloatFeatureKey =
  | 'attendance-query'
  | 'task-memo'
  | 'bsm-attendance-query'
  | 'bsm-task-memo'
  | 'ai-assistant';

/** 是否属于「出勤查询」类功能（鹿茸菇 / 双孢菇） */
export function isAttendanceQueryKey(key: FloatFeatureKey): boolean {
  return key === 'attendance-query' || key === 'bsm-attendance-query';
}

/** 是否属于「任务备忘录」类功能（鹿茸菇 / 双孢菇） */
export function isTaskMemoKey(key: FloatFeatureKey): boolean {
  return key === 'task-memo' || key === 'bsm-task-memo';
}

/** 是否属于双孢菇生产部那套（决定取哪一份人员/考勤数据） */
export function isBsmFloatKey(key: FloatFeatureKey): boolean {
  return key.startsWith('bsm-');
}

/** 运行期校验：来自导航 / hash 的字符串是否是可用的功能键 */
export function isFloatFeatureKey(key: string): key is FloatFeatureKey {
  return key in FLOAT_FEATURES;
}

/** 功能元数据（标题 / 独立窗口尺寸） */
export interface FloatFeatureMeta {
  key: FloatFeatureKey;
  /** 导航与悬浮窗标题 */
  label: string;
  /** 独立窗口标题栏文案 */
  windowTitle: string;
  /** 独立窗口默认尺寸 */
  width: number;
  height: number;
  minWidth: number;
  minHeight: number;
  /** 是否需要写权限（备忘录可编辑，出勤查询仅只读） */
  editable: boolean;
  /** 打开时是否默认置顶（2026-12-24：AI 助手悬浮窗默认置顶） */
  alwaysOnTop?: boolean;
}

export const FLOAT_FEATURES: Record<FloatFeatureKey, FloatFeatureMeta> = {
  'attendance-query': {
    key: 'attendance-query',
    label: '人员出勤查询',
    windowTitle: '人员出勤查询',
    width: 1080,
    height: 700,
    minWidth: 520,
    minHeight: 360,
    editable: false,
  },
  'task-memo': {
    key: 'task-memo',
    label: '任务备忘录',
    windowTitle: '待完成任务备忘录',
    width: 560,
    height: 680,
    minWidth: 400,
    minHeight: 360,
    editable: true,
  },
  // === 双孢菇生产部（2026-12-12 复刻，数据与鹿茸菇完全隔离） ===
  'bsm-attendance-query': {
    key: 'bsm-attendance-query',
    label: '出勤查询',
    windowTitle: '人员出勤查询 · 双孢菇生产部',
    width: 1080,
    height: 700,
    minWidth: 520,
    minHeight: 360,
    editable: false,
  },
  'bsm-task-memo': {
    key: 'bsm-task-memo',
    label: '任务记录',
    windowTitle: '待完成任务备忘录 · 双孢菇生产部',
    width: 560,
    height: 680,
    minWidth: 400,
    minHeight: 360,
    editable: true,
  },
  // === AI 助手独立悬浮窗（2026-12-24：悬浮窗放在程序窗体之外，可拖到桌面任意位置） ===
  'ai-assistant': {
    key: 'ai-assistant',
    label: 'AI 助手',
    windowTitle: 'AI 助手',
    width: 420,
    height: 620,
    minWidth: 320,
    minHeight: 360,
    editable: true,
    alwaysOnTop: true,
  },
};

/** 功能键 → 备忘录存储基础键（null = 该功能不涉及备忘录存储） */
export function getFloatMemoBaseKey(key: FloatFeatureKey): string | null {
  switch (key) {
    case 'task-memo':
      return 'task_memo_items';
    case 'bsm-task-memo':
      return 'bsm_task_memo_items';
    default:
      return null;
  }
}

/** 独立窗口路由（HashRouter） */
export function getFloatRoute(key: FloatFeatureKey): string {
  return `/float/${key}`;
}

/** 当前是否运行在 Electron 桌面端（判定口径统一见 lib/platform） */
export { isElectron as isElectronEnv } from '@/lib/platform';

/** 当前窗口是否为独立悬浮窗口（由路由判定） */
export function isStandaloneFloatWindow(): boolean {
  if (typeof window === 'undefined') return false;
  return (window.location.hash || '').startsWith('#/float/');
}

/** 从当前 hash 解析独立窗口功能键（非独立窗口返回 null） */
export function resolveFloatFeatureFromHash(): FloatFeatureKey | null {
  const hash = (window.location.hash || '').replace(/^#/, '');
  const m = hash.match(/^\/float\/([^/?#]+)/);
  if (!m) return null;
  const key = m[1] as FloatFeatureKey;
  return key in FLOAT_FEATURES ? key : null;
}

/**
 * 打开功能窗口
 *
 * @returns 'electron' 已打开系统级独立窗口；'inline' 请调用方渲染应用内悬浮窗
 */
export async function openFloatFeature(key: FloatFeatureKey): Promise<'electron' | 'inline'> {
  const api = (window as any).electronAPI;
  const meta = FLOAT_FEATURES[key];
  if (api?.floatWindow?.open) {
    try {
      const res = await api.floatWindow.open({
        key,
        title: meta.windowTitle,
        width: meta.width,
        height: meta.height,
        minWidth: meta.minWidth,
        minHeight: meta.minHeight,
        route: getFloatRoute(key),
        alwaysOnTop: meta.alwaysOnTop === true,
      });
      if (res?.success) return 'electron';
    } catch {
      /* 主进程不可用 → 退化为应用内悬浮窗 */
    }
  }
  return 'inline';
}

/** 关闭当前独立窗口（仅独立窗口内有效；主窗口调用无副作用） */
export async function closeSelfFloatWindow(): Promise<void> {
  const api = (window as any).electronAPI;
  if (api?.floatWindow?.closeSelf) {
    try {
      await api.floatWindow.closeSelf();
    } catch {
      /* ignore */
    }
  }
}

/** 最小化当前独立窗口 */
export async function minimizeSelfFloatWindow(): Promise<void> {
  const api = (window as any).electronAPI;
  if (api?.floatWindow?.minimizeSelf) {
    try {
      await api.floatWindow.minimizeSelf();
    } catch {
      /* ignore */
    }
  }
}

/** 切换当前独立窗口置顶 */
export async function setSelfAlwaysOnTop(value: boolean): Promise<boolean> {
  const api = (window as any).electronAPI;
  if (api?.floatWindow?.setAlwaysOnTop) {
    try {
      const res = await api.floatWindow.setAlwaysOnTop(value);
      return res?.alwaysOnTop === true;
    } catch {
      /* ignore */
    }
  }
  return false;
}
