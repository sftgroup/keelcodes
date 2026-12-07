"""
Keel RAGservicer Python SDK

Usage:
    from lightrag_client import LightRAGClient

    # 生产（keel.codes 统一入口，sk_data_* 鉴权）
    rs = LightRAGClient(
        base_url="https://keel.codes/v1/data/rag",
        api_key="sk_data_xxx",
        tenant_id="bot-1",
    )
    rs.insert("market", "Hello world", "doc-1")
    result = rs.query("market", "What is the greeting?")

    # 直连单实例（内网/自建；需 ragservicer 租户 key，且必须带 tenant_id）
    rs2 = LightRAGClient(base_url="http://10.3.0.5:9721/api/v1", api_key="lr_xxx",
                         tenant_id="your-tenant")

Mirrors the TypeScript SDK (projects/data/ragservicer/sdk) and talks to the
Keel-standard envelope: { "code": 0, "message": "ok", "data": {...} }.
"""
from __future__ import annotations

import urllib.parse
from typing import Any, Optional

import requests


class LightRAGClientError(Exception):
    """Raised on API-level failures (non-zero code or HTTP error)."""

    def __init__(self, status: int, code: str, message: str):
        self.status = status
        self.code = code
        self.message = message
        super().__init__(f"[{status}] {code}: {message}")


class LightRAGClient:
    def __init__(
        self,
        base_url: str,
        api_key: Optional[str] = None,
        tenant_id: Optional[str] = None,
        timeout: int = 120,
    ):
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self.headers = {"Content-Type": "application/json"}
        if api_key:
            self.headers["Authorization"] = f"Bearer {api_key}"
        if tenant_id:
            self.headers["X-Tenant-ID"] = tenant_id

    # ── HTTP ──────────────────────────────────────────

    def _request(self, method: str, path: str, **kwargs: Any) -> Any:
        url = f"{self.base_url}{path}"
        try:
            resp = requests.request(
                method, url, timeout=self.timeout,
                headers=self.headers, **kwargs,
            )
        except requests.RequestException as exc:
            raise LightRAGClientError(0, "CONNECTION_ERROR", str(exc)) from exc

        try:
            body = resp.json()
        except ValueError:
            body = {}

        if not resp.ok:
            raise LightRAGClientError(
                resp.status_code,
                (body or {}).get("code", "UNKNOWN"),
                (body or {}).get("message") or f"HTTP {resp.status_code}",
            )
        if isinstance(body, dict) and body.get("code") == 0 and "data" in body:
            return body["data"]
        return body

    def _post(self, path: str, payload: Optional[dict] = None) -> Any:
        return self._request("POST", path, json=payload or {})

    # ── Documents ─────────────────────────────────────

    def insert(self, namespace: str, text: str, doc_id: str) -> dict:
        """Insert a single document (sync; blocks until pipeline completes).

        Returns {doc_id, tenant, namespace, deduplicated, status}.
        When deduplicated is True (content was dropped by LightRAG dedup),
        the result also carries dedup_reason and matched_doc_id.
        """
        return self._post(
            f"/namespaces/{namespace}/documents",
            {"text": text, "doc_id": doc_id, "async": False},
        )

    def insert_batch(
        self, namespace: str, documents: list[dict]
    ) -> dict:
        """Insert multiple documents (sync; per-doc execution).

        Each item: {text, doc_id}. Returns {count, results: [...]} where
        results contains per-doc disposition (indexed / duplicate / error).
        """
        return self._post(
            f"/namespaces/{namespace}/documents/batch",
            {"documents": documents, "async": False},
        )

    def delete(self, namespace: str, doc_id: str) -> dict:
        return self._request(
            "DELETE",
            f"/namespaces/{namespace}/documents/{urllib.parse.quote(doc_id, safe='')}",
        )

    def get_document(self, namespace: str, doc_id: str) -> dict:
        """Single-document index status (GET /documents/{docId}).

        Returns {doc_id, status, chunks, size_bytes, created_at, updated_at,
        error}; status is indexed / indexing / error / duplicate. Missing
        documents raise LightRAGClientError(404, "DOCUMENT_NOT_FOUND").
        """
        return self._request(
            "GET",
            f"/namespaces/{namespace}/documents/{urllib.parse.quote(doc_id, safe='')}",
        )

    def delete_batch(self, namespace: str, doc_ids: list[str]) -> dict:
        """Delete multiple documents in one call (async; returns a task_id).

        Returns {task_id, status, count, submitted}. Pipeline-busy
        (`not_allowed`) is retried server-side, so callers need no
        Retry-After handling. Poll with `get_task(namespace, task_id)`:
        the finished task carries per-doc disposition in
        `result.results[doc_id]` = {deleted, found, status, message, attempts}.
        """
        return self._post(
            f"/namespaces/{namespace}/documents/delete_batch",
            {"doc_ids": doc_ids},
        )

    def list_documents(
        self, namespace: str, page: int = 1, limit: int = 20
    ) -> dict:
        """List documents in a namespace (paginated).

        Returns {namespace, tenant, documents, total, page, limit}. Each
        document carries its real status (indexed / indexing / error /
        duplicate) — deduplicated entries also expose dedup_reason and
        matched_doc_id.
        """
        return self._request(
            "GET",
            f"/namespaces/{namespace}/documents?page={page}&limit={limit}",
        )

    # ── Query ─────────────────────────────────────────

    def query(
        self, namespace: str, query: str, mode: str = "mix",
        with_scores: bool = True,
    ) -> dict:
        """Query for relevant context (no LLM answer generation).

        Besides `context` / `mode` / `tenant` / `namespace`, the result carries
        `sources` ([{id, name, score}], aggregated per doc_id, highest score
        first), `topScore` and `scoreSource` ("embedding" or "unavailable").
        Set with_scores=False to skip the extra embedding call (no scores).
        """
        return self._post(
            f"/namespaces/{namespace}/query",
            {"query": query, "mode": mode, "with_scores": with_scores},
        )

    def retrieve(
        self, namespace: str, query: str, mode: str = "mix", top_k: int = 5,
        with_scores: bool = True,
    ) -> dict:
        """Context-only retrieval with configurable top_k.

        Returns the same `sources` / `topScore` / `scoreSource` fields as
        `query`; with_scores=False skips score calculation.
        """
        return self._post(
            f"/namespaces/{namespace}/retrieve",
            {"query": query, "mode": mode, "top_k": top_k,
             "with_scores": with_scores},
        )

    # ── Admin: Tenants ────────────────────────────────

    def create_tenant(
        self, tenant_id: str, name: str, description: str = ""
    ) -> dict:
        return self._post(
            "/tenants",
            {"tenant_id": tenant_id, "name": name, "description": description},
        )

    def list_tenants(self) -> dict:
        return self._request("GET", "/tenants")

    def get_tenant(self, tenant_id: str) -> dict:
        """Tenant detail plus namespace/document counters.

        Returns {tenant_id, name, description, active, created_at,
        updated_at, namespaces, documents, indexed, failed}. Unknown tenants
        raise LightRAGClientError(404).
        """
        return self._request(
            "GET", f"/tenants/{urllib.parse.quote(tenant_id, safe='')}"
        )

    def delete_tenant(self, tenant_id: str) -> dict:
        return self._request("DELETE", f"/tenants/{tenant_id}")

    # ── Admin: API Keys ───────────────────────────────

    def generate_api_key(
        self, tenant_id: str, name: str, expires_days: int = 0
    ) -> dict:
        return self._post(
            f"/tenants/{tenant_id}/keys",
            {"name": name, "expires_days": expires_days},
        )

    def list_api_keys(self, tenant_id: str) -> dict:
        return self._request("GET", f"/tenants/{tenant_id}/keys")

    def revoke_api_key(self, key_id: str) -> dict:
        return self._post(f"/keys/{key_id}/revoke")

    # ── Admin: Runtime Config (LLM / Embedding) ───────

    def get_config(self) -> dict:
        """Return current LLM/embedding config (secrets masked)."""
        return self._request("GET", "/admin/config")

    def update_config(self, llm: Optional[dict] = None, embedding: Optional[dict] = None) -> dict:
        """Hot-update LLM/embedding config without restarting the service.
        Pass masked/placeholder values (e.g. "********") to keep a secret.
        Example:
            update_config(llm={"api_key": "sk-new", "model": "deepseek-chat"},
                          embedding={"api_key": "sk-dash-new"})
        """
        payload: dict[str, Any] = {}
        if llm:
            payload["llm"] = llm
        if embedding:
            payload["embedding"] = embedding
        return self._request("PUT", "/admin/config", json=payload)

    # ── Instances & Tasks（2026-08-12 补封装）──────────

    def list_instances(self) -> dict:
        """List active RAG instances (needs admin key)."""
        return self._request("GET", "/instances")

    def get_task(self, namespace: str, task_id: str) -> dict:
        """Poll ingestion task status by task_id."""
        return self._request(
            "GET",
            f"/namespaces/{namespace}/tasks/{urllib.parse.quote(task_id, safe='')}",
        )

    # ── Health ────────────────────────────────────────

    def health(self) -> dict:
        return self._request("GET", "/health")
