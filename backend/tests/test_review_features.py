import chess
import chess.engine
import pytest
from fastapi import HTTPException

from chessplease.api import PositionRequest, RetryRequest, get_position, retry_move
from chessplease.config import AnalysisConfig
from chessplease.errors import PGNError
from chessplease.move_explanation import show_move_comparison
from chessplease.pgn import parse_pgn
from chessplease.retry import grade_attempt, sufficient_attempt


@pytest.mark.parametrize("fen,detail", [
    ("not a fen", "six fields"),
    ("8/8/8/8/8/8/8/7k w - - 0 1", "White king is missing"),
    ("4k3/8/8/8/8/8/8/4K3 w K - 0 1", "castling rights"),
])
def test_bad_fen_explains_the_problem(fen, detail):
    with pytest.raises(HTTPException) as error:
        get_position(PositionRequest(fen=fen))
    assert error.value.status_code == 400
    assert detail in error.value.detail


def test_standalone_position_does_not_invent_moves_or_game_history():
    fen = "4k3/3q4/8/3N4/8/8/8/4K3 w - - 0 40"
    position = get_position(PositionRequest(fen=fen))
    assert position["fen"] == fen
    assert position["last_move"] is None
    assert "Nf6" not in position["legal_moves"]
    assert "d5f6" in position["legal_moves"]
    assert "games" not in position and "headers" not in position


@pytest.mark.parametrize("text", ["just arbitrary text", "1. e4 nonsense e5 *", "1. e4 (1. d4 *", "1. e4 e5 2. -- *"])
def test_pgn_rejects_malformed_or_non_game_text(text):
    with pytest.raises(PGNError):
        parse_pgn(text)


def test_pgn_still_accepts_comments_nags_and_variations():
    results = parse_pgn('[Event "Test"]\n\n1.e4 {something off-board} (1. d4 d5) e5 $5 2.Nf3!? Nc6 *')
    assert [move.uci() for move in results[0].mainline_moves()] == ["e2e4", "e7e5", "g1f3", "b8c6"]


def test_opening_comparison_keeps_real_inaccuracies_and_mates():
    cp = chess.engine.Cp
    board = chess.Board()
    assert not show_move_comparison(board, cp(30), cp(7), "good")
    assert show_move_comparison(board, cp(30), cp(-12), "good")
    assert show_move_comparison(board, cp(30), cp(7), "mistake")
    assert show_move_comparison(board, chess.engine.Mate(1), cp(10), "miss")


def test_retry_accepts_near_equal_alternatives_without_spoiling_best_move():
    class Engine:
        def analyse(self, board, limit, *, game, multipv):
            assert multipv == 3 and limit.time < 1
            return [
                {"score": chess.engine.PovScore(chess.engine.Cp(110), chess.WHITE), "pv": [board.parse_san("e4")]},
                {"score": chess.engine.PovScore(chess.engine.Cp(80), chess.WHITE), "pv": [board.parse_san("d4")]},
                {"score": chess.engine.PovScore(chess.engine.Cp(-60), chess.WHITE), "pv": [board.parse_san("f3")]},
            ]

    board = chess.Board()
    result = grade_attempt(board, board.parse_san("d4"), AnalysisConfig(), engine=Engine())
    assert result["accepted"] and result["san"] == "d4"
    failed = grade_attempt(board, board.parse_san("f3"), AnalysisConfig(), engine=Engine())
    assert not failed["accepted"]
    assert "e4" not in failed["feedback"] and "best_move" not in failed
    assert board.fen() == chess.STARTING_FEN


def test_retry_keeps_forced_mate_requirement_and_rejects_illegal_moves():
    assert sufficient_attempt(chess.engine.Mate(1), chess.engine.Mate(2))
    assert not sufficient_attempt(chess.engine.Mate(1), chess.engine.Cp(500))
    with pytest.raises(HTTPException) as error:
        retry_move(RetryRequest(fen=chess.STARTING_FEN, attempt="e2e5"))
    assert error.value.status_code == 400
