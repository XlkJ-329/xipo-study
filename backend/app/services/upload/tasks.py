from __future__ import annotations

import asyncio
import json
import uuid
from typing import Any

from fastapi import HTTPException, UploadFile
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ... import llm
from ...config import settings
from ...db import SessionLocal
from ...helpers import get_visible_book, iso
from ...models import Book, Chapter, UploadTask, now_local
from ...qa_service import QUESTION_TYPES, check_items
from .files import IMAGES, cleanup_task_dir, select_pages, stage, task_temp_dir

DEFAULT_CHAPTER_TITLE = "默认章节"
PROCESSED_STATUSES = {"failed", "cancelled", "completed", "review_ready"}


def _find_or_create_chapter(db: Session, book: Book, title: str) -> Chapter:
    chapter = db.scalar(
        select(Chapter)
        .where(Chapter.book_id == book.id, Chapter.title == title)
        .order_by(Chapter.id.asc())
    )
    if chapter is not None:
        return chapter
    max_order = db.scalar(
        select(func.max(Chapter.sort_order)).where(Chapter.book_id == book.id)
    )
    chapter = Chapter(book_id=book.id, title=title, sort_order=int(max_order or 0) + 1)
    db.add(chapter)
    db.flush()
    return chapter


def _validate_book_title(title: str) -> str:
    title = (title or "").strip()
    if not title:
        raise HTTPException(status_code=422, detail="新建资料书时必须填写书名")
    if len(title) > 120:
        raise HTTPException(status_code=422, detail="书名长度需为 1~120 个字符")
    return title


def _validate_chapter_title(title: str) -> str:
    title = (title or "").strip() or DEFAULT_CHAPTER_TITLE
    if len(title) > 160:
        raise HTTPException(status_code=422, detail="章节标题最多 160 个字符")
    return title


async def create_upload_task(
    db: Session,
    user_id: int,
    files: list[UploadFile],
    book_id: int | None,
    new_book_title: str | None,
    subject: str,
    visibility: str,
    chapter_title: str | None,
    default_year_tag: str = "",
    book_kind: str = "真题",
    book_school: str = "通用",
    task_mode="extract",
    page_range="",
    target_counts="",
    difficulty="standard",
    enable_verify=True,
) -> dict[str, Any]:
    """校验文件和页数后建任务。"""
    chapter_title_value = _validate_chapter_title(chapter_title or "")
    if book_id is not None:
        book = get_visible_book(db, book_id, user_id)
        # 共享资料书只读：只有书主能往书里追加章节，别人的书一律拒绝。
        if book.owner_id != user_id:
            raise HTTPException(
                status_code=403, detail="共享资料书只读：只能向自己的资料书追加章节"
            )
        new_title_value = ""
    else:
        new_title_value = _validate_book_title(new_book_title or "")
        book = None
    # 学科为自由文本：strip 后 1~50 个字符，不再限定枚举。
    subject_value = (subject or "").strip()
    if not 1 <= len(subject_value) <= 50:
        raise HTTPException(status_code=422, detail="学科/科目长度需为 1~50 个字符")
    default_year_tag_value = (default_year_tag or "").strip()[:64]
    # 类型/院校：调用方显式给了就用；没给时按书名兜底，避免「模拟卷」落成真题。
    book_kind_value = (book_kind or "").strip()
    if book_kind_value not in ("真题", "模拟题", "练习题"):
        title_for_guess = new_title_value if book_id is None else ""
        if "模拟" in title_for_guess:
            book_kind_value = "模拟题"
        elif "练习" in title_for_guess:
            book_kind_value = "练习题"
        else:
            book_kind_value = "真题"
    book_school_value = (book_school or "").strip()[:20]
    book_school_value = book_school_value or "通用"
    if visibility not in ("private", "group", "shared"):
        raise HTTPException(
            status_code=422, detail="visibility 只能是 private / group / shared"
        )

    task_id = str(uuid.uuid4())
    root = task_temp_dir(task_id)
    counts = parse_counts(target_counts) if task_mode == "generate" else {}
    try:
        report, manifest = await stage(files, root)
        pages = select_pages(
            page_range, report["total_units"], report["max_pages_per_task"]
        )
        if (
            sum(
                m["file"].endswith(tuple(IMAGES)) and m["start"] in pages
                for m in manifest
            )
            > 50
        ):
            raise HTTPException(422, "单次最多 50 张图片，请分批处理")
        (root / "plan.json").write_text(json.dumps([pages, manifest]))
        if book is None:
            book = Book(
                owner_id=user_id,
                visibility=visibility,
                kind=book_kind_value,
                school=book_school_value,
                title=new_title_value,
                subject=subject_value,
                description="",
            )
            db.add(book)
            db.flush()
        chapter = _find_or_create_chapter(db, book, chapter_title_value)

        total_images = len(pages)
        estimated = total_images * 75
        task = UploadTask(
            id=task_id,
            user_id=user_id,
            book_id=book.id,
            chapter_id=chapter.id,
            status="queued",
            subject=book.subject,
            task_mode=task_mode,
            page_range=page_range,
            target_counts=json.dumps(counts),
            difficulty=difficulty,
            enable_verify=enable_verify,
            token_usage=json.dumps(llm.empty_usage()),
            total_images=total_images,
            processed_images=0,
            estimated_total_seconds=estimated,
            parsed_items="[]",
            error_message="",
            default_year_tag=default_year_tag_value,
        )
        db.add(task)
        db.commit()

        result = _task_payload(task)
        schedule(task_id)
        return result
    except BaseException:
        db.rollback()
        cleanup_task_dir(task_id)
        raise


def _task_payload(task: UploadTask) -> dict[str, Any]:
    try:
        parsed_items = json.loads(task.parsed_items) if task.parsed_items else []
    except (TypeError, ValueError):
        parsed_items = []
    if not isinstance(parsed_items, list):
        parsed_items = []
    total_images = max(int(task.total_images or 0), int(task.processed_images or 0))
    from sqlalchemy.orm import object_session

    db = object_session(task)
    report = json.loads(task.qa_report) or check_items(parsed_items)
    return dict(
        id=task.id,
        book_id=task.book_id,
        chapter_id=task.chapter_id,
        book_title=db.get(Book, task.book_id).title,
        chapter_title=db.get(Chapter, task.chapter_id).title,
        task_mode=task.task_mode,
        page_range=task.page_range,
        stage=task.stage,
        chunk_total=task.chunk_total,
        chunk_done=task.chunk_done,
        progress_pct=task.progress_pct,
        eta_seconds=remaining_seconds(task),
        failed_units=json.loads(task.failed_units),
        warnings=json.loads(task.warnings),
        items_count=len(parsed_items),
        flagged_count=report.get("flagged_count", 0),
        qa_report=report,
        token_usage=json.loads(task.token_usage) or llm.empty_usage(),
        created_at=iso(task.created_at),
        **{
            "task_id": task.id,
            "status": task.status,
            "total_images": total_images,
            "processed_images": int(task.processed_images or 0),
            "estimated_total_seconds": int(task.estimated_total_seconds or 0),
            "remaining_seconds": remaining_seconds(task),
            "parsed_items": parsed_items,
            "error_message": task.error_message or "",
        },
    )


def remaining_seconds(task: UploadTask) -> int:
    if task.status in PROCESSED_STATUSES:
        return 0
    pct = task.progress_pct
    if pct <= 0:
        return task.estimated_total_seconds
    elapsed = max(1, (now_local() - task.created_at).total_seconds())
    return max(1, round(elapsed * (100 - pct) / pct))


def get_task_for_user(db: Session, task_id: str, user_id: int) -> UploadTask:
    task = db.get(UploadTask, task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="上传任务不存在")
    if task.user_id != user_id:
        raise HTTPException(status_code=403, detail="无权查看该上传任务")
    return task


def poll_task(db: Session, task_id: str, user_id: int) -> dict[str, Any]:
    return _task_payload(get_task_for_user(db, task_id, user_id))


def latest_open_task(db: Session, user_id: int) -> dict[str, Any] | None:
    """当前用户最近一个还没入库的任务（进行中或待校对），用于离开页面后找回进度。"""
    task = db.scalar(
        select(UploadTask)
        .where(
            UploadTask.user_id == user_id,
            UploadTask.status.in_(
                ("queued", "extracting", "processing", "review_ready", "failed")
            ),
        )
        .order_by(UploadTask.created_at.desc(), UploadTask.id.desc())
        .limit(1)
    )
    if task is None:
        return None
    return {**_task_payload(task), "book_id": int(task.book_id or 0)}


def recover_stale_tasks() -> int:
    """启动时把上次进程遗留的 processing 任务标为 failed，并清理临时目录。"""
    recovered = 0
    with SessionLocal() as db:
        tasks = db.scalars(
            select(UploadTask).where(
                UploadTask.status.in_(["processing", "extracting", "queued"])
            )
        ).all()
        for task in tasks:
            task.status = task.stage = "failed"
            task.error_message = "服务重启，上传任务已中断，请重新上传"
            recovered += 1
        db.commit()
    for task in tasks:
        cleanup_task_dir(task.id)
    return recovered


def parse_counts(raw):
    try:
        counts = json.loads(raw or "{}")
        if (
            isinstance(counts, dict)
            and all(
                k in QUESTION_TYPES and type(v) == int and v >= 0
                for k, v in counts.items()
            )
            and (not counts or 0 < sum(counts.values()) <= 1000)
        ):
            return counts
    except ValueError:
        pass
    raise HTTPException(422, "target_counts 应为各题型非负整数，合计 1 到 1000")


_jobs = {}
_slots = asyncio.Semaphore(settings.max_concurrent_upload_tasks)


async def worker(task_id, retry):
    try:
        from .pipeline import run

        async with _slots:
            await run(task_id, retry)
    except Exception as exc:
        import logging

        logging.getLogger(__name__).error("upload %s: %s", task_id, type(exc).__name__)
        with SessionLocal() as db:
            task = db.get(UploadTask, task_id)
            if task and task.status not in PROCESSED_STATUSES:
                task.stage = task.status = "failed"
                task.error_message = "任务中断，请检查文档和模型配置后重试"
                db.commit()
                if not json.loads(task.retry_plan):
                    cleanup_task_dir(task_id)


def schedule(task_id, retry=False):
    job = asyncio.create_task(worker(task_id, retry))
    _jobs[task_id] = job

    def release(done):
        if _jobs.get(task_id) is done:
            _jobs.pop(task_id, None)

    job.add_done_callback(release)


def cancel(db, task_id, user_id=None):
    task = (
        db.get(UploadTask, task_id)
        if user_id is None
        else get_task_for_user(db, task_id, user_id)
    )
    if task is None:
        raise HTTPException(404, "任务不存在")
    db.refresh(task)
    if task.status not in ("queued", "processing", "extracting", "cancelled"):
        raise HTTPException(409, "任务已结束")
    task.status = task.stage = "cancelled"
    task.retry_plan = "[]"
    task.transcript = ""
    db.commit()
    job = _jobs.get(task_id)
    if job:
        job.cancel()
    cleanup_task_dir(task_id)
    return dict(ok=True, status="cancelled")


def retry_failed(db, task_id, user_id):
    task = get_task_for_user(db, task_id, user_id)
    if (
        task.status not in ("review_ready", "failed")
        or not json.loads(task.retry_plan)
        or not (task_temp_dir(task_id) / "plan.json").exists()
    ):
        raise HTTPException(409, "无可重试单元")
    task.status = task.stage = "queued"
    task.error_message = ""
    task.progress_pct = task.chunk_done = task.chunk_total = 0
    db.commit()
    result = _task_payload(task)
    schedule(task_id, True)
    return result
