"""payment 模块 — 收费/付费/查账/核验/访问。"""

from dataclasses import dataclass, field, asdict
from typing import Optional, Any, Dict

from ._http import HttpClient, camel_dict


@dataclass
class ChargeParams:
    payer: str
    amount_wei: str
    method: str  # fiat | x402 | a2a | batch | invite
    reference: str
    asset: Optional[str] = None
    chain: Optional[str] = None
    metadata: Optional[Dict[str, Any]] = None


@dataclass
class PayParams:
    payee: str
    amount_wei: str
    reference: str
    asset: Optional[str] = None
    metadata: Optional[Dict[str, Any]] = None


@dataclass
class SettlementRecord:
    reference: str
    payer: str
    amount_wei: str
    asset: str
    chain_id: int
    settled_at: str
    method: Optional[str] = None
    metadata: Optional[Dict[str, Any]] = None


class PaymentAPI:
    def __init__(self, http: HttpClient):
        self._http = http

    def charge(self, params: ChargeParams) -> dict:
        return self._http.post("/v1/payment/charge", camel_dict(asdict(params)))

    def pay(self, params: PayParams) -> dict:
        return self._http.post("/v1/payment/pay", camel_dict(asdict(params)))

    def verify(self, tx_hash: str, chain: Optional[str] = None) -> dict:
        return self._http.post("/v1/payment/verify", camel_dict({"tx_hash": tx_hash, "chain": chain}))

    def balance(self, address: str, asset: Optional[str] = None) -> dict:
        q = f"address={address}"
        if asset:
            q += f"&asset={asset}"
        return self._http.get(f"/v1/payment/balance?{q}")

    def orders(self, limit: Optional[int] = None, offset: Optional[int] = None,
               status: Optional[str] = None, subscriber: Optional[str] = None) -> dict:
        parts = []
        if limit is not None:
            parts.append(f"limit={limit}")
        if offset is not None:
            parts.append(f"offset={offset}")
        if status is not None:
            parts.append(f"status={status}")
        if subscriber is not None:
            parts.append(f"subscriber={subscriber}")
        q = "&".join(parts)
        return self._http.get("/v1/payment/orders" + (f"?{q}" if q else ""))

    def settlement(self, reference: str) -> dict:
        return self._http.get(f"/v1/payment/settlement/{reference}")

    def access(self, subscriber: str, resource) -> dict:
        return self._http.post("/v1/payment/access", {"subscriber": subscriber, "resource": resource})
