"""统一鉴权契约 app_auth — 数据栈四个服务共用同一套入站鉴权。

单来源（source of truth）：projects/shared/app_auth.py。
data / knowledge-injector / ragservicer / ml-service 的 config.py 启动时
优先加载本文件（../shared，systemd/本地 git checkout 路径）；Docker 构建
无共享目录时回退到各项目根同名副本（副本与本文件保持一致，改动必须从
本文件同步）。

统一约定（契约统一 + key 治理收敛）：
  1. key 携带方式三选一，任一匹配即通过：
       Authorization: Bearer <key>
       X-API-Key: <key>
       X-Service-Key: <key>        # AItrader 服务间调用统一用此 header
  2. key 值收敛为平台 bridge key（回退链 RAGSERVICER_API_KEY →
     DOC_API_KEY → LIGHTRAG_API_KEY，见各服务 config.py）；未配置任何
     key 时保持开放（向后兼容），配置后强制校验。
  3. 统一豁免：/health 存活探针 + 各服务 admin 前缀。
  4. 统一 401 响应体：{"detail": "unauthorized"}。

纯标准库、框架无关（get_header 由各服务 web 框架注入
request.headers.get），可独立测试。
"""
from __future__ import annotations

import hmac
from typing import Callable, Container

# 统一 401 响应体（与 data-service DS-12 契约一致）
UNAUTHORIZED = {"detail": "unauthorized"}

# 默认豁免路径（存活探针 + Prometheus 指标拉取）
DEFAULT_PUBLIC_PATHS = frozenset({"/health", "/metrics"})

HeaderGetter = Callable[[str], str]


def extract_api_key(get_header: HeaderGetter) -> str:
    """提取凭据：Bearer > X-API-Key > X-Service-Key；未携带返回空串。"""
    auth = (get_header("Authorization") or "").strip()
    if auth.startswith("Bearer "):
        return auth[7:]
    for header in ("X-API-Key", "X-Service-Key"):
        key = (get_header(header) or "").strip()
        if key:
            return key
    return ""


def _matches_any(provided: str, expected: str | None) -> bool:
    """逗号分隔的多 key 配置（轮换期「新,旧」）——命中任一即通过。

    bridge key 均为十六进制、不含逗号，故按逗号切分无歧义；空项忽略。
    """
    if not expected:
        return False
    return any(hmac.compare_digest(provided, k) for k in (s.strip() for s in expected.split(",")) if k)


def is_authorized(
    get_header: HeaderGetter,
    expected_key: str | None,
    method: str = "GET",
    monitor_key: str | None = None,
) -> bool:
    """常量时间比较；expected_key 为空 → 未配置即开放（向后兼容）。

    G-7：monitor_key 为独立只读监控 key，与业务 bridge key 权限解耦——
    仅允许安全方法（GET/HEAD/OPTIONS），写操作一律拒绝。monitor_key
    为空时行为与旧版完全一致。

    W8-S4.1：expected_key / monitor_key 均支持逗号分隔的「新,旧」并存，
    轮换期无需同时重启所有服务。
    """
    if not expected_key and not monitor_key:
        return True
    key = extract_api_key(get_header)
    if not key:
        return False
    if _matches_any(key, expected_key):
        return True
    if _matches_any(key, monitor_key):
        return method in ("GET", "HEAD", "OPTIONS")
    return False


def is_exempt(
    path: str,
    exact: Container[str] = DEFAULT_PUBLIC_PATHS,
    prefixes: Container[str] = (),
) -> bool:
    """路径是否豁免：命中精确路径（/health 等）或前缀（/admin/ 等）。"""
    if path in exact:
        return True
    return any(path.startswith(p) for p in prefixes)
