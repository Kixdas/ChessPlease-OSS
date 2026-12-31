import chess
import pytest
from fastapi import HTTPException

from chessplease.api import PositionRequest, get_position


def test_live_position_returns_legal_replies_and_last_move():
    result = get_position(PositionRequest(fen=chess.STARTING_FEN, moves=["e2e4"]))

    assert result["color"] == "black"
    assert "e7e5" in result["legal_moves"]
    assert "e4e5" not in result["legal_moves"]
    assert result["last_move"]["san"] == "e4"


def test_live_position_rejects_illegal_moves():
    with pytest.raises(HTTPException) as error:
        get_position(PositionRequest(fen=chess.STARTING_FEN, moves=["e2e5"]))
    assert error.value.status_code == 400


def test_live_position_stops_at_checkmate():
    result = get_position(PositionRequest(
        fen=chess.STARTING_FEN,
        moves=["f2f3", "e7e5", "g2g4", "d8h4"],
    ))

    assert result["legal_moves"] == []
    assert result["outcome"] == {"result": "0-1", "reason": "checkmate"}


def _set_test_engine(monkeypatch, engine):
    from contextlib import nullcontext
    from types import SimpleNamespace

    import chessplease.position as position

    monkeypatch.setattr(
        position, "StockfishSession",
        lambda config: nullcontext(SimpleNamespace(engine=engine)),
    )
    return position


def test_evaluation_ranks_three_distinct_legal_lines_and_keeps_top_fields(monkeypatch):
    from chessplease.config import AnalysisConfig

    class Engine:
        def analyse(self, board, limit, *, game, multipv):
            assert multipv == 3
            assert limit.depth == 14 and limit.time == 0.25

            def line(score, *uci, depth=9):
                return {
                    "score": chess.engine.PovScore(chess.engine.Cp(score), chess.WHITE),
                    "depth": depth,
                    "pv": [chess.Move.from_uci(move) for move in uci],
                }

            return [
                line(-34, "c7c5", "g1f3", depth=10),
                line(-34, "c7c5"),
                line(-20, "e7e5", "g1f3"),
                line(-10, "e7e6", "d2d4"),
            ]

    position = _set_test_engine(monkeypatch, Engine())
    board = position.load_position(chess.STARTING_FEN, ["e2e4"])
    payload = position.evaluate_position(board, AnalysisConfig(), classify_last=False)

    assert payload["color"] == "black"
    assert [line["san"] for line in payload["lines"]] == [
        ["c5", "Nf3"], ["e5", "Nf3"], ["e6", "d4"],
    ]
    assert [line["evaluation"]["centipawns"] for line in payload["lines"]] == [34, 20, 10]
    assert payload["lines"][0]["uci"] == ["c7c5", "g1f3"]
    assert payload["line"] == {"san": ["c5", "Nf3"], "uci": ["c7c5", "g1f3"]}
    assert payload["evaluation"] == payload["lines"][0]["evaluation"]
    assert payload["depth"] == 10


def test_evaluation_searches_only_available_moves(monkeypatch):
    from chessplease.config import AnalysisConfig

    class Engine:
        def analyse(self, board, limit, *, game, multipv):
            assert multipv == 1
            return [{
                "score": chess.engine.PovScore(chess.engine.Cp(-400), chess.WHITE),
                "pv": [chess.Move.from_uci("h1g1")],
            }]

    position = _set_test_engine(monkeypatch, Engine())
    board = position.load_position("7r/8/8/8/8/5k2/8/7K w - - 0 1", [])
    payload = position.evaluate_position(board, AnalysisConfig(), classify_last=False)

    assert len(payload["lines"]) == 1
    assert payload["lines"][0]["san"] == ["Kg1"]


def test_evaluation_reports_terminal_score_and_no_lines(monkeypatch):
    from chessplease.config import AnalysisConfig

    position = _set_test_engine(monkeypatch, object())
    board = position.load_position(chess.STARTING_FEN, ["f2f3", "e7e5", "g2g4", "d8h4"])
    payload = position.evaluate_position(board, AnalysisConfig(), classify_last=False)

    assert payload["lines"] == []
    assert payload["line"] == {"san": [], "uci": []}
    assert payload["evaluation"]["display"] == "-#0"
    assert payload["depth"] is None
