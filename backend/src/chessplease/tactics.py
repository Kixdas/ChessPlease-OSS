"""Evidence-backed concepts from a legal move and verified engine alternatives."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import asdict, dataclass

import chess
import chess.engine

from chessplease.concepts import CONCEPTS
from chessplease.scores import centipawn_loss, serialize_score, teachable_mate_miss
from chessplease.tactical_geometry import (
    SLIDERS, VALUES, Pin, capture_is_clean, legal_sequence, line_positions, material,
    next_board, occupants, pin_positions, prove_short_mate, side_name, victim_square,
)

_ERRORS = {"miss", "mistake", "blunder"}
_ZERO = chess.engine.Cp(0)


@dataclass(frozen=True, slots=True)
class Finding:
    concept_id: str
    action: str
    actor: str
    position_fen: str
    pieces: list[dict[str, str]]
    squares: list[str]
    variation: dict[str, object] | None
    evidence: dict[str, object]
    explanation: str

    def as_json(self) -> dict:
        return asdict(self)


def _finding(
    concept: str, action: str, actor: chess.Color, diagram: chess.Board,
    roles: dict[str, chess.Square], explanation: str, source: str,
    *, line_board: chess.Board | None = None, line: Sequence[chess.Move] = (),
    outcome: str = "pattern", **evidence: object,
) -> Finding:
    assert concept in CONCEPTS
    pieces = []
    for role, square in roles.items():
        if (piece := diagram.piece_at(square)) is not None:
            pieces.append({
                "role": role, "piece": chess.piece_name(piece.piece_type),
                "color": side_name(piece.color).lower(), "square": chess.square_name(square),
            })
    variation = None
    if line_board is not None and line:
        replay = line_board.copy(stack=False)
        san, uci = [], []
        for move in legal_sequence(line_board, line):
            san.append(replay.san(move))
            uci.append(replay.uci(move))
            replay.push(move)
        if uci:
            variation = {"fen": line_board.fen(), "san": san, "uci": uci}
    return Finding(
        concept, action, side_name(actor).lower(), diagram.fen(), pieces,
        list(dict.fromkeys(chess.square_name(square) for square in roles.values())),
        variation, {"source": source, "outcome": outcome, **evidence}, explanation,
    )


def _piece(board: chess.Board, square: chess.Square) -> str:
    return f"{chess.piece_name(board.piece_type_at(square))} on {chess.square_name(square)}"


def _san_line(board: chess.Board, line: Sequence[chess.Move]) -> str:
    frames = line_positions(board, line)
    return " ".join(frame.san(move) for frame, move in zip(frames, line))


def _pin_finding(pin: Pin, actor: chess.Color, board: chess.Board, *, existing: bool = False) -> Finding:
    action = "threatening" if existing else "creating"
    name = CONCEPTS[pin.id].name.lower()
    subject = _piece(board, pin.attacker).capitalize()
    if pin.id == "absolute_pin":
        sentence = (
            f"{subject} {'maintains' if existing else 'creates'} an {name}: the "
            f"{_piece(board, pin.front)} cannot move off the line without exposing the king."
        )
    else:
        sentence = (
            f"{subject} {'maintains' if existing else 'creates'} a {name} on the {_piece(board, pin.front)}. "
            f"Leaving the line is legal, but the {_piece(board, pin.behind)} would be exposed."
        )
    return _finding(pin.id, action, actor, board,
                    {"attacker": pin.attacker, "pinned": pin.front, "behind": pin.behind},
                    sentence, "legal_geometry")


@dataclass(frozen=True, slots=True)
class MoveContext:
    board: chess.Board
    played: chess.Move
    best: chess.Move
    best_score: chess.engine.Score
    played_score: chess.engine.Score
    best_line: list[chess.Move]
    played_line: list[chess.Move]
    label: str
    depth: int | None

    @property
    def loss(self) -> int:
        return centipawn_loss(self.best_score, self.played_score) or 0

    @property
    def evaluation(self) -> dict:
        return {"best": serialize_score(self.best_score), "played": serialize_score(self.played_score),
                "depth": self.depth}


def _queen_trap(ctx: MoveContext, after: chess.Board) -> list[Finding]:
    board, move = ctx.board, ctx.played
    actor = board.turn
    if after.is_game_over():
        return []
    # An exposed queen is a sufficient trigger for this bounded proof. The
    # opponent is free to decline the offer and that is never called forced mate.
    for take in after.generate_legal_captures():
        target = victim_square(after, take)
        if after.piece_type_at(target) != chess.QUEEN:
            continue
        old_attack = chess.Move(take.from_square, take.to_square)
        probe = next_board(board, chess.Move.null()) if not board.is_check() else None
        if probe is not None and old_attack in probe.legal_moves:
            continue
        accepting = next_board(after, take)
        proof = prove_short_mate(accepting)
        if not proof:
            continue
        if len(list(after.legal_moves)) <= 1:
            continue  # This would be a forced line, not a choice to take bait.
        pin = next(
            (item for item in pin_positions(board, not actor)
             if item.id == "relative_pin" and item.front == move.from_square
             and item.behind == target and item.attacker == take.from_square), None,
        )
        condition = after.san(take)
        witness = _san_line(accepting, proof)
        explanation = (
            f"If {side_name(not actor)} takes the queen with {condition}, "
            f"{side_name(actor)} has a forced mating combination: {witness}."
        )
        opts = {
            "line_board": after, "line": [take, *proof], "outcome": "conditional_mate",
            "condition_uci": after.uci(take), "condition_san": condition, "evaluation": ctx.evaluation,
        }
        items = [
            _finding("sacrifice", "threatening", actor, after,
                     {"offered": target, "capturer": take.from_square, "moved": move.to_square},
                     f"This offers a queen sacrifice as a trap. {explanation}", "legal_mate_proof", **opts),
            _finding("forced_mating_combination", "threatening", actor, after,
                     {"offered": target, "capturer": take.from_square}, explanation, "legal_mate_proof", **opts),
        ]
        if accepting.is_capture(proof[0]):
            defended = victim_square(accepting, proof[0])
            idle = next_board(after, chess.Move.null()) if not after.is_check() else None
            if idle is not None and _defender_could_recapture(idle, proof[0], take.from_square):
                items.append(_finding(
                    "deflection", "threatening", actor, after,
                    {"defender": take.from_square, "bait": target, "guarded_square": defended},
                    f"This is a deflection trap: accepting the queen moves the defender away from "
                    f"{chess.square_name(defended)}.", "legal_mate_proof", **opts,
                ))
        if pin:
            items.insert(0, _finding(
                "relative_pin", "executing", actor, after,
                {"pinning_piece": pin.attacker, "vacated": pin.front, "pinned_piece": move.to_square, "exposed": target},
                f"Exploits the relative pin: the knight can legally move. {explanation}",
                "legal_mate_proof", **opts,
            ))
        return items
    return []


def _played_mate(ctx: MoveContext, after: chess.Board) -> list[Finding]:
    board, move = ctx.board, ctx.played
    actor = board.turn
    played_win = ctx.played_score.is_mate() and ctx.played_score > _ZERO
    played_loss = ctx.played_score.is_mate() and ctx.played_score < _ZERO
    if after.is_checkmate():
        return [_finding(
            "forced_mating_combination", "executing", actor, after,
            {"checking_piece": move.to_square, "mated_king": after.king(after.turn)},
            f"{board.san(move)} gives checkmate.", "legal_checkmate",
            line_board=board, line=[move], outcome="checkmate", evaluation=ctx.evaluation,
        )]
    if played_loss:
        proof = prove_short_mate(after) if abs(ctx.played_score.mate()) <= 2 else None
        partial = ctx.played_line[1:]
        if not (proof or partial):
            return []
        line = proof or partial
        count = (len(proof) + 1) // 2 if proof else abs(ctx.played_score.mate())
        first = line[0]
        caption = "leaves" if ctx.best_score.is_mate() and ctx.best_score < _ZERO else "allows"
        sentence = f"{board.san(move)} {caption} {side_name(after.turn)} a forced mating combination"
        if board.move_stack and caption == "allows" and board.is_capture(move):
            previous = board.copy(stack=1)
            last = previous.pop()
            sentence = f"After {previous.san(last)}, {sentence}"
        sentence += f" in {count}: {_san_line(after, line[:5])}." if proof else (
            f" in {count}, starting with {after.san(first)}."
        )
        return [_finding(
            "forced_mating_combination", "threatening", after.turn, after,
            {"first_attacker": first.from_square, "first_target": first.to_square,
             "king_under_attack": after.king(actor)},
            sentence, "legal_mate_proof" if proof else "stockfish_pv",
            line_board=after, line=line, outcome="forced_mate", evaluation=ctx.evaluation,
        )]
    if teachable_mate_miss(ctx.best_score, ctx.played_score) and ctx.best_line:
        return [_finding(
            "forced_mating_combination", "missing", actor, board,
            {"first_attacker": ctx.best.from_square, "first_target": ctx.best.to_square},
            f"Misses a forced mate starting with {board.san(ctx.best)}.",
            "stockfish_pv", line_board=board, line=ctx.best_line, outcome="forced_mate", evaluation=ctx.evaluation,
        )]
    if played_win and ctx.played_line:
        return [_finding(
            "forced_mating_combination", "executing", actor, after,
            {"first_attacker": move.to_square, "king_under_attack": after.king(after.turn)},
            f"{board.san(move)} starts a forced mating combination.", "stockfish_pv",
            line_board=board, line=ctx.played_line, outcome="forced_mate", evaluation=ctx.evaluation,
        )]
    return []


def _hanging(ctx: MoveContext, after: chess.Board, frames: list[chess.Board]) -> Finding | None:
    board, move = ctx.board, ctx.played
    if ctx.label == "miss" and ctx.best_line and ctx.best == ctx.best_line[0] and capture_is_clean(board, ctx.best):
        target = victim_square(board, ctx.best)
        if board.piece_type_at(target) in (chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN) and (
            material(line_positions(board, ctx.best_line)[-1], board.turn) > material(frames[-1], board.turn)
        ):
            return _finding(
                "hanging_piece", "missing", board.turn, board,
                {"capturer": ctx.best.from_square, "hanging": target},
                f"You could take the hanging {_piece(board, target)} with {board.san(ctx.best)}.",
                "stockfish_pv", line_board=board, line=ctx.best_line,
                outcome="material_gain", evaluation=ctx.evaluation,
            )
    if len(ctx.played_line) >= 2 and ctx.label in {"mistake", "blunder"}:
        reply = ctx.played_line[1]
        if capture_is_clean(after, reply):
            target = victim_square(after, reply)
            if after.piece_type_at(target) in (chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN) and (
                target == move.to_square or reply.to_square not in board.attacks(reply.from_square)
                or board.is_pinned(after.turn, reply.from_square)
            ) and material(frames[-1], board.turn) < material(board, board.turn):
                return _finding(
                    "hanging_piece", "threatening", after.turn, after,
                    {"capturer": reply.from_square, "hanging": target},
                    f"This leaves the {_piece(after, target)} hanging. {after.san(reply)} wins it without a recapture.",
                    "stockfish_pv", line_board=after, line=ctx.played_line[1:],
                    outcome="material_loss", evaluation=ctx.evaluation,
                )
    if ctx.label not in _ERRORS and capture_is_clean(board, move):
        target = victim_square(board, move)
        if board.piece_type_at(target) in (chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN) and (
            material(frames[-1], board.turn) > material(board, board.turn)
        ):
            return _finding(
                "hanging_piece", "executing", board.turn, board,
                {"capturer": move.from_square, "hanging": target},
                f"Takes the hanging {_piece(board, target)} with {board.san(move)}.",
                "stockfish_pv", line_board=board, line=ctx.played_line,
                outcome="material_gain", evaluation=ctx.evaluation,
            )
    return None


def _tempo(ctx: MoveContext, after: chess.Board) -> Finding | None:
    board, move = ctx.board, ctx.played
    actor = board.turn
    piece = after.piece_type_at(move.to_square)
    if piece not in (chess.PAWN, chess.KNIGHT, chess.BISHOP) or board.is_capture(move) or after.is_check():
        return None
    if after.is_pinned(actor, move.to_square):
        return None
    targets = (after.attacks(move.to_square) - board.attacks(move.from_square)) & after.occupied_co[not actor]
    for target in targets:
        victim = after.piece_type_at(target)
        if victim not in VALUES or VALUES[victim] <= VALUES[piece] or after.is_pinned(not actor, target):
            continue
        if not any(reply.from_square == target for reply in after.legal_moves):
            continue
        observed_reply = ctx.played_line[1] if len(ctx.played_line) > 1 else None
        if piece != chess.PAWN and (observed_reply is None or observed_reply.from_square != target):
            continue
        return _finding(
            "tempo", "threatening", actor, after, {"attacker": move.to_square, "challenged": target},
            f"Attacks the {_piece(after, target)}. If it retreats, that can gain tempo.",
            "legal_geometry", line_board=board, line=ctx.played_line,
            evaluation=ctx.evaluation, outcome="pressure",
        )
    return None


def _geometry(ctx: MoveContext, after: chess.Board, frames: list[chess.Board]) -> list[Finding]:
    board, move, actor = ctx.board, ctx.played, ctx.board.turn
    if board.is_castling(move):
        return []
    events = []
    future = ctx.played_line
    gain = material(frames[-1], actor) - material(board, actor)
    favorable = ctx.label not in _ERRORS and ctx.played_score >= chess.engine.Cp(-25)
    if after.is_check():
        king = after.king(after.turn)
        for checker in after.checkers():
            if checker != move.to_square and move.from_square in chess.SquareSet(chess.between(checker, king)):
                events.append(_finding(
                    "discovered_check", "executing", actor, after,
                    {"checker": checker, "vacated": move.from_square, "king": king},
                    f"Opens a discovered check from the {_piece(after, checker)}.",
                    "legal_check", line_board=board, line=future, outcome="check",
                ))
    if not favorable or len(future) < 3:
        return events
    claim, claim_position = future[2], frames[2]
    takes = claim_position.is_capture(claim)
    target = victim_square(claim_position, claim)
    material_gain = takes and gain >= 2
    if material_gain and after.piece_at(target) == claim_position.piece_at(target):
        moved = after.piece_type_at(move.to_square)
        receiver = after.piece_at(target)
        if moved in VALUES and receiver and receiver.piece_type in VALUES:
            candidates = (after.attacks(move.to_square) & after.occupied_co[not actor])
            if claim.from_square == move.to_square and target in candidates:
                other_targets = [
                    other for other in candidates if other != target
                    and (after.piece_type_at(other) == chess.KING and move.to_square in after.checkers()
                         or VALUES.get(after.piece_type_at(other), 0) > VALUES[moved]
                         and not after.is_pinned(actor, move.to_square))
                ]
                if other_targets and (target not in board.attacks(move.from_square) or after.is_check()):
                    other = other_targets[0]
                    events.append(_finding(
                        "fork", "creating", actor, after,
                        {"attacker": move.to_square, "target": target, "other_target": other},
                        f"The {_piece(after, move.to_square)} creates a fork on the "
                        f"{_piece(after, other)} and {_piece(after, target)}. "
                        f"One reply allows {claim_position.san(claim)} to win material.",
                        "stockfish_pv", line_board=board, line=future, outcome="material_gain",
                    ))
            if claim.from_square != move.to_square and target not in board.attacks(claim.from_square):
                if (after.piece_type_at(claim.from_square) in SLIDERS
                    and move.from_square in chess.SquareSet(chess.between(claim.from_square, target))
                    and target in after.attacks(claim.from_square)
                    and not after.is_pinned(actor, claim.from_square)):
                    events.append(_finding(
                        "discovered_attack", "creating", actor, after,
                        {"attacker": claim.from_square, "vacated": move.from_square, "target": target},
                        f"This opens a discovered attack by the {_piece(after, claim.from_square)} "
                        f"on the {_piece(after, target)}. {claim_position.san(claim)} is the capture to watch.",
                        "stockfish_pv", line_board=board, line=future, outcome="material_gain",
                    ))
                    check_or_attack = any(
                        other != target and (after.piece_type_at(other) == chess.KING
                            or VALUES.get(after.piece_type_at(other), 0) > VALUES[moved])
                        for other in (after.attacks(move.to_square) - board.attacks(move.from_square))
                        & after.occupied_co[not actor]
                    )
                    if check_or_attack and not after.is_pinned(actor, move.to_square):
                        events.append(_finding(
                            "double_attack", "creating", actor, after,
                            {"new_attacker": claim.from_square, "moved_piece": move.to_square, "target": target},
                            "Creates a double attack with two different pieces.",
                            "stockfish_pv", line_board=board, line=future, outcome="material_gain",
                        ))
        if after.piece_type_at(move.to_square) in SLIDERS and move.to_square in after.checkers():
            kind = after.piece_type_at(move.to_square)
            for df, dr in SLIDERS[kind]:
                ray = iter(occupants(after, move.to_square, df, dr))
                if next(ray, None) == after.king(not actor) and next(ray, None) == target and claim.from_square == move.to_square:
                    events.append(_finding(
                        "skewer", "creating", actor, after,
                        {"attacker": move.to_square, "king": after.king(not actor), "target": target},
                        f"This check creates a skewer. When the king moves, {claim_position.san(claim)} "
                        f"can take the {_piece(after, target)}.",
                        "stockfish_pv", line_board=board, line=future, outcome="material_gain",
                    ))
                    break

    if claim.from_square != move.to_square and claim.to_square == move.from_square and not board.is_capture(move):
        finish = frames[3]
        if (finish.is_checkmate() or (material_gain and finish.is_check())):
            events.append(_finding(
                "clearance", "creating", actor, after,
                {"vacated": move.from_square, "moved_piece": move.to_square, "next_piece": claim.from_square},
                f"This is clearance: it vacates {chess.square_name(move.from_square)} "
                f"so another piece can play {claim_position.san(claim)}.",
                "stockfish_pv", line_board=board, line=future,
                outcome="checkmate" if finish.is_checkmate() else "material_gain",
            ))
    return events


def _defender_could_recapture(board: chess.Board, claim: chess.Move, defender: chess.Square) -> bool:
    if claim not in board.legal_moves or not board.is_capture(claim):
        return False
    position = next_board(board, claim)
    return chess.Move(defender, claim.to_square) in position.generate_legal_captures()


def _support_relations(ctx: MoveContext, after: chess.Board, frames: list[chess.Board]) -> list[Finding]:
    board, move, line, actor = ctx.board, ctx.played, ctx.played_line, ctx.board.turn
    if len(line) < 3 or ctx.label in _ERRORS or ctx.played_score < chess.engine.Cp(-25):
        return []
    reply, claim = line[1:3]
    next_turn = frames[2]
    captured = victim_square(next_turn, claim)
    result = []
    if ctx.board.move_stack and not board.is_check() and after.is_check() and after.legal_moves.count() == 1:
        last = board.peek()
        previous = board.copy(stack=1)
        previous.pop()
        if previous.is_capture(last) and claim.to_square == last.to_square and move.to_square != claim.to_square:
            if claim in board.generate_legal_captures():
                result.append(_finding(
                    "zwischenzug", "executing", actor, after,
                    {"checking_piece": move.to_square, "recapture_target": claim.to_square},
                    f"This is a zwischenzug: {board.san(move)} gives check before the expected recapture "
                    f"{next_turn.san(claim)}.",
                    "legal_forcing_reply", line_board=board, line=line, outcome="forcing_reply",
                ))

    if (not board.is_check() and after.is_check() and after.legal_moves.count() == 1
        and reply.from_square == after.king(not actor) and frames[3].is_checkmate()
        and not board.is_capture(move)):
        result.append(_finding(
            "decoy", "executing", actor, after,
            {"checking_piece": move.to_square, "king": reply.from_square, "lured_to": reply.to_square},
            f"This check acts as a decoy. The king must move to {chess.square_name(reply.to_square)}, "
            f"where {next_turn.san(claim)} gives mate.",
            "legal_mate_proof", line_board=board, line=line, outcome="forced_mate",
        ))

    if not capture_is_clean(next_turn, claim) or (
        material(frames[-1], actor) - material(board, actor) < 2
        or board.piece_at(captured) != next_turn.piece_at(captured)
    ):
        return result
    target_name = _piece(board, captured)
    common = {"line_board": board, "line": line, "outcome": "material_gain", "evaluation": ctx.evaluation}
    if board.is_capture(move):
        victim = victim_square(board, move)
        if _defender_could_recapture(board, claim, victim):
            result.append(_finding(
                "removing_the_defender", "executing", actor, board,
                {"defender": victim, "guarded_target": captured, "attacker": move.from_square},
                f"Removes the defender of the {target_name}. Without that defender, "
                f"{next_turn.san(claim)} can win the piece.",
                "stockfish_pv", **common,
            ))
    defender = reply.from_square
    if reply.to_square != captured and _defender_could_recapture(board, claim, defender):
        if (after.is_capture(reply) and reply.to_square == move.to_square and board.is_capture(move)):
            result.append(_finding(
                "overloaded_defender", "threatening", actor, after,
                {"defender": defender, "first_target": move.to_square, "other_target": captured},
                f"The {_piece(after, defender)} is an overloaded defender. Recapturing on "
                f"{chess.square_name(move.to_square)} leaves the {target_name} open to {next_turn.san(claim)}.",
                "stockfish_pv", **common,
            ))
        elif after.is_check() or board.is_capture(move):
            result.append(_finding(
                "deflection", "threatening", actor, after,
                {"defender": defender, "target": captured, "moved_piece": move.to_square},
                f"This sets up a deflection. After {after.san(reply)}, "
                f"the defender can no longer protect the {target_name}, and {next_turn.san(claim)} wins it.",
                "stockfish_pv", **common,
            ))
    if not board.is_capture(move) and after.piece_at(move.to_square) == next_turn.piece_at(move.to_square):
        for defender in board.attackers(not actor, captured):
            if (board.piece_type_at(defender) in SLIDERS and
                move.to_square in chess.SquareSet(chess.between(defender, captured)) and
                board.piece_at(defender) == next_turn.piece_at(defender) and
                _defender_could_recapture(board, claim, defender)):
                result.append(_finding(
                    "interference", "creating", actor, after,
                    {"defender": defender, "interposing_piece": move.to_square, "target": captured},
                    f"Creates interference on {chess.square_name(move.to_square)}, cutting the defender’s line "
                    f"to the {target_name} and making {next_turn.san(claim)} possible.",
                    "stockfish_pv", **common,
                ))
                break
    return result


def _back_rank(board: chess.Board, line: Sequence[chess.Move], action: str) -> Finding | None:
    if not line:
        return None
    frames = line_positions(board, line)
    final = frames[-1]
    king = final.king(final.turn)
    rank = 0 if final.turn == chess.WHITE else 7
    if not final.is_checkmate() or king is None or chess.square_rank(king) != rank:
        return None
    checkers = [sq for sq in final.checkers() if final.piece_type_at(sq) in (chess.ROOK, chess.QUEEN)
                and chess.square_rank(sq) == rank]
    blockers = [
        sq for sq in chess.SquareSet(chess.BB_KING_ATTACKS[king]) & final.occupied_co[final.turn]
        if chess.square_rank(sq) != rank
    ]
    if not checkers or len(blockers) < 2:
        return None
    return _finding(
        "back_rank_weakness", action, not final.turn, final,
        {"king": king, "checking_piece": checkers[0], **{f"blocker_{i}": sq for i, sq in enumerate(blockers)}},
        f"The king’s own pieces block its escape squares, and the "
        f"{chess.piece_name(final.piece_type_at(checkers[0]))} delivers a back-rank mate.",
        "legal_checkmate", line_board=board, line=line, outcome="checkmate",
    )


def _sacrifice(ctx: MoveContext, after: chess.Board) -> Finding | None:
    if ctx.label != "brilliant" or len(ctx.played_line) < 2:
        return None
    reply = ctx.played_line[1]
    if not after.is_capture(reply):
        return None
    victim = victim_square(after, reply)
    if after.piece_type_at(victim) not in (chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN):
        return None
    return _finding(
        "sacrifice", "executing", ctx.board.turn, after,
        {"offered": victim, "capturer": reply.from_square},
        f"This is a sacrifice. If {after.san(reply)} takes the {_piece(after, victim)}, "
        "there is enough compensation in the continuation.",
        "stockfish_pv", line_board=after, line=ctx.played_line[1:],
        outcome="compensation", evaluation=ctx.evaluation,
    )


def detect_tactics(
    board: chess.Board, played: chess.Move, best: chess.Move,
    best_score: chess.engine.Score, played_score: chess.engine.Score,
    *, best_line: Sequence[chess.Move] = (), played_line: Sequence[chess.Move] = (),
    label: str = "", depth: int | None = None,
) -> list[Finding]:
    """Return only patterns supported by legal geometry, a proof, or a replayed PV."""
    if played not in board.legal_moves or best not in board.legal_moves:
        return []
    verified_play = legal_sequence(board, played_line if played_line and played_line[0] == played else [played])
    verified_best = legal_sequence(board, best_line if best_line and best_line[0] == best else [best])
    ctx = MoveContext(board, played, best, best_score, played_score, verified_best, verified_play, label, depth)
    after = next_board(board, played)
    frames = line_positions(board, verified_play)
    events = _queen_trap(ctx, after) + _played_mate(ctx, after)
    if hanging := _hanging(ctx, after, frames):
        events.append(hanging)
    if sacrifice := _sacrifice(ctx, after):
        events.append(sacrifice)
    events.extend(_geometry(ctx, after, frames))
    events.extend(_support_relations(ctx, after, frames))
    previous = {(pin.id, pin.front, pin.behind) for pin in pin_positions(board, board.turn)}
    events.extend(_pin_finding(pin, board.turn, after) for pin in pin_positions(after, board.turn)
                  if (pin.id, pin.front, pin.behind) not in previous)
    if tempo := _tempo(ctx, after):
        events.append(tempo)
    if back_rank := _back_rank(board, verified_play, "executing" if after.is_checkmate() else "threatening"):
        events.append(back_rank)
    if played != best and label in _ERRORS and len(verified_best) >= 3 and (
        ctx.loss >= 80 or best_score.is_mate() and best_score > _ZERO
    ):
        # A missed geometry tag is attached to the *alternative* diagram.
        alternative = MoveContext(board, best, best, best_score, best_score, verified_best, verified_best, "best", depth)
        candidates = _geometry(alternative, next_board(board, best), line_positions(board, verified_best))
        for pattern in candidates[:2]:
            events.append(Finding(
                pattern.concept_id, "missing", pattern.actor, pattern.position_fen,
                pattern.pieces, pattern.squares, pattern.variation,
                {**pattern.evidence, "evaluation": ctx.evaluation},
                f"{board.san(best)} was the alternative. {pattern.explanation}",
            ))
    # Keep one high-priority instance of each concept/action for a concise UI.
    unique = {}
    for item in events:
        unique.setdefault((item.concept_id, item.action, item.actor), item)
    return list(unique.values())


def _safe_piece_capture(board: chess.Board, move: chess.Move) -> bool:
    target = board.piece_type_at(move.to_square)
    return (
        target in (chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN)
        and board.is_capture(move)
        and (VALUES.get(board.piece_type_at(move.from_square), float("inf")) <= VALUES[target] or capture_is_clean(board, move))
    )


def _new_capture_threat(board: chess.Board) -> dict | None:
    if not board.move_stack or board.is_check():
        return None

    before = board.copy()
    before.pop()
    # A null move asks what the previous mover could capture if given another turn.
    probe = board.copy(stack=False)
    probe.push(chess.Move.null())
    previous_captures = {move for move in before.generate_legal_captures() if _safe_piece_capture(before, move)}
    candidates = [
        move for move in probe.generate_legal_captures()
        if move not in previous_captures and _safe_piece_capture(probe, move)
    ]
    if not candidates:
        return None

    move = max(candidates, key=lambda move: VALUES[probe.piece_type_at(move.to_square)])
    color = side_name(probe.turn)
    return {
        "from": chess.square_name(move.from_square), "to": chess.square_name(move.to_square),
        "san": probe.san(move), "color": color.lower(),
        "description": f"{color} threatens {probe.san(move)} if the {_piece(probe, move.to_square)} is left there.",
    }


def position_tactics(board: chess.Board, line: Sequence[chess.Move], score: chess.engine.Score) -> tuple[list[Finding], list[dict]]:
    """Position facts and at most one immediate, scored tactical opportunity."""
    if board.is_game_over():
        return [], []
    facts = [_pin_finding(pin, side, board, existing=True)
             for side in (board.turn, not board.turn) for pin in pin_positions(board, side)][:4]
    moves = legal_sequence(board, line)
    if not moves:
        return facts, [threat] if not line and (threat := _new_capture_threat(board)) else []
    first = moves[0]
    after = next_board(board, first)
    target = victim_square(board, first)
    summary = None
    for item in detect_tactics(board, first, first, score, score, best_line=moves, played_line=moves, label="best"):
        if item.concept_id not in {
            "fork", "double_attack", "skewer", "discovered_attack", "discovered_check", "forced_mating_combination",
            "removing_the_defender", "deflection", "overloaded_defender", "back_rank_weakness", "interference",
        } or item.evidence["outcome"] in {"conditional_mate", "checkmate"}:
            continue
        facts.insert(0, Finding(
            item.concept_id, "threatening", item.actor, item.position_fen, item.pieces, item.squares, item.variation,
            {**item.evidence, "proposed_move": board.san(first)},
            f"{board.san(first)} is worth a look. {item.explanation}",
        ))
        break
    if after.is_checkmate() and score.is_mate() and score > _ZERO:
        summary = f"{side_name(board.turn)} can checkmate now with {board.san(first)}."
        facts.insert(0, _finding(
            "forced_mating_combination", "threatening", board.turn, board,
            {"attacker": first.from_square, "destination": first.to_square, "king": board.king(not board.turn)},
            summary, "legal_checkmate", line_board=board, line=[first], outcome="checkmate",
        ))
    elif (
        board.piece_type_at(target) in (chess.QUEEN, chess.ROOK, chess.BISHOP, chess.KNIGHT)
        and _safe_piece_capture(board, first)
    ):
        summary = f"{side_name(board.turn)} can capture the {_piece(board, target)} with {board.san(first)}."
        if capture_is_clean(board, first):
            summary = f"{side_name(board.turn)} can take the hanging {_piece(board, target)} with {board.san(first)}."
            facts.insert(0, _finding(
                "hanging_piece", "threatening", board.turn, board,
                {"capturer": first.from_square, "hanging": target},
                summary, "stockfish_pv", line_board=board, line=moves, outcome="material_gain",
            ))
    threats = [{
        "from": chess.square_name(first.from_square), "to": chess.square_name(first.to_square),
        "san": board.san(first), "color": side_name(board.turn).lower(), "description": summary,
    }] if summary else []
    if not after.is_checkmate() and (threat := _new_capture_threat(board)):
        threats = [threat]
    return facts, threats
