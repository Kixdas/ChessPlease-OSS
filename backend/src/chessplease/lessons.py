"""Authored lesson positions and recommendations from saved game evidence."""

from datetime import date, timedelta
from functools import cache
from hashlib import sha256
import json
from pathlib import Path

from chessplease.position import load_position

_EPOCH = date(2026, 12, 10)
_CRITICAL = ("miss", "mistake", "blunder")
_EDITION = 2
_COURSE_FILES = (
    "lesson-endgames-tactics.json", "lesson-strategy.json", "lesson-calculation.json", "lesson-practical-play.json",
    "lesson-defense-and-planning.json", "lesson-racing-and-conversion.json",
    "lesson-beginner.json", "lesson-patterns.json", "lesson-calculation-practice.json", "lesson-classics.json",
    "lesson-repertoire.json",
)


@cache
def catalog() -> dict:
    data = Path(__file__).with_name("data")
    result = {}
    for filename in _COURSE_FILES:
        for record in json.loads((data / filename).read_text(encoding="utf-8")):
            if record["id"] in result:
                raise ValueError(f"Duplicate lesson: {record['id']}")
            result[record["id"]] = record
    checks = json.loads((data / "lesson-position-checks.json").read_text(encoding="utf-8"))
    for lesson_id, quiz in checks.items():
        lesson = result[lesson_id]
        final = lesson["steps"][-1]
        questions = [*quiz["positions"], {**quiz["final"], "fen": final["fen"], "answer": True}]
        if (len(questions) != 3 or {question["answer"] for question in questions[:2]} != {True, False}
                or len({load_position(question["fen"], []).board_fen() for question in questions}) != 3
                or final["kind"] not in ("practice", "conversion")):
            raise ValueError(f"Invalid position check for {lesson_id}")
        lesson["quiz_start"] = len(lesson["steps"]) - 1
        lesson["steps"][-1:] = [
            *({"kind": "quiz", "prompt": quiz["prompt"], "line": [], **question} for question in questions),
            final,
        ]
    return result


def checkpoint_key(lesson_id: str, edition: int = _EDITION) -> str:
    return f"{lesson_id}:{edition}"


def lesson_checkpoint_key(lesson_id: str) -> str:
    return checkpoint_key(lesson_id, _EDITION + int("quiz_start" in catalog()[lesson_id]))


def order_lesson_steps(lesson: dict, owner: int) -> list[dict]:
    """Shuffle the first two questions consistently across the player's devices."""
    steps = lesson["steps"]
    start = lesson.get("quiz_start")
    if start is not None and sha256(f'{owner}:{lesson["id"]}'.encode()).digest()[0] & 1:
        return [*steps[:start], steps[start + 1], steps[start], *steps[start + 2:]]
    return steps


def daily_lesson(day: date) -> str:
    ids = tuple(catalog())
    return ids[(day - _EPOCH).days % len(ids)]


def lesson_week(day: date) -> str:
    return (day - timedelta(days=day.weekday())).isoformat()


def review_example(move: dict, chess960: bool) -> dict | None:
    try:
        if not isinstance(move["position_fen"], str) or len(move["position_fen"]) > 160:
            return None
        board = load_position(move["position_fen"], [], chess960)
        played = board.parse_uci(move["played_move"]["uci"])
        best = board.parse_uci(move["best_move"]["uci"])
        if played == best or not played or not best:
            return None
        return {"fen": board.fen(), "played": board.san(played), "best": board.san(best),
                "played_uci": board.uci(played), "best_uci": board.uci(best)}
    except (KeyError, TypeError, ValueError, AttributeError):
        return None


def recommendations(report: dict) -> list[dict]:
    """Count affected games per concept, using bounded data from client-generated reports."""
    themes = {}
    for lesson in catalog().values():
        for concept in (*lesson.get("themes", []), lesson.get("concept")):
            if concept:
                themes.setdefault(concept, lesson["id"])
    counts = {}
    examples = {}
    for review in report["reviews"][:50]:
        game = review["result"]["games"][0]
        seen = set()
        for move in game["moves"][:600]:
            if not isinstance(move, dict) or move.get("color") != review["side"]:
                continue
            classification = move.get("classification")
            if not isinstance(classification, dict) or classification.get("label") not in _CRITICAL:
                continue
            findings = move.get("tactics")
            if not isinstance(findings, list):
                continue
            for finding in findings[:32]:
                if not isinstance(finding, dict):
                    continue
                concept = finding.get("concept_id")
                if not isinstance(concept, str) or concept not in themes:
                    continue
                evidence = finding.get("evidence")
                hanging = concept == "hanging_piece" and isinstance(evidence, dict) and evidence.get("outcome") == "material_loss"
                if finding.get("action") != "missing" and not hanging:
                    continue
                lesson_id = themes[concept]
                seen.add(lesson_id)
                if lesson_id not in examples:
                    example = review_example(move, game.get("chess960") is True)
                    if example:
                        examples[lesson_id] = example
        for lesson_id in seen:
            counts[lesson_id] = counts.get(lesson_id, 0) + 1
    ranked = sorted(counts, key=lambda lesson_id: (-counts[lesson_id], lesson_id))
    return [{"id": lesson_id, "games": counts[lesson_id], "example": examples.get(lesson_id)}
            for lesson_id in ranked[:3]]


def _notation(fen: str, line: list[str]) -> list[str]:
    board = load_position(fen, [])
    san = []
    for uci in line:
        move = board.parse_uci(uci)
        if not move or board.is_game_over():
            raise ValueError("A lesson continuation ends before its final move.")
        san.append(board.san(move))
        board.push(move)
    return san


@cache
def lesson_content(lesson_id: str) -> dict:
    """Compile all stages at once so the browser can step through them locally."""
    lesson = catalog()[lesson_id]
    stages = []
    for stage in lesson["steps"]:
        fen = stage["fen"]
        board = load_position(fen, [])
        for line in stage.get("illustrations", []):
            _notation(fen, line)
        stages.append({
            **stage,
            "san": _notation(fen, stage["line"]),
            "legal_moves": [board.uci(move) for move in board.legal_moves],
            "replies": [{**reply, "san": _notation(fen, reply["line"])} for reply in stage.get("replies", [])],
            "choices": [{**choice, "san": board.san(board.parse_uci(choice["uci"]))}
                        for choice in stage.get("choices", [])],
        })
    return {**lesson, "steps": stages, "total": len(stages)}


def stage_complete(stage: dict, moves: list[str], answer: bool | None = None) -> bool:
    kind = stage["kind"]
    if kind == "quiz":
        if moves or answer is not stage["answer"]:
            raise ValueError("Review the explanation and choose the correct answer to continue.")
        return True
    if answer is not None:
        raise ValueError("This step does not use a Yes or No answer.")
    if kind in ("theory", "example"):
        if moves:
            raise ValueError("Use Continue after reviewing this position.")
        return True
    if kind in ("choice", "practice"):
        lines = ([stage["line"][:1]] if kind == "choice"
                 else [stage["line"], *(reply["line"] for reply in stage.get("replies", []))])
        if not moves or not any(moves == line[:len(moves)] for line in lines):
            raise ValueError("Try a move that fits the goal of this position.")
        return moves in lines
    if kind != "conversion":
        raise ValueError("Unknown lesson stage.")
    board = load_position(stage["fen"], moves)
    if not board.is_checkmate() or len(moves) % 2 != 1:
        return False
    if stage.get("goal") == "promotion-mate":
        return bool(board.checkers().mask & board.promoted)
    return True
