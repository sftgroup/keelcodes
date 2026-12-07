"""
Keel data-service 官方 Python SDK（DS-14）

Usage:
    from infra_data_client import InfraDataClient

    client = InfraDataClient(
        base_url="http://127.0.0.1:9112",
        api_key="keel-bridge-...",   # X-Service-Key 自动携带（DS-12 契约）
        verify=False,                  # 当前生产证书不可信时可关（B 端决策）
    )
    bars = client.get_bars("BTC/USDT", timeframe="1h", limit=10)
    factors = client.get_current_factors("BTC,ETH")

设计对齐 DS-14 要求 + 既有 lightrag_client 先例：
  - 鉴权内置：api_key → X-Service-Key 请求头，调用方零配置
  - TLS 可配置：verify 参数（默认 True）
  - 限流配套：429 自动重试/退避（Retry-After 优先，指数退避兜底）
  - fail-silent：默认返回 None/空值不抛错，业务不中断；fail_silent=False 抛 InfraDataError
  - 503 例外：只读副本未就绪等暂时不可用 → 抛 InfraDataRetryableError（不受 fail_silent 影响，
    带 `retry_after`），与「确定无数据」（404 → None）区分
  - 时间单位归一化：start/end 秒↔毫秒自动识别换算
  - 类型注解：方法与返回类型标注

迁移说明（0.5.x → 0.6.0，MINOR，公共行为变更）：
  - 新增公共异常 `InfraDataRetryableError`（InfraDataError 子类，含 `retry_after`）。
  - `get_ml_predictions` 等端点的 `503` 由「fail_silent 静默返回 None」改为**总是抛**
    `InfraDataRetryableError`——避免与「确定无预测」（404 → None）混淆。
  - 迁移：捕获 `InfraDataRetryableError` 并按 `retry_after` 秒退避重试；`404 → None` 语义不变。

"""
__version__ = "0.6.0"

from .client import InfraDataClient
from .exceptions import InfraDataError, InfraDataRetryableError

__all__ = ["InfraDataClient", "InfraDataError", "InfraDataRetryableError", "__version__"]
