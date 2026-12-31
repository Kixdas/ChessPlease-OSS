"""Describe verified tactical consequences of a move in plain language."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

import chess
import chess.engine

_VALUE = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9}
_NEUTRAL = chess.engine.Cp(0)


@dataclass(frozen=True, slots=True)
class _Capture:
    side: chess.Color
    piece: chess.Piece
    square: chess.Square
    notation: str


def _color(color: chess.Color) -> str:
    return "White" if color == chess.WHITE else "Black"


def _notation(board: chess.Board, move: chess.Move) -> str:
    dots = "." if board.turn == chess.WHITE else "..."
    return f"{board.fullmove_number}{dots} {board.san(move)}"


def _later(board: chess.Board, move: chess.Move) -> chess.Board:
    result = board.copy(stack=False)
    result.push(move)
    return result


def _line_start(board: chess.Board, moves: Sequence[chess.Move], steps: int = 3) -> str:
    replay = board.copy(stack=False)
    notation = []
    for move in moves[:steps]:
        if not replay.is_legal(move):
            break
        notation.append(_notation(replay, move))
        replay.push(move)
    return " ".join(notation)


def _line_material(
    board: chess.Board, moves: Sequence[chess.Move]
) -> tuple[list[_Capture], int]:
    """Read captures and net material along a short engine continuation."""
    captures = []
    balance = 0
    replay = board.copy(stack=False)
    for move in moves[:7]:
        if not replay.is_legal(move):
            break
        sign = 1 if replay.turn == board.turn else -1
        if replay.is_capture(move):
            square = move.to_square
            if replay.is_en_passant(move):
                square += -8 if replay.turn == chess.WHITE else 8
            victim = replay.piece_at(square)
            if victim and victim.piece_type in _VALUE:
                captures.append(_Capture(replay.turn, victim, square, _notation(replay, move)))
                balance += sign * _VALUE[victim.piece_type]
        if move.promotion:
            balance += sign * (_VALUE[move.promotion] - _VALUE[chess.PAWN])
        replay.push(move)
    return captures, balance


def _mate_support(board: chess.Board, move: chess.Move) -> str:
    """Give a concrete reason when a defended checking piece is beside the king."""
    final = _later(board, move)
    king = final.king(final.turn)
    checker = final.piece_at(move.to_square)
    if king is None or checker is None or checker.color != board.turn:
        return ""
    if move.to_square not in final.checkers() or king not in chess.SquareSet(chess.BB_KING_ATTACKS[move.to_square]):
        return ""
    defenders = final.attackers(board.turn, move.to_square)
    for square in defenders:
        defender = final.piece_at(square)
        if defender:
            return (
                f" The {chess.piece_name(defender.piece_type)}"
                f" on {chess.square_name(square)} protects the {chess.piece_name(checker.piece_type)}"
                f" on {chess.square_name(move.to_square)}, so the king cannot take it."
            )
    return ""


def _mate_in_one(board: chess.Board, preferred: chess.Move | None = None) -> chess.Move | None:
    if preferred and board.is_legal(preferred) and _later(board, preferred).is_checkmate():
        return preferred
    for move in board.legal_moves:
        if _later(board, move).is_checkmate():
            return move
    return None


def _mate_explanation(
    board: chess.Board,
    played_move: chess.Move,
    best_move: chess.Move,
    best_score: chess.engine.Score,
    played_score: chess.engine.Score,
    best_line: Sequence[chess.Move],
    played_line: Sequence[chess.Move],
    label: str,
) -> str | None:
    after = _later(board, played_move)
    if after.is_checkmate():
        return _notation(board, played_move) + " gives checkmate." + _mate_support(board, played_move)

    played_mate = played_score.mate()
    best_mate = best_score.mate()
    if played_mate is not None and played_score < _NEUTRAL:
        mate = _mate_in_one(after, played_line[1] if len(played_line) > 1 else None)
        opponent = _color(after.turn)
        if mate:
            if best_score.is_mate() and best_score < _NEUTRAL:
                statement = f"{opponent} can still checkmate with {_notation(after, mate)}."
            else:
                statement = (
                    f"{_notation(board, played_move)} allows {opponent} to checkmate with "
                    f"{_notation(after, mate)}."
                )
            return statement + _mate_support(after, mate)
        prefix = _line_start(board, played_line)
        statement = f"{opponent} can force checkmate in {abs(played_mate)} moves."
        return statement + (f" One line starts with {prefix}." if prefix else "")

    if best_mate is not None and best_score > _NEUTRAL and (played_mate is None or played_score <= _NEUTRAL):
        best_notation = _notation(board, best_move)
        if _later(board, best_move).is_checkmate():
            return f"You had mate in one with {best_notation}." + _mate_support(board, best_move)
        prefix = _line_start(board, best_line)
        if len(best_line) >= 2 and prefix:
            return f"You had a forced mate in {best_mate}. One line starts with {prefix}."
        return f"You had a forced mate in {best_mate} starting with {best_notation}."

    if played_mate is not None and played_score > _NEUTRAL:
        prefix = _line_start(board, played_line)
        statement = f"{_notation(board, played_move)} forces mate in {played_mate}."
        if label == "brilliant":
            captures, _ = _line_material(board, played_line[:2])
            offered = next((entry for entry in captures if entry.side != board.turn), None)
            if offered:
                piece = chess.piece_name(offered.piece.piece_type)
                statement = f"You can give up your {piece} and still force mate in {played_mate}."
        return statement + (f" One line starts with {prefix}." if len(played_line) >= 2 and prefix else "")

    return None


def _material_explanation(
    board: chess.Board,
    played_move: chess.Move,
    best_move: chess.Move,
    best_line: Sequence[chess.Move],
    played_line: Sequence[chess.Move],
    label: str,
) -> str | None:
    if label not in {"miss", "mistake", "blunder", "brilliant"}:
        return None
    played_captures, played_balance = _line_material(board, played_line)
    if label == "miss" and best_move != played_move:
        best_captures, best_balance = _line_material(board, best_line or (best_move,))
        wins = [entry for entry in best_captures if entry.side == board.turn]
        if wins and best_balance >= 1 and best_balance > played_balance:
            capture = max(wins, key=lambda entry: _VALUE[entry.piece.piece_type])
            piece = chess.piece_name(capture.piece.piece_type)
            square = chess.square_name(capture.square)
            side = _color(capture.piece.color)
            if capture.notation == _notation(board, best_move):
                return f"You could have taken {side}’s {piece} on {square} with {capture.notation}."
            return f"Start with {board.san(best_move)}. One line wins the {piece} on {square}."

    lost = [entry for entry in played_captures if entry.side != board.turn]
    if lost:
        capture = lost[0] if label == "brilliant" else max(
            lost, key=lambda entry: _VALUE[entry.piece.piece_type],
        )
        piece = chess.piece_name(capture.piece.piece_type)
        square = chess.square_name(capture.square)
        if label in {"mistake", "blunder"} and played_balance <= -1:
            after = _later(board, played_move)
            reply = played_line[1] if len(played_line) > 1 else None
            if reply and after.is_legal(reply):
                if capture.notation == _notation(after, reply):
                    return f"{_color(after.turn)} can take your {piece} on {square} with {after.san(reply)}."
                return f"{_color(after.turn)} can start with {after.san(reply)} and later take your {piece} on {square}."
        if label == "brilliant":
            outcome = (
                "win back more material than you gave up"
                if played_balance > 0 else "still have the advantage"
            )
            return f"If {capture.notation} takes your {piece} on {square}, you can {outcome}."

    return None


def _mate_threat(board: chess.Board, played_move: chess.Move) -> str | None:
    """Confirm a new mate in one exists after at least one legal reply."""
    after = _later(board, played_move)
    if after.is_check() or after.is_game_over():
        return None

    # Passing is only a probe. Every resulting threat must work after a real reply.
    probe = _later(after, chess.Move.null())
    for mate in probe.legal_moves:
        if not _later(probe, mate).is_checkmate():
            continue
        if board.is_legal(mate) and _later(board, mate).is_checkmate():
            continue
        for reply in after.legal_moves:
            next_turn = _later(after, reply)
            if next_turn.is_legal(mate) and _later(next_turn, mate).is_checkmate():
                opponent = _color(after.turn)
                statement = f"This threatens checkmate with {next_turn.san(mate)} if {opponent} ignores it."
                if board.piece_type_at(played_move.from_square) == chess.QUEEN and board.fullmove_number <= 8:
                    return f"This brings the queen out early and threatens checkmate with {next_turn.san(mate)} if {opponent} ignores it."
                return statement
    return None


def explain_tactics(
    board: chess.Board,
    played_move: chess.Move,
    best_move: chess.Move,
    best_score: chess.engine.Score,
    played_score: chess.engine.Score,
    *,
    best_line: Sequence[chess.Move] = (),
    played_line: Sequence[chess.Move] = (),
    label: str = "",
) -> str | None:
    """Explain an observable tactic, or defer to the positional explanation."""
    mate = _mate_explanation(
        board, played_move, best_move, best_score, played_score, best_line, played_line, label,
    )
    if mate:
        return mate
    material = _material_explanation(board, played_move, best_move, best_line, played_line, label)
    if material:
        return material
    if label in {"book", "good", "excellent", "best", "great"}:
        return _mate_threat(board, played_move)
    return None
