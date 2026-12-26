import { useCallback, useEffect, useRef } from 'react';

const ROUTE_MODULES: Record<string, () => Promise<any>> = {
  personnel: () => import('@/pages/PersonnelPage/PersonnelPage'),
  attendance: () => import('@/pages/AttendancePage/AttendancePage'),
  'stage-production': () => import('@/pages/StageProductionPage/StageProductionPage'),
  piecework: () => import('@/pages/PieceworkPage/PieceworkPage'),
  dashboard: () => import('@/pages/DashboardPage/DashboardPage'),
  'excel-functions': () => import('@/pages/ExcelFunctionsPage/ExcelFunctionsPage'),
  'hrm-talent': () => import('@/pages/HRMPage/TalentPool'),
  'hrm-employee': () => import('@/pages/HRMPage/EmployeeManagement'),
  'bsm-personnel': () => import('@/pages/PersonnelPage/PersonnelPage'),
  'bsm-attendance': () => import('@/pages/AttendancePage/AttendancePage'),
  'digital-manage': () => import('@/pages/DigitalManagementPage'),
};

const RECENT_ROUTES_KEY = 'mogu_recent_routes';

export function useSmartPreload() {
  const loadedRef = useRef<Set<string>>(new Set());

  const preload = useCallback(async (key: string) => {
    if (loadedRef.current.has(key)) return;

    const loader = ROUTE_MODULES[key];
    if (!loader) return;

    try {
      await loader();
      loadedRef.current.add(key);
    } catch {
      // 静默失败
    }
  }, []);

  useEffect(() => {
    const commonRoutes = ['personnel', 'attendance', 'dashboard'];

    const preloadInIdle = () => {
      commonRoutes.forEach((route, index) => {
        setTimeout(() => preload(route), index * 500);
      });
    };

    if ('requestIdleCallback' in window) {
      (window as any).requestIdleCallback(preloadInIdle);
    } else {
      setTimeout(preloadInIdle, 2000);
    }
  }, [preload]);

  return { preload };
}

export function recordRouteUsage(route: string) {
  try {
    const saved = localStorage.getItem(RECENT_ROUTES_KEY);
    const history: string[] = saved ? JSON.parse(saved) : [];
    const updated = [route, ...history.filter(r => r !== route)].slice(0, 5);
    localStorage.setItem(RECENT_ROUTES_KEY, JSON.stringify(updated));
  } catch {
    // ignore
  }
}

export function getRecentRoutes(): string[] {
  try {
    const saved = localStorage.getItem(RECENT_ROUTES_KEY);
    return saved ? JSON.parse(saved) : [];
  } catch {
    return [];
  }
}