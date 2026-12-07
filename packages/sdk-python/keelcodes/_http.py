"""HTTP 客户端（零依赖，标准库 urllib；统一 Bearer key + 错误分级）。"""

import json
import urllib.request
import urllib.error

from ._errors import KeelApiError


def _camelize(s: str) -> str:
    head, *tail = s.split("_")
    return head + "".join(t.capitalize() for t in tail)


def camel_dict(d: dict) -> dict:
    """snake_case -> camelCase，用于对齐 HTTP JSON 契约。"""
    return {_camelize(k): v for k, v in d.items() if v is not None}


SDK_VERSION = "1.0.0"


class HttpClient:
    def __init__(self, base_url: str, api_key: str = None, timeout: float = 30.0):
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self._headers = {"Content-Type": "application/json", "X-Keel-Version": SDK_VERSION}
        if api_key:
            self._headers["Authorization"] = f"Bearer {api_key}"

    def get(self, path: str):
        return self._request("GET", path)

    def post(self, path: str, body=None):
        return self._request("POST", path, body)

    def _request(self, method: str, path: str, body=None):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(self.base_url + path, data=data, headers=self._headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as res:
                return json.loads(res.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            raw = e.read().decode("utf-8") or "{}"
            try:
                payload = json.loads(raw)
            except json.JSONDecodeError:
                payload = {}
            err = payload.get("error") if isinstance(payload, dict) else None
            code = err.get("code", "INTERNAL") if isinstance(err, dict) else "INTERNAL"
            raise KeelApiError(path, e.code, code, payload)
