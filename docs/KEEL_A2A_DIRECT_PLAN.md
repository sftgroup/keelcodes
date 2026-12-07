# A2A Direct 结算方案（payer → payee，平台仅核验）

> 状态：已实现（`@keelcodes/payments` 0.3.0，2026-10-19）｜ 关联：[KEEL_PAYMENT_MODULE.md](./KEEL_PAYMENT_MODULE.md)、[KEEL_ENDPOINTS.md](./KEEL_ENDPOINTS.md)
> 目标：让 A 直接向 B 付款、平台自动确认，资金**不经平台钱包、不入 payer 账本**。

---

## 1. 两种结算模式

| 模式 | 资金流向 | 平台职责 | 账本入账 |
|---|---|---|---|
| `collector`（默认，旧语义） | payer → 平台 collector | `x402.verifyAndCredit` 核验并入账 payer | ✅ `onCredit` |
| `direct`（新增） | payer → **payee 直付** | 只读链上交易做核验（精确 payer/payee/asset/amount + 确认数） | ❌ 不入账、不经手资金 |

`direct` 模式不依赖 x402：实例未配置 x402 也可用。

---

## 2. API 契约

### 2.1 创建意图（phase 1）

`POST /v1/payment/a2a`（引擎内 `/payments/a2a`）

```jsonc
{
  "subscriber": "0xPayer",          // payer（必填）
  "valueWei": "1000000000000000",   // 精确金额（必填）
  "settlementMode": "direct",       // 必填（direct 时）
  "payee": "0xPayee",               // direct 必填：真实收款人
  "asset": "0x0000000000000000000000000000000000000000", // 原生币；或 ERC-20 合约
  "chain": "ethereum",
  "expiresIn": 900,                 // 秒；direct 默认 900，最小 60
  "metadata": { "orderId": "..." }
}
```

返回：

```jsonc
{
  "method": "a2a",
  "paymentId": "a2a_…",
  "amountWei": "1000000000000000",
  "payee": "0xPayee",
  "settlementMode": "direct",
  "expiresAt": "2026-10-19T13:15:00.000Z"
}
```

### 2.2 结算（phase 2）

`POST /v1/payment/a2a/{paymentId}/settle`

```jsonc
{ "txHash": "0x…" }
```

成功（200）：

```jsonc
{
  "paymentId": "a2a_…",
  "settled": true,
  "alreadySettled": false,
  "reference": "0x…",
  "payer": "0xpayer",
  "payee": "0xpayee",
  "asset": "0x0000000000000000000000000000000000000000",
  "amountWei": "1000000000000000",
  "chain": "ethereum",
  "blockNumber": 12345678,
  "confirmations": 12
}
```

### 2.3 取消（幂等）

`POST /v1/payment/a2a/{paymentId}/cancel` → `{ paymentId, status: "closed", cancelled: true|false }`

---

## 3. 链上核验规则

1. 交易已打包且 `receipt.status === 'success'`；
2. 原生币：`tx.to == payee && tx.value == amountWei && tx.from == payer`；
3. ERC-20：intent 指定的 token 合约上存在 `Transfer(from == payer, to == payee, value == amountWei)` 日志；
4. 终局性：`currentBlock - receipt.blockNumber + 1 >= confirmations`。

金额为**精确匹配**（无 `>=` 容差）。

### 默认确认数

| 链槽 | 确认数 | env 覆盖 |
|---|---|---|
| `ethereum` | 12 | `A2A_CONFIRMATIONS_ETHEREUM` |
| `bsc` | 15 | `A2A_CONFIRMATIONS_BSC` |
| `base` | 2 | `A2A_CONFIRMATIONS_BASE` |
| 其他 | 12 | `PaymentsServiceOptions.a2a.confirmations[<slot>]` |

---

## 4. 错误码

| HTTP | code | 场景 |
|---|---|---|
| 400 | `INVALID_INPUT` | 缺 `txHash`；direct 意图缺 payer/payee/valueWei |
| 404 | `NOT_FOUND` | `paymentId` 不存在 |
| 409 | `CONFLICT` | 意图非 direct；已结算；txHash 已被其他 intent 占用 |
| 409 | `EXPIRED` | 意图超过 `expiresAt`（同时置 `closed`） |
| 422 | `INVALID_INPUT` | 链上证据不匹配（收款人 / 金额 / payer / reverted / token 不符） |
| 202 | `PENDING_CONFIRMATIONS` | 交易有效但未达确认数，`{confirmations, required, blockNumber}` |
| 503 | `NOT_CONFIGURED` | store 未实现 `settleA2ADirect` |

202 表示「已看到交易但未终局」，调用方应稍后重试同一 `txHash`。

---

## 5. 状态机与幂等

```
created ──settle(verified)──▶ paid
   │                            │
   └──cancel / expires──────────┴──▶ closed
```

- `payment_a2a_settlements.payment_id` 为主键：同一 intent 重复 settle 返回 `alreadySettled: true`（不重复发事件）；
- `UNIQUE (chain, tx_hash)`：一笔链上转账最多结算一个 intent，冲突返回 409；
- 结算与 intent 置 `paid` 在同一数据库事务内完成。

---

## 6. 数据模型

迁移：`db/migrations/012_payment_a2a_direct.sql`

- `payment_intents` 新增 `payee`、`settlement_mode`、`expires_at`、`settled_tx_hash`、`settled_block`、`settled_block_hash`、`amount_paid_wei`；
- 新表 `payment_a2a_settlements`（链上凭证：chain/tx_hash/block/payer/payee/asset/amount）。

---

## 7. SDK / MCP

```ts
// @keelcodes/sdk/payment（2.0.0）
const intent = await keel.payment.a2aCreate({
  subscriber: payer, valueWei: amount, payee, chain: 'ethereum', settlementMode: 'direct',
})
await keel.payment.a2aDirectSettle(intent.paymentId, txHash)
await keel.payment.a2aCancel(intent.paymentId)
```

MCP 工具：`payment_a2a_create`（新增 `settlementMode` / `expiresIn`）、`payment_a2a_direct_settle`、`payment_a2a_cancel`。

---

## 8. 安全边界

- 平台不持有 payee 私钥、不代付、不经手资金；
- 只接受 intent 绑定的 payer / payee / asset / 精确金额；
- 以链确认数作为终局依据；reorg 超过确认深度的概率由所选链的确认数覆盖；
- `txHash` 全局唯一绑定一个 intent，防止同一笔转账重复结算多个意图。
