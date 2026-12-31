from __future__ import annotations

import asyncio
import json

import chess
from fastapi import HTTPException
import pytest

import chessplease.api as api
from chessplease.api import AnalyzeRequest
from chessplease.errors import EngineNotFoundError, PGNError


def test_api_analyze_uses_depth_14_by_default(monkeypatch):
    seen = {}

    def fake_analyze(pgn, config):
        seen["pgn"] = pgn
        seen["config"] = config
        return {"schema_version": 1, "games": []}

    monkeypatch.setattr(api, "analyze_pgn", fake_analyze)
    result = api.analyze(AnalyzeRequest(pgn="1. e4 *"))

    assert result == {"schema_version": 1, "games": []}
    assert seen["pgn"] == "1. e4 *"
    assert seen["config"].depth == 14
    assert seen["config"].limit.time == 1.0


def test_api_rejects_multiple_search_limits():
    request = AnalyzeRequest(pgn="1. e4 *", depth=12, nodes=5000)
    try:
        api.analyze(request)
    except HTTPException as error:
        assert error.status_code == 422
    else:
        raise AssertionError("Expected conflicting search limits to be rejected")


def test_api_maps_invalid_pgn_to_bad_request(monkeypatch):
    def fail_analyze(*args, **kwargs):
        raise PGNError("bad PGN")

    monkeypatch.setattr(api, "analyze_pgn", fail_analyze)
    try:
        api.analyze(AnalyzeRequest(pgn="not a game"))
    except HTTPException as error:
        assert error.status_code == 400
        assert error.detail == "bad PGN"
    else:
        raise AssertionError("Expected invalid PGN to be a bad request")


def test_api_explains_when_stockfish_is_missing(monkeypatch):
    def fail_analyze(*args, **kwargs):
        raise EngineNotFoundError("Stockfish unavailable")

    monkeypatch.setattr(api, "analyze_pgn", fail_analyze)
    try:
        api.analyze(AnalyzeRequest(pgn="1. e4 *"))
    except HTTPException as error:
        assert error.status_code == 503
        assert error.detail == "Stockfish unavailable"
    else:
        raise AssertionError("Expected missing engine to return a service error")


def test_board_export_replays_moves_and_includes_annotations():
    exported = api.export_board(api.BoardExportRequest(
        fen=chess.STARTING_FEN,
        moves=["e2e4", "c7c5"],
        comments=["Open with the king pawn. [%clk 0:08:40]", "Sicilian Defense."],
        comments_before=["First move", ""],
    ))

    assert "{ First move } 1. e4 { Open with the king pawn. } 1... c5 { Sicilian Defense. }" in exported["pgn"]
    assert "[%clk" not in exported["pgn"]
    assert exported["fen"] == "rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2"
    with pytest.raises(HTTPException) as error:
        api.export_board(api.BoardExportRequest(fen=chess.STARTING_FEN, moves=["e2e5"]))
    assert error.value.status_code == 400


def _post(app, path, chunks=(), *, content_length=None):
    headers = [(b"content-type", b"application/json")]
    if content_length is not None:
        headers.append((b"content-length", str(content_length).encode()))
    scope = {"type": "http", "method": "POST", "path": path, "headers": headers, "query_string": b""}
    messages = []
    body = iter(chunks)
    remaining = len(chunks)

    async def receive():
        nonlocal remaining
        remaining -= 1
        return {"type": "http.request", "body": next(body), "more_body": remaining > 0}

    async def send(message):
        messages.append(message)

    asyncio.run(app(scope, receive, send))
    return messages[0]["status"], json.loads(messages[-1]["body"])


def test_hosted_app_omits_native_engine_routes():
    hosted = api.create_app(hosted_beta=True)
    paths = ("/api/analyze", "/api/position/evaluate", "/api/position/retry")
    assert all(path in api.app.openapi()["paths"] for path in paths)
    assert all(path not in hosted.openapi()["paths"] for path in paths)
    for path in paths:
        assert _post(hosted, path)[0] == 404


def test_import_body_limit_rejects_declared_and_streamed_sizes():
    hosted = api.create_app(hosted_beta=True)
    path = "/api/review/prepare"
    limit = 2 * 1024 * 1024
    assert _post(hosted, path, content_length=limit + 1)[0] == 413
    assert _post(hosted, path, (b" " * limit, b" "))[0] == 413
    status, payload = _post(hosted, path, (b'{"pgn":"1. e4 *"}',))
    assert status == 200
    assert payload["games"][0]["moves"] == ["e2e4"]


def test_review_completion_allows_engine_data_above_import_body_limit():
    hosted = api.create_app(hosted_beta=True)
    evaluation = {"kind": "cp", "score": 25, "depth": 10, "pv": ["e2e4"]}
    body = json.dumps({
        "pgn": "1. e4 *", "depth": 10, "hash_mb": 64,
        "games": [[{"best": evaluation, "played": evaluation}]],
    }).encode()
    padding = b" " * (2 * 1024 * 1024)
    status, payload = _post(hosted, "/api/review/complete", (padding, body))
    assert status == 200
    assert payload["games"][0]["moves"][0]["played_move"]["uci"] == "e2e4"


def test_pgn_limit_counts_utf8_bytes():
    hosted = api.create_app(hosted_beta=True)
    large_pgn = "1. e4 {" + "é" * 500_000 + "} *"
    body = json.dumps({"pgn": large_pgn}, ensure_ascii=False).encode()
    status, payload = _post(hosted, "/api/review/prepare", (body,))
    assert status == 422
    assert "1 MB" in payload["detail"][0]["msg"]
