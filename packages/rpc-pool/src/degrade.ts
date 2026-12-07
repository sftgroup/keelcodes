/**
 * 上游健康度分级降级（方案 §4.4.4 / P1.5）。
 *
 * 纯被动观测：每 tickMs 读取一次端点内存状态（status / cooldownUntil / rpmExhausted），
 * 算出每链的「不可用端点占比」与「分钟配额耗尽速率」，按 L0–L3 收敛。
 * 不发任何上游请求，也不改变池的选取/失败处理逻辑。
 *
 * 关键口径（改动前请先读这里的注释）：
 *   · 分子只算「主端点不可用数」；分母 = 主端点数 + **健康的后备端点数**：
 *     backup 常挂不放大比率（否则 bsc 4 个公共 backup 常年不可用 → 永久 L1），
 *     但 backup 健康时确实能分担流量，计入分母可避免「主端点全挂 → 直接 L3 硬 503」；
 *   · 分母恒为「参与统计的配置端点数」，绝不因端点被剔除/冷却而缩小 —— 否则比率
 *     虚高、越降越狠，形成自激死锁；
 *   · HTTP 402（额度耗尽/欠费）端点不计入分子分母：端点没坏，只是额度重置前必失败；
 *     但「可用端点 < 2」时退回原口径，避免把真·全挂洗成健康；
 *   · 占比用瞬时值（端点 status/cooldown 本身已是去抖后的状态），rpm 速率才用
 *     60s 窗口 —— 占比做窗口平均会让「开服首窗」「端点全挂」都严重滞后；
 *   · **只有「不可用端点占比」能升到 L2/L3**；本地分钟配额耗尽（rpmExhausted）
 *     只代表「我们自己的额度打满了」，不代表上游故障，单独最多抬到 L1。
 *     否则扫描批量 fan-out 打满端点 rpm 时会把 read 桶压到 ×0.2（2026-11-19 抖动根因）；
 *   · 升级即时生效；降级需满足 minHoldMs 且目标级别连续 downSamples 个采样不变，
 *     且每次只回落一级，避免 health↔degraded 翻转时反复收放配额。
 */
import type { RpcEndpoint, RpcPoolConfig, RpcPoolLogger } from './types';

export type DegradeLevel = 0 | 1 | 2 | 3;

export interface DegradeThresholds {
  /** 不可用端点占比 ≥ 该值进入 L1/L2/L3 */
  l1Ratio: number;
  l2Ratio: number;
  l3Ratio: number;
  /** 分钟配额耗尽速率（次/分）≥ 该值进入 L1/L2 */
  l1RpmExhaustedPerMin: number;
  l2RpmExhaustedPerMin: number;
}

export interface DegradeOptions {
  /** 采样间隔，默认 10s */
  tickMs?: number;
  /** 窗口样本数，默认 6（与 tickMs 相乘即窗口长度） */
  windowSamples?: number;
  /** 升级后至少保持多久才允许降级，默认 30s */
  minHoldMs?: number;
  /** 降级所需连续采样次数，默认 3 */
  downSamples?: number;
  thresholds?: Partial<DegradeThresholds>;
}

export interface DegradeSnapshot {
  level: DegradeLevel;
  degradedRatio: number;
  rpmExhaustedPerMin: number;
  /** 当前级别生效时间 */
  since: number;
  /** 正在等待确认的降级目标（有值说明处于滞留观察期） */
  pending: DegradeLevel | null;
}

export const DEFAULT_DEGRADE_THRESHOLDS: DegradeThresholds = {
  l1Ratio: 0.3,
  l2Ratio: 0.6,
  l3Ratio: 0.9,
  l1RpmExhaustedPerMin: 10,
  l2RpmExhaustedPerMin: 30,
};

const DEFAULT_TICK_MS = 10_000;
const DEFAULT_WINDOW_SAMPLES = 6;
const DEFAULT_MIN_HOLD_MS = 30_000;
const DEFAULT_DOWN_SAMPLES = 3;

interface ChainState {
  level: DegradeLevel;
  since: number;
  pending: DegradeLevel | null;
  pendingCount: number;
}

/** 纯判定：给定比率与耗尽速率，返回目标级别（无滞回）。 */
export function computeLevel(
  degradedRatio: number,
  rpmExhaustedPerMin: number,
  thresholds: DegradeThresholds = DEFAULT_DEGRADE_THRESHOLDS
): DegradeLevel {
  // L2/L3 只由「不可用端点占比」决定；rpm 耗尽只是本地额度打满，单独最多抬到 L1
  if (degradedRatio >= thresholds.l3Ratio) return 3;
  if (degradedRatio >= thresholds.l2Ratio) return 2;
  if (degradedRatio >= thresholds.l1Ratio || rpmExhaustedPerMin >= thresholds.l1RpmExhaustedPerMin) return 1;
  return 0;
}

export class DegradeGovernor {
  private readonly config: RpcPoolConfig;
  private readonly logger?: RpcPoolLogger;
  private readonly tickMs: number;
  private readonly windowSamples: number;
  private readonly minHoldMs: number;
  private readonly downSamples: number;
  private readonly thresholds: DegradeThresholds;

  private timer: NodeJS.Timeout | null = null;
  private readonly lastRatio = new Map<string, number>();
  private readonly exhaustedSamples = new Map<string, number[]>();
  private readonly lastExhausted = new Map<string, number>();
  private readonly states = new Map<string, ChainState>();

  constructor(config: RpcPoolConfig, options: DegradeOptions = {}, logger?: RpcPoolLogger) {
    this.config = config;
    this.logger = logger;
    this.tickMs = Math.max(1_000, options.tickMs ?? DEFAULT_TICK_MS);
    this.windowSamples = Math.max(1, options.windowSamples ?? DEFAULT_WINDOW_SAMPLES);
    this.minHoldMs = Math.max(0, options.minHoldMs ?? DEFAULT_MIN_HOLD_MS);
    this.downSamples = Math.max(1, options.downSamples ?? DEFAULT_DOWN_SAMPLES);
    this.thresholds = { ...DEFAULT_DEGRADE_THRESHOLDS, ...(options.thresholds || {}) };
  }

  level(chain: string): DegradeLevel {
    return this.states.get(chain)?.level ?? 0;
  }

  snapshot(): Record<string, DegradeSnapshot> {
    const out: Record<string, DegradeSnapshot> = {};
    for (const chain of Object.keys(this.config)) {
      const st = this.states.get(chain);
      out[chain] = {
        level: st?.level ?? 0,
        degradedRatio: Number((this.lastRatio.get(chain) ?? 0).toFixed(3)),
        rpmExhaustedPerMin: Number(
          (
            (this.exhaustedSamples.get(chain) || []).reduce((a, b) => a + b, 0) /
            ((this.windowSamples * this.tickMs) / 60_000)
          ).toFixed(1)
        ),
        since: st?.since ?? 0,
        pending: st?.pending ?? null,
      };
    }
    return out;
  }

  /** 单次采样（public 便于单测注入固定时钟与假端点）。 */
  sample(now: number = Date.now()): void {
    for (const chain of Object.keys(this.config)) {
      const all = this.config[chain] || [];
      const usable = (ep: RpcEndpoint): boolean =>
        ep.status === 'healthy' && (ep.cooldownUntil || 0) <= now;
      // 402（额度耗尽/欠费）端点自身没坏，但额度重置前不可能成功：排除出判级，
      // 否则一批 402 死端点会把整链永久钉在 L2（vault 的 eth_getLogs 因此被 429）。
      const billable = all.filter((ep) => !ep.paymentRequired);
      // 保护：可用端点不足 2 个时退回原口径（含 402 端点），避免把「真·全挂」洗成健康。
      const scoped = billable.filter(usable).length >= 2 ? billable : all;
      // 口径见文件头：分子只算主端点不可用，分母再加上健康的后备端点。
      const primary = scoped.filter((ep) => !ep.backup);
      const endpoints = primary.length > 0 ? primary : scoped;
      const unhealthy = endpoints.filter((ep) => !usable(ep)).length;
      const healthyBackups = primary.length > 0 ? scoped.filter((ep) => ep.backup && usable(ep)).length : 0;
      const total = endpoints.length + healthyBackups;
      const ratio = total === 0 ? 1 : unhealthy / total;
      this.lastRatio.set(chain, ratio);

      // rpmExhausted 为进程内累计值，差分得到本窗口新增；首次采样只记录基线
      const exhaustedTotal = all.reduce((n, ep) => n + (ep.rpmExhausted || 0), 0);
      const prev = this.lastExhausted.get(chain);
      this.lastExhausted.set(chain, exhaustedTotal);
      const delta = prev === undefined ? 0 : Math.max(0, exhaustedTotal - prev);
      const exhaustedWindow = this.push(this.exhaustedSamples, chain, delta);
      const windowMinutes = (this.windowSamples * this.tickMs) / 60_000;
      const rpmPerMin = windowMinutes > 0 ? exhaustedWindow.reduce((a, b) => a + b, 0) / windowMinutes : 0;

      const target = computeLevel(ratio, rpmPerMin, this.thresholds);
      this.transition(chain, target, ratio, rpmPerMin, now);
    }
  }

  start(): void {
    if (this.timer) return;
    this.sample();
    this.timer = setInterval(() => this.sample(), this.tickMs);
    if ('unref' in this.timer) this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private push(map: Map<string, number[]>, chain: string, value: number): number[] {
    let arr = map.get(chain);
    if (!arr) {
      arr = [];
      map.set(chain, arr);
    }
    arr.push(value);
    while (arr.length > this.windowSamples) arr.shift();
    return arr;
  }

  private transition(
    chain: string,
    target: DegradeLevel,
    ratio: number,
    rpmPerMin: number,
    now: number
  ): void {
    let st = this.states.get(chain);
    if (!st) {
      st = { level: 0, since: now, pending: null, pendingCount: 0 };
      this.states.set(chain, st);
    }

    // 升级：立即生效
    if (target > st.level) {
      this.logger?.warn('[rpc-pool] degrade escalated', {
        chain,
        from: st.level,
        to: target,
        degradedRatio: Number(ratio.toFixed(3)),
        rpmExhaustedPerMin: Number(rpmPerMin.toFixed(1)),
      });
      st.level = target;
      st.since = now;
      st.pending = null;
      st.pendingCount = 0;
      return;
    }

    // 同级：清空待定
    if (target === st.level) {
      st.pending = null;
      st.pendingCount = 0;
      return;
    }

    // 降级：minHold 内不降；目标连续 downSamples 次不变才逐级回落
    if (now - st.since < this.minHoldMs) return;
    if (st.pending !== target) {
      st.pending = target;
      st.pendingCount = 1;
      return;
    }
    st.pendingCount += 1;
    if (st.pendingCount < this.downSamples) return;

    const next = Math.max(target, st.level - 1) as DegradeLevel;
    this.logger?.info('[rpc-pool] degrade recovered', {
      chain,
      from: st.level,
      to: next,
      degradedRatio: Number(ratio.toFixed(3)),
      rpmExhaustedPerMin: Number(rpmPerMin.toFixed(1)),
    });
    st.level = next;
    st.since = now;
    st.pending = null;
    st.pendingCount = 0;
  }
}

/**
 * 按级别缩放桥接配额：L1 折半、L2/L3 降到 20%。
 *
 * L3 不再继续压到 0：读路径已在路由层整体 503，广播必须保持可用；
 * 若这里返回 0，桥接的广播也会被一起挡住，违反「L3 保广播」。
 */
export function quotaFactor(level: DegradeLevel): number {
  if (level >= 2) return 0.2;
  if (level === 1) return 0.5;
  return 1;
}
