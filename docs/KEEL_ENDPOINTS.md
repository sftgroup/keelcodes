# Keel 端点统一映射表（T1.2）

> 状态：冻结 ｜ 关联：[KEEL_CONTRACT_V1.md](./KEEL_CONTRACT_V1.md)、[KEEL_ACTIONS.md](./KEEL_ACTIONS.md)
> 用途：把对外端点 `/v1/<module>/<action>` 映射到后端服务；作为网关（server.js）与 Phase 2 服务改造的基准。

## 规则

- 对外唯一前缀：`/v1/<module>/<action>`，`module ∈ payment | wallet | data | account`
- **内部面鉴权（2026-10-19）**：网关**不再向 `/v1/internal/*` 注入平台 bridge key**；`/v1/internal/admin|collector-admin|data-admin|waas` 由下游各自鉴权；`/v1/internal/system/status` 由网关要求 `X-Service-Key: KEEL_SERVICE_KEY`；`/v1/internal/ml` 已下线（ml 实时推理改由 canonical `/v1/data/predictions/*` 承载，见下）；`/v1/internal/relay` 已下线（原网关注入 bridge key 会形成公网无凭证写入面）。公开状态页使用 `/v1/system/status`。
- **T1.2 旧前缀下线已完成（2026-10-16）**：后端服务**原生挂载** `/v1/<module>/*`；旧前缀（`/api/v2/*`、`/api/vault`、`/api/dex`、`/v1`、无前缀数据面 `/factors|/bars|/ml|/payments` 等）的**服务侧别名与网关路由均已撤除**。网关 `/v1/*` 直连不改写，对外仅暴露 canonical `/v1/<module>/*` 与内部面 `/v1/internal/*`。
  - 例外：chain-rpc 公网入口 `keel.codes` 与 `rpc.keel.codes`（RPC 独立入口）均由 [nginx rewrite](../deploy/nginx/keel.conf) 保持旧 URL 不变（客户已写入 MetaMask/ethers/viem 配置），服务侧仍为 canonical。
  - 例外：LightRAG 对外契约已收敛（T06/D1，2026-10-21）——**canonical 为 `/v1/data/rag/*`**（web 网关 `sk_data_*` 鉴权 → data-service → ragservicer）；`keel.codes` 上旧前缀 `/api/rag/api/v1/*` 仅做 308 跳转（兼容 lightrag-client 2.1.0），旧前缀 `keel.codes/api/rag/*` 在同一入口上保留并行（D3）。

## 模块 → 服务映射

| 对外模块 | 后端服务 | 端口 |
|---|---|---|
| `payment` | payments | 9132 |
| `wallet` | waas / mpc / vault / aa-relay / chain-rpc | 9109/9104/9107/9131/9130 |
| `data` | collector / dc / data / ml-service / ragservicer | 9101/9102/9112/9120/9721 |
| `account` | waas(saas) / admin | 9109/9100 |

## action 级映射（4 模块）

### payment（7 动作）→ payments :9132

| 对外端点 | 后端现有端点 |
|---|---|
| `/v1/payment/charge` | `/payments/charge`（按 `method` 路由到 x402 / a2a / batch / invite） |
| `/v1/payment/pay` | `/payments/a2a/settle`（balance） |
| `/v1/payment/a2a/{paymentId}/settle` | `/payments/a2a/:paymentId/settle`（a2a **direct**：按 intent 的 payer/payee/asset/精确金额核验链上 tx，按链确认数判终局；未终局 **202**） |
| `/v1/payment/a2a/{paymentId}/cancel` | `/payments/a2a/:paymentId/cancel`（取消未结算的 direct 意图，幂等） |
| `/v1/payment/x402/verify` | `/v1/payment/x402/verify`（原生挂载，x402 v2 facilitator，verifyOnly） |
| `/v1/payment/x402/supported` | `/v1/payment/x402/supported`（x402 v2 声明 `kinds`） |
| `/v1/payment/balance` | `/payments/balance` |
| `/v1/payment/orders` | `/payments/orders` |
| `/v1/payment/settlement/{ref}` | `GET /settlement/{ref}`（PC-4 已实现 getSettlement；复数 `/settlements` 别名已下线） |
| `/v1/payment/access` | `/payments/access` |
| `/v1/payment/plans` | **已退役（2027-03-31）**：网关 `410 Gone`，后继 `GET /v1/billing/catalog?kind=pack` |
| `/v1/payment/ledger-balance` | **已退役（2027-03-31）**：网关 `410 Gone`，后继 `GET /v1/billing/balance` |

### wallet → 多服务（action 级）

| 对外端点 | 后端服务 | 后端现有端点 |
|---|---|---|
| `/v1/wallet/create` `/import` | waas | `/v1/wallet/*` |
| `/v1/wallet/sign` `/send` | mpc / waas | `/v1/wallet/sign`（mpc）、`/v1/wallet/send`（waas） |
| `/v1/wallet/chain` | chain-rpc | 服务侧 canonical `/v1/wallet/chain/{rpc,broadcast,jsonrpc,status,ws,enhanced,subscription}/*`；公网入口 `keel.codes` 与 `rpc.keel.codes`（RPC 独立入口）均保持旧 URL `/v1/{rpc,broadcast,jsonrpc}/:chain`、`/v1/ws`、`/v1/status`、`/v1/subscription/*`（nginx rewrite，2026-10-18） |
| `/v1/wallet/balance` | waas | `/v1/wallet/balance` |
| `/v1/wallet/safe/*` | vault | `/v1/wallet/safe/*` |
| `/v1/wallet/session/*` | aa-relay | canonical `/v1/wallet/session/{create,execute,disable,revoke,replace*,validate,derive,health,nonce/*}` + UserOp 转发 `{userops,estimate,userops/:hash}` + 计费 `{plans,ledger-balance}` + Solana `solana/*`。旧 `/v1/session`、`/v1/userops`、`/v1/estimate`、`/v1/plans`、`/v1/ledger-balance`、`/v1/solana/*`、`/v1/account/derive` **已撤**（2026-10-16） |
| `/v1/wallet/mpc/*` | mpc | `/v1/wallet/mpc/*`（onboarding / 解锁会话 / EVM 链上 / Solana，共 15 条，原生挂载；见 [KEEL_WALLET_MODULE.md §9](./KEEL_WALLET_MODULE.md)） |
| `/v1/bundler/:chain` | aa-relay | **标准 ERC-4337 Bundler RPC（JSON-RPC 2.0）**：`eth_sendUserOperation` / `eth_estimateUserOperationGas` / `eth_getUserOperationReceipt` / `eth_getUserOperationByHash` / `eth_chainId` / `eth_supportedEntryPoints`；网关按 wallet 模块鉴权（2026-10-20） |

### data → 多服务（action 级）

| 对外端点 | 后端服务 | 后端现有端点 |
|---|---|---|
| `/v1/data/bars` `/tickers` | data | `/v1/data/bars`、`/v1/data/tickers` |
| `/v1/data/factors` `/factors/graph` | data | `/v1/data/factors/*`、`/v1/data/factors/graph` |
| `/v1/data/predictions` | data | `/v1/data/predictions`（T1.11 起由 data-service 承载，非 ml-service） |
| `/v1/data/events` | dc | `/v1/data/events` |
| `/v1/data/rag` | data | `/v1/data/rag/retrieve` |

### account → waas(saas) / admin

| 对外端点 | 后端服务 | 后端现有端点 |
|---|---|---|
| `/v1/account/apikey` | waas | `POST/GET /v1/account/apikey`（create/list，钱包签名鉴权）；`POST /v1/account/apikey/rotate`、`/revoke`（T1.3 服务端签发 `sk_<module>_*`） |
| `/v1/account/apikey/verify` | waas | `POST /v1/account/apikey/verify`（**内部**，X-Service-Key；网关 key→module 校验用，不对外） |
| `/v1/account/tenant` `/subscription` | waas | `/v1/account/*` |
| `/v1/internal/admin/*` | admin | `/v1/internal/admin/*`（**内部运营；API 需 admin token，SPA 静态页公开**） |

## 鉴权（T1.3：key 签发与校验）

- **签发**：`POST /v1/account/apikey { module, reference }`（module = `payment|wallet|data|account`）→ 首次 `201 { id, module, apiKey: 'sk_<module>_*', apiKeyMasked, reused:false }`；明文仅此一次返回，waas `keel_api_keys` 表仅存 sha256 + 末4位脱敏提示（`key_hint`）。**`reference` 为必填幂等键（T1.5）**：同 `reference` 重复请求返回 `200 { id, module, apiKey:null, apiKeyMasked, reused:true }`（不重发新 key）。轮换 `POST /v1/account/apikey/rotate { id }`、撤销 `POST /v1/account/apikey/revoke { id }`。
- **校验**：网关 `/v1/<module>/*` 请求（除账户自助面）先取 `Authorization: Bearer sk_<module>_*`，调 waas 内部 `POST /v1/account/apikey/verify`（`X-Service-Key: KEEL_SERVICE_KEY`）解析 key→module，带 60s 正向缓存 + 5s 负缓存；key 无效 → 401，跨模块 → 403。
- **账户自助面豁免**：`/v1/account/apikey(s)*`、`/v1/account/tenant(s)*` 不经 keel key 闸门（走 waas 钱包签名鉴权），避免「用 account key 换 account key」死循环。
- **env**：网关与 waas 需同源配置 `KEEL_SERVICE_KEY`；未配置时 KEEL `/v1/*` fail-closed（401 `keel auth not configured`）。已移除旧的 `KEEL_KEYS` env 占位。

## 落地顺序

1. ~~**T1.2**：网关 `server.js` 增加 `/v1/<module>` 前缀映射（模块级）~~ ✅ 已完成（早期 shim）。
2. ~~**Phase 2（服务改造）**：后端服务内部端点统一为 `/v1/<module>/<action>`，网关映射下线~~ ✅ **仓内双轨已完成**（2026-10-14）：
   - 后端服务**原生挂载** `/v1/<module>/*`（旧前缀保留为服务内兼容别名）：payments `/v1/payment`；waas `/v1/wallet`+`/v1/account`(+`/subscription`)；mpc `/v1/wallet/sign` + `/v1/wallet/mpc/*` + `/v1/payment/{plans,ledger-balance}`（`app.use` 前置改写）；vault `/v1/wallet/safe`；chain-rpc `/v1/wallet/chain/*`；aa-relay `/v1/wallet/session`；dc `/v1/data/events`；data `/v1/data/{bars,tickers,factors,graph,rag}`；ml-service `/v1/data/predictions`。
   - 网关 [web/server.js](../projects/web/server.js) `/v1/*` 改为**直连不改写**（去掉 `strip`/`prefix`）。
   - 仓内调用方：`shared/billing-client.ts` 迁到 `/v1/payment/*`；发送方（前端 **205 处 / 20 文件**、admin 41 处）原「本次不动」，**2026-10-15 起已随 A-2 迁完仓内主要消费方**（前端/管理台/MCP/SDK 的 waas、mpc 签名面、`/payments` 均改 canonical）；剩余为内部面（`/api/v2/internal/*` 等）与指向不存在子路径的历史调用，见 [KEEL_TASKS §二 A-2](archive/tasklists/KEEL_TASKS.md)。
3. ~~**待办（协调后）**：外部消费方（AIHunter / n8n）迁移 + 生产 nginx（不在 git）更新后，撤销旧前缀别名。~~ ✅ **已执行（2026-10-16）**：
   - **服务侧旧前缀别名已全撤**（payments / waas / mpc / vault / chain-rpc / aa-relay / dc / data / ml）；**网关旧前缀路由已删**（[server.js](../projects/web/server.js) 40 行，含 `/api/v2/*`、无前缀数据面、`/v1` AA 兜底）。
   - 外部消费方（AIHunter / n8n / 移动端）经核实对 `/api/v2/*` **零流量**；用户裁定**直接撤（无观察窗）**，B 端由用户另行通知。
   - **公网 URL 保持不变**：[keel.conf](../deploy/nginx/keel.conf) 与 [rpc-keel.conf](../deploy/nginx/rpc-keel.conf) 保留 rewrite，客户已配置的 `https://rpc.keel.codes/v1/rpc/:chain` 等公网 URL 零改动（原旧域名已于 2026-11-21 退役并返回 410；生产部署清单见 [KEEL_TASKS §T1.2](archive/tasklists/KEEL_TASKS.md)）。
4. ~~**T1.3**：按模块订阅发 key 服务端实现 + 去除 `KEEL_KEYS` env 占位~~ ✅ **已完成**（2026-10-14）：waas `/v1/account/apikey`（create/rotate/revoke/list）+ 内部 `verify`；网关改为服务端校验（缓存、fail-closed）；新增服务间 env `KEEL_SERVICE_KEY`。
5. ~~**T1.5**：全模块幂等键 `reference` 补齐~~ ✅ **已完成**（2026-10-14）：`apikey_create`（必填 `reference`）、`subscribe`（提供即生效）、`wallet create`（天然幂等 + 并发回读）落地部分唯一索引（详见 [KEEL_IDEMPOTENCY.md](./KEEL_IDEMPOTENCY.md)）。
