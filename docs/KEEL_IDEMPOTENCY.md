# Keel 幂等键语义规范（T1.5）

> 状态：冻结 ｜ 关联：[KEEL_CONTRACT_V1.md](./KEEL_CONTRACT_V1.md) §4
> 用途：统一全模块写操作的幂等键 `reference` 语义。

## 1. 语义

- **`reference`**：调用方生成的幂等键，唯一标识一次「业务写操作」。
- **幂等行为**：相同 `reference` 的重复请求**不重复执行副作用**（不重复入账/扣费/转账/签发），返回首次结果。
- **可核验**：`GET /v1/payment/settlement/{reference}` 可读回单笔结算，供对账/风控交叉核对。

## 2. 生成规则

- 调用方生成，全局唯一。推荐格式：`<业务前缀>_<uuid>`（如 `charge_9f2c...`）。
- 链上写操作可直接用 **tx hash** 作为 `reference`。
- 幂等键一经使用即绑定结果；重复提交返回首次结果，不报错。

## 3. 各模块写操作幂等要求

| 模块 | 写操作 | reference | 状态 |
|---|---|---|---|
| payment | `charge` | ✅ 必填 | 已实现（范式） |
| payment | `pay` | ✅ 必填 | 已实现 |
| payment | `verifyPayment` | ✅（资金 txHash 即 reference，即载荷内 `payload.txHash`） | 已实现（入口为 facilitator verify） |
| wallet | `send` | ✅ 必填（防重复转账） | ✅ 已实现（`uq_transactions_reference` 唯一索引 + 命中即返既有 tx） |
| wallet | `create` | 天然幂等（user_id+chain） | ✅ 已实现（`uq_custodial_wallets_user_chain` 唯一索引 + 并发撞键回读既有钱包） |
| wallet | `session/execute` | ✅ 提供即生效（≤128 字符） | ✅ 已实现（2026-10-23，`aa_idempotency`；防 relay 持 session key 重试二次执行） |
| wallet | `session/userops` | ✅ 提供即生效 | ✅ 已实现（同上；不重复广播/扣费） |
| wallet | `session/revoke` | ✅ 提供即生效 | ✅ 已实现（同上） |
| wallet | `session/replace/submit` | ✅ 提供即生效 | ✅ 已实现（同上） |
| account | `subscribe` | ✅ 提供即生效（≤100 字符） | ✅ 已实现（`uq_subscriptions_reference`；缺省时保持旧行为，前端零改动） |
| account | `apikey_create` | ✅ 必填（幂等签发） | ✅ 已实现（`uq_keel_api_keys_reference`；重复请求返回元信息 + masked key，不回明文） |
| data | 查询为主 | — 无关键写操作 | — |

## 4. 实现约定

- 服务端幂等实现以 **唯一约束（`ON CONFLICT (reference) DO NOTHING`）** 或等价机制保证。
- payments 已是范式：`payment_credits.reference` 唯一、`payment_access_log.ref_id` 唯一、`payment_transfers.reference` 唯一。
- **waas 落地（T1.5，2026-10-14）**：
  - `transactions`：`uq_transactions_reference`（部分唯一，reference 非空）；`send` 命中即返既有 tx。
  - `custodial_wallets`：`uq_custodial_wallets_user_chain`（user_id+chain）；并发撞键回读既有钱包。
  - `subscriptions`：`uq_subscriptions_reference`（部分唯一）；`subscribe` 命中即返既有订阅意图。
  - `keel_api_keys`：`uq_keel_api_keys_reference`（部分唯一）；`apikey_create` 命中返回元信息 + `key_hint`（masked），明文仅首次返回。
  - 唯一索引均为部分唯一（`WHERE reference IS NOT NULL AND reference <> ''`），不阻断无 reference 的旧调用（前端零改动）。
- **aa-relay 落地（2026-10-23）**：表 `aa_idempotency`（`reference` 主键 + `request_hash` + `status` + `user_op_hash` + `response` JSONB）。
  - 首次写入 `in_flight`，成功后置 `completed` 并落首次响应；重放直接回放该响应。
  - 同 `reference` 但请求指纹（chain/sessionId/to/data/value 或 userOpHash）不同 → `409 REFERENCE_CONFLICT`。
  - 执行失败（4xx/5xx）删除记录，允许同键重试；TTL 默认 24h（`AA_IDEMPOTENCY_TTL_MS`）。
  - 未传 `reference` → 完全不介入，行为与旧版一致。
- Phase 2/3 各服务落地时，写操作表统一加 `reference` 唯一列。
