# Keel SDK 接入指南（`@keelcodes/sdk` 2.15.0）

> 面向 B 端接入方的 SDK 使用文档。覆盖安装、初始化、鉴权、四模块全部方法与 `aa` 子模块、错误处理与可运行样例。
> 对应 REST 契约见 [API_ACCESS.md](./API_ACCESS.md)，AI Agent 接入见 [MCP_USAGE.md](./MCP_USAGE.md)。
>
> 本文方法签名取自 `sftgroup/keel` 仓的 `packages/sdk/src/`（<https://github.com/sftgroup/keel>），对应 npm 已发布版本 **2.15.0**。
> 校验命令：`npm view @keelcodes/sdk version` → **2.15.0**。
>
> 服务端网关包 `@keelcodes/x402-gate` **0.1.4** 也已发布，B 端可 `npm i` 后自行接 402 收单（支持 EIP-3009 / Permit2 / Solana SVM 三种 accept）。

---

## 1. 环境与安装

| 项 | 要求 |
|---|---|
| 运行时 | Node.js **>= 18**（SDK 使用全局 `fetch` / `AbortController`） |
| 包名 | `@keelcodes/sdk` |
| 版本 | **2.15.0**（npm `latest`） |
| 依赖 | `viem`（仅 `aa` 子模块使用） |
| 入口 | `@keelcodes/sdk`（聚合）/ `@keelcodes/sdk/{payment,wallet,data,account,aa}`（按域导入） |

```bash
npm install @keelcodes/sdk@2.15.0
# 或 pnpm add @keelcodes/sdk@2.15.0 / yarn add @keelcodes/sdk@2.15.0
```

---

## 2. 快速开始

```ts
import { Keel, isKeelApiError } from '@keelcodes/sdk'

const keel = new Keel({
  baseUrl: 'https://keel.codes',
  apiKey: process.env.KEEL_API_KEY,   // sk_<module>_*，例如 sk_data_xxx
})

async function main() {
  // data 模块：取 BTC/USDT 日线
  const { symbol, bars } = await keel.data.bars({
    symbol: 'BTC/USDT',
    timeframe: '1d',
    limit: 100,
  })
  console.log(symbol, bars.length)

  // wallet 模块：查余额
  const balance = await keel.wallet.balance({
    address: '0xYourWallet',
    chain: 'bsc',
  })
  console.log(balance)
}

main().catch((err) => {
  if (isKeelApiError(err)) {
    console.error('HTTP', err.status, 'code', err.code, 'body', err.body)
  } else {
    console.error(err)
  }
})
```

---

## 3. 初始化与配置

```ts
import { Keel } from '@keelcodes/sdk'

const keel = new Keel({
  baseUrl: 'https://keel.codes',
  apiKey: 'sk_data_xxx',
  serviceKey: undefined,
  timeout: 30_000,
  wallet: {
    address: '0xYourWallet',
    sign: (message) => wallet.signMessage(message), // 返回 EIP-191 签名 hex
  },
})
```

**链上 RPC 走独立入口**（`@keelcodes/sdk` >= **2.13.0**；低版本可用两个 client 实例分别配置 `baseUrl`）：

```ts
const keel = new Keel({
  baseUrl: 'https://keel.codes',        // wallet / data / payment / account
  rpcBaseUrl: 'https://rpc.keel.codes', // 仅 wallet.chain() / wallet.chainRpc.*
  apiKey: 'sk_wallet_xxx',
})
```

> `wallet.chain()` 内部是统一路由：读方法走 `/v1/rpc/:chain`，带 `rawTransaction` 时走 `/v1/broadcast/:chain`，两者都随 `rpcBaseUrl` 切换，SDK 用户**无需**分别配置读/广播地址。RPC 之所以拆成读 / 广播 / 单 URL 三个前缀（权限边界 + 广播非幂等、不可重复发送），见 [services/chain-rpc.md §3.1](./services/chain-rpc.md)。
>
> 直连（ethers / viem / web3.js）用户需注意三个前缀的分工，换域名时一起替换：
> - `https://rpc.keel.codes/v1/rpc/{chain}` —— **只读**（读方法白名单，写方法 403）
> - `https://rpc.keel.codes/v1/broadcast/{chain}` —— **仅广播**（`eth_sendRawTransaction` / Solana `sendTransaction`）
> - `https://rpc.keel.codes/v1/jsonrpc/{chain}` —— **读写通用**（单 URL 客户端用，按方法自动分流）
> - `wss://rpc.keel.codes/v1/ws` —— WebSocket 订阅
>
> **入口与 key 的对应关系（2026-11-13 实测）**：链上 RPC 的 HTTP 前缀 `/v1/rpc`、`/v1/broadcast`、`/v1/jsonrpc`（SDK 的 chain 调用走的就是它们）在 `keel.codes`、`rpc.keel.codes` 上**都直连 chain-rpc**，只认 `cr_`（data 签发）与平台静态 key；`sk_wallet_*` 在这些路径上一律 **401**（`keel.codes` 同样如此）。`sk_wallet_*` 仅对 `wss://keel.codes/v1/ws` 有效（网关签发 `x-keel-identity`）；canonical `/v1/wallet/chain/*` 本身是**公开只读面**（匿名按 IP 限流、不扣额度），SDK 不走它。⇒ **chain 调用请使用 `cr_` key**。另外 `rpc.keel.codes` 当前为**单源**（Cloudflare 只回源 108，172 未进池），尚不是双机 HA。

### 3.1 `KeelConfig`

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `baseUrl` | `string` | `https://keel.codes` | 平台统一入口；末尾 `/` 会被自动去掉 |
| `rpcBaseUrl` | `string` | 继承 `baseUrl` | **链上 RPC 专用入口**（仅 `wallet.chain()` / `wallet.chainRpc.*`，读与广播都走它）；推荐 `https://rpc.keel.codes`（单源 108，双源容灾待 CF LB 接入 172）。**chain 调用必须用 `cr_` key**：SDK 走 `/v1/rpc|broadcast|jsonrpc/:chain`，直连 chain-rpc，`sk_wallet_*` 会 401 |
| `apiKey` | `string` | — | 模块 key `sk_<module>_*`；自动加 `Authorization: Bearer <key>` |
| `tenantApiKey` | `string` | — | 租户级 `x-api-key`；仅 WAAS 租户资源面（`/v1/account/balances`、`/transactions`、`/hot-wallet/balances` 等）需要 |
| `serviceKey` | `string` | — | 内部服务旁路 key；自动加 `X-Service-Key`。**仅限可信内部组件**，B 端客户端不要使用 |
| `timeout` | `number` | `30000` | 单请求超时（毫秒），超时抛 `AbortError` |
| `wallet` | `KeelWalletAuth` | — | 钱包签名鉴权；设置后自动附加三个签名头 |

### 3.2 钱包签名（`wallet`）

```ts
interface KeelWalletAuth {
  address: string
  sign: (message: string) => Promise<string> | string
}
```

SDK 首次请求时生成：

```
x-wallet-address:   0xYourWallet（小写）
x-wallet-timestamp: 1750000000000（毫秒 UTC）
x-wallet-signature: <EIP-191 签名>
```

签名消息固定为 **`Keel auth: <timestamp>`**（旧前缀 `InfraX auth:` 过渡期内仍被服务端接受）。签名结果在 SDK 内 **复用 1 小时**（服务端会话 TTL 24 小时）。

> 需要钱包签名的场景：`/v1/account/*` 自助面（租户、key 签发/轮换/撤销、订阅）与 WAAS 写操作。
> 只读模块（如 `data`）通常只需 `apiKey`。

### 3.3 按域导入（tree-shaking）

```ts
import { PaymentAPI } from '@keelcodes/sdk/payment'
import { WalletAPI } from '@keelcodes/sdk/wallet'
import { DataAPI } from '@keelcodes/sdk/data'
import { AccountAPI } from '@keelcodes/sdk/account'
```

### 3.4 通用请求逃生口 `keel.request()`

未封装的长尾端点（capabilities、escrow、NFT、TOTP 等）可直接调用，鉴权头与命名空间方法完全一致：

```ts
// GET
const caps = await keel.request<{ batch: boolean }>('GET', '/v1/payment/capabilities')

// POST
const escrow = await keel.request('POST', '/v1/payment/escrow/charge', {
  chain: 'bsc',
  user: '0x...',
  amountWei: '1000000000000000',
  reference: 'escrow-20261019-001',
})

// 额外请求头（如租户 x-api-key，也可在 KeelConfig.tenantApiKey 统一配置）
const nfts = await keel.request('GET', '/v1/wallet/nfts?chain=bsc', undefined, {
  'x-api-key': process.env.TENANT_API_KEY!,
})
```

| 项 | 说明 |
|---|---|
| 签名 | `request<T>(method, path, body?, headers?)` |
| `method` | `GET \| POST \| PUT \| PATCH \| DELETE` |
| `path` | 以 `/v1/` 开头的 canonical 路径 |
| 错误 | 非 2xx 同样抛 `KeelApiError` |
| 流式 | 用 `keel.data.stream()`（SSE）；`request()` 只处理 JSON |

---

## 4. 鉴权模型

| 面 | 需要的凭据 | SDK 配置 |
|---|---|---|
| `/v1/payment/*`、`/v1/wallet/*`、`/v1/data/*` | `Authorization: Bearer sk_<module>_*` | `apiKey` |
| `/v1/account/apikey*`、`/v1/account/tenant*` | 钱包签名三头（豁免 module key，避免「用 key 换 key」死循环） | `wallet` |
| `/v1/account/subscription*` | wallet 签名 或 `sk_account_*` | `wallet` / `apiKey` |
| 平台内网服务（MCP 等） | `X-Service-Key` | `serviceKey` |

**key 与模块严格匹配**：拿 `sk_data_*` 调 `/v1/payment/*` 会返回 `403 FORBIDDEN`。
每个模块单独签发 key，见 §7.1。

---

## 5. 响应与错误

### 5.1 返回形态

SDK **不做任何自动拆包或加壳**：HTTP 2xx 时返回解析后的 JSON body；非 2xx 一律抛 `KeelApiError`。

由于上游服务历史实现不同，响应体有两种形态：

| 后端 | 典型路径 | 响应体 |
|---|---|---|
| payment 引擎 / data-service 业务面 | `/v1/payment/charge`、`/v1/data/bars` | 业务 JSON 直接作为 body |
| WAAS / MPC / Vault / aa-relay | `/v1/wallet/create`、`/v1/account/apikey`、`/v1/data/lightrag/provision` | `{ "code": 0, "message": "ok", "data": {...} }` |

建议在业务代码里用一个兼容函数：

```ts
export function unwrap<T = any>(res: any): T {
  if (res && typeof res === 'object' && 'code' in res && 'data' in res) {
    return res.data as T
  }
  return res as T
}

const res = await keel.account.apikey.create({
  module: 'data',
  reference: 'order-20261019-001',
})
const { id, apiKey } = res.data   // apikey.create 已声明为信封类型
```

### 5.2 `KeelApiError`

```ts
import { KeelApiError, isKeelApiError } from '@keelcodes/sdk'

try {
  await keel.payment.charge({ /* ... */ })
} catch (err) {
  if (isKeelApiError(err)) {
    err.path    // 请求路径，如 /v1/payment/charge
    err.status  // HTTP 状态码
    err.code    // 契约错误码，如 UNAUTHORIZED / INVALID_INPUT
    err.body    // 原始错误体 { code, message, data? }
  }
}
```

### 5.3 常见错误码

| HTTP | `code` | 含义 | 处理建议 |
|---|---|---|---|
| 400 | `INVALID_INPUT` | 参数缺失/非法（如缺 `reference`） | 修正请求，不要重试 |
| 401 | `UNAUTHORIZED` | 缺 key / key 无效 / 签名校验失败 | 检查 `apiKey` 或钱包签名 |
| 403 | `FORBIDDEN` | key 与模块不匹配 | 换对应模块的 key |
| 404 | `NOT_FOUND` | 资源不存在（订单、租户、链） | 核对 id / chain |
| 409 | `CONFLICT` | 状态冲突 / 已结算 / 链轨未配置 | 读回状态后再决定 |
| 422 | `INVALID_INPUT` | 业务校验失败（如链上交易不匹配） | 核对链上交易 |
| 429 | `RATE_LIMITED` | 限流 | 退避重试 |
| 5xx | `INTERNAL` | 服务异常 | 指数退避重试 |

> 超时/网络错误不是 `KeelApiError`，而是 `AbortError` / `TypeError`（fetch 失败）。

### 5.4 AA 中继业务错误的结构化分类（2.6.1）

`/v1/wallet/session/{userops,estimate,revoke,replace/submit}` 被 bundler 拒绝时，错误信封的 `data` 携带机器可读分类（其余端点该字段缺省）：

```json
{
  "code": "INVALID_INPUT",
  "message": "bundler: execution reverted: SafeERC20: insufficient allowance",
  "data": { "stage": "paymaster", "reason": "ALLOWANCE_ZERO", "raw": "…（≤512 字符）" }
}
```

| 字段 | 取值 | 说明 |
|---|---|---|
| `stage` | `paymaster` / `account` / `bundler` | 出错环节；无法归类时为 `bundler` |
| `reason` | `ALLOWANCE_ZERO` / `TOKEN_BALANCE_LOW` / `PAYMASTER_EXPIRED` / `TOKEN_NOT_CONFIGURED` / `TOKEN_DISABLED` / `AA33` / `AA21` / `OTHER` | 闭合枚举 |
| `raw` | string | 上游 revert 原文，截断到 512 字符 |

`AA21` 归 `account`（余额不够付 `maxCost`），其余 paymaster 类归 `paymaster`。`/v1/bundler/:chain` 仍是 JSON-RPC 2.0，分类放在 `error.data`。

---

## 6. 模块方法速查

### 6.1 `keel.payment`（41 方法）

| 方法 | 说明 |
|---|---|
| `charge({ payer, amountWei, method, asset?, chain?, reference, metadata? })` | 发起收费，`method ∈ x402\|a2a\|batch\|invite` |
| `pay({ payee, amountWei, asset?, reference, metadata? })` | 账本内主动付费 |
| `verifyPayment(paymentPayload, paymentRequirements?)` | 校验 x402 v2 支付凭证（base64 `PAYMENT-SIGNATURE`） |
| `settle(paymentPayload, paymentRequirements?)` | 结算标准 `exact`（EIP-3009）：facilitator 代为广播，客户端无需原生 gas |
| `supported()` | x402 facilitator 支持的 scheme / network / 资产与 EIP-712 域 |
| `settleFeesBalance({ payTo, signature?, signer? })` | 查代播费预付余额（免平台 key，需 payTo 签名；Solana 用 `signer`） |
| `settleFeesTopup({ payTo, chain, txHash, signature?, signer? })` | 凭已上链的充值 tx 自助入账（幂等，免平台 key） |
| `balance(address, asset?)` | 查余额 |
| `orders({ limit?, offset?, status?, subscriber? })` | 查交易记录 |
| `settlement(reference)` | 按幂等键核验单笔结算 |
| `access(subscriber, resource)` | 访问判定/按次扣费；未授权抛 402 |
| `plans()` | 按量套餐价目（公开） |
| `ledgerBalance({ token })` | 预付费账本余额 |
| `info(chain?)` | 支付通道发现（rail / 收款钱包 / 稳定币） |
| `subscriptionDetail(chain, subscriber, resourceId)` | 链上订阅详情 |
| `price(planId, chain?)` | 链上套餐定价 |
| `a2aCreate({ subscriber, valueWei, ... })` | 创建 a2a 支付意图（phase 1） |
| `a2aSettle({ paymentId, mode?, txHash?, ... })` | 确认 a2a 意图（phase 2） |
| `a2aDirectSettle(paymentId, txHash)` | 结算 direct 意图 |
| `a2aCancel(paymentId)` | 取消未结算 direct 意图 |
| `batchCreate({ subscriber, items, chain?, metadata? })` | 创建批量收款 |
| `batchSettle({ batchId, itemId, txHash, chain? })` | 结算批量中的一项 |
| `batchGet(batchId)` | 读取批量状态 |
| `batchCancel(batchId)` | 取消批量 |
| `inviteCreate({ payer, payee, valueWei, ... })` | 创建账单邀请 |
| `inviteList({ address, role, status? })` | 列出邀请 |
| `inviteGet(inviteId)` | 邀请详情 |
| `inviteCancel(inviteId)` | 取消邀请 |
| `inviteSettle({ inviteId, txHash, chain? })` | 链上结算邀请 |
| `invitePay(inviteId)` | 用账本余额支付邀请 |
| `transferCreate({ from, to, valueWei, ... })` | 请求账本内转账 |
| `transferList({ address, role })` | 列出转账 |
| `transferGet(transferId)` | 转账详情 |
| `transferConfirm(transferId)` | 确认并原子执行 |
| `transferCancel(transferId)` | 取消未执行转账 |
| `period.charge(authorizationId)` | 周期订阅扣费（扣一个周期） |
| `period.authorization(authorizationId)` | 查询周期授权状态 / 剩余额度 |
| `escrow.charge({ chain, user, amountWei, reference })` | relayer 代签托管扣费 |
| `escrow.refund({ chain, user, amountWei, reference })` | relayer 代签托管退款 |
| `escrow.balance(chain, user)` | 链上托管余额 |
| `escrow.info(chain)` | 托管配置（地址 / 限额） |
| `escrow.relayerStatus(chain?)` | relayer gas 健康 |
| `escrow.solanaVerify({ signature, from, amountLamports, waitMs? })` | Solana 原生充值核验入账 |

> 需要自托管支付引擎、让资金直接进入贵方账户时，使用独立包 `@keelcodes/payments`（最新 `0.3.1`）；本 SDK 的 `keel.payment.*` 仍对接 `keel.codes` 托管支付面。

### 6.2 `keel.wallet`（70 方法）

**顶层（13）**

| 方法 | 说明 |
|---|---|
| `create({ type, chain?, reference? })` | 建钱包，`type ∈ waas\|mpc\|safe\|aa` |
| `import({ type, seed?, privateKey? })` | 导入钱包 |
| `sign({ walletId, message?, typedData?, digest?, chain? })` | 消息 / EIP-712 / digest 签名 |
| `send({ walletId, toAddress, amount, chain, tokenAddress?, reference?, paymentPassword?, totpCode? })` | 转账/发交易（旧字段 `to` 仍可用，SDK 自动映射为 `toAddress`；`paymentPassword` 服务端必填） |
| `estimateGas({ walletId, toAddress, amount, chain, tokenAddress? })` | 预估 gas（Solana 返回签名费 + 目标 ATA rent） |
| `sweep({ walletId, toAddress, chain, paymentPassword })` | 清空原生余额 |
| `txStatus(txHash)` | 交易回执 |
| `chain({ chain, method, params?, rawTransaction? })` | 链上读 / 广播统一入口 |
| `balance({ address, chain?, token? })` | 多链余额 |
| `address(chain)` | 当前钱包的充值地址 |
| `transactions({ page?, limit?, chain?, type?, nc? })` | 交易流水（`nc=true` 扫链） |
| `batch({ walletId, transfers, paymentPassword })` | 批量转账（⚠️ 服务端要求 admin 权限，B 端钱包签名不可用） |
| `batchProgress(batchId)` | 批量转账进度 |

> **未封装为 SDK 方法的 REST 能力（3 项）**
>
> | 能力 | 端点 | 鉴权 | 参数 / 返回 |
> |---|---|---|---|
> | 代币元数据 | `GET /v1/wallet/token-info` | 钱包签名 | `chain`、`address`（EVM 合约 / Solana mint）→ `{symbol, decimals, name}`；非法地址或非 mint 账户返回 `400` |
> | 单币余额 | `GET /v1/wallet/token-balance` | 钱包签名 | `chain`、`address`（代币合约 / mint）、`wallet`（钱包地址）→ `{balance, decimals, raw}`；Solana 无 ATA 时返回 `0` 并回退 mint 精度 |
> | 批量转账逐笔代币 | `POST /v1/wallet/batch` | **admin JWT** | `transfers[]` 支持 `token`（缺省 / `native` / `*` = 原生；Solana 传 mint，EVM 传合约地址）；SDK `batch()` 的类型暂未包含该字段 |
>
> 以上能力请直接调用 REST（契约见 [openapi/waas.yaml](./openapi/waas.yaml)）；如需纳入 SDK，计划在 2.16.0 补齐。

**`wallet.chainRpc`（7）**

| 方法 | 说明 |
|---|---|
| `chainRpc.status()` / `chainRpc.health()` | 网关池状态 / 健康 |
| `chainRpc.subscription.plans()` | RPC 套餐目录（公开） |
| `chainRpc.subscription.checkout({ rpcKey, planId, rail?, subscriber? })` | 发起订阅（`x-rpc-key`） |
| `chainRpc.subscription.paymentCheck({ rpcKey, subscriber? })` | 轮询支付状态 |
| `chainRpc.subscription.verify({ rpcKey, paymentSignature })` | 确认 x402 支付 |
| `chainRpc.subscription.usage(rpcKey)` | 订阅用量 |

**`wallet.safe`（13）**

| 方法 | 说明 |
|---|---|
| `dashboard()` / `list(userId?)` / `info(address)` | 概览 / 列表 / 详情 |
| `create({ chainId, owners, threshold, name?, userId? })` | 创建并部署 Safe |
| `propose({ safeAddress, to, value?, data? })` | 提案 |
| `confirm({ safeAddress, safeTxHash, signature })` | 确认 |
| `updateOwners(address, { owners, threshold, signature?, userId? })` | 更新 owner/阈值 |
| `retry(chainId?)` / `sync(safeAddress)` | 重试 / 同步 |
| `status(walletAddress?)` / `riskCheck({ amount, chain })` | 状态 / 风控检查 |

> **2026-11-15 变更**：`execute({ safeTxHash })` / `executeReady(safeAddress?)` 随服务端 `/v1/wallet/safe/execute`、`/execute-ready` 一并下线（平台不再代付 gas）。执行改为 REST：`GET /v1/wallet/safe/:address/exec-payload?safeTxHash=` 取 calldata → 签名人钱包 `eth_sendTransaction` 广播 → `POST /v1/wallet/safe/:address/executed` 核销（SDK 暂无封装）。

**`wallet.session`（3 + Solana 19）**

| 方法 | 说明 |
|---|---|
| `create({ chain, owner, permissions, validUntil, validAfter?, product?, signer? })` | 创建智能账户会话；传 `signer` = 客户自持 session key（relay 不生成、不落库私钥，`keyCustody:'client'`、`sessionKey:null`）；不传 = relay 托管（`keyCustody:'relay'`） |
| `revoke(sessionId)` / `execute({ sessionId, chain, to, data, value? })` | 撤销 / 代签执行 |
| `paymaster.info()` / `paymaster.voucher()` | 查询 paymaster 计费参数 / 申请首笔 `approve` 赞助 voucher |
| `session.solana.deriveAccount / createAccount / installPolicy / executePolicy / createPolicyTransaction / executePolicyPayload / closeSettings / closeTransaction / createProposal / approveProposal / executePolicyTransaction / removePolicy / execute / removeSigner / submit` | Squads Smart Account：组装未签名交易 + 广播已签名交易 |
| `session.solana.dexQuote({ chain, inputMint, outputMint, amount, slippageBps? })` | Jupiter 报价（只读，不构建交易） |
| `session.solana.dexInstallPolicy({ chain, blockhash, feePayer, creator, settingsPda, transactionIndex, seed, sessionKey, ... })` | 一站式安装 `ProgramInteraction` policy：返回四步未签名交易，按 `steps` 顺序本地签名广播 |
| `session.solana.dexSwap({ chain, blockhash, feePayer, policy, vaultPda, sessionKey, inputMint, outputMint, amount, ... })` | 组装 swap 未签名交易（签名后须 `session.solana.submit` 广播并计费） |
| `session.solana.dexSwapAndSubmit(params, signer)` | 一步完成「取未签名交易 → `signer` 回调签名 → `submit` 计费广播」，返回回执 + 计费明细 |

> **自定义 DEX provider（2.5.0+，npm 已发布）**：`dexSwap` / `dexSwapAndSubmit` 支持传 `dexProvider`——SDK 用它取价取指令后，以 `provider:'external'` 只把归一化指令交给 relay 组装 policy 交易（relay 不取价、不外呼）。内置 `jupiterProvider({ baseUrl?, apiKey? })` 可指向任意 Jupiter 兼容端点（含自建代理/Pro），也可自实现 `DexProvider { name, quote(), swapInstructions() }` 对接其他聚合器或自研程序；`swapInstructions` 返回 `{ instructions: [{ programId, accounts, data(base64) }], addressLookupTableAddresses? }`。外部指令的 program 白名单以请求的 `policyPrograms` 为准，且 `vaultPda` 必须出现在指令账户中。垫付模式下 `dexSwapAndSubmit` 需传 `payer`（客户地址）作为扣费主体。

> **同交易扣费（2.5.x，服务端 `AA_SOLANA_FEE_MODE=onchain` 时生效）**：`dexSwap` / `dexSwapAndSubmit` 可传 `feeMint`（USDC/USDT，缺省按 USDC → USDT → 输出币兜底）。服务端把 `0.01 USD` 的 SPL Token `Transfer`（`vault ATA → 平台 ATA`）嵌进同一笔 swap 交易，智能账户**无需预充 SOL**、无需 approve/delegate，失败原子回滚。响应新增 `fee{mint,symbol,amountAtomic,position}` 与 `feeProof`；`dexSwapAndSubmit` 会自动把 `feeProof` 转交 `/solana/submit`（该路径跳过账本扣费与信用门槛）。若自行签名后调 `submit`，须显式传 `feeProof`，否则回落旧账本计费。注意：`policyPrograms` 必须包含 `Tokenkeg…`（Token program），否则 403。平台收款 ATA：USDC `CkxXbGkkTZvYSYEou3pFw2kNs292ZHxMSjr2sQHWs6FG`、USDT `4G4FjJqJjEbhmNJj8mocScEPakPPkeNhRPrzf4MWuG51`（余额与 mint 可在链上核验）。
>
> **代建 ATA（2026-10-24）**：`dexSwap` / `dexSwapAndSubmit` 可传 `rentPayer`——relay 把内层 ATA create 的 payer 从 vault 换成该地址，vault 无需持有 SOL。`rentPayer` 必须是交易签名者（通常直接传 `feePayer`）。
>
> **gas 预估与 paymaster 分段（2.6.1）**：`aa` 的 `BundlerClient.estimateUserOperationGas()` 在带 paymaster 时额外返回 `paymasterVerificationGasLimit` / `paymasterPostOpGasLimit`（上游未给则不出现该字段，向后兼容）；裸 HTTP `POST /v1/wallet/session/estimate` 同样返回这两段。
>
> **Token Paymaster v2（2.6.0+）**：`KEEL_TOKEN_PAYMASTER = 0x7B3D6f627011dB3125f33540B9123F91b61935D8`（ETH / BSC / Base 同址），服务费 0.01 USD/笔，支持 USDC / USDT；低于 2.6.0 的 SDK 内置的是旧地址，请升级。

**`wallet.mpc`（17）**

| 方法 | 说明 |
|---|---|
| `sendCode({ email })` / `register({ email, code, curve?, walletAddress? })` / `recover({ email, code })` | 验证码 / 注册（`curve: 'ed25519'` 建 Solana 钱包）/ 恢复 |
| `status(email)` / `wallets(email?)` | 状态 / 钱包列表 |
| `sessionUnlock({ email, code })` / `sessionLock({ token })` / `sessionStatus(token)` | 会话解锁 / 锁定 / 状态 |
| `balance({ token, chain?, tokenAddress? })` | 余额 |
| `signMessage({ token, message })` / `signTypedData({ token, domain, types, value })` | EIP-191 / EIP-712 |
| `sendTransaction({ token, to, amount, chain?, tokenAddress? })` | 转账 |
| `contractRead({ contractAddress, abi, method, args?, chain? })` | 合约只读 |
| `contractWrite({ token, contractAddress, abi, method, args?, chain?, value?, gasLimit? })` | 合约写入（先模拟） |
| `gasEstimate({ to?, value?, data?, chain? })` | 预估 gas |
| `signSolana({ token, message, partnerIndex? })` | 签 Solana 交易 message **原文**（hex），返回 64B `R‖z`（无 `0x` / 无 `v`） |
| `sendSolanaTransaction({ token, transaction, wait? })` | 广播 base64 已签名 Solana 交易（可等待确认） |

### 6.3 `keel.data`（48 方法）

**顶层（7）**

| 方法 | 说明 |
|---|---|
| `bars({ symbol, timeframe?, marketType?, start?, end?, limit? })` | OHLCV K 线 |
| `tickers({ symbols, marketType? })` | 批量实时行情 |
| `factors({ symbols?, category? })` | 最新因子 |
| `graph({ symbol?, entity? })` | 知识图谱 |
| `predictions({ model, symbol, start?, end?, limit? })` | ML 预测，`model ∈ bolt\|moirai\|timesfm` |
| `events({ chain?, address?, contract?, eventType?, category?, fromBlock?, toBlock?, limit? })` | 链上事件流 |
| `rag({ query, topK? })` | 知识检索 |

**行情 / DC（18）**

`ticker(symbol)`、`symbols({ market?, limit? })`、`symbolSearch({ keyword, market?, limit? })`、`symbolResolve({ symbol, market? })`、`brokerPolicy()`、`factorsHistory({ symbol, factor, start?, end?, limit? })`、`snapshots({ type?, date?, limit? })`、`stats()`、`checkpoints(chain?)`、`plans()`、`tokens(chain?)`、`chains()`、`eventCategories()`、`eventStats(chain?)`、`subscriptionSubscribe({ planId, rail?, walletAddress })`、`subscriptionPaymentCheck(walletAddress)`、`subscriptionVerify({ txHash, walletAddress })`、`subscriptionUsage(walletAddress)`

**`data.market`（12）**

`search({ keyword, chainIndex?, limit? })`、`hot({ chainIndex?, limit? })`、`candles({ chainIndex, tokenAddress, period?, limit? })`、`price({ chainIndex, tokenAddress })`、`trackToken({ chain, tokenAddress, label? })`、`listTracked(chain?)`、`registerEvent({ chain, topicHash, eventType, eventName?, abi? })`、`subscriptionPlans()`、`subscriptionCheckout({ plan_id, rail?, subscriber? })`、`subscriptionPaymentCheck({ subscriber? })`、`subscriptionVerify({ txHash })`、`subscriptionUsage()`

**`data.factorFactory`（5）**

`start({ preferences?, constraints?, formulas?, intent? })`、`status(jobId)`、`result(jobId)`、`list(limit?)`、`cancel(jobId)`

**流与自助 Key（6）**

| 方法 | 说明 |
|---|---|
| `stream({ channels?, symbols? })` | SSE 实时流（`ticker` / `factors`），返回原始 `Response`，不设超时 |
| `myKeys.list()` | 列出当前钱包的 key（不含明文） |
| `myKeys.create({ label, scope?, rate_limit? })` | 创建 key（明文仅本次返回；`rate_limit` 只能下调，超过 100 夹回 100） |
| `myKeys.claim(claimCode)` | 用一次性认领码换取明文 |
| `myKeys.rotate(keyId)` | 轮换 key |
| `myKeys.remove(keyId)` | 删除 key |

> `myKeys.*` 需要钱包签名 + `sk_data_*`；`stream` 需要 `sk_data_*`。
> MCP 侧另有 `data_price`（Binance USDT 对实时价），SDK 未暴露独立方法；需要时用 REST `GET /v1/data/price?symbol=BTCUSDT`。

### 6.4 `keel.account`（12 方法）

| 方法 | 说明 |
|---|---|
| `tenant.create({ name, metadata? })` | 为当前签名钱包开通/获取租户（幂等） |
| `tenant.get(tenantId)` | 查询租户 |
| `apikey.create({ module, reference, name? })` | 按模块签发 `sk_<module>_*`。`reference` **必填**（≤100 字符）；服务端以签名钱包归属的租户为准，`tenantId` 已废弃（可选，传入会被忽略）。返回信封 `{ code, message, data }`，`data` 见 §9.2 |
| `apikey.revoke(id)` | 撤销 key。**入参为 `id`**（旧版为 `apiKey`），`id` 取自 `apikey.create` 响应的 `data.id` 或 `GET /v1/account/apikey` |
| `subscription.get(module)` | 查询模块订阅 |
| `subscription.subscribe({ module, planId, reference? })` | 订阅模块 |
| `subscription.cancel(module)` | 取消订阅 |
| `withdraw({ externalUserId, toAddress, amount, token?, chain?, chainName?, chainId?, tokenAddress?, reference?, totpCode? })` | 创建提现（钱包签名；启用 TOTP 必带验证码）。Solana 必填 `chain: 'solana'`，SPL 再传 `tokenAddress`（mint）；`reference` 为幂等键（重放返回原单 200） |
| `withdrawals({ status?, limit?, offset? })` | 提现列表 + 热钱包概况 |
| `balances()` | 租户余额总览（需 `tenantApiKey`） |
| `transactions({ limit?, offset? })` | 租户交易流水（需 `tenantApiKey`） |
| `hotWalletBalances()` | 热钱包各链原生余额（需 `tenantApiKey`） |

---

## 7. 端到端样例

### 7.1 开通租户并签发模块 key（钱包签名）

> 前提：`new Keel({ wallet: { address, sign } })`。此面豁免 module key。

```ts
import { Keel, isKeelApiError } from '@keelcodes/sdk'

const keel = new Keel({
  baseUrl: 'https://keel.codes',
  wallet: { address, sign: (msg) => wallet.signMessage(msg) },
})

// 1) 开通/获取租户（首次 201，已存在 200；返回同样是信封）
const tenantRes = await keel.account.tenant.create({ name: 'Acme Trading' })
const tenantId = tenantRes.data.tenantId

// 2) 为 data 模块签发 key：reference 必填且建议全局唯一；租户由签名钱包解析，无需传 tenantId
const issued = await keel.account.apikey.create({
  module: 'data',
  reference: `acme-data-${Date.now()}`,
})

// 首次签发：201，data.apiKey 为明文
// 同 reference 重放：200，data.reused = true 且 data.apiKey = null
console.log(issued.data.id, issued.data.apiKey)
```

**幂等语义**

| 场景 | HTTP | 返回 |
|---|---|---|
| 首次签发 | `201` | `data = { id, module, apiKey: 'sk_data_...', apiKeyMasked, reused: false }` |
| 相同 `reference` 重放 | `200` | `data = { id, module, apiKey: null, apiKeyMasked: 'sk_data_****abcd', reused: true }` |
| `reference` 缺失 | `400` | `{ code: 'INVALID_INPUT', message: 'reference is required (idempotency key)' }` |

> 明文 key 只在首次签发时返回一次，请立即写入密钥管理系统。

### 7.2 行情与因子（`data`）

```ts
const keel = new Keel({ apiKey: process.env.KEEL_DATA_KEY })

// K 线
const { bars } = await keel.data.bars({ symbol: 'BTC/USDT', timeframe: '1d', limit: 200 })

// 批量行情
const tickers = await keel.data.tickers({ symbols: ['BTC/USDT', 'ETH/USDT'] })

// 因子
const factors = await keel.data.factors({ symbols: 'BTC,ETH', category: 'technical' })

// ML 预测
const pred = await keel.data.predictions({ model: 'bolt', symbol: 'BTC/USDT', limit: 30 })

// DEX 行情
const hot = await keel.data.market.hot({ chainIndex: '56', limit: '10' })

// 因子挖掘
const job = await keel.data.factorFactory.start({ intent: '寻找低波动高夏普的日内因子' })
const result = await keel.data.factorFactory.result(job.job_id)
```

### 7.3 钱包创建、签名与转账（`wallet`）

```ts
const keel = new Keel({ apiKey: process.env.KEEL_WALLET_KEY })

// 创建托管钱包（建议带 reference 做幂等）
const created = await keel.wallet.create({
  type: 'waas',
  chain: 'bsc',
  reference: 'acme-wallet-001',
})

// 签名
const signed = await keel.wallet.sign({
  walletId: created.walletId,
  message: 'hello keel',
})

// 发转账
const tx = await keel.wallet.send({
  walletId: created.walletId,
  toAddress: '0xRecipient',
  amount: '0.01',
  chain: 'bsc',
  paymentPassword: process.env.KEEL_PAYMENT_PASSWORD!,   // 服务端必填
  reference: 'withdraw-20261019-001',
})

// 查询回执
const receipt = await keel.wallet.txStatus(tx.txHash)
```

**Solana（WAAS 托管）**：`chain` 用 `solana`（别名 `sol`，测试网 `solana-devnet`）；地址是 **base58 且大小写敏感**，任何一层都不得 `toLowerCase()`；`tokenAddress` 等于 **SPL mint**；金额一律传十进制字符串（SOL 9 位小数、SPL 按 mint decimals）。

```ts
const sol = await keel.wallet.create({ type: 'waas', chain: 'solana', reference: 'acme-wallet-sol-001' })

// 原生 SOL（不传 tokenAddress）
await keel.wallet.send({
  walletId: sol.walletId,
  toAddress: 'HN7cABqLq46Es1jh92dQQisAq662SmxELLLsHHe4YWrH',
  amount: '0.05',
  chain: 'solana',
  paymentPassword: process.env.KEEL_PAYMENT_PASSWORD!,
})

// SPL 代币：tokenAddress = mint（示例为 mainnet USDC），amount 按 mint decimals
await keel.wallet.send({
  walletId: sol.walletId,
  toAddress: 'HN7cABqLq46Es1jh92dQQisAq662SmxELLLsHHe4YWrH',
  amount: '1.5',
  chain: 'solana',
  tokenAddress: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  paymentPassword: process.env.KEEL_PAYMENT_PASSWORD!,
  reference: 'spl-usdc-001',   // 幂等键，≤100 字符
})

// 估费：Solana 可预知签名费（5,000 lamports）与目标 ATA rent（若需新建 ATA，实时链上值）
const fee = await keel.wallet.estimateGas({
  walletId: sol.walletId,
  toAddress: 'HN7cABqLq46Es1jh92dQQisAq662SmxELLLsHHe4YWrH',
  amount: '1.5',
  chain: 'solana',
  tokenAddress: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
})
```

> Solana 托管写操作受灰度开关约束：服务端 `SOLANA_CUSTODY_ENABLED=false` 或租户不在灰度名单时，`/create`、`/send`、`/sweep` 等写入口返回 **`400 NOT_SUPPORTED`**（读接口不受影响）。

### 7.4 收款、核验与结算（`payment`）

```ts
const keel = new Keel({ apiKey: process.env.KEEL_PAYMENT_KEY })

// 1) 发起收费：返回收款地址 / 金额 / 网络
const charge = await keel.payment.charge({
  payer: '0xPayer',
  amountWei: '1000000000000000',
  method: 'x402',
  chain: 'bsc',
  asset: 'USDT',
  reference: 'order-1001',
})

// 2) 付款方完成链上转账后，校验 x402 凭证
const verified = await keel.payment.verifyPayment('<base64 PAYMENT-SIGNATURE>')
if (!verified.isValid) throw new Error(verified.invalidReason)

// 3) 按幂等键核验结算
const settlement = await keel.payment.settlement('order-1001')

// 4) 访问判定（未付费抛 402）
try {
  const access = await keel.payment.access('0xSubscriber', { resource: 'dataset:btc-1d' })
  console.log(access.active)
} catch (err) {
  if (isKeelApiError(err) && err.status === 402) {
    // 按 err.body 内的 payTo / priceWei 发起支付
  }
}
```

### 7.5 Safe 多签（`wallet.safe`）

```ts
const keel = new Keel({ apiKey: process.env.KEEL_WALLET_KEY })

// 创建 2/3 多签
const safe = await keel.wallet.safe.create({
  chainId: '56',
  owners: ['0xA', '0xB', '0xC'],
  threshold: 2,
  name: 'Treasury',
})

// 提案 → 确认 → 执行（gas 由签名人自付）
const proposal = await keel.wallet.safe.propose({
  safeAddress: safe.address,
  to: '0xRecipient',
  value: '1000000000000000',
})

await keel.wallet.safe.confirm({
  safeAddress: safe.address,
  safeTxHash: proposal.safeTxHash,
  signature: '<owner signature>',
})

// 阈值达成后：REST 取 calldata，用 owner 钱包广播 execTransaction，再回调核销
const exec = await fetch(
  `${VAULT_URL}/v1/wallet/safe/${safe.address}/exec-payload?safeTxHash=${proposal.safeTxHash}`,
  { headers: { 'X-API-Key': VAULT_API_KEY } },
).then((r) => r.json()).then((r) => r.data);
const txHash = await walletClient.sendTransaction({ to: exec.safeAddress, data: exec.calldata });
await fetch(`${VAULT_URL}/v1/wallet/safe/${safe.address}/executed`, {
  method: 'POST',
  headers: { 'X-API-Key': VAULT_API_KEY, 'Content-Type': 'application/json' },
  body: JSON.stringify({ safeTxHash: proposal.safeTxHash, txHash }),
});
```

### 7.6 MPC 邮箱钱包（`wallet.mpc`）

```ts
const keel = new Keel({ apiKey: process.env.KEEL_WALLET_KEY })

await keel.wallet.mpc.sendCode({ email: 'user@example.com' })
const reg = await keel.wallet.mpc.register({ email: 'user@example.com', code: '123456' })

const session = await keel.wallet.mpc.sessionUnlock({
  email: 'user@example.com',
  code: '123456',
})

const sig = await keel.wallet.mpc.signMessage({
  token: session.data.token,
  message: 'login',
})
```

**Solana（Ed25519 / FROST 2-of-3）**：`register` 传 `curve: 'ed25519'` 创建 Solana 钱包（返回信封，取 `data`）。

```ts
// 不支持导入已有私钥：每次开户由服务端新生成种子，地址即本次开户地址（传 seed 会 400）
const sol = await keel.wallet.mpc.register({
  email: 'user@example.com',
  code: '123456',
  curve: 'ed25519',
  // seed: '9d61b19d...', // 32B hex
})
const solWallet = sol.data       // { walletId, walletAddress(base58), curve: 'ed25519', ... }

// message 必须是 Solana 交易 message 的**原文**（hex），不是 32B 摘要（Ed25519ph 不被 Solana 支持）
const messageHex = Buffer.from(tx.serializeMessage()).toString('hex')
const signed = await keel.wallet.mpc.signSolana({
  token: session.data.token,
  message: messageHex,
  partnerIndex: 1,               // 可选：2-of-3 选片，默认 1
})
// signed.data = { curve: 'ed25519', signature: '128 hex（无 0x，无 v 恢复 id）', publicKey, address }

// 客户端把签名装回交易后，广播 base64 已签名交易（交易构建由客户端负责）
const sent = await keel.wallet.mpc.sendSolanaTransaction({
  token: session.data.token,
  transaction: signedTx.toString('base64'),
  // wait: true,                 // 默认等待确认
})
// sent.data = { chain: 'solana', txHash, from, confirmed, reason, signatureStatus }
```

> 约束：EVM 语义端点（`signMessage` / `signTypedData` / `sendTransaction` / `contract*` / `gasEstimate` 等）对 `ed25519` 钱包一律返回 **400**，不会静默降级。

### 7.7 RPC 套餐订阅（`wallet.chainRpc`）— **已于 2026-11-08 下线**

> `wallet.chainRpc.subscription.*`（plans / checkout / paymentCheck / verify / usage）与 `rx_`/`bx_` 订阅键体系整体删除，chain-rpc 侧不再有月度套餐与 key 级配额。
> B 端改为通过 data 服务自助签发 `cr_`（读写同权），同一钱包同一时间仅一把生效：

```ts
// 1) 钱包签名自助签发 cr_（明文仅返回一次）
const res = await fetch(`${KEEL_BASE}/v1/data/my-keys`, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'x-wallet-address': address,
    'x-wallet-timestamp': String(ts),
    'x-wallet-signature': sig,          // EIP-191 "Keel auth: <ts>"
  },
  body: JSON.stringify({ label: 'rpc', scope: 'rpc' }),
})
const { api_key } = (await res.json()).data   // cr_...

// 2) 直接作为 chain-rpc 的 X-API-Key 使用（读 / 广播同一把）
```

> 计费改走额度包（`/pay?module=rpc`）或 x402 按次。

### 7.8 长尾能力：充值地址、流水、SSE、托管与租户资金

```ts
import { Keel } from '@keelcodes/sdk'

// 兼容上游信封：WAAS/账户面返回 { code, message, data }
const unwrap = <T>(r: any): T => (r && typeof r === 'object' && 'data' in r ? r.data : r)

// 1) 钱包充值地址 + 交易流水（需 apiKey + wallet 签名）
const { address } = unwrap<{ address: string }>(await keel.wallet.address('bsc'))
const txs = unwrap(await keel.wallet.transactions({ page: 1, limit: 20, chain: 'bsc' }))

// 2) SSE 实时流（不设超时，自行重连）
const res = await keel.data.stream({ channels: ['ticker'], symbols: ['BTC/USDT'] })
const reader = res.body!.getReader()
const decoder = new TextDecoder()
while (true) {
  const { done, value } = await reader.read()
  if (done) break
  process.stdout.write(decoder.decode(value)) // 按 \n\n 切分 event/data
}

// 3) 用户级数据 Key（需 apiKey=sk_data_* + wallet）
const keys = await keel.data.myKeys.list()
const created = await keel.data.myKeys.create({ label: 'prod', scope: 'data' }) // 明文仅本次返回

// 4) 托管扣费 / 退款（payment 引擎返回裸 JSON）
await keel.payment.escrow.charge({
  chain: 'bsc', user: '0x...', amountWei: '1000000000000000', reference: 'esc-001',
})
await keel.payment.escrow.refund({
  chain: 'bsc', user: '0x...', amountWei: '1000000000000000', reference: 'esc-001-refund',
})
const escrow = await keel.payment.escrow.balance('bsc', '0x...')

// 5) 租户提现与资金视图
const keelTenant = new Keel({
  apiKey: process.env.KEEL_API_KEY,          // sk_account_*
  tenantApiKey: process.env.TENANT_API_KEY!, // x-api-key
  wallet: { address, sign: (m) => wallet.signMessage(m) },
})
await keelTenant.account.withdraw({ externalUserId: 'u_1', toAddress: '0x...', amount: '1.5', token: '*' })
const balances = await keelTenant.account.balances()
const flow = await keelTenant.account.transactions({ limit: 50 })
```

### 7.9 B 端代播费：余额查询与自助充值（2.11.0+，2.12.0 起支持 Solana）

第三方 `payTo` 借平台 settler 代播只付 USDT、不充原生币，按笔从该 `payTo` 的预付余额扣减；余额不足 → 403，不广播。下面两个端点**免平台 key**，但要求 `payTo` 私钥对可读消息签名（防止公开枚举地址、抢注他人的充值 tx）：EVM 用 EIP-191，Solana 用 Ed25519（base58 公钥即 payTo）。

```ts
import { Keel } from '@keelcodes/sdk'
import { privateKeyToAccount } from 'viem/accounts'

const account = privateKeyToAccount(process.env.PAY_TO_PRIVATE_KEY as `0x${string}`)
const keel = new Keel({
  // 不传 signature 时用该钱包自动签；钱包地址必须就是 payTo
  wallet: { address: account.address, sign: (m) => account.signMessage({ message: m }) },
})

// 1) 查余额（6 位微单位：100000 = 0.1 USDC）
const { balanceMicro } = await keel.payment.settleFeesBalance({ payTo: account.address })

// 2) 从自己的钱包向该链平台 collector 转账（金额 ≥ 最小值），拿到 txHash 后自助入账
const topup = await keel.payment.settleFeesTopup({
  payTo: account.address,
  chain: 'base',                       // 小写槽名；允许的链由服务端 X402_SETTLE_TOPUP_CHAINS 决定
  txHash: '0x…64 位交易哈希',
})
// → { payTo, chain, txHash, creditedMicro: '500000', balanceMicro: '600000' }
```

Solana 收款地址（base58）用 `signer` 传 Ed25519 签名器；`KeelConfig.wallet` 只签 EVM：

```ts
import { Keypair } from '@solana/web3.js'
import nacl from 'tweetnacl'
import { encodeBase58 } from '@keelcodes/sdk/aa'

const sol = Keypair.fromSecretKey(process.env.SOLANA_PAY_TO_SECRET as Uint8Array)
const signer = {
  address: sol.publicKey.toBase58(),
  // 返回 base58 的 64 字节 Ed25519 签名
  sign: async (message: string) =>
    encodeBase58(nacl.sign.detached(new TextEncoder().encode(message), sol.secretKey)),
}

await keel.payment.settleFeesBalance({ payTo: signer.address, signer })
await keel.payment.settleFeesTopup({
  payTo: signer.address,
  chain: 'solana',                     // 需服务端 X402_SETTLE_TOPUP_CHAINS 含 solana
  txHash: '5VERv8NMvzb…base58 交易签名',
  signer,
})
```

| 方法 | 端点（免 key） | 待签消息 |
|---|---|---|
| `settleFeesBalance({ payTo, signature?, signer? })` | `POST /v1/payment/x402/settle-fees/balance` | `keel-settle-balance:<payTo>` |
| `settleFeesTopup({ payTo, chain, txHash, signature?, signer? })` | `POST /v1/payment/x402/settle-fees/self-topup` | `keel-settle-topup:<chain>:<txHash>:<payTo>` |

要点：

- 也可以自行签名后传 `signature`；SDK 导出 `settleFeesBalanceMessage()` / `settleFeesTopupMessage()`（`@keelcodes/sdk/payment`）保证消息与服务端逐字符一致。
- 2.12.0 起按地址格式分轨归一：**EVM（`0x…`）小写，Solana base58 原样保留**（lowercase 会串号）；`chain` 始终小写槽名（`base` / `bsc` / `solana`）。
- `signer.address` 必须等于 `payTo`：EVM 大小写不敏感（checksum），Solana 必须完全一致，否则 SDK 直接报错。
- 服务端验链：交易必须 `status=success`，且日志中存在「该链稳定币 → 平台 collector」的 `Transfer`；金额按币种精度换算成 6 位微单位（BSC USDT 18 位）。
- 幂等键 `topup:<chain>:<txHash>`：同一笔 tx 只能被一个 `payTo` 认领，重复提交不重复加钱；他人已认领 → 409。
- 常用错误：`INVALID_INPUT` 400（地址 / 哈希 / 签名格式、交易 revert、无有效转账或低于最小值）、`FORBIDDEN` 403（签名不属于 payTo）、`CONFLICT` 409（tx 已被他人认领）、`NOT_FOUND` 404（交易未上链）。

---

## 8. 幂等与重试

| 场景 | 幂等键 | 说明 |
|---|---|---|
| `payment.charge` / `pay` | `reference` | 相同 `reference` 不重复入账/扣费，**必填** |
| `wallet.create` | `reference` | 相同 `reference` 不重复建钱包 |
| `wallet.send` | `reference` | 防重复转账 |
| `account.apikey.create` | `reference` | 相同 `reference` 返回 `200 { reused: true }` |
| `account.subscription.subscribe` | `reference` | 相同 `reference` 不重复订阅 |

建议 `reference` 使用 `业务前缀-业务单号`（≤ 100 字符），例如 `order-20261019-0001`。

网络超时/5xx 可安全重试（写操作带同一 `reference`）；4xx 不要重试。

---

## 9. 1.0.0 → 2.x 迁移对照

| 1.0.0 写法 | 2.x 写法 |
|---|---|
| `keel.payment.verify('0x...', 'sepolia')` | 方法已移除；改用 `keel.payment.verifyPayment(paymentPayload, requirements?)` |
| `const r = await keel.data.bars(...); r.data.bars` | `const { bars } = await keel.data.bars(...)`（上游无信封时） |
| `if (r.code === 0)` 判断成功 | 用 `try/catch` + `isKeelApiError`；非 2xx 已抛错 |
| `infrax.data.*` / `infrax.market.*` / `infrax.dc.*` | `keel.data.*` / `keel.data.market.*` |
| `infrax.vault.*` | `keel.wallet.safe.*` |
| `infrax.mpc.*` | `keel.wallet.mpc.*` |
| `infrax.chainRpc.*` | `keel.wallet.chainRpc.*` |
| `infrax.subscription.*` | `keel.account.subscription.*` |
| `new InfraX({ baseUrl, apiKey })` | `new Keel({ baseUrl, apiKey })` |

### 9.1 2.1.0 → 2.1.1（参数变更）

`keel.account.apikey.revoke` 的入参由 `apiKey` 改为 **`id`**，请求体由 `{ apiKey }` 改为 `{ id }`，与服务端契约对齐。

```ts
// 2.1.0：发送 { apiKey }，服务端按 id 查找，调用失败
await keel.account.apikey.revoke('sk_account_xxx')

// 2.1.1：传 key id（来自签发响应 data.id，或 GET /v1/account/apikey）
await keel.account.apikey.revoke('key_abc123')
```

> 迁移只需改传参：把明文 key 换成 key id，其余调用方式不变。

### 9.2 2.1.1 → 2.1.2（类型修正，无运行时变更）

`apikey.create` 的返回类型此前与实际响应不符。2.1.2 修正为服务端信封结构，并补齐 `id`：

```ts
const res = await keel.account.apikey.create({
  module: 'data',
  reference: 'tenant-42-data-key-v1',   // 必填，≤100 字符
})

// res = { code, message, data }
const keyId = res.data.id          // 撤销 / 轮换用
const rawKey = res.data.apiKey     // 仅首次签发有值；幂等重放为 null
```

`data` 结构：

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | `string` | key id（`revoke` / `rotate` 用） |
| `module` | `KeelModule` | 所属模块 |
| `apiKey` | `string \| null` | 首次签发明文；`reused: true` 时为 `null` |
| `apiKeyMasked` | `string?` | 掩码 key（幂等重放时用于识别） |
| `reused` | `boolean?` | 命中 `reference` 幂等，未重新签发 |

入参同步调整：`reference` 改为**必填**，`tenantId` 标记废弃（可选，服务端按签名钱包解析租户，不读取该字段）。

> 升级后若 TS 报 `Property 'apiKey' does not exist on type 'KeelEnvelope<ApikeyResult>'`，说明旧代码把返回值当成了裸对象，改为 `res.data.apiKey` / `res.data.id` 即可。运行时行为不变。

### 9.3 2.1.2 → 2.1.3（新增 MPC Solana 签名，向后兼容）

`wallet.mpc` 新增 3 项能力，EVM 调用方式不变：

| 方法 | 说明 |
|---|---|
| `register({ email, code, curve: 'ed25519' })` | 创建 Solana 钱包（服务端新生成种子；**不支持导入已有私钥**，传 `seed` → 400）。返回 `KeelEnvelope<MpcRegisterResult>` |
| `signSolana({ token, message, partnerIndex? })` | 签 Solana 交易 message **原文**（hex），返回 64B `R‖z`（无 `0x`、无 `v`） |
| `sendSolanaTransaction({ token, transaction, wait? })` | 广播 base64 **已签名**交易，经 chain-rpc 确认 |

> ⚠️ `message` 必须是 message 原文，**不能传 32B 摘要**（Ed25519ph 不被 Solana 支持）。EVM 语义端点（`signMessage` / `signTypedData` / `sendTransaction` / `contract*` / `gasEstimate`）对 ed25519 钱包返回 400，不静默降级。示例见 §7.6。

### 9.4 2.1.3 → 2.2.0（session.create 类型化，向后兼容）

`wallet.session.create` 由 `Record<string, unknown>` 收敛为显式类型，**运行时行为不变**：

| 项 | 说明 |
|---|---|
| 入参 `SessionCreateParams` | `chain` / `owner` / `permissions` / `validUntil` 必填；新增可选 `signer`（客户自持 session key 地址）、`validAfter`、`product` |
| 返回 `KeelEnvelope<SessionCreated>` | `data` 含 `keyCustody: 'client' \| 'relay'`、`sessionKey: string \| null`、`signer`、`sessionId`、`accountAddress`、`enableCallData` 等 |
| 迁移 | 旧代码无需改动；若显式标注过 `Record<string, unknown>`，改为 `SessionCreateParams` 即可获得类型提示 |

```ts
import type { KeelEnvelope } from '@keelcodes/sdk'
import type { SessionCreateParams, SessionCreated } from '@keelcodes/sdk/wallet'

const params: SessionCreateParams = {
  chain: 'bsc',
  owner: '0xOwner...',
  permissions: [{ targets: ['0xContract...'], selectors: ['0xa9059cbb'], valueLimit: '0' }],
  validUntil: 1767225600,
  signer: '0xYourSessionKeyAddress',   // 自持；省略则由 relay 生成并持久化
}
const res: KeelEnvelope<SessionCreated> = await keel.wallet.session.create(params)
res.data.keyCustody  // 'client' | 'relay'
```

> 自持模式下 relay 侧 `/execute` 不可用，UserOp 需由客户自行签名后广播（私有接口或标准 Bundler RPC 均可）。

### 9.5 2.2.0 → 2.3.x（新增 aa 客户端模块 + paymaster 发现，向后兼容）

把原 `@keelcodes/aa-sdk`（已退役）里真正需要客户端自签的能力移植进本包，B 端只装一个包即可完成
「session key 自签 UserOp → token paymaster 垫付 gas → 产出 x402 凭证」。摘要/签名与原包**逐字节一致**（已对等校验）。

| 新增 | 说明 |
|---|---|
| `@keelcodes/sdk/aa` | 新子路径入口（root 与 `./wallet` 也一并导出） |
| `keelChainConfig(chain)` | 三链零配置：EntryPoint / validator / hook / paymaster / USDC 精度 / 托管 bundler |
| `encodeKeelPolicyData` / `keelSessionDigest` / `encodeKeelSessionSignature` | `policyData` 与 UserOp 签名布局（链上 commitment 唯一来源） |
| `signX402WithSession` | 产出 ERC-1271 签名 `0x01 ‖ validator ‖ sessionId ‖ policyData ‖ sig` |
| `payX402WithSession` | 一次完成「链上付款 + paymaster 垫付 + x402 组头」 |
| `decodePaymentRequired` / `selectX402Accept` / `buildX402TypedData` / `buildX402Payload` / `encodePaymentSignature` | 客户端自己组 `PAYMENT-SIGNATURE`（自带 txHash 也能用） |
| `payX402` | 由回调驱动付款的轻量版本 |
| `buildKeelSessionUserOp` | 2.3.1 起：agent 侧 session UserOp 构造（读 nonce → `executeUserOp` 外壳 → session 签名），与 aa-sdk 逐字节一致 |
| `buildOwnerEnableUserOp` | 2.3.2 起：owner 侧授权（enable）UserOp 构造。输入 `enableCallData`（relay 返回）或 `policy`，输出未签名 `op` + `userOpHash`；`deploy: true` 自动带 `factory`/`factoryData`（首笔未部署账户） |
| `buildOwnerRevokeUserOp` | 2.3.2 起：owner 侧撤销 UserOp 构造（validator + hook 两段批量 `uninstallModule`），输出未签名 `op` + `userOpHash` |
| `encodeKernelFactoryData` / `encodeKernelInitialize` / `predictAccountAddress` | 2.3.2 起：Kernel v3.1 factory initData 编码与反事实地址预测（`factory.getAddress`，纯 CREATE2） |
| `encodeKeelEnableSessionCall` / `encodeKeelUninstallCall` | 2.3.2 起：owner 侧 callData 编码（与 relay `enableCallData` / `/disable` draft 逐字节一致） |
| `wallet.session.paymaster.info()` / `.voucher()` | 查询 paymaster 计费参数 / 申请首笔 `approve` 赞助 voucher |

```ts
import {
  keelChainConfig, keelPublicClient, payX402WithSession,
  privateKeySigner, BundlerClient, KEEL_TOKEN_PAYMASTER, KEEL_USDC,
} from '@keelcodes/sdk/aa'

const chainConfig = keelChainConfig('base')
const publicClient = keelPublicClient('base')

const { header, txHash } = await payX402WithSession({
  challenge,                                  // decodePaymentRequired(402 响应头)
  chainConfig,
  account: kernelAddress,                     // 智能账户
  policy,                                     // 与 owner 安装时同一份 policy（逐字节）
  slot: 0,
  sessionSigner: privateKeySigner(sessionKey),
  publicClient,
  bundler: new BundlerClient({ url: chainConfig.bundlers![0].url, entryPoint: chainConfig.entryPoint }),
  paymaster: { address: KEEL_TOKEN_PAYMASTER, token: KEEL_USDC.base },
  maxFeePerGas: 2_000_000_000n,
  maxPriorityFeePerGas: 0n,                   // BSC 必须非 0
})
// fetch(url, { headers: { 'PAYMENT-SIGNATURE': header } })
```

> 只接 x402（不接 session key）也能用：先自行发转账拿到 `txHash`，再
> `buildX402TypedData` + 自己签名 + `encodePaymentSignature`。注意 x402 本身不管 gas。

#### 创建账户：用户 EOA 直接付费（推荐）

「点击创建智能账户」应是一笔普通交易，由用户钱包自己付 gas（不经过 EntryPoint / paymaster）：

```ts
import { keelChainConfig, keelPublicClient, buildCreateAccountTx, predictAccountAddress } from '@keelcodes/sdk/aa'

const chainConfig = keelChainConfig('base')
const owner = await wallet.getAddress()
const accountAddress = await predictAccountAddress({
  client: keelPublicClient('base'), chainConfig, owner, salt: 0n,
})
const tx = buildCreateAccountTx(chainConfig, owner, 0n)   // { to: factory, data, value: 0n }
await wallet.sendTransaction(tx)                           // 用户 EOA 付 gas
```

之后的 UserOp **不要**再传 `deploy`：账户已存在，`enableCallData` 本身不含 factory。
账户零 native 时，首笔 `approve(paymaster, amount)` 由 voucher 赞助 —— voucher 只覆盖这一笔，
不承担部署 gas。

> 懒部署（把 `factoryData` 塞进首笔 UserOp，由 EntryPoint 统一收 gas）与此路径地址一致
> （同 owner + salt），可随时切换；区别只在于部署 gas 由谁付。

#### Paymaster / voucher：零 native 首笔（三链）

账户已部署、余额只有稳定币时，首笔 `approve(paymaster, amount)` 由平台垫付 gas：

```ts
const info = await keel.wallet.session.paymaster.info()
// {
//   chainId: 1, chainIds: [1, 56, 8453],
//   paymaster: '0x7B3D…35D8', signer: '0x978e…82C4',
//   voucher: { maxCostWei, maxCostWeiByChain, ttlSec, maxTtlSec, perSenderPerDay,
//              dailyBudgetWeiByChain, maxPreVerifyPlusVerifyGas, gasPriceMultiplier, intent },
//   policy: { tenant: 'onv', label: 'ONV' } | null,
// }

const { paymasterData, digest, validUntil } = await keel.wallet.session.paymaster.voucher({
  sender: accountAddress,               // 智能账户地址（必须已部署）
  callData,                             // 必须是 approve(paymaster, amount)
  maxCost: '1000000000000',             // wei，本笔 gas 上限
  chainId: 8453,                        // 1 / 56 / 8453；不传取 chainIds[0]
  validUntil,                           // 可选，unix 秒；超过 maxTtlSec 会被收敛
  gas: {                                // 必填：与服务端即将提交的 UserOp 完全一致
    preVerificationGas: '100000',
    verificationGasLimit: '200000',
    callGasLimit: '100000',
    paymasterVerificationGasLimit: '150000',
    paymasterPostOpGasLimit: '40000',
    maxFeePerGas: '1000000000',
  },
})
// 把 paymasterData 放进这一笔 UserOp 的 paymasterData 字段
```

| 请求字段 | 说明 |
|---|---|
| `sender` | 智能账户地址；**必须已部署**（懒部署不再享受 voucher 赞助） |
| `callData` | 只能 `approve(paymaster, amount)`（直连或包在 `execute` 里），`value` 必须为 0 |
| `maxCost` | 本笔 gas 上限（wei）；须 ≤ `gas 上限合计 × maxFeePerGas`，超出返回 400 |
| `chainId` | 三链任选；未开通的链返回 400 |
| `gas` | 六个 gas 字段必填（十进制字符串）；用于服务端校验声明式 gas 与 gasPrice |
| `validUntil` | 可选；超过 `info.voucher.maxTtlSec` 会被收敛 |

服务端三道闸（任一不过都返回 400/503）：
1. `preVerificationGas + verificationGasLimit` ≤ `info.voucher.maxPreVerifyPlusVerifyGas`（默认 1,000,000）；
2. `maxFeePerGas` ≤ 链上 `gasPrice × info.voucher.gasPriceMultiplier`（默认 3）；
3. `eth_getCode(sender)` 非空（账户已部署）；RPC 不可用直接 503，不签发。

| 返回/错误 | 含义 |
|---|---|
| `paymasterData` | 213 字节，直接放进 UserOp（一次性，链上 digest 去重） |
| `digest` / `validUntil` | 用于本地核对与有效期判断 |
| `400 ... gas{...} required` | 缺 gas 声明 |
| `400 ... exceeds 1000000` | 声明式 gas 超上限 |
| `400 ... maxFeePerGas ...` | gasPrice 超过链上价 ×N |
| `400 ... not deployed` | 账户未部署 |
| `400 ... exceeds gas limits × maxFeePerGas` | `maxCost` 与 gas 声明不自洽 |
| `400 invalid_intent` / `wrong_spender` | callData 不是 approve，或 spender 不是该 paymaster |
| `429 RATE_LIMITED ... N/day` | 该地址当日次数用尽 |
| `429 RATE_LIMITED ... daily budget exceeded` | 该链当日总预算（跨 sender 共享）耗尽 |
| `503 NOT_CONFIGURED` | 平台侧未开通签发 |

额度按租户：`info.voucher.perSenderPerDay` / `maxCostWeiByChain` / `maxTtlSec` 已按调用方
API key 的策略收敛，命中时 `policy` 非空（未命中为 `null`，即部署级默认）。计数按
「租户 + 地址」维度存在 Postgres，多实例共享、重启不重置；每链另有
`info.voucher.dailyBudgetWeiByChain` 的跨 sender 日预算兜底。租户额度只会比平台上限更严格。

> voucher 只覆盖首笔 approve；账户本身有 native 时不需要 voucher，之后的普通 UserOp
> 直接用 token paymaster 扣稳定币即可。
>
> **零 gas 开户顺序变了**：voucher 要求账户已部署，所以首次接入请先用
> `aa.buildCreateAccountTx(chainConfig, owner)` 由用户 EOA（或平台 EOA）自付 gas 部署，
> 再对已部署地址签发 voucher；懒部署（首笔 op 带 `deploy: true`）不再由 voucher 垫付。

#### owner 侧授权 / 撤销（2.3.2 起）

```ts
import {
  keelChainConfig, keelPublicClient,
  buildOwnerEnableUserOp, buildOwnerRevokeUserOp,
} from '@keelcodes/sdk/aa'

const chainConfig = keelChainConfig('base')
const client = keelPublicClient('base')

// 授权：enableCallData 为 POST /v1/wallet/session 的返回；首笔未部署账户传 deploy
const enable = await buildOwnerEnableUserOp({
  client, chainConfig, owner, enableCallData, slot, deploy: true,
})

// 撤销：slot / sessionId 来自 session 创建响应或 GET /v1/wallet/session
const revoke = await buildOwnerRevokeUserOp({ client, chainConfig, account, slot, sessionId })

// owner 签名（二选一，链上均接受）
const signature = await wallet.sign({ hash: enable.userOpHash })                        // 裸 secp256k1
// const signature = await wallet.signMessage({ message: { raw: enable.userOpHash } })  // EIP-191
const signedOp = { ...enable.op, signature }
```

口径要点：

- owner 走 **root 通道**：`nonce = EntryPoint.getNonce(account, 0)`。**不要**用 ENABLE 模式 + session validator 通道提交 —— `enableCallData` 是 `execute(installModule(...))`，验证阶段 session validator 尚未安装，必须由 root 验签
- digest = `getUserOpHash(op, entryPoint, chainId)` 裸 32 字节，**不需要 EIP-712 / `eth_signTypedData_v4`**；Kernel `ECDSAValidator` 对 raw 与 EIP-191 两条路径都接受
- 懒部署时首笔 enable **必须**带 `factory`/`factoryData`（relay 不代部署）：`factory = 0xaac5D4240AF87249B3f71BC8E4A2cae074A3E419`（三链同址）、`salt = 0`、`initialize` 为 Kernel v3.1 五参数；implementation 不参与 initData
- 若账户已**预部署**（用户 EOA 或平台 EOA 直接调 `KernelFactory.createAccount(initData, bytes32(0))`，该方法任何人可调且已部署时不 revert），之后构造 UserOp **不要传 `deploy`**，`enableCallData` 本身不含 factory，首笔就不再带 `factory/factoryData`
- 撤销是一次批量 `execute`：`uninstallModule(1, validatorCopy, '0x')` + `uninstallModule(4, hookCopy, abi.encode(bytes32 sessionId))`。只发 validator 段会在 hook 残留旧策略（union 语义 ⇒ 限额绕过）
- 撤销后无需 `invalidateNonce` / 手动清 policy：hook 段卸载即删 session
- `POST /v1/wallet/session/revoke` 的 owner 签名预校验自 **2.3.2** 起同时接受 raw 与 EIP-191（浏览器钱包 `personal_sign` 可直接走 relay）

### 9.6 2.5.x → 2.6.1（paymaster v2 默认地址 + Solana 代建 ATA，向后兼容）

```bash
npm i @keelcodes/sdk@2.6.1
```

| 变更 | 影响 | 处理 |
|---|---|---|
| `KEEL_TOKEN_PAYMASTER` 默认值 → `0x7B3D6f627011dB3125f33540B9123F91b61935D8`（ETH/BSC/Base 同址） | 2.6.0 起生效；旧地址不再有服务费配置 | 升级即可，无需改代码 |
| 新增 `SolanaDexSwapParams.rentPayer` | 代建 ATA，vault 无需 SOL；必须是交易签名者 | 想用就升级；不传行为不变 |
| 补全 `SolanaDexSwapParams.feeMint` 类型 | 运行时 2.5.1 起已支持，此前 TS 报错 | 升级后类型可直接用 |
| `BundlerClient.estimateUserOperationGas()` 透出 paymaster 两段 gas | 纯新增字段 | 无 |
| aa-relay 错误信封 `data{stage,reason,raw}` | 纯新增字段（见 §5.4） | 无 |

> 2.4.x → 2.6.1 亦无 breaking change；若仍在使用 paymaster v1 地址，升级后请重新签发一次 voucher（旧 voucher 与新 paymaster 不通用）。

### 9.7 2.6.x → 2.7.1（新增 `buildCreateAccountTx`，向后兼容）

```bash
npm i @keelcodes/sdk@2.7.1
```

| 变更 | 影响 | 处理 |
|---|---|---|
| 新增 `aa.buildCreateAccountTx(chainConfig, owner, salt?)` | 返回 `{ to: factory, data, value: 0n }`，供用户 EOA 直接发交易部署 Kernel 账户（gas 由 EOA 自付，不经 EntryPoint / paymaster） | 想用就升级；原有懒部署（首笔 UserOp 带 `deploy: true`）行为不变 |
| `PaymasterInfo` 补 `chainIds` / `voucher.maxCostWeiByChain` / `policy` | 纯类型补全，对应 `/paymaster/info` 已返回字段 | 无 |

> 账户地址与懒部署一致（同 owner + `salt=0`），两条路径可互换；预部署后构造 UserOp **不要**再传 `deploy`。

### 9.8 2.7.1 → 2.7.2（voucher 必须带 `gas`，**破坏性变更**）

```bash
npm i @keelcodes/sdk@2.7.2
```

| 变更 | 影响 | 处理 |
|---|---|---|
| `wallet.issuePaymasterVoucher()` 的 `gas` 变为**必填**（`PaymasterVoucherGas` 六字段） | 不传会被 relay 直接 `400 gas{preVerificationGas,...} required` | 从待赞助的 UserOp 原样传 `gas`（见 §4 示例） |
| relay 新增三道闸：`preVerificationGas + verificationGasLimit ≤ 1,000,000`、`maxFeePerGas ≤ 链 gasPrice × 3`、sender 已部署（`getCode` 非空） | 声明式 gas 过高 / gasPrice 过期 / 账户未部署都会被拒 | 用 bundler 的 `estimateUserOperationGas` 结果填字段，不要自造大值 |
| relay 新增每链每日签发预算 | 超限返回 `429 daily voucher budget exceeded` | 命中后等次日或联系服务方调额 |
| `PaymasterInfo.voucher` 补 `dailyBudgetWeiByChain` / `maxPreVerifyPlusVerifyGas` / `gasPriceMultiplier` | 纯类型补全 | 无 |

> `gas` 的六个字段必须与最终提交的 UserOp **完全一致**，relay 用它校验 `maxCost` 自洽性与 gasPrice 上限。升级后旧调用方式不再可用。

### 9.9 2.7.2 → 2.8.0（x402 标准 exact 客户端 + 402 自动重试，向后兼容）

```bash
npm i @keelcodes/sdk@2.8.0
```

标准 x402 v2 的 EVM `exact`（EIP-3009 `transferWithAuthorization`）：客户端**只签名、不广播**，
结算与 gas 由 facilitator（收款方）承担。BSC USDT 等无 EIP-3009 的代币仍走 legacy 轨（`payX402`）。

| 新增 | 说明 |
|---|---|
| `KeelConfig.x402` | 自动付款：收到 `402 + PAYMENT-REQUIRED` 时签名并**原样重试一次**请求 |
| `signX402Exact({ challenge \| accept, from, signTypedData, ... })` | 手动组头：返回 `{ header, payload, accept, authorization }` |
| `findExactAccept` / `selectExactAccept` | 从挑战里挑可签的 exact accept（需 `extra.name` 代币域名） |
| `createX402ExactAuthorization` / `buildX402ExactTypedData` / `buildX402ExactPayload` / `encodeX402ExactHeader` | 分步构造（自有签名通道时用） |
| `payment.settle(paymentPayload, paymentRequirements?)` | facilitator `POST /x402/settle`，返回 `{ success, transaction, payer, amount }` |
| `payment.supported()` | `kinds[]` 增补 `asset` / `symbol` / `decimals` / `extra{name,version}` |

```ts
import { Keel } from '@keelcodes/sdk'

const keel = new Keel({
  baseUrl: 'https://keel.codes',
  x402: {
    address: wallet.address,
    // EOA：walletClient.signTypedData；智能账户：换成其 1271 签名
    signTypedData: (typed) => walletClient.signTypedData(typed),
    network: 'eip155:8453',   // 可选：只对指定网络付款
    asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', // 可选：只付指定代币
    maxAmount: '100000',      // 可选：单笔上限（代币最小单位）
  },
})

// 首次 402 自动签名 → 重试 → 200（无需 API Key、无需 ETH）
const price = await keel.request('GET', '/v1/data/market/price?symbol=BTC')
```

> 自动重试只在**存在可付的 exact accept** 时发生；网络/资产不匹配或超过 `maxAmount` 时不上链，
> 仍按原 402 抛 `KeelApiError`。`PAYMENT-SIGNATURE` 只对单次请求有效（nonce 一次性）。

### 9.10 2.8.0 → 2.9.0（session 创建的 owner 授权签名 + 限额模板，向后兼容）

```bash
npm i @keelcodes/sdk@2.9.0
```

`POST /v1/wallet/session` 默认强制 **owner 授权签名**（阻断「替任意 owner 登记 session 行 → 复用路径把攻击者 key 编进 `enableCallData`」的账户接管链）；新增限额模板 `agent-default`（单次 $1 / 日 $20 / 7 天过期，选择器不含 `approve`）。

| 新增 / 变更 | 说明 |
|---|---|
| `keelSessionConsentMessage({ owner, product, chain, template?, permissions?, validUntil?, issuedAt })`（`@keelcodes/sdk/wallet`） | owner 需 EIP-191 签名的消息原文，与 relay 逐字符一致；`issuedAt` 为毫秒，relay 只接受 5 分钟内的授权 |
| `SessionCreateParams.template` | 传模板名，由 relay 生成 `permissions` / `validUntil`（与 `permissions` + `validUntil` 互斥） |
| `SessionCreateParams.issuedAt` / `ownerSignature` | 与模板并用；缺失或超时 → `401 UNAUTHORIZED` |
| `SessionCreateParams.permissions` / `validUntil` 改为可选 | 只有用模板时才可省略；自定义权限仍需两者 |
| `GET /v1/wallet/session/template?chain=&name=` | 发现面：返回金额、精度、权限与 `weeklyOnChain`（EVM hook 无周窗口） |

```ts
import { keelSessionConsentMessage } from '@keelcodes/sdk/wallet'

const issuedAt = Date.now()
const ownerSignature = await walletClient.signMessage({
  message: keelSessionConsentMessage({
    owner: wallet.address,
    product: 'default',
    chain: 'base',
    template: 'agent-default',
    issuedAt,
  }),
})
await keel.wallet.session.create({ chain: 'base', owner: wallet.address, template: 'agent-default', issuedAt, ownerSignature })
```

### 9.11 2.9.0 → 2.10.0（智能账户自行结算 Permit2 + 版本头修复，向后兼容）

```bash
npm i @keelcodes/sdk@2.10.0
```

B19.6：session-key 付款从「我方 settler 代播、平台出 gas」改为「智能账户自己发 UserOp、paymaster 报销 gas」，服务端只核验 `txHash` 回执。配置 `sessionPayer` 后，402 自动重试会走这条轨；载荷的 `payload.payload.txHash` 即账户自播的交易。

| 新增 / 变更 | 说明 |
|---|---|
| `X402PayerConfig.sessionPayer` | 一次配好链 / policy / bundler / paymaster / 费用；优先级高于 `signPermit2TypedData`，且**不再**打 `x-keel-pay-with: eoa` 标记 |
| `payX402Permit2WithSession({...})` | session key 签 1271 信封 Permit2 → 读 EntryPoint nonce → UserOp（token paymaster 付 gas）→ 回执成功后返回带 `txHash` 的载荷 |
| `encodePermit2SettleCall()` | 生成 `x402ExactPermit2Proxy.settle(permit, owner, witness, sig)` 调用体（自播或 AA 轨复用） |
| `SDK_VERSION`（主入口导出） | 以前写死 `2.8.0`（包已到 2.9.0，`X-Keel-Version` 头长期偏低）；现直接读 `package.json` 版本，装 2.10.0 即发 `2.10.0` |
| `@keelcodes/sdk/package.json` | `exports` 增加该子路径，便于工具读取包版本（此前会 `ERR_PACKAGE_PATH_NOT_EXPORTED`） |

```ts
const keel = new Keel({
  baseUrl: 'https://api.example',
  x402: {
    address: account,                      // 智能账户地址
    signTypedData: (t) => wallet.signTypedData(t),
    sessionPayer: { chain: 'bsc', /* policy / bundler / paymaster */ },
    maxAmount: '2000',
  },
})
await keel.request('GET', '/quote')      // 402 → UserOp 自播 → 带 txHash 重试 → 200
```

### 9.12 2.10.0 → 2.11.0（新增 settle-fees 自助 helper，向后兼容）

```bash
npm i @keelcodes/sdk@2.11.0
```

B 端代播费自助面（余额查询 / 凭链上 tx 自助入账）此前只能手写 HTTP；2.11.0 起收进 SDK。

| 新增 | 说明 |
|---|---|
| `keel.payment.settleFeesBalance({ payTo, signature? })` | 查代播费预付余额（免平台 key，需 payTo 签名） |
| `keel.payment.settleFeesTopup({ payTo, chain, txHash, signature? })` | 凭已上链的充值 tx 自助入账（幂等，免平台 key） |
| `settleFeesBalanceMessage()` / `settleFeesTopupMessage()`（`@keelcodes/sdk/payment`） | 待签消息构造函数，与服务端 `keel-settle-*` 逐字符一致 |
| `PaymentAPI` 构造第二参数 `wallet?` | 未传 `signature` 时自动用 `KeelConfig.wallet` 签；钱包地址 ≠ `payTo` 直接报错 |

详见 §7.9；已有 `payment` 方法签名与行为不变。

### 9.13 2.11.0 → 2.12.0（settle-fees 支持 Solana，向后兼容）

```bash
npm i @keelcodes/sdk@2.12.0
```

2.11.0 的 settle-fees helper 对所有地址/哈希无脑 `.toLowerCase()`，Solana base58 会被改坏（大小写敏感 → 串号）。2.12.0 起按格式分轨：

| 变化 | 说明 |
|---|---|
| 地址 / 哈希归一 | EVM `0x…` 小写；Solana base58 **原样保留**（`settleFeesBalanceMessage()` / `settleFeesTopupMessage()` 同步） |
| `settleFeesBalance` / `settleFeesTopup` 新增 `signer?` | Ed25519 签名器（`{ address, sign(message) }`），Solana 自动签用；不传仍走 `KeelConfig.wallet`（EVM） |
| 地址一致性校验 | EVM 大小写不敏感（checksum），Solana 必须完全一致；不一致直接报错 |

EVM 调用方无需改动（传入 checksum 地址仍按小写签名与提交）。

### 9.14 2.13.0 → 2.14.0（MPC Solana 钱包，向后兼容）

```bash
npm i @keelcodes/sdk@2.14.0
```

MPC（email 分片钱包）扩展出 Ed25519 / FROST 2-of-3 轨：`register` 可按曲线建 Solana 钱包，签名与广播拆成两步（SDK 不自带 Solana 依赖，交易 message 由调用方用 `@solana/web3.js` 组装）。

| 新增 / 变更 | 说明 |
|---|---|
| `keel.wallet.mpc.signSolana({ token, message, partnerIndex? })` | 签 **交易 message 原文**（hex，可带 `0x`）。⚠️ 不能传 32B 摘要：Solana 只认对原文的 Ed25519 签名。返回 64B `R‖z`（128 hex，**无 `0x`**、无 `v`），用响应里的 `publicKey` 对账 |
| `keel.wallet.mpc.sendSolanaTransaction({ token, transaction, wait? })` | 广播 base64 编码的**已签名**交易（经 chain-rpc `sendTransaction` + `getSignatureStatuses`），计费 `solana_send_transaction` |
| `MpcRegisterParams.curve` | 传 `'ed25519'` 建 Solana 钱包（默认 `secp256k1` = EVM）；服务端新生成种子，**不支持导入已有私钥** |
| `@keelcodes/mcp` **1.5.1** | 新增 `wallet_mpc_solana_sign` / `wallet_mpc_solana_send` / `wallet_mpc_solana_balance`；`wallet_mpc_register` 增加 `curve` / `walletAddress` |

> 同期 MCP 下线 `wallet_chain_subscription_*` 五个工具（RPC 读套餐已于 2026-11-08 下线，见 §7.7）。

### 9.15 2.14.0 → 2.15.0（WAAS Solana 类型收口，向后兼容）

```bash
npm i @keelcodes/sdk@2.15.0
```

WAAS 托管钱包的 Solana 能力此前只能靠 `Record<string, unknown>` 裸传，字段名与约束全靠猜；本次把类型补齐到与 REST 契约（[openapi/waas.yaml](./openapi/waas.yaml)）一致。**入参与返回值类型全部向后兼容**（`to` 仍可用），只有一处运行时修正：鉴权头不再把 Solana base58 地址转小写。

| 新增 / 变更 | 说明 |
|---|---|
| `AmountString` / `SolanaChain`（`@keelcodes/sdk/wallet`） | 金额一律十进制字符串（SOL 9 位、SPL 按 mint decimals）；链标识 `solana` / `sol` / `solana-devnet`。⚠️ `solana-devnet` 仅是**沙箱单据标识、不是网关链名**：一个 chain-rpc 部署只服务一个网络，主网部署传它会返回 `400 SOLANA_NETWORK_MISMATCH` |
| `EstimateGasParams` / `SweepParams` 具名导出 | 替换 `estimateGas` / `sweep` 的内联匿名类型，行为不变 |
| `SendParams` 增加 `toAddress` / `paymentPassword` / `totpCode` | 与 `POST /v1/wallet/send` 真实入参对齐；旧字段 `to` 仍可用，SDK 内部映射为 `toAddress` |
| `account.withdraw()` 增加 `chain` / `chainName` / `chainId` / `tokenAddress` / `reference` | 之前无法从 SDK 发起 Solana / SPL 提现（服务端一直支持这些字段） |
| `HttpClient` 钱包签名头 | 仅 EVM（`0x…`）转小写；**Solana base58 原样保留**（此前无条件 `toLowerCase()` 会把 Solana 地址改坏，签名鉴权必失败） |

```ts
import type { AmountString, SolanaChain } from '@keelcodes/sdk/wallet'

const chain: SolanaChain = 'solana'
const amount: AmountString = '0.05'

await keel.wallet.send({
  walletId,
  toAddress: 'HN7cABqLq46Es1jh92dQQisAq662SmxELLLsHHe4YWrH',
  amount,
  chain,
  paymentPassword,
})

await keel.account.withdraw({
  externalUserId: 'user-1',
  toAddress: 'HN7cABqLq46Es1jh92dQQisAq662SmxELLLsHHe4YWrH',
  amount: '1.5',
  chain,                                                    // Solana 必填
  tokenAddress: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',   // SPL mint
  reference: 'spl-withdraw-001',
})
```

---

## 10. 常见问题

**Q：`401 missing or invalid api key`**
A：公网 `/v1/<module>/*` 必须带模块 key。确认 `apiKey` 以 `sk_<module>_` 开头，且与目标模块一致。

**Q：`403 key not subscribed to this module`**
A：key 的模块 scope 不匹配。为对应模块重新签发（§7.1）。

**Q：`400 reference is required`**
A：`/v1/account/apikey` 与所有写操作都要求幂等键 `reference`。

**Q：同一个 `reference` 重放后拿不到明文 key**
A：这是设计行为。明文仅在首次 `201` 返回；重放 `200` 只回 `reused: true` 与 masked key。丢失明文请走 rotate。

**Q：钱包签名每个请求都会弹窗吗**
A：不会。SDK 生成一次后复用 1 小时；服务端会话 TTL 24 小时。

---

## 11. 参考

- REST 端点与鉴权：[API_ACCESS.md](./API_ACCESS.md)
- MCP 146 工具：[MCP_USAGE.md](./MCP_USAGE.md)
- 契约基线：[KEEL_CONTRACT_V1.md](./KEEL_CONTRACT_V1.md)、[KEEL_ENDPOINTS.md](./KEEL_ENDPOINTS.md)
- 源码：`sftgroup/keel` 仓 `packages/sdk/src/{index,http,types,errors,payment,data,account}.ts`、`packages/sdk/src/wallet/wallet-api.ts`、`packages/sdk/src/aa/*`（<https://github.com/sftgroup/keel>）
