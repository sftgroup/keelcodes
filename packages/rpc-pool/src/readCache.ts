/**
 * 内存轻缓存（方案 docs/CHAIN_RPC_GOVERNANCE_PLAN.md §4.3）。
 *
 * 只缓存「无副作用且结果由 (chain, method, params) 唯一决定」的读方法：
 *  - `eth_call` / `eth_getBalance` / `eth_getCode` / `eth_getStorageAt` /
 *    `eth_getTransactionCount` / `eth_estimateGas`：按 blockTag 决定 TTL
 *      · `latest`/`pending`/`safe`/`finalized`（或缺省）→ 1–3s 短 TTL
 *      · 数字块高 / `earliest` → 有界 TTL（blockTtlMs，缺省 5 分钟；不随 reorg 失效，只收敛过期窗口）
 *  - `eth_blockNumber` → 1s 短 TTL（§4.1「本地 head + 1s TTL」）
 *  - `eth_getLogs` → 短 TTL（缺省同 latest 档），按原样 params 作 key：
 *      · 客户端用 `latest` 等 tag 轮询时 key 稳定 → 命中；自行拼块号时 key 每次不同 → 不命中
 *      · 结果条数超过 maxLogs 不缓存（巨量日志按 MB 计，禁止进 LRU）
 *
 * 三条硬约束：
 *  1. **只缓存成功结果**：抛错（含上游 JSON-RPC error）绝不写缓存；
 *  2. **禁止长 TTL 缓存 latest**：余额/额度校验读到过期状态比多打一次上游更贵；
 *  3. 数字块高结果按 blockTtlMs 有界缓存（缺省 5 分钟），不再永久驻留；条目仍受 LRU 限容。
 *
 * singleflight：相同 key 的在途请求合并为一次上游调用（最近块高频轮询的主要削峰手段）。
 */

export interface ReadCacheOptions {
  /** `latest` 类短 TTL（毫秒）。缺省 2000；方案允许区间 1000–3000。 */
  latestTtlMs?: number;
  /** `eth_blockNumber` 等 head 类方法的 TTL（毫秒）。缺省 1000。 */
  headTtlMs?: number;
  /** `eth_getLogs` 的 TTL（毫秒）。缺省取 `latestTtlMs`；设为 0 即关闭日志缓存。 */
  logsTtlMs?: number;
  /** `eth_getLogs` 结果条数上限，超过则不缓存（防 MB 级日志撑爆内存）。缺省 100。 */
  maxLogs?: number;
  /**
   * 数字块高 / `earliest` 查询的 TTL（毫秒）。缺省 300000（5 分钟）。
   * 设为 0 即不缓存这类结果（深重组窗口内总能读到新分叉）。
   */
  blockTtlMs?: number;
  /** 缓存条目上限（LRU）。缺省 10000。 */
  maxEntries?: number;
  /** 单个结果超过该字符数则跳过缓存（仅对字符串结果生效）。缺省 64KB。 */
  maxResultChars?: number;
}

export interface ReadCacheStats {
  hits: number;
  misses: number;
  /** 被 singleflight 合并的在途请求数（不计命中）。 */
  coalesced: number;
  evictions: number;
  entries: number;
  inflight: number;
  hitRate: number;
}

/** 结果随 blockTag 变化的方法 → blockTag 参数下标。 */
const BLOCK_TAG_INDEX: Record<string, number> = {
  eth_call: 1,
  eth_getBalance: 1,
  eth_getCode: 1,
  eth_getTransactionCount: 1,
  eth_estimateGas: 1,
  eth_getStorageAt: 2,
};

/** 无 blockTag、但可短 TTL 缓存的 head 类方法。 */
const HEAD_METHODS = new Set(['eth_blockNumber']);

/** 日志类方法：统一短 TTL，且按结果条数限容。 */
const LOGS_METHODS = new Set(['eth_getLogs']);

const SHORT_TAGS = new Set(['latest', 'pending', 'safe', 'finalized']);

interface CacheEntry {
  value: any;
  /** 绝对过期时间（毫秒）。 */
  expiresAt: number;
}

interface CachePlan {
  ttlMs: number;
}

/** 稳定序列化：对象键排序，保证 `{to,data}` 与 `{data,to}` 命中同一 key。 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    const s = JSON.stringify(value);
    return s === undefined ? 'null' : s;
  }
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  const obj = value as Record<string, unknown>;
  return '{' + Object.keys(obj).sort().map((k) => JSON.stringify(k) + ':' + stableStringify(obj[k])).join(',') + '}';
}

/** 是否可缓存 + 该请求的 TTL；不可缓存返回 null。 */
function planFor(method: string, params: any[]): CachePlan | null {
  if (HEAD_METHODS.has(method)) return { ttlMs: -1 }; // -1 = head 类（由实例决定具体 TTL）
  if (LOGS_METHODS.has(method)) return { ttlMs: -3 }; // -3 = 日志类（短 TTL，且按条数限容）
  const idx = BLOCK_TAG_INDEX[method];
  if (idx === undefined) return null;
  const tag = Array.isArray(params) ? params[idx] : undefined;
  if (tag === undefined || tag === null) return { ttlMs: -2 }; // 缺省 blockTag 等价 latest
  if (typeof tag === 'number') return { ttlMs: -4 }; // -4 = 数字块高（有界 TTL，见 blockTtlMs）
  if (typeof tag !== 'string') return { ttlMs: -2 };
  const t = tag.trim().toLowerCase();
  if (SHORT_TAGS.has(t)) return { ttlMs: -2 };
  if (t === 'earliest' || /^0x[0-9a-f]+$/.test(t) || /^\d+$/.test(t)) return { ttlMs: -4 };
  return { ttlMs: -2 }; // 未知标签按 latest 处理（保守）
}

export class ReadCache {
  private readonly latestTtlMs: number;
  private readonly headTtlMs: number;
  private readonly logsTtlMs: number;
  private readonly blockTtlMs: number;
  private readonly maxLogs: number;
  private readonly maxEntries: number;
  private readonly maxResultChars: number;

  private entries: Map<string, CacheEntry> = new Map();
  private inflight: Map<string, Promise<any>> = new Map();
  private hits = 0;
  private misses = 0;
  private coalesced = 0;
  private evictions = 0;

  constructor(options: ReadCacheOptions = {}) {
    this.latestTtlMs = Math.max(0, options.latestTtlMs ?? 2_000);
    this.headTtlMs = Math.max(0, options.headTtlMs ?? 1_000);
    this.logsTtlMs = Math.max(0, options.logsTtlMs ?? this.latestTtlMs);
    this.blockTtlMs = Math.max(0, options.blockTtlMs ?? 5 * 60_000);
    this.maxLogs = Math.max(0, options.maxLogs ?? 100);
    this.maxEntries = Math.max(1, options.maxEntries ?? 10_000);
    this.maxResultChars = Math.max(0, options.maxResultChars ?? 64 * 1024);
  }

  /**
   * 缓存包装：命中直接返回；未命中则执行 loader 并回填。
   * 不可缓存的方法 / 结果原样透传，不产生任何副作用。
   */
  async wrap<T>(chain: string, method: string, params: any[], loader: () => Promise<T>): Promise<T> {
    const plan = planFor(method, params);
    if (!plan) return loader();

    const key = `${chain}|${method}|${stableStringify(params)}`;
    const now = Date.now();
    const hit = this.entries.get(key);
    if (hit) {
      if (hit.expiresAt > now) {
        this.hits += 1;
        // LRU：命中后移到队尾（Map 迭代顺序 = 插入顺序）
        this.entries.delete(key);
        this.entries.set(key, hit);
        return hit.value;
      }
      this.entries.delete(key);
    }

    const pending = this.inflight.get(key);
    if (pending) {
      this.coalesced += 1;
      return pending as Promise<T>;
    }

    this.misses += 1;
    const ttlMs =
      plan.ttlMs === -1 ? this.headTtlMs
        : plan.ttlMs === -2 ? this.latestTtlMs
          : plan.ttlMs === -3 ? this.logsTtlMs
            : plan.ttlMs === -4 ? this.blockTtlMs
              : plan.ttlMs;
    const p = (async () => {
      try {
        const value = await loader();
        this.set(key, value, ttlMs, method);
        return value;
      } finally {
        this.inflight.delete(key);
      }
    })();
    this.inflight.set(key, p);
    return p;
  }

  stats(): ReadCacheStats {
    const total = this.hits + this.misses;
    return {
      hits: this.hits,
      misses: this.misses,
      coalesced: this.coalesced,
      evictions: this.evictions,
      entries: this.entries.size,
      inflight: this.inflight.size,
      hitRate: total === 0 ? 0 : Number((this.hits / total).toFixed(4)),
    };
  }

  /** 清空缓存（管理面 / 单测用）。 */
  clear(): void {
    this.entries.clear();
  }

  private set(key: string, value: any, ttlMs: number, method: string): void {
    // ttlMs <= 0 表示「不缓存」（例如 latestTtlMs=0 的关闭语义），绝不退化为永久缓存
    if (ttlMs <= 0 || !this.cacheableValue(value, method)) return;
    this.entries.delete(key);
    while (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
      this.evictions += 1;
    }
    this.entries.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  private cacheableValue(value: any, method: string): boolean {
    if (typeof value === 'string') return value.length <= this.maxResultChars;
    // 日志结果按条数限容：实测 ETH 10 块 getLogs 可达 5.85MB，数组长度是廉价且足够的内存闸门
    if (LOGS_METHODS.has(method) && Array.isArray(value) && value.length > this.maxLogs) return false;
    return true;
  }
}
