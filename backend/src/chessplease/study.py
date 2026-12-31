"""Repertoire recall and endgame challenge results, separate from lesson checkpoints."""

from functools import cache
import json
from pathlib import Path

from chessplease.position import load_position

INTERVALS = (1, 3, 7, 14, 30)


@cache
def study_units():
    units = json.loads(Path(__file__).with_name("static").joinpath("study-courses.json").read_text())
    return {unit["key"]: unit for unit in units}


def verify_result(unit, moves, assisted):
    """Return the first missed ply or -1 for a successful unassisted session."""
    if unit.get("warning"):
        raise ValueError("Warning examples cannot be credited as recall.")
    if unit.get("opening"):
        board = load_position(unit["fen"], [])
        line = unit["line"].split()
        for index, uci in enumerate(moves):
            move = board.parse_uci(uci)
            if index >= len(line) or not move or board.san(move) != line[index]:
                raise ValueError("Replay the opening from its starting position.")
            board.push(move)
        if len(moves) == len(line) and not assisted:
            return -1
        if assisted and len(moves) < len(line) and board.fen().split()[1] == unit["side"]:
            return len(moves)
        raise ValueError("Incomplete recall attempt.")
    board = load_position(unit.get("practice", unit["fen"]), moves)
    outcome = board.outcome()
    # The browser ends the game immediately at three repetitions or 100 halfmoves.
    if not assisted and outcome is None and (board.is_repetition() or board.is_fifty_moves()):
        return -1 if unit.get("draw") else 0
    if not outcome or assisted:
        raise ValueError("Finish without hints to earn mastery.")
    won = outcome.winner is None if unit.get("draw") else outcome.winner == (unit["fen"].split()[1] == "w")
    return -1 if won else 0


def schedule(previous, miss, opening, now):
    if not opening:
        return (max(previous["level"] if previous else 0, int(miss < 0)), 0, miss)
    if miss >= 0:
        return (0, now + 600, miss)
    if previous and previous["level"] and previous["due"] > now:
        return (previous["level"], previous["due"], -1)
    level = min(len(INTERVALS), (previous["level"] if previous else 0) + 1)
    return (level, now + 86400 * INTERVALS[level - 1], -1)
