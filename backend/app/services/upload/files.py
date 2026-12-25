"""Bounded input staging. Archive entry names never become filesystem paths."""

import asyncio
import re
import shutil
import stat
import tempfile
import zipfile
from pathlib import Path, PurePosixPath

from fastapi import HTTPException

from ...config import ensure_data_dir, settings
from ...doc_service import metadata
from ...runtime import page_limit

IMAGES = [".jpg", ".jpeg", ".png", ".webp", ".bmp"]
ARCHIVES = [".zip", ".7z", ".rar"]
EXTENSIONS = [".pdf", ".docx", ".txt", ".md", *IMAGES, *ARCHIVES]
MAX_BYTES = 100 * 1024**2
_inspecting = asyncio.Semaphore(2)


def task_temp_dir(task_id):
    if not re.fullmatch(r"[\w-]{1,64}", task_id):
        raise HTTPException(400, "非法任务编号")
    return ensure_data_dir() / "uploads" / task_id


def cleanup_task_dir(task_id):
    shutil.rmtree(task_temp_dir(task_id), ignore_errors=True)


def reject(msg):
    raise HTTPException(422, msg)


def select_pages(raw, total, limit=None):
    limit = limit or settings.max_pages_per_task
    if not raw.strip():
        if total > limit:
            reject(f"共 {total} 页，单次最多 {limit} 页，请用 page_range 分批上传")
        return list(range(1, total + 1))
    if len(raw) > 4096:
        reject("页码范围过长")
    pages = set()
    for part in raw.split(","):
        m = re.fullmatch(r"\s*([0-9]{1,9})(?:\s*-\s*([0-9]{1,9}))?\s*", part)
        if not m:
            reject("页码格式应为 1-15,20-35")
        a, b = int(m[1]), int(m[2] or m[1])
        if not 1 <= a <= b <= total:
            reject(f"页码范围无效，文档共 {total} 页")
        if b - a + 1 > limit:
            reject(f"单次最多 {limit} 页，请分批处理")
        pages.update(range(a, b + 1))
        if len(pages) > limit:
            reject(f"单次最多 {limit} 页，请分批处理")
    return sorted(pages)


def _unpack_zip_stdlib(path, root, budget):
    members = []
    try:
        zf = zipfile.ZipFile(path, "r")
    except zipfile.BadZipFile:
        reject("压缩包损坏或格式不支持")
    with zf:
        for info in zf.infolist():
            budget[0] += 1
            name = info.filename.replace("\\", "/")
            mode = (info.external_attr >> 16) & 0xFFFF
            is_symlink = stat.S_ISLNK(mode)
            if (
                budget[0] > 1000
                or name.startswith("/")
                or ":" in name
                or ".." in PurePosixPath(name).parts
                or is_symlink
            ):
                reject("压缩包含不安全路径、链接或过多文件")
            if info.flag_bits & 0x1:
                reject("不支持加密压缩包，请解压后上传")
            if info.is_dir():
                continue
            suffix = Path(name).suffix.lower()
            if suffix not in EXTENSIONS or "__MACOSX" in name:
                continue
            out = root / f"member{budget[0]}{suffix}"
            with zf.open(info, "r") as src, out.open("xb") as dest:
                while chunk := src.read(65536):
                    budget[1] += len(chunk)
                    if budget[1] > 256 * 1024**2:
                        reject("解压总量超过 256 MB")
                    dest.write(chunk)
            members.append((name, out))
    return members


def unpack(path, root, budget, depth=1):
    if depth > 2:
        reject("压缩包嵌套过深")
    members = []
    libarchive_mod = None
    try:
        import libarchive as libarchive_mod  # type: ignore[no-redef]
    except Exception:  # noqa: BLE001
        libarchive_mod = None

    if libarchive_mod is None:
        if path.suffix.lower() == ".zip":
            members = _unpack_zip_stdlib(path, root, budget)
        else:
            reject("当前运行环境缺少 libarchive，暂仅支持 .zip（Docker 部署默认支持 .zip/.7z/.rar）")
    else:
        with libarchive_mod.file_reader(str(path)) as reader:
            for entry in reader:
                budget[0] += 1
                name = entry.pathname.replace("\\", "/")
                if (
                    budget[0] > 1000
                    or name.startswith("/")
                    or ":" in name
                    or ".." in PurePosixPath(name).parts
                    or entry.issym
                    or entry.linkpath
                ):
                    reject("压缩包含不安全路径、链接或过多文件")
                if entry.isdir:
                    continue
                if not entry.isfile:
                    reject("仅允许普通文件")
                suffix = Path(name).suffix.lower()
                if suffix not in EXTENSIONS or "__MACOSX" in name:
                    continue
                out = root / f"member{budget[0]}{suffix}"
                with out.open("xb") as dest:
                    for block in entry.get_blocks():
                        budget[1] += len(block)
                        if budget[1] > 256 * 1024**2:
                            reject("解压总量超过 256 MB")
                        dest.write(block)
                members.append((name, out))
    for name, out in sorted(
        members,
        key=lambda x: re.split(
            r"(\d+)", re.sub(r"\d+", lambda m: m[0].zfill(12), x[0])
        ),
    ):
        if out.suffix in ARCHIVES:
            yield from unpack(out, root, budget, depth + 1)
        else:
            yield name, out


def examine(inputs, root):
    files, manifest, budget = [], [], [0, 0]
    total = images = 0
    for name, path in inputs:
        entries = (
            unpack(path, root, budget) if path.suffix in ARCHIVES else [(name, path)]
        )
        for label, source in entries:
            if len(files) >= 500:
                reject("文件过多，请拆分压缩包")
            info = metadata(source)
            count = info["total_pages"]
            if count <= 0:
                reject("空文档")
            files.append(dict(filename=label, size_bytes=source.stat().st_size, **info))
            manifest.append(dict(file=source.name, start=total + 1, end=total + count))
            total += count
            images += int(source.suffix in IMAGES)
    if not files or total > 1000000:
        reject("缺少可处理文件或文档页数异常")
    limit = page_limit()
    step = min(limit, 50)
    exceeded = total > limit or images > 50
    report = dict(
        files=files,
        total_units=total,
        max_pages_per_task=limit,
        exceeds_single_task_limit=exceeded,
        suggested_ranges=[
            f"{n}-{min(n + step - 1, total)}" for n in range(1, total + 1, step)
        ],
        warnings=[f"共 {total} 页，单次上限 {limit} 页、50 张图片，请分批处理。"]
        if exceeded
        else [],
    )
    return report, manifest


async def stage(files, root):
    async with _inspecting:
        if len(files) > 500:
            reject("文件数超过上限")
        total = 0
        inputs = []
        root.mkdir(parents=True, exist_ok=True, mode=0o700)
        for i, file in enumerate(files):
            name = Path((file.filename or "").replace("\\", "/")).name
            ext = Path(name).suffix.lower()
            if ext not in EXTENSIONS:
                reject("不支持的文件类型")
            path = root / f"input{i}{ext}"
            with path.open("xb") as handle:
                while block := await file.read(1024**2):
                    total += len(block)
                    if total > MAX_BYTES:
                        raise HTTPException(413, "文件总量超过 100 MB")
                    handle.write(block)
            inputs.append((name, path))
        try:
            return await asyncio.to_thread(examine, inputs, root)
        except HTTPException:
            raise
        except Exception:
            reject("无法读取文档，请检查文件格式、加密状态和大小")


async def inspect_files(files):
    with tempfile.TemporaryDirectory() as tmp:
        return (await stage(files, Path(tmp)))[0]
