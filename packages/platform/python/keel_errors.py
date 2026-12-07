"""Keel 统一错误体（契约 §3）— Python 侧共享唯一来源。

镜像 projects/shared/keel-errors.ts：错误体形状 `{ "code": str, "message": str, "details"?: object }`，
供 data-service / ml-service 等 FastAPI 服务收敛错误响应使用。

注意：与“成功响应信封” `{code: 0, message: "ok", data: ...}`（envelope.py）无关——
本模块只负责**错误体**：code 为语义串（非数字），载荷字段名为 `details`（非 `data`）。
"""
from __future__ import annotations

from typing import Any

# 公共错误码 → HTTP 状态（与 TS 侧 KEEL_HTTP_STATUS 一致）
KEEL_HTTP_STATUS = {
    "INVALID_INPUT": 400,
    "UNAUTHORIZED": 401,
    "FORBIDDEN": 403,
    "NOT_FOUND": 404,
    "NOT_CONFIGURED": 409,
    "PLAN_RETIRED": 410,
    "INSUFFICIENT_BALANCE": 402,
    "RATE_LIMITED": 429,
    "INTERNAL": 500,
}

_STATUS_TO_CODE = {status: code for code, status in KEEL_HTTP_STATUS.items()}


def keel_code_for_status(status: int) -> str:
    """HTTP status → 公共 Keel 错误码（中心错误处理器统一映射；未列出的 5xx→INTERNAL，其余→INVALID_INPUT）。"""
    hit = _STATUS_TO_CODE.get(status)
    if hit:
        return hit
    return "INTERNAL" if status >= 500 else "INVALID_INPUT"


def error_body(code: str, message: str, details: Any = None) -> dict:
    """统一错误体：`{code, message, details?}`（details 为空时不输出该字段）。"""
    body = {"code": code, "message": message}
    if details is not None:
        body["details"] = details
    return body
