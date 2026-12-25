"""Authenticated runtime settings and OpenAI-compatible model directory."""

import json
import time
from typing import Literal
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import llm
from ..db import get_db
from ..helpers import iso
from ..keys import decrypt, encrypt
from ..models import AdminLlmProvider as Provider
from ..models import SiteSettings, now_local
from ..runtime import provider_query, site
from ..security import require_admin

router = APIRouter(prefix="/admin", dependencies=[Depends(require_admin)])


class Options(BaseModel):
    invite_required: bool | None = None
    captcha_enabled: bool | None = None
    max_pages_per_task: int | None = Field(None, ge=1, le=500)


@router.get("/settings")
def read_settings(db: Session = Depends(get_db)):
    return site(db)


@router.patch("/settings")
def write_settings(body: Options, db: Session = Depends(get_db)):
    row = db.get(SiteSettings, 1) or SiteSettings(id=1)
    for k, v in body.model_dump(exclude_unset=True).items():
        setattr(row, k, v)
    db.add(row)
    db.commit()
    return site(db)


class Endpoint(BaseModel):
    protocol: Literal["openai", "anthropic"] | None = None
    base_url: str | None = Field(None, max_length=500)
    api_key: str | None = Field(None, max_length=4096, repr=False)

    @field_validator("base_url")
    @classmethod
    def validate_endpoint(cls, url):
        if url is None:
            return None
        url = url.strip().rstrip("/")
        parsed = urlsplit(url)
        if (
            parsed.scheme not in ("http", "https")
            or not parsed.hostname
            or parsed.username is not None
            or parsed.query
            or parsed.fragment
        ):
            raise ValueError("请提供无凭据和查询串的 API 根地址")
        return url


class Change(Endpoint):
    name: str | None = Field(None, min_length=1, max_length=100)
    models: list[str] | None = Field(None, max_length=500)
    chat_model: str | None = Field(None, max_length=150)
    vision_model: str | None = Field(None, max_length=150)
    verify_model: str | None = Field(None, max_length=150)
    role: Literal["primary", "fallback", "disabled"] | None = None
    priority: int | None = Field(None, ge=0, le=1000000)


class Probe(Endpoint):
    provider_id: int | None = None


def find(db, provider_id):
    row = db.get(Provider, provider_id)
    if row is None:
        raise HTTPException(404, "供应商不存在")
    return row


def public(row):
    return dict(
        id=row.id,
        name=row.name,
        protocol=row.protocol,
        base_url=row.base_url,
        api_key_masked="••••••••" if row.api_key else "",
        has_key=bool(row.api_key),
        models=json.loads(row.models),
        chat_model=row.chat_model,
        vision_model=row.vision_model,
        verify_model=row.verify_model,
        role=row.role,
        priority=row.priority,
        status="disabled" if row.role == "disabled" else row.status,
        last_error=row.last_error,
        updated_at=iso(row.updated_at),
    )


def modify(db, row, body):
    changes = body.model_dump(exclude_none=True)
    secret = changes.pop("api_key", "").strip()
    if secret:
        row.api_key = encrypt(secret)
    if "models" in changes:
        changes["models"] = json.dumps(
            list(
                dict.fromkeys(
                    m.strip()
                    for m in changes["models"]
                    if m.strip() and len(m.strip()) <= 150
                )
            ),
            ensure_ascii=False,
        )
    if changes.get("role") == "primary":
        db.execute(
            update(Provider)
            .where(Provider.role == "primary", Provider.id != row.id)
            .values(role="fallback")
        )
    for field, value in changes.items():
        setattr(row, field, value.strip() if isinstance(value, str) else value)
    if not row.name or not row.base_url:
        raise HTTPException(422, "名称和 API 地址必填")
    row.updated_at = now_local()
    row.status = "active"
    row.last_error = ""
    db.add(row)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "供应商配置已被更新，请刷新重试") from None
    llm.reset_provider(row.id)
    return public(row)


@router.get("/providers")
def listing(db: Session = Depends(get_db)):
    return {"items": [public(row) for row in db.scalars(provider_query())]}


@router.post("/providers")
def create(body: Change, db: Session = Depends(get_db)):
    return modify(db, Provider(), body)


@router.patch("/providers/{provider_id}")
def edit(provider_id: int, body: Change, db: Session = Depends(get_db)):
    return modify(db, find(db, provider_id), body)


@router.delete("/providers/{provider_id}")
def remove(provider_id: int, db: Session = Depends(get_db)):
    db.delete(find(db, provider_id))
    db.commit()
    llm.reset_provider(provider_id)
    return {"ok": True, "deleted": True, "id": provider_id}


async def fetch_models(protocol, url, key):
    headers = {}
    if protocol == "anthropic":
        headers = {"x-api-key": key, "anthropic-version": "2023-06-01"}
    elif key:
        headers = {"Authorization": "Bearer " + key}
    async with httpx.AsyncClient(timeout=10, follow_redirects=False) as client:
        async with client.stream("GET", url + "/models", headers=headers) as response:
            response.raise_for_status()
            raw = bytearray()
            async for chunk in response.aiter_bytes():
                raw.extend(chunk)
                if len(raw) > 2 * 1024**2:
                    raise ValueError()
    data = json.loads(raw)["data"]
    if not isinstance(data, list):
        raise ValueError()
    names = (item.get("id") if isinstance(item, dict) else item for item in data)
    return list(
        dict.fromkeys(
            s
            for s in names
            if isinstance(s, str) and 0 < len(s) <= 150 and not (key and key in s)
        )
    )[:500]


@router.post("/providers/probe")
async def probe(body: Probe, db: Session = Depends(get_db)):
    row = find(db, body.provider_id) if body.provider_id is not None else None
    if row is None and not body.base_url:
        raise HTTPException(422, "需要供应商编号或临时 API 地址")
    started = time.monotonic()
    error = ""
    modified = row.updated_at if row else None
    models = []
    try:
        if row:
            url, protocol, key = row.base_url, row.protocol, decrypt(row.api_key)
            db.commit()
        else:
            url, protocol, key = (
                body.base_url,
                body.protocol or "openai",
                (body.api_key or "").strip(),
            )
        models = await fetch_models(protocol, url, key)
    except httpx.HTTPStatusError as exc:
        error = f"上游返回 HTTP {exc.response.status_code}"
    except Exception:
        error = "无法获取模型列表，请检查地址、协议和密钥"
    if row:
        if modified is not None:
            db.execute(
                update(Provider)
                .where(Provider.id == row.id, Provider.updated_at == modified)
                .values(status="error" if error else "active", last_error=error)
            )
            db.commit()
        if not error:
            llm.reset_provider(row.id)
    return {
        "ok": not error,
        "latency_ms": round((time.monotonic() - started) * 1000),
        "models": models,
        "error": error,
    }
