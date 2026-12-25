"""Sliding windows limited by both page count and text size."""

import re
import unicodedata
from collections import Counter

from ... import llm, prompts
from ...config import settings
from ...qa_service import QUESTION_TYPES
from ...schemas import UploadItemIn

MAX_TEXT = 12000


def windows(pages, size=None, overlap=None):
    size = size or settings.upload_chunk_pages
    overlap = min(
        size - 1, settings.upload_chunk_overlap_pages if overlap is None else overlap
    )
    for start in range(0, len(pages), size - overlap):
        yield pages[start : start + size]
        if start + size >= len(pages):
            break


def chunks(pages, text):
    for window in windows(pages):
        current = []
        length = 0
        for page in window:
            for pos in range(0, len(text[page]), MAX_TEXT - 200):
                end = min(len(text[page]), pos + MAX_TEXT)
                if length + end - pos > MAX_TEXT:
                    yield current
                    current = []
                    length = 0
                current.append([page, pos, end])
                length += end - pos
                if end == len(text[page]):
                    break
        if current:
            yield current


def distribute(counts, n):
    quotas = [Counter() for _ in range(n)]
    if n:
        index = 0
        for k, v in counts.items():
            for _ in range(v):
                quotas[index % n][k] += 1
                index += 1
    return quotas


def fingerprint(item):
    stem = unicodedata.normalize("NFC", item["question"]).replace("？", "?")
    stem = re.sub(r"^\s*(?:第\d+题|[0-9]+[.、]\s*(?!\d))", "", stem)
    return (
        item["type"],
        re.sub(r"\s+", "", stem).rstrip("。?"),
        tuple(item["options"]),
    )


def merge(existing, incoming, limits):
    seen = {fingerprint(i): i for i in existing}
    used = Counter(i["type"] for i in existing)
    for item in incoming:
        key = fingerprint(item)
        prev = seen.get(key)
        if prev is not None:
            if (
                prev.get("answer_origin") != "original"
                and item["answer_origin"] == "original"
            ):
                prev.update(item)
            continue
        if limits and used[item["type"]] >= limits.get(item["type"], 0):
            continue
        existing.append(item)
        seen[key] = item
        used[item["type"]] += 1
    return existing


def normalize(raw, source, task):
    ref = raw.get("source_ref") or {}
    excerpt = str(ref.get("excerpt") or "").strip()[:200]
    actual = [p for p, s in source.items() if excerpt and excerpt in s]
    claimed = ref.get("pages") or []
    pages = [p for p in actual if p in claimed] or actual[:1]
    if not pages and task.task_mode == "generate":
        raise ValueError("missing source")
    if not pages:
        pages = [
            p for p, s in source.items() if raw.get("question") and raw["question"] in s
        ][:1]
        excerpt = raw["question"][:200] if pages else ""
    item = UploadItemIn.model_validate(
        {
            **raw,
            "source_ref": dict(pages=pages, excerpt=excerpt),
            "verify_status": "unchecked",
            "verify_note": "",
            "answer_origin": "ai_generated",
        }
    ).model_dump()
    if not item["question"] or item["type"] not in QUESTION_TYPES:
        raise ValueError()
    if task.task_mode == "extract" and item["answer"]:
        # Do not label an unsupported model answer as the printed answer.
        evidence = re.sub(r"\s+", "", "\n".join(source.values()))
        answer = re.sub(r"\s+", "", item["answer"])
        if answer in evidence:
            item["answer_origin"] = "original"
        else:
            item["answer"] = ""
    item["year_tag"] = item["year_tag"] or task.default_year_tag
    return item


async def generate(task, plan, text):
    source = {p: text[p][start:end] for p, start, end in plan["parts"]}
    action = "generate" if task.task_mode == "generate" else "slice_rule"
    payload = dict(pages=source)
    if action == "generate":
        payload.update(target_counts=plan["counts"], difficulty=task.difficulty)
    result = await llm.complete("chat", prompts.prompt(task.subject, action), payload)
    if not isinstance(result.get("items"), list):
        raise ValueError()
    valid = []
    invalid = False
    for raw in result["items"]:
        try:
            valid.append(normalize(raw, source, task))
        except (ValueError, TypeError, AttributeError):
            invalid = True
    return valid, invalid or (action == "generate" and not valid)


async def enrich(item, subject, instruction=""):
    data = {k: item[k] for k in ("question", "options", "type", "source_ref")}
    data["instruction"] = instruction[:1000]
    result = await llm.complete("enrich", prompts.prompt(subject, "enrich"), data)
    if not isinstance(result.get("answer"), str) or not result["answer"].strip():
        raise ValueError()
    item.update(
        answer=result["answer"].strip(),
        analysis=str(result.get("analysis") or ""),
        pitfall=str(result.get("pitfall") or ""),
        answer_origin="ai_generated",
        verify_status="unchecked",
        verify_note="",
    )
