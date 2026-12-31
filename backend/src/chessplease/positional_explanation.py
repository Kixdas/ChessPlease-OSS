"""Describe observable changes from a move without guessing a player’s intent."""

from __future__ import annotations

import chess

_CENTER = chess.SquareSet((chess.D4, chess.E4, chess.D5, chess.E5))
_LINE_PIECES = (chess.BISHOP, chess.ROOK, chess.QUEEN)
_TARGET_ORDER = (chess.QUEEN, chess.ROOK, chess.BISHOP, chess.KNIGHT, chess.PAWN)
_FILE_MASKS = tuple(chess.SquareSet(mask) for mask in chess.BB_FILES)


def _join(items: list[str]) -> str:
    if len(items) < 2:
        return "".join(items)
    return ", ".join(items[:-1]) + " and " + items[-1]


def _opened_lines(before: chess.Board, after: chess.Board, move: chess.Move) -> list[str]:
    color = before.turn
    pieces = []
    for kind in _LINE_PIECES:
        for square in before.pieces(kind, color):
            if square == move.from_square or move.from_square not in after.attacks(square):
                continue
            if move.from_square in before.attacks(square):
                pieces.append(chess.piece_name(kind))
                break
    return pieces


def _is_recapture(board: chess.Board, target: chess.Square) -> bool:
    if not board.move_stack or board.peek().to_square != target:
        return False
    before = board.copy(stack=1)
    return before.is_capture(before.pop())


def _capture_text(board: chess.Board, move: chess.Move) -> str:
    square = move.to_square
    if board.is_en_passant(move):
        captured_square = square + (-8 if board.turn == chess.WHITE else 8)
        return f"Takes the pawn on {chess.square_name(captured_square)} en passant"

    victim = board.piece_at(square)
    if victim is None:
        return f"Captures on {chess.square_name(square)}"
    name = chess.piece_name(victim.piece_type)
    square_name = chess.square_name(square)
    if _is_recapture(board, square):
        return f"Recaptures on {square_name}, taking a {name}"
    return f"Captures the {name} on {square_name}"


def _target(
    board: chess.Board, candidates: chess.SquareSet, color: chess.Color,
) -> tuple[str, str] | None:
    for kind in _TARGET_ORDER:
        squares = candidates & board.pieces(kind, color)
        if squares:
            return chess.piece_name(kind), chess.square_name(next(iter(squares)))
    return None


def _pawn_effects(
    board: chess.Board, after: chess.Board, move: chess.Move, new_attacks: chess.SquareSet,
) -> list[str]:
    effects = []
    new_center = new_attacks & _CENTER
    if new_center:
        effects.append("controls " + _join([chess.square_name(square) for square in new_center]))
    elif move.to_square in _CENTER:
        effects.append("occupies a central square")

    opened = _opened_lines(board, after, move)
    if len(opened) == 1:
        effects.append("opens a line for the " + opened[0])
    elif opened:
        effects.append("opens lines for the " + _join(opened))
    elif target := _target(after, new_attacks, not board.turn):
        piece, square = target
        effects.append(f"attacks the {piece} on {square}")

    king = board.king(board.turn)
    if (
        not effects and king is not None and
        chess.square_distance(king, move.from_square) == 1 and
        not after.is_attacked_by(not board.turn, move.from_square)
    ):
        effects.append(f"clears {chess.square_name(move.from_square)} next to the king")
    return effects


def _effect_for_piece(
    board: chess.Board, after: chess.Board, move: chess.Move, new_attacks: chess.SquareSet,
) -> str | None:
    enemy = _target(after, new_attacks, not board.turn)
    if enemy is not None:
        piece, square = enemy
        return f"attacks the {piece} on {square}"
    new_center = new_attacks & _CENTER
    if friendly_center := _target(after, new_center, board.turn):
        piece, square = friendly_center
        return f"guards the {piece} on {square}"
    if new_center:
        return "controls " + _join([chess.square_name(square) for square in new_center])
    friendly = _target(after, new_attacks, board.turn)
    if friendly is not None:
        piece, square = friendly
        return f"guards the {piece} on {square}"
    return None


def explain_position(board: chess.Board, played_move: chess.Move) -> str | None:
    """Describe a legal move's position changes, without using engine scores."""
    if played_move not in board.legal_moves:
        return None

    move = played_move
    piece = board.piece_type_at(move.from_square)
    if piece is None:
        return None
    after = board.copy(stack=False)
    after.push(move)
    destination = chess.square_name(move.to_square)
    name = chess.piece_name(piece)

    if board.is_castling(move):
        kingside = board.is_kingside_castling(move)
        rank = "1" if board.turn == chess.WHITE else "8"
        king_file, rook_file = ("g", "f") if kingside else ("c", "d")
        side = "kingside" if kingside else "queenside"
        return f"Castles {side} with the king on {king_file}{rank} and rook on {rook_file}{rank}."

    if board.is_capture(move):
        description = _capture_text(board, move)
        if move.promotion:
            description += f" and promotes the pawn to a {chess.piece_name(move.promotion)}"
        if after.is_check():
            description += ", giving check"
        return description + "."
    if move.promotion:
        check = ", giving check" if after.is_check() else ""
        return f"Promotes the pawn on {destination} to a {chess.piece_name(move.promotion)}{check}."
    if board.is_check():
        if piece == chess.KING:
            return f"Moves the king out of check to {destination}."
        return f"Blocks the check with the {name} on {destination}."
    if after.is_check():
        return f"Moves the {name} to {destination} and gives check."

    new_attacks = after.attacks(move.to_square) - board.attacks(move.from_square)
    if after.is_pinned(board.turn, move.to_square):
        new_attacks = chess.SquareSet()
    if piece == chess.PAWN:
        effects = _pawn_effects(board, after, move, new_attacks)
        start_file = chess.FILE_NAMES[chess.square_file(move.from_square)]
        description = f"Advances the {start_file}-pawn to {destination}"
        if effects:
            description += ", which " + _join(effects)
        return description + "."

    if piece == chess.ROOK:
        file = chess.square_file(move.to_square)
        if not _FILE_MASKS[file] & (board.pieces(chess.PAWN, chess.WHITE) | board.pieces(chess.PAWN, chess.BLACK)):
            return f"Moves the rook to {destination} on the open {chess.FILE_NAMES[file]}-file."

    back_rank = 0 if board.turn == chess.WHITE else 7
    from_back_rank = chess.square_rank(move.from_square) == back_rank
    leaves_back_rank = chess.square_rank(move.to_square) != back_rank
    if piece in (chess.KNIGHT, chess.BISHOP) and from_back_rank and leaves_back_rank:
        description = f"Develops the {name} to {destination}"
    elif piece == chess.QUEEN and from_back_rank and leaves_back_rank and board.fullmove_number <= 5:
        description = f"Brings the queen out early to {destination}"
    else:
        description = f"Moves the {name} to {destination}"
    effect = _effect_for_piece(board, after, move, new_attacks)
    if effect:
        description += " and " + effect
    return description + "."
