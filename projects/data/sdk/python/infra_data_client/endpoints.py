"""数据服务端点方法：Bars / Factors / Snapshots / Ticker / Symbols / ML / Graph / RAG。"""
from __future__ import annotations

from typing import Any, Optional, Union

from .utils import _to_ms


class EndpointsMixin:
    # ── Bars（K 线）───────────────────────────────────────

    def get_bars(
        self,
        symbol: str,
        timeframe: str = "1m",
        market_type: Optional[str] = None,
        start: Optional[Union[int, float]] = None,
        end: Optional[Union[int, float]] = None,
        limit: int = 500,
    ) -> Optional[dict]:
        """OHLCV + 指标 + 外部因子 K 线（服务端按 ts 升序）。

        market_type: spot | swap（None 自动判定：symbol 含 ``:`` → swap）
        start/end: 秒或毫秒均可，SDK 自动归一化为毫秒
        返回 {symbol, timeframe, market_type, count, bars:[{ts, open, high, low,
        close, volume, rsi_14, ...}]}
        """
        params = {
            "symbol": symbol,
            "timeframe": timeframe,
            "limit": limit,
        }
        if market_type is not None:
            params["market_type"] = market_type
        if start is not None:
            params["start"] = _to_ms(start)
        if end is not None:
            params["end"] = _to_ms(end)
        return self._request("GET", "/bars", params=params)

    # ── Factors ───────────────────────────────────────────

    def get_factor_catalog(self) -> Optional[list]:
        """全部可用因子目录（含 DS-13 ML 因子 category="ml"）。

        返回 [{id, name, category, type, range}, ...]（已解包 factors 列表）。
        """
        body = self._request("GET", "/factors/catalog")
        if body is None:
            return None
        return body.get("factors") if isinstance(body, dict) else body

    def _current_factors_body(
        self, symbols: Union[str, list] = "BTC", category: Optional[str] = None
    ) -> Optional[dict]:
        """`GET /factors/current` 完整响应体（含 ml_factory，FF-3.3/3.4）。"""
        if isinstance(symbols, (list, tuple)):
            symbols = ",".join(str(s) for s in symbols)
        params: dict[str, Any] = {"symbols": symbols}
        if category is not None:
            params["category"] = category
        body = self._request("GET", "/factors/current", params=params)
        return body if isinstance(body, dict) else None

    def get_current_factors(
        self,
        symbols: Union[str, list] = "BTC",
        category: Optional[str] = None,
    ) -> Optional[dict]:
        """最新因子值（实盘/AI 分析用）。

        symbols: "BTC,ETH" 或 ["BTC", "ETH"]
        category: external/sentiment/news/opportunities/heatmap/calendar/snapshot/ml 等
        返回 {SYMBOL: {fid: val}, "_complex": {...}}（裁剪了 meta/ml_factory；
        需要完整响应含因子工厂 ml_factory 时用 get_current_factors_full）
        """
        body = self._current_factors_body(symbols, category)
        if body is None:
            return None
        return body.get("factors") if "factors" in body else body

    def get_current_factors_full(
        self,
        symbols: Union[str, list] = "BTC",
        category: Optional[str] = None,
    ) -> Optional[dict]:
        """最新因子**完整响应**（与 /factors/current 原样一致，FF-3.4）。

        返回 {ts, meta, factors: {SYMBOL: {fid: val}}, ml_factory?, graph?}——
        ml_factory = {updated_at, factors: [key...], values: {SYMBOL: {key: val}},
        graph_served?, values_unavailable?}
        （因子工厂激活因子列表 + ml-service 算好的实时值，客户端直接取用免复算公式）。

        ⚠️ ml_factory.factors 与 ml_factory.values **不保证 1:1**（2026-09-22）：
        图谱因子（graph_served 里的 key）的值在 graph.values；其余取不到值的 key 见
        values_unavailable（结构性不可算）。取数顺序：ml_factory.values → graph.values
        → 顶层 factors（契约 §1.4）。
        """
        return self._current_factors_body(symbols, category)

    def get_ml_factory(self, symbols: Union[str, list] = "BTC") -> Optional[dict]:
        """因子工厂激活因子列表 + 实时值（FF-3.3/3.4，ml_factory 字段）。

        返回 {updated_at, factors: [key...], values: {SYMBOL: {key: val}},
        graph_served?, values_unavailable?} 或 None
        （fail-silent：服务不可用 / 响应无 ml_factory 时返回 None）。
        示例：mf["factors"]、mf["values"]["BTC/USDT"]["ret_1"]。

        ⚠️ factors 与 values **不保证 1:1**（2026-09-22）：graph_served 里的 key 是图谱
        因子，其值在响应的 graph.values；values_unavailable 是结构性算不出值的 key。
        """
        body = self._current_factors_body(symbols)
        if body is None:
            return None
        return body.get("ml_factory")

    def get_history_factors(
        self,
        symbol: str,
        timeframe: str = "1m",
        ids: Optional[Union[str, list]] = None,
        start: Optional[Union[int, float]] = None,
        end: Optional[Union[int, float]] = None,
        limit: int = 500,
    ) -> Optional[dict]:
        """逐 bar 因子历史（回测用，asof 对齐无未来函数）。

        symbol 需为交易对形式（如 BTC/USDT 或 BTCUSDT；裸符号如 BTC 服务端不匹配）。
        ids: "rsi_14,ma_5" 或 ["rsi_14", "ma_5"]（None = 全部）
        start/end: 秒或毫秒均可，自动归一化为毫秒
        返回 {symbol, timeframe, count, series: [{ts, <fid>: val, ...}, ...]}
        """
        if isinstance(ids, (list, tuple)):
            ids = ",".join(str(i) for i in ids)
        params: dict[str, Any] = {
            "symbol": symbol,
            "timeframe": timeframe,
            "limit": limit,
        }
        if ids is not None:
            params["ids"] = ids
        if start is not None:
            params["start"] = _to_ms(start)
        if end is not None:
            params["end"] = _to_ms(end)
        return self._request("GET", "/factors/history", params=params)

    # ── Snapshots（复杂快照）──────────────────────────────

    def get_snapshots(self, snapshot_type: Optional[str] = None) -> Optional[dict]:
        """板块快照（heatmap/calendar/crypto_prices/indices/tvl/volatility/
        us_indicators/earnings/onchain/commodities/forex_pairs/market_overview）。

        返回 {ts, snapshots: {<type>: ...}}
        """
        params = {}
        if snapshot_type is not None:
            params["type"] = snapshot_type
        return self._request("GET", "/snapshots", params=params)

    # ── Ticker（实时报价）─────────────────────────────────

    def get_ticker(
        self,
        symbol: str,
        market_type: Optional[str] = None,
        exchange_id: Optional[str] = None,
        market: Optional[str] = None,
    ) -> Optional[dict]:
        """实时报价（持仓现价/告警轮询）。

        market_type: spot | swap（None 自动判定）
        exchange_id: 默认 binance
        market: crypto/usstock/forex/futures/cnstock/hkstock
        返回 {symbol, price, change, changePercent, high, low, open,
        previousClose, ts, market_type}；无数据 404 → None（fail_silent）
        """
        params: dict[str, Any] = {"symbol": symbol}
        if market_type is not None:
            params["market_type"] = market_type
        if exchange_id is not None:
            params["exchange_id"] = exchange_id
        if market is not None:
            params["market"] = market
        return self._request("GET", "/ticker", params=params)

    # ── Symbols ───────────────────────────────────────────

    def resolve_symbol(self, symbol: str, market: str = "crypto") -> Optional[dict]:
        """符号解析：BTC → {query: "BTC", resolved: "BTCUSDT", market: "crypto"}。

        未解析 404 → None（fail_silent）。
        """
        return self._request(
            "GET", "/symbol/resolve", params={"symbol": symbol, "market": market}
        )

    def search_symbols(self, keyword: str, market: str = "crypto", limit: int = 20) -> Optional[dict]:
        """符号模糊搜索（添加自选/搜索交易对）。

        market: crypto/usstock/forex/futures/cnstock/hkstock
        返回 {keyword, symbols: [{symbol, market, market_type, exchange, active}, ...]}
        """
        return self._request(
            "GET",
            "/symbols/search",
            params={"keyword": keyword, "market": market, "limit": limit},
        )

    # ── ML 预测（快照，P2 模型）───────────────────────────

    def get_ml_predictions(
        self,
        model: str,
        symbol: str,
        start: Optional[Union[int, float]] = None,
        end: Optional[Union[int, float]] = None,
        limit: int = 500,
    ) -> Optional[dict]:
        """P2 单模型预测历史（**data 侧采集快照，优先路径**，30min 落库稳定可查）。

        model: bolt | moirai | timesfm（正则校验，其他值 422）
        symbol: BTC / BTC/USDT / EURUSD=X 等（服务端归一化，大小写不敏感）
        start/end: 秒或毫秒均可，自动归一化为毫秒
        返回 {model, symbol, count, predictions:[{generated_at, direction,
        prob_up, uncertainty, point_forecast, quantiles}, ...]}（generated_at 升序）；
        **404 = 确定不存在** → None（fail_silent）；**503 = 只读副本未就绪 / lag
        超预算** → 抛 InfraDataRetryableError（携带 `retry_after`，可退避重试，
        不受 fail_silent 影响）。

        实时性优先时请直连 ml-service `/ml/*`（缓存 miss 返回 data=null，
        需按 TTL 轮询，见 examples/ml_predictions_integration.py）。
        """
        params: dict[str, Any] = {"model": model, "symbol": symbol, "limit": limit}
        if start is not None:
            params["start"] = _to_ms(start)
        if end is not None:
            params["end"] = _to_ms(end)
        return self._request("GET", "/predictions", params=params)

    # ── RAG 语义图谱（Graph，GF-3 / REQ-G1 / REQ-G2 / REQ-G2.1 / REQ-G2.5）──
    # data-service 内聚 ragservicer/ml-service 服务 key 透传，B 端仅需 data-service
    # 统一 dx_* key（无需再持有 rag 系 key）。性能优化（2026-08-24，P0+P1）：
    #   - /factors/graph 服务端并行 fan-out + 多槽缓存（TTL 3600s，上限 32 组）
    #   - 单飞防击穿；部分符号失败降级返回成功子集
    #   - ragservicer 启动预热常用 symbol 因子缓存（10 币种，进程缓存 1h）

    def get_graph_factors(
        self,
        symbols: Union[str, list] = "BTC",
    ) -> Optional[dict]:
        """语义图谱因子（`GET /factors/graph`，GF-3 统一入口，0.4.0）。

        symbols: `"BTC,ETH"` 或 `["BTC", "ETH"]`（逗号顺序无关，服务端按集合
        键控缓存：`BTC,ETH` ≡ `ETH,BTC`）。
        返回 `{ts, meta: {source, status, catalog?, updated_at?, warning?},
        factors: {SYMBOL: {factor_key: value}}}`。
        - `meta.status`: `"ready"` 数据就绪；`"building"` 未就绪（生成中/上游
          不可用，客户端可退避重试）
        - fail-silent：上游不可用 → `factors` 空 dict + `meta.warning`
        """
        if isinstance(symbols, (list, tuple)):
            symbols = ",".join(str(s) for s in symbols)
        return self._request("GET", "/factors/graph", params={"symbols": symbols})

    def get_graph_edges(
        self,
        symbols: Optional[Union[str, list]] = None,
        limit: int = 300,
    ) -> Optional[dict]:
        """相关性图边表（`GET /factors/graph/edges`，REQ-G1，0.4.0）。

        symbols 为空 = 全图；非空 = 指定标的子图。limit 1~1000（默认 300）。
        返回 `{ts, meta: {source, window, min_abs_corr, status, job_id?,
        updated_at?, warning?}, nodes: [], edges: []}`。
        - `meta.status`: `"ready"` 就绪；`"building"` ml-service 后台构建中
          （带 `meta.job_id`，客户端轮询重试）
        """
        params: dict[str, Any] = {"limit": limit}
        if symbols is not None:
            if isinstance(symbols, (list, tuple)):
                symbols = ",".join(str(s) for s in symbols)
            params["symbols"] = symbols
        return self._request("GET", "/factors/graph/edges", params=params)

    def get_graph_entities(
        self,
        symbol: str = "",
        namespace: str = "market",
        limit: int = 200,
    ) -> Optional[dict]:
        """力导向图节点/边（`GET /factors/graph/entities`，REQ-G2.1，0.4.0）。

        symbol 为空 = top-N 全图；非空 = 该实体一跳子图。
        namespace: `market`（金融主空间，默认）| `onchain` | `default`。
        limit 1~500（默认 200）。
        返回 `{ts, meta: {source, namespace, status, warning?}, nodes: [], edges: []}`。
        """
        return self._request(
            "GET",
            "/factors/graph/entities",
            params={"symbol": symbol, "namespace": namespace, "limit": limit},
        )

    def get_graph_history(
        self,
        symbols: Optional[Union[str, list]] = None,
        days: int = 90,
    ) -> Optional[dict]:
        """gf_* 日频历史（`GET /factors/graph/history`，REQ-G2.5 回测数据面，0.4.0）。

        symbols 为空 = 全部；days 1~365（默认 90）。历史自 2026-08-18 起累积。
        返回 `{ts, meta: {source, days, status, warning?},
        series: {SYM: {factor_key: [[ts_ms, val], ...]}}}`。
        """
        params: dict[str, Any] = {"days": days}
        if symbols is not None:
            if isinstance(symbols, (list, tuple)):
                symbols = ",".join(str(s) for s in symbols)
            params["symbols"] = symbols
        return self._request("GET", "/factors/graph/history", params=params)

    def rag_retrieve(
        self,
        query: str,
        namespaces: Optional[list] = None,
        top_k: int = 10,
    ) -> Optional[dict]:
        """只读 RAG 检索（`POST /rag/retrieve`，REQ-G2，0.4.0）。

        query: 检索语句（必填）；namespaces: `["market","onchain"]`（None = 全部
        允许）；top_k: 每 namespace 返回片段数。
        返回 `{ts, meta: {source, namespaces, top_k, warning?},
        results: [{namespace, context, top_k, mode}]}`。
        fail-silent：ragservicer 不可用 / 无结果 → `results` 空 + `meta.warning`。
        """
        payload: dict[str, Any] = {"query": query}
        if namespaces is not None:
            payload["namespaces"] = list(namespaces)
        if top_k is not None:
            payload["top_k"] = top_k
        return self._request("POST", "/rag/retrieve", json=payload)

    # ── Policy / Stats / Health ───────────────────────────

    def get_broker_market_policy(self) -> Optional[dict]:
        """券商市场策略：{crypto: {exchanges: [...], default: "Binance"}}。"""
        return self._request("GET", "/policy/broker-market")

    def get_stats(self) -> Optional[dict]:
        """数据库统计：{kline_rows, snapshot_rows, symbols, time_start, time_end}。"""
        return self._request("GET", "/stats")

    def health(self) -> Optional[dict]:
        """健康检查（免鉴权，根路径 /health，不拼 /v1/data 前缀）。"""
        return self._request("GET", "/health", no_prefix=True)
