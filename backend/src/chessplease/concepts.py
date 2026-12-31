"""Shared terminology for review and future training features."""

from dataclasses import asdict, dataclass


@dataclass(frozen=True, slots=True)
class Concept:
    id: str
    name: str
    definition: str
    category: str
    related: tuple[str, ...]
    puzzle_tags: tuple[str, ...]
    detail: str | None = None
    aliases: tuple[str, ...] = ()


CONCEPTS = {
    concept.id: concept for concept in (
        Concept("absolute_pin", "Absolute pin", "A piece cannot move off a line because doing so would expose its king to check.",
                "tactical", ("relative_pin", "skewer"), ("pin",),
                "The piece can still move along the line if the king remains protected."),
        Concept("relative_pin", "Relative pin", "A piece can legally move, but doing so exposes a more valuable piece behind it.",
                "tactical", ("absolute_pin", "sacrifice"), ("pin",),
                "Sometimes the tactic on the other side of the board is worth more than the exposed piece."),
        Concept("fork", "Fork", "One piece attacks two or more important targets at once.",
                "tactical", ("double_attack",), ("fork",)),
        Concept("double_attack", "Double attack", "Two targets are attacked at once, so defending one can leave the other exposed.",
                "tactical", ("fork", "discovered_attack"), ("fork", "discoveredAttack")),
        Concept("skewer", "Skewer", "A line attack makes the front piece move and reveals a target behind it.",
                "tactical", ("absolute_pin", "discovered_attack"), ("skewer",)),
        Concept("discovered_attack", "Discovered attack", "Moving one piece opens a line of attack for a piece behind it.",
                "tactical", ("discovered_check", "clearance"), ("discoveredAttack",)),
        Concept("discovered_check", "Discovered check", "Moving one piece lets a different piece give check through the opened line.",
                "tactical", ("discovered_attack", "double_attack"), ("discoveredAttack",)),
        Concept("hanging_piece", "Hanging piece", "A piece is hanging when the opponent can take it without a recapture or enough compensation.",
                "tactical", ("fork", "removing_the_defender"), ("hangingPiece",), aliases=("hanging", "hung")),
        Concept("tempo", "Tempo", "A tempo is a turn. You can gain one by making a useful move that also makes the opponent respond.",
                "positional", ("zwischenzug", "discovered_attack"), ("quietMove",)),
        Concept("removing_the_defender", "Removing the defender", "Taking a piece that was protecting another piece or an important square.",
                "tactical", ("deflection", "overloaded_defender"), ("capturingDefender",), aliases=("removes the defender",)),
        Concept("deflection", "Deflection", "A move draws a defender away from something it was protecting.",
                "tactical", ("decoy", "overloaded_defender"), ("deflection",)),
        Concept("zwischenzug", "Zwischenzug", "A forcing move played before an expected move, such as a recapture.",
                "tactical", ("tempo", "deflection"), ("intermezzo",), aliases=("in-between move",)),
        Concept("overloaded_defender", "Overloaded defender", "One piece is responsible for protecting two targets and cannot keep both safe.",
                "tactical", ("deflection", "removing_the_defender"), ("deflection",), aliases=("overloaded",)),
        Concept("sacrifice", "Sacrifice", "Offering material to gain something in return, such as a stronger attack or checkmate.",
                "tactical", ("decoy", "forced_mating_combination"), ("sacrifice",), aliases=("sacrifices", "sacrificing")),
        Concept("clearance", "Clearance", "A move vacates a square or line so another piece can use it.",
                "tactical", ("discovered_attack", "interference"), ("clearance",)),
        Concept("decoy", "Decoy", "A move lures an opposing piece to a square where it can be exploited.",
                "tactical", ("deflection", "sacrifice"), ("attraction",), aliases=("decoys",)),
        Concept("interference", "Interference", "A piece steps between a defender and its target, cutting the line of protection.",
                "tactical", ("clearance", "removing_the_defender"), ("interference",)),
        Concept("back_rank_weakness", "Back-rank weakness", "A king on its starting rank has too few escapes, leaving it vulnerable to a rook or queen.",
                "positional", ("forced_mating_combination", "clearance"), ("backRankMate",), aliases=("back-rank mate",)),
        Concept("forced_mating_combination", "Forced mating combination", "A sequence that leads to checkmate against every legal defense from the stated position.",
                "tactical", ("sacrifice", "back_rank_weakness"), ("mate",),
                "If the sequence depends on a mistake first, mate is only forced after that mistake.",
                ("mating combination", "forced mate", "checkmate")),
    )
}


def concept_payload() -> dict[str, dict]:
    return {key: asdict(concept) for key, concept in CONCEPTS.items()}
