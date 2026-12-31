"""Hosted ChessPlease and its optional private beta gate."""

import hmac
import logging
import os
from pathlib import Path
import re
import time

from fastapi import Depends, HTTPException, Request, Response
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from pydantic import BaseModel, Field

from chessplease.accounts import AccountStore, _enabled_store
from starlette.routing import Match

from chessplease.api import create_app, not_found

app = create_app(hosted_beta=True)
_COOKIE = "chessplease_beta"
_ACCESS_SECONDS = 7 * 24 * 60 * 60
_NO_STORE = {"Cache-Control": "no-store"}
_PUBLIC = {
    "/static/not-found.css", "/static/not-found.js", "/static/famous-games.json",
    "/waitlist", "/preview", "/api/waitlist/join", "/api/waitlist/unlock", "/api/health",
    "/privacy", "/terms", "/static/waitlist.css", "/static/waitlist.js",
    "/static/preview.css", "/static/preview.js", "/static/move-navigation.js", "/static/board.js",
    "/static/board-annotations.js", "/static/reference-path.js", "/static/chess-rules-1.4.0.js",
    "/static/knight-c.png", "/static/review.css", "/static/dashboard.css", "/static/brand.css",
} | {f"/static/pieces/cburnett/{color}{piece}.svg" for color in "wb" for piece in "KQRBNP"}


def _campaign(value: str | None) -> str:
    source = (value or "direct").lower()
    return source if source in {"direct", "youtube", "tiktok", "instagram", "reddit", "discord"} else "other"


def _password() -> str:
    return os.environ.get("CHESSPLEASE_BETA_PASSWORD", "")


def _signature(expires: str, password: str) -> str:
    return hmac.digest(password.encode(), ("chessplease-beta:" + expires).encode(), "sha256").hex()


def _has_access(request: Request) -> bool:
    expires, _, signature = request.cookies.get(_COOKIE, "").partition(".")
    password = _password()
    return bool(password and re.fullmatch(r"[0-9]{1,12}", expires) and int(expires) > time.time()
                and hmac.compare_digest(signature.encode(), _signature(expires, password).encode()))


@app.middleware("http")
async def beta_gate(request: Request, call_next):
    if os.environ.get("CHESSPLEASE_WAITLIST_ONLY") != "1":
        return await call_next(request)
    path = request.url.path.rstrip("/")
    if path in _PUBLIC or _has_access(request):
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        return response
    if request.method in {"GET", "HEAD"} and not path.startswith(("/api/", "/static/")):
        scope = {**request.scope, "path": path or "/"}
        if not any(route.matches(scope)[0] != Match.NONE for route in app.routes):
            response = await not_found(request, HTTPException(404))
            response.headers.update(_NO_STORE)
            return response
        source = _campaign(request.query_params.get("utm_source"))
        target = "/waitlist" if source == "direct" else "/waitlist?utm_source=" + source
        return RedirectResponse(target, status_code=302, headers=_NO_STORE)
    return JSONResponse({"detail": "Enter the beta password on the waitlist page."},
                        status_code=403, headers=_NO_STORE)


def _public_page(filename: str, source: str) -> HTMLResponse:
    page = Path(__file__).with_name("static").joinpath(filename).read_text(encoding="utf-8")
    if source != "direct":
        # Preserve only the allowlisted channel on links between the two public pages.
        for path in ("/waitlist", "/preview"):
            page = page.replace(f'href="{path}', f'href="{path}?utm_source={source}')
    return HTMLResponse(page, headers=_NO_STORE)


@app.get("/waitlist", include_in_schema=False)
def waitlist(utm_source: str | None = None):
    source = _campaign(utm_source)
    logging.getLogger("uvicorn.error").info("waitlist view source=%s", source)
    return _public_page("waitlist.html", source)


@app.get("/preview", include_in_schema=False)
def preview(utm_source: str | None = None):
    return _public_page("preview.html", _campaign(utm_source))


class WaitlistSignup(BaseModel):
    email: str = Field(max_length=254)
    age_confirmed: bool
    source: str | None = None


class BetaPassword(BaseModel):
    password: str = Field(max_length=256)


@app.post("/api/waitlist/join")
def join_waitlist(details: WaitlistSignup, request: Request, store: AccountStore = Depends(_enabled_store)):
    if not details.age_confirmed:
        raise HTTPException(422, "The waitlist is available for ages 13 and up.")
    email = details.email.strip().casefold()
    if not re.fullmatch(r"[^@\s<>]+@[^@\s.<>]+(?:\.[^@\s.<>]+)+", email):
        raise HTTPException(422, "Enter a valid email address.")
    store.check_attempt("waitlist:" + (request.client.host if request.client else "unknown"))
    if store.join_waitlist(email):
        logging.getLogger("uvicorn.error").info("waitlist signup source=%s", _campaign(details.source))
    return {"joined": True}


@app.post("/api/waitlist/unlock")
def unlock_beta(details: BetaPassword, request: Request, response: Response,
                store: AccountStore = Depends(_enabled_store)):
    password = _password()
    if not password or os.environ.get("CHESSPLEASE_WAITLIST_ONLY") != "1":
        raise HTTPException(503, "Beta access is unavailable.")
    store.check_attempt("beta:" + (request.client.host if request.client else "unknown"))
    if not hmac.compare_digest(details.password.encode(), password.encode()):
        raise HTTPException(403, "That beta password didn’t match.")
    expires = str(int(time.time()) + _ACCESS_SECONDS)
    response.set_cookie(_COOKIE, expires + "." + _signature(expires, password),
                        max_age=_ACCESS_SECONDS, secure=True, httponly=True, samesite="lax")
    return {"unlocked": True}
