import type {
  BlockCacheEntry,
  ChainProfileLike,
  RpcEndpoint,
  RpcPoolConfig,
  RpcPoolLogger,
  RpcPoolManagerOptions,
  RpmWindow,
} from './types';
import { MAX_ENDPOINT_COOLDOWN_MS, HEALTH_CHECK_INTERVAL_MS, MAX_RETRIES, REQUEST_TIMEOUT_MS, LOGS_BATCH_CHAINS, sleep } from './constants';
import { ChainRpcError, type RpcAttempt } from './errors';
import { defaultProfileFor, normalizeChain as defaultNormalizeChain } from './chains';
import { broadcast, waitReceipt } from './broadcast';
import { fetchBlockRange as fetchBlockRangeImpl } from './blocks';
import { markEndpointFailed, markEndpointRecovered } from './failure';
import { runHealthChecks } from './health';
import { enforceGetLogsRange } from './logsRange';
import { isRateLimitedError, markEndpointRateLimited } from './rpm';
import { ReadCache } from './readCache';
import { DegradeGovernor, type DegradeLevel, type DegradeSnapshot } from './degrade';
import {
  activeEndpoints,
  endpointsForCall,
  pickAlternativeEndpoint,
  pickEndpoint,
  splitBlocksAcrossEndpoints,
} from './selection';
import { poolStatus } from './snapshot';
import { performRpcCall } from './transport';

export type { RpcPoolManagerOptions } from './types';

/** Solana 批量账户读取上限：一次请求打太多地址会拖垮上游。 */
export const SOLANA_MAX_MULTIPLE_ACCOUNTS = 100;

/** 可附加「逐端点尝试摘要」的错误形状（ChainRpcError 与 axios 错误都满足）。 */
type RpcAnnotatableError = Error & { attempted?: RpcAttempt[]; code?: string };

/** 从端点错误里提取尝试摘要（错误码 + 上游 HTTP 状态码）。 */
function attemptOf(key: string, err: Error & { code?: string; upstreamStatus?: number }): RpcAttempt {
  return { key, code: err.code, status: err.upstreamStatus };
}

/**
 * 统一 RPC 池：collector（区块采集）与 chain-rpc（读/广播网关）共用同一实现。
 *
 * 能力：
 *  - 每链多端点 round-robin + 健康检查（healthy → degraded → down 自动降级/恢复）
 *  - 令牌桶 / 分钟窗口限流 + 跨端点 failover（单端点失败立即切换健康端点，冷却降权）
 *  - 通用 JSON-RPC 读调用 call(chain, method, params)
 *  - 整段区块抓取 fetchBlockRange（bsc 批量 getLogs + 二分降级、solana slot）
 *  - 交易广播 broadcast / 确认轮询 waitReceipt
 *  - 池状态 status()（脱敏）
 *
 * 宿主差异通过 options 注入：logger / proxy / profileFor / chainIds / rpmStrategy 等。
 */
export class RpcPoolManager {
  private config: RpcPoolConfig;
  private healthCheckTimer: NodeJS.Timeout | null = null;
  private roundRobin: Map<string, number> = new Map();
  private wsRoundRobin: Map<string, number> = new Map();
  private failoverCursor: Map<string, number> = new Map();
  private noBatchEndpoints: Set<string> = new Set();

  private readonly healthIntervalMs: number;
  private readonly maxRetries: number;
  private readonly requestTimeoutMs: number;
  private readonly callDeadlineMs: number;
  private readonly hedgeDelayMs: number;
  private readonly maxLogsRange: number;
  private readonly maxCooldownMs: number;
  private readonly quotaEvictThreshold?: number;
  private readonly quotaCooldownMs?: number;
  private readonly onUpstreamResult?: (info: {
    key: string;
    ok: boolean;
    status?: number;
    chain?: string;
    method?: string;
    probe?: boolean;
  }) => void;
  private readonly onRateLimited?: (info: {
    key: string;
    reason: 'rps' | 'rpm';
    chain?: string;
    method?: string;
  }) => void;
  private readonly logger?: RpcPoolLogger;
  private readonly proxy?: () => any | null;
  private readonly profileFor: (chain: string) => ChainProfileLike;
  private readonly normalize: (chain: string) => string | null;
  private readonly chainIds: Record<string, number>;
  private readonly enforceLogsRange: boolean;
  private readonly recoverOnFullRange: boolean;
  private readonly batchLogsChains: Set<string>;
  private readonly rpmStrategy: 'reject' | 'wait';
  private readonly readCache: ReadCache | null;
  private readonly degrade: DegradeGovernor | null;

  private latestBlockCache: Map<string, BlockCacheEntry> = new Map();
  private getLogsRejected: Map<string, number> = new Map();
  private rpmWindows: Map<string, RpmWindow> = new Map();

  constructor(config: RpcPoolConfig, options: RpcPoolManagerOptions = {}) {
    this.config = config;
    this.healthIntervalMs = options.healthIntervalMs ?? HEALTH_CHECK_INTERVAL_MS;
    this.maxRetries = options.maxRetries ?? MAX_RETRIES;
    this.requestTimeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
    // 整轮 failover 总预算，须 < nginx proxy_read_timeout（否则 nginx 先返回 HTML 504）
    this.callDeadlineMs = options.callDeadlineMs ?? 25_000;
    // 默认关闭：只有网关（chain-rpc）注入，采集侧保持顺序 failover 以免放大上游负载。
    this.hedgeDelayMs = Math.max(0, options.hedgeDelayMs ?? 0);
    this.maxLogsRange = options.maxLogsRange ?? 10_000;
    this.maxCooldownMs = options.maxCooldownMs ?? MAX_ENDPOINT_COOLDOWN_MS;
    this.quotaEvictThreshold = options.quotaEvictThreshold;
    this.quotaCooldownMs = options.quotaCooldownMs;
    this.onUpstreamResult = options.onUpstreamResult;
    this.onRateLimited = options.onRateLimited;
    this.logger = options.logger;
    this.proxy = options.proxy;
    this.profileFor = options.profileFor ?? defaultProfileFor;
    this.normalize = options.normalizeChain ?? defaultNormalizeChain;
    this.chainIds = options.chainIds ?? {};
    this.enforceLogsRange = options.enforceLogsRange ?? true;
    this.recoverOnFullRange = options.recoverOnFullRange ?? false;
    this.batchLogsChains = options.batchLogsChains ?? LOGS_BATCH_CHAINS;
    this.rpmStrategy = options.rpmStrategy ?? 'reject';
    // 读缓存默认关闭：只有网关（chain-rpc）需要，采集侧读到过期状态有害。
    this.readCache =
      options.readCache === undefined || options.readCache === false
        ? null
        : new ReadCache(options.readCache === true ? {} : options.readCache);
    // 分级降级同样默认关闭：只有需要「按上游健康度收口内部流量」的网关才注入。
    this.degrade =
      options.degrade === undefined || options.degrade === false
        ? null
        : new DegradeGovernor(this.config, options.degrade === true ? {} : options.degrade, options.logger);
    this.startHealthChecks();
    this.degrade?.start();
  }

  chains(): string[] {
    return Object.keys(this.config);
  }

  activeEndpoints(chain: string): RpcEndpoint[] {
    return activeEndpoints(this.config, chain);
  }

  /** 全部链的活跃端点数（采集健康检查用）。 */
  totalActiveEndpoints(): number {
    let count = 0;
    for (const chain of Object.keys(this.config)) count += this.activeEndpoints(chain).length;
    return count;
  }

  /** 当前端点配置（只读用途：管理面展示/热更新）。 */
  getConfig(): RpcPoolConfig {
    return this.config;
  }

  pickEndpoint(chain: string): RpcEndpoint {
    return pickEndpoint(this.config, chain, this.roundRobin);
  }

  /** 按端点均分区块（epoch 分配）。 */
  splitBlocksAcrossEndpoints(chain: string, blocks: number[]): Array<{ endpoint: RpcEndpoint; blocks: number[] }> {
    return splitBlocksAcrossEndpoints(this.config, chain, blocks);
  }

  /**
   * 通用 JSON-RPC 读调用：按 failover 序列依次尝试健康端点。
   *
   * 单个端点超时/失败**立即切换下一个健康端点**，而非在同一端点重试 N 次；
   * 整轮受 callDeadlineMs 约束。方法级 JSON-RPC 错误原样上抛、不切换端点；
   * 例外：eth_getLogs 的「区间/结果条数超限」属端点能力不足，换端点重试，
   * 若全部端点都拒绝则抛 LOGS_UNAVAILABLE(502) 表示数据不可用。
   *
   * 注入 readCache 时（网关）先经缓存层：命中即返回，未命中按 singleflight 合并后再打上游；
   * 只缓存成功结果，异常与 rpcError 不写缓存。
   */
  async call(chain: string, method: string, params: any[]): Promise<any> {
    const norm = this.normalize(chain);
    if (!norm) {
      throw new ChainRpcError(`Unsupported chain: ${chain}`, 'UNSUPPORTED_CHAIN', 400);
    }
    if (!this.config[norm] || this.config[norm].length === 0) {
      throw new ChainRpcError(`No RPC endpoints configured for chain ${norm}`, 'no_endpoint_config', 503);
    }
    if (!this.readCache) return this.callUpstream(norm, method, params);
    return this.readCache.wrap(norm, method, params, () => this.callUpstream(norm, method, params));
  }

  /** 读缓存统计（未启用返回 null）。 */
  readCacheStats() {
    return this.readCache ? this.readCache.stats() : null;
  }

  /** 当前链的分级降级级别（未启用恒为 L0）。 */
  degradeLevel(chain: string): DegradeLevel {
    return this.degrade ? this.degrade.level(chain) : 0;
  }

  /** 分级降级快照（未启用返回 null）。 */
  degradeStats(): Record<string, DegradeSnapshot> | null {
    return this.degrade ? this.degrade.snapshot() : null;
  }

  private async callUpstream(norm: string, method: string, params: any[]): Promise<any> {
    if (this.enforceLogsRange) {
      await enforceGetLogsRange(
        {
          maxLogsRange: this.maxLogsRange,
          latestBlockCache: this.latestBlockCache,
          getLogsRejected: this.getLogsRejected,
          profileFor: this.profileFor,
          call: (c, m, p) => this.call(c, m, p),
        },
        norm,
        method,
        params
      );
    }

    // Solana 批量账户读取上限：一次请求打太多地址会拖垮上游
    if (norm === 'solana' && method === 'getMultipleAccounts') {
      const addresses = params?.[0];
      if (Array.isArray(addresses) && addresses.length > SOLANA_MAX_MULTIPLE_ACCOUNTS) {
        const message = `getMultipleAccounts addresses exceeds limit of ${SOLANA_MAX_MULTIPLE_ACCOUNTS}`;
        const err = new ChainRpcError(message, 'INVALID_PARAMS', 400);
        err.rpcError = { code: -32602, message };
        throw err;
      }
    }

    const candidates = endpointsForCall(this.config, norm, this.roundRobin, this.rpmWindows);
    if (candidates.length === 0) {
      throw new ChainRpcError(`No active RPC endpoints for chain ${norm}`, 'NO_ACTIVE_ENDPOINT', 503);
    }

    const deadline = Date.now() + this.callDeadlineMs;
    // 对冲请求：仅幂等读方法、且候选端点 ≥2 时启用。广播方法（eth_sendRawTransaction /
    // sendTransaction）不 hedge —— 并发重复发送会产生「already known」等歧义错误。
    if (this.hedgeDelayMs > 0 && candidates.length > 1 && method !== this.profileFor(norm).broadcastMethod) {
      return this.callHedged(norm, method, params, candidates, deadline);
    }
    let lastError: RpcAnnotatableError | null = null;
    // eth_getLogs 能力型拒绝计数：全部候选端点都因「区间/结果条数超限」拒绝时，说明当前
    // 端点池整体无法承载该查询，需返回明确的「数据不可用」语义，而非最后一个 provider 的
    // -32005（客户端会误以为是自己的查询参数错误，也无法据此决定是否该缩小区间）。
    let logsCapabilityRejected = 0;
    // 逐端点失败摘要：最终错误上附带 attempted[]，运维无需再人工拼日志归因。
    const attempted: RpcAttempt[] = [];

    for (const endpoint of candidates) {
      // 多端点链：一次即换（快速 failover）；单端点链无备选，才允许同端点重试
      const maxAttempts = candidates.length === 1 ? Math.max(1, this.maxRetries) : 1;
      let endpointError: (Error & { code?: string; upstreamStatus?: number }) | null = null;
      let rateLimited = false;
      let clientRejected = false;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (Date.now() >= deadline) break;
        try {
          return await this.rpcCall(endpoint, method, params, false, norm);
        } catch (err: any) {
          // 端点能力不足（公共 dataseed 对「无 address 的 eth_getLogs」直接 -32005
          // limit exceeded / 结果条数超限；Infura 免费档直接要求带 address）：节点健康、
          // 也不是客户端参数错，换下一个端点。否则 eth_getLogs 会被第一个不支持该查询的
          // 端点永久挡住（2026-11-12 OLAP 同步器实测）。
          if (this.isLogsCapabilityLimit(method, err)) {
            logsCapabilityRejected++;
            endpointError = err;
            clientRejected = true;
            break;
          }
          // 方法级错误（HTTP 200 + error 体）：不切换端点、不降级，原样上抛
          if (err.rpcError && !err.clientError) throw err;
          endpointError = err;
          if (err.rateLimited) {
            // 分钟配额耗尽 ≠ 端点故障：换下一个端点，但不计失败、不冷却
            rateLimited = true;
            break;
          }
          if (err.clientError) {
            // 请求级 4xx（参数/区间超限）：端点健康，换下一个端点但不计故障
            clientRejected = true;
            break;
          }
          if (attempt < maxAttempts && Date.now() < deadline) {
            await sleep(Math.min(attempt * 1000, Math.max(0, deadline - Date.now())));
          }
        }
      }

      if (endpointError) {
        attempted.push(attemptOf(endpoint.key, endpointError));
        lastError = endpointError;
        if (!rateLimited && !clientRejected) {
          endpoint.lastError = String(endpointError.message ?? endpointError).slice(0, 200);
          endpoint.lastErrorAt = Date.now();
          this.markEndpointFailed(endpoint);
        }
      }
      if (Date.now() >= deadline) break;
    }

    // 全部候选端点都因能力不足拒绝该 eth_getLogs → 明确的「数据不可用」语义（502），
    // 而不是把最后一个 provider 的 -32005 当作客户端参数错误透传（400）。
    if (logsCapabilityRejected > 0 && logsCapabilityRejected === candidates.length) {
      throw this.annotateFailure(
        new ChainRpcError(
          `eth_getLogs unavailable: all ${candidates.length} endpoint(s) rejected the query (result/range limit); narrow the block range or add address filters`,
          'LOGS_UNAVAILABLE',
          502
        ),
        norm,
        method,
        attempted
      );
    }

    throw this.annotateFailure(
      lastError || new ChainRpcError(`All RPC endpoints failed for chain ${norm}`, 'ALL_ENDPOINTS_FAILED', 502),
      norm,
      method,
      attempted
    );
  }

  /**
   * 给最终错误附上逐端点尝试摘要并落一条 warn。
   * 目的：像 `RPS_EXHAUSTED` 这类「最后一个候选的错误」本身不含上下文，运维必须翻日志
   * 才能还原前序端点为何被跳过（402 额度耗尽 / eth_getLogs 能力不足 / 5xx）。
   */
  private annotateFailure(
    err: RpcAnnotatableError,
    chain: string,
    method: string,
    attempted: RpcAttempt[]
  ): RpcAnnotatableError {
    if (attempted.length === 0) return err;
    err.attempted = attempted;
    this.logger?.warn('[rpc-pool] all endpoints failed', {
      chain,
      method,
      error: err.code || err.name,
      attempted: attempted.map((a) => `${a.key}${a.status ? '@' + a.status : ''}${a.code ? '/' + a.code : ''}`),
    });
    return err;
  }

  /**
   * eth_getLogs 的「区间/结果条数超限」→ 端点能力不足（节点健康，换端点且不降权）。
   * 公共 dataseed 对「无 address 的 eth_getLogs」直接 -32005 limit exceeded；
   * Infura 免费档则要求带 address；GetBlock 对超出其档位区间上限返回 -32062
   * Block range is too large。否则该查询会被第一个不支持的端点永久挡住。
   */
  private isLogsCapabilityLimit(method: string, err: any): boolean {
    if (method !== 'eth_getLogs' || !err?.rpcError) return false;
    const code = err.rpcError.code;
    const message = String(err.rpcError.message || '');
    return (
      code === -32005 ||
      code === -32062 ||
      /limit exceeded|more than \d+ results|specify an address|block range is too large/i.test(message)
    );
  }

  /**
   * 对冲请求（hedged request）：压尾延迟。
   *
   * 首端点发出后超过 hedgeDelayMs 仍未返回 → 向候选序列中的下一个端点并发发出同一请求，
   * 取最先成功的结果，其余结果直接丢弃。任一端点**明确失败**（5xx/超时/限流/请求级 4xx/
   * 能力型拒绝）仍按原语义立即换下一端点，无需等 hedgeDelay。
   *
   * 效果：单端点卡死时的尾延迟从 requestTimeoutMs（15s）收敛到 hedgeDelayMs（2s）量级；
   * 正常路径（首端点按时返回）不会产生额外请求。仅幂等读方法启用，广播方法走顺序 failover。
   */
  private callHedged(
    norm: string,
    method: string,
    params: any[],
    candidates: RpcEndpoint[],
    deadline: number
  ): Promise<any> {
    return new Promise((resolve, reject) => {
      let nextIdx = 0;
      let inflight = 0;
      let settled = false;
      let lastError: RpcAnnotatableError | null = null;
      let logsCapabilityRejected = 0;
      const attempted: RpcAttempt[] = [];
      let hedgeTimer: NodeJS.Timeout | null = null;

      const cleanup = (): void => {
        if (hedgeTimer) {
          clearTimeout(hedgeTimer);
          hedgeTimer = null;
        }
      };

      const finishReject = (): void => {
        settled = true;
        cleanup();
        // 与顺序 failover 一致：全部端点都因能力不足拒绝该 eth_getLogs → 502 LOGS_UNAVAILABLE
        if (logsCapabilityRejected > 0 && logsCapabilityRejected === candidates.length) {
          reject(
            this.annotateFailure(
              new ChainRpcError(
                `eth_getLogs unavailable: all ${candidates.length} endpoint(s) rejected the query (result/range limit); narrow the block range or add address filters`,
                'LOGS_UNAVAILABLE',
                502
              ),
              norm,
              method,
              attempted
            )
          );
          return;
        }
        reject(
          this.annotateFailure(
            lastError || new ChainRpcError(`All RPC endpoints failed for chain ${norm}`, 'ALL_ENDPOINTS_FAILED', 502),
            norm,
            method,
            attempted
          )
        );
      };

      const armHedge = (): void => {
        cleanup();
        if (settled || nextIdx >= candidates.length) return;
        const wait = Math.max(0, Math.min(this.hedgeDelayMs, deadline - Date.now()));
        hedgeTimer = setTimeout(() => {
          hedgeTimer = null;
          if (settled) return;
          if (Date.now() >= deadline) {
            if (inflight === 0) finishReject();
            return;
          }
          launchNext();
        }, wait);
        hedgeTimer.unref?.();
      };

      const launchNext = (): void => {
        if (settled) return;
        const endpoint = candidates[nextIdx++];
        if (!endpoint) {
          if (inflight === 0) finishReject();
          return;
        }
        inflight += 1;
        this.rpcCall(endpoint, method, params, false, norm).then(
          (result) => {
            inflight -= 1;
            if (settled) return;
            settled = true;
            cleanup();
            resolve(result);
          },
          (err: any) => {
            inflight -= 1;
            if (settled) return;
            attempted.push(attemptOf(endpoint.key, err));
            if (this.isLogsCapabilityLimit(method, err)) {
              logsCapabilityRejected += 1;
              lastError = err;
              launchNext();
              return;
            }
            // 方法级错误：节点健康、请求已被处理 → 原样上抛，不切端点（与顺序 failover 一致）
            if (err?.rpcError && !err?.clientError) {
              settled = true;
              cleanup();
              reject(err);
              return;
            }
            lastError = err;
            if (!err?.rateLimited && !err?.clientError) {
              endpoint.lastError = String(err?.message ?? err).slice(0, 200);
              endpoint.lastErrorAt = Date.now();
              this.markEndpointFailed(endpoint);
            }
            launchNext();
          }
        );
        armHedge();
      };

      launchNext();
    });
  }

  /** 最新块号 / slot。 */
  async getLatestBlock(chain: string): Promise<number> {
    const norm = this.normalize(chain) ?? chain;
    const profile = this.profileFor(norm);
    const raw = await this.call(norm, profile.latestBlockMethod, []);
    return profile.latestBlockParse(raw);
  }

  /** 账户余额（EVM）。 */
  async getBalance(chain: string, address: string): Promise<string> {
    return this.call(chain, 'eth_getBalance', [address, 'latest']);
  }

  /**
   * 整段抓取区块 + logs（采集侧专用）：逐块 / bsc 批量 getLogs / Solana slot。
   * 单块失败已被吞掉；只有整段完整成功才清零熔断。
   */
  async fetchBlockRange(
    endpoint: RpcEndpoint,
    chain: string,
    fromBlock: number,
    toBlock: number
  ): Promise<any[]> {
    return fetchBlockRangeImpl(
      {
        maxRetries: this.maxRetries,
        batchLogsChains: this.batchLogsChains,
        profileFor: this.profileFor,
        noBatchEndpoints: this.noBatchEndpoints,
        callEndpoint: (ep, c, m, p) => this.rpcCallBlock(ep, c, m, p),
        markFailed: (ep) => this.markEndpointFailed(ep),
        markRecovered: (ep) => markEndpointRecovered(ep, this.logger),
        pickAlternative: (c, exclude) => pickAlternativeEndpoint(this.config, c, exclude, this.failoverCursor),
        markRateLimited: (ep) => markEndpointRateLimited(ep, this.logger),
        isRateLimited: (err) => isRateLimitedError(err),
        logger: this.logger,
      },
      endpoint,
      chain,
      fromBlock,
      toBlock
    );
  }

  /**
   * 返回链上可用于 WS 的端点（优先端点自带 wsUrl，否则要求显式 ws:true）。
   *
   * 只按显式声明选取，避免把「HTTP 可用但 WS 不支持」的端点选中：
   * Infura 的 WS 路径是 /ws/v3/、GetBlock/多数公共节点没有 WS，
   * 直接按 http(s)→ws(s) 推导会连不上并把该链订阅整体打挂。
   *
   * @param excludeKeys 上次连接失败的端点（优先避开；若全部被排除则回退到全量候选）
   */
  getWsEndpointInfo(chain: string, excludeKeys?: Set<string>): { key: string; url: string } | null {
    const norm = this.normalize(chain);
    if (!norm) return null;
    const wsCapable = activeEndpoints(this.config, norm).filter((ep) => ep.wsUrl || ep.ws === true);
    // 与 HTTP 选取一致：优先 WS 可用的首选端点；首选全部失败/被排除后才轮到备份端点。
    const wsPrimaries = wsCapable.filter((ep) => !ep.backup);
    const wsBackups = wsCapable.filter((ep) => ep.backup);
    if (wsCapable.length === 0) return null;
    const pickable = (list: RpcEndpoint[]): RpcEndpoint[] =>
      excludeKeys?.size ? list.filter((ep) => !excludeKeys.has(ep.key)) : list;
    const primaryCandidates = pickable(wsPrimaries);
    const backupCandidates = pickable(wsBackups);
    const capable =
      primaryCandidates.length > 0
        ? primaryCandidates
        : backupCandidates.length > 0
          ? backupCandidates
          : wsPrimaries.length > 0
            ? wsPrimaries
            : wsBackups;
    const eps = capable;
    const cursor = this.wsRoundRobin.get(norm) || 0;
    const ep = eps[cursor % eps.length];
    this.wsRoundRobin.set(norm, cursor + 1);
    return { key: ep.key, url: ep.wsUrl || ep.url.replace(/^http/, 'ws') };
  }

  /** 返回链上可用端点的一个 WebSocket URL，供订阅代理使用。 */
  getWsEndpoint(chain: string): string | null {
    return this.getWsEndpointInfo(chain)?.url ?? null;
  }

  /** 交易广播（调用方已签名，网关不持有私钥）。 */
  async broadcast(chain: string, rawTransaction: string, options?: Record<string, unknown>): Promise<string> {
    return broadcast(
      (c, m, p) => this.call(c, m, p),
      this.normalize,
      this.profileFor,
      chain,
      rawTransaction,
      options
    );
  }

  /** 广播确认轮询：返回 {confirmed, txHash, receipt|null, reason?}。 */
  async waitReceipt(chain: string, txHash: string, timeoutMs = 30_000, intervalMs = 3_000): Promise<any> {
    return waitReceipt(
      (c, m, p) => this.call(c, m, p),
      this.normalize,
      this.profileFor,
      chain,
      txHash,
      timeoutMs,
      intervalMs,
      this.logger
    );
  }

  /** 池状态（脱敏策略：none / host / full）。 */
  status(mode: 'none' | 'host' | 'full' = 'none'): Record<string, unknown> {
    return poolStatus(
      {
        config: this.config,
        rpmWindows: this.rpmWindows,
        getLogsRejected: this.getLogsRejected,
        chainIds: this.chainIds,
        activeCount: (chain) => this.activeEndpoints(chain).length,
      },
      mode
    );
  }

  shutdown(): void {
    if (this.healthCheckTimer) {
      clearInterval(this.healthCheckTimer);
      this.healthCheckTimer = null;
    }
    this.degrade?.stop();
    this.logger?.info('[rpc-pool] RPC Pool Manager shut down');
  }

  // ================================================================
  // 内部
  // ================================================================

  private transportCtx() {
    return {
      requestTimeoutMs: this.requestTimeoutMs,
      rpmWindows: this.rpmWindows,
      onUpstreamResult: this.onUpstreamResult,
      onRateLimited: this.onRateLimited,
      logger: this.logger,
      proxy: this.proxy,
      rpmStrategy: this.rpmStrategy,
      clearOnSuccess: !this.recoverOnFullRange,
      quotaEvictThreshold: this.quotaEvictThreshold,
      quotaCooldownMs: this.quotaCooldownMs,
    };
  }

  /**
   * 单次 JSON-RPC 调用（**不重试**）：成功即返回 result；失败直接抛出由 call() 决定 failover。
   *
   * chain 只用于补齐可观测维度（上游 429 / 本地配额耗尽按 chain×endpoint×method 聚合），
   * 不参与端点选择。
   */
  private async rpcCall(
    endpoint: RpcEndpoint,
    method: string,
    params: any[],
    isProbe = false,
    chain?: string
  ): Promise<any> {
    const ctx = this.transportCtx();
    const onResult = this.onUpstreamResult;
    const onLimited = this.onRateLimited;
    if (onResult || onLimited) {
      // 池层在这里补齐 chain/method：transport 只认识端点与 method
      if (onResult) ctx.onUpstreamResult = (info) => onResult({ ...info, chain, method });
      if (onLimited) ctx.onRateLimited = (info) => onLimited({ ...info, chain, method });
    }
    return performRpcCall(ctx, endpoint, method, params, isProbe);
  }

  /** 采集整段抓取用的单次调用：collector 语义下成功不清零熔断。 */
  private async rpcCallBlock(endpoint: RpcEndpoint, chain: string, method: string, params: any[]): Promise<any> {
    try {
      return await this.rpcCall(endpoint, method, params, false, chain);
    } catch (err: any) {
      if (err?.upstreamStatus) err.response = err.response ?? { status: err.upstreamStatus };
      throw err;
    }
  }

  private markEndpointFailed(endpoint: RpcEndpoint): void {
    markEndpointFailed(endpoint, this.healthIntervalMs, this.maxCooldownMs, this.logger);
  }

  private startHealthChecks(): void {
    this.healthCheckTimer = setInterval(() => {
      void this.runHealthChecks();
    }, this.healthIntervalMs);
    if (this.healthCheckTimer && 'unref' in this.healthCheckTimer) {
      this.healthCheckTimer.unref?.();
    }
  }

  private async runHealthChecks(): Promise<void> {
    await runHealthChecks(
      this.config,
      // 探针也补 chain：失败时要落「哪条链的哪个端点被 429」指标
      (ep, method, chain) => this.rpcCall(ep, method, [], true, chain),
      (ep) => this.markEndpointFailed(ep),
      this.profileFor,
      this.logger
    );
  }
}
