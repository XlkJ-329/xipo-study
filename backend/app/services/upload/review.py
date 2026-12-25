from __future__ import annotations

import json
import re
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ...helpers import normalize_question_text
from ...models import Book, Chapter, Question, UploadTask
from ...qa_service import check_items
from ...schemas import UploadItemIn
from .files import cleanup_task_dir
from .tasks import _task_payload, get_task_for_user


def _validate_confirm_item(item: UploadItemIn, index: int) -> dict[str, Any]:
    label = f"第 {index + 1} 题"
    qtype = (item.type or "").strip().lower()
    if qtype not in ("term", "choice", "blank", "judge", "essay"):
        raise HTTPException(status_code=422, detail=f"{label}题型不合法：{item.type!r}")
    question = (item.question or "").strip()
    if not question:
        raise HTTPException(status_code=422, detail=f"{label}题干为空")
    if len(question) > 5000:
        raise HTTPException(status_code=422, detail=f"{label}题干超过 5000 字")

    options = [
        str(option).strip() for option in (item.options or []) if str(option).strip()
    ]
    if qtype == "choice":
        if len(options) < 2:
            raise HTTPException(
                status_code=422, detail=f"{label}选择题至少需要 2 个选项"
            )
        options = options[:8]
    else:
        options = []

    answer = (item.answer or "").strip()
    if not answer:
        raise HTTPException(status_code=422, detail=f"{label}答案为空")
    if qtype == "choice":
        letters = re.findall(r"[A-H]", answer.upper())
        if not letters:
            raise HTTPException(
                status_code=422, detail=f"{label}选择题答案需为字母（如 A 或 AC）"
            )
        answer = "".join(letters[:8])
    elif qtype == "judge":
        normalized = answer.replace(" ", "")
        negative = {"×", "✗", "✘", "x", "X", "错", "错误", "false", "F", "f", "不对"}
        positive = {"√", "✓", "✔", "对", "正确", "true", "T", "t"}
        if normalized in negative:
            answer = "×"
        elif normalized in positive:
            answer = "√"
        else:
            raise HTTPException(
                status_code=422, detail=f"{label}判断题答案必须是 √ 或 ×"
            )
    elif qtype == "blank":
        answer = answer.replace(";", "；").replace("\n", "；")
    elif len(answer) > 10000:
        raise HTTPException(status_code=422, detail=f"{label}答案超过 10000 字")

    analysis = (item.analysis or "").strip()
    pitfall = (item.pitfall or "").strip()
    year_tag = (item.year_tag or "").strip()[:64]
    if len(analysis) > 2000 or len(pitfall) > 2000:
        raise HTTPException(status_code=422, detail=f"{label}解析/易错点超过 2000 字")
    return {
        "type": qtype,
        "question": question,
        "options": options,
        "answer": answer,
        "analysis": analysis,
        "pitfall": pitfall,
        "year_tag": year_tag,
    }


def confirm_upload_task(
    db: Session,
    task_id: str,
    user_id: int,
    items: list[UploadItemIn],
    visibility: str | None,
) -> dict[str, Any]:
    task = get_task_for_user(db, task_id, user_id)
    if task.status != "review_ready":
        raise HTTPException(status_code=409, detail="任务尚未完成识别，不能确认入库")
    if len(items) > 1000:
        raise HTTPException(status_code=422, detail="单次确认最多 1000 题")
    if visibility is not None and visibility not in ("private", "group", "shared"):
        raise HTTPException(
            status_code=422, detail="visibility 只能是 private / group / shared"
        )

    book = db.get(Book, task.book_id)
    if book is None:
        raise HTTPException(status_code=409, detail="任务关联的资料书已不存在")
    chapter = db.get(Chapter, task.chapter_id)
    if chapter is None or chapter.book_id != book.id:
        raise HTTPException(status_code=409, detail="任务关联的章节已不存在")

    if visibility is not None:
        if book.owner_id != user_id:
            if visibility != book.visibility:
                raise HTTPException(
                    status_code=403, detail="仅资料书所有者可修改可见性"
                )
        else:
            book.visibility = visibility

    # Only one concurrent confirmation may claim the draft.
    if not db.execute(
        update(UploadTask)
        .where(UploadTask.id == task_id, UploadTask.status == "review_ready")
        .values(status="completed")
    ).rowcount:
        raise HTTPException(409, "草稿已处理")
    existing = {
        normalize_question_text(text)
        for text in db.scalars(
            select(Question.question).where(Question.book_id == book.id)
        ).all()
    }

    inserted = 0
    skipped = 0
    for index, item in enumerate(items):
        clean = _validate_confirm_item(item, index)
        key = normalize_question_text(clean["question"])
        if key in existing:
            skipped += 1
            continue
        existing.add(key)
        db.add(
            Question(
                book_id=book.id,
                chapter_id=chapter.id,
                type=clean["type"],
                question=clean["question"],
                options=json.dumps(clean["options"], ensure_ascii=False),
                answer=clean["answer"],
                analysis=clean["analysis"],
                pitfall=clean["pitfall"],
                year_tag=clean["year_tag"],
                source_ref=item.source_ref.model_dump_json(),
            )
        )
        inserted += 1

    task.status = task.stage = "completed"
    task.parsed_items = json.dumps([i.model_dump() for i in items], ensure_ascii=False)
    task.qa_report = json.dumps(check_items(json.loads(task.parsed_items)))
    task.transcript = ""
    task.retry_plan = "[]"
    task.failed_units = "[]"
    task.error_message = ""
    db.commit()
    cleanup_task_dir(task_id)
    return {"inserted_count": inserted, "skipped_count": skipped, "book_id": book.id}


def list_upload_records(db: Session, user_id: int, limit: int = 40) -> dict[str, Any]:
    """上传记录：待处理（识别完但没人工审核）+ 已处理（已入库）。"""
    tasks = db.scalars(
        select(UploadTask)
        .where(
            UploadTask.user_id == user_id,
            UploadTask.status.in_(("review_ready", "completed")),
        )
        .order_by(UploadTask.created_at.desc(), UploadTask.id.desc())
        .limit(limit)
    ).all()
    titles = (
        {
            book.id: book
            for book in db.scalars(
                select(Book).where(Book.id.in_([task.book_id for task in tasks]))
            ).all()
        }
        if tasks
        else {}
    )
    pending: list[dict[str, Any]] = []
    done: list[dict[str, Any]] = []
    for task in tasks:
        try:
            items = json.loads(task.parsed_items) if task.parsed_items else []
        except (TypeError, ValueError):
            items = []
        if not isinstance(items, list):
            items = []
        counts: dict[str, int] = {}
        for item in items:
            kind = str(item.get("type") or "other")
            counts[kind] = counts.get(kind, 0) + 1
        book = titles.get(int(task.book_id or 0))
        entry = {
            "task_id": task.id,
            "status": task.status,
            "book_id": int(task.book_id or 0),
            "book_title": book.title if book else "",
            "subject": book.subject if book else "",
            "total": len(items),
            "counts": counts,
            "created_at": task.created_at.isoformat(timespec="seconds")
            if task.created_at
            else "",
        }
        (pending if task.status == "review_ready" else done).append(entry)
    return {"pending": pending, "done": done}


def get_task_items(db: Session, task_id: str, user_id: int) -> dict[str, Any]:
    task = get_task_for_user(db, task_id, user_id)
    payload = _task_payload(task)
    return payload


def save_task_items(
    db: Session, task_id: str, user_id: int, items: list[dict[str, Any]]
) -> dict[str, Any]:
    task = get_task_for_user(db, task_id, user_id)
    if task.status != "review_ready":
        raise HTTPException(status_code=409, detail="这条记录已经处理过了")
    if len(items) > 1000:
        raise HTTPException(422, "草稿最多 1000 题")
    original = json.loads(task.parsed_items)
    for i, item in enumerate(items):
        prior = original[i] if i < len(original) else {}
        if any(
            item.get(k) != prior.get(k)
            for k in ("type", "question", "options", "answer", "source_ref")
        ):
            item.update(verify_status="unchecked", verify_note="")
        else:
            item.update(
                verify_status=prior.get("verify_status", "unchecked"),
                verify_note=prior.get("verify_note", ""),
            )
    task.qa_report = json.dumps(check_items(items))
    task.parsed_items = json.dumps(items, ensure_ascii=False)
    db.commit()
    db.refresh(task)
    return _task_payload(task)
