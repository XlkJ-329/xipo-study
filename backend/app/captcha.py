"""GoCaptcha 服务代理：生成挑战、行为校验、二次坐标校验、签发一次性票据。

验证码图形生成/坐标校验由自建的 go-captcha-service 容器完成，本模块负责
业务侧闭环：
- 浏览器提交脱敏后的拖动轨迹，先做服务端行为合理性判断；
- 再交给 captcha 容器做随机目标坐标校验；
- 成功后签发短时、绑定浏览器设备的一次性票据，登录/注册接口核销；IP 只记录注册来源，不参与限流。
"""

from __future__ import annotations

import logging
import math
import re
import secrets
import threading
import time
from typing import Any

import httpx
from fastapi import HTTPException, Request, Response

from .config import settings

logger = logging.getLogger("xipo.captcha")

CAPTCHA_ID = "slide-default"
CAPTCHA_TICKET_TTL_SECONDS = 180
DEVICE_COOKIE_NAME = "bq_device"
_DEVICE_RE = re.compile(r"^[a-f0-9]{32}$")

# 拖动轨迹的宽松下限，只挡明显的脚本/瞬移，不追求严格的人体运动识别。
TRACE_MIN_POINTS = 4
TRACE_MAX_POINTS = 240
TRACE_MIN_DURATION_MS = 160.0
TRACE_MAX_DURATION_MS = 20_000.0
TRACE_MAX_COORD = 5000.0


class CaptchaUnavailable(Exception):
    """验证码服务不可用，由路由转换为 503。"""


_lock = threading.Lock()
_tickets: dict[str, tuple[float, str]] = {}


def client_ip(request: Request) -> str:
    """取 uvicorn 已按代理头解析出的真实客户端 IP，只用于注册来源记录。"""
    host = request.client.host if request.client else ""
    return (host or "unknown")[:64]


def ensure_device(request: Request, response: Response) -> str:
    """给浏览器签发一个长期随机设备标识。

    它只是注册配额和票据绑定的软身份：清 Cookie 就会换新，因此不能当成安全凭证；
    真正的安全判断仍由服务端坐标校验和一次性票据完成。IP 会变，不能作为主键。
    """
    token = request.cookies.get(DEVICE_COOKIE_NAME, "")
    if _DEVICE_RE.fullmatch(token):
        return token
    token = secrets.token_hex(16)
    response.set_cookie(
        DEVICE_COOKIE_NAME,
        token,
        max_age=365 * 24 * 3600,
        httponly=True,
        samesite="lax",
        secure=request.url.scheme == "https"
        or request.headers.get("x-forwarded-proto") == "https",
        path="/",
    )
    return token


def _service_url() -> str:
    return settings.captcha_service_url.rstrip("/")


def _cleanup_locked() -> None:
    now = time.monotonic()
    for token, (expire_at, _device) in list(_tickets.items()):
        if expire_at <= now:
            _tickets.pop(token, None)
    if len(_tickets) > 20_000:
        # 防止异常流量把内存撑爆；只保留最近的一半。
        for token in list(_tickets)[: len(_tickets) - 10_000]:
            _tickets.pop(token, None)


def fetch_challenge() -> dict[str, Any]:
    """从容器服务取一张滑动拼图挑战，并转成前端组件需要的字段。"""
    try:
        response = httpx.get(
            f"{_service_url()}/api/v1/public/get-data",
            params={"id": CAPTCHA_ID},
            timeout=httpx.Timeout(8.0, connect=3.0),
            trust_env=False,
        )
        response.raise_for_status()
        payload = response.json()
    except Exception as exc:  # noqa: BLE001 - 服务异常统一降级为 503
        logger.warning("captcha get-data failed: %s", exc)
        raise CaptchaUnavailable("人机验证服务暂不可用") from None
    data = payload.get("data") if isinstance(payload, dict) else None
    if payload.get("code") != 200 or not isinstance(data, dict):
        raise CaptchaUnavailable("人机验证服务暂不可用")
    required = (
        "captcha_key",
        "master_image_base64",
        "thumb_image_base64",
        "master_width",
        "master_height",
        "thumb_width",
        "thumb_height",
        "display_x",
        "display_y",
    )
    if any(key not in data for key in required):
        raise CaptchaUnavailable("人机验证服务返回数据不完整")
    return {
        "id": CAPTCHA_ID,
        "key": str(data["captcha_key"]),
        "image": data["master_image_base64"],
        "thumb": data["thumb_image_base64"],
        "width": int(data["master_width"]),
        "height": int(data["master_height"]),
        "thumb_x": int(data["display_x"]),
        "thumb_y": int(data["display_y"]),
        "thumb_width": int(data["thumb_width"]),
        "thumb_height": int(data["thumb_height"]),
    }


def validate_behavior(trace: list[dict[str, Any]], final_x: int, final_y: int) -> None:
    """校验前端提交的拖动轨迹是否像一个正常的滑动动作。

    这不是严格的生物行为识别，也不能单独证明“真人”；它的作用是提高脚本
    直接伪造坐标的成本，并与 captcha 服务的一次性坐标校验叠加。
    """
    if len(trace) < TRACE_MIN_POINTS or len(trace) > TRACE_MAX_POINTS:
        raise HTTPException(status_code=400, detail="拖动轨迹异常，请重新拖动")

    points: list[tuple[float, float, float]] = []
    for raw in trace:
        try:
            px = float(raw.get("x", 0))
            py = float(raw.get("y", 0))
            pt = float(raw.get("t", 0))
        except (TypeError, ValueError):
            raise HTTPException(
                status_code=400, detail="拖动轨迹异常，请重新拖动"
            ) from None
        if not all(math.isfinite(value) for value in (px, py, pt)):
            raise HTTPException(status_code=400, detail="拖动轨迹异常，请重新拖动")
        if not (-20.0 <= px <= TRACE_MAX_COORD and -20.0 <= py <= TRACE_MAX_COORD):
            raise HTTPException(status_code=400, detail="拖动轨迹异常，请重新拖动")
        points.append((px, py, pt))

    times = [point[2] for point in points]
    if any(later < earlier - 0.5 for earlier, later in zip(times, times[1:])):
        raise HTTPException(status_code=400, detail="拖动轨迹异常，请重新拖动")

    duration = times[-1] - times[0]
    if duration < TRACE_MIN_DURATION_MS or duration > TRACE_MAX_DURATION_MS:
        raise HTTPException(status_code=400, detail="拖动轨迹异常，请重新拖动")

    last_x, last_y, _ = points[-1]
    if abs(last_x - final_x) > 12 or abs(last_y - final_y) > 12:
        raise HTTPException(status_code=400, detail="拖动轨迹异常，请重新拖动")

    dx_total = sum(abs(points[i][0] - points[i - 1][0]) for i in range(1, len(points)))
    net_dx = abs(points[-1][0] - points[0][0])
    if dx_total < 8 or dx_total > 1500:
        raise HTTPException(status_code=400, detail="拖动轨迹异常，请重新拖动")
    # 允许少量修正回拖，但整条轨迹不能大部分都是无效往返。
    if net_dx / dx_total < 0.45:
        raise HTTPException(status_code=400, detail="拖动轨迹异常，请重新拖动")

    max_speed = 0.0
    for index in range(1, len(points)):
        dt = points[index][2] - points[index - 1][2]
        if dt <= 0:
            continue
        speed = abs(points[index][0] - points[index - 1][0]) / dt
        if speed > max_speed:
            max_speed = speed
    if max_speed > 6.0:  # px/ms，约 6000 px/s
        raise HTTPException(status_code=400, detail="拖动轨迹异常，请重新拖动")

    # 至少要有几个不同的横向采样点，防止只伪造起止两个点。
    if len({round(point[0] / 4) for point in points}) < 3:
        raise HTTPException(status_code=400, detail="拖动轨迹异常，请重新拖动")


def verify_and_issue_ticket(
    key: str,
    x: int,
    y: int,
    trace: list[dict[str, Any]],
    device: str,
) -> str:
    """行为校验通过后，调用容器服务校验坐标；成功签发一次性票据。"""
    if not key or len(key) > 128:
        raise HTTPException(status_code=400, detail="人机验证参数无效，请重试")
    if not (0 <= x <= 5000 and 0 <= y <= 5000):
        raise HTTPException(status_code=400, detail="人机验证坐标无效")
    validate_behavior(trace, x, y)
    try:
        response = httpx.post(
            f"{_service_url()}/api/v1/public/check-data",
            json={"id": CAPTCHA_ID, "captchaKey": key, "value": f"{int(x)},{int(y)}"},
            timeout=httpx.Timeout(8.0, connect=3.0),
            trust_env=False,
        )
        response.raise_for_status()
        payload = response.json()
    except Exception as exc:  # noqa: BLE001
        logger.warning("captcha check-data failed: %s", exc)
        raise CaptchaUnavailable("人机验证服务暂不可用") from None
    if payload.get("code") != 200 or payload.get("data") != "ok":
        raise HTTPException(status_code=400, detail="人机验证未通过，请重试")

    token = secrets.token_urlsafe(32)
    with _lock:
        _cleanup_locked()
        _tickets[token] = (time.monotonic() + CAPTCHA_TICKET_TTL_SECONDS, device)
    return token


def consume_ticket(token: str, device: str) -> None:
    """核销一次性票据；绑定签发票据时的浏览器设备，不绑定会变化的移动 IP。"""
    if not token:
        raise HTTPException(status_code=400, detail="请先完成人机验证")
    with _lock:
        _cleanup_locked()
        item = _tickets.pop(token, None)
    if item is None:
        raise HTTPException(status_code=400, detail="人机验证已失效，请重新验证")
    expire_at, ticket_device = item
    if expire_at <= time.monotonic() or ticket_device != device:
        raise HTTPException(status_code=400, detail="人机验证已失效，请重新验证")
