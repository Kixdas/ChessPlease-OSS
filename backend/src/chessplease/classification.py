"""Move labels based on Stockfish scores and short, replayed continuations."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

import chess
import chess.engine

from chessplease.scores import teachable_mate_miss

_PIECE_VALUES = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9}
_BALANCED = chess.engine.Cp(0)
# Compare near-best scores across independently searched root moves.
_NEAR_BEST_CP = 25
_MISTAKE_CP = 90
_BLUNDER_CP = 235
_CLEAR_EDGE_CP = 150


@dataclass(frozen=True, slots=True)
class MoveClassification:
    label: str
    reason: str

    def as_json(self) -> dict[str, str]:
        return {"label": self.label, "reason": self.reason}


@dataclass(frozen=True, slots=True)
class _Material:
    change: int = 0
    largest_piece_lost: chess.PieceType | None = None
    offered_piece: chess.PieceType | None = None
    plies: int = 0
    initial_balance: int = 0


def _winning_mate(score: chess.engine.Score) -> bool:
    return score.is_mate() and score > _BALANCED


def _losing_mate(score: chess.engine.Score) -> bool:
    return score.is_mate() and score < _BALANCED


def _at_least(score: chess.engine.Score, centipawns: int) -> bool:
    return score >= chess.engine.Cp(centipawns)


def _material_balance(board: chess.Board, mover: chess.Color) -> int:
    return sum(
        value * (
            len(board.pieces(piece_type, mover))
            - len(board.pieces(piece_type, not mover))
        )
        for piece_type, value in _PIECE_VALUES.items()
    )


def _captured_piece(board: chess.Board, move: chess.Move) -> chess.PieceType | None:
    if board.is_en_passant(move):
        return chess.PAWN
    if board.is_capture(move):
        return board.piece_type_at(move.to_square)
    return None


def _read_material(
    board: chess.Board,
    played_move: chess.Move,
    played_line: Sequence[chess.Move],
) -> _Material:
    """Inspect a short line, including the mover’s third possible reply."""
    if not played_line or played_line[0] != played_move:
        return _Material()

    mover = board.turn
    reply_side = not mover
    initial_balance = _material_balance(board, mover)
    replay = board.copy(stack=False)
    largest_piece_lost = None
    offered_piece = None
    plies = 0
    change = 0
    for index, move in enumerate(played_line[:7]):
        if move not in replay.legal_moves:
            break
        victim = _captured_piece(replay, move)
        if replay.turn == reply_side and victim is not None:
            if largest_piece_lost is None or _PIECE_VALUES[victim] > _PIECE_VALUES[largest_piece_lost]:
                largest_piece_lost = victim
        replay.push(move)
        change = _material_balance(replay, mover) - initial_balance
        plies += 1
        if index == 1 and victim in _PIECE_VALUES and _PIECE_VALUES[victim] >= 3 and change <= -2:
            moved_into_capture = move.to_square == played_move.to_square
            exposed_to_capture = move.from_square not in board.attackers(reply_side, move.to_square)
            # A legal take-back that restores the balance makes this a trade,
            # even if the engine chooses an intermediate check instead.
            can_trade = False
            for reply in replay.generate_legal_captures(to_mask=chess.BB_SQUARES[move.to_square]):
                replay.push(reply)
                can_trade = _material_balance(replay, mover) >= initial_balance
                replay.pop()
                if can_trade:
                    break
            if (moved_into_capture or exposed_to_capture) and not can_trade:
                offered_piece = victim
    return _Material(change, largest_piece_lost, offered_piece, plies, initial_balance)


def _score_loss(best: chess.engine.Score, played: chess.engine.Score) -> int | None:
    best_cp = best.score()
    played_cp = played.score()
    if best_cp is None or played_cp is None:
        return None
    return max(0, best_cp - played_cp)


def _near_best(best: chess.engine.Score, played: chess.engine.Score, loss: int | None) -> bool:
    if loss is not None:
        return loss <= _NEAR_BEST_CP
    if played >= best:
        return True
    if _winning_mate(best) and _winning_mate(played):
        # Do not penalize a one-move discrepancy across separate searches.
        return played.mate() <= best.mate() + 1
    return False


def _only_good_move(played: chess.engine.Score, second: chess.engine.Score) -> bool:
    if _winning_mate(played) and not _winning_mate(second):
        return True
    if _losing_mate(second) and not _losing_mate(played):
        return True
    if played.score() is None or second.score() is None:
        return False
    gap = played.score() - second.score()
    holds_position = _at_least(played, -35) and second <= chess.engine.Cp(-100)
    keeps_advantage = _at_least(played, _CLEAR_EDGE_CP) and second <= chess.engine.Cp(40)
    return gap >= 110 and (holds_position or keeps_advantage)


def _sacrifice_evidence(
    material: _Material,
    played_score: chess.engine.Score,
) -> str | None:
    if material.offered_piece is None:
        return None
    piece = chess.piece_name(material.offered_piece)
    if _winning_mate(played_score):
        return f"Stockfish’s line gives up a {piece} and forces mate."
    if material.plies >= 5 and material.change >= 1 and _at_least(played_score, 90):
        return f"Stockfish’s line gives up a {piece} and gains more material than it gives up."
    # A pre-existing material lead alone does not establish positional compensation.
    if (material.plies >= 5 and material.change <= -2
            and material.initial_balance + material.change <= 0
            and _at_least(played_score, 100)):
        return f"Stockfish still finds an advantage after giving up a {piece}."
    return None


def _errors(
    best_score: chess.engine.Score,
    played_score: chess.engine.Score,
    loss: int | None,
    material: _Material,
    best_material: _Material,
    best_move_name: str,
    best_capture: chess.PieceType | None,
) -> MoveClassification | None:
    if _losing_mate(played_score) and not _losing_mate(best_score):
        return MoveClassification("blunder", "This move allows a forced mate that could be avoided.")
    if teachable_mate_miss(best_score, played_score):
        return MoveClassification("miss", "Stockfish found a forced mate that this move missed.")
    if _at_least(played_score, 600) and material.change > -5:
        return None
    if loss is None:
        if (_winning_mate(best_score) and not _winning_mate(played_score)
                and material.change <= -5 and material.largest_piece_lost in {chess.ROOK, chess.QUEEN}):
            return MoveClassification("blunder", "The engine line gives away at least a rook instead of forcing mate.")
        if _winning_mate(best_score) and played_score <= chess.engine.Cp(-150):
            return MoveClassification("blunder", "This move gives up a winning position.")
        return None

    if loss >= 130 and material.change <= -4 and material.largest_piece_lost in {chess.ROOK, chess.QUEEN}:
        piece = chess.piece_name(material.largest_piece_lost)
        return MoveClassification("blunder", f"Stockfish’s line shows the loss of a {piece} without enough compensation.")
    # A substantial gain in the best line can explain the score gap. A pawn
    # changing hands later in a line that still holds the position does not
    # turn a missed major piece capture into a blunder.
    if (
        loss >= _MISTAKE_CP
        and _at_least(best_score, _CLEAR_EDGE_CP)
        and material.plies >= 2
        and best_material.plies >= 2
        and best_material.change > max(0, material.change)
    ):
        holds_material = material.change >= 0
        loses_only_a_pawn_but_holds = material.change == -1 and _at_least(played_score, -55)
        if (
            best_capture in {chess.ROOK, chess.QUEEN}
            and best_material.change >= _PIECE_VALUES[best_capture] - 1
            and (holds_material or loses_only_a_pawn_but_holds)
        ):
            piece = chess.piece_name(best_capture)
            return MoveClassification("miss", f"Stockfish found a chance to win the {piece} with {best_move_name}.")
        if material.change >= 0 and _at_least(played_score, -55):
            return MoveClassification("miss", f"Stockfish found a chance to win material with {best_move_name}.")
    if loss >= 65 and material.change < 0 and material.largest_piece_lost is not None:
        piece = chess.piece_name(material.largest_piece_lost)
        if material.change <= -3 and material.largest_piece_lost in {chess.KNIGHT, chess.BISHOP}:
            return MoveClassification("mistake", f"Stockfish’s line shows the loss of a {piece} without enough compensation.")
        if material.change <= -1 and loss < _BLUNDER_CP:
            return MoveClassification("mistake", "Stockfish’s line shows a net loss of material.")
    if loss >= 100 and _at_least(best_score, _CLEAR_EDGE_CP) and chess.engine.Cp(-55) <= played_score < chess.engine.Cp(100):
        return MoveClassification("miss", "A stronger move would have created a clear advantage.")
    if loss >= _BLUNDER_CP:
        return MoveClassification("blunder", "Stockfish finds a large drop in the evaluation.")
    if loss >= _MISTAKE_CP:
        return MoveClassification("mistake", "Stockfish finds a significant drop in the evaluation.")
    return None


def classify_move(
    board: chess.Board,
    played_move: chess.Move,
    best_move: chess.Move,
    best_score: chess.engine.Score,
    played_score: chess.engine.Score,
    *,
    second_score: chess.engine.Score | None = None,
    played_line: Sequence[chess.Move] = (),
    best_line: Sequence[chess.Move] = (),
    is_book: bool = False,
    opponent_mistake: bool = False,
) -> MoveClassification:
    """Give one heuristic label. Every score must be from the mover’s view.

    A book match cannot override a tactical error. Brilliant needs evidence in
    Stockfish’s actual played line. Great needs a second candidate or a known
    error by the previous mover. Otherwise proximity to the best score decides.
    """
    loss = _score_loss(best_score, played_score)
    material = _read_material(board, played_move, played_line)
    best_material = _read_material(board, best_move, best_line) if played_move != best_move else material
    error = _errors(
        best_score, played_score, loss, material, best_material,
        board.san(best_move), _captured_piece(board, best_move),
    )
    if error is not None:
        return error
    if is_book:
        return MoveClassification("book", "This move is recorded in the opening book.")

    near_best = played_move == best_move or _near_best(best_score, played_score, loss)
    if near_best:
        # A second easy win, a forced reply or an already overwhelming material
        # lead makes an ordinary conversion a poor candidate for a special grade.
        routine_win = second_score is not None and _at_least(second_score, 350)
        surplus = material.initial_balance >= 5 and not _winning_mate(played_score)
        sacrifice = None
        if not routine_win and not surplus and material.offered_piece and board.legal_moves.count() > 1:
            sacrifice = _sacrifice_evidence(material, played_score)
        if sacrifice:
            return MoveClassification("brilliant", sacrifice)
        if (
            played_move == best_move
            and second_score is not None
            and _only_good_move(played_score, second_score)
        ):
            return MoveClassification("great", "Stockfish found only one move that keeps this result.")
        if opponent_mistake and (_winning_mate(played_score) or _at_least(played_score, _CLEAR_EDGE_CP)):
            return MoveClassification("great", "This move takes advantage of the opponent’s error.")
    if played_move == best_move:
        return MoveClassification("best", "Stockfish ranked this move first.")
    if near_best:
        return MoveClassification("excellent", "This move scores very close to Stockfish’s first choice.")
    if _winning_mate(played_score):
        return MoveClassification("good", "This move keeps a forced mate available.")
    if played_score >= chess.engine.Cp(600) or (_winning_mate(best_score) and played_score >= chess.engine.Cp(500)):
        return MoveClassification("excellent", "This move keeps a decisive advantage.")
    return MoveClassification("good", "Stockfish found a stronger option.")
