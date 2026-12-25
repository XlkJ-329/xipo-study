"""首启动示例数据：内部 official 用户 + 1 本 shared 官方示例书（五题型各 1 题）。"""

from __future__ import annotations

import json
import secrets

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import (
    DEFAULT_LAST_SELECTIONS,
    DEFAULT_PREFERENCES,
    OFFICIAL_USERNAME,
    Book,
    Chapter,
    Question,
    User,
)
from .security import hash_password


def _ensure_official_user(db: Session) -> User:
    official = db.scalar(select(User).where(User.username == OFFICIAL_USERNAME))
    if official is not None:
        return official
    official = User(
        username=OFFICIAL_USERNAME,
        # 随机密码且登录接口显式拒绝 official，保证该账号不可登录。
        password_hash=hash_password(secrets.token_urlsafe(32)),
        preferences=json.dumps(DEFAULT_PREFERENCES, ensure_ascii=False),
        last_selections=json.dumps(DEFAULT_LAST_SELECTIONS, ensure_ascii=False),
    )
    db.add(official)
    db.flush()
    return official


def _seed_sample_book(db: Session, official: User) -> None:
    book = Book(
        owner_id=official.id,
        visibility="shared",
        title="跨学科入门 · 五题体验",
        subject="综合",
        description="练习五种题型，熟悉判分与解析。",
    )
    db.add(book)
    db.flush()
    chapter = Chapter(book_id=book.id, title="基础练习", sort_order=1)
    db.add(chapter)
    db.flush()
    for kind, stem, opts, answer, why in [
        (
            "term",
            "什么是中位数？",
            [],
            "将数据排序后，奇数个取中间值，偶数个取中间两数的平均值。",
            "中位数表示数据的中间位置。",
        ),
        (
            "choice",
            "下列哪一种数据结构遵循先进先出原则？",
            ["栈", "队列", "二叉树", "集合"],
            "B",
            "队尾入队，队首出队。",
        ),
        (
            "blank",
            "地球绕太阳公转一周约需（　）年。",
            [],
            "一",
            "公转周期约为365.25天。",
        ),
        ("judge", "真空可以传播声音。", [], "×", "声波是机械波，需要介质。"),
        (
            "essay",
            "为什么研究历史事件时需要对照多种史料？",
            [],
            "史料可能存在立场偏差或信息缺失。对照独立来源有助于核实事实、识别矛盾和补充细节。",
            "从来源局限和交叉验证两方面作答。",
        ),
    ]:
        db.add(
            Question(
                book_id=book.id,
                chapter_id=chapter.id,
                type=kind,
                question=stem,
                options=json.dumps(opts, ensure_ascii=False),
                answer=answer,
                analysis=why,
            )
        )
    db.commit()


def seed_if_empty(db: Session) -> None:
    """新库自动建立 official 用户和官方示例书；已有数据时只补 official。"""
    official = _ensure_official_user(db)
    has_book = db.scalar(select(Book.id).limit(1))
    if has_book is None:
        _seed_sample_book(db, official)
    else:
        db.commit()
