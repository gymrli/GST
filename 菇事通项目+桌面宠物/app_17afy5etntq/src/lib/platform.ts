/**
 * 运行环境判定（唯一来源）
 *
 * 2026-12-12：`typeof window !== 'undefined' && !!(window as any).electronAPI?.isElectron`
 * 这段判定原先在 app.tsx / useServerStatus / serverApi / floatWindowBridge /
 * Layout / MaintenancePage 各写一份。任何一处判定口径变化（例如以后改成
 * `electronAPI?.platform === 'electron'`）都要同时改 6 个地方，漏改就会出现
 * 「桌面端被当成网页端」的分支错乱（维护页门禁、悬浮窗降级、地址选择都会串）。
 *
 * 现在统一从这里取。本文件无任何依赖，可被任意层引用。
 */

/** 是否运行在 Electron 桌面客户端内 */
export function isElectron(): boolean {
  return typeof window !== 'undefined' && !!(window as any).electronAPI?.isElectron;
}
