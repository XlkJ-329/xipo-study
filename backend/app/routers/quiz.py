from __future__ import annotations

import logging
import math
import random
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import case, func, or_, select
from sqlalchemy.orm import Session

logger = logging.getLogger("xipo.api")
from .. import ai_quota
from ..ai_quota import PlatformQuotaExceeded
from ..db import get_db
from ..grading_service import grade_subjective
from ..helpers import (
    add_study_count,
    clamp_limit,
    default_record_dict,
    get_or_create_record,
    get_visible_book,
    get_visible_question,
    next_master_threshold,
    parse_preferences,
    question_dict,
    record_dict,
    removed_ids,
    today_count,
)
from ..models import (
    Chapter,
    Question,
    User,
    UserNote,
    UserQuestionRecord,
    now_local,
)
from ..schemas import (
    GradeIn,
    Mode,
    SubmitIn,
)
from ..security import get_current_user

router = APIRouter()

MOCK_QUOTAS: dict[str, int] = {
    "term": 5,
    "choice": 15,
    "blank": 10,
    "judge": 10,
    "essay": 4,
}
MOCK_TOTAL = sum(MOCK_QUOTAS.values())  # 44


def _parse_chapter_ids(db: Session, raw: str | None, book_id: int) -> list[int]:
    if not raw:
        return []
    values: list[int] = []
    for part in raw.split(","):
        part = part.strip()
        if not part:
            continue
        try:
            value = int(part)
        except ValueError:
            raise HTTPException(
                status_code=422, detail="chapter_ids 必须是逗号分隔的整数"
            ) from None
        if value <= 0:
            raise HTTPException(status_code=422, detail="chapter_ids 必须是正整数")
        if value not in values:
            values.append(value)
    if values:
        existing = set(
            db.scalars(
                select(Chapter.id).where(
                    Chapter.book_id == book_id, Chapter.id.in_(values)
                )
            ).all()
        )
        if existing != set(values):
            raise HTTPException(status_code=422, detail="章节不属于该资料书")
    return values


def _mock_quotas(limit: int) -> dict[str, int]:
    if limit == MOCK_TOTAL:
        return dict(MOCK_QUOTAS)
    factor = limit / MOCK_TOTAL
    quotas: dict[str, int] = {}
    fractions: dict[str, float] = {}
    for qtype, base in MOCK_QUOTAS.items():
        exact = base * factor
        quotas[qtype] = int(math.floor(exact))
        fractions[qtype] = exact - quotas[qtype]
    remainder = limit - sum(quotas.values())
    order = sorted(
        quotas, key=lambda item: (fractions[item], MOCK_QUOTAS[item]), reverse=True
    )
    index = 0
    while remainder > 0:
        quotas[order[index % len(order)]] += 1
        index += 1
        remainder -= 1
    return quotas


def _load_notes(db: Session, user_id: int, question_ids: list[int]) -> dict[int, str]:
    """批量取笔记；分片查询，避免 all_random/整卷上百题的 IN 参数超过 SQLite 上限。"""
    if not question_ids:
        return {}
    notes: dict[int, str] = {}
    unique_ids = list(dict.fromkeys(question_ids))
    for start in range(0, len(unique_ids), 500):
        batch = unique_ids[start : start + 500]
        for note in db.scalars(
            select(UserNote).where(
                UserNote.user_id == user_id,
                UserNote.question_id.in_(batch),
            )
        ).all():
            notes[note.question_id] = note.content
    return notes


def _session_payload(
    db: Session,
    user: User,
    questions: list[Question],
    records: dict[int, UserQuestionRecord],
) -> list[dict[str, Any]]:
    notes = _load_notes(db, user.id, [question.id for question in questions])
    return [
        {
            "question": question_dict(question),
            "record": (
                record_dict(records[question.id])
                if question.id in records
                else default_record_dict(question, user.id)
            ),
            "note": notes.get(question.id, ""),
        }
        for question in questions
    ]


@router.get("/quiz/session")
def quiz_session(
    mode: Mode = Query(..., description="term/choice/blank/judge/essay/mock"),
    book_id: int = Query(..., ge=1),
    chapter_ids: str | None = Query(None),
    wrong_only: bool = Query(False),
    limit: int | None = Query(None, ge=1, le=100),
    shuffle: bool | None = Query(None),
    scope: Literal["chapter", "all_random"] | None = Query(None),
    year_tag: str | None = Query(None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    book = get_visible_book(db, book_id, user.id)
    # all_random 单项题型完全忽略 chapter_ids（连校验也跳过）；mock 逻辑保持原样。
    if scope == "all_random" and mode != "mock":
        chapter_id_list: list[int] = []
    else:
        chapter_id_list = _parse_chapter_ids(db, chapter_ids, book.id)
    prefs = parse_preferences(user.preferences)
    effective_shuffle = bool(prefs["shuffle"]) if shuffle is None else shuffle

    record_join = UserQuestionRecord.question_id == Question.id
    available = Question.id.not_in(removed_ids(user.id))
    base_conditions = [Question.book_id == book.id, available]
    if chapter_id_list:
        base_conditions.append(Question.chapter_id.in_(chapter_id_list))
    wrong_conditions = [
        UserQuestionRecord.id.is_not(None),
        UserQuestionRecord.status == "learning",
        UserQuestionRecord.wrong_count > 0,
    ]
    # “做过”以 last_reviewed_at 为准：只收藏、未作答的记录不算完成。
    unseen_condition = or_(
        UserQuestionRecord.id.is_(None),
        UserQuestionRecord.last_reviewed_at.is_(None),
    )

    if mode == "mock":
        year_value = (year_tag or "").strip()
        if year_value:
            # 整卷模式：该资料书该年份的全部题目，按真实卷序 term→choice→blank→judge→essay，
            # 同类型按 id 升序；忽略 limit / chapter_ids，不裁剪。
            type_order = case(
                (Question.type == "term", 0),
                (Question.type == "choice", 1),
                (Question.type == "blank", 2),
                (Question.type == "judge", 3),
                (Question.type == "essay", 4),
                else_=5,
            )
            paper_stmt = (
                select(Question, UserQuestionRecord)
                .outerjoin(
                    UserQuestionRecord,
                    record_join & (UserQuestionRecord.user_id == user.id),
                )
                .where(
                    Question.book_id == book.id,
                    available,
                    Question.year_tag == year_value[:64],
                )
                .order_by(type_order.asc(), Question.id.asc())
            )
            paper_rows = db.execute(paper_stmt).all()
            paper_record_map = {
                question.id: record
                for question, record in paper_rows
                if record is not None
            }
            return _session_payload(
                db,
                user,
                [question for question, _record in paper_rows],
                paper_record_map,
            )

        # 套题整卷：选了章节就用该章节全部题目；整本书只有一个章节时，这本书本身就是一套卷。
        chapter_total = (
            db.scalar(select(func.count(Chapter.id)).where(Chapter.book_id == book.id))
            or 0
        )
        if chapter_id_list or (chapter_total == 1 and not wrong_only):
            type_order = case(
                (Question.type == "term", 0),
                (Question.type == "choice", 1),
                (Question.type == "blank", 2),
                (Question.type == "judge", 3),
                (Question.type == "essay", 4),
                else_=5,
            )
            paper_stmt = (
                select(Question, UserQuestionRecord)
                .outerjoin(
                    UserQuestionRecord,
                    record_join & (UserQuestionRecord.user_id == user.id),
                )
                .where(*base_conditions)
                .order_by(type_order.asc(), Question.id.asc())
            )
            if wrong_only:
                paper_stmt = paper_stmt.where(*wrong_conditions)
            paper_rows = db.execute(paper_stmt).all()
            paper_record_map = {
                question.id: record
                for question, record in paper_rows
                if record is not None
            }
            return _session_payload(
                db,
                user,
                [question for question, _record in paper_rows],
                paper_record_map,
            )

        effective_limit = (
            MOCK_TOTAL if limit is None else clamp_limit(limit, MOCK_TOTAL)
        )
        stmt = (
            select(Question, UserQuestionRecord)
            .outerjoin(
                UserQuestionRecord,
                record_join & (UserQuestionRecord.user_id == user.id),
            )
            .where(*base_conditions)
        )
        if wrong_only:
            stmt = stmt.where(*wrong_conditions)
        rows = db.execute(stmt).all()
        record_map = {
            question.id: record for question, record in rows if record is not None
        }
        by_type: dict[str, list[Question]] = {}
        for question, _record in rows:
            by_type.setdefault(question.type, []).append(question)

        quotas = _mock_quotas(effective_limit)
        selected: list[Question] = []
        selected_ids: set[int] = set()
        for qtype in ("term", "choice", "blank", "judge", "essay"):
            pool = by_type.get(qtype, [])
            take = min(quotas.get(qtype, 0), len(pool))
            if take <= 0:
                continue
            picks = random.sample(pool, take)
            selected.extend(picks)
            selected_ids.update(question.id for question in picks)

        remaining = [
            question for question, _record in rows if question.id not in selected_ids
        ]
        need = max(0, min(effective_limit, len(rows)) - len(selected))
        if need and remaining:
            selected.extend(random.sample(remaining, min(need, len(remaining))))
        random.shuffle(selected)
        return _session_payload(db, user, selected, record_map)

    if scope == "all_random":
        # 单项题型随机刷：忽略 chapter_ids，返回该资料书该题型全部题目（可叠加 wrong_only），
        # 无视 groupSize/limit，强制随机打乱。
        all_stmt = (
            select(Question, UserQuestionRecord)
            .outerjoin(
                UserQuestionRecord,
                record_join & (UserQuestionRecord.user_id == user.id),
            )
            .where(*base_conditions, Question.type == mode)
        )
        if wrong_only:
            all_stmt = all_stmt.where(*wrong_conditions)
        else:
            all_stmt = all_stmt.where(unseen_condition)
        all_rows = list(db.execute(all_stmt).all())
        all_record_map = {
            question.id: record for question, record in all_rows if record is not None
        }
        all_questions = [question for question, _record in all_rows]
        random.shuffle(all_questions)
        if limit is not None:
            all_questions = all_questions[: clamp_limit(limit, MOCK_TOTAL)]
        return _session_payload(db, user, all_questions, all_record_map)

    effective_limit = clamp_limit(limit, int(prefs["groupSize"]))
    stmt = (
        select(Question, UserQuestionRecord)
        .outerjoin(
            UserQuestionRecord,
            record_join & (UserQuestionRecord.user_id == user.id),
        )
        .where(*base_conditions, Question.type == mode)
    )

    if wrong_only:
        stmt = stmt.where(*wrong_conditions).order_by(
            UserQuestionRecord.wrong_count.desc(),
            case((UserQuestionRecord.last_reviewed_at.is_(None), 0), else_=1),
            UserQuestionRecord.last_reviewed_at.asc(),
            Question.id.asc(),
        )
        rows = list(db.execute(stmt).all())
    else:
        # 普通练习只抽没做过的题；做过即不再出现，除非在首页重置该项目进度。
        stmt = stmt.where(unseen_condition).order_by(Question.id.asc())
        rows = list(db.execute(stmt).all())

    record_map = {
        question.id: record for question, record in rows if record is not None
    }
    questions = [question for question, _record in rows]
    if effective_shuffle:
        random.shuffle(questions)

    questions = questions[:effective_limit]
    return _session_payload(db, user, questions, record_map)


@router.post("/quiz/grade-subjective")
def grade_subjective_answer(
    payload: GradeIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    question = get_visible_question(db, payload.question_id, user.id)
    if question.type not in ("term", "essay", "blank"):
        raise HTTPException(
            status_code=422, detail="仅名词解释/简答/填空题支持 AI 批改"
        )
    user_answer = payload.user_answer.strip()
    if not user_answer:
        raise HTTPException(status_code=422, detail="作答不能为空")
    using_platform = ai_quota.uses_platform(db, user.id)
    ai_quota.check_grading_quota(db, user.id)
    try:
        result = grade_subjective(question, user_answer, db, user.id)
    except PlatformQuotaExceeded as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from None
    except RuntimeError:
        raise HTTPException(
            status_code=503, detail="AI 批改通道未配置，请稍后重试"
        ) from None
    except Exception as exc:  # noqa: BLE001 - 批改失败只影响当前请求
        logger.warning("AI 批改失败：%s", type(exc).__name__)
        raise HTTPException(
            status_code=502, detail="批改服务暂时不可用，请稍后重试"
        ) from exc
    if using_platform:
        ai_quota.consume_grading(db, user.id)
    return result


@router.post("/quiz/submit")
def quiz_submit(
    payload: SubmitIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    question = get_visible_question(db, payload.question_id, user.id)
    record = get_or_create_record(db, user.id, question.id)
    threshold = next_master_threshold(user)
    action = payload.action

    if action == "toggle_star":
        record.is_starred = not bool(record.is_starred)
        db.commit()
        db.refresh(record)
        return {"record": record_dict(record), "today_count": today_count(db, user.id)}

    if action == "answer" and payload.is_correct is None:
        raise HTTPException(status_code=422, detail="answer 提交必须提供 is_correct")
    if action == "override_correct":
        is_correct = True
    elif action == "master":
        is_correct = None
    else:
        is_correct = bool(payload.is_correct)

    if action == "master":
        record.status = "mastered"
    elif is_correct:
        record.consecutive_correct = int(record.consecutive_correct) + 1
        record.status = (
            "mastered" if record.consecutive_correct >= threshold else "learning"
        )
    else:
        record.wrong_count = int(record.wrong_count) + 1
        record.consecutive_correct = 0
        record.status = "learning"

    record.last_reviewed_at = now_local()
    db.flush()
    count = add_study_count(db, user.id, 1)
    db.commit()
    db.refresh(record)
    return {"record": record_dict(record), "today_count": count}


# ---------------------------------------------------------------- 练习记录
