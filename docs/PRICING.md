# 定价方案：额度包（个人用户版）

> 状态：**A1 定稿；A2–A6 已落地；A11.1 / A6.10 代码完成** · 价格口径 2026-10-27，实施状态按代码核对 2026-11-09
> 目标用户：个人开发者 / 独立创业者 / AI Agent 使用者（Prosumer），非企业采购
> 结算币种：**USDT / USDC**（默认 BSC，18 位精度；x402 轨按币种精度换算）
> 关联文档：[TASKLIST.md](archive/tasklists/TASKLIST.md)（A 系列实施清单）、[X402_STANDARDIZATION.md](./X402_STANDARDIZATION.md)（收款技术设计）
> 历史文档：[SUBSCRIPTION_FLOW.md](archive/plans/SUBSCRIPTION_FLOW.md) 描述的月订阅方案已被本文件取代，仅作归档。

> **实施状态（2026-11-09 按代码核对，价格未调整）**
> - **模块**：**7 模块**（`rpc/dc/quant/market/lightrag/waas/compute`）已落到代码与 `018_module_split.sql`；`data_*` 置停售（`active=false`），存量余额继续可扣，并作为各模块耗尽后的最后回落。`dc/quant` 已按新模块名计量（`projects/data/app/metering.py`、`projects/data/dc/src/auth.ts`）。
> - **年包**：价格与 12 期额度已定；**自助购买已接通**（`POST /credits/annual/orders` → 验款 → `grantAnnual` 预生成 12 期，模块切换 `POST /credits/annual/switch` 下一期生效），见 TASKLIST A6.10。
> - **`$50` 档**：是年包期价，`annual_only=true`，不进直售卡片、不可下单。
> - **按次**：DC 5 条、Market 6 条路径、Quant 15 条已全部挂 402，生产开关已打开；LightRAG `rag-gate` 永久关闭（改由服务端额度计量，见 §7.3）。价目以各服务 env 为准，见 §7.1。
> - **占用型月费**：session key / 监控条目 / Safe 组织已按 §3.3 收费；`wallet`（Agent L2 智能账户）保留单价但不挂载。
> - **未落地**：WaaS 只读按次（详见 §7.4）。

> **UNIFY-KEYS-1（2026-12-05）**
> - 对外 API key 统一为 `sk_<module>_*`（`payment|wallet|data|account|rpc`），按模块签发、均绑定同一账户余额；`sk_account_*` 为该账户全权 key。旧 `pk_`（WaaS 租户 key）与 `lr_`（LightRAG 租户 key）已退役，使用即 `401`。
> - **LightRAG 不再单独签发 `lr_` key，也不引入新模块**：RAG 计入 data 模块，统一用 `sk_data_*` 调用 canonical 路径 `/v1/data/rag/*`；公网 `/api/rag/*` 已返回 `410 ENDPOINT_RETIRED`。
> - **计费口径不变**：LightRAG 仍只卖 `lightrag_*` 额度包（1 次检索 = 1 额度，免费 20 次/月），`rag-gate` 永久关闭；`sk_data_*` 只是承载检索的凭据，不改变扣额规则。

> **KEY-UNIFY-2 收敛完成（2026-12-06）**
> - 外部凭证只有 `sk_<module>_*`（`payment|wallet|data|account|rpc`）；SIWE、x402 为非 key 凭证。
> - 旧 `cr_/dx_/ar_/pkx_/tk_/keel_dc_` 等前缀已全部停止签发并删除校验，使用即 401/403。下文凡出现旧前缀，均按历史语境理解，现网口径见 [KEY_MODEL.md](./KEY_MODEL.md)。

---

## 1. 定位与设计原则

| 原则 | 说明 |
|---|---|
| 一句话说清 | 每个模块都能用「$X 买 N 次」讲明白，不设档位、不设会员等级 |
| 一个人买得起 | 入口 **$1**（≈ 10 万次 RPC），主力 **$20**；无公开 Enterprise 档 |
| 免费够做真项目 | 免费额度对齐竞品试用体验，避免 2 小时撞墙 |
| 一份余额打通七个模块 | RPC / DC / Quant / Market / LightRAG / WaaS / Compute 共用同一账户余额；凭据按模块签发为 `sk_<module>_*`，均绑定该账户（2026-10-30 A11 定稿；2026-10-31 代码已按 7 模块落地，`data` 仅保留存量余额；2026-12-05 UNIFY-KEYS-1 统一 key） |
| 不设陷阱 | 无静默超额扣费；额度买断期内不清零；自动续充需显式授权、可随时关闭 |
| 稳定币直付 | 全程 USDT/USDC，无 KYC、无信用卡 |

**不做的事**：不做**消耗型**月订阅（Light / Pro / Max 档已取消）；占用型资源中的 **session key / 监控条目 / Safe 组织**按月计费（见 TASKLIST A10），与额度包互不抵扣；**Agent L2 智能账户本身免费**（2026-11-02 定稿：不做「钱包 + session」双重收费，只按 session key 收月费 + UserOp 按笔）；**WaaS MPC 托管钱包走 `wallet_days` 预付包**，不重复收月费；不做早鸟永久折扣；不做默认开启的自动扣费。

---

## 2. 免费额度与限速

每个账户（钱包维度）每月自动重置，无需付款：

| 资源 | 免费额度 | 计量单位 |
|---|---|---|
| Chain RPC | 1,000 次 / 月 | 请求数（批量按展开条数计，含 WS 连接内消息） |
| DC（链上事件） | 2,000 单位 / 月 | 额度单位（`events` 重查询按权重扣） |
| Quant（行情 / 因子） | 2,000 单位 / 月 | 额度单位（`factors/history` 权重 10） |
| Market | 1,000 次 / 月 | 请求数 |
| LightRAG | 20 次 / 月 | 检索轮次 |
| WaaS MPC 钱包 | 3 个（常驻） | 钱包数 |
| Compute（因子工厂） | 0（不赠送） | 作业数 |
| 调用频率 RPM | 30 | 每分钟请求数（按钱包计；付费升档 120 / 300，见 §7） |

规则：
- 免费额度按自然月（1 日 00:00 UTC+8）重置，不累积、不结转。
- 免费额度用尽后走**付费额度批次**（仍不足时回落 `data` 存量批次）；全部没有 → **429 + 购买链接**，不静默扣费。
- 免费档 **30 RPM**（按钱包，多 key 共享一个桶）；付费后按**当前有效档位** `activeTier` 提升（paid 120 / large 300 RPM），见 §7。
- **匿名调用**（无 `cr_` key、无网关身份令牌）不占免费额度，仅按 IP 限流 **1,000 次/天**。
- **API Key 数量**：免费档**不设上限**（凭据是程序调用的载体，不按 key 收费）；RPC 模块 key（`sk_rpc_*`；legacy `cr_` 由运营交付）同一钱包同一时间只保留一把生效 —— 新签发作废旧 key。
- **档位口径（2026-11-08 下调）**：免费额度由 RPC 200,000 / DC·Quant 10,000 / Market 10,000 / LightRAG 100 下调为上表数值（原值折合约 $10/钱包/月，过宽）；`compute` 免费额度为 0；存量 `data` 免费额度（20,000/月）与已购余额不作废（A11.2），但不再新增售卖。
- **x402 另有独立免费额度**：DC / Market / Quant 对无平台凭证的调用方按 **IP 每日 100 次** 免费（`X402_GATE_FREE_CALLS`），与上表的账户月额度互不影响、不扣账本。

---

## 3. 额度包（按量付费）

额度买断，有效期 **12 个月**，按模块独立计量，不可提现、不可转让。

### 3.1 价目表

| 充值 | Chain RPC | DC | Quant | Market | LightRAG | WaaS |
|---|---|---|---|---|---|---|
| **$1** | 100,000 次 | 16,000 单位 | 16,000 单位 | 6,000 次 | 50 次 | 1 个钱包 |
| **$5** | 500,000 次 | 80,000 单位 | 80,000 单位 | 30,000 次 | 250 次 | 5 个钱包 |
| **$20** | 2,200,000 次 | 340,000 单位 | 340,000 单位 | 130,000 次 | 1,100 次 | 25 个钱包 |
| **$50**（年包期价，不直售） | 5,600,000 次 | 850,000 单位 | 850,000 单位 | 330,000 次 | 2,800 次 | 60 个钱包 |
| **$100** | 12,000,000 次 | 1,800,000 单位 | 1,800,000 单位 | 700,000 次 | 6,000 次 | 120 个钱包 |

- **DC / Quant**：由原 Data Center 拆分（2026-10-30 A11），配额同原值；单位是「额度单位」，非请求数。加权由 `endpoint_weights`（迁移 019）决定：`/factors`、`/factors/current`=2，`/predictions`=3，`/factors/history`=10，`/events`、`/raw-receipt`=2，未登记端点=1。
  > 注：库内 `credit_packages.unit` 仍写 `calls`（前端单位展示兼容），语义以「额度单位」为准。
- **Compute（因子工厂）**：目前**只有一档** **$20 = 20 个作业**（`compute_20`，每作业扣 1 单位）；计量已于 2026-11-12 接入：`/factor-factory/{start,mine}` 每作业扣 1 单位，幂等（`compute:<job_id>`）且额度耗尽时作业回滚（见 §7.3 / §7.4）。`compute` 免费额度为 0，未购包客户下单作业会得到 429。
- **WaaS 单位**：1 个 `wallet_days` = 1 个 MPC 钱包 **30 天**托管；批量包按「钱包 × 30 天」计数。该包只覆盖 WaaS MPC 托管，**不覆盖** A10 的 session key 月费（两者不重复计费同一资源）；Agent L2 智能账户不单独收费。
- **$50 档定位**：仅作为年包 Scale 的期价（`periodPriceUsdt=50`），`annual_only=true`，不出现在直售卡片、`POST /credits/orders` 也会拒绝下单；年包入账仍可按该档发放。
- 大包有量价优惠（$1 → $100，RPC 单价从 $10/M 降到 $8.3/M）。
- 价格可在管理后台热改（`credit_packages`），即时生效，不影响已购批次。

### 3.2 购买规则

- 最低 $1；同一模块可叠加多个批次，扣减按 **最早到期批次优先**（FIFO）。
- 最低价由**目录数据**保证（`credit_packages`）；下单接口不校验金额下限 —— 后台新增 <$1 的包不会被拦截，改价时需人工守住。
- 多模块可同单购买（一笔链上转账 / 一笔 x402 付款，按模块拆分入账）。
- 批次有效期自付款确认起 12 个月；过期自动作废，**不会产生负数余额**。
- 额度买断期内不清零；与免费额度互不影响。

### 3.3 占用型月费（A10，与额度包互不抵扣）

按「占用」而非「消耗」计费；年付 = 10 个月价。代码权威值：`projects/payment/payments/src/service/billable-resources.ts` 的 `BILLABLE_PRICES_USDT`。

| 资源 | kind | 月费 | 年费 | 上游挂载 |
|---|---|---|---|---|
| Session key | `session_key` | **$1** | **$10** | aa-relay（创建 session 时挂载） |
| 监控条目 | `tracked_token` | **$0.5** | **$5** | collector `/market/tracked-tokens` |
| Safe 组织 | `safe_org` | **$5** | **$50** | vault（创建 Safe 时挂载） |
| Agent L2 智能账户 | `wallet` | $1（**保留单价，不挂载 = 实际免费**） | $10 | 无调用点 |

- 月费**不含任何额度**：session key 的链上 UserOp 仍按 §7.5 的 0.0001 原生币/笔另收。
- 宽限期 **7 天**；扣费失败 → `past_due`，过宽限 → `suspended`（session 失效 / Safe 转只读）；`suspended` 数据保留 30 天后清理。
- 卡通道（Stripe Subscription）只接受上表价，不接受客户端自定义价。

---

## 4. 年包

年包 = **付 10 个月的钱，拿 12 个月的额度**（≈17% off），12 期批次在购买时一次性预生成，按 `starts_at` 每 30 天生效一期。

| 年包 | 价格 | 每期额度（按所选模块，任选其一） | 等价总价 | 折扣 |
|---|---|---|---|---|
| **Starter** | **$49** | $5 档（RPC 50 万 / DC 8 万 / Quant 8 万 / Market 3 万 / LR 250 / WaaS 5 钱包） | $60 | 18% |
| **Growth** | **$199** | $20 档（RPC 220 万 / DC 34 万 / Quant 34 万 / Market 13 万 / LR 1,100 / WaaS 25 钱包） | $240 | 17% |
| **Scale** | **$499** | $50 档（RPC 560 万 / DC 85 万 / Quant 85 万 / Market 33 万 / LR 2,800 / WaaS 60 钱包） | $600 | 17% |

> **Compute 年包限制**：`compute` 目前只有 $20 档（`compute_20`），因此只有 **Growth（$20 期价）** 能下单；选 Starter（$5）或 Scale（$50）会因找不到对应期价包返回 `409 NOT_CONFIGURED`。前端口径需屏蔽这两个组合，或先补齐 $5/$50 的 compute 包。

规则：
- **购买时选择一个模块**作为发放对象；模块切换通过 `POST /credits/annual/switch` 完成，**下一期生效**（已生效/已使用的期次不改）。
- **12 期批次在购买时一次性预生成**（`source_ref = annual:<orderRef>:<期号>`），每 30 天生效一期；每期有效期至生效日 + 12 个月（最后一期同样保留 12 个月）。
- 年包为**一次性预付费**：不支持中途退款或终止，未使用期次按各自到期时间失效。
- 年包期内价格调整不追溯（grandfather）：已购年包按购买时的档位额度执行到底。
- **订单快照与批次的关系**：`credit_orders` 里的金额 / 模块 / 总额度是**下单口径**，不随切换改写；切换只改「未生效且未使用」的批次，账户页与收据以 `credit_batches` 为准。
- 年包与额度包可叠加，扣减顺序仍为「最早到期批次优先」。
- **自助购买已接通**：`POST /credits/annual/orders`（kind=annual）→ 与额度包共用验款/收据；`POST /credits/annual` 仅保留给内部补单。
- 年包入账优先使用下单时的期价包快照（`package_id`）；仅当快照缺失时才按当前 active 的期价包解析。

---

## 5. 自动续充

避免调用中途撞额度墙，但不做静默扣费。

| 项 | 规则 |
|---|---|
| 触发条件 | 某模块**可用额度（免费 + 未过期批次）低于 10%** |
| 默认动作 | 自动购买 **$20** 该模块额度包 |
| 授权方式 | 用户**一次性签名**（EIP-3009 / Permit2 额度授权，或 x402 预授权），之后由平台在触发时结算 |
| 上限 | 可设单次金额（$20 / $100）与月度上限（默认 $100）；超出上限只告警不扣费 |
| 关闭 | 账户页一键关闭，立即生效；关闭后余额不足直接 429 |
| 通知 | 每次自动续充都发站内通知 + 收据（订单号 + txHash） |

自动续充失败（余额不足、授权额度用尽、链上失败）时：降级为「告警 + 429」，绝不重试扣费。

**改价与授权（2026-10-31）**：授权金额按签署时的期价锁定；若该包后续调价，旧授权不会自动跟随。执行器遇到「授权金额 ≠ 当前包价」时直接失败并告警，需用户重新签名；不得静默按新价扣款。

结算执行器（A5.5）只处理 `enabled` 且已授权的 `credit_auto_topup` 行：
授权凭据保存为 `payment_authorizations.id`（一次签名、多期结算），单次金额必须与该授权的期价一致；
每次尝试写 `credit_auto_topup_runs`（`reference` 唯一 = 订单号，`batch_id` = 批次号，状态 `pending → succeeded | failed | unknown`），
账户页经 `GET /credits/auto-topup/runs` 查询收据。`unknown` 表示「已扣款但入账结果不明」，交日对账人工确认，不自动重试。

---

## 6. 优惠组合（不含早鸟）

| # | 优惠 | 力度 | 约束 |
|---|---|---|---|
| 1 | 年包 | 10 个月价（≈17% off） | 全部档位 |
| 2 | 学生 / 开源项目 | 额度包 5 折 | 人工审核，每年复核一次 |
| 3 | 邀请返利 | 邀请人与被邀请人各得 **$5** 额度 | 被邀请人首次付费后发放，每人最多 20 次 |
| 4 | 新用户试用 | **7 天 Growth 等价额度** | 一次性；到期回落免费额度，不自动扣费 |
| 5 | 大额充值 | $100 档量价优惠（已在价目表中） | 与年包可叠加 |
| 6 | 老用户迁移 | 现有 `free` 租户各发放 **1 个月 Growth 等价额度** | 一次性，自动发放（A2.5） |
| 7 | 额度不清零 | 批次 12 个月有效 | 常驻规则 |

---

## 7. 计费与扣减规则

| 规则 | 定义 |
|---|---|
| 计量周期 | 免费额度按自然月；付费批次按到期时间 FIFO |
| 生效条件 | 付款确认 + 入账批次落库，**未确认不提升配额** |
| 扣减顺序 | 免费额度 → 最早到期批次 →（仍不足时）回落 `data` 存量批次 → 拒绝（429） |
| 幂等 | 每次调用携带 `request_id`；同一 `request_id` 不重复扣费（`credit_ledger.request_id` 唯一） |
| 预警 | 用量达 80% → 响应头 `X-Quota-Warning` + 站内提示；100% → 429 + 购买链接 |
| 调用频率 | 30 / 120 / 300 RPM，按钱包 `activeTier`（free / paid / large）在 chain-rpc 执行；批量请求按展开条数计（batch N 计 N），被限流的请求不产生用量 |
| 退款 | **不支持退款**：额度一经入账即视为已花费（`source=refund` 通道保留但不用） |
| 价格调整 | 仅对新购生效；已购批次与年包不追溯 |
| 对账 | 每日核对链上收款与 `billing.entitlement` 发放（A5.3，详见 §13.2） |

### 7.1 按次付费（x402，A7.1 / A7.7 定稿 2026-10-30）

面向**没有 API key 的 agent**：请求到达网关时无平台凭证 → 返回 402 → agent 签名付款 → 拿数据。带 `Authorization` / `X-API-Key` 的请求完全不受影响。

**可用性（2026-11-09 按代码核对）**：DC 5 条（`/events`、`/raw-receipt`、`/event-categories`、`/event-stats`、`/checkpoints`）、Market 4 个产品 / 4 条路径（`/market/price`、`/market/token-info`、`/market/candles`、`/market/hot-tokens`）与 Quant 15 条计价端点均已挂 402，生产开关已打开，每 IP 每日 100 次免费额度（`X402_GATE_FREE_CALLS`）。价目代码入口：collector `src/index.ts` 的 `amountFor`、dc `src/x402.ts` 的 `prices`、data-service `app/x402_gate.py` 的 `_PRICES`；全部可被各自服务 env 覆盖。**2026-11-11 已实测 Quant 可达**：网关 `projects/web/server.js` 的 `QUANT_PAY_PER_CALL_PATHS` 必须与 `_PRICES` 逐条对齐（不在白名单的路径会在网关先被 `sk_data` 拦成 401，到不了 gate）；匿名 `/v1/data/snapshots` 走免费额度 200、带非法签名 402。**已下线、不在售**：`/market/trades`、`/market/top-liquidity`、`/market/indices`、信号/榜单 —— 原 OKX 专有能力，collector 无对应路由（404），公开源（GeckoTerminal / DexScreener）也没有等价口径；将来接入再单独定价上架，当前不得对外宣称可付。

> **Quant 的「计价」与「计量」已合一（2026-11-12）**：`/snapshots`、`/symbols/search`、`/symbol/resolve`、`/factors/graph`、`/factors/graph/entities`、`/factors/graph/edges`、`/factors/graph/history`、`/factors/graph/history/coverage` 原先只有 402 价、未接账本计量；data-service 改为路径白名单中间件后已全部接入（权重见 §7.3）。计量改为**仅在成功响应（`status < 400`）后扣额**，业务失败（500 / 上游超时）不计费。`/factors/catalog` 原为免费发现端点，**2026-11-12 起改为计费（权重 1）**——B 端反馈其无 `X-Quota-Remaining` 时查出白名单漏登，同一批补齐 `/factors/changes`、`/factors/crypto-derivatives`、`/factors/{factor_key}/evaluations`、`/macro/history`、`/policy/broker-market`、`/stats`（迁移 `033_metering_gap_weights.sql`）。

**三条规则**

1. **每个消耗型服务都卖额度包；占用型（session key / 监控条目 / Safe 组织）走 A10 月费；Agent L2 智能账户免费；WaaS MPC 托管钱包走 `wallet_days` 预付包；按次只给无状态读接口。** 状态变更 / 异步 / 算力类（MPC 发交易、Safe 执行、WaaS sweep、factor-factory）不走 x402 单次。
2. **按次价 ≥ $0.002，且 ≥ 包内均价 × 1.5。** Base 的 `transferWithAuthorization` 结算成本约 $0.0012–0.0016，$0.001 会亏；**按次只在 Base USDC 发起**，BSC 仅接 ≥ $0.01 的单，**ETH 主网不开放按次**（单笔 gas 常 >$0.1）。
   - **经济性**：$0.002 扣掉 settle 成本后毛利仅 20%–40%，按次定位为获客入口而非利润中心；B0.4（是否启用 batch settlement）未拍板前不放开全量。
   - **链路约束（部署侧保证）**：低价端点只应挂 Base，BSC 只挂 ≥ $0.01 的端点，ETH 不挂 gate。**支付引擎代码当前不做该强校验**（只校验 `PAY_TO` + 正整数价格），因此必须由各 gate 的 `accepts` 配置与发布检查保证，不能假设代码会拦截。
3. **计价币种**：对外统一报 USD，按各币原子单位收：Base/ETH USDC 6 位（$0.002 = `2000`）；BSC USDC/USDT 18 位（$0.01 = `1×10^16`，低于此价不挂 BSC accept）。不做汇率换算。

**价目表（USDC，6 位原子单位）**

| 模块 | 端点 | 单次价 | 原子值 |
|---|---|---|---|
| Market | `/market/price` | $0.002 | `2000` |
| Market | `/market/token-info` | $0.003 | `3000` |
| Market | `/market/candles`、`/market/hot-tokens` | $0.005 | `5000` |
| Data Center | `/events` | $0.002 | `2000` |
| Data Center | `/raw-receipt` | $0.003 | `3000` |
| Data Center | `/event-categories`、`/event-stats`、`/checkpoints` | $0.002 | `2000` |
| Data Center | `/stats`、`/health`、`/tokens` | **不按次收费**（仍扣 `dc` 额度） | — |
| Quant | `/snapshots` | $0.002 | `2000` |
| Quant | `/ticker`、`/symbols`、`/symbol/resolve`、`/symbols/search` | $0.002 | `2000` |
| Quant | `/tickers`、`/bars`（`limit ≤ 500`） | $0.002 | `2000` |
| Quant | `/bars`（`limit > 500`） | $0.005 | `5000` |
| Quant | `/factors`、`/factors/current`、`/factors/graph/entities`、`/factors/graph/edges` | $0.003 | `3000` |
| Quant | `/predictions` | $0.005 | `5000` |
| Quant | `/factors/history`、`/factors/graph/history`（`limit ≤ 1000`） | $0.01 | `10000` |
| Quant | `/factors/history`、`/factors/graph/history`（`limit > 1000`） | $0.03 | `30000` |
| Quant | `/factors/catalog` | 免费（发现用）；**2026-11-12 起账本计量权重 1**（x402 价未挂，仍免费） | — |
| WaaS | 只读查询（`token-info` / `balance` / 交易状态） | $0.002（**代码未实现**） | `2000` |
| WaaS | 订单级收款地址 `POST /v1/account/deposit-addresses*` | **免费**（配额代替计费：单租户 10 万活跃地址、建址 20 rps、批量 ≤100） | — |
| WaaS | 归集 `POST /v1/account/sweep` | **合同结算**：BSC/Base $0.01/笔、Ethereum $0.05/笔（**gas 由租户同链热钱包另行承担，平台不代付**） | — |

- **WaaS 收款地址与归集计费口径（E0.4 / E5.5，2026-11-13 定稿）**：订单地址 TTL 1h，`wallet_days`（1 = 1 钱包 × 30 天 ≈ $1）语义失真，因此**建址免费、不按「活跃地址 × 天」计费**，容量由 E5.2 配额（429 + 购买链接）约束；**查询 / 列表 / webhook / 过期扫描免费**。只有**成功归集**按笔收费，单价登记在 payments `endpoint_weights(module='waas', endpoint='/sweep/<chain>')`，weight 单位为 **USD 分/笔**（迁移 `037_waas_sweep_billing.sql`），**不扣 `credit_ledger`**（避免引入新 unit）；账单明细落在 waas `sweep_records.billing_*`，经 `GET /v1/account/billing/sweeps` 按月核对。调价只改权重表；本期仅对合同客户开放归集。平台内部冷热分离（`ensureColdSweep`）标记 `exempt`，不计入租户账单。

- **WaaS 提现（出金）费用与限额（2026-11-16 按代码核对）**：
  - **平台手续费**：按 **(链, 资产)** 从 `fee_config` 取，支持 `fixed` / `percentage` + `min_fee` / `max_fee` 封顶；**未配置即 0**（默认 seed 为免费）。`calculateFee` 以 `amount − fee` 作为实际出金净额。
  - **网络费**：不计入平台收入、**不从提现额扣除**。出金源是租户热钱包（`tenant_hot_wallets`）；Solana 签名费取 `SOLANA_SWEEP_FEE_LAMPORTS`（默认 **5,000 lamports**），SPL 目标地址若无 ATA 另需一次性 **ATA rent**（实时 `getMinimumBalanceForRentExemption(165)`，查询失败兜底 2,039,280 lamports），均由热钱包承担。响应里以 `networkFee` / `networkFeeSymbol` / `ataRent` / `feeSponsored: true` 回给 B 端。
  - **最小 / 最大提现额**：`token_limits.min_withdraw` / `max_withdraw`（按链与资产配置，**未配置 = 无门槛**）；恒定的硬约束是 **`提现额 − 手续费 > 0`**，且不得超过热钱包可用余额（含在途未结清单据）。
  - **大额双人审批**：`WITHDRAWAL_DUAL_APPROVAL_USD`（默认 **$10,000**，0 = 关闭）折算 USD 达门槛即强制两人批准，与手续费无关。
- **WaaS 只读按次（规划，未实现）**：目标是对**未托管钱包的查询**走 x402 单独结算、不扣 `wallet_days`。当前 `projects/wallet/waas` 未接入 `createX402Gate`，该价目**尚不可用**；托管钱包自身的只读查询已含在 `wallet_days` 内。
- **Solana USDC 第二条 accept（2026-11-08）**：**Market / DC** 的 402 在 Base USDC 之外同时下发 `exact` + Solana USDC（`X402_GATE_SOLANA_AMOUNT=5000`，即 $0.005/次，6 位原子单位）；Quant gate **不支持 Solana**。这是**固定价**，不随端点档位变化（$0.002 端点溢价 2.5×、$0.003 端点溢价 1.67×），给 fee payer 代付 SOL 网络费 + ATA 租金留余量；Base 报价不变。若要平价，改 `X402_GATE_SOLANA_AMOUNT=2000`。
- **payments 侧 Solana 报价**：`X402_SOLANA_NETWORK` 与 `X402_SOLANA_PRICE_LAMPORTS` 均为**必填、无代码默认值**；生产实际值以部署 env 为准（历史文档口径 25000 lamports ≈ $0.005，模板注释示例 1000000 lamports = 0.001 SOL，两者不可混用）。

**不开放按次（只卖包）**：Chain RPC、MPC 钱包、Safe 多签、WaaS 写操作与归集（归集走**合同结算**，见上）、因子工厂、**LightRAG**（`rag-gate` 保持关闭；`/v1/data/rag/*` 的 query / retrieve 只走 `lightrag` 额度包，凭据为 `sk_data_*`，不再签发 `lr_`）。AA 的 UserOp 仍按 **0.0001 原生币/笔 relay 费**（gas 另计，paymaster 可扣 USDC），不另设 x402 价。

**与包内价的关系（防倒挂）**

| 模块 | 包内均价 | 按次价 | 倍数 |
|---|---|---|---|
| Market | $0.000154 | $0.002 | 13× |
| Data Center | $0.0000588 | $0.002 | 34× |
| Quant（bars） | $0.0000588 | $0.002 | 34× |

**其他约束**

- 免费体验：每调用方每日 100 次（`X402_GATE_FREE_CALLS`），用完转 402。
- 买包引导：402 body 带 `links: [{ rel: "purchase", href }]`（`X402_GATE_PURCHASE_URL`），标准客户端忽略未知字段。
- 价格以环境变量下发，**每个服务一个价格表**，不再全站共用一个 `X402_GATE_AMOUNT`：
  - collector（Market）：`X402_GATE_PRICE_MARKET=2000`、`X402_GATE_PRICE_TOKEN_INFO=3000`、`X402_GATE_PRICE_CANDLES=5000`、`X402_GATE_PRICE_HOT_TOKENS=5000`
  - data/dc（Data Center）：`X402_GATE_PRICE_EVENTS=2000`、`X402_GATE_PRICE_RAW_RECEIPT=3000`、`X402_GATE_PRICE_EVENT_CATEGORIES/EVENT_STATS/CHECKPOINTS=2000`
  - data-service（Quant）：`X402_GATE_PRICE_BARS=2000` / `_BARS_LARGE=5000`、`X402_GATE_PRICE_FACTORS_CURRENT=3000`、`X402_GATE_PRICE_PREDICTIONS=5000`、`X402_GATE_PRICE_FACTORS_HISTORY=10000` / `_LARGE=30000` …
  - rag-gate：**不启用**（LightRAG 只卖包；代码保留，`X402_GATE_ENABLED=false`）
  - 按 `limit` 阶梯的端点（Quant `/bars`、`/factors/history`、`/factors/graph/history`）已由 Quant gate 读 query 的 `limit` 定价；collector / dc 无阶梯端点。
- 开关：`X402_GATE_ENABLED=true` + `PAYMENTS_URL` / `X402_GATE_PAY_TO` / `X402_GATE_ASSET` 齐全才挂载。
- **旧轨 `/v1/market-rpc` 已于 2026-12-03 整体下线**：早期 collector 的 `tokenSearch $0.002`、`tokenInfo $0.001`、`price $0.0005`、`candles $0.001` 独立 USD 计费及「`x-payment-order-id` 乐观放行」已随路由删除（R-019/C-B03）。行情统一走 §7.1 标准 gate 的 `/market/*`。
- 收款地址：目标口径为三链统一 `0x91a2e532e423bbeee652ee3173fe14bc1196dfad`（2026-10-30 定案）；**实际以各服务 `X402_GATE_PAY_TO` 部署值为准，发布前需逐服务核对**（TASKLIST 中 Quant 曾记录独立地址，存在口径冲突）。
- **代播 gas 归属（2026-11-01）**：x402 的 `exact` 由 facilitator 广播，gas 由 facilitator 承担；**付款方自己广播不是标准形态**。
  - 自营资源（DC / Quant / Market / collector）的 `exact` 代播成本**计入商品价格**，不单收；实测 Base ≈ $0.001/笔（售价 $0.002 的一半），BSC 与售价持平，ETH 为售价 4 倍以上 —— 因此**只在高 gas 效率链提供 `exact`**。
  - **第三方 B 端用自己的 `payTo` 借我方 settler 代播：卖「次数包」，不充原生币**（B20，2026-11-10）。次数记在 B 端账号（`x-keel-identity` 的 sub）名下，**一次成功结算扣 1 次，跨链通兑、不过期、失败不扣**。
  - 智能账户 / session key 的付款走 AA（UserOp + paymaster 报销），属垫付，不计入本项成本。

**第三方代播次数包（B20，2026-11-10 定稿）**

| `packageId` | 次数 | 价格 | 单价 | Base 单笔 gas ≈ $0.0012–0.0016 时毛利 |
|---|---|---|---|---|
| `settle-500` | 500 | $3.00 | $0.006 / 次 | 73%–80% |
| `settle-2000` | 2000 | $10.00 | $0.005 / 次 | 68%–76% |
| `settle-10000` | 10000 | $40.00 | $0.004 / 次 | 60%–70% |

- 售卖口径：**次数不过期、跨链通兑、失败不扣**；一次成功结算固定扣 1 次（与单笔金额、链无关）。
- 付费通道：USDC 转账（Base / Solana collector）+ Stripe 卡；订单 2 小时有效、一笔链上转账只能认领一次。
- 准入：账号余次为 0 → 广播前 `403 settle-calls-insufficient`；`X402_FACILITATOR_PAY_TO_POLICIES[...].dailyGasWei` 降级为**可选**安全阀（calls-funded 时不再强制）。
- 接口：`/v1/payment/x402/settle-packs`（目录 / 下单 / 认领 / 卡通道 / 余次流水）。

#### 7.1.1 settle gas 成本与售价下限（B19.3，2026-11-01）

**计算公式**（自营 `exact`，由我方 settler 广播）：

```
单笔 gas 成本(原生币) = gasUsed × effectiveGasPrice
折 USD               = 原生币成本 × 币价
售价下限             = 单笔 gas 成本 / (1 − 目标毛利率)
```

目标毛利率取下限 **20%**（与 §7.1 规则 2 的「$0.002 扣 settle 后毛利 20%–40%」一致），
即 `售价 ≥ 成本 × 1.25`；再与「≥ 包内均价 × 1.5」取更大值。

| 链 | 单笔 gas（EIP-3009 转账，实测/估值） | gas price 假设 | 原生币成本 | 折 USD（ETH $3,000 / BNB $600） | 成本 / $0.002 售价 | 结论 |
|---|---|---|---|---|---|---|
| **Base** | ≈ 60,000 | 0.006 gwei | 0.00000036 ETH（含 L1 data fee 后约 $0.0012–0.0016） | **≈ $0.0012–0.0016** | 60%–80% | 可开 `exact`；$0.002 是下限，$0.003 起毛利 ≥ 46% |
| **BSC** | ≈ 60,000 | 0.05–0.1 gwei | 0.000003–0.000006 BNB | **≈ $0.0018–0.0036** | 90%–180% | **不开放 `exact`**（售价与成本持平甚至倒挂）；如需承接只接 ≥ $0.01 的单 |
| **ETH 主网** | ≈ 60,000 | 0.5–5 gwei | 0.00003–0.0003 ETH | **≈ $0.09–$0.90** | 45×–450× | **不开放 `exact`**（也不挂按次 gate） |
| **Solana** | 1 个签名费 5,000 lamports | 固定 | 0.000005 SOL | ≈ $0.001（SOL $200） | 50% | `X402_SOLANA_PRICE_LAMPORTS` 已于 2026-11-01 上调为 `25000`（≈ $0.005）：verifyOnly 下网络费由付款方自付，我方实收即售价；若将来改为我方 feePayer 代付，毛利仍 ≈ 80% |

**下限核对（2026-11-01 生产实价）**：

| 出口 | 端点 | 生产 env | 原子值 | 折 USD | 结论 |
|---|---|---|---|---|---|
| collector | `/market/price` | `X402_GATE_PRICE_MARKET=2000` | `2000` | $0.002 | = 下限（Base 成本 60%–80%）✓ |
| collector | `/market/token-info` | `X402_GATE_PRICE_TOKEN_INFO=3000` | `3000` | $0.003 | 毛利 47%–60% ✓ |
| collector | `/market/candles`（含 `historical-candles`）、`/market/hot-tokens` | `X402_GATE_PRICE_CANDLES` / `_HOT_TOKENS=5000` | `5000` | $0.005 | 毛利 68%–76% ✓（2026-11-05 挂 gate） |
| dc | `/events` | `X402_GATE_PRICE_EVENTS=2000` | `2000` | $0.002 | = 下限 ✓ |
| dc | `/raw-receipt` | `X402_GATE_PRICE_RAW_RECEIPT=3000` | `3000` | $0.003 | 毛利 47%–60% ✓ |
| payments | Solana verifyOnly | `X402_SOLANA_PRICE_LAMPORTS=25000` | `25000` lamports | ≈ $0.005 | ✓（网络费由付款方自付；若改 feePayer 代付，毛利 ≈ 80%） |

**配套安全阀**：生产已配 `X402_SETTLE_DAILY_GAS_WEI_BASE=100000000000000`（0.0001 ETH/day，仅 Base），
当日 gas 支出达上限后 `/x402/settle` 返回 503 `daily-gas-budget`，避免 gas 价异常时击穿毛利。

### 7.2 支付方式与通道路由（A6.9 / A6.7）

同一个额度包按场景给出不同支付方式，**未配置的通道一律不出现**（不给无法完成的付款方式）：

| 通道 | 钱包直付 `wallet` | 地址转账 `transfer` | 按次 `x402` | 卡 `stripe` |
|---|---|---|---|---|
| `web`（网站买包） | 仅 EVM | 全链 | ✗ | ≥ $5 |
| `agent_x402`（agent 按次后买包） | 仅 EVM | 全链 | ✓ | ≥ $5 |
| `agent_offline`（人机交接：链接/二维码） | 仅 EVM | 全链 | ✗ | ≥ $5 |

- 卡不在 $1 包与任何按次计费上出现：Stripe 单笔下限与拒付成本都不划算；卡下限 `CREDIT_STRIPE_MIN_USDT` 默认 $5。
- 不接 Stripe Tax：报价即含税；**不支持退款**（见 §7 表格）。
- 付款人必须等于下单地址（`wallet` / `transfer`）；卡不绑定钱包，改以「会话金额 ≥ 订单金额」校验。
- **地址转账的付款人限制（2026-11-09 按代码校正）**：
  - **自动到账检测**严格要求 `payer === order.owner`，第三方代付不会被自动入账。
  - **手动提交 txHash** 时，`transfer` 通道**允许第三方代付**（A6.11 为防「交易所提币/他人代付」导致资金卡死而放行）；`wallet` 通道仍要求本人。
  - 页面仍应提示「不要从交易所直接提币」；第三方代付只能走手动提交，人工核验留审计，不自动放行。

### 7.3 计量覆盖面（A7.3 / A11.3）

**模块名已拆分**：data-service（Quant，`:9112`）按 `quant` 记账，DC 服务按 `dc` 记账；`data` 模块已停售，仅作为存量回落批次。计量加权由 `endpoint_weights`（迁移 019）决定，未登记端点权重 1。

**已接账本计量的端点**

| 服务 | 端点 | 权重 |
|---|---|---|
| Quant | `/bars`、`/ticker`、`/tickers`、`/symbols`、`/symbols/search`、`/symbol/resolve`、`/snapshots`、`/trading-calendar` | 1 |
| Quant | `/factors`、`/factors/current`、`/factors/graph`、`/factors/graph/entities`、`/factors/graph/edges` | 2 |
| Quant | `/predictions` | 3 |
| Quant | `/predictions/{tree_predictions,volatility,consensus,bolt,moirai,timesfm}`（ml-service 直连别名，2026-11-12 B′） | 3 |
| Quant | `/factors/history`、`/factors/graph/history` | **10** |
| Quant | `/factors/graph/history/coverage` | 1 |
| Quant | `/factors/catalog`、`/factors/changes`、`/stats`（2026-11-12 补漏） | 1 |
| Quant | `/factors/crypto-derivatives`、`/macro/history`、`/policy/broker-market`（2026-11-12 补漏） | 2 |
| Quant | `/factors/{factor_key}/evaluations`（动态路径，按 canonical 键计价；2026-11-12 补漏） | **5** |
| Data Center | `/events`、`/raw-receipt` | **2** |
| Data Center | 其余路由（`/event-categories`、`/event-stats`、`/checkpoints`、`/stats`、`/tokens` 等） | 1 |
| Market | `marketRoutes` / `dexRoutes` 下全部请求 | 1（每请求） |
| LightRAG | `/namespaces/<ns>/query`、`/namespaces/<ns>/retrieve` | 1（每轮检索） |
| WaaS | 创建 MPC 托管钱包 | 1（`wallet_days`） |
| WaaS | `POST /v1/wallet/rpc`（JSON-RPC 代理，2026-11-12） | 1（`rpc` 模块，每请求） |
| Market | `/v1/market-ws` 持有效 key 的订阅连接（2026-11-13） | 1（每次连接，endpoint `/market-ws/subscribe`） |
| Chain RPC | 外部 `cr_` 的 JSON-RPC 调用 / WS 消息 | 1（batch N 条=N） |
| Chain RPC | `/v1/wallet/chain/enhanced/events`（2026-11-12） | **2** |
| Chain RPC | `/v1/wallet/chain/enhanced/{event-categories,event-stats}` | 1 |
| MPC | 读面 `balance` / `gas-estimate` / `contract-read` / `status` / `wallets` / `session/*` | **0**（主体 RPM 120/min，只限流） |
| aa-relay | `eth_estimateUserOperationGas`（bundler + session 面，2026-11-12） | **0**（只计数 + 主体 RPM） |
| Compute | `/factor-factory/{start,mine}`（ml-service，每作业） | 1（`jobs`） |

**计量实现（2026-11-12 起）**：data-service 用 HTTP 中间件 `app/metering.py::metering_middleware`，**是否计量以 B1 计费目录为准**（`app/billing_catalog.py`：`GET /v1/billing/catalog` 快照，TTL ≤60s，失败沿用最后成功快照/磁盘兜底），单价仍由 `endpoint_weights` 解析。**只在成功响应（`status < 400`）后扣额**，业务失败（500 / 上游超时）不计费；额度头（`X-Quota-Remaining` / `X-Quota-Warning`）写在最终响应上，对 `return Response(...)`（如 `/factors/history`）同样生效。已知边界：网关侧超时（Cloudflare / nginx 504）发生在响应离开 data-service 之后，服务内仍看到 200 并扣费。（2026-11-12 已上线：172 + 6 台分片，`endpoint_weights` 见迁移 `031_quant_graph_metering.sql`；同日 `033_metering_gap_weights.sql` 补齐 7 个漏登端点，含原「免费发现端点」`/factors/catalog`。Wave 1 D2 起本地 `_METERED_PATHS` 白名单与 `_PRICES` 价格表已删除，统一由 B1 目录驱动。）

**ml-service 直连别名（2026-11-12 方案 B′）**：`/v1/data/predictions/{tree_predictions,volatility,consensus,bolt,moirai,timesfm}` 由网关直接路由到 ml-service（不经 data-service），由 ml-service 自身 `metering.py::metering_middleware` 计费：主体取网关签发的 `x-keel-identity`（钱包 > `tenant:<id>`；`service:*` / `ip:*` 不计），同写 `quant` 账本、权重 3（迁移 `034_ml_alias_metering.sql`），只在 `status < 400` 后扣，`X-Request-Id` 幂等，账本不可用 fail-open。中间件必须在 `_api_auth` **之前**注册（Starlette 后注册者更外层），否则未通过 `ML_API_KEY` 的请求也可能被计费。

- **只对绑定了钱包的 `dx_` key 计费**：平台 bridge key（服务间调用）、只读监控 key、admin 签发未认领的历史 key 一律跳过 —— 否则 ml-service 回调查库、跨片扇出子请求会互相 429。
- Chain RPC 只对外部 `cr_` 计量；内部 bridge / 本地 read/broadcast key（`isLocal`）不扣。`/v1/wallet/chain/enhanced/*` **已接入 `rpc` 计量**（2026-11-12）：`/events` 权重 2、`/event-categories` 与 `/event-stats` 权重 1（迁移 `035_metering_expansion.sql`），平台内部 key / `service:*` 不计。WS 消息按 1/条；**`?key=` 默认关闭**（`CHAIN_RPC_WS_ALLOW_QUERY_KEY=false`），无有效凭据一律 `close(4001)`（公开试用需显式 `CHAIN_RPC_WS_ALLOW_ANON=true`）。**WS 握手身份（2026-11-13）**：`keel.codes/v1/ws` 经 nginx `auth_request` → 网关 `/v1/internal/ws-identity` 校验 `sk_wallet_*` 并签发 `x-keel-identity`（`svc=wallet`、`scopes=[wallet]`），再注入 upgrade 请求直连 `9130`；无 key / 无效 key / 跨模块 key 在握手阶段即 401/403，伪造 `X-Keel-Identity` 会被 nginx 覆盖。令牌 TTL 默认 60s，仅用于握手，建立后不再复验。
- Market 的 `/v1/data/market/tokens` **已按次扣** `market` 额度（2026-11-12：`priceRoutes` 单独挂 `marketQuotaEnforce`，1/请求）；`/v1/data/price` 经网关实际落到 data-service 404，暂无计费面。遗留轨 `/v1/market-rpc` 已于 2026-12-03 整体下线（R-019/C-B03），不再有独立计费面。
- **Market WS 订阅按连接计费（2026-11-13）**：`GET /v1/market-ws?key=...` 在升级握手阶段扣 1 次 `market`（endpoint `/market-ws/subscribe`，`requestId=ws:<uuid>`）。主体口径与 REST 面 `marketQuotaEnforce` 对齐（`owner_wallet` > `key:<id>`）；外部签发的 `dx_` key 与 REST 面同样跳过（其计费在上游 key 签发方）。额度耗尽 → 握手返回 `429` + `X-Quota-Purchase-Url` 并断开；账本故障 fail-open。**边界**：WS 升级不经 express 中间件链，因此**不进 A3.4 RPS 令牌桶、不参与 `CREDIT_ROLLOUT_*` 灰度**。
- 额度耗尽（**2026-11-22 起统一**）：所有模块返回 `429 {code:"QUOTA_EXCEEDED", details:{module, purchaseUrl, reason:"quota_exhausted"}}`；此前 Quant 用 `LIMIT_EXCEEDED`（Wave 1 D2 已收敛到 TS/W3 口径）。402 按次 challenge 保留 x402 v1 响应体（`x402Version:1` + `accepts[].maxAmountRequired`），header 为 `PAYMENT-REQUIRED`；402 与 429 均带 `X-Quota-Purchase-Url: /pay?module=<quant|dc|market|rpc|lightrag|waas>`，429 另带 `X-Quota-Remaining: 0`。成功响应带 `X-Quota-Remaining`，用量 ≥ 80% 追加 `X-Quota-Warning`。
- 限流 429（非额度类）：`429 {code:"RATE_LIMITED", details:{reason, retryAfter}}` + `Retry-After`（整数秒），与 W3 同形。
- 账本不可用（未配 `PAYMENTS_URL` / 网络故障）→ **fail-open**，只告警不阻断取数。
- 暂未计量：`/stream`（SSE 长连接，按连接计费需单独设计）、`/mcp/telemetry*`（遥测上报，非取数）。

**Compute 作业（因子工厂，2026-11-12）**：`/v1/data/factor-factory/{start,mine}` 由 ml-service `app/billing.py` 按**作业**扣 `compute` 额度（单位 `jobs`，`COMPUTE_UNITS_PER_JOB=1`）。主体口径同上（`service:*` / `ip:*` 不计；定时挖掘走 `start_job` 不经 HTTP，不计）。幂等键 `requestId=compute:<job_id>` —— 作业先落库拿 `job_id`、再扣费、最后入队，因此重试不会重复扣；额度耗尽 → `429` + `X-Quota-Purchase-Url: /pay?module=compute`，作业回滚为 `CANCELLED`（不占 worker）；账本不可用默认 fail-open（`COMPUTE_METER_ON_ERROR=reject` 可改为 503）。成功响应带 `X-Quota-Remaining`，≥80% 追加 `X-Quota-Warning`。

**LightRAG 检索（2026-11-12）**：`/v1/data/rag/namespaces/<ns>/{query,retrieve}` 由 ragservicer `api/quota.py::require_quota` 按**检索轮次**扣 `lightrag` 额度（1 次 = 1 轮，免费 20 次/月 → 最早到期批次 FIFO）。计费主体优先级（2026-11-13 收口）：① 网关签发的 `x-keel-identity`（验签 + `svc/scopes=data`；钱包 > `tenant:<id>`，`service:*` 内部免费、`ip:*` 记 `UNOWNED`）→ ② `X-Billing-Owner`（仅平台内部 key 调用链采信；公网 `/api/rag/*` 已 `410` 退役，外部统一走 `/v1/data/rag/*`）→ ③ 租户 `owner` 字段；都没有且非内部调用 → `UNOWNED`（不可结算）。**平台内部调用**（知识注入器、图因子回填）带内部 key 且租户无 `owner` → 直通不计费，避免内部链路 429。`X-Request-Id` / `Idempotency-Key` 透传做幂等；额度耗尽 → `429 {code:"QUOTA_EXCEEDED"}` + `X-Quota-Purchase-Url: /pay?module=lightrag`（经 data-service 原样透传）；账本不可用 fail-open。

**WaaS / MPC / aa-relay 口径（2026-11-12）**：

- **WaaS 只计 `/rpc`**：`POST /v1/wallet/rpc` 复用 `rpc` 模块按次扣（1 请求 = 1 单位）；`POST /v1/wallet/send` **不计次** —— 发交易已含在 `wallet_days` 包里（§7.1「写操作不走按次」）。admin JWT / 无钱包主体的调用跳过。
- **MPC 只限流不收费**：读面（`balance` / `gas-estimate` / `contract-read` / `status` / `wallets` / `session/*`）按主体分钟级 RPM（默认 120/min，`MPC_SUBJECT_RPM`，`MPC_SUBJECT_LIMIT_ENABLED=false` 可关），超额 `429` + `Retry-After`。`waas` 免费额度只有 3（钱包数），直接按次计费会让存量用户立即 429；内部 bridge key（`MPC_API_KEY`）与 `service:*` 主体不限流。
- **aa-relay estimate 只计数**：`eth_estimateUserOperationGas`（bundler 面 `POST /v1/bundler` 与 session 面 `/v1/wallet/session/estimate`）做主体 RPM（默认 120/min，`AA_ESTIMATE_RPM`）+ 写入 `keel_events`（`wallet.bundler.estimate`，含 `chain` / `sender` / `surface`），**不扣费**。原因：估算请求不带签名，按 `op.sender` 扣费可被用来刷爆他人托管余额；且 viem/permissionless 每次发 UserOp 前都会调估算，计费会翻倍并阻断 onboarding。

### 7.4 实现状态与已知缺口（2026-11-13 按代码核对）

| 项 | 现状 | 影响 / 处理 |
|---|---|---|
| Compute 作业计费 | **已修（2026-11-12）**：`/factor-factory/{start,mine}` 按作业扣 `compute`（每作业 1 unit，幂等键 `compute:<job_id>`，429 时作业回滚 CANCELLED）；实测 -1/作业且响应带 `X-Quota-Remaining` | `compute` 免费额度 0，未购包客户会被 429；年包仅 Growth 可下单（见 §4） |
| x402 免计费旁路（collector） | **已修（2026-11-12）**：`x402Paid` 改为仅「带付款凭证 / 命中每日免费额度」置位；此前无条件置位，网关注入的 `X-Service-Key` 会被 `apiKeyAuth` 当成 external，整段跳过 `market` 计量 | 生产 `X402_GATE_ENABLED` 未配置（gate 未挂载），当前无实际影响；该修复是开启 Market 按次计费的前置条件 |
| 平台 bridge key 旁路（网关） | **已修（2026-11-12）**：`isTrustedServiceCall` 增加来源校验 —— 带 `X-Real-IP` / `X-Forwarded-For`（公网边缘）的请求即使持 bridge key 也不再跳过 `sk_<module>_*`；`/v1/payment/*` 保留跨机内部调用语义 | keel-mcp 直连 `127.0.0.1:9111` 不受影响；9111 公网不可达 |
| 身份令牌缺失回落 bridge | **已修（2026-11-12）**：`KEEL_IDENTITY_SECRET` 缺失 / 令牌模块加载失败时，认证通过的 `/v1/*` 返回 `503 METERING_NOT_CONFIGURED`（原为静默按 bridge 转发 ⇒ 下游当内部调用免计费） | 生产 web/dc/collector 三份密钥一致，当前不会触发 |
| WaaS 只读 x402 | 只有文档价，waas 未接 gate | 不得对外宣称可付 |
| LightRAG 按次 | **已接入（2026-11-12）**：`rag-gate` 仍永久关闭，改由 ragservicer `require_quota` 按检索轮次扣 `lightrag` 额度。**主体收口（2026-11-13）**：改为网关签名身份优先（验签 + `svc/scopes=data`），`X-Billing-Owner` 仅平台内部 key 采信、nginx 公网入口剥除 | 只卖额度包；免费 20 次/月 |
| Quant 价目/计量不一致 | **已修（2026-11-12）**：`/snapshots`、`/symbols/search`、`/symbol/resolve`、`/factors/graph*` 全部接入账本计量（权重见 §7.3）；计量改为成功后才扣 | — |
| 旧轨 `/v1/market-rpc` | **已下线（2026-12-03）**：旧轨路由连同独立 USD 计价与「`x-payment-order-id` 乐观放行」整体删除（R-019/C-B03）；行情统一走标准 gate 的 `/v1/data/market/*` | 无遗留面 |
| collector `/v1/data/market/tokens` | **已修（2026-11-12）**：`priceRoutes` 单独挂 `marketQuotaEnforce`（1/请求），此前只有 `apiKeyAuth` ⇒ 持市场 key 无限取数不扣额 | — |
| collector `/v1/market-ws` 订阅 | **已修（2026-11-13）**：升级握手阶段扣 1 次 `market`（`endpoint=/market-ws/subscribe`），此前只校验 key、持 key 订阅不扣额；429 返回 `X-Quota-Purchase-Url` 并断开，外部 `dx_` key 跳过，账本故障 fail-open | WS 不走 express 中间件链 ⇒ 不进 RPS 令牌桶 / `CREDIT_ROLLOUT_*` 灰度；匿名仍走 x402 会话价 `X402_WS_SESSION_PRICE` |
| nginx `/api/ml/*` 前缀 | **已删（2026-11-13）**：108 / 172 的 `location /api/ml/` 已移除（原直连 `:9120/ml/` 并注入平台 `X-Service-Key`）。实测该前缀下 `health`/`predictions`/`factor-factory` 全部 404 `unknown api path`（ml-service 只挂 `/v1/data/*`），属死前缀且若未来挂载即成「公开 + 注入内部 key + 不计量」入口 | 仅保留 `location = /api/ml/health`（监控用）；ml 服务对外的正确入口是 `/v1/data/*` |
| chain-rpc `/enhanced/*` | **已修（2026-11-12）**：接入 `rpc` 模块计量，`/events`=2、`/event-categories` 与 `/event-stats`=1（迁移 `035_metering_expansion.sql`）；此前只有读鉴权、无 meter | 与 DC `/events`（2）同口径 |
| chain-rpc WS 鉴权 | **已修（2026-11-12）**：`?key=` 默认关闭（`CHAIN_RPC_WS_ALLOW_QUERY_KEY=false`），无凭据一律 `close(4001)`；匿名需显式 `CHAIN_RPC_WS_ALLOW_ANON=true`（原「读 key 未配置即 OPEN」）。**身份平面已收口（2026-11-13）**：`keel.codes/v1/ws` 的 nginx `auth_request` 先调网关 `/v1/internal/ws-identity`（校验 `sk_wallet_*`、签发 `x-keel-identity`），再注入 upgrade 请求直连 `9130` ⇒ 计费主体为钱包，与 HTTP 完全一致 | 数据面仍由 nginx 直连 9130（长连接不进 9111）；`rpc.keel.codes` / `keel.codes` 暂保持 `X-API-Key` 口径 —— 2026-11-13 实测：CF **只回源 108**（11-12 至今 108 侧 32,185 条请求 vs 172 侧 0 条 CF 回源），「双机 HA」未生效；172 的 `keel-web` 已 RETIRED、安全组未放行 `172→108:9111`、且该机 `rpc-gw` 仍是缺 canonical rewrite / jsonrpc / enhanced / 限流的旧版 ⇒ 接 `auth_request` 或直接进池都会异常。另（2026-11-13 实测）：链上 HTTP 三个前缀（`/v1/rpc`、`/v1/broadcast`、`/v1/jsonrpc`）在两个域名上均为直连 9130，只认 `cr_`/静态 key，`sk_wallet_*` 一律 401（含 `keel.codes`）；`sk_wallet_*` 仅对 `wss://keel.codes/v1/ws` 有效（canonical `/v1/wallet/chain/*` 为公开只读面，匿名按 IP 限流、不扣额度） |
| WaaS `/v1/wallet/rpc` | **已修（2026-11-12）**：复用 `rpc` 模块按次扣；`/v1/wallet/send` 不计次（含在 `wallet_days`） | — |
| MPC 读面无主体限流 | **已修（2026-11-12）**：主体分钟级 RPM（默认 120，`MPC_SUBJECT_RPM`），只限流不收费；内部 bridge key / `service:*` 不限 | 若不配 `MPC_API_KEY`，内部调用会按 key 哈希分桶（仍受限流保护） |
| aa-relay gas 估算 | **已修（2026-11-12）**：只计数 + 主体 RPM（`AA_ESTIMATE_RPM`），事件 `wallet.bundler.estimate` 落 `keel_events`；不扣费（估算无签名，按 sender 扣费可被滥用） | 如需按量收费需先加签名/会话绑定 |
| vault 无主请求 | **已修（2026-11-12）**：无身份令牌 + 无 `userId` + 非平台 `VAULT_API_KEY` → `403`（原静默落到共享 `vault` 桶，任何人可读写同一主人下的 Safe）；平台内部 key 保留旧运维口径。**进一步收口（2026-11-13）**：无身份令牌时 `userId` / `x-user-id` / `x-wallet-address` 一律不再采信（原先带任意 `userId` 即可读写他人 Safe），非内部调用必须出示 `x-keel-identity`（`svc/scopes=wallet`） | 外部旧客户端只带 `userId` 会 403，需改用身份令牌 |
| 跨模块令牌重放 | **已修（2026-11-13）**：`@keelcodes/shared/identity` 新增 `readScopedIdentity`（验签 + `svc` 归属 + `scopes` 交集），vault / mpc / aa-relay / collector / DC / x402-gate 均按所属模块校验；`/v1/data/*` 拿到的 `svc=data` 令牌重放到 `/aa-relay/`、`/api/rag/` 等旁路一律视为无令牌 | 网关只签 `payment\|wallet\|data\|account`，令牌 TTL 60s |
| payments credits 计量面 | **已修（2026-11-13）**：`consume` / `balance` / `ledger` / `batches` / `auto-topup*` 无身份令牌时必须出示 `PAYMENTS_API_KEY`（或 `CREDITS_ADMIN_KEY`），否则 403 —— 原先任意调用方可指定任意 `owner` 扣额 / 查余额 | 其他服务扣额需带该 key；下单 / 年包写入面不变 |
| `sk_` 校验缓存 | **已修（2026-11-13）**：网关校验结果缓存 60s → **10s**（`KEEL_VERIFY_TTL_MS`，设 0 = 每次实时校验），吊销 / 降级 key 的生效延迟从最长 60s 降到 10s | waas 校验压力略升；极端时效要求可设 0 |
| 网关缺身份密钥 | **已修（2026-11-12）**：`KEEL_IDENTITY_SECRET` 缺失时启动期 `console.error`（请求侧 `503 METERING_NOT_CONFIGURED` 早已生效） | 生产 web/dc/collector 三份密钥一致，当前不触发 |
| 2026-11-13 生产实测复核 | **覆盖完整**：账本 24h 实扣 `quant` 227,980 / `rpc` 35,803 / `market` 640（无 `usage:* failed`）；`dc`/`waas`/`lightrag`/`compute` 零消耗均可归因为「无外部流量」（nginx 仅见 health 探针、`/v1/wallet/rpc` 与 `/api/ml/factor-factory` 无调用、RAG `instances=0`），非计量缺口 | RAG 容器已登机核实（2026-11-13）：`.env` 有 `PAYMENTS_URL`、`credit_client.enabled()=True`，镜像内 `quota.py`/`documents.py`/`graph.py` md5 与热更一致 ⇒ `lightrag` 计量实际生效，仅因无客户流量而为 0 笔 |
| `wallet` 占用型月费 | 单价保留；无上游挂载，但 `POST /billable-resources` 仍可按 $1/月创建 | 靠「无人调用」保证免费，建议接口层禁用该 kind |
| x402 链路下限 | 支付引擎不校验「Base 才开低价 / BSC ≥$0.01 / ETH 不挂」 | 由各服务 env 与发布检查保证 |
| 免费额度计数 | x402 每日额度已**落库**（collector / dc / Quant 共用 `x402_free_quota` 表，主键 `(namespace, caller)`；Quant 用 `keel_cache`，DSN 见 `X402_GATE_QUOTA_DSN` / `DATABASE_URL`） | 写库失败时降级为进程内计数（重启 / 多 worker 会重置或分裂） |
| Quant 免费额度取 IP | **已修（2026-11-11）**：`_caller` 改取 `X-Forwarded-For` **末段**（与 TS gate 同口径）；计数已落 PG，重启不再清零 | — |
| 最低金额 $1 | 下单不校验金额下限，只校验包价 | 若后台新增 <$1 的包不会被拦截 |

### 7.5 链上按笔收费（AA / MPC / Safe gas）

| 项 | 价格 | 说明 |
|---|---|---|
| AA UserOp 服务费 | `AA_USEROP_FEE_WEI`，默认 **0.0001 原生币/笔** | **不含 gas**；广播失败或 bundler 拒绝全额退；链上已收服务费（voucher / token paymaster）则跳过预扣 |
| AA Solana 交易 | `AA_SOLANA_TX_FEE_LAMPORTS`，默认 **10,000 lamports/笔** | 扣费主体为 fee payer；重复提交返回原签名；失败退款 |
| MPC 签名 | B1 catalog `mpc_mpc_sign` native 价 **0.0001 原生币**（note 标签 `MPC_SIGN_FEE_WEI`） | `sign_message` / `sign_typed_data` / `sign_digest` / `solana_sign`；价格以 B1 catalog 为准，本地 env 不再读取 |
| MPC 写链 | B1 catalog `mpc_mpc_send_tx` native 价 **0.001 原生币**（note 标签 `MPC_TX_FEE_WEI`） | `send_transaction` / `contract_write` / `solana_send_transaction`；价格以 B1 catalog 为准，本地 env 不再读取 |
| Token Paymaster 服务费 | 约 **$0.01** 起（token 最小单位，生产配置） | 同笔 `transferFrom` 到 feeCollector；命中后 relay 跳过预扣，避免双重收费 |
| Vault Safe gas | 实报实销 | `gas-self-pay`：预扣估算 gas（+5% buffer），失败全额退，实际用量多退少补 |
| 第三方 settler 代播 | 次数包：500 次/$3 · 2000 次/$10 · 10000 次/$40 | B20 起按次数计费（`/v1/payment/x402/settle-packs`）：一次成功结算扣 1 次，失败不扣、不过期、跨链通兑；按笔 USDT 费（`X402_SETTLE_FEE_MICRO`）已下线 |

#### 7.5.1 MPC 计费双轨（C-B01，2026-11-22 裁决）

MPC 同一操作同时存在**额度包轨**与**链上 ledger 轨**，按「额度包优先、不足回落 ledger」执行：

| 轨 | 计量口径 | 价格 | 说明 |
|---|---|---|---|
| 额度包（甲类） | 端点权重 × 次数：签名 **1 unit**、写链 **10 units** | `mpc_packs` 档位：`mpc_1` 20,000 signs/$1、`mpc_5` 110,000/$5、`mpc_20` 480,000/$20、`mpc_50` 1,300,000/$50、`mpc_100` 2,800,000/$100 | 免费 **200 signs/月**（`free_quota_period='month'`），免费额度用尽后扣包内 units |
| 链上 ledger（乙类） | 按笔原生币 | `MPC_SIGN_FEE_WEI` 0.0001 / `MPC_TX_FEE_WEI` 0.001 | 仅当额度包不足时回落；`mpc_mpc_sign` / `mpc_mpc_send_tx` 无免费额度 |

- **计价模型**：`sign_message` / `sign_typed_data` / `sign_digest` / `solana_sign` = 1 unit；`send_transaction` / `contract_write` / `solana_send_transaction` = 10 units（单一来源 `ENDPOINT_WEIGHTS_V1`）。
- **未配置计费面时**（`BILLING_URL` + `BILLING_API_KEY` 缺失）：运行态 fail-open、静默免费（详见 R-049 / WALL-004），不阻断签名调用。

---

## 8. 单价与竞品对标

| 产品 | 本方案单价（$20 档） | 市场基准 | 对标结论 |
|---|---|---|---|
| Chain RPC | $9.1 / 百万次 | Alchemy $13.7、QuickNode $12.3 | **低于市场 30%** |
| Data Center | $58.8 / 百万次 | Etherscan $16（3M/月）、Moralis $25 | 1.8–3.6 倍（含索引与多链增强） |
| Market | $154 / 百万次 | CoinGecko $258–350、CoinStats $49 | 处于中间位 |
| LightRAG | $0.018 / 次 | LlamaCloud $0.125 / 轮 | **约 15% 价格**（本地模型） |
| WaaS | $0.80 / 钱包·30 天 | Privy $0.04/MAU、Turnkey $0.05/签名 | 溢价高，但含 MPC + 归集 + 出金 + Key |

**个人视角的组合价值**：$20 可买 220 万 RPC，或 34 万 DC，或 13 万行情，或 1,100 次 RAG，或 25 个 MPC 钱包——按需自由组合，不必为用不到的模块付费。

---

## 9. 成本与毛利

### 9.1 上游选型

| 角色 | 供应商 | 单价 | 说明 |
|---|---|---|---|
| RPC 主 | **Ankr** | $10 / 100M credits（≈$2/M 次） | 成本最低，免费额度 200M credits |
| RPC 备 | **QuickNode** | $49 / 80M credits（≈$12.3/M 次） | 故障切换与 SLA 兜底 |
| RPC 兜底 | publicnode / bnbchain / base.org | $0 | 健康检查与降级 |
| 行情 | GeckoTerminal / DEXScreener / Binance 公开接口 + 本地缓存 | $0 | 必须缓存 >90%，否则触发限速 |
| 链上数据 | 自有索引 + RPC | ≈$2/M 次 | 无第三方依赖 |
| LightRAG | 本机 CPU 推理 | ≈$0.005/次 | 需限制并发，避免打满 |
| 固定成本 | 3 台服务器 + DB + 备份 | ≈$72/月 | 待按实际账单核对 |

> **未计入（2026-10-31）**：TradFi 行情 / 因子 / ML 预测的上游授权与算力成本，以及 Compute 的作业成本。§9.2 的 72%–78% 毛利目前只覆盖 RPC / Market / LightRAG；Quant、Compute 上架前必须单独核算。

起步上游预算：**$60/月**（Ankr $10 + QuickNode $49 + 余量）。

### 9.2 分档毛利

| 充值档 | 主要成本 | 毛利 |
|---|---|---|
| $1 | RPC 10 万 ≈ $0.2 | 80% 左右 |
| $5 | RPC 50 万 ≈ $1.0 | 80% |
| $20 | RPC 220 万 ≈ $4.4 | **78%** |
| $100 | RPC 1,200 万 ≈ $24 | 76% |
| $5（LightRAG） | 250 次 ≈ $1.25 | 75% |
| $20（LightRAG） | 1,100 次 ≈ $5.5 | 72% |
| 年包 Starter / Growth / Scale | 按 12 期等价成本 | 74%–78% |

> Market 若切换到 CoinGecko 付费档，$100 档毛利会显著下降，必须先做本地缓存再放量。

### 9.3 盈亏平衡与情景预测

固定成本 $72/月，平均毛利率按 76% 计 → 月收入 **$95** 打平（约 5 个 $20 包）。

| 情景 | 付费结构 | 月收入 | 变动成本 | 毛利 |
|---|---|---|---|---|
| A 验证期 | 60×$5 + 30×$20 + 10×$100 | **$1,900** | ≈$456 | 76% |
| B 增长期 | 300×$5 + 150×$20 + 50×$100 + 40 年包 | **≥$11,460** | ≈$2,750 | ≈76% |
| C 规模化 | 1,200×$5 + 600×$20 + 200×$100 + 200 年包 | **≥$47,800** | ≈$11,470 | ≈76% |

> 年包按最低档 **$49** 计，因此 B/C 是收入下限；实际随 Starter / Growth / Scale 组合上浮。A 情景不含年包，数字不变。

---

## 10. 落地数据结构

权威库：`infrax_payments`（支付引擎）。其余服务通过内网 HTTP 扣减/查询，不做跨库事务。

> **B1 起额度账本迁入 `billing` schema**（见 §13.2）：`billing.entitlement` / `billing.balance` /
> `billing.usage` / `billing.settle` 为唯一权威。下表 `credit_batches` / `credit_ledger` /
> `usage_counters` 对应旧 `public.keel_*` 表，**已冻结**，仅作历史追溯。

```
-- B1 权威账本（billing schema）
billing.entitlement  (id, owner, module, resource_id, source, quota, used, remaining,
                      period_start, period_end, starts_at, expires_at, status, metadata)
billing.balance      (owner, module, resource_id, free_quota, free_used, paid_remaining,
                      total_remaining, period_start, updated_at)
billing.usage        (id, request_id, owner, module, resource_id, endpoint, units, source,
                      status, metadata, observed_at, created_at)
billing.settle       (id, reference, owner, module, resource_id, units, status, usage_id,
                      entitlement_id, source, metadata, created_at, settled_at)

-- 旧表（已冻结，禁止对账/管理面读取）
credit_batches   (public.keel_credit_batches)
credit_ledger    (public.keel_credit_ledger)
usage_counters   (public.keel_usage_counters)

-- 订单与授权（A5.5 / A6，仍活跃）
credit_orders           (id, owner, module, kind, package_id, plan_id, amount_usdt, channel, payment_method, status, reference, tx_hash, batch_ids, expires_at)
payment_authorizations  (一次性签名授权，A5.5 执行器消费)
credit_auto_topup       (owner, module, enabled, threshold_pct, amount_usdt, monthly_cap_usdt)
credit_auto_topup_runs  (owner, module, amount_usdt, reference, batch_id, status)

-- 加权计量（A11.3，迁移 019）
endpoint_weights        (billing.endpoint_weight: module, endpoint, weight, created_at, updated_at)   -- 未登记端点按 1

-- 占用型月费（A10，迁移 017 + 022）
billable_resources      (billing.resource: id, owner, kind, resource_id, status, price_usdt, period,
                         current_period_start, current_period_end, next_charge_at,
                         grace_until, authorization_id, stripe_customer_id,
                         stripe_subscription_id, comp_until, metadata)
```

关键约束：
- `credit_packages` 可热改（`PUT /admin/credit-packages`），改价不影响已购批次；`annual_only=true` 的 $50 档只作年包期价，目录与下单都会过滤。
- `credit_orders.plan_id` 只存年包目录 id（`ANNUAL_PLANS` 在代码里），库层不做枚举 CHECK —— 新增年包方案不需要写迁移，由服务端校验。
- 迁移重跑语义（`018` 每次服务启动都会重跑）：`data_*` 停售与 $50 档 `annual_only` 是**声明式断言**，每次启动重新生效（这两个标志不支持后台热改）；价格与配额走 `ON CONFLICT (id) DO UPDATE`，但只纠正 `updated_at = created_at` 的行（从未被 `PUT /admin/credit-packages` 改过）；运营热改过的行原样保留。
- `endpoint_weights`（`019`）同样只在 `updated_at = created_at` 时被迁移纠正；运营改过的权重保留，迁移只增不删。未登记的端点一律按 1 单位计，客户端也可直接传 `units` 跳过查表。
- `credit_batches` 按模块独立计量，扣减按 `starts_at <= now` 且 `expires_at` 升序（FIFO）；`remaining >= 0` 由事务保证；年包 12 期在购买时预生成，靠 `starts_at` 分期生效。
- `credit_ledger.request_id` **唯一**，同一请求重放不重复扣费。
- 年包不落独立订阅表：全部走 `credit_orders`（`kind='annual'`）+ `credit_batches`（`source='annual'`），月订阅已取消。
- 一个 owner 同一年包订单的 12 期批次共享 `annual:<orderRef>:<期号>` 的 `source_ref`，靠 `starts_at` 分期生效。
- A11.1 后 `data_*` 停售但**不删**：存量批次继续按 A11.2 的回落顺序扣减。

---

## 11. 上线前必须完成

1. **额度账本落地**：`credit_*` 四表 + 扣减事务（A2.1–A2.2）——**已完成**（迁移 013–016，代码与测试通过）；生产库执行见 TASKLIST B18.1。
2. **LightRAG 双账本收口**：`rag_plans` 仅保留 Free 档，购买与消费统一走 PG `credit_packages` / `/credits/consume`（TASKLIST A7.9.4）。
3. **七模块统一计量**：RPC / DC / Quant / Market / LightRAG / WaaS / Compute 接入同一 `usage` 中间件，超额统一 429（A3 / A11.3）——模块白名单与免费额度已落地，**加权计量（A11.3）已完成**（`019_endpoint_weights.sql` + `/credits/consume` 的 `units` / `endpoint`）。**Compute 已于 2026-11-12 接入**（§7.3）。
4. **Market 缓存与限流**：免费源无法承载 70 万次/月，需缓存命中率 >90% 并设置上游 QPS 上限。
5. **前端收口**：定价页与账户页移除全部订阅话术（A4.1–A4.4）；旧月订阅入口见 A4.5。
6. **模块口径**：A11.1 代码已完成（`018_module_split.sql` + 7 模块白名单 + 免费额度）；`dc` / `quant` 已按新模块名计量。对外售卖前确认目标环境已执行 `018` / `019`；Compute 计费已于 2026-11-12 接入（`/factor-factory/{start,mine}`，每作业 1 unit）。
7. **年包闭环**：自助下单、验款、入账、模块切换——**已完成（A6.10）**；Compute 年包仅 Growth 可用（§4），前端需屏蔽无效组合。
8. **`$50` 档标记**：**已完成**（`annual_only=true`，目录与直售下单均过滤）。
9. **补齐价目/计量缺口**：**已完成（2026-11-12，迁移 `033_metering_gap_weights.sql`）**——Quant 白名单漏登的 7 个端点全部接入账本计量（`/factors/catalog`、`/factors/changes`、`/stats`=1；`/factors/crypto-derivatives`、`/macro/history`、`/policy/broker-market`=2；`/factors/{factor_key}/evaluations`=5）；`/stream`、`/mcp/telemetry*` 有意保持免费。同日接入 Compute 作业计量：`/factor-factory/{start,mine}` 每作业扣 1 个 `compute` 单位（幂等 + 失败回滚，见 §7.3 / §7.4）。WaaS 只读 x402 仍按 §7.4 排期。

---

## 12. 风险与护栏

| 风险 | 护栏 |
|---|---|
| 免费用户刷额度 | 按钱包限速（免费档 30 RPM）、匿名按 IP 1,000 次/天、异常调用人工封禁 |
| 免费额度女巫（批量生成钱包） | 免费 key 需钱包签名领取；按 **IP + 设备指纹** 设每小时签发上限（默认 20 / 8 / 5 次，`MY_KEYS_ISSUE_*` 可调），并落审计日志；链上活跃度维度待 A11 后补 |
| 大包被转售 / 共享 | 额度绑定 owner 钱包，不可转让；多 IP 并发异常告警 |
| 行情上游封禁 | 本地缓存 + 熔断 + 备用源（CoinGecko 付费档待命） |
| 自动续充误扣 | 必须显式授权 + 单次/月度上限 + 每次通知，可随时关闭 |
| 改价打断自动续充 | 授权金额锁定；金额不匹配时告警并要求重新签名，不静默改扣 |
| 转账付款人 ≠ 下单人 | 自动检测拒绝；手动 txHash 在 `transfer` 通道按 A6.11 放行并留审计；页面明确「不要从交易所提币」 |
| 按次毛利过薄 | $0.002 扣 settle 后仅 20%–40%；先拍板 B0.4 或提高按次下限，不放开全量 |
| 数据转售授权 | TradFi / ML 数据上架前完成上游条款法务确认 |
| 12 个月过期 + 不退款 | 法务确认条款；页面与收据显著提示，卡通道保持 $5 下限 |
| 价格试错伤害存量 | 已购批次与年包 grandfather，变更仅对新购生效 |
| USDT 价格波动 | 全部以 USDT 计价，不做美元汇率换算 |
| 跨库扣减不一致 | 权威源唯一（`infrax_payments`），其余服务走 HTTP + 日对账补偿 |
| x402 免费额度被绕过 | ~~Quant gate 取 `X-Forwarded-For` 首段可伪造~~ → **2026-11-11 已对齐末段**；计数已落 PG（`x402_free_quota`），重启不再清零 |
| 有按次价但未接计量 | **已修（2026-11-12）**：Quant 全部取数端点已接计量（漏登 7 个随 `033` 补齐；ml-service 直连的 6 个 `/predictions/*` 别名随 `034` + 方案 B′ 补齐，实测 -3/次）；Compute 的 `/factor-factory/{start,mine}` 同日接入（实测 -1/作业）；仅 `/stream`、`/mcp/telemetry*` 有意免费 | — |
| Compute 已可售但未扣费 | **已修（2026-11-12）**：`compute_20` 在售且 `/factor-factory/{start,mine}` 按作业扣 1 单位；429 时作业回滚 `CANCELLED`，同 `job_id` 重试不重复扣 | 留意：`compute` 免费额度 0，未购包客户会直接 429 |
| 旧轨 `/v1/market-rpc` 乐观放行 | 已于 2026-12-03 整体下线，风险面消除（R-019/C-B03）；新接入走标准 gate |

---

## 13. 灰度上线与运维（A5）

> 前置：A2（账本）/ A3（五服务计量）/ A4（前端）已就绪。灰度期间免费额度不变，
> 付费批次只在放行用户上生效；任何阶段都可以按服务回退挂载的 `usage` 中间件，
> 余额数据留在 `credit_batches` 不受影响（中间件 fail-open，不阻断业务）。

### 13.1 灰度顺序与放行门槛

| # | 模块 | 观察窗口 | 放行门槛 | 回退动作 |
|---|---|---|---|---|
| 1 | Chain RPC | 1 周 | 扣费成功率 ≥ 99.9%；`credit_ledger` 与网关请求数偏差 0；429 占比 < 2% | 下线该服务 `usage` 中间件挂载（回退发布） |
| 2 | Market | 1 周 | 缓存命中率 > 90%；上游 QPS 未触顶；429 占比 < 5% | 同上；上游熔断优先于计量 |
| 3 | Data Center | 1 周 | 同上；大批量请求（>1,000 次）不出现整单失败 | 同上 |
| 4 | LightRAG | 1 周 | 口径为「检索轮次」（1 次 = 1 轮，非 token）；`queries` 扣减与请求日志一致 | 同上 |
| 5 | WaaS | 2 周 | 口径为 `wallet_days`（1 = 1 钱包 × 30 天）；免费 3 个常驻钱包不误扣 | 同上 |

> A11.1 落地后，Quant / Compute 插在 Data Center 之后，各自观察 1 周；Compute 只看作业成功率与失败退回，不看 RPS。

放行用户：先内部钱包 → 邀请制白名单（`CREDIT_FREE_*` 不改，只对白名单开付费扣减）→ 全量。

**放行开关（A5.1）**：由 `projects/shared/usage-middleware.ts` 在构造中间件时读一次 env，改完需重启对应服务。

| env | 作用 | 示例 |
|---|---|---|
| `CREDIT_ROLLOUT_MODULES` | 只对这些模块计量（逗号分隔，按上表顺序逐个加） | `rpc` → `rpc,market` → … |
| `CREDIT_ROLLOUT_OWNERS` | owner 白名单（小写，逗号分隔；钱包地址或 `tenant:<id>`） | `0xabc…,tenant:t1` |
| `CREDIT_ROLLOUT_PERCENT` | 按 owner 稳定哈希分桶的放行百分比（0–100） | `5` |
| `CREDIT_ROLLOUT_SALT` | 分桶盐；换盐等于重新洗牌 | `2026q4` |

- 三项都为空 = 全量放行（上线前行为，默认值）。
- 未命中灰度的请求直接 `next()`：不扣费、不写流水、余额不变（计量与账本可独立回退）。
- 回退：清空 `CREDIT_ROLLOUT_MODULES`、或把 `CREDIT_ROLLOUT_PERCENT` 设为 0 后重启；更彻底的回退是下线该服务的 `usage` 中间件挂载（已发放批次保留在 `credit_batches`）。
- 限流档位（A3.4，2026-11-12 改为按钱包执行）：chain-rpc 内 `rpcOwnerLimit` 按 **钱包 `activeTier`** 限流。
  | env | 默认 | 说明 |
  |---|---|---|
  | `CHAIN_RPC_RPM_FREE` | `30` | 无有效批次（或批次已过期/耗尽） |
  | `CHAIN_RPC_RPM_PAID` | `120` | 有 `remaining>0` 且在有效期内的非 large 批次 |
  | `CHAIN_RPC_RPM_LARGE` | `300` | 有效批次来自年包或单价 ≥ $100 |
  | `CHAIN_RPC_OWNER_RPM_MODE` | `shadow` | `off` / `shadow`（只记日志不拦）/ `enforce` |
  | `CHAIN_RPC_OWNER_RPM_CACHE_TTL_MS` | `60000` | 档位缓存；过期后重新向 payments 查询 |
  | `CHAIN_RPC_OWNER_RPM_TIMEOUT_MS` | `1000` | 余额查询超时；失败沿用上次成功档位，不放大 |
  | `CHAIN_RPC_OWNER_RPM_OVERRIDES` | 空 | JSON，`{"0xabc…": 600}`，按钱包覆盖 |
  | `CHAIN_RPC_OWNER_RPM_MAX_OWNERS` | `100000` | 进程内窗口/缓存上限（LRU 清理） |

  要点：① 桶按**钱包**而非 key —— 同钱包的多把 key 共享额度，换 key 不能放大；② 网关 `x-keel-identity` 令牌路径同样受限（此前完全无 RPM）；③ `activeTier` 只看有效批次，包过期立即回落到 free，而展示口径的 `tier`（买过即算）不变；④ 计量按**展开条数**（batch N 计 N）；⑤ 先限流后扣费，被拒请求不产生流水。
- data 侧（`projects/data/app/api_keys.py`）对 `scope=rpc` 不再用 `api_keys.rate_limit` 限流，只保留 **1,200 次/分** 的 verify 高水位兜底；否则两处叠加会让 effective = min(档位 RPM, rate_limit) 使档位失效。`cr_` 的 `rate_limit` 字段保留但不再作为 rpc 有效限流。
- 原 A3.4 的 `CREDIT_RPS_*`（15 / 100 / 300 RPS）**对 rpc 停用**（`rpcMeter` 传 `rps: false`），其余模块仍沿用；rpc 只保留上述 RPM 一套 429 口径。
- 匿名（`ip:` 主体）由 `rpcAnonLimit` 处理：每分钟窗口 + UTC+8 日窗口 **1,000 次/天/IP**；匿名流量不占免费额度桶。


### 13.2 日对账（A5.3）

> **权威表（B1）**：额度账本的唯一事实来源是 `billing.settle` / `billing.entitlement` /
> `billing.balance` / `billing.usage`（同一 `infrax_payments` 库的 `billing` schema）。
> 旧的 `public.keel_credit_batches` / `keel_credit_ledger` / `keel_usage_counters` **已冻结**
> （最后写入 2026-11-15 / 11-23），仅供历史追溯，**任何对账、审计、管理面都不得再读**，
> 否则会把「已入账」误判为「未落库」。订单仍以 `keel_credit_orders` 为准；订单入账映射为
> `billing.settle.reference = 'payment:' || keel_credit_orders.reference`，权益行经
> `billing.settle.entitlement_id` 关联。

每日 02:00（UTC+8）执行，只读核对，**差异不自动补账**（避免二次发放）：

```sql
-- 1) 入账 → 权益：每条 settled 入账都必须指向一条存在的权益（否则是孤儿映射）
SELECT s.id, s.reference, s.owner, s.module, s.units
  FROM billing.settle s
  LEFT JOIN billing.entitlement e ON e.id = s.entitlement_id
 WHERE s.status = 'settled' AND e.id IS NULL;

-- 2) 权益守恒：0 ≤ remaining ≤ quota
SELECT id, owner, module, quota, remaining FROM billing.entitlement
 WHERE remaining::numeric < 0 OR remaining::numeric > quota::numeric;

-- 3) 免费额度：本月用量不得为负
SELECT owner, module, free_used FROM billing.balance WHERE free_used::numeric < 0;

-- 4) 余额抽样：readUsage 结果必须等于 billing.balance 的剩余合计
SELECT owner, module, SUM(total_remaining::numeric) AS available
  FROM billing.balance GROUP BY owner, module;

-- 5) 订单闭环：payment 入账必须有订单；granted 订单权益额度必须等于 credits
SELECT s.id, s.reference FROM billing.settle s
  LEFT JOIN keel_credit_orders o ON s.reference = 'payment:' || o.reference
 WHERE s.reference LIKE 'payment:%' AND o.id IS NULL;
```

差异处理：告警 → 人工核对 → 确认后经 `POST /credits/grant` 补发，幂等键
`sourceRef = reconcile:<date>:<owner>:<module>`；禁止直接 UPDATE 权益/批次。

执行入口：`npm run reconcile:credits`（`projects/payment/payments`）。只读；JSON 报告写 stdout、
人类可读摘要写 stderr，任一不变量 > 0 时退出码 1。建议 cron 每日 02:00（UTC+8）。
第四条「余额抽样」以 `balances` 字段输出（信息性，不计入退出码）。
主体归属审计：`npm run audit:credit-owner`，同样只读 `billing.*` + `keel_credit_orders`。

### 13.3 监控指标（A5.4）

| 指标 | 说明 | 告警阈值 |
|---|---|---|
| `credit_consume_total{module,result}` | 扣减次数（ok / exhausted / error） | exhausted 占比 > 5% 持续 30 min |
| `credit_consume_latency` | 扣减往返（含 payments 内网调用） | P99 > 150 ms |
| `quota_warning_total` | 80% 预警触发数（`X-Quota-Warning`） | 单模块 1 h 内 > 100 |
| `quota_429_total` | 429 次数（带购买链接） | 环比翻倍 |
| `credit_purchase_success_rate` | 付款成功 → 批次落库成功率 | < 99% |
| `credit_balance_distribution` | 各模块剩余额度分位（0 / <10% / 正常） | 0 余额用户占比突增 |
| `credit_reconcile_diff` | 日对账差异条数 | > 0 |

抓取入口：`GET /metrics`（infrax-payments，Prometheus 文本格式，鉴权默认豁免）。
计数器为**自进程启动**累计值，多副本由 Prometheus 汇总；`credit_balance_distribution` 与
`credit_reconcile_diff` 在抓取时现算（按 owner 聚合，不落表）。
`credit_consume_total{result}` 取值为 `ok` / `deduped` / `exhausted` / `error`；
`credit_grant_total{source,result}` 用于计算充值成功率（`result="ok"` / 全部）。

### 13.4 上线清单

1. 五个库按文件名顺序执行 `db/migrations/*`（runner 无版本表，重复执行幂等）。
2. 存量迁移：`npm run migrate:credits -- --dry-run` 核对后去掉 `--dry-run` 执行；幂等键 `migration:<tenantId>:<packageId>`。
3. 配置：`CREDITS_ADMIN_KEY`（改价接口，未配置时 503 fail-closed）、`CREDIT_FREE_<MODULE>`（默认见 §2）、灰度与限流开关（§13.1）。
4. 前端：确认各服务模块页内嵌的「额度与计费」区块与账户页「额度」tab 可匿名读到目录（catalog 三层豁免）；旧的 `/pricing?module=` 链接由路由重定向到对应模块页。
5. 自动续充：设置与 UI（A4.3）+ 结算执行器（A5.5）。执行器**默认关闭**；
   开启需 `CREDIT_AUTO_TOPUP_ENABLED=true` 且 `PERIOD_ENABLED=true`（授权 rail），
   周期 `CREDIT_AUTO_TOPUP_INTERVAL_SEC`（默认 600 s，最小 30 s）。
   开启前先确认 `credit_auto_topup_runs` 没有悬挂的 `pending` / 待核对的 `unknown`。
6. 灰度：按 §13.1 顺序逐模块放开 `CREDIT_ROLLOUT_MODULES`，观察窗口内不调整其他变量。
7. 对账：每日 02:00（UTC+8）跑 `npm run reconcile:credits`，差异 > 0 告警（`credit_reconcile_diff`）。

### 13.5 存量迁移公告（A5.2）

**对象**：现有 `free` 租户（`tenants.status='active'`）及其 owner 钱包。
**发放**：每个租户一次性发放 1 个月 Growth 等价额度（$20 档 × 各模块，见 §6 #6）。
**执行**：`npm run migrate:credits -- --dry-run` 核对名单与额度 → 去掉 `--dry-run` 执行；
幂等键 `migration:<tenantId>:<packageId>`，重复执行不会重复发放。
**时机**：灰度第 1 个模块（Chain RPC）放量前 1 天；发放后 24 h 内只发到账通知，不发任何扣费类通知。

公告文案（站内 + 邮件）：

> **标题：额度包上线，你的账户已收到 $20 体验额度**
>
> 我们已把订阅制改为「按量额度包 + 年包」。原免费套餐不受影响，并已为你一次性发放等价于
> 1 个月 Growth 的模块额度（12 个月有效，先到期的先用）。
> 你可以在「账户 → 额度」查看余额与流水；额度用尽后接口返回 429 并给出购买链接，**不会自动扣费**。
> 如需自动续充，可在同一页面显式开启并签署一次性授权，随时可关闭。

**通知渠道**：站内信 + 邮件；不发 SMS。FAQ 与客诉入口随公告一并上线。

