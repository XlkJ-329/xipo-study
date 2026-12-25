"""Sliding windows limited by both page count and text size."""

import re
import unicodedata
from collections import Counter

from ... import llm, prompts
from ...config import settings
from ...qa_service import QUESTION_TYPES
from ...schemas import UploadItemIn

MAX_TEXT = 12000
_TRUE_MARKS = {"√", "✓", "对", "正确", "t", "true", "yes", "是"}
_FALSE_MARKS = {"×", "✗", "✕", "错", "错误", "f", "false", "no", "否"}
_CHOICE_LABEL_RE = re.compile(
    r"(?:参考答案|标准答案|正确答案|答案|answer|ans)\s*[:：】\]\s]*([A-Ha-h](?:[\s、,，/]*[A-Ha-h])*)(?![A-Za-z])",
    re.I,
)
_CHOICE_INLINE_RE = re.compile(
    r"(?<=[^\s\n(（])[（(]\s*([A-Ha-h](?:[\s、,，/]*[A-Ha-h])*)\s*[）)]"
)
_CHOICE_NUM_RE = re.compile(
    r"(?:^|[\s，,；;])(\d{1,3})\s*[.、)）:：-]\s*([A-Ha-h]+)(?=\s*(?:$|\n|\d{1,3}\s*[.、)）:：-]|[，,；;]))"
)
_JUDGE_INSTR_RE = re.compile(
    r"[（(][^）)\n]*(?:(?:√|✓|对|正确)[^）)\n]*(?:×|✗|✕|错|错误)|(?:×|✗|✕|错|错误)[^）)\n]*(?:√|✓|对|正确))[^）)\n]*[）)]"
)
_JUDGE_TOK = r"(√|✓|×|✗|✕|正确|错误|对|错|true|false|t|f)"
_JUDGE_LABEL_RE = re.compile(
    rf"(?:参考答案|标准答案|正确答案|答案|answer|ans)\s*[:：】\]\s]*{_JUDGE_TOK}(?![A-Za-z])",
    re.I,
)
_JUDGE_INLINE_RE = re.compile(
    rf"(?<=[^\s\n(（])[（(]\s*{_JUDGE_TOK}\s*[）)]",
    re.I,
)
_JUDGE_NUM_RE = re.compile(
    rf"(?:^|[\s，,；;])(\d{{1,3}})\s*[.、)）:：-]\s*{_JUDGE_TOK}(?=\s*(?:$|\n|\d{{1,3}}\s*[.、)）:：-]|[，,；;]))",
    re.I,
)
_QNUM_RE = re.compile(r"^\s*(?:第\s*)?(\d{1,3})\s*(?:题|[.、)）])")
_ANSWER_SECTION_RE = re.compile(r"(?:参考答案|标准答案|答案|answer\s*key)", re.I)


def _norm_choice(value):
    return "".join(sorted(set(re.findall(r"[A-H]", value.upper()))))


def _norm_judge(value):
    key = re.sub(r"\s+", "", value).lower()
    if key in _TRUE_MARKS:
        return True
    if key in _FALSE_MARKS:
        return False
    return None


def has_original_answer(item, source_text):
    """Verify that an extracted answer is explicitly printed in the source text."""
    kind = item["type"]
    raw_ans = str(item["answer"] or "").strip()
    if not raw_ans:
        return False
    qnum_m = _QNUM_RE.match(item["question"] or "")
    qnum = qnum_m.group(1) if qnum_m else None

    if kind == "choice":
        target = _norm_choice(raw_ans)
        if not target:
            return False
        if any(_norm_choice(m.group(1)) == target for m in _CHOICE_LABEL_RE.finditer(source_text)):
            return True
        if any(_norm_choice(m.group(1)) == target for m in _CHOICE_INLINE_RE.finditer(source_text)):
            return True
        numbered = list(_CHOICE_NUM_RE.finditer(source_text))
        if qnum is not None:
            return any(m.group(1) == qnum and _norm_choice(m.group(2)) == target for m in numbered)
        if len(numbered) >= 2 or _ANSWER_SECTION_RE.search(source_text):
            return any(_norm_choice(m.group(2)) == target for m in numbered)
        return False

    if kind == "judge":
        target = _norm_judge(raw_ans)
        if target is None:
            return False
        cleaned = _JUDGE_INSTR_RE.sub("", source_text)
        if any(_norm_judge(m.group(1)) is target for m in _JUDGE_LABEL_RE.finditer(cleaned)):
            return True
        if any(_norm_judge(m.group(1)) is target for m in _JUDGE_INLINE_RE.finditer(cleaned)):
            return True
        numbered = list(_JUDGE_NUM_RE.finditer(cleaned))
        if qnum is not None:
            return any(m.group(1) == qnum and _norm_judge(m.group(2)) is target for m in numbered)
        if len(numbered) >= 2 or _ANSWER_SECTION_RE.search(cleaned):
            return any(_norm_judge(m.group(2)) is target for m in numbered)
        return False

    evidence = re.sub(r"\s+", "", source_text)
    stem = re.sub(r"\s+", "", item["question"] or "")
    parts = [re.sub(r"\s+", "", p) for p in re.split(r"[；;]", raw_ans) if p.strip()] if kind == "blank" else [re.sub(r"\s+", "", raw_ans)]
    if not parts:
        return False
    has_label = bool(_ANSWER_SECTION_RE.search(source_text))
    for part in parts:
        if len(part) <= 2:
            pat = re.compile(
                rf"(?:(?:参考答案|标准答案|正确答案|答案|answer|ans)\s*[:：】\]\s]*|[（(]\s*){re.escape(part)}(?:\s*[）)]|(?![\w\u4e00-\u9fff]))",
                re.I,
            )
            if not pat.search(source_text):
                return False
        elif part not in evidence or (part in stem and not has_label):
            return False
    return True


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
        raw_source = "\n".join(source.values())
        if has_original_answer(item, raw_source):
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
