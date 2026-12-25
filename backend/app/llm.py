"""OpenAI compatible providers with per-channel cooldown."""

from __future__ import annotations

import asyncio
import json
import threading
import time
from contextvars import ContextVar
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Callable

import httpx
from openai import AsyncOpenAI, OpenAI
from sqlalchemy import select

from .ai_quota import (
    PLATFORM_QUOTA_MESSAGE,
    PlatformQuotaExceeded,
    clear_platform_exhausted,
    mark_platform_exhausted,
)
from .config import settings
from .keys import decrypt
from .models import User, UserApiConfig


@dataclass(frozen=True)
class Provider:
    name: str
    base_url: str
    api_key: str = field(repr=False)
    chat_model: str
    vision_model: str


_cooldowns: dict[tuple[str, str], float] = {}
_cooldown_lock = threading.Lock()


_usage_sink: ContextVar[dict | None] = ContextVar("llm_usage_sink", default=None)

# Display estimate only, in CNY per million input/output tokens.
PRICES_CNY = {"gpt-4o-mini": (1.08, 4.32)}


def estimate_cost(model: str, prompt_tokens: int, completion_tokens: int) -> float:
    price_in, price_out = PRICES_CNY.get(model.lower(), (2.0, 8.0))
    return round(
        prompt_tokens / 1_000_000 * price_in
        + completion_tokens / 1_000_000 * price_out,
        6,
    )


class _CompletionsProxy:
    def __init__(self, inner):
        self._inner = inner

    def create(self, **kwargs):
        response = self._inner.create(**kwargs)
        sink = _usage_sink.get()
        usage = getattr(response, "usage", None)
        if sink is not None and usage is not None:
            sink["prompt"] += int(getattr(usage, "prompt_tokens", 0) or 0)
            sink["completion"] += int(getattr(usage, "completion_tokens", 0) or 0)
        return response

    def __getattr__(self, item):
        return getattr(self._inner, item)


class _ChatProxy:
    def __init__(self, inner):
        self._inner = inner
        self.completions = _CompletionsProxy(inner.completions)

    def __getattr__(self, item):
        return getattr(self._inner, item)


class _ClientProxy:
    def __init__(self, inner):
        self._inner = inner
        self.chat = _ChatProxy(inner.chat)

    def __getattr__(self, item):
        return getattr(self._inner, item)


@dataclass(frozen=True)
class Personal:
    provider: "Provider"
    config_id: int


_personal: ContextVar[Personal | None] = ContextVar("llm_personal", default=None)


def set_personal(provider: "Provider", config_id: int):
    """在当前任务上下文内优先使用用户自带的模型通道（失败自动回落到系统通道）。"""
    return _personal.set(Personal(provider=provider, config_id=config_id))


def clear_personal(token) -> None:
    _personal.reset(token)


def _record_personal_use(
    config_id: int, model: str, prompt_tokens: int = 0, completion_tokens: int = 0
) -> None:
    try:
        from sqlalchemy import select

        from .db import SessionLocal
        from .models import UserApiConfig, UserApiDaily

        cost = estimate_cost(model, prompt_tokens, completion_tokens)
        day = datetime.now().strftime("%Y-%m-%d")
        with SessionLocal() as db:
            cfg = db.get(UserApiConfig, config_id)
            if cfg is None:
                return
            cfg.calls = (cfg.calls or 0) + 1
            cfg.prompt_tokens = (cfg.prompt_tokens or 0) + prompt_tokens
            cfg.completion_tokens = (cfg.completion_tokens or 0) + completion_tokens
            cfg.cost = round((cfg.cost or 0.0) + cost, 6)
            cfg.last_used_at = datetime.now()
            row = db.scalar(
                select(UserApiDaily).where(
                    UserApiDaily.user_id == cfg.user_id, UserApiDaily.day == day
                )
            )
            if row is None:
                row = UserApiDaily(
                    user_id=cfg.user_id,
                    day=day,
                    calls=0,
                    prompt_tokens=0,
                    completion_tokens=0,
                    cost=0.0,
                )
                db.add(row)
            row.calls = (row.calls or 0) + 1
            row.prompt_tokens = (row.prompt_tokens or 0) + prompt_tokens
            row.completion_tokens = (row.completion_tokens or 0) + completion_tokens
            row.cost = round((row.cost or 0.0) + cost, 6)
            db.commit()
    except Exception:  # noqa: BLE001 - 统计失败不影响主流程
        pass


def reset_provider(provider_id):
    with _cooldown_lock:
        for lane in list(_cooldowns):
            if lane[1] == f"official-{provider_id}":
                _cooldowns.pop(lane, None)
    clear_platform_exhausted()


def official_providers(kind):
    from .db import SessionLocal
    from .runtime import provider_query

    with SessionLocal() as db:
        rows = db.scalars(provider_query()).all()
        if not rows:
            return None
        result = []
        for row in rows:
            if row.role == "disabled":
                continue
            try:
                key = decrypt(row.api_key)
            except RuntimeError:
                continue
            models = json.loads(row.models)
            chat = row.chat_model or (models[0] if models else "")
            if kind == "verify":
                chat = row.verify_model or chat
            result.append(
                Provider(
                    f"official-{row.id}",
                    row.base_url,
                    key,
                    chat,
                    row.vision_model or chat,
                )
            )
        return result


def providers(kind="chat"):
    result = []
    personal = _personal.get()
    if personal:
        result.append(personal.provider)
    managed = official_providers(kind)
    if managed is not None:
        return [
            p
            for p in result + managed
            if (p.vision_model if kind == "vision" else p.chat_model)
        ]
    for name in ("primary", "fallback"):
        prefix = "llm_" if name == "primary" else "llm_fallback_"

        def field(key):
            return getattr(settings, prefix + key).strip()

        if field("api_key") and field("base_url"):
            chat = field("chat_model")
            if kind == "verify" and name == "primary":
                chat = settings.llm_verify_model.strip() or chat
            result.append(
                Provider(
                    name,
                    field("base_url").rstrip("/"),
                    field("api_key"),
                    chat,
                    field("vision_model"),
                )
            )
    return [p for p in result if (p.vision_model if kind == "vision" else p.chat_model)]


def has_providers(kind: str = "chat") -> bool:
    return bool(providers(kind))


def _is_quota_error(exc: Exception) -> bool:
    if _status_of(exc) in (402, 403, 429):
        return True
    text = str(exc).lower()
    return any(word in text for word in ("quota", "额度", "余额", "insufficient"))


def _status_of(exc: Exception) -> int | None:
    code = getattr(exc, "status_code", None)
    if isinstance(code, int):
        return code
    response = getattr(exc, "response", None)
    code = getattr(response, "status_code", None)
    return code if isinstance(code, int) else None


def _now() -> float:
    return time.monotonic()


def _lane(kind: str, provider: Provider) -> tuple[str, str]:
    return (kind, provider.name)


def is_available(provider: Provider, kind: str = "chat") -> bool:
    with _cooldown_lock:
        return _now() >= _cooldowns.get(_lane(kind, provider), 0.0)


def note_failure(provider: Provider, exc: Exception, kind: str = "chat") -> None:
    status = _status_of(exc)
    if status in (401, 402, 403):
        seconds = 600.0
    elif status == 429:
        seconds = 60.0
    elif status in (400, 413, 415, 422):
        # An unsupported page or context is local to this request.
        return
    else:
        seconds = 30.0
    with _cooldown_lock:
        _cooldowns[_lane(kind, provider)] = _now() + seconds


def note_success(provider: Provider, kind: str = "chat") -> None:
    with _cooldown_lock:
        _cooldowns.pop(_lane(kind, provider), None)


def build_client(provider: Provider, timeout: float) -> Any:
    client = OpenAI(
        api_key=provider.api_key,
        base_url=provider.base_url,
        timeout=timeout,
        http_client=httpx.Client(follow_redirects=False, timeout=timeout),
        max_retries=0,
    )
    return client


def call(
    kind: str,
    timeout: float,
    fn: Callable[[OpenAI, str, Provider], Any],
) -> Any:
    """按通道顺序调用；kind 为 `chat` 或 `vision`。失败信息不回显服务商响应。"""
    last_exc: Exception | None = None
    platform_quota_failure = False
    for provider in providers(kind):
        if not is_available(provider, kind):
            continue
        if kind == "vision" and not provider.vision_model:
            continue
        model = provider.vision_model if kind == "vision" else provider.chat_model
        personal_usage = None
        sink_token = None
        if provider.name.startswith("personal-"):
            sink_token = _usage_sink.set({"prompt": 0, "completion": 0})
        try:
            with build_client(provider, timeout) as client:
                result = fn(_ClientProxy(client), model, provider)
        except Exception as exc:  # noqa: BLE001 - 逐通道回退
            if sink_token is not None:
                _usage_sink.reset(sink_token)
                sink_token = None
            if not provider.name.startswith("personal-") and _is_quota_error(exc):
                platform_quota_failure = True
            note_failure(provider, exc, kind)
            last_exc = exc
            continue
        if sink_token is not None:
            personal_usage = _usage_sink.get()
            _usage_sink.reset(sink_token)
            sink_token = None
        note_success(provider, kind)
        if not provider.name.startswith("personal-"):
            clear_platform_exhausted()
        if provider.name.startswith("personal-"):
            try:
                _record_personal_use(
                    int(provider.name.split("-", 1)[1]),
                    model,
                    int((personal_usage or {}).get("prompt", 0)),
                    int((personal_usage or {}).get("completion", 0)),
                )
            except ValueError:
                pass
        return result
    if platform_quota_failure:
        mark_platform_exhausted()
        raise PlatformQuotaExceeded(PLATFORM_QUOTA_MESSAGE)
    if last_exc is not None:
        raise RuntimeError("模型调用失败") from None
    raise RuntimeError("没有可用的模型通道（密钥缺失或全部处于冷却期）")


def use_personal(db, user_id: int):
    """用户在「API 设置」里选了自带 key 时，本次批改优先走他的通道。

    没有配置或仍是官方通道时返回 None，调用方无需处理。
    """
    prefs = db.scalar(select(User.preferences).where(User.id == user_id))
    try:
        mode = str(json.loads(prefs or "{}").get("api_mode") or "official")
    except Exception:  # noqa: BLE001
        mode = "official"
    if mode != "personal":
        return None
    cfg = db.scalar(
        select(UserApiConfig)
        .where(UserApiConfig.user_id == user_id, UserApiConfig.api_key != "")
        .order_by(UserApiConfig.id)
    )
    if cfg is None:
        return None
    models = json.loads(cfg.models or "[]")
    fallback = models[0] if models else ""
    provider = Provider(
        name=f"personal-{cfg.id}",
        base_url=cfg.base_url,
        api_key=decrypt(cfg.api_key),
        chat_model=cfg.chat_model or fallback,
        vision_model=cfg.vision_model or fallback,
    )
    return set_personal(provider, cfg.id)


usage: ContextVar[dict] = ContextVar("task_usage")


def empty_usage():
    return dict(prompt_tokens=0, completion_tokens=0, estimated_cost_cny=0.0)


async def complete(kind, system, payload):
    """Use cancellable requests. Never persist provider exceptions."""
    content = (
        payload
        if isinstance(payload, list)
        else json.dumps(payload, ensure_ascii=False)
    )
    channels = providers(kind)
    if channels and not any(is_available(p, kind) for p in channels):
        # A single transient failure must not immediately skip every queued page.
        with _cooldown_lock:
            delay = min(_cooldowns.get(_lane(kind, p), 0) for p in channels) - _now()
        if 0 < delay <= 60:
            await asyncio.sleep(delay + 0.02)
    for p in channels:
        if not is_available(p, kind):
            continue
        model = p.vision_model if kind == "vision" else p.chat_model
        try:
            timeout = (
                settings.vision_timeout if kind == "vision" else settings.chat_timeout
            )
            async with AsyncOpenAI(
                api_key=p.api_key,
                base_url=p.base_url,
                timeout=timeout,
                max_retries=0,
                http_client=httpx.AsyncClient(follow_redirects=False, timeout=timeout),
            ) as client:
                response = await client.chat.completions.create(
                    model=model,
                    messages=[
                        {"role": "system", "content": system},
                        {"role": "user", "content": content},
                    ],
                    max_tokens=8192 if kind in ("vision", "chat") else 2048,
                    temperature=0.1,
                )
        except Exception as exc:
            note_failure(p, exc, kind)
            continue
        note_success(p, kind)
        u = response.usage
        a, b = (u.prompt_tokens or 0, u.completion_tokens or 0) if u else (0, 0)
        sink = usage.get(None)
        if sink is not None:
            sink["prompt_tokens"] += a
            sink["completion_tokens"] += b
            sink["estimated_cost_cny"] = round(
                sink["estimated_cost_cny"] + estimate_cost(model, a, b), 6
            )
        personal = _personal.get()
        if personal and personal.provider == p:
            _record_personal_use(personal.config_id, model, a, b)
        if not response.choices:
            continue
        value = (response.choices[0].message.content or "").strip()
        for key in channels:
            if len(key.api_key) >= 6:
                value = value.replace(key.api_key, "[已隐藏]")
        if getattr(response.choices[0], "finish_reason", None) == "length":
            continue
        if kind == "vision" and value:
            return value
        try:
            data = json.loads(
                value.removeprefix("```json")
                .removeprefix("```")
                .removesuffix("```")
                .strip()
            )
            if isinstance(data, dict):
                return data
        except ValueError:
            continue
    raise RuntimeError("模型暂不可用或输出异常")
