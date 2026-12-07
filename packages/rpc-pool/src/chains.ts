import type { ChainProfileLike } from './types';

/** 链名归一化（与 chain-rpc / waas 网关别名语义一致）。 */
export function normalizeChain(chain: string): string | null {
  const c = (chain || '').trim().toLowerCase();
  const aliases: Record<string, string> = {
    sepolia: 'sepolia',
    eth: 'ethereum',
    ethereum: 'ethereum',
    mainnet: 'ethereum',
    bsc: 'bsc',
    binance: 'bsc',
    base: 'base',
    oxa: 'oxa',
    solana: 'solana',
    sol: 'solana',
    polygon: 'polygon',
    matic: 'polygon',
    poly: 'polygon',
    arbitrum: 'arbitrum',
    arb: 'arbitrum',
    arbi: 'arbitrum',
    optimism: 'optimism',
    op: 'optimism',
    xlayer: 'xlayer',
    xlayer_chain: 'xlayer',
  };
  return aliases[c] || null;
}

const EVM_PROFILE: ChainProfileLike = {
  key: 'evm',
  healthMethod: 'eth_blockNumber',
  healthOk: (r) => parseInt(r, 16) > 0,
  latestBlockMethod: 'eth_blockNumber',
  latestBlockParse: (r) => parseInt(r, 16),
  broadcastMethod: 'eth_sendRawTransaction',
  broadcastParams: (rawTx) => [rawTx],
  broadcastResultOk: (r): r is string => typeof r === 'string' && /^0x[0-9a-fA-F]{64}$/.test(r),
  receiptMethod: 'eth_getTransactionReceipt',
  receiptParams: (h) => [h],
  receiptConfirmed: (r) => !!r,
  receiptOf: (r) => r,
};

const SOLANA_PROFILE: ChainProfileLike = {
  key: 'solana',
  healthMethod: 'getHealth',
  healthOk: (r) => r === 'ok',
  latestBlockMethod: 'getSlot',
  latestBlockParse: (r) => parseInt(r, 10) || 0,
  broadcastMethod: 'sendTransaction',
  broadcastParams: (rawTx, options) => [
    rawTx,
    {
      encoding: 'base64',
      preflightCommitment: 'processed',
      ...(options && typeof options === 'object' ? options : {}),
    },
  ],
  broadcastResultOk: (r): r is string => typeof r === 'string' && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(r),
  receiptMethod: 'getSignatureStatuses',
  receiptParams: (h) => [[h]],
  receiptConfirmed: (r) => {
    const s = r?.value?.[0] || null;
    return s?.confirmationStatus === 'confirmed' || s?.confirmationStatus === 'finalized';
  },
  receiptOf: (r) => ({ signatureStatus: r?.value?.[0] }),
};

/** 内置最小 profile（未知链默认 EVM）。 */
export function defaultProfileFor(chain: string): ChainProfileLike {
  return normalizeChain(chain) === 'solana' ? SOLANA_PROFILE : EVM_PROFILE;
}
