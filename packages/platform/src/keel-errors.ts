// ---------------------------------------------------------------------------
// Keel 统一错误体（契约 §4）— 共享唯一来源
//   格式：{ error: { code, message, request_id, details? } }
// ---------------------------------------------------------------------------

import { randomUUID } from 'node:crypto'

/** 公共错误码（各服务可扩展，未列出的 code 默认映射 500）。 */
export type KeelErrorCode =
  | 'INVALID_INPUT'        // 400
  | 'UNAUTHORIZED'         // 401
  | 'FORBIDDEN'            // 403
  | 'NOT_FOUND'            // 404
  | 'NOT_CONFIGURED'       // 409
  | 'INSUFFICIENT_BALANCE' // 402
  | 'RATE_LIMITED'         // 429
  | 'INTERNAL'             // 500

export const KEEL_HTTP_STATUS: Record<string, number> = {
  INVALID_INPUT: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  NOT_CONFIGURED: 409,
  REFERENCE_CHAIN_MISMATCH: 409,
  ADDRESS_ALREADY_IN_USE: 409,
  PLAN_RETIRED: 410,
  INSUFFICIENT_BALANCE: 402,
  RATE_LIMITED: 429,
  INTERNAL: 500,
}

/**
 * 统一错误类：携带 code + message，status 从公共表映射（可覆盖）。
 *
 * 泛型 `C` 让各模块定义自己的字面量联合 code（默认标准 `KeelErrorCode`），
 * 获得编译期类型安全 —— 对齐 payments 的 `PaymentError`（`{code, status}` 类型化）。
 * 模块特定 code 未命中公共表时，请显式传入 `status`。
 */
export class KeelError<C extends string = KeelErrorCode> extends Error {
  readonly status: number
  constructor(readonly code: C, message: string, status?: number) {
    super(message)
    this.name = 'KeelError'
    this.status = status ?? KEEL_HTTP_STATUS[code as string] ?? 500
  }
}

/** 类型化错误工厂：各模块用 `const fail = keelError<MyCode>()` 得到窄化构造器。 */
export function keelError<C extends string>() {
  return (code: C, message: string, status?: number) => new KeelError<C>(code, message, status)
}

/**
 * 通用业务错误码：Keel 标准码 + 各业务模块共用的扩展码。
 * waas / vault 等模块统一使用这一份，避免各自复制 AppError 与 Errors 工厂。
 */
export type KeelAppErrorCode =
  | KeelErrorCode
  | 'PAYMENT_PASSWORD_ERROR'
  | 'RISK_BLOCKED'
  | 'GAS_INSUFFICIENT'
  // D7.2：gas 源余额不足 / 单笔预估超上限（方案 B：租户热钱包自付，无平台 gas pool）
  | 'GAS_BLOCKED'
  | 'MULTISIG_NOT_REACHED'
  // E0.1：同租户同 reference 跨 VM family 复用地址被拒
  | 'REFERENCE_CHAIN_MISMATCH'
  // E0.1 P1：导入地址命中三表已有地址
  | 'ADDRESS_ALREADY_IN_USE'
  // D0.3：功能未开启（如 SOLANA_CUSTODY_ENABLED=false 时的 Solana 写入口）
  | 'NOT_SUPPORTED'
  // 单网络约束：一个部署只服务一个 Solana 网络，单据链名与 SOLANA_NETWORK 不符时拒绝
  | 'SOLANA_NETWORK_MISMATCH'

/** AppError — 对齐 KeelError（{code: 字符串, status}），保留 isOperational 语义。 */
export class KeelAppError extends KeelError<KeelAppErrorCode> {
  readonly isOperational: boolean
  constructor(code: KeelAppErrorCode, message: string, status?: number, isOperational = true) {
    super(code, message, status)
    this.name = 'AppError'
    this.isOperational = isOperational
  }
}

/** 预置错误工厂（waas / vault 共用）。 */
export const keelAppErrors = {
  paramError: (msg: string) => new KeelAppError('INVALID_INPUT', msg),
  unauthorized: (msg = 'Not authenticated') => new KeelAppError('UNAUTHORIZED', msg),
  forbidden: (msg = 'Forbidden') => new KeelAppError('FORBIDDEN', msg),
  paymentPasswordError: () => new KeelAppError('PAYMENT_PASSWORD_ERROR', 'Payment password is incorrect', 403),
  insufficientBalance: () => new KeelAppError('INSUFFICIENT_BALANCE', 'Insufficient balance'),
  riskBlocked: (reason: string) => new KeelAppError('RISK_BLOCKED', `Transaction blocked by risk control: ${reason}`, 403),
  gasInsufficient: () => new KeelAppError('GAS_INSUFFICIENT', 'Gas pool insufficient', 402),
  gasBlocked: (msg = 'Gas source is unavailable') => new KeelAppError('GAS_BLOCKED', msg, 402),
  internal: (msg = 'Internal server error') => new KeelAppError('INTERNAL', msg, 500, false),
  notFound: (resource: string) => new KeelAppError('NOT_FOUND', `${resource} not found`),
  // D0.3：功能开关关闭时的统一拒绝（HTTP 400，与既有路由 errorBody('NOT_SUPPORTED') 一致）
  notSupported: (msg: string) => new KeelAppError('NOT_SUPPORTED', msg, 400),
  invalidInput: (field: string) => new KeelAppError('INVALID_INPUT', `Invalid input: ${field}`),
  // 单网络约束：一个 chain-rpc 部署只服务一个 Solana 网络（SOLANA_NETWORK）
  networkMismatch: (msg: string) => new KeelAppError('SOLANA_NETWORK_MISMATCH', msg, 400),
}

/**
 * 统一错误体：`{ error: { code, message, request_id, details? } }`（R-016 / D-A01）。
 * `request_id` 缺省生成；调用方可传入上游 request id 以便链路关联。
 */
export function errorBody(code: string, message: string, details?: unknown, requestId?: string) {
  return {
    error: {
      code,
      message,
      request_id: requestId ?? randomUUID(),
      ...(details !== undefined ? { details } : {}),
    },
  }
}

/** HTTP status → 公共 Keel 错误码（中心错误处理器统一映射；未列出的 5xx → INTERNAL，其余 → INVALID_INPUT）。 */
export function keelCodeForStatus(status: number): KeelErrorCode {
  const hit = (Object.keys(KEEL_HTTP_STATUS) as KeelErrorCode[]).find((c) => KEEL_HTTP_STATUS[c] === status)
  if (hit) return hit
  return status >= 500 ? 'INTERNAL' : 'INVALID_INPUT'
}
