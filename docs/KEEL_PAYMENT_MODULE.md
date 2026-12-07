# Keel Payment 模块边界（M-A）

> 关联：[INFRAX_REFACTOR_BLUEPRINT.md](./INFRAX_REFACTOR_BLUEPRINT.md)、[FEATURE_INVENTORY.md](./FEATURE_INVENTORY.md)、[KEEL_TASKS.md](archive/tasklists/KEEL_TASKS.md)、[KEEL_WALLET_MODULE.md](./KEEL_WALLET_MODULE.md)、[KEEL_DATA_MODULE.md](./KEEL_DATA_MODULE.md)
> 任务基线：T2.6「payment 内部收敛 + 替换自写合约」——确立 payment 模块边界（逻辑归位，不物理归并）。

---

## 1. 定位

- **对外模块**：`payment`（4 大对外模块之一）
- **对内能力域**：`M-A 支付与计费`（A1~A5 分层）
- **对外动作（7 个）**：`charge` / `pay` / `verifyPayment` / `balance` / `orders` / `settlement` / `access`

> 外部只认 7 个动作动词；具体走哪条 rail（x402/a2a/batch/invite/stablecoin/escrow）对调用方隐藏。

---

## 2. 服务清单（payment 模块内部）

| 服务 | 项目目录 | 端口 | 技术栈 | 职责 |
|---|---|---|---|---|
| **payments**（支付引擎） | `projects/payment/payments/` | 9132 | Node（`@keelcodes/payments`） | 收款 rails + 账本/结算 + a2a/batch/invite + 周期授权 + 统一访问扣费 |
| ~~**payments-sdk**~~ | ~~`projects/payment/payments-sdk/`~~ | — | Node | **已删除**（随 T1.1 旧 SDK 家族，2026-10-14；能力收敛进 `@keelcodes/sdk/payment`） |
| **escrow**（金库托管合约） | `projects/payment/escrow/` | — | Solidity + Hardhat（UUPS） | 平台托管记账（native + ERC20）+ 链上 charge/refund 限额 |

> `escrow` 为链上合约，无 HTTP 端口；`payments` 通过 `Deposited(user,amount,token)` 事件解析入账。

---

## 3. 对外动作 → 内部路由映射

| 动作 | 外部任务 | 内部 rail / 存储（隐藏） |
|---|---|---|
| `charge(...)` | 发起收费 | x402 / a2a / batch / invite / stablecoin / escrow |
| `pay(...)` | 主动付费 | a2a / transfer / balance deduct |

> `a2a` 支持两种结算模式：`collector`（payer → 平台 collector，settle 验 tx 入账）与 `direct`（payer → payee 直付，平台仅核验链上交易、不入账）。详见 [KEEL_A2A_DIRECT_PLAN.md](./KEEL_A2A_DIRECT_PLAN.md)。
| `verifyPayment(paymentPayload)` | 校验支付凭证 | x402 v2 facilitator（verifyOnly，不提供 `/settle`） |
| `balance(address)` | 查余额 | ledger |
| `orders(...)` | 查交易记录 | payment_intents |
| `settlement(reference)` | 核验单笔结算 | payment_credits（PC-4） |
| `access(resource)` | 访问判定/按次扣费 | resolveAccess + pay-per-call |

---

## 4. 网关映射（`projects/web/server.js`，对外 `/v1/payment/*`）

| 对外端点 | 后端服务 | 端口 | 内部前缀 |
|---|---|---|---|
| `/v1/payment` | payments | 9132 | `/payments` |

---

## 5. 依赖方向（单向，无环）

```
payments（:9132）
   ├─→ chain-rpc  链上读/回执（CHAIN_RPC_READ_KEY，仅读）
   ├─→ escrow     x402/stablecoin 金库托管（Deposited 事件解析入账）
   └─→ (SubscriptionManager / Permit2)  外部 rail 基础设施

各业务服务（waas/mpc/vault/aa-relay/dc/collector）→ payments（计费消费，shared/billing-client）
```

- payments 是计费唯一引擎，各业务服务不再各自实现计费面（T2.1）。
- payments 只读链上（经 chain-rpc），不广播（广播归 wallet.chain）。

---

## 6. 不造轮子边界

| 能力 | 采用 | 说明 |
|---|---|---|
| chain 订阅 | SubscriptionManager（链上现成） | 套餐定价/订阅状态读取 |
| 稳定币授权 | Permit2 / EIP-3009（现成） | ERC-20 Transfer 入账验签 |
| x402 | x402 v2 协议（现成） | `PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE` 握手 |
| 金库托管 | OZ 审计基元（UUPS 原地升级） | ✅ 见 §7（OZ v5.x 已移除 Escrow 合约，故为「基元化」） |

---

## 7. 金库托管（escrow）OZ 基元化结论

- 当前 `InfraXEscrow`（`projects/payment/escrow/contracts/InfraXEscrow.sol`）为「托管 + 链上计费」复合合约，除 `deposit/withdraw` 外还含 `charge/refund`（per-tx/per-day 限额 + relayer 授权 + ERC20）。
- 该合约曾于 **2026-10-07 冻结**；**2026-10-14 随 T2.6 立项解冻**（见 [projects/payment/escrow/FROZEN.md](../projects/payment/escrow/FROZEN.md)）。本次仅改代码/测试/脚本，**未做链上操作**；链上升级待审计与升级窗口排期。
- **替换结论（2026-10-14 修订）**：OZ Contracts **自 v5.0 起已移除全部 Escrow 合约**（`Escrow` / `ConditionalEscrow` / `RefundEscrow`），本仓 `@openzeppelin/contracts(-upgradeable)@5.6.1` 中不存在任何可导入的 Escrow 实现；且其语义（单 depositor → 单 payee/arbiter）**不含** charge/refund、限额、relayer、ERC20 记账等计费能力，无法 drop-in 替换。
- 故 T2.6 目标**重定义**为「实现完全构建在 OZ 审计基元之上」：重入防护 → OZ `ReentrancyGuard`、原生转账 → OZ `Address.sendValue`，其余（`OwnableUpgradeable` / `PausableUpgradeable` / `UUPSUpgradeable` / `SafeERC20`）原已为 OZ。外部 ABI / 事件 / revert 文案 / storage 线性布局**不变** → 4 链代理**原址 UUPS 升级**（详见 [PAYMASTER_ONCHAIN_ESCROW_DESIGN.md §4.6](./PAYMASTER_ONCHAIN_ESCROW_DESIGN.md)）。

---

## 8. 验收口径

- **紧凑**：对外 1 入口（`@keelcodes/sdk/payment`）+ 1 baseUrl + 按订阅 payment key；计费消费 1 处（shared/billing-client）。
- **坚固**：结算可核验（PC-4 `getSettlement`）、幂等 `reference`、类型化错误 `{code,message}`。
- **可维护**：payment 引擎单服务，rail 能力可插拔（capability map），依赖单向。
