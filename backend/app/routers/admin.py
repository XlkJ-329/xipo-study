"""管理 App 专用 API（/api/admin）。

不提供管理页面。管理员先用环境变量账号调用 `/api/admin/login` 换取独立
JWT，再把它作为 `Authorization: Bearer <token>` 接入自有管理 App。

安全边界：
- 管理 token 带 `scope=admin`，普通用户 token 不能调用管理接口。
- 未配置 `ADMIN_PASSWORD` 时整个管理接口返回 503。
- 用户、资料书、题目、上传任务的跨用户读取/删除只在本模块开放；
  普通业务路由仍强制 `get_current_user` 与 user_id 隔离。
"""

from __future__ import annotations

import hmac
import json
import threading
import time
from collections import deque
from datetime import timedelta
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..helpers import iso
from ..models import (
    Book,
    Chapter,
    Invite,
    Question,
    StudyLog,
    UploadTask,
    User,
    UserNote,
    UserQuestionRecord,
    now_local,
)
from ..schemas import QuestionType, Subject, Visibility
from ..security import create_admin_token, hash_password, require_admin
from ..services.upload.files import cleanup_task_dir

router = APIRouter(prefix="/admin", tags=["admin"])

# 管理员登录防爆破：同一来源 IP 15 分钟内最多 8 次失败，失败固定延迟。
ADMIN_LOGIN_MAX_FAILURES = 8
ADMIN_LOGIN_WINDOW_SECONDS = 15 * 60.0
ADMIN_LOGIN_DELAY_SECONDS = 0.4
_admin_failures: dict[str, deque[float]] = {}
_admin_failures_lock = threading.Lock()


def _admin_login_key(request: Request) -> str:
    host = request.client.host if request.client else "unknown"
    return f"admin:{host}"


def _admin_login_guard(key: str) -> None:
    now = time.monotonic()
    with _admin_failures_lock:
        bucket = _admin_failures.get(key)
        if bucket is None:
            return
        while bucket and now - bucket[0] > ADMIN_LOGIN_WINDOW_SECONDS:
            bucket.popleft()
        if len(bucket) >= ADMIN_LOGIN_MAX_FAILURES:
            retry_after = max(1, int(ADMIN_LOGIN_WINDOW_SECONDS - (now - bucket[0])))
            raise HTTPException(
                status_code=429,
                detail="管理员登录尝试过于频繁，请稍后再试",
                headers={"Retry-After": str(retry_after)},
            )


def _admin_login_fail(key: str) -> None:
    with _admin_failures_lock:
        bucket = _admin_failures.setdefault(key, deque())
        bucket.append(time.monotonic())
    time.sleep(ADMIN_LOGIN_DELAY_SECONDS)


def _admin_login_success(key: str) -> None:
    with _admin_failures_lock:
        _admin_failures.pop(key, None)


class AdminLoginIn(BaseModel):
    username: str = ""
    password: str = ""

    @field_validator("username", mode="before")
    @classmethod
    def _strip_username(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


class AdminPasswordIn(BaseModel):
    password: str = ""


class AdminBookPatchIn(BaseModel):
    title: str | None = None
    subject: Subject | None = Field(None, min_length=1, max_length=50)
    school: str | None = Field(None, min_length=1, max_length=20)
    kind: Literal["真题", "模拟题", "练习题"] | None = None
    description: str | None = None
    visibility: Visibility | None = None

    @field_validator("title", "description", "subject", "school", mode="before")
    @classmethod
    def _strip_text(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


class AdminQuestionPatchIn(BaseModel):
    type: QuestionType | None = None
    question: str | None = None
    options: list[str] | None = None
    answer: str | None = None
    analysis: str | None = None
    pitfall: str | None = None
    year_tag: str | None = None

    @field_validator(
        "question", "answer", "analysis", "pitfall", "year_tag", mode="before"
    )
    @classmethod
    def _strip_text(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


def _count(db: Session, model: Any, *where: Any) -> int:
    query = select(func.count()).select_from(model)
    if where:
        query = query.where(*where)
    return int(db.scalar(query) or 0)


def _user_row(db: Session, user: User) -> dict[str, Any]:
    books = db.scalars(select(Book).where(Book.owner_id == user.id)).all()
    return {
        "id": user.id,
        "username": user.username,
        "disabled": user.disabled,
        "created_at": iso(user.created_at),
        "registration_ip": user.registration_ip or "",
        "registration_device": user.registration_device or "",
        "book_count": len(books),
        "private_book_count": sum(1 for book in books if book.visibility == "private"),
        "shared_book_count": sum(1 for book in books if book.visibility == "shared"),
        "record_count": _count(
            db, UserQuestionRecord, UserQuestionRecord.user_id == user.id
        ),
        "wrong_count": _count(
            db,
            UserQuestionRecord,
            UserQuestionRecord.user_id == user.id,
            UserQuestionRecord.status == "learning",
            UserQuestionRecord.wrong_count > 0,
        ),
        "note_count": _count(db, UserNote, UserNote.user_id == user.id),
        "study_days": _count(db, StudyLog, StudyLog.user_id == user.id),
    }


def _book_row(db: Session, book: Book) -> dict[str, Any]:
    counts = {
        "term": _count(
            db, Question, Question.book_id == book.id, Question.type == "term"
        ),
        "choice": _count(
            db, Question, Question.book_id == book.id, Question.type == "choice"
        ),
        "blank": _count(
            db, Question, Question.book_id == book.id, Question.type == "blank"
        ),
        "judge": _count(
            db, Question, Question.book_id == book.id, Question.type == "judge"
        ),
        "essay": _count(
            db, Question, Question.book_id == book.id, Question.type == "essay"
        ),
    }
    counts["total"] = sum(counts.values())
    owner_name = None
    if book.owner_id is not None:
        owner = db.get(User, book.owner_id)
        owner_name = owner.username if owner else None
    return {
        "id": book.id,
        "title": book.title,
        "subject": book.subject,
        "school": book.school,
        "kind": book.kind,
        "description": book.description,
        "visibility": book.visibility,
        "owner_id": book.owner_id,
        "owner_name": owner_name,
        "created_at": iso(book.created_at),
        "counts_by_type": counts,
        "chapter_count": _count(db, Chapter, Chapter.book_id == book.id),
    }


def _question_row(question: Question) -> dict[str, Any]:
    try:
        options = json.loads(question.options or "[]")
    except json.JSONDecodeError:
        options = []
    return {
        "id": question.id,
        "book_id": question.book_id,
        "chapter_id": question.chapter_id,
        "type": question.type,
        "question": question.question,
        "options": options if isinstance(options, list) else [],
        "answer": question.answer,
        "analysis": question.analysis,
        "pitfall": question.pitfall,
        "year_tag": question.year_tag,
        "source_ref": json.loads(question.source_ref or "null"),
    }


def _task_row(task: UploadTask) -> dict[str, Any]:
    return {
        "task_id": task.id,
        "stage": task.stage,
        "task_mode": task.task_mode,
        "progress_pct": task.progress_pct,
        "user_id": task.user_id,
        "book_id": task.book_id,
        "chapter_id": task.chapter_id,
        "status": task.status,
        "total_images": task.total_images,
        "processed_images": task.processed_images,
        "error_message": task.error_message,
        "created_at": iso(task.created_at),
    }


# ------------------------------------------------------------------ 登录
@router.post("/login")
def admin_login(payload: AdminLoginIn, request: Request) -> dict[str, Any]:
    if not settings.admin_password:
        raise HTTPException(
            status_code=503, detail="管理接口未启用，请先配置 ADMIN_PASSWORD"
        )
    key = _admin_login_key(request)
    _admin_login_guard(key)
    username_ok = hmac.compare_digest(
        payload.username.encode("utf-8"), settings.admin_username.encode("utf-8")
    )
    password_ok = hmac.compare_digest(
        payload.password.encode("utf-8"), settings.admin_password.encode("utf-8")
    )
    if not (username_ok and password_ok):
        _admin_login_fail(key)
        raise HTTPException(status_code=401, detail="管理员账号或密码错误")
    _admin_login_success(key)
    return {
        "token": create_admin_token(),
        "admin": {"username": settings.admin_username},
        "expires_in_minutes": settings.admin_token_expire_minutes,
    }


# ------------------------------------------------------------------ 总览
@router.get("/overview")
def admin_overview(
    admin: str = Depends(require_admin), db: Session = Depends(get_db)
) -> dict[str, Any]:
    latest_tasks = db.scalars(
        select(UploadTask).order_by(UploadTask.created_at.desc()).limit(5)
    ).all()
    return {
        "admin": admin,
        "counts": {
            "users": _count(db, User),
            "books": _count(db, Book),
            "chapters": _count(db, Chapter),
            "questions": _count(db, Question),
            "upload_tasks": _count(db, UploadTask),
            "records": _count(db, UserQuestionRecord),
            "notes": _count(db, UserNote),
            "study_logs": _count(db, StudyLog),
        },
        "latest_upload_tasks": [_task_row(task) for task in latest_tasks],
    }


# ------------------------------------------------------------------ 用户
@router.get("/users")
def admin_users(
    q: str = "",
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    admin: str = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    del admin
    condition = User.username.contains(q.strip()) if q.strip() else None
    total_query = select(func.count()).select_from(User)
    query = select(User).order_by(User.id.desc())
    if condition is not None:
        total_query = total_query.where(condition)
        query = query.where(condition)
    total = int(db.scalar(total_query) or 0)
    users = db.scalars(query.offset(offset).limit(limit)).all()
    return {
        "total": total,
        "limit": limit,
        "offset": offset,
        "items": [_user_row(db, u) for u in users],
    }


@router.get("/users/{user_id}")
def admin_user_detail(
    user_id: int,
    admin: str = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    del admin
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="用户不存在")
    books = db.scalars(
        select(Book).where(Book.owner_id == user.id).order_by(Book.id.desc())
    ).all()
    return {**_user_row(db, user), "books": [_book_row(db, book) for book in books]}


@router.delete("/users/{user_id}")
def admin_delete_user(
    user_id: int,
    admin: str = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    del admin
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="用户不存在")
    if user.username == "official":
        raise HTTPException(status_code=400, detail="官方种子账号不可删除")
    books = db.scalars(select(Book).where(Book.owner_id == user.id)).all()
    task_ids = db.scalars(
        select(UploadTask.id).where(UploadTask.user_id == user.id)
    ).all()
    for book in books:
        db.delete(book)
    db.delete(user)
    db.commit()
    for task_id in task_ids:
        cleanup_task_dir(str(task_id))
    return {"deleted": True, "user_id": user_id, "books_deleted": len(books)}


@router.put("/users/{user_id}/password")
def admin_reset_password(
    user_id: int,
    payload: AdminPasswordIn,
    admin: str = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    del admin
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="用户不存在")
    password = payload.password
    if len(password) < 6:
        raise HTTPException(status_code=422, detail="密码至少 6 个字符")
    if len(password.encode("utf-8")) > 72:
        raise HTTPException(status_code=422, detail="密码过长（最多 72 字节）")
    user.password_hash = hash_password(password)
    db.commit()
    return {"updated": True, "user_id": user.id}


# ------------------------------------------------------------------ 资料书
@router.get("/books")
def admin_books(
    q: str = "",
    visibility: Visibility | None = None,
    owner_id: int | None = None,
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    admin: str = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    del admin
    conditions = []
    if q.strip():
        conditions.append(Book.title.contains(q.strip()))
    if visibility is not None:
        conditions.append(Book.visibility == visibility)
    if owner_id is not None:
        conditions.append(Book.owner_id == owner_id)
    query = select(Book).order_by(Book.id.desc())
    total_query = select(func.count()).select_from(Book)
    if conditions:
        query = query.where(*conditions)
        total_query = total_query.where(*conditions)
    total = int(db.scalar(total_query) or 0)
    books = db.scalars(query.offset(offset).limit(limit)).all()
    return {
        "total": total,
        "limit": limit,
        "offset": offset,
        "items": [_book_row(db, b) for b in books],
    }


@router.get("/books/{book_id}")
def admin_book_detail(
    book_id: int,
    admin: str = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    del admin
    book = db.get(Book, book_id)
    if book is None:
        raise HTTPException(status_code=404, detail="资料书不存在")
    chapters = db.scalars(
        select(Chapter)
        .where(Chapter.book_id == book.id)
        .order_by(Chapter.sort_order, Chapter.id)
    ).all()
    return {
        **_book_row(db, book),
        "chapters": [
            {
                "id": chapter.id,
                "title": chapter.title,
                "sort_order": chapter.sort_order,
                "question_count": _count(
                    db, Question, Question.chapter_id == chapter.id
                ),
            }
            for chapter in chapters
        ],
    }


@router.patch("/books/{book_id}")
def admin_update_book(
    book_id: int,
    payload: AdminBookPatchIn,
    admin: str = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    del admin
    book = db.get(Book, book_id)
    if book is None:
        raise HTTPException(status_code=404, detail="资料书不存在")
    changes = {
        key: value
        for key, value in payload.model_dump(exclude_unset=True).items()
        if value is not None
    }
    if "title" in changes and not str(changes["title"]).strip():
        raise HTTPException(status_code=422, detail="资料书标题不能为空")
    if "title" in changes and len(str(changes["title"])) > 120:
        raise HTTPException(status_code=422, detail="资料书标题最多 120 个字符")
    if changes:
        for field, value in changes.items():
            setattr(book, field, value)
        db.commit()
        db.refresh(book)
    return _book_row(db, book)


@router.delete("/books/{book_id}")
def admin_delete_book(
    book_id: int,
    admin: str = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    del admin
    book = db.get(Book, book_id)
    if book is None:
        raise HTTPException(status_code=404, detail="资料书不存在")
    task_ids = db.scalars(
        select(UploadTask.id).where(UploadTask.book_id == book.id)
    ).all()
    db.delete(book)
    db.commit()
    for task_id in task_ids:
        cleanup_task_dir(str(task_id))
    return {"deleted": True, "book_id": book_id}


# ------------------------------------------------------------------ 题目
@router.get("/questions")
def admin_questions(
    book_id: int | None = None,
    type: QuestionType | None = None,
    q: str = "",
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    admin: str = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    del admin
    conditions = []
    if book_id is not None:
        conditions.append(Question.book_id == book_id)
    if type is not None:
        conditions.append(Question.type == type)
    if q.strip():
        conditions.append(
            or_(
                Question.question.contains(q.strip()),
                Question.answer.contains(q.strip()),
            )
        )
    query = select(Question).order_by(Question.id.desc())
    total_query = select(func.count()).select_from(Question)
    if conditions:
        query = query.where(*conditions)
        total_query = total_query.where(*conditions)
    total = int(db.scalar(total_query) or 0)
    questions = db.scalars(query.offset(offset).limit(limit)).all()
    return {
        "total": total,
        "limit": limit,
        "offset": offset,
        "items": [_question_row(q) for q in questions],
    }


@router.patch("/questions/{question_id}")
def admin_update_question(
    question_id: int,
    payload: AdminQuestionPatchIn,
    admin: str = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    del admin
    question = db.get(Question, question_id)
    if question is None:
        raise HTTPException(status_code=404, detail="题目不存在")
    changes = {
        key: value
        for key, value in payload.model_dump(exclude_unset=True).items()
        if value is not None
    }
    if "question" in changes and not str(changes["question"]).strip():
        raise HTTPException(status_code=422, detail="题干不能为空")
    if "options" in changes:
        changes["options"] = json.dumps(changes["options"], ensure_ascii=False)
    if changes:
        for field, value in changes.items():
            setattr(question, field, value)
        db.commit()
        db.refresh(question)
    return _question_row(question)


@router.delete("/questions/{question_id}")
def admin_delete_question(
    question_id: int,
    admin: str = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    del admin
    question = db.get(Question, question_id)
    if question is None:
        raise HTTPException(status_code=404, detail="题目不存在")
    db.delete(question)
    db.commit()
    return {"deleted": True, "question_id": question_id}


# ------------------------------------------------------------------ 上传任务
@router.get("/upload/tasks")
def admin_upload_tasks(
    status: Literal[
        "queued",
        "extracting",
        "processing",
        "review_ready",
        "completed",
        "failed",
        "cancelled",
    ]
    | None = None,
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    admin: str = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    del admin
    query = select(UploadTask).order_by(UploadTask.created_at.desc())
    total_query = select(func.count()).select_from(UploadTask)
    if status is not None:
        query = query.where(UploadTask.status == status)
        total_query = total_query.where(UploadTask.status == status)
    total = int(db.scalar(total_query) or 0)
    tasks = db.scalars(query.offset(offset).limit(limit)).all()
    return {
        "total": total,
        "limit": limit,
        "offset": offset,
        "items": [_task_row(t) for t in tasks],
    }


@router.get("/upload/tasks/{task_id}")
def admin_upload_task_detail(
    task_id: str,
    admin: str = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    del admin
    task = db.get(UploadTask, task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="上传任务不存在")
    try:
        parsed = json.loads(task.parsed_items or "[]")
    except json.JSONDecodeError:
        parsed = []
    return {
        **_task_row(task),
        "parsed_items": parsed if isinstance(parsed, list) else [],
    }


# ------------------------------------------------------------------ 邀请码
INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


class AdminInviteIn(BaseModel):
    note: str = ""
    max_uses: int = Field(1, ge=1, le=1000)
    days: int = Field(0, ge=0, le=3650)


def _invite_row(invite: Invite) -> dict[str, Any]:
    now = now_local()
    if invite.revoked:
        status = "revoked"
    elif (invite.used_count or 0) >= (invite.max_uses or 0):
        status = "used"
    elif invite.expires_at is not None and invite.expires_at < now:
        status = "expired"
    else:
        status = "valid"
    return {
        "id": invite.id,
        "code": invite.code,
        "note": invite.note or "",
        "max_uses": invite.max_uses,
        "used_count": invite.used_count,
        "expires_at": iso(invite.expires_at),
        "revoked": bool(invite.revoked),
        "created_at": iso(invite.created_at),
        "status": status,
    }


def _new_invite_code(db: Session) -> str:
    import secrets

    for _ in range(30):
        code = "".join(secrets.choice(INVITE_ALPHABET) for _ in range(8))
        if db.scalar(select(Invite).where(Invite.code == code)) is None:
            return code
    raise HTTPException(status_code=500, detail="生成邀请码失败")


@router.get("/invites")
def admin_invites(
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    admin: str = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    del admin
    total = int(db.scalar(select(func.count()).select_from(Invite)) or 0)
    rows = db.scalars(
        select(Invite).order_by(Invite.id.desc()).offset(offset).limit(limit)
    ).all()
    return {
        "total": total,
        "limit": limit,
        "offset": offset,
        "items": [_invite_row(i) for i in rows],
    }


@router.post("/invites")
def admin_invite_create(
    payload: AdminInviteIn,
    admin: str = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    del admin
    expires = None
    if payload.days > 0:
        expires = now_local() + timedelta(days=payload.days)
    invite = Invite(
        code=_new_invite_code(db),
        note=payload.note.strip()[:120],
        max_uses=payload.max_uses,
        used_count=0,
        expires_at=expires,
        revoked=False,
    )
    db.add(invite)
    db.commit()
    db.refresh(invite)
    return {"ok": True, "invite": _invite_row(invite)}


@router.post("/invites/{invite_id}/revoke")
def admin_invite_revoke(
    invite_id: int,
    admin: str = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    del admin
    invite = db.get(Invite, invite_id)
    if invite is None:
        raise HTTPException(status_code=404, detail="邀请码不存在")
    invite.revoked = True
    db.commit()
    db.refresh(invite)
    return {"ok": True, "invite": _invite_row(invite)}


class UserStatus(BaseModel):
    disabled: bool


@router.patch("/users/{user_id}")
def change_status(
    user_id: int,
    payload: UserStatus,
    admin: str = Depends(require_admin),
    db: Session = Depends(get_db),
):
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(404, "用户不存在")
    if user.username == "official":
        raise HTTPException(403, "保留账号")
    user.disabled = payload.disabled
    if user.disabled:
        user.token_version += 1
    db.commit()
    return {"ok": True, "id": user.id, "disabled": user.disabled}


@router.post("/upload/tasks/{task_id}/cancel")
async def cancel_upload(
    task_id: str, admin: str = Depends(require_admin), db: Session = Depends(get_db)
):
    from ..services.upload.tasks import cancel

    return cancel(db, task_id)
