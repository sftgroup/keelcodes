import type { ChainProfileLike, RpcEndpoint, RpcPoolConfig, RpcPoolLogger } from './types';

/**
 * 健康探测循环：逐链逐端点探测，成功复原 status，失败交给 onFailure 统一记账。
 * 探测成功只复原 status，不清零 failures/cooldown（见 performRpcCall 的 isProbe 语义）。
 * 冷却期内的端点直接跳过：既省请求，也避免「轻量探测成功 → 立刻被扫描选中 → 再次失败」的抖动。
 *
 * 探针与业务请求**共用同一套限流闸门**（2026-11-21）：闸门统一在 transport 里执行，
 * 本模块不再重复扣预算；探针额度不足时 transport 抛 `rateLimited`，这里跳过本轮即可。
 */
export async function runHealthChecks(
  config: RpcPoolConfig,
  probe: (endpoint: RpcEndpoint, method: string, chain: string) => Promise<any>,
  onFailure: (endpoint: RpcEndpoint) => void,
  profileFor: (chain: string) => ChainProfileLike,
  logger?: RpcPoolLogger
): Promise<void> {
  const now = Date.now();
  for (const [chain, endpoints] of Object.entries(config)) {
    const profile = profileFor(chain);
    for (const ep of endpoints) {
      if ((ep.cooldownUntil || 0) > now) continue;
      try {
        const result = await probe(ep, profile.healthMethod, chain);
        if (profile.healthOk(result)) {
          if (ep.status !== 'healthy') logger?.info(`[rpc-pool] Endpoint recovered: ${ep.key} (${chain})`);
          ep.status = 'healthy';
        }
      } catch (err: any) {
        // 以下两类都不代表端点故障：
        //   · rateLimited —— 本地每秒/分钟预算不足（探针与业务共用），本次没打到上游；
        //   · 429 —— 上游按 key 限流（多机共用同一 project key 时常见），端点可达。
        // 只保留 transport 已写入的降速惩罚，不计 failures、不升级 degraded/down。
        if (err?.rateLimited || err?.upstreamStatus === 429) continue;
        // 失败统一走 markEndpointFailed 记账（含冷却退避），此处不重复判定
        onFailure(ep);
      }
    }
  }
}
