import os
import sys
import tempfile
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
work = tempfile.TemporaryDirectory()
os.environ.update(
    DATABASE_URL="sqlite:///" + work.name + "/test.db",
    ADMIN_PASSWORD="temporary-admin",
    AUTH_CAPTCHA_ENABLED="false",
    INVITE_CODE="",
    DAILY_UPLOAD_LIMIT="200",
    LLM_API_KEY="",
    LLM_FALLBACK_API_KEY="",
    DATA_ENCRYPTION_KEY="",
    JWT_SECRET="",
    MAX_PAGES_PER_TASK="60",
    UPLOAD_CHUNK_PAGES="10",
    UPLOAD_CHUNK_OVERLAP_PAGES="1",
)
from app.main import app
from fastapi.testclient import TestClient


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture(scope="session")
def account(client):
    data = {"username": "reader", "password": "testing-only"}
    r = client.post("/api/auth/register", json=data)
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture
def auth(account):
    return {"Authorization": "Bearer " + account["token"]}


@pytest.fixture
def admin(client):
    r = client.post(
        "/api/admin/login", json={"username": "admin", "password": "temporary-admin"}
    )
    return {"Authorization": "Bearer " + r.json()["token"]}
