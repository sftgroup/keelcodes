# Keel API 接入文档（REST）

> 版本 `v2.0.0-20261019` ｜ 最后更新 2026-10-19 ｜ 仓库：[sftgroup/infraX](https://github.com/sftgroup/infraX)
>
> 本文面向 **B 端接线**，覆盖 REST 入口、鉴权、四模块端点、端到端样例与错误处理。
> 相关文档：
> - SDK（TypeScript）：[SDK_INTEGRATION.md](./SDK_INTEGRATION.md)
> - MCP（AI Agent）：[MCP_USAGE.md](./MCP_USAGE.md)
> - 端点权威映射：[KEEL_ENDPOINTS.md](./KEEL_ENDPOINTS.md)
> - 契约基线：[KEEL_CONTRACT_V1.md](./KEEL_CONTRACT_V1.md)
>
> **旧前缀已全部下线（2026-10-16）**：`/api/v2/*`、`/api/vault`、`/api/dex`、无前缀数据面（`/bars`、`/ticker`、`/factors`、`/payments` 等）在服务侧与网关侧均已撤除。对外统一为 canonical `/v1/<module>/<action>`，`module ∈ payment | wallet | data | account`。迁移对照见 [§9](#9-旧前缀迁移对照)。

---

## 0. 一分钟接入

```bash
export KEEL_BASE=https://keel.codes
export KEEL_API_KEY=sk_data_xxxxxxxx   # 由 POST /v1/account/apikey 签发

# 取 BTC/USDT 日线
curl -s "$KEEL_BASE/v1/data/bars?symbol=BTC%2FUSDT&timeframe=1d&limit=3" \
  -H "Authorization: Bearer $KEEL_API_KEY"
```

```json
{
  "symbol": "BTC/USDT",
  "bars": [
    { "ts": 1760832000000, "open": 111230.5, "high": 112004.1, "low": 110880.0, "close": 111640.2, "volume": 1832.44 }
  ]
}
```

> 响应为**裸业务 JSON**（payment / data-service 业务面）；WAAS / MPC / Vault / aa-relay / data 自助面返回 `{code, message, data}` 信封。详见 [§4](#4-响应格式与错误)。

---

## 1. 三种接入方式

| 方式 | 适用场景 | 协议 | 文档 |
|---|---|---|---|
| **REST API** | 后端服务、移动端、任意语言 | HTTPS + JSON | 本文 |
| **MCP Server** | Claude / Cursor / OpenClaw 等 AI Agent | JSON-RPC over HTTP | [MCP_USAGE.md](./MCP_USAGE.md) |
| **JS SDK** | Node.js / 前端 | TypeScript（`@keelcodes/sdk@2.5.0`） | [SDK_INTEGRATION.md](./SDK_INTEGRATION.md) |

三者共用同一套后端能力与鉴权模型；SDK 只是 REST 的薄封装，MCP 是对同一批 action 的工具化暴露。

```
              ┌──────────────────────────────┐
   REST ──────┤                              │
   MCP  ──────┤   https://keel.codes (网关)   ├── payment  :9132
   SDK  ──────┤                              ├── wallet   :9109 / :9104 / :9107 / :9131 / :9130
              └──────────────────────────────┴── data     :9112 / :9102 / :9101 / :9120
                                                 account  :9109
```

---

## 2. 入口与环境

### 2.1 公网入口

| 入口 | 地址 | 说明 |
|---|---|---|
| **统一网关（推荐）** | `https://keel.codes` | 全部 canonical `/v1/<module>/*`、`/mcp/*`、`/aa-relay/*`，以及同域 RPC（`/v1/rpc/:chain`）；另保留 `/api/rag/*` 兼容前缀（`/api/data/*` 已于 2026-11-21 退役 410） |
| RPC 独立入口 | `https://rpc.keel.codes` | 与 `keel.codes` 的 `/v1/rpc/:chain` 等价，兼容客户既有 MetaMask / ethers / viem 配置 |

> **B 端只需记 `https://keel.codes`**。RPC URL 也可直接使用该域名。
>
> 旧域名（主域及其 `rpc-gw` / `sk` 子域）已于 2026-11-21 全部退役并返回 `410`，不做兼容。

### 2.2 服务与端口（内网）

| 端口 | 服务 | 承载的对外模块 |
|---|---|---|
| `:80` / `:443` | Web 网关（`projects/web/server.js`） | 全量 `/v1/*` 鉴权与分流 |
| `:9132` | payments | `payment` |
| `:9109` | WAAS | `wallet`（托管钱包）、`account` |
| `:9104` | MPC | `wallet/mpc`（旧 `payment/plans`、`payment/ledger-balance` 已于 2027-03-31 退役，网关 410） |
| `:9107` | Vault | `wallet/safe` |
| `:9131` | aa-relay | `wallet/session` |
| `:9130` | chain-rpc | `wallet/chain`、`/v1/rpc/*`、`/v1/ws` |
| `:9112` | data-service | `data`（行情 / 因子 / 图谱 / 预测 / RAG） |
| `:9102` | DC | `data`（链上事件 / 统计 / 订阅） |
| `:9101` | Collector | `data/market`（DEX 行情 / 监控） |
| `:9120` | ml-service | `data/predictions/*`、`data/factor-factory/*` |
| `:3008` | keel-mcp | `/mcp/message`（149 tools） |

### 2.3 网关分流规则

```
# /v1/payment/{plans,ledger-balance} 已于 2027-03-31 退役：网关直接回 410（不再分流至 :9104）
/v1/payment/*                                   → :9132 (payments)
/v1/wallet/safe/*                               → :9107 (Vault)
/v1/wallet/session/*                            → :9131 (aa-relay)
/v1/bundler/*                                   → :9131 (aa-relay，标准 ERC-4337 Bundler RPC)
/v1/wallet/chain/*                              → :9130 (chain-rpc)
/v1/wallet/sign, /v1/wallet/mpc/*               → :9104 (MPC)
/v1/wallet/*                                    → :9109 (WAAS)
/v1/data/market*, /v1/data/market-subscription* → :9101 (Collector)
/v1/data/events|stats|plans|chains|tokens|...    → :9102 (DC)
/v1/data/predictions/{tree_predictions,volatility,consensus,bolt,moirai,timesfm} → :9120
/v1/data/factor-factory/*                       → :9120
/v1/data/*                                      → :9112 (data-service)
/v1/account/*                                   → :9109 (WAAS)
/mcp/*                                          → :3008 (keel-mcp)
```

---

## 3. 鉴权

### 3.1 凭据类型

| 凭据 | 传递方式 | 适用面 | 获取方式 |
|---|---|---|---|
| **模块 Key** `sk_<module>_*` | `Authorization: Bearer sk_<module>_*` | `/v1/payment/*`、`/v1/wallet/*`、`/v1/data/*` | `POST /v1/account/apikey`（钱包签名） |
| **钱包签名** | `x-wallet-address` + `x-wallet-timestamp` + `x-wallet-signature` | `/v1/account/apikey*`、`/v1/account/tenant*`、`/v1/wallet/{create,import,send,sweep,...}`（WAAS 写面）、DC 订阅、`/v1/data/my-keys*`、`/v1/data/lightrag/*` | 客户端本地私钥签名 |
| **Service Key** | `X-Service-Key: <KEEL_SERVICE_KEY>` | `/v1/internal/*`、`POST /v1/account/apikey/verify` | **仅内部组件**，不对外分发 |
| **RPC Key** `cr_` | `X-API-Key` / `X-Rpc-Key` / `Authorization: Bearer` | `/v1/rpc/:chain`、`/v1/broadcast/:chain`、`/v1/ws`（读写同权） | 钱包签名 `POST /v1/data/my-keys`（`scope=rpc`） |
| **MCP Key** | `Authorization: Bearer` / `X-API-Key` / `X-Service-Key` | `/mcp/message` | `MCP_API_KEY` 白名单 |

### 3.2 模块 Key 签发（幂等）

```http
POST /v1/account/apikey
x-wallet-address: 0xabc...
x-wallet-timestamp: 1760832000000
x-wallet-signature: 0x...
Content-Type: application/json

{ "module": "data", "name": "prod-backend", "reference": "acme-data-key-1" }
```

- `module` ∈ `payment | wallet | data | account`。
- `reference` **必填**，≤100 字符，作为幂等键。
- **首次**：`201`
  ```json
  { "code": 0, "message": "Keel api key issued", "data": {
      "id": "key_...", "module": "data",
      "apiKey": "sk_data_...", "apiKeyMasked": "sk_data_****abcd", "reused": false } }
  ```
  明文 **仅此一次**返回，服务端只存 sha256。
- **同 `reference` 重放**：`200`
  ```json
  { "code": 0, "message": "Keel api key already issued (idempotent)", "data": {
      "id": "key_...", "module": "data",
      "apiKey": null, "apiKeyMasked": "sk_data_****abcd", "reused": true } }
  ```
- 租户由**签名钱包**自动解析，请求体无需 `tenantId`。
- 轮换：`POST /v1/account/apikey/rotate { "id": "key_..." }`
- 撤销：`POST /v1/account/apikey/revoke { "id": "key_..." }`
  - **参数变更（2026-10-19）**：入参是 key `id`，不是明文 `apiKey`；当前 SDK 与 MCP 已同步对齐，旧版 SDK/MCP 发送 `{ apiKey }` 会失败。
- 查询：`GET /v1/account/apikey`

### 3.3 钱包签名（EIP-191）

签名消息固定为 `Keel auth: <timestamp>`（旧前缀 `InfraX auth:` 过渡期内仍被接受），`timestamp` 为**毫秒 UTC**。

```ts
import { ethers } from 'ethers'

const wallet = new ethers.Wallet(process.env.PRIVATE_KEY!)
const ts = String(Date.now())
const signature = await wallet.signMessage(`Keel auth: ${ts}`)

const headers = {
  'x-wallet-address': wallet.address.toLowerCase(),
  'x-wallet-timestamp': ts,
  'x-wallet-signature': signature,
}
```

服务端规则（`projects/wallet/waas/middleware/auth.ts`）：
- `x-wallet-address` 必须**小写**且长度 ≥42。
- 时间戳与服务端偏差 > **24h** 拒绝。
- 同一地址签名验证成功后缓存 **24h**，期间可只带 `x-wallet-address`。
- SDK 侧签名头缓存 **1h**（`WALLET_TOKEN_TTL_MS`），到期自动重签。

### 3.4 网关闸门矩阵

| 请求路径 | 网关要求 | 客户端实际应携带 |
|---|---|---|
| `/v1/payment/*` | `Bearer sk_payment_*` | 仅 Bearer |
| `/v1/wallet/{mpc,safe,session,chain,sign}/*` | `Bearer sk_wallet_*` | 仅 Bearer（下游接受网关注入的 Service Key） |
| `/v1/wallet/{create,import,send,sweep,estimate-gas,custom-token,...}` | `Bearer sk_wallet_*` | **Bearer + `x-wallet-*` 签名头**（WAAS 写面） |
| `/v1/wallet/balance` | `Bearer sk_wallet_*` | **Bearer + `x-wallet-*`**（只读可用签名） |
| `/v1/data/*` | `Bearer sk_data_*` | 仅 Bearer |
| `/v1/account/apikey*`、`/v1/account/tenant*` | **豁免**（不走模块 Key） | 仅 `x-wallet-*` |
| `/v1/account/subscription*` | `Bearer sk_account_*` 或钱包签名 | Bearer 或 `x-wallet-*` |
| `/v1/account/{tenants,address,withdraw,sweep,...}` | `Bearer sk_account_*` | 仅 Bearer；`/tenants/:id/{tokens,hot-wallet}` 需 `x-api-key`（租户 Key） |
| `/v1/internal/*` | `X-Service-Key` | 不在公网使用 |
| `/mcp/message` | `MCP_API_KEY` 白名单 | Bearer / X-API-Key / X-Service-Key |

> 网关校验通过后会**删除**客户端的 `Authorization` 并以下游 Service Key 转发；因此 `/v1/wallet/*` 的 WAAS 写面必须由客户端自行补齐钱包签名头。

### 3.5 Key → 模块校验

- 网关取 `Authorization: Bearer`，调用 WAAS 内部端点 `POST /v1/account/apikey/verify`（带 `X-Service-Key`）解析 key → module。
- 缓存：正向 **60s**、负向 **5s**。
- key 无效 → `401 {"code":"UNAUTHORIZED","message":"invalid api key"}`
- 跨模块使用 → `403 {"code":"FORBIDDEN","message":"key not subscribed to this module"}`
- 网关未配置 `KEEL_SERVICE_KEY` → **fail-closed**，全部 `401`。

### 3.6 幂等键 `reference`

| 场景 | 端点 | 行为 |
|---|---|---|
| 签发 Key | `POST /v1/account/apikey` | `reference` 必填；同值返回 `200 reused:true` |
| 建钱包 | `POST /v1/wallet/create` | 同 `reference` 返回既有钱包 |
| 转账 | `POST /v1/wallet/send` | 同 `reference` 不重复广播 |
| 收费 / 付款 | `POST /v1/payment/{charge,pay}` | 同 `reference` 不重复记账 |
| 订阅 | `POST /v1/account/subscription` | 同 `reference` 返回既有订阅 |

> 建议：`reference` 使用业务单号（如 `order-20261019-0001`），全局唯一、可重放。

---

## 4. 响应格式与错误

### 4.1 两种响应形态

| 面 | 形态 | 示例端点 |
|---|---|---|
| **payment 引擎** | 裸业务 JSON | `/v1/payment/charge`、`/v1/payment/orders`、`/v1/payment/x402/verify` |
| **data-service 业务面** | 裸业务 JSON | `/v1/data/bars`、`/v1/data/tickers`、`/v1/data/factors`、`/v1/data/factors/graph` |
| **data-service 信封（可选）** | `{code,message,data}` | 加 `?envelope=1` 或 `X-Envelope: 1` |
| **WAAS / MPC / Vault / aa-relay** | `{code,message,data}` | `/v1/wallet/*`、`/v1/account/*` |
| **data 自助面** | `{code,message,data}` | `/v1/data/my-keys*`、`/v1/data/lightrag/*`、DC 订阅面 |
| **Collector 行情面** | 裸行情 JSON / 上游原生结构 | `/v1/data/market/*` |
| **Chain RPC** | 标准 JSON-RPC 或信封 | `/v1/rpc/:chain` |
| **AA Bundler** | 标准 JSON-RPC 2.0 | `/v1/bundler/:chain` |

> **data-service 信封默认关闭**：只有显式 `?envelope=1` / `X-Envelope: 1` 才包装，2xx 才包装，错误响应不包装（`projects/shared/envelope.py`）。

### 4.2 信封结构

```json
{ "code": 0, "message": "success", "data": { } }
```

- `code = 0` 表示成功。
- 错误信封：`{ "code": "INVALID_INPUT", "message": "module is required" }`（字符串错误码 + 人类可读消息，可能不含 `data`）。

### 4.3 HTTP 状态码

| 状态 | 含义 | 典型 `code` |
|---|---|---|
| `200` | 成功 | — |
| `201` | 已创建（首次签发 Key、创建意图、订阅） | — |
| `202` | 已受理，等待链上确认 | `PENDING` |
| `400` | 参数缺失 / 非法 | `INVALID_INPUT` |
| `401` | 未鉴权 / Key 无效 / 签名过期 | `UNAUTHORIZED` |
| `402` | 需要支付（x402 / 按次计费） | `PAYMENT_REQUIRED` |
| `403` | 跨模块 Key / 无权限 | `FORBIDDEN` |
| `404` | 资源不存在 / 方法不存在 | `NOT_FOUND` |
| `405` | 方法不允许（如 MCP 非 POST） | `METHOD_NOT_ALLOWED` |
| `409` | 冲突 / 已结算 / 状态机非法迁移 | `CONFLICT`、`NOT_CONFIGURED` |
| `422` | 语义校验失败 | `UNPROCESSABLE` |
| `429` | 触发限流 / 配额 | `RATE_LIMITED` |
| `502` | 上游不可达 | `BAD_GATEWAY` |
| `503` | 服务未配置 / 超限 | `NOT_CONFIGURED` |

### 4.4 x402 402 响应

按次计费接口在未持有有效 Key 或配额耗尽时返回 `402`，并带 `X-Payment-*` 头：

```
X-Payment-Order-Id: ord_...
X-Payment-Resource: /v1/data/...
X-Payment-Amount: 1000
X-Payment-Network: base
X-Payment-PayTo: 0x...
X-Payment-Verify-Url: /v1/payment/x402/verify
```

支付后提交 `paymentPayload` 到校验端点，再回放原请求并携带 `X-Payment-Order-Id` 放行。

---

## 5. 端点总览（canonical）

> 以下路径均相对 `https://keel.codes`。除特别注明外均需对应模块的 `Bearer sk_<module>_*`。

### 5.1 payment — 通用支付引擎

承载服务：`:9132`（旧 `/v1/payment/plans`、`/v1/payment/ledger-balance` 已于 2027-03-31 退役，网关回 `410 Gone`；价目/余额改由 B1 `:9134` 承载）。

#### 核心收付

| 方法 | 端点 | 说明 |
|---|---|---|
| `POST` | `/v1/payment/charge` | 发起收费（按 `method` 内部路由 `x402/a2a/batch/invite`） |
| `POST` | `/v1/payment/pay` | 主动付费（账本内转账） |
| `GET` | `/v1/payment/balance?address=&asset=` | 账本余额 |
| `GET` | `/v1/payment/orders?limit=&offset=&status=&subscriber=` | 交易记录 |
| `POST` | `/v1/payment/orders/:paymentId/status` | 更新/查询支付意图状态 |
| `GET` | `/v1/payment/settlement/:reference` | 按幂等键核验单笔结算 |
| `POST` | `/v1/payment/access` | 访问判定 / 按次扣费 |
| `GET` | `/v1/payment/capabilities` | 引擎能力探测（batch/invite/transfer/period…） |
| `GET` | `/v1/payment/info?chain=` | 通道发现：启用的 rail、收款钱包、价格、托管 |
| `GET` | `/v1/payment/price?chain=&planId=` | 链上套餐定价 |
| `GET` | `/v1/payment/chain-info/:chain` | 链配置（chainId / SubscriptionManager） |
| `GET` | `/v1/payment/subscription/:chain/:subscriber/:resourceId` | 链上订阅状态 |
| `GET` | `/v1/payment/subscription-detail/:chain/:subscriber/:resourceId` | 订阅详情（token / 金额 / 周期 / 试用） |
| ~~`GET`~~ | ~~`/v1/payment/plans`~~ | 已退役（2027-03-31，网关 `410 Gone`；后继 B1 `GET /v1/billing/catalog?kind=pack`） |
| ~~`POST`~~ | ~~`/v1/payment/ledger-balance`~~ | 已退役（2027-03-31，网关 `410 Gone`；后继 B1 `GET /v1/billing/balance`） |

`charge` 请求体：

```json
{
  "payer": "0x...",
  "amountWei": "1000000",
  "method": "x402",
  "asset": "USDC",
  "chain": "base",
  "reference": "order-20261019-0001",
  "metadata": { "sku": "pro-monthly" }
}
```

响应（裸 JSON）：

```json
{ "reference": "order-20261019-0001", "payTo": "0x...", "priceWei": "1000000", "network": "base" }
```

#### a2a（两阶段链上意图）

| 方法 | 端点 | 说明 |
|---|---|---|
| `POST` | `/v1/payment/a2a` | 创建意图（`settlementMode: collector \| direct`） |
| `POST` | `/v1/payment/a2a/settle` | 通用结算（`mode: tx \| balance`） |
| `POST` | `/v1/payment/a2a/:paymentId/settle` | direct 意图结算（按 payer/payee/asset/精确金额核验；未终局 `202`） |
| `POST` | `/v1/payment/a2a/:paymentId/cancel` | 取消未结算 direct 意图（幂等） |

#### batch（一付款人对多收款人）

| 方法 | 端点 | 说明 |
|---|---|---|
| `POST` | `/v1/payment/batch` | 创建批量收款意图 |
| `POST` | `/v1/payment/batch/settle` | 结算单笔 item（提交 txHash） |
| `GET` | `/v1/payment/batch?batchId=` | 查询 batch |
| `POST` | `/v1/payment/batch/cancel` | 取消未支付 items |

#### invites（账单邀请）

| 方法 | 端点 | 说明 |
|---|---|---|
| `POST` | `/v1/payment/invites` | 创建邀请（payer → payee） |
| `GET` | `/v1/payment/invites?address=&role=payer\|payee` | 列出邀请 |
| `GET` | `/v1/payment/invites/:inviteId` | 邀请详情 |
| `POST` | `/v1/payment/invites/:inviteId/cancel` | 取消未结算邀请 |
| `POST` | `/v1/payment/invites/:inviteId/settle` | 链上结算（提交 payer txHash） |
| `POST` | `/v1/payment/invites/:inviteId/pay` | 账本余额支付 |

#### transfers（账本内转账）

| 方法 | 端点 | 说明 |
|---|---|---|
| `POST` | `/v1/payment/transfers` | 发起转账 |
| `POST` | `/v1/payment/transfers/:transferId/confirm` | 确认并原子执行 |
| `GET` | `/v1/payment/transfers?address=&role=from\|to` | 列出转账 |
| `GET` | `/v1/payment/transfers/:transferId` | 详情 |
| `GET` | `/v1/payment/transfers/by-reference/:reference` | 按业务幂等键查询 |
| `GET` | `/v1/payment/transfers/sum?address=&role=&referencePrefix=&asset=` | 按 reference 前缀汇总已执行金额（跨重启日预算核算） |
| `POST` | `/v1/payment/transfers/:transferId/cancel` | 取消未执行转账 |

#### x402 / 周期 / 托管

| 方法 | 端点 | 说明 |
|---|---|---|
| `GET` | `/v1/payment/x402/supported` | 声明 `kinds`（scheme / network） |
| `POST` | `/v1/payment/x402/verify` | 校验 v2 凭证；body `{x402Version:2, paymentPayload, paymentRequirements?}` |
| `POST` | `/v1/payment/period/charge` | 订阅周期扣费 |
| `GET` | `/v1/payment/period/authorization` | 周期授权查询 |
| `POST` | `/v1/payment/escrow/charge` | 托管扣费（`(chain, kind, ref)` 应用层幂等；重放不重发交易） |
| `POST` | `/v1/payment/escrow/refund` | 托管退款（同上，重试务必复用同一 `ref`） |
| `POST` | `/v1/payment/solana/verify` | Solana 交易校验 |
| `GET` | `/v1/payment/escrow/balance` | 托管余额 |
| `GET` | `/v1/payment/escrow/info` | 托管配置 |
| `GET` | `/v1/payment/escrow/relayer-status` | relayer 状态 |

### 5.2 wallet — 钱包

#### WAAS 托管钱包（`:9109`）

> 写面需 `x-wallet-*` 钱包签名；网关另需 `Bearer sk_wallet_*`。

| 方法 | 端点 | 说明 |
|---|---|---|
| `POST` | `/v1/wallet/create` | 创建托管钱包（`{type, chain?, reference?}`） |
| `POST` | `/v1/wallet/import` | 导入钱包（`{type, seed?, privateKey?}`） |
| `GET` | `/v1/wallet/balance?address=&chain=&token=` | 余额（多链聚合） |
| `POST` | `/v1/wallet/send` | 发送交易（`{walletId,to,amount,chain,tokenAddress?,reference?}`） |
| `POST` | `/v1/wallet/estimate-gas` | 估算 Gas |
| `POST` | `/v1/wallet/sweep` | 归集原生余额 |
| `GET` | `/v1/wallet/status/:txHash` | 交易状态 |
| `POST` | `/v1/wallet/rpc` | 钱包级 RPC 代理 |
| `GET` | `/v1/wallet/address` | 查询当前用户地址 |
| `GET` | `/v1/wallet/transactions` | 交易历史 |
| `GET` | `/v1/wallet/token-info` | 代币元数据 |
| `GET` | `/v1/wallet/token-balance` | 单代币余额 |
| `GET` | `/v1/wallet/nfts` | NFT 列表 |
| `GET` | `/v1/wallet/custom-tokens` | 自定义代币列表 |
| `POST` | `/v1/wallet/custom-token` | 添加自定义代币 |
| `DELETE` | `/v1/wallet/custom-token/:token_address` | 删除自定义代币 |
| `GET` | `/v1/wallet/:chainId` | 单链钱包信息 |
| `POST` | `/v1/wallet/batch` | 批量转账（需 admin） |
| `GET` | `/v1/wallet/batch/:batchId/progress` | 批量进度 |
| `GET` | `/v1/wallet/pending` | 待确认交易 |

#### MPC（email 分片钱包，`:9104`）

| 方法 | 端点 | 说明 |
|---|---|---|
| `POST` | `/v1/wallet/mpc/send-code` | 发送邮箱验证码 |
| `POST` | `/v1/wallet/mpc/register` | 注册（`{email, code, curve?}`；`curve='ed25519'` 建 Solana 钱包。**不支持导入已有私钥**，传 `seed` → 400） |
| `POST` | `/v1/wallet/mpc/recover` | 恢复 |
| `GET` | `/v1/wallet/mpc/status?email=` | 注册状态 |
| `GET` | `/v1/wallet/mpc/wallets?email=` | 钱包列表 |
| `POST` | `/v1/wallet/mpc/session/unlock` | 解锁 → session token（30min） |
| `POST` | `/v1/wallet/mpc/session/lock` | 锁定 |
| `GET` | `/v1/wallet/mpc/session/status?token=` | 会话状态 |
| `POST` | `/v1/wallet/mpc/balance` | 余额（`{token, chain?, tokenAddress?}`） |
| `POST` | `/v1/wallet/mpc/sign-message` | EIP-191 |
| `POST` | `/v1/wallet/mpc/sign-typed-data` | EIP-712 |
| `POST` | `/v1/wallet/mpc/send-transaction` | 转账 |
| `POST` | `/v1/wallet/mpc/contract-read` | 合约只读 |
| `POST` | `/v1/wallet/mpc/contract-write` | 合约写 |
| `POST` | `/v1/wallet/mpc/gas-estimate` | Gas 估算 |
| `POST` | `/v1/wallet/mpc/solana/sign` | Solana 签名（`{token, message}`，`message` 为交易 message **原文** hex；返回 64B `R‖z`，无 `0x`/无 `v`） |
| `POST` | `/v1/wallet/mpc/solana/send-transaction` | 广播**已签名** Solana 交易（`{token, transaction}`，base64） |
| `POST` | `/v1/wallet/sign` | 统一签名（消息 / typedData / digest） |

#### Safe 多签（Vault，`:9107`）

| 方法 | 端点 | 说明 |
|---|---|---|
| `GET` | `/v1/wallet/safe/dashboard` | 总览（Safe 数 / 待签 / 风控规则） |
| `GET` | `/v1/wallet/safe/list?userId=` | 列表 |
| `GET` | `/v1/wallet/safe/:address` | 详情（含交易历史） |
| `POST` | `/v1/wallet/safe/create` | 创建并部署（`{chainId, owners, threshold, name?}`） |
| `POST` | `/v1/wallet/safe/propose` | 提案 |
| `POST` | `/v1/wallet/safe/confirm` | 确认签名 |
| `GET` | `/v1/wallet/safe/:address/exec-payload` | 发自付 gas 执行载荷（calldata） |
| `POST` | `/v1/wallet/safe/:address/executed` | 自付 gas 上链后回执核销 |
| `PUT` | `/v1/wallet/safe/:address/owners` | 更新 owner / 阈值 |
| `POST` | `/v1/wallet/safe/retry` | 重试待部署 |
| `POST` | `/v1/wallet/safe/sync` | 同步链上状态 |
| `GET` | `/v1/wallet/safe/status?walletAddress=` | Safe 状态 |
| `POST` | `/v1/wallet/safe/risk/check` | 单笔风控检查 |

#### AA 会话（aa-relay，`:9131`）

| 方法 | 端点 | 说明 |
|---|---|---|
| `POST` | `/v1/wallet/session/create` | 创建会话；必带 `issuedAt` + `ownerSignature`（EIP-191 owner 授权，5 分钟有效）；权限用 `permissions`+`validUntil` 或 `template`（`agent-default`）；可选 `signer`（客户自持 session key，relay 不生成/不落库私钥） |
| `GET` | `/v1/wallet/session/template` | 限额模板发现（`?chain=&name=agent-default`）：返回 token/decimals/limits/permissions/validUntil 与是否强制 owner 签名 |
| `POST` | `/v1/wallet/session/revoke` | 撤销会话 |
| `POST` | `/v1/wallet/session/execute` | 执行会话 |
| `GET` | `/v1/wallet/session/health` | 健康检查 |
| `POST` | `/v1/wallet/session/derive` | 派生账户 |
| `GET` | `/v1/wallet/session/plans` | 套餐 |
| `POST` | `/v1/wallet/session/ledger-balance` | 账本余额 |
| `GET` | `/v1/wallet/session/paymaster/info` | Paymaster 发现：`chainIds` / `paymaster` / `signer` + 调用方有效额度（`maxCostWeiByChain`、`perSenderPerDay`、`maxTtlSec`）；命中租户策略时带 `policy` |
| `POST` | `/v1/wallet/session/paymaster/voucher` | 申请首笔 `approve` 的赞助 voucher（body：`sender` / `callData` / `maxCost` / `chainId` / `gas{6 个 gas 字段}` / `validUntil?`；返回 `paymasterData` 213B） |
| `POST` | `/v1/wallet/session/solana/account/derive` | Solana 派生账户 |
| `POST` | `/v1/wallet/session/solana/account/create` | 创建 Smart Account |
| `POST` | `/v1/wallet/session/solana/session/policy` | 安装策略 |
| `POST` | `/v1/wallet/session/solana/session/policy/execute` | 执行策略 |
| `POST` | `/v1/wallet/session/solana/session/policy/create-transaction` | 创建策略交易 |
| `POST` | `/v1/wallet/session/solana/session/policy/execute-transaction` | 执行策略交易 |
| `POST` | `/v1/wallet/session/solana/session/policy/remove` | 删除策略 |
| `POST` | `/v1/wallet/session/solana/session/policy/execute-payload` | 同步执行策略 |
| `POST` | `/v1/wallet/session/solana/session/policy/close-transaction` | 关闭策略交易 |
| `POST` | `/v1/wallet/session/solana/session/proposal` | 创建提案 |
| `POST` | `/v1/wallet/session/solana/session/proposal/approve` | 审批提案 |
| `POST` | `/v1/wallet/session/solana/session/execute` | 执行会话 |
| `POST` | `/v1/wallet/session/solana/session/remove-signer` | 移除签名人 |
| `POST` | `/v1/wallet/session/solana/settings/close` | 关闭 settings |
| `POST` | `/v1/wallet/session/solana/submit` | 广播已签名交易 |

> **标准 Bundler RPC**：`POST /v1/bundler/:chain`（JSON-RPC 2.0，`eth_sendUserOperation` / `eth_estimateUserOperationGas` / `eth_getUserOperationReceipt` / `eth_getUserOperationByHash` / `eth_chainId` / `eth_supportedEntryPoints`），可直接作为 bundler URL 使用；鉴权同 wallet 模块（`sk_wallet_*`）。
>
> 客户端自签 session UserOp / 组 x402 凭证使用 `@keelcodes/sdk/aa` 子路径（见 §8）；Paymaster 发现用 `wallet.session.paymaster.info()` / `.voucher()`。
>
> **voucher 语义**：只赞助首笔 `approve(paymaster, amount)`（`value` 必须 0），一次性；`chainId` 三链任选（缺省 `chainIds[0]`），未开通链返回 `400 ... not supported`，超出额度返回 `400 ... exceeds cap`，当日次数用尽返回 `429 RATE_LIMITED`。**签发前三道闸**：`preVerificationGas + verificationGasLimit` ≤ 1,000,000、`maxFeePerGas` ≤ 链上 gasPrice × 3、`sender` 必须已部署（`eth_getCode` 非空）；`gas` 六个字段为必填。额度由部署级配置 + 按租户策略收敛，计数按「租户 + 地址」存 Postgres（多实例共享、重启不重置），每链另有跨 sender 日预算。详见 [PAYMASTER_RUNBOOK.md](./PAYMASTER_RUNBOOK.md)、[SDK_INTEGRATION.md](./SDK_INTEGRATION.md#paymaster--voucher零-native-首笔三链)。

#### Chain RPC（`:9130`）

> 公网 URL 在 `rpc.keel.codes`（**推荐，RPC 独立入口；Cloudflare 代理，当前单源 108，双源容灾启用后由服务端切换**）与 `keel.codes`（同域入口，仅回源 108）保持一致（nginx rewrite 到 `/v1/wallet/chain/*`）。
>
> **前缀分工**：`/v1/rpc/:chain` 只读（读方法白名单，写方法 403）；`/v1/broadcast/:chain` 仅广播（`eth_sendRawTransaction` / Solana `sendTransaction`）；`/v1/jsonrpc/:chain` 读写通用（按方法自动分流）。迁移域名时三个前缀需一起替换。**拆分原因**：读白名单构成权限边界，且广播非幂等、不能重发/对冲；只能配单 URL 的客户端直接用 `/v1/jsonrpc`。详见 [services/chain-rpc.md §3.1](./services/chain-rpc.md)。

| 方法 | 端点 | 鉴权 | 说明 |
|---|---|---|---|
| `POST` | `/v1/rpc/:chain` | `cr_` | **只读** JSON-RPC 代理（读方法白名单，写方法 403）；body 含 `jsonrpc:"2.0"` 自动透传（ethers/viem 零改动）；batch ≤100 |
| `POST` | `/v1/broadcast/:chain` | `cr_` | **仅广播** `eth_sendRawTransaction`（EVM）/ `sendTransaction`（Solana） |
| `POST` | `/v1/jsonrpc/:chain` | `cr_` | 单 URL 标准 JSON-RPC（自动区分读/广播） |
| `WS` | `/v1/ws` | `cr_` | `eth_subscribe` / Solana `*Subscribe` |
| `GET` | `/v1/status` | `cr_` | 网关池状态 |

> 2026-11-08：`/v1/subscription/*`（plans / issue-key / checkout / payment-check / verify / usage）与 `rx_`/`bx_` 订阅键整体下线（404 / 401）；`cr_` 由 data 签发（`scope=rpc`，读写同权），同一钱包同时仅一把生效。
>
> 2026-11-12：WS 上游断线重连后，网关向受影响订阅下发 `keel_subscriptionGap` 通知（沿用本地 subId，连接不断）。**空窗内事件不补发**，客户端应按自己最后处理的块高/签名用 `eth_getLogs`（EVM）或 `getSignaturesForAddress`（Solana）回补后再续接实时流；消息格式与示例见 [services/chain-rpc.md §2](./services/chain-rpc.md)。

canonical 等价（SDK 使用）：`GET /v1/wallet/chain/status`、`GET /v1/wallet/chain/health`。

### 5.3 data — 数据

#### 行情 / 因子 / 图谱 / 预测（data-service `:9112`）

| 方法 | 端点 | 说明 |
|---|---|---|
| `GET` | `/v1/data/bars?symbol=&timeframe=&market_type=&start=&end=&limit=` | K 线 |
| `GET` | `/v1/data/ticker?symbol=` | 单符号最新行情 |
| `GET` | `/v1/data/tickers?symbols=&market_type=` | 多符号行情 |
| `GET` | `/v1/data/symbols?market=&limit=` | 交易符号列表 |
| `GET` | `/v1/data/symbols/search?keyword=&market=&limit=` | 符号搜索 |
| `GET` | `/v1/data/symbol/resolve?symbol=&market=` | 规范符号解析 |
| `GET` | `/v1/data/trading-calendar` | 交易日历 |
| `GET` | `/v1/data/policy/broker-market` | 各市场主交易场所 |
| `GET` | `/v1/data/factors?symbols=&category=` | 因子快照 |
| `GET` | `/v1/data/factors/catalog` | 因子目录 |
| `GET` | `/v1/data/factors/current` | 当前因子值 |
| `GET` | `/v1/data/factors/history?symbol=&factor=&start=&end=&limit=` | 因子历史 |
| `GET` | `/v1/data/factors/changes` | 因子变更 |
| `GET` | `/v1/data/factors/{factor_key}/evaluations` | 因子评估 |
| `GET` | `/v1/data/factors/crypto-derivatives` | 加密衍生指标 |
| `GET` | `/v1/data/factors/graph?symbol=&entity=` | 实体关系图 |
| `GET` | `/v1/data/factors/graph/entities` | 图谱实体 |
| `GET` | `/v1/data/factors/graph/edges` | 图谱边 |
| `GET` | `/v1/data/factors/graph/history` | 图谱历史 |
| `GET` | `/v1/data/factors/graph/history/coverage` | 图谱覆盖度 |
| `GET` | `/v1/data/predictions?model=bolt\|moirai\|timesfm&symbol=&start=&end=&limit=` | 单模型历史预测 |
| `GET` | `/v1/data/snapshots?type=&date=&limit=` | 快照（macro/onchain/defi_tvl/indices） |
| `GET` | `/v1/data/macro/history` | 宏观历史 |
| `GET` | `/v1/data/stats` | 数据服务统计 |
| `GET` | `/v1/data/stream` | SSE 数据流 |
| `POST` | `/v1/data/rag` | 检索增强（`{query, topK?}`） |
| `POST` | `/v1/data/rag/retrieve` | 同上（别名） |

#### 实时模型推理（ml-service `:9120`）

| 方法 | 端点 | 说明 |
|---|---|---|
| `GET` | `/v1/data/predictions/tree_predictions` | 树模型预测 |
| `GET` | `/v1/data/predictions/volatility` | 波动率 |
| `GET` | `/v1/data/predictions/consensus` | 多模型共识 |
| `GET` | `/v1/data/predictions/bolt` | Chronos-Bolt |
| `GET` | `/v1/data/predictions/moirai` | Moirai-2 |
| `GET` | `/v1/data/predictions/timesfm` | TimesFM |

#### 因子工厂（ml-service `:9120`）

| 方法 | 端点 | 说明 |
|---|---|---|
| `POST` | `/v1/data/factor-factory/start` | 创建挖掘任务（结构化偏好/约束/公式） |
| `POST` | `/v1/data/factor-factory/mine` | 以自然语言 `intent` 创建任务 |
| `GET` | `/v1/data/factor-factory/status?job_id=` | 任务状态（pool/eval/select/persist） |
| `GET` | `/v1/data/factor-factory/result?job_id=` | 任务结果 |
| `GET` | `/v1/data/factor-factory/list?limit=` | 最近任务 |
| `POST` | `/v1/data/factor-factory/cancel?job_id=` | 取消任务 |

#### DC 链上数据中心（`:9102`）

| 方法 | 端点 | 说明 |
|---|---|---|
| `GET` | `/v1/data/events?chain=&address=&contract=&event_type=&category=&from_block=&to_block=&limit=` | 链上事件 |
| `GET` | `/v1/data/event-categories` | 事件分类目录 |
| `GET` | `/v1/data/event-stats?chain=` | 分类聚合计数 |
| `GET` | `/v1/data/stats` | 事件总数 / 活跃链 |
| `GET` | `/v1/data/checkpoints?chain=` | 区块索引检查点 |
| `GET` | `/v1/data/tokens?chain=` | 代币列表 |
| `GET` | `/v1/data/chains` | 链列表 |
| `GET` | `/v1/data/balance` | 跨链余额 |
| `GET` | `/v1/data/raw-receipt` | 原始回执 |
| `GET` | `/v1/data/docs` | DC 自助文档 |
| `GET` | `/v1/data/plans` | 套餐目录（公开） |
| `POST` | `/v1/data/subscribe` | 订阅（`x-wallet-address`） |
| `POST` | `/v1/data/payment-check` | 轮询支付 |
| `POST` | `/v1/data/verify` | x402 确认 |
| `GET` | `/v1/data/usage` | 用量 |
| `GET` | `/v1/data/key` | 订阅 Key 查询 |
| `POST` | `/v1/data/payment-callback` | 支付回调（HMAC） |

#### DEX 行情（Collector `:9101`）

| 方法 | 端点 | 说明 |
|---|---|---|
| `GET` | `/v1/data/market/token-search?keyword=&chainIndex=&limit=` | 代币搜索 |
| `GET` | `/v1/data/market/token-info?chainIndex=&tokenAddress=` | 代币信息 |
| `GET` | `/v1/data/market/hot-tokens?chainIndex=&limit=` | 热门池（GeckoTerminal trending） |
| `GET` | `/v1/data/market/candles?chainIndex=&tokenAddress=&period=&limit=` | K 线（OHLCV） |
| `GET` | `/v1/data/market/price?chainIndex=&tokenAddress=` | 实时价 |
| `GET` | `/v1/data/market/tracked-tokens?chain=` | 监控列表 |
| `POST` | `/v1/data/market/tracked-tokens` | 加入监控 |
| `GET` | `/v1/data/market/custom-sigs?chain=` | 自定义事件签名 |
| `POST` | `/v1/data/market/custom-sigs` | 注册事件签名 |
| `GET` | `/v1/data/market/dex/hot-tokens?chain=&ranking=&limit=` | DEX 热榜 |
| `GET` | `/v1/data/market/dex/token?chain=&address=` | 单币画像 |
| `GET` | `/v1/data/market/dex/search?keyword=&chain=&limit=` | DEX 搜索 |
| `GET` | `/v1/data/market/dex/liquidity?chain=&address=` | 流动性 |

行情订阅面：

| 方法 | 端点 | 说明 |
|---|---|---|
| `GET` | `/v1/data/market-subscription/plans` | 套餐目录（公开） |
| `POST` | `/v1/data/market-subscription/checkout` | 订阅（`x-api-key`） |
| `POST` | `/v1/data/market-subscription/payment-check` | 轮询支付 |
| `POST` | `/v1/data/market-subscription/verify` | x402 确认 |
| `GET` | `/v1/data/market-subscription/usage` | 用量 |
| `POST` | `/v1/data/market-subscription/payment-callback` | 支付回调 |

#### 数据自助面（钱包签名）

| 方法 | 端点 | 说明 |
|---|---|---|
| `GET` | `/v1/data/my-keys` | 我的数据 Key |
| `POST` | `/v1/data/my-keys` | 创建 Key |
| `POST` | `/v1/data/my-keys/claim` | 认领一次性认领码 |
| `POST` | `/v1/data/my-keys/{key_id}/rotate` | 轮换 |
| `DELETE` | `/v1/data/my-keys/{key_id}` | 删除 |
| `GET` | `/v1/data/lightrag/keys` | LightRAG Key |
| `POST` | `/v1/data/lightrag/provision` | 开通 LightRAG |

### 5.4 account — 账户

#### 租户

| 方法 | 端点 | 鉴权 | 说明 |
|---|---|---|---|
| `POST` | `/v1/account/tenant` | 钱包签名 | 为当前钱包开通/获取租户（幂等，`200` 已存在 / `201` 新建） |
| `GET` | `/v1/account/tenant/:id` | 钱包签名 | 查询本人租户 |
| `GET` | `/v1/account/tenants/my` | `x-wallet-address` | 当前钱包租户 |
| `POST` | `/v1/account/tenants/activate` | `x-wallet-address` | 激活租户（`{planId?}`） |
| `POST` | `/v1/account/tenants` | admin | 创建租户 |
| `GET` | `/v1/account/tenants` | admin | 租户列表 |
| `GET` | `/v1/account/tenants/:id` | admin | 租户详情 |
| `PATCH` | `/v1/account/tenants/:id` | admin | 更新配置 |
| `DELETE` | `/v1/account/tenants/:id` | admin | 暂停租户 |

#### API Key

| 方法 | 端点 | 鉴权 | 说明 |
|---|---|---|---|
| `POST` | `/v1/account/apikey` | 钱包签名 | 签发模块 Key（`{module, name?, reference}`） |
| `GET` | `/v1/account/apikey` | 钱包签名 | 列出模块 Key |
| `POST` | `/v1/account/apikey/rotate` | 钱包签名 | 轮换（`{id}`） |
| `POST` | `/v1/account/apikey/revoke` | 钱包签名 | 撤销（`{id}`） |
| `GET` | `/v1/account/apikeys` | 钱包签名 | 租户 Key 列表（旧租户体系） |
| `POST` | `/v1/account/apikeys` | 钱包签名 | 创建租户 Key |
| `POST` | `/v1/account/apikeys/:id/rotate` | 钱包签名 | 轮换租户 Key |
| `DELETE` | `/v1/account/apikeys/:id` | 钱包签名 | 删除租户 Key |
| `POST` | `/v1/account/tenants/:tenantId/apikey` | `x-api-key` | 重生成租户 Key |
| `POST` | `/v1/account/tenants/:tenantId/apikey/rotate` | `x-api-key` | 轮换租户 Key |
| `DELETE` | `/v1/account/tenants/:tenantId/apikey` | `x-api-key` | 删除租户 Key |

#### 地址 / 提现 / 归集 / 热钱包

| 方法 | 端点 | 鉴权 | 说明 |
|---|---|---|---|
| `POST` | `/v1/account/address` | 钱包签名 | 分配存款地址 |
| `GET` | `/v1/account/address/:userId` | `x-api-key` | 地址详情 |
| `GET` | `/v1/account/addresses` | 钱包签名 | 地址列表 |
| `POST` | `/v1/account/withdraw` | 钱包签名 | 创建提现 |
| `GET` | `/v1/account/withdrawals` | — | 提现队列 |
| `POST` | `/v1/account/withdraw/:id/approve` | admin | 审批 |
| `POST` | `/v1/account/withdraw/:id/reject` | admin | 拒绝 |
| `POST` | `/v1/account/sweep` | `x-api-key` | 触发归集 |
| `GET` | `/v1/account/hot-wallet/balances` | `x-api-key` | 热钱包余额（真值） |
| `GET` | `/v1/account/balances` | `x-api-key` | 余额总览 |
| `GET` | `/v1/account/transactions` | `x-api-key` | 交易流水 |
| `POST` | `/v1/account/tenants/:tenantId/hot-wallet` | `x-api-key` | 生成热钱包 |
| `GET` | `/v1/account/tenants/:tenantId/tokens` | `x-api-key` | 租户代币列表 |
| `POST` | `/v1/account/tenants/:tenantId/tokens` | `x-api-key` | 添加租户代币 |

#### 订阅与计费

| 方法 | 端点 | 鉴权 | 说明 |
|---|---|---|---|
| `GET` | `/v1/account/subscription/plans` | 公开 | 套餐目录 |
| `GET` | `/v1/account/subscription/me` | 钱包签名 | 我的订阅 |
| `POST` | `/v1/account/subscription/subscribe` | 钱包签名 | 创建支付意图（`{planId, rail?, reference?}`） |
| `POST` | `/v1/account/subscription` | `sk_account_*` 或钱包签名 | Keel 契约订阅（`{module, planId, reference}`） |
| `GET` | `/v1/account/subscription?module=` | `sk_account_*` 或钱包签名 | 查询模块订阅状态 |
| `POST` | `/v1/account/subscription/check` | 钱包签名 | 轮询支付状态 |
| `POST` | `/v1/account/subscription/verify` | 钱包签名 | x402 确认（`{paymentSignature}`） |
| `POST` | `/v1/account/subscription/cancel` | `sk_account_*` 或钱包签名 | 取消（`{module}`） |
| `POST` | `/v1/account/subscription/payment-callback` | HMAC | 支付引擎回调 |

#### 账户安全

| 方法 | 端点 | 说明 |
|---|---|---|
| `POST` | `/v1/account/auth/login` | 登录 |
| `POST` | `/v1/account/auth/set-payment-password` | 设置支付密码 |
| `GET` | `/v1/account/auth/payment-password-status` | 支付密码状态 |
| `POST` | `/v1/account/auth/totp/setup` | TOTP 初始化 |
| `POST` | `/v1/account/auth/totp/enable` | 启用 TOTP |
| `POST` | `/v1/account/auth/totp/disable` | 关闭 TOTP |
| `GET` | `/v1/account/auth/totp/status` | TOTP 状态 |

---

## 6. 端到端样例

### 6.1 签发模块 Key（TypeScript）

```ts
import { ethers } from 'ethers'

const BASE = 'https://keel.codes'
const wallet = new ethers.Wallet(process.env.PRIVATE_KEY!)

async function walletHeaders() {
  const ts = String(Date.now())
  return {
    'x-wallet-address': wallet.address.toLowerCase(),
    'x-wallet-timestamp': ts,
    'x-wallet-signature': await wallet.signMessage(`Keel auth: ${ts}`),
  }
}

async function issueKey(module: 'payment' | 'wallet' | 'data' | 'account', reference: string) {
  const res = await fetch(`${BASE}/v1/account/apikey`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await walletHeaders()) },
    body: JSON.stringify({ module, name: 'backend', reference }),
  })
  const json = await res.json()
  if (!res.ok) throw new Error(`${res.status} ${JSON.stringify(json)}`)
  return json.data.apiKey as string | null   // reused=true 时为 null
}

const dataKey = await issueKey('data', 'acme-data-key-1')
```

### 6.2 行情查询（curl + TypeScript）

```bash
curl -s "https://keel.codes/v1/data/bars?symbol=BTC%2FUSDT&timeframe=1d&limit=100" \
  -H "Authorization: Bearer $KEEL_DATA_KEY"
```

```ts
const res = await fetch(`${BASE}/v1/data/bars?symbol=BTC%2FUSDT&timeframe=1d&limit=100`, {
  headers: { Authorization: `Bearer ${dataKey}` },
})
const { symbol, bars } = await res.json()
```

### 6.3 钱包余额与转账

```bash
# 余额（WAAS：需钱包签名）
curl -s "https://keel.codes/v1/wallet/balance?address=0xabc...&chain=base" \
  -H "Authorization: Bearer $KEEL_WALLET_KEY" \
  -H "x-wallet-address: 0xabc..." \
  -H "x-wallet-timestamp: $TS" \
  -H "x-wallet-signature: $SIG"

# 转账
curl -s -X POST "https://keel.codes/v1/wallet/send" \
  -H "Authorization: Bearer $KEEL_WALLET_KEY" \
  -H "x-wallet-address: 0xabc..." \
  -H "x-wallet-timestamp: $TS" \
  -H "x-wallet-signature: $SIG" \
  -H "Content-Type: application/json" \
  -d '{"walletId":"w_123","to":"0xdef...","amount":"0.01","chain":"base","reference":"pay-0001"}'
```

### 6.4 收费 → 核验

```bash
# 1) 发起收费
curl -s -X POST "https://keel.codes/v1/payment/charge" \
  -H "Authorization: Bearer $KEEL_PAYMENT_KEY" \
  -H "Content-Type: application/json" \
  -d '{"payer":"0xabc...","amountWei":"1000000","method":"x402","asset":"USDC","chain":"base","reference":"order-0001"}'
# → {"reference":"order-0001","payTo":"0x...","priceWei":"1000000","network":"base"}

# 2) 付款方完成链上支付后，按 reference 核验
curl -s "https://keel.codes/v1/payment/settlement/order-0001" \
  -H "Authorization: Bearer $KEEL_PAYMENT_KEY"
```

### 6.5 订阅

```bash
# 套餐目录（公开）
curl -s "https://keel.codes/v1/account/subscription/plans"

# 订阅（account key 或钱包签名）
curl -s -X POST "https://keel.codes/v1/account/subscription" \
  -H "Authorization: Bearer $KEEL_ACCOUNT_KEY" \
  -H "Content-Type: application/json" \
  -d '{"module":"data","planId":"pro","reference":"sub-0001"}'

# 查询状态
curl -s "https://keel.codes/v1/account/subscription?module=data" \
  -H "Authorization: Bearer $KEEL_ACCOUNT_KEY"
```

### 6.6 Chain RPC（ethers 零改动）

```ts
import { JsonRpcProvider } from 'ethers'

const provider = new JsonRpcProvider(
  'https://keel.codes/v1/rpc/base',
  undefined,
  { staticNetwork: true },
)
// 需要带 key 时：
// new JsonRpcProvider('https://keel.codes/v1/rpc/base?key=cr_...')
```

```bash
curl -s -X POST "https://keel.codes/v1/rpc/base" \
  -H "X-API-Key: $RPC_KEY" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}'
```

---

## 7. 接入自检清单

| # | 检查项 | 通过标准 |
|---|---|---|
| 1 | 域名 | 只使用 `https://keel.codes` |
| 2 | Key 前缀 | `sk_<module>_*` 与目标模块一致 |
| 3 | 跨模块 | 用 data key 调 `/v1/payment/*` 返回 `403` |
| 4 | 钱包签名 | 消息为 `Keel auth: <ms>`，地址小写 |
| 5 | WAAS 写面 | `/v1/wallet/send` 同时带 Bearer 与 `x-wallet-*` |
| 6 | 幂等 | 同 `reference` 重放不产生重复 Key / 钱包 / 扣款 |
| 7 | 响应解析 | payment/data 业务面按裸 JSON；wallet/account 按 `{code,message,data}` |
| 8 | 错误处理 | 非 2xx 读取 `code` 与 `message`，不要依赖 `code === 0` |
| 9 | 限流/配额 | `429` / `503` 有指数退避 |
| 10 | Key 轮换 | 轮换/撤销使用 `{id}`，不是 `{apiKey}` |

---

## 8. MCP 与 SDK 索引

| 能力 | REST | MCP Tool | SDK |
|---|---|---|---|
| K 线 | `GET /v1/data/bars` | `data_bars` | `keel.data.bars()` |
| 多符号行情 | `GET /v1/data/tickers` | `data_tickers` | `keel.data.tickers()` |
| 因子 | `GET /v1/data/factors` | `data_factors` | `keel.data.factors()` |
| 链上事件 | `GET /v1/data/events` | `data_events` | `keel.data.events()` |
| 预测 | `GET /v1/data/predictions` | `data_predictions` | `keel.data.predictions()` |
| RAG | `POST /v1/data/rag` | `data_rag` | `keel.data.rag()` |
| 余额 | `GET /v1/wallet/balance` | `wallet_balance` | `keel.wallet.balance()` |
| 发送交易 | `POST /v1/wallet/send` | `wallet_send` | `keel.wallet.send()` |
| MPC 注册 | `POST /v1/wallet/mpc/register` | `wallet_mpc_register` | `keel.wallet.mpc.register()` |
| Safe 创建 | `POST /v1/wallet/safe/create` | `wallet_safe_create` | `keel.wallet.safe.create()` |
| 发起收费 | `POST /v1/payment/charge` | `payment_charge` | `keel.payment.charge()` |
| x402 校验 | `POST /v1/payment/x402/verify` | `payment_verify` | `keel.payment.verifyPayment()` |
| 签发 Key | `POST /v1/account/apikey` | `account_apikey_create` | `keel.account.apikey.create()` |
| 订阅 | `POST /v1/account/subscription` | `account_subscription_subscribe` | `keel.account.subscription.subscribe()` |
| 充值地址 | `GET /v1/wallet/address` | — | `keel.wallet.address()` |
| 交易流水 | `GET /v1/wallet/transactions` | — | `keel.wallet.transactions()` |
| SSE 实时流 | `GET /v1/data/stream` | — | `keel.data.stream()` |
| 用户级数据 Key | `/v1/data/my-keys*` | — | `keel.data.myKeys.*` |
| 周期扣费 | `POST /v1/payment/period/charge` | — | `keel.payment.period.charge()` |
| 托管扣费/退款 | `/v1/payment/escrow/*` | — | `keel.payment.escrow.*` |
| 提现 | `POST /v1/account/withdraw` | — | `keel.account.withdraw()` |
| 租户余额 | `GET /v1/account/balances` | — | `keel.account.balances()` |
| AA 客户端（session UserOp / x402） | — | — | `@keelcodes/sdk/aa`：`keelChainConfig`、`buildKeelSessionUserOp`、`signX402WithSession`、`payX402WithSession`、`encodePaymentSignature`、`decodePaymentRequired` |
| Paymaster 发现 | — | — | `keel.wallet.session.paymaster.info()` / `.voucher()` |

> 自托管支付引擎：`@keelcodes/payments`（最新 `0.3.1`），用于贵方自行向终端客户收款；托管支付面仍走 `/v1/payment/*`。

> 工具全量清单（146 个）见 [MCP_USAGE.md §4](./MCP_USAGE.md)；SDK 方法签名与迁移见 [SDK_INTEGRATION.md](./SDK_INTEGRATION.md)。
> 上表未列出的 REST 端点，SDK 统一用 `keel.request(method, path, body?, headers?)` 直连。

---

## 9. 旧前缀迁移对照

> 旧前缀在**服务侧与网关侧均已删除**，以下映射仅用于迁移存量代码。

### 9.1 通用

| 旧路径 | 新路径 |
|---|---|
| `/api/v2/wallet/*`、`/api/v2/tx/*` | `/v1/wallet/*` |
| `/api/v2/payment/*` | `/v1/payment/*` |
| `/api/v2/data/*` | `/v1/data/*` |
| `/api/vault/*` | `/v1/wallet/safe/*` |
| `/api/dex/*` | `/v1/data/market/dex/*` |
| `/v1/session/*`、`/v1/userops*` | `/v1/wallet/session/*` |
| `/v1/account/derive` | `/v1/wallet/session/derive` |
| `/v1/plans`、`/v1/ledger-balance`（AA） | `/v1/wallet/session/{plans,ledger-balance}` |
| `/v1/solana/*` | `/v1/wallet/session/solana/*` |
| 无前缀 `/bars`、`/ticker`、`/factors`、`/graph`、`/rag` | `/v1/data/*` |
| 无前缀 `/payments/*` | `/v1/payment/*` |

### 9.2 数据面

| 旧路径 | 新路径 |
|---|---|
| `/api/v2/data/market/*`、`/api/v2/market/*` | `/v1/data/market/*` |
| `/api/v2/data/events` | `/v1/data/events` |
| `/api/v2/data/my-keys/*` | `/v1/data/my-keys/*` |
| `/api/v2/data/plans`、`/subscribe`、`/verify`、`/usage` | `/v1/data/{plans,subscribe,verify,usage}` |
| `/api/v2/market/verify`（x402） | `/v1/payment/x402/verify` |
| `/v1/market-rpc`、`/v1/market-ws` | 已下线；行情改用 `GET /v1/data/market/*` |

### 9.3 MCP 工具名

| 旧工具名 | 新工具名 |
|---|---|
| `dc_events` | `data_events` |
| `dc_stats`、`dc_checkpoints`、`dc_tokens`、`dc_chains` | `data_stats`、`data_checkpoints`、`data_tokens`、`data_chains` |
| `vault_create_safe` | `wallet_safe_create` |
| `vault_dashboard`、`vault_safes` | `wallet_safe_dashboard`、`wallet_safe_list` |
| `mpc_register`、`mpc_sign_message` | `wallet_mpc_register`、`wallet_mpc_sign_message` |
| `market_search`、`market_hot`、`market_candles` | `data_market_search`、`data_market_hot`、`data_market_candles` |
| `chain_rpc_read` | `wallet_chain` |
| `factor_start`、`factor_status` | `data_factor_start`、`data_factor_status` |
| `ml_predictions` | `data_predictions` |
| `payment_batch_create` 等 | 名称不变（统一 `payment_*` 前缀） |

### 9.4 SDK（1.0.0 → 2.x）

| 旧写法 | 新写法 |
|---|---|
| `new InfraX(...)` / 默认导出别名 | `new Keel({ baseUrl, apiKey })` |
| `ix.wallet.balance()` | `keel.wallet.balance()` |
| `infrax.vault.*` | `keel.wallet.safe.*` |
| `infrax.mpc.*` | `keel.wallet.mpc.*` |
| `infrax.chainRpc.*` | `keel.wallet.chainRpc.*` |
| `keel.payment.verify('0x...', 'sepolia')` | **方法已移除**，改用 `keel.payment.verifyPayment(paymentPayload, requirements?)` |
| `if (r.code === 0) { r.data }` | `try { await ... } catch (e) { isKeelApiError(e) }`（2xx 直接返回 body） |

### 9.5 SDK 2.1.0 → 2.1.1 / MCP 1.1.0 → 1.1.1（参数变更）

`apikey.revoke` 统一改为按 key **id** 撤销，与服务端 REST 契约一致。

| 客户端 | 旧参数 | 新参数 | 请求体 |
|---|---|---|---|
| SDK `account.apikey.revoke` | `apiKey` | **`id`** | `{ id }` |
| MCP `account_apikey_revoke` | `apiKey` | **`id`** | `{ id }` |

`id` 取自 `POST /v1/account/apikey` 响应的 `data.id`，或 `GET /v1/account/apikey` 列表。
REST 接口本身未变，仍是 `POST /v1/account/apikey/revoke { "id": "key_..." }`。

---

## 10. 支持的区块链

| 链 | 参数 | 状态 |
|---|---|---|
| Ethereum | `eth` / `ethereum` | 生产 |
| BSC | `bsc` | 生产 |
| Base | `base` | 生产 |
| Polygon | `polygon` | 生产 |
| Arbitrum | `arbitrum` | 生产 |
| Optimism | `optimism` | 生产 |
| XLayer | `xlayer` | 生产 |
| OXA Chain | `oxa` | 生产（仅 chain-rpc） |
| Solana | `solana` | 生产（chain-rpc 读写 + aa-relay Smart Account，**不代付**） |
| Sepolia | `sepolia` | **chain-rpc 已于 2026-11-16 下线**（仅 waas 沙箱等业务侧保留链名） |

> `GET https://rpc.keel.codes/health`（RPC 独立入口）返回 **9 条链**：`ethereum/bsc/base/oxa/solana/polygon/arbitrum/optimism/xlayer`（2026-11-21 实测，不含 sepolia）。

---

## 11. 附：最小 curl 自检

```bash
# 1) 健康与工具数
curl -s https://keel.codes/mcp/health
# → {"status":"ok","name":"keel","transport":"http","tools":146}

# 2) 系统状态（公开）
curl -s https://keel.codes/v1/system/status

# 3) 鉴权闸门（无 key 必须 401）
curl -s -o /dev/null -w "%{http_code}\n" https://keel.codes/v1/data/plans
curl -s -o /dev/null -w "%{http_code}\n" "https://keel.codes/v1/wallet/mpc/status?email=x@y.z"

# 4) 带 key 取数据
curl -s "https://keel.codes/v1/data/bars?symbol=BTC%2FUSDT&timeframe=1d&limit=1" \
  -H "Authorization: Bearer $KEEL_DATA_KEY"

# 5) 跨模块拒绝（data key 调 payment）
curl -s -o /dev/null -w "%{http_code}\n" https://keel.codes/v1/payment/orders \
  -H "Authorization: Bearer $KEEL_DATA_KEY"
# → 403
```

---

## 12. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-10-20 | **SDK 2.2.0**：`wallet.session.create` 类型化（`SessionCreateParams` / `SessionCreated`），支持可选 `signer`（客户自持 session key）；运行时向后兼容 |
| 2026-10-20 | 新增标准 ERC-4337 Bundler RPC `POST /v1/bundler/:chain`（JSON-RPC 2.0，6 方法，鉴权同 wallet 模块） |
| 2026-10-19 | **SDK 2.1.2**：修正 `apikey.create` 返回类型（信封 + `id`），`reference` 必填、`tenantId` 废弃；无运行时变更（见 §9.6） |
| 2026-10-19 | **参数变更**：`apikey.revoke` 由 `{ apiKey }` 改为 `{ id }`；SDK 2.1.1 / MCP 1.1.1 已对齐（见 §3.2、§9.5） |
| 2026-10-19 | 全量重写：canonical `/v1/<module>/*`、模块 Key + 钱包签名双模型、幂等键、四模块端点、端到端样例、旧前缀迁移；删除 `/api/v2/*`、`/api/dex/*`、`/v1/market-rpc` 历史内容 |
| 2026-10-16 | T1.2 旧前缀下线完成 |
| 2026-10-14 | T1.3 模块 Key 签发与网关校验上线 |
|