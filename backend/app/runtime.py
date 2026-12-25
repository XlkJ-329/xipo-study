"""Resolve database overrides on each request, without global settings mutation."""

from sqlalchemy import case, select

from .config import settings
from .db import SessionLocal
from .models import AdminLlmProvider, Invite, SiteSettings


def site(db):
    row = db.get(SiteSettings, 1)
    result = dict(
        invite_required=bool(
            settings.invite_code.strip() or db.scalar(select(Invite.id).limit(1))
        ),
        captcha_enabled=settings.auth_captcha_enabled,
        max_pages_per_task=settings.max_pages_per_task,
    )
    if row:
        for key in result:
            if getattr(row, key) is not None:
                result[key] = getattr(row, key)
    return result


def page_limit():
    with SessionLocal() as db:
        return (
            db.scalar(
                select(SiteSettings.max_pages_per_task).where(SiteSettings.id == 1)
            )
            or settings.max_pages_per_task
        )


def provider_query():
    p = AdminLlmProvider
    return select(p).order_by(
        case((p.role == "primary", 0), (p.role == "fallback", 1), else_=2),
        p.priority,
        p.id,
    )
