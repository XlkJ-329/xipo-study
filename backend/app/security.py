"""密码哈希、JWT 与当前用户依赖。"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from passlib.context import CryptContext
from sqlalchemy.orm import Session

from .config import ACCESS_TOKEN_EXPIRE_MINUTES, JWT_SECRET, settings
from .db import get_db
from .models import User

logger = logging.getLogger(__name__)

ALGORITHM = "HS256"
pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
bearer_scheme = HTTPBearer(auto_error=False, description="JWT Bearer Token")


def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return pwd_context.verify(password, password_hash)
    except Exception:  # noqa: BLE001 - 损坏哈希按密码错误处理
        return False


def create_access_token(user: User) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user.id),
        "username": user.username,
        "iat": int(now.timestamp()),
        "exp": now + timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES),
        "ver": int(user.token_version or 0),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=ALGORITHM)


def create_admin_token() -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": "admin",
        "scope": "admin",
        "username": settings.admin_username,
        "iat": int(now.timestamp()),
        "exp": now + timedelta(minutes=settings.admin_token_expire_minutes),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=ALGORITHM)


def require_admin(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> str:
    """管理 App 专用 JWT；与普通用户 token 完全分离，不写入用户表。"""
    if not settings.admin_password:
        raise HTTPException(
            status_code=503, detail="管理接口未启用，请先配置 ADMIN_PASSWORD"
        )
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="缺少管理员 Authorization: Bearer <token>",
            headers={"WWW-Authenticate": "Bearer"},
        )
    payload = decode_token(credentials.credentials)
    if payload.get("scope") != "admin" or payload.get("sub") != "admin":
        raise HTTPException(status_code=403, detail="需要管理员权限")
    return str(payload.get("username") or settings.admin_username)


def decode_token(token: str) -> dict:
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[ALGORITHM])
        if not payload.get("sub"):
            raise jwt.InvalidTokenError("missing sub")
        return payload
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="登录已过期，请重新登录") from None
    except jwt.PyJWTError:
        raise HTTPException(
            status_code=401, detail="登录凭证无效，请重新登录"
        ) from None


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="未登录或缺少 Authorization: Bearer <token>",
            headers={"WWW-Authenticate": "Bearer"},
        )
    payload = decode_token(credentials.credentials)
    try:
        user_id = int(payload["sub"])
    except (TypeError, ValueError):
        raise HTTPException(
            status_code=401, detail="登录凭证无效，请重新登录"
        ) from None
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=401, detail="用户不存在，请重新登录")
    if user.disabled:
        raise HTTPException(403, "账号已禁用")
    try:
        token_version = int(payload.get("ver", 0))
    except (TypeError, ValueError):
        token_version = -1
    if token_version != int(user.token_version or 0):
        raise HTTPException(status_code=401, detail="登录凭证已失效，请重新登录")
    return user
