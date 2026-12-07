# Keel Wallet 模块边界（M-B）

> 关联：[INFRAX_REFACTOR_BLUEPRINT.md](./INFRAX_REFACTOR_BLUEPRINT.md)、[FEATURE_INVENTORY.md](./FEATURE_INVENTORY.md)、[KEEL_TASKS.md](archive/tasklists/KEEL_TASKS.md)
> 任务基线：T2.4「wallet 内部收敛」——确立 wallet 模块的服务清单、动作映射、职责与依赖方向；T2b.5「wallet 物理归并」——waas/mpc/vault/aa-relay/aa-paymaster/chain-rpc + 相关 SDK 移入 `projects/wallet/`。

---

## 1. 定位

- **对外模块**：`wallet`（4 大对外模块之一）
- **对内能力域**：`M-B 钱包与密钥`（B 域）+ `E2 chain-rpc`（读+写统一归入 `wallet.chain`）+ `E3 aa-relay`（归入 `wallet.session`）
- **对外动作（8 个）**：`create` / `import` / `sign` / `send` / `chain` / `balance` / `safe.*` / `session`

> 外部只认 8 个动作动词；具体由哪个服务实现（WaaS / MPC / Safe / 智能账户 / chain-rpc）对调用方隐藏。

---

## 2. 服务清单（wallet 模块内部）

| 服务 | 项目目录 | 端口 | 职责 | 归入动作 |
|---|---|---|---|---|
| **waas**（B1 钱包面） | `projects/wallet/waas/` | 9109 | 钱包建/导、交易、风控、归集/冷热分离、Webhook | create/import/send/balance |
| **mpc**（B2） | `projects/wallet/mpc/` | 9104 | MPC 分片签名（EVM TSS 2-of-3 + Solana FROST ed25519） | sign |
| **vault**（B3） | `projects/wallet/vault/` | 9107 | Safe 多签（propose / confirm / execute / owners 变更） | safe.* |
| **aa-relay**（B4 + E3） | `projects/wallet/aa-relay/` | 9131 | ERC-4337 UserOp 转发 + 标准 Bundler RPC + 智能账户会话（派生/创建/撤销） | session |
| ~~**aa-paymaster**（B4）~~ | `projects/wallet/aa-paymaster/` | 内部 | ~~自建 VerifyingPaymaster（OxaChain 19505，Pimlico 协议 signer）~~ **已退役 2026-10-15**（唯一部署链 OXA 已清退 + 生产三链走 escrow 链上托管计费 + 零调用方） | — |
| **chain-rpc**（E2） | `projects/wallet/chain-rpc/` | 9130 | 全仓唯一链上 RPC 聚合网关（读 + 广播，读/广播分级 key） | chain |

> `aa-paymaster` **已于 2026-10-15 退役**（见上表）。

---

## 3. 对外动作 → 内部路由映射

| 动作 | 外部任务 | 内部服务（隐藏） | 端口 |
|---|---|---|---|
| `create(...)` / `import(...)` | 建/导钱包 | waas / mpc / vault(Safe) / aa-relay(智能账户)（类型作参数） | 9109 / 9104 / 9107 / 9131 |
| `sign(...)` | 签名 | mpc（message / typedData / digest，TSS + FROST） | 9104 |
| `send(...)` | 转账/发交易 | waas tx + chain-rpc 广播 | 9109 + 9130 |
| `chain(...)` | 链上读写（查状态/发交易/查回执） | chain-rpc（读 + 广播统一） | 9130 |
| `balance(...)` | 查余额 | waas（链上 / 账本） | 9109 |
| `safe.*(...)` | 多签审批 | vault（propose / confirm / execute） | 9107 |
| `session(...)` | 智能账户会话 | aa-relay（~~aa-paymaster~~ 已退役 2026-10-15） | 9131 |

---

## 4. 网关映射（`projects/web/server.js`，对外 `/v1/wallet/*`）

| 对外端点 | 后端服务 | 端口 | 后端挂载（canonical） |
|---|---|---|---|
| `/v1/wallet/safe` | vault | 9107 | `/v1/wallet/safe` |
| `/v1/wallet/session` | aa-relay | 9131 | `/v1/wallet/session`（含 `/create`、`/template`、`/execute`、`/disable`、`/revoke`） |
| `/v1/wallet/chain` | chain-rpc | 9130 | `/v1/wallet/chain` |
| `/v1/wallet/sign` | mpc | 9104 | `/v1/wallet/sign` |
| `/v1/wallet/send` | waas | 9109 | `/v1/wallet/send` |
| `/v1/wallet/balance` | waas | 9109 | `/v1/wallet/balance` |
| `/v1/wallet` | waas | 9109 | `/v1/wallet` |

---

## 5. 依赖方向（单向，无环）

```
钱包服务（waas / mpc / vault / aa-relay）
   ├─→ chain-rpc  链上读写唯一入口（禁止直连上游 Alchemy/Infura）
   ├─→ payments   计费（X-Service-Key，shared/billing-client）
   └─→ data       外部签发 key 实时校验（Bearer bridge key）
```

- chain-rpc 是聚合层，**保留自建**（聚合 Alchemy/Infura，读/广播分级 key）。
- 各钱包服务不得直连上游 RPC；一律经 chain-rpc。

---

## 6. 不造轮子边界（O 决策落定）

| 能力 | 采用 | 说明 |
|---|---|---|
| 多签 | Safe（现成） | vault 用 Safe 合约 |
| 账户抽象 | ERC-4337（现成） | aa-relay 用 entrypoint / permissionless |
| Paymaster | VerifyingPaymaster（协议标准，自建 signer） | aa-paymaster 按 Pimlico 协议 |
| 稳定币授权 | Permit2 / EIP-3009（现成） | 授权走标准 |
| 链上 RPC | chain-rpc（自建聚合层，保留） | 读+写统一，唯一 RPC 入口 |
| **MPC** | **保留自建** | Solana ed25519 + 自定义 2-of-3 拓扑 + 控制权，第三方覆盖不足 |

---

## 7. SDK 归属

- 对外统一入口：`@keelcodes/sdk/wallet`（T1.11 已建，subpath exports）。
- 历史按服务拆分的 SDK（`waas-sdk` / `mpc-sdk` / `vault-sdk` / `aa-sdk` / `chain-rpc-sdk`）为遗留形态，逐步收敛进 `@keelcodes/sdk/wallet`，实现细节隐藏到内部路由。

---

## 8. 验收口径

- **紧凑**：对外 1 入口（`@keelcodes/sdk/wallet`）+ 1 baseUrl + 按订阅 wallet key。
- **坚固**：链上读写单一入口（chain-rpc）；钱包签名仅限 sign/send（钱包签名头不进入其他动作）。
- **可维护**：6 服务边界清晰、依赖单向；MPC/chain-rpc 保留自建为已决策例外。

---

## 9. mpc 非签名面 canonical 命名（2026-10-15 补齐 ✅）

mpc 的 17 条非签名路由 canonical 定名如下（旧前缀 `/api/v2/mpc/*` **已于 2026-10-16 撤除**；下表「旧别名」列仅为迁移对照）：

| 能力域 | canonical | 旧别名（已撤 2026-10-16） |
|---|---|---|
| 钱包 onboarding | `/v1/wallet/mpc/send-code` | `/api/v2/mpc/send-code` |
| | `/v1/wallet/mpc/register` | `/api/v2/mpc/register` |
| | `/v1/wallet/mpc/recover` | `/api/v2/mpc/recover` |
| | `/v1/wallet/mpc/status` | `/api/v2/mpc/status` |
| | `/v1/wallet/mpc/wallets` | `/api/v2/mpc/wallets` |
| MPC 解锁会话 | `/v1/wallet/mpc/session/{unlock,lock,status}` | `/api/v2/mpc/session/*` |
| EVM 链上 | `/v1/wallet/mpc/balance` | `/api/v2/mpc/balance` |
| | `/v1/wallet/mpc/send-transaction` | `/api/v2/mpc/send-transaction` |
| | `/v1/wallet/mpc/contract-read` | `/api/v2/mpc/contract-read` |
| | `/v1/wallet/mpc/contract-write` | `/api/v2/mpc/contract-write` |
| | `/v1/wallet/mpc/gas-estimate` | `/api/v2/mpc/gas-estimate` |
| Solana | `/v1/wallet/mpc/solana/sign` | `/api/v2/mpc/solana/sign` |
| | `/v1/wallet/mpc/solana/send-transaction` | `/api/v2/mpc/solana/send-transaction` |
| 计费面（归 `payment`） | `/v1/payment/plans` | `/api/v2/mpc/plans` |
| | `/v1/payment/ledger-balance` | `/api/v2/mpc/ledger-balance` |

- **命名口径**：`/v1/wallet/mpc/*` 与既有 `/v1/wallet/{safe,session,chain}` **子命名空间**惯例一致（子面按后端服务分流）——因网关是**前缀路由**，mpc 的 `balance`/`send-transaction` 不能落到已被 waas 占用的 `/v1/wallet/{balance,send}`。计费面 `plans`/`ledger-balance` 已于 Sunset（2027-03-31）退役，网关直接回 `410 Gone`，价目/余额改由 B1 `/v1/billing/*` 承载。
- **落地**：mpc 服务内**原生挂载** canonical（服务内旧前缀 `app.use` 改写已随 T1.2 下线删除）；网关 `web/server.js` 的 `API_ROUTES` 仅保留 `/v1/wallet/mpc` 等条目，旧 `/v1/payment/{plans,ledger-balance}` 精确条目已随 WALL-005D 删除。见 [KEEL_ENDPOINTS.md](./KEEL_ENDPOINTS.md)。
- **状态**：✅ 契约已补齐；仓内消费方（mpc-sdk / mcp-server / web / 脚本 / 文档）已全量迁 canonical（2026-10-15）。旧别名**已于 2026-10-16 下线**（[KEEL_ENDPOINTS.md §9](./KEEL_ENDPOINTS.md)）。
