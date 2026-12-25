from __future__ import annotations

import logging
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

logger = logging.getLogger("xipo.api")
from ..db import get_db
from ..helpers import (
    get_visible_book,
    get_visible_question,
    iso,
    overview,
)
from ..models import (
    PracticeSession,
    User,
    UserNote,
    now_local,
)
from ..schemas import (
    NoteIn,
    SessionCompleteIn,
)
from ..security import get_current_user

router = APIRouter()


def _practice_session_payload(session: PracticeSession) -> dict[str, Any]:
    return {
        "id": session.id,
        "user_id": session.user_id,
        "book_id": session.book_id,
        "mode": session.mode,
        "scope_label": session.scope_label or "",
        "total_count": int(session.total_count or 0),
        "correct_count": int(session.correct_count or 0),
        "accuracy": round(float(session.accuracy or 0.0), 2),
        "duration_seconds": int(session.duration_seconds or 0),
        "created_at": iso(session.created_at),
    }


def _session_aggregate_rows(rows: list[Any]) -> list[dict[str, Any]]:
    aggregates: list[dict[str, Any]] = []
    for key, sessions, total_count, correct_count, duration_seconds in rows:
        total = int(total_count or 0)
        correct = int(correct_count or 0)
        aggregates.append(
            {
                "key": str(key or ""),
                "sessions": int(sessions or 0),
                "total_count": total,
                "correct_count": correct,
                "accuracy": round(correct / total * 100, 1) if total > 0 else 0.0,
                "duration_seconds": int(duration_seconds or 0),
            }
        )
    return aggregates


@router.post("/sessions/complete")
def complete_session(
    payload: SessionCompleteIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """写入一次练习汇总；accuracy 由 total/correct 重算，不信任客户端值。"""
    book = get_visible_book(db, payload.book_id, user.id)
    total = int(payload.total_count)
    correct = max(0, min(int(payload.correct_count), total))
    accuracy = round(correct / total * 100, 2) if total > 0 else 0.0
    session = PracticeSession(
        user_id=user.id,
        book_id=book.id,
        mode=payload.mode,
        scope_label=(payload.scope_label or "").strip()[:160],
        total_count=total,
        correct_count=correct,
        accuracy=accuracy,
        duration_seconds=int(payload.duration_seconds),
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    return {"id": session.id, "accuracy": accuracy}


@router.get("/sessions/history")
def session_history(
    limit: int = Query(50, ge=1, le=200),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    sessions = db.scalars(
        select(PracticeSession)
        .where(PracticeSession.user_id == user.id)
        .order_by(PracticeSession.created_at.desc(), PracticeSession.id.desc())
        .limit(limit)
    ).all()

    by_mode_rows = db.execute(
        select(
            PracticeSession.mode,
            func.count(PracticeSession.id),
            func.sum(PracticeSession.total_count),
            func.sum(PracticeSession.correct_count),
            func.sum(PracticeSession.duration_seconds),
        )
        .where(PracticeSession.user_id == user.id)
        .group_by(PracticeSession.mode)
    ).all()
    by_mode = _session_aggregate_rows(by_mode_rows)
    by_mode.sort(key=lambda item: (-int(item["sessions"]), item["key"]))

    by_scope_rows = db.execute(
        select(
            PracticeSession.scope_label,
            func.count(PracticeSession.id),
            func.sum(PracticeSession.total_count),
            func.sum(PracticeSession.correct_count),
            func.sum(PracticeSession.duration_seconds),
        )
        .where(PracticeSession.user_id == user.id)
        .group_by(PracticeSession.scope_label)
        .order_by(
            func.count(PracticeSession.id).desc(), PracticeSession.scope_label.asc()
        )
        .limit(50)
    ).all()

    return {
        "items": [_practice_session_payload(session) for session in sessions],
        "by_mode": by_mode,
        "by_scope": _session_aggregate_rows(by_scope_rows),
    }


# ---------------------------------------------------------------- 统计与笔记
@router.get("/stats/overview")
def stats_overview(
    user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> dict[str, Any]:
    return overview(db, user.id)


@router.put("/notes/{question_id}")
def upsert_note(
    question_id: int,
    payload: NoteIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    question = get_visible_question(db, question_id, user.id)
    content = payload.content
    if len(content) > 10000:
        raise HTTPException(status_code=422, detail="笔记最多 10000 个字符")
    note = db.scalar(
        select(UserNote).where(
            UserNote.user_id == user.id, UserNote.question_id == question.id
        )
    )
    if note is None:
        note = UserNote(user_id=user.id, question_id=question.id, content=content)
        db.add(note)
    else:
        note.content = content
        note.updated_at = now_local()
    db.commit()
    db.refresh(note)
    return {
        "question_id": question.id,
        "content": note.content,
        "updated_at": iso(note.updated_at),
    }
