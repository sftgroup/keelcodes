/** 统一 RPC 池的端点、选项与内部状态类型。 */
import type { ReadCacheOptions } from './readCache';
import type { DegradeOptions } from './degrade';

export interface RpcEndpoint {
  key: string;
  url: string;
  provider: string;
  /** 独立 WebSocket 端点（配置后优先使用） */
  wsUrl?: string;
  /** 声明端点支持 WS（无 wsUrl 时按 http(s)→ws(s) 推导）；未声明视为不可用于 WS */
  ws?: boolean;
  tier: 'free' | 'growth' | 'enterprise';
  rateLimit: { rpm: number; rpd: number };
  tokens: { remaining: number; resetAt: number };
  status: 'healthy' | 'degraded' | 'down';
  epoch?: number;

  /** 连续失败次数 / 冷却截止（失败惩罚，整段成功或单次成功按 recoverOnFullRange 清零） */
  failures?: number;
  cooldownUntil?: number;
  /** 后备端点：仅当首选全体不可用时才参与选取 */
  backup?: boolean;
  /**
   * 请求份额权重：默认 1；0.5 表示请求份额减半；有效范围 0.1~10。
   * 选择器按 round(clamp(weight, 0.1, 10) * 10) 扩展轮询槽位（默认 1 → 10 槽）。
   */
  weight?: number;

  /**
   * 端点每秒请求上限（1s 令牌桶）。未设置 = 不限（只受 rateLimit.rpm 约束）。
   *
   * 为什么需要：上游限流普遍是「按秒」而非「按分钟」——网关会把客户端 batch 拆成
   * 单条 fan-out，同一端点在同一秒内收到第 2 条就会被 429。典型实测（2026-11-16）：
   *   Infura 免费档 BSC/Base 单 project ≈1 条/s（1 rps 连发 8 次仍有 3 次 429）
   *   Zan 按秒 CU，单条可用、2 条以上易 429
   *   Alchemy / GetBlock / 公共节点可承受批量并发（无每秒限制）
   * 超额时抛 rateLimited（不计故障、不冷却）→ 由 call() 换到还有额度的端点。
   */
  maxRps?: number;
  /**
   * 端点最小请求间隔（ms）：上游按 key 的滑动窗口比 1 rps 更严时使用。
   * 实测（2026-11-21）：Infura 免费档 BSC project 约「5 次/5 秒」，`maxRps=1`
   * 跑满 5~6 秒必撞一次 429；设 1200 后 8/8 全部 200。与 maxRps 叠加生效
   * （两者都满足才放行），健康探测同样受约束。
   */
  minIntervalMs?: number;
  /** 1s 令牌桶内部状态（进程内累计；不下发） */
  rpsTokens?: number;
  rpsRefillAt?: number;
  /** 上次放行时间戳（minIntervalMs 计时起点；进程内状态，不下发） */
  nextAllowedAt?: number;
  /** 每秒配额耗尽次数（端点被跳过，不计故障/冷却；供状态页观测） */
  rpsExhausted?: number;

  /** 上游错误累计（自进程启动，供状态快照观测） */
  upstream429?: number;
  upstream5xx?: number;
  upstreamErr?: number;
  upstreamRpcErr?: number;
  /** 分钟配额耗尽次数（端点被跳过，不计故障/冷却） */
  rpmExhausted?: number;
  /**
   * 上游返回 HTTP 402（额度耗尽/欠费）：端点自身没坏，但在额度重置前不可能成功。
   * 供降级判级把它从分母中排除（否则一批 402 死端点会把整链永久钉在 L2）。
   * 任意一次成功调用（含健康探测）即清除。
   */
  paymentRequired?: boolean;
  /** 连续额度类失败（429/402）计数；成功即清零。达到阈值后端点被摘除并长冷却。 */
  quotaHits?: number;
  /** 最近一次真实失败摘要（截断） */
  lastError?: string;
  lastErrorAt?: number;
  /** 最近成功调用的耗时采样（ms，最多 LATENCY_SAMPLES 个；仅用于慢端点降序，不代表故障） */
  latencySamples?: number[];

  /** 采集侧短窗口令牌桶（rpmStrategy='wait' 时使用） */
  rpmTokens?: number;
  rpmRefillAt?: number;
  rpmPenaltyUntil?: number;
}

export interface RpcPoolConfig {
  [chain: string]: RpcEndpoint[];
}

/** 链语义（EVM / Solana …）：健康探测、最新块、广播与回执方法查表。 */
export interface ChainProfileLike {
  key: string;
  healthMethod: string;
  healthOk: (result: any) => boolean;
  latestBlockMethod: string;
  latestBlockParse: (result: any) => number;
  broadcastMethod: string;
  broadcastParams: (rawTx: string, options?: Record<string, unknown>) => any[];
  /**
   * 广播返回值是否为「可用哈希/签名」（形态校验，非空且可轮询）。
   * 由 profile 决定：EVM 为 32 字节哈希、Solana 为 base58 签名、未来链自定义，
   * 避免广播校验按 chainKey 二分导致接入新链（如 Cosmos 大写 hex）被 EVM 规则误拒。
   */
  broadcastResultOk: (result: unknown) => result is string;
  receiptMethod: string;
  receiptParams: (txHash: string) => any[];
  receiptConfirmed: (result: any) => boolean;
  /** 上游回执 → 响应体形状（默认原样返回；Solana 取 value[0] 包装为 signatureStatus）。 */
  receiptOf: (result: any) => any;
}

/** 日志接口：兼容 winston 的 (message, meta) 调用约定。 */
export interface RpcPoolLogger {
  debug(message: string, meta?: any): void;
  info(message: string, meta?: any): void;
  warn(message: string, meta?: any): void;
  error(message: string, meta?: any): void;
}

export interface RpcPoolManagerOptions {
  healthIntervalMs?: number;
  maxRetries?: number;
  requestTimeoutMs?: number;
  /** 单次 call() 的整轮时间上限（跨端点 failover 总预算，须 < nginx proxy_read_timeout） */
  callDeadlineMs?: number;
  /**
   * 对冲请求（hedged request）延迟：首端点发出后超过该时长仍未返回，
   * 就向候选序列中的下一个端点并发发出同一请求，取最先成功的结果。
   * 0（默认）= 关闭，保持顺序 failover；仅幂等读方法生效（广播方法不 hedge）。
   */
  hedgeDelayMs?: number;
  /** eth_getLogs 区间上限（块数）；超过则前置拒绝，不打上游。默认 10000。 */
  maxLogsRange?: number;
  /** 连续失败冷却上限；chain-rpc 默认 10min，collector 30min。 */
  maxCooldownMs?: number;
  /** 连续 429 达到该阈值即摘除端点（默认 QUOTA_EXHAUST_THRESHOLD=20）。 */
  quotaEvictThreshold?: number;
  /** 额度耗尽摘除后的冷却时长（默认 QUOTA_EXHAUST_COOLDOWN_MS=30min）。 */
  quotaCooldownMs?: number;
  /**
   * 上游调用结果回调：业务调用成功/失败各一次；健康探测**仅在失败时**上报，且带 probe=true。
   * 用于上游 429 率告警等可观测能力，避免池层耦合具体告警实现。
   * chain/method 由池层在发起调用时补齐，供按维度聚合（如 429 按链/端点/方法）。
   */
  onUpstreamResult?: (info: {
    key: string;
    ok: boolean;
    status?: number;
    chain?: string;
    method?: string;
    /** 健康探测调用（不是业务请求）：宿主据此避免污染业务告警窗口 */
    probe?: boolean;
  }) => void;

  /**
   * 本地配额耗尽回调（每秒 maxRps / 每分钟 rpm）——这类请求**没有打到上游**，
   * 与「上游 429」是两回事，需要分开计数才能区分「配额不足」与「上游抖动」。
   */
  onRateLimited?: (info: { key: string; reason: 'rps' | 'rpm'; chain?: string; method?: string }) => void;

  /** 宿主日志（不注入则静默）。 */
  logger?: RpcPoolLogger;
  /** 出口代理（collector egressProxy）：返回 axios proxy 配置或 null。 */
  proxy?: () => any | null;
  /** 链语义查表；不注入则用内置 EVM/Solana 简版。 */
  profileFor?: (chain: string) => ChainProfileLike;
  /** 链名归一化；不注入则用内置别名表。 */
  normalizeChain?: (chain: string) => string | null;
  /** 状态快照使用的 chainId 映射；不注入则为空。 */
  chainIds?: Record<string, number>;

  /** 是否启用 eth_getLogs 区间前置校验（默认 true；采集侧内部调用不走 call()，不受影响）。 */
  enforceLogsRange?: boolean;
  /**
   * false（默认，chain-rpc 语义）：任一次真实调用成功即清零 failures/cooldown；
   * true（collector 语义）：只有「整段 range 完整成功」才清零（见 fetchBlockRange）。
   */
  recoverOnFullRange?: boolean;
  /** 允许整段批量 eth_getLogs 的链（如 bsc）。 */
  batchLogsChains?: Set<string>;
  /**
   * 分钟配额耗尽策略：
   *  - 'reject'（默认，网关语义）：短暂等待后仍无额度 → 抛 rateLimited，由 call() 换端点；
   *  - 'wait'（采集语义）：按缺口短睡削峰，绝不因限速阻塞采集。
   */
  rpmStrategy?: 'reject' | 'wait';

  /**
   * 内存轻缓存（方案 §4.3）：对 eth_call 类方法做 singleflight + 按 blockTag 分档 TTL。
   * 不注入 = 关闭（采集侧默认关闭，避免读到过期状态）；`true` 用默认参数。
   */
  readCache?: boolean | ReadCacheOptions;

  /**
   * 上游健康度分级降级（方案 §4.4.4）：被动采样端点状态，输出 L0–L3。
   * 不注入 = 关闭（采集侧默认关闭）；`true` 用默认阈值。
   */
  degrade?: boolean | DegradeOptions;
}

/** 端点分钟窗口用量记录（rpm 限流）。 */
export interface RpmWindow {
  windowStart: number;
  count: number;
}

/** 最新块高短缓存条目（eth_getLogs 区间校验解析 latest/pending 用）。 */
export interface BlockCacheEntry {
  ts: number;
  block: number;
}
