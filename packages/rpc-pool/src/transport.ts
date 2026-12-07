import axios from 'axios';
import type { RpcEndpoint, RpcPoolLogger, RpmWindow } from './types';
import { LATENCY_SAMPLES, QUOTA_EXHAUST_COOLDOWN_MS, QUOTA_EXHAUST_THRESHOLD, RPM_MAX_WAIT_MS, RPM_WINDOW_MS, sleep } from './constants';
import { ChainRpcError } from './errors';
import { acquireRpmSlot, consumeRpm, consumeRps, markEndpointRateLimited } from './rpm';

/**
 * 请求级 4xx：上游拒绝的是「请求本身」（参数非法、区间/负载超限等），
 * 端点依然健康 —— 不降级、不冷却，交由上层换端点或把错误透传给调用方。
 * 401/404 与「无 JSON-RPC error 对象」的 403 属于凭证或路径配置问题，仍按端点故障处理。
 */
const CLIENT_REJECT_STATUSES = new Set([400, 413, 414, 415, 422, 431]);

/**
 * 403 语义双向：鉴权/配额类（如 `{"error":"API key is not allowed..."}`）是端点故障；
 * 少数 provider（如 publicnode 归档 getLogs）用 403 + 标准 JSON-RPC error 对象表达
 * 「请求级限制」——仅当 error 为带数字 code 的对象时按请求级 4xx 处理。
 */
function isClientReject(status: number, data: any): boolean {
  if (CLIENT_REJECT_STATUSES.has(status)) return true;
  if (status !== 403) return false;
  const error = data?.error;
  return !!error && typeof error === 'object' && typeof error.code === 'number';
}

export interface RpcTransportContext {
  requestTimeoutMs: number;
  rpmWindows: Map<string, RpmWindow>;
  onUpstreamResult?: (info: {
    key: string;
    ok: boolean;
    status?: number;
    chain?: string;
    method?: string;
    /** 健康探测调用（不是业务请求）：宿主据此避免污染业务告警窗口 */
    probe?: boolean;
  }) => void;
  /** 本地每秒/每分钟配额耗尽（未打到上游） */
  onRateLimited?: (info: { key: string; reason: 'rps' | 'rpm'; chain?: string; method?: string }) => void;
  logger?: RpcPoolLogger;
  proxy?: () => any | null;
  rpmStrategy: 'reject' | 'wait';
  /** 真实调用成功后是否清零 failures/cooldown（collector 需要整段成功才清零）。 */
  clearOnSuccess: boolean;
  /** 连续 429 达到该阈值即摘除端点（默认 QUOTA_EXHAUST_THRESHOLD）。 */
  quotaEvictThreshold?: number;
  /** 额度耗尽摘除后的冷却时长（默认 QUOTA_EXHAUST_COOLDOWN_MS）。 */
  quotaCooldownMs?: number;
}

/**
 * 额度耗尽摘除：连续 429 达阈值（或一次 402）→ status=down + 长冷却。
 * 冷却期内健康探测与端点选取都会跳过该端点（health.ts / selection.ts），
 * 到期后由探测决定是否恢复；避免死端点持续把 429 暴露给调用方。
 */
function noteQuotaFailure(ctx: RpcTransportContext, endpoint: RpcEndpoint, status: number, threshold: number): void {
  endpoint.quotaHits = (endpoint.quotaHits || 0) + 1;
  if (endpoint.quotaHits < threshold) return;
  const cooldownMs = Math.max(1_000, ctx.quotaCooldownMs ?? QUOTA_EXHAUST_COOLDOWN_MS);
  endpoint.status = 'down';
  endpoint.cooldownUntil = Date.now() + cooldownMs;
  endpoint.lastError = `upstream ${status} quota exhausted (${endpoint.quotaHits} consecutive)`;
  endpoint.lastErrorAt = Date.now();
  ctx.logger?.warn('[rpc-pool] Endpoint quota exhausted → evicted', {
    endpoint: endpoint.key,
    upstreamStatus: status,
    consecutive: endpoint.quotaHits,
    cooldownMs,
  });
}

/**
 * 单次 JSON-RPC 调用（**不重试**）：成功即返回 result；失败直接抛出由调用方决定 failover。
 *
 * 顺序不可颠倒：JSON-RPC 级错误（HTTP 200 + error 体）若先置 healthy 会把「请求失败」
 * 判成「端点健康」，导致 healthy↔degraded 无限翻转 —— 故先判 error 再置 healthy。
 *
 * isProbe=true（健康探测）：成功只复原 status，不清零 failures/cooldown。
 */
export async function performRpcCall(
  ctx: RpcTransportContext,
  endpoint: RpcEndpoint,
  method: string,
  params: any[],
  isProbe = false
): Promise<any> {
  if (endpoint.tokens.remaining <= 0) {
    const resetDelay = endpoint.tokens.resetAt - Date.now();
    if (resetDelay > 0) {
      await sleep(Math.min(resetDelay, 5000));
    }
    endpoint.tokens.remaining = endpoint.rateLimit.rpd;
    endpoint.tokens.resetAt = Date.now() + 86400_000;
  }

  // 限流闸门：探针与业务共用同一套每秒/最小间隔/分钟预算（2026-11-21）。
  // 为什么探针也要计：上游普遍按 project key 限流，探针若在业务额度之外多打一条，
  // 正好把同秒额度顶穿（108 healthcheck 429 实测），且探针被 429 时会被误判成端点故障。
  // 探针不做任何等待（否则拖慢健康巡检）：额度不足直接抛 rateLimited，由 health.ts 跳过本轮。
  if (!consumeRps(endpoint)) {
    // 每秒上限（maxRps）：上游限流是「按秒」的，网关把 batch 拆成单条 fan-out 后，
    // 同一端点在一秒内的第 2 条就会 429。额度不足时先按缺口短睡（采集语义），
    // 仍不足则抛 rateLimited —— 不计故障、不冷却，交由 call() 换到还有额度的端点。
    if (ctx.rpmStrategy === 'wait' && !isProbe) {
      const capacity = Math.max(1, Math.round(endpoint.maxRps || 1));
      // 有 minIntervalMs 时按更严的那个等：1s 桶 1 条/s 可能仍快于上游滑动窗口
      const need = Math.max(Math.ceil(1000 / capacity), endpoint.minIntervalMs || 0);
      await sleep(Math.max(1, Math.min(need, RPM_MAX_WAIT_MS)));
    }
    if (!consumeRps(endpoint)) {
      endpoint.rpsExhausted = (endpoint.rpsExhausted || 0) + 1;
      ctx.onRateLimited?.({ key: endpoint.key, reason: 'rps' });
      const err = new ChainRpcError(
        `RPC endpoint ${endpoint.key} rps limit exhausted (${endpoint.maxRps}/s)`,
        'RPS_EXHAUSTED',
        503
      );
      err.rateLimited = true;
      throw err;
    }
  }
  if (ctx.rpmStrategy === 'wait' && !isProbe) {
    await acquireRpmSlot(endpoint, ctx.logger);
  } else {
    // 分钟配额：耗尽时短暂等待窗口滚动，仍无额度则换端点（不计失败）。
    // 探针不等待：无额度即视为本轮无需探测。
    let rpm = consumeRpm(endpoint, ctx.rpmWindows);
    if (!rpm.ok && !isProbe) {
      await sleep(Math.min(rpm.waitMs, 250));
      rpm = consumeRpm(endpoint, ctx.rpmWindows);
    }
    if (!rpm.ok) {
      endpoint.rpmExhausted = (endpoint.rpmExhausted || 0) + 1;
      ctx.onRateLimited?.({ key: endpoint.key, reason: 'rpm' });
      const err = new ChainRpcError(
        `RPC endpoint ${endpoint.key} rpm limit exhausted (${endpoint.rateLimit.rpm}/min)`,
        'RPM_EXHAUSTED',
        503
      );
      err.rateLimited = true;
      throw err;
    }
  }

  let response;
  const startedAt = Date.now();
  try {
    response = await axios.post(
      endpoint.url,
      { jsonrpc: '2.0', id: Date.now(), method, params },
      {
        timeout: ctx.requestTimeoutMs,
        headers: { 'Content-Type': 'application/json' },
        proxy: ctx.proxy ? ctx.proxy() : undefined,
      }
    );
  } catch (err: any) {
    const status: number | undefined = err?.response?.status;
    const body = err?.response?.data;
    // 请求级 4xx/403（参数/范围/负载类拒绝，如 Alchemy 免费档 eth_getLogs 仅允许 10 块）：
    // 请求不被接受但端点本身健康 —— 不计故障、不降级、不冷却，仅标记 clientError
    // 供上层换端点；上游若回了 JSON-RPC error 体则透传（带上游状态码/code）。
    if (!isProbe && status && isClientReject(status, body)) {
      const rpcError = body?.error;
      err.clientError = true;
      err.upstreamStatus = status;
      if (rpcError) {
        err.rpcError = rpcError;
        if (typeof rpcError.code === 'number') err.upstreamCode = rpcError.code;
        err.message = `RPC error: ${rpcError.message || JSON.stringify(rpcError)}`;
      }
      throw err;
    }
    // 上游 HTTP 层失败（含限流 429）：分类计数 + 附上游状态码 + 上报告警。
    endpoint.upstreamErr = (endpoint.upstreamErr || 0) + 1;
    if (status === 402) {
      // 额度耗尽/欠费：端点没坏，但额度重置前不可能成功。标记后由降级判级排除出分母；
      // 一次即摘除（长冷却），避免死端点继续被轮询。
      endpoint.paymentRequired = true;
      noteQuotaFailure(ctx, endpoint, status, 1);
    } else if (status === 429) {
      endpoint.upstream429 = (endpoint.upstream429 || 0) + 1;
      markEndpointRateLimited(endpoint, ctx.logger);
      noteQuotaFailure(ctx, endpoint, status, Math.max(1, ctx.quotaEvictThreshold ?? QUOTA_EXHAUST_THRESHOLD));
    } else if (status && status >= 500) endpoint.upstream5xx = (endpoint.upstream5xx || 0) + 1;
    if (status) err.upstreamStatus = status;
    // 探针失败也要上报（probe=true）：否则「空转机探针 429 → 端点被降速/冷却」在指标上完全不可见
    ctx.onUpstreamResult?.({ key: endpoint.key, ok: false, status, probe: isProbe });
    throw err;
  }

  endpoint.tokens.remaining--;

  if (response.data.error) {
    // 方法级 JSON-RPC 错误（revert/无效参数/上游节点级 limit exceeded 等）：节点健康、请求已被处理。
    // 原样上抛（带 rpcError 标记），不重试、不切换端点、不降级。
    const rpcError = response.data.error;
    endpoint.upstreamRpcErr = (endpoint.upstreamRpcErr || 0) + 1;
    if (!isProbe) ctx.onUpstreamResult?.({ key: endpoint.key, ok: true, status: response.status });
    const e: any = new Error(`RPC error: ${rpcError.message || JSON.stringify(rpcError)}`);
    e.rpcError = rpcError;
    e.upstreamStatus = response.status;
    if (typeof rpcError?.code === 'number') e.upstreamCode = rpcError.code;
    throw e;
  }

  endpoint.status = 'healthy';
  endpoint.paymentRequired = false; // 任一成功（含探测）说明额度已恢复
  endpoint.quotaHits = 0;
  if (!isProbe) {
    // 记录真实调用的成功耗时（探测调用不计入），供慢端点降序判定。
    const samples = endpoint.latencySamples || (endpoint.latencySamples = []);
    samples.push(Date.now() - startedAt);
    if (samples.length > LATENCY_SAMPLES) samples.splice(0, samples.length - LATENCY_SAMPLES);
  }
  if (!isProbe && ctx.clearOnSuccess) {
    endpoint.failures = 0;
    endpoint.cooldownUntil = 0;
    endpoint.rpmPenaltyUntil = 0;
  }
  if (!isProbe) ctx.onUpstreamResult?.({ key: endpoint.key, ok: true, status: response.status });
  return response.data.result;
}

/** 仅供测试/诊断：rpm 窗口常量再导出。 */
export const RPM_WINDOW = RPM_WINDOW_MS;
export const RPM_WAIT_CAP = RPM_MAX_WAIT_MS;
