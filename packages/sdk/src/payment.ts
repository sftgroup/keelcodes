// ---------------------------------------------------------------------------
// @keelcodes/sdk — payment 模块（7 动作）
// ---------------------------------------------------------------------------

import { HttpClient } from './http'
import type { Reference, KeelWalletAuth } from './types'

export interface ChargeParams {
  payer: string
  amountWei: string
  /** 收费 rail（内部路由，对外仅暴露语义）。 */
  method: 'x402' | 'a2a' | 'batch' | 'invite'
  asset?: string
  chain?: string
  reference: Reference
  metadata?: Record<string, unknown>
}

/** 链上收费返回收款地址 / 价格 / 网络。 */
export type ChargeResult = { reference: string; payTo: string; priceWei: string; network: string }

export interface PayParams {
  payee: string
  amountWei: string
  asset?: string
  reference: Reference
  metadata?: Record<string, unknown>
}

export interface PayResult {
  reference: string
  settled: boolean
  transferId: string
}

/** x402 v2 支付凭证校验结果（规范 §5.4 VerifyResponse）。 */
export interface X402VerifyResult {
  isValid: boolean
  invalidReason?: string
  payer?: string
}

/** x402 v2 `PaymentRequirements`（PaymentRequired.accepts 单项）。 */
export interface X402PaymentRequirements {
  scheme: 'exact' | 'upto'
  network: string
  asset: string
  payTo: string
  amount: string
  maxTimeoutSeconds?: number
  extra?: Record<string, unknown>
}

/** x402 v2 facilitator 发现（规范 §7.3）。 */
export interface X402Supported {
  kinds: Array<{
    x402Version: 2
    scheme: 'exact' | 'upto'
    network: string
    /** 以下字段仅 `exact` + EIP-3009 币才有（客户端据此判断可付性）。 */
    asset?: string
    symbol?: string
    decimals?: number
    extra?: { name: string; version: string }
  }>
}

/** x402 v2 SettleResponse（规范 §7.2）：facilitator 代为广播后的回执。 */
export interface X402SettleResult {
  success: boolean
  /** 结算交易哈希（成功时）。 */
  transaction?: string
  network?: string
  payer?: string
  /** 实际结算金额（代币最小单位，十进制字符串）。 */
  amount?: string
  errorReason?: string
}

export interface BalanceResult {
  address: string
  balanceWei: string
}

export interface PaymentOrder {
  intentId: string
  method: string
  subscriber: string | null
  asset: string | null
  amountWei: string | null
  status: string
  metadata: Record<string, unknown> | null
  createdAt: string
  updatedAt: string
}

export interface OrdersParams {
  limit?: number
  offset?: number
  status?: string
  subscriber?: string
}

export interface OrdersResult {
  orders: PaymentOrder[]
}

/** 单笔结算可核验读取（PC-4）。 */
export interface SettlementRecord {
  reference: string
  payer: string
  amountWei: string
  asset: string
  chainId: number
  method?: string
  settledAt: string
  metadata?: Record<string, unknown>
}

/** 402 待付款结构化（PC-3）。 */
export interface PaymentRequiredBody {
  priceWei: string
  payTo: string
  resource: string
  resumeRef: string
  mode: 'topup' | 'subscribe'
  network: string
  asset: string
}

// ── 代播费（settle-fees）自助面：余额查询 / 自助充值 ──
// 服务端契约见 payments `self-topup.ts`：两个端点免平台 key，但都要求
// payTo 私钥对**可读消息**签名（防止地址枚举 / 抢注他人 tx）：
//   EVM    → EIP-191 `personal_sign`（`0x` hex）
//   Solana → Ed25519（base58，公钥即 payTo；地址大小写敏感，不能 lowercase）

/** 代播费余额（6 位微单位，0.1 USDC = `100000`）。 */
export interface SettleFeeBalanceResult {
  payTo: string
  balanceMicro: string
}

/**
 * settle-fees 签名器：EVM 返回 EIP-191 的 `0x` hex，Solana 返回 base58 的
 * Ed25519 签名。`KeelConfig.wallet` 只能签 EVM；Solana 地址请用本字段，
 * 或直接传已签好的 `signature`。
 */
export interface SettleFeesSigner {
  /** EVM `0x…` 地址或 Solana base58 公钥（必须等于 payTo）。 */
  address: string
  sign(message: string): Promise<string> | string
}

export interface SettleFeeBalanceParams {
  /** 收款地址（即上架时登记的 payTo）。 */
  payTo: string
  /** 已签好的签名；缺省用 `signer` / `KeelConfig.wallet` 自动签。 */
  signature?: string
  /** 自动签用的签名器（Solana 走这里；EVM 可省略并复用 `KeelConfig.wallet`）。 */
  signer?: SettleFeesSigner
}

export interface SettleFeeTopupParams {
  payTo: string
  /** 链槽名（小写，如 `base` / `bsc` / `solana`）。 */
  chain: string
  /** 已上链的充值交易哈希（转账收款方必须是该链平台 collector）。 */
  txHash: string
  /** 已签好的签名；缺省用 `signer` / `KeelConfig.wallet` 自动签。 */
  signature?: string
  /** 自动签用的签名器（Solana 走这里；EVM 可省略并复用 `KeelConfig.wallet`）。 */
  signer?: SettleFeesSigner
}

export interface SettleFeeTopupResult {
  payTo: string
  chain: string
  txHash: string
  /** 本次入账额（6 位微单位）。 */
  creditedMicro: string
  /** 入账后余额（6 位微单位）。 */
  balanceMicro: string
}

const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/

/**
 * 地址归一：EVM 统一小写，Solana base58 原样保留（大小写敏感，lowercase 会串号）。
 * 与服务端 payments `base58.ts` 的 `payToKey()` 保持一致。
 */
function payToKey(address: string): string {
  return EVM_ADDRESS_RE.test(address) ? address.toLowerCase() : address
}

/** 交易哈希归一：EVM `0x…` 小写，Solana base58 交易签名原样。 */
function txHashKey(hash: string): string {
  return hash.startsWith('0x') ? hash.toLowerCase() : hash
}

/** 余额查询待签消息（服务端 `keel-settle-balance:<payTo>`；EVM 小写，Solana 原样）。 */
export function settleFeesBalanceMessage(payTo: string): string {
  return `keel-settle-balance:${payToKey(payTo)}`
}

/** 自助充值待签消息（服务端 `keel-settle-topup:<chain>:<txHash>:<payTo>`；仅 EVM 地址/哈希转小写）。 */
export function settleFeesTopupMessage(args: { chain: string; txHash: string; payTo: string }): string {
  return `keel-settle-topup:${args.chain.toLowerCase()}:${txHashKey(args.txHash)}:${payToKey(args.payTo)}`
}

// ── 价目表适配（WALL-005E）─────────────────────────────────────────────────
// 公开 API `plans()` 的返回结构保持不变（`{ code, message, data }`），内部改为读
// `GET /v1/billing/catalog?module=mpc` + `GET /v1/wallet/mpc/billing-meta` 后组装，
// 与 web 前端 WALL-005A 适配器同源（fees 7 条、feeWei 纯字符串计算）。
// 注意：用 `?module=mpc` 而非 `?kind=pack`——mpc 的计费点是 `kind=onchain`，
// `kind=pack` 会把 `mpc_mpc_sign` / `mpc_mpc_send_tx` 过滤掉导致 fees 为空。
const MPC_LEGACY_FEE_MAP: Record<string, Array<{ operation: string; label: string }>> = {
  mpc_mpc_sign: [
    { operation: 'sign_message', label: 'Sign Message (EIP-191)' },
    { operation: 'sign_typed_data', label: 'Sign Typed Data (EIP-712)' },
    { operation: 'sign_digest', label: 'Sign Raw Digest (32B)' },
    { operation: 'solana_sign', label: 'Sign Solana Message (Ed25519)' },
  ],
  mpc_mpc_send_tx: [
    { operation: 'send_transaction', label: 'Send Transaction' },
    { operation: 'contract_write', label: 'Contract Write' },
    { operation: 'solana_send_transaction', label: 'Send Solana Transaction' },
  ],
}
const MPC_TOPUP_CHAINS = ['base', 'bsc', 'ethereum']

/** 十进制字符串 → wei（18 位）：全程字符串运算，禁止先转 float。 */
function decimalToWei(v: unknown): string {
  const s = String(v == null ? '' : v).trim()
  if (!/^\d+(?:\.\d+)?$/.test(s)) return ''
  const parts = s.split('.')
  const frac = ((parts[1] || '') + '000000000000000000').slice(0, 18)
  return ((parts[0] || '0') + frac).replace(/^0+(?=\d)/, '')
}

function mpcFeesFromCatalog(catalog: any): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = []
  const resources = (catalog && catalog.resources) || []
  for (const resource of resources) {
    const ops = MPC_LEGACY_FEE_MAP[resource.resource_id]
    if (!ops) continue
    const tier = (resource.pricing || []).find((p: any) => p.price_unit === 'native')
    if (!tier) continue
    const fee = String(tier.price)
    for (const op of ops) {
      out.push({ operation: op.operation, label: op.label, fee, feeWei: decimalToWei(fee) })
    }
  }
  return out
}

function mpcWeightsFromCatalog(catalog: any): { sign: number; write: number } | null {
  let sign: number | null = null
  let write: number | null = null
  for (const w of (catalog && catalog.endpointWeights) || []) {
    if (w.module !== 'mpc' || w.weight_unit !== 'units') continue
    if (w.endpoint === 'sign_message') sign = w.weight
    if (w.endpoint === 'send_transaction') write = w.weight
  }
  return sign != null && write != null ? { sign, write } : null
}

/** catalog + billing-meta → 旧 `/v1/payment/plans` 的 `data` 形状；catalog 不可用返回 null。 */
function plansFromCatalog(catalog: any, meta: any): Record<string, unknown> | null {
  if (!catalog || !Array.isArray(catalog.resources)) return null
  const fees = mpcFeesFromCatalog(catalog)
  const platformAddress = (meta && meta.platformAddress) || ''
  const recommendedChain = (meta && meta.topup && meta.topup.recommendedChain) || null
  let topup: Record<string, unknown>
  if (platformAddress) {
    topup = {
      method: 'x402 deposit',
      chains: MPC_TOPUP_CHAINS.slice(),
      recommendedChain,
      steps: [
        `向平台钱包 ${platformAddress} 转入原生资产`,
        '调用引擎 POST /v1/payment/verify {txHash} 入账',
        '余额自动计入钱包地址对应的 ledger 账户',
      ],
    }
  } else {
    // 冻结契约：未配置时保留 topup（method=n/a + note），不阻断调用方。
    topup = { method: 'n/a', note: 'metered billing 未配置（开发环境免费）' }
  }
  const model: Record<string, unknown> = {
    mode: 'pay_per_use',
    configured: fees.length > 0,
    platformAddress,
    billing: 'B1 权益优先（免费额度 → 额度包），ledger 余额兜底（C-B01）',
    fees,
    topup,
  }
  const weights = mpcWeightsFromCatalog(catalog)
  if (weights) model.packs = { module: 'mpc', unit: 'signs', weights }
  return model
}

// ── 账本余额适配（WALL-005G）───────────────────────────────────────────────
// 公开 API `ledgerBalance()` 的返回结构保持不变（`{ code, message, data }`），内部改为
// 组合读（见 005F 契约）：ledger / credits / fees / topupHint 四条读面。映射与 mpc
// 旧 handler（`routes/billing.ts` C-02）一致。
const MPC_PACK_PURCHASE_URL = 'https://keel.codes/pay?module=mpc'

/** 拆信封：`{code,message,data}` → `data`；非信封响应原样返回。 */
function unwrapData(v: any): any {
  if (v && typeof v === 'object' && Object.prototype.hasOwnProperty.call(v, 'data')) return (v as any).data
  return v
}

/** `GET /v1/billing/balance` 裸响应 → 旧 `credits` 形状（mpc_packs 优先，否则首项）。 */
function creditsFromBalance(balance: any): Record<string, unknown> | null {
  const list = balance && Array.isArray((balance as any).balances) ? (balance as any).balances : null
  if (!list || list.length === 0) return null
  const view = list.find((b: any) => b.resource_id === 'mpc_packs') || list[0]
  if (!view) return null
  return {
    freeQuota: view.free_quota,
    freeRemaining: view.free_remaining,
    paidRemaining: view.paid_remaining,
    totalRemaining: view.total_remaining,
    usedPercent: view.used_percent,
    purchaseUrl: view.purchase_url || MPC_PACK_PURCHASE_URL,
  }
}

/** `GET /v1/wallet/mpc/billing-meta` → 旧 `topupHint` 文案（平台钱包缺失时仅额度包路径）。 */
function topupHintFromMeta(meta: any): string {
  const platformAddress = (meta && meta.platformAddress) || ''
  const base = `额度不足。可在 ${MPC_PACK_PURCHASE_URL} 购买 MPC 额度包（额度与价目见 GET /v1/billing/catalog?kind=pack）`
  return platformAddress
    ? `${base}；或向平台钱包 ${platformAddress} 转入原生资产，随后调用 POST /v1/payment/verify {txHash} 入账`
    : base
}

export class PaymentAPI {
  constructor(private http: HttpClient, private wallet?: KeelWalletAuth) {}

  /** 发起收费（内部路由 x402/a2a/batch/invite）。 */
  charge(params: ChargeParams): Promise<ChargeResult> {
    return this.http.post<ChargeResult>('/v1/payment/charge', params)
  }

  /** 主动付费。 */
  pay(params: PayParams): Promise<PayResult> {
    return this.http.post<PayResult>('/v1/payment/pay', params)
  }

  /** 校验 x402 v2 支付凭证（base64 PAYMENT-SIGNATURE）——facilitator verify。 */
  verifyPayment(paymentPayload: string, paymentRequirements?: X402PaymentRequirements): Promise<X402VerifyResult> {
    return this.http.post<X402VerifyResult>('/v1/payment/x402/verify', { x402Version: 2, paymentPayload, paymentRequirements })
  }

  /**
   * 结算 x402 v2 支付凭证（facilitator settle）：标准 `exact`（EIP-3009）由
   * facilitator 代为广播，客户端无需持原生 gas。
   * @param paymentPayload base64 `PAYMENT-SIGNATURE`（或 `signX402Exact` 返回的 `header`）
   * @param paymentRequirements 402 挑战里的 accept（标准 exact 必传，资产与金额以它为准）
   */
  settle(paymentPayload: string, paymentRequirements?: X402PaymentRequirements): Promise<X402SettleResult> {
    return this.http.post<X402SettleResult>('/v1/payment/x402/settle', { x402Version: 2, paymentPayload, paymentRequirements })
  }

  /** x402 v2 facilitator 发现（支持的 scheme / network）。 */
  supported(): Promise<X402Supported> {
    return this.http.get<X402Supported>('/v1/payment/x402/supported')
  }

  /**
   * 查询 payTo 的代播费余额（免平台 key）。
   * 未传 `signature` 时用 `params.signer` 或 `KeelConfig.wallet` 签
   * `settleFeesBalanceMessage(payTo)`（EVM 用 wallet，Solana 用 signer）。
   */
  async settleFeesBalance(params: SettleFeeBalanceParams): Promise<SettleFeeBalanceResult> {
    const payTo = payToKey(params.payTo)
    const signature =
      params.signature ??
      (await this.signSettleFees(payTo, settleFeesBalanceMessage(payTo), params.signer))
    return this.http.post<SettleFeeBalanceResult>('/v1/payment/x402/settle-fees/balance', { payTo, signature })
  }

  /**
   * 自助充值：凭「payTo 签名 + 已上链的 txHash」把代播费记入余额（免平台 key）。
   * 链上转账的收款方必须是该链平台 collector，精度由服务端换算成 6 位微单位。
   * 未传 `signature` 时用 `params.signer` 或 `KeelConfig.wallet` 签
   * `settleFeesTopupMessage(...)`。
   */
  async settleFeesTopup(params: SettleFeeTopupParams): Promise<SettleFeeTopupResult> {
    const payTo = payToKey(params.payTo)
    const chain = params.chain.toLowerCase()
    const txHash = txHashKey(params.txHash)
    const signature =
      params.signature ??
      (await this.signSettleFees(
        payTo,
        settleFeesTopupMessage({ chain, txHash, payTo }),
        params.signer,
      ))
    return this.http.post<SettleFeeTopupResult>('/v1/payment/x402/settle-fees/self-topup', {
      payTo,
      chain,
      txHash,
      signature,
    })
  }

  /** 用 signer（Solana）或配置的钱包（EVM）签 settle-fees 消息；签名地址必须就是 payTo。 */
  private async signSettleFees(
    payTo: string,
    message: string,
    signer?: SettleFeesSigner,
  ): Promise<string> {
    const wallet = signer ?? this.wallet
    if (!wallet) {
      throw new Error(
        '[keel-sdk] settle-fees needs a signature: pass `signature`, `signer`, or configure KeelConfig.wallet',
      )
    }
    // EVM 地址大小写不敏感（checksum）；Solana base58 必须完全一致。
    if (payToKey(wallet.address) !== payTo) {
      throw new Error(
        `[keel-sdk] settle-fees signature must come from payTo (wallet=${wallet.address}, payTo=${payTo})`,
      )
    }
    return wallet.sign(message)
  }

  /** 查余额。 */
  balance(address: string, asset?: string): Promise<BalanceResult> {
    const q = new URLSearchParams({ address })
    if (asset) q.set('asset', asset)
    return this.http.get<BalanceResult>('/v1/payment/balance?' + q.toString())
  }

  /** 查交易记录。 */
  orders(params: OrdersParams = {}): Promise<OrdersResult> {
    const q = new URLSearchParams()
    if (params.limit !== undefined) q.set('limit', String(params.limit))
    if (params.offset !== undefined) q.set('offset', String(params.offset))
    if (params.status !== undefined) q.set('status', params.status)
    if (params.subscriber !== undefined) q.set('subscriber', params.subscriber)
    const qs = q.toString()
    return this.http.get<OrdersResult>('/v1/payment/orders' + (qs ? '?' + qs : ''))
  }

  /** 核验单笔结算（按幂等键 reference）。 */
  settlement(reference: Reference): Promise<SettlementRecord> {
    return this.http.get<SettlementRecord>('/v1/payment/settlement/' + encodeURIComponent(reference))
  }

  /** 访问判定/按次扣费（返回 active，或 402 抛 KeelApiError）。 */
  access(subscriber: string, resource: unknown): Promise<{ active: boolean }> {
    return this.http.post<{ active: boolean }>('/v1/payment/access', { subscriber, resource })
  }

  /**
   * 按量套餐价目（公开）。
   * WALL-005E：内部改读 `GET /v1/billing/catalog?module=mpc` +
   * `GET /v1/wallet/mpc/billing-meta`，组装回旧 `/v1/payment/plans` 形状
   * （`{ code, message, data }`，data 含 mode/configured/fees[]/topup/billing）。
   */
  async plans(): Promise<Record<string, unknown>> {
    const [catalog, metaRes] = await Promise.all([
      this.http.get<Record<string, unknown>>('/v1/billing/catalog?module=mpc'),
      this.http.get<Record<string, unknown>>('/v1/wallet/mpc/billing-meta').catch(() => null),
    ])
    const meta = metaRes && (metaRes as any).data !== undefined ? (metaRes as any).data : metaRes
    return {
      code: 0,
      message: 'MPC pay-per-use plans (deprecated: use /v1/billing/catalog?kind=pack)',
      data: plansFromCatalog(catalog, meta),
    }
  }

  /**
   * 预付费账本余额（WALL-005G：客户端复合，保持旧 `/v1/payment/ledger-balance` 形状）。
   * 返回 `{ code, message, data }`，`data` 含
   * `{ deprecated, successor, address, balanceWei, balance, creditOwner, credits, fees, topupHint }`。
   *
   * 内部改为组合读（见 005F 契约）：
   *   - ledger    → `POST /v1/wallet/session/ledger-balance {account}`（主读面，失败即抛，等价旧 503）
   *   - credits   → `GET /v1/billing/balance?owner=&module=mpc`（best-effort，失败降级为 null）
   *   - fees      → `GET /v1/billing/catalog?module=mpc`（best-effort，失败降级为 []）
   *   - topupHint → `GET /v1/wallet/mpc/billing-meta`（best-effort，失败降级为仅额度包文案）
   *
   * 地址解析：优先 `params.address`，否则用 `params.token` 查
   * `GET /v1/wallet/mpc/session/status` 取 `.data.address`。
   *
   * 注意：单一 `apiKey` 无法同时访问 wallet / payment 模块（网关按模块选择 key），
   * 故传 `address` 可省去 wallet 模块的会话查询；完整跨模块访问策略由 PLAT-057/058 统一。
   */
  async ledgerBalance(params: { token?: string; address?: string } = {}): Promise<Record<string, unknown>> {
    const address = params.address ?? (await this.resolveMpcSessionAddress(params.token))
    // 旧 handler 以登录钱包地址为 creditOwner（无 x-keel-identity 时取会话地址）；EVM 统一小写。
    const creditOwner = payToKey(address)
    // 主读面：ledger 余额（非 2xx 抛 KeelApiError，等价旧 503）。
    const ledgerRes = await this.http.post<Record<string, unknown>>('/v1/wallet/session/ledger-balance', {
      account: address,
    })
    const ledger = unwrapData(ledgerRes) || {}
    // 补充读面：best-effort，不阻断余额展示（与旧 handler 的 `.catch(() => null)` 一致）。
    const [balanceRes, catalog, metaRes] = await Promise.all([
      this.http
        .get<Record<string, unknown>>(
          '/v1/billing/balance?' + new URLSearchParams({ owner: creditOwner, module: 'mpc' }).toString(),
        )
        .catch(() => null),
      this.http.get<Record<string, unknown>>('/v1/billing/catalog?module=mpc').catch(() => null),
      this.http.get<Record<string, unknown>>('/v1/wallet/mpc/billing-meta').catch(() => null),
    ])
    return {
      code: 0,
      message: 'Ledger balance (deprecated: use /v1/billing/balance)',
      data: {
        deprecated: true,
        successor: '/v1/billing/balance',
        address: ledger.address,
        balanceWei: ledger.balanceWei,
        balance: ledger.balance,
        creditOwner,
        credits: creditsFromBalance(balanceRes),
        fees: catalog ? mpcFeesFromCatalog(catalog) : [],
        topupHint: topupHintFromMeta(unwrapData(metaRes)),
      },
    }
  }

  /** MPC 会话令牌 → 钱包地址（token 缺失抛，等价旧 400；未解锁抛，等价旧会话失效）。 */
  private async resolveMpcSessionAddress(token?: string): Promise<string> {
    if (!token) throw new Error('[keel-sdk] ledgerBalance needs `token` (or pass `address`)')
    const res = await this.http.get<Record<string, unknown>>(
      '/v1/wallet/mpc/session/status?token=' + encodeURIComponent(token),
    )
    const data = unwrapData(res) || {}
    if (data.unlocked === false || !data.address) {
      throw new Error('[keel-sdk] MPC session not unlocked (token expired or invalid)')
    }
    return String(data.address)
  }

  // ── 旧 index MCP 能力补齐：通道发现 / 链上意图 / 批量 / 邀请 / 转账 ──

  /** 支付通道发现：启用的 rail、各链收款钱包 / 价格 / 托管、各链可接受的稳定币。 */
  info(chain?: string): Promise<Record<string, unknown>> {
    return this.http.get<Record<string, unknown>>('/v1/payment/info' + (chain ? '?chain=' + encodeURIComponent(chain) : ''))
  }

  /** 读取链上订阅详情（active / payToken / amountPaid / 周期 / 试用）。 */
  subscriptionDetail(chain: string, subscriber: string, resourceId: number): Promise<Record<string, unknown>> {
    return this.http.get<Record<string, unknown>>(
      '/v1/payment/subscription-detail/' + encodeURIComponent(chain) + '/' + encodeURIComponent(subscriber) + '/' + encodeURIComponent(String(resourceId)),
    )
  }

  /** 读取链上套餐定价（price / period / active）。 */
  price(planId: number, chain?: string): Promise<Record<string, unknown>> {
    return this.http.get<Record<string, unknown>>(
      '/v1/payment/price?chain=' + encodeURIComponent(chain || 'bsc') + '&planId=' + encodeURIComponent(String(planId)),
    )
  }

  /**
   * 创建 a2a 支付意图（phase 1）。
   * `settlementMode: 'direct'` 时 `payee` 必填，settle 只核验 payer → payee 的链上转账。
   */
  a2aCreate(params: { subscriber: string; valueWei: string; asset?: string; chain?: string; payee?: string; settlementMode?: 'collector' | 'direct'; expiresIn?: number; metadata?: Record<string, unknown> }): Promise<Record<string, unknown>> {
    return this.http.post<Record<string, unknown>>('/v1/payment/a2a', params)
  }

  /** 确认 a2a 支付意图（phase 2）：mode=tx 校验链上交易；mode=balance 走账本扣减。 */
  a2aSettle(params: { paymentId: string; mode?: 'tx' | 'balance'; txHash?: string; chain?: string; subscriber?: string; amountWei?: string; asset?: string; ref?: string }): Promise<Record<string, unknown>> {
    return this.http.post<Record<string, unknown>>('/v1/payment/a2a/settle', params)
  }

  /** 结算 direct 意图（phase 2）：按 intent 绑定的 payee/asset/精确金额核验，并按链确认数判定终局。 */
  a2aDirectSettle(paymentId: string, txHash: string): Promise<Record<string, unknown>> {
    return this.http.post<Record<string, unknown>>('/v1/payment/a2a/' + encodeURIComponent(paymentId) + '/settle', { txHash })
  }

  /** 取消未结算的 direct 意图（幂等）。 */
  a2aCancel(paymentId: string): Promise<Record<string, unknown>> {
    return this.http.post<Record<string, unknown>>('/v1/payment/a2a/' + encodeURIComponent(paymentId) + '/cancel', {})
  }

  /** 创建批量收款意图（一付款人对多收款人）。 */
  batchCreate(params: { subscriber: string; items: Array<Record<string, unknown>>; chain?: string; metadata?: Record<string, unknown> }): Promise<Record<string, unknown>> {
    return this.http.post<Record<string, unknown>>('/v1/payment/batch', params)
  }

  /** 结算批量收款中的一项（提交链上 txHash）。 */
  batchSettle(params: { batchId: string; itemId: string; txHash: string; chain?: string }): Promise<Record<string, unknown>> {
    return this.http.post<Record<string, unknown>>('/v1/payment/batch/settle', params)
  }

  /** 读取批量收款状态。 */
  batchGet(batchId: string): Promise<Record<string, unknown>> {
    return this.http.get<Record<string, unknown>>('/v1/payment/batch?batchId=' + encodeURIComponent(batchId))
  }

  /** 取消批量收款。 */
  batchCancel(batchId: string): Promise<Record<string, unknown>> {
    return this.http.post<Record<string, unknown>>('/v1/payment/batch/cancel', { batchId })
  }

  /** 创建账单邀请（payer → payee）。 */
  inviteCreate(params: { payer: string; payee: string; valueWei: string; asset?: string; chain?: string; dueAt?: string; memo?: string; metadata?: Record<string, unknown> }): Promise<Record<string, unknown>> {
    return this.http.post<Record<string, unknown>>('/v1/payment/invites', params)
  }

  /** 按地址 + 角色（payer|payee）列出邀请。 */
  inviteList(p: { address: string; role: 'payer' | 'payee'; status?: string }): Promise<Record<string, unknown>> {
    const q = new URLSearchParams({ address: p.address, role: p.role })
    if (p.status) q.set('status', p.status)
    return this.http.get<Record<string, unknown>>('/v1/payment/invites?' + q.toString())
  }

  /** 读取单个邀请详情。 */
  inviteGet(inviteId: string): Promise<Record<string, unknown>> {
    return this.http.get<Record<string, unknown>>('/v1/payment/invites/' + encodeURIComponent(inviteId))
  }

  /** 取消未结算的邀请。 */
  inviteCancel(inviteId: string): Promise<Record<string, unknown>> {
    return this.http.post<Record<string, unknown>>('/v1/payment/invites/' + encodeURIComponent(inviteId) + '/cancel')
  }

  /** 链上结算邀请（提交 payer txHash）。 */
  inviteSettle(p: { inviteId: string; txHash: string; chain?: string }): Promise<Record<string, unknown>> {
    return this.http.post<Record<string, unknown>>('/v1/payment/invites/' + encodeURIComponent(p.inviteId) + '/settle', { txHash: p.txHash, chain: p.chain })
  }

  /** 用 payer 账本余额支付邀请（无链上交易）。 */
  invitePay(inviteId: string): Promise<Record<string, unknown>> {
    return this.http.post<Record<string, unknown>>('/v1/payment/invites/' + encodeURIComponent(inviteId) + '/pay')
  }

  /** 请求一笔账本内转账（from → to）。 */
  transferCreate(params: { from: string; to: string; valueWei: string; asset?: string; reference?: string; metadata?: Record<string, unknown> }): Promise<Record<string, unknown>> {
    return this.http.post<Record<string, unknown>>('/v1/payment/transfers', params)
  }

  /** 按地址 + 角色（from|to）列出转账。 */
  transferList(p: { address: string; role: 'from' | 'to' }): Promise<Record<string, unknown>> {
    return this.http.get<Record<string, unknown>>('/v1/payment/transfers?' + new URLSearchParams({ address: p.address, role: p.role }).toString())
  }

  /** 读取单笔转账详情。 */
  transferGet(transferId: string): Promise<Record<string, unknown>> {
    return this.http.get<Record<string, unknown>>('/v1/payment/transfers/' + encodeURIComponent(transferId))
  }

  /** 确认并原子执行转账。 */
  transferConfirm(transferId: string): Promise<Record<string, unknown>> {
    return this.http.post<Record<string, unknown>>('/v1/payment/transfers/' + encodeURIComponent(transferId) + '/confirm')
  }

  /** 取消未执行的转账。 */
  transferCancel(transferId: string): Promise<Record<string, unknown>> {
    return this.http.post<Record<string, unknown>>('/v1/payment/transfers/' + encodeURIComponent(transferId) + '/cancel')
  }

  /** 周期订阅扣费（基于已创建的 authorization）。 */
  period = {
    /** 扣减一个周期；返回 authorizationId 与扣费结果。 */
    charge: (authorizationId: string) =>
      this.http.post<Record<string, unknown>>('/v1/payment/period/charge', { authorizationId }),
    /** 查询周期授权状态（剩余额度 / 周期 / 状态）。 */
    authorization: (authorizationId: string) =>
      this.http.get<Record<string, unknown>>(
        '/v1/payment/period/authorization?authorizationId=' + encodeURIComponent(authorizationId),
      ),
  }

  /** 托管（escrow）链上按量计费 / 退款。 */
  escrow = {
    /** relayer 代为签名扣费：`{chain, user, amountWei, reference}`。 */
    charge: (p: { chain: string; user: string; amountWei: string; reference: string }) =>
      this.http.post<Record<string, unknown>>('/v1/payment/escrow/charge', p),
    /** relayer 代为签名退款：`{chain, user, amountWei, reference}`。 */
    refund: (p: { chain: string; user: string; amountWei: string; reference: string }) =>
      this.http.post<Record<string, unknown>>('/v1/payment/escrow/refund', p),
    /** 查询托管余额（未配置链返回 `{configured:false, balanceWei:'0'}`）。 */
    balance: (chain: string, user: string) =>
      this.http.get<Record<string, unknown>>(
        '/v1/payment/escrow/balance?' + new URLSearchParams({ chain, user }).toString(),
      ),
    /** 查询链上托管配置（地址 / 限额）。 */
    info: (chain: string) =>
      this.http.get<Record<string, unknown>>('/v1/payment/escrow/info?chain=' + encodeURIComponent(chain)),
    /** relayer gas 健康；不传 chain 返回全部已配置链。 */
    relayerStatus: (chain?: string) =>
      this.http.get<Record<string, unknown>>(
        '/v1/payment/escrow/relayer-status' + (chain ? '?chain=' + encodeURIComponent(chain) : ''),
      ),
    /** 核验 Solana 原生 SOL 充值并入账（幂等键 `sol:<signature>`）。 */
    solanaVerify: (p: { signature: string; from: string; amountLamports: string | number; waitMs?: number }) =>
      this.http.post<Record<string, unknown>>('/v1/payment/solana/verify', p),
  }
}
