"""统一身份令牌（Python 版，与 projects/shared/identity.ts 同一契约）。

网关认证客户 key 后签发 `x-keel-identity`，下游服务只验签、不再各自查表。

格式::

    v1.<base64url(payload_json)>.<base64url(HMAC-SHA256(secret, "v1.<payload>"))>

payload::

    {"sub": "0x..|tenant:<id>|service:<name>", "svc": "data",
     "scopes": ["data"], "tier": "free", "iat": 0, "exp": 0, "jti": ".."}

开关：未配置 ``KEEL_IDENTITY_SECRET`` → 校验禁用（返回 None），保持旧行为。
纯标准库，无第三方依赖。
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import time
import uuid
from typing import Any, Callable

IDENTITY_HEADER = "x-keel-identity"

HeaderGetter = Callable[[str], str | None]


def _secret(explicit: str | None = None) -> str:
    return (explicit if explicit is not None else os.environ.get("KEEL_IDENTITY_SECRET", "")).strip()


def _ttl(seconds: int | None = None) -> int:
    if seconds and seconds > 0:
        return seconds
    try:
        value = int(os.environ.get("KEEL_IDENTITY_TTL_SECONDS", "60"))
    except ValueError:
        return 60
    return value if value > 0 else 60


def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _unb64url(text: str) -> bytes:
    pad = "=" * (-len(text) % 4)
    return base64.urlsafe_b64decode(text + pad)


def enabled(secret: str | None = None) -> bool:
    """是否启用统一身份令牌（未配置密钥 → 禁用）。"""
    return bool(_secret(secret))


def sign_identity(
    sub: str,
    svc: str,
    scopes: list[str] | None = None,
    *,
    tier: str | None = None,
    secret: str | None = None,
    ttl_seconds: int | None = None,
    now: int | None = None,
) -> str | None:
    """签发令牌；未配置密钥或 sub 为空 → None。"""
    key = _secret(secret)
    sub = (sub or "").strip()
    if not key or not sub:
        return None
    issued = int(now if now is not None else time.time())
    payload: dict[str, Any] = {
        "sub": sub,
        "svc": (svc or "").strip(),
        "scopes": [str(s) for s in (scopes or [])],
        "iat": issued,
        "exp": issued + _ttl(ttl_seconds),
        "jti": str(uuid.uuid4()),
    }
    if tier:
        payload["tier"] = str(tier)
    body = "v1." + _b64url(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = hmac.new(key.encode("utf-8"), body.encode("ascii"), hashlib.sha256).digest()
    return body + "." + _b64url(sig)


def verify_identity(
    token: str | None,
    *,
    secret: str | None = None,
    now: int | None = None,
    skew_seconds: int = 30,
) -> dict[str, Any] | None:
    """校验令牌；格式/签名/时间任一不符 → None。"""
    key = _secret(secret)
    if not key or not token or not isinstance(token, str):
        return None
    parts = token.strip().split(".")
    if len(parts) != 3 or parts[0] != "v1":
        return None
    body = parts[0] + "." + parts[1]
    try:
        provided = _unb64url(parts[2])
    except Exception:
        return None
    expected = hmac.new(key.encode("utf-8"), body.encode("ascii"), hashlib.sha256).digest()
    if not hmac.compare_digest(provided, expected):
        return None
    try:
        payload = json.loads(_unb64url(parts[1]).decode("utf-8"))
    except Exception:
        return None
    if not isinstance(payload, dict) or not str(payload.get("sub") or "").strip():
        return None
    current = int(now if now is not None else time.time())
    exp = payload.get("exp")
    iat = payload.get("iat")
    if not isinstance(exp, (int, float)) or exp + skew_seconds < current:
        return None
    if isinstance(iat, (int, float)) and iat - skew_seconds > current:
        return None
    return payload


def read_header(
    get_header: HeaderGetter,
    *,
    secret: str | None = None,
    now: int | None = None,
) -> dict[str, Any] | None:
    """从请求头读取并校验令牌；未启用/未携带/失败 → None。"""
    token = (get_header(IDENTITY_HEADER) or get_header("X-Keel-Identity") or "").strip()
    if not token:
        return None
    return verify_identity(token, secret=secret, now=now)


def read_scoped_header(
    get_header: HeaderGetter,
    *,
    svc: str | tuple[str, ...] | None = None,
    scopes: str | tuple[str, ...] | None = None,
    secret: str | None = None,
    now: int | None = None,
) -> dict[str, Any] | None:
    """读取并校验令牌，同时要求 ``svc``/``scopes`` 命中期望。

    与 TypeScript 版 ``readScopedIdentity`` 同语义：验签只证明「网关签的」，
    不证明「签给本服务的」。跨模块重放（把 ``svc=data`` 的令牌打到 wallet
    面）必须在这里被拒绝，返回 None 由调用方按「未携带令牌」处理。
    """
    ident = read_header(get_header, secret=secret, now=now)
    if ident is None:
        return None
    if svc:
        allowed = (svc,) if isinstance(svc, str) else tuple(svc)
        if str(ident.get("svc") or "") not in allowed:
            return None
    if scopes:
        wanted = (scopes,) if isinstance(scopes, str) else tuple(scopes)
        got = ident.get("scopes") or []
        if not isinstance(got, (list, tuple)) or not any(s in got for s in wanted):
            return None
    return ident
