import type { ChainProfileLike, RpcPoolLogger } from './types';
import { sleep } from './constants';
import { ChainRpcError } from './errors';

type CallFn = (chain: string, method: string, params: any[]) => Promise<any>;

/**
 * 交易广播（调用方已签名，网关不持有私钥）：
 *   EVM    → eth_sendRawTransaction(rawTx)
 *   Solana → sendTransaction(txBase58/Base64)（返回 signature）
 */
export async function broadcast(
  call: CallFn,
  normalizeChain: (chain: string) => string | null,
  profileFor: (chain: string) => ChainProfileLike,
  chain: string,
  rawTransaction: string,
  options?: Record<string, unknown>
): Promise<string> {
  const norm = normalizeChain(chain);
  if (!norm) {
    throw new ChainRpcError(`Unsupported chain: ${chain}`, 'UNSUPPORTED_CHAIN', 400);
  }
  if (!rawTransaction || typeof rawTransaction !== 'string') {
    throw new ChainRpcError('rawTransaction is required', 'MISSING_RAW_TX', 400);
  }
  const p = profileFor(norm);
  const result = await call(norm, p.broadcastMethod, p.broadcastParams(rawTransaction, options));
  // 上游异常时可能以 HTTP 200 + null/空串"假成功"返回。网关必须拦住：调用方拿不到可轮询的
  // 哈希就无法确认，出金/归集只能靠事后对账兜底（也可能被当成"已广播"重复提交）。
  // 形态规则由 profile 决定（EVM 32 字节哈希 / Solana base58 签名 / 未来链自定义）。
  if (typeof result !== 'string' || result.length === 0 || !p.broadcastResultOk(result)) {
    throw new ChainRpcError(
      `upstream returned invalid broadcast result: ${JSON.stringify(result ?? null)}`,
      'INVALID_BROADCAST_RESULT',
      502
    );
  }
  return result;
}

/** 广播确认轮询：按链类型查表。返回 {confirmed, txHash, receipt|null, reason?}。 */
export async function waitReceipt(
  call: CallFn,
  normalizeChain: (chain: string) => string | null,
  profileFor: (chain: string) => ChainProfileLike,
  chain: string,
  txHash: string,
  timeoutMs = 30_000,
  intervalMs = 3_000,
  logger?: RpcPoolLogger
): Promise<any> {
  const norm = normalizeChain(chain);
  if (!norm) {
    throw new ChainRpcError(`Unsupported chain: ${chain}`, 'UNSUPPORTED_CHAIN', 400);
  }
  const p = profileFor(norm);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // 轮询容错：上游端点异常/瞬断不应中断等待 —— 吞错续轮，直到超时返回 confirmed:false
    try {
      const result = await call(norm, p.receiptMethod, p.receiptParams(txHash));
      if (p.receiptConfirmed(result)) {
        return { confirmed: true, txHash, receipt: p.receiptOf(result), reason: null };
      }
    } catch (err: any) {
      logger?.debug(`[rpc-pool] waitReceipt poll error (continue until timeout): ${err.message}`);
    }
    await sleep(intervalMs);
  }
  return { confirmed: false, txHash, receipt: null, reason: 'timeout' };
}
