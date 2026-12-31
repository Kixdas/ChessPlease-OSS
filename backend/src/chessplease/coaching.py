"""Deterministic review priorities and short summaries of recorded play."""

from collections import Counter

from chessplease.concepts import CONCEPTS

ERROR_LABELS = {"miss", "mistake", "blunder"}


def review_coaching(moves: list[dict]) -> dict:
    """Select teachable moments using the verified event, then move quality."""
    candidates = []
    themes: dict[str, Counter] = {"white": Counter(), "black": Counter()}
    counts: dict[str, Counter] = {"white": Counter(), "black": Counter()}
    for move in moves:
        label = move["classification"]["label"]
        side = move["color"]
        counts[side][label] += 1
        priorities = []
        for finding in move["tactics"]:
            concept = finding["concept_id"]
            outcome = finding["evidence"]["outcome"]
            name = CONCEPTS[concept].name
            if outcome == "conditional_mate" and concept == "relative_pin":
                priorities.append((90, "Relative pin and mating trap"))
            elif outcome == "forced_mate" and label in ERROR_LABELS and concept == "forced_mating_combination":
                priorities.append((100, "Missed mate" if finding["action"] == "missing" else "Allowed mate"))
            elif outcome.startswith("material_") and label in ERROR_LABELS:
                priorities.append((78, name))
            elif label in {"great", "brilliant"} and outcome in {"compensation", "material_gain", "forced_mate"}:
                priorities.append((74, name))
            elif outcome == "pattern" and (concept == "absolute_pin" or concept == "relative_pin" and any(
                piece["role"] == "behind" and piece["piece"] in {"rook", "queen"} for piece in finding["pieces"]
            )):
                priorities.append((42, name))
        if label in ERROR_LABELS:
            priorities.append(({"miss": 65, "mistake": 55, "blunder": 71}[label], label.capitalize()))
        elif label in {"great", "brilliant"}:
            priorities.append((64, label.capitalize()))
        if priorities:
            priority, title = max(priorities)
            candidates.append({"ply": move["ply"], "title": title, "priority": priority, "color": side})
            if priority >= 55:
                themes[side][title] += 1

    picks = []
    for candidate in sorted(candidates, key=lambda item: (-item["priority"], item["ply"])):
        if len(picks) == 8:
            break
        if any(abs(pick["ply"] - candidate["ply"]) <= 2 and pick["title"] == candidate["title"] for pick in picks):
            continue
        picks.append(candidate)

    return {
        "moments": sorted(picks, key=lambda item: item["ply"]),
        "sides": {
            side: {"grades": dict(counts[side]),
                   "themes": [{"title": title, "count": count} for title, count in themes[side].most_common(3)]}
            for side in ("white", "black")
        },
    }
