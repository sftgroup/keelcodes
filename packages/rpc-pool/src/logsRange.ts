import type { BlockCacheEntry, ChainProfileLike } from './types';
import { ChainRpcError } from './errors';

export interface LogsRangeContext {
  maxLogsRange: number;
  latestBlockCache: Map<string, BlockCacheEntry>;
  getLogsRejected: Map<string, number>;
  profileFor: (chain: string) => ChainProfileLike;
  call(chain: string, method: string, params: any[]): Promise<any>;
}

/**
 * eth_getLogs 区间上限前置校验（仅 EVM）：
 *  - 只看区块区间（fromBlock/toBlock），区间按**区块个数**计（`to - from + 1`，两端都算）；
 *  - `blockHash` 形态（EIP-234）跳过；
 *  - `latest/pending/safe/finalized` 经最新块方法解析（6s 短缓存），解析失败则放行（fail-open）；
 *  - 超限抛 ChainRpcError（附 rpcError `-32602`，**不带 upstreamStatus**）。
 */
export async function enforceGetLogsRange(
  ctx: LogsRangeContext,
  chain: string,
  method: string,
  params: any[]
): Promise<void> {
  if (method !== 'eth_getLogs' || ctx.profileFor(chain).key !== 'evm') return;
  const filter = params?.[0];
  if (!filter || typeof filter !== 'object' || Array.isArray(filter)) return;
  if (filter.blockHash) return;
  const from = await resolveBlockTag(ctx, chain, filter.fromBlock ?? 'latest');
  const to = await resolveBlockTag(ctx, chain, filter.toBlock ?? 'latest');
  if (from === null || to === null) return;
  // 区块个数（含两端）：from=100,to=199 是 100 块，不是 99 块
  const range = to - from + 1;
  if (range <= ctx.maxLogsRange) return;

  ctx.getLogsRejected.set(chain, (ctx.getLogsRejected.get(chain) || 0) + 1);
  const message = `range ${range} exceeds limit of ${ctx.maxLogsRange}`;
  const err = new ChainRpcError(message, 'INVALID_PARAMS', 400);
  err.rpcError = { code: -32602, message };
  throw err;
}

/** 区块标签 → 块高：hex/十进制数字直接解析；earliest=0；latest/pending/safe/finalized 取最新块高。 */
export async function resolveBlockTag(
  ctx: LogsRangeContext,
  chain: string,
  tag: unknown
): Promise<number | null> {
  if (typeof tag === 'number' && Number.isFinite(tag)) return Math.trunc(tag);
  if (typeof tag !== 'string') return null;
  const t = tag.trim().toLowerCase();
  if (t === 'earliest') return 0;
  if (t === 'latest' || t === 'pending' || t === 'safe' || t === 'finalized') return latestBlock(ctx, chain);
  const n = t.startsWith('0x') ? parseInt(t, 16) : parseInt(t, 10);
  return Number.isFinite(n) ? n : null;
}

/** 最新块高（6s 短缓存；取不到返回 null，调用方 fail-open）。 */
export async function latestBlock(ctx: LogsRangeContext, chain: string): Promise<number | null> {
  const cached = ctx.latestBlockCache.get(chain);
  if (cached && Date.now() - cached.ts < 6_000) return cached.block;
  try {
    const profile = ctx.profileFor(chain);
    const raw = await ctx.call(chain, profile.latestBlockMethod, []);
    const block = profile.latestBlockParse(raw);
    if (!Number.isFinite(block)) return null;
    ctx.latestBlockCache.set(chain, { ts: Date.now(), block });
    return block;
  } catch {
    return null; // 上游不可用时不做区间判定，交由正常调用路径报错
  }
}
