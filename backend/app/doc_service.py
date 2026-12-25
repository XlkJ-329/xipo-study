"""Serialize access to MuPDF. Only the requested scan is rasterized."""

from threading import Lock
from zipfile import ZipFile

import fitz
from docx import Document
from fastapi import HTTPException
from PIL import Image, ImageOps

_pdf_lock = Lock()
TEXT_UNIT = 5000


def text_units(path):
    if path.suffix == ".docx":
        with ZipFile(path) as archive:
            if sum(i.file_size for i in archive.infolist()) > 32 * 1024**2:
                raise ValueError()
        doc = Document(path)
        blocks = (
            b.text
            if hasattr(b, "text")
            else "\n".join(" ".join(c.text for c in r.cells) for r in b.rows)
            for b in doc.iter_inner_content()
        )
        text = "\n".join(blocks)
    else:
        if path.stat().st_size > 12 * 1024**2:
            raise HTTPException(422, "纯文本请拆为 12 MB 以下")
        try:
            text = path.read_text("utf-8-sig")
        except UnicodeError:
            text = path.read_text("gb18030")
    for i in range(0, len(text), TEXT_UNIT):
        yield text[i : i + TEXT_UNIT]


def metadata(path):
    kind = path.suffix[1:]
    n, ratio, toc = 1, 0, []
    if kind == "pdf":
        with _pdf_lock, fitz.open(path) as doc:
            if doc.needs_pass:
                raise HTTPException(422, "请先解除 PDF 密码保护")
            n = len(doc)
            sample = sorted({0, n // 4, n // 2, 3 * n // 4, n - 1})
            ratio = sum(len(doc[i].get_text().strip()) >= 24 for i in sample) / len(
                sample
            )
            levels = {}
            for level, title, start in doc.get_toc():
                if level > 2 or not 1 <= start <= n:
                    continue
                for previous in list(levels):
                    if previous >= level:
                        item = levels.pop(previous)
                        item["end_page"] = max(item["start_page"], start - 1)
                levels[level] = dict(title=title[:256], start_page=start, end_page=n)
                toc.append(levels[level])
    elif kind in ("docx", "txt", "md"):
        n = sum(1 for _ in text_units(path))
        ratio = 1
    else:
        kind = "image"
        with Image.open(path) as image:
            if image.width * image.height > 25000000:
                raise ValueError()
            image.verify()
    return dict(
        kind=kind,
        total_pages=n,
        sampled_text_ratio=ratio,
        is_scanned_likely=ratio < 0.3,
        toc=toc,
    )


def read_page(path, number, out):
    if path.suffix == ".pdf":
        with _pdf_lock, fitz.open(path) as doc:
            page = doc[number - 1]
            text = page.get_text().strip()
            if len(text) >= 24:
                return text
            scale = min(2, 2000 / max(page.rect.width, page.rect.height))
            page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False).save(
                str(out)
            )
            return None
    with Image.open(path) as image:
        if image.width * image.height > 25000000:
            raise ValueError()
        image.thumbnail((2000, 2000))
        ImageOps.exif_transpose(image).convert("RGB").save(out, "JPEG", quality=88)
    return None


def selected_text(path, wanted):
    return {i: t for i, t in enumerate(text_units(path), 1) if i in wanted}
