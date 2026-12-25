"""主观题（term / essay）批改：只调用模型 API，不做本地关键词兜底。"""

from __future__ import annotations

import json
import logging
import re
from typing import Any

from openai import OpenAI

from . import llm
from .config import settings
from .models import Question
from .prompts import GRADING_SYSTEM_PROMPT, build_grading_user_prompt

logger = logging.getLogger("xipo.grading")


def _parse_json_object(text: str) -> dict[str, Any] | None:
    cleaned = re.sub(r"```(?:json|JSON)?", "", text or "").replace("```", "").strip()
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start == -1 or end == -1 or end <= start:
        return None
    try:
        data = json.loads(cleaned[start : end + 1])
    except ValueError:
        return None
    return data if isinstance(data, dict) else None


def _as_string_list(value: Any) -> list[str]:
    if isinstance(value, list):
        return [str(item).strip() for item in value if str(item).strip()]
    if isinstance(value, str) and value.strip():
        return [value.strip()]
    return []


def _blanks_from(data: dict[str, Any]) -> list[dict[str, Any]]:
    """把模型返回的 blanks 数组规范化成 [{index,student,expected,correct,note}]。"""
    raw = data.get("blanks")
    if not isinstance(raw, list):
        return []
    out: list[dict[str, Any]] = []
    for pos, item in enumerate(raw, start=1):
        if not isinstance(item, dict):
            continue
        try:
            index = int(item.get("index") or pos)
        except (TypeError, ValueError):
            index = pos
        out.append(
            {
                "index": index,
                "student": str(item.get("student") or "").strip()[:200],
                "expected": str(item.get("expected") or "").strip()[:200],
                "correct": bool(item.get("correct")),
                "note": str(item.get("note") or "").strip()[:80],
            }
        )
    return out


class _BadCompletion(Exception):
    """HTTP 200 但内容不可解析：多半是思考占满输出上限被截断，换个通道/再来一轮。"""


GRADING_MAX_TOKENS = 2048
GRADING_TIMEOUT = 30.0


def _remote_grade(question: Question, user_answer: str) -> dict[str, Any]:
    def _request(
        api_client: OpenAI, model: str, provider: llm.Provider
    ) -> dict[str, Any]:
        response = api_client.chat.completions.create(
            model=model,
            messages=[
                {"role": "system", "content": GRADING_SYSTEM_PROMPT},
                {
                    "role": "user",
                    "content": build_grading_user_prompt(
                        question.question,
                        question.answer,
                        question.analysis,
                        question.pitfall,
                        user_answer,
                        question.type,
                    ),
                },
            ],
            temperature=0.1,
            max_tokens=GRADING_MAX_TOKENS,
            response_format={"type": "json_object"},
            stream=False,
        )
        choice = response.choices[0]
        content = str(choice.message.content or "")
        if provider.api_key and provider.api_key in content:
            raise _BadCompletion("上游响应不安全")
        data = _parse_json_object(content)
        if not data:
            raise _BadCompletion(
                f"{provider.name} 输出不可解析（finish={getattr(choice, 'finish_reason', '?')}，"
                f"{len(content)} 字符）"
            )
        return data

    last_error: Exception | None = None
    # 单次 llm.call 内部已按「个人自带 → 平台 → 备用」回退；整轮失败再重来一次。
    for attempt in range(2):
        try:
            data = llm.call(
                "chat", min(settings.chat_timeout, GRADING_TIMEOUT), _request
            )
        except Exception as exc:  # noqa: BLE001 - 交给下一轮或接口层
            last_error = exc
            logger.warning(
                "AI 批改调用失败（第 %s/2 轮）：%s", attempt + 1, type(exc).__name__
            )
            continue

        raw_score = data.get("score")
        try:
            score = int(round(float(raw_score)))
        except (TypeError, ValueError):
            last_error = ValueError("模型未返回合法 score")
            logger.warning("AI 批改结果缺少 score（第 %s/2 轮）", attempt + 1)
            continue
        score = max(0, min(100, score))
        matched = _as_string_list(data.get("matched_points"))
        missed = _as_string_list(data.get("missed_points"))
        feedback = str(data.get("feedback") or "").strip()
        blanks: list[dict[str, Any]] = []
        if question.type == "blank":
            blanks = _blanks_from(data)
            if not blanks:
                last_error = ValueError("填空题批改未返回逐空结论")
                logger.warning("填空题批改缺少逐空结论（第 %s/2 轮）", attempt + 1)
                continue
            good = sum(1 for b in blanks if b["correct"])
            score = int(round(good * 100 / len(blanks)))
            passed = good == len(blanks)
        else:
            passed = score >= 70
        if not feedback:
            feedback = f"AI 批改得分 {score}，命中 {len(matched)} 个采分点，遗漏 {len(missed)} 个。"
        return {
            "score": score,
            "is_pass": passed,
            "blanks": blanks,
            "matched_points": matched,
            "missed_points": missed,
            "feedback": feedback[:500],
        }

    raise last_error or ValueError("AI 批改未返回可用结果")


def grade_subjective(
    question: Question, user_answer: str, db=None, user_id: int | None = None
) -> dict[str, Any]:
    """返回 {score,is_pass,matched_points,missed_points,feedback,blanks}；失败直接抛给接口层。"""
    user_answer = (user_answer or "").strip()
    if not user_answer:
        raise ValueError("作答不能为空")
    token = (
        llm.use_personal(db, user_id)
        if (db is not None and user_id is not None)
        else None
    )
    try:
        if not llm.has_providers("chat"):
            raise RuntimeError("未配置 AI 批改通道")
        return _remote_grade(question, user_answer)
    finally:
        if token is not None:
            llm.clear_personal(token)
