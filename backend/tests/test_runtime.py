import secrets
from unittest.mock import AsyncMock

import httpx
import pytest
from app import llm
from app.config import settings
from app.db import SessionLocal
from app.models import AdminLlmProvider, SiteSettings
from app.routers import platform
from sqlalchemy import delete

ROOT = "/api/admin/providers"
OPTIONS = "/api/admin/settings"


@pytest.fixture(autouse=True)
def cleanup():
    yield
    with SessionLocal() as db:
        db.execute(delete(SiteSettings))
        db.execute(delete(AdminLlmProvider))
        db.commit()


def test_live_controls(client, admin, auth, monkeypatch):
    assert client.get(OPTIONS, headers=auth).status_code == 403
    monkeypatch.setattr(settings, "invite_code", "fixed")
    assert client.get(OPTIONS, headers=admin).json()["invite_required"]
    client.cookies.clear()
    body = {"username": "runtime-user", "password": "secretFixture"}
    assert client.post("/api/auth/register", json=body).status_code == 403
    updates = dict(invite_required=False, max_pages_per_task=1, captcha_enabled=False)
    assert client.patch(OPTIONS, json=updates, headers=admin).json() == updates
    assert client.get(OPTIONS, headers=admin).json() == updates
    public = client.get("/api/config/public").json()
    assert (
        not public["invite_required"]
        and public["upload_limits"]["max_pages_per_task"] == 1
    )
    assert client.post("/api/auth/register", json=body).status_code == 200
    for path in ("inspect", "create-task"):
        r = client.post(
            "/api/upload/" + path,
            headers=auth,
            files={"files": ("a.txt", b"x" * 8000)},
            data={"new_book_title": "A"},
        )
        if path == "inspect":
            assert r.json()["exceeds_single_task_limit"]
        else:
            assert r.status_code == 422
    client.patch(
        OPTIONS, json={"invite_required": True, "captcha_enabled": True}, headers=admin
    )
    assert client.get("/api/config/public").json()["captcha_enabled"]
    assert client.post("/api/auth/login", json=body).status_code != 200
    with SessionLocal() as db:
        assert db.get(SiteSettings, 1).invite_required
    client.cookies.clear()


def add(client, admin, name, role, priority=1):
    key = secrets.token_hex(24)
    r = client.post(
        ROOT,
        headers=admin,
        json=dict(
            name=name,
            base_url="https://example.invalid/v1",
            models=[name, "verify"],
            verify_model="verify",
            api_key=key,
            role=role,
            priority=priority,
        ),
    )
    assert r.status_code == 200 and key not in r.text, r.text
    row = r.json()
    assert row["has_key"] and "api_key" not in row
    with SessionLocal() as db:
        stored = db.get(AdminLlmProvider, row["id"]).api_key
        assert stored.startswith("enc:v1:") and llm.decrypt(stored) == key
    return row["id"], key


def test_order_and_switch(client, admin, auth, monkeypatch):
    monkeypatch.setattr(settings, "llm_api_key", "envfixture")
    monkeypatch.setattr(llm, "_cooldowns", {})
    assert client.get(ROOT, headers=auth).status_code == 403
    a, key = add(client, admin, "first", "primary", 4)
    b, _ = add(client, admin, "second", "fallback", 2)
    c, _ = add(client, admin, "third", "fallback", 1)
    assert [p.chat_model for p in llm.providers()] == ["first", "third", "second"]
    assert llm.providers("verify")[0].chat_model == "verify"
    item = client.patch(
        f"{ROOT}/{c}", headers=admin, json=dict(role="primary", api_key="")
    ).json()
    assert item["role"] == "primary" and item["has_key"]
    rows = client.get(ROOT, headers=admin).json()["items"]
    assert [row["role"] for row in rows] == ["primary", "fallback", "fallback"]
    assert [p.chat_model for p in llm.providers()] == ["third", "second", "first"]
    assert llm.providers()[-1].api_key == key
    calls = []

    def failover(client, model, provider):
        calls.append(model)
        if model != "first":
            raise TimeoutError()
        return model

    assert llm.call("chat", 1, failover) == "first"
    assert calls == ["third", "second", "first"]
    for i in (a, b, c):
        client.patch(f"{ROOT}/{i}", headers=admin, json={"role": "disabled"})
    assert not llm.providers()
    for i in (a, b, c):
        assert client.delete(f"{ROOT}/{i}", headers=admin).status_code == 200
    assert llm.providers()[0].name == "primary"


def test_models_endpoint(client, admin, auth, monkeypatch):
    i, key = add(client, admin, "sample", "primary")
    assert (
        client.post(ROOT + "/probe", headers=auth, json={"provider_id": i}).status_code
        == 403
    )

    async def send(self, request, **kwargs):
        assert request.url.path == "/v1/models"
        assert request.headers["Authorization"] == "Bearer " + key
        return httpx.Response(
            200,
            request=request,
            json={"data": [{"id": "text"}, {"id": "vision"}, {"id": key}]},
        )

    monkeypatch.setattr(httpx.AsyncClient, "send", send)
    for body in (
        {"provider_id": i},
        {
            "protocol": "openai",
            "api_key": key,
            "base_url": "https://example.invalid/v1",
        },
    ):
        r = client.post(ROOT + "/probe", headers=admin, json=body)
        assert r.json()["models"] == ["text", "vision"] and key not in r.text, r.text
    monkeypatch.setattr(
        platform, "fetch_models", AsyncMock(side_effect=ValueError(key))
    )
    r = client.post(ROOT + "/probe", headers=admin, json={"provider_id": i})
    assert not r.json()["ok"] and key not in r.text
    assert client.get(ROOT, headers=admin).json()["items"][0]["status"] == "error"


def test_admin_book_fields(client, admin, account):
    from app.models import Book

    with SessionLocal() as db:
        book = Book(owner_id=account["user"]["id"], title="notes")
        db.add(book)
        db.commit()
        path = f"/api/admin/books/{book.id}"
    fields = dict(
        title="review",
        subject="数学",
        school="公开课",
        kind="练习题",
        description="试题",
        visibility="group",
    )
    for k, v in fields.items():
        r = client.patch(path, headers=admin, json={k: v})
        assert r.status_code == 200 and r.json()[k] == v
    assert all(r.json()[k] == v for k, v in fields.items())
    assert (
        client.patch(path, headers=admin, json={"kind": "invalid"}).status_code == 422
    )
    assert (
        client.patch(path, headers=admin, json={"school": "x" * 21}).status_code == 422
    )
