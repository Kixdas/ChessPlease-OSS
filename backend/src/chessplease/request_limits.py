"""Limit API request bodies before JSON parsing."""

from fastapi import HTTPException
from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

_MIB = 1024 * 1024
_DEFAULT_LIMIT = 2 * _MIB
# These requests contain generated engine lines, annotations, or complete reports.
_LIMITS = {
    "/api/review/complete": 16 * _MIB,
    "/api/position/export": 8 * _MIB,
    "/api/position/edit": 8 * _MIB,
    "/api/accounts/games": 8 * _MIB,
    "/api/accounts/coach-report": 32 * _MIB,
}


class RequestBodyLimit:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or not scope["path"].startswith("/api/"):
            await self.app(scope, receive, send)
            return

        limit = _LIMITS.get(scope["path"].rstrip("/"), _DEFAULT_LIMIT)
        detail = f"This request exceeds the {limit // _MIB} MiB size limit."
        try:
            declared_size = int(Headers(scope=scope).get("content-length", "0"))
        except ValueError:
            declared_size = 0
        if declared_size > limit:
            response = JSONResponse({"detail": detail}, status_code=413)
            await response(scope, receive, send)
            return

        size = 0

        async def limited_receive():
            nonlocal size
            message = await receive()
            if message["type"] == "http.request":
                size += len(message.get("body", b""))
                if size > limit:
                    raise HTTPException(status_code=413, detail=detail)
            return message

        await self.app(scope, limited_receive, send)
