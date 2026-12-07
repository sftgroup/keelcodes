/** 统一 RPC 池的可调参数。 */

export const HEALTH_CHECK_INTERVAL_MS = 30_000;
export const MAX_RETRIES = 3;
export const REQUEST_TIMEOUT_MS = 15_000;
/** 连续失败冷却上限（默认 10min；采集侧可传 30min）。 */
export const MAX_ENDPOINT_COOLDOWN_MS = 600_000;

/** 上游 rpm 统计窗口：固定 60s（与 provider 控制台的每分钟配额对齐）。 */
export const RPM_WINDOW_MS = 60_000;

// 采集侧令牌桶：容量封顶，避免端点长闲置后一次性放行整分钟配额。
export const RPM_BUCKET_CAPACITY = 5;
// 仅对「按 project 计配额」的付费档 provider 生效；公开免费端点的 rpm 只是保守估值。
export const RPM_LIMITED_PROVIDERS = new Set(['infura', 'alchemy']);
export const RPM_PENALTY_FACTOR = 0.5;
export const RPM_PENALTY_MS = 60_000;
/** 单次 rpm 削峰等待上限：限速只为平滑突发，绝不长时间阻塞采集。 */
export const RPM_MAX_WAIT_MS = 2_000;

// 端点额度耗尽摘除（2026-11-21 F1.1c）：
// 连续 429 达到阈值即判定「project 额度已耗尽」，置 down + 长冷却，避免死端点持续
// 把 429 暴露给调用方并参与轮询抖动；402（欠费/额度耗尽）一次即摘除。
export const QUOTA_EXHAUST_THRESHOLD = 20;
export const QUOTA_EXHAUST_COOLDOWN_MS = 30 * 60_000;

/**
 * 端点默认最小间隔（provider × chain）。
 *
 * 上游按 project key 的滑动窗口常比 1 rps 更严：Infura 免费档 BSC 实测约「5 次/5 秒」，
 * `maxRps=1` 跑满 5~6 秒必撞一次 429；设 1200ms 后 8/8 全部 200（2026-11-21 实测）。
 * 放在共享层，chain-rpc 与 collector 的下发逻辑共用同一份口径，避免字段/规则漂移。
 * 池 JSON 可用端点级 `minIntervalMs` 覆盖。
 */
export const DEFAULT_MIN_INTERVAL: ReadonlyArray<{ providers: string[]; chains?: string[]; ms: number }> = [
  { providers: ['infura'], chains: ['bsc', 'base'], ms: 1_200 },
];

/** 按 provider/chain 查默认最小间隔；无匹配返回 undefined。 */
export function defaultMinIntervalMs(chain: string, provider: string): number | undefined {
  for (const rule of DEFAULT_MIN_INTERVAL) {
    if (!rule.providers.includes(provider)) continue;
    if (rule.chains && !rule.chains.includes(chain)) continue;
    return rule.ms;
  }
  return undefined;
}

// 慢端点识别（只做 failover 降序，绝不剔除/降权）：
// 样本数 ≥ 12 且 p95 ≥ 3s 时后置到候选尾部，让快端点优先承接，避免延迟尾部拖高 P99。
export const LATENCY_SAMPLES = 24;
export const LATENCY_MIN_SAMPLES = 12;
export const SLOW_P95_MS = 3_000;

// 整段批量 eth_getLogs：bsc + base。
//  - bsc：每块 ~207 条 log，10 块距 1 万条上限仍有 79% 余量。
//  - base（2026-11-16）：主网 200ms Flashblocks 后链头 ~5 块/s，采集需 2 req/块，
//    日耗会打满 Infura/Alchemy 配额（90 万/日）。改为每段 1 次 range getLogs 后
//    请求量降到 ~1.2 req/块（-40%）；每块仅 ~50~80 条 log，5~10 块远低于结果上限。
//    不支持无过滤多块 getLogs 的端点（如 publicnode）会被记入 noBatchEndpoints 退回逐块。
export const LOGS_BATCH_CHAINS = new Set(['bsc', 'base']);
// 端点声明「不支持无过滤多块 eth_getLogs」（如 publicnode 免费档要求请求带 address）。
export const BATCH_UNSUPPORTED_RE = /specify an address/i;
// 「结果数 / range 超限」型报错 —— 可二分降级重试，不代表端点故障。
export const RANGE_TOO_LARGE_RE =
  /more than \d+ results|Try with this block range|response too large|limited to a [\d,]+ range|up to a \d+ block range/i;

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
