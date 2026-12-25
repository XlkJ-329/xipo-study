<p align="center">
  <img src="./docs/assets/logo.webp" alt="汐珀学习 Xipo Study" width="128" height="128" />
</p>

<h1 align="center">汐珀学习 · Xipo Study</h1>

<p align="center">
  <strong>把你的复习资料（PDF / Word / Markdown / 拍照图片 / 压缩包）一键变成可交互、高准确度的私有 AI 刷题平台。</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/github/v/release/XlkJ-329/xipo-study?style=flat-square&color=059669" alt="Release" />
  <img src="https://img.shields.io/github/actions/workflow/status/XlkJ-329/xipo-study/ci.yml?style=flat-square" alt="CI" />
  <img src="https://img.shields.io/badge/License-MIT-amber.svg?style=flat-square" alt="MIT License" />
  <img src="https://img.shields.io/badge/Docker-Compose-2496ED?style=flat-square&logo=docker&logoColor=white" alt="Docker Compose" />
</p>

<p align="center">
  <a href="./README_EN.md">English Documentation</a> ·
  <a href="./CHANGELOG.md">更新日志</a> ·
  <a href="./CONTRIBUTING.md">参与贡献</a> ·
  <a href="./SECURITY.md">安全策略</a>
</p>

<p align="center">
  <img src="./docs/assets/cover-bg.webp" alt="汐珀学习 Xipo Study Cover" width="100%" />
</p>

---

## 界面预览

| 首页与题本选择 | 交互刷题与 AI 主观题批改 |
| :---: | :---: |
| <img src="./docs/assets/preview-home.webp" alt="首页与题本选择" width="100%" /> | <img src="./docs/assets/preview-quiz.webp" alt="交互刷题与 AI 主观题批改" width="100%" /> |
| **资料上传与大文档智能入库** | **学习进度与统计总览** |
| <img src="./docs/assets/preview-upload.webp" alt="资料上传与大文档智能入库" width="100%" /> | <img src="./docs/assets/preview-stats.webp" alt="学习进度与统计总览" width="100%" /> |

---

## 核心特性

- **双模式资料变题库**：
  - **试卷/习题提取模式（`extract`）**：忠实还原原题干、选项与原卷答案，仅对缺省项补全解析。
  - **教材/讲义智能出题模式（`generate`）**：面向整章电子教材、PPT、复习笔记自动命题，每题强制绑定**原文页码与依据摘录（`source_ref`）**，遏制大模型幻觉。
- **超大文档抗压引擎**：
  - 上传前自动执行文档预检（`POST /api/upload/inspect`）：0.1 秒级识别 400+ 页 PDF 的总页数、文字层比例与目录大纲（零渲染），支持按章节一键勾选或按页码区间（如 `1-50`）分批处理，绝不压垮服务器。
  - 逐页流式提取 + 滑动窗口分块切题 + 跨页去重 + 局部失败页独立重试 + 任务随时取消。
- **AI 独立交叉复核 + 高精度校对工作台**：
  - 在结构硬质检之上叠加独立 AI 交叉复核（Verifier），自动标黄存疑题并给出原因；校对台支持按「AI 存疑 / 质检报错 / AI 补全答案」一键筛选、对照原文依据核验、单题 AI 重写与批量入库。
- **完整刷题闭环**：
  - 名词解释、选择题、填空题（多空逐空填写 + 容错归一化）、判断题、简答与分析题、全套模拟考。
  - 主观题 AI 采分点批改（4 并发整卷批改）、错题本、学习打卡日历、题目笔记、私有/好友团体/全站共享隔离。
- **后台动态配置官方 API（主用 + 多备用） & 个人 BYOK**：
  - 管理员可直接在 `/admin` 后台添加、编辑、测速并拉取官方 LLM 供应商（单 Key 支持多模型，独立指定文本/识图/复核模型，主通道异常自动切备用），免改 `.env`、免重启热生效；同时支持用户自带 API Key（均经 Fernet 加密落库）。
- **开箱即用 + 轻量管理后台与 CLI**：
  - Docker Compose 3 行命令启动；默认关闭验证码（可通过 `--profile captcha` 从 Go 源码多阶段构建启用，原生支持 `amd64` 与 `arm64`）。
  - 内置 `/admin` 轻量 Web 管理后台（支持实时开关邀请码注册、用户禁用/改密/删号、资料书全字段编辑、官方 API 供应商管理与上传任务监控终止）及 `scripts/xipo-admin.py` CLI。

---

## 快速开始（Docker Compose）

```bash
git clone https://github.com/XlkJ-329/xipo-study.git
cd xipo-study
cp .env.example .env
# 在 .env 中设置 ADMIN_PASSWORD（可选填 LLM_API_KEY，也可启动后直接进 /admin 配置官方 API）
docker compose up -d --build
```

启动完成后访问：
- 主站：`http://localhost:8080`
- 管理后台：`http://localhost:8080/admin`

### 可选：启用滑块人机验证（支持 amd64 / arm64）

```bash
# 在 .env 中设置 AUTH_CAPTCHA_ENABLED=true
docker compose --profile captcha up -d --build
```

---

## 常用环境变量

完整说明见 [`.env.example`](./.env.example)：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `FRONTEND_PORT` | `8080` | 宿主机映射端口 |
| `LLM_API_KEY` / `LLM_BASE_URL` | 空 | 冷启动默认模型通道（后台配置官方 API 后优先走后台主备链） |
| `LLM_CHAT_MODEL` / `LLM_VISION_MODEL` | `gpt-4o-mini` | 默认文本与视觉模型 |
| `LLM_VERIFY_MODEL` | 复用 chat | AI 独立复核模型（可选） |
| `LLM_FALLBACK_*` | 空 | 可选兜底通道 |
| `SITE_NAME` / `SITE_HOME_URL` | `汐珀学习` / 空 | 站点标题与可选主站外链 |
| `INVITE_CODE` | 空 | 留空开放注册；支持在 `/admin` 后台免重启开关邀请制 |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | `admin` / 空 | 管理后台与 CLI 账号（留空关闭管理接口） |
| `AUTH_CAPTCHA_ENABLED` | `false` | 是否启用登录/注册滑块验证 |
| `MAX_PAGES_PER_TASK` | `60` | 单次任务最大处理页数护栏 |

---

## 运维与 CLI 工具

```bash
# 使用标准库 CLI 管理用户、邀请码、资料书与官方 API 供应商
python scripts/xipo-admin.py --url http://localhost:8080 --help

# 运行开源防泄露自检门禁
python scripts/verify-oss.py --self-test
```

---

## 部署定位与边界

- 默认数据库为 SQLite（WAL 模式，后端单 worker），非常适合**个人、宿舍/学习小组、实验室或百人以内自托管**，零运维负担；如需横向扩展可通过 `DATABASE_URL` 切换 PostgreSQL。
- 8 张内置背景图（`frontend/public/bg/01.webp ~ 08.webp`）为项目作者使用 AI 生成，随项目一并开源。
- 请勿在公开共享模式上传未经授权的商业版权教材或涉密资料。

---

## 协议

本项目采用 [MIT License](./LICENSE) 开源。
