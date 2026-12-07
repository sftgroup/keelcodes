# Keel 平台整体集成文档

> 最后更新：2026-10-24 | 适用版本：SDK `@keelcodes/sdk@2.5.0` · data v1.0.0 · ragservicer 2.0.0 · hub-index MCP 1.0.1
> 本文是**平台总览**文档，面向接入 Keel 能力的各项目方（金融量化平台、服务平台等）。
> 各微服务单独文档：**[数据服务使用文档](INTEGRATION_DATA_SERVICE.md)** · **[LightRAG 知识库使用文档](INTEGRATION_LIGHTRAG.md)**

---

## 1. 平台能力全景

Keel 目前对外提供两大能力集群，均可通过 **REST API / MCP / SDK** 三种方式接入：

```
                 ┌─────────────────────────────────────────────────────────┐
                 │                     Keel 平台（172）                      │
                 │                                                         │
  金融量化平台 ──▶ │  data :9112        行情/因子/快照/符号/ML 预测           │
  (行情·因子·回测) │  hub-index :3008   MCP Hub（13 工具，AI Agent 入口）      │
                 │                                                         │
  服务平台 ──────▶ │  ragservicer :9721  LightRAG 知识库（向量+图谱+关键词）    │
  (资料存储·检索)  │  knowledge-injector :9113  21 类数据源自动注入             │
                 └─────────────────────────────────────────────────────────┘
                 ┌─────────────────────────────────────────────────────────┐
                 │  ml-service :9120（独立服务器 43.156.25.197，可选）         │
                 │  LightGBM / FinBERT / Kronos 推理                         │
                 └─────────────────────────────────────────────────────────┘
```

| 能力 | 服务（端口） | 适合谁 |
|---|---|---|
| 统一市场数据（K线/实时行情/因子/快照/符号/ML预测） | data（:9112） | 金融量化平台、行情系统 |
| 知识库（资料存储 + 语义检索 + 知识图谱） | ragservicer（:9721） | 服务平台、文档系统、投研助手 |
| 数据自动注入知识库 | knowledge-injector（:9113） | 使用 ragservicer 且需要自动更新的场景 |
| AI Agent 直接调用（MCP） | hub-index（:3008） | 让 Claude/Agent 直接查行情、查知识库 |

---

## 2. 接入方式总览

| 方式 | 协议 | 适用场景 | 说明 |
|---|---|---|---|
| **REST API** | HTTP JSON | 后端服务集成 | 最通用，本文 + 微服务文档含全端点 |
| **MCP** | JSON-RPC (Streamable HTTP) | AI Agent / 客户端直连 | 统一入口 `/mcp/message`，13 个工具 |
| **JS SDK** | TypeScript | Node.js / 前端 | npm 包 `@keelcodes/sdk`（data 模块，见 [KEEL_ACTIONS.md](KEEL_ACTIONS.md)） |
| **Python SDK** | Python | 数据科学 / 知识库脚本 | `lightrag-client`（ragservicer 专用） |

### 2.1 发布物清单

| 发布物 | 版本 | 获取方式 | 状态 |
|---|---|---|---|
| `@keelcodes/sdk`（JS SDK，含 wallet/payment/data/account 与 `/aa`） | 2.5.0 | `npm i @keelcodes/sdk` | ✅ 已发布（npm `latest`） |
| `@keelcodes/payments`（自托管支付引擎） | 0.3.1 | `npm i @keelcodes/payments` | ✅ 已发布 |
| `lightrag-client`（Python SDK） | 2.0.0 | `pip install lightrag-client==2.0.0` | ✅ PyPI 已发布（2026-08-11） |
| hub-index MCP server | 1.0.0 | 远程端点 `https://keel.codes/mcp/message` | ✅ 运行中 |
| 服务 OpenAPI | — | 各服务 `/openapi.json` | ✅ 在线 |

---

## 3. 统一入口与鉴权

### 3.1 外部访问地址（nginx 统一前缀）

| 服务 | 内网地址 | 外网地址（HTTPS） | 前缀剥离规则 |
|---|---|---|---|
| data | `http://127.0.0.1:9112` | `https://keel.codes/v1/data` | `/v1/data/bars` → `/bars` |
| RAG（经 data 透传 ragservicer） | `http://127.0.0.1:9721` | `https://keel.codes/v1/data/rag` | `/v1/data/rag/*` → ragservicer；**需 `Authorization: Bearer sk_data_*`** |
| knowledge-injector | `http://127.0.0.1:9113` | —（内部服务，不对外暴露） | 仅内网访问 |
| hub-index MCP | `http://127.0.0.1:3008` | `https://keel.codes/mcp/message` | 不变 |

> 本文示例统一使用 `https://keel.codes`（唯一对外域名）。
>
> ⚠️ **域名状态（2026-11-21）**：旧域名（主域及其 `rpc-gw` / `sk` 子域）已全部退役并返回 `410`，不做兼容。
> ⚠️ **UNIFY-KEYS-1（2026-12-05）**：旧 key（`dx_` 数据 key、`lr_` LightRAG 租户 key、`mx_` MCP key）已统一为账户中心签发的 `sk_<module>_*`；公网 `/api/rag/*` 已下线返回 `410`，RAG 统一走 `https://keel.codes/v1/data/rag/*` + `sk_data_*`。
> 域名异常时可直连入口机兜底：`curl -k -H 'Host: keel.codes' https://43.133.37.108/...`。
> 健康检查：data 面走内网 `127.0.0.1:9112/health` 或 `GET https://keel.codes/v1/data/health`；MCP `GET /mcp/health`。`/api/rag/*` 与 `/api/data/*` 均已退役（`410`）。
> knowledge-injector（:9113）与 ml-service（:9120）为内部服务，不对外暴露。

### 3.2 统一鉴权契约（所有服务一致）

携带方式**三选一**，任一匹配即通过：

```
Authorization: Bearer <key>
X-API-Key: <key>
X-Service-Key: <key>      # 服务间调用约定
```

失败响应统一为 `401 {"detail":"unauthorized"}`（禁用 `403`、超限 `429`）。

### 3.3 key 类型一览（UNIFY-KEYS-1 后）

| key 类型 | 前缀 | 作用域 | 获取方式 |
|---|---|---|---|
| 平台 bridge key | 自定义 | 全平台内部服务联动（injector/ml 等） | Keel 内部配置，不对外签发 |
| 只读监控 key | 自定义 | 仅 GET/HEAD/OPTIONS | Keel 内部配置 |
| **统一模块 key** | `sk_<module>_*` | 按模块：`payment` / `wallet` / `data` / `account` / `rpc` | 账户中心 `Account → API Keys` 钱包签名自助签发（`POST /v1/account/apikey`） |
| MCP 入站 key | `mx_` | 仅 `/mcp/message`（AI Agent / MCP 客户端） | 与 `sk_*` 独立，由平台签发/管理 |
| ~~LightRAG 租户 key `lr_`~~ | `lr_` | 已退役（调用 401） | — |
| 数据原生 key `dx_` | `dx_` | data 服务直连/内部（公网网关已不接受） | 对外请改用 `sk_data_*` |

> - data 面（含 RAG）用 `sk_data_*`，调用头 `Authorization: Bearer sk_data_*`。
> - WAAS `/v1/account/*` 用 `sk_account_*`（租户全权），调用头 `x-api-key: sk_account_*`。
> - chain-rpc 推荐 `sk_rpc_*`（`module=rpc`），或沿用 `cr_` 原生 key。
> - 同一把 `sk_` key 只对签发模块生效，跨模块调用返回 `403`。

### 3.4 开通流程（项目方）

```
项目方 owner 钱包 ──▶ 控制台 Account → API Keys（钱包签名登录）
        │
        ├─ 数据/量化：签发 module=data → 拿 sk_data_* → 调用 /v1/data/*（含 /v1/data/rag/*）
        │
        ├─ WAAS：签发 module=account → 拿 sk_account_* → 调用 /v1/account/*
        │
        └─ Chain RPC：签发 module=rpc → 拿 sk_rpc_* → 调用 rpc.keel.codes
```

> RAG 不再单独开通/建租户/签发 `lr_`；直接复用 `sk_data_*` 访问 `/v1/data/rag/*`。

### 3.5 管理端（admin 面板）

旧 admin 面板 **API Keys** 页用于管理 `dx_` / `mx_` / `lr_` 三类 key 的能力已随 UNIFY-KEYS-1 退役；新的对外 key 统一在控制台账户中心按模块自助签发。admin 面板仅保留内网运维用途（数据源配置、注入触发、ragservicer 管理端点等，均需内部 `ADMIN_API_KEY`，不对外）。

---

## 4. 通用接入步骤

### 4.1 申请 key

在控制台账户中心用 owner 钱包签名登录，按用途签发对应模块 key（`sk_data_*` / `sk_account_*` / `sk_rpc_*` 等）。**明文 key 只在首次签发/轮换时返回一次，请立即保存**。

### 4.2 配置环境变量（以 Node.js / 量化平台为例）

```bash
# 数据服务（金融量化平台）
export INFRAX_DATA_URL="https://keel.codes/v1/data"
export INFRAX_DATA_KEY="sk_data_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"

# RAG（复用 data 模块 key，走 data 透传）
export INFRAX_RAG_URL="https://keel.codes/v1/data/rag"
export INFRAX_RAG_KEY="sk_data_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
```

> `INFRAX_*` 为历史环境变量名，保持不变；示例 URL 中的 `keel.codes` 为统一入口。

### 4.3 数据面调用（三种方式等价）

```bash
# REST 示例（data 服务拉 BTC 日线）
curl -H "Authorization: Bearer sk_data_xxx" \
  "https://keel.codes/v1/data/bars?symbol=BTC/USDT&timeframe=1d&limit=10"

# REST 示例（RAG 检索，canonical 路径）
curl -H "Authorization: Bearer sk_data_xxx" -X POST \
  "https://keel.codes/v1/data/rag/retrieve" \
  -H "Content-Type: application/json" \
  -d '{"query":"比特币走势","namespaces":["market"],"top_k":10}'
```

---

## 5. 场景一：金融量化平台接入（data 服务）

> 详细端点与样例见 [数据服务使用文档](INTEGRATION_DATA_SERVICE.md)。

量化平台典型用法：拉 K 线做回测、取实时行情盯盘、取因子（宏观/情绪/链上）作为模型输入、用 MCP 让 AI 助理查行情。

### 5.1 JS SDK 样例（npm 已发布）

```bash
npm i @keelcodes/sdk@2.5.0
```

```ts
import { Keel } from "@keelcodes/sdk";

const keel = new Keel({
  baseUrl: "https://keel.codes",
  apiKey: "你的 key",
});

// ① 拉 K 线（回测）
const bars = await keel.data.bars({ symbol: "BTC/USDT", timeframe: "1h", limit: 500 });

// ② 批量实时行情：一次取多标的，失败进 missing
const batch = await keel.data.tickers({ symbols: ["BTC/USDT", "ETH/USDT", "SOL/USDT"], marketType: "swap" });

// ③ 因子（模型输入）
const factors = await keel.data.factors({ symbols: "BTC", category: "external" });
```

> `data` 模块完整动作面（`bars` / `tickers` / `factors` / `graph` / `predictions` / `events` / `rag`）见 [KEEL_ACTIONS.md](KEEL_ACTIONS.md)。

### 5.2 MCP 接入（AI Agent）

```json
{
  "mcpServers": {
    "keel-hub": {
      "url": "https://keel.codes/mcp/message",
      "headers": { "X-API-Key": "mx_xxx" }
    }
  }
}
```

> MCP 端点自 v1.0.1 起**入站强制鉴权**：需携带 `mx_` MCP 专用 key（或平台 bridge key），携带方式同 §3.2 三选一；`/mcp/health` 免鉴权。无 key / 无效 key 返回 `401`。

13 个工具：`data_bars` / `data_ticker` / `data_factors` / `data_factors_history` / `data_snapshots` / `data_symbols` / `data_symbol_search` / `data_symbol_resolve` / `data_broker_policy` / `data_stats` / `ml_predictions` / `injector_trigger` / `rag_query`。

示例对话：「查一下 BTC 最近 24 小时 1h K 线」→ `data_bars(symbol="BTC/USDT", timeframe="1h", limit=24)`。

### 5.3 端到端最小流程

```bash
# 1) 确认健康（canonical 见 §5.4）
curl -s https://keel.codes/v1/data/health

# 2) 拉数据（Bearer sk_data_*）
curl -H "Authorization: Bearer sk_data_xxx" \
  "https://keel.codes/v1/data/bars?symbol=BTC/USDT&timeframe=1d&limit=5"

# 3) 用量监控：管理员可查看 request_count / last_used_at，随时限流/吊销
```

### 5.4 图谱与 RAG 知识增强打包接入（sk_data_* 单 key）

> **通用方案**：图谱数值因子、力导向图可视化、语义检索、相关性图、图谱历史——**全部打包进金融数据服务套餐**，B 端只需一把 `sk_data_*` key，无需另持 RAG 专用 key（适用 arbitrage / aitrader / aihunter-saas / aiservicer 等全部量化平台）。
>
> 统一前缀 `https://keel.codes/v1/data/`（唯一入口，canonical 即此路径），鉴权 `Authorization: Bearer sk_data_*`。

| 用途 | 端点 | 说明 |
|---|---|---|
| 图谱数值因子（多币种） | `GET /factors/current?symbols=BTC,ETH,...` | **symbols 必须显式传参**（默认仅 BTC）；每 symbol 18 项 `gf_*`，覆盖市值前 150 标的 |
| 力导向图可视化 | `GET /factors/graph/entities?symbol=&namespace=market&limit=` | symbol 非空=该实体一跳子图；空=全图 top-N by PageRank；**namespace 默认 market**（onchain/default 可选）；节点含 `name_en`（REQ-G8：中文实体英文名，未命中 null，英文界面免混排） |
| 语义检索知识增强 | `POST /rag/retrieve` | body `{"query","namespaces":["market","onchain"],"top_k":10}` → 各 namespace context 片段（自带 LLM 组装答案） |
| 语义图谱 8 因子 | `GET /factors/graph?symbols=` | ragservicer 知识图谱因子（graph_entity_count 等），`meta.catalog` 附定义 |
| 相关性图边 | `GET /factors/graph/edges?symbols=&limit=300` | GX-2 口径：60 日 \|ρ\|≥0.6 + community/pagerank（与 gf_* 同快照）；**REQ-G9：仅真实 corr 边**——`corr` 带符号 ρ∈[-1,1]、`abs_corr`=\|ρ\|、按 abs_corr 降序，非 corr 图层边不再输出 |
| 图谱因子历史（回测） | `GET /factors/graph/history?symbols=&days=` | 自然日归一化 asof 语义；历史自 2026-08-18 累积 |

**调用示例**：

```bash
# 力导向图：BTC 一跳子图（ECharts 直接消费）
curl -H "Authorization: Bearer sk_data_xxx" \
  "https://keel.codes/v1/data/factors/graph/entities?symbol=BTC&namespace=market"

# 语义检索：快速分析知识增强（canonical：与 /v1/data/* 同前缀，sk_data_* 鉴权）
curl -H "Authorization: Bearer sk_data_xxx" -X POST \
  "https://keel.codes/v1/data/rag/retrieve" \
  -H "Content-Type: application/json" \
  -d '{"query":"BTC 近期链上资金流与市场情绪","namespaces":["market","onchain"],"top_k":10}'
```

**RAG 统一口径（重要）**：对外 RAG canonical 为 `https://keel.codes/v1/data/rag/*`，鉴权 `Authorization: Bearer sk_data_*`；旧前缀 `https://keel.codes/api/rag/api/v1/` 与 LightRAG 租户 key `lr_*` 已于 2026-12-05 退役（`/api/rag/*` 返回 `410`，`lr_` 调用 `401`）。量化平台全程持 `sk_data_*` 即可同时访问金融图谱数据与 RAG 检索。

**注意事项**：
- `graph/entities` 若直接访问 ragservicer（不经 data-service），`namespace` 必须显式传 `market`/`onchain`（默认 `default` 无图数据 → 503）；data-service 透传端点已默认 `market`，无此坑。
- ml 因子（bolt/moirai/timesfm）已恢复日更，`meta.age_ms` 以模型 `generated_at` 计，过期过滤阈值建议 30min。
- 全部端点 fail-silent：上游不可用返回空数据 + `meta.warning`，不阻塞业务。

---

## 6. 场景二：服务平台接入（LightRAG 知识库）

> 详细开通流程与全部端点见 [LightRAG 知识库使用文档](INTEGRATION_LIGHTRAG.md)。

服务平台需求：**把资料（产品文档、策略说明、研究报告等）存放起来，支持自然语言语义检索**。LightRAG 会自动抽取实体构建知识图谱，支持 local（局部）/ global（全局）/ hybrid / mix 检索。

### 6.1 开通（无需单独申请）

RAG 已并入 data 模块：**不再单独创建租户或签发 `lr_` key**，直接使用 `sk_data_*` 访问 canonical 路径 `https://keel.codes/v1/data/rag/*`。命名空间（namespace）按首次访问隐式创建。旧的 `POST /v1/data/lightrag/{plans,subscribe,provision,keys}` 已退役（`410`）。

```bash
# 写入一条资料（Bearer sk_data_*；namespace=docs 首次访问自动创建）
curl -X POST https://keel.codes/v1/data/rag/namespaces/docs/documents \
  -H "Authorization: Bearer sk_data_xxx" -H "Content-Type: application/json" \
  -d '{"text":"2026-08-06 平台服务条款 v3 更新……","doc_id":"doc-001","async":false}'
```

### 6.2 写入与检索（REST / Python）

```bash
# ① 写入资料（可批量，doc_id 幂等，重复写入自动覆盖）
curl -X POST https://keel.codes/v1/data/rag/namespaces/docs/documents/batch \
  -H "Authorization: Bearer sk_data_xxx" -H "Content-Type: application/json" \
  -d '{"documents":[{"text":"手续费说明：挂单 0.02%，吃单 0.05%","doc_id":"doc-002"},{"text":"API 限流：默认 100 次/分钟","doc_id":"doc-003"}]}'

# ② 语义检索（hybrid 混合检索最常用）
curl -X POST https://keel.codes/v1/data/rag/namespaces/docs/query \
  -H "Authorization: Bearer sk_data_xxx" -H "Content-Type: application/json" \
  -d '{"query":"手续费是多少","mode":"hybrid"}'

# ③ 纯上下文检索（Top-K，不生成答案）
curl -X POST https://keel.codes/v1/data/rag/namespaces/docs/retrieve \
  -H "Authorization: Bearer sk_data_xxx" -H "Content-Type: application/json" \
  -d '{"query":"API 限流","top_k":5}'

# ④ 文档管理
curl "https://keel.codes/v1/data/rag/namespaces/docs/documents?page=1&limit=20" \
  -H "Authorization: Bearer sk_data_xxx"
curl -X DELETE https://keel.codes/v1/data/rag/namespaces/docs/documents/doc-001 \
  -H "Authorization: Bearer sk_data_xxx"
```

> 旧 Python SDK `lightrag-client` 使用 `base_url=/api/rag` + `lr_` key 的方式已不可用；如需复用该 SDK，请将 base_url 指向 `https://keel.codes/v1/data/rag`、api_key 换成 `sk_data_*`，并确认其请求路径不带额外 `/api/v1` 前缀。

### 6.3 自动注入（可选）

knowledge-injector 每 6 小时自动把 21 类数据源（宏观、情绪、链上、OKX 行情等）注入知识库的 `market` 命名空间，也可手动触发：

```bash
# 内网触发（injector 不对外暴露）
curl -X POST http://127.0.0.1:9113/inject \
  -H "X-API-Key: <bridge key>" -H "Content-Type: application/json" \
  -d '{"namespace":"market","sources":["macro","sentiment","onchain"]}'
```

> 注意：自动注入使用平台内部 bridge key；项目方 `sk_data_*` 仅访问 `/v1/data/rag/*`，不触发注入器。

---

## 7. 常见问题

| 问题 | 处理 |
|---|---|
| 外网地址 502 / 连不上 | 统一走 `https://keel.codes`（唯一域名；旧域名已于 2026-11-21 退役返回 410）。内网验证用 `curl -sk -H 'Host: keel.codes' https://127.0.0.1/...` |
| 返回 `401 {"detail":"unauthorized"}` | key 缺失/非法/已吊销；检查 header 名与值 |
| 返回 `403 API key disabled` | key 被管理员禁用（数据服务） |
| 返回 `429 Rate limit exceeded` | 超出该 key 的 RPM 限流，联系管理员调高或稍后重试 |
| 需要更多命名空间/租户 | 联系管理员创建（ragservicer 命名空间按首次访问隐式创建） |
| 图谱可视化 / 语义检索需要单独的 RAG key 吗？ | **不需要**：全部走 `sk_data_*`（见 §5.4）。力导向图 `GET /v1/data/factors/graph/entities`、语义检索 `POST /v1/data/rag/retrieve` 均用 `Authorization: Bearer sk_data_*`。旧 `lr_` key 已退役（`401`） |
| `graph/entities` 直接访问 ragservicer 返回 503？ | 未显式传 `namespace`（默认 `default` 无图数据）。加 `&namespace=market`（或 `onchain`）；推荐走 data-service 透传端点 `GET /v1/data/factors/graph/entities`（已默认 market） |
| ragservicer 公网前缀是 `/api/rag/api/v1/` 还是 `/v1/data/rag/`？ | 公网 canonical 为 **`/v1/data/rag/`**（`Bearer sk_data_*`）。`/api/rag/*` 已于 2026-12-05 退役返回 `410` |

---

## 8. 相关文档

| 文档 | 内容 |
|---|---|
| [INTEGRATION_DATA_SERVICE.md](INTEGRATION_DATA_SERVICE.md) | data 服务 REST 端点全表 + SDK 样例 + MCP 配置 |
| [INTEGRATION_LIGHTRAG.md](INTEGRATION_LIGHTRAG.md) | ragservicer/injector 开通、写入、检索、注入 |
| [DATA_SERVICE_CATALOG.md](DATA_SERVICE_CATALOG.md) | 行情/因子/ML/graph 数据目录（§6.5 图谱与 RAG 统一端点） |
| [services/ml-graph-factors.md](services/ml-graph-factors.md) | 图谱因子引擎（gf_\* 18 因子 / GX-1~3） |
| [infrax_tasklist.md](archive/tasklists/infrax_tasklist.md) | 数据栈部署与运维（内部） |
| [API_ACCESS.md](API_ACCESS.md) | 区块链服务栈（WAAS/Vault/MPC/DC/Payment/Session Key）接入 |
