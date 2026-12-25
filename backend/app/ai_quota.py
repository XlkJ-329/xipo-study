"""平台 AI 的每用户每日限额，以及平台额度耗尽后的全局提示状态。

个人 API（账号里配置了可用 key）不走这里，也不计数、不受限。
平台额度耗尽标记是短时内存状态：额度恢复后，一次成功的平台调用或到期会自动清掉。
"""

from __future__ import annotations

import json
import threading
import time
from datetime import timedelta

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import settings
from .models import AiUsageDaily, User, UserApiConfig, now_local

PLATFORM_QUOTA_MESSAGE = "今日官方ai额度耗尽，您可切换个人ai继续使用"
PLATFORM_COOLDOWN_SECONDS = 600.0

_exhausted_until = 0.0
_exhausted_lock = threading.Lock()


class PlatformQuotaExceeded(RuntimeError):
    """平台通道额度/余额耗尽；接口层统一翻译成可读提示。"""


def mark_platform_exhausted() -> None:
    global _exhausted_until
    with _exhausted_lock:
        _exhausted_until = time.monotonic() + PLATFORM_COOLDOWN_SECONDS


def clear_platform_exhausted() -> None:
    global _exhausted_until
    with _exhausted_lock:
        _exhausted_until = 0.0


def platform_exhausted() -> bool:
    with _exhausted_lock:
        return time.monotonic() < _exhausted_until


def _today() -> str:
    return now_local().strftime("%Y-%m-%d")


def has_personal_channel(db: Session, user_id: int) -> bool:
    """当前是否真的会走个人 key（模式为 personal 且至少配置了一个 key）。"""
    prefs = db.scalar(select(User.preferences).where(User.id == user_id))
    try:
        mode = str(json.loads(prefs or "{}").get("api_mode") or "official")
    except (TypeError, ValueError):
        mode = "official"
    if mode != "personal":
        return False
    cfg_id = db.scalar(
        select(UserApiConfig.id)
        .where(UserApiConfig.user_id == user_id, UserApiConfig.api_key != "")
        .limit(1)
    )
    return cfg_id is not None


def uses_platform(db: Session, user_id: int) -> bool:
    return not has_personal_channel(db, user_id)


def _row(db: Session, user_id: int) -> AiUsageDaily | None:
    return db.scalar(
        select(AiUsageDaily).where(
            AiUsageDaily.user_id == user_id, AiUsageDaily.day == _today()
        )
    )


def _bump(db: Session, user_id: int, field: str) -> None:
    row = _row(db, user_id)
    if row is None:
        row = AiUsageDaily(user_id=user_id, day=_today(), uploads=0, gradings=0)
        db.add(row)
    setattr(row, field, int(getattr(row, field) or 0) + 1)
    db.commit()


def _retry_after_seconds() -> int:
    now = now_local()
    tomorrow = (now + timedelta(days=1)).replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    return max(1, int((tomorrow - now).total_seconds()))


def _ensure_not_exhausted() -> None:
    if platform_exhausted():
        raise HTTPException(status_code=503, detail=PLATFORM_QUOTA_MESSAGE)


def check_upload_quota(db: Session, user_id: int) -> None:
    if not uses_platform(db, user_id):
        return
    _ensure_not_exhausted()
    row = _row(db, user_id)
    used = int(row.uploads or 0) if row is not None else 0
    limit = max(1, int(settings.daily_upload_limit))
    if used >= limit:
        raise HTTPException(
            status_code=429,
            detail=f"今日官方 AI 上传次数已用完（{limit}/{limit}）",
            headers={"Retry-After": str(_retry_after_seconds())},
        )


def consume_upload(db: Session, user_id: int) -> None:
    if uses_platform(db, user_id):
        _bump(db, user_id, "uploads")


def check_grading_quota(db: Session, user_id: int) -> None:
    if not uses_platform(db, user_id):
        return
    _ensure_not_exhausted()
    row = _row(db, user_id)
    used = int(row.gradings or 0) if row is not None else 0
    limit = max(1, int(settings.daily_grading_limit))
    if used >= limit:
        raise HTTPException(
            status_code=429,
            detail=f"今日官方 AI 批改次数已用完（{limit}/{limit}）",
            headers={"Retry-After": str(_retry_after_seconds())},
        )


def consume_grading(db: Session, user_id: int) -> None:
    if uses_platform(db, user_id):
        _bump(db, user_id, "gradings")
