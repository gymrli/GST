let appStartTime: number | null = null;
let appReadyTime: number | null = null;

export function markAppStart() {
  appStartTime = performance.now();
}

export function markAppReady() {
  appReadyTime = performance.now();
  logMetrics();
}

function logMetrics() {
  if (appStartTime !== null && appReadyTime !== null) {
    const loadTime = Math.round(appReadyTime - appStartTime);
    console.log(`[Performance] 应用启动耗时: ${loadTime}ms`);

    const nav = performance.getEntriesByType('navigation')[0] as
      | PerformanceNavigationTiming
      | undefined;
    if (nav) {
      const navigationStart = nav.startTime;
      const domContentLoaded = nav.domContentLoadedEventEnd;
      const fullLoad = nav.loadEventEnd;

      console.log(`[Performance] DOM Ready: ${Math.round(domContentLoaded - navigationStart)}ms`);
      console.log(`[Performance] 页面完全加载: ${Math.round(fullLoad - navigationStart)}ms`);
    }
  }
}

export function getAppLoadTime(): number | null {
  if (appStartTime !== null && appReadyTime !== null) {
    return Math.round(appReadyTime - appStartTime);
  }
  return null;
}