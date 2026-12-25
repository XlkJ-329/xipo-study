"""请求体模型与枚举校验（CONTRACT v1.0）。"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

Mode = Literal["term", "choice", "blank", "judge", "essay", "mock"]
QuestionType = Literal["term", "choice", "blank", "judge", "essay"]
Visibility = Literal["private", "group", "shared"]
# 学科已改为自由文本（后端限 50 字符）；保留名称兼容 admin 的类型标注，不再是枚举。
Subject = str


def _strip(value: Any) -> Any:
    return value.strip() if isinstance(value, str) else value


class AuthIn(BaseModel):
    invite_code: str = ""
    username: str = ""
    password: str = ""
    captcha_token: str = ""

    @field_validator("username", mode="before")
    @classmethod
    def _strip_fields(cls, value: Any) -> Any:
        return _strip(value)


class CaptchaTracePoint(BaseModel):
    x: float = 0
    y: float = 0
    t: float = 0


class CaptchaVerifyIn(BaseModel):
    key: str = ""
    x: int = 0
    y: int = 0
    trace: list[CaptchaTracePoint] = Field(default_factory=list, max_length=240)


class PreferencesIn(BaseModel):
    preferences: dict[str, Any] = Field(default_factory=dict)


class LastSelectionIn(BaseModel):
    mode: Mode
    book_id: int = Field(ge=1)
    chapter_ids: list[int] = Field(default_factory=list)

    @field_validator("chapter_ids")
    @classmethod
    def _positive_chapters(cls, value: list[int]) -> list[int]:
        result = [int(item) for item in value if int(item) > 0]
        # 去重并保持顺序
        return list(dict.fromkeys(result))


class ProgressResetIn(BaseModel):
    book_id: int = Field(ge=1)
    mode: QuestionType


class BookIn(BaseModel):
    title: str = ""
    subject: str = Field(default="综合", max_length=50)
    description: str = ""
    visibility: Visibility = "private"
    kind: Literal["真题", "模拟题", "练习题"] = "真题"
    school: str = Field(default="通用", max_length=20)

    @field_validator("title", mode="before")
    @classmethod
    def _strip_title(cls, value: Any) -> Any:
        return _strip(value)

    @field_validator("subject", mode="before")
    @classmethod
    def _strip_subject(cls, value: Any) -> Any:
        value = _strip(value)
        return value or "综合"

    @field_validator("description", mode="before")
    @classmethod
    def _description(cls, value: Any) -> Any:
        return _strip(value)


class BookRenameIn(BaseModel):
    title: str = ""

    @field_validator("title", mode="before")
    @classmethod
    def _strip_rename_title(cls, value: Any) -> Any:
        return _strip(value)


class VoteIn(BaseModel):
    vote: Literal[1, -1]


class SessionCompleteIn(BaseModel):
    book_id: int = Field(ge=1)
    mode: Mode
    scope_label: str = Field(default="", max_length=160)
    total_count: int = Field(default=0, ge=0)
    correct_count: int = Field(default=0, ge=0)
    accuracy: float = Field(default=0, ge=0, le=100)
    duration_seconds: int = Field(default=0, ge=0)

    @field_validator("scope_label", mode="before")
    @classmethod
    def _strip_scope_label(cls, value: Any) -> Any:
        return _strip(value)


class VisibilityIn(BaseModel):
    visibility: Visibility
    # 仅 visibility=group 时使用：团体共享名单；None 表示保持原名单。
    shared_user_ids: list[int] | None = None


class FriendAddIn(BaseModel):
    public_id: str = Field(default="", max_length=12)

    @field_validator("public_id", mode="before")
    @classmethod
    def _strip_public_id(cls, value: Any) -> Any:
        return _strip(value)


class FriendAliasIn(BaseModel):
    alias: str = Field(default="", max_length=20)

    @field_validator("alias", mode="before")
    @classmethod
    def _strip_alias(cls, value: Any) -> Any:
        return _strip(value)


class ChapterIn(BaseModel):
    title: str = ""
    sort_order: int = 0

    @field_validator("title", mode="before")
    @classmethod
    def _strip_title(cls, value: Any) -> Any:
        return _strip(value)


class SubmitIn(BaseModel):
    question_id: int = Field(ge=1)
    is_correct: bool | None = None
    action: Literal["answer", "master", "override_correct", "toggle_star"] = "answer"


class GradeIn(BaseModel):
    question_id: int = Field(ge=1)
    user_answer: str = ""


class NoteIn(BaseModel):
    content: str = ""


class SourceRef(BaseModel):
    pages: list[int] = Field(default_factory=list, max_length=500)
    excerpt: str = Field("", max_length=200)


class UploadItemIn(BaseModel):
    source_ref: SourceRef = Field(default_factory=SourceRef)
    answer_origin: Literal["original", "ai_generated"] = "ai_generated"
    verify_status: Literal["verified", "flagged", "unchecked"] = "unchecked"
    verify_note: str = ""
    type: str = ""
    question: str = ""
    options: list[str] = Field(default_factory=list)
    answer: str = ""
    analysis: str = ""
    pitfall: str = ""
    year_tag: str = ""

    @field_validator(
        "question", "answer", "analysis", "pitfall", "year_tag", mode="before"
    )
    @classmethod
    def _strip_text(cls, value: Any) -> Any:
        return _strip(value)


class ConfirmIn(BaseModel):
    # 质检有错时也允许入库（默认拒绝）
    force: bool = False
    items: list[UploadItemIn] = Field(default_factory=list)
    visibility: Visibility | None = None
