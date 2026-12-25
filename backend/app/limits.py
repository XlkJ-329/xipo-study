"""Cap incoming multipart bodies before Starlette finishes spooling them."""

from fastapi import HTTPException
from fastapi.responses import JSONResponse


class UploadLimit:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["path"].rstrip("/") not in {
            "/api/upload/inspect",
            "/api/upload/create-task",
        }:
            return await self.app(scope, receive, send)
        maximum = (
            101 * 1024**2
        )  # file bytes are checked separately, allow multipart overhead
        length = dict(scope["headers"]).get(b"content-length", b"0")
        if not length.isdigit() or int(length) > maximum:
            return await JSONResponse(
                {"detail": "上传文件总量不能超过 100 MB"}, status_code=413
            )(scope, receive, send)
        size = 0

        async def limited():
            nonlocal size
            msg = await receive()
            size += len(msg.get("body", b""))
            if size > maximum:
                raise HTTPException(413, "上传文件总量不能超过 100 MB")
            return msg

        return await self.app(scope, limited, send)
