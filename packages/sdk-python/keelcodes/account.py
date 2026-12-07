"""account 模块 — 租户/密钥/订阅（用户管自己的账户）。"""

from ._http import HttpClient, camel_dict


class AccountAPI:
    def __init__(self, http: HttpClient):
        self._http = http

    def tenant_create(self, name: str, metadata: dict = None) -> dict:
        return self._http.post("/v1/account/tenant", camel_dict({"name": name, "metadata": metadata}))

    def tenant_get(self, tenant_id: str) -> dict:
        return self._http.get(f"/v1/account/tenant/{tenant_id}")

    def apikey_create(self, tenant_id: str, module: str, reference: str = None) -> dict:
        return self._http.post("/v1/account/apikey", {"tenantId": tenant_id, "module": module, "reference": reference})

    def apikey_revoke(self, api_key: str) -> dict:
        return self._http.post("/v1/account/apikey/revoke", {"apiKey": api_key})

    def subscription_get(self, module: str) -> dict:
        return self._http.get(f"/v1/account/subscription?module={module}")

    def subscription_subscribe(self, module: str, plan_id: str, reference: str = None) -> dict:
        return self._http.post("/v1/account/subscription", {"module": module, "planId": plan_id, "reference": reference})

    def subscription_cancel(self, module: str) -> dict:
        return self._http.post("/v1/account/subscription/cancel", {"module": module})
