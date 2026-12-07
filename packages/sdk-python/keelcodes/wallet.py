"""wallet 模块 — 建钱包/签名/转账/链上读写/多签/会话。"""

from ._http import HttpClient, camel_dict


class WalletAPI:
    def __init__(self, http: HttpClient):
        self._http = http

    def create(self, type: str, chain: str = None, reference: str = None) -> dict:
        return self._http.post("/v1/wallet/create", camel_dict({"type": type, "chain": chain, "reference": reference}))

    def import_wallet(self, type: str, seed: str = None, private_key: str = None) -> dict:
        return self._http.post("/v1/wallet/import", camel_dict({"type": type, "seed": seed, "private_key": private_key}))

    def sign(self, wallet_id: str, message: str = None, typed_data: dict = None,
             digest: str = None, chain: str = None) -> dict:
        return self._http.post("/v1/wallet/sign", camel_dict({
            "wallet_id": wallet_id, "message": message, "typed_data": typed_data,
            "digest": digest, "chain": chain,
        }))

    def send(self, wallet_id: str, to: str, amount: str, chain: str, token_address: str = None,
             reference: str = None) -> dict:
        return self._http.post("/v1/wallet/send", camel_dict({
            "wallet_id": wallet_id, "to": to, "amount": amount,
            "chain": chain, "token_address": token_address, "reference": reference,
        }))

    def chain(self, chain: str, method: str, params: list = None, raw_transaction: str = None) -> dict:
        return self._http.post("/v1/wallet/chain", camel_dict({
            "chain": chain, "method": method, "params": params, "raw_transaction": raw_transaction,
        }))

    def balance(self, address: str, chain: str = None, token: str = None) -> dict:
        q = f"address={address}"
        if chain:
            q += f"&chain={chain}"
        if token:
            q += f"&token={token}"
        return self._http.get(f"/v1/wallet/balance?{q}")

    def safe_propose(self, safe_address: str, to: str, value: str = None, data: str = None) -> dict:
        return self._http.post("/v1/wallet/safe/propose", camel_dict({
            "safe_address": safe_address, "to": to, "value": value, "data": data,
        }))

    def safe_confirm(self, safe_address: str, safe_tx_hash: str, signature: str) -> dict:
        return self._http.post("/v1/wallet/safe/confirm", camel_dict({
            "safe_address": safe_address, "safe_tx_hash": safe_tx_hash, "signature": signature,
        }))

    def safe_execute(self, safe_tx_hash: str) -> dict:
        return self._http.post("/v1/wallet/safe/execute", {"safeTxHash": safe_tx_hash})

    def session_create(self, **kwargs) -> dict:
        return self._http.post("/v1/wallet/session/create", kwargs)

    def session_revoke(self, session_id: str) -> dict:
        return self._http.post("/v1/wallet/session/revoke", {"sessionId": session_id})

    def session_execute(self, **kwargs) -> dict:
        return self._http.post("/v1/wallet/session/execute", kwargs)
