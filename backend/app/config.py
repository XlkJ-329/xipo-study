"""应用配置与 JWT 密钥解析。

环境变量优先，未提供 JWT_SECRET 时自动生成并持久化到数据库目录旁的
.jwt_secret，避免每次重启导致所有 token 失效。
"""

from __future__ import annotations

import os
import re
import secrets
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

# 用户 JWT 固定 30 天；只要 .env 中的 JWT_SECRET 不变，容器重启无需重新登录。
ACCESS_TOKEN_EXPIRE_MINUTES = 43_200


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", extra="ignore"
    )

    llm_api_key: str = ""
    llm_base_url: str = "https://api.openai.com/v1"
    llm_chat_model: str = "gpt-4o-mini"
    llm_vision_model: str = "gpt-4o-mini"
    llm_verify_model: str = ""
    llm_fallback_api_key: str = ""
    llm_fallback_base_url: str = ""
    llm_fallback_chat_model: str = ""
    llm_fallback_vision_model: str = ""
    site_name: str = "汐珀学习"
    site_home_url: str = ""
    site_home_label: str = ""
    data_encryption_key: str = ""
    max_pages_per_task: int = Field(60, ge=1, le=500)
    upload_chunk_pages: int = Field(10, ge=1, le=60)
    upload_chunk_overlap_pages: int = Field(1, ge=0)
    max_concurrent_upload_tasks: int = Field(2, ge=1, le=16)
    vision_concurrency: int = Field(2, ge=1, le=12)
    enrich_concurrency: int = Field(4, ge=1, le=32)
    chat_timeout: float = 60
    vision_timeout: float = 180
    jwt_secret: str = ""
    # 注册邀请码；留空表示开放注册。生产环境通过 .env / Compose 注入固定值。
    invite_code: str = ""
    # 管理 API 账号；ADMIN_PASSWORD 留空时管理接口关闭，不提供管理页面。
    admin_username: str = "admin"
    admin_password: str = ""
    admin_token_expire_minutes: int = 60 * 24 * 7
    database_url: str = "sqlite:////app/data/quiz.db"
    # 自建 go-captcha-service 容器（仅 compose 内网可达）
    captcha_service_url: str = "http://captcha:8080"
    # 生产默认关闭 OpenAPI/Swagger；需要调试时临时设 ENABLE_API_DOCS=true。
    enable_api_docs: bool = False
    # 浏览器跨域白名单（逗号分隔）；同源前端不需要 CORS。
    cors_origins: str = ""
    # 开启需启动 captcha profile。
    auth_captcha_enabled: bool = False
    tz: str = "Asia/Shanghai"
    # 平台 AI 每用户每日限额（个人 API 不计数）
    daily_upload_limit: int = 5
    daily_grading_limit: int = 500
    # 批量入库接口令牌；留空则接口关闭
    ingest_token: str = ""
    jwt_expire_minutes: int = ACCESS_TOKEN_EXPIRE_MINUTES

    @property
    def sqlite_path(self) -> Path | None:
        m = re.match(r"^sqlite(?:\+pysqlite)?:///(.+)$", self.database_url)
        if not m:
            return None
        raw = m.group(1)
        if raw.startswith("/"):
            # sqlite:////app/data/quiz.db -> /app/data/quiz.db
            return Path("/" + raw.lstrip("/"))
        return Path(raw)


settings = Settings()


def _data_dir() -> Path:
    path = settings.sqlite_path
    if path is not None:
        return path.parent
    return Path("/app/data")


def ensure_data_dir() -> Path:
    data_dir = _data_dir()
    try:
        data_dir.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass
    return data_dir


def persistent_secret(name):
    path = ensure_data_dir() / name
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        value = path.read_text().strip()
        if len(value) < 16:
            raise RuntimeError("密钥文件损坏，请从备份恢复")
        return value
    with os.fdopen(fd, "w") as out:
        value = secrets.token_urlsafe(48)
        out.write(value)
        return value


JWT_SECRET = settings.jwt_secret.strip() or persistent_secret(".jwt_secret")
