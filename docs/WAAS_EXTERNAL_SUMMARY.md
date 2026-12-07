# Keel WAAS 能力摘要

> 版本：v1.0 ｜ 2026-11-17
> 适用：客户能力评估、商务沟通、接入前技术对齐
> 接口基线：OpenAPI `v1` ｜ SDK `@keelcodes/sdk@2.15.0` ｜ MCP `@keelcodes/mcp@1.5.1`
> 说明：本摘要用于能力说明，不构成合同承诺；服务指标与责任边界以《WAAS 收款地址 SLA》及正式协议为准。

## 1. 产品定位

Keel WAAS（Wallet-as-a-Service）是托管钱包即服务：

- **平台侧（B 端）**：为每笔订单生成独立收款地址，自动发现入账、回调通知、按策略归集到客户自持金库地址。
- **用户侧（C 端）**：提供托管钱包的建址、余额、收发、提现、归集与交易状态查询。

私钥由服务端加密托管，客户与终端用户均不可导出；签名仅在服务端完成。

## 2. 典型场景

| 场景 | 能力组合 |
|---|---|
| 电商 / SaaS 订单收款 | 每订单地址 + Webhook 入账 + 订单对账 |
| 平台代收、统一归集 | 地址池 + 阈值归集 + 自动补 gas |
| 多链收款 | EVM 三链同址 + Solana 独立地址族 |
| 批量出金 / 空投 | 管理端批量转账，逐笔状态可查 |
| 钱包类产品 | C 端托管钱包 + 提现审核 + 交易查询 |

## 3. 支持范围

| 维度 | 内容 |
|---|---|
| 主网 | BSC、Ethereum、Base、Solana |
| 地址模型 | EVM（BSC/ETH/Base）同一派生索引**同址**；Solana 为独立 ed25519 地址 |
| 资产 | 原生币；ERC-20（USDT、USDC 等）；Solana SPL（USDC 等） |
| 代币口径 | 入账以平台已登记代币为准；归集受租户代币白名单与最低归集额 `minSweepAmount` 控制 |
| 测试环境 | Sepolia、Solana devnet（独立租户/Key/配额、不计费、数据隔离）；BSC 无测试网 |

## 4. 接入方式

| 方式 | 入口 | 鉴权 | 适用 |
|---|---|---|---|
| B 端租户 API | `/v1/account/*` | `x-api-key`（租户 Key，按 scope 拆分） | 平台收款、建址、流水、归集 |
| C 端钱包 API | `/v1/wallet/*` | 钱包签名（`x-wallet-address` / `x-wallet-timestamp` / `x-wallet-signature`） | 钱包登录用户的收发、提现、查询 |
| SDK | `@keelcodes/sdk@2.15.0` | 同上 | Node.js / 前端，TypeScript 类型完整 |
| MCP | `@keelcodes/mcp@1.5.1` | 同上 | AI Agent 集成（147 个工具） |

## 5. 核心能力

### 5.1 收款地址
- 按订单派生地址，`reference` 严格幂等（同租户同链重放返回原地址）。
- 默认有效期 1 小时，可按需配置 0–7 天。
- 支持归档与墓碑，地址**永不复用**；支持批量创建（≤100/次）。
- EVM 同址：同一租户在 BSC/ETH/Base 使用同一地址，降低用户错链风险。

### 5.2 入账检测
- 扫描 5 秒/轮，入账识别 P95 ≤10 秒（BSC 主网实测 4.4–5.6 秒）。
- 确认数按链可配：BSC/ETH/Base 默认 12，Solana 使用 `confirmed`。
- 覆盖少付、多付、错链、超期来款、链上重组（reorg）冲正。
- 未确认入账以 `pending` 状态合并展示，无需高频轮询。

### 5.3 事件通知
- Webhook 签名：`X-Keel-Signature: v1=HMAC-SHA256(secret, "${timestamp}.${event_id}.${rawBody}")`。
- 去重键 `X-Keel-Delivery`；失败按 2/4/8/16 秒退避，超限进死信并可重放。
- 事件：`deposit.confirmed`、`deposit.late`、`deposit.wrong_chain`、`deposit.reorged`、`sweep.confirmed`、`sweep.failed`。

### 5.4 归集
- 原生币、ERC-20、SPL 统一入口，单轮 ≤50 个地址。
- 低于 `minSweepAmount` 或不覆盖 gas 的余额留在地址累计。
- 代币地址缺原生币时，从**同租户同链热钱包自动补 gas** 后归集。
- 失败只重广播同一签名交易，不产生第二笔转出；状态机与错误码可查。

### 5.5 出金与批量
- C 端提现支持自动审核与人工审核；单笔 ≥ $10,000 触发**双人审批**。
- 管理端批量转账 `/v1/wallet/batch`，逐笔落库与状态可查（部分失败不阻断其余笔）。
- 钱包签名路径支持提现幂等重放。

### 5.6 查询与对账
- 单地址余额、批量余额（≤200）。
- 流水过滤：地址、订单号 `reference`、txHash、币种、方向、状态、时间。
- 订单对账：入账 / 待确认 / 超期来款 / 归集 / gas 成本。
- 地址与流水 CSV 导出（≤5,000 行）。

### 5.7 代币信息（新）
- `/v1/wallet/token-info`：按链 + 地址查询代币元数据（EVM 合约 / Solana mint）。
- `/v1/wallet/token-balance`：单币余额；Solana 钱包无 ATA 时按 mint 精度返回 `0`。
- 非法地址与非 mint 账户均返回可读的 `400` 错误。

## 6. 关键指标与配额

| 项 | 指标 |
|---|---|
| 地址配额 | 10 万个未归档地址/租户；日增 1,000 |
| 建址限流 | 20 rps/租户；全局 100 请求/分/IP |
| 批量上限 | 建址 ≤100/次；余额 ≤200/次；归集 ≤50/轮；导出 ≤5,000 行 |
| 可用性 | 建址/查询月可用性 99.9% |
| 入账时延 | P95 ≤10 秒 |
| 事件投递 | 首次投递 P95 ≤5 秒 |
| 归集成功率 | ≥99% |

## 7. 计费口径

| 项 | 费用 |
|---|---|
| 建址 / 持有地址 | 免费 |
| 查询 / 列表 / Webhook | 免费 |
| 归集 | BSC、Base `$0.01/笔`；Ethereum `$0.05/笔` |
| 链上 gas | **由租户热钱包承担**，平台不代付、不计入上述报价 |

## 8. 安全与合规

- 私钥服务端加密托管（`encrypted_key`），租户不可导出、不可见。
- API Key 支持 scope 拆分（建址 / 读流水 / 归集等）、IP 白名单、审计日志、即时吊销。
- 大额提现双人审批；归集失败不重复转出。
- 资金归集至**客户自持金库地址**，Keel 不持有金库私钥。
- 代收代付资质、KYC 与资金托管的法律定性以商务/法务书面确认为准，本摘要不作单方承诺。

## 9. 服务状态

| 链 | 状态 |
|---|---|
| BSC / Ethereum / Base | 生产运行中 |
| Solana | 主网已完成建址、SOL/SPL 入账、归集、提现、批量转账、SPL 元数据与余额验证；处于稳定性观察期，预计 **2026 年 11 月下旬完成 GA 放行** |

## 10. 接入流程

1. 签署 NDA，开通沙箱租户（Sepolia / Solana devnet）。
2. 签发租户 Key（建议 `address:write`、`address:read`、`sweep` 三把）。
3. 沙箱联调：建址 → Webhook 入账 → 订单核销 → 归集；BSC 使用主网最小金额。
4. 验收：地址不复用、少付/多付/错链/超期留痕、归集幂等、对账差异为 0。
5. 切换生产 Key 上线。

## 11. 明确不提供的能力

为避免预期偏差，以下能力当前**不在** WAAS 范围：

- 平台代付 / 补贴链上 gas（无 Paymaster、无 gas 池）；仅支持从租户热钱包自动补 gas。
- 地址物理删除（仅归档；链上转入无法被阻止）。
- 按 txHash 判定「是否本订单收款」的独立验链接口（可由入账流水自行校验或自建 RPC）。
- BSC 测试网（沙箱仅 Sepolia 与 Solana devnet）。
- C 端支付密码的免密白名单 / 服务端代持密码。

## 12. 文档索引

| 文档 | 内容 |
|---|---|
| [WAAS_RECEIVE_ADDRESS_SLA.md](./WAAS_RECEIVE_ADDRESS_SLA.md) | 收款地址 SLA、端点、错误码、幂等与 Webhook 规范 |
| [openapi/waas.yaml](./openapi/waas.yaml) | OpenAPI v1 契约 |
| [SDK_INTEGRATION.md](./SDK_INTEGRATION.md) | SDK 2.15.0 接入与代码样例（含 Solana） |
| [SOLANA_CUSTODY_RUNBOOK.md](./SOLANA_CUSTODY_RUNBOOK.md) | Solana 托管运维与故障处置 |

---

如需按具体场景（订单收款 / 平台代收 / 批量出金）出报价与联调计划，可基于本摘要进一步细化。
