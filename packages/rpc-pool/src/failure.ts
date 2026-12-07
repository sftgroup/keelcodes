import type { RpcEndpoint, RpcPoolLogger } from './types';

/** 记账一次失败：连续失败次数 +1，并按指数退避设置冷却。 */
export function markEndpointFailed(
  endpoint: RpcEndpoint,
  healthIntervalMs: number,
  maxCooldownMs: number,
  logger?: RpcPoolLogger
): void {
  endpoint.failures = (endpoint.failures || 0) + 1;
  const cooldownMs = Math.min(healthIntervalMs * 2 ** (endpoint.failures - 1), maxCooldownMs);
  // 只延长冷却、不缩短：额度耗尽摘除会写入 30min 级冷却，普通失败记账不得把它压回秒级。
  endpoint.cooldownUntil = Math.max(endpoint.cooldownUntil || 0, Date.now() + cooldownMs);

  if (endpoint.status === 'healthy') {
    endpoint.status = 'degraded';
    logger?.warn('[rpc-pool] Endpoint degraded', {
      endpoint: endpoint.key,
      failures: endpoint.failures,
      cooldownMs,
    });
  } else if (endpoint.status === 'degraded') {
    endpoint.status = 'down';
    logger?.error('[rpc-pool] Endpoint down', {
      endpoint: endpoint.key,
      failures: endpoint.failures,
      cooldownMs,
    });
  }
  // 已 down 的端点只延长冷却、不再重复刷日志
}

/** 整段 range 完整成功 ⇒ 端点确实可用，清零熔断计数与冷却。 */
export function markEndpointRecovered(endpoint: RpcEndpoint, logger?: RpcPoolLogger): void {
  if (
    (endpoint.failures || 0) !== 0 ||
    (endpoint.cooldownUntil || 0) !== 0 ||
    (endpoint.rpmPenaltyUntil || 0) !== 0
  ) {
    logger?.info('[rpc-pool] Endpoint recovered', {
      endpoint: endpoint.key,
      previousFailures: endpoint.failures || 0,
    });
  }
  endpoint.failures = 0;
  endpoint.cooldownUntil = 0;
  endpoint.rpmPenaltyUntil = 0;
}
