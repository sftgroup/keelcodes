# Keel 对外微服务 API 参考（API Query Reference）

> 面向外部调用方（B 端 / 数据调用方 / 集成方）的**对外可用的服务与端点清单**。
> 覆盖：VAULT / MPC / WAAS / DATA / LightRAG / ML / Payments / Chain RPC / aa-relay（含 Solana Squads Smart Account）。
> 数据来源：生产代码盘点 + 生产实测（2026-10-18，`43.133.37.108`；入口 `keel.codes` / `rpc.keel.codes`）。
> 鉴权契约：统一平台鉴权（`Authorization: Bearer` | `X-API-Key` | `X-Service-Key` 三选一，详见 §1）。
> ⚠️ **T1.2 旧前缀下线已完成（2026-10-16）**：本文中出现的服务内部前缀（`/api/v2/*`、`/api/vault`、`/api/dex`、无前缀数据面 `/bars|/ticker|/factors|/graph|/rag|/snapshots|/macro|/ml|/payments`）**已全部撤除**（服务侧别名 + 网关路由）。对外统一为 canonical `/v1/<module>/<action>`（`module ∈ payment | wallet | data | account`）与内部面 `/v1/internal/*`；鉴权 = `Authorization: Bearer sk_<module>_*`（账户自助面走钱包签名）。权威映射见 [KEEL_ENDPOINTS.md](./KEEL_ENDPOINTS.md)，迁移执行记录与生产待办见 [KEEL_TASKS.md §T1.2](archive/tasklists/KEEL_TASKS.md)。
> 例外：chain-rpc 的 `/v1/{rpc,broadcast,jsonrpc}/:chain`、`/v1/ws`、`/v1/status` 在 `rpc.keel.codes` 与 `keel.codes` 两个入口均保持该 URL 形态（nginx rewrite 到 canonical `/v1/wallet/chain/*`）；`/v1/subscription/*` 已于 2026-11-08 随 `rx_`/`bx_` 订阅面下线，不再转发。aa-relay 的 `/aa-relay/*` 在 `keel.codes` 上可用。
>

---

## 1. 统一鉴权契约（所有服务适用）

| 项 | 说明 |
|---|---|
| 请求头 | `Authorization: Bearer <key>` **或** `X-API-Key: <key>` **或** `X-Service-Key: <key>`（任一即通过） |
| 失败响应 | `401 {"detail":"unauthorized"}`（data 为 `{"code":401,"message":"unauthorized","data":null}`） |
| 豁免端点 | `/health`、`/metrics`、`/openapi.json`、`/docs`（data/ml FastAPI） |
| Key 类型 | ① 平台 bridge key（各服务 `.env` 的 `*_API_KEY`，本地常量时间比较）② 对外统一模块 key `sk_<module>_*`（`payment`/`wallet`/`data`/`account`/`rpc`；Keel 网关校验，存 WAAS `keel_api_keys`）③ 服务内部原生 key（data `dx_`/`mx_` 等、`vx_`=vault、`mp_`=mpc、`rk_internal_`=ragservicer）。**旧 `lr_`（LightRAG 租户 key）已退役** |
| 签发入口 | 账户中心 `POST /v1/account/apikey`（钱包签名，按模块签发 `sk_<module>_*`）；旧 admin 面板 `dx_`/`mx_`/`lr_` 签发已退役 |

**生产实测鉴权矩阵（2026-08-06，无 key 直连 127.0.0.1）**：

| 服务 | 端口 | 鉴权 | 实测 | 状态 |
|---|---|---|---|---|
| DATA | 9112 | ✅ app_auth 统一 | 无 key → 401 | 已闭环 |
| LightRAG(ragservicer) | 9721 | ✅ app_auth 统一 | health 200 / admin 403 | 已闭环 |
| LightRAG(knowledge-injector) | 9113 | ✅ app_auth 统一 | 无 key → 401 | 已闭环 |
| VAULT | 9107 | ✅ auth-express（vx_） | 无 key → 401 | 已闭环 |
| MPC | 9104 | ✅ auth-express（mp_） | 无 key → 401 | 已闭环 |
| **WAAS** | 9109 | ✅ keel `sk_account_*`（`requireTenantApiKey`） | 无 key / `pk_` → 401；`sk_account_` → 200 | 已闭环（UNIFY-KEYS-1） |

---

## 2. DATA 数据服务（infrax-data，:9112，公网 `/v1/data/*`）

**数据目录**：详见 `docs/DATA_SERVICE_CATALOG.md`（行情/因子/ML/graph 全清单）。

> ⚠️ **前缀口径（2026-11-21）**：下表路径保留历史写法 `/api/data/<action>`，**公网已统一为 `https://keel.codes/v1/data/<action>`**；旧前缀 `/api/data/*` 已于 2026-11-21 全量 `410`，`dx_*` 自助签发已关闭（B 端使用 `sk_data_*`）。内部直连 :9112 的 `/api/data/*` 路径不变。

| 端点 | 方法 | 功能 | 鉴权 |
|---|---|---|---|
| `/api/data/bars` | GET | K 线（OHLCV+11 技术指标+外部因子，7 timeframe） | ✅ |
| `/api/data/ticker` | GET | 实时报价（crypto/美股/外汇/期货/A股/港股，返回 market_type） | ✅ |
| `/api/data/factors/catalog` | GET | 因子目录 | ✅ |
| `/api/data/factors/current` | GET | 最新因子值 | ✅ |
| `/api/data/factors/history` | GET | 逐 bar 因子时序 | ✅ |
| `/api/data/factors/graph` | GET | 语义图谱因子（ragservicer 知识图谱 8 因子透传） | ✅ |
| `/api/data/factors/graph/entities` | GET | 力导向图节点/边（ragservicer 知识图谱可视化，REQ-G2.1） | ✅ |
| `/api/data/factors/graph/edges` | GET | 相关性图边表（GX-2：60 日 \|ρ\|≥0.6 + community/pagerank，REQ-G1） | ✅ |
| `/api/data/factors/graph/history` | GET | gf_\* 日频历史（自然日归一化，asof 语义，REQ-G2.5） | ✅ |
| `/v1/data/rag/retrieve` | POST | 只读 RAG 检索透传（market/onchain/default，REQ-G2）。canonical：`/v1/data/rag/*` 全量透传 ragservicer `/api/v1/*`；旧域名保留 `/api/data/rag/retrieve` | ✅ |
| `/api/data/snapshots` | GET | 复杂快照（27 类 provider/data_type） | ✅ |
| `/api/data/ml/predictions` | GET | P2 模型预测（bolt/moirai/timesfm） | ✅ |
| `/api/data/symbols` | GET | 达标符号清单 | ✅ |
| `/api/data/symbols/search` | GET | 符号模糊搜索（6 市场） | ✅ |
| `/api/data/symbol/resolve` | GET | 符号解析（BTC→BTCUSDT、EUR/USD→EURUSD=X） | ✅ |
| `/api/data/policy/broker-market` | GET | 券商市场策略（default=Binance） | ✅ |
| `/api/data/stats` | GET | 库统计 | ✅ |
| `/api/data/health` | GET | 健康（豁免） | 🔓 |
| `/api/data/metrics` | GET | Prometheus（豁免） | 🔓 |
| `/api/data/docs` `/redoc` `/openapi.json` | GET | 交互文档/OpenAPI（豁免） | 🔓 |
| `/api/data/admin/status` | GET | 采集器/熔断/新鲜度/key 概览 | ✅ admin |
| `/api/data/admin/config` | GET/PUT | API key 热配置 | ✅ admin |
| `/api/data/admin/symbols` | PUT | 交易对热管理（add/remove/set） | ✅ admin |
| `/api/data/admin/api-keys` | CRUD | 多租户 key 签发（OA-1g ②：POST 只回**一次性认领码** `ck_…`，不回明文） | ✅ admin |
| `/api/data/admin/api-keys/claims[/{id}]` | GET/DELETE | 认领码列表（掩码/状态）/ 作废 | ✅ admin |
| `/api/data/admin/api-keys/{id}/rotate` | POST | key 轮换（⚠️ 仍回明文，仅限平台自用/存量 key） | ✅ admin |
| `/api/data/api-keys/verify` | POST | 校验外部服务 key（scope 匹配） | ✅ bridge |
| `/api/data/macro/history` | GET | FRED 宏观历史（外挂 data_config，未入 CATALOG） | ✅ |
| `/v1/data/my-keys` | GET/POST | **用户级 key 自助管理（B-11-3）**——钱包签名鉴权（`x-wallet-address`/`x-wallet-signature`/`x-wallet-timestamp`，EIP-191 `Keel auth: <ts>`，24h TTL） | ✅ 钱包签名 |
| `/v1/data/my-keys/claim` | POST | **一次性认领码换 key（OA-1g ②）**：`{claim_code}` → 此刻生成 key 明文并绑定 owner（仅此一次） | ✅ 钱包签名 |
| `/v1/data/my-keys/{id}/rotate` | POST | 轮换用户级 key | ✅ 钱包签名 |
| `/v1/data/my-keys/{id}` | DELETE | 吊销用户级 key（owner 专属） | ✅ 钱包签名 |

> **`rate_limit` 口径**：自助签发（`POST /v1/data/my-keys`）只允许**下调**——`0`/负值沿用默认 100 RPM，超过 100 一律夹回 100；更高配额需管理员走后台签发/调整。
> **签发防刷**：同一端点按 **IP + 设备指纹**（前端 `x-device-fp`）双维度限次，默认 单 IP 20/小时、单指纹 8/小时、IP+指纹 5/小时（`MY_KEYS_ISSUE_PER_{IP,FP,PAIR}_HOUR` 可调）；超限 **429 + `Retry-After`**，`MY_KEYS_ISSUE_ENFORCE=false` 时只记审计日志不拦截。每次签发落 `my_keys_audit ip/fp/owner/key_id`。

> **LightRAG 门户（`/v1/data/lightrag/*`，已于 2026-12-05 退役）**：`plans` / `provision` / `subscribe` / `keys` / `keys/rotate` 等全部返回 **410 `PLAN_RETIRED`**；对外 RAG 统一走 `/v1/data/rag/*` + `sk_data_*`，不再单独签发 `lr_` 租户 key。
> **售卖口径：只卖额度包**（`credit_packages` 的 `lightrag_1/5/20/50/100`，1 次查询/检索 = 1 额度），**不提供按次 x402**；免费额度耗尽返回 **429** + `X-Quota-Purchase-Url: /pay?module=lightrag`，前端购买入口也指向该页。

### 2.1 图谱与 RAG 端点（REQ-G1 / REQ-G2 / REQ-G2.5，2026-08-19 上线）

B 端只需 **`sk_data_*` 数据模块 key**（无需另持 ragservicer / ml-service key）；data-service 内部持服务 key 透传，全部 fail-silent（上游不可用 → 空数据 + `meta.warning`）。

**① `GET /factors/graph?symbols=BTC,ETH` — 语义图谱因子**

- 透传 ragservicer 知识图谱因子（GF-3 统一入口），响应 `{ts, meta: {source:"ragservicer", updated_at, catalog?}, factors: {SYM: {factor_key: value}}}`
- 8 个知识图谱因子：centrality / community / neighbor 聚合等（`meta.catalog` 附完整定义）

**② `GET /factors/graph/edges?symbols=&limit=300` — 相关性图边表（REQ-G1）**

- 数据源：ml-service GX-2 图（60 日滚动对数收益，`|ρ|≥0.6` 建边、共同交易日 ≥30）
- 响应 `{ts, meta: {source:"ml-service", window:60, min_abs_corr:0.6, updated_at}, nodes[], edges[]}`
- nodes 结构：`{id, symbol, community, pagerank, size}`（`community`/`pagerank` 与 `/factors/current` 的 `gf_community`/`gf_pagerank` **同口径**，同一图快照）
- edges 结构：`{source, target, corr, abs_corr, weight, kind}`——**REQ-G9（2026-08-20）**：edges **仅输出真实相关性边**（`kind="corr"`），`corr` 为**带符号** ρ∈[-1,1]（正值=正相关、负值=负相关），`abs_corr`=`weight`=|ρ|，按 `abs_corr` **降序**截断（`limit` 上限 1000）；**非 corr 图层边（industry/supply_chain 等）不再输出**（旧版曾把图层权重 1.0 伪装成 corr，恒为 1 误导前端）
- `symbols` 为空 = 全图（实测 129 节点 / 1373 边，按 limit 截断）；提供 symbols 返回其节点与 1-hop 邻边
- 前端渲染：线宽按 |ρ| 在 [0.6, 1] 归一化、颜色按 corr 正负区分

**③ `GET /factors/graph/history?symbols=&days=90` — gf_\* 日频历史（REQ-G2.5）**

- 数据源：ml-service `graph_history.db`，按**自然日 0 时幂等**归一化落一条（asof 语义，可回测）
- 响应 `{ts, meta: {source:"ml-service", days}, series: {SYM: {factor_key: [[ts_ms, val], ...]}}}`
- 历史自 **2026-08-18** 起累积；`days` 支持 1–365；历史不足时该 symbol 为空（fail-silent）

**④ `POST /rag/retrieve` — 只读 RAG 检索透传（REQ-G2）**

- 请求体：`{"query": "BTC 近期链上资金流", "namespaces": ["market","onchain"], "top_k": 10}`
- 响应 `{ts, meta: {source:"ragservicer", namespaces, top_k}, results: [{namespace, context, top_k, mode:"mix"}, ...]}`
- namespace 枚举（default 租户）：`market`（行情/宏观/新闻）/ `onchain`（链上/DeFi）/ `default`
- 只读：不注入、不写库，返回 context 片段供调用方自带 LLM 做知识增强

**⑤ `GET /factors/graph/entities?symbol=&namespace=market&limit=200` — 力导向图数据（REQ-G2.1）**

- 透传 ragservicer 知识图谱可视化数据（LightRAG graphml 结构），响应 `{ts, meta: {source:"ragservicer", namespace}, nodes[], edges[]}`
- nodes 结构：`{id, name_en, category, sentiment, size}`——**REQ-G8（2026-08-20）**：新增 `name_en`（中文实体的英文名，预存 439 条中文→英文映射表），未命中返回 `null`；值后缀变体自动剥离回查核心词（如「机会评分48/100」→ `Opportunity Score 48/100`、「76.14美元」→ `76.14 USD`）。实测 `limit=300` 时 300 节点中 124 个带 `name_en`，英文界面可直接渲染避免中文混排
- `symbol` 非空 → 该实体**一跳子图**（实测 BTC → 81 节点/131 边）；空 → 全图 top-N by PageRank（`limit` 上限 500）
- `namespace` 枚举同 /rag/retrieve：`market`（默认，金融主空间）/ `onchain` / `default`；**必须显式给命名空间**（ragservicer 默认 `default` 无图数据会 503，此端点已固定默认 market）
- B 端不再需要单独的 RAG key 做图谱可视化——语义检索走 `POST /v1/data/rag/retrieve`、相关性图走 `/factors/graph/edges`、知识图谱因子走 `/factors/graph`，**全部 `sk_data_*` 单入口**

> **ml 因子新鲜度说明（2026-08-19 修复上线）**：`/factors/current` 中 bolt / moirai / timesfm 因子的 `meta.age_ms` 以 **ml_predictions 的 `generated_at`**（模型最新生成时间）计，非采集时间。链路已恢复日更（修复 data-service P2 采集契约 + ML 机 torch 升级），公网实测 age≈11s、`fresh=true`。调用方按 `meta.age_ms` 做过期过滤的约定不变。

---

## 3. ML 预测服务（ml-service，:9120，独立推理引擎）

**功能**：独立模型推理服务，承载 **LightGBM / FinBERT / Kronos / Chronos-Bolt / Moirai 2.0 / TimesFM 2.5** 六个模型；数据来自 data-service `/bars` + `/symbols`（HTTP），不直连 SQLite。模型不可用/数据不足时 `data=null`（fail-silent，无模拟数据）。
**鉴权**：✅ app_auth 统一（`ML_API_KEY`，未配置保持开放）；豁免 `/health` `/docs` `/redoc` `/openapi.json` `/metrics` `/ml/cache/stats`。
**与 DATA 的关系**：data-service `/v1/data/predictions` 与 `/v1/data/factors/current`（category=ml）是 ml-service 输出的**采集快照**（collector 周期拉取落库）；ml-service 直连端点返回**实时推理结果**。低延迟/稳定优先走 data 快照，实时性优先走 ml-service。

### 3.1 端点清单

| 端点 | 方法 | 功能 | 响应结构 |
|---|---|---|---|
| `/ml/tree_predictions` | GET | LightGBM 方向预测（训练+预测全 symbol） | `{generated_at, model, predictions[], macro_context?}` |
| `/ml/volatility` | GET | Kronos 波动率预测（多路径采样） | `{generated_at, n_symbols, model, avg_volatility_score, symbols[]}` |
| `/ml/bolt` | GET | Chronos-Bolt 单变量概率预测（P2） | `{generated_at, n_symbols, model, avg_prob_up, symbols[]}` |
| `/ml/moirai` | GET | Moirai 2.0 多变量跨资产预测（P2） | 同上（symbols 内多 `linked_symbols` 联动字段） |
| `/ml/timesfm` | GET | TimesFM 2.5 长上下文点预测（P2） | `{generated_at, n_symbols, model, avg_prob_up, symbols[]}` |
| `/ml/consensus` | GET | 跨模型信号共识聚合（tree+Kronos+FinBERT+P2） | `{generated_at, signals, n_symbols, avg_consensus_score, market_risk_flag, n_divergence, symbols[]}` |
| `/ml/sentiment` | POST | FinBERT 文本情绪（body: `{"articles":[...]}`） | 聚合情绪统计或 null |
| `/ml/macro_features` | GET | FRED 宏观特征 + DXY/VIX/US10Y 快照 | 特征 dict 或 null |
| `/ml/graph/edges` | GET | 相关性图边表（GX-2/REQ-G1 直连版，同 data-service 透传同源） | `{code, message, data: {ts, meta, nodes[], edges[]}}`——edges 仅真实 corr 边（REQ-G9）：`corr` 带符号 ρ∈[-1,1]、`abs_corr`=|ρ|、按 abs_corr 降序 |
| `/ml/cache/stats` | GET | 缓存统计（命中/未命中/耗时/各端点缓存状态） | `{code, message, data}`（豁免鉴权，监控用） |

> 直连端点鉴权：配置 `ML_API_KEY` 后需带 `Authorization: Bearer` / `X-API-Key` / `X-Service-Key`；未配置保持开放（内网部署建议配置）。统一 401 响应 `{"detail":"unauthorized"}`。

### 3.2 异步计算 + 缓存预热（2026-08 性能改造，调用方必读）

1. **TTL 缓存**（`ML_CACHE_TTL_SEC`，默认 **1800s**）：重计算端点结果缓存，TTL 内命中秒回，不重跑分钟级推理。
2. **异步兜底**：缓存 miss 时请求**立即返回 `data=null`**，计算结果在后台 daemon 线程完成并写回缓存——请求永不因全量推理而阻塞（此前全量预测曾拖死 /health）。
3. **预热线程**（`ML_PREWARM_ENABLED=true` 默认开）：启动 `ML_PREWARM_DELAY_SEC`（60s）后周期检查（`ML_PREWARM_INTERVAL_SEC` 900s），缓存缺失/过期时后台刷新 → **缓存常满，请求几乎总是命中**。

**调用方配合**：首次请求（或重启后预热完成前）可能收到 `data=null`，属预期行为。建议 ① 优先读 data-service `/v1/data/predictions` 快照（30min 周期落库，更稳定）；② 对 ml-service 直连端点轮询重试（间隔 ≥ TTL，或依据 `/ml/cache/stats` 判断缓存就绪）；③ 用 `/ml/cache/stats` 观察各端点缓存命中/预热状态（豁免鉴权）。

### 3.3 统一响应结构（volatility / bolt / moirai / timesfm）

裸数组已升级为 **dict + 聚合指标**（对齐 tree_predictions / consensus 结构）：

```json
{
  "generated_at": 1786089600000,
  "n_symbols": 30,
  "model": "chronos-bolt-small",
  "avg_prob_up": 0.5231,
  "symbols": [
    {"symbol": "BTC/USDT", "direction": 1, "prob_up": 0.61,
     "point_forecast": 64512.3, "quantiles": {"0.1": 61200.5, "0.5": 64512.3, "0.9": 67890.1},
     "uncertainty": 0.21}
  ]
}
```

- `n_symbols`：覆盖 symbol 数（生产 `.env` 以 `P2_TARGET_SYMBOLS` 显式配置 **30 个目标池**，覆盖 data-service 动态 46 符号池）
- `avg_<score_key>`：全池概率/评分均值（volatility 用 `avg_volatility_score`，其余 4 端点为 `avg_prob_up`）
- `symbols[]` 内单 symbol 字段（direction/prob_up/point_forecast/quantiles/uncertainty）**保持不变**，向后兼容

---

## 4. VAULT 多签保险库（:9107，MCP keel-mcp 统一入口）

**功能**：Safe 多签管理（create/propose/confirm/execute 链上闭环）+ owner 管理（B-5 链上多签）+ 风控规则。
**鉴权**：✅ `scope=vault`（vx_ key）/ 本地 `VAULT_API_KEY`；`/health` 豁免。

| 端点 | 方法 | 功能 |
|---|---|---|
| `/health` | GET | 健康（豁免） |
| `/v1/wallet/safe/dashboard` | GET | 保险库总览 |
| `/v1/wallet/safe/create` | POST | 创建 Safe（多链） |
| `/v1/wallet/safe/propose` | POST | 提议交易（Safe 非直接转账，生成 safe_transactions） |
| `/v1/wallet/safe/confirm` | POST | 签名确认（含 confirmSignature） |
| `/v1/wallet/safe/:address/exec-payload` | GET | 取自付 gas 执行载荷（calldata + 签名） |
| `/v1/wallet/safe/:address/executed` | POST | 自付 gas 上链后的回执核销 |
| `/v1/wallet/safe/list` | GET | Safe 列表 |
| `/v1/wallet/safe/owned` | GET | 我拥有的 Safe |
| `/v1/wallet/safe/participating` | GET | 我参与的 Safe |
| `/v1/wallet/safe/status` | GET | Safe 状态 |
| `/v1/wallet/safe/:address` | GET | Safe 详情（owners/threshold/余额） |
| `/v1/wallet/safe/:address/owners` | PUT | **更新 owner（B-5 链上多签，addOwner/removeOwner/changeThreshold）** |
| `/v1/wallet/safe/retry` | POST | 重试失败交易 |
| `/v1/wallet/safe/sync` | POST | 链上同步 |
| `/v1/wallet/safe/risk/rules` | GET/POST | 风控规则查询/设置 |
| `/v1/wallet/safe/risk/check` | POST | 风控预检 |

**MCP**：keel-mcp 统一入口（`https://keel.codes/mcp/message`，`vault_*` 13 工具），见 `docs/MCP_USAGE.md`。

---

## 6. MPC 钱包（:9104，MCP keel-mcp 统一入口）

**功能**：邮箱验证码 → 注册/恢复 MPC 密钥分片托管钱包 → 会话解锁 → 签名/交易/合约调用。
**鉴权**：✅ `scope=mpc`（mp_ key）/ 本地 `MPC_API_KEY`；`/health` 豁免。

| 端点 | 方法 | 功能 |
|---|---|---|
| `/health` | GET | 健康（豁免） |
| `/v1/wallet/mpc/send-code` | POST | 发送邮箱验证码（6 位随机，B-1 已去硬编码） |
| `/v1/wallet/mpc/register` | POST | 邮箱+验证码注册钱包 |
| `/v1/wallet/mpc/recover` | POST | 找回钱包 |
| `/v1/wallet/mpc/status` | GET | 钱包状态（exists/address） |
| `/v1/wallet/mpc/session/unlock` | POST | 会话解锁（签名能力） |
| `/v1/wallet/mpc/session/lock` | POST | 会话锁定 |
| `/v1/wallet/mpc/session/status` | GET | 会话状态 |
| `/v1/wallet/mpc/balance` | POST | 余额查询 |
| `/v1/wallet/sign` | POST | 签名任意消息 |
| `/v1/wallet/sign` | POST | EIP-712 typed data 签名 |
| `/v1/wallet/mpc/send-transaction` | POST | 发送交易 |
| `/v1/wallet/mpc/contract-read` | POST | 合约读 |
| `/v1/wallet/mpc/contract-write` | POST | 合约写 |
| `/v1/wallet/mpc/gas-estimate` | POST | gas 预估 |
| `/v1/wallet/mpc/wallets` | GET | 钱包列表（邮箱下全部钱包） |
| `/v1/wallet/sign` | POST | **raw 32-byte digest 签名（E-1d）**：body `{token, digest}`，digest 为 32 字节 hex（可带 0x）；TSS 或单钥路径 |

**MCP**：keel-mcp 统一入口（`https://keel.codes/mcp/message`，`mpc_*` 17 工具），见 `docs/MCP_USAGE.md`。

---

## 7. WAAS 钱包即服务（:9109）

**功能**：SaaS 多租户钱包基础设施（认证/钱包/交易/风控/事件回调/套餐/数据订阅/apikey）。
**鉴权**：✅ **已接入平台统一契约（B-12-1，2026-08-12）**。路由按组挂 `authenticate`（EIP-191 钱包签名：`x-wallet-address`/`x-wallet-signature`/`x-wallet-timestamp`）或 `requireTenantApiKey`/`requireOpsKey`/admin JWT；公开豁免仅：`/v1/account/auth/login`、`/v1/account/subscription/plans`、`/v1/account/subscription/payment-callback`、`/v1/wallet/data-subscription/plans`、`/health`。注意：**无 `register` 端点**（MPC 邮箱注册是 mpc :9104 服务面）。

| 路由组 | 端点示例 | 功能 | 鉴权 |
|---|---|---|---|
| `/v1/account/auth/*` | POST login / set-payment-password / payment-password-status | 登录（fail-closed）+ 支付密码 | login 公开；其余 authenticate |
| `/v1/wallet/*` | POST create / import / rpc / custom-token / GET balance / transactions / nfts / :chainId | 托管钱包（send/estimate-gas 等同前缀） | ✅ authenticate |
| `/v1/wallet/*`（tx） | POST send / estimate-gas / sweep / batch / :id confirm·reject / GET status / pending | 交易 | ✅ authenticate（batch 加 requireAdmin） |
| `/v1/wallet/risk/*` | GET/POST rules / blacklist | 风控 | ✅ authenticate |
| `/v1/wallet/events/*` / `/v1/wallet/webhooks/*` | POST register / GET list | 事件回调 | ✅（部分公开） |
| `/v1/wallet/dashboard/*` | GET overview / stats | 总览 | ✅ authenticate+requireAdmin |
| `/v1/internal/waas/*` | POST / GET / PUT | 内部运维面（config / late-deposits / webhook-events / rpc-config） | ✅ requireOpsKey（admin JWT 或 `WAAS_OPS_KEY`/`KEEL_SERVICE_KEY`，W-18）；CWallet 遗留 5 个回调接口已于 2026-11-21 删除（W5-14） |
| `/v1/account/*` | tenants / apikeys CRUD / withdraw / hot-wallet / tokens / addresses | 租户管理（27 路由） | ✅ requireTenantApiKey（tenants/my、activate、withdrawals 公开） |
| `/v1/account/subscription/*` | GET plans / POST subscribe / me / check / verify / cancel | 套餐（MQ-12 支付意图化，见 §7.1） | plans/payment-callback 公开；其余登录 |
| `/v1/wallet/data-subscription/*` | GET plans / POST subscribe / GET usage/key/docs | **数据订阅（发 DC key）** | ✅ authenticate |
| `paymentRoutes` / `mpcRoutes` | — | 已迁移通用支付引擎 :9132（B-10-5 ✅ 2026-08-11 闭环，见 §7.5） | — |

### 7.1 WAAS 套餐订阅（MQ-12，支付意图化）

> **核心契约**：`subscriptions` 状态机 `free 直通 active` ｜ `付费 pending → active`。付费套餐不再"直接激活"——`subscribe` 只创建支付意图并返回 rail 支付信息，支付完成后经**回调 / 链上轮询 / verify 提交**三路之一激活。rail 失败 → `failed`；`cancel` → `cancelled`。
> **鉴权**：`plans`/`payment-callback` 公开；`subscribe`/`me`/`check`/`verify`/`cancel` 需用户登录态（`authenticate`）。

| 端点 | 方法 | 鉴权 | 功能 |
|---|---|---|---|
| `/v1/account/subscription/plans` | GET | 无 | 套餐目录（free/pro/enterprise） |
| `/v1/account/subscription/subscribe` | POST | 登录 | 创建支付意图：free→201 active 直通；付费→201 pending + `payment`（按 rail） |
| `/v1/account/subscription/me` | GET | 登录 | 当前 active 订阅（无则回退 free） |
| `/v1/account/subscription/check` | POST | 登录 | 轮询支付状态（chain rail 链上 escrow 兜底 → active 则激活） |
| `/v1/account/subscription/verify` | POST | 登录 | x402 v2 rail 确认：提交 `paymentSignature`（base64 `PAYMENT-SIGNATURE`）→ 引擎 facilitator 校验 → 校验 payer==当前钱包 → 激活 pending |
| `/v1/account/subscription/payment-callback` | POST | 签名 | 支付引擎出站回调（见下「回调契约」） |
| `/v1/account/subscription/cancel` | POST | 登录 | 取消 active 订阅 |

**状态机**：

```
subscribe(free) ───────────────▶ active（直通）
subscribe(paid) ──▶ pending ──┬─▶ payment-callback（x402 credit 按 payer 匹配）
                              ├─▶ /check（chain：SubscriptionManager escrow active → 激活）
                              ├─▶ /verify（x402：提交 paymentSignature → 校验 payer → 激活）
                              └─▶ rail 异常 ─▶ failed
cancel ───────────────────────▶ cancelled
```

**rail 路由表**（`POST /subscribe` body `{planId, rail?}`，默认 rail 由 `DEFAULT_RAIL` 配置，平台自用实例 = chain）：

| rail | subscribe 返回（`payment`） | 支付方式 | 激活路径 |
|---|---|---|---|
| `chain`（默认） | `price`/`period`/`payToken`/`trialDays`/`subscriptionManager`/`chainId` | 向链上 `SubscriptionManager` escrow 转账 | 前端 4s 轮询 `/check`（链上 `hasActiveSubscription` 兜底） |
| `x402` | `payTo`/`priceWei`/`network` | 向平台钱包转账 | 钱包签 EIP-712 生成 `PAYMENT-SIGNATURE` 后调 `/verify`（或 credit 回调按 payer 匹配） |

**回调契约**（`POST /payment-callback`，由 payments `WEBHOOK_FORWARD_URL` 转发指向）：
- 验签：header `x-payments-signature` = HMAC-SHA256(紧凑 JSON body, `PAYMENTS_WEBHOOK_SECRET`)，`timingSafeEqual` 比对；签名缺失/不匹配 → 401
- body：`{ type: 'credit', eventId, event, forwardedAt }`
  - `credit`：`event.payer` 匹配最近 pending 的 x402 订阅（按用户 wallet_address）→ 激活；无法匹配仅记日志
- 幂等：`activateSubscription` 对已 active 跳过
- 响应：`{ received: true }`（200）

**回滚预案（T-10）**：waas 侧恢复"直接订阅逻辑"（subscribe 直接 active，回退到 MQ-12 前的简化行为）+ payments rails 停用（不配置 `PAYMENTS_URL`/`DEFAULT_RAIL` 或 payments 服务下线）即整体回退——waas 与 payments 业务零耦合（仅 HTTP 调用），互不影响。

**第三方路径访问控制（T-4，2026-08-16 并入）**：非 waas 业务层路径（第三方服务/中继不经 `/v1/account/subscription/me` 直接检查套餐）统一走 payments 引擎 `POST /v1/payment/access`（body `{subscriber, resource, chain?}` → `{active}`）——resource 为业务侧 opaque 资源标识，由各引擎注入的 `PaymentStore.resolveAccess` 判定（通用部署 = `payment_access` 表，订阅激活时由 host 回调/幂等写入）。waas `/v1/account/subscription/me` 直查 `subscriptions` 已一致（回调落库，无需自定义 PaymentStore）。契约与端点定义见 §7.5.1。

**MCP**：keel-mcp 统一入口（`https://keel.codes/mcp/message`，wallet/payment_* 36 工具，需 `WAAS_API_KEY`，见 MCP 文档）。

---

## 7.5 Payments 通用支付引擎（:9132，`@keelcodes/payments`，MQ-14/16）

> **接入方式（2026-08-11 决策）**：通用支付 = **独立实例 + 自配凭证**。每个 B 端（调用方）自行部署/嵌入 `@keelcodes/payments`，在**自己的实例**里配置自己的收款凭证——**一个实例 = 一套收款**，钱进 B 端自己的账户。平台 `:9132` 仅为**平台自用实例**（配平台自身凭证，服务 waas/dc/collector/chain-rpc 订阅激活），不代 B 端收钱。完整接入模板见 `projects/payment/payments/CALLER_SETUP.md`。
> **鉴权**：平台实例出站统一 `Authorization: Bearer` / `X-API-Key` / `X-Service-Key` 三选一（`PAYMENTS_API_KEY`）。**响应为裸 JSON**（非 `{code,message,data}` 信封），SDK 用 `postRaw/getRaw` 对接。

### 7.5.1 收款/结算（a2a / verify / balance / price / period）

| 端点 | 方法 | 功能 |
|---|---|---|
| `/payments/info` | GET | 通道发现（rails/价格/pay-to） |
| `/payments/price` | GET | 链上套餐定价（planId） |
| `/payments/a2a` | POST | a2a 收款意图（返回 paymentId，链上/账本支付） |
| `/payments/a2a/settle` | POST | 提交链上 txHash 结算（x402 验证 + 记账） |
| `/payments/a2a/:paymentId/settle` | POST | a2a direct 结算：按 intent 的 payer/payee/asset/精确金额核验 tx；未达确认数 202 |
| `/payments/a2a/:paymentId/cancel` | POST | 取消未结算的 direct 意图（幂等） |
| `/v1/payment/x402/verify` | POST | x402 v2 凭证校验（facilitator，verifyOnly；body `{x402Version:2, paymentPayload, paymentRequirements?}` → `{isValid, invalidReason?, payer?}`）；`GET /v1/payment/x402/supported` 声明 `kinds`。SVM 轨：`accepts[]` 追加 Solana（`asset=sol`，lamports 计价，`solana:<genesis>` network），凭证用 ed25519 签名 + `payload.payer`，服务端校验链上同址后按 `sol:<signature>` 入账 |
| `/payments/balance` | GET | 账本余额（address 维度） |
| `/payments/access` | POST | 订阅访问控制检查 |
| `/payments/period/authorizations` | POST | **登记周期授权**（A5，运营动作，需 `X-Credits-Admin-Key`）：body `{owner, chain, asset?, periodPriceWei, periods, reference, nonce?, id?}`；`remaining = amount = periodPriceWei × periods`，`reference`（资金 txHash / salt）幂等 —— 重复提交返回原授权 200，参数不一致 409 |
| `/payments/period/authorizations/:authorizationId/revoke` | POST | **撤销周期授权**（A5，运营动作，需 `X-Credits-Admin-Key`）：立即停止后续扣费，幂等；已扣期次不回滚 |
| `/payments/period/charge` | POST | 订阅周期扣费（period 能力） |
| `/payments/period/authorization` | GET | 周期授权查询 |
| `/payments/chain-info/:chain` | GET | 链配置（收款地址等） |
| `/payments/subscription/:chain/:subscriber/:resourceId` | GET | 订阅状态查询 |
| `/payments/capabilities` | GET | 引擎能力探测 |
| `/payments/orders` | GET | 支付意图审计列表（intent 状态机，admin 审计用） |
| `/v1/payment/solana/verify` | POST | Solana 原生 SOL 充值核验入账（body: `{signature, from, amountLamports, waitMs?}`；`waitMs` 0–30000，交易未可见时每秒重试，预算耗尽返回 404 + `retryAfterMs`） |
| `/v1/payment/verify` | POST | EVM 原生币充值核验入账（body: `{txHash, chain?, creditTo?}`）。只读验链：要求交易已上链且成功、`to` 命中平台收款白名单（x402 collector 的 `payTo` + `PAYMENT_DEPOSIT_PAY_TO`）、`value > 0`；幂等键 `evm-deposit:<chain>:<txHash>`。默认把金额记到付款方（`tx.from`）；`creditTo` 只能指向 `PAYMENT_DEPOSIT_CREDIT_TARGETS` 白名单账户（默认 `vault`），且**必须带管理员 key**（`x-credits-admin-key` 或 admin Bearer），否则 403。返回 `{chain, chainId, payer, payTo, amountWei, creditedTo, alreadyCredited, blockNumber}` |
| `/v1/payment/status` | GET | 公开状态页（B5.2）：`{status: ok\|degraded\|error, uptimeSec, chains[], x402{attempts,successRate,rejected,breakerOpen,payerBreakersOpen,settlers[{chain,status}]…}, db{status,latencyMs,error?}, escrow{relayerStatus,chains[]}, latency[], headerUsage{v2,legacy,none,legacyShare}, capabilities}`；任一 relayer/settler `critical` 或 DB 探针失败（`db.status=error`）时 HTTP 503；relayer/settler `low` → `degraded`。不返回私钥/余额/租户数据 |
| `/v1/payment/wallet-assets` | GET | 公开只读余额检测（B6.3/B6.4）：`?address=0x…&chains=base,bsc`，返回各链原生币与已启用稳定币的 `{balance, balanceFormatted, payMethod, requiresGas}`、首选资产 `recommendation`、无余额时的分步充值 `guidance`；15s 缓存 |
| `/v1/payment/x402/permit2-approval` | GET | Permit2 首次授权引导（B10.5）：`?network=eip155:56&asset=0x…&amount=<原子单位>&owner=0x…` → `{chain, chainId, token, symbol, decimals, spender, proxy, amount, calldata, gas, steps}`；`calldata` 即 `approve(Permit2)` 交易数据。`POST /x402/settle` 因缺授权返回 412 时，回执里也带同样的 `approval` 字段 |
| `/v1/payment/spend-policies` | GET | B5.1 预算策略列表（admin key） |
| `/v1/payment/spend-policies/:subject` | GET / PUT / DELETE | 按付款方地址 / key 标识读写策略（`{perTxLimitWei?, dailyLimitWei?, payToAllow?, blocked?, note?}`）；GET 附当日已用 `spentTodayWei`（UTC+8 自然日） |

> **A9.9 付款路径标记（2026-11-02）**：`POST /v1/payment/x402/settle` 接受可选请求头 `x-keel-pay-with: eoa`。付款方（如 `@keelcodes/sdk` 的 402 自动付款）**显式**要求用 EOA 直付时带上该头，结算侧会在 intent metadata、`payment.credited` 与 `onCredit` 中写入 `fallback=eoa`，把「L1 EOA 直付」与「L2 session key 支付」分开记账与审计。**未带该头即视为 L2 路径**；配置了 session key 时 SDK 不会静默回退 EOA（需显式 `allowEoaFallback: true`）。

### 7.5.2 batch 批量收款（MQ-16，batch 能力）

| 端点 | 方法 | 功能 |
|---|---|---|
| `/payments/batch` | POST | 创建批量收款意图（一次多 payee，body: `{items:[{payee, amountWei, asset?, rail?}], chain?, clientReference?}`） |
| `/payments/batch/settle` | POST | 结算 batch 中单个 item（提交该笔链上 txHash，x402 校验入账） |
| `/payments/batch?batchId=` | GET | 查询 batch 状态 |
| `/payments/batch/cancel` | POST | 取消 batch（仅未支付 items） |

### 7.5.3 invites 账单邀请（MQ-16，invite 能力）

| 端点 | 方法 | 功能 |
|---|---|---|
| `/payments/invites` | POST | 创建账单邀请（payer → payee，body: `{payer, payee, amountWei, asset?, rail?, chain?, clientReference?}`） |
| `/payments/invites?address=&role=` | GET | 列出邀请（role: payer\|payee，可选 status） |
| `/payments/invites/:inviteId` | GET | 单个邀请详情 |
| `/payments/invites/:inviteId/cancel` | POST | 取消未结算邀请 |
| `/payments/invites/:inviteId/settle` | POST | 链上结算（提交 payer 的 txHash） |
| `/payments/invites/:inviteId/pay` | POST | 账本支付（从 payer ledger 余额扣款结算） |

### 7.5.4 transfers 账本内部转账（MQ-16，transfer 能力）

| 端点 | 方法 | 功能 |
|---|---|---|
| `/payments/transfers` | POST | 发起账本转账（body: `{from, to, amountWei, asset?}`；需余额充足） |
| `/payments/transfers/:transferId/confirm` | POST | 确认并执行转账（原子入账） |
| `/payments/transfers?address=&role=` | GET | 列出转账（role: from\|to） |
| `/payments/transfers/:transferId` | GET | 单个转账详情 |
| `/payments/transfers/by-reference/:reference` | GET | 按幂等 reference 查转账（崩溃窗口对账：`status='executed'` 表示资金已划转；未找到 404） |
| `/payments/transfers/sum?address=&role=&referencePrefix=&asset=` | GET | 按 reference 前缀汇总**已执行**转账金额（`totalWei`）；供调用方跨重启核算日预算 / 信用门槛（如 `aa:solana:advance:{utc-day}:`），前缀用 `LEFT()` 精确匹配、不受 `_`/`%` 通配影响 |
| `/payments/transfers/:transferId/cancel` | POST | 取消未执行转账 |

> **SDK 对接**：调用 `@keelcodes/sdk` 的 payment 模块（方法面见 [KEEL_ACTIONS.md](KEEL_ACTIONS.md)）。

---

## 7.6 MQ-16 对外套餐订阅端点（DC :9102 / Collector :9101 / Chain RPC :9130 / MPC :9104）

> 五任务 T-1~T-5 全部完成并生产部署（2026-08-11）。计费矩阵：**业务服务管"权益激活"、支付引擎管"钱"**。完整验收见 [docs/archive/tasklists/infrax_tasklist.md §9.8.9](archive/tasklists/infrax_tasklist.md)。

### 7.6.1 DC 数据订阅（:9102，T-1）— `x-wallet-address` 鉴权，信封响应

| 端点 | 方法 | 功能 |
|---|---|---|
| `/v1/data/plans` | GET | 套餐目录（公开） |
| `/v1/data/subscribe` | POST | 订阅（body: `{planId, rail}`；免费直接激活返回 dcApiKey，付费返回 pending） |
| `/v1/data/payment-check` | POST | 轮询支付状态（chain rail 链上确认） |
| `/v1/data/verify` | POST | x402 v2 确认（`{paymentSignature}`，payer 需匹配 x-wallet-address） |
| `/v1/data/usage` | GET | 订阅用量（plan/quota/日聚合） |
| `/v1/data/payment-callback` | POST | 支付回调 webhook（HMAC 验签） |
| `/v1/data/balance` | GET | **跨链余额（DC 数据面）**：`?address=`（x-dc-api-key 鉴权），chain 可选，返回 chainBalances/nativeTotal |
| `/v1/data/key` | GET | 当前订阅 dcApiKey |
| `/v1/data/raw-receipt` | GET | 原始交易回执查询 |
| `/v1/data/docs` | GET | 订阅契约文档（x-dc-api-key） |

### 7.6.2 Market 行情订阅（collector :9101，T-2）— `X-API-Key` 鉴权，信封响应，超限 **503**

| 端点 | 方法 | 功能 |
|---|---|---|
| `/v1/data/market-subscription/plans` | GET | 套餐目录（公开） |
| `/v1/data/market-subscription/checkout` | POST | 订阅（body: `{plan_id, rail, subscriber?}`；免费直接激活，付费返回 pending + payment） |
| `/v1/data/market-subscription/payment-check` | POST | 轮询支付状态 |
| `/v1/data/market-subscription/verify` | POST | x402 v2 确认（`{paymentSignature}`） |
| `/v1/data/market-subscription/usage` | GET | 订阅用量 |
| `/v1/data/market-subscription/payment-callback` | POST | 支付回调 webhook（HMAC 验签） |

> **行情数据面（39 端点）**挂载 `/v1/data/market/*`（`X-API-Key` 鉴权 + 配额 503），完整端点矩阵见 `docs/API_ACCESS.md §1.6`；2026-08-12 补录端点：`supported-chains`、`index-price-history`、`signal-chains`、`leaderboard-chains`、`cluster-list`、`cluster-top-holders`、`mempump/apedwallets`、`tracked-tokens`、`custom-sigs`。
>
> **DEX 策略数据面（9 端点，2026-08-21 上线）**挂载 `/v1/data/market/dex/*`（同一 `X-API-Key` 鉴权 + 配额），`/market/dex/token/history` 为画像快照历史序列（5min 粒度）。数据源 OKX OnchainOS v6 + DexScreener，链枚举 `ETH/BSC/BASE/SOL`，上游付费端点自动降级。端点矩阵与示例见 `docs/API_ACCESS.md §1.6`（DEX 策略数据小节）。

> **公网入口**：统一经 `https://keel.codes/v1/data/market/*`（网关 → collector :9101）。

### 7.6.3 Chain RPC 基础端点（:9130，2026-08-12 补录）

> 统一 `cr_` 鉴权（data 签发 `scope=rpc`，读写同权）；平台 bridge key 仅限服务间调用。`/health` 豁免。
> 2026-09-20：data 签发的外部 key 读/广播已收敛为单一 `scope=rpc`（`rpc_broadcast` 下架），`cr_` key 读写同权。
> 2026-11-08：`rx_`/`bx_` 订阅键体系整体下线（含 `/v1/subscription/*`、`rpc_keys`/`rpc_usage`、订阅配额与 WS 并发配额），存量 `rx_`/`bx_` 一律 401。

| 端点 | 方法 | 功能 | 鉴权 |
|---|---|---|---|
| `/v1/rpc/{chain}` | POST | **只读** JSON-RPC 代理（读方法白名单，写方法 403；**内容协商 RPC-9**：body 含 `jsonrpc:"2.0"` 自动标准 JSON-RPC 透传；`X-Json-Rpc: raw` 强制；batch ≤100 条） | ✅ `cr_` |
| `/v1/broadcast/{chain}` | POST | **仅广播**交易（`eth_sendRawTransaction` / Solana `sendTransaction`；读 key 无法触达） | ✅ `cr_` |
| `/v1/jsonrpc/{chain}` | POST | 单 URL 标准 JSON-RPC：`sendTransaction`/`eth_sendRawTransaction` 自动走广播，其余走读；供 `@solana/web3.js Connection` 等单 URL 客户端直连 | ✅ `cr_` |
| `/v1/status` | GET | 链状态/同步信息 | ✅ `cr_` |
| `/v1/ws` | WS | WebSocket 订阅（EVM `eth_subscribe`；Solana `account/logs/program/signature/slot/root Subscribe`，连接参数 `?chain=solana`；凭据走请求头，`?key=` 已于 2026-11-12 下线） | ✅ `cr_` / `sk_wallet_*`（仅 `keel.codes`） |

> **公网入口（RPC-1，2026-08-13 交付；2026-10-18 起同域统一；2026-11-12 增加独立 RPC 主机名）**：**`https://rpc.keel.codes`** 为上表路由的 RPC 独立入口（Cloudflare 代理；当前单源 108，双源容灾启用后由服务端切换，客户端无需改地址）；`https://keel.codes`（同域入口）与 `https://rpc.keel.codes`（RPC 独立入口）均仅回源 108。两者 URL 形态一致，且均为**直连 chain-rpc**（不经 9111 网关），只认 `cr_`（data 签发）与本机静态 key；`sk_wallet_*` 在这些前缀上一律 **401**（2026-11-13 实测，含 `keel.codes`），仅 `wss://keel.codes/v1/ws` 可用（canonical `/v1/wallet/chain/*` 为公开只读面，匿名按 IP 限流、不扣额度）；鉴权头 `X-API-Key` / `Authorization: Bearer` 原样透传。另 `rpc.keel.codes` 当前为**单源 108**（2026-11-13 实测 172 侧 0 条 CF 回源），172 尚未进 CF 池。**迁移域名时三个前缀需一起替换**：`/v1/rpc`（只读）、`/v1/broadcast`（仅广播）、`/v1/jsonrpc`（读写通用）。拆分原因（读白名单构成权限边界、广播非幂等不可重发/对冲、上游路由与错误统计需分离）见 [services/chain-rpc.md §3.1](./services/chain-rpc.md)。**公开免鉴权路径仅 `/health` 与 `/v1/rpc/health`**（`/v1/subscription/plans` 已于 2026-11-08 随订阅面下线）；`/v1/status` 需 `cr_`（2026-10-18 实测无 key = 401），`/v1/plans` / `/v1/planinfo` 已不存在（404）；`/v1/ws` 支持 upgrade，WS read timeout 3600s。
>
> **标准 JSON-RPC 2.0 兼容（RPC-9，2026-08-16 交付）**：读/广播端点均支持 ethers/viem/Web3.py 零改动直连——请求体含 `jsonrpc:"2.0"`（单条或 batch 数组）自动标准透传（`{jsonrpc,id,result|error}`），无 `jsonrpc` 字段走旧信封（兼容 waas/dc/mcp-server/sdk），显式 `X-Json-Rpc: raw` 强制标准；广播标准 body `eth_sendRawTransaction` → `result:"0xtxhash"`；方法级 RPC 错误（revert/无效参数/nonce/余额）raw 模式 HTTP 200 + JSON-RPC error、信封模式 400 `{detail, code:"rpc_error"}`。链集 **9 链**：`ethereum/bsc/base/oxa/solana/polygon/arbitrum/optimism/xlayer`（sepolia 已于 2026-11-16 从 chain-rpc 下线；2026-11-21 `GET https://rpc.keel.codes/health` 实测）。

> **WS gap 语义（2026-11-12）**：上游断线重连成功后，网关先向受影响订阅推送 `{"jsonrpc":"2.0","method":"keel_subscriptionGap","params":{subscription,gapFromMs,gapToMs,durationMs,resumeHint}}`（`subscription` 为网关本地 subId，连接不断），随后恢复事件推送。**空窗内事件不补发**：客户端收到后应按自己最后处理的块高/签名回补（读走 `POST /v1/rpc/{chain}` 的 `eth_getLogs`；Solana 用 `getSignaturesForAddress`），再按 `(blockNumber, txHash, logIndex)` 去重续接。示例见 [services/chain-rpc.md §2](./services/chain-rpc.md)。

### 7.6.4 Chain RPC 订阅（:9130，T-3）— **已于 2026-11-08 下线**

> `rx_`/`bx_` 订阅键体系与 `/v1/subscription/*`（plans / issue-key / checkout / payment-check / payment-callback / verify / usage）整体删除，调用返回 404。
> B 端改为 data 服务 `POST /v1/data/my-keys`（钱包签名，`scope=rpc`）自助签发 `cr_`，同一钱包同一时间仅一把生效（新签发作废旧 key）。
> 计费改走额度包（`/pay?module=rpc` 或 x402 按次），chain-rpc 侧不再有月度套餐与 key 级配额。

### 7.6.5 MPC 按量计费（:9104，T-4）— session 鉴权，信封响应，欠费 **402**

> **已退役（2027-03-31，WALL-005D / WALL-152）**：`GET /v1/payment/plans` 与 `POST /v1/payment/ledger-balance`
> 已从网关与 MPC 移除，统一返回 `410 Gone`（`Sunset` / `Link: rel="successor-version"`）。
> 后继：价目 `GET :9134/v1/billing/catalog?kind=pack&module=mpc`，余额 `GET :9134/v1/billing/balance`。

> 计费触发：额度包优先（B1 `mpc_packs`，签名 1 / 写链 10 单位），不足回落 ledger 原生币（单价取 B1 catalog `mpc_mpc_sign` / `mpc_mpc_send_tx`），余额不足 402 `insufficient_balance`。

### 7.6.6 行情 RPC（collector :9101，A-12）— 已下线（2026-12-03）

> **`POST /v1/market-rpc` 旧轨已整体下线**（R-008/R-019/C-B03）。行情统一走 `GET /v1/data/market/*`
> （`token-info`、`candles`、`price`、`hot-tokens`、`tokens` 等），鉴权与计费由标准 gate + B1 catalog 承载。
> 下表为历史方法清单，仅作迁移对照，端点不再提供服务。

| 方法 | 必填参数 | 可选参数 | 说明 |
|---|---|---|---|
| `tokenSearch` | `keyword` | `chainIndex`, `limit`(20) | 关键词搜索 |
| `tokenInfo` | `chainIndex` + `tokenAddress`\|`tokens[]` | — | 代币信息（支持批量） |
| `hotTokens` | `chainIndex` | `limit`(50), 其余透传 | 热榜 |
| `leaderboard` | `chainIndex` | `sortBy`(1=pnl), `timeFrame`(4=24h), `limit`(50) | 排行榜 |
| `signals` | `chainIndex` | `signalType`, `limit`(50), `walletType`, `minAmountUsd` | 信号 |
| `mempump` | `chainIndex` + `stage`(NEW\|MIGRATING\|MIGRATED) | `protocol`, `sortBy`(volume24h), `limit`(50) | Meme 币（ETH 不支持） |
| `candles` | `chainIndex` + `tokenAddress`\|`tokens[]` | `period`(15m), `limit`(100) | K 线（支持批量） |
| `price` | `chainIndex` + `tokenAddress`\|`tokens[]` | — | 价格（支持批量） |
| `balances` | `address` + `chains`(数组或逗号分隔) | — | 跨链余额 |
| `transactions` | `address` + `chains` | `limit`(50) | 交易历史 |
| `trackedTokens` | — | `chain`, `enabled` | 跟踪代币（本地表） |
| `customSigs` | — | `chain`, `enabled` | 自定义事件签名（本地表） |

- **批量**：`tokens[]` 多元素 → 保序 `[{tokenAddress, data}, ...]`；单 token 用 `tokenAddress` 直接返回。
- **x402 门控（自建，2026-08-16）**：`tokenSearch`/`tokenInfo`/`price`/`candles` 对**匿名调用**（无有效 key：`pkx_` 或 data 签发外部 key）返回 **HTTP 402** `{code:-1, message:"x402 payment required: <清单>", code:402}` + `X-Payment-*` 头（Order-Id/Resource/Amount/Network/PayTo/Verify-Url）。费率按次：tokenSearch $0.002、tokenInfo $0.001、price $0.0005、candles $0.001（`tokens[]` 批量 ×N）。支付 → 提交 txHash 至 Verify-Url 入账 → 回放请求带 `X-Payment-Order-Id` 放行。持有效 key 不触发 402；其余免费方法匿名 → 401。SDK（`@keelcodes/sdk`）遇 402 抛错（`KeelApiError`）。
- **错误**：参数缺失 400 / 未知方法 404 / 上游错误 502。

### 7.6.7 行情 WebSocket 订阅（collector :9101，A-14）— `/v1/market-ws`

> 2026-08-15 交付：增量推送（价格仅变化、K 线仅最后一根变化）。鉴权：query `key` = collector 本地 `pkx_` 或 data 签发外部 key，如 `wss://…/v1/market-ws?key=pkx_...&chainIndex=1`；`rx_` 已不再接受；失败 401 断开。
>
> **x402 会话门控（自建，2026-08-16）**：无有效 key 匿名连接 → HTTP 402 + `X-Payment-*` 清单（会话价 $0.001）；支付后回放连接带 `paymentOrderId`（query）或 `X-Payment-Order-Id`（header）→ 101 升级放行。

| 方向 | 消息 | 说明 |
|---|---|---|
| 订阅 | `{"op":"subscribe","type":"price","chainIndex":"1","tokens":[...]}` | 订阅即推当前值 |
| 订阅 | `{"op":"subscribe","type":"candles","chainIndex":"1","tokens":[...],"period":"15m","limit":4}` | K 线订阅 |
| 退订 | `{"op":"unsubscribe","type":"price","tokens":[...]}` | 缺 `tokens` → 该 type 全部退订 |
| 推送 | `{"type":"price","chainIndex","tokenAddress","data"}` | 仅价格变化时 |
| 推送 | `{"type":"candles","chainIndex","tokenAddress","data"}` | 仅最后一根 K 线变化时 |

> 轮询频率：价格 5s / K 线 30s（全局单实例 Timer，客户端数不影响上游调用频次）；同源同缓存（A-13）与 market-rpc 同一 client。

---

## 7.7 aa-relay 智能账户中继（:9131，canonical `/v1/wallet/session/*` + `/v1/bundler/:chain`，2026-10-20 校正）

**功能**：ERC-4337 UserOp 中继（Kernel v3）+ **标准 Bundler RPC** + EVM session 管理 + **Solana Squads Smart Account 指令层** + AA 套餐计费。
**鉴权**：✅ `AA_RELAY_API_KEY`（Bearer/X-API-Key/X-Service-Key）。**公开豁免仅 `GET /health`**；探活可用 `https://keel.codes/aa-relay/health`、`https://keel.codes/v1/wallet/session/health`（nginx 精确路由绕过 keel key 闸门），两者实测均 200。
**公网入口**：canonical `https://keel.codes`（`/v1/wallet/session/*` 与 `/v1/bundler/:chain`，认 keel wallet key）；同域前缀入口 `https://keel.codes/aa-relay/`（前缀剥离到上游根路径，认 `AA_RELAY_API_KEY`）。
**Solana 口径**：`AA_SOLANA_BACKEND=off`（默认）时 Solana 端点统一 **501**；生产已显式 `on`。**不做代付**——relay 不持有 fee payer 私钥、不签名，构建端点只返回未签名交易。

| 端点（EVM） | 方法 | 功能 |
|---|---|---|
| `/health` | GET | 健康（豁免）；含 `solanaBilling` 装配核对与 **`reconcile` 运行态**（`ttlMs/intervalMs/runs/lastRunAt/lastDurationMs/lastSummary/lastError/totals{checked,settled,refunded,waiting,failed,discarded}`）、**`solanaDex`**（注册表中的 policyPda + 每 mint `remainingInPeriod/maxPerPeriod` 水位，`ttlMs/refreshedAt/ageMs/refreshing`）、**`solanaAdvance`**（`enabled/hotWallet/balanceLamports/minBalanceLamports/lowBalance/spentTodayLamports/dailyBudgetLamports`，供 R6 监控） |
| `/v1/wallet/session/userops` | POST | 提交 UserOp 到 Bundler（eth_sendUserOperation）；`wait` 控制同步/异步结算（`wait:false` → **202 Accepted** + 后台异步结算） |
| `/v1/wallet/session/userops/:hash` | GET | 查询 UserOp 状态（`status: pending/confirmed/reverted` + `receipt`） |
| `/v1/wallet/session/estimate` | POST | gas 预估（`callGasLimit` / `verificationGasLimit` / `preVerificationGas`；带 paymaster 时上游一并给出 `paymasterVerificationGasLimit` / `paymasterPostOpGasLimit` 则原样返回，缺省不返回字段） |
| `/v1/wallet/session/paymaster` | POST | Paymaster 代理（body `{chain, method, params}`；apikey 服务端注入；未配 Paymaster URL → 503） |
| `/v1/wallet/session/paymaster/info` | GET | Paymaster 发现：`chainIds`（1/56/8453）、`paymaster`、`signer`、调用方有效额度（`maxCostWeiByChain` / `perSenderPerDay` / `maxTtlSec`），命中租户策略时带 `policy{tenant,label}` |
| `/v1/wallet/session/paymaster/voucher` | POST | 签发首笔 `approve` 赞助 voucher（`sender` / `callData` / `maxCost` / `chainId` / `gas{preVerificationGas,verificationGasLimit,callGasLimit,paymasterVerificationGasLimit,paymasterPostOpGasLimit,maxFeePerGas}` / `validUntil?` → `paymasterData` 213B）。签发前三道闸：声明式 gas ≤ 1M、`maxFeePerGas ≤ gasPrice×3`、sender 已部署（RPC 不可用 fail closed 503）。额度 = 部署级上限与租户策略取严；配额按 `tenant:地址`、预算按 `chain:day` 存 PG（`aa_paymaster_voucher_quota` / `aa_paymaster_voucher_budget`，PG 不可用回退进程内） |
| `/v1/wallet/session`（别名 `/create`） | POST/GET | 创建/查询链上 session。**创建需 owner 授权签名**：`issuedAt`(ms) + `ownerSignature`（EIP-191 over `sessionConsentMessage({owner,product,chain,validAfter,validUntil,permissions,issuedAt})`，5 分钟有效，`AA_RELAY_OWNER_CONSENT=optional` 可回滚关闭）。权限两种互斥来源：显式 `permissions`+`validUntil`，或 `template`（`agent-default` = 单次 $1 / 日 $20 / 7 天过期，签名文本改绑模板名）。可选 `signer`：**传入 = 客户自持 session key**（relay 不生成、不落库私钥，`keyCustody:"client"`，`sessionKey:null`，`/execute` 不可用）；**不传 = relay 托管**（生成并落库，`keyCustody:"relay"`） |
| `/v1/wallet/session/template` | GET | 限额模板发现面（`?chain=bsc&name=agent-default`）：返回 `token` / `decimals` / `limits{perTxUsd,dailyUsd,weeklyUsd,ttlDays,weeklyOnChain}` / `permissions` / `validUntil` / `consent{required,message}`；token 取 `AA_<CHAIN>_SESSION_TOKEN`（缺省回落 `AA_<CHAIN>_PAYMASTER_TOKEN`），未配置该链返回 503 `TEMPLATE_UNAVAILABLE` |
| `/v1/wallet/session/derive` | POST | 派生智能账户地址（EVM） |
| `/v1/wallet/session/disable` | POST | 禁用 session（出 draft：`{op, userOpHash}`；v0 历史行 `draft:null`） |
| `/v1/wallet/session/revoke` | POST | 撤销 session（body `account+owner+sessionId+userOpHash+signature+op`，op 由客户端构造；两段批量 `uninstallModule(VALIDATOR)` ‖ `uninstallModule(HOOK)`；owner 签名 raw / EIP-191 均可） |
| `/v1/wallet/session/replace` | POST | 会话轮换阶段 1/2：派生账户 + 新 session 落库 + 构建 disable 旧 draft |
| `/v1/wallet/session/replace/submit` | POST | 会话轮换阶段 2/2：owner 签名校验 + op hash 一致性校验 + 广播 disable 旧 |
| `/v1/wallet/session/validate` | POST | 校验 session 有效性 |
| `/v1/wallet/session/plans` | GET | AA 套餐价目（含 `limits` 与 escrow 充值指引） |
| `/v1/wallet/session/ledger-balance` | POST | 智能账户余额（body `{account}`；escrow 模式读链上托管 + `funds{escrowWei, epDepositWei, nativeWei}`） |
| `/v1/bundler/:chain` | POST | **标准 ERC-4337 Bundler RPC（JSON-RPC 2.0）**，可直接作为 bundler URL；见 §7.7.0 |

### 7.7.0 标准 Bundler RPC（`/v1/bundler/:chain`，2026-10-20 上线）

`POST https://keel.codes/v1/bundler/{chain}`，`Content-Type: application/json`，鉴权走 wallet 模块 key（`sk_wallet_*`，网关校验后注入 relay bridge key）。

| 方法 | 说明 |
|---|---|
| `eth_chainId` | 返回链 ID（hex） |
| `eth_supportedEntryPoints` | 返回本链 EntryPoint v0.7 地址 |
| `eth_estimateUserOperationGas` | gas 估算（透传上游，保留 paymaster gas 字段） |
| `eth_getUserOperationReceipt` | 收据查询；未上链返回 `null`（多端点容灾） |
| `eth_getUserOperationByHash` | 按 userOpHash 查询（未找到返回 `null`） |
| `eth_sendUserOperation` | 广播 UserOp，立即返回 `userOpHash`（**与私有接口 `wait:false` 同语义**，计费只收固定服务费） |

```bash
curl -X POST https://keel.codes/v1/bundler/bsc \
  -H "Authorization: Bearer sk_wallet_..." -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_supportedEntryPoints"}'
```

约束：

- **计费不旁路**：`eth_sendUserOperation` 复用 aa-relay 的「预扣固定服务费 → 广播（失败全额退）」编排，`subscriber = userOp.sender`。
- **响应形态**：JSON-RPC 2.0（非 `{code,message,data}` 信封）；支持单请求与 batch 数组。
- **错误码**：`-32600` 非法请求 / `-32601` 方法不存在 / `-32602` 参数或链配置错误 / `-32500` bundler 业务拒绝（`AAxx`）/ `-32603` 上游故障。
- **余额不足**：JSON-RPC error 的 `data` 携带 `{code:"INSUFFICIENT_BALANCE", httpStatus:402}`；**不要重试**，充值后重新提交即可。
- **Paymaster**：`paymaster` 字段原样透传（不覆盖）；可用 Keel token paymaster 以 USDC 付 gas，未传时 gas 由客户账户自备（详见 [PAYMASTER_RUNBOOK.md](PAYMASTER_RUNBOOK.md)）。
- **ERC-7715**：Keel **只支持授权后的广播**，不提供 `wallet_requestExecutionPermissions` 等钱包侧 RPC；授权须由外部钱包完成（见 [ERC7715_SUPPORT_PLAN.md](./ERC7715_SUPPORT_PLAN.md)）。

**Solana（Squads Smart Account）18 个端点** —— 构建端点均返回**未签名** base64 交易，客户端用自身 fee payer + 授权 signer 补签后交 `/submit`：

| 端点 | 功能 |
|---|---|
| `POST /v1/wallet/session/solana/account/derive` | 派生 Smart Account / Settings PDA（只读，`{chain, accountIndex, smartAccountIndex?}`） |
| `POST /v1/wallet/session/solana/account/create` | 构建创建 Smart Account 交易 |
| `POST /v1/wallet/session/solana/session/policy` | 构建 settings 交易（AddSigner + SpendingLimit policy） |
| `POST /v1/wallet/session/solana/session/policy/execute` | 构建 settings 交易执行（支持批量 settings） |
| `POST /v1/wallet/session/solana/session/proposal` | 构建 createProposal 交易（异步链路第 2 步） |
| `POST /v1/wallet/session/solana/session/proposal/approve` | 构建 approveProposal 交易（异步链路第 3 步） |
| `POST /v1/wallet/session/solana/session/policy/remove` | 构建 PolicyRemove / 移除 signer 交易 |
| `POST /v1/wallet/session/solana/session/policy/create-transaction` | 构建 policy 支出交易（异步链路第 1 步） |
| `POST /v1/wallet/session/solana/session/policy/execute-payload` | 构建同步支出交易（session key 在限额内自主签名） |
| `POST /v1/wallet/session/solana/session/policy/execute-transaction` | 构建执行 policy 交易（异步链路第 4 步） |
| `POST /v1/wallet/session/solana/settings/close` | 构建关闭 settings 交易（回收 rent） |
| `POST /v1/wallet/session/solana/session/policy/close-transaction` | 构建关闭 policy 交易（回收 rent） |
| `POST /v1/wallet/session/solana/session/execute` | 构建 spending-limit 执行交易 |
| `POST /v1/wallet/session/solana/session/remove-signer` | 构建移除 signer 交易 |
| `POST /v1/wallet/session/solana/submit` | 广播已签名交易（base64）：`simulate → send → confirm`；计费 10,000 lamports/笔（fee payer = `staticAccountKeys[0]`）；**垫付模式**见下 |
| `POST /v1/wallet/session/solana/dex/quote` | Jupiter 报价（只读）：`{chain, inputMint, outputMint, amount, slippageBps?}` |
| `POST /v1/wallet/session/solana/dex/policy` | 构建 `ProgramInteraction` policy 的 settings 交易（program 白名单 + 每 mint 周期限额），返回 `policyPda` |
| `POST /v1/wallet/session/solana/dex/install` | **一站式安装**：与 `dex/policy` 同参，一次返回四步未签名交易 `createSettingsTransaction → createProposal → approveProposal → executeSettingsTransaction`（共用同一 blockhash，按 `steps` 顺序本地签名广播） |
| `POST /v1/wallet/session/solana/dex/swap` | 报价 → swap 指令 → 服务端校验 → 组装 `executePolicyPayloadSync` 未签名交易（agent 自主 swap）；`provider:'jupiter'`（默认，relay 代取价）或 `'external'`（B 端自带指令，见下）；`rentPayer?` 代建 ATA 租金付款人（见下）；响应含 `provider` 与 `billing{endpoint,feePayer,feeLamports}`；`AA_SOLANA_FEE_MODE=onchain` 时另含 `fee{mint,symbol,amountAtomic,position}` 与 `feeProof`（见下「同交易扣费」） |
| `GET /v1/wallet/dex/quote` | EVM 单跳报价（只读 QuoterV2）：query `chainId, tokenIn, tokenOut, amountIn, feeBps?`；返回 `amountOut/fee/route/blockNumber/expiresAt` |
| `POST /v1/wallet/dex/build` | EVM swap calldata：`{quote, recipient, slippageBps?, deadlineSec?, router?, minOut?}`；返回精确额度 `approve` + swap（禁止无限授权） |
| `GET /v1/wallet/dex/policy` | EVM 每链 DEX 策略（admin）：`?chainId=1|56|8453` 可选 |
| `PUT /v1/wallet/dex/policy` | 更新每链 router 白名单 / 滑点上限 / 单笔金额上限（admin） |

> **Solana submit 计费**：扣费主体为 fee payer，账本键 `sol:<base58>`；重复提交（`AlreadyProcessed`）返回 **200 + 原签名 + `duplicate:true`**；confirm 超时保留扣费并由对账任务用 `getSignatureStatuses` 判定 settle/refund。
>
> **Solana gas 垫付（2026-10-23，`AA_SOLANA_ADVANCE_ENABLED=1`）**：交易 fee payer = 平台热钱包（`AA_SOLANA_ADVANCE_FEE_PAYER_SECRET`）且其签名位留空时进入垫付模式，请求须额外传 `payer`（客户 base58 地址）。relay 依次执行：program 白名单校验 → 优先费单价 ≤ 100,000 µlamports/CU → 单笔上限（DEX/聚合器 0.0015 SOL，其他 0.005 SOL）→ 日预算（热钱包余额 40%，`_DAILY_BUDGET_PCT` 可调 / `_DAILY_BUDGET_LAMPORTS` 绝对值覆盖）→ 预占 → 补签 → broadcast。成功按「固定服务费 + 实际垫付 lamports」从 `payer` 账本一次性扣取；simulate/广播失败全额退还并归还日预算；confirm 超时保留扣费与预算占用交对账。白名单 `_PROGRAM_ALLOWLIST` 与 DEX/聚合器子集 `_DEX_PROGRAMS` 均为逗号分隔、可配多个。未开启时行为与旧版完全一致（relay 不签名）。
>
> **垫付三条运维口径（2026-10-23 裁定）**：① 热钱包必须是**独立地址**（`AA_SOLANA_ADVANCE_FEE_PAYER_SECRET` 专用密钥；若同时配置 `AA_SOLANA_FEE_PAYER` 必须同址，且不得复用 `AA_SOLANA_PLATFORM_ACCOUNT` 收款地址，启动即校验）；② 日预算**跨重启**生效——扣费 reference 为 `aa:solana:advance:{utc-day}:{hex(sig)}`，每 30s 用 payments `/transfers/sum` 汇总当日净额回填进程内计数（查询失败即拒单，不放大敞口）；③ DeFi（`dexSwap`）额外要求**信用门槛**：客户账本余额 ≥ `_CREDIT_MULTIPLIER`（默认 2）×（当日已垫付 + 本笔），不足返回 402 `CREDIT_FLOOR_NOT_MET`。
>
> **垫付低余额降级（2026-10-24）**：热钱包余额 < `AA_SOLANA_ADVANCE_MIN_BALANCE_LAMPORTS`（默认 = `_HARD_CAP_LAMPORTS`，即至少覆盖一笔最坏情况）时直接返回 **503 `ADVANCE_LOW_BALANCE`**，不再把「余额不足」拖到链上失败/退款；水位经 `/health.solanaAdvance.lowBalance` 暴露。
>
> **Solana DEX / 聚合器（2026-10-23，`AA_SOLANA_DEX_ENABLED=1`）**：agent 持 session key 在 **Squads `ProgramInteraction` policy** 的链上硬限额内自主 swap。开启步骤：① 创建 policy——**一站式**调 `dex/install`（一次拿四步交易，按序签名广播），或分步调 `dex/policy` + `session/proposal` + `session/proposal/approve` + `session/policy/execute`（`policies:[policyPda]` 生效）→ ② 反复调用 `dex/swap`（返回未签名交易，session key 本地签名）→ ③ 签名后**必须**交 `/solana/submit` 广播（按 fee payer 计费；直发 RPC 不计费，响应 `billing.endpoint` 即该地址）。服务端快校验：mint 白名单（`_ALLOWED_MINTS`，`*` 不限）、单笔输入上限（`_MAX_INPUT_JSON` / `_DEFAULT_MAX_INPUT`）、滑点上限（`_MAX_SLIPPAGE_BPS`，默认 100、封顶 5000）、顶层 program 必须全部命中白名单且至少一条命中 router（`_ROUTER_PROGRAMS`；`provider:'external'` 时改以请求 `policyPrograms` 为准，见下）。**硬边界在链上**：聚合器内部 CPI 不受 policy 约束，因此只放行 Jupiter 入口即为安全形态。缺省白名单：Jupiter + Raydium(AMM/CLMM/CPMM) + Orca Whirlpool + Meteora DLMM + Token/Token2022/ATA/ComputeBudget/System/Memo。
>
> **额度可观测（2026-10-24）**：`dex/policy` 与 `dex/install` 构建成功即把 `policyPda` 登记到 `aa_solana_dex_policies`（写失败只告警、不影响返回）；`/health.solanaDex` 后台节流读取每个 policy 账户的 `spendingLimits[].usage`，输出 `{policyPda, ok, programCount, limits[{mint, remainingInPeriod, maxPerPeriod, maxPerUse, period, lastReset}]}`。未广播/未上链的 policy 标 `ok:false`（`error: Unable to find Policy account…`），RPC 超时只影响水位字段（TTL `AA_SOLANA_HEALTH_TTL_MS` 默认 30s、单项超时 `AA_SOLANA_HEALTH_TIMEOUT_MS` 默认 3s）。
>
> **聚合器上游 failover（2026-10-24）**：`dex/quote` 与 `dex/swap` 共用的 Jupiter 客户端支持**按序多上游**——`AA_SOLANA_DEX_JUPITER_BASE_URL`（主，默认 `https://lite-api.jup.ag`）+ 可选 `AA_SOLANA_DEX_JUPITER_BASE_URL_2`（备）；各自可用 `_API_KEY` / `_API_KEY_2` 以 `x-api-key` 头鉴权（Jupiter Pro）。**失败分类**：仅 `429` / `5xx` / 超时 / 网络错误切下一个上游；`400` / `402` 等 4xx 与响应非法 JSON 直接返回 **502**（切换不会改变结果），错误体会带每个上游的摘要。未配第二上游时行为与单上游完全一致。
>
> **外部 provider（2026-10-24，`dex/swap` 的 `provider:'external'`）**：B 端自行取价取指令，只把归一化指令交给 relay 组装 policy 交易——relay 不取价、不外呼，因此**不需要**为其配置任何上游 URL/key。入参 `swapInstructions: [{ programId, accounts: [{ pubkey, isSigner?, isWritable? }], data(base64) }]`，可表达任意 DEX / 聚合器 / 自研 program；可选 `addressLookupTableAddresses`（≤16，去重）与 `quote`（仅回显 `inAmount`/`outAmount` 等）。**结构上限**：≤64 条指令、每指令 ≤64 账户、`data` ≤2048B。**vault 规则**：`vaultPda` 必须出现在指令账户中（否则 400），命中处按可写签名者处理、其余账户 `isSigner` 全部降级 false（CPI 内仅 vault 可签）。**program 白名单以请求的 `policyPrograms` 为准**（不再要求命中 relay 的 router；请求未给该字段时回退到 relay 的 `AA_SOLANA_DEX_ALLOWED_PROGRAMS`），越界返回 **403 `PROGRAM_NOT_ALLOWED`**。`provider` 缺省 `'jupiter'`，行为完全不变。SDK 侧对应 `dexProvider` 入参（内置 `jupiterProvider({baseUrl, apiKey})`，也可自实现 `DexProvider`）。
>
> **同交易扣费（2026-10-24，`AA_SOLANA_FEE_MODE=onchain`）**：服务费不再从 SOL 预付账本扣，而是作为一条内层 SPL Token `Transfer`（`vault 稳定币 ATA → 平台 ATA`）与 swap **同交易**提交——智能账户无需预充原生币、无需 approve/delegate，失败时链上原子回滚，无需退款/对账。金额固定 `AA_SOLANA_FEE_USD_ATOMIC`（默认 `10000` = 0.01 USD，6 位小数），已含 gas。**选币**：请求 `feeMint` > USDC > USDT；均无余额且输出币是稳定币（报价 ≥ 费用）时改在 swap **之后**扣。**顺序**：默认 `fee → swap`；输入币与付费币相同时要求余额 ≥ 输入额 + 费用。`/dex/swap` 返回 `fee{position:'first'|'last'}` 与 `feeProof`（HMAC-SHA256(交易 message)），签名后把 `feeProof` 一并交给 `/solana/submit`——校验通过即**跳过**账本扣费、信用门槛与退款钩子（仅保留白名单/单笔上限/日预算/低余额检查），响应回 `fee:{mode:'onchain'}`。错误码：`400 INVALID_INPUT`（`feeMint` 非法）、`402 FEE_BALANCE_INSUFFICIENT`（无稳定币可付）、`403 PROGRAM_NOT_ALLOWED`（`policyPrograms` 未含 `Tokenkeg…`）、`403 FEE_PROOF_INVALID`（凭证不匹配该交易）、`503 FEE_NOT_CONFIGURED`（未配 `AA_SOLANA_FEE_ATA_JSON`）。未开启该模式时行为与旧版完全一致。
>
> **代建 ATA（2026-10-24，`rentPayer`）**：`dex/swap` 可选 `rentPayer`（base58）。给出后把内层 ATA create 指令的 payer（`accounts[0]`）从 vault 换成该地址，**vault 无需持有 SOL**；只匹配 ATA program 的 `Create` / `CreateIdempotent`（data 长度 ≤1），`isWritable` 保留、`isSigner` 置 true。`rentPayer` 必须是本交易的签名者（通常是 `feePayer`，也可由调用方补签）——否则返回的交易签不出来。ATA 已存在时该指令是幂等 no-op，不会重复扣租金；非法地址返回 `400 INVALID_INPUT`。未传该字段时行为与旧版完全一致。
>
> **EVM DEX 三段式（A11.8，2026-11-02，纯增量）**：`/v1/wallet/dex/{quote,build,policy}`，支持链 **1 / 56 / 8453**。
>
> - **quote**（只读）：通过 chain-rpc 网关调用 Uniswap V3 `QuoterV2.quoteExactInputSingle`（BSC 用 PancakeSwap V3 Quoter；地址须以 `AA_EVM_DEX_QUOTER_56` 显式提供，缺省返回 **503 `QUOTER_NOT_CONFIGURED`**，代码不内置猜测地址）。依次尝试 fee tier `500 / 3000 / 10000`，取 `amountOut` 最大者；`feeBps` 可限定单一 tier。返回 `{chainId,tokenIn,tokenOut,amountIn,amountOut,fee,route,quotedAt,blockNumber,expiresAt,router,quoter}`；TTL `AA_EVM_DEX_QUOTE_TTL_MS`（默认 30000ms）。
> - **build**：入参 `{quote, recipient, slippageBps?, deadlineSec?, router?, minOut?}`；默认滑点 50bps、上限 500bps，deadline 默认 300s。**approve 额度严格等于 `amountIn`（禁止无限授权）**；Uniswap SwapRouter02 用 `multicall(deadline,[exactInputSingle])`，Pancake SmartRouter 用自带 deadline 的 `exactInputSingle`；所有 calldata 由 viem `encodeFunctionData` 生成。校验收 `expiresAt` / `minOut` / 白名单 / 单笔上限。
> - **policy**：`GET/PUT` 需 admin（`AA_RELAY_API_KEY` / `AA_ADMIN_API_KEY`）。默认白名单：Ethereum `Uniswap SwapRouter02 0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45`、Base `Uniswap SwapRouter02 0x2626664c2603336E57B271c5C0b26F421741e481`（Base 官方部署；`0x68b3…` 在 Base 仅为桩代码，调用会静默成功但不执行任何交换）、BSC `PancakeSwap SmartRouter 0x13f4EA83D0bd40E75C8222255bc855a974568Dd4`；可用 `AA_EVM_DEX_ROUTERS_<chainId>` 覆盖，`AA_EVM_DEX_MAX_SLIPPAGE_BPS_<chainId>` / `AA_EVM_DEX_MAX_AMOUNT_IN_<chainId>` 设默认上限；持久化于 `aa_evm_dex_policies`。
> - **计费**：build 本身不计费；签名后经既有 `/v1/wallet/session/execute` 的 UserOp 按笔收 `AA_USEROP_FEE_WEI`（归 aa 模块，无新增计费模块）。build 响应 `billing{mode:'userop',endpoint,feeWei}` 仅提示该口径。
> - **错误码**：`QUOTE_EXPIRED` / `MIN_OUT_NOT_MET` / `ROUTER_NOT_ALLOWED` / `QUOTER_NOT_CONFIGURED` / `NATIVE_INPUT_UNSUPPORTED` / `INVALID_SLIPPAGE` / `AMOUNT_EXCEEDS_LIMIT`。
> - **第一版限制**：仅单跳 `exactInputSingle`；**原生币输入（ETH/BNB）明确拒绝并返回 `NATIVE_INPUT_UNSUPPORTED`**（需先 wrap 为 WETH/WBNB）；BSC Quoter 地址不内置。只读 RPC 复用 `AA_{ETHEREUM|BSC|BASE}_RPC_URL`（生产指向 chain-rpc 网关），网关鉴权可选 `AA_EVM_DEX_RPC_KEY` / `AA_EVM_DEX_RPC_KEY_<chainId>`。
>
> **错误信封扩展（2026-10-24，D1）**：所有 `/v1/wallet/session/*` 端点沿用 `{code, message, data?}` 信封，**不新增顶层字段**。bundler 业务拒绝（`/session/userops`、`/session/estimate`、`/session/revoke`、`/session/replace/submit` 等）在 `data` 内附机器可读分类：
>
> ```json
> { "code": "INVALID_INPUT", "message": "bundler: …", "data": { "stage": "paymaster", "reason": "ALLOWANCE_ZERO", "raw": "execution reverted: SafeERC20: insufficient allowance" } }
> ```
>
> - `stage`：`paymaster` | `account` | `bundler`（无法归类时 `bundler`）
> - `reason`（闭合枚举）：`ALLOWANCE_ZERO` / `TOKEN_BALANCE_LOW` / `PAYMASTER_EXPIRED` / `TOKEN_NOT_CONFIGURED` / `TOKEN_DISABLED` / `AA33` / `AA21` / `OTHER`
> - `raw`：上游 revert/错误文本，**截断至 ≤512 字符**（仅供排查，不要做字符串匹配）
>
> 非 bundler 业务错误不带 `data`；`/v1/bundler/:chain` 仍为 JSON-RPC 2.0 形态（错误走 `error.data`）。
>
> **`/session/execute` 估算拒绝（2026-11-19，AA-22/AA-7）**：relay 在广播前用 bundler 估 gas（会跑真实模拟）。若模拟返回 `AAxx`，**直接拒绝、不广播**（不再静默回落 escrow 或用兜底 gas 上链，避免用户为一笔注定失败的 op 付 gas）：
> - `AA31` / `AA32` / `AA33` → **402 `PAYMASTER_INSUFFICIENT`**（计费币余额不足，充值后重试；`data.aaCode` 带原始码）
> - 其他 `AAxx`（如 `AA24` 签名错误）→ **400 `EXECUTION_REJECTED`**
>
> 只有**无 AA 码**的网络/查询层错误才回落 escrow（`fallbackReason`）或用兜底 gas（`AA_FALLBACK` 口径，已由 2.05M 下调至约 1.21M）；此类情形在响应 `data` 与日志中保留完整错误链。

> **计费语义**（A-10 / OE-6，2026-10-23 口径修正）：预扣 = **每笔固定服务费**（`AA_USEROP_FEE_WEI` 默认 0.0001 OXA），**不含 gas**。gas 由账户自付（EntryPoint 扣余额/EP deposit）或 token paymaster 扣 USDC，均不进 escrow 账本；voucher 赞助计为平台营销成本。广播失败全额退款，正常路径无退差。充值：主钱包 EOA 调 `InfraXEscrow.depositFor(子账户)` 单笔 tx 代充（REQ-1）。
>
> **稳定币服务费（2026-10-24，EVM）**：`KeelTokenPaymaster` 支持 `serviceFee`（token 最小单位，0.01 USD = USDC `10000`）——在 gas 预扣之外同笔 `transferFrom` 到 `feeCollector`，智能账户无需原生币、无需额外预付。relay 侧配 `AA_TOKEN_PAYMASTER_ADDRESS` + `AA_TOKEN_PAYMASTER_SERVICE_FEE=1` 后，命中该 paymaster 的 UserOp **跳过** escrow/ledger 预扣（避免重复计费），其余请求行为不变；详见 [AA_RELAY_BILLING.md §2.1](AA_RELAY_BILLING.md)。
>
> **同步 vs 异步（2026-08-21 P1）**：`wait:true`（默认）阻塞至收据，返回 200 + `receipt`；`wait:false` 广播成功立即返回 **202 Accepted + `userOpHash`（`receipt:null`）**。两条路径计费口径一致（只收固定服务费），对账以链上 `Charged`/`Refunded` 事件为准。
>
> **退款失败重试（2026-08-21 P2-1）**：refund 自动重试 3 次指数退避（800ms/1.6s/3.2s），402（余额不足）业务错误不重试；多次失败告警（链上事件兜底补偿）。
>
> **限额（2026-08-21 P2-3）**：链上默认 perTx=1 / perDay=10 OXA（按计费账户维度，合约 `DEFAULT_PER_TX_LIMIT`/`DEFAULT_PER_DAY_LIMIT`）；单笔固定服务费 0.0001 OXA，默认限额日支撑约 10 万笔；用户级 `setChargeLimit(account, perTx, perDay)` 定制。完整文档见 [AA_RELAY_BILLING.md](AA_RELAY_BILLING.md)。

**调用样例**（2026-08-12 补）：

```bash
# UserOp 提交（AA_BSC_* 环境；deployer=gas 来源 + handleOps 发起方）
# ⚠️ 2026-10-16：示例链原为 oxachain，已随 OXA 清退改用 bsc
curl -X POST https://keel.codes/v1/wallet/session/userops \
  -H "Authorization: Bearer aa_..." -H "Content-Type: application/json" \
  -d '{"chain":"bsc","userOp":{...},"sender":"0x...","paymaster":{"sponsor":false}}'
```

> E2E：`projects/wallet/aa-relay/scripts/aa-session-e2e.ts`（env：`AA_BSC_*` + `BSC_DEPLOYER_PRIVATE_KEY`）12/12 全绿（原为 OxaChain，2026-10-16 清退后改 BSC）。

### 7.7.1 外部接入：两条通道（HTTP / SDK）

**SDK**：统一入口 `@keelcodes/sdk` **2.7.2 已发布 npm**（latest）；AA 能力（EVM session / Solana Smart Account）在 **wallet 模块**（`@keelcodes/sdk/wallet`），客户端自签 / x402 组头 / token paymaster 辅助在 **`@keelcodes/sdk/aa`**（2.3.0 起；2.7.0 起含 `buildCreateAccountTx` 用户 EOA 自付部署）。旧独立包 `@keelcodes/aa-sdk` 0.2.1 已于 **2026-10-16 退役**，新接入不要再使用。

| 通道 | 适用方 | 接入方式 |
|---|---|---|
| **A. HTTP 服务接口** | agentx / aitrader 等（仅需代执行/托管） | 调 `https://keel.codes/v1/wallet/session/*`；鉴权 Bearer key，零 SDK 依赖 |
| **B. npm SDK 直用** | 自建智能账户流程 | `npm i @keelcodes/sdk` → `@keelcodes/sdk/wallet` 构建 UserOp / Solana 指令 → 经 relay `/v1/wallet/session/userops` 或 `/v1/wallet/session/solana/submit` 上链 |

> EVM 完整接入（env 配置 + 会话轮换流程）见 **`docs/KEEL_ACTIONS.md`**（`@keelcodes/sdk` wallet 模块 `session.*`）与 `sftgroup/keel` 仓的 `packages/sdk/`；Solana 端点语义见 §7.7 上表与 [KEEL_SOLANA_SQUADS_PLAN.md](KEEL_SOLANA_SQUADS_PLAN.md)。旧 `docs/AA_SDK_QUICKSTART.md` 仅作历史契约参考（`@keelcodes/aa-sdk` 已退役）。

**HTTP 调用样例（canonical）**：

```bash
# EVM UserOp 提交
curl -X POST https://keel.codes/v1/wallet/session/userops \
  -H "Authorization: Bearer $AA_RELAY_API_KEY" -H 'Content-Type: application/json' \
  -d '{"chain":"bsc","userOp":{...},"sender":"0x..."}'

# Solana：构建未签名交易 → 客户端补签 → submit
curl -X POST https://keel.codes/v1/wallet/session/solana/account/derive \
  -H "Authorization: Bearer $AA_RELAY_API_KEY" -H 'Content-Type: application/json' \
  -d '{"chain":"solana","accountIndex":0}'
```

---

## 8. LightRAG 知识图谱（对外 canonical `/v1/data/rag/*` → ragservicer :9721 `/api/v1/*` + knowledge-injector :9113）

**功能**：LightRAG 实体-关系图谱 + 向量索引 + 关键词三路检索；多租户 namespace 隔离；知识注入。
**对外契约（UNIFY-KEYS-1，2026-12-05）**：`https://keel.codes/v1/data/rag/<path>`，鉴权 `Authorization: Bearer sk_data_*`（Keel 网关校验），`X-Tenant-ID` 选租户；`/v1/data/rag/*` 由 data-service 全量透传到 ragservicer `/api/v1/*`。公网旧前缀 `/api/rag/*` 已返回 `410 Gone`，LightRAG 租户 key `lr_*` 已全部吊销（调用 `401`）。
**直连鉴权**（内网/自建）：ragservicer 桥接 key（`RAGSERVICER_API_KEY`）或内部服务 key `rk_internal_*`；`/api/v1/health` `/api/v1/openapi.json` 豁免；admin 端点 Bearer-only（403 "Admin access required"）。管理面仅内网 `:9721`，不对外暴露。

### 7.1 ragservicer（:9721，前缀 `/api/v1/`）

| 端点 | 方法 | 功能 |
|---|---|---|
| `/api/v1/health` | GET | 健康（豁免） |
| `/api/v1/namespaces/{ns}/documents` | POST | 注入文档（异步任务） |
| `/api/v1/namespaces/{ns}/documents/batch` | POST | 批量注入 |
| `/api/v1/namespaces/{ns}/documents` | GET | 文档列表（分页） |
| `/api/v1/namespaces/{ns}/documents/{doc_id}` | GET | **单文档索引状态**（status: indexed/indexing/error/duplicate；不存在 404 `DOCUMENT_NOT_FOUND`） |
| `/api/v1/namespaces/{ns}/documents/{doc_id}` | DELETE | 删除文档 |
| `/api/v1/namespaces/{ns}/query` | POST | 图谱混合检索（entities+relations+chunks，mode: local/global/hybrid/nl/mix/naive）；返回 `sources[]`/`topScore`/`scoreSource`，`with_scores=false` 关闭分数补算 |
| `/api/v1/namespaces/{ns}/retrieve` | POST | 纯检索上下文（top_k）；来源/置信度字段同 `/query` |
| `/api/v1/namespaces/{ns}/tasks/{task_id}` | GET | 注入任务状态 + 文档实时索引状态（`index_status`: indexed/indexing/error/unknown） |
| `/api/v1/tenants` | GET/POST | 租户列表/创建（POST 幂等：新建 201 `created:true`，已存在 200 `created:false`） |
| `/api/v1/tenants/{id}` | GET/DELETE | 租户详情（含 namespaces/documents/indexed/failed 计数）/ 删除 |
| `/api/v1/tenants/{id}/keys` | GET/POST | 租户 key 签发（返回含 `id`/`prefix` 别名） |
| `/api/v1/instances` | GET | 图谱实例 |
| `/api/v1/admin/config` | GET/PUT | key 热配置（Bearer admin） |
| `/api/v1/admin/tasks` | GET | 任务队列统计（Bearer admin） |
| `/api/v1/openapi.json` | GET | OpenAPI 3.0（19 paths，豁免） |

### 7.2 knowledge-injector（:9113）

| 端点 | 方法 | 功能 |
|---|---|---|
| `/status` | GET | 服务状态 |
| `/inject/{source}` | POST | 按数据源注入图谱（19 个源） |
| `/inject/all` | POST | 全量注入 |
| `/inject/parsed` | POST | 注入已解析文档 |
| `/query` | POST | 图谱查询（namespace 参数化） |
| `/injectors` | GET | 注入器列表 |
| `/stats` / `/stats/recent` | GET | 注入统计 |
| `/admin/config` | GET/PUT | key 热配置（admin） |
| `/openapi.json` | GET | OpenAPI 3.0（10 paths，豁免） |

**调用样例**（2026-08-12 补）：

```bash
# 按数据源触发注入（source ∈ snapshot/injector 清单；内网，用 injector bridge key）
curl -X POST http://127.0.0.1:9113/inject/snapshot \
  -H "X-Service-Key: $INJECTOR_KEY" -H "Content-Type: application/json"

# 注入统计
curl http://127.0.0.1:9113/stats -H "X-Service-Key: $INJECTOR_KEY"
```

> 注：injector 无独立 SDK（2026-08-12 审核确认）——调用方可经 OpenAPI（`/openapi.json`）或 keel-mcp 的统一工具入口驱动。
>
> **出站数据源（2026-11-12）**：`DATA_SERVICE_URL` 已从失效的 `http://127.0.0.1:9112`（78.59 上无监听，data 读取一直 fail-silent 返回空）改为直连内网 `http://10.3.8.12:9112/v1/data`，免 Cloudflare 回源；实测 `sentiment_score=0.274` 恢复。
> ⚠️ 版本差异：78.59 现役代码在 base 后拼 `/snapshots`、`/bars`，因此 base 必须带 `/v1/data`；仓库 HEAD 已改成内部拼 `/v1/data/...`，**下次部署该版本时需把 base 改回 `http://10.3.8.12:9112`**。
>
> **RAG 出站（2026-11-12）**：`RAGSERVICER_URL` 原为 `http://127.0.0.1:9721`（本地实例 11-07 已迁走、端口无监听），改直连 `http://10.3.0.5:9721`；`RAGSERVICER_API_KEY` 已随 B 簇轮换为 `350e71e389f7`（与 `ML_API_KEY` 同值，2026-11-12 完成轮换：新 key 200 / 旧 `54d075bab9c5` 401，`/query` 端到端 200）。`ML_SERVICE_URL=http://10.3.8.15:9120`（25.197 内网）实测 200。

---

## 9. 端口与服务总览

| 服务 | 端口 | nginx 前缀 | SDK | MCP |
|---|---|---|---|---|
| infrax-data | 9112 | `/v1/data/*` | ✅ `@keelcodes/sdk`（data 模块） | ✅ keel-mcp data_* |
| infrax-ml-service | 9120 | — | ✅ OpenAPI 原生 | ⚠️ 经 keel-mcp data 快照（ml_predictions） |
| infrax-knowledge-injector | 9113 | — | — | — |
| keel-ragservicer | 9721 | `/v1/data/rag/*`（经 data 透传；公网 `/api/rag/*` 已 410） | ✅ lightrag-client 2.1.0（ragservicer-sdk TS 已删 2026-10-15） | ✅ STDIO 6 工具 |
| infrax-vault | 9107 | — | ✅ `@keelcodes/sdk`（wallet 模块） | ✅ keel-mcp（vault_*） |
| infrax-mpc | 9104 | — | ✅ `@keelcodes/sdk`（wallet 模块，含 MPC 专属面；旧 `@keelcodes/mpc-sdk` 已删 2026-10-17） | ✅ keel-mcp（17 工具） |
| infrax-waas | 9109 | — | ✅ `@keelcodes/sdk`（wallet 模块） | ✅ keel-mcp（wallet/payment_*，37 工具） |
| infrax-collector | 9101 | — | ✅ `@keelcodes/sdk`（data 模块，行情面） | ✅ keel-mcp（market，12 工具） |
| keel-chain-rpc（`:9131` 备机 `keel-chain-rpc-sync`） | 9130 | — | ✅ `@keelcodes/sdk`（wallet 模块 chain） | ✅ keel-mcp（10 工具） |
| infrax-payments | 9132 | — | ✅ `@keelcodes/sdk`（payment 模块） | ✅ keel-mcp（payment_* 代理） |
| infrax-aa-relay | 9131 | — | ✅ `@keelcodes/sdk`（wallet 模块 `session.*`；旧 `@keelcodes/aa-sdk` 已退役 2026-10-16） | — |
| keel-mcp（统一入口） | 3008 | `/mcp/*` | — | ✅ 146 工具（`POST /mcp/message`） |

> **遗留项**：全部清理（2026-08-12）——WAAS 统一鉴权（B-12-1）✅、SDK 补 session 方法（B-12-2）✅、market 能力已并入 keel-mcp（原 market-mcp :3013，12 工具，2026-10-17 收敛）。
