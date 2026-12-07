"""统一 Prometheus /metrics 暴露（G-6）。

四服务共用同一套请求指标（prometheus-client，纯 Python 无编译依赖）：
  http_requests_total{service,method,path,status}     Counter
  http_request_duration_seconds{service,method,path}  Histogram
外加 prometheus-client 默认注册的进程/运行时指标（process_*、
python_gc* 等）。

`path` label 一律使用**路由模板**而非实际 URL（A7.13.2）：
Flask 取 `request.url_rule.rule`（如 `/api/v1/tasks/<task_id>`），
FastAPI 取 `request.scope["route"].path`（如 `/api/v1/tasks/{task_id}`），
未命中路由时记为 `unmatched`。否则按 doc_id / task_id 逐条展开会
造成高基数，把 Prometheus 打爆。

接入：
  - FastAPI（data :9112 / ml-service :9120）：register_fastapi(app, "data")
  - Flask（injector :9113 / ragservicer :9721）：register_flask(app, "injector")

/metrics 已纳入 app_auth 公开豁免（DEFAULT_PUBLIC_PATHS 含 /metrics），
监控探针可免 key 拉取；与 /health + /stats + /admin/status 的 HTTP
轮询探针互补（SERVICE_ENDPOINTS_OBSERVABILITY.md §8）。
"""
from __future__ import annotations

import re
import time

from prometheus_client import (
    CONTENT_TYPE_LATEST, Counter, Gauge, Histogram, generate_latest,
)

# ── 请求指标（各服务进程独立加载，全局单例） ──────────────
REQUESTS = Counter(
    "http_requests_total",
    "Total HTTP requests handled",
    ["service", "method", "path", "status"],
)
DURATION = Histogram(
    "http_request_duration_seconds",
    "HTTP request duration in seconds",
    ["service", "method", "path"],
    buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0),
)

# RWL-4: SQLite 写锁竞争指标（ragservicer tenants.db 等单写者存储）
SQLITE_BUSY_TOTAL = Counter(
    "sqlite_busy_total",
    "Total SQLite database is locked conflicts observed",
    ["service"],
)
SQLITE_BUSY_WAIT_SECONDS = Histogram(
    "sqlite_busy_wait_seconds",
    "SQLite lock wait duration in seconds (busy_timeout window)",
    ["service"],
    buckets=(0.01, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0, 30.0),
)
WRITE_QUEUE_DEPTH = Gauge(
    "write_queue_depth",
    "Current background write queue depth",
    ["service"],
)
WRITE_QUEUE_FULL_TOTAL = Counter(
    "write_queue_full_total",
    "Total write queue full (503) rejections",
    ["service"],
)

# ── 统一身份令牌（P0 / W6 / M2）：签发与验签可观测 ──────────
# result: ok=验签通过 / invalid=头存在但验签失败（伪造、过期、密钥不一致）
#         / disabled=头存在但本服务未配置 KEEL_IDENTITY_SECRET（静默回退的出口）
# kind:   验签通过时的计费主体形态（wallet / tenant / service / ip / other）
IDENTITY_VERIFICATIONS = Counter(
    "identity_verifications_total",
    "Uniform identity token verification outcomes",
    ["service", "result"],
)
IDENTITY_SUBJECTS = Counter(
    "identity_subjects_total",
    "Billing subject kinds carried by verified identity tokens",
    ["service", "kind"],
)

# ── MCP 工具调用（A7.13.4）：MCP 对外分发后可审计 ───────────
# outcome: ok / error / quota_denied
MCP_TOOL_CALLS = Counter(
    "mcp_tool_calls_total",
    "Total MCP tool invocations",
    ["service", "tool", "outcome"],
)

# ── 写任务结果（A7.15.10）：后台写失败此前只落日志，无可观测计数 ──
# outcome: ok / failed
WRITE_TASKS = Counter(
    "rag_write_task_total",
    "Total background write task outcomes",
    ["service", "outcome"],
)

# ── 删除结果与耗时（A7.16.2 / A7.16.5）：此前删除只有审计表可回溯 ──
# outcome: success / not_found / not_allowed / fail / timeout
DELETE_TASKS = Counter(
    "rag_delete_total",
    "Total document delete outcomes",
    ["service", "outcome"],
)
DELETE_DURATION = Histogram(
    "rag_delete_duration_seconds",
    "Document delete duration in seconds",
    ["service"],
    buckets=(0.1, 0.5, 1.0, 5.0, 30.0, 60.0, 120.0),
)

_EVM_ADDRESS = re.compile(r"^0x[0-9a-f]{40}$")
_BASE58_ADDRESS = re.compile(r"^[1-9A-HJ-NP-Za-km-z]{32,44}$")


def subject_kind_of(sub: str) -> str:
    """计费主体形态（与 billing-subject.subjectKind 同口径）。"""
    value = (sub or "").strip()
    if not value:
        return "other"
    lowered = value.lower()
    # 前缀后必须有内容（`service:` 这类空主体不算内部调用，与 billing-subject 同口径）
    for prefix, kind in (("tenant:", "tenant"), ("service:", "service"), ("ip:", "ip")):
        if lowered.startswith(prefix):
            return kind if len(lowered) > len(prefix) else "other"
    if _EVM_ADDRESS.match(lowered) or _BASE58_ADDRESS.match(value):
        return "wallet"
    return "other"


def record_identity_verification(service: str, result: str, subject: str | None = None) -> None:
    """记一次身份令牌验签结果；验签通过时同时按主体形态计数。"""
    IDENTITY_VERIFICATIONS.labels(service=service, result=result).inc()
    if result == "ok" and subject is not None:
        IDENTITY_SUBJECTS.labels(service=service, kind=subject_kind_of(subject)).inc()


def record_mcp_tool_call(service: str, tool: str, outcome: str) -> None:
    """记一次 MCP 工具调用（A7.13.4）。异常不得影响工具返回。"""
    MCP_TOOL_CALLS.labels(service=service, tool=tool, outcome=outcome).inc()


def record_write_task(service: str, outcome: str) -> None:
    """记一次后台写任务结果（A7.15.10）。异常不得影响 worker。"""
    WRITE_TASKS.labels(service=service, outcome=outcome).inc()


def record_delete(service: str, outcome: str) -> None:
    """记一次文档删除结果（A7.16.2）。异常不得影响删除主流程。"""
    DELETE_TASKS.labels(service=service, outcome=outcome).inc()


def observe_delete_duration(service: str, seconds: float) -> None:
    """记一次文档删除耗时（A7.16.5，单篇或整批一次调用各记一次）。"""
    DELETE_DURATION.labels(service=service).observe(seconds)


def _flask_route_path() -> str:
    """Flask 路由模板（A7.13.2）；未命中路由记 `unmatched`。"""
    from flask import request
    rule = request.url_rule
    return rule.rule if rule is not None else "unmatched"


def _fastapi_route_path(request) -> str:
    """FastAPI 路由模板（A7.13.2）；未命中路由记 `unmatched`。

    注意：`request.scope["route"]` 在 `call_next` 返回之后才由 Starlette
    注入，因此必须在响应阶段读取，不能在中间件入口读取。
    """
    route = request.scope.get("route")
    path = getattr(route, "path", None)
    return path or "unmatched"


def _observe(service: str, method: str, path: str, status: int, duration: float) -> None:
    REQUESTS.labels(service=service, method=method, path=path, status=str(status)).inc()
    DURATION.labels(service=service, method=method, path=path).observe(duration)


def register_fastapi(app, service: str) -> None:
    """FastAPI：请求指标中间件 + GET /metrics。"""
    from fastapi import Request
    from fastapi.responses import PlainTextResponse

    @app.middleware("http")
    async def _http_metrics(request: Request, call_next):
        if request.url.path == "/metrics":
            return await call_next(request)
        start = time.monotonic()
        response = await call_next(request)
        _observe(service, request.method, _fastapi_route_path(request),
                 response.status_code, time.monotonic() - start)
        return response

    @app.get("/metrics", include_in_schema=False)
    async def metrics() -> PlainTextResponse:
        return PlainTextResponse(generate_latest(), media_type=CONTENT_TYPE_LATEST)


def register_flask(app, service: str) -> None:
    """Flask：请求指标记录 + GET /metrics。"""
    from flask import request, Response

    @app.before_request
    def _metrics_start():
        request.environ["_metrics_start"] = time.monotonic()

    @app.after_request
    def _metrics_observe(response):
        start = request.environ.get("_metrics_start")
        if start is not None and request.path != "/metrics":
            _observe(service, request.method, _flask_route_path(),
                     response.status_code, time.monotonic() - start)
        return response

    @app.route("/metrics")
    def metrics():
        return Response(generate_latest(), mimetype=CONTENT_TYPE_LATEST)
