import chess
import pytest

from chessplease.scoresheet import missing_move_candidates, scoresheet_position


def test_recovers_a_unique_move_from_later_captures_without_changing_the_board():
    board = chess.Board()
    matches = missing_move_candidates(board, "1...d5 2. exd5 Qxd5 3.Nc3")
    assert [match["san"] for match in matches] == ["e4"]
    assert [move["san"] for move in matches[0]["continuation"]] == ["d5", "exd5", "Qxd5", "Nc3"]
    assert not board.move_stack


def test_keeps_ambiguous_moves_available_and_rejects_an_impossible_line():
    board = chess.Board()
    matches = missing_move_candidates(board, "d5")
    assert {"e4", "d4"} <= {match["san"] for match in matches}
    assert missing_move_candidates(board, "d5#") == []
    assert missing_move_candidates(board, "d5 Nxg7") == []
    assert missing_move_candidates(board, "d5 Nxf3") == []


def test_numbering_and_null_moves_are_rejected():
    board = chess.Board()
    with pytest.raises(ValueError, match="first written move"):
        missing_move_candidates(board, "2...d5")
    with pytest.raises(ValueError, match="legal move"):
        scoresheet_position(board, "--")


def test_typed_line_uses_canonical_san_and_supports_move_numbers():
    board = chess.Board()
    line = scoresheet_position(board, "1. e4! e5 2.Nf3 Nc6")
    assert line == [
        {"uci": "e2e4", "san": "e4"}, {"uci": "e7e5", "san": "e5"},
        {"uci": "g1f3", "san": "Nf3"}, {"uci": "b8c6", "san": "Nc6"},
    ]


def test_replacing_a_move_preserves_the_legal_suffix_and_rejects_an_illegal_one():
    from fastapi import HTTPException
    from chessplease.api import EditLineRequest, edit_line

    request = EditLineRequest(fen=chess.STARTING_FEN, replacement="d4", following=["e7e5", "g1f3"])
    assert edit_line(request)["moves"] == ["d2d4", "e7e5", "g1f3"]
    with pytest.raises(HTTPException) as invalid:
        edit_line(request.model_copy(update={"replacement": "Nh3", "following": ["e7e5", "g1f3"]}))
    assert invalid.value.status_code == 400
    assert "g1f3" in invalid.value.detail
