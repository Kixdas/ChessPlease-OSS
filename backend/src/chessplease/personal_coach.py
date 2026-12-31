"""Turn saved Stockfish reports into focused training priorities."""

from collections import Counter
from dataclasses import dataclass, field

import chess
import chess.engine

from chessplease.lessons import catalog, review_example
from chessplease.position import load_position
from chessplease.positional_explanation import explain_position
from chessplease.tactical_explanation import explain_tactics

_ERRORS = ("miss", "mistake", "blunder")
_MATERIAL = {"q": 9, "r": 5, "b": 3, "n": 3}


@dataclass(frozen=True, slots=True)
class Focus:
    title: str
    habit: str
    assignment: str
    lessons: tuple[str, ...]


_FOCUS = {
    "defenders": Focus(
        "Calculate what defends the target",
        "Before taking or checking, name the defender and work out how it can reply before you commit.",
        "Compare both defensive replies in the lesson, then retry missed tactics from your games.",
        ("deflection",),
    ),
    "forcing": Focus(
        "Compare forcing moves",
        "List your checks, captures, and direct threats. For each, calculate the opponent’s strongest reply before choosing.",
        "Work through the calculation exercise, then spend a full minute on each practice position.",
        ("forcing-moves", "calculation", "deflection"),
    ),
    "safety": Focus(
        "Check what your move leaves behind",
        "Before letting go of a piece, check what your opponent can capture after the move and what your piece stopped defending.",
        "Replay your critical positions. Say which enemy capture you’re preventing before you move.",
        ("prophylaxis",),
    ),
    "king": Focus(
        "Ask what your opponent is threatening",
        "Check your king’s escapes and the opponent’s forcing checks before starting your own attack.",
        "Practice spotting the opponent’s idea first, then look for that same cue in your next game.",
        ("prophylaxis",),
    ),
    "opening": Focus(
        "Make development count",
        "When considering an early queen move, look for a developing reply that attacks it and costs you another turn.",
        "Compare the early queen choices, then review your first ten moves in your next two games.",
        ("early-queen",),
    ),
    "endgame": Focus(
        "Practice the conversion",
        "Before exchanging or pushing a pawn, calculate where the kings can get and which pawn can actually promote.",
        "Play a winning endgame through to mate, then review a late turning point from your own games.",
        ("passed-pawn",),
    ),
    "review": Focus(
        "Slow down at the turning point",
        "Name your opponent’s best reply to your intended move before deciding on a second candidate.",
        "Pick one turning point in each game and test your idea on the board.",
        (),
    ),
}


@dataclass(slots=True)
class Evidence:
    games: int = 0
    impact: int = 0
    candidates: list[tuple[int, dict, bool]] = field(default_factory=list)


def _record(value) -> dict:
    return value if isinstance(value, dict) else {}


def _items(value, maximum: int) -> list:
    return value[:maximum] if isinstance(value, list) else []


def _saved_line(board: chess.Board, move: chess.Move, variation) -> list[chess.Move]:
    recorded = _items(_record(variation).get("uci"), 7)
    if not recorded or recorded[0] != board.uci(move):
        return [move]
    replay = board.copy(stack=False)
    line = [move]
    replay.push(move)
    for uci in recorded[1:]:
        if not isinstance(uci, str) or not 4 <= len(uci) <= 5 or replay.is_game_over():
            break
        try:
            candidate = replay.parse_uci(uci)
        except ValueError:
            break
        if not candidate:
            break
        line.append(candidate)
        replay.push(candidate)
    return line


def _saved_score(data) -> chess.engine.Score | None:
    score = _record(data)
    cp = score.get("centipawns")
    mate = score.get("mate_in")
    if score.get("type") == "cp" and type(cp) is int and abs(cp) <= 100_000:
        return chess.engine.Cp(cp)
    if score.get("type") == "mate" and type(mate) is int and 0 < abs(mate) <= 1_000:
        return chess.engine.Mate(mate)
    return None


def _explain_example(example: dict, move: dict, chess960: bool) -> None:
    board = load_position(example["fen"], [], chess960)
    example["legal_moves"] = [board.uci(move) for move in board.legal_moves]
    played = board.parse_uci(example["played_uci"])
    best = board.parse_uci(example["best_uci"])
    played_line = _saved_line(board, played, move.get("played_move_variation"))
    best_line = _saved_line(board, best, move.get("principal_variation"))
    example["chess960"] = chess960
    lines = (played_line, best_line)
    example["lines"] = [[ply.uci() for ply in line] for line in lines]
    example["line_san"] = []
    for line in lines:
        replay = board.copy(stack=False)
        example["line_san"].append([replay.san_and_push(ply) for ply in line])
    played_score = _saved_score(move.get("played_evaluation"))
    best_score = _saved_score(move.get("best_evaluation"))
    note = None
    if best_score is not None and played_score is not None:
        note = explain_tactics(
            board, played, best, best_score, played_score, played_line=played_line,
            best_line=best_line,
            label=_record(move.get("classification")).get("label", ""),
        )
    example["best_note"] = explain_position(board, best)
    example["played_note"] = note or explain_position(board, played)
    if len(played_line) > 1:
        after = board.copy(stack=False)
        after.push(played)
        reply = played_line[1]
        example["reply"] = after.san(reply)
        example["reply_uci"] = after.uci(reply)
        example["reply_note"] = explain_position(after, reply)


def _impact(move: dict) -> int:
    if move.get("mate_status") in ("winning_mate_lost", "opponent_forced_mate"):
        return 600
    loss = move.get("centipawn_loss")
    return max(0, min(500, loss)) if type(loss) is int else 0


def _focus_for(move: dict, side: str) -> str:
    outcome = move.get("mate_status")
    if outcome == "opponent_forced_mate":
        return "king"
    if outcome == "winning_mate_lost":
        return "forcing"

    targets = set()
    for finding in _items(move.get("tactics"), 32):
        finding = _record(finding)
        concept = finding.get("concept_id")
        if not isinstance(concept, str):
            continue
        action = finding.get("action")
        evidence = _record(finding.get("evidence"))
        if concept == "hanging_piece" and evidence.get("outcome") == "material_loss":
            return "safety"
        if action == "missing":
            targets.add(concept)
        if concept == "back_rank_weakness" and action == "threatening" and finding.get("actor") != side:
            return "king"
    if targets.intersection({"deflection", "decoy", "removing_the_defender", "overloaded_defender", "interference"}):
        return "defenders"
    if targets.intersection({"back_rank_weakness", "fork", "double_attack", "skewer", "discovered_attack", "discovered_check",
                             "forced_mating_combination", "clearance", "zwischenzug", "sacrifice", "hanging_piece"}):
        return "forcing"

    fen = move.get("position_fen")
    if isinstance(fen, str) and 0 < len(fen) <= 160:
        placement = fen.split(" ", 1)[0]
        if sum(_MATERIAL.get(piece.lower(), 0) for piece in placement) <= 24:
            return "endgame"
        number = move.get("move_number")
        played = _record(move.get("played_move")).get("san")
        if type(number) is int and 1 <= number <= 10 and isinstance(played, str) and played.startswith("Q"):
            return "opening"
    return "review"


def _pattern_lesson(move: dict, example: dict) -> str | None:
    """Match the reviewed move to a specific tactic before suggesting a narrower lesson."""
    for finding in _items(move.get("tactics"), 32):
        if not isinstance(finding, dict) or finding.get("action") != "missing":
            continue
        concept = finding.get("concept_id")
        if concept == "discovered_attack":
            return "discovered-attack"
        if concept == "back_rank_weakness":
            return "back-rank"
        if concept == "fork" and example["best"].startswith("N"):
            return "knight-forks"
        if concept == "skewer" and example["best"].startswith(("B", "R", "Q")):
            return "skewer"
    return None


def build_coach_plan(report: dict | None, solved: set[str] | None = None) -> dict:
    """Count affected games and suggest practice based on the owner's latest report."""
    report = _record(report)
    evidence: dict[str, Evidence] = {}
    seen_games: set[tuple[str, str]] = set()
    games = 0
    for review in _items(report.get("reviews"), 50):
        review = _record(review)
        side = review.get("side")
        game = _record(next(iter(_items(_record(review.get("result")).get("games"), 1)), None))
        moves = _items(game.get("moves"), 600)
        if side not in ("white", "black") or not moves:
            continue
        pgn = review.get("pgn")
        if isinstance(pgn, str) and pgn:
            key = (side, pgn)
            if key in seen_games:
                continue
            seen_games.add(key)
        games += 1
        strongest: dict[str, tuple[int, dict]] = {}
        for move in moves:
            move = _record(move)
            if move.get("color") != side or _record(move.get("classification")).get("label") not in _ERRORS:
                continue
            # Saved reports can contain old mate-miss grades from won positions.
            played = _saved_score(move.get("played_evaluation"))
            if played is not None and played >= chess.engine.Cp(600) and _focus_for(move, side) != "safety":
                continue
            theme = _focus_for(move, side)
            impact = _impact(move)
            if theme not in strongest or impact > strongest[theme][0]:
                strongest[theme] = (impact, move)
        for theme, (impact, move) in strongest.items():
            item = evidence.setdefault(theme, Evidence())
            item.games += 1
            item.impact += impact
            item.candidates.append((impact, move, game.get("chess960") is True))

    # A specific teachable habit takes precedence over a catch-all turning point.
    ranking = sorted(evidence, key=lambda key: (key == "review", -evidence[key].games, -evidence[key].impact, key))
    priorities = []
    lessons = catalog()
    seen_positions = set(solved or ())
    for key in ranking[:3]:
        item = evidence[key]
        focus = _FOCUS[key]
        lesson = next((lessons[item] for item in focus.lessons if item in lessons), None)
        # Offer at most one turning point per game and never repeat a position.
        drills = []
        patterns = Counter()
        for _, move, chess960 in sorted(item.candidates, key=lambda candidate: -candidate[0]):
            example = review_example(move, chess960)
            if not example or example["fen"].split()[1] != move["color"][0]:
                continue
            position = " ".join(example["fen"].split()[:4])
            if position in seen_positions:
                continue
            seen_positions.add(position)
            _explain_example(example, move, chess960)
            drills.append(example)
            if key == "forcing" and (pattern := _pattern_lesson(move, example)):
                patterns[pattern] += 1
            if len(drills) == 3:
                break
        assignment = focus.assignment
        for pattern, count in patterns.items():
            if count >= 2:
                lesson = lessons[pattern]
                assignment = "Work through the lesson, then try to spot the same pattern in your games."
                break
        priorities.append({
            "id": key, "title": focus.title, "habit": focus.habit, "assignment": assignment,
            "games": item.games, "example": drills[0] if drills else None, "drills": drills,
            "lesson": {"id": lesson["id"], "title": lesson["title"]} if lesson else None,
        })
    mode = report.get("mode")
    if mode not in ("ultrabullet", "bullet", "blitz", "rapid", "classical", "daily"):
        mode = None
    reviewed_at = report.get("date")
    if type(reviewed_at) is not int or not 0 < reviewed_at < 9_000_000_000_000:
        reviewed_at = None
    return {"games": games, "mode": mode, "reviewed_at": reviewed_at, "priorities": priorities}
