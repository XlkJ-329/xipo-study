"""SQLite 引擎、会话与 增量建表。"""

from __future__ import annotations

import logging
import random

from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import declarative_base, sessionmaker

from .config import settings

logger = logging.getLogger("xipo.db")

_connect_args = {}
if settings.database_url.startswith("sqlite"):
    _connect_args = {"check_same_thread": False, "timeout": 30}

engine = create_engine(
    settings.database_url,
    connect_args=_connect_args,
    hide_parameters=True,
    pool_pre_ping=True,
    future=True,
)


@event.listens_for(engine, "connect")
def _set_sqlite_pragma(dbapi_connection, _connection_record):  # noqa: ANN001
    if not settings.database_url.startswith("sqlite"):
        return
    cursor = dbapi_connection.cursor()
    try:
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA busy_timeout=30000")
    finally:
        cursor.close()


SessionLocal = sessionmaker(
    bind=engine, autoflush=False, autocommit=False, expire_on_commit=False, future=True
)
Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _column_names(inspector, table: str) -> set[str]:
    try:
        return {column["name"] for column in inspector.get_columns(table)}
    except Exception:  # noqa: BLE001 - 表损坏/不可读时按旧库处理
        return set()


def _apply_incremental_migrations() -> None:
    """对已存在的 SQLite 库补齐新增列/索引：幂等、只增量，绝不重建或丢数据。"""
    if not settings.database_url.startswith("sqlite"):
        return
    inspector = inspect(engine)

    if inspector.has_table("upload_tasks"):
        columns = _column_names(inspector, "upload_tasks")
        if columns and "transcript" not in columns:
            with engine.begin() as connection:
                connection.execute(
                    text(
                        "ALTER TABLE upload_tasks ADD COLUMN transcript TEXT NOT NULL DEFAULT ''"
                    )
                )
            logger.info("增量迁移：upload_tasks 补列 transcript")

        columns = _column_names(inspector, "upload_tasks")
        if columns and "default_year_tag" not in columns:
            with engine.begin() as connection:
                connection.execute(
                    text(
                        "ALTER TABLE upload_tasks "
                        "ADD COLUMN default_year_tag VARCHAR(64) NOT NULL DEFAULT ''"
                    )
                )
            logger.info(
                "增量迁移：upload_tasks 补列 default_year_tag VARCHAR(64) NOT NULL DEFAULT ''"
            )

    if inspector.has_table("users"):
        columns = _column_names(inspector, "users")
        if columns and "avatar" not in columns:
            with engine.begin() as connection:
                connection.execute(
                    text(
                        "ALTER TABLE users ADD COLUMN avatar VARCHAR(255) NOT NULL DEFAULT ''"
                    )
                )
            logger.info("增量迁移：users 补列 avatar")

        columns = _column_names(inspector, "users")
        if columns and "public_id" not in columns:
            with engine.begin() as connection:
                connection.execute(
                    text(
                        "ALTER TABLE users ADD COLUMN public_id VARCHAR(12) NOT NULL DEFAULT ''"
                    )
                )
            logger.info("增量迁移：users 补列 public_id")

        columns = _column_names(inspector, "users")
        if columns and "registration_ip" not in columns:
            with engine.begin() as connection:
                connection.execute(
                    text(
                        "ALTER TABLE users ADD COLUMN registration_ip VARCHAR(64) NOT NULL DEFAULT ''"
                    )
                )
            logger.info("增量迁移：users 补列 registration_ip")

        columns = _column_names(inspector, "users")
        if columns and "registration_device" not in columns:
            with engine.begin() as connection:
                connection.execute(
                    text(
                        "ALTER TABLE users ADD COLUMN registration_device VARCHAR(64) NOT NULL DEFAULT ''"
                    )
                )
            logger.info("增量迁移：users 补列 registration_device")

        columns = _column_names(inspector, "users")
        if columns and "token_version" not in columns:
            with engine.begin() as connection:
                connection.execute(
                    text(
                        "ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0"
                    )
                )
            logger.info("增量迁移：users 补列 token_version")

    if inspector.has_table("user_api_configs"):
        columns = _column_names(inspector, "user_api_configs")
        for name, ddl in (
            ("prompt_tokens", "prompt_tokens INTEGER NOT NULL DEFAULT 0"),
            ("completion_tokens", "completion_tokens INTEGER NOT NULL DEFAULT 0"),
            ("cost", "cost FLOAT NOT NULL DEFAULT 0"),
        ):
            if name not in columns:
                with engine.begin() as connection:
                    connection.execute(
                        text(f"ALTER TABLE user_api_configs ADD COLUMN {ddl}")
                    )
                logger.info("增量迁移：user_api_configs 补列 %s", name)

    if inspector.has_table("books"):
        columns = _column_names(inspector, "books")
        if columns and "kind" not in columns:
            with engine.begin() as connection:
                connection.execute(
                    text(
                        "ALTER TABLE books ADD COLUMN kind VARCHAR(16) NOT NULL DEFAULT '真题'"
                    )
                )
                # 老数据按书名兜底分类，避免全部落成「真题」。
                connection.execute(
                    text("UPDATE books SET kind='模拟题' WHERE title LIKE '%模拟%'")
                )
                connection.execute(
                    text("UPDATE books SET kind='练习题' WHERE title LIKE '%练习%'")
                )
            logger.info("增量迁移：books 补列 kind")
        columns = _column_names(inspector, "books")
        if columns and "school" not in columns:
            with engine.begin() as connection:
                connection.execute(
                    text(
                        "ALTER TABLE books ADD COLUMN school VARCHAR(20) NOT NULL DEFAULT '通用'"
                    )
                )
            logger.info("增量迁移：books 补列 school")

    if inspector.has_table("questions"):
        columns = _column_names(inspector, "questions")
        if columns and "batch_id" not in columns:
            with engine.begin() as connection:
                connection.execute(
                    text(
                        "ALTER TABLE questions ADD COLUMN batch_id VARCHAR(64) NOT NULL DEFAULT ''"
                    )
                )
            logger.info("增量迁移：questions 补列 batch_id")
        if columns and "image_url" not in columns:
            with engine.begin() as connection:
                connection.execute(
                    text(
                        "ALTER TABLE questions ADD COLUMN image_url VARCHAR(300) NOT NULL DEFAULT ''"
                    )
                )
            logger.info("增量迁移：questions 补列 image_url")

        index_names = {
            index.get("name") for index in inspector.get_indexes("questions")
        }
        if "ix_question_book_year" not in index_names:
            with engine.begin() as connection:
                connection.execute(
                    text(
                        "CREATE INDEX IF NOT EXISTS ix_question_book_year ON questions (book_id, year_tag)"
                    )
                )
            logger.info(
                "增量迁移：questions 新建索引 ix_question_book_year (book_id, year_tag)"
            )


def _backfill_public_ids() -> None:
    """给老用户补 8 位专属 ID；幂等，已存在的不动。"""
    with engine.begin() as connection:
        rows = connection.execute(text("SELECT id, public_id FROM users")).fetchall()
        used = {str(pid) for _, pid in rows if pid}
        for user_id, public_id in rows:
            if public_id:
                continue
            candidate = ""
            for _ in range(100):
                candidate = str(random.SystemRandom().randint(10000000, 99999999))
                if candidate not in used:
                    break
            connection.execute(
                text("UPDATE users SET public_id=:pid WHERE id=:uid"),
                {"pid": candidate, "uid": user_id},
            )
            used.add(candidate)
            logger.info("补专属 ID：user %s -> %s", user_id, candidate)
        connection.execute(
            text(
                "CREATE UNIQUE INDEX IF NOT EXISTS ix_users_public_id ON users (public_id)"
            )
        )


def init_schema() -> None:
    from sqlalchemy.schema import CreateColumn

    from . import models

    Base.metadata.create_all(bind=engine)
    _apply_incremental_migrations()
    inspector = inspect(engine)
    with engine.begin() as conn:
        for model in (models.User, models.Question, models.UploadTask):
            table = model.__table__
            names = _column_names(inspector, table.name)
            for column in table.columns:
                if column.server_default is not None and column.name not in names:
                    ddl = CreateColumn(column).compile(dialect=engine.dialect)
                    conn.exec_driver_sql(f"ALTER TABLE {table.name} ADD COLUMN {ddl}")
                    if column.name == "stage":
                        conn.exec_driver_sql("UPDATE upload_tasks SET stage=status")
        if engine.dialect.name == "postgresql":
            conn.exec_driver_sql(
                "ALTER TABLE user_api_configs ALTER COLUMN api_key TYPE TEXT"
            )
    _backfill_public_ids()
