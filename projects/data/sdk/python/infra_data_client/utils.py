"""SDK 内部工具函数。"""
from __future__ import annotations

from typing import Optional, Union


def _to_ms(ts: Optional[Union[int, float]]) -> Optional[int]:
    """秒↔毫秒归一化：>= 10^12 视为毫秒原样返回；否则按秒转毫秒。"""
    if ts is None:
        return None
    ts = int(ts)
    if abs(ts) >= 10**12:
        return ts
    return ts * 1000
