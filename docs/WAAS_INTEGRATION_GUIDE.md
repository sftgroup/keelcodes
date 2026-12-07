# Keel WaaS 接入指南（B 端通用版）

> 版本：v1.0 ｜ 2026-11-17
> 适用对象：B 端商户的技术、产品与运维同学
> 机器可读契约：[openapi/waas.yaml](./openapi/waas.yaml) ｜ 能力摘要：[WAAS_EXTERNAL_SUMMARY.md](./WAAS_EXTERNAL_SUMMARY.md) ｜ 收款地址 SLA：[WAAS_RECEIVE_ADDRESS_SLA.md](./WAAS_RECEIVE_ADDRESS_SLA.md)
> 本文以代码实现为准；如与商务材料不一致，以本文与 SLA 为准。

---

## 1. 三分钟看懂

WaaS 做三件事：

1. **给每笔订单一个独立收款地址**，自动发现入账并回调；
2. **把分散在订单地址上的资金按阈值归集**到你自己持有的金库地址；
3. **提供出金、流水、对账、余额**等一整套查询与操作接口。

```text
        ┌────────────┐   POST /v1/account/deposit-addresses
        │  你的系统  │ ────────────────────────────────────┐
        │            │ ◀──── Webhook（deposit.confirmed）──┤
        │            │                                     ▼
        │            │                              ┌──────────────┐
        │            │ ── GET /transactions ──────▶ │  Keel WaaS   │──▶ 链上收款地址
        │            │ ── POST /v1/account/sweep ─▶ │  扫描 / 签名  │──▶ 你的金库地址
        └────────────┘                              └──────────────┘
```

**两种鉴权，别混用**

| 场景 | 鉴权 | 典型端点 |
|---|---|---|
| 商户服务端调用（建址、查流水、触发归集） | `x-api-key` | `/v1/account/deposit-addresses`、`/transactions`、`/sweep` |
| C 端用户/管理员动作（提现、成员、Key 管理） | 钱包签名 | `/v1/account/withdraw`、`/apikeys` |

---

## 2. 环境与开通

### 2.1 环境

| 环境 | Base URL | 链 | 说明 |
|---|---|---|---|
| 生产 | `https://keel.codes` | Ethereum(1)、BSC(56)、Base(8453)、Solana | 真实资金 |
| 沙箱 | 同上（独立租户） | Sepolia(`11155111`)、Solana devnet(`solana-devnet`) | 不计费、数据隔离；**BSC 无测试网** |

沙箱与生产用**不同租户、不同 Key**；链名在沙箱必须用测试网链，传入主网链会被拒绝。

### 2.2 开通流程

1. 签署 NDA，开通沙箱租户，拿到 owner 钱包绑定与第一把 Key；
2. 用 owner 钱包在控制台 `WaaS → API & SDK → API Keys` 自助签发 scope Key；
3. 沙箱联调：建址 → 入账（Sepolia / Solana devnet）→ Webhook → 对账 → 归集；
4. 验收通过后切生产 Key、配置生产链与金库地址；
5. 生产先跑小额真实资金验证，再放量。

### 2.3 Key 与 scope

请求头：`x-api-key: pk_xxxxxxxx`

| scope | 能力 |
|---|---|
| `address:write` | 创建/归档充值地址、登记代币、手动归集 |
| `address:read` | 查地址、流水、余额、订单、归集/提现记录、导出 |
| `sweep` | 手动触发归集 |

约定：

- 一把 Key 可以挂多个 scope；**`scopes` 为空 = 全量权限**（不建议用于生产）。
- `transfer` 为预留 scope，当前不生效，请勿依赖。
- Key 明文只在创建/轮换时返回一次，服务端只存哈希；丢失即轮换。
- 建议按用途拆三把：建址（`address:write`）、查询（`address:read`）、归集（`sweep`），分别配置 IP 白名单。

### 2.4 IP 白名单（重要）

- **仅支持精确 IP 与 `*`，不支持 CIDR 网段**（填 `1.2.3.0/24` 不会命中）。
- 服务端取 `X-Forwarded-For` 的**第一个地址**做匹配。
- 请为每把 Key 绑定固定的出口 IP；IP 变更需先改白名单再切换流量，否则会收到 `403`。

### 2.5 响应信封

成功：

```json
{ "code": 0, "message": "success", "data": { } }
```

失败：

```json
{ "code": "INVALID_INPUT", "message": "reference (or orderId) is required, 1-100 chars" }
```

`code` 为字符串错误码，HTTP 状态与错误码映射见 §11。

---

## 3. 鉴权细节

### 3.1 API Key

```bash
curl -s https://keel.codes/v1/account/deposit-addresses?limit=1 \
  -H "x-api-key: $KEEL_API_KEY"
```

常见失败：

| 场景 | HTTP | code / message |
|---|---|---|
| 未带 Key | 401 | `Missing x-api-key` |
| Key 无效或租户被停用 | 401 | `Invalid or suspended API key` |
| IP 不在白名单 | 403 | `Forbidden` |
| Key 与路径中的租户不匹配 | 403 | `API key does not belong to the requested tenant` |
| scope 不足 | 403 | `API key lacks required scope: address:write` |

### 3.2 钱包签名（C 端 / 管理动作）

请求头：

```
x-wallet-address:   0x... 或 Solana base58
x-wallet-timestamp: 毫秒时间戳
x-wallet-signature: 对 "Keel auth: <timestamp>" 的签名
```

- 有效期 24 小时，时间戳偏差超限返回 `Signature expired`。
- EVM 也可用 SIWE：先 `POST /v1/account/auth/siwe/nonce`，再把 SIWE 原文 base64 放进 `x-wallet-message`。
- Solana 用 ed25519 验签，签名消息格式相同。

---

## 4. 快速开始（沙箱）

### 4.1 建一个充值地址

```bash
curl -s -X POST https://keel.codes/v1/account/deposit-addresses \
  -H "x-api-key: $KEEL_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "reference": "ORDER-2026-0001",
    "chain": "sepolia",
    "amountExpected": "0.01",
    "tokenExpected": "*",
    "expiresIn": 3600
  }'
```

```json
{
  "code": 0,
  "message": "success",
  "data": {
    "id": "…",
    "reference": "ORDER-2026-0001",
    "chain": "sepolia",
    "address": "0x…",
    "status": "active",
    "amountExpected": "0.01",
    "expiresAt": "2026-11-17T09:00:00.000Z",
    "createdAt": "2026-11-17T08:00:00.000Z",
    "isNew": true
  }
}
```

`isNew: false` 表示命中幂等，返回的是原地址，不是新建。

### 4.2 用户付款

把 `data.address` 展示给用户即可。入账后地址状态会从 `active` 变成 `funded`，确认数达标后产生 `deposit.confirmed` 事件。

### 4.3 收结果（二选一）

**推荐：Webhook**（§7）。**兜底：轮询**

```bash
curl -s "https://keel.codes/v1/account/orders/ORDER-2026-0001" \
  -H "x-api-key: $KEEL_API_KEY"
```

```bash
curl -s "https://keel.codes/v1/account/transactions?reference=ORDER-2026-0001&limit=20" \
  -H "x-api-key: $KEEL_API_KEY"
```

### 4.4 对账

```bash
curl -s "https://keel.codes/v1/account/orders/ORDER-2026-0001/reconciliation" \
  -H "x-api-key: $KEEL_API_KEY"
```

返回订单、入账、待确认、超期来款、归集、gas top-up 与 gas 成本，客服凭一个 `reference` 就能定位全链路。

### 4.5 触发归集

```bash
curl -s -X POST https://keel.codes/v1/account/sweep \
  -H "x-api-key: $KEEL_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"limit": 10}'
```

不调用也会自动归集（默认 30 秒一轮），手动接口用于联调与补跑。

定向清收（指定地址 + 代币单笔触发）：

```bash
curl -s -X POST https://keel.codes/v1/account/sweep \
  -H "x-api-key: $KEEL_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"address":"0xYourDepositAddress","chain":"eth","token":"0xa0b8...eB48"}'
```

| 字段 | 说明 |
| --- | --- |
| `address` | 只清收该地址（大小写不敏感）。地址已登记在订单地址/地址池时可省略 `chain`；未登记时必须给 `chain` |
| `chain` | 链名或链 ID，`eth` / `bsc` / `base` / `solana` … |
| `token` | 只清收该代币：EVM 合约地址、Solana mint，或 symbol（`USDT` / `USDC`）。未在该租户登记集合内则返回参数错误 |

定向清收跳过金额阈值与「金额覆盖 gas」判断，但仍要求源地址 gas 已就绪（缺 gas 会先排 top-up，下一轮再入队）。不传 `token` 时同时处理原生币与该链白名单代币。

---

## 5. 充值地址

### 5.1 创建 `POST /v1/account/deposit-addresses`

| 字段 | 必填 | 说明 |
|---|---|---|
| `reference` 或 `orderId` | 二选一 | 你的订单号，1–100 字符，**服务端不生成**；两者等价 |
| `chain` | 是 | 链名或 chainId：`eth`/`ethereum`/`1`、`bsc`/`binance`/`56`、`base`/`8453`、`solana`/`sol`；沙箱 `sepolia`、`solana-devnet`（`mainnet` 等同 `eth`，`erc20` 视为 `eth`） |
| `amountExpected` / `amount_expected` | 否 | 期望金额，仅记录与展示，不影响识别 |
| `tokenExpected` / `token_expected` | 否 | 期望币种，`*` 表示原生币 |
| `expiresIn` / `expires_in` | 否 | 秒；默认 `3600`，`0` 表示不过期，上限 `604800`（7 天） |

**幂等与地址复用**

- 同租户 + 同链 + 同 `reference` 重放 → 返回原地址（`isNew: false`）。
- 同 `reference` 已在其它的 EVM 链建过 → 复用同一地址（EVM 各链同址）。
- 同 `reference` 跨 EVM ↔ Solana → `409 REFERENCE_CHAIN_MISMATCH`。
- 地址永不复用，到期只置 `expired`，可归档但不可删除。

**状态机**

```text
active ──TTL 到期──▶ expired ──归档──▶ archived
   │                    ▲
   └──足额入账──▶ funded ──归集完成──▶ swept ──归档──▶ archived
```

- `active` 不允许归档；`funded` 但未归集不允许归档。
- 地址过期不阻塞入账：过期后来款会记为「超期来款」并出现在 `late-deposits`。

### 5.2 批量与导出

| 接口 | 限制 |
|---|---|
| `POST /v1/account/deposit-addresses/batch` | 单次 ≤ 100 条，返回 `{items, created, existing, failed}` |
| `GET /v1/account/deposit-addresses/export` | CSV，≤ 5,000 行 |
| `GET /v1/account/deposit-addresses?status=&chain=&limit=&offset=` | 分页查询 |
| `GET /v1/account/deposit-addresses/:reference/history` | 单订单地址历史 |
| `POST /v1/account/deposit-addresses/:reference/archive` | 归档 |

### 5.3 配额与限流

| 项 | 默认 |
|---|---|
| 未归档地址总量 | 100,000 / 租户 |
| 日新建 | 1,000 / 租户（UTC 自然日） |
| 建址速率 | 20 rps / 租户 |
| 全局 | 100 请求 / 分钟 / IP |

超限返回 `429 RATE_LIMITED`，配额类错误会带购买链接。

---

## 6. 入账与查询

### 6.1 入账识别

- 扫描 5 秒/轮；原生币直接识别，代币以**平台已登记代币**为准。
- 确认数：BSC / Ethereum / Base 默认 12，Solana 使用 `confirmed`。
- 未达确认数的入账以 `pending` 出现在流水里，不需要高频轮询。
- 覆盖少付、多付、错链、超期来款、链上重组（reorg 冲正）。
- 错链/超期/未知代币进入人工队列：`GET /v1/account/late-deposits`。

### 6.2 流水 `GET /v1/account/transactions`

查询参数：`chain`、`reference`（或 `orderId`）、`address`、`txHash`、`token`、`direction`、`status`、`fromTime`/`toTime`、`limit`（1–200，默认 50）、`offset`。

返回的 `items` 是数据库行风格（snake_case），常用字段：

| 字段 | 含义 |
|---|---|
| `tx_hash` | 链上交易哈希 |
| `chain` / `token_address` | 链与代币合约（原生币为空） |
| `amount` / `decimals` | 金额与精度 |
| `direction` | `deposit` / `withdrawal` / `sweep` |
| `status` / `confirmations` | 状态与确认数 |
| `created_at` | 入账时间 |

导出：`GET /v1/account/transactions/export`（CSV，≤ 5,000 行）。

### 6.3 订单全链路 `GET /v1/account/orders/:reference`

（与 `/reconciliation` 同结构，后者不做 scope 校验，便于客服账号只读）

```json
{
  "reference": "ORDER-2026-0001",
  "order": { "address": "0x…", "chain": "bsc", "status": "funded",
             "amountExpected": "100", "tokenExpected": "USDT",
             "createdAt": "…", "expiresAt": "…", "fundedAt": "…", "amountReceived": "100" },
  "deposits": [], "pendingDeposits": [], "lateDeposits": [],
  "sweeps": [], "gasTopups": [],
  "gas": { "sweepCount": 1, "sweepGasCost": "…", "sweepGasCostUsd": 0.01, "totalGasCostUsd": 0.01 }
}
```

`sweeps[]` 每行是**一次实际的链上归集尝试**（以 `keel_sweep_records` 一行一记录），同一订单可返回多行：

| 字段 | 含义 |
|---|---|
| `id` | 归集记录唯一标识，**对账去重键**（一单多行时按它去重） |
| `txHash` | 链上交易哈希（未上链为 `null`） |
| `token` / `amount` | 代币合约（原生币为空）与金额 |
| `status` | `pending` / `signed` / `broadcast` / `confirmed` / `failed` |
| `gasUsed` / `gasPrice` / `gasCost` | 该笔 gas 用量、单价与原生币成本 |
| `gasCostUsd` | 该笔 gas 折合 USD（未结算为 `null`；与 `gas.*` 汇总同一口径） |
| `recoveryForId` | 非空表示该笔是「某笔代币归集后的原生 gas 回收」，值指向原代币归集的 `id` |
| `errorCode` / `errorNote` | 失败流水必带错误码与原因（无静默丢弃） |
| `attempts` | 重试次数（失败只重广播同一笔已签名交易） |
| `createdAt` | 记录创建时间 |

同一订单出现多行的典型情况：多币种各一笔；代币归集后原生 gas 回收再记一笔（`recoveryForId` 指回）；失败终态后下一轮新建归集单；确认后地址再达标再次归集。

### 6.4 余额

| 接口 | 说明 |
|---|---|
| `GET /v1/account/balance?address=&chain=&token=` | 任意地址单币余额，返回 `{chain,address,token,balance,decimals,raw}` |
| `POST /v1/account/balances/batch` | ≤ 200 条，单条失败隔离 |
| `GET /v1/account/balances` | 租户概览：地址数、待审提现、今日入账/出金 |
| `GET /v1/account/hot-wallet/balances` | 热钱包每链原生币 + 代币快照 |

---

## 7. Webhook

### 7.1 订阅

- 回调地址由平台在租户上配置（`webhook_url`）。
- 事件订阅：`GET/PUT /v1/account/tenants/:tenantId/webhook-events`，支持 `*`、`deposit.*` 这类域通配。
- 签名密钥：`GET /v1/account/tenants/:tenantId/webhook-secret`，`whsec_` 开头，可轮换。
- 未配置 `webhook_url` 时不投递；不影响数据落库与查询。

### 7.2 事件

| 事件 | 触发 |
|---|---|
| `deposit.matched` | 发现入账（未确认） |
| `deposit.confirmed` | 达到确认数 |
| `deposit.reorged` | 链上重组冲正 |
| `deposit.late` | 超期来款（别名 `late_deposit`） |
| `deposit.wrong_chain` | 错链来款 |
| `address.expired` / `address.archived` | 地址过期/归档 |
| `sweep.confirmed` / `sweep.failed` | 归集成功/失败 |
| `sweep.gas_insufficient` | 热钱包 gas 不足（30 分钟/租户/链去重） |
| `withdrawal` / `failed` | 提现成功/失败 |

> 注意：提现没有 `withdrawal.confirmed` 这类命名，成功事件就是 `withdrawal`。

`deposit.late` / `deposit.wrong_chain` 的 payload 额外带 `reason` 字段（向后兼容，
其它事件无此字段）：

| reason | 含义 |
|---|---|
| `expired` / `archived` / `swept` | 地址已过期 / 已归档 / 已归集 |
| `wrong_chain` | 同一地址在非建址链来款 |
| `wrong_token` | 币种精度已知，但不等于建址时的 `tokenExpected` |
| `unknown_token` / `unknown_mint` | 币种精度未知（未登记且非默认稳定币），EVM / Solana |
| `underpaid` / `overpaid` | 与 `amountExpected` 不符（该笔同时正常入账） |
| `blacklisted` / `over_limit` | 收款风控命中（不入账） |

`unknown_token` / `unknown_mint` 时 `amount` 不可直接用，请用 `amountAtomic`
配合该币种 decimals 换算。

### 7.3 请求

```http
POST /your-callback
Content-Type: application/json
X-Keel-Signature: v1=<hex>
X-Keel-Event: deposit.confirmed
X-Keel-Timestamp: 1730000000
X-Keel-Delivery: <event_id>
```

```json
{
  "event_id": "…",
  "event_type": "deposit.confirmed",
  "payload": {
    "version": 1, "event": "deposit.confirmed", "chain": "bsc",
    "reference": "ORDER-2026-0001", "txHash": "0x…", "logIndex": 0,
    "blockNumber": 12345678, "confirmations": 12,
    "token": "USDT", "tokenAddress": "0x55d3…", "decimals": 18,
    "amount": "100", "amountAtomic": "100000000000000000000",
    "from": "0x…", "to": "0x…", "reorged": false
  },
  "timestamp": "2026-11-17T08:41:15.010Z"
}
```

**信封结构（2026-11-18 补充）**：顶层只有 `event_id` / `event_type` / `payload` / `timestamp` 四个键，
业务字段（`reference`、`chain`、`amount`、`txHash` 等）**一律在 `payload` 内**，不要只解析顶层。
顶层 `timestamp` 是事件创建时间，**不参与验签**；验签用的是 header 的 `X-Keel-Timestamp`（投递时刻），
且 `X-Keel-Delivery` 与 `event_id` 严格相等。

### 7.4 验签

签名串是 `"{X-Keel-Timestamp}.{event_id}.{rawBody}"`，算法 HMAC-SHA256，密钥为 `whsec_...`：

```js
import crypto from 'crypto';

export function verifyKeelSignature(rawBody, headers, secret) {
  const ts = headers['x-keel-timestamp'];
  const got = String(headers['x-keel-signature'] || '');
  if (!ts || !got.startsWith('v1=')) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false; // 5 分钟容忍

  const eventId = JSON.parse(rawBody).event_id;
  const expected = 'v1=' + crypto
    .createHmac('sha256', secret)
    .update(`${ts}.${eventId}.${rawBody}`)
    .digest('hex');

  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(got));
}
```

要点：

- 必须用**原始 body 字符串**验签，不要先 `JSON.parse` 再 `JSON.stringify`。
- 时间戳偏差超过 300 秒视为重放，直接拒绝。
- 返回 2xx 才算投递成功。

### 7.5 重试与幂等

- 单事件最多 **3 次投递**（首次 + 2 次重试）：首次失败后按 **+2s / +4s** 排期（该值是最小退避，
  实际由投递 worker 每 5s 轮询驱动，观测量级为 5s 间隔），第 3 次仍失败即进死信并通知租户 owner。
- 单次投递超时 10s；非 2xx、超时、连接失败均计为失败。
- 语义为 **at-least-once**，可能重复投递；用 `X-Keel-Delivery` 或 `event_id` 做幂等。
- 也可以只按业务键幂等：`(event_type, reference, txHash, logIndex)`。
- 死信不影响后续补投：运维可对同一事件重置后重投，`X-Keel-Delivery` 保持不变。

---

## 8. 归集（Sweep）

### 8.1 工作方式

- 定时器默认 **30 秒/轮**；也可 `POST /v1/account/sweep` 手动触发。
- 归集对象：已入账的订单地址（`status=funded`）与长期地址池中的 active 地址；**不看地址是否过期**。
- 归集目标：你在平台配置的**自持金库地址**（EVM 一个、Solana 一个），平台不持有金库私钥。
- 代币归集只处理**租户代币白名单**内的合约；白名单通过 `POST /v1/account/tenants/:tenantId/tokens` 登记。

### 8.2 阈值

- 归集目标地址与阈值由平台按租户配置（可随时调整，变更走对接人）。
- 阈值优先级：分链阈值 > 全局阈值，单位是**原生币的人类可读数量**（如 `0.05` 表示 0.05 BNB）。
- 代币阈值取 `max(分链阈值折算成代币数量, minSweepAmount)`。
- 低于阈值或不覆盖 gas 的余额会留在地址上累计，不会强行归集。

### 8.3 gas 从哪来

- **原生币归集**：从被归集地址自身的余额里扣 gas，不需要热钱包。
- **代币归集**：源地址缺原生币时，从**同租户同链热钱包**自动 top-up，再执行代币转账。
  单地址打款额按 `86,000 gas（代币转账 65k + 余气回收 21k）× 实时 gasPrice × 1.5` 计算，
  只受按链防尘下限约束（`SWEEP_GAS_TOPUP_FLOOR_BY_CHAIN`，默认 eth `0.00005` / bsc `0.00002` / base `0.000005`）。
- **这条链路是全自动的，你只需要「设归集门槛 + 热钱包里有 gas」，不需要调用任何接口**：
  1. 入账即预热：扫描到代币入账后立即排 top-up，不等归集轮询；
  2. 归集前兜底：签名前仍缺 gas 会再补一次；归集因 gas 不足失败时也会补；
  3. 余气回收：归集确认 / 失败 / 回滚后，把余额扣掉本笔 gas 和按链预留打回**同一热钱包**；
  4. 闲置回收：预充后 7 天仍无归集活动的地址，余气自动收回热钱包（可配天数 / 关闭）。
- top-up 是**预付款**：按链预留（`SWEEP_GAS_RESERVE_BY_CHAIN`，默认 eth `0.00005` / bsc、base `0.000005`）只是 gas 波动的安全垫，
  千级地址的沉淀 ≈ 0.005 BNB，而不是按 ETH 口径 0.0005 算出的 0.5 BNB。
- 批量预热 / 充值后批量恢复属于**运维能力**（`POST /v1/internal/waas/gas/topup`，仅内部 ops key），
  不开放给商户侧；正常收款归集不需要它。
- 热钱包余额不足会发 `sweep.gas_insufficient` 并把该笔归集标为 `INSUFFICIENT_GAS`。

**热钱包余额建议**（浮存，不是消耗）：

| 链 | 建议余额 | 说明 |
|---|---|---|
| BSC | ≥ 0.01 BNB | 约 500 个地址预热（0.00002/地址），归集后自动回流 |
| Base | ≥ 0.005 ETH | 约 1000 个地址预热（0.000005/地址） |
| Ethereum | ≥ 0.02 ETH | 约 400 个地址预热（0.00005/地址）；主网 gas 波动大，留余量 |
| Solana | ≥ 0.05 SOL | 作为 fee payer，并覆盖首次 ATA rent |

Solana 还有两项固定成本：签名费 `10,000 lamports/笔`（订单地址 + fee payer 两个签名）；首次给目标地址建 ATA 的 rent 以链上实时查询为准（约 0.0015–0.002 SOL，不是常量，且是锁在你金库 ATA 里的押金、可关账赎回）。

### 8.4 状态与错误

```text
pending ──▶ signed ──▶ broadcast ──▶ confirmed
                                └──▶ failed
```

失败只**重广播同一笔已签名交易**，不会产生第二笔转出；超过最大尝试次数置 `failed`，下一轮会新建归集单重试。

错误码：`INSUFFICIENT_GAS`、`INSUFFICIENT_BALANCE`、`GAS_SOURCE_LOW`、`NONCE_CONFLICT`、`CHAIN_CONGESTED`、`INVALID_TARGET`、`REVERTED`、`NO_SIGNER`、`NO_FEE_PAYER`、`TOKEN_ACCOUNT_NOT_FOUND`、`UNKNOWN`。

查询：

```bash
GET /v1/account/sweeps?status=confirmed
GET /v1/account/sweeps?since=2026-11-30T00:00:00Z&until=2026-12-01T00:00:00Z
GET /v1/account/sweeps/gas?from=2026-11-01&to=2026-11-30
GET /v1/account/billing/sweeps
```

`sweeps` 列表分页与水位：

- `status` / `chain` / `limit` / `offset`：`limit` 默认 100、上限 500。
- 水位增量：传 `since`（**含**，`created_at >= since`）/ `until`（**不含**，`created_at < until`），支持 ISO 8601 或毫秒时间戳。
- 排序：带 `since` 时按 `created_at ASC, id ASC` 稳定升序（滚动拉取不漏不重）；不带时按 `created_at DESC, id DESC`（最新在前）。
- 去重：每行有稳定 `id`，同一时间戳的多行也不会乱序；客户端按 `id` 去重即可实现 at-least-once 消费。

---

## 9. 提现（C 端 / 管理员）

- `POST /v1/account/withdraw`：**钱包签名 + TOTP**，不是 API Key。
- 必填：`externalUserId`、`toAddress`、`amount`；可选 `token`（默认 `*` 原生币）、`chain`、`reference`。
- Solana 提现必须显式传 `chain=solana`，地址是 base58 且**大小写敏感**。
- 幂等：同租户同 `reference` 重复提交返回原单，HTTP 200 且 `duplicate: true`。
- 审核：租户可设 `reviewMode=manual`；单笔 ≥ `$10,000` 触发双人审批（可配）。
- 手续费：按租户费率（固定/百分比 + 上下限）计算，返回 `fee`、`actualAmount`、`feeType`；Solana 额外返回 `networkFee`、`ataRent`。
- 状态机：`pending_review → pending_second_approval → approved → processing → confirmed`，任一环节可 `rejected` / `failed`。
- 仅 `confirmed` / 失败才发 Webhook；查询用 `GET /v1/account/withdrawals`。

---

## 10. 限额、配额与计费

| 项 | 值 |
|---|---|
| 全局限流 | 100 请求 / 分钟 / IP |
| 建址限流 | 20 rps / 租户 |
| 地址总量 / 日增 | 100,000 / 1,000 |
| 批量建址 / 批量余额 / 单轮归集 / 导出 | 100 / 200 / 50 / 5,000 |
| 归集计费 | BSC、Base `$0.01/笔`；Ethereum `$0.05/笔` |
| 链上 gas | 由租户热钱包承担，平台不代付 |
| 建址、查询、Webhook | 免费 |

---

## 11. 错误码

| code | HTTP | 含义 |
|---|---|---|
| `INVALID_INPUT` | 400 | 参数缺失/格式错误 |
| `UNAUTHORIZED` | 401 | 未鉴权或 Key 无效 |
| `FORBIDDEN` | 403 | IP 不在白名单 / scope 不足 / 角色不足 |
| `NOT_FOUND` | 404 | 资源不存在或无权查看 |
| `REFERENCE_CHAIN_MISMATCH` | 409 | 同 `reference` 跨 EVM/Solana 复用 |
| `ADDRESS_ALREADY_IN_USE` | 409 | 地址冲突 |
| `NOT_CONFIGURED` | 409 | 租户能力未配置（如未配归集地址） |
| `INSUFFICIENT_BALANCE` | 402 | 余额不足 |
| `RATE_LIMITED` | 429 | 限流或配额超限 |
| `NOT_SUPPORTED` | 400 | 当前环境/租户不支持该能力（如 Solana 未放行） |
| `SOLANA_NETWORK_MISMATCH` | 400 | 沙箱/生产网络不匹配 |
| `INTERNAL` | 500 | 服务端异常，可重试并联系对接人 |

高频业务文案：

```
400 reference (or orderId) is required, 1-100 chars
400 expiresIn must be between 0 and 604800 seconds
400 decimals required for SPL mint
400 tenant sweep not configured (missing sweep_address or sweep_threshold)
403 API key lacks required scope: <scope>
429 Address creation rate limit exceeded (20 rps)
```

---

## 12. 上线验收清单

- [ ] 沙箱完成建址 → 入账 → Webhook → 对账 → 归集结环
- [ ] Webhook 验签通过，重复投递可幂等
- [ ] 少付、多付、错链、超期来款均有可查记录
- [ ] `reference` 重放返回原地址（`isNew: false`）
- [ ] Key 按用途拆分并绑定固定出口 IP
- [ ] 金库地址已确认（EVM / Solana 各一），归集阈值与代币白名单已配置
- [ ] 热钱包余额覆盖并发归集（EVM ≥0.01，Solana ≥0.05 SOL）
- [ ] 对账差异为 0，`/orders/:reference/reconciliation` 数据一致

---

## 13. 文档索引

| 文档 | 内容 |
|---|---|
| [openapi/waas.yaml](./openapi/waas.yaml) | OpenAPI 3.0 契约（端点、字段、状态码） |
| [WAAS_EXTERNAL_SUMMARY.md](./WAAS_EXTERNAL_SUMMARY.md) | 能力摘要、指标、计费口径 |
| [WAAS_RECEIVE_ADDRESS_SLA.md](./WAAS_RECEIVE_ADDRESS_SLA.md) | 收款地址 SLA、幂等与 Webhook 规范 |
| [SDK_INTEGRATION.md](./SDK_INTEGRATION.md) | SDK 接入与代码样例 |
| [SOLANA_CUSTODY_RUNBOOK.md](./SOLANA_CUSTODY_RUNBOOK.md) | Solana 托管运维与故障处置 |
| [PRICING.md](./PRICING.md) | 计费明细 |

联调支持：请通过商务对接人拉技术支持群，提供租户 ID、`reference`、`txHash` 与请求时间，便于快速定位。
