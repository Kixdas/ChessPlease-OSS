"""Describe the board evidence behind a Stockfish move grade."""

from __future__ import annotations

from collections.abc import Sequence

import chess
import chess.engine

from chessplease.classification import MoveClassification
from chessplease.positional_explanation import explain_position
from chessplease.scores import centipawn_loss
from chessplease.tactical_explanation import explain_tactics
from chessplease.tactics import Finding

_ERRORS = {"miss", "mistake", "blunder"}


def show_move_comparison(
    board: chess.Board, best: chess.engine.Score, played: chess.engine.Score, label: str,
) -> bool:
    """Skip close alternatives in the opening while retaining real opportunities."""
    return not (
        board.fullmove_number <= 12 and label in {"book", "best", "excellent", "good"}
        and (loss := centipawn_loss(best, played)) is not None and loss < 35
    )


def _alternative(board: chess.Board, best_move: chess.Move, findings: Sequence[Finding]) -> str:
    grounds = explain_position(board, best_move)
    san = board.san(best_move)
    for item in findings:
        if item.action == "missing" and item.evidence["outcome"] == "material_gain":
            return item.explanation
    if grounds and (not grounds.startswith(("Moves the ", "Advances the ")) or
                    " and " in grounds or ", which " in grounds):
        return f"Try {san}. {grounds}"
    return f"Try {san}."


def explain_move(
    board: chess.Board,
    played_move: chess.Move,
    best_move: chess.Move,
    best_score: chess.engine.Score,
    played_score: chess.engine.Score,
    grade: MoveClassification,
    *,
    best_line: list[chess.Move],
    played_line: list[chess.Move],
    findings: Sequence[Finding] = (),
) -> str:
    """Preserve existing wording where it already explains the key point."""
    tactical = explain_tactics(
        board, played_move, best_move, best_score, played_score,
        best_line=best_line, played_line=played_line, label=grade.label,
    )
    primary = next((item for item in findings if item.evidence["outcome"] == "conditional_mate"), None)
    if primary:
        sentence = primary.explanation
        if grade.label in _ERRORS and played_move != best_move:
            return f"{sentence} The opponent can decline the offer. {_alternative(board, best_move, findings)}"
        return sentence

    mating_line = next((item for item in findings
                        if item.concept_id == "forced_mating_combination" and item.action == "threatening"
                        and item.evidence["source"] == "legal_mate_proof"
                        and item.variation and len(item.variation["uci"]) > 1), None)
    harmful = next((item for item in findings if item.concept_id == "hanging_piece"
                    and item.evidence["outcome"] in {"material_loss", "material_gain"}
                    and item.action in {"missing", "threatening"}), None)
    back_rank = next((item for item in findings
                       if item.concept_id == "back_rank_weakness" and item.action == "executing"), None)
    if mating_line or harmful or back_rank or tactical:
        verified = mating_line or harmful or back_rank
        reason = verified.explanation if verified else tactical
        if grade.label in _ERRORS and played_move != best_move and grade.label != "miss":
            reason += " " + _alternative(board, best_move, findings)
        return reason

    # Geometry by itself explains pressure, never a guaranteed win.
    meaningful = next((item for item in findings if item.action != "missing" and (
        item.evidence["outcome"] != "pattern" or item.concept_id == "absolute_pin"
        or any(piece["role"] == "behind" and piece["piece"] in {"queen", "rook"} for piece in item.pieces)
    )), None)
    if meaningful and grade.label not in _ERRORS:
        if grade.label == "great" and meaningful.evidence["outcome"] in {"pattern", "pressure", "check"}:
            return f"{meaningful.explanation} {grade.reason}"
        return meaningful.explanation

    positional = explain_position(board, played_move)
    loss = centipawn_loss(best_score, played_score) or 0
    inaccurate = grade.label in _ERRORS or grade.label == "good" and loss >= 35
    if inaccurate and played_move != best_move:
        if grade.label in _ERRORS and len(played_line) >= 2 and played_line[0] == played_move:
            reply_board = board.copy(stack=False)
            reply_board.push(played_move)
            reply = played_line[1]
            if reply in reply_board.legal_moves:
                result = explain_position(reply_board, reply)
                if result:
                    color = "White" if reply_board.turn else "Black"
                    return f"{color} can reply with {reply_board.san(reply)}. {result} {_alternative(board, best_move, findings)}"
        reason = positional or grade.reason
        return f"{reason} {_alternative(board, best_move, findings)}"

    if grade.label in {"great", "brilliant"}:
        return f"{grade.reason} {positional}" if positional else grade.reason
    return positional or grade.reason
