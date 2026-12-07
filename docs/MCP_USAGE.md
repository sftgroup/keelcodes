# Keel MCP 接入指南（`@keelcodes/mcp` 1.5.1 / 147 tools）

> 面向 AI Agent、MCP 客户端（Claude Desktop、Cursor、OpenClaw 等）与自动化平台的接入文档。
> 服务：`keel-mcp` 单实例，Streamable HTTP，**147 个工具**，覆盖 `payment / wallet / data / account` 四模块。
>
> 工具定义以 `sftgroup/keel` 仓的 `packages/mcp/src/tools/*.ts` 为准；REST 契约见 [API_ACCESS.md](./API_ACCESS.md)，SDK 见 [SDK_INTEGRATION.md](./SDK_INTEGRATION.md)。

---

## 1. 总览

| 项 | 值 |
|---|---|
| 包 | `@keelcodes/mcp` **1.5.1** |
| 公网入口 | `https://keel.codes/mcp/message` |
| 内网地址 | `http://127.0.0.1:3008/mcp/message`（生产机） |
| 传输 | Streamable HTTP（无状态，`enableJsonResponse: true`） |
| 协议 | JSON-RPC 2.0（MCP） |
| 工具数 | **147** |
| 健康检查 | 公网 `GET /mcp/health`（网关转发）/ 内网 `GET /health`（免鉴权） |

**工具分布**

| 模块 | 工具数 | 前缀 | 覆盖能力 |
|---|---|---|---|
| payment | 33 | `payment_*` | 收费、x402 验付、余额/订单、a2a、批量收款、账单邀请、账本转账、B 端代播费余额/自助充值 |
| wallet | 64 | `wallet_*` | WAAS、Safe 多签、智能账户会话、Solana Squads、MPC 邮箱钱包（含 Solana ed25519）、chain-rpc 状态 |
| data | 43 | `data_*` | K 线/行情/因子/预测/事件/图谱/RAG、DEX 行情、DC 订阅、因子挖掘 |
| account | 7 | `account_*` | 租户、模块 key、模块订阅 |

```
MCP Client ──POST /mcp/message──► keel-mcp :3008
                                     │  @keelcodes/sdk
                                     ▼
                          https://keel.codes/v1/<module>/*
```

---

## 2. 连接与鉴权

### 2.1 入站鉴权（客户端 → MCP）

| 项 | 说明 |
|---|---|
| 白名单 | 服务端 `MCP_API_KEY`，逗号分隔可配多个 |
| 请求头（三选一） | `Authorization: Bearer <key>` / `X-API-Key: <key>` / `X-Service-Key: <key>` |
| 豁免路径 | `GET /health`、`GET /` |
| 失败行为 | 未配置白名单或 key 不匹配 → `401 {"code":"UNAUTHORIZED","message":"unauthorized"}`（fail-closed） |

```bash
curl -s https://keel.codes/mcp/message \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H 'Authorization: Bearer <MCP_KEY>' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

> `MCP_KEY` 由平台签发，与 `sk_<module>_*` 不是同一种 key。B 端只需持有 MCP key，下游模块鉴权由 keel-mcp 出站完成。

### 2.2 出站鉴权（MCP → 网关）

| 方式 | 环境变量 | 说明 |
|---|---|---|
| 服务级旁路（推荐） | `KEEL_SERVICE_KEY` | 以 `X-Service-Key` 直连网关，跳过逐模块 key（仅限可信内部组件） |
| 逐模块 key | `KEEL_API_KEY_PAYMENT` / `_WALLET` / `_DATA` / `_ACCOUNT` | 未配置时回退 `KEEL_API_KEY` |
| **钱包签名（account 工具）** | 无（客户端透传） | MCP **不持有任何私钥**；客户端在 MCP HTTP 请求头携带 `x-wallet-address` / `x-wallet-timestamp` / `x-wallet-signature`，MCP 原样转发给 waas。签名消息 `Keel auth: <timestamp>`（EIP-191；旧前缀 `InfraX auth:` 过渡期内仍接受），服务端 TTL 24h |
| 网关地址 | `KEEL_API_BASE` | 默认 `https://keel.codes` |

> **多租户**：`account_*` 工具的身份由客户端签名决定，MCP 不绑定租户。同一 MCP 实例可服务多个租户，租户之间互不可见。
> 未携带完整三头时，`account_*` 工具直接返回错误（不会发起下游请求），提示补充签名头。

```bash
# account 工具调用示例：客户端自行签名后，三头随 MCP 请求一起发送
TS=$(date +%s%3N)
SIG=$(cast wallet sign --private-key "$TENANT_OWNER_PK" "Keel auth: $TS")
curl -s https://keel.codes/mcp/message \
  -H "Authorization: Bearer $MCP_KEY" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H "x-wallet-address: $TENANT_OWNER_ADDR" \
  -H "x-wallet-timestamp: $TS" \
  -H "x-wallet-signature: $SIG" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"account_apikey_revoke","arguments":{"id":"key_abc123"}}}'
```

```typescript
// JS 客户端（viem）
import { privateKeyToAccount } from 'viem/accounts'
const account = privateKeyToAccount(process.env.TENANT_OWNER_PK as `0x${string}`)
const timestamp = String(Date.now())
const signature = await account.signMessage({ message: `Keel auth: ${timestamp}` })
await fetch('https://keel.codes/mcp/message', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${process.env.MCP_KEY}`,
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'x-wallet-address': account.address,
    'x-wallet-timestamp': timestamp,
    'x-wallet-signature': signature,
  },
  body: JSON.stringify({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'account_apikey_revoke', arguments: { id: 'key_abc123' } },
  }),
})
```

> B 端无需配置这些变量；它们属于 keel-mcp 的部署配置。

### 2.3 健康检查

```bash
curl -s https://keel.codes/mcp/health
# {"status":"ok","name":"keel","transport":"http","tools":147}

curl -s http://127.0.0.1:3008/health
```

---

## 3. 协议与调用样例

### 3.1 初始化

```bash
curl -s -X POST https://keel.codes/mcp/message \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H 'Authorization: Bearer <MCP_KEY>' \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "initialize",
    "params": {
      "protocolVersion": "2024-11-05",
      "capabilities": {},
      "clientInfo": { "name": "my-agent", "version": "1.0.0" }
    }
  }'
```

初始化后可选发送通知（无 `id`，服务端不返回 body）：

```json
{"jsonrpc":"2.0","method":"notifications/initialized"}
```

### 3.2 列出工具

```bash
curl -s -X POST https://keel.codes/mcp/message \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H 'Authorization: Bearer <MCP_KEY>' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
```

返回 `result.tools[]`，每项含 `name`、`description`、`inputSchema`。

### 3.3 调用工具

```bash
curl -s -X POST https://keel.codes/mcp/message \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H 'Authorization: Bearer <MCP_KEY>' \
  -d '{
    "jsonrpc": "2.0",
    "id": 3,
    "method": "tools/call",
    "params": {
      "name": "data_bars",
      "arguments": { "symbol": "BTC/USDT", "timeframe": "1d", "limit": 100 }
    }
  }'
```

**返回结构**

```json
{
  "jsonrpc": "2.0",
  "id": 3,
  "result": {
    "content": [
      { "type": "text", "text": "{\"symbol\":\"BTC/USDT\",\"bars\":[...]}" }
    ]
  }
}
```

> `result.content[0].text` 是上游返回的 JSON **字符串**，需要再 `JSON.parse` 一次。
> 上游 4xx/5xx 会以 MCP 工具错误（`isError: true` + 文本内容）呈现，不会中断 JSON-RPC 连接。

### 3.4 TypeScript 客户端

```ts
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const transport = new StreamableHTTPClientTransport(
  new URL('https://keel.codes/mcp/message'),
  { requestInit: { headers: { Authorization: `Bearer ${process.env.MCP_KEY}` } } },
)

const client = new Client({ name: 'my-agent', version: '1.0.0' })
await client.connect(transport)

const tools = await client.listTools()
console.log(tools.tools.length) // 152

const res = await client.callTool({
  name: 'data_ticker',
  arguments: { symbol: 'BTC/USDT' },
})
const text = (res.content as Array<{ type: string; text: string }>)[0].text
console.log(JSON.parse(text))
```

### 3.5 客户端配置示例（Claude Desktop / Cursor）

```json
{
  "mcpServers": {
    "keel": {
      "type": "http",
      "url": "https://keel.codes/mcp/message",
      "headers": {
        "Authorization": "Bearer <MCP_KEY>"
      }
    }
  }
}
```

---

## 4. 工具清单（147）

> 参数列中 `*` 为必填。`optJson` 表示可传 JSON 对象。

### 4.1 payment（33）

| 工具 | 参数 | 说明 |
|---|---|---|
| `payment_charge` | `payer*`, `amountWei*`, `method*`(x402/a2a/batch/invite), `asset`, `chain`, `reference*`, `metadata` | 发起收费（内部路由 rail） |
| `payment_pay` | `payee*`, `amountWei*`, `asset`, `reference*`, `metadata` | 账本内主动付费 |
| `payment_verify` | `paymentSignature*` | 校验 x402 v2 支付凭证，返回 `isValid/payer` |
| `payment_balance` | `address*`, `asset` | 查余额 |
| `payment_orders` | `limit`, `offset`, `status`, `subscriber` | 查交易记录 |
| `payment_settlement` | `reference*` | 按幂等键核验单笔结算 |
| `payment_access` | `subscriber*`, `resource*` | 访问判定/按次扣费 |
| `payment_plans` | — | 按量套餐价目（公开） |
| `payment_ledger_balance` | `token*` | 预付费账本余额 |
| `payment_info` | `chain` | 支付通道发现（rail / 收款钱包 / 稳定币） |
| `payment_subscription_detail` | `chain*`, `subscriber*`, `resourceId*` | 链上订阅详情 |
| `payment_price` | `planId*`, `chain` | 链上套餐定价 |
| `payment_a2a_create` | `subscriber*`, `valueWei*`, `asset`, `chain`, `payee`, `settlementMode`, `expiresIn`, `metadata` | 创建 a2a 支付意图（phase 1） |
| `payment_a2a_settle` | `paymentId*`, `mode`, `txHash`, `chain`, `subscriber`, `amountWei`, `asset`, `ref` | 确认 a2a 意图（phase 2） |
| `payment_a2a_direct_settle` | `paymentId*`, `txHash*` | 结算 direct 意图（202 待确认 / 409 冲突） |
| `payment_a2a_cancel` | `paymentId*` | 取消未结算 direct 意图 |
| `payment_batch_create` | `subscriber*`, `items*`, `chain`, `metadata` | 创建批量收款（一付款人对多收款人） |
| `payment_batch_settle` | `batchId*`, `itemId*`, `txHash*`, `chain` | 结算批量中的一项 |
| `payment_batch_get` | `batchId*` | 读取批量状态 |
| `payment_batch_cancel` | `batchId*` | 取消批量（未付款项） |
| `payment_invite_create` | `payer*`, `payee*`, `valueWei*`, `asset`, `chain`, `dueAt`, `memo`, `metadata` | 创建账单邀请 |
| `payment_invite_list` | `address*`, `role*`(payer/payee), `status` | 列出邀请 |
| `payment_invite_get` | `inviteId*` | 邀请详情 |
| `payment_invite_cancel` | `inviteId*` | 取消未结算邀请 |
| `payment_invite_settle` | `inviteId*`, `txHash*`, `chain` | 链上结算邀请 |
| `payment_invite_pay` | `inviteId*` | 用 payer 账本余额支付邀请 |
| `payment_transfer_create` | `from*`, `to*`, `valueWei*`, `asset`, `reference`, `metadata` | 请求账本内转账（确认时原子执行） |
| `payment_transfer_list` | `address*`, `role*`(from/to) | 列出转账 |
| `payment_transfer_get` | `transferId*` | 转账详情 |
| `payment_transfer_confirm` | `transferId*` | 确认并原子执行 |
| `payment_transfer_cancel` | `transferId*` | 取消未执行转账 |
| `payment_settle_fee_balance` | `payTo*`, `signature*` | 查代播费预付余额（免平台 key；签名消息 `keel-settle-balance:<payTo>`） |
| `payment_settle_fee_topup` | `payTo*`, `chain*`, `txHash*`, `signature*` | 凭已上链充值 tx 自助入账（幂等；签名消息 `keel-settle-topup:<chain>:<txHash>:<payTo>`） |

> 最后两个代播费工具走 payments 的公开端点（免平台 key），鉴权靠 `payTo` 私钥对上述**可读消息**做 EIP-191 签名，`payTo` / `chain` / `txHash` 需小写。Agent 可用 `wallet_mpc_sign_message`（或自己的签名器）生成 `signature` 后再调用；同一笔 tx 只能被一个 `payTo` 认领（重复提交幂等，他人已认领 409）。

### 4.2 wallet（64）

**核心（9）**

| 工具 | 参数 | 说明 |
|---|---|---|
| `wallet_create` | `type*`(waas/mpc/safe/aa), `chain`, `reference` | 建钱包 |
| `wallet_import` | `type*`, `seed`, `privateKey` | 导入钱包 |
| `wallet_sign` | `walletId*`, `message`, `typedData`, `digest`, `chain` | 签名 |
| `wallet_send` | `walletId*`, `to*`, `amount*`, `chain*`, `tokenAddress`, `reference` | 转账/发交易 |
| `wallet_chain` | `chain*`, `method*`, `params`, `rawTransaction` | 链上读 / 广播统一入口 |
| `wallet_balance` | `address*`, `chain`, `token` | 查余额 |
| `wallet_estimate_gas` | `walletId*`, `toAddress*`, `amount*`, `chain*`, `tokenAddress` | 预估 gas |
| `wallet_sweep` | `walletId*`, `toAddress*`, `chain*`, `paymentPassword*` | 清空原生余额 |
| `wallet_tx_status` | `txHash*` | 交易回执 |

**chain-rpc（网关状态 / 健康）**

| 工具 | 参数 | 说明 |
|---|---|---|
| `wallet_chain_status` | — | 网关池状态 |
| `wallet_chain_health` | — | 网关健康 |

> `rx_`/`bx_` 订阅面已下线；原 `wallet_chain_subscription_*`（plans / checkout / payment_check / verify / usage）5 个工具已在 `@keelcodes/mcp` **1.5.1** 移除。B 端 `cr_` 通过 data `POST /v1/data/my-keys`（钱包签名，`scope=rpc`）自助签发。

**Safe 多签（11 可用 / 2 已下线）**

| 工具 | 参数 | 说明 |
|---|---|---|
| `wallet_safe_dashboard` | — | 多签概览 |
| `wallet_safe_list` | `userId` | Safe 列表 |
| `wallet_safe_info` | `address*` | Safe 详情（含交易历史） |
| `wallet_safe_create` | `chainId*`, `owners*`, `threshold*`, `name`, `userId` | 创建并部署 Safe |
| `wallet_safe_propose` | `safeAddress*`, `to*`, `value`, `data` | 提案 |
| `wallet_safe_confirm` | `safeAddress*`, `safeTxHash*`, `signature*` | 确认 |
| ~~`wallet_safe_execute`~~ | — | **已下线（2026-11-15）**：平台不再代付 gas，改由签名人钱包广播（`exec-payload` → 广播 → `executed`） |
| `wallet_safe_update_owners` | `address*`, `owners*`, `threshold*`, `signature`, `userId` | 更新 owner/阈值 |
| `wallet_safe_retry` | `chainId` | 重试待部署 Safe |
| ~~`wallet_safe_execute_ready`~~ | — | **已下线（2026-11-15）**：同上，执行不再由平台发起 |
| `wallet_safe_sync` | `safeAddress*` | 同步链上状态 |
| `wallet_safe_status` | `walletAddress` | Safe 状态 |
| `wallet_safe_risk_check` | `amount*`, `chain*` | 风控检查 |

**智能账户会话（4）**

| 工具 | 参数 | 说明 |
|---|---|---|
| `wallet_session_create` | `chain*`, `owner*`, `permissions*`, `validUntil*`, `validAfter`, `signer`, `product` | 创建会话（owner 授权 agent session key；传 `signer` 表示客户自持 session key，relay 不生成/不落库私钥） |
| `wallet_session_revoke` | `sessionId*` | 撤销会话 |
| `wallet_session_execute` | `sessionId*`, `chain*`, `to*`, `data*`, `value` | 会话代签执行 |
| `wallet_aa_paymaster_info` | — | **只读**：AA paymaster 支持链、`paymaster`/`signer` 地址、本租户有效额度（`maxCostWeiByChain` / `perSenderPerDay` / `maxTtlSec` / `dailyBudgetWeiByChain`）与签发约束（`maxPreVerifyPlusVerifyGas` / `gasPriceMultiplier`）、`policy`；不签发 voucher |

> MCP **不暴露** voucher 签发工具（voucher 要绑定 sender + callData 并消耗租户配额，属客户端签名流程），
> 零 native 首笔 `approve` 请走 REST `/v1/wallet/session/paymaster/voucher` 或 SDK `wallet.session.paymaster.voucher()`；
> MCP 侧只提供只读的额度查询。
>
> voucher 有三道闸：账户必须先部署（`getCode` 非空）、`maxFeePerGas ≤ 链 gasPrice × 3`、
> `preVerificationGas + verificationGasLimit ≤ 1M`，且每链有每日签发总预算（超限 429）。

**Solana Squads（18）**

| 工具 | 说明 |
|---|---|
| `wallet_solana_derive_account` | 派生 settings / smart account 地址（纯 PDA） |
| `wallet_solana_create_account` | 创建 smart account 未签名交易 |
| `wallet_solana_install_policy` | 安装会话策略（AddSigner + spending limit） |
| `wallet_solana_execute_policy` | 执行 settings 交易 |
| `wallet_solana_create_policy_transaction` | 创建 spending limit policy 交易 |
| `wallet_solana_execute_policy_payload` | 同步执行 spending limit policy |
| `wallet_solana_close_settings` | 关闭 settings 并回收 rent |
| `wallet_solana_close_transaction` | 关闭 policy 交易并回收 rent |
| `wallet_solana_create_proposal` | 创建 proposal |
| `wallet_solana_approve_proposal` | 审批 proposal |
| `wallet_solana_execute_policy_transaction` | 异步执行已批准 policy 交易 |
| `wallet_solana_remove_policy` | 删除 policy 并回收 rent |
| `wallet_solana_execute` | 使用 spending limit 执行（session 自签） |
| `wallet_solana_remove_signer` | 撤销 session signer |
| `wallet_solana_submit` | 广播已签名交易（simulate → send → confirm） |
| `wallet_solana_dex_quote` | Jupiter 报价（只读，不构建交易） |
| `wallet_solana_dex_install_policy` | 一站式安装 `ProgramInteraction` policy：返回四步未签名交易（settings → proposal → approve → execute） |
| `wallet_solana_dex_swap` | 组装 swap 未签名交易（签名后经 `wallet_solana_submit` 广播并计费） |

> Solana 工具只负责**组装未签名交易或广播已签名交易**，不持有私钥。
> 除 `derive_account` / `submit` 外，参数均包含 `chain`、`blockhash`、`feePayer` 等交易上下文，详见 `tools/list`。
> **DEX 计费口径**：`wallet_solana_dex_swap` 只返回未签名交易；签名后必须交 `wallet_solana_submit` 广播（按 fee payer 收固定服务费，默认 10,000 lamports），绕过 relay 直发 RPC 不计费。

**MPC 邮箱钱包（18）**

| 工具 | 参数 | 说明 |
|---|---|---|
| `wallet_mpc_send_code` | `email*` | 发送验证码 |
| `wallet_mpc_register` | `email*`, `code*`, `curve`, `walletAddress` | 注册钱包；`curve=ed25519` 建 Solana 钱包 |
| `wallet_mpc_recover` | `email*`, `code*` | 恢复钱包 |
| `wallet_mpc_status` | `email*` | 注册状态 |
| `wallet_mpc_wallets` | `email` | 钱包列表 |
| `wallet_mpc_session_unlock` | `email*`, `code*` | 解锁会话，返回 token |
| `wallet_mpc_session_lock` | `token*` | 锁定会话 |
| `wallet_mpc_session_status` | `token*` | 会话有效期 |
| `wallet_mpc_balance` | `token*`, `chain`, `tokenAddress` | 余额（EVM） |
| `wallet_mpc_sign_message` | `token*`, `message*` | EIP-191 签名 |
| `wallet_mpc_sign_typed_data` | `token*`, `domain*`, `types*`, `value*` | EIP-712 签名 |
| `wallet_mpc_send_transaction` | `token*`, `to*`, `amount*`, `chain`, `tokenAddress` | 转账（EVM） |
| `wallet_mpc_contract_read` | `contractAddress*`, `abi*`, `method*`, `args`, `chain` | 合约只读 |
| `wallet_mpc_contract_write` | `token*`, `contractAddress*`, `abi*`, `method*`, `args`, `chain`, `value`, `gasLimit` | 合约写入（先模拟） |
| `wallet_mpc_gas_estimate` | `to`, `value`, `data`, `chain` | 预估 gas |
| `wallet_mpc_solana_sign` | `token*`, `message*`, `partnerIndex` | 签 Solana message 原文（hex）→ 64B `R‖z` |
| `wallet_mpc_solana_send` | `token*`, `transaction*`, `wait` | 广播 base64 已签名交易（计费） |
| `wallet_mpc_solana_balance` | `token*`, `mint` | SOL 余额 / 可选 SPL token（只读不计费） |

> MPC Solana 工具只接受 ed25519 会话（`register` 时 `curve='ed25519'`）；对 secp256k1 会话会返回 400。交易由客户端构建并签名，服务端只签名 message / 广播已签名交易。

### 4.3 data（43）

**行情 / 因子 / 图谱（7）**

| 工具 | 参数 | 说明 |
|---|---|---|
| `data_bars` | `symbol*`, `timeframe`, `marketType`, `start`, `end`, `limit` | OHLCV K 线 |
| `data_tickers` | `symbols*`, `marketType` | 批量实时行情 |
| `data_factors` | `symbols`, `category` | 最新因子 |
| `data_graph` | `symbol`, `entity` | 知识图谱 |
| `data_predictions` | `model*`(bolt/moirai/timesfm), `symbol*`, `start`, `end`, `limit` | ML 预测 |
| `data_events` | `chain`, `address`, `contract`, `eventType`, `category`, `fromBlock`, `toBlock`, `limit` | 链上事件流 |
| `data_rag` | `query*`, `topK` | 知识检索 |

**行情 / 符号 / 快照（7）**

| 工具 | 参数 | 说明 |
|---|---|---|
| `data_ticker` | `symbol*` | 单符号最新行情 |
| `data_symbols` | `market`, `limit` | 受支持交易符号 |
| `data_symbol_search` | `keyword*`, `market`, `limit` | 符号模糊搜索 |
| `data_symbol_resolve` | `symbol*`, `market` | 符号解析（BTC → BTCUSDT） |
| `data_broker_policy` | — | 券商市场策略 |
| `data_factors_history` | `symbol*`, `factor*`, `start`, `end`, `limit` | 因子历史序列 |
| `data_snapshots` | `type`, `date`, `limit` | 快照（macro/onchain/defi_tvl/indices） |

**DC 数据中心（12）**

| 工具 | 参数 | 说明 |
|---|---|---|
| `data_stats` | — | 事件总数 / 活跃链 |
| `data_checkpoints` | `chain` | 各链索引检查点 |
| `data_plans` | — | DC 订阅套餐价目 |
| `data_tokens` | `chain` | 支持代币列表 |
| `data_chains` | — | 支持链列表 |
| `data_event_categories` | — | 事件业务分类目录 |
| `data_event_stats` | `chain` | 按分类聚合的事件计数 |
| `data_price` | `symbol*` | 实时代币价格（Binance USDT 对） |
| `data_subscription_subscribe` | `planId*`, `rail`, `walletAddress*` | 订阅 DC 套餐 |
| `data_subscription_payment_check` | `walletAddress*` | 轮询支付状态 |
| `data_subscription_verify` | `txHash*`, `walletAddress*` | 确认 x402 支付 |
| `data_subscription_usage` | `walletAddress*` | 订阅用量 |

> 上表 DC 区块共 12 个工具（`data_stats` … `data_subscription_usage`）。

**DEX Market（12）**

| 工具 | 参数 | 说明 |
|---|---|---|
| `data_market_search` | `keyword*`, `chainIndex`, `limit` | DEX 代币搜索（DexScreener） |
| `data_market_hot` | `chainIndex`, `limit` | 热门池（GeckoTerminal trending） |
| `data_market_candles` | `chainIndex*`, `tokenAddress*`, `period`, `limit` | DEX K 线 |
| `data_market_price` | `chainIndex*`, `tokenAddress*` | DEX 实时价 |
| `data_market_track_token` | `chain*`, `tokenAddress*`, `label` | 加入监控列表 |
| `data_market_list_tracked` | `chain` | 监控列表 |
| `data_market_register_event` | `chain*`, `topicHash*`, `eventType*`, `eventName`, `abi` | 注册自定义事件签名 |
| `data_market_subscription_plans` | — | Market 套餐价目 |
| `data_market_subscription_checkout` | `plan_id*`, `rail`, `subscriber` | 发起订阅 |
| `data_market_subscription_payment_check` | `subscriber` | 轮询支付状态 |
| `data_market_subscription_verify` | `txHash*` | 确认 x402 支付 |
| `data_market_subscription_usage` | — | 订阅用量 |

**因子工厂（5）**

| 工具 | 参数 | 说明 |
|---|---|---|
| `data_factor_start` | `preferences`, `constraints`, `formulas`, `intent` | 创建挖掘任务，返回 `job_id` |
| `data_factor_status` | `jobId*` | 任务状态（pool/eval/select/persist） |
| `data_factor_result` | `jobId*` | 合格因子列表 + 统计 |
| `data_factor_list` | `limit` | 最近任务列表 |
| `data_factor_cancel` | `jobId*` | 取消任务 |

### 4.4 account（7）

| 工具 | 参数 | 说明 |
|---|---|---|
| `account_tenant_create` | `name*`, `metadata` | 创建/获取租户 |
| `account_tenant_get` | `tenantId*` | 查询租户 |
| `account_apikey_create` | `tenantId*`, `module*`, `reference` | 按模块签发 key（服务端要求 `reference`） |
| `account_apikey_revoke` | `id*` | 撤销 key（`id` 来自 `account_apikey_create` 或 `GET /v1/account/apikey`） |
| `account_subscription_get` | `module*` | 查询模块订阅 |
| `account_subscription_subscribe` | `module*`, `planId*`, `reference` | 订阅模块 |
| `account_subscription_cancel` | `module*` | 取消订阅 |

> **1.1.1 参数变更**：`account_apikey_revoke` 的入参由 `apiKey` 改为 **`id`**（请求体 `{ id }`）。
> `id` 取自 `account_apikey_create` 返回的 `data.id`，或 `GET /v1/account/apikey` 列表。
> 继续传 `apiKey` 会因缺少必填 `id` 而校验失败。

---

## 5. 典型工作流

### 5.1 拉 K 线并做预测

```json
{"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"data_bars","arguments":{"symbol":"BTC/USDT","timeframe":"1d","limit":200}}}
```

```json
{"jsonrpc":"2.0","id":11,"method":"tools/call","params":{"name":"data_predictions","arguments":{"model":"bolt","symbol":"BTC/USDT","limit":30}}}
```

### 5.2 查余额并转账

```json
{"jsonrpc":"2.0","id":20,"method":"tools/call","params":{"name":"wallet_balance","arguments":{"address":"0xabc","chain":"bsc"}}}
```

```json
{"jsonrpc":"2.0","id":21,"method":"tools/call","params":{"name":"wallet_send","arguments":{"walletId":"w_123","to":"0xdef","amount":"0.01","chain":"bsc","reference":"agent-transfer-001"}}}
```

### 5.3 发起收费并核验

```json
{"jsonrpc":"2.0","id":30,"method":"tools/call","params":{"name":"payment_charge","arguments":{"payer":"0xabc","amountWei":"1000000","method":"x402","chain":"bsc","asset":"USDT","reference":"order-1001"}}}
```

```json
{"jsonrpc":"2.0","id":31,"method":"tools/call","params":{"name":"payment_settlement","arguments":{"reference":"order-1001"}}}
```

### 5.4 Safe 多签闭环

```json
{"jsonrpc":"2.0","id":40,"method":"tools/call","params":{"name":"wallet_safe_create","arguments":{"chainId":"56","owners":["0xA","0xB"],"threshold":2,"name":"Treasury"}}}
```

```json
{"jsonrpc":"2.0","id":41,"method":"tools/call","params":{"name":"wallet_safe_propose","arguments":{"safeAddress":"0xSafe","to":"0xRecipient","value":"1000000000000000"}}}
```

### 5.5 订阅 DC 数据套餐

```json
{"jsonrpc":"2.0","id":50,"method":"tools/call","params":{"name":"data_subscription_subscribe","arguments":{"planId":"dc_pro","rail":"chain","walletAddress":"0xabc"}}}
```

```json
{"jsonrpc":"2.0","id":51,"method":"tools/call","params":{"name":"data_subscription_usage","arguments":{"walletAddress":"0xabc"}}}
```

---

## 6. 错误处理

### 6.1 HTTP 层

| 状态 | body | 原因 |
|---|---|---|
| `401` | `{"code":"UNAUTHORIZED","message":"unauthorized"}` | 入站 key 缺失/不匹配，或服务端未配置 `MCP_API_KEY` |
| `405` | `{"code":"METHOD_NOT_ALLOWED","message":"POST /mcp/message"}` | 使用了非 POST 方法 |
| `500` | `{"code":"INTERNAL","message":"internal error"}` | 服务端异常 |

### 6.2 JSON-RPC / 工具层

- 工具参数不符合 schema：JSON-RPC error（`-32602`）。
- 上游 API 返回 4xx/5xx：`result.isError = true`，错误文本在 `result.content[0].text`。
- 建议调用方统一处理：

```ts
const res = await client.callTool({ name, arguments: args })
const text = (res.content as Array<{ text: string }>)[0]?.text ?? '{}'
if ((res as any).isError) {
  throw new Error(`tool ${name} failed: ${text}`)
}
return JSON.parse(text)
```

---

## 7. 旧 8 个 MCP 服务 → 统一 keel-mcp

旧服务已 `stop + disable`，`/mcp/*` 统一指向 `:3008`；旧子路由仅保留 URL 兼容。

| 旧服务 | 旧端口 | 旧工具前缀 | 新工具前缀 |
|---|---|---|---|
| hub-index | 3008 | `data_*` / `ml_*` / `rag_*` / `injector_*` | `data_*` |
| vault-mcp | 9108 | `vault_*` | `wallet_safe_*` |
| mpc-mcp | 9105 | `mpc_*` | `wallet_mpc_*` |
| dc-mcp | 9103 | `dc_*` | `data_*`（stats/checkpoints/plans/tokens/chains/events/subscription） |
| wallet-mcp | 9110 | `wallet_*` / `payment_*` | `wallet_*` / `payment_*` |
| chain-rpc-mcp | 3012 | `chain_rpc_*` | `wallet_chain` / `wallet_chain_*` |
| market-mcp | 3013 | `market_*` / `track_token` | `data_market_*` |
| factor-mcp | 3014 | `factor_*` | `data_factor_*` |

**旧名迁移示例**

| 旧工具名 | 新工具名 |
|---|---|
| `dc_events` | `data_events` |
| `vault_create_safe` | `wallet_safe_create` |
| `vault_confirm_tx` | `wallet_safe_confirm` |
| `mpc_sign_message` | `wallet_mpc_sign_message` |
| `market_search` | `data_market_search` |
| `chain_rpc_read` | `wallet_chain` |
| `factor_start` | `data_factor_start` |
| `ml_predictions` | `data_predictions` |

> 旧客户端只需替换 `tools/call` 的 `name`，`/mcp/message` 端点与入站鉴权不变。

---

## 8. 生产验证

```bash
# 1) 健康检查（免鉴权）
curl -s https://keel.codes/mcp/health
# {"status":"ok","name":"keel","transport":"http","tools":147}

# 2) 未带 key → 401
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://keel.codes/mcp/message \
  -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
# 401

# 3) 带 key 列工具
curl -s -X POST https://keel.codes/mcp/message \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H 'Authorization: Bearer <MCP_KEY>' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'

# 4) 内网直连
curl -s http://127.0.0.1:3008/health
```

---

## 9. 参考

- REST 端点与鉴权：[API_ACCESS.md](./API_ACCESS.md)
- SDK 集成：[SDK_INTEGRATION.md](./SDK_INTEGRATION.md)
- 工具源码（`sftgroup/keel`，本仓只消费 npm 包）：
  - 工具定义：`packages/mcp/src/tools/{payment,wallet,data,account}.ts`
  - 服务实现：`packages/mcp/src/{server,client,actions}.ts`
- 本仓部署壳：`projects/keel-mcp/index.js`（固定 `@keelcodes/mcp` 版本后转发）
- 部署路由：`deploy/nginx/keel.conf`
