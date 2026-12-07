/**
 * 全仓唯一 RPC 池实现（collector 区块采集 + chain-rpc 读/广播网关共用）。
 *
 * 能力：
 *  - 每链多端点 round-robin + 健康检查（healthy → degraded → down 自动降级/恢复）
 *  - 令牌桶 / 分钟窗口限流 + 跨端点 failover（失败端点冷却降权）
 *  - call(chain, method, params) 通用 JSON-RPC 读
 *  - fetchBlockRange（逐块 / bsc 批量 getLogs 二分降级 / Solana slot）
 *  - broadcast / waitReceipt
 *  - status() 脱敏快照
 *
 * 包布局：
 *   types / constants / errors / chains / masking → 基础契约
 *   rpm / failure / selection / transport       → 限流、熔断、选取与单次调用
 *   logsRange / health / snapshot / broadcast   → 网关语义
 *   blocks                                      → 采集区块抓取
 *   manager                                     → RpcPoolManager 组装
 */
export type {
  RpcEndpoint,
  RpcPoolConfig,
  RpcPoolManagerOptions,
  RpcPoolLogger,
  ChainProfileLike,
  RpmWindow,
  BlockCacheEntry,
} from './types';
export { ChainRpcError } from './errors';
export { maskUrl, safeHost } from './masking';
export { normalizeChain } from './chains';
export { RpcPoolManager, SOLANA_MAX_MULTIPLE_ACCOUNTS } from './manager';
export { ReadCache, stableStringify } from './readCache';
export type { ReadCacheOptions, ReadCacheStats } from './readCache';
export { DegradeGovernor, computeLevel, quotaFactor } from './degrade';
export type { DegradeLevel, DegradeOptions, DegradeSnapshot, DegradeThresholds } from './degrade';
// 端点治理原语（宿主诊断/单测可直接复用；与 manager 内部同一实现）
export { acquireRpmSlot, effectiveRpm, markEndpointRateLimited, rpmBudget } from './rpm';
export { markEndpointFailed, markEndpointRecovered } from './failure';
export { pickAlternativeEndpoint } from './selection';
