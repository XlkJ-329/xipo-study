"""账号自助设置：头像、改密码、个人模型 API（按账号保存，密钥不回传）。"""

from __future__ import annotations

import json
import re
import time
from datetime import datetime, timedelta
from typing import Any

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import _data_dir
from ..db import get_db
from ..keys import encrypt
from ..models import User, UserApiConfig, UserApiDaily, UserUploadRules
from ..security import (
    create_access_token,
    get_current_user,
    hash_password,
    verify_password,
)

router = APIRouter(prefix="/account", tags=["account"])

PROVIDER_RE = re.compile(r"^[a-z][a-z0-9-]{1,39}$")
ALLOWED_AVATAR = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}
MAX_AVATAR_BYTES = 8 * 1024 * 1024


class ApiModeIn(BaseModel):
    mode: str


class PasswordIn(BaseModel):
    old_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=6, max_length=128)


class ApiConfigIn(BaseModel):
    provider_id: str
    display_name: str = ""
    base_url: str
    protocol: str = "openai"
    api_key: str = ""
    models: list[str] = []
    chat_model: str = ""
    vision_model: str = ""


class ApiConfigPatch(BaseModel):
    display_name: str | None = None
    base_url: str | None = None
    protocol: str | None = None
    api_key: str | None = None
    models: list[str] | None = None
    chat_model: str | None = None
    vision_model: str | None = None


def _mask(key):
    return "••••••••" if key else ""


def _config_payload(cfg: UserApiConfig) -> dict[str, Any]:
    return {
        "id": cfg.id,
        "provider_id": cfg.provider_id,
        "display_name": cfg.display_name,
        "base_url": cfg.base_url,
        "protocol": cfg.protocol,
        "api_key_masked": _mask(cfg.api_key),
        "has_key": bool(cfg.api_key),
        "models": json.loads(cfg.models or "[]"),
        "chat_model": cfg.chat_model,
        "vision_model": cfg.vision_model,
        "calls": cfg.calls,
        "last_used_at": cfg.last_used_at.isoformat() if cfg.last_used_at else None,
        "created_at": cfg.created_at.isoformat() if cfg.created_at else None,
    }


def _clean_models(values: list[str]) -> list[str]:
    seen: list[str] = []
    for value in values:
        text = (value or "").strip()[:80]
        if text and text not in seen:
            seen.append(text)
        if len(seen) >= 20:
            break
    return seen


def _apply_validation(payload: ApiConfigIn) -> None:
    if not PROVIDER_RE.match((payload.provider_id or "").strip()):
        raise HTTPException(
            422, "Provider ID 需小写字母开头，只含小写字母、数字和连字符（2-40 位）"
        )
    if not payload.base_url.startswith(("http://", "https://")):
        raise HTTPException(422, "API 地址需以 http:// 或 https:// 开头")
    if payload.protocol not in {"openai", "anthropic"}:
        raise HTTPException(422, "API 协议只支持 OpenAI / Anthropic")
    if len(payload.api_key.strip()) > 255:
        raise HTTPException(422, "API 密钥过长")


@router.put("/api-mode")
def set_api_mode(
    payload: ApiModeIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    mode = (payload.mode or "").strip().lower()
    if mode not in {"official", "personal"}:
        raise HTTPException(422, "只支持 official / personal")
    prefs = json.loads(user.preferences or "{}")
    prefs["api_mode"] = mode
    user.preferences = json.dumps(prefs, ensure_ascii=False)
    db.commit()
    return {"api_mode": mode}


@router.post("/password")
def change_password(
    payload: PasswordIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    if not verify_password(payload.old_password, user.password_hash):
        raise HTTPException(400, "原密码不正确")
    if payload.old_password == payload.new_password:
        raise HTTPException(400, "新密码不能与原密码相同")
    user.password_hash = hash_password(payload.new_password)
    user.token_version = int(user.token_version or 0) + 1
    db.commit()
    db.refresh(user)
    # 返回新令牌，当前设备无感续期；其它旧令牌立即失效。
    return {"ok": True, "token": create_access_token(user)}


@router.post("/avatar")
async def upload_avatar(
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    suffix = ALLOWED_AVATAR.get((file.content_type or "").lower())
    if suffix is None:
        raise HTTPException(422, "头像只支持 JPG / PNG / WEBP")
    content = await file.read()
    if not content:
        raise HTTPException(422, "头像文件为空")
    if len(content) > MAX_AVATAR_BYTES:
        raise HTTPException(413, "头像最大 8MB，请换一张")
    avatar_dir = _data_dir() / "media" / "avatars"
    avatar_dir.mkdir(parents=True, exist_ok=True)
    name = f"u{user.id}-{int(time.time() * 1000)}{suffix}"
    (avatar_dir / name).write_bytes(content)
    old = (user.avatar or "").rsplit("/", 1)[-1]
    if old.startswith(f"u{user.id}-"):
        try:
            (avatar_dir / old).unlink(missing_ok=True)
        except OSError:
            pass
    user.avatar = f"/api/media/avatars/{name}"
    db.commit()
    return {"avatar": user.avatar}


@router.delete("/avatar")
def delete_avatar(
    user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> dict[str, Any]:
    name = (user.avatar or "").rsplit("/", 1)[-1]
    if name.startswith(f"u{user.id}-"):
        try:
            (_data_dir() / "media" / "avatars" / name).unlink(missing_ok=True)
        except OSError:
            pass
    user.avatar = ""
    db.commit()
    return {"avatar": ""}


@router.get("/api-configs")
def list_api_configs(
    user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> list[dict[str, Any]]:
    rows = db.scalars(
        select(UserApiConfig)
        .where(UserApiConfig.user_id == user.id)
        .order_by(UserApiConfig.id)
    ).all()
    return [_config_payload(row) for row in rows]


@router.post("/api-configs")
def create_api_config(
    payload: ApiConfigIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    _apply_validation(payload)
    models = _clean_models(payload.models)
    exists = db.scalar(
        select(UserApiConfig).where(
            UserApiConfig.user_id == user.id,
            UserApiConfig.provider_id == payload.provider_id,
        )
    )
    if exists is not None:
        raise HTTPException(409, "这个 Provider ID 已经用过了")
    cfg = UserApiConfig(
        user_id=user.id,
        provider_id=payload.provider_id,
        display_name=(payload.display_name or payload.provider_id).strip()[:60],
        base_url=payload.base_url.rstrip("/"),
        protocol=payload.protocol,
        api_key=encrypt(payload.api_key.strip()),
        models=json.dumps(models, ensure_ascii=False),
        chat_model=(payload.chat_model or (models[0] if models else "")).strip()[:80],
        vision_model=(payload.vision_model or (models[0] if models else "")).strip()[
            :80
        ],
    )
    db.add(cfg)
    db.commit()
    db.refresh(cfg)
    return _config_payload(cfg)


@router.patch("/api-configs/{config_id}")
def update_api_config(
    config_id: int,
    payload: ApiConfigPatch,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    cfg = db.get(UserApiConfig, config_id)
    if cfg is None or cfg.user_id != user.id:
        raise HTTPException(404, "配置不存在")
    if payload.display_name is not None:
        cfg.display_name = payload.display_name.strip()[:60]
    if payload.base_url is not None:
        if not payload.base_url.startswith(("http://", "https://")):
            raise HTTPException(422, "API 地址需以 http:// 或 https:// 开头")
        cfg.base_url = payload.base_url.rstrip("/")
    if payload.protocol is not None:
        if payload.protocol not in {"openai", "anthropic"}:
            raise HTTPException(422, "API 协议只支持 OpenAI / Anthropic")
        cfg.protocol = payload.protocol
    if payload.api_key:
        if len(payload.api_key.strip()) > 255:
            raise HTTPException(422, "密钥过长")
        cfg.api_key = encrypt(payload.api_key.strip())
    elif cfg.api_key and not cfg.api_key.startswith("enc:v1:"):
        cfg.api_key = encrypt(cfg.api_key)
    if payload.models is not None:
        cfg.models = json.dumps(_clean_models(payload.models), ensure_ascii=False)
    if payload.chat_model is not None:
        cfg.chat_model = payload.chat_model.strip()[:80]
    if payload.vision_model is not None:
        cfg.vision_model = payload.vision_model.strip()[:80]
    db.commit()
    db.refresh(cfg)
    return _config_payload(cfg)


@router.delete("/api-configs/{config_id}")
def delete_api_config(
    config_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    cfg = db.get(UserApiConfig, config_id)
    if cfg is None or cfg.user_id != user.id:
        raise HTTPException(404, "配置不存在")
    db.delete(cfg)
    db.commit()
    return {"ok": True}


@router.get("/api-usage")
def api_usage(
    user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> dict[str, Any]:
    rows = db.scalars(
        select(UserApiConfig)
        .where(UserApiConfig.user_id == user.id)
        .order_by(UserApiConfig.id)
    ).all()
    today = datetime.now()
    days = [
        (today - timedelta(days=offset)).strftime("%Y-%m-%d")
        for offset in range(6, -1, -1)
    ]
    daily_rows = {
        row.day: row
        for row in db.scalars(
            select(UserApiDaily).where(
                UserApiDaily.user_id == user.id, UserApiDaily.day.in_(days)
            )
        ).all()
    }
    weekly = []
    for day in days:
        row = daily_rows.get(day)
        weekly.append(
            {
                "day": day,
                "calls": row.calls if row else 0,
                "prompt_tokens": row.prompt_tokens if row else 0,
                "completion_tokens": row.completion_tokens if row else 0,
                "tokens": (row.prompt_tokens + row.completion_tokens) if row else 0,
                "cost": round(row.cost, 4) if row else 0.0,
            }
        )
    return {
        "total_calls": sum(row.calls for row in rows),
        "total_tokens": sum(row.prompt_tokens + row.completion_tokens for row in rows),
        "cost": round(sum(row.cost for row in rows), 4),
        "weekly": weekly,
        "items": [
            {
                "id": row.id,
                "provider_id": row.provider_id,
                "display_name": row.display_name,
                "calls": row.calls,
                "tokens": row.prompt_tokens + row.completion_tokens,
                "cost": round(row.cost, 4),
                "last_used_at": row.last_used_at.isoformat()
                if row.last_used_at
                else None,
            }
            for row in rows
        ],
    }


class UploadRulesIn(BaseModel):
    transcribe: str = ""
    slice_rule: str = ""
    enrich: str = ""
    blacklist: list[str] = []


def _rules_payload(row: UserUploadRules | None) -> dict[str, Any]:
    from ..prompts import DEFAULT_BLACKLIST, DEFAULT_RULES

    defaults = {
        "transcribe": DEFAULT_RULES["transcribe"],
        "slice_rule": DEFAULT_RULES["slice_rule"],
        "enrich": DEFAULT_RULES["enrich"],
        "blacklist": DEFAULT_BLACKLIST,
    }
    rules = {
        "transcribe": (row.transcribe if row else "") or "",
        "slice_rule": (row.slice_rule if row else "") or "",
        "enrich": (row.enrich if row else "") or "",
    }
    blacklist = (
        [item.strip() for item in (row.blacklist or "").splitlines() if item.strip()]
        if row
        else []
    )
    return {
        "rules": rules,
        "blacklist": blacklist or defaults["blacklist"],
        "defaults": defaults,
        "customized": bool(
            row and (row.transcribe or row.slice_rule or row.enrich or row.blacklist)
        ),
    }


@router.get("/upload-rules")
def get_upload_rules(
    user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> dict[str, Any]:
    row = db.scalar(select(UserUploadRules).where(UserUploadRules.user_id == user.id))
    return _rules_payload(row)


@router.put("/upload-rules")
def put_upload_rules(
    payload: UploadRulesIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    def clean(value: str) -> str:
        return value.strip()[:20000]

    words = [word.strip()[:40] for word in payload.blacklist if word.strip()][:200]
    row = db.scalar(select(UserUploadRules).where(UserUploadRules.user_id == user.id))
    if row is None:
        row = UserUploadRules(user_id=user.id)
        db.add(row)
    row.transcribe = clean(payload.transcribe)
    row.slice_rule = clean(payload.slice_rule)
    row.enrich = clean(payload.enrich)
    row.blacklist = "\n".join(words)
    db.commit()
    db.refresh(row)
    return _rules_payload(row)
