// ---------------------------------------------------------------------------
// 链名 → chainId 的唯一来源（含网关 normalizeChain 的别名语义）
//   各服务不要再复制 CHAIN_IDS；需要子集时用 pickChainIds。
// ---------------------------------------------------------------------------

export const CHAIN_IDS: Record<string, number> = {
  sepolia: 11155111,
  ethereum: 1,
  eth: 1,
  mainnet: 1,
  bsc: 56,
  binance: 56,
  base: 8453,
  oxa: 19505,
  solana: 0,
  sol: 0,
  polygon: 137,
  matic: 137,
  poly: 137,
  arbitrum: 42161,
  arb: 42161,
  arbi: 42161,
  optimism: 10,
  op: 10,
  xlayer: 196,
  xlayer_chain: 196,
};

/** 按给定链名/别名取出子集（保持给定顺序；未知名字不产出）。 */
export function pickChainIds(names: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const name of names) {
    if (CHAIN_IDS[name] !== undefined) out[name] = CHAIN_IDS[name];
  }
  return out;
}
