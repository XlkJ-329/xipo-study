from __future__ import annotations

import logging
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

logger = logging.getLogger("xipo.api")
from ..db import get_db
from ..helpers import (
    get_visible_book,
    get_visible_question,
    iso,
    removed_ids,
    visible_book_condition,
)
from ..models import (
    OFFICIAL_OWNER_NAME,
    OFFICIAL_USERNAME,
    Book,
    BookShare,
    BookVote,
    Chapter,
    Friendship,
    Question,
    RemovedQuestion,
    UploadTask,
    User,
    UserQuestionRecord,
    now_local,
)
from ..schemas import (
    BookIn,
    BookRenameIn,
    ChapterIn,
    ProgressResetIn,
    VisibilityIn,
    VoteIn,
)
from ..security import get_current_user
from ..services.upload.files import cleanup_task_dir

router = APIRouter()


def _approval_rate(likes: int, dislikes: int) -> int | None:
    """好评率（0~100 整数）；总票数为 0 时返回 None。"""
    total = int(likes) + int(dislikes)
    if total <= 0:
        return None
    return round(int(likes) / total * 100)


def _book_vote_stats(
    db: Session, book_ids: list[int], user_id: int
) -> tuple[dict[int, int], dict[int, int], dict[int, int]]:
    """批量取票数，避免 N+1：返回 (likes, dislikes, user_votes)。"""
    likes: dict[int, int] = {}
    dislikes: dict[int, int] = {}
    user_votes: dict[int, int] = {}
    if not book_ids:
        return likes, dislikes, user_votes
    for book_id, vote, count in db.execute(
        select(BookVote.book_id, BookVote.vote, func.count(BookVote.id))
        .where(BookVote.book_id.in_(book_ids))
        .group_by(BookVote.book_id, BookVote.vote)
    ).all():
        if int(vote) > 0:
            likes[int(book_id)] = int(count)
        else:
            dislikes[int(book_id)] = int(count)
    for book_id, vote in db.execute(
        select(BookVote.book_id, BookVote.vote).where(
            BookVote.user_id == user_id,
            BookVote.book_id.in_(book_ids),
        )
    ).all():
        user_votes[int(book_id)] = int(vote)
    return likes, dislikes, user_votes


def _book_sort_key(payload: dict[str, Any]) -> tuple:
    """列表排序：低质书（总票>=3 且好评率<50）全部最后；其余按有效好评率降序。"""
    likes = int(payload.get("likes_count") or 0)
    dislikes = int(payload.get("dislikes_count") or 0)
    approval = payload.get("approval_rate")
    total = likes + dislikes
    book_id = int(payload.get("id") or 0)
    if total >= 3 and approval is not None and int(approval) < 50:
        return (1, int(approval), 0, -book_id)
    effective = 75 if approval is None else int(approval)
    return (0, -effective, -likes, -book_id)


def _book_payloads(
    db: Session, books: list[Book], user_id: int
) -> list[dict[str, Any]]:
    if not books:
        return []
    book_ids = [book.id for book in books]
    likes_by_book, dislikes_by_book, votes_by_user = _book_vote_stats(
        db, book_ids, user_id
    )
    available = Question.id.not_in(removed_ids(user_id))
    q_by_book_type: dict[int, dict[str, int]] = {}
    for book_id, qtype, count in db.execute(
        select(Question.book_id, Question.type, func.count(Question.id))
        .where(Question.book_id.in_(book_ids), available)
        .group_by(Question.book_id, Question.type)
    ).all():
        q_by_book_type.setdefault(int(book_id), {})[str(qtype)] = int(count)

    q_by_chapter = {
        int(chapter_id): int(count)
        for chapter_id, count in db.execute(
            select(Question.chapter_id, func.count(Question.id))
            .where(Question.book_id.in_(book_ids), available)
            .group_by(Question.chapter_id)
        ).all()
    }
    q_by_chapter_type: dict[int, dict[str, int]] = {}
    for chapter_id, qtype, count in db.execute(
        select(Question.chapter_id, Question.type, func.count(Question.id))
        .where(Question.book_id.in_(book_ids), available)
        .group_by(Question.chapter_id, Question.type)
    ).all():
        q_by_chapter_type.setdefault(int(chapter_id), {})[str(qtype)] = int(count)

    seen_by_book_type: dict[int, dict[str, int]] = {}
    for book_id, qtype, count in db.execute(
        select(Question.book_id, Question.type, func.count(UserQuestionRecord.id))
        .join(UserQuestionRecord, UserQuestionRecord.question_id == Question.id)
        .where(
            Question.book_id.in_(book_ids),
            available,
            UserQuestionRecord.user_id == user_id,
            UserQuestionRecord.last_reviewed_at.is_not(None),
        )
        .group_by(Question.book_id, Question.type)
    ).all():
        seen_by_book_type.setdefault(int(book_id), {})[str(qtype)] = int(count)

    seen_by_chapter_type: dict[int, dict[str, int]] = {}
    for chapter_id, qtype, count in db.execute(
        select(Question.chapter_id, Question.type, func.count(UserQuestionRecord.id))
        .join(UserQuestionRecord, UserQuestionRecord.question_id == Question.id)
        .where(
            Question.book_id.in_(book_ids),
            available,
            UserQuestionRecord.user_id == user_id,
            UserQuestionRecord.last_reviewed_at.is_not(None),
        )
        .group_by(Question.chapter_id, Question.type)
    ).all():
        seen_by_chapter_type.setdefault(int(chapter_id), {})[str(qtype)] = int(count)

    mastered_by_book = {
        int(book_id): int(count)
        for book_id, count in db.execute(
            select(Question.book_id, func.count(UserQuestionRecord.id))
            .join(UserQuestionRecord, UserQuestionRecord.question_id == Question.id)
            .where(
                Question.book_id.in_(book_ids),
                available,
                UserQuestionRecord.user_id == user_id,
                UserQuestionRecord.status == "mastered",
            )
            .group_by(Question.book_id)
        ).all()
    }
    wrong_by_book = {
        int(book_id): int(count)
        for book_id, count in db.execute(
            select(Question.book_id, func.count(UserQuestionRecord.id))
            .join(UserQuestionRecord, UserQuestionRecord.question_id == Question.id)
            .where(
                Question.book_id.in_(book_ids),
                available,
                UserQuestionRecord.user_id == user_id,
                UserQuestionRecord.status == "learning",
                UserQuestionRecord.wrong_count > 0,
            )
            .group_by(Question.book_id)
        ).all()
    }

    wrong_by_book_type = {
        (int(book_id), str(qtype)): int(count)
        for book_id, qtype, count in db.execute(
            select(Question.book_id, Question.type, func.count(UserQuestionRecord.id))
            .join(UserQuestionRecord, UserQuestionRecord.question_id == Question.id)
            .where(
                Question.book_id.in_(book_ids),
                available,
                UserQuestionRecord.user_id == user_id,
                UserQuestionRecord.status == "learning",
                UserQuestionRecord.wrong_count > 0,
            )
            .group_by(Question.book_id, Question.type)
        ).all()
    }

    chapter_progress = {
        int(chapter_id): (int(studied), last_at)
        for chapter_id, studied, last_at in db.execute(
            select(
                Question.chapter_id,
                func.count(UserQuestionRecord.id),
                func.max(UserQuestionRecord.last_reviewed_at),
            )
            .join(UserQuestionRecord, UserQuestionRecord.question_id == Question.id)
            .where(
                Question.book_id.in_(book_ids),
                available,
                UserQuestionRecord.user_id == user_id,
                UserQuestionRecord.last_reviewed_at.is_not(None),
            )
            .group_by(Question.chapter_id)
        ).all()
    }

    chapters = db.scalars(
        select(Chapter)
        .where(Chapter.book_id.in_(book_ids))
        .order_by(Chapter.sort_order.asc(), Chapter.id.asc())
    ).all()

    owner_ids = {book.owner_id for book in books if book.owner_id is not None}
    owner_names: dict[int, str] = {}
    if owner_ids:
        for owner_id, username in db.execute(
            select(User.id, User.username).where(User.id.in_(owner_ids))
        ).all():
            owner_names[int(owner_id)] = (
                OFFICIAL_OWNER_NAME
                if str(username) == OFFICIAL_USERNAME
                else str(username)
            )

    shares_by_book: dict[int, list[int]] = {}
    if books:
        for share in db.scalars(
            select(BookShare).where(BookShare.book_id.in_([b.id for b in books]))
        ).all():
            shares_by_book.setdefault(share.book_id, []).append(share.user_id)

    payloads: list[dict[str, Any]] = []
    for book in books:
        counts = q_by_book_type.get(book.id, {})
        counts_by_type = {
            "term": counts.get("term", 0),
            "choice": counts.get("choice", 0),
            "blank": counts.get("blank", 0),
            "judge": counts.get("judge", 0),
            "essay": counts.get("essay", 0),
        }
        counts_by_type["total"] = sum(counts_by_type.values())
        owner_name = owner_names.get(book.owner_id or -1) or OFFICIAL_OWNER_NAME
        likes_count = likes_by_book.get(book.id, 0)
        dislikes_count = dislikes_by_book.get(book.id, 0)
        payloads.append(
            {
                "id": book.id,
                "title": book.title,
                "subject": book.subject,
                "description": book.description,
                "visibility": book.visibility,
                "kind": book.kind,
                "school": book.school,
                "owner_id": book.owner_id,
                "owner_name": owner_name,
                "is_mine": book.owner_id == user_id,
                "shared_user_ids": (
                    sorted(shares_by_book.get(book.id, []))
                    if book.owner_id == user_id
                    else []
                ),
                "shared_count": len(shares_by_book.get(book.id, [])),
                "counts_by_type": counts_by_type,
                "seen_by_type": {
                    "term": seen_by_book_type.get(book.id, {}).get("term", 0),
                    "choice": seen_by_book_type.get(book.id, {}).get("choice", 0),
                    "blank": seen_by_book_type.get(book.id, {}).get("blank", 0),
                    "judge": seen_by_book_type.get(book.id, {}).get("judge", 0),
                    "essay": seen_by_book_type.get(book.id, {}).get("essay", 0),
                },
                "mastered_count": mastered_by_book.get(book.id, 0),
                "wrong_count": wrong_by_book.get(book.id, 0),
                "wrong_by_type": {
                    qtype: wrong_by_book_type.get((book.id, qtype), 0)
                    for qtype in ("term", "choice", "blank", "judge", "essay")
                },
                "likes_count": likes_count,
                "dislikes_count": dislikes_count,
                "approval_rate": _approval_rate(likes_count, dislikes_count),
                "user_vote": int(votes_by_user.get(book.id, 0)),
                "chapters": [
                    {
                        "id": chapter.id,
                        "title": chapter.title,
                        "question_count": q_by_chapter.get(chapter.id, 0),
                        "counts_by_type": {
                            "term": q_by_chapter_type.get(chapter.id, {}).get(
                                "term", 0
                            ),
                            "choice": q_by_chapter_type.get(chapter.id, {}).get(
                                "choice", 0
                            ),
                            "blank": q_by_chapter_type.get(chapter.id, {}).get(
                                "blank", 0
                            ),
                            "judge": q_by_chapter_type.get(chapter.id, {}).get(
                                "judge", 0
                            ),
                            "essay": q_by_chapter_type.get(chapter.id, {}).get(
                                "essay", 0
                            ),
                        },
                        "seen_by_type": {
                            "term": seen_by_chapter_type.get(chapter.id, {}).get(
                                "term", 0
                            ),
                            "choice": seen_by_chapter_type.get(chapter.id, {}).get(
                                "choice", 0
                            ),
                            "blank": seen_by_chapter_type.get(chapter.id, {}).get(
                                "blank", 0
                            ),
                            "judge": seen_by_chapter_type.get(chapter.id, {}).get(
                                "judge", 0
                            ),
                            "essay": seen_by_chapter_type.get(chapter.id, {}).get(
                                "essay", 0
                            ),
                        },
                        "studied_count": chapter_progress.get(chapter.id, (0, None))[0],
                        "completed": bool(
                            q_by_chapter.get(chapter.id, 0)
                            and chapter_progress.get(chapter.id, (0, None))[0]
                            >= q_by_chapter.get(chapter.id, 0)
                        ),
                        "last_studied_at": (
                            iso(chapter_progress[chapter.id][1])
                            if chapter.id in chapter_progress
                            and chapter_progress[chapter.id][1]
                            else None
                        ),
                    }
                    for chapter in chapters
                    if chapter.book_id == book.id
                ],
            }
        )
    return payloads


def _single_book_payload(db: Session, book: Book, user_id: int) -> dict[str, Any]:
    return _book_payloads(db, [book], user_id)[0]


@router.get("/books")
def list_books(
    user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> list[dict[str, Any]]:
    pending_book_ids = set(
        db.scalars(
            select(UploadTask.book_id).where(UploadTask.status != "completed")
        ).all()
    )
    books = db.scalars(
        select(Book).where(visible_book_condition(user.id)).order_by(Book.id.desc())
    ).all()
    payloads = _book_payloads(db, list(books), user.id)
    if pending_book_ids:
        payloads = [
            p
            for p in payloads
            if not (p["id"] in pending_book_ids and p["counts_by_type"]["total"] == 0)
        ]
    # 低质书沉底；其余按有效好评率、好评数、id 依次降序。
    payloads.sort(key=_book_sort_key)
    return payloads


@router.get("/user/removed-questions")
def removed_questions(
    user: User = Depends(get_current_user), db: Session = Depends(get_db)
):
    rows = db.execute(
        select(Question.id, Question.question, Book.title, Chapter.title)
        .select_from(RemovedQuestion)
        .join(Question, Question.id == RemovedQuestion.question_id)
        .join(Book, Book.id == Question.book_id)
        .join(Chapter, Chapter.id == Question.chapter_id)
        .where(RemovedQuestion.user_id == user.id, visible_book_condition(user.id))
        .order_by(RemovedQuestion.removed_at.desc(), Question.id.desc())
    )
    return [
        {"id": qid, "text": text, "book": book, "chapter": chapter}
        for qid, text, book, chapter in rows
    ]


@router.put("/user/removed-questions/{question_id}")
def set_removed(
    question_id: int,
    removed: bool,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    get_visible_question(db, question_id, user.id)
    key = (user.id, question_id)
    row = db.get(RemovedQuestion, key)
    if removed and row is None:
        db.add(RemovedQuestion(user_id=user.id, question_id=question_id))
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            if db.get(RemovedQuestion, key) is None:
                raise
    elif not removed and row is not None:
        db.delete(row)
        db.commit()
    return {"removed": removed}


@router.post("/progress/reset")
def reset_progress(
    payload: ProgressResetIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """重置某本书某个题型的练习进度，保留收藏/笔记，只把“做过”状态清空。"""
    book = get_visible_book(db, payload.book_id, user.id)
    question_ids = select(Question.id).where(
        Question.book_id == book.id,
        Question.type == payload.mode,
    )
    result = db.execute(
        update(UserQuestionRecord)
        .where(
            UserQuestionRecord.user_id == user.id,
            UserQuestionRecord.question_id.in_(question_ids),
        )
        .values(
            status="unlearned",
            wrong_count=0,
            consecutive_correct=0,
            last_reviewed_at=None,
        )
    )
    db.commit()
    return {
        "reset": int(result.rowcount or 0),
        "book": _single_book_payload(db, book, user.id),
    }


@router.post("/books")
def create_book(
    payload: BookIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    title = payload.title.strip()
    if not title:
        raise HTTPException(status_code=422, detail="书名不能为空")
    if len(title) > 120:
        raise HTTPException(status_code=422, detail="书名长度需为 1~120 个字符")
    subject = (payload.subject or "").strip() or "综合"
    if len(subject) > 50:
        raise HTTPException(status_code=422, detail="学科长度需为 1~50 个字符")
    description = payload.description.strip()
    if len(description) > 1000:
        raise HTTPException(status_code=422, detail="简介最多 1000 个字符")
    book = Book(
        owner_id=user.id,
        visibility=payload.visibility,
        kind=payload.kind,
        school=(payload.school or "").strip() or "通用",
        title=title,
        subject=subject,
        description=description,
    )
    db.add(book)
    db.commit()
    db.refresh(book)
    return _single_book_payload(db, book, user.id)


@router.patch("/books/{book_id}")
def rename_book(
    book_id: int,
    payload: BookRenameIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """仅资料书所有者可改书名。"""
    book = db.scalar(
        select(Book).where(Book.id == book_id, visible_book_condition(user.id))
    )
    if book is None:
        raise HTTPException(status_code=404, detail="资料书不存在或无权访问")
    if book.owner_id != user.id:
        raise HTTPException(status_code=403, detail="仅资料书所有者可修改书名")
    title = payload.title.strip()
    if not title:
        raise HTTPException(status_code=422, detail="书名不能为空")
    if len(title) > 120:
        raise HTTPException(status_code=422, detail="书名长度需为 1~120 个字符")
    book.title = title
    db.commit()
    db.refresh(book)
    return _single_book_payload(db, book, user.id)


@router.post("/books/{book_id}/vote")
def vote_book(
    book_id: int,
    payload: VoteIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """好评/差评：未投过->新增；相同->取消；相反->改票。返回最新汇总。"""
    book = get_visible_book(db, book_id, user.id)
    desired = int(payload.vote)
    existing = db.scalar(
        select(BookVote).where(BookVote.user_id == user.id, BookVote.book_id == book.id)
    )
    if existing is None:
        db.add(BookVote(user_id=user.id, book_id=book.id, vote=desired))
    elif int(existing.vote) == desired:
        db.delete(existing)
    else:
        existing.vote = desired
        existing.updated_at = now_local()
    try:
        db.commit()
    except IntegrityError:
        # 并发下同用户同书重复插入：回滚后按已有票重新处理。
        db.rollback()
        existing = db.scalar(
            select(BookVote).where(
                BookVote.user_id == user.id, BookVote.book_id == book.id
            )
        )
        if existing is None:
            raise HTTPException(
                status_code=409, detail="投票冲突，请稍后重试"
            ) from None
        if int(existing.vote) == desired:
            db.delete(existing)
        else:
            existing.vote = desired
            existing.updated_at = now_local()
        db.commit()

    likes_by_book, dislikes_by_book, votes_by_user = _book_vote_stats(
        db, [book.id], user.id
    )
    likes_count = likes_by_book.get(book.id, 0)
    dislikes_count = dislikes_by_book.get(book.id, 0)
    return {
        "book_id": book.id,
        "likes_count": likes_count,
        "dislikes_count": dislikes_count,
        "approval_rate": _approval_rate(likes_count, dislikes_count),
        "user_vote": int(votes_by_user.get(book.id, 0)),
    }


@router.get("/books/{book_id}/years")
def book_years(
    book_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    """按年份卷聚合题量；五个题型缺省补 0，按 year_tag 降序。"""
    book = get_visible_book(db, book_id, user.id)
    years: dict[str, dict[str, Any]] = {}
    rows = db.execute(
        select(Question.year_tag, Question.type, func.count(Question.id))
        .where(
            Question.book_id == book.id,
            Question.year_tag != "",
            Question.id.not_in(removed_ids(user.id)),
        )
        .group_by(Question.year_tag, Question.type)
    ).all()
    for year_tag, qtype, count in rows:
        entry = years.setdefault(
            str(year_tag),
            {
                "year_tag": str(year_tag),
                "total": 0,
                "breakdown": {
                    "term": 0,
                    "choice": 0,
                    "blank": 0,
                    "judge": 0,
                    "essay": 0,
                },
            },
        )
        if str(qtype) in entry["breakdown"]:
            entry["breakdown"][str(qtype)] = int(count)
        entry["total"] = int(entry["total"]) + int(count)
    return sorted(years.values(), key=lambda item: item["year_tag"], reverse=True)


@router.put("/books/{book_id}/visibility")
def update_book_visibility(
    book_id: int,
    payload: VisibilityIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    book = db.scalar(
        select(Book).where(Book.id == book_id, visible_book_condition(user.id))
    )
    if book is None:
        raise HTTPException(status_code=404, detail="资料书不存在或无权访问")
    if book.owner_id != user.id:
        raise HTTPException(status_code=403, detail="仅资料书所有者可修改可见性")
    if payload.visibility == "group" and payload.shared_user_ids is not None:
        wanted = {int(uid) for uid in payload.shared_user_ids if int(uid) > 0}
        if user.id in wanted:
            raise HTTPException(status_code=422, detail="不能把自己加进共享名单")
        friend_rows = db.execute(
            select(Friendship.requester_id, Friendship.addressee_id).where(
                Friendship.status == "accepted",
                or_(
                    Friendship.requester_id == user.id,
                    Friendship.addressee_id == user.id,
                ),
            )
        ).all()
        friend_ids = {
            other
            for requester_id, addressee_id in friend_rows
            for other in (requester_id, addressee_id)
            if other != user.id
        }
        if wanted - friend_ids:
            raise HTTPException(status_code=422, detail="只能共享给好友")
        db.execute(delete(BookShare).where(BookShare.book_id == book.id))
        for friend_id in sorted(wanted):
            db.add(BookShare(book_id=book.id, user_id=friend_id))
    book.visibility = payload.visibility
    db.commit()
    db.refresh(book)
    return _single_book_payload(db, book, user.id)


@router.delete("/books/{book_id}")
def delete_book(
    book_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """仅资料书所有者可删除；共享书的其他使用者无权删除。"""
    book = db.scalar(
        select(Book).where(Book.id == book_id, visible_book_condition(user.id))
    )
    if book is None:
        raise HTTPException(status_code=404, detail="资料书不存在或无权访问")
    if book.owner_id != user.id:
        raise HTTPException(status_code=403, detail="仅资料书所有者可删除资料书")
    task_ids = db.scalars(
        select(UploadTask.id).where(UploadTask.book_id == book.id)
    ).all()
    db.delete(book)
    db.commit()
    for task_id in task_ids:
        cleanup_task_dir(str(task_id))
    return {"deleted": True, "book_id": book_id}


@router.post("/books/{book_id}/chapters")
def create_chapter(
    book_id: int,
    payload: ChapterIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    book = db.scalar(
        select(Book).where(Book.id == book_id, visible_book_condition(user.id))
    )
    if book is None:
        raise HTTPException(status_code=404, detail="资料书不存在或无权访问")
    if book.owner_id != user.id:
        raise HTTPException(status_code=403, detail="仅资料书所有者可创建章节")
    title = payload.title.strip()
    if not title or len(title) > 160:
        raise HTTPException(status_code=422, detail="章节标题长度需为 1~160 个字符")
    chapter = Chapter(book_id=book.id, title=title, sort_order=payload.sort_order)
    db.add(chapter)
    db.commit()
    db.refresh(chapter)
    return {
        "id": chapter.id,
        "book_id": chapter.book_id,
        "title": chapter.title,
        "sort_order": chapter.sort_order,
    }


# ---------------------------------------------------------------- 刷题
