import asyncio
import io
import json
import stat
import time
import zipfile

import fitz
import pytest
from app import llm
from app.db import SessionLocal
from app.models import Question
from app.qa_service import check_items
from app.services.upload.chunks import chunks, has_original_answer, merge, windows
from app.services.upload.files import select_pages, task_temp_dir
from fastapi import HTTPException
from sqlalchemy import select

BASE = "/api/upload/"
TASK = BASE + "tasks/"


def pdf(n, blank=False):
    with fitz.open() as doc:
        for i in range(n):
            p = doc.new_page()
            if not blank:
                p.insert_text(
                    (50, 50), f"Page {i + 1}: The first letter of this alphabet is A."
                )
        if n >= 20:
            doc.set_toc(
                [[1, "Introduction", 1], [2, "Methods", 4], [1, "Examples", 20]]
            )
        return doc.tobytes()


def create(client, auth, name="notes.txt", value=b"Answer A", **params):
    return client.post(
        BASE + "create-task",
        files={"files": (name, value)},
        data={"new_book_title": "Study", "subject": "Language", **params},
        headers=auth,
    )


def finish(client, auth, r):
    assert r.status_code == 200, r.text
    tid = r.json()["id"]
    for _ in range(300):
        result = client.get(TASK + tid, headers=auth).json()
        if result["status"] in ("review_ready", "failed", "cancelled"):
            return result
        time.sleep(0.02)
    pytest.fail("task timed out")


def test_438_page_preflight(client, auth, monkeypatch):
    value = pdf(438)

    def no_render(*a, **k):
        pytest.fail("render during inspection")

    monkeypatch.setattr(fitz.Page, "get_pixmap", no_render)
    start = time.monotonic()
    r = client.post(
        BASE + "inspect", files={"files": ("book.pdf", value)}, headers=auth
    )
    elapsed = time.monotonic() - start
    print(
        f"438-page synthetic PDF: {len(value)} bytes, HTTP inspect {elapsed:.4f}s, renders=0"
    )
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["total_units"] == 438 and data["exceeds_single_task_limit"]
    assert data["suggested_ranges"][-1] == "401-438"
    assert data["files"][0]["sampled_text_ratio"] == 1
    assert [i["end_page"] for i in data["files"][0]["toc"]] == [19, 19, 438]
    assert create(client, auth, "book.pdf", value).status_code == 422
    assert create(client, auth, "book.pdf", value, page_range="2-62").status_code == 422


@pytest.mark.parametrize("value", ["1-0", "0", "4-2", "1,", "1-10000000", "501", "foo"])
def test_invalid_range(value):
    with pytest.raises(HTTPException):
        select_pages(value, 500)


def test_windows_and_qa():
    assert select_pages("1-3,3,8-9", 10) == [1, 2, 3, 8, 9]
    assert list(windows(list(range(20)))) == [
        list(range(10)),
        list(range(9, 19)),
        [18, 19],
    ]
    parts = list(chunks([1], {1: "z" * 30500}))
    assert max(b - a for row in parts for p, a, b in row) <= 12000
    x = dict(
        type="choice",
        question="1. First letter?",
        options=["A", "B"],
        answer="C",
        answer_origin="original",
    )
    assert len(merge([x], [dict(x, question="First letter？")], {})) == 1
    assert not check_items([x])["ok"]
    assert not check_items([dict(type="blank", question="（　）（　）", answer="one")])[
        "ok"
    ]


def fake(calls, wrong=False):
    async def respond(kind, system, data):
        calls.append((kind, data))
        if kind == "chat":
            return dict(
                items=[
                    dict(
                        type="choice",
                        question=f"First letter on page {p}?",
                        options=["A", "B", "C", "D"],
                        answer="A" if "difficulty" not in data else "",
                        source_ref={"pages": [p], "excerpt": s[:40]},
                    )
                    for p, s in data["pages"].items()
                ]
            )
        if kind == "enrich":
            return dict(answer="A", analysis="Alphabet", pitfall="Order")
        if kind == "verify":
            assert "answer" not in data
            return dict(supported=True, answer="B" if wrong else "A")
        raise ValueError()

    return respond


@pytest.mark.parametrize("mode", ["extract", "generate"])
def test_modes_rewrite_confirm(client, auth, monkeypatch, mode):
    calls = []
    monkeypatch.setattr(llm, "complete", fake(calls, mode == "generate"))
    result = finish(
        client,
        auth,
        create(
            client,
            auth,
            task_mode=mode,
            difficulty="hard",
            target_counts='{"choice":1}',
        ),
    )
    assert result["status"] == "review_ready", result
    tid = result["id"]
    item = result["parsed_items"][0]
    assert item["source_ref"] == {"pages": [1], "excerpt": "Answer A"}
    if mode == "extract":
        assert (
            item["answer_origin"] == "original" and item["verify_status"] == "verified"
        )
        assert [k for k, _ in calls] == ["chat", "verify"]
    else:
        assert calls[0][1]["difficulty"] == "hard"
        assert item["answer_origin"] == "ai_generated" and result["flagged_count"] == 1
    r = client.post(
        TASK + tid + "/items/0/regenerate",
        headers=auth,
        json={"instruction": "explain"},
    )
    assert r.status_code == 200, r.text
    body = {"items": [r.json()["item"]]}
    assert client.put(TASK + tid + "/items", headers=auth, json=body).status_code == 200
    assert (
        client.post(TASK + tid + "/confirm", headers=auth, json=body).json()[
            "inserted_count"
        ]
        == 1
    )
    with SessionLocal() as db:
        q = db.scalar(select(Question).where(Question.book_id == result["book_id"]))
        assert json.loads(q.source_ref) == item["source_ref"]


def test_retry_single_scan(client, auth, monkeypatch):
    calls = []
    seen = []
    original = fitz.Page.get_pixmap

    def render(page, *a, **kw):
        seen.append(page.number + 1)
        return original(page, *a, **kw)

    monkeypatch.setattr(fitz.Page, "get_pixmap", render)

    async def respond(kind, system, data):
        if kind == "vision":
            calls.append(("vision", None))
            if len(calls) == 1:
                raise TimeoutError()
            return "Answer A"
        return await fake(calls)(kind, system, data)

    monkeypatch.setattr(llm, "complete", respond)
    result = finish(
        client,
        auth,
        create(client, auth, "book.pdf", pdf(438, True), page_range="21,401"),
    )
    assert result["status"] == "review_ready" and len(result["failed_units"]) == 1, (
        result
    )
    tid = result["id"]
    assert sorted(seen) == [21, 401]
    assert not list(task_temp_dir(tid).glob("scan*.jpg"))
    retried = finish(
        client, auth, client.post(TASK + tid + "/retry-failed", headers=auth)
    )
    assert (
        len(seen) == 3 and retried["items_count"] == 2 and not retried["failed_units"]
    )
    assert not task_temp_dir(tid).exists()


def test_retry_chunk(client, auth, monkeypatch):
    calls = []
    attempts = []

    async def respond(kind, system, data):
        if kind == "chat":
            attempts.append(list(data["pages"]))
            if len(attempts) == 2:
                raise ValueError()
        return await fake(calls)(kind, system, data)

    monkeypatch.setattr(llm, "complete", respond)
    r = finish(
        client, auth, create(client, auth, "book.pdf", pdf(15), enable_verify="false")
    )
    assert r["items_count"] == 10 and r["chunk_total"] == 2
    r = finish(
        client, auth, client.post(TASK + r["id"] + "/retry-failed", headers=auth)
    )
    assert r["items_count"] == 15 and attempts[1] == attempts[2] and len(attempts) == 3
    assert all(x["verify_status"] == "unchecked" for x in r["parsed_items"])


def test_cancel_queue(client, auth, admin, monkeypatch):
    active = []

    async def delay(*args):
        active.append(1)
        await asyncio.sleep(120)

    monkeypatch.setattr(llm, "complete", delay)
    ids = [create(client, auth).json()["id"] for _ in range(3)]
    assert client.get(TASK + ids[-1], headers=auth).json()["status"] == "queued"
    assert len(active) <= 2
    for i, tid in enumerate(reversed(ids)):
        path = ("/api/admin/upload/tasks/" if i == 1 else TASK) + tid
        assert (
            client.post(path + "/cancel", headers=admin if i == 1 else auth).json()[
                "status"
            ]
            == "cancelled"
        )
        assert not task_temp_dir(tid).exists()


@pytest.mark.parametrize("name", ["../bad.txt", "/bad.txt", "link.txt", "safe.txt"])
def test_archive(client, auth, name):
    f = io.BytesIO()
    with zipfile.ZipFile(f, "w") as z:
        entry = zipfile.ZipInfo(name)
        if name == "link.txt":
            entry.external_attr = (stat.S_IFLNK | 0o777) << 16
        z.writestr(entry, "target")
    r = client.post(
        BASE + "inspect", files={"files": ("a.zip", f.getvalue())}, headers=auth
    )
    assert r.status_code == (200 if name == "safe.txt" else 422), r.text


def test_full_range_60_pages(client, auth, monkeypatch):
    calls = []
    monkeypatch.setattr(llm, "complete", fake(calls))

    def no_render(*a, **kw):
        pytest.fail("unexpected rendering")

    monkeypatch.setattr(fitz.Page, "get_pixmap", no_render)
    r = finish(
        client, auth, create(client, auth, "text.pdf", pdf(438), page_range="379-438")
    )
    assert r["status"] == "review_ready" and r["processed_images"] == 60
    assert r["chunk_total"] == r["chunk_done"] == 7
    assert r["qa_report"]["verified_count"] == 60
    assert [q["source_ref"]["pages"][0] for q in r["parsed_items"]] == list(
        range(379, 439)
    )
    print(
        "438 pages / selected 60 / 7 windows / 60 unique verified items (mock) / no rendering"
    )


def test_grounding_and_ad_filter(client, auth, monkeypatch):
    calls = []

    async def model(kind, system, data):
        calls.append(data)
        return {
            "items": [
                {
                    "type": "term",
                    "question": "Concept",
                    "answer": "X",
                    "source_ref": {"pages": [1], "excerpt": "made up"},
                }
            ]
        }

    monkeypatch.setattr(llm, "complete", model)
    result = finish(
        client,
        auth,
        create(client, auth, value="扫码领取\nLesson".encode(), task_mode="generate"),
    )
    assert result["status"] == "failed" and result["items_count"] == 0
    assert result["failed_units"][0]["stage"] == "generating"
    assert calls[0]["pages"] == {1: "Lesson"}


def test_real_sdk_mock_transport(client, auth, monkeypatch):
    """Exercise the OpenAI SDK and token meter with in-memory HTTP responses."""
    import json

    import httpx
    from app.config import settings

    captured = []
    monkeypatch.setattr(settings, "llm_api_key", "local-fixture")
    monkeypatch.setattr(settings, "llm_verify_model", "independent")
    monkeypatch.setattr(settings, "llm_base_url", "https://example.invalid/v1")
    monkeypatch.setattr(llm, "_cooldowns", {})

    async def send(self, request, **kwargs):
        body = json.loads(request.content)
        assert request.url.path == "/v1/chat/completions"
        data = json.loads(body["messages"][1]["content"])
        captured.append(body["model"])
        if body["model"] == "independent":
            answer = dict(supported=True, answer="√")
        else:
            answer = dict(
                items=[
                    dict(
                        type="judge",
                        question="Is the first letter A?",
                        answer="√",
                        source_ref=dict(pages=[1], excerpt=data["pages"]["1"]),
                    )
                ]
            )
        return httpx.Response(
            200,
            request=request,
            json=dict(
                id="demo",
                model=body["model"],
                created=1,
                object="chat.completion",
                choices=[
                    dict(
                        index=0,
                        finish_reason="stop",
                        message=dict(role="assistant", content=json.dumps(answer)),
                    )
                ],
                usage=dict(prompt_tokens=20, completion_tokens=10, total_tokens=30),
            ),
        )

    monkeypatch.setattr(httpx.AsyncClient, "send", send)
    r = finish(client, auth, create(client, auth, task_mode="generate"))
    assert captured == [settings.llm_chat_model, "independent"]
    assert (
        r["token_usage"]["prompt_tokens"] == 40
        and r["token_usage"]["completion_tokens"] == 20
    )
    assert r["qa_report"]["verified_count"] == 1


def test_upload_limit(client, auth):
    r = client.post(
        BASE + "inspect",
        headers={**auth, "Content-Length": str(102 * 1024**2)},
        content=b"a",
    )
    assert r.status_code == 413


def test_preflight_text_docx(client, auth):
    from docx import Document

    doc = Document()
    doc.add_paragraph("note " * 1100)
    f = io.BytesIO()
    doc.save(f)
    r = client.post(
        BASE + "inspect", headers=auth, files={"files": ("book.docx", f.getvalue())}
    )
    assert r.json()["total_units"] == 2


def test_all_failed_then_recover(client, auth, monkeypatch):
    async def unavailable(*args):
        raise TimeoutError()

    monkeypatch.setattr(llm, "complete", unavailable)
    result = finish(client, auth, create(client, auth))
    assert result["status"] == "failed" and result["failed_units"]
    monkeypatch.setattr(llm, "complete", fake([]))
    r = finish(
        client, auth, client.post(TASK + result["id"] + "/retry-failed", headers=auth)
    )
    assert r["status"] == "review_ready" and not r["failed_units"]


def test_extract_without_answer_and_custom_rules(client, auth, monkeypatch):
    url = "/api/account/upload-rules"
    rules = dict(
        slice_rule="custom extractor", enrich="custom explanation", blacklist=["omitme"]
    )
    assert client.put(url, json=rules, headers=auth).status_code == 200
    calls = []

    async def model(kind, system, data):
        calls.append((kind, system, data))
        if kind == "chat":
            return {
                "items": [
                    dict(
                        question="Define a queue",
                        answer="",
                        type="term",
                        source_ref=dict(pages=[1], excerpt="queue"),
                    )
                ]
            }
        if kind == "enrich":
            return {"answer": "FIFO", "analysis": "first in, first out"}
        return {"supported": True}

    monkeypatch.setattr(llm, "complete", model)
    try:
        result = finish(
            client, auth, create(client, auth, value=b"omitme\nDefine a queue")
        )
        assert result["parsed_items"][0]["answer_origin"] == "ai_generated"
        assert [v[0] for v in calls] == ["chat", "enrich", "verify"]
        assert "custom extractor" in calls[0][1] and "omitme" not in str(calls[0][2])
        assert "custom explanation" in calls[1][1]
    finally:
        client.put(url, json={}, headers=auth)


def test_original_answer_context_guards():
    blank_choice = (
        "1. 细胞膜流动镶嵌模型由谁提出？\n"
        "A. Singer 和 Nicolson\n"
        "B. Watson 和 Crick\n"
        "C. Darwin\n"
        "D. Mendel\n"
    )
    q_choice = dict(type="choice", question="1. 细胞膜流动镶嵌模型由谁提出？", answer="A")
    assert not has_original_answer(q_choice, blank_choice)
    assert has_original_answer(q_choice, blank_choice + "\n【答案】A")
    assert has_original_answer(
        q_choice, "1. 细胞膜流动镶嵌模型由谁提出？（ A ）\nA. Singer\nB. Watson"
    )
    assert has_original_answer(q_choice, blank_choice + "\n参考答案\n1. A  2. B")
    assert not has_original_answer(
        dict(q_choice, answer="B"), blank_choice + "\n参考答案\n1. A  2. B"
    )

    blank_judge = "二、判断题（对的打√，错的打×）\n1. 线粒体具有双层膜结构。（ ）"
    q_judge = dict(type="judge", question="1. 线粒体具有双层膜结构。", answer="√")
    assert not has_original_answer(q_judge, blank_judge)
    assert has_original_answer(q_judge, blank_judge + "\n答案：正确")
    assert has_original_answer(
        q_judge, "二、判断题（对的打√，错的打×）\n1. 线粒体具有双层膜结构。（ √ ）"
    )
    assert not has_original_answer(
        dict(q_judge, answer="×"),
        "二、判断题（对的打√，错的打×）\n1. 线粒体具有双层膜结构。（ √ ）",
    )

    blank_num = "1. 人类体细胞有____对染色体。"
    assert not has_original_answer(
        dict(type="blank", question=blank_num, answer="1"), blank_num
    )
    assert has_original_answer(
        dict(type="blank", question=blank_num, answer="23"),
        "1. 人类体细胞有（23）对染色体。",
    )
