"""Score serialization and centipawn-loss calculations."""

from __future__ import annotations

import chess.engine


def serialize_score(score: chess.engine.Score) -> dict[str, object]:
    """Serialize one score already converted to the mover's point of view."""
    mate_distance = score.mate()
    if mate_distance is not None:
        display = f"#{mate_distance}" if mate_distance >= 0 else f"-#{abs(mate_distance)}"
        return {
            "type": "mate",
            "mate_in": mate_distance,
            "display": display,
        }

    centipawns = score.score()
    assert centipawns is not None  # A non-mate score must have a centipawn value.
    pawns = centipawns / 100
    sign = "+" if centipawns > 0 else ""
    return {
        "type": "cp",
        "centipawns": centipawns,
        "pawns": pawns,
        "display": f"{sign}{pawns:.2f}",
    }


def centipawn_loss(
    best_score: chess.engine.Score,
    played_score: chess.engine.Score,
) -> int | None:
    """Return centipawn loss from the mover's point of view, if comparable."""
    if best_score.mate() is not None or played_score.mate() is not None:
        return None
    best_cp = best_score.score()
    played_cp = played_score.score()
    if best_cp is None or played_cp is None:
        return None
    return max(0, best_cp - played_cp)


def teachable_mate_miss(best: chess.engine.Score, played: chess.engine.Score) -> bool:
    """Keep short, actionable mates. A retained forced win in mate needs no correction."""
    distance = best.mate()
    if distance is None or not 1 <= distance <= 5 or played > chess.engine.Cp(0) and played.is_mate():
        return False
    return played < chess.engine.Cp(600 if distance <= 3 else 500)


def mate_comparison(
    best_score: chess.engine.Score,
    played_score: chess.engine.Score,
) -> tuple[str, int | None]:
    """Describe changes between mate scores without converting mate to cp."""
    best_mate = best_score.mate()
    played_mate = played_score.mate()

    if best_mate is not None and best_mate > 0:
        if played_mate is None or played_mate <= 0:
            return ("winning_mate_lost" if teachable_mate_miss(best_score, played_score)
                    else "long_mate_not_required"), None
        if played_mate == best_mate:
            return "mate_preserved", 0
        if played_mate > best_mate:
            return "mate_slower", played_mate - best_mate
        return "mate_faster", 0
    if played_mate is not None and played_mate < 0:
        return "opponent_forced_mate", None
    if played_mate is not None and played_mate > 0:
        return "played_move_forces_mate", None
    return "not_applicable", None
