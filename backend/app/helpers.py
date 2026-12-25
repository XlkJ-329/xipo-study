"""共享序列化、偏好、用户记忆、可见性、记录与统计辅助。"""

from __future__ import annotations

import json
import re
from datetime import date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .config import settings
from .models import (
    DEFAULT_PREFERENCES,
    Book,
    BookShare,
    PracticeSession,
    Question,
    RemovedQuestion,
    StudyLog,
    User,
    UserNote,
    UserQuestionRecord,
    now_local,
)

MODES = ("term", "choice", "blank", "judge", "essay", "mock")
QUESTION_TYPES = ("term", "choice", "blank", "judge", "essay")
TZ = ZoneInfo(settings.tz)


def today_str() -> str:
    return datetime.now(TZ).date().isoformat()


def iso(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=TZ)
    return dt.isoformat(timespec="seconds")


# ---------------------------------------------------------------- 偏好
def parse_preferences(raw: str | None) -> dict[str, Any]:
    merged = dict(DEFAULT_PREFERENCES)
    if not raw:
        return merged
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        return merged
    if not isinstance(data, dict):
        return merged
    for key in DEFAULT_PREFERENCES:
        if key in data and _valid_pref(key, data[key]):
            merged[key] = data[key]
    return merged


def _valid_pref(key: str, value: Any) -> bool:
    if key in ("autoExpandOnCorrect", "shuffle", "shuffleOptions"):
        return isinstance(value, bool)
    if key == "groupSize":
        return (
            isinstance(value, int)
            and not isinstance(value, bool)
            and value in (10, 20, 30, 50)
        )
    if key == "masterThreshold":
        return (
            isinstance(value, int)
            and not isinstance(value, bool)
            and value in (1, 2, 3)
        )
    if key == "api_mode":
        return value in ("official", "personal")
    return False


def merge_preferences(raw: str | None, patch: dict[str, Any]) -> dict[str, Any]:
    merged = parse_preferences(raw)
    for key, value in patch.items():
        if key not in DEFAULT_PREFERENCES:
            continue
        if not _valid_pref(key, value):
            raise HTTPException(
                status_code=422,
                detail=f"偏好项 {key} 的取值不合法（groupSize 限 10/20/30/50，masterThreshold 限 1/2/3）",
            )
        merged[key] = value
    return merged


def next_master_threshold(user: User) -> int:
    return int(parse_preferences(user.preferences)["masterThreshold"])


# ---------------------------------------------------------------- 用户记忆
def parse_last_selections(raw: str | None) -> dict[str, Any]:
    default: dict[str, Any] = {"default_book_id": None, "by_mode": {}}
    if not raw:
        return default
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        return default
    if not isinstance(data, dict):
        return default

    default_book_id = data.get("default_book_id")
    if (
        isinstance(default_book_id, bool)
        or not isinstance(default_book_id, int)
        or default_book_id <= 0
    ):
        default_book_id = None
    default["default_book_id"] = default_book_id

    by_mode_raw = data.get("by_mode")
    by_mode: dict[str, Any] = {}
    if isinstance(by_mode_raw, dict):
        for mode, value in by_mode_raw.items():
            if mode not in MODES or not isinstance(value, dict):
                continue
            book_id = value.get("book_id")
            if (
                isinstance(book_id, bool)
                or not isinstance(book_id, int)
                or book_id <= 0
            ):
                continue
            chapter_ids: list[int] = []
            raw_chapters = value.get("chapter_ids")
            if isinstance(raw_chapters, list):
                for chapter_id in raw_chapters:
                    if (
                        isinstance(chapter_id, int)
                        and not isinstance(chapter_id, bool)
                        and chapter_id > 0
                    ):
                        chapter_ids.append(chapter_id)
            by_mode[mode] = {"book_id": book_id, "chapter_ids": chapter_ids}
    default["by_mode"] = by_mode
    return default


def dump_last_selections(value: dict[str, Any]) -> str:
    return json.dumps(value, ensure_ascii=False)


# ---------------------------------------------------------------- 可见性
def visible_book_condition(user_id: int):  # noqa: ANN201 - SQLAlchemy 表达式
    return or_(
        Book.visibility == "shared",
        Book.owner_id == user_id,
        and_(
            Book.visibility == "group",
            Book.id.in_(select(BookShare.book_id).where(BookShare.user_id == user_id)),
        ),
    )


def get_visible_book(db: Session, book_id: int, user_id: int) -> Book:
    book = db.scalar(
        select(Book).where(Book.id == book_id, visible_book_condition(user_id))
    )
    if book is None:
        raise HTTPException(status_code=404, detail="资料书不存在或无权访问")
    return book


def get_visible_question(db: Session, question_id: int, user_id: int) -> Question:
    question = db.scalar(
        select(Question)
        .join(Book, Question.book_id == Book.id)
        .where(Question.id == question_id, visible_book_condition(user_id))
    )
    if question is None:
        raise HTTPException(status_code=404, detail="题目不存在")
    return question


# ---------------------------------------------------------------- 序列化
def question_dict(q: Question) -> dict[str, Any]:
    try:
        options = json.loads(q.options) if q.options else []
    except (TypeError, ValueError):
        options = []
    if not isinstance(options, list):
        options = []
    return {
        "id": q.id,
        "book_id": q.book_id,
        "chapter_id": q.chapter_id,
        "type": q.type,
        "question": q.question,
        "options": [str(x) for x in options],
        "answer": q.answer,
        "analysis": q.analysis,
        "pitfall": q.pitfall,
        "year_tag": q.year_tag,
        "source_ref": json.loads(q.source_ref or "null"),
        "image_url": getattr(q, "image_url", "") or "",
    }


def record_dict(r: UserQuestionRecord) -> dict[str, Any]:
    return {
        "id": r.id,
        "user_id": r.user_id,
        "question_id": r.question_id,
        "status": r.status,
        "wrong_count": r.wrong_count,
        "consecutive_correct": r.consecutive_correct,
        "is_starred": bool(r.is_starred),
        "last_reviewed_at": iso(r.last_reviewed_at),
    }


def default_record_dict(question: Question, user_id: int) -> dict[str, Any]:
    """契约要求：会话接口对无记录题目返回默认 record，而不是先落库。"""
    return {
        "id": 0,
        "user_id": user_id,
        "question_id": question.id,
        "status": "unlearned",
        "wrong_count": 0,
        "consecutive_correct": 0,
        "is_starred": False,
        "last_reviewed_at": None,
    }


# ---------------------------------------------------------------- 记录与统计
def get_or_create_record(
    db: Session, user_id: int, question_id: int
) -> UserQuestionRecord:
    record = db.scalar(
        select(UserQuestionRecord).where(
            UserQuestionRecord.user_id == user_id,
            UserQuestionRecord.question_id == question_id,
        )
    )
    if record is not None:
        return record
    record = UserQuestionRecord(
        user_id=user_id,
        question_id=question_id,
        status="unlearned",
        wrong_count=0,
        consecutive_correct=0,
        is_starred=False,
    )
    db.add(record)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        record = db.scalar(
            select(UserQuestionRecord).where(
                UserQuestionRecord.user_id == user_id,
                UserQuestionRecord.question_id == question_id,
            )
        )
        if record is None:
            raise
    return record


def add_study_count(db: Session, user_id: int, amount: int = 1) -> int:
    day = today_str()
    stmt = (
        sqlite_insert(StudyLog)
        .values(user_id=user_id, study_date=day, count=max(amount, 0))
        .on_conflict_do_update(
            index_elements=[StudyLog.user_id, StudyLog.study_date],
            set_={"count": StudyLog.count + amount},
        )
    )
    db.execute(stmt)
    db.flush()
    return int(
        db.scalar(
            select(StudyLog.count).where(
                StudyLog.user_id == user_id, StudyLog.study_date == day
            )
        )
        or 0
    )


def today_count(db: Session, user_id: int) -> int:
    return int(
        db.scalar(
            select(StudyLog.count).where(
                StudyLog.user_id == user_id, StudyLog.study_date == today_str()
            )
        )
        or 0
    )


def removed_ids(user_id: int):
    return select(RemovedQuestion.question_id).where(RemovedQuestion.user_id == user_id)


def overview(db: Session, user_id: int) -> dict[str, Any]:
    total_mastered = int(
        db.scalar(
            select(func.count(UserQuestionRecord.id)).where(
                UserQuestionRecord.question_id.not_in(removed_ids(user_id)),
                UserQuestionRecord.user_id == user_id,
                UserQuestionRecord.status == "mastered",
            )
        )
        or 0
    )
    total_wrong = int(
        db.scalar(
            select(func.count(UserQuestionRecord.id)).where(
                UserQuestionRecord.question_id.not_in(removed_ids(user_id)),
                UserQuestionRecord.user_id == user_id,
                UserQuestionRecord.status == "learning",
                UserQuestionRecord.wrong_count > 0,
            )
        )
        or 0
    )
    since = (datetime.now(TZ).date() - timedelta(days=29)).isoformat()
    all_dates = [
        str(x)
        for x in db.scalars(
            select(StudyLog.study_date)
            .where(StudyLog.user_id == user_id, StudyLog.count > 0)
            .order_by(StudyLog.study_date.asc())
        ).all()
    ]
    dates = [value for value in all_dates if value >= since]
    date_set = set(all_dates)
    since_date = datetime.now(TZ).date() - timedelta(days=29)
    count_by_day = {
        str(day): int(count or 0)
        for day, count in db.execute(
            select(StudyLog.study_date, StudyLog.count).where(
                StudyLog.user_id == user_id,
                StudyLog.study_date >= since_date.isoformat(),
            )
        ).all()
    }
    session_by_day = {
        str(day): (int(total or 0), int(correct or 0))
        for day, total, correct in db.execute(
            select(
                func.date(PracticeSession.created_at),
                func.sum(PracticeSession.total_count),
                func.sum(PracticeSession.correct_count),
            )
            .where(
                PracticeSession.user_id == user_id,
                PracticeSession.created_at
                >= datetime(since_date.year, since_date.month, since_date.day),
            )
            .group_by(func.date(PracticeSession.created_at))
        ).all()
    }
    daily = []
    for offset in range(30):
        day = since_date + timedelta(days=offset)
        key = day.isoformat()
        answered, right = session_by_day.get(key, (0, 0))
        daily.append(
            {
                "date": key,
                "count": count_by_day.get(key, 0),
                "answered": answered,
                "correct": right,
                "accuracy": round(right * 100 / answered) if answered else None,
            }
        )

    today = datetime.now(TZ).date()
    anchor: date | None = None
    if today.isoformat() in date_set:
        anchor = today
    elif (today - timedelta(days=1)).isoformat() in date_set:
        anchor = today - timedelta(days=1)
    streak = 0
    cursor = anchor
    while cursor is not None and cursor.isoformat() in date_set:
        streak += 1
        cursor = cursor - timedelta(days=1)

    return {
        "today_count": today_count(db, user_id),
        "total_mastered": total_mastered,
        "total_wrong": total_wrong,
        "streak_days": streak,
        "calendar_days": dates,
        "daily": daily,
    }


def normalize_question_text(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").strip())


def note_content(db: Session, user_id: int, question_id: int) -> str:
    note = db.scalar(
        select(UserNote).where(
            UserNote.user_id == user_id, UserNote.question_id == question_id
        )
    )
    return note.content if note is not None else ""


def clamp_limit(limit: int | None, fallback: int) -> int:
    value = fallback if limit is None else limit
    return max(1, min(100, int(value)))


def record_order(record):  # noqa: ANN001, ANN201 - SQLAlchemy 表达式
    """无记录/未刷优先，其次 learning。"""
    return case(
        (record.id.is_(None), 0),
        (record.status == "unlearned", 0),
        (record.status == "learning", 1),
        else_=2,
    )


# 保留旧名，上传/其余模块可能引用
_now_local = now_local
