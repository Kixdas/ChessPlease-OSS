import json
from pathlib import Path

import chess
import pytest

COURSES = json.loads((Path(__file__).parents[1] / "src/chessplease/static/study-courses.json").read_text())


@pytest.mark.parametrize("unit", COURSES, ids=lambda unit: unit["title"])
def test_walkthrough_is_replayable(unit):
    board = chess.Board(unit["fen"])
    assert board.is_valid()
    if "practice" in unit:
        practice = chess.Board(unit["practice"])
        assert practice.is_valid() and not practice.is_game_over()
    if unit.get("opening"):
        setup = chess.Board()
        for san in unit["setup"].split():
            setup.push_san(san)
        assert setup.fen() == board.fen()
    line = unit["line"].split()
    assert "0" in unit["notes"]
    assert all(0 <= int(index) <= len(line) for index in unit["notes"])
    if "trap" in unit:
        position = board.copy()
        for san in line[:unit["trap"]]:
            position.push_san(san)
        trap = unit.get("trapMove", line[unit["trap"]])
        assert position.san(position.parse_san(trap)) == trap
    for san in line:
        assert not board.is_game_over()
        move = board.parse_san(san)
        assert board.san(move) == san
        board.push(move)
    if unit.get("mate"):
        assert board.is_checkmate()
    if unit.get("draw"):
        assert board.outcome() and board.outcome().winner is None


def test_courses_have_lessons_and_legal_recall_targets():
    from chessplease.lessons import catalog
    from chessplease.study import study_units, verify_result
    assert len(study_units()) == len(COURSES)
    for unit in COURSES:
        assert unit["course"] in catalog()
        if unit.get("opening") and not unit.get("warning"):
            board = chess.Board(unit["fen"])
            moves = [board.push_san(san).uci() for san in unit["line"].split()]
            assert verify_result(unit, moves, False) == -1


def test_spaced_intervals_are_capped_and_early_practice_does_not_inflate_them():
    from chessplease.study import schedule
    assert schedule(None, 3, True, 0) == (0, 600, 3)
    assert schedule(None, -1, True, 0) == (1, 86400, -1)
    first = {"level": 1, "due": 86400}
    assert schedule(first, -1, True, 60) == (1, 86400, -1)
    assert schedule(first, -1, True, 86400) == (2, 4 * 86400, -1)
    assert schedule({"level": 5, "due": 0}, -1, True, 0) == (5, 30 * 86400, -1)
