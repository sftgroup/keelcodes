"""HTTP 传输核心：请求发送、429 重试、错误信封解包。"""
from __future__ import annotations

import time
from typing import Any, Optional

import requests

from .exceptions import InfraDataError, InfraDataRetryableError

# 平台统一鉴权头（data-service 接受 X-Service-Key / Bearer / X-API-Key 任一）
_API_KEY_HEADER = "X-Service-Key"

# 429 重试上限保护（Retry-After 恶意/异常大值时封顶）
_MAX_RETRY_AFTER = 60


class TransportMixin:
    # ── HTTP 核心 ─────────────────────────────────────────

    def _extract_message(self, resp: requests.Response) -> str:
        try:
            body = resp.json()
        except ValueError:
            return f"HTTP {resp.status_code}"
        if isinstance(body, dict):
            err = body.get("error")
            if isinstance(err, dict) and err.get("message"):
                return str(err["message"])
            msg = body.get("message")
            if msg:
                return str(msg)
            detail = body.get("detail")
            if detail:
                return str(detail)
        return f"HTTP {resp.status_code}"

    def _retryable(self, resp: requests.Response) -> InfraDataRetryableError:
        """构造可重试异常（503，含只读副本未就绪），解析 `Retry-After` 秒数。"""
        raw = resp.headers.get("Retry-After")
        try:
            retry_after = int(float(raw)) if raw is not None else None
        except (TypeError, ValueError):
            retry_after = None
        return InfraDataRetryableError(resp.status_code, self._extract_message(resp), retry_after)

    def _request(
        self,
        method: str,
        path: str,
        params: Optional[dict] = None,
        no_prefix: bool = False,
        **kwargs: Any,
    ) -> Any:
        """发送请求。成功返回响应体（envelope=1 时解包 data）；失败按 fail_silent
        返回 None 或抛 InfraDataError。429 自动重试。

        ``no_prefix=True`` 用于根路径免鉴权端点（如 ``/health``），不拼 /v1/data。
        """
        prefix = "" if no_prefix else getattr(self, "_path_prefix", "")
        url = f"{self.base_url}{prefix}{path}"
        attempt = 0
        while True:
            try:
                resp = self._session.request(method, url, params=params, timeout=self.timeout, **kwargs)
            except requests.RequestException as exc:
                if self.fail_silent:
                    return None
                raise InfraDataError(0, f"CONNECTION_ERROR: {exc}") from exc

            if resp.status_code == 429 and attempt < self.max_retries:
                retry_after = resp.headers.get("Retry-After")
                try:
                    delay = min(float(retry_after), _MAX_RETRY_AFTER)
                except (TypeError, ValueError):
                    delay = self.retry_backoff * (2**attempt)
                time.sleep(delay)
                attempt += 1
                continue

            if resp.status_code == 503:
                # 503 = 暂时不可用（含只读副本未就绪）：语义**可重试**，且不受
                # fail_silent 影响——静默成 None 会与「确定无数据」（404 → None）混淆。
                raise self._retryable(resp)

            if not resp.ok:
                if self.fail_silent:
                    return None
                raise InfraDataError(resp.status_code, self._extract_message(resp))

            try:
                body = resp.json()
            except ValueError:
                body = {}
            # 统一信封（?envelope=1 或后续版本默认信封）兼容解包
            if isinstance(body, dict) and body.get("code") == 0 and "data" in body:
                return body["data"]
            return body
