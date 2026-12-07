import type { ChainProfileLike, RpcEndpoint, RpcPoolLogger } from './types';
import { BATCH_UNSUPPORTED_RE, RANGE_TOO_LARGE_RE, sleep } from './constants';

export interface BlockFetchContext {
  maxRetries: number;
  batchLogsChains: Set<string>;
  profileFor: (chain: string) => ChainProfileLike;
  noBatchEndpoints: Set<string>;
  /** 单次端点调用（不重试、不清零熔断；失败直接抛）。 */
  callEndpoint(endpoint: RpcEndpoint, chain: string, method: string, params: any[]): Promise<any>;
  markFailed(endpoint: RpcEndpoint): void;
  markRecovered(endpoint: RpcEndpoint): void;
  pickAlternative(chain: string, excludeKey: string): RpcEndpoint | null;
  markRateLimited(endpoint: RpcEndpoint): void;
  isRateLimited(err: any): boolean;
  logger?: RpcPoolLogger;
}

/**
 * 抓取 [fromBlock, toBlock] 的完整块 + logs：
 *  - solana：逐 slot `getBlock`
 *  - bsc：优先整段批量 `eth_getLogs`（失败二分降级，不支持则退回逐块）
 *  - 其它 EVM：逐块并行取 `eth_getBlockByNumber` + `eth_getLogs`
 *
 * 只有「整段完整成功」才 markRecovered —— 单次调用成功不等于端点可用
 * （bsc/base-publicnode 对同一块 getBlockByNumber 成功、getLogs 因归档限制 403）。
 */
export async function fetchBlockRange(
  ctx: BlockFetchContext,
  endpoint: RpcEndpoint,
  chain: string,
  fromBlock: number,
  toBlock: number
): Promise<any[]> {
  if (chain === 'solana') {
    return fetchSolanaBlocks(ctx, endpoint, fromBlock, toBlock, chain);
  }

  if (ctx.batchLogsChains.has(chain) && toBlock > fromBlock) {
    const batched = await fetchBatchedLogsByBlock(ctx, endpoint, chain, fromBlock, toBlock);
    if (batched) {
      return buildBlocksWithBatchedLogs(ctx, batched.endpoint, chain, fromBlock, toBlock, batched.logsByBlock);
    }
  }

  const blocks: any[] = [];
  let failed = 0;
  for (let bn = fromBlock; bn <= toBlock; bn++) {
    try {
      const block = await fetchBlockWithRetry(ctx, endpoint, bn, chain);
      if (block) blocks.push(block);
    } catch (err: any) {
      failed++;
      ctx.logger?.warn('[rpc-pool] Failed to fetch block', {
        block: bn,
        chain,
        endpoint: endpoint.key,
        error: err.message,
      });
    }
  }
  if (failed === 0 && blocks.length > 0) ctx.markRecovered(endpoint);
  return blocks;
}

/** 逐块取 block 体 + logs（并行），失败按 maxRetries 重试；429 优先换端点。 */
async function fetchBlockWithRetry(
  ctx: BlockFetchContext,
  endpoint: RpcEndpoint,
  blockNumber: number,
  chain: string
): Promise<any> {
  const hexBlock = '0x' + blockNumber.toString(16);
  const [block, logs] = await Promise.all([
    callWithRetry(ctx, endpoint, chain, 'eth_getBlockByNumber', [hexBlock, true]),
    callWithRetry(ctx, endpoint, chain, 'eth_getLogs', [{ fromBlock: hexBlock, toBlock: hexBlock }]),
  ]);
  return { block, logs, blockNumber };
}

/** 单端点调用 + 重试（429 换同链备选）。方法级 JSON-RPC 错误立即上抛。 */
async function callWithRetry(
  ctx: BlockFetchContext,
  endpoint: RpcEndpoint,
  chain: string,
  method: string,
  params: any[]
): Promise<any> {
  let current = endpoint;
  let lastError: any = null;

  for (let attempt = 1; attempt <= Math.max(1, ctx.maxRetries); attempt++) {
    try {
      return await ctx.callEndpoint(current, chain, method, params);
    } catch (err: any) {
      lastError = err;
      if (err?.rpcError) throw err; // 方法级错误：不重试、不切换端点
      if (ctx.isRateLimited(err)) {
        ctx.markRateLimited(current);
        const alt = ctx.pickAlternative(chain, current.key);
        if (alt) {
          ctx.logger?.warn(`[rpc-pool] 429 on ${current.key} → failover to ${alt.key} (${chain})`);
          current = alt;
          await sleep(250);
          continue;
        }
        await sleep(attempt * 2000);
        continue;
      }
      if (attempt < ctx.maxRetries) await sleep(attempt * 1000);
    }
  }

  ctx.markFailed(current);
  throw lastError || new Error(`RPC call ${method} failed after ${ctx.maxRetries} attempts`);
}

/** 整段取 logs 并按 blockNumber 归组；「结果数 / range 超限」自动二分降级。 */
async function collectBatchedLogs(
  ctx: BlockFetchContext,
  endpoint: RpcEndpoint,
  chain: string,
  fromBlock: number,
  toBlock: number
): Promise<Map<number, any[]>> {
  try {
    const logs = await ctx.callEndpoint(endpoint, chain, 'eth_getLogs', [
      { fromBlock: '0x' + fromBlock.toString(16), toBlock: '0x' + toBlock.toString(16) },
    ]);
    const byBlock = new Map<number, any[]>();
    for (const log of logs || []) {
      const bn = log && log.blockNumber ? parseInt(log.blockNumber, 16) : NaN;
      if (Number.isNaN(bn)) continue;
      const arr = byBlock.get(bn);
      if (arr) arr.push(log);
      else byBlock.set(bn, [log]);
    }
    return byBlock;
  } catch (err: any) {
    const msg = String(err?.rpcError?.message || err?.rpcError || err?.message || '');
    if (RANGE_TOO_LARGE_RE.test(msg) && toBlock > fromBlock) {
      const mid = Math.floor((fromBlock + toBlock) / 2);
      ctx.logger?.warn('[rpc-pool] batched eth_getLogs 超限，二分降级', {
        chain,
        endpoint: endpoint.key,
        fromBlock,
        toBlock,
        mid,
        error: msg.slice(0, 120),
      });
      const left = await collectBatchedLogs(ctx, endpoint, chain, fromBlock, mid);
      const right = await collectBatchedLogs(ctx, endpoint, chain, mid + 1, toBlock);
      for (const [bn, arr] of right) {
        const exist = left.get(bn);
        if (exist) exist.push(...arr);
        else left.set(bn, arr);
      }
      return left;
    }
    throw err;
  }
}

/**
 * 批量取 logs。返回 null 表示端点不适合批量，调用方退回逐块：
 *  - 不支持无过滤多块 eth_getLogs（记入 noBatchEndpoints，后续不再尝试）
 *  - 任何其它错误（429 / 超时 / 超限且已不可再分）
 * 批量只是调用量优化：**任何失败都不得让本轮采集失败**。
 */
async function fetchBatchedLogsByBlock(
  ctx: BlockFetchContext,
  endpoint: RpcEndpoint,
  chain: string,
  fromBlock: number,
  toBlock: number
): Promise<{ logsByBlock: Map<number, any[]>; endpoint: RpcEndpoint } | null> {
  if (ctx.noBatchEndpoints.has(endpoint.key)) return null;
  try {
    const logsByBlock = await collectBatchedLogs(ctx, endpoint, chain, fromBlock, toBlock);
    return { logsByBlock, endpoint };
  } catch (err: any) {
    const msg = String(err?.rpcError?.message || err?.rpcError || err?.message || '');
    if (ctx.isRateLimited(err)) {
      ctx.markRateLimited(endpoint);
      const alt = ctx.pickAlternative(chain, endpoint.key);
      if (alt && !ctx.noBatchEndpoints.has(alt.key)) {
        ctx.logger?.warn('[rpc-pool] 批量 eth_getLogs 遇 429，换端点重试', {
          chain,
          from: endpoint.key,
          to: alt.key,
        });
        try {
          const logsByBlock = await collectBatchedLogs(ctx, alt, chain, fromBlock, toBlock);
          return { logsByBlock, endpoint: alt };
        } catch (err2: any) {
          if (ctx.isRateLimited(err2)) ctx.markRateLimited(alt);
          const msg2 = String(err2?.rpcError?.message || err2?.rpcError || err2?.message || '');
          ctx.logger?.warn('[rpc-pool] 批量 eth_getLogs 换端点后仍失败，本轮退回逐块', {
            chain,
            endpoint: alt.key,
            fromBlock,
            toBlock,
            error: msg2.slice(0, 120),
          });
          return null;
        }
      }
    }
    if (BATCH_UNSUPPORTED_RE.test(msg)) {
      ctx.noBatchEndpoints.add(endpoint.key);
      ctx.logger?.warn('[rpc-pool] 端点不支持无过滤多块 eth_getLogs，退回逐块', {
        chain,
        endpoint: endpoint.key,
      });
    } else {
      ctx.logger?.warn('[rpc-pool] 批量 eth_getLogs 失败，本轮退回逐块', {
        chain,
        endpoint: endpoint.key,
        fromBlock,
        toBlock,
        error: msg.slice(0, 120),
      });
    }
    return null;
  }
}

/** 逐块取 block 体，logs 用批量结果按块挂回；语义与逐块路径一致。 */
async function buildBlocksWithBatchedLogs(
  ctx: BlockFetchContext,
  endpoint: RpcEndpoint,
  chain: string,
  fromBlock: number,
  toBlock: number,
  logsByBlock: Map<number, any[]>
): Promise<any[]> {
  const blocks: any[] = [];
  let failed = 0;
  for (let bn = fromBlock; bn <= toBlock; bn++) {
    try {
      const block = await callWithRetry(ctx, endpoint, chain, 'eth_getBlockByNumber', [
        '0x' + bn.toString(16),
        true,
      ]);
      if (block) blocks.push({ block, logs: logsByBlock.get(bn) || [], blockNumber: bn });
    } catch (err: any) {
      failed++;
      ctx.logger?.warn('[rpc-pool] Failed to fetch block', {
        block: bn,
        chain,
        endpoint: endpoint.key,
        error: err.message,
      });
    }
  }
  if (failed === 0 && blocks.length > 0) ctx.markRecovered(endpoint);
  return blocks;
}

/** Solana block fetch — `getBlock` returns full blocks with transactions & token balances。 */
async function fetchSolanaBlocks(
  ctx: BlockFetchContext,
  endpoint: RpcEndpoint,
  fromSlot: number,
  toSlot: number,
  chain: string
): Promise<any[]> {
  const blocks: any[] = [];
  let failed = 0;
  for (let slot = fromSlot; slot <= toSlot; slot++) {
    try {
      const result = await callWithRetry(ctx, endpoint, chain, 'getBlock', [
        slot,
        {
          maxSupportedTransactionVersion: 0,
          transactionDetails: 'full',
          rewards: false,
        },
      ]);
      if (result) blocks.push(result);
    } catch (err: any) {
      failed++;
      ctx.logger?.warn(`[rpc-pool] Failed to fetch solana slot ${slot} via ${endpoint.key}`, {
        error: err.message,
      });
    }
  }
  // 与 EVM 路径同语义：整段 slot 完整成功才算康复
  if (failed === 0 && blocks.length > 0) ctx.markRecovered(endpoint);
  return blocks;
}
