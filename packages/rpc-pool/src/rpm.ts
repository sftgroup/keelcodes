import type { RpcEndpoint, RpcPoolLogger, RpmWindow } from './types';
import {
  RPM_BUCKET_CAPACITY,
  RPM_LIMITED_PROVIDERS,
  RPM_MAX_WAIT_MS,
  RPM_PENALTY_FACTOR,
  RPM_PENALTY_MS,
  RPM_WINDOW_MS,
  sleep,
} from './constants';

/** 端点分钟窗口预算（惰性重置窗口）。 */
export function rpmBudget(ep: RpcEndpoint, windows: Map<string, RpmWindow>): { remaining: number; resetInMs: number } {
  const now = Date.now();
  const win = windows.get(ep.key);
  if (!win || now - win.windowStart >= RPM_WINDOW_MS) {
    return { remaining: ep.rateLimit.rpm, resetInMs: 0 };
  }
  return {
    remaining: Math.max(0, ep.rateLimit.rpm - win.count),
    resetInMs: Math.max(0, RPM_WINDOW_MS - (now - win.windowStart)),
  };
}

/** 消耗 1 个分钟额度；失败返回距窗口重置的等待时间。 */
export function consumeRpm(ep: RpcEndpoint, windows: Map<string, RpmWindow>): { ok: boolean; waitMs: number } {
  const now = Date.now();
  let win = windows.get(ep.key);
  if (!win || now - win.windowStart >= RPM_WINDOW_MS) {
    win = { windowStart: now, count: 0 };
    windows.set(ep.key, win);
  }
  if (win.count >= ep.rateLimit.rpm) {
    return { ok: false, waitMs: Math.max(1, RPM_WINDOW_MS - (now - win.windowStart)) };
  }
  win.count += 1;
  return { ok: true, waitMs: 0 };
}

/** 有效 rpm：处于 429 降速窗口内的端点按 RPM_PENALTY_FACTOR 折算。 */
export function effectiveRpm(ep: RpcEndpoint): number {
  const base = Math.max(1, ep.rateLimit?.rpm || 60);
  const penalized = (ep.rpmPenaltyUntil || 0) > Date.now();
  return penalized ? Math.max(1, Math.floor(base * RPM_PENALTY_FACTOR)) : base;
}

/**
 * 采集侧令牌桶：不足则按缺口短睡削峰（单次上限 RPM_MAX_WAIT_MS）。
 * 兜底放行 —— 限速只为平滑突发，绝不因限速阻塞采集。
 */
export async function acquireRpmSlot(ep: RpcEndpoint, logger?: RpcPoolLogger): Promise<void> {
  if (!RPM_LIMITED_PROVIDERS.has(ep.provider)) return;
  const capacity = Math.max(1, Math.min(ep.rateLimit.rpm || 1, RPM_BUCKET_CAPACITY));
  for (let guard = 0; guard < 2; guard++) {
    const now = Date.now();
    if (ep.rpmTokens === undefined || ep.rpmRefillAt === undefined) {
      ep.rpmTokens = capacity;
      ep.rpmRefillAt = now;
    }
    const refillPerMs = effectiveRpm(ep) / 60_000;
    const elapsed = now - ep.rpmRefillAt;
    if (elapsed > 0) {
      ep.rpmTokens = Math.min(capacity, ep.rpmTokens + elapsed * refillPerMs);
      ep.rpmRefillAt = now;
    }
    if (ep.rpmTokens >= 1) {
      ep.rpmTokens -= 1;
      return;
    }
    const waitMs = Math.max(1, Math.min(Math.ceil((1 - ep.rpmTokens) / refillPerMs), RPM_MAX_WAIT_MS));
    logger?.debug(`[rpc-pool] rpm 令牌不足 on ${ep.key}，削峰等待 ${waitMs}ms`);
    await sleep(waitMs);
  }
  ep.rpmTokens = 0; // 仍不足则放行
}

/**
 * 每端点每秒容量：maxRps 向上取整（至少 1）；未配置返回 Infinity（不限）。
 */
function rpsCapacity(ep: RpcEndpoint): number {
  const v = ep.maxRps;
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return Infinity;
  return Math.max(1, Math.round(v));
}

/** 最小间隔是否已满足（未配置恒为 true）。 */
function minIntervalElapsed(ep: RpcEndpoint, now: number): boolean {
  const gap = ep.minIntervalMs;
  if (typeof gap !== 'number' || !Number.isFinite(gap) || gap <= 0) return true;
  return (ep.nextAllowedAt || 0) <= now;
}

/** 每秒令牌余量（不改变状态；未配置 maxRps 返回 Infinity）。 */
export function rpsRemaining(ep: RpcEndpoint, now = Date.now()): number {
  // 最小间隔未到点：对调用方等价于「本秒无额度」，选择器应后置该端点
  if (!minIntervalElapsed(ep, now)) return 0;
  const capacity = rpsCapacity(ep);
  if (!Number.isFinite(capacity)) return Infinity;
  if (ep.rpsTokens === undefined || ep.rpsRefillAt === undefined) return capacity;
  const elapsed = Math.max(0, now - ep.rpsRefillAt);
  return Math.min(capacity, ep.rpsTokens + (elapsed / 1000) * capacity);
}

/**
 * 消费 1 个「每秒」令牌：不足返回 false（调用方据此换端点，不计故障）。
 * 1s 桶与分钟窗口互补：rpm 管总量，maxRps 管突发。
 *
 * minIntervalMs（可选）在令牌桶之外再加「最小间隔」闸门：上游按 key 的滑动窗口
 * 往往比 1 rps 更严（Infura 免费档 BSC ≈5 次/5 秒），仅靠 1s 桶会周期性 429。
 * 两者同时满足才放行；未配置 maxRps 时仅受最小间隔约束。
 */
export function consumeRps(ep: RpcEndpoint, now = Date.now()): boolean {
  if (!minIntervalElapsed(ep, now)) return false;
  const markInterval = () => {
    if (typeof ep.minIntervalMs === 'number' && ep.minIntervalMs > 0) ep.nextAllowedAt = now + ep.minIntervalMs;
  };
  const capacity = rpsCapacity(ep);
  if (!Number.isFinite(capacity)) {
    markInterval();
    return true;
  }
  if (ep.rpsTokens === undefined || ep.rpsRefillAt === undefined) {
    ep.rpsTokens = capacity;
    ep.rpsRefillAt = now;
  }
  const elapsed = Math.max(0, now - ep.rpsRefillAt);
  if (elapsed > 0) {
    ep.rpsTokens = Math.min(capacity, ep.rpsTokens + (elapsed / 1000) * capacity);
    ep.rpsRefillAt = now;
  }
  if (ep.rpsTokens >= 1) {
    ep.rpsTokens -= 1;
    markInterval();
    return true;
  }
  return false;
}

/** 命中 429：对该端点开启/续期自适应降速窗口。 */
export function markEndpointRateLimited(ep: RpcEndpoint, logger?: RpcPoolLogger): void {
  const now = Date.now();
  const wasPenalized = (ep.rpmPenaltyUntil || 0) > now;
  ep.rpmPenaltyUntil = now + RPM_PENALTY_MS;
  if (!wasPenalized) {
    logger?.warn('[rpc-pool] 429 → 端点自适应降速', {
      endpoint: ep.key,
      rpm: ep.rateLimit.rpm,
      effectiveRpm: effectiveRpm(ep),
      penaltyMs: RPM_PENALTY_MS,
    });
  }
}

/**
 * 判定错误是否为「限流」型（HTTP 429 / 网关级 Too Many Requests）。
 * 注意：不可用 JSON-RPC code -32005 判定 —— Infura 对「结果数超限」也用该码。
 */
export function isRateLimitedError(err: any): boolean {
  if (err?.response?.status === 429) return true;
  if (err?.upstreamStatus === 429) return true;
  const msg = String(err?.rpcError || err?.message || '');
  return /Too Many Requests|status code 429/i.test(msg);
}
