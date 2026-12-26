/**
 * 数据变更后自动上传（2026-11-25）
 * ------------------------------------------------------------------
 * 背景：电脑端的自动同步早已改成「手动上传/下载」，于是文员改完考勤后
 * 只要忘了点「数据库 → 上传数据」，手机端就永远停在旧快照上
 * （典型现象：22 号考勤由「未出勤」改成「出勤」，手机端仍显示未出勤）。
 *
 * 这里做一个很轻的兜底：每次业务数据（人员/考勤/计件）发生变化，
 * 就重置一个 90 秒的计时器；用户停手 90 秒后自动跑一次增量上传。
 *  - 上传本身按哈希逐项比对，没变的类型根本不会重传（单次只传改动的那几项）；
 *  - 用户一直在操作电脑时计时器被不断重置，不会跟用户抢网络；
 *  - 2026-12-12 口径统一：所有「自动上传」一律静默覆盖，不弹风险确认框。
 *    与 idleAutoSync（空闲静默上传）保持一致——两者都不传 onRiskConfirm，
 *    风险确认只留给用户手动点「上传数据」这一条路径（见 Layout 的上传按钮）。
 */
import { getCurrentUser } from './authService';
import { isServerBaseCooling } from './serverApi';
import { uploadAllUserData } from './userDataBackup';
import { isWriteBlocked, READONLY_LOG_PREFIX } from './readonlyMode';

/** 用户停手多久后自动上传 */
const DEBOUNCE_MS = 90 * 1000;

/**
 * 失败退避（2026-11-25）
 *
 * 之前无论成败都按 90 秒重试：服务器链路不通时会每 90 秒重跑一次全量增量上传，
 * 每次又触发一串 ERR_CONNECTION_TIMED_OUT，控制台被刷屏。
 * 现在连续失败按 90s→3min→6min→12min→30min 退避，成功一次立刻回到 90s。
 */
const MAX_BACKOFF_MS = 30 * 60 * 1000;
let failStreak = 0;

/** 各类数据的上一次内容指纹（首帧只记录、不触发上传） */
const lastHash: Record<string, string> = {};

let timer: ReturnType<typeof setTimeout> | null = null;
let running = false;
/** 只读会话下「已提示过跳过自动上传」的一次性标记 */
let readonlySkipLogged = false;

/**
 * 内容指纹：整份数据 JSON 序列化（2026-12-17 回退到该实现）
 *
 * 回退原因：结构化滚动哈希在真实规模（82,459 条考勤）下实测单次约 510ms，
 * 而 JSON.stringify 同一份数据约 54ms —— 手写逐字段混合反而慢约 10 倍，且它跑在
 * 每次改动的同步路径上，是「点一下格子卡一下」的主因，故恢复原实现。
 *
 * 语义：同一内容恒得同一字符串；任一字段变化 → 字符串变化。
 * markDataChanged 以此决定是否重置 90 秒自动上传计时器。
 */
function fingerprint(value: unknown): string {
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    // 环状引用等极端情况：退化为空指纹，markDataChanged 会跳过本次触发
    return '';
  }
}

function currentDelayMs(): number {
  return Math.min(DEBOUNCE_MS * Math.pow(2, failStreak), MAX_BACKOFF_MS);
}

function schedule(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void run();
  }, currentDelayMs());
}

async function run(): Promise<void> {
  if (running) return;
  if (!getCurrentUser()) return;
  // 只读查看会话：绝不自动上传（否则会把别人的数据当成本人数据提交）
  if (isWriteBlocked()) {
    console.info(`${READONLY_LOG_PREFIX} 只读查看模式，跳过变更后自动上传`);
    return;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  /**
   * 链路已确认故障（地址在冷却期）→ 本次直接跳过，不再发一堆必然超时的上传。
   * 冷却期结束（默认 10 分钟）后下一次变更会重新尝试。
   */
  if (isServerBaseCooling()) {
    console.info('[AutoSync] 服务器暂不可达，本次自动上传已跳过（稍后自动重试）');
    return;
  }

  running = true;
  try {
    const result = await uploadAllUserData(undefined);
    console.log(`[AutoSync] 变更后自动上传：${result.message}`);
    failStreak = 0;
  } catch (err) {
    failStreak += 1;
    console.warn(`[AutoSync] 变更后自动上传失败（第 ${failStreak} 次）：`, err);
  } finally {
    running = false;
  }
}

/**
 * 业务数据变化时调用（放在 Layout 的各个持久化 effect 里）。
 * @param kind 数据类别，例如 'attendance_records'
 * @param payload 当前数据（数组或对象）
 */
export function markDataChanged(kind: string, payload: unknown): void {
  // 只读查看会话：不记录指纹、不排期上传（静默跳过，避免刷屏）
  if (isWriteBlocked()) {
    if (!readonlySkipLogged) {
      readonlySkipLogged = true;
      console.info(`${READONLY_LOG_PREFIX} 只读查看模式：不再触发「变更后自动上传」`);
    }
    return;
  }
  const fp = fingerprint(payload);
  if (!fp) return;

  const prev = lastHash[kind];
  lastHash[kind] = fp;

  // 第一次调用（启动加载数据）不触发；内容没变也不触发
  if (!prev || prev === fp) return;

  schedule();
}

/** 登出时清空状态，避免下一个账号继承上一个账号的指纹 */
export function resetAutoUpload(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  readonlySkipLogged = false;
  for (const k of Object.keys(lastHash)) delete lastHash[k];
}
