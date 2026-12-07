# Keel Data 模块边界（M-C）

> 关联：[INFRAX_REFACTOR_BLUEPRINT.md](./INFRAX_REFACTOR_BLUEPRINT.md)、[FEATURE_INVENTORY.md](./FEATURE_INVENTORY.md)、[KEEL_TASKS.md](archive/tasklists/KEEL_TASKS.md)、[KEEL_WALLET_MODULE.md](./KEEL_WALLET_MODULE.md)
> 任务基线：T2.5「data 内部收敛」——确立 data 模块的服务清单、动作映射、职责与依赖方向；T2b.6「data 物理归并」——collector/dc/ml-service/ragservicer 移入 `projects/data/`（data 服务自身保持顶层）。

---

## 1. 定位

- **对外模块**：`data`（4 大对外模块之一）
- **对内能力域**：`M-C 数据与智能`（C 域）+ `ragservicer`（RAG 检索基础设施，归入 `data.rag`）
- **对外动作（7 个）**：`bars` / `tickers` / `factors` / `graph` / `predictions` / `events` / `rag`

> 外部只认 7 个动作动词；具体由哪个服务实现（collector / dc / data / ml-service / ragservicer）对调用方隐藏。

---

## 2. 服务清单（data 模块内部）

| 服务 | 项目目录 | 端口 | 技术栈 | 职责 | 归入动作 |
|---|---|---|---|---|---|
| **collector**（C1 行情采集） | `projects/data/collector/` | 9101 | Node | 全链块扫描 + 行情采集（price/candles/trades/token-info）+ MemPump + 市场订阅计费 | bars/tickers（数据源） |
| **dc**（C2 数据中心事件流） | `projects/data/dc/` | 9102 | Node | 事件流查询（分页）、event-categories / stats / raw-receipt、订阅/用量 | events |
| **data**（C3 数据服务） | `projects/data/` | 9112 | Python | K线 `bars`、实时 `tickers`、`factors`、`graph` | bars/tickers/factors/graph/rag |
| **ml-service**（C4 ML 推理） | `projects/data/ml-service/` | 9120 | Python | moirai/timesfm/bolt/sentiment/volatility/consensus 模型 + 因子工厂 | predictions |
| **ragservicer**（RAG 检索） | `projects/data/ragservicer/` | 9721 | Python | LightRAG 知识检索（多租户 + SDK + MCP） | rag（内部，经 data 透出） |

> `ragservicer` 为检索基础设施，**不直接对外暴露**，经 data 服务的 `/rag` 透出。

---

## 3. 对外动作 → 内部路由映射

| 动作 | 外部任务 | 内部服务（隐藏） | 端口 |
|---|---|---|---|
| `bars(...)` / `tickers(...)` | 取 K线/行情 | collector（采集）+ data（服务） | 9101 + 9112 |
| `factors(...)` / `graph(...)` | 取因子/图谱 | data | 9112 |
| `predictions(...)` | 取 ML 预测 | ml-service | 9120 |
| `events(...)` | 取事件流 | dc | 9102 |
| `rag(...)` | 取知识检索 | data（透出）→ ragservicer | 9112 → 9721 |

---

## 4. 网关映射（`projects/web/server.js`，对外 `/v1/data/*`）

| 对外端点 | 后端服务 | 端口 | 后端挂载（canonical） |
|---|---|---|---|
| `/v1/data/events` | dc | 9102 | `/v1/data/events` |
| `/v1/data/bars` | data | 9112 | `/v1/data/bars` |
| `/v1/data/tickers` | data | 9112 | `/v1/data/tickers` |
| `/v1/data/factors` | data | 9112 | `/v1/data/factors` |
| `/v1/data/factors/graph` | data | 9112 | `/v1/data/factors/graph` |
| `/v1/data/predictions` | data | 9112 | `/v1/data/predictions` |
| `/v1/data/rag` | data | 9112 | `/v1/data/rag`（透出 ragservicer :9721） |
| `/v1/data` | data | 9112 | `/v1/data` |

> T1.2（2026-10-16）：后端服务已**原生挂载** canonical `/v1/data/*`，网关直连不改写；旧内部前缀（`/api/v2/data/*`、无前缀 `/bars|/tickers|/factors|/graph|/ml|/rag`）已随服务侧别名撤除。权威映射见 [KEEL_ENDPOINTS.md](./KEEL_ENDPOINTS.md)。

---

## 5. 依赖方向（单向，无环）

```
dc（:9102）→ collector（读 infrax_collector 库的 events）

data（:9112）→ ml-service（采集器周期拉取 ML 预测快照落库）
data（:9112）→ ragservicer（持 admin key，LightRAG 门户/租户开通透出）

ml-service / knowledge-injector → ragservicer（信号文本化后注入 RAG 图谱）
```

- collector 是链上事件/行情采集入口，dc 消费其产物、不回写。
- data 有自己的行情/因子采集线程（`app/collectors/`），并周期拉取 ml-service 预测快照；不直接依赖 collector。
- ragservicer 仅被 data / ml-service（经 knowledge-injector）调用，不对外暴露端口。
- 订阅计费：dc / collector（Node）走 `shared/billing-client`（T2.1）；data / ml-service / ragservicer（Python）走各自 `app_auth` / `rag_grants`。

---

## 6. 不造轮子边界

| 能力 | 采用 | 说明 |
|---|---|---|
| 时序存储 | TimescaleDB hypertable（现成） | collector events / binance_futures_prices |
| ML 模型 | moirai / timesfm / bolt / sentiment / volatility / consensus（开源现成） | ml-service 推理 |
| RAG 检索 | LightRAG（现成） | ragservicer |
| 无自建底层算法 | — | data 模块不造底层模型/存储轮子 |

---

## 7. SDK 归属

- 对外统一入口：`@keelcodes/sdk/data`（T1.11 已建，subpath exports）。
- 历史按服务拆分的 SDK（`data-sdk` / `dc-sdk` / `market-sdk`）为遗留形态，逐步收敛进 `@keelcodes/sdk/data`；`ragservicer/sdk` 的 **TS 包已删（2026-10-15，S3）**，`sdk/python/`（PyPI `lightrag-client`）保留。

---

## 8. 验收口径

- **紧凑**：对外 1 入口（`@keelcodes/sdk/data`）+ 1 baseUrl + 按订阅 data key。
- **坚固**：行情/事件单一采集入口（collector）；RAG 单一入口（data.rag）。
- **可维护**：5 服务边界清晰、依赖单向（collector → 下游，无环）。
