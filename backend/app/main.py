"""FastAPI 入口：增量建表、启动播种、CORS、统一错误体。"""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .config import _data_dir, ensure_data_dir, settings
from .db import SessionLocal, init_schema
from .limits import UploadLimit
from .routers.account import router as account_router
from .routers.api import router
from .routers.friends import router as friends_router
from .routers.ingest import router as ingest_router
from .seed import seed_if_empty
from .services.upload.tasks import recover_stale_tasks

logging.basicConfig(
    level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s"
)
logger = logging.getLogger("xipo")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    ensure_data_dir()
    init_schema()
    db = SessionLocal()
    try:
        seed_if_empty(db)
        logger.info("database ready, seed check done")
    finally:
        db.close()
    recovered = recover_stale_tasks()
    if recovered:
        logger.warning("已将 %s 个上次中断的上传任务标记为 failed", recovered)
    yield


app = FastAPI(
    title="汐珀学习 API",
    description="自托管多模态 AI 刷题与题库平台",
    version="1.0.0",
    lifespan=lifespan,
    docs_url="/api/docs" if settings.enable_api_docs else None,
    redoc_url=None,
    openapi_url="/api/openapi.json" if settings.enable_api_docs else None,
)

app.add_middleware(UploadLimit)
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("openai").setLevel(logging.WARNING)
MEDIA_DIR = _data_dir() / "media"
try:
    MEDIA_DIR.mkdir(parents=True, exist_ok=True)
except OSError:
    pass
app.mount("/api/media", StaticFiles(directory=str(MEDIA_DIR)), name="media")

CORS_ORIGINS = [o.strip() for o in settings.cors_origins.split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
    expose_headers=["Retry-After"],
)


@app.exception_handler(RequestValidationError)
async def validation_handler(
    _request: Request, exc: RequestValidationError
) -> JSONResponse:
    errors = exc.errors()
    if errors:
        first = errors[0]
        loc = ".".join(
            str(part) for part in first.get("loc", []) if part not in ("body", "query")
        )
        message = first.get("msg", "参数校验失败")
        detail = f"{loc}：{message}" if loc else message
    else:
        detail = "参数校验失败"
    return JSONResponse(status_code=422, content={"detail": detail})


@app.exception_handler(Exception)
async def unhandled_handler(_request: Request, exc: Exception) -> JSONResponse:
    logger.error("unhandled error: %s", type(exc).__name__)
    return JSONResponse(
        status_code=500, content={"detail": "服务器内部错误，请稍后重试"}
    )


app.include_router(router, prefix="/api")
app.include_router(ingest_router, prefix="/api")
app.include_router(account_router, prefix="/api")
app.include_router(friends_router, prefix="/api")
