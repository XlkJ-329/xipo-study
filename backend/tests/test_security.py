import asyncio
import secrets
from types import SimpleNamespace

import pytest
from app import db, llm, verifier_service
from app.config import settings
from app.db import SessionLocal
from app.helpers import visible_book_condition
from app.keys import decrypt, encrypt
from app.models import Book, BookShare, Question, User, UserApiConfig
from sqlalchemy import create_engine, inspect, select


def test_public_and_seed(client):
    conf = client.get("/api/config/public").json()
    assert conf["version"] == "1.0.0" and conf["captcha_enabled"] is False
    assert conf["upload_limits"]["max_pages_per_task"] == 60
    with SessionLocal() as session:
        types = session.scalars(
            select(Question.type).join(Book).where(Book.visibility == "shared")
        ).all()
        assert set(types) == {"choice", "blank", "judge", "term", "essay"}


def test_encryption_and_migration(client, auth):
    url = "/api/account/api-configs"
    value = secrets.token_hex(32)
    assert decrypt(value) == value and decrypt(encrypt(value)) == value
    r = client.post(
        url,
        headers=auth,
        json=dict(
            provider_id="sample",
            base_url="https://example.org/v1",
            api_key=value,
            models=["x"],
        ),
    )
    assert r.status_code == 200, r.text
    assert value not in r.text and r.json()["api_key_masked"]
    key = r.json()["id"]
    with SessionLocal() as session:
        c = session.get(UserApiConfig, key)
        assert c.api_key.startswith("enc:v1:") and decrypt(c.api_key) == value
        c.api_key = value
        session.commit()
    assert value not in client.get(url, headers=auth).text
    r = client.patch(url + f"/{key}", headers=auth, json={"display_name": "demo"})
    assert r.status_code == 200 and value not in r.text
    with SessionLocal() as session:
        assert session.get(UserApiConfig, key).api_key.startswith("enc:v1:")


def test_disabled(client, admin):
    body = {"username": "second", "password": "testing-only"}
    r = client.post("/api/auth/register", json=body).json()
    headers = {"Authorization": "Bearer " + r["token"]}
    path = "/api/admin/users/" + str(r["user"]["id"])
    assert (
        client.patch(path, headers=headers, json=dict(disabled=True)).status_code == 403
    )
    assert (
        client.patch(path, headers=admin, json=dict(disabled=True)).status_code == 200
    )
    assert client.post("/api/auth/login", json=body).status_code == 403
    assert client.get("/api/user/me", headers=headers).status_code == 403
    assert (
        client.patch(path, headers=admin, json=dict(disabled=False)).status_code == 200
    )
    assert client.post("/api/auth/login", json=body).status_code == 200
    assert client.get("/api/user/me", headers=headers).status_code == 401


def test_visibility(account):
    uid = account["user"]["id"]
    with SessionLocal() as session:
        owner = session.scalar(select(User.id).where(User.username == "official"))
        books = [
            Book(owner_id=owner, visibility=v, subject="test", title=v)
            for v in ("private", "group", "shared")
        ]
        session.add_all(books)
        session.flush()

        def visible(user):
            return set(
                session.scalars(
                    select(Book.id).where(
                        visible_book_condition(user), Book.id.in_([b.id for b in books])
                    )
                )
            )

        assert visible(uid) == {books[2].id}
        assert len(visible(owner)) == 3
        session.add(BookShare(user_id=uid, book_id=books[1].id))
        session.flush()
        assert visible(uid) == {books[1].id, books[2].id}


def test_idempotent_sqlite_upgrade(tmp_path, monkeypatch):
    engine = create_engine("sqlite:///" + str(tmp_path / "old.db"))
    monkeypatch.setattr(db, "engine", engine)
    db.init_schema()
    with engine.begin() as conn:
        for table, col in [
            ("users", "disabled"),
            ("questions", "source_ref"),
            ("upload_tasks", "stage"),
            ("upload_tasks", "task_mode"),
            ("upload_tasks", "chunk_done"),
        ]:
            conn.exec_driver_sql(f"ALTER TABLE {table} DROP COLUMN {col}")
        conn.exec_driver_sql("CREATE TABLE preserve_me (x INTEGER)")
        conn.exec_driver_sql("INSERT INTO preserve_me VALUES (42)")
    db.init_schema()
    db.init_schema()
    with engine.begin() as conn:
        assert conn.exec_driver_sql("SELECT x FROM preserve_me").scalar() == 42
    for table in ("users", "questions", "upload_tasks"):
        assert set(db.Base.metadata.tables[table].columns.keys()) == {
            c["name"] for c in inspect(engine).get_columns(table)
        }
    engine.dispose()


def test_usage_fallback_and_cooldown(monkeypatch):

    for k, v in dict(
        llm_api_key="placeholder",
        llm_verify_model="audit",
        llm_fallback_api_key="spare",
        llm_fallback_base_url="https://example.org",
        llm_fallback_chat_model="backup",
    ).items():
        monkeypatch.setattr(settings, k, v)
    seen = []

    class Client:
        def __init__(self, **kw):
            self.client = kw["http_client"]
            self.chat = SimpleNamespace(completions=self)

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            await self.client.aclose()

        async def create(self, model, **kwargs):
            seen.append(model)
            if model != "backup":
                raise TimeoutError()
            return SimpleNamespace(
                usage=SimpleNamespace(prompt_tokens=9, completion_tokens=7),
                choices=[
                    SimpleNamespace(
                        message=SimpleNamespace(content='{"supported":true}')
                    )
                ],
            )

    monkeypatch.setattr(llm, "AsyncOpenAI", Client)
    monkeypatch.setattr(llm, "_cooldowns", {})
    personal = llm.set_personal(
        llm.Provider("personal-1", "https://example.org", "local", "mine", "image"), 1
    )
    stats = llm.empty_usage()
    token = llm.usage.set(stats)
    try:
        for _ in range(2):
            assert asyncio.run(llm.complete("verify", "", {}))["supported"]
        assert seen == ["mine", "audit", "backup", "backup"]
        assert stats["prompt_tokens"] == 18 and stats["completion_tokens"] == 14
    finally:
        llm.usage.reset(token)
        llm.clear_personal(personal)


@pytest.mark.parametrize("kind", ["choice", "judge", "term", "essay", "blank"])
def test_verifier(kind, monkeypatch):
    async def check(k, s, d):
        assert ("answer" in d) == (kind in ("term", "essay"))
        return {"supported": False, "note": "有歧义"}

    monkeypatch.setattr(llm, "complete", check)
    item = dict(
        type=kind,
        question="One （　）",
        answer="√" if kind == "judge" else "A",
        options=["x", "y"],
        source_ref={"pages": [1], "excerpt": "one"},
    )
    asyncio.run(verifier_service.verify(item, "综合"))
    assert item["verify_status"] == "flagged" and item["verify_note"] == "有歧义"
    item["source_ref"]["pages"] = []
    asyncio.run(verifier_service.verify(item, "综合"))
    assert "原文" in item["verify_note"]


def test_invites(client, admin):
    url = "/api/admin/invites"
    invite = client.post(url, headers=admin, json={"max_uses": 1}).json()["invite"]
    assert client.get("/api/config/public").json()["invite_required"]
    body = {"username": "invited", "password": "testing-only"}
    assert client.post("/api/auth/register", json=body).status_code == 403
    assert (
        client.post(
            "/api/auth/register", json={**body, "invite_code": invite["code"]}
        ).status_code
        == 200
    )
    assert (
        client.post(url + f"/{invite['id']}/revoke", headers=admin).status_code == 200
    )


def test_scanner_negative_examples():
    import runpy
    from pathlib import Path

    script = Path(__file__).resolve().parents[2] / "scripts" / "verify-oss.py"
    runpy.run_path(str(script))["self_test"]()
