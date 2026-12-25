<p align="center">
  <img src="./docs/assets/logo.webp" alt="Xipo Study" width="128" height="128" />
</p>

<h1 align="center">Xipo Study · 汐珀学习</h1>

<p align="center">
  <strong>Turn your study materials (PDF / DOCX / Markdown / photos / archives) into an interactive, high-accuracy self-hosted AI quiz platform.</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/github/v/release/XlkJ-329/xipo-study?style=flat-square&color=059669" alt="Release" />
  <img src="https://img.shields.io/github/actions/workflow/status/XlkJ-329/xipo-study/ci.yml?style=flat-square" alt="CI" />
  <img src="https://img.shields.io/badge/License-MIT-amber.svg?style=flat-square" alt="MIT License" />
  <img src="https://img.shields.io/badge/Docker-Compose-2496ED?style=flat-square&logo=docker&logoColor=white" alt="Docker Compose" />
</p>

<p align="center">
  <a href="./README.md">中文文档</a> ·
  <a href="./CHANGELOG.md">Changelog</a> ·
  <a href="./CONTRIBUTING.md">Contributing</a> ·
  <a href="./SECURITY.md">Security</a>
</p>

<p align="center">
  <img src="./docs/assets/cover-bg.webp" alt="Xipo Study Cover" width="100%" />
</p>

---

## Screenshots

| Home & Book Library | Interactive Quiz & AI Grading |
| :---: | :---: |
| <img src="./docs/assets/preview-home.webp" alt="Home and Book Library" width="100%" /> | <img src="./docs/assets/preview-quiz.webp" alt="Interactive Quiz and AI Grading" width="100%" /> |
| **Document Upload & Ingestion** | **Study Analytics & Overview** |
| <img src="./docs/assets/preview-upload.webp" alt="Document Upload and Ingestion" width="100%" /> | <img src="./docs/assets/preview-stats.webp" alt="Study Analytics and Overview" width="100%" /> |

---

## Highlights

- **Dual-Mode Ingestion Pipeline**:
  - **Extract Mode (`extract`)**: Faithfully extracts existing questions and official answers from exam papers and workbooks without hallucinating stems.
  - **Generate Mode (`generate`)**: Generates exam-style questions from textbooks, lecture slides, and study notes, binding every question to its **source page numbers & excerpt (`source_ref`)**.
- **Large-Document Resilience**:
  - Sub-second preflight inspection (`POST /api/upload/inspect`) detects page counts, text-layer ratio, and PDF Table of Contents (TOC) on 400+ page PDFs without loading rendered pages into RAM.
  - Page-range batching (e.g. `1-50`), streaming per-page processing, sliding-window chunking with cross-page deduplication, task cancellation, and partial retry for failed pages.
- **Independent AI Cross-Verification & Review Workbench**:
  - Adds an independent AI verification pass on top of deterministic QA checks, surfacing `flagged` items first with reasoning, source excerpts, and one-click per-question regeneration.
- **Hot-Swappable Official API Providers & Encrypted BYOK**:
  - Manage primary + multiple fallback OpenAI-compatible providers directly in `/admin` (multi-model pool per key, upstream model probing, independent chat/vision/verify models, Fernet encryption at rest) with zero restart required.
- **Built-in Lightweight `/admin` Panel & CLI**:
  - Live invite-only registration toggle, user disable/password-reset/delete, full book metadata editing, official API provider chain, and active upload task monitoring & cancellation via `/admin` or `scripts/xipo-admin.py`.

---

## Quick Start

```bash
git clone https://github.com/XlkJ-329/xipo-study.git
cd xipo-study
cp .env.example .env
# Set ADMIN_PASSWORD (and optional LLM_API_KEY, or configure official providers in /admin)
docker compose up -d --build
```

Open `http://localhost:8080` (Admin panel: `http://localhost:8080/admin`).

To enable the optional self-hosted slider CAPTCHA (built from Go source, supports `amd64` & `arm64`):

```bash
# Set AUTH_CAPTCHA_ENABLED=true in .env
docker compose --profile captcha up -d --build
```

---

## License

Released under the [MIT License](./LICENSE).
