from __future__ import annotations

import json
import logging
import random
from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

logger = logging.getLogger("xipo.api")

# 同一浏览器设备 24 小时内最多注册 3 个账号，单设备累计最多 6 个；
# 这是产品侧的软限额（清 Cookie 会重置），用于挡批量注册，不限制登录。
REGISTRATION_DEVICE_DAILY_LIMIT = 3
REGISTRATION_DEVICE_TOTAL_LIMIT = 6

import hmac

from .. import captcha
from ..config import settings
from ..db import get_db
from ..helpers import (
    dump_last_selections,
    get_visible_book,
    merge_preferences,
    parse_last_selections,
    parse_preferences,
)
from ..models import (
    DEFAULT_LAST_SELECTIONS,
    DEFAULT_PREFERENCES,
    OFFICIAL_USERNAME,
    Chapter,
    Invite,
    User,
    now_local,
)
from ..runtime import site
from ..schemas import (
    AuthIn,
    CaptchaVerifyIn,
    LastSelectionIn,
    PreferencesIn,
)
from ..security import (
    create_access_token,
    get_current_user,
    hash_password,
    verify_password,
)

router = APIRouter()


# ---------------------------------------------------------------- 基础
@router.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


# ---------------------------------------------------------------- 鉴权与用户
def _user_payload(user: User) -> dict[str, Any]:
    return {
        "id": user.id,
        "username": user.username,
        "preferences": parse_preferences(user.preferences),
        "last_selections": parse_last_selections(user.last_selections),
        "avatar": user.avatar or "",
        "public_id": user.public_id or "",
    }


def _check_registration_device_limit(db: Session, device: str) -> None:
    day_ago = now_local() - timedelta(hours=24)
    daily_count = int(
        db.scalar(
            select(func.count())
            .select_from(User)
            .where(User.registration_device == device, User.created_at >= day_ago)
        )
        or 0
    )
    total_count = int(
        db.scalar(
            select(func.count())
            .select_from(User)
            .where(User.registration_device == device)
        )
        or 0
    )
    if daily_count >= REGISTRATION_DEVICE_DAILY_LIMIT:
        raise HTTPException(
            status_code=429, detail="该设备今天注册账号数量已达上限，请明天再试"
        )
    if total_count >= REGISTRATION_DEVICE_TOTAL_LIMIT:
        raise HTTPException(
            status_code=429, detail="该设备注册账号数量已达上限，请联系管理员"
        )


def _new_public_id(db: Session) -> str:
    for _ in range(50):
        candidate = str(random.randint(10000000, 99999999))
        if db.scalar(select(User.id).where(User.public_id == candidate)) is None:
            return candidate
    raise HTTPException(status_code=500, detail="专属 ID 生成失败，请重试")


@router.get("/auth/captcha")
def captcha_challenge(request: Request, response: Response) -> dict[str, Any]:
    """签发一张滑动拼图；图形生成和坐标校验交给自建 captcha 容器。"""
    captcha.ensure_device(request, response)
    try:
        return captcha.fetch_challenge()
    except captcha.CaptchaUnavailable:
        raise HTTPException(
            status_code=503, detail="人机验证服务暂不可用，请稍后重试"
        ) from None


@router.post("/auth/captcha/verify")
def captcha_verify(
    payload: CaptchaVerifyIn, request: Request, response: Response
) -> dict[str, Any]:
    """浏览器验证通过后签发一次性票据；登录/注册时核销。"""
    device = captcha.ensure_device(request, response)
    trace = [point.model_dump() for point in payload.trace]
    try:
        token = captcha.verify_and_issue_ticket(
            payload.key, payload.x, payload.y, trace, device
        )
    except captcha.CaptchaUnavailable:
        raise HTTPException(
            status_code=503, detail="人机验证服务暂不可用，请稍后重试"
        ) from None
    return {"captcha_token": token, "expires_in": captcha.CAPTCHA_TICKET_TTL_SECONDS}


@router.post("/auth/register")
def register(
    payload: AuthIn,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    device = captcha.ensure_device(request, response)
    ip = captcha.client_ip(request)
    _check_registration_device_limit(db, device)
    if site(db)["captcha_enabled"]:
        captcha.consume_ticket(payload.captcha_token, device)
    username = payload.username.strip()
    password = payload.password
    if username == OFFICIAL_USERNAME:
        raise HTTPException(status_code=409, detail="该用户名由系统保留")
    if len(username) < 3 or len(username) > 20:
        raise HTTPException(status_code=422, detail="用户名长度需为 3~20 个字符")
    if len(password) < 6:
        raise HTTPException(status_code=422, detail="密码至少 6 个字符")
    if len(password.encode("utf-8")) > 72:
        raise HTTPException(status_code=422, detail="密码过长（最多 72 字节）")
    exists = db.scalar(select(User).where(User.username == username))
    if exists is not None:
        raise HTTPException(status_code=409, detail="用户名已被注册")
    user = User(
        username=username,
        public_id=_new_public_id(db),
        registration_ip=ip,
        registration_device=device,
        password_hash=hash_password(password),
        preferences=json.dumps(DEFAULT_PREFERENCES, ensure_ascii=False),
        last_selections=json.dumps(DEFAULT_LAST_SELECTIONS, ensure_ascii=False),
    )
    consume_invite(db, payload.invite_code.strip())
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="用户名已被注册") from None
    db.refresh(user)
    if user.disabled:
        raise HTTPException(403, "账号已禁用")
    return {"token": create_access_token(user), "user": _user_payload(user)}


@router.post("/auth/login")
def login(
    payload: AuthIn,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    device = captcha.ensure_device(request, response)
    if site(db)["captcha_enabled"]:
        captcha.consume_ticket(payload.captcha_token, device)
    username = payload.username.strip()
    if username == OFFICIAL_USERNAME:
        raise HTTPException(status_code=401, detail="用户名或密码错误")
    user = db.scalar(select(User).where(User.username == username))
    if user is None or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="用户名或密码错误")
    if user.disabled:
        raise HTTPException(403, "账号已禁用")
    return {"token": create_access_token(user), "user": _user_payload(user)}


@router.get("/user/me")
def me(user: User = Depends(get_current_user)) -> dict[str, Any]:
    return _user_payload(user)


@router.put("/user/preferences")
def update_preferences(
    payload: PreferencesIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    merged = merge_preferences(user.preferences, payload.preferences)
    user.preferences = json.dumps(merged, ensure_ascii=False)
    db.commit()
    db.refresh(user)
    return {"preferences": merged}


@router.put("/user/last-selection")
def update_last_selection(
    payload: LastSelectionIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    book = get_visible_book(db, payload.book_id, user.id)
    if payload.chapter_ids:
        chapter_ids = set(
            db.scalars(
                select(Chapter.id).where(
                    Chapter.book_id == book.id,
                    Chapter.id.in_(payload.chapter_ids),
                )
            ).all()
        )
        if chapter_ids != set(payload.chapter_ids):
            raise HTTPException(status_code=422, detail="章节不属于该资料书")

    selections = parse_last_selections(user.last_selections)
    selections["default_book_id"] = book.id
    selections["by_mode"][payload.mode] = {
        "book_id": book.id,
        "chapter_ids": list(payload.chapter_ids),
    }
    user.last_selections = dump_last_selections(selections)
    db.commit()
    db.refresh(user)
    return {"last_selections": selections}


# ---------------------------------------------------------------- 资料书


def invite_required(db):
    return site(db)["invite_required"]


def consume_invite(db, code):
    if not invite_required(db):
        return
    if settings.invite_code.strip() and hmac.compare_digest(
        code.encode(), settings.invite_code.strip().encode()
    ):
        return
    result = db.execute(
        update(Invite)
        .where(
            Invite.code == code,
            Invite.revoked.is_(False),
            Invite.used_count < Invite.max_uses,
            or_(Invite.expires_at.is_(None), Invite.expires_at > now_local()),
        )
        .values(used_count=Invite.used_count + 1)
    )
    if result.rowcount != 1:
        raise HTTPException(403, "邀请码无效或已失效")


@router.get("/config/public")
def public(db: Session = Depends(get_db)):
    from ..services.upload.files import EXTENSIONS

    runtime = site(db)

    return dict(
        site_name=settings.site_name,
        site_subtitle="自托管多模态 AI 刷题与题库平台",
        site_home_url=settings.site_home_url,
        site_home_label=settings.site_home_label,
        captcha_enabled=runtime["captcha_enabled"],
        invite_required=runtime["invite_required"],
        admin_enabled=bool(settings.admin_password),
        version="1.0.0",
        upload_limits=dict(
            max_request_mb=100,
            max_pages_per_task=runtime["max_pages_per_task"],
            max_images_per_task=50,
            recommended_chunk_pages=min(
                settings.upload_chunk_pages, runtime["max_pages_per_task"]
            ),
            supported_extensions=EXTENSIONS,
        ),
    )
