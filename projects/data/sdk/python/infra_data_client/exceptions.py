"""SDK 异常类型。"""
from __future__ import annotations

from typing import Optional


class InfraDataError(Exception):
    """API 层失败（连接错误 / HTTP 非 2xx）。fail_silent=False 时抛出。"""

    def __init__(self, status: int, message: str):
        self.status = status
        self.message = message
        super().__init__(f"[{status}] {message}")


class InfraDataRetryableError(InfraDataError):
    """可重试失败（HTTP 503，如只读副本未就绪）。

    与「确定失败」区分：调用方可按 `retry_after`（秒，来自 `Retry-After` 头，
    可能为 None）退避后重试；**不受 `fail_silent` 影响**——503 不得被静默成
    None，否则会与「确定无数据」（404 → None）混淆（R005 §6.4 / P2-503）。
    """

    def __init__(self, status: int, message: str, retry_after: Optional[int] = None):
        super().__init__(status, message)
        self.retry_after = retry_after
