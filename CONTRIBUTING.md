# Contributing to Xipo Study

感谢你关注并愿意参与「汐珀学习（Xipo Study）」的开发！

## 开发环境

- **前端**：Node.js 20+、`cd frontend && npm ci && npm run dev`
- **后端**：Python 3.11+、`cd backend && pip install -r requirements.txt && pytest`

## 提交规范

1. 修改接口路径或字段前，请同步更新接口契约文档并保持向后兼容。
2. 提交 PR 前请确保通过以下检查：
   - 前端：`cd frontend && npm run build`（`tsc --noEmit && vite build`）
   - 后端：`cd backend && pytest`
   - 开源安全扫描：`python scripts/verify-oss.py`
3. 严禁提交 `.env`、`*.db`、个人题库、私钥或未说明来源的大体积二进制文件。
