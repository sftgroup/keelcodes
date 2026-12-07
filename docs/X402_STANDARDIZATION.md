# x402 标准化技术设计（自建 facilitator）

> 状态：**B 段已实施并发布（`@keelcodes/sdk` 2.12.0 / `@keelcodes/x402-gate` 0.1.4）；生产开关待 B18** · 设计 2026-10-24，状态校订 2026-11-08
> 关联：[TASKLIST.md](archive/tasklists/TASKLIST.md)（工作流 B）、[PRICING.md](./PRICING.md)（价格与可售端点以 §7.1 为准，本文只描述协议实现）、[X402_BIZ_ONBOARDING.md](./X402_BIZ_ONBOARDING.md)（对外接入步骤；本节只讲协议实现）
> 结论先行：**可以自建 facilitator，且自建不影响兼容性**——兼容性由报文格式决定，不由谁执行结算决定。

---

## 0. 为什么自建也能兼容

x402 的标准由三部分组成：

| 部分 | 由谁定义 | 自建是否会破坏兼容 |
|---|---|---|
| HTTP 报文（`PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE` / `PAYMENT-RESPONSE`） | 规范 | 不会，只要字段一致 |
| 签名载荷（EVM：EIP-3009 `TransferWithAuthorization`） | 规范 | 不会，只要验签与代币域一致 |
| Facilitator 接口（`GET /supported`、`POST /verify`、`POST /settle`） | 规范 | 不会，facilitator 只是一个 HTTP 服务，谁跑都行 |

标准客户端只做两件事：**读 402 挑战 → 签名 → 重试**。它不关心结算方是 Coinbase 还是我们。因此只要我们把 facilitator 的三个接口和载荷格式做对，用户用他们现有的 x402 钱包/客户端就能付款。

**唯一会破坏兼容的做法**：只做 `verify` 不做 `settle`、或要求客户端先自己转账（这正是我们现在的状态）。

---

## 1. 目标与兼容矩阵

### 1.1 目标

1. 任何标准 x402 客户端（Coinbase x402 SDK、社区 SDK、agent 框架自带客户端）无需改代码即可调用我们的付费接口
2. 无账号、无 API Key 也能完成「请求 → 402 → 付款 → 拿到数据」
3. 保留现有 API Key / 订阅额度路径，不影响已有用户

### 1.2 兼容矩阵

| 客户端类型 | 付款方式 | 我们是否支持（改造后） |
|---|---|---|
| 标准 x402 SDK（EVM） | EIP-3009 签名，gasless | ✅ 主力 |
| 标准 x402 SDK（Solana） | 部分签名 SPL Transfer | ✅ 已支持：标准 `exact`（SVM），facilitator fee payer 补签广播（见 §3.4） |
| 自行广播 tx 的 agent | 先转账，再提交 `txHash` | ✅ 兼容模式（现有 verify-only） |
| 持有 API Key 的开发者 | 额度扣减 | ✅ 不变 |
| 人类前端 | 钱包签名 + 转账 | ✅ 可切到标准客户端 |

**我方发布的包（初发 2026-10-30，2026-11-08 更新）**

| 包 | 版本 | 用途 | 验证过的对手方 |
|---|---|---|---|
| `@keelcodes/sdk` | **2.12.0** | 客户端：`signX402Exact` / `KeelConfig.x402` 402 自动重试 / Permit2 session / `sessionPayer` 账户自播（B19.6）/ settle-fees 余额与充值 helper（EVM + Solana） | 官方信封（`accepted` 内层） |
| `@keelcodes/x402-gate` | **0.1.4** | 服务端：Express / Fetch / Next.js 适配器，只调 facilitator；`amountFor(path, req)` 支持按 query 阶梯计价；`accepts` 支持 EIP-3009 / Permit2 / Solana SVM（`svm: { feePayer }`） | `x402-fetch@1.2.0`（v1）、`@x402/fetch@2.29.0`（v2）、`x402-express@1.2.0`、`@x402/express@2.29.0`、Permit2（BSC USDT via `@keelcodes/sdk`）、`@x402/svm`（Solana USDC） |

两个包均已从 registry 全新安装冒烟（402 → 付款 → 200，v1 回 `X-PAYMENT-RESPONSE`、v2 回 `PAYMENT-RESPONSE`）。

### 1.3 支持的资产与链

| 链 | 资产 | 精度 | 结算方式 | 阶段 |
|---|---|---|---|---|
| Base | USDC `0x8335…2913` | 6 | EIP-3009，自建 facilitator | P0 ✅ |
| Base | USDT `0xfde4…9bb2` | 6 | Permit2（无 EIP-3009），自建 facilitator | P0 ✅ |
| BSC | USDC `0x8AC7…580d` | 18 | Permit2（x402 exact over Permit2） | P0 ✅ |
| BSC | USDT `0x55d3…7955` | 18 | Permit2（x402 exact over Permit2） | P0 ✅ |
| Ethereum | USDT `0xdAC1…1ec7` | 6 | Permit2（无 EIP-3009） | P0 ✅ |
| Solana | USDC（SPL） | 6 | 部分签名交易，facilitator 补签广播 | P1 ✅（SOL exact 与 USDC exact 同时声明） |
| BSC | 原生 BNB | 18 | 兼容模式 | 保留 |

> USDT 不实现 EIP-3009，无法做 gasless 授权；标准轨统一走 Permit2
> （`x402ExactPermit2Proxy.settle`），首次使用需 `approve(Permit2)`，
> 缺失时引擎答 `412 PERMIT2_ALLOWANCE_REQUIRED`。

---

## 2. 现状差距

| 项 | 标准 | 现状 | 影响 |
|---|---|---|---|
| 挑战头 | `PAYMENT-REQUIRED` | 有结构定义，但**没有任何对外接口返回 402** | agent 不知道要付钱 |
| 签名载荷 | `payload.authorization{from,to,value,validAfter,validBefore,nonce}` | 自定义 `Payment{scheme,network,amount,asset,payTo,method,url,salt,txHash}` | 标准客户端签不出 |
| 签名域 | 代币合约域（USDC `name/version`） | `{name:'x402', version:'2', verifyingContract: payTo}` | 验签不互通 |
| 结算 | `POST /settle` | 无 | 客户端必须自己广播 |
| 资产 | USDC 6 位为主 | BSC USDT 18 位 | 生态错位 |

---

## 3. 协议层设计

### 3.1 三个头

```
402 响应：PAYMENT-REQUIRED: base64(JSON)
重试请求：PAYMENT-SIGNATURE: base64(JSON)
成功响应：PAYMENT-RESPONSE: base64(JSON)
```

**v1 客户端兼容（B15.3）**：
- 请求侧 `X-PAYMENT` 与 `PAYMENT-SIGNATURE` 等价（前者缺省时回退），载荷允许 `x402Version: 1` 顶层信封
- 402 响应体输出 v1 结构（`x402Version: 1` + `maxAmountRequired` + 短网络名 `base`），头部 `PAYMENT-REQUIRED` 仍是 v2
- 成功时同时回 `X-PAYMENT-RESPONSE`（短网络名）与 `PAYMENT-RESPONSE`

**公开 facilitator（B15.1 / B15.2）**：`https://keel.codes/v1/payment/x402`

| 端点 | 鉴权 | 说明 |
|---|---|---|
| `GET /supported` | 公开 | 返回 `{kinds:[{x402Version,scheme,network,asset?,decimals?,extra?}]}`，v2 中间件启动握手用 |
| `POST /verify` | 公开 | body `{x402Version, paymentPayload, paymentRequirements}`；`paymentPayload` 可为对象或 base64 |
| `POST /settle` | 公开 | 同上；只广播收进本部署 `payTo`（或白名单第三方）的授权 |
| `GET /stats` `POST /reconcile` | `payment` scope | 运维接口，不对外 |

- 三条公开端点按 IP 限流（`X402_PUBLIC_RATE_LIMIT`，默认 120 次/分钟/IP），超限 `429 + Retry-After`
- 官方中间件接法：`paymentMiddleware(payTo, routes, { url: 'https://keel.codes/v1/payment/x402' })`（v1）/ `new HTTPFacilitatorClient({ url: '…/v1/payment/x402' })`（v2）

### 3.2 挑战（PaymentRequired）

```json
{
  "x402Version": 2,
  "resource": {
    "url": "https://keel.codes/v1/data/market/price",
    "description": "ETH/BSC/BASE/SOLANA 实时报价",
    "mimeType": "application/json"
  },
  "accepts": [
    {
      "scheme": "exact",
      "network": "eip155:8453",
      "asset": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      "payTo": "0x…",
      "amount": "2000",
      "maxTimeoutSeconds": 120,
      "extra": { "name": "USD Coin", "version": "2", "mode": "eip3009" }
    },
    {
      "scheme": "exact",
      "network": "eip155:56",
      "asset": "0x55d398326f99059ff775485246999027b3197955",
      "payTo": "0x…",
      "amount": "2000000000000000",
      "maxTimeoutSeconds": 600,
      "extra": { "name": "Tether USD", "version": "1", "mode": "verify-only" }
    }
  ]
}
```

要点：
- `amount` 是**原子单位字符串**，各币独立定价，不做汇率换算
- `extra.mode` 区分 `eip3009`（gasless）与 `verify-only`（先转账）
- `maxTimeoutSeconds` 决定 `validBefore` 上限

### 3.3 标准 exact 载荷（EVM）

```json
{
  "x402Version": 2,
  "resource": {
    "url": "https://keel.codes/v1/data/market/price",
    "mimeType": "application/json"
  },
  "accepted": {
    "scheme": "exact",
    "network": "eip155:8453",
    "asset": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    "payTo": "0x…",
    "amount": "2000",
    "maxTimeoutSeconds": 120,
    "extra": { "name": "USD Coin", "version": "2" }
  },
  "payload": {
    "signature": "0x…",
    "authorization": {
      "from": "0xPayer",
      "to": "0xPayTo",
      "value": "2000",
      "validAfter": "0",
      "validBefore": "1761600000",
      "nonce": "0x<32 bytes>"
    }
  }
}
```

- `accepted` 是客户端在挑战 `accepts[]` 中选定项的**原文回显**；服务端以它为准（`scheme` 必须是 `exact`），`resource` 可选
- 兼容旧信封：`{ x402Version, scheme, network, payload }`（SDK ≤ 2.8.0、自家调用方）仍可解析，仅在缺少 `accepted` 时回退顶层字段

验签域（USDC）：

```json
{
  "types": {
    "TransferWithAuthorization": [
      {"name":"from","type":"address"},
      {"name":"to","type":"address"},
      {"name":"value","type":"uint256"},
      {"name":"validAfter","type":"uint256"},
      {"name":"validBefore","type":"uint256"},
      {"name":"nonce","type":"bytes32"}
    ]
  },
  "domain": { "name": "USD Coin", "version": "2", "chainId": 8453,
              "verifyingContract": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" }
}
```

### 3.4 Solana exact（SVM）— 已按 v2 规范逐字段核对（B0.5，2026-11-01）

> 依据：`x402-foundation/x402` → `specs/schemes/exact/scheme_exact_svm.md`（2026-11-01 拉取）。

规范要求（`exact` on SVM）：

| 字段 | 规范要求 | 本部署现状 | 结论 |
|---|---|---|---|
| `accepted.scheme` | `exact` | `exact` | ✓ |
| `accepted.network` | `solana:<genesis hash>`（CAIP-2） | `solana:<...>` | ✓ 格式一致 |
| `accepted.asset` | **SPL token mint**（如 USDC mint） | `"sol"`（原生 SOL） | ✗ 原生 SOL / lamports **不在该 scheme 内** |
| `accepted.amount` | 该 mint 的原子单位（USDC 6 位） | lamports | ✗ 单位随 asset 定义 |
| `accepted.extra.feePayer` | **必填**，sponsor 公钥（付 gas 并补最后一签） | 未提供 | ✗ |
| `extra.memo` / `recentBlockhash` / `lastValidBlockHeight` / `splits` / `ataCreationRequired` / `transactionVersions` | 可选 | 均未提供 | 可选，缺省合法 |
| `payload.transaction` | base64 编码的**半签 versioned 交易** | 未使用 | ✗ |
| `payload.*` | 仅 `transaction` | `txHash` / `method` / `url` / `salt` / `payer` | ✗ 私有字段 |
| 付款人证明 | 交易内部分签名（feePayer 签名待补） | ed25519 对自定义消息 `x402-solana-v2\n…` 签名 | ✗ 私有扩展 |
| `POST /settle` | sponsor 补签 `feePayer` → 广播 → 确认 | 无（Solana 仅 verifyOnly） | ✗ |
| `SettlementResponse` | `{success, transaction(base58 签名), network, payer}` | 无 Solana settle | ✗ |

**结论（2026-11-01 初版）**：当时的 Solana 实现（原生 SOL + `txHash` + 自定义 ed25519 信封）是**私有 verifyOnly 扩展**，
不是 v2 标准 `exact`，因此只能描述为「Solana 原生 SOL 预转账核验」。

> **落地状态（2026-11-08，B2.2 完成）**
>
> 上表「✗」项已全部改造为标准 `exact`：
>
> - `/supported` 与 402 挑战并行声明 `exact` + SOL（`asset: "sol"`）与 `exact` + USDC（SPL mint），
>   两者 `extra` 都带 `feePayer`，USDC 额外带 `decimals: 6`。
> - `/verify`、`/settle` 走 `@x402/svm` 的 `ExactSvmScheme`（[solana-facilitator.ts](../projects/payment/payments/src/adapters/solana-facilitator.ts)）：
>   校验半签 `payload.transaction`，`/settle` 由 fee payer 补签 → 广播 → 返回 base58 签名，账本键 `sol:<signature>`。
> - 官方 scheme 返回的 `invalid_*` / `unsupported_*`（载荷不可用、未广播）映射为 **400**，
>   其余广播失败仍是 502；避免 5xx 被 Cloudflare 换成无正文的 `error code: 502`。
> - 资源网关（[x402-gate.ts](../projects/shared/x402-gate.ts)）新增 `extraAccepts`，
>   collector / dc 用 `X402_GATE_SOLANA_*` 在同一个 402 里同时下发 Base USDC（EIP-3009）与 Solana USDC（SVM）。
>   settle 时转发**完整挑战**，引擎据此把载荷收窄到 USDC 那一档（否则 SOL/USDC 双候选无法消歧）。

**fee payer 约定（规范原文要点）**：

1. `feePayer` 由 `PaymentRequirements.extra` 下发，客户端把它填进交易的 fee payer 位置并签名；**sponsor 保留最后一签**，`/settle` 时才补签并广播。
2. `feePayer` 可以是 merchant 自身，也可以是第三方 facilitator；谁出 gas 与支付语义无关。
3. sponsor **不得成为净流出方**：校验必须在 CI/测试里覆盖「代币净变动守恒 + feePayer 只付手续费」。
4. `payTo` 的 ATA 不存在时，只有 `/supported` 声明了 `ataCreationSponsored` 才能在 `extra.ataCreationRequired` 中要求 feePayer 出 ATA 租金。
5. 规范未规定 commitment：建议 `/settle` 以 `confirmed` 返回，入账幂等键用 base58 签名，`finalized` 仅作事后复核（现有 verifyOnly 已是 finalized）。

**转正式 USDC 收款（B2.2）必须完成的改造**：

- `asset` → USDC mint；`amount` → 6 位原子单位；`network` → mainnet genesis `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`（或 devnet）。
- `/supported` 与每个 accept 的 `extra` 增加 `feePayer`、`transactionVersions: [0]`；可选 `recentBlockhash` / `lastValidBlockHeight`。
- `payload` 改为 `{ transaction: <base64 v0 半签交易> }`，删除 `salt/url/method/txHash` 与自定义 ed25519 消息。
- `/verify`：解码交易 → 恰好一笔 `TransferChecked`（mint / ATA=payTo / amount ≥）→ 校验 feePayer 非净流出 → 校验 blockhash 未过期。
- `/settle`：feePayer 补签 → 广播 → 确认 → 返回标准 `SettlementResponse`。
- 旧 `txHash` 模式保留时用 `accepts[].extra.mode = "verify-only"` 显式标注，不要与标准 `exact` 混在同一个 accept 列表里。

### 3.5 兼容载荷（现有 verify-only）

保留现有结构（客户端先转账，把 `txHash` 放进 `payload`），通过 `accepts[].extra.mode = "verify-only"` 标识。仅对 USDT / 原生币开放。

### 3.6 Facilitator 三个接口

```
GET  /x402/supported
→ { "kinds": [ { "x402Version": 2, "scheme": "exact", "network": "eip155:8453" } ] }

POST /x402/verify
← { x402Version: 2, paymentPayload: <object|base64>, paymentRequirements?: <object> }
→ { isValid: true, payer: "0x…" }  |  { isValid: false, invalidReason: "…", invalidMessage?: "…" }

POST /x402/settle
← { x402Version: 2, paymentPayload: <object|base64>, paymentRequirements: <object> }
→ { success: true, transaction: "0x…", network: "eip155:8453", payer: "0x…" }
  | { success: false, errorReason: "…", errorMessage?: "…", transaction: "", network: "eip155:8453" }
```

`verify` 必须无副作用（当前实现已是）；`settle` 才允许入账与上链。

**错误码（B15.4）**：`invalidReason` / `errorReason` 是客户端唯一能读的失败信息
（`@x402/core` 用它构造 `VerifyError` / `SettleError`），词表沿用官方 `@x402/evm`：

| 场景 | `invalidReason` / `errorReason` | HTTP |
|---|---|---|
| 载荷缺失 / 结构不合法 / 与我方挑战不匹配 | `invalid_payload` | 400 / 200 |
| 第三方 `payTo` 不在白名单 | `invalid_exact_evm_recipient_mismatch` | 403 |
| Permit2 首次授权缺失 | `permit2_allowance_required` | 412 |
| 结算开关未配、内部异常 | `unexpected_verify_error` / `unexpected_settle_error` | 503 / 500 |

两条规则：**任何异常都落成规范体**（不再把未映射异常甩成 500 HTML）；
**失败回执必须带 `network`**（官方 `settleResponseSchema` 要求它是字符串，缺了会被判为
malformed response，比原始错误更难排查）。

---

## 4. 自建 facilitator 设计

### 4.1 组件

```
资源服务器中间件 (x402-gate)
        │  verify / settle
        ▼
Facilitator 服务（payment engine）
        ├── 验签（EIP-3009 / SVM）
        ├── 结算器（广播 transferWithAuthorization）
        ├── 账本（credit_batches / credit_ledger）
        └── 对账器（链上 tx ↔ 账本）
        │
        ▼
链：Base（USDC）/ Solana（USDC）/ BSC（USDT 兼容）
```

### 4.2 结算时序

```
1. agent → 资源接口（无 PAYMENT-SIGNATURE）
2. 中间件 → 402 + PAYMENT-REQUIRED
3. agent 签名 EIP-3009（不广播、不花 gas）
4. agent → 重试，带 PAYMENT-SIGNATURE
5. 中间件 → POST /x402/verify
6. 中间件 → POST /x402/settle
7. facilitator：校验 nonce 未用 → 广播 transferWithAuthorization → 等待确认
8. facilitator → { success, transaction, payer }
9. 中间件：入账 / 扣额度 → 执行业务 → 200 + PAYMENT-RESPONSE
```

### 4.3 私钥与 gas

| 项 | 设计 |
|---|---|
| 热钱包 | 每链一个结算热钱包，仅存 gas（Base 上留 $20 等值 ETH 即可跑数万笔） |
| 私钥存放 | systemd `EnvironmentFile`（600 权限），不入代码库；后续可迁 KMS/HSM |
| gas 余额监控 | 低于阈值告警；低于硬下限自动暂停 `settle`（`/supported` 仍返回，但 `settle` 返回 503） |
| 单笔成本 | Base ≈ $0.001–0.01；BSC ≈ $0.03–0.1（决定 BSC 只做 credits，不做单次） |

### 4.4 nonce、并发与重试

- `nonce` 由付款方生成（bytes32），入库唯一约束 `(token, from, nonce)`
- 广播前先占用 nonce（状态机 `reserved → broadcast → confirmed/failed`），避免并发双花
- 广播失败：指数退避重试 3 次；仍失败标记 `failed`，不扣用户额度
- 确认策略：Base 2 个确认；Solana `finalized`；BSC 3 个确认
- 重组处理：未达确认数不发放额度；已确认后回滚概率极低，出现则人工对账修正

### 4.5 批量结算（P2）

x402 v2 已加入 batch settlement 扩展：把多笔 `transferWithAuthorization` 聚合成一笔交易，摊薄 gas。对「按次调用」场景是成本关键，建议 P2 实施。

### 4.6 数据表

```sql
-- 挑战（可选持久化，用于防重放与风控）
x402_challenges(id, resource_url, resource_hash, network, asset, pay_to,
                amount, scheme, expires_at, created_at)

-- 授权（每笔签名）
x402_authorizations(id, challenge_id, payer, nonce, valid_after, valid_before,
                    signature, status, created_at,
                    UNIQUE(network, asset, payer, nonce))

-- 结算（每笔上链）
x402_settlements(id, authorization_id, tx_hash, network, status,
                 gas_wei, block_number, broadcast_at, confirmed_at, error)

-- 额度（与 TASKLIST A2 合并）
credit_batches(id, owner, module, remaining, expires_at, source_ref)
credit_ledger(id, owner, module, delta, reason, ref, created_at)
```

### 4.7 对账

每日任务：
1. 拉取收款地址在各链的入账
2. 与 `x402_settlements`、`credit_batches` 三方比对
3. 差异进 `reconciliation_diffs`，告警并人工处理

---

## 5. 资源服务器中间件

### 5.1 鉴权与计费优先级

```
1) 请求带 PAYMENT-SIGNATURE        → x402 路径（verify → settle → 扣本次/发额度）
2) 否则带 API Key / 钱包签名       → 原路径（订阅额度 / credits 扣减）
3) 都没有                          → 402 + challenge
```

### 5.2 两种售卖形态

| 形态 | 接口 | 说明 |
|---|---|---|
| **pay-per-call** | 业务接口本身 | 每次请求都结算；价格 = credits 单价 ×2–3（覆盖 gas） |
| **credits 充值** | `POST /x402/credits/purchase` | 一次付款发放额度批次，后续用 key 调用；gas 摊薄，价格最低 |

### 5.3 错误语义

| 场景 | 状态码 | 说明 |
|---|---|---|
| 未付款 | 402 | 带 challenge |
| 签名无效 / 金额不足 / 收款方不符 | 402 | `PAYMENT-RESPONSE.success=false` + `errorReason` |
| nonce 重放 | 409 | 不入账、不广播 |
| 结算链上失败 | 502 | 可重试，不扣额度 |
| facilitator 不可用 | 503 | 建议客户端稍后重试 |
| 额度耗尽 | 429 | 附购买链接 |

### 5.4 代码落点

| 文件 | 动作 |
|---|---|
| `projects/payment/payments/src/protocol/x402-exact.ts` | 新增：EIP-3009 类型、验签、域名解析 |
| `projects/payment/payments/src/service/settle.ts` | 新增：广播、确认、重试、nonce 占用 |
| `projects/payment/payments/src/routes/x402.ts` | 修改：新增 `POST /x402/settle`；`/supported` 补 `asset/decimals/extra` |
| `projects/payment/payments/src/service/x402.ts` | 修改：区分 verify 与 settle 的入账时机 |
| `sftgroup/keel` 仓 `packages/x402-gate/src/index.ts`（原 `projects/x402-gate`） | 挑战生成、头部解析、回执头（已发布 `@keelcodes/x402-gate@0.1.4`） |
| `projects/data/collector/src/routes/marketRoutes.ts` | 试点挂载 `price` / `token-info` |
| `projects/data/dc/src/routes/data.ts` | 试点挂载 `events` / `raw-receipt`（LightRAG 不按次） |
| `projects/web/modules/core/02-ui.js` | 替换自定义签名为标准客户端 |

---

## 6. 与定价的衔接

| 接口 | 建议单价（USDC） | 说明 |
|---|---|---|
| `GET /v1/data/market/price` | 0.002 | gas 占比可接受（Base） |
| `GET /v1/data/market/token-info` | 0.003 | 缓存友好 |
| `POST /v1/data/lightrag/query` | **不开放按次** | 只卖额度包（A7.9.4），`rag-gate` 保持关闭 |
| `POST /v1/wallet/chain/{chain}` | 不开放单次 | 只卖 credits（RPC 单价太低，gas 不划算） |

约束：**任何单次价格必须 ≥ 该链结算成本 + 毛利**（2026-10-30 口径：Base 最低 **$0.002**，约 1.3–1.7× 成本；BSC 只接 ≥$0.01；ETH 主网不开放按次），否则只能走 credits。

---

## 7. 兼容与迁移

| 阶段 | 动作 | 回滚 |
|---|---|---|
| P0 | 新增标准层，**默认关闭**（按接口 feature flag） | 关 flag |
| P1 | Market 两个接口 + DC / Quant 读接口开启，双轨并行 | 关 flag，旧路径不受影响 |
| P2 | 其余只读接口开启 | 同上 |
| P3 | 前端切换到标准客户端；旧自定义签名标记 deprecated | 前端回滚版本 |
| P4 | 两个版本后删除 `verify-only` 自定义结构（USDT 保留） | 保留代码分支 |

兼容原则：
- 同一接口可同时接受标准载荷与旧载荷（按载荷形状判定：`payload.txHash` = verifyOnly、`payload.authorization` = EIP-3009、`payload.permit2Authorization` = Permit2）
- 旧前端不改也能继续用，直到 P3
- 入账幂等键：`network + tx_hash`；标准模式下 `settle` 返回的 tx 即为幂等键

---

## 8. 安全清单

- [ ] 验签必须校验：`payTo`、`asset`、`amount ≥ price`、`network`、`validBefore > now`、`validAfter ≤ now`
- [ ] nonce 单次使用，唯一约束 + 状态机
- [ ] challenge 生成接口限流（防被打爆）
- [ ] 结算热钱包余额与 gas 告警
- [ ] `settle` 仅接受服务内调用（中间件 → facilitator 用内部 token）
- [ ] 重放：同一 `PAYMENT-SIGNATURE` 第二次请求直接 409
- [ ] 资源绑定：载荷/挑战绑定 `resource.url`，防止低价接口的签名用于高价接口
- [ ] 日志脱敏：不记录完整签名与私钥

---

## 9. 分阶段与验收

| 阶段 | 交付 | 验收 |
|---|---|---|
| P0 协议层 | `x402-exact.ts` + `/settle` + `/supported` | 本地用官方 SDK 完成一次 Base 测试网支付 |
| P1 试点（已完成） | Market `price` / `token-info` + DC / Quant 读接口 | 无 key 的 agent 端到端跑通，gas 成本 < 单价的 20%（B15.5 真广播已验证；LightRAG 不按次） |
| P2 铺开 | 其余只读接口 + Solana USDC | 两个链各 10 笔真实收款，对账零差异 |
| P3 前端 | 官网/控制台切标准客户端 | 旧自定义签名无调用量后下线 |
| P4 发现 | MCP Server + 目录上架 | 目录可搜到，MCP 客户端可调用 |

---

## 10. 未决问题

1. ~~Solana SVM exact 的字段命名与 fee payer 约定~~ → **已核对（2026-11-01，B0.5）**：见 §3.4；现有实现不兼容标准，需按 §3.4 末尾清单改造（随 B2.2）
2. ~~是否在 P2 就启用 batch settlement~~ → **已决（2026-11-01，B0.4）：暂不启用**，按次下限维持 $0.002
3. ~~`payTo` 是否继续复用现有 `0x5682…fa0b3`~~ → **已定案（2026-10-30）**：x402 收款统一用 `0x91a2e532e423bbeee652ee3173fe14bc1196dfad`（三链同址），原平台钱包 `0x5682…fa0b3` 当时保留 MPC / AA / paymaster 手续费角色；**2026-11-01 已全部收敛**到同一地址（`MPC_PLATFORM_ADDRESS` / `AA_PLATFORM_ADDRESS` / 链上 `feeCollector`），`0x5682…fa0b3` 不再承担任何收款角色
4. ~~USDT 是否引入 Permit2~~ → **已定案（B0.3/B10）**：引入。标准轨 `exact` 支持 `assetTransferMethod: 'permit2'`，BSC USDT/USDC、Ethereum/Base USDT 均走此轨
5. 是否对外宣传"自建 facilitator"（可作为可信度卖点，也意味着 SLA 承诺）
