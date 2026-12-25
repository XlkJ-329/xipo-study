"""批量导入 API（/api/ingest）。

给"图片 → 文字 → 切题"流水线用：一次 POST 把整章题目写进题库，
不需要人工在 App 里逐题确认。每次导入带一个 batch_id，可整批撤销。

鉴权：环境变量 INGEST_TOKEN 非空时才开启；请求头 X-Ingest-Token 必须一致。
"""

from __future__ import annotations

import json
import logging
import re
import secrets
import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..helpers import QUESTION_TYPES, normalize_question_text
from ..models import Book, Chapter, Question, now_local
from ..qa_service import check_items

logger = logging.getLogger("xipo.ingest")

router = APIRouter(prefix="/ingest", tags=["ingest"])


def require_ingest_token(
    x_ingest_token: Annotated[str | None, Header(alias="X-Ingest-Token")] = None,
) -> None:
    if not settings.ingest_token:
        raise HTTPException(status_code=404, detail="导入接口未开启")
    if not x_ingest_token or not secrets.compare_digest(
        x_ingest_token, settings.ingest_token
    ):
        raise HTTPException(status_code=401, detail="导入令牌无效")


class IngestQuestionIn(BaseModel):
    type: str = "choice"
    stem: str
    options: list[str] = Field(default_factory=list)
    answer: str = ""
    analysis: str = ""
    years: list[int] = Field(default_factory=list)
    needs_image: bool = False
    image_url: str = ""
    page: int | None = None

    @field_validator("type", mode="before")
    @classmethod
    def _norm_type(cls, value: Any) -> str:
        text = str(value or "").strip()
        return text if text in QUESTION_TYPES else "choice"


class IngestBatchIn(BaseModel):
    book_title: str
    subject: str = "综合"
    description: str = ""
    chapter_title: str
    chapter_order: int = 0
    visibility: str = "shared"
    # 整批替换：同章原有题先删后插（默认关，避免误删用户题）
    replace_chapter: bool = False
    # 质检有错时也允许入库（默认拒绝）
    force: bool = False
    questions: list[IngestQuestionIn] = Field(default_factory=list)


def _find_or_create_book(db: Session, payload: IngestBatchIn) -> Book:
    book = db.scalar(
        select(Book).where(Book.title == payload.book_title, Book.owner_id.is_(None))
    )
    if book is not None:
        return book
    book = Book(
        owner_id=None,
        visibility=payload.visibility
        if payload.visibility in ("shared", "private")
        else "shared",
        title=payload.book_title,
        subject=payload.subject or "综合",
        description=payload.description,
    )
    db.add(book)
    db.flush()
    return book


@router.get("/health")
def ingest_health(_: None = Depends(require_ingest_token)) -> dict[str, Any]:
    return {"ok": True, "version": 1}


@router.post("/batch")
def ingest_batch(
    payload: IngestBatchIn,
    _: None = Depends(require_ingest_token),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    if not payload.questions:
        raise HTTPException(status_code=400, detail="questions 不能为空")

    report = check_items([q.model_dump() for q in payload.questions])
    if not report["ok"] and not payload.force:
        raise HTTPException(
            status_code=422,
            detail={
                "message": f"入库前质检未通过：{report['error_count']} 处错误",
                "qa": report,
            },
        )

    book = _find_or_create_book(db, payload)
    chapter = db.scalar(
        select(Chapter).where(
            Chapter.book_id == book.id, Chapter.title == payload.chapter_title
        )
    )
    if chapter is None:
        chapter = Chapter(
            book_id=book.id,
            title=payload.chapter_title,
            sort_order=payload.chapter_order,
        )
        db.add(chapter)
        db.flush()

    if payload.replace_chapter:
        removed = (
            db.query(Question)
            .filter(Question.chapter_id == chapter.id)
            .delete(synchronize_session=False)
        )
        logger.info("替换章节 %s：删除旧题 %s 条", chapter.title, removed)

    batch_id = uuid.uuid4().hex
    existing = {
        normalize_question_text(q.question): q
        for q in db.scalars(select(Question).where(Question.chapter_id == chapter.id))
    }

    inserted = 0
    updated = 0
    skipped = 0
    for item in payload.questions:
        year_tag = "、".join(str(y) for y in item.years if y)
        stem = item.stem.strip()
        if not stem:
            skipped += 1
            continue
        key = normalize_question_text(stem)
        row = existing.get(key)
        if row is not None:
            row.type = item.type
            row.options = json.dumps(item.options, ensure_ascii=False)
            row.answer = item.answer
            row.analysis = item.analysis
            merged = sorted(
                {
                    y
                    for y in re.findall(
                        r"(?:19|20)\d{2}", f"{row.year_tag or ''}、{year_tag}"
                    )
                }
            )
            row.year_tag = "、".join(merged)
            row.batch_id = batch_id
            updated += 1
            continue
        row = Question(
            book_id=book.id,
            chapter_id=chapter.id,
            type=item.type,
            question=stem,
            options=json.dumps(item.options, ensure_ascii=False),
            answer=item.answer,
            analysis=item.analysis,
            pitfall="",
            image_url=item.image_url,
            year_tag=year_tag,
            batch_id=batch_id,
        )
        db.add(row)
        db.flush()
        existing[key] = row
        inserted += 1

    book.created_at = book.created_at or now_local()
    db.commit()

    total = (
        db.scalar(
            select(func.count(Question.id)).where(Question.chapter_id == chapter.id)
        )
        or 0
    )
    logger.info(
        "导入 %s / %s：新增 %s，更新 %s，跳过 %s，批次 %s",
        payload.book_title,
        payload.chapter_title,
        inserted,
        updated,
        skipped,
        batch_id,
    )
    return {
        "batch_id": batch_id,
        "book_id": book.id,
        "chapter_id": chapter.id,
        "qa": report,
        "inserted": inserted,
        "updated": updated,
        "skipped": skipped,
        "chapter_total": total,
    }


@router.delete("/batch/{batch_id}")
def delete_batch(
    batch_id: str,
    _: None = Depends(require_ingest_token),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    removed = (
        db.query(Question)
        .filter(Question.batch_id == batch_id)
        .delete(synchronize_session=False)
    )
    db.commit()
    return {"batch_id": batch_id, "removed": removed}
