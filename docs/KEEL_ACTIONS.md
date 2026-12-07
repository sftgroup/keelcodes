# Keel 4 模块动作面定义（T0.4）

> 状态：冻结（Phase 0 / T0.4）｜ 关联：[ARCHITECTURE.md](./ARCHITECTURE.md)、[KEEL_CONTRACT_V1.md](./KEEL_CONTRACT_V1.md)
> 用途：定义 4 模块全部对外动作的方法签名 / 参数 / 返回，作为 T1.7~T1.10 SDK 落地的直接输入。
> 约定：动作用**外部任务动词**；`reference` 为幂等键；错误体 `{code,message,details?}`。

---

## 1. payment 收付（40 动作）

| 动作 | 签名 | 关键参数 | 返回 |
|---|---|---|---|
| `charge` | `charge(p: ChargeParams)` | `payer`、`amountWei`、`method`（rail）、`asset`、`chain`、`reference`、`metadata` | `{ reference, payTo, priceWei, network }` |
| `pay` | `pay(p: PayParams)` | `payee`、`amountWei`、`asset`、`reference`、`metadata` | `{ reference, settled, transferId }` |
| `verifyPayment` | `verifyPayment(paymentPayload, paymentRequirements?)` | `paymentPayload`（base64 x402 v2 `PAYMENT-SIGNATURE`）、`paymentRequirements?` | `{ isValid, invalidReason?, payer? }` |
| `balance` | `balance(address, asset?)` | `address`、`asset` | `{ address, balanceWei }` |
| `orders` | `orders(p: OrdersParams)` | `limit`、`offset`、`status`、`subscriber` | `{ orders: PaymentOrder[] }` |
| `settlement` | `settlement(reference)` | `reference` | `{ reference, payer, amountWei, asset, chainId, method, settledAt, metadata }` |
| `access` | `access(resource, subscriber?)` | `subscriber`、`resource` | `{ active }` 或 402 `{ priceWei, payTo, resource, resumeRef, mode }` |

**ChargeParams 示例**：

```ts
interface ChargeParams {
  payer: string
  amountWei: string
  method: 'x402' | 'a2a' | 'batch' | 'invite'
  asset?: string          // NATIVE_ASSET 或 ERC20 地址
  chain?: string          // bsc | ethereum | base | ...
  reference: string       // 幂等键
  metadata?: Record<string, unknown>
}
```

### 1.1 完整动作面（SDK 2.2.0，共 40）

| 分组 | 方法 |
|---|---|
| 核心（10） | `charge` `pay` `verifyPayment` `supported` `balance` `orders` `settlement` `access` `plans` `ledgerBalance` |
| 通道 / 订阅详情（3） | `info` `subscriptionDetail` `price` |
| a2a 链上意图（4） | `a2aCreate` `a2aSettle` `a2aDirectSettle` `a2aCancel` |
| 批量收款（4） | `batchCreate` `batchSettle` `batchGet` `batchCancel` |
| 账单邀请（6） | `inviteCreate` `inviteList` `inviteGet` `inviteCancel` `inviteSettle` `invitePay` |
| 账本转账（5） | `transferCreate` `transferList` `transferGet` `transferConfirm` `transferCancel` |
| 周期扣费（2） | `period.charge` `period.authorization` |
| 托管 escrow（6） | `escrow.charge` `escrow.refund` `escrow.balance` `escrow.info` `escrow.relayerStatus` `escrow.solanaVerify` |

> MCP 工具：`payment_*` 共 33 个（比 SDK 少 `supported`，facilitator 发现走 REST；另含 B 端代播费余额/自助充值两个公开端点工具）。

---

## 2. wallet 钱包（66 动作）

| 动作 | 签名 | 关键参数 | 返回 |
|---|---|---|---|
| `create` | `create(p: CreateWalletParams)` | `type`（`waas\|mpc\|safe\|aa`）、`chain` | `{ walletId, address }` |
| `import` | `import(p: ImportWalletParams)` | `seed` / `privateKey`、`type` | `{ walletId, address }` |
| `sign` | `sign(p: SignParams)` | `walletId`、`message \| typedData \| digest`、`chain` | `{ signature, address }` |
| `send` | `send(p: SendParams)` | `walletId`、`to`、`amount`、`chain`、`tokenAddress?` | `{ txHash, status }` |
| `chain` | `chain(p: ChainParams)` | `chain`、`method`、`params`（读）/ `rawTransaction`（广播） | `{ result }` / `{ txHash }` |
| `balance` | `balance(p: WalletBalanceParams)` | `address`、`chain`、`token?` | `{ balance }` |
| `safe` | `safe.propose / confirm`（`execute` 已下线） | `safeAddress`、`to`、`value`、`data` / `safeTxHash`、`signature` | `{ safeTxHash }` / `{ sigCount, threshold }` |
| `session` | `session.create / revoke / execute` | `sessionId`、`chain`、`to`、`data`、`value?`；`create` 另支持 `owner`、`permissions`、`validUntil`、`signer?` | `{ sessionId }` / `{ revoked }` / `{ executionId, txHash }` |

> 内部隐藏：`type` 参数决定走 WaaS / MPC(TSS) / Safe / AA(ERC-4337)；`chain` 走 chain-rpc 聚合层读写；`session` 走 aa-relay。

> **2026-11-15 变更**：服务端 `/v1/wallet/safe/execute`、`/execute-ready` 已下线（平台不再代付 gas）。`safe.execute` / `safe.executeReady` 暂无对应端点；执行改为**签名人钱包广播 `execTransaction`**：`GET /v1/wallet/safe/:address/exec-payload?safeTxHash=` → `eth_sendTransaction({to: safeAddress, data: calldata})` → `POST /v1/wallet/safe/:address/executed`。

### 2.1 完整动作面（SDK 2.2.0，共 68；= MCP `wallet_*` 62 + 6）

| 分组 | 方法 |
|---|---|
| 顶层（13） | `create` `import` `sign` `send` `estimateGas` `sweep` `txStatus` `chain` `balance` `address` `transactions` `batch` `batchProgress` |
| chainRpc（7） | `status` `health` `subscription.{plans,checkout,paymentCheck,verify,usage}` |
| safe（13） | `dashboard` `list` `info` `create` `propose` `confirm` ~~`execute`~~ `updateOwners` `retry` ~~`executeReady`~~ `sync` `status` `riskCheck` |
| session（3） | `create` `revoke` `execute` |
| session.solana（15） | `deriveAccount` `createAccount` `installPolicy` `executePolicy` `createPolicyTransaction` `createProposal` `approveProposal` `executePolicyTransaction` `removePolicy` `executePolicyPayload` `closeSettings` `closeTransaction` `execute` `removeSigner` `submit` |
| mpc（17） | `sendCode` `register` `recover` `status` `wallets` `sessionUnlock` `sessionLock` `sessionStatus` `balance` `signMessage` `signTypedData` `sendTransaction` `contractRead` `contractWrite` `gasEstimate` `signSolana` `sendSolanaTransaction` |

---

## 3. data 数据（48 动作）

| 动作 | 签名 | 关键参数 | 返回 |
|---|---|---|---|
| `bars` | `bars(p: BarsParams)` | `symbol`、`timeframe`、`marketType`、`start`、`end`、`limit` | `{ symbol, bars }` |
| `tickers` | `tickers(p: TickersParams)` | `symbols`、`marketType` | `{ items, missing }` |
| `factors` | `factors(p: FactorsParams)` | `symbols`、`category` | `{ factors, values }` |
| `graph` | `graph(p: GraphParams)` | `symbol` / `entity` | `{ entities, edges }` |
| `predictions` | `predictions(p: PredictParams)` | `model`（`bolt\|moirai\|timesfm`）、`symbol` | `{ predictions }` |
| `events` | `events(p: EventsParams)` | `chain`、`address`、`contract`、`eventType`、`fromBlock`、`limit` | `{ events }` |
| `rag` | `rag(p: RagParams)` | `query`、`topK?` | `{ results }` |

> 内部隐藏：`bars/tickers` 走 collector+data；`events` 走 dc；`factors/graph` 走 data；`predictions` 走 ml-service；`rag` 走 ragservicer。

### 3.1 完整动作面（SDK 2.2.0，共 48）

| 分组 | 方法 |
|---|---|
| 核心（7） | `bars` `tickers` `factors` `graph` `predictions` `events` `rag` |
| 行情 / 符号 / 快照（7） | `ticker` `symbols` `symbolSearch` `symbolResolve` `brokerPolicy` `factorsHistory` `snapshots` |
| DC 数据中心（11） | `stats` `checkpoints` `plans` `tokens` `chains` `eventCategories` `eventStats` `subscriptionSubscribe` `subscriptionPaymentCheck` `subscriptionVerify` `subscriptionUsage` |
| `market` 子域（12） | `search` `hot` `candles` `price` `trackToken` `listTracked` `registerEvent` `subscriptionPlans` `subscriptionCheckout` `subscriptionPaymentCheck` `subscriptionVerify` `subscriptionUsage` |
| `factorFactory` 子域（5） | `start` `status` `result` `list` `cancel` |
| 流与自助 Key（6） | `stream` `myKeys.list` `myKeys.create` `myKeys.claim` `myKeys.rotate` `myKeys.remove` |

> MCP 工具：`data_*` 共 43 个（比 SDK 多 `data_price`——Binance 实时代币价，走公共 API；SDK 侧无同名方法，REST 直连 `GET /v1/data/price`）。

---

## 4. account 账户自助（12 动作）

| 动作 | 签名 | 关键参数 | 返回 |
|---|---|---|---|
| `tenant` | `tenant.create / get / update` | `name`、`metadata?` | `{ tenantId, name, apiKey }` |
| `apikey` | `apikey.create / revoke` | `module`、`reference`（必填） | 信封 `{ code, message, data }`；`data = { id, module, apiKey, apiKeyMasked?, reused? }` |
| `subscription` | `subscription.get / subscribe / cancel` | `module`、`planId` | `{ module, planId, status }` |

> `apikey` 按模块签发：用户订阅哪个模块，就为哪个模块签发 key（1~4 个）。

### 4.1 完整动作面（SDK 2.2.0，共 12；= MCP `account_*` 7 + 5）

| 分组 | 方法 |
|---|---|
| `tenant`（2） | `create` `get` |
| `apikey`（2） | `create` `revoke` |
| `subscription`（3） | `get` `subscribe` `cancel` |
| 租户资源面（5） | `withdraw` `withdrawals` `balances` `transactions` `hotWalletBalances` |

> 与 §4 冻结定义的差异（以 2.2.0 实现为准）：无 `tenant.update`、无 `apikey.rotate`。
> **参数变更（SDK 2.1.1 / MCP 1.1.1）**：`revoke` 入参由 `apiKey` 改为 **`id`**，请求体为 `{ id }`；轮换仍用 REST `POST /v1/account/apikey/rotate { id }`。
> **类型修正（SDK 2.1.2）**：`apikey.create` 返回 `KeelEnvelope<ApikeyResult>`，`reference` 必填、`tenantId` 废弃；`id` 取自 `data.id`。
> `balances` / `transactions` / `hotWalletBalances` 需在 `KeelConfig` 配置 `tenantApiKey`（`x-api-key`）。

---

## 5. 动作面落地映射

| 动作面 | 落地 task | SDK namespace |
|---|---|---|
| payment 32 动作 | T1.7 | `@keelcodes/sdk/payment` |
| wallet 65 动作 | T1.8 | `@keelcodes/sdk/wallet` |
| data 42 动作 | T1.9 | `@keelcodes/sdk/data` |
| account 7 动作 | T1.10 | `@keelcodes/sdk/account` |
| MCP tools 146（payment 31 / wallet 65 / data 43 / account 7） | T1.11 | `payment_* / wallet_* / data_* / account_*` |
