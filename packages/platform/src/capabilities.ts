// ---------------------------------------------------------------------------
// Keel 能力可插拔统一（契约 §T3.2）— 共享唯一来源
//   泛化 payments 的 capability map + 发现 + 503 关闭态：
//     - 蓝本：payment/payments/src/service.ts:991 `capabilities()`
//     - 蓝本：payment/payments/src/router.ts:69-78 能力守卫 / 503 关闭态
//     - 蓝本：payment/payments/src/types.ts:264-279 CapabilityId / CapabilityInfo / Capabilities
//   宿主服务（waas/mpc/vault/chain-rpc/dc/collector）复用本模块暴露 GET /capabilities。
//   payments 是独立可发布包（rootDir=src），保持本地实现、不 import 本文件。
// ---------------------------------------------------------------------------

import { KeelError } from './keel-errors'

/**
 * 对齐 payments 的能力名集合（蓝本 types.ts:10,265）：
 *   PaymentMethod = 'chain' | 'x402' | 'a2a' | 'batch'
 *   CapabilityId  = PaymentMethod | 'period' | 'invite' | 'transfer'
 * 各宿主服务可在此基础上扩展自己的能力名；本类型仅作 payments 基准对齐。
 */
export type CapabilityName =
  | 'chain'
  | 'x402'
  | 'a2a'
  | 'batch'
  | 'period'
  | 'invite'
  | 'transfer'

/** 单个能力项（对齐 payments CapabilityInfo，去掉 endpoints/config 的可选化）。 */
export interface Capability {
  name: string
  enabled: boolean
  /** 未启用时的原因（对齐 payments 的 503 关闭态语义：显式说明为何不可用）。 */
  reason?: string
}

/** 能力名 → 能力项；顺序稳定。 */
export interface CapabilityMap {
  [k: string]: Capability
}

/** 由「能力条目数组」构建 capability map（保序，后者覆盖前者同名 key）。 */
export function buildCapabilities(entries: Array<{ name: string; enabled: boolean; reason?: string }>): CapabilityMap {
  const map: CapabilityMap = {}
  for (const e of entries) {
    map[e.name] = { name: e.name, enabled: e.enabled, ...(e.reason !== undefined ? { reason: e.reason } : {}) }
  }
  return map
}

/** 能力是否启用（未知能力视为未启用）。 */
export function isEnabled(map: CapabilityMap, name: string): boolean {
  return map[name]?.enabled === true
}

/**
 * 要求能力已启用，否则抛 503 NOT_CONFIGURED（对齐 payments router.ts:69-78
 * 的「未配置 rail → 503 显式关闭态」，而非裸 404）。
 */
export function requireCapability(map: CapabilityMap, name: string): void {
  if (isEnabled(map, name)) return
  const reason = map[name]?.reason
  throw new KeelError(
    'NOT_CONFIGURED',
    reason ? `Capability "${name}" not enabled: ${reason}` : `Capability "${name}" not enabled for this deployment`,
    503
  )
}
