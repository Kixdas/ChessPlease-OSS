"""Local HTTP API and test page for the ChessPlease analysis engine."""

from __future__ import annotations

from contextlib import asynccontextmanager
import os
from pathlib import Path
from typing import Annotated

import chess
import chess.engine
from fastapi import APIRouter, FastAPI, HTTPException, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from fastapi.exception_handlers import http_exception_handler
from starlette.exceptions import HTTPException as StarletteHTTPException
from pydantic import BaseModel, Field

from chessplease.accounts import AccountStore, router as account_router
from chessplease.analyzer import analyze_pgn
from chessplease.browser_review import (
    BrowserLine, BrowserPly, CompleteReviewRequest, PgnText, PrepareReviewRequest,
    complete_position, complete_review, prepare_review,
)
from chessplease.concepts import concept_payload
from chessplease.config import AnalysisConfig
from chessplease.errors import AnalysisError, ChessPleaseError, EngineNotFoundError, PGNError
from chessplease.lessons import catalog, lesson_content
from chessplease.position import evaluate_position, export_position, load_position, position_details
from chessplease.positional_explanation import explain_position
from chessplease.recent_games import router as recent_games_router
from chessplease.request_limits import RequestBodyLimit
from chessplease.retry import grade_attempt
from chessplease.scoresheet import missing_move_candidates, scoresheet_position
from chessplease.reset_mail import ResetMailer

_STATIC = Path(__file__).parent / "static"


@asynccontextmanager
async def lifespan(app: FastAPI):
    database = os.environ.get("DATABASE_URL")
    path = os.environ.get("CHESSPLEASE_ACCOUNTS_DB")
    target = database or (Path(path) if path else None)
    app.state.account_store = (
        AccountStore(target, schema_url=os.environ.get("DATABASE_URL_UNPOOLED"))
        if target is not None else None
    )
    app.state.reset_mailer = ResetMailer.from_environment() if target is not None else None
    if target is not None:
        for lesson_id in catalog():
            lesson_content(lesson_id)
    yield


_router = APIRouter()
_local_engine = APIRouter()


class AnalyzeRequest(BaseModel):
    """PGN and bounded local Stockfish settings for one analysis request."""

    pgn: PgnText
    depth: int | None = Field(default=None, ge=1)
    time_seconds: float | None = Field(default=None, gt=0)
    nodes: int | None = Field(default=None, ge=1)
    threads: int = Field(default=1, ge=1, le=256)
    hash_mb: int = Field(default=128, ge=1, le=65536)


def _account_page(name: str) -> HTMLResponse:
    page = (_STATIC / name).read_text(encoding="utf-8")
    dialog = (_STATIC / "account-dialog.html").read_text(encoding="utf-8")
    return HTMLResponse(page.replace("<!-- ACCOUNT_DIALOG -->", dialog))


@_router.get("/", include_in_schema=False)
def home(request: Request):
    store = request.app.state.account_store
    token = request.cookies.get("chessplease_session")
    if store and token and store.username_for_session(token):
        return RedirectResponse("/home", headers={"Cache-Control": "no-store"})
    page = _account_page("index.html")
    page.headers["Cache-Control"] = "no-store"
    return page


@_router.get("/terms", include_in_schema=False)
@_router.get("/privacy", include_in_schema=False)
def legal_page(request: Request) -> HTMLResponse:
    name = "terms-of-service.html" if request.url.path == "/terms" else "privacy-policy.html"
    return HTMLResponse((_STATIC / name).read_text(encoding="utf-8"))


@_router.get("/premium", include_in_schema=False)
def premium() -> HTMLResponse:
    return HTMLResponse((_STATIC / "premium.html").read_text(encoding="utf-8"))


@_router.get("/scoresheet", include_in_schema=False)
def scoresheet() -> HTMLResponse:
    return HTMLResponse((_STATIC / "scoresheet.html").read_text(encoding="utf-8"))


async def not_found(request: Request, error: StarletteHTTPException):
    path = request.url.path
    if path.split("/")[1] in {"api", "static"} or request.method not in {"GET", "HEAD"}:
        return await http_exception_handler(request, error)
    return HTMLResponse((_STATIC / "not-found.html").read_text(encoding="utf-8"), status_code=404)


@_router.get("/home", include_in_schema=False)
@_router.get("/settings", include_in_schema=False)
def dashboard(request: Request):
    store = request.app.state.account_store
    token = request.cookies.get("chessplease_session")
    if not store or not token or not store.username_for_session(token):
        return RedirectResponse("/", headers={"Cache-Control": "no-store"})
    page = _account_page("review.html")
    page.headers["Cache-Control"] = "no-store"
    return page


@_router.get("/focus-review", include_in_schema=False)
def legacy_focus_review(request: Request):
    target = "/review?source=scoresheet" if request.query_params.get("source") == "scoresheet" else "/review"
    return RedirectResponse(target, headers={"Cache-Control": "no-store"})


@_router.get("/lessons", include_in_schema=False)
@_router.get("/feed", include_in_schema=False)
@_router.get("/bot", include_in_schema=False)
@_router.get("/coach", include_in_schema=False)
@_router.get("/stats", include_in_schema=False)
@_router.get("/puzzles", include_in_schema=False)
@_router.get("/puzzles/fork-sprint", include_in_schema=False)
@_router.get("/puzzles/mate-sprint", include_in_schema=False)
@_router.get("/puzzles/move-memory", include_in_schema=False)
@_router.get("/puzzles/daily", include_in_schema=False)
@_router.get("/review", include_in_schema=False)
def review() -> HTMLResponse:
    return _account_page("review.html")


@_router.get("/api/health")
def health() -> dict[str, str]:
    """Return a lightweight check that the local web server is responding."""
    return {"status": "ok"}


@_router.get("/api/concepts")
def concepts() -> dict:
    return concept_payload()


@_router.post("/api/review/prepare")
def prepare_browser_review(request: PrepareReviewRequest) -> dict:
    try:
        return prepare_review(request.pgn)
    except PGNError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error


@_router.post("/api/review/complete")
def complete_browser_review(request: CompleteReviewRequest) -> dict:
    try:
        return complete_review(request)
    except PGNError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error


@_local_engine.post("/api/analyze")
def analyze(request: AnalyzeRequest) -> dict[str, object]:
    """Analyze submitted PGN and return the engine's versioned JSON result."""
    limits = [request.depth, request.time_seconds, request.nodes]
    if sum(value is not None for value in limits) > 1:
        raise HTTPException(
            status_code=422,
            detail="Choose only one search limit: depth, time_seconds, or nodes.",
        )

    if request.time_seconds is not None:
        config = AnalysisConfig(
            depth=None,
            time_seconds=request.time_seconds,
            threads=request.threads,
            hash_mb=request.hash_mb,
        )
    elif request.nodes is not None:
        config = AnalysisConfig(
            depth=None,
            nodes=request.nodes,
            threads=request.threads,
            hash_mb=request.hash_mb,
        )
    else:
        config = AnalysisConfig(
            depth=request.depth if request.depth is not None else 14,
            depth_time_cap_seconds=1.0,
            threads=request.threads,
            hash_mb=request.hash_mb,
        )

    try:
        return analyze_pgn(request.pgn, config)
    except PGNError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    except EngineNotFoundError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except AnalysisError as error:
        raise HTTPException(status_code=502, detail=str(error)) from error
    except ChessPleaseError as error:
        raise HTTPException(status_code=500, detail=str(error)) from error


class PositionRequest(BaseModel):
    """Root position and legal UCI moves for a separate exploration line."""

    fen: str = Field(min_length=1, max_length=160)
    chess960: bool = False
    moves: list[Annotated[str, Field(pattern=r"^[a-h][1-8][a-h][1-8][qrbn]?$")]] = Field(
        default_factory=list, max_length=1024,
    )
    depth: int = Field(default=14, ge=1, le=30)
    threads: int = Field(default=1, ge=1, le=8)
    hash_mb: int = Field(default=128, ge=1, le=512)
    multipv: int = Field(default=3, ge=1, le=5)
    classify_last: bool = False
    opponent_mistake: bool = False


def _load_board(request: PositionRequest) -> chess.Board:
    try:
        return load_position(request.fen, request.moves, request.chess960)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error


@_router.post("/api/position")
def get_position(request: PositionRequest) -> dict[str, object]:
    return position_details(_load_board(request))


class ScoresheetRequest(BaseModel):
    moves: list[Annotated[str, Field(pattern=r"^[a-h][1-8][a-h][1-8][qrbn]?$")]] = Field(
        default_factory=list, max_length=600,
    )
    notation: str | None = Field(default=None, min_length=1, max_length=1500)


@_router.post("/api/scoresheet")
def update_scoresheet(request: ScoresheetRequest) -> dict:
    try:
        board = load_position(chess.STARTING_FEN, request.moves)
        line = scoresheet_position(board, request.notation)
        if len(line) > 600:
            raise ValueError("This scoresheet supports up to 300 full moves.")
        return {**position_details(board), "line": line}
    except ValueError as error:
        raise HTTPException(400, str(error)) from error


class ScoresheetGapRequest(ScoresheetRequest):
    notation: str = Field(min_length=1, max_length=1500)


@_router.post("/api/scoresheet/gap")
def find_scoresheet_gap(request: ScoresheetGapRequest) -> dict:
    try:
        board = load_position(chess.STARTING_FEN, request.moves)
        return {"candidates": [
            candidate for candidate in missing_move_candidates(board, request.notation)
            if len(request.moves) + 1 + len(candidate["continuation"]) <= 600
        ]}
    except ValueError as error:
        raise HTTPException(400, str(error)) from error


MoveComments = Annotated[list[Annotated[str, Field(max_length=500)]], Field(max_length=1024)]


class BoardExportRequest(PositionRequest):
    white: str = Field(default="White", max_length=200)
    black: str = Field(default="Black", max_length=200)
    comments: MoveComments = Field(default_factory=list)
    comments_before: MoveComments = Field(default_factory=list)


@_router.post("/api/position/export")
def export_board(request: BoardExportRequest) -> dict[str, str]:
    return export_position(
        _load_board(request), request.white, request.black, request.comments, request.comments_before,
    )


@_local_engine.post("/api/position/evaluate")
def evaluate(request: PositionRequest) -> dict[str, object]:
    board = _load_board(request)
    config = AnalysisConfig(depth=request.depth, threads=request.threads, hash_mb=request.hash_mb)
    try:
        return evaluate_position(
            board, config, request.classify_last,
            opponent_mistake=request.opponent_mistake, multipv=request.multipv,
        )
    except EngineNotFoundError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except (AnalysisError, chess.engine.EngineError, TimeoutError) as error:
        raise HTTPException(status_code=502, detail=str(error)) from error
    except ChessPleaseError as error:
        raise HTTPException(status_code=500, detail=str(error)) from error


class EditLineRequest(BoardExportRequest):
    replacement: str | None = Field(default=None, min_length=1, max_length=12)
    following: list[Annotated[str, Field(pattern=r"^[a-h][1-8][a-h][1-8][qrbn]?$")]] = Field(
        default_factory=list, max_length=1024,
    )


@_router.post("/api/position/edit")
def edit_line(request: EditLineRequest) -> dict:
    try:
        board = _load_board(request)
        if request.replacement:
            line = scoresheet_position(board, request.replacement)
            if len(line) != len(request.moves) + 1:
                raise ValueError("Enter exactly one replacement move.")
        for uci in request.following:
            if board.is_game_over():
                raise ValueError("The game ends before the remaining moves.")
            try:
                board.push_uci(uci)
            except ValueError as error:
                raise ValueError(f"The remaining move {uci} is illegal after this edit.") from error
        return {**export_position(board, request.white, request.black, request.comments, request.comments_before),
                "moves": [move.uci() for move in board.move_stack]}
    except ValueError as error:
        raise HTTPException(400, str(error)) from error


class BrowserPositionRequest(PositionRequest):
    lines: list[BrowserLine] = Field(max_length=5)
    previous: BrowserPly | None = None


@_router.post("/api/position/browser")
def evaluate_browser_position(request: BrowserPositionRequest) -> dict:
    board = _load_board(request)
    try:
        return complete_position(board, request.lines, request.previous, request.opponent_mistake)
    except (ValueError, AnalysisError) as error:
        raise HTTPException(status_code=400, detail=str(error)) from error


class RetryRequest(PositionRequest):
    avoid_hanging: bool = False
    attempt: str = Field(pattern=r"^[a-h][1-8][a-h][1-8][qrbn]?$")


@_router.post("/api/position/explain-move")
def explain_position_move(request: RetryRequest) -> dict[str, str]:
    board = _load_board(request)
    try:
        move = board.parse_uci(request.attempt)
    except ValueError as error:
        raise HTTPException(status_code=400, detail="That move is not legal in this position.") from error
    return {"reason": explain_position(board, move) or ""}


@_local_engine.post("/api/position/retry")
def retry_move(request: RetryRequest) -> dict[str, object]:
    board = _load_board(request)
    config = AnalysisConfig(depth=request.depth, threads=request.threads, hash_mb=request.hash_mb)
    try:
        attempt = board.parse_uci(request.attempt)
        return grade_attempt(board, attempt, config, avoid_hanging=request.avoid_hanging)
    except ValueError as error:
        raise HTTPException(status_code=400, detail="That move is not legal in this position.") from error
    except EngineNotFoundError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except (AnalysisError, chess.engine.EngineError, TimeoutError) as error:
        raise HTTPException(status_code=502, detail=str(error)) from error
    except ChessPleaseError as error:
        raise HTTPException(status_code=500, detail=str(error)) from error


def create_app(*, hosted_beta: bool = False) -> FastAPI:
    application = FastAPI(
        title="ChessPlease",
        description="Stockfish-powered PGN analysis",
        version="0.1.0",
        lifespan=lifespan,
    )
    application.state.hosted_beta = hosted_beta
    application.add_exception_handler(404, not_found)
    application.add_middleware(RequestBodyLimit)
    application.include_router(account_router)
    application.include_router(recent_games_router)
    application.mount("/static", StaticFiles(directory=_STATIC), name="static")
    application.include_router(_router)
    if not hosted_beta:
        application.include_router(_local_engine)
    return application


app = create_app()
