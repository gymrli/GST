import { useSmartPreload, recordRouteUsage, getRecentRoutes } from './useSmartPreload';

export { recordRouteUsage, getRecentRoutes };

export function useRoutePreload() {
  const { preload } = useSmartPreload();

  return { preload };
}