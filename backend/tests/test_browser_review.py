import pytest

from chessplease.browser_review import CompleteReviewRequest, complete_review, prepare_review
from chessplease.errors import PGNError


def _evidence(played_line: list[str]) -> CompleteReviewRequest:
    best = {"kind": "cp", "score": 25, "depth": 12, "pv": ["e2e4", "e7e5"]}
    return CompleteReviewRequest(
        pgn="1. e4 *", depth=12, hash_mb=32,
        games=[[{"best": best, "played": {**best, "pv": played_line}}]],
    )


def test_browser_results_reuse_game_review_and_move_explanations():
    prepared = prepare_review("1. e4 *")
    assert prepared["games"][0]["moves"] == ["e2e4"]
    review = complete_review(_evidence(["e2e4", "e7e5"]))
    move = review["games"][0]["moves"][0]
    assert review["schema_version"] == 3
    assert move["principal_variation"]["san"] == ["e4", "e5"]
    assert move["classification"]["reason"]


@pytest.mark.parametrize("line", [["e2e4", "e7e4"], ["d2d4", "d7d5"]])
def test_browser_review_rejects_illegal_or_mismatched_played_lines(line):
    with pytest.raises(PGNError, match="Invalid browser analysis at ply 1"):
        complete_review(_evidence(line))
