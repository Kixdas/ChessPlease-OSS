"""Check a handwritten game against legal moves without engine guesses."""

import re
from dataclasses import dataclass

import chess


_MAX_CONTINUATION = 80
_MOVE_NUMBER = re.compile(r"^(\d{1,4})(\.{3}|\.)(?!\.)(.*)$")
_RESULT = {"1-0", "0-1", "1/2-1/2", "*"}


@dataclass(frozen=True)
class Notation:
    san: str
    number: int | None = None
    color: chess.Color | None = None


def _read_notation(text: str) -> list[Notation]:
    words = text.split()
    if words and words[-1] in _RESULT:
        words.pop()
    entries = []
    pending = None
    for word in words:
        if numbered := _MOVE_NUMBER.fullmatch(word):
            if pending:
                raise ValueError("Enter a move after each move number.")
            number, dots, word = numbered.groups()
            pending = (int(number), dots == ".")
            if not word:
                continue
        if not word or len(word) > 12:
            raise ValueError("Enter ordinary chess notation, such as Nf3 or O-O.")
        entries.append(Notation(word, *pending) if pending else Notation(word))
        pending = None
    if pending:
        raise ValueError("Enter a move after the last move number.")
    if not 1 <= len(entries) <= _MAX_CONTINUATION:
        raise ValueError("Enter 1 to 80 moves after the gap.")
    return entries


def _parse_entry(board: chess.Board, entry: Notation) -> chess.Move:
    if entry.number is not None and (entry.number != board.fullmove_number or entry.color != board.turn):
        raise ValueError("A move number does not line up with the missing move.")
    if board.is_game_over():
        raise ValueError("The game has already ended.")
    san = entry.san.rstrip("!?")
    move = board.parse_san(san)
    if not move:
        raise ValueError("A scoresheet move must be a legal move.")
    if "x" in san and not board.is_capture(move):
        raise ValueError("The capture mark does not match the position.")
    canonical = board.san(move)
    if (san.endswith("#") and not canonical.endswith("#")
            or san.endswith("+") and not canonical.endswith(("+", "#"))):
        raise ValueError("The check or checkmate mark does not match the position.")
    return move


def scoresheet_position(board: chess.Board, notation: str | None) -> list[dict[str, str]]:
    """Append known notation and return the canonical SAN and UCI for the whole game."""
    if notation is not None:
        for entry in _read_notation(notation):
            try:
                board.push(_parse_entry(board, entry))
            except ValueError as error:
                raise ValueError(f"{entry.san} does not fit at {board.fullmove_number}"
                                 f"{'.' if board.turn else '…'} {error}") from error
    line = []
    replay = board.root()
    for move in board.move_stack:
        line.append({"uci": replay.uci(move), "san": replay.san(move)})
        replay.push(move)
    return line


def missing_move_candidates(board: chess.Board, continuation: str) -> list[dict]:
    """Return every legal single-ply repair that fits the entire written continuation."""
    entries = _read_notation(continuation)
    if board.is_game_over():
        raise ValueError("The game has already ended.")
    next_number = board.fullmove_number + int(board.turn == chess.BLACK)
    if entries[0].number is not None and (entries[0].number != next_number or entries[0].color == board.turn):
        raise ValueError("Start with the first written move after the missing move.")
    matches = []
    for candidate in board.legal_moves:
        replay = board.copy()
        missing = replay.san(candidate)
        tail = []
        replay.push(candidate)
        try:
            for entry in entries:
                move = _parse_entry(replay, entry)
                tail.append({"uci": replay.uci(move), "san": replay.san(move)})
                replay.push(move)
        except ValueError:
            continue
        matches.append({"uci": board.uci(candidate), "san": missing, "continuation": tail})
    return sorted(matches, key=lambda match: match["san"])
