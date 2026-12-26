import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router-dom";
import { ErrorBoundary } from "react-error-boundary";
import { ErrorRender } from "./components/ErrorFallback";
import App from "./app";
import { cleanupServiceWorkers } from "./serviceWorkerRegistration";
import { markAppStart, markAppReady } from "./utils/perfMetrics";
import { installFormFieldGuard } from "./lib/formFieldGuard";
import { startIdleAutoSync } from "./services/idleAutoSync";
import { installReadonlyEnforcer } from "./services/readonlyEnforcer";
import { releaseStalePieceworkBackup, migrateOrphanHarvestGroups } from "./data/stagePiecework";
import { decompressUnexpectedCompressedValues } from "./services/localJsonStorage";
import "./index.css";

markAppStart();
// 只读查看会话（程序运维 → 只读查看指定用户）：
// 必须在任何业务写入之前装上写保护 —— 业务本地存储 / IndexedDB / 上传全被挡下，
// 只读期间不产生任何持久化写入。正常账号下本调用不做任何事。
installReadonlyEnforcer();
// 表单字段兜底：补齐 id/autocomplete，消除浏览器「保存的信息」浮层与 DevTools 警告
installFormFieldGuard();
// 空闲静默上传：系统无操作 10 分钟后自动上传并备份，用户一操作立即暂停
startIdleAutoSync();
// 2026-11-24：启动即释放「工资公式迁移」遗留的整份记录备份（与主记录同体积、从不清理），
// 否则 localStorage 配额被白占，计件记录一涨就写不进去（下载后表现=计件记录缺失）
try {
  const freed = releaseStalePieceworkBackup();
  if (freed.removed) console.log(`[startup] 已释放计件记录迁移备份 ${freed.freedChars} 字符`);
} catch { /* 配额清理失败不影响启动 */ }
// 2026-11-27 事故自愈：0.3.98 下载还原曾把设置项误写成压缩格式，导致业务读取端
// JSON.parse 失败、页面显示默认值（"设置丢失"）。此处必须在 React 挂载前
// 把「本不该压缩」的键解压回明文，之后各页面才能正常读到历史设置。
try {
  const fixed = decompressUnexpectedCompressedValues();
  if (fixed > 0) console.log(`[startup] 已还原 ${fixed} 个误压缩的设置项`);
} catch { /* 自愈失败不影响启动 */ }
// 2026-12-01 数据自愈：采收分组配置被重置/重建后，历史记录的 groupId 会变成孤儿，
// 每日计件表与月度明细表按配置分组渲染，找不到组的记录会被直接跳过（表现为「记录读不出来」，
// 而总工资核算按姓名汇总所以看起来正常）。此处按组名把孤儿记录归回当前同名的组，
// 找不到同名组的按历史名补建分组。幂等：无孤儿时不写任何数据。
try {
  const r = migrateOrphanHarvestGroups();
  if (r.remapped > 0 || r.addedGroups.length > 0) {
    console.log(`[startup] 采收历史记录归位：${r.remapped} 条，补建分组 ${r.addedGroups.length} 个`);
  }
} catch { /* 自愈失败不影响启动 */ }
// 离线策略（2026-12-12 注释订正）：
//   - 有离线门禁：会话过期后仍在 7 天宽限期内且处于离线状态时，允许继续使用本地数据
//     （见 authService.SESSION_GRACE_MS / Layout 的离线过期横幅）；超过宽限期必须联网重新登录。
//   - 无离线缓存：不缓存服务器数据、不注册 ServiceWorker，所以这里注销遗留 SW 并清掉它的缓存。
cleanupServiceWorkers();

// Safety timeout: ensure loading screen is always hidden after 10 seconds
// even if React fails to mount or app initialization hangs
setTimeout(() => {
  const el = document.getElementById('root-loading');
  if (el) {
    el.classList.add('hidden');
    setTimeout(() => el.remove(), 300);
  }
}, 10000);

const DYNAMIC_IMPORT_ERROR = 'Failed to fetch dynamically imported module';

/** 上次因分块失效自动刷新的时刻（60s 冷却，避免「服务器真 404」时无限刷新） */
const CHUNK_RELOAD_KEY = 'mogu_chunk_error_auto_reload_at';
const CHUNK_RELOAD_COOLDOWN = 60_000;
let reloadScheduled = false;

/**
 * 分块加载失败 → 整页强刷一次
 * 场景：页面停留期间系统发布了新版本，旧 index 引用的分包 hash 已被新构建删除
 * （典型表现：点「关于」等懒加载弹窗时 404 / Failed to fetch dynamically imported module）。
 */
function scheduleChunkReload(): void {
  if (reloadScheduled) return;
  let last = 0;
  try {
    last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0);
  } catch {
    /* ignore */
  }
  if (Date.now() - last <= CHUNK_RELOAD_COOLDOWN) return;
  reloadScheduled = true;
  try {
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
  } catch {
    /* ignore */
  }
  console.warn('[App] 检测到前端资源已过期，正在自动刷新到最新版本…');
  setTimeout(() => window.location.reload(), 400);
}

// Vite 的模块预加载失败事件（动态 import 失败时触发）：拦下默认抛错，改为自动刷新
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault?.();
  scheduleChunkReload();
});

function isDynamicImportError(error: unknown): boolean {
  if (error instanceof TypeError && error.message?.includes(DYNAMIC_IMPORT_ERROR)) {
    return true;
  }
  if (error instanceof Error && error.message?.includes(DYNAMIC_IMPORT_ERROR)) {
    return true;
  }
  if (typeof error === 'string' && error.includes(DYNAMIC_IMPORT_ERROR)) {
    return true;
  }
  return false;
}

window.addEventListener('error', (event) => {
  if (isDynamicImportError(event.error)) scheduleChunkReload();
});

window.addEventListener('unhandledrejection', (event) => {
  if (isDynamicImportError(event.reason)) scheduleChunkReload();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <HashRouter>
      <ErrorBoundary
        fallbackRender={({ error, resetErrorBoundary }: { error: Error; resetErrorBoundary: () => void }) => (
          <ErrorRender error={error} resetErrorBoundary={resetErrorBoundary} />
        )}
      >
        <App />
      </ErrorBoundary>
    </HashRouter>
  </StrictMode>,
);

const loadingEl = document.getElementById("root-loading");
if (loadingEl) {
  loadingEl.classList.add("hidden");
  setTimeout(() => loadingEl.remove(), 300);
}

markAppReady();