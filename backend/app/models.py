"""数据模型：对应 CONTRACT v1.0（users/books/chapters/questions/upload_tasks/records/notes/logs）。

JSON 字段统一以 TEXT 存储（SQLite），出参前由 helpers 解析为对象。
"""

from __future__ import annotations

import json
from datetime import datetime

from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base


def now_local() -> datetime:
    """存储为北京时间 naive datetime；出参时补 +08:00。"""
    from zoneinfo import ZoneInfo

    return datetime.now(ZoneInfo("Asia/Shanghai")).replace(tzinfo=None)


DEFAULT_PREFERENCES: dict = {
    "groupSize": 20,
    "autoExpandOnCorrect": False,
    "shuffle": False,
    "shuffleOptions": False,
    "masterThreshold": 2,
    "api_mode": "official",
}

DEFAULT_LAST_SELECTIONS: dict = {"default_book_id": None, "by_mode": {}}

QUESTION_TYPES = ("term", "choice", "blank", "judge", "essay")

OFFICIAL_USERNAME = "official"
OFFICIAL_OWNER_NAME = "官方题库"


def _json_default(value: dict) -> str:
    return json.dumps(value, ensure_ascii=False)


class User(Base):
    __tablename__ = "users"
    disabled: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    username: Mapped[str] = mapped_column(
        String(40), unique=True, index=True, nullable=False
    )
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    preferences: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        default=lambda: _json_default(DEFAULT_PREFERENCES),
    )
    last_selections: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        default=lambda: _json_default(DEFAULT_LAST_SELECTIONS),
    )
    avatar: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    # 对外展示的专属 ID（8 位数字），加好友/分享时用；不对内做外键。
    public_id: Mapped[str] = mapped_column(
        String(12), nullable=False, default="", unique=True, index=True
    )
    # 注册时首次看到的 IP 和浏览器设备标识；IP 只用于来源核对，设备用于注册配额。
    registration_ip: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    registration_device: Mapped[str] = mapped_column(
        String(64), nullable=False, default=""
    )
    # 每次改密 +1；JWT 携带 ver，旧令牌立即失效。
    token_version: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=now_local, nullable=False
    )


class UserApiConfig(Base):
    """用户的私有模型通道：只给自己的上传/批改使用，密钥永不回传前端。"""

    __tablename__ = "user_api_configs"
    __table_args__ = (
        UniqueConstraint("user_id", "provider_id", name="uq_user_api_provider"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    provider_id: Mapped[str] = mapped_column(String(40), nullable=False)
    display_name: Mapped[str] = mapped_column(String(60), nullable=False, default="")
    base_url: Mapped[str] = mapped_column(String(255), nullable=False)
    protocol: Mapped[str] = mapped_column(String(20), nullable=False, default="openai")
    api_key: Mapped[str] = mapped_column(Text, nullable=False, default="")
    models: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    chat_model: Mapped[str] = mapped_column(String(80), nullable=False, default="")
    vision_model: Mapped[str] = mapped_column(String(80), nullable=False, default="")
    calls: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    prompt_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    completion_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    cost: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=now_local, nullable=False
    )


class UserUploadRules(Base):
    """用户自定义的上传识别规则（留空表示用内置默认）。"""

    __tablename__ = "user_upload_rules"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True
    )
    vision: Mapped[str] = mapped_column(Text, nullable=False, default="")
    transcribe: Mapped[str] = mapped_column(Text, nullable=False, default="")
    slice_rule: Mapped[str] = mapped_column(
        "slice_rule", Text, nullable=False, default=""
    )
    enrich: Mapped[str] = mapped_column(Text, nullable=False, default="")
    blacklist: Mapped[str] = mapped_column(Text, nullable=False, default="")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=now_local, onupdate=now_local, nullable=False
    )


class UserApiDaily(Base):
    """个人 API 的按天用量（周表用）。"""

    __tablename__ = "user_api_daily"
    __table_args__ = (UniqueConstraint("user_id", "day", name="uq_user_api_daily"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    day: Mapped[str] = mapped_column(String(10), nullable=False)
    calls: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    prompt_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    completion_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    cost: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)


class AiUsageDaily(Base):
    """平台 AI 的每用户每日次数（上传任务 / 批改），个人 API 不计数。"""

    __tablename__ = "ai_usage_daily"
    __table_args__ = (UniqueConstraint("user_id", "day", name="uq_ai_usage_daily"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    day: Mapped[str] = mapped_column(String(10), nullable=False)
    uploads: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    gradings: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class Book(Base):
    __tablename__ = "books"
    __table_args__ = (Index("ix_book_owner_visibility", "owner_id", "visibility"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    owner_id: Mapped[int | None] = mapped_column(
        Integer,
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    visibility: Mapped[str] = mapped_column(
        String(16), nullable=False, default="private"
    )
    # 资料类型：真题 / 模拟题 / 练习题（业务层校验这三项）
    kind: Mapped[str] = mapped_column(String(16), nullable=False, default="真题")
    # 院校：通用…（自由文本，业务层限 1~20 字）
    school: Mapped[str] = mapped_column(String(20), nullable=False, default="通用")
    title: Mapped[str] = mapped_column(String(120), nullable=False)
    # 学科为自由文本（不再枚举），SQLite 不强制长度，50 仅作语义上限。
    subject: Mapped[str] = mapped_column(String(50), nullable=False, default="综合")
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=now_local, nullable=False
    )


class Chapter(Base):
    __tablename__ = "chapters"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    book_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("books.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class Question(Base):
    __tablename__ = "questions"
    source_ref: Mapped[str] = mapped_column(Text, default="", server_default="")
    __table_args__ = (Index("ix_question_book_year", "book_id", "year_tag"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    book_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("books.id", ondelete="CASCADE"), nullable=False, index=True
    )
    chapter_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("chapters.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    type: Mapped[str] = mapped_column(String(16), nullable=False, default="choice")
    question: Mapped[str] = mapped_column(Text, nullable=False)
    options: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    answer: Mapped[str] = mapped_column(Text, nullable=False, default="")
    analysis: Mapped[str] = mapped_column(Text, nullable=False, default="")
    pitfall: Mapped[str] = mapped_column(Text, nullable=False, default="")
    # 批量入库批次号：用于按批撤销导入
    batch_id: Mapped[str] = mapped_column(
        String(64), nullable=False, default="", index=True
    )
    # 题目配图（/api/media/ 相对路径，空串表示无图）
    image_url: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    year_tag: Mapped[str] = mapped_column(String(64), nullable=False, default="")


class UploadTask(Base):
    __tablename__ = "upload_tasks"
    task_mode: Mapped[str] = mapped_column(
        Text, default="extract", server_default="extract"
    )
    page_range: Mapped[str] = mapped_column(Text, default="", server_default="")
    stage: Mapped[str] = mapped_column(Text, default="queued", server_default="queued")
    difficulty: Mapped[str] = mapped_column(
        Text, default="standard", server_default="standard"
    )
    enable_verify: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1"
    )
    target_counts: Mapped[str] = mapped_column(Text, default="{}", server_default="{}")
    failed_units: Mapped[str] = mapped_column(Text, default="[]", server_default="[]")
    warnings: Mapped[str] = mapped_column(Text, default="[]", server_default="[]")
    token_usage: Mapped[str] = mapped_column(Text, default="{}", server_default="{}")
    qa_report: Mapped[str] = mapped_column(Text, default="{}", server_default="{}")
    chunk_done: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    chunk_total: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    progress_pct: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    subject: Mapped[str] = mapped_column(Text, default="综合", server_default="综合")
    retry_plan: Mapped[str] = mapped_column(Text, default="[]", server_default="[]")

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    book_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("books.id", ondelete="CASCADE"), nullable=False, index=True
    )
    # 内部列：create-task 时已建/复用的章节，confirm 直接使用。
    chapter_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("chapters.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="processing"
    )
    total_images: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    processed_images: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    estimated_total_seconds: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0
    )
    parsed_items: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    error_message: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=now_local, nullable=False
    )
    # 上传时指定的默认年份/卷标签；识别结果里 year_tag 为空时继承它。
    default_year_tag: Mapped[str] = mapped_column(
        String(64), nullable=False, default=""
    )
    # 第 1 段转写稿：重新切题时不必再 OCR 一次
    transcript: Mapped[str] = mapped_column(Text, nullable=False, default="")


class UserQuestionRecord(Base):
    __tablename__ = "user_question_records"
    __table_args__ = (
        UniqueConstraint("user_id", "question_id", name="uq_user_question"),
        Index("ix_record_user_status", "user_id", "status"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    question_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("questions.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="unlearned")
    wrong_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    consecutive_correct: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_starred: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    last_reviewed_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class UserNote(Base):
    __tablename__ = "user_notes"
    __table_args__ = (
        UniqueConstraint("user_id", "question_id", name="uq_note_user_question"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    question_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("questions.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    content: Mapped[str] = mapped_column(Text, nullable=False, default="")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=now_local, onupdate=now_local, nullable=False
    )


class StudyLog(Base):
    __tablename__ = "study_logs"
    __table_args__ = (
        UniqueConstraint("user_id", "study_date", name="uq_study_user_date"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    study_date: Mapped[str] = mapped_column(String(10), nullable=False, index=True)
    count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class BookVote(Base):
    """资料书好评/差评：每个用户对同一本书只保留一票（1 或 -1）。"""

    __tablename__ = "book_votes"
    __table_args__ = (
        UniqueConstraint("user_id", "book_id", name="uq_book_vote_user_book"),
        Index("ix_book_vote_user", "user_id"),
        Index("ix_book_vote_book", "book_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    book_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("books.id", ondelete="CASCADE"), nullable=False
    )
    vote: Mapped[int] = mapped_column(Integer, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=now_local, nullable=False
    )


class PracticeSession(Base):
    """一次练习的汇总记录（做题数量、正确数、用时）。"""

    __tablename__ = "practice_sessions"
    __table_args__ = (
        Index("ix_practice_session_user_created", "user_id", "created_at"),
        Index("ix_practice_session_book", "book_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    book_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("books.id", ondelete="CASCADE"), nullable=False
    )
    mode: Mapped[str] = mapped_column(String(16), nullable=False, default="choice")
    scope_label: Mapped[str] = mapped_column(String(160), nullable=False, default="")
    total_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    correct_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    accuracy: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    duration_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=now_local, nullable=False
    )


class Invite(Base):
    """注册邀请码：一次性或限次；可设有效期、可撤销。"""

    __tablename__ = "invites"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(
        String(32), unique=True, nullable=False, index=True
    )
    note: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    max_uses: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    used_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    revoked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=now_local, nullable=False
    )


class Friendship(Base):
    """好友关系：一条记录代表一次申请；accepted 后双向可查。"""

    __tablename__ = "friendships"
    __table_args__ = (
        UniqueConstraint("requester_id", "addressee_id", name="uq_friend_pair"),
        Index("ix_friend_addressee_status", "addressee_id", "status"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    requester_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    addressee_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    status: Mapped[str] = mapped_column(String(12), nullable=False, default="pending")
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=now_local, nullable=False
    )
    responded_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    # 双方各自给对方的备注名；只影响自己界面，不改变对方昵称。
    requester_alias: Mapped[str | None] = mapped_column(String(30), nullable=True)
    addressee_alias: Mapped[str | None] = mapped_column(String(30), nullable=True)


class BookShare(Base):
    """团体共享名单：visibility=group 时，名单内的用户可查看/练习。"""

    __tablename__ = "book_shares"
    __table_args__ = (
        UniqueConstraint("book_id", "user_id", name="uq_book_share"),
        Index("ix_book_share_user", "user_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    book_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("books.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=now_local, nullable=False
    )


class RemovedQuestion(Base):
    """个人删题独立于练习记录，重置进度时保留。"""

    __tablename__ = "removed_questions"

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    question_id: Mapped[int] = mapped_column(
        ForeignKey("questions.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    removed_at: Mapped[datetime] = mapped_column(
        DateTime, default=now_local, nullable=False
    )


class SiteSettings(Base):
    __tablename__ = "site_settings"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    invite_required: Mapped[bool | None] = mapped_column(Boolean)
    captcha_enabled: Mapped[bool | None] = mapped_column(Boolean)
    max_pages_per_task: Mapped[int | None] = mapped_column(Integer)


class AdminLlmProvider(Base):
    __tablename__ = "admin_llm_providers"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(100))
    protocol: Mapped[str] = mapped_column(String(24), default="openai")
    base_url: Mapped[str] = mapped_column(String(500))
    api_key: Mapped[str] = mapped_column(Text, default="")
    models: Mapped[str] = mapped_column(Text, default="[]")
    chat_model: Mapped[str] = mapped_column(String(150), default="")
    vision_model: Mapped[str] = mapped_column(String(150), default="")
    verify_model: Mapped[str] = mapped_column(String(150), default="")
    role: Mapped[str] = mapped_column(String(16), default="fallback")
    priority: Mapped[int] = mapped_column(Integer, default=10)
    status: Mapped[str] = mapped_column(String(16), default="active")
    last_error: Mapped[str] = mapped_column(String(200), default="")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=now_local, onupdate=now_local
    )


# Enforce a single primary even during concurrent admin updates.
Index(
    "uq_official_primary",
    AdminLlmProvider.role,
    unique=True,
    sqlite_where=AdminLlmProvider.role == "primary",
    postgresql_where=AdminLlmProvider.role == "primary",
)
