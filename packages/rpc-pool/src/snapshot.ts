import type { RpcPoolConfig, RpmWindow } from './types';
import { maskUrl, safeHost } from './masking';
import { rpmBudget } from './rpm';
import { p95Latency } from './selection';

export interface StatusContext {
  config: RpcPoolConfig;
  rpmWindows: Map<string, RpmWindow>;
  getLogsRejected: Map<string, number>;
  chainIds: Record<string, number>;
  activeCount(chain: string): number;
}

/** 池状态（脱敏策略：none 无 url / host 仅 host / full 完整 url + query key 打码）。 */
export function poolStatus(
  ctx: StatusContext,
  mode: 'none' | 'host' | 'full' = 'none'
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [chain, eps] of Object.entries(ctx.config)) {
    const now = Date.now();
    out[chain] = {
      chainId: ctx.chainIds[chain] ?? null,
      total: eps.length,
      active: ctx.activeCount(chain),
      rpmExhausted: eps.reduce((n, e) => n + (e.rpmExhausted || 0), 0),
      coolingDown: eps.filter((e) => (e.cooldownUntil || 0) > now).length,
      getLogsRejected: ctx.getLogsRejected.get(chain) || 0,
      endpoints: eps.map((e) => {
        const budget = rpmBudget(e, ctx.rpmWindows);
        const rpm = { used: e.rateLimit.rpm - budget.remaining, cap: e.rateLimit.rpm, resetInMs: budget.resetInMs };
        const base: any = {
          key: e.key,
          provider: e.provider,
          tier: e.tier,
          status: e.status,
          backup: !!e.backup,
          cooldown: e.cooldownUntil && e.cooldownUntil > Date.now() ? 'active' : 'none',
          upstream429: e.upstream429 || 0,
          upstream5xx: e.upstream5xx || 0,
          upstreamErr: e.upstreamErr || 0,
          upstreamRpcErr: e.upstreamRpcErr || 0,
          rpm,
          rpmExhausted: e.rpmExhausted || 0,
          /** 连续额度类失败（429/402）计数；达到阈值后端点被摘除并长冷却 */
          quotaExhausted: e.quotaHits || 0,
          // 每秒上限（未配置为 null = 不限）与因 1s 桶耗尽被跳过的次数
          maxRps: e.maxRps ?? null,
          rpsExhausted: e.rpsExhausted || 0,
          latencyP95Ms: e.latencySamples?.length ? p95Latency(e.latencySamples) : null,
          latencySamples: e.latencySamples?.length || 0,
          lastError: e.lastError ?? null,
          lastErrorAt: e.lastErrorAt ?? null,
        };
        if (mode === 'host') base.url = safeHost(e.url);
        else if (mode === 'full') base.url = maskUrl(e.url);
        return base;
      }),
    };
  }
  return out;
}
