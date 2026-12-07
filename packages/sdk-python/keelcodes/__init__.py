"""Keel 聚合入口 — 4 个 namespace（payment/wallet/data/account）。"""

from ._http import HttpClient
from ._errors import KeelApiError
from .payment import PaymentAPI
from .wallet import WalletAPI
from .data import DataAPI
from .account import AccountAPI

DEFAULT_BASE_URL = "https://keel.codes"


class Keel:
    """Keel 客户端：统一访问 4 模块。"""

    def __init__(self, base_url: str = DEFAULT_BASE_URL, api_key: str = None, timeout: float = 30.0):
        http = HttpClient(base_url=base_url, api_key=api_key, timeout=timeout)
        self.payment = PaymentAPI(http)
        self.wallet = WalletAPI(http)
        self.data = DataAPI(http)
        self.account = AccountAPI(http)


__all__ = ["Keel", "PaymentAPI", "WalletAPI", "DataAPI", "AccountAPI", "KeelApiError"]
