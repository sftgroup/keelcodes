"""InfraDataClient：组装传输层与端点方法，管理会话生命周期。"""
from __future__ import annotations

from typing import Any, Optional

import requests
import urllib3

from . import __version__
from .endpoints import EndpointsMixin
from .transport import TransportMixin, _API_KEY_HEADER


class InfraDataClient(TransportMixin, EndpointsMixin):
    # 服务端 canonical 前缀（T1.2 起只挂 /v1/data/*，裸 /bars 等已 404）
    API_PREFIX = "/v1/data"

    def __init__(
        self,
        base_url: str,
        api_key: Optional[str] = None,
        verify: bool = True,
        timeout: float = 30.0,
        max_retries: int = 3,
        retry_backoff: float = 1.0,
        fail_silent: bool = True,
    ):
        """
        base_url      data-service 根地址，如 http://127.0.0.1:9112，或已含
                      /v1/data 前缀的完整地址（如 https://keel.codes/v1/data）；
                      SDK 自动补全 canonical 前缀，不会重复拼接。
        api_key       X-Service-Key 值；None 时按服务端配置可能 401（无鉴权环境可留空）
        verify        TLS 校验；生产证书暂不可信时传 False
        timeout       单请求超时（秒）
        max_retries   429 最大重试次数（0 = 不重试）
        retry_backoff 429 退避基数（秒，指数：backoff * 2**attempt；Retry-After 头优先）
        fail_silent   网络/HTTP 错误时返回 None 不抛错（True，默认）；False 抛 InfraDataError
        """
        raw = str(base_url).rstrip("/")
        if raw.endswith("/api/data"):
            raise ValueError(
                "base_url 不支持旧前缀 /api/data（T1.2 已移除）；"
                "请改传 origin（如 https://keel.codes）或 https://keel.codes/v1/data"
            )
        if raw.endswith(self.API_PREFIX):
            raw = raw[: -len(self.API_PREFIX)]
        self.base_url = raw.rstrip("/")
        self._path_prefix = self.API_PREFIX
        self.verify = verify
        self.timeout = timeout
        self.max_retries = max_retries
        self.retry_backoff = retry_backoff
        self.fail_silent = fail_silent

        self._session = requests.Session()
        self._session.verify = verify
        # User-Agent 显式声明（TOI-2）：生产入口前置 Cloudflare，其 Browser Integrity Check
        # 默认开启，会对 `Python-urllib/*`、`libwww-perl/*` 等老式服务端库默认 UA 直接返回
        # 403（error code: 1010，纯文本非 JSON）。requests 默认 UA 不在名单内，但显式声明
        # 可标识调用来源，且不随底层库默认值变化而失效。
        self._session.headers.update({
            "Content-Type": "application/json",
            "User-Agent": f"infra-data-client/{__version__}",
        })
        if api_key:
            self._session.headers[_API_KEY_HEADER] = api_key
        if not verify:
            urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

    # ── Session ───────────────────────────────────────────

    def close(self) -> None:
        """关闭底层连接池。"""
        self._session.close()

    def __enter__(self) -> "InfraDataClient":
        return self

    def __exit__(self, *exc: Any) -> None:
        self.close()
