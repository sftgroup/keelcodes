# 对接 Actora 简要说明（x402 按次付费）

> 一页版。完整细节见 [X402_BIZ_ONBOARDING.md](./X402_BIZ_ONBOARDING.md)（§4 代码 / §6 排障）。
> 更新：2026-11-11

## 1. 分工

| 角色 | 负责 |
|---|---|
| **平台（Keel）** | 验签、代付 gas、把 USDC 从付款方**直接转进你们的 `payTo`**、按次扣代播次数、出结算回执 |
| **Actora** | 在自己的 API 前挂一个网关，让未付费请求返回 402；价格由你们决定 |

平台**不托管资金、不抽成、不记你们的成交额**；只卖「可代播次数」（一次成功结算扣 1 次，失败不扣）。

## 2. 你们已经就绪的部分

| 项 | 值 |
|---|---|
| 平台账号 | `0xfab6e886cf64b13991ade48a2e7d6aecd1b7ef0a`，**已有 500 次**，不过期、跨链通兑 |
| 收款地址 `payTo` | `0x1663ed8ebd398aead19fea2ee676fad4bfffbdcb`，已登记 `approved` |
| 网络 / 资产 | Base 主网 `eip155:8453` / USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`（EIP-3009 域：`USD Coin` / `2`） |
| 缺口 | **没有 402 端点** → 平台目前没有可验签、可代播的地址 |

## 3. 你们要做的三步

### 第 1 步：挂网关（约 10 行代码）

```bash
npm i @keelcodes/x402-gate@^0.1.4
```

```ts
import { createX402Gate } from '@keelcodes/x402-gate'

const gate = createX402Gate({
  paymentsUrl: 'https://keel.codes/v1/payment',   // 平台 facilitator，无需 API key
  payTo: '0x1663ed8ebd398aead19fea2ee676fad4bfffbdcb',
  amount: '2000',                                  // 单次价：0.002 USDC（6 位原子单位）
  accepts: [{
    network: 'eip155:8453',
    asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    eip3009: { name: 'USD Coin', version: '2' },   // 必填，缺了客户端签不出有效授权
  }],
  resource: { serviceName: 'Actora MCP', mimeType: 'application/json' },
})

app.get('/your-paid-endpoint', gate, handler)      // 只挂需要收费的路由
```

- 多个接口不同价：用 `amountFor: (path) => ({ '/a': '2000', '/b': '5000' }[path] ?? null)`
- 不收费的路径不要挂 `gate`，或在 `amountFor` 里返回 `null`
- 可选：`freeQuota: { calls: 100, period: 'day' }`（前 100 次免费，不扣次数）
- Next.js：`export const GET = withX402(gateOptions, handler)`

### 第 2 步：登记「端点 + 价格」

同一个 `payTo` 可挂多个产品，但 `service` 不能与已有条目重名（已有 `actora-mcp`，会 `409`）：

```bash
curl -s -X POST https://keel.codes/v1/payment/market/listings \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <你们的 sk_payment_* key>' \
  -d '{
    "payTo": "0x1663ed8ebd398aead19fea2ee676fad4bfffbdcb",
    "network": "eip155:8453",
    "asset": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    "method": "eip3009",
    "service": "actora-mcp-api",
    "amount": "2000",
    "name": "Actora MCP",
    "endpoint": "https://<你们的真实 402 端点>"
  }'
```

> `endpoint` 必须是被 402 保护的**那个 URL 本身**：平台把它放进 Bazaar 发现面，客户端会直接向它发请求。不填 `endpoint` 的条目不会出现在 `/discovery/resources`。

### 第 3 步：自测

```bash
# ① 未付款必须 402，且带 PAYMENT-REQUIRED 头
curl -si https://<你们的端点> | head -n 5

# ② 用标准客户端付一笔（钱包里需有少量 Base USDC）
npm i @x402/fetch @x402/evm viem
```

```js
// pay-test.mjs
import { wrapFetchWithPayment, x402Client } from '@x402/fetch'
import { ExactEvmScheme } from '@x402/evm'
import { privateKeyToAccount } from 'viem/accounts'

const account = privateKeyToAccount(process.env.PAYER_PRIVATE_KEY)
const client = new x402Client().register('eip155:8453', new ExactEvmScheme(account))
const res = await wrapFetchWithPayment(fetch, client)(process.argv[2])
console.log(res.status, res.headers.get('payment-response'))
console.log(await res.text())
```

```bash
PAYER_PRIVATE_KEY=0x… node pay-test.mjs https://<你们的端点>
```

期望：`200` + `PAYMENT-RESPONSE`（base64 JSON，含 `transaction`）；同一份授权重放应回到 `402`。

## 4. 请回传这四项，平台侧做最后验收

1. **402 端点 URL**（如 `https://api.actora.xxx/mcp/xxx`）
2. **单次价格**（原子单位，如 `2000` = 0.002 USDC）
3. **产品标识 `service`**（建议 `actora-mcp-api`）
4. **付款钱包地址 + 自测 txHash**（或直接让我们用测试钱包付）

平台侧会复验：发现的 `accepts` 是否带 `{name:"USD Coin",version:"2"}`、可付性是否 `ready`、余次是否恰好 -1、流水是否多一条 `settle`。

## 5. 常见坑

| 现象 | 原因 | 处理 |
|---|---|---|
| 付了但返回 402 `invalid payment` | 402 里缺 `extra.name/version` | 若没在 `accepts` 里写 `eip3009` 域就会这样；按第 1 步补上 |
| `403 settle-calls-insufficient` | 账号余次为 0 | 买次数包（当前 500 次足够） |
| `402 payTo "…" is not an allowed x402 settlement target` | `payTo` 与登记不一致 | 网关里必须用 `0x1663…bbdcb` |
| 请求一直 200 不收费 | `gate` 挂在了 `/` 但用 `amountFor` 全返回了 `null` | 检查路径是否与 `amountFor` 的 key 一致（不含挂载前缀） |
| `npm i @keelcodes/x402-gate` 后 Solana 不生效 | 版本 < 0.1.4 | 显式装 `@^0.1.4` |

## 6. 关键地址速查

| 项 | 值 |
|---|---|
| facilitator | `https://keel.codes/v1/payment` |
| 能力清单 | `GET https://keel.codes/v1/payment/x402/supported` |
| 次数余额 | `GET https://keel.codes/v1/payment/x402/settle-packs/balance`（需身份） |
| 发现面 | `GET https://keel.codes/v1/payment/discovery/resources` |
| Base USDC | `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`（`USD Coin` / `2`） |
| Solana 网络 | `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`（可选；仅 SPL USDC，需 `svm.feePayer`） |
