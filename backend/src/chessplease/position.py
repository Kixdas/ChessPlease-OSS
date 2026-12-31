"""Validate and evaluate a live board without changing the imported game."""

from __future__ import annotations

from collections.abc import Iterable
from itertools import zip_longest

import chess
import chess.engine
import chess.pgn

from chessplease.pgn import set_move_comment
from chessplease.analyzer import _format_pv, _score_from_info, analyze_move, best_lines
from chessplease.config import AnalysisConfig
from chessplease.engine import StockfishSession
from chessplease.errors import AnalysisError
from chessplease.scores import serialize_score
from chessplease.tactics import position_tactics
from chessplease.tactical_geometry import hangs_piece, side_name


def load_position(fen: str, moves: list[str], chess960: bool = False) -> chess.Board:
    """Build a legal board with its history, including repetition and castling."""
    fen = " ".join(fen.split())
    if len(fen.split()) != 6:
        raise ValueError("Invalid FEN: expected six fields, including whose turn it is and the move counters.")
    try:
        board = chess.Board(fen, chess960=chess960)
    except ValueError as error:
        raise ValueError(f"Invalid FEN: {error}.") from error
    status = board.status()
    if status != chess.STATUS_VALID:
        problems = {
            chess.STATUS_NO_WHITE_KING: "White king is missing",
            chess.STATUS_NO_BLACK_KING: "Black king is missing",
            chess.STATUS_TOO_MANY_KINGS: "there are too many kings",
            chess.STATUS_PAWNS_ON_BACKRANK: "a pawn is on the first or eighth rank",
            chess.STATUS_BAD_CASTLING_RIGHTS: "the castling rights do not match the pieces",
            chess.STATUS_INVALID_EP_SQUARE: "the en passant square does not match the position",
            chess.STATUS_OPPOSITE_CHECK: "the side that just moved is still in check",
        }
        details = next((message for flag, message in problems.items() if status & flag),
                       "the pieces or checks do not describe a legal position")
        raise ValueError(f"Invalid FEN: {details}.")

    for index, uci in enumerate(moves, 1):
        try:
            move = board.parse_uci(uci)
            if not move or board.is_game_over():
                raise ValueError("The game cannot continue from this position.")
            board.push(move)
        except ValueError as error:
            raise ValueError(f"Illegal move at step {index}: {uci}.") from error
    return board


def export_position(
    board: chess.Board, white: str, black: str, comments: Iterable[str] = (),
    comments_before: Iterable[str] = (),
) -> dict[str, str]:
    game = chess.pgn.Game.from_board(board)
    for side, name in (("White", white), ("Black", black)):
        game.headers[side] = " ".join(name.split()).replace('"', "") or side
    for node, (after, before) in zip(game.mainline(), zip_longest(comments, comments_before)):
        set_move_comment(node, before=before, after=after)
    return {"pgn": str(game), "fen": board.fen(shredder=board.chess960)}


def position_details(board: chess.Board) -> dict[str, object]:
    """Return enough verified board data to drive square interactions."""
    outcome = board.outcome()
    last_move = None
    if board.move_stack:
        move = board.peek()
        before = board.copy()
        before.pop()
        last_move = {
            "san": before.san(move),
            "uci": before.uci(move),
            "move_number": before.fullmove_number,
            "color": "white" if before.turn else "black",
        }
    return {
        "fen": board.fen(),
        "color": "white" if board.turn else "black",
        "legal_moves": [] if outcome else sorted(board.uci(move) for move in board.legal_moves),
        "last_move": last_move,
        "outcome": (
            {"result": outcome.result(), "reason": outcome.termination.name.lower()}
            if outcome else None
        ),
    }


def evaluate_position(
    board: chess.Board, config: AnalysisConfig, classify_last: bool, *,
    opponent_mistake: bool = False, multipv: int = 3,
) -> dict[str, object]:
    """Rank legal lines and optionally grade the last move."""
    limit = chess.engine.Limit(depth=config.depth, time=0.25)
    outcome = board.outcome()
    with StockfishSession(config) as session:
        assert session.engine is not None
        token = object()
        last_analysis = None

        if classify_last and board.move_stack:
            last = board.pop()
            try:
                last_analysis = analyze_move(
                    board, last, session.engine, limit, token,
                    opponent_mistake=opponent_mistake,
                )
            finally:
                board.push(last)

        candidates = (
            [] if outcome else best_lines(
                board, session.engine, limit, token, count=min(multipv, board.legal_moves.count()),
            )
        )
        return position_report(board, candidates, last_analysis)


def position_report(
    board: chess.Board,
    candidates: list[chess.engine.InfoDict],
    last_analysis: dict[str, object] | None,
) -> dict[str, object]:
    """Explain and format scored lines whose root is the current board."""
    outcome = board.outcome()
    lines: list[dict[str, object]] = []
    if outcome:
        score = chess.engine.Mate(0) if board.is_checkmate() else chess.engine.Cp(0)
        evaluation = serialize_score(score)
        if board.is_checkmate():
            evaluation["display"] = "-#0"
        pv = {"san": [], "uci": []}
        depth = None
    else:
        seen_moves: set[str] = set()
        top_info = None
        for info in candidates:
            san, uci = _format_pv(board, info.get("pv", []))
            if not uci or uci[0] in seen_moves or not isinstance(info.get("score"), chess.engine.PovScore):
                continue
            if not lines:
                top_info = info
            seen_moves.add(uci[0])
            lines.append({
                "evaluation": serialize_score(_score_from_info(info, board.turn)),
                "san": san,
                "uci": uci,
                "depth": info.get("depth"),
                "hangs_piece": hangs_piece(board, info.get("pv", [])),
            })
        if not lines:
            raise AnalysisError("Stockfish did not return a scored legal line")
        top_line = lines[0]
        evaluation = top_line["evaluation"]
        pv = {"san": top_line["san"], "uci": top_line["uci"]}
        depth = top_line["depth"]
    if outcome:
        tactics, threats = [], []
        description = (
            f"{side_name(outcome.winner)} has delivered checkmate."
            if board.is_checkmate() else
            "The position is drawn by " + outcome.termination.name.lower().replace("_", " ") + "."
        )
    else:
        tactics, threats = position_tactics(board, top_info["pv"], _score_from_info(top_info, board.turn))
        if tactics:
            description = tactics[0].explanation
        elif board.is_check():
            description = f"{side_name(board.turn)} is in check. {pv['san'][0]} is the engine’s preferred defense."
        else:
            description = f"{side_name(board.turn)} to move. The engine’s first choice is {pv['san'][0]}."
    return {
        "color": "white" if board.turn else "black",
        "evaluation": evaluation,
        "depth": depth,
        "line": pv,
        "lines": lines,
        "last_move_analysis": last_analysis,
        "position_explanation": description,
        "tactics": [item.as_json() for item in tactics],
        "threats": threats,
    }
