# Keel 能力矩阵（Capability Matrix）

> 版本：SDK `@keelcodes/sdk@2.5.0` ｜ payments `@keelcodes/payments@0.3.1` ｜ MCP `@keelcodes/mcp@1.2.1` ｜ 更新日期：2026-10-24
> 文档性质：**能力清单**，用于接入评估与选型；不构成 SLA 或交付承诺
> 服务形态：**Keel 托管 API 与 Bundler，客户自持账户**；gas 可选由 Keel 的 token 计费 paymaster 垫付（客户以稳定币结算）（不代部署业务系统、不代收款）

图例：● 提供 ｜ ◐ 部分提供 / 有前置条件 ｜ ○ 不提供（需接入方自建）

---

## 0. 阅读指南

本文按「**对外 4 模块**」组织能力，不按服务或端口罗列。三套接入方式共享同一套契约与鉴权：

| 接入方式 | 形态 | 覆盖 | 适用场景 |
|---|---|---|---|
| **HTTP** | canonical `/v1/<module>/*` | 全量 | 任意语言、已有自研客户端 |
| **SDK** | `@keelcodes/sdk@2.5.0`，单包 4 namespace，172 个方法（含 4 个 Solana DEX 方法 + `/aa` 客户端子路径） | 全量（含进阶端点） | TypeScript / Node.js |
| **MCP** | `keel-mcp@1.2.1`，Streamable HTTP，146 个工具 | 原子能力子集 | AI Agent / LLM 工具调用 |

> SDK 比 MCP 多 26 个方法，差额主要是会话轮换、nonce 通道、UserOp 直投等进阶端点；MCP 侧可通过 `keel.request()`/HTTP 等价实现。

---

## 1. 平台结构

| 层 | 内容 |
|---|---|
| **接入层** | `@keelcodes/sdk`（HTTP 客户端，`baseUrl` 可指向自托管实例）、`keel-mcp`（149 tools）、原生 HTTP |
| **网关** | canonical `/v1/<module>/*`，统一鉴权（Bearer / X-API-Key / X-Service-Key） |
| **模块** | payment、wallet、data、account |
| **服务** | payments `:9132`；waas `:9109` / mpc `:9104` / vault `:9107` / chain-rpc `:9130`；data `:9112` / dc `:9102` / collector `:9101`；account 由 waas 自助面承载 |

统一鉴权契约：`Authorization: Bearer` / `X-API-Key` / `X-Service-Key` 任一匹配即通过；`account` 自助面另需钱包签名。

---

## 2. 能力总表

| 模块 | 方法 / 工具数 | 一句话定位 | 对外可用性 |
|---|---|---|---|
| **payment** 收付 | 31 | 收款 rails、账本、结算、订阅与按次扣费 | ● 托管 API（亦可自建） |
| **wallet** 钱包 | 65 | 托管钱包、MPC、Safe 多签、链 RPC、会话、Solana DEX | ●（账户自持；gas 可选 paymaster 垫付） |
| **data** 数据 | 43 | 行情、因子、图谱、事件流、DEX、ML 预测、RAG | ● |
| **account** 账户 | 7 | 租户 / 密钥 / 模块订阅自助 | ● |
| 合计 | **146**（SDK 172） | — | — |

---

## 3. payment（31）

### 3.1 收款 rails（钱怎么进）

| 能力 | 说明 | 方法 / 工具 |
|---|---|---|
| 链上订阅 | 读 SubscriptionManager：套餐定价、订阅状态、金额与实付币种、平台费率 | `payment_price`、`payment_subscription_detail`、SDK `payment.price/subscriptionDetail` |
| x402 单次支付 | 原生币直转验证入账；x402 v1 + v2 握手（`PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE`） | `payment_verify`、SDK `payment.verify` |
| 稳定币 | ERC-20 入账，**EIP-3009 `transferWithAuthorization`** 为主，回退 **Permit2 `permitTransferFrom`** | `payment_charge`（`asset` 指定） |
| 金库托管（escrow） | `Deposited(user, amount, token)` 事件入账，native + ERC20 | SDK `escrow.*` |
| 通道发现 | 返回可用 rail、收款钱包、支持资产 | `payment_info` |

### 3.2 账本与结算（钱怎么记 / 怎么核）

| 能力 | 说明 | 方法 / 工具 |
|---|---|---|
| 发起收费 | 按 `method` 路由到 x402 / a2a / batch / invite | `payment_charge` |
| 账本付费 | 余额内主动付费 | `payment_pay` |
| 余额 | 按地址 + 资产查询 | `payment_balance` |
| 预付费账本 | 按 token 查可用额度 | `payment_ledger_balance` |
| 交易记录 | `limit/offset/status/subscriber` 分页 | `payment_orders` |
| **结算核验** | 仅凭 `reference` 取回 `payer/amountWei/asset/chainId/method/settledAt`，供链上 Oracle 交叉核对 | `payment_settlement` |
| 账本内转账 | `created → executed / cancelled`，单事务原子划转，`reference` 幂等 | `payment_transfer_{create,list,get,confirm,cancel}` |
| 幂等语义 | 同一 `reference` 不重复入账，返回首次结果 | 全部写操作 |

### 3.3 账户间收款（谁向谁收）

| 能力 | 说明 | 方法 / 工具 |
|---|---|---|
| a2a 两阶段 | intent → 结算；`mode: 'tx'`（链上入账）/ `'balance'`（账本扣减） | `payment_a2a_{create,settle,direct_settle,cancel}` |
| 批量收款 | 一次向 N 个 payee 各建意图，逐 item 结算 | `payment_batch_{create,settle,get,cancel}` |
| 账单邀请 | `created → sent → settled / expired / cancelled`，支持链上结算或账本支付 | `payment_invite_{create,list,get,cancel,settle,pay}` |

### 3.4 订阅与周期计费

| 能力 | 说明 |
|---|---|
| 周期授权 | 一次授权付 n 期，逐期扣减不重签，耗尽置 `exhausted` |
| 套餐目录 | `payment_plans`（公开价目） |
| 多服务复用 | waas / dc / collector-market / chain-rpc / mpc 共用同一计费面 |

### 3.5 统一访问与按次扣费

| 能力 | 说明 | 方法 / 工具 |
|---|---|---|
| 访问判定 | `chain 订阅 OR offchain 订阅 OR balance ≥ price` 组合判定 | `payment_access` |
| 按次扣费审计 | 扣费日志 + 事件，`ref_id` 幂等 | `payment_access` |
| 402 结构化待付款 | `{priceWei, payTo, resource, resumeRef, mode: topup / subscribe}` | HTTP 402 响应体 |

---

## 4. wallet（62）

### 4.1 核心（9）

| 能力 | 说明 | 方法 / 工具 |
|---|---|---|
| 建钱包 | `type: waas / mpc / safe / aa`，可指定链与幂等 `reference` | `wallet_create` |
| 导入钱包 | seed 或 privateKey | `wallet_import` |
| 签名 | 消息 / EIP-712 / digest | `wallet_sign` |
| 转账 / 发交易 | 指定链、资产、`reference` | `wallet_send` |
| 链上读写统一入口 | 读方法与原生广播 | `wallet_chain` |
| 余额 | 地址 + 链 + token | `wallet_balance` |
| gas 预估 | — | `wallet_estimate_gas` |
| 清空余额 | 归集到目标地址（需支付密码） | `wallet_sweep` |
| 回执 | 按 txHash 查状态 | `wallet_tx_status` |

### 4.2 chain-rpc

| 能力 | 说明 |
|---|---|
| 网关状态 / 健康 | 端点池与故障切换状态 |
| 读 / 广播 / 单 URL JSON-RPC | `POST /v1/rpc/:chain`（**只读**，写方法 403）、`/v1/broadcast/:chain`（仅广播）、`/v1/jsonrpc/:chain`（读写通用）；公网推荐入口 `https://rpc.keel.codes`（**注意**：两个域名的链上 HTTP 前缀都直连 chain-rpc，只认 `cr_`/静态 key；`sk_wallet_*` 一律 401，仅 `wss://keel.codes/v1/ws` 有效（canonical `/v1/wallet/chain/*` 为公开只读面）。`rpc.keel.codes` 当前单源 108，172 未进 CF 池） |
| WebSocket 订阅 | `/v1/ws`（EVM `eth_subscribe` / Solana `*Subscribe`）；上游重连下发 `keel_subscriptionGap`，空窗事件需客户端回补 |
| 事件查询代理 | `/v1/wallet/chain/enhanced/*` → DC |
| 鉴权 | `cr_`（data 签发 `scope=rpc`，读写同权）；同一钱包同时仅一把生效 |

> 2026-11-08：套餐目录、`/v1/subscription/*`、`rx_`/`bx_` 读写分离与订阅配额整体下线，计费改走额度包 / x402 按次。

覆盖 10 条链：`sepolia / ethereum / bsc / base / oxa / solana / polygon / arbitrum / optimism / xlayer`。

### 4.3 Safe 多签（13）

| 能力 | 说明 |
|---|---|
| 创建 | owners + threshold，部署 Safe |
| 提案 / 确认 / 执行 | 标准 Safe EIP-712（chainId + Safe 地址，`hash_version=2`）→ 达阈值可执行；`hash_version=1` 旧 struct 历史记录只读不可再确认 |
| 并发与幂等 | 同一 Safe 的活跃 nonce 由部分唯一索引裁决（冲突重取号，最多 16 次）；每次提案前对账链上 nonce 并作废被跳过的交易；相同内容重复提案复用原交易 |
| 签名计票 | 按 **owner 地址** 去重（`(safe_tx_hash, owner_address)` 唯一），同一 owner 用不同身份重复确认只计一票 |
| 执行上链 | 达阈值后由签名人钱包广播 `execTransaction`（gas 自付）：`exec-payload` 取 calldata → 钱包发送 → `executed` 核销 |
| owner 变更 | 更新 owners / threshold |
| 状态同步与重试 | `sync` / `retry` / `status` |
| 事件索引与对账 | `sync-events` 落库 ExecutionSuccess/Failure、Added/RemovedOwner、ChangedThreshold、Enabled/DisabledModule、ChangedGuard；`events` 查询；`drift` 比对 DB 与链上 owners/threshold/nonce；每日自动全量对账，漂移打 `[vault][ALERT]` 并落 `safe_sync_state.drift_detected` |
| 列表与详情 | owned / participating，含交易历史 |
| 风控 | propose 前强制执行：calldata 解码金额 + USD 折算 + 单笔/日累计/黑名单（无法解码或缺价即拒绝） |
| 冷金库 Guard | 每 Safe 部署 `KeelSafeGuard`（`guard/deploy`）：链上按笔/按日原生币上限、目标黑名单、危险 selector（approve/upgrade/enableModule…）与 delegatecall 拦截；服务端镜像同策略并在 propose 前 fail-closed 重检，ERC-20 按 USD 限额；经 `guard/propose-set` 走多签 `setGuard` 生效，`GET /guard` 显示链上实际 guard |
| 运营钱包隔离 | 登记独立运营 Safe/AA（`ops-wallets`，role = payments / enterprise / agent，附推荐执行层）；冷库只做定向拨款（`fund-ops`）：目标白名单化 + 每笔/日 USD 预算 + 风控 + Guard + 多签阈值，拨款记录落 `safe_ops_funding` 供日累计与审计；module / session key 只装在运营钱包，冷库默认禁 `enableModule` |
| MPC owner | 平台 MPC 钱包（邮箱验证码派生）可作 Safe owner：建仓用 `mpcToken` 证明地址并落 `safe_wallets.mpc_owner_address`；`confirm-mpc` 调 MPC `/v1/wallet/sign` 签 SafeTx EIP-712，达阈值只标记 `ready`（不代付 gas、不自动执行，执行由签名人自付）。恢复前后地址一致性校验（与绑定地址不一致返回 403 且不落签名），`GET /:address/mpc-owner` 供运维核对；计费主体为会话 MPC 钱包地址（`sign_typed_data` 单价），vault 不承担 confirm 的链上 gas（执行由签名人自付）；E2E `scripts/safe-mpc-owner-e2e.mjs` |
| 按任务临时出资 | `tasks` 端点按 Agent 任务派生临时 key（`m/44'/60'/(1e6+index)'/1/0`，与用户 HD 分支隔离）：只注入任务预算（per-tx = daily = budget，超预算拒绝），短 TTL（默认 2h，上限可配）；任务结束或到期自动用同一 key 扫回余额到冷库并归档运营钱包，失败标 `sweep_failed` + ALERT 并退避重试；`safe_task_budgets` 审计，服务内 60s 调度（`SAFE_TASK_SWEEP_INTERVAL_MS`） |
| 策略治理与计费监控 | 资金 owner 与策略 admin 分离（`policy-admins`，未配置时退化为 owner 闸门）；Guard 变更分级：收紧立即生效、放宽（提额/扩白名单/停用）进 **24–48h timelock**（`GOVERNANCE_TIMELOCK_HOURS`）并要求双人复核（approver ≠ requester），`policy-changes/{approve,execute,cancel}`；`break-glass` 凭 `VAULT_BREAK_GLASS_KEY` + 强制原因绕过等待并强告警；熔断 `circuit-breaker/pause` 即时阻断 propose/execute/fund-ops/tasks；全部动作落 `safe_audit_log`，propose 后检查大额流出 / 新收款地址 / 高频提案并打 `[vault][ALERT]`；`overview` 提供对账面板（交易状态、24h 流出 USD、活跃运营钱包/任务、待执行变更、熔断、最近审计）；gas 走 GAS_POOL 预扣 + 收据结算，MPC 代签按 `sign_typed_data` 计费 |

### 4.4 智能账户会话（3）— ◐ Bundler 托管，账户自建

| 能力 | Keel 是否提供 |
|---|---|
| 会话创建 / 撤销 / UserOp 提交 | ● 经 `wallet.session.*`（服务端执行通道）；亦可用标准 Bundler RPC `POST /v1/bundler/:chain` |
| owner 侧授权 / 撤销构造器 | ● `@keelcodes/sdk/aa` 2.3.2：`buildOwnerEnableUserOp` / `buildOwnerRevokeUserOp`（未签名 op + `getUserOpHash`）；首笔自动带 factory/factoryData，撤销为 validator + hook 两段批量卸载；签名 raw / EIP-191 均接受 |
| Bundler（BSC / Ethereum / Base） | ● Keel 托管 |
| SessionKey 生成与保管 | ◐ `session/create` 传 `signer` → 客户自持（relay 不落库私钥）；不传 → relay 生成并持久化；自建 session 完全自持 |
| UserOp 代签 / Paymaster | ◐ 客户自签；gas 可选由 `KeelTokenPaymaster` 垫付（token 计费，BSC / Ethereum / Base 同址） |

> **x402 × session key**：已三链实测（Base / BSC / Ethereum）——session key 可直接为 x402 支付签名，无需账户持有 native gas。

### 4.5 Solana Squads（15）

能力：派生 settings / smart account 地址、创建 smart account 未签名交易、安装会话策略（AddSigner + spending limit）、创建 / 审批 / 执行 proposal、同步 / 异步执行 policy 交易、撤销 signer、关闭 settings / policy 并回收 rent、广播已签名交易（simulate → send → confirm）。

> 只组装未签名交易或广播已签名交易，**不持有私钥**。

### 4.6 MPC 邮箱钱包（15）

| 能力 | 说明 |
|---|---|
| 生命周期 | 验证码注册 / 恢复 / 状态 / 钱包列表 |
| 会话 | unlock（返回 token）/ lock / 有效期 |
| 签名 | EIP-191、EIP-712、digest；EVM TSS 2-of-3；**Solana ed25519 FROST 2-of-3**（`signSolana`：签交易 message **原文** hex，返回 64B `R‖z`、无 `v`） |
| 交易 | EVM 转账、合约只读、合约写入（先模拟）、gas 预估；**Solana 已签名交易广播**（`sendSolanaTransaction`，base64 → chain-rpc） |
| 计费 | plans / ledger-balance |

### 4.7 wallet 能力 × 类型

| 能力 | WaaS 托管 | MPC | Safe | AA（会话） |
|---|:--:|:--:|:--:|:--:|
| 建 / 导入 | ● | ●（邮箱） | ● | ○ |
| 签名 | ● | ● | ●（owner 侧） | ○ |
| 转账 / 合约写入 | ● | ● | ●（多签执行） | ○ |
| 归集 | ● | ◐ | ○ | ○ |
| 多签 | ○ | ○ | ● | ○ |
| 会话 / 限额 | ○ | ○ | ○ | ○（不对外） |

---

## 5. data（43）

### 5.1 行情 / 因子 / 图谱 / 预测（7）

| 能力 | 说明 |
|---|---|
| K 线 | OHLCV，按 symbol + timeframe + 区间 |
| 批量行情 | 多 symbol 实时 |
| 因子 | 最新值，按分类 |
| 因子历史 | 单因子时间序列 |
| 知识图谱 | 实体 / 边 / 历史 |
| ML 预测 | `bolt / moirai / timesfm` |
| 链上事件 | 按链 / 地址 / 合约 / 事件类型 / 区块区间 |
| RAG 检索 | 语义检索，`topK` |

### 5.2 符号与快照（7）

`ticker` / `symbols` / `symbol_search` / `symbol_resolve` / `broker_policy` / `snapshots`（macro、onchain、defi_tvl、indices）。

### 5.3 数据中心事件流（12）

| 能力 | 说明 |
|---|---|
| 事件查询 | 分页，支持分类与区块过滤 |
| 统计 | 总数 / 活跃链 / 分类聚合 |
| 检查点 | 各链索引进度 |
| 元数据 | 支持链、代币、事件分类目录 |
| 订阅 | 套餐 → 发起 → 轮询 → x402 确认 → 用量 |

### 5.4 DEX Market（12）

代币搜索、热门池、DEX K 线 / 实时价、监控列表（增 / 查）、自定义事件签名注册、套餐订阅与用量。

### 5.5 因子工厂（5）

`start`（返回 job_id）→ `status`（pool / eval / select / persist）→ `result`（合格因子 + 统计）→ `list` → `cancel`。

---

## 6. account（7）

| 能力 | 说明 | 鉴权 |
|---|---|---|
| 租户创建 / 查询 | `tenant_create` / `tenant_get` | 钱包签名 |
| 密钥签发 | 按模块签发 `sk_<module>_*`，`reference` 必填幂等 | 钱包签名 |
| 密钥撤销 | 按 `id` 撤销（非明文） | 钱包签名 |
| 模块订阅 | 查询 / 订阅 / 取消 | 钱包签名 |

模块 Key 一把只对应一个模块；跨模块调用返回 `403`。

---

## 7. 链与资产覆盖

| 面 | 覆盖 |
|---|---|
| **payment（生产）** | Ethereum 1、BNB Chain 56、Base 8453 |
| **payment 资产** | 原生币 + USDC / USDT；scheme `exact` / `upto` |
| **chain-rpc** | sepolia、ethereum、bsc、base、oxa、solana、polygon、arbitrum、optimism、xlayer |
| **WaaS 托管钱包** | sepolia、ethereum、bsc、base、oxa |
| **MPC** | EVM（TSS 2-of-3）+ Solana（ed25519 FROST 2-of-3） |
| **Safe** | EVM（以各链部署为准） |
| **已清退** | OxaChain 19505：计费 / 客户端已下线，仅保留 RPC |
| **测试网** | Sepolia 11155111（RPC + 托管钱包）；不承载支付服务 |

---

## 8. 鉴权与凭据

| 凭据 | 形态 | 用途 | 边界 |
|---|---|---|---|
| 模块 Key | `sk_<module>_*` | `payment` / `wallet` / `data` 调用 | 一 key 一模块，跨模块 403 |
| 租户 Key | `x-api-key` | 租户资源面 `/v1/account/tenants/:tenantId/*` | 只能操作本租户资源 |
| RPC Key | `cr_` | chain-rpc 读 / 广播（data 签发 `scope=rpc`） | 读写同权；同一钱包同时仅一把生效 |
| Service Key | `X-Service-Key` | 内部组件面 `/v1/internal/*` | 不对外分发 |
| 钱包签名 | `x-wallet-address` + `x-wallet-timestamp` + `x-wallet-signature` | `account` 自助面 | 消息 `Keel auth: <ts>`，EIP-191，TTL 24h |

---

## 9. 服务形态

**Keel 托管 API 与 AA 执行通道（Bundler + aa-relay），客户自持智能账户；gas 可选由 Keel 的 token 计费 paymaster 垫付（客户以稳定币结算）。** 不代部署业务系统、不代收款。

| 组件 | 归属 | 说明 |
|---|---|---|
| payment / wallet / data / account API | **Keel** | 多租户服务，按模块 Key 鉴权 |
| Bundler（BSC / Ethereum / Base） | **Keel 托管** | 直接提交 UserOp 即可，无需自建打包服务 |
| aa-relay 执行通道 | **Keel** | 校验、广播、计费与退款 |
| 智能账户（Kernel / Squads） | 客户 | 自建、自持 owner key |
| SessionKey 与 UserOp 构造 / 签名 | 客户 | permissionless.js + viem 或自研；`session/create` 传 `signer` 时客户自持，relay 不落库私钥 |
| Paymaster / gas 出钱方 | **Keel 可选** | `KeelTokenPaymaster` v2（BSC / Ethereum / Base 同址 `0x7B3D6f627011dB3125f33540B9123F91b61935D8`）：gas 由 paymaster deposit 垫付，按 `previewCharge` 以 USDC/USDT 向账户结算（零 native）；同笔 UserOp 另收 **0.01 USD/笔**服务费（USDC 优先、USDT 兜底，直转 `feeCollector`）；不使用则账户自充 native 或自建 / 采购 Paymaster |
| 业务系统部署与收款地址 | 客户 | Keel 不代部署、不代收款 |

> Bundler 覆盖 **BSC / Ethereum / Base** 三条链；其他链的 AA 打包需自建。UserOp 经 aa-relay 按现有 escrow / ledger 模式计费。

---

## 10. 边界与缺口

| 边界 | 现状 | 接入方做法 |
|---|---|---|
| 托管式 AA | ◐ **Bundler + aa-relay 由 Keel 托管**；不托管账户 owner key、不代签 UserOp；session key 视接入方式（见 §4.4） | 账户自建；SessionKey 可自建、传 `signer` 自持，或走 Keel 托管 session |
| Paymaster / gas 赞助 | ◐ **token 计费 paymaster 已上线**（BSC / Ethereum / Base 同址；免质押仅在自建 Alto 生效）：gas 由 paymaster deposit 垫付，账户以 USDC/USDT 结算，零 native | 授权 `approve(paymaster)` 即可；或账户预充值 native / 自建采购 Paymaster。运维见 [PAYMASTER_RUNBOOK.md](./PAYMASTER_RUNBOOK.md) |
| ERC-7715 权限请求 | ○ **仅支持广播**；授权本身（`wallet_requestExecutionPermissions` 等钱包 RPC）不提供，须由外部钱包完成 | 客户端适配外部钱包授权，见 [ERC7715_SUPPORT_PLAN.md](./ERC7715_SUPPORT_PLAN.md) |
| ERC-7710 Delegation | ○ 未实现（仅预留适配位） | 需要可携带授权时另行立项 |
| 多 session 并发 | ◐ 设计 16 个副本，生产每链部署 1 个 → 每账户 1 个活跃 session | 扩副本，或串行复用/自建 session |
| 托管部署 / 代收款 | ○ 不提供 | 自行部署与配置收款地址 |
| x402 `/settle` | ○ 无（verifyOnly） | 客户端广播 + `/x402/verify` |
| 结算 `txHash` 字段 | ○ 不返回 | 自行留存并与五元组比对 |
| agent 一等维度 | ○ 无 | `metadata.agentId` + 自建索引 |
| 测试网支付 | ○ 无 | 主网小额 + 独立测试租户 |
| 旧 AA 客户端库 | `@keelcodes/aa-sdk` 已于 2026-10-16 退役，能力并入 `@keelcodes/sdk/aa` | `@keelcodes/sdk/aa`，或 permissionless.js + viem |

---

## 11. 版本与兼容

| 对象 | 状态 |
|---|---|
| `@keelcodes/sdk@2.5.0` | 现行；172 方法（含 4 个 Solana DEX 方法：`dexQuote` / `dexInstallPolicy` / `dexSwap` / `dexSwapAndSubmit`，2.5.0 起 `dexSwap` 支持可插拔 `DexProvider`）+ `/aa` 客户端子路径；2.3.2 补 owner 侧 `buildOwnerEnableUserOp` / `buildOwnerRevokeUserOp` 与 Kernel factory 编码/反事实地址预测，2.2.0 类型化 `wallet.session.create`（`signer` / `keyCustody`），2.1.3 新增 MPC Solana（ed25519）签名与广播（`wallet.mpc.register({curve:'ed25519'})` / `signSolana` / `sendSolanaTransaction`） |
| `@keelcodes/mcp@1.2.1` | 现行；146 工具（含 `wallet_solana_dex_{quote,install_policy,swap}`）；`account_*` 需客户端透传钱包签名三头 |
| `@keelcodes/payments@0.3.1` | 现行；自托管支付引擎，无退役计划 |
| `@keelcodes/aa-sdk` | 已退役（2026-10-16），能力并入 `@keelcodes/sdk/aa`；AA 执行由 Bundler + aa-relay 提供 |
| `@keelcodes/mpc-sdk` | 已删除（2026-10-17），能力并入 SDK `wallet.mpc.*` |
| 旧前缀 `/api/v2/*` | 已撤除（2026-10-16），统一 `/v1/<module>/*` |

---

## 12. 参考

- `docs/API_ACCESS.md` — 鉴权、端点与参数对照
- `docs/SDK_INTEGRATION.md` — SDK 使用与迁移
- `docs/MCP_USAGE.md` — MCP 连接、工具清单与工作流
- `docs/CUSTOMER_ACCESS_GUIDE.md` — 客户接入指南
- `docs/ERC7715_SUPPORT_PLAN.md` — 7715 / 7710 支持方案与差距
- `docs/AA_GAS_FUNDING_RUNBOOK.md` — gas 充值、余额告警与 402 处理
- `docs/KEEL_CONTRACT_V1.md` — 契约与幂等语义
- `docs/FEATURE_INVENTORY.md` — 平台功能清单（内部视角）
