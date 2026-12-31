"""Per-ply PGN analysis using a UCI chess engine."""

from __future__ import annotations

import chess
import chess.engine
import chess.pgn

from chessplease import __version__
from chessplease.classification import classify_move
from chessplease.coaching import review_coaching
from chessplease.config import AnalysisConfig
from chessplease.engine import StockfishSession
from chessplease.errors import AnalysisError
from chessplease.positional_explanation import explain_position
from chessplease.move_explanation import explain_move, show_move_comparison
from chessplease.opening_book import is_book_move
from chessplease.pgn import parse_pgn, without_clock
from chessplease.scores import centipawn_loss, mate_comparison, serialize_score
from chessplease.tactics import detect_tactics


def _score_from_info(info: chess.engine.InfoDict, color: chess.Color) -> chess.engine.Score:
    pov_score = info.get("score")
    if not isinstance(pov_score, chess.engine.PovScore):
        raise AnalysisError("The chess engine did not return an evaluation score")
    return pov_score.pov(color)


def _format_pv(board: chess.Board, pv: list[chess.Move]) -> tuple[list[str], list[str]]:
    san_moves: list[str] = []
    uci_moves: list[str] = []
    replay = board.copy()
    for move in pv:
        if move not in replay.legal_moves:
            break
        san_moves.append(replay.san(move))
        uci_moves.append(replay.uci(move))
        replay.push(move)
    return san_moves, uci_moves


def best_lines(
    board: chess.Board,
    engine: chess.engine.SimpleEngine,
    limit: chess.engine.Limit,
    game_token: object,
    count: int = 1,
) -> list[chess.engine.InfoDict]:
    """Search the best moves together so their scores use the same limit."""
    try:
        return engine.analyse(board, limit, game=game_token, multipv=count)
    except (chess.engine.EngineError, TimeoutError) as error:
        raise AnalysisError(f"Stockfish could not evaluate the position: {error}") from error


def analyze_move(
    board: chess.Board,
    played_move: chess.Move,
    engine: chess.engine.SimpleEngine,
    limit: chess.engine.Limit,
    game_token: object,
    *,
    opponent_mistake: bool = False,
) -> dict[str, object]:
    """Report Stockfish's comparison and a move label from the same position."""
    lines = best_lines(board, engine, limit, game_token, count=2)
    best_info = lines[0] if lines else {}
    best_pv = best_info.get("pv", [])
    if not best_pv or best_pv[0] not in board.legal_moves:
        raise AnalysisError("Stockfish did not return a legal best move")
    played_info = next((info for info in lines if info.get("pv", [])[:1] == [played_move]), None)
    if played_info is None:
        try:
            played_info = engine.analyse(board, limit, game=game_token, root_moves=[played_move])
        except (chess.engine.EngineError, TimeoutError) as error:
            raise AnalysisError(f"Stockfish could not evaluate the played move: {error}") from error
    return review_move(
        board, played_move, best_info, played_info, lines[1] if len(lines) > 1 else None,
        opponent_mistake=opponent_mistake,
    )


def review_move(
    board: chess.Board,
    played_move: chess.Move,
    best_info: chess.engine.InfoDict,
    played_info: chess.engine.InfoDict,
    second_info: chess.engine.InfoDict | None,
    *,
    opponent_mistake: bool = False,
) -> dict[str, object]:
    """Explain a move using search results for the same root position."""
    mover = board.turn
    best_pv = best_info["pv"]
    best_move = best_pv[0]
    best_score = _score_from_info(best_info, mover)
    second_score = _score_from_info(second_info, mover) if second_info is not None else None
    played_score = _score_from_info(played_info, mover)
    played_pv = played_info.get("pv", [])
    best_pv_san, best_pv_uci = _format_pv(board, best_pv)
    played_pv_san, played_pv_uci = _format_pv(board, played_pv)
    mate_status, mate_distance_loss = mate_comparison(best_score, played_score)
    classification = classify_move(
        board, played_move, best_move, best_score, played_score,
        second_score=second_score,
        best_line=best_pv,
        played_line=played_pv,
        is_book=is_book_move(board, played_move),
        opponent_mistake=opponent_mistake,
    )
    depth = best_info.get("depth")
    tactics = detect_tactics(
        board, played_move, best_move, best_score, played_score,
        best_line=best_pv, played_line=played_pv, label=classification.label, depth=depth,
    )
    reason = explain_move(
        board, played_move, best_move, best_score, played_score, classification,
        best_line=best_pv, played_line=played_pv, findings=tactics,
    )

    return {
        "move_number": board.fullmove_number,
        "color": "white" if mover == chess.WHITE else "black",
        "position_fen": board.fen(),
        "played_move": {"san": board.san(played_move), "uci": board.uci(played_move)},
        "best_move": {"san": board.san(best_move), "uci": board.uci(best_move)},
        "best_move_reason": explain_position(board, best_move),
        "best_evaluation": serialize_score(best_score),
        "played_evaluation": serialize_score(played_score),
        "centipawn_loss": centipawn_loss(best_score, played_score),
        "mate_status": mate_status,
        "mate_distance_loss": mate_distance_loss,
        "principal_variation": {"san": best_pv_san, "uci": best_pv_uci},
        "played_move_variation": {"san": played_pv_san, "uci": played_pv_uci},
        "depth": depth,
        "tactics": [item.as_json() for item in tactics],
        "show_comparison": show_move_comparison(board, best_score, played_score, classification.label),
        "classification": {"label": classification.label, "reason": reason},
    }


def _analyze_game(
    game: chess.pgn.Game,
    engine: chess.engine.SimpleEngine,
    config: AnalysisConfig,
) -> dict[str, object]:
    board = game.board()
    moves: list[dict[str, object]] = []
    game_token = object()
    opponent_mistake = False

    for ply, played_move in enumerate(game.mainline_moves(), start=1):
        if played_move not in board.legal_moves:
            raise AnalysisError(f"PGN game contains an illegal move at ply {ply}")
        try:
            move = analyze_move(
                board, played_move, engine, config.limit, game_token,
                opponent_mistake=opponent_mistake,
            )
        except AnalysisError as error:
            raise AnalysisError(f"Ply {ply}: {error}") from error
        moves.append({"ply": ply, **move})
        opponent_mistake = move["classification"]["label"] in {"miss", "mistake", "blunder"}
        board.push(played_move)

    return game_report(game, board, moves)


def game_report(game: chess.pgn.Game, final_board: chess.Board, moves: list[dict]) -> dict:
    for move, node in zip(moves, game.mainline()):
        if (clock := node.clock()) is not None:
            move["clock_seconds"] = clock
        if comment := without_clock(node.comment):
            move["comment"] = comment
        if comment_before := without_clock(node.starting_comment):
            move["comment_before"] = comment_before
    return {
        "headers": dict(game.headers),
        "result": game.headers.get("Result", "*"),
        "final_fen": final_board.fen(),
        "chess960": final_board.chess960,
        "coaching": review_coaching(moves),
        "moves": moves,
    }


def analysis_report(engine_name: str, config: AnalysisConfig, games: list[dict]) -> dict:
    return {
        "schema_version": 3,
        "application_version": __version__,
        "engine": {"name": engine_name, "settings": config.as_json()},
        "games": games,
    }


def analyze_pgn(
    pgn_text: str,
    config: AnalysisConfig | None = None,
    *,
    engine: chess.engine.SimpleEngine | None = None,
    engine_name: str | None = None,
) -> dict[str, object]:
    """Analyze all games in PGN text and return a JSON-serializable document.

    ``engine`` is an injection point for deterministic unit tests. Normal callers
    should omit it so this function manages a real Stockfish process.
    """
    selected_config = config or AnalysisConfig()
    games = parse_pgn(pgn_text)

    def build_result(
        active_engine: chess.engine.SimpleEngine,
        active_engine_name: str,
    ) -> dict[str, object]:
        return analysis_report(active_engine_name, selected_config, [
            _analyze_game(game, active_engine, selected_config) for game in games
        ])

    if engine is not None:
        return build_result(engine, engine_name or "Injected test engine")

    with StockfishSession(selected_config) as session:
        assert session.engine is not None
        return build_result(session.engine, session.name)
