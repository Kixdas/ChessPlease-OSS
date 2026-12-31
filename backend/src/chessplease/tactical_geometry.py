"""Small legal position and line helpers for tactical detectors."""

from collections.abc import Iterable, Sequence
from dataclasses import dataclass

import chess

VALUES = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9}
RANK_AND_FILE = ((0, 1), (0, -1), (1, 0), (-1, 0))
DIAGONALS = ((1, 1), (1, -1), (-1, 1), (-1, -1))
SLIDERS = {chess.BISHOP: DIAGONALS, chess.ROOK: RANK_AND_FILE, chess.QUEEN: (*DIAGONALS, *RANK_AND_FILE)}


@dataclass(frozen=True, slots=True)
class Pin:
    id: str
    attacker: chess.Square
    front: chess.Square
    behind: chess.Square


def side_name(color: chess.Color) -> str:
    return "White" if color else "Black"


def next_board(board: chess.Board, move: chess.Move) -> chess.Board:
    after = board.copy(stack=False)
    after.push(move)
    return after


def occupants(board: chess.Board, start: chess.Square, df: int, dr: int) -> Iterable[chess.Square]:
    f, r = chess.square_file(start) + df, chess.square_rank(start) + dr
    while 0 <= f < 8 and 0 <= r < 8:
        square = chess.square(f, r)
        if board.piece_at(square):
            yield square
        f, r = f + df, r + dr


def material(board: chess.Board, color: chess.Color) -> int:
    return sum(value * (len(board.pieces(kind, color)) - len(board.pieces(kind, not color)))
               for kind, value in VALUES.items())


def victim_square(board: chess.Board, move: chess.Move) -> chess.Square:
    return move.to_square + (-8 if board.turn else 8) if board.is_en_passant(move) else move.to_square


def capture_is_clean(board: chess.Board, move: chess.Move) -> bool:
    if move not in board.legal_moves or not board.is_capture(move):
        return False
    after = next_board(board, move)
    return not any(reply.to_square == move.to_square and after.is_capture(reply) for reply in after.legal_moves)


def legal_sequence(board: chess.Board, moves: Sequence[chess.Move], limit: int = 8) -> list[chess.Move]:
    replay = board.copy(stack=True)
    legal = []
    for move in moves[:limit]:
        if replay.is_game_over() or move not in replay.legal_moves:
            break
        legal.append(move)
        replay.push(move)
    return legal


def line_positions(board: chess.Board, line: Sequence[chess.Move]) -> list[chess.Board]:
    frames = [board]
    for move in line:
        frames.append(next_board(frames[-1], move))
    return frames


def pin_positions(board: chess.Board, attacker: chess.Color) -> list[Pin]:
    # Relative geometry needs at least one legal move that exposes the target.
    # When checking the other side's structure, passing is a counterfactual probe
    # only. Every reported capture still needs to be legal on the replayed board.
    reply = board if board.turn != attacker else (
        next_board(board, chess.Move.null()) if not board.is_check() else None
    )
    found = []
    for kind, directions in SLIDERS.items():
        for square in board.pieces(kind, attacker):
            for df, dr in directions:
                ray = iter(occupants(board, square, df, dr))
                front, behind = next(ray, None), next(ray, None)
                if front is None or behind is None:
                    continue
                blocked, target = board.piece_at(front), board.piece_at(behind)
                if blocked.color == attacker or target.color == attacker or blocked.piece_type == chess.KING:
                    continue
                if target.piece_type == chess.KING:
                    if board.is_pinned(not attacker, front) and square in board.pin(not attacker, front):
                        found.append(Pin("absolute_pin", square, front, behind))
                elif reply is not None and VALUES[target.piece_type] > VALUES[blocked.piece_type]:
                    take = chess.Move(square, behind)
                    for move in reply.legal_moves:
                        if move.from_square != front or move.to_square == behind:
                            continue
                        if take in next_board(reply, move).legal_moves:
                            found.append(Pin("relative_pin", square, front, behind))
                            break
    return found


def prove_short_mate(board: chess.Board, moves: int = 2) -> list[chess.Move] | None:
    """Prove a mate using checks only by the attacker and every legal defense."""
    attacker = board.turn
    replay = board.copy(stack=True)

    def search(remaining: int) -> list[chess.Move] | None:
        if replay.is_checkmate():
            return [] if replay.turn != attacker else None
        if replay.is_game_over() or (replay.turn == attacker and remaining == 0):
            return None
        legal = list(replay.legal_moves)
        attacking = replay.turn == attacker
        witnesses = []
        for move in legal:
            if attacking and not replay.gives_check(move):
                continue
            replay.push(move)
            proof = search(remaining - 1 if attacking else remaining)
            replay.pop()
            if proof is None:
                if not attacking:
                    return None
                continue
            witness = [move, *proof]
            if attacking:
                return witness
            witnesses.append(witness)
        return max(witnesses, key=len) if witnesses and not attacking else None

    return search(moves)


def hangs_piece(board: chess.Board, line: list[chess.Move]) -> bool:
    if len(line) < 2:
        return False
    after = board.copy(stack=False)
    after.push(line[0])
    reply = line[1]
    return (reply in after.legal_moves
            and after.piece_type_at(victim_square(after, reply)) in {chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN}
            and capture_is_clean(after, reply))
