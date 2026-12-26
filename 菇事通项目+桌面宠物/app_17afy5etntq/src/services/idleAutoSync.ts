/**
 * 空闲静默上传（2026-11-12）
 *
 * 目标：电脑**无任何操作超过 10 分钟**后，客户端/网页端自动把本地数据静默上传到服务器
 * 并做一次备份投递；用户一回到电脑前就立刻暂停，绝不跟用户抢 CPU 与网络。
 *
 * 判定口径：
 *   - 桌面端：主进程 powerMonitor.getSystemIdleTime()，是「系统级」空闲秒数，
 *     用户在别的软件里操作也算「在用电脑」，因此不会在用户干活时偷偷上传；
 *   - 网页端：只能观察本页面（鼠标/键盘/滚动/触摸/切回标签页），
 *     页面在后台不可见时视为空闲（无操作可采集）。
 *
 * 节奏：
 *   - 每 60s 检查一次；
 *   - 空闲 ≥ 10 分钟且距上次自动上传 ≥ 10 分钟才执行；
 *   - 上传过程中每传完一项检查一次空闲状态，用户一动就停在当前项之后（剩余项会回滚哈希，下次继续）；
 *   - 上一轮什么都没传（数据没变）时，间隔自动放宽到 30 分钟，避免空转。
 */

import { getCurrentUser } from './authService';
import { MIRROR_UPLOAD_ENABLED } from './serverApi';
import { uploadAllUserData, uploadBackupMirror } from './userDataBackup';

/** 触发阈值：系统空闲达到 10 分钟才允许静默上传 */
const IDLE_THRESHOLD_SEC = 10 * 60;

/** 检查周期 */
const CHECK_INTERVAL_MS = 60 * 1000;

/** 两次自动上传的最小间隔（有数据变更时） */
const MIN_GAP_MS = 10 * 60 * 1000;

/** 什么都传不出去时的退避间隔 */
const IDLE_BACKOFF_MS = 30 * 60 * 1000;

/** 上传过程中判定「用户是否已回来」的阈值（秒） */
const ABORT_IDLE_SEC = 60;

/** 网页端最后一次用户活动时间 */
let lastActivityAt = Date.now();

/** 是否已绑定网页活动监听 */
let activityBound = false;

/** 定时器 */
let timer: ReturnType<typeof setInterval> | null = null;

/** 是否正在跑 */
let running = false;

/** 上次自动上传时间 */
let lastRunAt = 0;

/** 当前生效的间隔 */
let currentGapMs = MIN_GAP_MS;

/** 绑定网页活动监听（只绑一次；监听用 passive，不影响滚动与输入性能） */
function bindWebActivity(): void {
  if (activityBound || typeof window === 'undefined') return;
  activityBound = true;

  const markActive = () => {
    lastActivityAt = Date.now();
  };
  const events: (keyof WindowEventMap)[] = [
    'mousemove',
    'mousedown',
    'keydown',
    'wheel',
    'touchstart',
    'scroll',
  ];
  for (const name of events) {
    window.addEventListener(name, markActive, { passive: true, capture: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') markActive();
  });
}

/**
 * 取当前系统空闲秒数
 * 桌面端走主进程（系统级空闲），网页端退化为页面级无操作时长
 */
export async function getSystemIdleSeconds(): Promise<number> {
  const api = (window as unknown as {
    electronAPI?: { getSystemIdleSeconds?: () => Promise<number> };
  }).electronAPI;
  if (api?.getSystemIdleSeconds) {
    try {
      const seconds = await api.getSystemIdleSeconds();
      if (typeof seconds === 'number' && Number.isFinite(seconds)) {
        return Math.max(0, Math.floor(seconds));
      }
    } catch {
      /* 取不到就走页面级判定 */
    }
  }
  bindWebActivity();
  return Math.max(0, Math.floor((Date.now() - lastActivityAt) / 1000));
}

/** 用户是否仍在离开状态（上传过程中每项之间调用） */
async function isStillIdle(): Promise<boolean> {
  return (await getSystemIdleSeconds()) >= ABORT_IDLE_SEC;
}

/** 执行一轮静默上传：先主服务器，再备份投递 */
async function runOnce(): Promise<void> {
  if (running) return;
  if (!getCurrentUser()) return;

  const idleSeconds = await getSystemIdleSeconds();
  if (idleSeconds < IDLE_THRESHOLD_SEC) return;
  if (Date.now() - lastRunAt < currentGapMs) return;

  running = true;
  lastRunAt = Date.now();
  try {
    const result = await uploadAllUserData(undefined, { shouldContinue: isStillIdle });
    // 用户中途回来时 uploadedCount 可能为 0，这不算「没数据」，下一轮仍按 10 分钟节奏
    if (result.success || result.uploadedCount > 0) {
      console.log(`[IdleSync] 静默上传完成：${result.message}`);
    } else {
      console.log(`[IdleSync] 本轮无数据可传（${result.message}）`);
    }

    // 主服务器传完再投备份；用户已经回来则跳过，留到下次
    // 备份投递总开关关闭时（MIRROR_UPLOAD_ENABLED=false）不必每轮都调用一次
    if (MIRROR_UPLOAD_ENABLED && await isStillIdle()) {
      await uploadBackupMirror({ shouldContinue: isStillIdle });
    }

    currentGapMs = result.uploadedCount > 0 ? MIN_GAP_MS : IDLE_BACKOFF_MS;
  } catch (err) {
    console.warn('[IdleSync] 静默上传异常:', err);
    currentGapMs = IDLE_BACKOFF_MS;
  } finally {
    running = false;
  }
}

/**
 * 启动空闲静默上传调度
 *
 * 应用初始化、且用户已登录后调用；重复调用无副作用。
 */
export function startIdleAutoSync(): void {
  if (timer) return;
  bindWebActivity();
  lastRunAt = Date.now();
  console.log(
    `[IdleSync] 已启动：系统空闲 ${IDLE_THRESHOLD_SEC / 60} 分钟后静默上传，用户操作即暂停`,
  );
  timer = setInterval(() => {
    void runOnce();
  }, CHECK_INTERVAL_MS);
}

/** 停止调度（登出/卸载时调用） */
export function stopIdleAutoSync(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
    console.log('[IdleSync] 已停止');
  }
}

/** 供「关于/诊断」展示的当前状态 */
export function getIdleSyncState(): { running: boolean; lastRunAt: number; gapMs: number } {
  return { running, lastRunAt, gapMs: currentGapMs };
}
