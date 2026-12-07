# Keel 对外契约 v1

> 状态：冻结（Phase 0 / T0.2）｜ 基线版本 `1.0.0`
> 关联：[ARCHITECTURE.md](./ARCHITECTURE.md)、[INFRAX_REFACTOR_BLUEPRINT.md](./INFRAX_REFACTOR_BLUEPRINT.md)

本契约定义外部 B 端接入 Keel 的五项硬性约定：**端点、鉴权、错误体、幂等键、版本**。三者接入方式（SDK / REST / MCP）共用同一套语义。

---

## 1. 端点规范

- **baseUrl**：`https://keel.codes`
- **前缀**：`/v1/<module>/<action>`（module = `payment | wallet | data | account`）
- 所有请求体/响应体为 `application/json`。

| 模块 | 端点 | 方法 |
|---|---|---|
| payment | `/v1/payment/charge` | POST |
| payment | `/v1/payment/pay` | POST |
| payment | `/v1/payment/x402/verify` | POST |
| payment | `/v1/payment/balance` | GET |
| payment | `/v1/payment/orders` | GET |
| payment | `/v1/payment/settlement/{reference}` | GET |
| payment | `/v1/payment/access` | POST |
| wallet | `/v1/wallet/create` `/v1/wallet/import` | POST |
| wallet | `/v1/wallet/sign` `/v1/wallet/send` | POST |
| wallet | `/v1/wallet/chain` | POST |
| wallet | `/v1/wallet/balance` | GET |
| wallet | `/v1/wallet/safe/*` `/v1/wallet/session/*` | POST |
| wallet | `/v1/wallet/mpc/*` | POST/GET |
| wallet（JSON-RPC 2.0） | `/v1/bundler/{chain}`（标准 ERC-4337 Bundler RPC，6 方法） | POST |
| data | `/v1/data/bars` `/v1/data/tickers` `/v1/data/factors` `/v1/data/factors/graph` `/v1/data/predictions` `/v1/data/events` | GET |
| data | `/v1/data/rag` | POST |
| account | `/v1/account/tenant` `/v1/account/apikey` `/v1/account/subscription` | POST |
| account | `/v1/account/tenant/{id}` | GET |

> **补充（2026-10-15，随 T1.7~T1.10 落地）**：① `/v1/wallet/sign` 为**统一签名入口**——按 body 形态分派 `message`/`digest`/`typedData`/`email` 四类（见 [KEEL_WALLET_MODULE.md §4](./KEEL_WALLET_MODULE.md)）；② `/v1/account/tenant/{id}` 为租户查询；③ `/v1/account/apikey/verify` 为**内部**端点（`X-Service-Key`，网关 key→module 校验用，不对 B 端暴露）；④ mpc 非签名面 canonical 已定名 **`/v1/wallet/mpc/*`**（15 条：onboarding / 解锁会话 / EVM 链上 / Solana）；⑤ 旧计费面 `/v1/payment/{plans,ledger-balance}` 已于 2027-03-31 退役（网关 `410 Gone`），改用 B1 `GET /v1/billing/catalog?kind=pack` / `GET /v1/billing/balance`（见 [KEEL_WALLET_MODULE.md §9](./KEEL_WALLET_MODULE.md)）。

**示例**（收费）：

```
POST /v1/payment/charge
Authorization: Bearer sk_payment_xxx
{ "payer": "0x…", "amountWei": "1000000000000000", "method": "x402", "reference": "charge_1", "metadata": { "agentId": 1 } }

→ 200
{ "reference": "charge_1", "payTo": "0x…", "priceWei": "1000000000000000", "network": "bsc" }
```

---

## 2. 鉴权规范

- 对外统一 **Bearer API key**，header：`Authorization: Bearer <key>`。
- **按模块订阅发放**：`payment / wallet / data / account` 四模块各一个 key，用户订阅哪个模块持有哪个 key（1~4 个）。
- key 形态统一，前缀标识模块：`sk_payment_*`、`sk_wallet_*`、`sk_data_*`、`sk_account_*`。
- 服务间调用统一 `X-Service-Key`（对 B 端不可见）。
- 钱包「签名/发交易」操作额外需要钱包签名（`x-wallet-*`），属安全必需，非通用鉴权。

**未授权**：`401 { "code": "UNAUTHORIZED", "message": "invalid or missing api key" }`
**跨模块访问**（用 payment key 调 wallet）：`403 { "code": "FORBIDDEN", "message": "key not subscribed to this module" }`

---

## 3. 错误体规范

- 统一格式：`{ "code": string, "message": string, "details?": object }`
- HTTP 状态码与 `code` 绑定；SDK 抛类型化错误（携带 `code` + `status`）。

| code | HTTP | 含义 |
|---|---|---|
| `INVALID_INPUT` | 400 | 参数缺失/非法 |
| `UNAUTHORIZED` | 401 | 无 key / key 无效 |
| `FORBIDDEN` | 403 | key 未订阅该模块 / 无权限 |
| `NOT_FOUND` | 404 | 资源/引用不存在 |
| `NOT_CONFIGURED` | 409 | 该模块/rail 未配置 |
| `INSUFFICIENT_BALANCE` | 402 | 余额不足 |
| `RATE_LIMITED` | 429 | 限流 |
| `INTERNAL` | 500 | 内部错误 |

**示例**：

```
POST /v1/payment/charge   （缺 amountWei）
→ 400 { "code": "INVALID_INPUT", "message": "amountWei is required" }
```

---

## 4. 幂等键规范

- 所有**写操作**（`charge / pay / verify / settle`）接受幂等键 **`reference`**（调用方生成，如 `charge_1`、tx hash）。
- 相同 `reference` 的重复请求**不重复入账/扣费**，返回首次结果。
- 可核验读取：`GET /v1/payment/settlement/{reference}` 取回单笔结算（`payer/amountWei/asset/chainId/method/settledAt/metadata`），供对账/风控交叉核对。

**示例**：

```
POST /v1/payment/x402/verify  { "x402Version": 2, "paymentPayload": "<base64 PAYMENT-SIGNATURE，内含资金 txHash>" }  → 200 { isValid: true, payer: "0x…" }
再次相同资金 txHash → 200（幂等，不重复入账）
GET /v1/payment/settlement/0x… → 200 { reference, payer, amountWei, asset, chainId, method, settledAt, metadata }
```

---

## 5. 版本规范

- 基线版本 **`1.0.0`**（对外契约 v1 的起点）。
- 每次请求可带 `X-Keel-Version: 1.0.0`（可选）；SDK 默认注入。
- 旧 `0.x` 直接废弃（彻底重构、忽略兼容，O5）。

---

## 6. 冻结约定

- 本契约五项（端点/鉴权/错误体/幂等键/版本）为对外契约基线，任何改动须走版本升级（`1.x` 内向后兼容，破坏性变更升大版本）。
- 内部实现（rail / 服务 / 分片 / chain-rpc 分 key）对 B 端不可见，不在本契约范围。
