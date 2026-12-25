"""入库前质检：模型整理完的题目先过一遍硬规则，不通过就不让入库。

只查**结构性错误**（会让判分失效的那种），不评价内容好不好：
空答案、填空空位数与答案段数不符、选择题答案越界、判断题答案非 √/×、章内重复、题干残留"答案："。
内容质量（错字、答案对不对）这里查不出来，仍需抽样人工看。
"""

from __future__ import annotations

import re
from typing import Any

QUESTION_TYPES = {"term", "choice", "blank", "judge", "essay"}
LET = "ABCDEFGH"
_ANSWER_MARK_RE = re.compile(r"(参考答案|答案|正确答案)\s*[:：]")
_YEAR_RE = re.compile(r"^(?:19|20)\d{2}$")


def _norm(text: str) -> str:
    return "".join((text or "").split())


def _segments(answer: str) -> list[str]:
    return [s for s in re.split(r"[；;]", answer or "") if s.strip()]


def check_items(items: list[dict[str, Any]]) -> dict[str, Any]:
    """返回 {ok, error_count, warning_count, issues:[...], stats:{...}}。"""
    issues: list[dict[str, Any]] = []
    seen: dict[str, int] = {}

    def add(
        severity: str, index: int, code: str, message: str, item: dict[str, Any]
    ) -> None:
        issues.append(
            {
                "severity": severity,
                "index": index,
                "code": code,
                "type": item.get("type", ""),
                "message": message,
                "stem": str(item.get("question") or item.get("stem") or "")[:40],
            }
        )

    for index, item in enumerate(items):
        qtype = str(item.get("type") or "").strip()
        # 上传路径用 question，入库接口用 stem，两种都要认
        stem = str(item.get("question") or item.get("stem") or "").strip()
        answer = str(item.get("answer") or "").strip()
        options = [str(o).strip() for o in (item.get("options") or [])]
        analysis = str(item.get("analysis") or "").strip()

        if qtype not in QUESTION_TYPES:
            add("error", index, "bad_type", f"题型非法：{qtype or '(空)'}", item)
            continue
        if not stem:
            add("error", index, "empty_stem", "题干为空", item)
            continue

        key = _norm(stem)
        if key in seen:
            add(
                "error",
                index,
                "duplicate_stem",
                f"与第 {seen[key] + 1} 题题干重复",
                item,
            )
        else:
            seen[key] = index

        if _ANSWER_MARK_RE.search(stem):
            add("error", index, "answer_in_stem", "题干里残留“答案：”字样", item)
        if len(stem) < 6 and qtype != "term":
            add("warn", index, "short_stem", "题干过短，可能是切题断了", item)
        if not answer:
            add("error", index, "empty_answer", "没有答案", item)

        holes = stem.count("（　）")
        if qtype == "blank":
            if holes == 0:
                add("error", index, "blank_no_hole", "填空题题干没有“（　）”空位", item)
            elif answer:
                segs = _segments(answer)
                if len(segs) != holes:
                    add(
                        "error",
                        index,
                        "blank_count_mismatch",
                        f"空位 {holes} 个，答案 {len(segs)} 段",
                        item,
                    )
        elif qtype == "choice":
            if len(options) < 2:
                add(
                    "error",
                    index,
                    "choice_options",
                    f"选项只有 {len(options)} 个",
                    item,
                )
            elif len(options) not in (4, 5):
                add(
                    "warn",
                    index,
                    "choice_options",
                    f"选项 {len(options)} 个，常见是 4~5 个",
                    item,
                )
            for opt in options:
                if re.match(r"^\s*[A-Ha-h]\s*[.．、:：](\s|$)", opt):
                    add("warn", index, "option_prefix", "选项还带 A. 前缀", item)
                    break
            if answer:
                letters = set(re.findall(r"[A-H]", answer.upper()))
                bad = sorted(letters - set(LET[: len(options)]))
                if bad or not re.fullmatch("[A-H]+", answer.upper()):
                    add(
                        "error",
                        index,
                        "choice_answer",
                        f"答案 {answer!r} 超出选项范围",
                        item,
                    )
        elif qtype == "judge":
            if answer and answer not in {"√", "×"}:
                add("error", index, "judge_answer", f"判断答案为 {answer!r}", item)

        if qtype in {"choice", "judge"} and not analysis:
            add("warn", index, "no_analysis", "缺辨析", item)
        year_tag = str(item.get("year_tag") or "").strip()
        if year_tag:
            for token in re.split(r"[、,，]", year_tag):
                if token and not _YEAR_RE.match(token):
                    add("warn", index, "bad_year", f"年份格式可疑：{token}", item)
                    break

    errors = sum(1 for i in issues if i["severity"] == "error")
    warnings = sum(1 for i in issues if i["severity"] == "warn")
    stats = {
        "total": len(items),
        "by_type": {
            t: sum(1 for i in items if i.get("type") == t)
            for t in sorted(QUESTION_TYPES)
        },
        "empty_answer": sum(1 for i in items if not str(i.get("answer") or "").strip()),
        "empty_analysis": sum(
            1 for i in items if not str(i.get("analysis") or "").strip()
        ),
    }
    return {
        "ok": errors == 0,
        "verified_count": sum(i.get("verify_status") == "verified" for i in items),
        "flagged_count": sum(i.get("verify_status") == "flagged" for i in items),
        "error_count": errors,
        "warning_count": warnings,
        "issues": issues[:50],
        "stats": stats,
    }
