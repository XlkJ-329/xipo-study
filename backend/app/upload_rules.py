"""用户级上传规则：识别 / 切题 / 补答案的提示词覆盖，以及广告词黑名单。

默认值就是 prompts.py 里现在用的那一套；用户只在「更多 → 上传规则」里改自己的，
不改全局。
"""

from __future__ import annotations

from contextvars import ContextVar
from typing import Any

_rules: ContextVar[dict[str, Any] | None] = ContextVar("upload_rules", default=None)


def set_rules(rules: dict[str, Any] | None):
    return _rules.set(rules or None)


def clear_rules(token) -> None:
    try:
        _rules.reset(token)
    except (ValueError, RuntimeError):
        pass


def current() -> dict[str, Any]:
    return _rules.get() or {}


def strip_blacklist(text: str, words: list[str]) -> str:
    """按行删掉命中广告词的内容；整行都是水印/公众号的直接丢弃。"""
    if not text or not words:
        return text
    cleaned = [word.strip() for word in words if word and word.strip()]
    if not cleaned:
        return text
    kept: list[str] = []
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped:
            kept.append(line)
            continue
        if any(word in stripped for word in cleaned):
            continue
        kept.append(line)
    return "\n".join(kept)
