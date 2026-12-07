# Keel 架构文档（ARCHITECTURE）

> 品牌：**Keel**（内部代号 infrax）｜ 域名：`keel.codes`
> 关联：[INFRAX_REFACTOR_BLUEPRINT.md](./INFRAX_REFACTOR_BLUEPRINT.md)（蓝图）、[FEATURE_INVENTORY.md](./FEATURE_INVENTORY.md)（现状清单）、[KEEL_TASKS.md](archive/tasklists/KEEL_TASKS.md)（任务）

---

## 1. 架构总览（三层）

| 层 | 视角 | 内容 |
|---|---|---|
| **能力层** | 对内 | 5 个能力域 M-A~M-E + 内部服务（实现） |
| **任务模块层** | 对外语义 | 4 个任务模块 `payment / wallet / data / account` |
| **接入层** | 对外载体 | SDK（`@keelcodes/sdk`）/ API（`/v1/<module>`）/ MCP |

原则：**对外按任务模块、对内按能力域、能力对用户不可见**。外部只认 4 个模块与动作，内部 rail/服务/分片全部隐藏。

---

## 2. 对内能力域（M-A ~ M-E）

| 模块 | 能力域 | 职责 | 内部组成 |
|---|---|---|---|
| **M-A 支付与计费** | A | 收款 rails、账本、账户间收款、订阅周期计费、访问扣费 | `payments`(:9132)、`escrow`（`projects/payment/`） |
| **M-B 钱包与密钥** | B | WaaS/MPC/Safe/AA 四类钱包、签名、链上读写 | `waas`(:9109)、`mpc`(:9104)、`vault`(:9107)、`aa-relay`(:9131) |
| **M-C 数据与智能** | C | 行情、事件流、K线/因子/图谱、ML 推理 | `collector`(:9101)、`dc`(:9102)、`data`(:9112)、`ml-service`(:9120) |
| **M-D 账户与运营** | D | 认证、租户自助、平台运营 | `web`(:6100)、`admin`(:9100)、waas 的 SaaS 租户面 |
| **M-E 基础设施与接入** | E | 链上网关、RAG/知识注入、鉴权、反代、SDK、MCP | chain-rpc(:9130)、`ragservicer`、`knowledge-injector`、`shared/auth-express`、反代 `server.js`、SDK 家族、`mcp-server` |

> E 域内分两类：**对外服务型**（chain-rpc、aa-relay、RAG，经 wallet/data 模块透出）与**纯内部型**（knowledge-injector、鉴权、SDK、MCP）。

---

## 3. 对外任务模块（4 模块）

外部只认这 4 个模块，动作命名即外部任务语义。

| 对外模块 | 外部任务 | 动作（示意） | 内部来源 |
|---|---|---|---|
| **payment 收付** | 收费/付费/查账/核验/访问 | `charge / pay / verify / balance / orders / settlement / access` | M-A |
| **wallet 钱包** | 建钱包/签名/转账/链上读写/多签/会话 | `create / import / sign / send / chain / balance / safe / session` | M-B + chain-rpc（读+写统一） |
| **data 数据** | 取行情/K线/因子/预测/事件/知识 | `bars / tickers / factors / graph / predictions / events / rag` | M-C + RAG |
| **account 账户自助** | 租户/密钥/订阅（管自己的账户） | `tenant / apikey / subscription` | M-D（租户自助面） |

> `admin`（平台运营）与 E 基础设施不对外暴露给 B 端租户。

---

## 4. 依赖方向（单向无环）

```
L0  M-E 基础设施（chain-rpc / RAG / 鉴权 / SDK / MCP）   ← 无业务依赖
        ↑
L1  M-A 支付与计费（依赖 M-E：链上验证走 chain-rpc）
        ↑
L2  M-B 钱包  /  M-C 数据  /  M-D 运营
        （依赖 M-A 计费 + M-E 基础设施）
```

**规则**：
1. 依赖只允许**从上层到下层**（业务域 → 计费 → 基础设施），禁止反向。
2. M-A 计费是**横切能力**：M-B/C/D 统一消费，不各自实现。
3. M-E 是最底层，不依赖任何业务域。
4. 无环：任何模块改动可追溯到单一依赖链。

---

## 5. 三种对外接入方式（统一 4 模块）

| 接入方式 | 载体 | 划分 |
|---|---|---|
| SDK | `@keelcodes/sdk`（npm）/ `keelcodes`（PyPI） | `payment / wallet / data / account` 四个 namespace（subpath exports） |
| API（REST） | HTTP | `/v1/payment/*` `/v1/wallet/*` `/v1/data/*` `/v1/account/*` |
| MCP | `mcp-server` | tools 按 `payment_* / wallet_* / data_* / account_*` 分组 |

三种方式对同一能力给出相同语义，仅承载方式不同。

---

## 6. 命名与契约（基线）

| 项 | 值 |
|---|---|
| 品牌 / 域名 | Keel / `keel.codes` |
| npm scope / 包 | `@keelcodes` / `@keelcodes/sdk` |
| PyPI 包 | `keelcodes` |
| 端点前缀 | `/v1/<module>/*` |
| 鉴权 | Bearer API key（按模块订阅发放，4 模块各 1 key） |
| 错误体 | `{ code, message, details? }` |
| 幂等键 | `reference` |
| 版本 | `1.0.0` |
| 发布凭证 | CI secret（`NPM_TOKEN` / `PYPI_TOKEN`），不落库 |
