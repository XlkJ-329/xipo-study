"""上传任务 HTTP 路由（挂载到 /api）。"""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel
from sqlalchemy.orm import Session

from .. import ai_quota
from ..db import get_db
from ..models import User
from ..qa_service import check_items
from ..schemas import ConfirmIn, UploadItemIn
from ..security import get_current_user
from ..services.upload.files import inspect_files
from ..services.upload.review import (
    confirm_upload_task,
    get_task_items,
    list_upload_records,
    save_task_items,
)
from ..services.upload.tasks import (
    DEFAULT_CHAPTER_TITLE,
    cancel,
    create_upload_task,
    latest_open_task,
    poll_task,
    retry_failed,
)

router = APIRouter()


@router.post("/upload/create-task")
async def create_task(
    files: list[UploadFile] = File(
        ..., description="图片(.jpg/.jpeg/.png/.webp/.bmp) 或压缩包(.zip/.rar/.7z)"
    ),
    book_id: int | None = Form(None),
    new_book_title: str | None = Form(None),
    subject: str = Form("综合"),
    visibility: str = Form("private"),
    chapter_title: str = Form(DEFAULT_CHAPTER_TITLE),
    default_year_tag: str = Form(""),
    book_kind: str = Form("真题"),
    book_school: str = Form("通用"),
    task_mode: Literal["extract", "generate"] = Form("extract"),
    page_range: str = Form(""),
    target_counts: str = Form(""),
    difficulty: Literal["basic", "standard", "hard"] = Form("standard"),
    enable_verify: bool = Form(True),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    ai_quota.check_upload_quota(db, user.id)
    result = await create_upload_task(
        db=db,
        user_id=user.id,
        files=files,
        book_id=book_id,
        new_book_title=new_book_title,
        subject=subject,
        visibility=visibility,
        chapter_title=chapter_title,
        default_year_tag=default_year_tag,
        book_kind=book_kind,
        book_school=book_school,
        task_mode=task_mode,
        page_range=page_range,
        target_counts=target_counts,
        difficulty=difficulty,
        enable_verify=enable_verify,
    )
    ai_quota.consume_upload(db, user.id)
    return result


@router.get("/upload/tasks/{task_id}")
def get_upload_task(
    task_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    return poll_task(db, task_id, user.id)


@router.get("/upload/latest")
def get_latest_task(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    task = latest_open_task(db, user.id)
    return {"task": task}


@router.post("/upload/tasks/{task_id}/confirm")
def confirm_task(
    task_id: str,
    payload: ConfirmIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    report = check_items([item.model_dump() for item in payload.items])
    if not report["ok"] and not payload.force:
        raise HTTPException(
            status_code=422,
            detail={
                "message": f"入库前质检未通过：{report['error_count']} 处错误",
                "qa": report,
            },
        )
    result = confirm_upload_task(
        db,
        task_id=task_id,
        user_id=user.id,
        items=payload.items,
        visibility=payload.visibility,
    )
    result["qa"] = report
    return result


@router.get("/upload/records")
def upload_records(
    user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> dict[str, Any]:
    return list_upload_records(db, user.id)


@router.get("/upload/tasks/{task_id}/items")
def task_items(
    task_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> dict[str, Any]:
    return get_task_items(db, task_id, user.id)


class ItemsIn(BaseModel):
    items: list[UploadItemIn] = []


@router.put("/upload/tasks/{task_id}/items")
def save_items(
    task_id: str,
    payload: ItemsIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    return save_task_items(
        db, task_id, user.id, [item.model_dump() for item in payload.items]
    )


@router.post("/upload/inspect")
async def inspect(
    files: list[UploadFile] = File(...), user: User = Depends(get_current_user)
):
    return await inspect_files(files)


@router.post("/upload/tasks/{task_id}/cancel")
async def cancel_task(
    task_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)
):
    return cancel(db, task_id, user.id)


@router.post("/upload/tasks/{task_id}/retry-failed")
async def retry(
    task_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)
):
    return retry_failed(db, task_id, user.id)


class RewriteIn(BaseModel):
    instruction: str = ""


@router.post("/upload/tasks/{task_id}/items/{index}/regenerate")
async def regenerate(
    task_id: str,
    index: int,
    payload: RewriteIn | None = None,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from ..services.upload.pipeline import rewrite

    return await rewrite(
        db, task_id, user.id, index, payload.instruction if payload else ""
    )
