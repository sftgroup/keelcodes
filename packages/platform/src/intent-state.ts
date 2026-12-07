// ---------------------------------------------------------------------------
// Keel intent 状态机（T3.5b）— 共享唯一来源
//   逐字搬移自 payments 的 INTENT_TRANSITIONS（范式基准）：
//     projects/payment/payments/src/store.ts:72-74  （PaymentIntentStatus / PAYMENT_INTENT_STATUSES）
//     projects/payment/payments/src/service.ts:51-56（INTENT_TRANSITIONS）
//   payments 为可发布独立包（rootDir=src），不能 import 跨包 shared/，故保留本地实现；
//   本模块供宿主服务（waas / dc 等）复用，保证 intent 生命周期迁移语义全模块一致。
// ---------------------------------------------------------------------------
import { KeelError } from './keel-errors'

/** payments 的 intent 状态集合（逐字对齐 PaymentIntentStatus）。 */
export type IntentStatus = 'created' | 'paid' | 'failed' | 'closed'

/** 全部合法 intent 状态（对齐 payments PAYMENT_INTENT_STATUSES）。 */
export const INTENT_STATUSES: readonly IntentStatus[] = ['created', 'paid', 'failed', 'closed']

/** Allowed forward transitions of a payment intent (R9-4 route guard). */
export const INTENT_TRANSITIONS: Record<IntentStatus, readonly IntentStatus[]> = {
  created: ['paid', 'failed', 'closed'],
  paid: ['closed'],
  failed: [],
  closed: [],
}

/**
 * 是否允许 `from → to` 迁移。
 *
 * 同状态视为合法（幂等重放）——与 payments `updateIntentStatus` 中
 * `existing.status === status → return`（同状态直接返回、不视为非法）语义一致。
 */
export function canTransition(from: IntentStatus, to: IntentStatus): boolean {
  if (from === to) return true
  return INTENT_TRANSITIONS[from].includes(to)
}

/**
 * 断言 `from → to` 为合法迁移，非法时抛 `KeelError('INVALID_INPUT', 400)`。
 * 抛错语义对齐 payments `updateIntentStatus`（非法迁移 → INVALID_INPUT 400）。
 */
export function assertTransition(from: IntentStatus, to: IntentStatus): void {
  if (!canTransition(from, to)) {
    throw new KeelError('INVALID_INPUT', `Illegal intent transition ${from} → ${to}`, 400)
  }
}
