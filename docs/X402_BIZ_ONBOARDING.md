# x402 B 端接入指南（次数包 + 收款直达 payTo）

> 面向「有自己的 API / 数据服务，想按次收 USDC」的 B 端商户。
> 本文档是**可转交接入方**的标准集成文档：按 §0 四步、§4 代码、§5 checklist 即可自查。
> 适用版本：`@keelcodes/x402-gate@^0.1.4`（Solana `svm` 从 0.1.4 起）、`@x402/fetch@^2.29`、`viem@^2` · 更新：2026-11-11
>
> 关联：[X402_STANDARDIZATION.md](./X402_STANDARDIZATION.md)（协议实现）、[SDK_INTEGRATION.md](./SDK_INTEGRATION.md)（SDK 全量方法）、[X402_ACTORA_QUICKSTART.md](./X402_ACTORA_QUICKSTART.md)（一页版，可直接转交接入方）、[TASKLIST.md](archive/tasklists/TASKLIST.md)（上线记录）

---

## 0. 四步接入

| 步骤 | 做什么 | 关键结果 |
|---|---|---|
| 1 | **买次数包**：登录平台账号，选 500 / 2000 / 10000 次档位，USDC 转账或 Stripe 卡付款 | 次数记到你的账号，不过期、跨链通兑 |
| 2 | **登记 `payTo`**：在平台填收款地址与服务信息（**无需签名**，冷钱包 / 多签可用） | 登记归属你的账号，`payTo` 进入平台代播白名单 |
| 3 | **接资源网关**：`@keelcodes/x402-gate` 包在你的接口前 | 无付款凭证 → 402；标准客户端付款 → 200 |
| 4 | **验收**：用标准 x402 客户端付一笔 | 成功结算扣 1 次；响应带 `PAYMENT-RESPONSE` |

**资金与费用模型**

| 项目 | 说明 |
|---|---|
| 收款资金 | 付款方的 USDC **直达你的 `payTo`**，平台不托管、不过账、不抽成 |
| 平台费用 | 卖**可代播次数**：一次成功结算扣 1 次；买多少用多少，**不过期、跨链通兑** |
| 不计次 | 载荷验签失败、广播失败、链上失败、被风控拒绝——**都不扣次** |
| 代播 gas | 平台 settler / fee payer 代付，已含在次数价里；付款方和 B 端都不需要原生币 |
| 次数不足 | 广播前 `403 settle-calls-insufficient`，不产生链上交易 |
| 计费归属 | 次数记在**账号**（`x-keel-identity` 的 sub）上，一个账号可绑多个 `payTo` |

### 0.1 接入方需要准备的三样东西

| 准备项 | 说明 |
|---|---|
| **一个平台账号 + 若干次数** | 次数记在账号上；一个账号可服务多个 `payTo`、多个产品 |
| **一个收款地址 `payTo`** | 你最终收 USDC 的地址（冷钱包 / 多签 / 托管均可，登记不需要签名） |
| **一个 402 端点** | 你自己的 API 前面挂 §4 的网关；**收多少钱、收什么币由你决定**，平台只做验签与代播 |

> 常见误解：买次数包**不会**自动生成一个 402 端点。必须先在你的服务上把 §4 的网关挂好，
> 平台才有东西可验签、可代播、可扣次。

---

## 1. 先确认链路能力

| 网络 | 可用的标准轨 | 自助接入 | 备注 |
|---|---|---|---|
| **Base**（`eip155:8453`） | `exact` over EIP-3009 | ✅ | 推荐；USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`，域 `USD Coin` / `2` |
| **Solana 主网**（`solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`） | `exact` over SVM（SPL USDC 或原生 SOL） | ✅ | 客户端提交半签交易，平台 fee payer 补签广播 |
| **BSC**（`eip155:56`）、**Ethereum**（`eip155:1`） | 仅 `upto`（verifyOnly） | ❌ | 客户端需自行广播 + 自备 gas，不能借平台代播 |

实时能力以 `GET https://keel.codes/v1/payment/x402/supported` 为准（`kinds[].scheme = exact` 才是可代播）。

---

## 2. Step 1：购买次数包

### 2.1 档位

| `packageId` | 次数 | 价格 | 折合单价 |
|---|---|---|---|
| `settle-500` | 500 | $3.00 | $0.006 / 次 |
| `settle-2000`（推荐） | 2000 | $10.00 | $0.005 / 次 |
| `settle-10000` | 10000 | $40.00 | $0.004 / 次 |

> 条款：**次数不过期**；**失败结算不扣次**；一次成功结算固定扣 1 次，与单笔金额、链无关。

### 2.2 身份

次数包接口、登记接口都要求账号身份。经 `keel.codes` 网关调用时，网关认证你的 API key 后自动注入 `x-keel-identity`；直连 payments 服务时需要自己带上该令牌。缺失 ⇒ `401`。

### 2.3 下单 → 付款

```bash
BASE=https://keel.codes/v1/payment/x402

# 目录：三档价目 + 当前可用付款方式
curl -s $BASE/settle-packs | jq '{packs, payment}'

# 下单（owner 取自身份令牌，不接受客户端指定）
curl -s -X POST $BASE/settle-packs/orders \
  -H 'Content-Type: application/json' \
  -d '{"packageId":"settle-2000"}' | jq '.order | {id, reference, calls, amountUsdt, expiresAt, accept}'
```

`order.accept[]` 是**订单快照**，每条对应一条链的转账方式：

```jsonc
{
  "method": "transfer",
  "network": "base",                  // 与额度包同源的通道名（ethereum / bsc / base / solana）
  "chainId": 8453,
  "asset": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  "symbol": "USDC",
  "decimals": 6,
  "payTo": "<平台 collector>",
  "amount": "10000000",              // 原子单位（6 位 → $10.00）
  "uri": "ethereum:0x8335…@8453/transfer?address=<collector>&uint256=10000000"
}
```

> `accept[].network` 用的是支付引擎的通道名（`ethereum` / `bsc` / `base` / `solana`），
> 与登记接口的 CAIP-2（`eip155:8453`）不同 —— 认领时**原样回传** `accept[].network`。

按任一 `accept` 转账（金额必须**精确等于** `amount`，收款人必须等于 `payTo`）。

> 平台前端已改为**钱包直付**：连接钱包 → 点买包 → 钱包弹窗确认转账（EVM 走 ERC-20
> `transfer`，Solana 走 `transferChecked`）→ 前端自动把 txHash 提交到下面的接口，
> B 端**不需要也不应该手填 txHash**。下面的 curl 只用于 API / 服务端集成。

```bash
curl -s -X POST $BASE/settle-packs/orders/<orderId>/settle \
  -H 'Content-Type: application/json' \
  -d '{"txHash":"0x…","network":"base"}'
# → { order: { status: "granted", … }, paid, callsRemaining: "2000" }
```

- `expiresAt` 只用于展示/清理：**过期后仍可凭已上链的 txHash 认领**（避免钱到了平台收款地址却入不了账）。
- 同一笔链上转账**只能认领一次**（跨订单也会 `409`）。
- 链上付款人必须是**下单钱包本身**（账号以钱包登录时）；换钱包代付 ⇒ `403`。
- `network` 可省略：按 `accept` 顺序逐条核验，命中即入账。
- 金额不等于包价 ⇒ `422`（响应里带 `expected` / `received`），订单保持 `pending`。
- 核验不通过 ⇒ `422`，订单保持 `pending`，可换正确 txHash 重试。

### 2.4 卡付款（Stripe）

```bash
curl -s -X POST $BASE/settle-packs/orders/<orderId>/stripe
# → { checkout: { id, url, expiresAt } }（跳转 url 完成支付）
```

Stripe webhook 验签后按订单加次数（金额与订单不符 ⇒ 订单置 `failed` 并拒绝入账）。未配置 Stripe 时该接口 `503`。

### 2.5 查余次与流水

```bash
curl -s "$BASE/settle-packs/balance" | jq '{callsRemaining, entries: .entries[0:5]}'

curl -s "$BASE/settle-packs/orders?limit=10" | jq '.orders[] | {id, packageId, calls, status, txHash}'
curl -s "$BASE/settle-packs/orders/<orderId>" | jq '.order'
```

`entries[].reason`：`purchase`（买包）/ `settle`（代播扣次）/ `migrate`（历史余额折算）/ `adjust` / `refund`。

### 2.6 付款通道错误码

| HTTP / code | 原因 | 处理 |
|---|---|---|
| `401 FORBIDDEN` | 缺 `x-keel-identity` | 经网关调用 / 补身份令牌 |
| `400 INVALID_INPUT` | `packageId` 未知、缺 `txHash` | 用目录里的 `packageId` |
| `404 NOT_FOUND` | 订单不存在或不属于该账号 | 核对订单 id |
| `409 CONFLICT` | 订单已失败 / 该 tx 已被其他订单认领 / 该订单已被另一笔转账认领 | 重新下单或换转账 |
| `403 FORBIDDEN` | 链上付款人不是下单账号的钱包 | 用登录钱包付款，或换成账号本人转账 |
| `422 INVALID_INPUT` | 链上转账未找到、收款人不对、金额不等于包价 | 核对 §2.3 的 `accept` |
| `503 NOT_CONFIGURED` | 平台未开该付款通道（转账核验未配 / Stripe 未配） | 换另一条通道或联系平台 |

---

## 3. Step 2：登记 `payTo`（必须归属账号）

登记**不需要 `payTo` 签名**：平台只校验地址 / 资产格式与链路配置，适用于冷钱包、多签、托管地址。

平台只是**代播收费通道**：收多少钱由你自己的 402 挑战决定，登记时**不需要填价格**（不传 `amount`）。只有想把服务同时发布到公开目录（`/market/services`、Bazaar 发现面）时才需要 `amount`。

```bash
curl -s -X POST https://keel.codes/v1/payment/market/listings \
  -H 'Content-Type: application/json' \
  -d '{
    "payTo": "0xYourReceivingAddress",
    "network": "eip155:8453",
    "asset": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    "method": "eip3009",
    "name": "Quote API"
  }' | jq '{id, status, payTo, network}'
```

想把服务同时挂进公开目录（可选，额外字段）：

```json
{
  "amount": "2000",
  "service": "quote-api",
  "description": "Per-request price quote",
  "category": "finance",
  "tags": ["price", "quote"],
  "endpoint": "https://api.example.com/quote",
  "httpMethod": "GET",
  "eip3009": { "name": "USD Coin", "version": "2" },
  "decimals": 6,
  "freeQuota": { "calls": 100, "period": "day" }
}
```

约定：

- **必须带账号身份**：无 `x-keel-identity` ⇒ `401 IDENTITY_REQUIRED`（匿名通道已下线，次数必须记到账号）。
- 一个账号可登记**多个** `payTo`；代播成功时按 `payTo → owner` 扣你账号的次数。
- 同一 `(network, asset, payTo)` 可挂**多个产品**：`service` 就是产品标识；同一 `service` 重复登记 ⇒ `409 ALREADY_LISTED`。
- 同一 `payTo` 的归属**只能属于一个账号**：别人用新的 `service` 也抢不走扣次归属（`409`），除非你用私钥签名自证接管。
- 目录 / 发现面对外**不暴露** `owner`；`owner` 只在内部用于计费归属。
- EVM 的 `asset` / `payTo` 是 20 字节 hex；Solana 都是 base58（**大小写敏感，不要 lowercase**）。
- Solana 的 `method` 只能是 `svm`。若登记时带了 `amount`，单位是 USDC 原子单位（6 位）；原生 SOL 见 §5.2。
- `gasBudgetWei` 已**不是必需项**：准入只看账号余次；如需额外安全阀可在运维侧配 `X402_FACILITATOR_PAY_TO_POLICIES[...].dailyGasWei`（只会更严）。

**同一 payTo 多产品**示例（同一个收款地址，两个产品各自定价）：

```bash
for svc in 'quote 1000' 'candles 5000'; do
  set -- $svc
  curl -s -X POST https://keel.codes/v1/payment/market/listings \
    -H 'Content-Type: application/json' \
    -d "{\"payTo\":\"0xYourReceivingAddress\",\"network\":\"eip155:8453\",\"service\":\"$1\",\"amount\":\"$2\",\"asset\":\"0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913\",\"method\":\"eip3009\"}"
done
```

> 不发 `service` 时产品标识为空串：同一 payTo 下「不带 service + 带 service」可以共存。
> `service` 不参与结算校验——它只是目录里的产品维度，卖给终端用户多少钱仍由你自己的 402 挑战决定。

可选：热钱包可走签名自证（EIP-712 / Ed25519），证明私钥控制权；流程见 §3.3。

### 3.1 校验登记结果

```bash
# 自己登记过的 payTo（含状态；需要账号身份）
curl -s https://keel.codes/v1/payment/market/listings/mine | jq '.listings[] | {id, payTo, network, status}'

# 只有带了 amount（发布到目录）的条目才有公开的可付性视图
curl -s "https://keel.codes/v1/payment/market/services/<id>" | jq '{status, payability}'

# 期望：
# { "status": "approved",
#   "payability": { "status": "ready", "rails": { "direct": true, "gasless": true } } }
```

> **增量同步（`?since=`）**：`/market/listings/mine` 支持 `?since=<ISO8601>`，按 `updatedAt` 升序返回该时刻之后变更的条目；删除以墓碑返回（`status:"deleted"` + `deletedAt`），便于本地镜像删除。**首次同步会返回全量**：2026-11-12 迁移回填存量条目的 `updated_at` 为执行时刻，若游标早于该时刻，会一次性拿到全部条目，之后才是真正的增量。请以每次响应中最大的 `updatedAt` 作为下次游标，并对 `deleted` 条目执行本地删除。

| `payability.status` | 含义 | 处理 |
|---|---|---|
| `ready` | 标准轨 + 代播都可用 | 可上线 |
| `degraded` | 链/资产可用，但代播不可用（原因见 `reasons`） | 补次数包 / 联系平台 |
| `unverified` | 网络/资产不在平台配置内 | 换链路或联系平台 |

> 同一 `service` 登记后**不支持原地修改**（重复提交 ⇒ `409`）；同一 `payTo` 换 `service` 即可新增产品条目。纯通道登记（不带 `amount`）与目录价无关。

**进公开发现面（`/discovery/resources`、`/discovery/search`）的硬条件**：带 `amount` **且**填了 `endpoint`。
`endpoint` 必须是被你自己的 402 挑战保护的商户端点本身——Bazaar 客户端会拿它去发请求、按 `accepts` 构造签名。
没填 `endpoint` 的条目仍留在人类可读目录（`/market/services`）和可付性视图里，但**不会**出现在 discovery 面，避免客户端拿到不可支付的 URL。

### 3.2 字段说明

| 字段 | 必填 | 说明 |
|---|---|---|
| `payTo` | ✅ | 收款地址（EVM hex / Solana base58） |
| `network` | ✅ | CAIP-2，如 `eip155:8453` / `solana:<genesis>` |
| `asset` | ✅ | 结算代币地址 / SPL mint |
| `amount` | — | 目录展示用的单次价格（原子单位）。**不填 = 只登记收款通道**，价格由你自己的 402 挑战决定，且不进公开目录 |
| `method` | ✅ | `eip3009` / `permit2`（EVM）、`svm`（Solana） |
| `name` | — | 展示名（参与签名自证） |
| `service` | — | **产品标识**：同一 `payTo` 下用它区分多个目录产品（缺省空串）；不参与签名与结算 |
| 目录元数据 | — | `description / category / tags / endpoint / httpMethod / sandboxUrl / freeQuota / eip3009 / decimals`，仅展示与发现用。`eip3009`（EIP-712 域）由平台按部署配置自动补全，**不用自己填**。要进 discovery 面必须填 `endpoint`（见 §3.1） |

### 3.3 可选：签名自证（热钱包）

1. `POST …/listings/challenge`，请求体同上 → 返回 `{ nonce, expiresAt, typedData }`（EVM）或 `{ nonce, expiresAt, message }`（Solana）
2. 用 `payTo` 私钥签名
   - EVM：EIP-712 `signTypedData({ domain, types, primaryType, message })`，域为 `Keel Market` / `1` / chainId
   - Solana：对纯文本 `message` 做 Ed25519 签名，再 base58 编码
3. `POST …/listings`，请求体 = 挑战请求体 + `nonce` + `signature`

Solana 待签文本（逐字符一致、不要改写）：

```
keel-market-listing:v1
payTo:<payTo>
network:<network>
asset:<asset>
amount:<amount>
method:svm
name:<name 或空行>
nonce:<nonce>
issuedAt:<毫秒时间戳>
```

> 签名只证明「你控制该地址」，不产生链上交易、不花 gas。冷钱包 / 多签跳过本节。

---

## 4. Step 3：接入资源网关

```bash
npm i @keelcodes/x402-gate@^0.1.4
```

网关不持私钥、不接触链：未付款 → 402；带 `PAYMENT-SIGNATURE` → 转给平台 `/x402/settle`（verifyOnly 走 `/x402/verify`）→ 通过后 200 + `PAYMENT-RESPONSE`。v1 `X-PAYMENT` 已由平台于 **2026-11-18 下线**（直接调平台时携带会被拒为 402；自托管网关可本地归一化后再转发）。

- `paymentsUrl`：`https://keel.codes/v1/payment`
- `paymentsKey`：**可省略**（`/supported`、`/settle`、`/verify` 是公开 facilitator 路径，靠 IP 限流兜底）
- 顶层的 `payTo` / `network` / `asset` / `amount` 是「单 accept 简写」；多链或多资产用 `accepts[]`

### 4.1 EVM（Base USDC）

```ts
import express from 'express'
import { createX402Gate } from '@keelcodes/x402-gate'

const app = express()
app.use(express.json())

const gate = createX402Gate({
  paymentsUrl: 'https://keel.codes/v1/payment',
  payTo: '0xYourReceivingAddress',
  amount: '2000', // 默认价：0.002 USDC（6 位原子单位）
  accepts: [
    {
      network: 'eip155:8453',
      asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      // 有 EIP-3009 域的代币必须写（Base USDC 是 USD Coin / 2）；
      // 网关据此在 402 的 accepts[].extra 里下发，客户端缺了它签不出有效授权。
      eip3009: { name: 'USD Coin', version: '2' },
    },
  ],
  resource: {
    serviceName: 'Quote API',
    description: 'Per-request price quote',
    mimeType: 'application/json',
    tags: ['quote', 'market-data'],
  },
  // 可选：让发现面（Bazaar）能索引
  bazaar: { info: { input: { type: 'http', method: 'GET' }, output: { type: 'json' } } },
})

app.get('/quote', gate, (_req, res) => res.json({ price: 42 }))
```

未付款请求会得到：

```jsonc
// HTTP 402，头 PAYMENT-REQUIRED: <base64(JSON)>
{
  "x402Version": 2,
  "resource": { "url": "https://api.example.com/quote", "serviceName": "Quote API" },
  "accepts": [{
    "scheme": "exact",
    "network": "eip155:8453",
    "amount": "2000",
    "asset": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    "payTo": "0xYourReceivingAddress",
    "maxTimeoutSeconds": 300,
    "extra": { "name": "USD Coin", "version": "2" }
  }]
}
```

> `resource` 字段会被社区客户端按 schema 校验：`serviceName` ≤ 32 字符且只能是可打印 ASCII，
> `tags` 最多 5 个（每个 ≤ 32 字符）。用中文名或超长串会让标准客户端解析 402 失败。

### 4.2 Solana（SPL USDC / 原生 SOL）

> `accepts[].svm` 从 `@keelcodes/x402-gate@0.1.4` 起支持；0.1.3 及以下会被忽略。

`svm.feePayer` 填平台垫 gas 的公钥；生产当前为 `GmLPf8FZxR7LY4UAoZer3jk1pFdonL8rdZ8MaBgnxPCu`
（以 `GET /v1/payment/x402/supported` 里 `extra.feePayer` 为准）。

```ts
const gate = createX402Gate({
  paymentsUrl: 'https://keel.codes/v1/payment',
  payTo: '<YOUR_SOLANA_PAY_TO>', // 你自己的 Solana 收款地址（base58，勿用平台 collector）
  accepts: [
    {
      network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
      asset: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      amount: '5000', // 0.005 USDC（原子单位）
      svm: { feePayer: 'GmLPf8FZxR7LY4UAoZer3jk1pFdonL8rdZ8MaBgnxPCu' },
    },
  ],
})
```

- 原生 SOL（`asset: 'sol'`，单位 lamports）**只有自家客户端支持**：官方 `@x402/svm` 只会构造 SPL 转账，
  配了原生 SOL 社区客户端会直接报错。要兼容社区客户端，Solana 只配 SPL USDC。
- `svm.feePayer` 必填：官方客户端缺这个字段会抛 `feePayer is required in paymentRequirements.extra`。
  填了付款方只签名、不需要 SOL；留空则付款方自付 gas（社区客户端不支持留空）。
- 同一网络可同时挂 SOL 与 USDC：官方客户端会把选中的 accept 回带在 `accepted` 里，平台据此收窄，不会二义。
- **收款地址缺该 mint 的 ATA（Associated Token Account）时，平台会自动代建**：首笔结算若报
  `invalid_exact_svm_recipient_ata_missing`，平台会先用 fee payer 发一笔
  `CreateAssociatedTokenAccountIdempotent`（实测成本 `0.00149344 SOL`：租金 `1,488,440` + 手续费 `5,000` lamports，由平台出），再自动重试原结算，
  客户端无需任何改动。同时平台按「每日建 ATA 笔数」限额（默认 3 个/天，运维可用
  `X402_SOLANA_ATA_DAILY_LIMIT` 调整），配额用尽仍回
  `400 invalid_exact_svm_recipient_ata_missing`。
  想避免首笔多一次重试，可提前自建：
  `spl-token create-account EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`
  （或先让该地址收一笔任意金额的 USDC）。原生 SOL 没有 ATA 概念，不受影响。

### 4.3 同时下发多链

```ts
accepts: [
  {
    network: 'eip155:8453',
    asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    eip3009: { name: 'USD Coin', version: '2' },
  },
  {
    network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
    asset: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    svm: { feePayer: 'GmLPf8FZxR7LY4UAoZer3jk1pFdonL8rdZ8MaBgnxPCu' },
  },
]
```

次数**跨链通兑**：客户端走哪条链成功结算，都只扣 1 次，不区分链。

### 4.4 一个服务里多个端点不同价格

`amountFor(path)` 返回 `null` 表示该路径**不收费**（等价于豁免）。路径是挂载点之后的部分：

```ts
const PRICES: Record<string, string> = {
  '/quote': '2000',    // 0.002 USDC
  '/candles': '5000',  // 0.005 USDC
}

const gate = createX402Gate({
  /* … */
  amount: '2000', // 兜底价；amountFor 返回 null 时不会被使用
  amountFor: (path) => PRICES[path] ?? null,
})
```

按 query 阶梯计价也可以（`req.query` 已解析）：

```ts
amountFor: (path, req) => {
  if (path !== '/candles') return null
  const limit = Number(req.query?.get('limit') ?? 100)
  return String(2000 + Math.ceil(Math.max(limit - 100, 0) / 100) * 500)
}
```

### 4.5 Next.js App Router / Workers

同一个配置对象可直接交给 `withX402`（Fetch 形态，适用于 edge runtime / Cloudflare Workers）：

```ts
// app/api/quote/route.ts
import { withX402 } from '@keelcodes/x402-gate'
import { gateOptions } from '@/lib/x402'

export const GET = withX402(gateOptions, async () => Response.json({ price: 42 }))
```

### 4.6 可选：目录与免费额度

```ts
const gate = createX402Gate({
  /* … */
  bazaar: { info: { input: { type: 'http', method: 'GET' }, output: { type: 'json' } } },
  freeQuota: { calls: 100, period: 'day' },
  // 引导 agent / 用户去买更便宜的次数包
  purchaseUrl: 'https://keel.codes/#page-payments?tab=settle',
})
```

- `bazaar` 写进 402，平台据此索引到目录/Bazaar 发现面。
- `freeQuota`：窗口内前 N 次直接放行，响应带 `X-Free-Quota-Remaining`，用完后转 402（免费额度调用**不扣次数**）。
- `purchaseUrl` 写进 402 的 `links`（非标准扩展，标准客户端会忽略）。

### 4.7 客户端验收（可复制运行）

**① 未付款必须 402**

```bash
curl -si https://api.example.com/quote | head -n 5
# HTTP/1.1 402 Payment Required
# PAYMENT-REQUIRED: eyJ4NDAyVmVyc2lvbiI6MiwicmVzb3VyY2UiOnsi…
```

**② EVM / Base 付款（标准客户端，约 15 行）**

```bash
npm i @x402/fetch @x402/evm viem
```

```js
// pay-test.mjs —— 用法：PAYER_PRIVATE_KEY=0x… node pay-test.mjs https://api.example.com/quote
import { wrapFetchWithPayment, x402Client } from '@x402/fetch'
import { ExactEvmScheme } from '@x402/evm'
import { privateKeyToAccount } from 'viem/accounts'

const account = privateKeyToAccount(process.env.PAYER_PRIVATE_KEY)
const client = new x402Client().register('eip155:8453', new ExactEvmScheme(account))
const fetchPay = wrapFetchWithPayment(fetch, client)

const res = await fetchPay(process.argv[2])
console.log('HTTP', res.status)
const receipt = res.headers.get('payment-response')
if (receipt) console.log('receipt', JSON.parse(Buffer.from(receipt, 'base64').toString()))
console.log(await res.text())
```

**③ Solana 付款**

```bash
npm i @x402/fetch @x402/svm @solana/kit
```

```js
// pay-test-solana.mjs —— 用法：PAYER_SECRET_KEY=<base58|JSON 数组> node pay-test-solana.mjs <url>
import { wrapFetchWithPayment, x402Client } from '@x402/fetch'
import { ExactSvmScheme } from '@x402/svm'
import { createKeyPairSignerFromBytes } from '@solana/kit'
import bs58 from 'bs58'

const raw = process.env.PAYER_SECRET_KEY
const bytes = Uint8Array.from(raw.trim().startsWith('[') ? JSON.parse(raw) : bs58.decode(raw))
const signer = await createKeyPairSignerFromBytes(bytes)

const client = new x402Client().register(
  'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
  new ExactSvmScheme(signer)
)
const res = await wrapFetchWithPayment(fetch, client)(process.argv[2])
console.log('HTTP', res.status, res.headers.get('payment-response'))
console.log(await res.text())
```

> Solana 用 `bs58` 需自行 `npm i bs58`；也可以直接把 64 字节数组塞进 `PAYER_SECRET_KEY`。

**④ 成功标志**

- HTTP **200**，响应头带 `PAYMENT-RESPONSE`（base64 JSON，含 `transaction / payer / amount`）。v1 `X-PAYMENT-RESPONSE` 已随 `X-PAYMENT` 于 2026-11-18 下线。
- 同一份授权**重放**必须回到 402（链上 nonce 已用）。
- 平台侧 `GET /x402/settle-packs/balance` → `callsRemaining` **恰好 -1**，流水多一条 `settle`。

> 自测金额建议 $0.002–0.005；真实主网付款会实际扣款。

---

## 5. 上线前 checklist

- [ ] 账号余次 > 0：`GET /x402/settle-packs/balance` → `callsRemaining` 大于预期笔数
- [ ] `GET /market/services/{id}` → `status=approved`、`payability.status=ready`
- [ ] `GET /market/services/{id}` → `payability.rails.gasless=true`（要代播）
- [ ] 网关 `accepts` 的 `network / asset / amount / payTo` 与登记完全一致
- [ ] 402 的 `accepts[].extra` 含 `{ "name": "USD Coin", "version": "2" }`（EIP-3009 域；Solana 为 `extra.feePayer`）
- [ ] 已填 `endpoint` 的条目能在 `GET /discovery/resources` 里查到（Bazaar 发现面要求）
- [ ] 未付款请求返回 402；付一笔后返回 200 + `PAYMENT-RESPONSE`
- [ ] 付一笔后账号余次 -1，流水多一条 `settle`
- [ ] Solana 地址/哈希全程未被 lowercase（base58 大小写敏感）
- [ ] Solana 收款地址已有 SPL USDC 的 ATA（否则 `400 invalid_exact_svm_recipient_ata_missing`）

---

## 6. 排障

| 现象（settle 失败原因 / 状态码） | 原因 | 处理 |
|---|---|---|
| `402` + `payTo "…" is not an allowed x402 settlement target` | 收款地址未登记 approved，或不在运维白名单 | 完成 Step 2 |
| `403 settle-calls-insufficient` | 账号余次为 0 | 买次数包（Step 1） |
| `403 gas-budget-not-configured` | 账号未绑定（无法解析 owner），且 `payTo` 也没有 `dailyGasWei` | 用账号身份重新登记 `payTo` |
| `503 daily-gas-budget` | 链级 / `payTo` 级日 gas 预算耗尽 | 次日恢复；长期不够联系平台调大 |
| `503 third-party settlement is not enabled for chain …` | 平台该链未开放第三方代播 | 改用 Base / Solana |
| `503 x402 settlement signer is not configured` | 该链不支持代播（BSC/ETH） | 改用 Base / Solana |
| `402 verification failed` / `invalid payment` | 载荷与挑战不一致（asset / amount / network）、签名错误 | 核对 §4 的 accept 与登记字段 |
| `400 invalid_exact_svm_recipient_ata_missing` | Solana 收款地址还没有该 mint 的 ATA，且平台当日代建配额已用尽或代建失败 | 次日重试，或按 §4.2 自行建 ATA 后立即重试 |
| `409 ALREADY_LISTED` | 同 `(network, asset, payTo)` 已登记 | 改用现有登记，勿重复提交 |
| `401 IDENTITY_REQUIRED` | 登记时没带 `x-keel-identity` | 经网关调用 / 补身份令牌 |
| `400 CHALLENGE_EXPIRED / CHALLENGE_NOT_FOUND` | 挑战超 10 分钟或被用过 | 重新取挑战 |
| 网关启动报 `no price configured` | 只配了 `accepts` 且所有 accept 都没 `amount` | 顶层或 accept 补 `amount` |

平台侧审计日志关键字：`[x402-settle] rejected (…)`、`settle-packs: order … granted`（可按 `payTo` / `txHash` / `owner` 排查）。

---

## 7. 边界与注意

- **非托管**：平台只代付 gas、按次收费；本金直达 `payTo`，平台账本不记录你的成交额。
- **私钥不出本机**：登记不需要签名；即使走签名自证也只签「可读消息」，不要上传私钥，也不要签任何交易之外的二进制。
- **地址大小写**：EVM `0x…` 大小写不敏感（统一小写处理）；Solana base58 **大小写敏感**，任何环节 lowercase 都会变成另一个地址。
- **定价自持**：单次价格由你自己的 402 挑战决定，平台不校验金额；只有把服务发布到公开目录时，目录里的 `amount` 才需要与你的报价一致。
- **BSC / Ethereum**：仅 `upto`（客户端先转账 + 自备 gas），不属于本指南的「平台代播」范围。
- **历史余额**：早期按地址预付的 USDC 余额已由迁移 028 折算成次数，记在 `payto:<地址>` 占位账户；绑定账号后联系运营 `adjust` 转移。

---

## 8. 附录：Actora（首个接入方）落地清单

### 8.1 当前状态

| 项 | 值 | 状态 |
|---|---|---|
| 账号 | `0xfab6e886cf64b13991ade48a2e7d6aecd1b7ef0a` | 已有 500 次（`purchase` 流水，订单 `3b7cb9ea`） |
| 收款地址 | `0x1663ed8ebd398aead19fea2ee676fad4bfffbdcb` | 已登记 `approved`，归属上面账号 |
| 产品条目 | `service = actora-mcp`，`amount = 10000`，**`endpoint` 为空** | 公开目录可见，但**不在** `/discovery/resources` |
| 402 端点 | — | ❌ 尚未提供 |

### 8.2 需要 Actora 做的两步

**第 1 步：在自己的服务前挂网关**（§4.1 的配置），关键参数照抄：

```ts
createX402Gate({
  paymentsUrl: 'https://keel.codes/v1/payment',
  payTo: '0x1663ed8ebd398aead19fea2ee676fad4bfffbdcb',
  accepts: [
    {
      network: 'eip155:8453',
      asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      amount: '<你们的单次价格，6 位原子单位>',
      eip3009: { name: 'USD Coin', version: '2' },
    },
  ],
  resource: { serviceName: 'Actora MCP', mimeType: 'application/json' },
})
```

**第 2 步：把「端点 + 价格」登记成一条新条目**（同一个 `payTo` 可挂多个产品；`service` 不能与原条目重名，否则 `409`）：

```bash
curl -s -X POST https://keel.codes/v1/payment/market/listings \
  -H 'Content-Type: application/json' \
  -d '{
    "payTo": "0x1663ed8ebd398aead19fea2ee676fad4bfffbdcb",
    "network": "eip155:8453",
    "asset": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    "method": "eip3009",
    "service": "actora-mcp-api",
    "amount": "<与网关一致>",
    "name": "Actora MCP",
    "endpoint": "https://<你们的真实 402 端点>"
  }'
# 需要带账号身份：经 keel.codes 网关用你们的 sk_payment_* key，或在平台「次数包」页操作
```

> `endpoint` 必须是被 402 保护的**那个 URL 本身**，Bazaar 客户端会直接向它发请求。

### 8.3 平台侧复验命令（运营执行）

```bash
# 1) 发现面应出现该端点，且 extra 带 EIP-3009 域
curl -s https://keel.codes/v1/payment/discovery/resources \
  | jq '.resources[] | {resource, accepts: [.accepts[] | {network, amount, payTo, extra}]}'

# 2) 可付性应为 ready + gasless
curl -s "https://keel.codes/v1/payment/market/services/<listingId>" | jq '{status, payability}'

# 3) 付一笔前后对比
curl -s https://keel.codes/v1/payment/x402/settle-packs/balance | jq '.callsRemaining'
# …客户端付款…
curl -s https://keel.codes/v1/payment/x402/settle-packs/balance | jq '{callsRemaining, last: .entries[0]}'
# 期望：余次 -1，entries[0].reason = "settle"，reference = 链上 txHash

# 4) 对账（应在任意时刻全 0）
npx tsx scripts/reconcile-settle-calls.ts
```

---

## 9. 相关文档

- 协议与结算细节：[X402_STANDARDIZATION.md](./X402_STANDARDIZATION.md)
- SDK 全部方法：[SDK_INTEGRATION.md](./SDK_INTEGRATION.md)
- 网关门禁包用法与多 runtime 示例：npm [`@keelcodes/x402-gate`](https://www.npmjs.com/package/@keelcodes/x402-gate)
- 平台上线记录与能力矩阵：[TASKLIST.md](archive/tasklists/TASKLIST.md)
