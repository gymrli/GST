/**
 * 请求结果的内存缓存（SWR：先用旧数据秒开，再后台校验）
 * ------------------------------------------------------------------
 * 为什么需要它：
 * 手机端每个 Tab 都是「进页面 → setLoading(true) → 白屏转圈 → 等接口」。
 * 即使接口只有几十毫秒，也还是会有一次「转圈 → 跳变」，来回切 Tab 很难受。
 * 这里把上一次的结果留在内存，进页面**先渲染旧数据**，再静默拉一次新的，
 * 有变化才替换 —— 感知上是秒开，数据依然是刚拉的。
 *
 * 和「缓存导致看到旧数据」的区别：
 * 缓存只在首帧用，随后一定会发请求（业务数据传 ttl=0，永不命中缓存）。
 * 它改善的是「等待时的观感」，不会让用户停在过期数据上。
 *
 * 隔离：key 带 token 后 10 位，换账号不会读到上一个人的数据；
 * 退出登录时 `cacheClear()` 还会整体清空。
 */

interface Entry {
  at: number;
  value: unknown;
}

const store = new Map<string, Entry>();
/** 同一个 key 正在飞的请求：避免切 Tab 时重复打接口 */
const pending = new Map<string, Promise<unknown>>();

/** 同一个人 + 同一个业务维度才算同一个 key */
export function cacheKey(scope: string, token: string | null | undefined, extra?: string | number) {
  const who = (token || '').slice(-10);
  return extra === undefined || extra === '' ? `${scope}|${who}` : `${scope}|${who}|${extra}`;
}

/** 首帧默认只认 30 分钟内的缓存：再旧的数据宁可转一下圈，也不要让用户看到前天的数字 */
const PEEK_MAX_AGE = 30 * 60_000;

/** 同步读缓存（给首帧用），maxAge 控制最多认多久前的数据 */
export function cachePeek<T>(key: string, maxAgeMs = PEEK_MAX_AGE): T | undefined {
  const hit = store.get(key);
  if (!hit) return undefined;
  if (maxAgeMs !== Infinity && Date.now() - hit.at > maxAgeMs) return undefined;
  return hit.value as T;
}

export function cacheSet(key: string, value: unknown) {
  store.set(key, { at: Date.now(), value });
}

/**
 * 取数并回填缓存。
 * - `ttlMs > 0`：窗口内直接返回缓存（只适合完全不关心新鲜度的数据）
 * - `ttlMs = 0`：永远真拉一次（业务数据用这个，缓存只负责「首帧不白屏」）
 * - `force`：忽略缓存窗口强制重拉（下拉刷新 / 点「刷新」）
 * 同一个 key 的并发调用会合并成一个请求。
 */
export async function cached<T>(
  key: string,
  ttlMs: number,
  fetcher: () => Promise<T>,
  force = false,
): Promise<T> {
  if (!force && ttlMs > 0) {
    const hit = store.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
  }

  const flying = pending.get(key);
  if (flying) return flying as Promise<T>;

  const p = fetcher()
    .then((value) => {
      store.set(key, { at: Date.now(), value });
      return value;
    })
    .finally(() => {
      pending.delete(key);
    });

  pending.set(key, p as Promise<unknown>);
  return p;
}

/** 退出登录 / 换账号时清空（prefix 可选，只清某一类） */
export function cacheClear(prefix?: string) {
  if (!prefix) {
    store.clear();
    pending.clear();
    return;
  }
  for (const k of Array.from(store.keys())) if (k.startsWith(prefix)) store.delete(k);
}
