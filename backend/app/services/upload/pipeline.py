"""Run bounded page, chunk and review passes with durable retry descriptors."""

import asyncio
import base64
import json
from collections import Counter
from contextlib import contextmanager

from fastapi import HTTPException
from sqlalchemy import select, update

from ... import doc_service, llm, prompts, upload_rules, verifier_service
from ...config import settings
from ...db import SessionLocal
from ...models import UploadTask, UserUploadRules
from ...qa_service import check_items
from ...schemas import UploadItemIn
from .chunks import chunks, distribute, enrich, generate, merge
from .files import cleanup_task_dir, task_temp_dir
from .tasks import _slots, get_task_for_user


def dump(value):
    return json.dumps(value, ensure_ascii=False)


@contextmanager
def context(db, task):
    row = db.scalar(
        select(UserUploadRules).where(UserUploadRules.user_id == task.user_id)
    )
    rules = (
        {k: getattr(row, k) for k in ("transcribe", "slice_rule", "enrich")}
        if row
        else {}
    )
    if row and not rules["transcribe"]:
        rules["transcribe"] = row.vision
    words = (row.blacklist.splitlines() if row else []) or prompts.DEFAULT_BLACKLIST
    personal = llm.use_personal(db, task.user_id)
    token = upload_rules.set_rules(rules)
    usage = llm.usage.set(json.loads(task.token_usage) or llm.empty_usage())
    try:
        yield words
    finally:
        llm.usage.reset(usage)
        upload_rules.clear_rules(token)
        if personal:
            llm.clear_personal(personal)


def save(task_id, **fields):
    with SessionLocal() as db:
        stmt = update(UploadTask).where(
            UploadTask.id == task_id,
            UploadTask.status.in_(("queued", "processing", "extracting")),
        )
        if not db.execute(
            stmt.values(token_usage=dump(llm.usage.get()), **fields)
        ).rowcount:
            raise asyncio.CancelledError()
        db.commit()


async def bounded(values, limit, fn):
    jobs = iter(enumerate(values))

    async def consume():
        for index, value in jobs:
            await fn(index, value)

    async with asyncio.TaskGroup() as group:
        for _ in range(min(limit, len(values))):
            group.create_task(consume())


async def transcribe(path, number, out, subject):
    try:
        text = await asyncio.to_thread(doc_service.read_page, path, number, out)
        if text is not None:
            return text
        encoded = base64.b64encode(out.read_bytes()).decode()
        return await llm.complete(
            "vision",
            prompts.prompt(subject, "transcribe"),
            [
                {
                    "type": "image_url",
                    "image_url": {"url": "data:image/jpeg;base64," + encoded},
                }
            ],
        )
    finally:
        out.unlink(missing_ok=True)


async def run(task_id, retry):
    with SessionLocal() as db:
        task = db.get(UploadTask, task_id)
        if not task or task.status != "queued":
            return
        with context(db, task) as words:
            db.expunge(task)
            db.close()
            await process(task, words, retry)


async def process(task, words, retry):
    tid = task.id
    root = task_temp_dir(tid)
    pages, manifest = json.loads((root / "plan.json").read_text())
    old = json.loads(task.retry_plan)
    items = json.loads(task.parsed_items)
    initial_size = len(items)
    limits = json.loads(task.target_counts)
    text = {int(k): v for k, v in json.loads(task.transcript or "{}").items()}
    wanted = [plan["page"] for plan in old if "page" in plan] if retry else pages
    failed, plans = [], []

    def fail(plan, label, stage, reason):
        plans.append(plan)
        failed.append(dict(unit=label, stage=stage, reason=reason))

    save(
        tid,
        status="extracting",
        stage="extracting",
        processed_images=len(pages) - len(wanted),
    )
    inputs = {}
    for entry in manifest:
        path = root / entry["file"]
        selected = {
            p: p - entry["start"] + 1
            for p in wanted
            if entry["start"] <= p <= entry["end"]
        }
        if not selected:
            continue
        plain = {}
        if path.suffix in (".docx", ".txt", ".md"):
            plain = await asyncio.to_thread(
                doc_service.selected_text, path, set(selected.values())
            )
        for p, number in selected.items():
            inputs[p] = (path, number, plain.get(number))
    done = len(pages) - len(wanted)
    save(tid, status="processing", stage="transcribing")

    async def page(_, p):
        nonlocal done
        path, number, value = inputs[p]
        try:
            if value is None:
                value = await transcribe(
                    path, number, root / f"scan{p}.jpg", task.subject
                )
            value = upload_rules.strip_blacklist(value, words).strip()
            if not value or len(value) > 100000:
                raise ValueError()
            text[p] = value
        except Exception:
            fail({"page": p}, f"第{p}页", "transcribing", "页面为空、过长或识别失败")
        done += 1
        save(
            tid,
            processed_images=done,
            progress_pct=40 * done // len(pages),
            failed_units=dump(failed),
        )

    await bounded(wanted, settings.vision_concurrency, page)

    stage = "generating" if task.task_mode == "generate" else "slicing"
    work = [v for v in old if "parts" in v]
    # Never concatenate across unselected or failed pages.
    runs = []
    for p in sorted(n for n in wanted if n in text):
        if not runs or p != runs[-1][-1] + 1:
            runs.append([])
        runs[-1].append(p)
    new = [part for run in runs for part in chunks(run, text)]
    remaining = Counter(limits) - Counter(i["type"] for i in items)
    for v in work:
        remaining.subtract(v["counts"])
    for parts, counts in zip(new, distribute(remaining, len(new))):
        if not limits or counts:
            # Limit JSON output per request; de-duplicate repeated stems at merge.
            batches = max(1, (sum(counts.values()) + 11) // 12)
            for quota in distribute(counts, batches):
                work.append(dict(parts=parts, counts=quota))
    save(
        tid, stage=stage, transcript=dump(text), chunk_total=len(work), progress_pct=40
    )
    finished = 0
    results = [[] for _ in work]

    async def block(i, plan):
        nonlocal finished
        try:
            results[i], bad = await generate(task, plan, text)
        except Exception:
            bad = True
        if bad:
            nums = "、".join(str(part[0]) for part in plan["parts"])
            fail(plan, f"第{i + 1}块（页 {nums}）", stage, "模型输出无效或缺少原文依据")
        finished += 1
        save(
            tid,
            chunk_done=finished,
            progress_pct=40 + 30 * finished // len(work),
            failed_units=dump(failed),
        )

    await bounded(work, settings.enrich_concurrency, block)
    for group in results:
        merge(items, group, limits)
    warnings = []
    if len(items) > 1000:
        warnings.append("超过单次 1000 题上限，仅保留前 1000 题，请缩小页码范围")
        items = items[:1000]
    save(tid, stage="enriching", progress_pct=70)

    async def fill(i, item):
        if item.get("answer"):
            return
        if retry and i < initial_size and not any(v.get("item") == i for v in old):
            return
        try:
            await enrich(item, task.subject)
        except Exception:
            fail({"item": i}, f"第{i + 1}题", "enriching", "答案补全失败")
            verifier_service.flag(item, "缺少答案")

    await bounded(items, settings.enrich_concurrency, fill)
    if task.enable_verify:
        save(tid, stage="verifying", progress_pct=80)
        verified = 0

        async def check(_, item):
            nonlocal verified
            await verifier_service.verify(item, task.subject)
            verified += 1
            if verified % 5 == 0:
                save(tid, progress_pct=80 + 19 * verified // len(items))

        await bounded(items, settings.enrich_concurrency, check)
    if failed:
        warnings.append(f"{len(failed)} 个单元未完成，可重试失败部分。")
    if limits and Counter(i["type"] for i in items) != Counter(limits):
        warnings.append("去重或证据校验后题数未达目标，请核对资料覆盖范围。")
    status = "review_ready" if items else "failed"
    save(
        tid,
        status=status,
        stage=status,
        progress_pct=100,
        failed_units=dump(failed),
        retry_plan=dump(plans),
        warnings=dump(warnings),
        qa_report=dump(check_items(items)),
        parsed_items=dump(items),
        transcript=dump(text) if plans else "",
        error_message="" if items else "没有可用题目，请检查资料、模式或模型通道",
    )
    if not plans:
        cleanup_task_dir(tid)


async def rewrite(db, tid, uid, index, instruction):
    task = get_task_for_user(db, tid, uid)
    items = json.loads(task.parsed_items)
    if task.status != "review_ready":
        raise HTTPException(409, "任务不在校对阶段")
    if not 0 <= index < len(items):
        raise HTTPException(404, "题号无效")
    item = UploadItemIn.model_validate(items[index]).model_dump()
    items[index] = item
    async with _slots:
        with context(db, task):
            original = task.parsed_items
            db.commit()
            try:
                await enrich(item, task.subject, instruction)
            except Exception:
                raise HTTPException(502, "重写失败，请检查模型配置") from None
            await verifier_service.verify(item, task.subject)
            report = check_items(items)
            stmt = update(UploadTask).where(
                UploadTask.id == tid,
                UploadTask.parsed_items == original,
                UploadTask.status == "review_ready",
            )
            if not db.execute(
                stmt.values(
                    parsed_items=dump(items),
                    qa_report=dump(report),
                    token_usage=dump(llm.usage.get()),
                )
            ).rowcount:
                raise HTTPException(409, "草稿已发生变化，请刷新")
            db.commit()
            return dict(index=index, item=item, qa_report=report)
