from __future__ import annotations

import json

import chess
import chess.engine
import pytest

from chessplease.analyzer import analyze_pgn
from chessplease.config import AnalysisConfig
from chessplease.errors import PGNError
from chessplease.pgn import parse_pgn
from chessplease.scores import centipawn_loss, mate_comparison, serialize_score


class FakeEngine:
    """Small deterministic engine double for analyzer behavior tests."""

    def analyse(self, board, limit, *, game=None, root_moves=None, multipv=None):
        if root_moves:
            move = root_moves[0]
            score_cp = 10
            pv = [move]
        else:
            move = chess.Move.from_uci("e2e4") if board.turn == chess.WHITE else chess.Move.from_uci("e7e5")
            score_cp = 40 if board.turn == chess.WHITE else 30
            pv = [move]
        info = {
            "score": chess.engine.PovScore(chess.engine.Cp(score_cp), board.turn),
            "pv": pv,
            "depth": 12,
        }
        return [info] if multipv else info


def test_analysis_config_requires_exactly_one_search_limit():
    with pytest.raises(ValueError, match="exactly one"):
        AnalysisConfig(depth=12, nodes=5000)
    with pytest.raises(ValueError, match="at least 1"):
        AnalysisConfig(depth=0)


def test_pgn_parser_accepts_multiple_games():
    games = parse_pgn("1. e4 *\n\n1. d4 d5 *\n")
    assert len(games) == 2
    assert [len(list(game.mainline_moves())) for game in games] == [1, 2]


def test_pgn_parser_rejects_empty_and_illegal_games():
    with pytest.raises(PGNError, match="empty"):
        parse_pgn("   \n")
    with pytest.raises(PGNError, match="could not be parsed cleanly"):
        parse_pgn("1. e5 *")


def test_centipawn_loss_is_from_the_mover_point_of_view():
    assert centipawn_loss(chess.engine.Cp(45), chess.engine.Cp(-20)) == 65
    assert centipawn_loss(chess.engine.Cp(15), chess.engine.Cp(30)) == 0
    assert centipawn_loss(chess.engine.Mate(2), chess.engine.Cp(20)) is None


def test_mate_scores_are_explicit_and_not_converted_to_centipawns():
    assert serialize_score(chess.engine.Mate(3)) == {
        "type": "mate",
        "mate_in": 3,
        "display": "#3",
    }
    assert mate_comparison(chess.engine.Mate(2), chess.engine.Cp(0)) == (
        "winning_mate_lost",
        None,
    )
    assert mate_comparison(chess.engine.Mate(2), chess.engine.Mate(2)) == (
        "mate_preserved",
        0,
    )


def test_analysis_returns_json_ready_move_details_and_cpl():
    result = analyze_pgn(
        "[Event \"Unit test\"]\n\n1. d4 *\n",
        AnalysisConfig(depth=12),
        engine=FakeEngine(),
    )
    move = result["games"][0]["moves"][0]
    assert move["played_move"] == {"san": "d4", "uci": "d2d4"}
    assert move["best_move"] == {"san": "e4", "uci": "e2e4"}
    assert move["centipawn_loss"] == 30
    assert move["best_evaluation"]["display"] == "+0.40"
    assert move["played_evaluation"]["display"] == "+0.10"
    assert move["principal_variation"]["san"] == ["e4"]
    json.dumps(result)


def test_missed_mate_keeps_the_best_and_played_replay_lines():
    class MissedMateEngine:
        def analyse(self, board, limit, *, game=None, root_moves=None, multipv=None):
            if root_moves:
                assert root_moves == [chess.Move.from_uci("h5e2")]
                line = ["h5e2", "c6d4"]
                score = chess.engine.Cp(-259)
            else:
                line = ["h5f7"]
                score = chess.engine.Mate(1)
            info = {
                "score": chess.engine.PovScore(score, board.turn),
                "pv": [chess.Move.from_uci(uci) for uci in line],
                "depth": 12,
            }
            return [info] if multipv else info

    position = "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4"
    pgn = f'[SetUp "1"]\n[FEN "{position}"]\n\n4. Qe2 *'
    result = analyze_pgn(pgn, AnalysisConfig(depth=12), engine=MissedMateEngine())
    move = result["games"][0]["moves"][0]

    assert move["position_fen"] == position
    assert result["schema_version"] == 3
    assert move["classification"]["label"] == "miss"
    assert "Qxf7#" in move["classification"]["reason"]
    assert move["mate_status"] == "winning_mate_lost"
    assert move["centipawn_loss"] is None
    assert move["best_evaluation"]["mate_in"] == 1
    assert move["principal_variation"] == {"san": ["Qxf7#"], "uci": ["h5f7"]}
    assert move["played_move_variation"] == {
        "san": ["Qe2", "Nd4"],
        "uci": ["h5e2", "c6d4"],
    }
