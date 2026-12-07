"""类型化错误（对齐契约 §3 错误体）。"""


class KeelApiError(Exception):
    def __init__(self, path: str, status: int, code: str, body):
        self.path = path
        self.status = status
        self.code = code
        self.body = body
        message = (body or {}).get("message", "request failed") if isinstance(body, dict) else "request failed"
        super().__init__(f"[keelcodes] {path} {status} ({code}): {message}")
