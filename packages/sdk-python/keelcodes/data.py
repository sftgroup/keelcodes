"""data 模块 — 取行情/K线/因子/预测/事件/知识。"""

from ._http import HttpClient


class DataAPI:
    def __init__(self, http: HttpClient):
        self._http = http

    def bars(self, symbol: str, timeframe: str = None, market_type: str = None,
             start: int = None, end: int = None, limit: int = None) -> dict:
        q = f"symbol={symbol}"
        if timeframe:
            q += f"&timeframe={timeframe}"
        if market_type:
            q += f"&market_type={market_type}"
        if start is not None:
            q += f"&start={start}"
        if end is not None:
            q += f"&end={end}"
        if limit is not None:
            q += f"&limit={limit}"
        return self._http.get(f"/v1/data/bars?{q}")

    def tickers(self, symbols, market_type: str = None) -> dict:
        syms = ",".join(symbols) if isinstance(symbols, (list, tuple)) else symbols
        q = f"symbols={syms}"
        if market_type:
            q += f"&market_type={market_type}"
        return self._http.get(f"/v1/data/tickers?{q}")

    def factors(self, symbols: str = None, category: str = None) -> dict:
        parts = []
        if symbols:
            parts.append(f"symbols={symbols}")
        if category:
            parts.append(f"category={category}")
        q = "&".join(parts)
        return self._http.get("/v1/data/factors" + (f"?{q}" if q else ""))

    def graph(self, symbol: str = None, entity: str = None) -> dict:
        parts = []
        if symbol:
            parts.append(f"symbol={symbol}")
        if entity:
            parts.append(f"entity={entity}")
        q = "&".join(parts)
        return self._http.get("/v1/data/factors/graph" + (f"?{q}" if q else ""))

    def predictions(self, model: str, symbol: str, start: int = None, end: int = None, limit: int = None) -> dict:
        q = f"model={model}&symbol={symbol}"
        if start is not None:
            q += f"&start={start}"
        if end is not None:
            q += f"&end={end}"
        if limit is not None:
            q += f"&limit={limit}"
        return self._http.get(f"/v1/data/predictions?{q}")

    def events(self, chain: str = None, address: str = None, contract: str = None,
               event_type: str = None, from_block: str = None, limit: int = None) -> dict:
        parts = []
        if chain:
            parts.append(f"chain={chain}")
        if address:
            parts.append(f"address={address}")
        if contract:
            parts.append(f"contract={contract}")
        if event_type:
            parts.append(f"event_type={event_type}")
        if from_block:
            parts.append(f"from_block={from_block}")
        if limit is not None:
            parts.append(f"limit={limit}")
        q = "&".join(parts)
        return self._http.get("/v1/data/events" + (f"?{q}" if q else ""))

    def rag(self, query: str, top_k: int = None) -> dict:
        body = {"query": query}
        if top_k is not None:
            body["topK"] = top_k
        return self._http.post("/v1/data/rag/retrieve", body)
