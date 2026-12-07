import type { RpcEndpoint, RpcPoolConfig, RpmWindow } from './types';
import { LATENCY_MIN_SAMPLES, SLOW_P95_MS } from './constants';
import { ChainRpcError } from './errors';
import { rpmBudget, rpsRemaining } from './rpm';

export function activeEndpoints(config: RpcPoolConfig, chain: string, now = Date.now()): RpcEndpoint[] {
  const eps = config[chain];
  if (!eps) return [];
  // 冷却期内的端点等同 down：不参与选取（否则「探测成功→立刻被选中→再次失败」会无限抖动）
  return eps.filter(
    (ep) => ep.status !== 'down' && ep.status !== 'degraded' && (ep.cooldownUntil || 0) <= now
  );
}

/** 端点延迟采样 p95（无样本返回 0）。 */
export function p95Latency(samples?: number[]): number {
  if (!samples || samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)];
}

/**
 * 慢端点：样本足够（≥ LATENCY_MIN_SAMPLES）且 p95 ≥ SLOW_P95_MS。
 * 只用于「降序」（放到 failover 候选尾部），绝不剔除/降权 —— 慢 ≠ 故障，
 * 全链都慢时顺序保持不变，避免把可用端点误伤成不可用。
 */
export function isSlowEndpoint(ep: RpcEndpoint): boolean {
  const samples = ep.latencySamples;
  if (!samples || samples.length < LATENCY_MIN_SAMPLES) return false;
  return p95Latency(samples) >= SLOW_P95_MS;
}

/** 主池可用比例不高于该阈值时启用 backup（spec: 可用主池端点 / 主池总数 < 30%，取 ≤30% 更保守）。 */
export const PRIMARY_BACKUP_THRESHOLD = 0.3;

/**
 * 首选端点（主池优先，必要时追加 backup）：
 *  - 可用主池端点 / 主池总数 > 30%：只返回可用主池端点，backup 不参与轮询；
 *  - ≤ 30%（含主池全挂）：把可用 backup 追加在主池之后 —— 顺序稳定、主池仍在前，
 *    不改变原有 round-robin 语义，主池恢复到 > 30% 后 backup 自动退出；
 *  - 主池总数为 0（配置里全是 backup）：维持旧行为，直接返回全部 active 端点。
 */
export function preferredEndpoints(config: RpcPoolConfig, chain: string, now = Date.now()): RpcEndpoint[] {
  const activeEps = activeEndpoints(config, chain, now);
  const primaries = activeEps.filter((ep) => !ep.backup);
  const totalPrimaries = (config[chain] || []).filter((ep) => !ep.backup).length;
  if (totalPrimaries === 0) return activeEps;
  if (primaries.length / totalPrimaries > PRIMARY_BACKUP_THRESHOLD) return primaries;
  return [...primaries, ...activeEps.filter((ep) => ep.backup)];
}

export function pickEndpoint(
  config: RpcPoolConfig,
  chain: string,
  roundRobin: Map<string, number>,
  now = Date.now()
): RpcEndpoint {
  const activeEps = preferredEndpoints(config, chain, now);
  if (activeEps.length === 0) {
    throw new ChainRpcError(`No active RPC endpoints for chain ${chain}`, 'NO_ACTIVE_ENDPOINT', 503);
  }
  const cursor = roundRobin.get(chain) || 0;
  const slots = expandByWeight(activeEps);
  const idx = cursor % slots.length;
  roundRobin.set(chain, cursor + 1);
  return slots[idx];
}

const MIN_WEIGHT = 0.1;
const MAX_WEIGHT = 10;

/** 权重 → 轮询槽位数：默认 1（=10 槽），clamp 到 0.1~10 后按 10 倍取整。 */
function weightSlots(ep: RpcEndpoint): number {
  const raw = typeof ep.weight === 'number' && Number.isFinite(ep.weight) ? ep.weight : 1;
  const clamped = Math.min(MAX_WEIGHT, Math.max(MIN_WEIGHT, raw));
  return Math.round(clamped * 10);
}

/** 按权重把端点展开成轮询槽位序列（权重越高占槽越多）。 */
function expandByWeight(eps: RpcEndpoint[]): RpcEndpoint[] {
  const slots: RpcEndpoint[] = [];
  for (const ep of eps) {
    const n = weightSlots(ep);
    for (let i = 0; i < n; i++) slots.push(ep);
  }
  return slots;
}

/**
 * failover 候选序列：首选端点在前、后备端点在后；组内自 round-robin 游标起环形回绕。
 * rpm 配额耗尽的端点后置（仍保留在尾部，全部耗尽时由 rpcCall 短暂等待后判定）。
 */
export function endpointsForCall(
  config: RpcPoolConfig,
  chain: string,
  roundRobin: Map<string, number>,
  rpmWindows: Map<string, RpmWindow>
): RpcEndpoint[] {
  const activeEps = activeEndpoints(config, chain);
  if (activeEps.length <= 1) return activeEps;
  const cursor = roundRobin.get(chain) || 0;
  roundRobin.set(chain, cursor + 1);
  // 权重只影响首发份额：在权重扩展序列上轮转后去重（保留首次出现位置），
  // 每个端点仍只出现一次，且后备端点仍整体排在后段。
  const rotate = (eps: RpcEndpoint[]): RpcEndpoint[] => {
    if (eps.length <= 1) return eps;
    const slots = expandByWeight(eps);
    const start = cursor % slots.length;
    const seen = new Set<string>();
    const ordered: RpcEndpoint[] = [];
    for (let i = 0; i < slots.length; i++) {
      const ep = slots[(start + i) % slots.length];
      if (seen.has(ep.key)) continue;
      seen.add(ep.key);
      ordered.push(ep);
    }
    return ordered;
  };
  const ordered = [
    ...rotate(activeEps.filter((ep) => !ep.backup)),
    ...rotate(activeEps.filter((ep) => ep.backup)),
  ];
  const withBudget = ordered.filter((ep) => rpmBudget(ep, rpmWindows).remaining > 0);
  const withoutBudget = ordered.filter((ep) => rpmBudget(ep, rpmWindows).remaining <= 0);
  const budgeted = [...withBudget, ...withoutBudget];
  const rank = (eps: RpcEndpoint[]): RpcEndpoint[] => [
    ...eps.filter((ep) => !isSlowEndpoint(ep)),
    ...eps.filter((ep) => isSlowEndpoint(ep)),
  ];
  const ranked = rank(budgeted);
  // 每秒额度优先：1s 桶已空的端点后置（仍保留在尾部兜底），让突发分散到还有额度的端点，
  // 避免同一端点在一秒内收到第 2 条而被上游 429（maxRps 见 types.ts）。
  return [
    ...ranked.filter((ep) => rpsRemaining(ep) >= 1),
    ...ranked.filter((ep) => rpsRemaining(ep) < 1),
  ];
}

/** 同链健康备选（排除指定 key，round-robin）。 */
export function pickAlternativeEndpoint(
  config: RpcPoolConfig,
  chain: string,
  excludeKey: string,
  failoverCursor: Map<string, number>
): RpcEndpoint | null {
  const activeEps = activeEndpoints(config, chain);
  if (activeEps.length <= 1) return null;
  const cursor = failoverCursor.get(chain) || 0;
  for (let i = 0; i < activeEps.length; i++) {
    const idx = (cursor + i) % activeEps.length;
    const ep = activeEps[idx];
    if (ep.key !== excludeKey) {
      failoverCursor.set(chain, idx + 1);
      return ep;
    }
  }
  return null;
}

/** 按端点均分区块（采集 epoch 分配）。 */
export function splitBlocksAcrossEndpoints(
  config: RpcPoolConfig,
  chain: string,
  blocks: number[]
): Array<{ endpoint: RpcEndpoint; blocks: number[] }> {
  const eps = preferredEndpoints(config, chain);
  if (eps.length === 0) {
    throw new ChainRpcError(`No active RPC endpoints for chain ${chain}`, 'NO_ACTIVE_ENDPOINT', 503);
  }
  const size = Math.ceil(blocks.length / eps.length);
  return eps.map((endpoint, i) => ({ endpoint, blocks: blocks.slice(i * size, (i + 1) * size) }));
}
