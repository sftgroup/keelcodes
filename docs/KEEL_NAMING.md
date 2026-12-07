# Keel 命名约定

> 状态：冻结（Phase 0 / T0.3）｜ 关联：[ARCHITECTURE.md](./ARCHITECTURE.md)、[KEEL_CONTRACT_V1.md](./KEEL_CONTRACT_V1.md)
> 用途：所有对外/对内命名一次性定死，避免混用。

---

## 1. 品牌与域名

| 项 | 值 |
|---|---|
| 品牌名 | **Keel** |
| 域名 | `keel.codes` |
| baseUrl | `https://keel.codes` |
| 内部代号（代码/仓库目录） | `infrax`（保留，不改目录） |

---

## 2. 包名（对外发布）

| 语言 | 包名 |
|---|---|
| TypeScript（npm） | `@keelcodes/sdk` |
| Python（PyPI） | `keelcodes` |

> 内部旧包（`@keelcodes/*`）统一改名/废弃，发布走 `@keelcodes` 组织。

---

## 3. 端点

- 前缀：`/v1/<module>/<action>`
- module ∈ `payment | wallet | data | account`
- action 用**外部任务动词**（`charge / pay / verify / balance / chain / rag / tenant …`）

---

## 4. 对外模块名（4 个）

`payment` / `wallet` / `data` / `account`

---

## 5. 内部能力域代号（5 个）

| 代号 | 能力域 |
|---|---|
| M-A | 支付与计费 |
| M-B | 钱包与密钥 |
| M-C | 数据与智能 |
| M-D | 账户与运营 |
| M-E | 基础设施与接入 |

---

## 6. DB schema / 表前缀

统一 `keel_` 前缀 + 能力域缩写：

| 能力域 | 缩写 | 表前缀示例 |
|---|---|---|
| M-A 支付 | `pay` | `keel_pay_credits`、`keel_pay_balances`、`keel_pay_intents` |
| M-B 钱包 | `wlt` | `keel_wlt_wallets`、`keel_wlt_sessions` |
| M-C 数据 | `dat` | `keel_dat_bars`、`keel_dat_factors` |
| M-D 账户 | `acct` | `keel_acct_tenants`、`keel_acct_apikeys` |
| M-E 基础设施 | `infra` | `keel_infra_*` |

> 现状 `payment_*` 等旧表名在 Phase 2 内部收敛时统一重命名为 `keel_*`（彻底重构，无兼容负担）。

---

## 7. MCP tool 前缀

按模块分组：`payment_*` / `wallet_*` / `data_*` / `account_*`

示例：`payment_charge`、`wallet_send`、`data_bars`、`account_apikey`。

---

## 8. API key 前缀

`sk_payment_*` / `sk_wallet_*` / `sk_data_*` / `sk_account_*`（按模块订阅签发）。

---

## 9. 环境变量前缀

统一 `KEEL_`：

- 服务配置：`KEEL_<MODULE>_*`（如 `KEEL_PAY_RPC_URL`）
- 发布凭证：`NPM_TOKEN` / `PYPI_TOKEN`（CI secret，不落库）

---

## 10. 命名原则

1. **对外用动作**（`charge`、`chain`、`rag`），不用实现术语（`x402`、`mpp`、`chain-rpc`）。
2. **对内用能力域**（M-A~M-E），不用端口/服务名。
3. **单一来源**：命名以本文件为准，冲突时回本文件裁决。
