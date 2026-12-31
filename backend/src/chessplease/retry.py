"""Grade a training attempt against a fresh, bounded engine search."""

from __future__ import annotations

import chess
import chess.engine

from chessplease.analyzer import _score_from_info, best_lines
from chessplease.config import AnalysisConfig
from chessplease.engine import StockfishSession
from chessplease.errors import AnalysisError
from chessplease.scores import serialize_score
from chessplease.tactical_geometry import hangs_piece


def sufficient_attempt(best: chess.engine.Score, attempt: chess.engine.Score) -> bool:
    if attempt >= best:
        return True
    if best.is_mate():
        return best > chess.engine.Cp(0) and (
            attempt.is_mate() and attempt > chess.engine.Cp(0)
            or attempt >= chess.engine.Cp(600 if (best.mate() or 0) <= 3 else 500)
        )
    if attempt.is_mate():
        return False
    if best >= chess.engine.Cp(500) and attempt >= chess.engine.Cp(500):
        return True
    return best.score() - attempt.score() <= 90 and (
        not (best >= chess.engine.Cp(100) and attempt < chess.engine.Cp(0))
    )


def grade_attempt(
    board: chess.Board, attempt: chess.Move, config: AnalysisConfig, *,
    engine: chess.engine.SimpleEngine | None = None, avoid_hanging: bool = False,
) -> dict[str, object]:
    if board.is_game_over() or attempt not in board.legal_moves:
        raise ValueError("That move is not legal in this position.")

    def compute(active_engine: chess.engine.SimpleEngine) -> dict[str, object]:
        limit = chess.engine.Limit(depth=config.depth, time=0.55)
        token = object()
        candidates = best_lines(board, active_engine, limit, token, count=min(3, board.legal_moves.count()))
        valid = [line for line in candidates if line.get("pv")
                 and line["pv"][0] in board.legal_moves and "score" in line]
        if not valid:
            raise AnalysisError("Stockfish did not return a scored legal move for the exercise.")
        best = _score_from_info(valid[0], board.turn)
        info = next((line for line in valid if line["pv"][0] == attempt), None)
        if info is None:
            try:
                info = active_engine.analyse(board, limit, game=token, root_moves=[attempt])
            except (chess.engine.EngineError, TimeoutError) as error:
                raise AnalysisError(f"Could not evaluate that attempt: {error}") from error
        score = _score_from_info(info, board.turn)
        hanging = avoid_hanging and hangs_piece(board, info.get("pv", []))
        accepted = sufficient_attempt(best, score) and (not hanging or attempt == valid[0]["pv"][0])
        if accepted:
            feedback = "Good find. That move is strong enough."
        elif hanging:
            feedback = "That move still leaves a piece hanging. Try another move."
        elif score.is_mate() and score < chess.engine.Cp(0):
            feedback = "That move lets the opponent force mate. Try another move."
        elif best.is_mate() and best > chess.engine.Cp(0):
            feedback = "There is a forced mate here. Try a different move."
        else:
            feedback = "There is a stronger move in this position. Try again, or reveal it."
        return {"accepted": accepted, "san": board.san(attempt), "feedback": feedback,
                "evaluation": serialize_score(score)}

    if engine is not None:
        return compute(engine)
    with StockfishSession(config) as session:
        assert session.engine is not None
        return compute(session.engine)
