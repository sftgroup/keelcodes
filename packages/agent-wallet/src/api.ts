// ---------------------------------------------------------------------------
// keel.codes HTTP 客户端（仅 CLI 需要的端点）
//
// 鉴权：Authorization: Bearer <sk_wallet_*>（环境变量 KEEL_API_KEY 或 ~/.keel/config.json）
// 响应信封：{ code, message, data }，code !== 0 即失败。
// 约定：错误信息中绝不带 API key / 私钥。
// ---------------------------------------------------------------------------
import type { Address, Hex } from 'viem'

export interface SessionTemplate {
  name: string
  chain: string
  token: Address
  decimals: number
  limits: {
    perTxUsd: string
    dailyUsd: string
    weeklyUsd: string
    ttlDays: number
    /** EVM 的 KeelPolicyHook 只有日窗口：周额度未上链 */
    weeklyOnChain?: boolean
  }
  permissions: unknown[]
  validUntil: string
  consent?: { required: boolean; message?: string }
}

export interface CreateSessionBody {
  chain: string
  product: string
  owner: Address
  signer?: Address
  template?: string
  permissions?: unknown[]
  validUntil?: string | number
  validAfter?: string | number
  issuedAt: number
  ownerSignature: Hex
}

export interface CreatedSession {
  product: string
  accountAddress: Address
  isDeployed: boolean
  isBound: boolean
  sessionId: Hex
  signer: Address
  sessionKey: Hex | null
  keyCustody: 'client' | 'relay'
  validAfter: string
  validUntil: string
  permissions: unknown[]
  slot?: number
  moduleVersion?: string
  enableCallData: Hex
  template?: {
    name: string
    token: Address
    decimals: number
    limits: SessionTemplate['limits']
  }
}

export interface SessionRow {
  network: string
  sessionId: Hex
  signer: Address
  validAfter: string
  validUntil: string
  permissions: unknown[]
  createdAt: string
  moduleVersion: string
  encoding?: string
  isBound: boolean
}

export interface DisableDraft {
  op: Record<string, unknown>
  userOpHash: Hex
}

export interface DisableResponse {
  accountAddress: Address
  sessionId: Hex
  found: boolean
  draft: DisableDraft | null
}

export interface GasEstimate {
  callGasLimit?: string
  verificationGasLimit?: string
  preVerificationGas?: string
  paymasterVerificationGasLimit?: string
  paymasterPostOpGasLimit?: string
}

export interface SubmitResult {
  userOpHash: Hex
  bundlerUrl?: string
  receipt?: unknown
}

/** CLI 依赖的最小客户端面（测试用假实现替换） */
export interface RelayClient {
  getTemplate(chain: string, name: string): Promise<SessionTemplate>
  createSession(body: CreateSessionBody): Promise<CreatedSession>
  listSessions(chain: string, product: string, account: string): Promise<SessionRow[]>
  disableSession(body: {
    chain: string
    product: string
    account: Address
    sessionId: string
  }): Promise<DisableResponse>
  revokeSession(body: {
    chain: string
    product: string
    account: Address
    owner: Address
    sessionId: string
    userOpHash: string
    signature: string
    op: Record<string, unknown>
    wait: boolean
  }): Promise<SubmitResult>
  estimate(chain: string, op: Record<string, unknown>): Promise<GasEstimate>
  submitUserOp(chain: string, op: Record<string, unknown>, wait: boolean): Promise<SubmitResult>
}

export class ApiError extends Error {
  readonly code: string
  readonly status: number
  readonly data: unknown

  constructor(message: string, code = 'API_ERROR', status = 0, data?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
    this.data = data
  }
}

export interface RelayApiOptions {
  baseUrl: string
  apiKey: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

export class RelayApi implements RelayClient {
  private readonly baseUrl: string
  private readonly apiKey: string
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number

  constructor(opts: RelayApiOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '')
    this.apiKey = opts.apiKey
    this.fetchImpl = opts.fetchImpl ?? fetch
    this.timeoutMs = opts.timeoutMs ?? 30_000
  }

  private async request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs)
    let res: Response
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctrl.signal,
      })
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e)
      throw new ApiError(`request failed: ${method} ${path} (${msg})`, 'NETWORK_ERROR')
    } finally {
      clearTimeout(timer)
    }
    let payload: any
    try {
      payload = await res.json()
    } catch {
      throw new ApiError(`invalid JSON from ${path}`, 'BAD_RESPONSE', res.status)
    }
    if (!res.ok || (payload && payload.code !== undefined && payload.code !== 0)) {
      throw new ApiError(
        payload?.message || `HTTP ${res.status}`,
        String(payload?.code ?? res.status),
        res.status,
        payload?.data,
      )
    }
    return (payload?.data ?? payload) as T
  }

  getTemplate(chain: string, name: string): Promise<SessionTemplate> {
    const q = new URLSearchParams({ chain, name })
    return this.request<SessionTemplate>('GET', `/v1/wallet/session/template?${q}`)
  }

  createSession(body: CreateSessionBody): Promise<CreatedSession> {
    return this.request<CreatedSession>('POST', '/v1/wallet/session', body)
  }

  listSessions(chain: string, product: string, account: string): Promise<SessionRow[]> {
    const q = new URLSearchParams({ chain, product, account })
    return this.request<SessionRow[]>('GET', `/v1/wallet/session?${q}`)
  }

  disableSession(body: {
    chain: string
    product: string
    account: Address
    sessionId: string
  }): Promise<DisableResponse> {
    return this.request<DisableResponse>('POST', '/v1/wallet/session/disable', body)
  }

  revokeSession(body: {
    chain: string
    product: string
    account: Address
    owner: Address
    sessionId: string
    userOpHash: string
    signature: string
    op: Record<string, unknown>
    wait: boolean
  }): Promise<SubmitResult> {
    return this.request<SubmitResult>('POST', '/v1/wallet/session/revoke', body)
  }

  estimate(chain: string, op: Record<string, unknown>): Promise<GasEstimate> {
    return this.request<GasEstimate>('POST', '/v1/wallet/session/estimate', { chain, op })
  }

  submitUserOp(chain: string, op: Record<string, unknown>, wait: boolean): Promise<SubmitResult> {
    return this.request<SubmitResult>('POST', '/v1/wallet/session/userops', { chain, op, wait })
  }
}
