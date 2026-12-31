from __future__ import annotations

import chess
import chess.engine
import pytest

from chessplease.classification import classify_move


def _line(board, *san_moves):
    replay = board.copy(stack=False)
    return [replay.push_san(san) for san in san_moves]


@pytest.mark.parametrize(
    ("best_cp", "played_cp", "played_san", "expected"),
    [
        (40, 40, "e4", "best"),
        (40, 23, "d4", "excellent"),
        (40, 3, "d4", "good"),
        (40, -80, "d4", "mistake"),
        (175, 20, "d4", "miss"),
        (35, -220, "d4", "blunder"),
    ],
)
def test_labels_distinguish_move_quality(best_cp, played_cp, played_san, expected):
    board = chess.Board()
    label = classify_move(
        board,
        board.parse_san(played_san),
        board.parse_san("e4"),
        chess.engine.Cp(best_cp),
        chess.engine.Cp(played_cp),
    )
    assert label.label == expected
    assert label.as_json() == {"label": expected, "reason": label.reason}


def test_book_move_has_precedence_over_good_move_but_not_tactical_error():
    board = chess.Board()
    move = board.parse_san("d4")
    best = board.parse_san("e4")
    assert classify_move(
        board, move, best, chess.engine.Cp(50), chess.engine.Cp(10), is_book=True,
    ).label == "book"
    assert classify_move(
        board, move, best, chess.engine.Cp(50), chess.engine.Mate(-2), is_book=True,
    ).label == "blunder"


def test_missed_mate_and_hanging_mate_are_distinct():
    board = chess.Board()
    move = board.parse_san("d4")
    best = board.parse_san("e4")
    assert classify_move(
        board, move, best, chess.engine.Mate(2), chess.engine.Cp(15),
    ).label == "miss"
    assert classify_move(
        board, move, best, chess.engine.Mate(2), chess.engine.Mate(-1),
    ).label == "blunder"


@pytest.mark.parametrize(
    ("fen", "played_san", "best_san", "reply", "evaluation", "expected", "reason"),
    [
        ("1r4k1/8/8/8/R7/8/8/4K3 w - - 0 1", "Rb4", "Ra7", "Rxb4", -160, "blunder", "rook"),
        ("1r4k1/8/8/8/B7/8/8/4K3 w - - 0 1", "Bb5", "Bd1", "Rxb5", -160, "mistake", "bishop"),
        ("1r4k1/8/8/8/8/8/1P6/1R2K3 w - - 0 1", "Ra1", "Kf1", "Rxb2", -85, "mistake", "material"),
    ],
)
def test_stockfish_capture_line_distinguishes_which_material_is_lost(
    fen, played_san, best_san, reply, evaluation, expected, reason,
):
    board = chess.Board(fen)
    pv = _line(board, played_san, reply)
    label = classify_move(
        board, pv[0], board.parse_san(best_san),
        chess.engine.Cp(20), chess.engine.Cp(evaluation), played_line=pv,
    )
    assert label.label == expected
    assert reason in label.reason


def test_great_can_be_the_only_good_move_or_punish_a_rough_move():
    board = chess.Board()
    move = board.parse_san("e4")
    even_score = chess.engine.Cp(15)
    advantage = chess.engine.Cp(195)
    weak_alternative = chess.engine.Cp(-125)
    assert classify_move(board, move, move, even_score, even_score).label == "best"
    assert classify_move(
        board, move, move, even_score, even_score, second_score=weak_alternative,
    ).label == "great"
    assert classify_move(
        board, move, move, advantage, advantage, opponent_mistake=True,
    ).label == "great"
    assert classify_move(
        board, move, move, even_score, even_score, opponent_mistake=True,
    ).label == "best"


def test_brilliant_requires_an_actual_piece_offer_in_the_engine_line():
    board = chess.Board("4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 0 16")
    pv = _line(board, "Qb8+", "Nxb8", "Rd8#")
    mate = chess.engine.Mate(2)
    label = classify_move(board, pv[0], pv[0], mate, mate, played_line=pv)
    assert label.label == "brilliant"
    assert "queen" in label.reason
    assert classify_move(board, pv[0], pv[0], mate, mate, played_line=pv[:1]).label == "best"


def test_equal_exchange_followed_by_recapture_is_not_a_sacrifice():
    board = chess.Board("1r4k1/8/8/8/8/8/1P6/1R2K3 w - - 0 1")
    pv = _line(board, "Kf1", "Rxb2", "Rxb2")
    score = chess.engine.Cp(185)
    assert classify_move(
        board, pv[0], pv[0], score, score, played_line=pv,
    ).label == "best"


@pytest.mark.parametrize(
    ("continuation", "reason"),
    [
        (("Qxd8", "Kg6", "Qd7"), "gains more material"),
        (("Qe2", "g6", "Qf3"), "still finds an advantage"),
    ],
)
def test_brilliant_can_have_material_or_positional_compensation(continuation, reason):
    board = chess.Board("3q2k1/6pp/8/8/8/3B4/8/3Q2K1 w - - 0 1")
    pv = _line(board, "Bxh7+", "Kxh7", *continuation)
    score = chess.engine.Cp(170)
    label = classify_move(board, pv[0], pv[0], score, score, played_line=pv)
    assert label.label == "brilliant"
    assert reason in label.reason


@pytest.mark.parametrize(("best_cp", "played_cp"), [(851, 115), (791, 261)])
def test_skipping_an_available_queen_capture_is_a_miss(best_cp, played_cp):
    board = chess.Board("rnbqkb1r/pppp1ppp/5n1Q/4p3/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 3 3")
    played_line = _line(board, "d6", "Qe3", "Be7", "Nf3", "d5", "Nxe5", "O-O")
    best_line = _line(board, "gxh6", "f3", "d5")
    label = classify_move(
        board, played_line[0], best_line[0], chess.engine.Cp(best_cp), chess.engine.Cp(played_cp),
        played_line=played_line, best_line=best_line,
    )

    assert label.label == "miss"
    assert "queen" in label.reason
    assert "gxh6" in label.reason


def test_hanging_a_rook_is_a_blunder_even_if_the_best_line_would_win_material():
    board = chess.Board("1r4k1/8/8/8/R6q/8/4K3/8 w - - 0 1")
    played_line = _line(board, "Rb4", "Rxb4")
    best_line = _line(board, "Rxh4", "Kg7")
    result = classify_move(
        board, played_line[0], best_line[0], chess.engine.Cp(500), chess.engine.Cp(-600),
        played_line=played_line, best_line=best_line,
    )

    assert result.label == "blunder"
    assert "rook" in result.reason



def test_missing_a_free_queen_can_leave_the_mover_worse_without_losing_material():
    board = chess.Board("rnbqkb1r/pppp1ppp/5n1Q/4p3/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 3 3")
    played_line = _line(board, "d6", "Qe3", "Be7", "Nf3")
    best_line = _line(board, "gxh6", "f3", "d5")
    result = classify_move(
        board, played_line[0], best_line[0], chess.engine.Cp(650), chess.engine.Cp(-200),
        played_line=played_line, best_line=best_line,
    )

    assert result.label == "miss"
    assert "queen" in result.reason


def test_teachable_mate_misses_follow_position_and_distance():
    from chessplease.scores import teachable_mate_miss

    assert not teachable_mate_miss(chess.engine.Mate(9), chess.engine.Cp(1177))
    assert not teachable_mate_miss(chess.engine.Mate(11), chess.engine.Cp(1017))
    assert not teachable_mate_miss(chess.engine.Mate(4), chess.engine.Cp(500))
    assert teachable_mate_miss(chess.engine.Mate(3), chess.engine.Cp(500))
    assert teachable_mate_miss(chess.engine.Mate(5), chess.engine.Cp(0))
    assert not teachable_mate_miss(chess.engine.Mate(3), chess.engine.Mate(5))


def test_long_engine_mate_does_not_downgrade_an_already_winning_move():
    board = chess.Board()
    grade = classify_move(
        board, chess.Move.from_uci("d2d4"), chess.Move.from_uci("e2e4"),
        chess.engine.Mate(11), chess.engine.Cp(1017),
    )
    assert grade.label == "excellent"
    assert "decisive advantage" in grade.reason


def test_bishop_block_with_equal_takeback_is_not_brilliant():
    board = chess.Board("2bQ3r/Np3kpp/4pp2/p2Q4/1bP1p3/4P1P1/4NPBP/R1B1K2R w KQ - 0 15")
    pv = _line(board, "Bd2", "Bxd2+", "Qxd2", "e5", "Qxc8")
    score = chess.engine.Cp(1900)
    assert classify_move(board, pv[0], pv[0], score, score, played_line=pv).label == "best"


def test_queen_for_rook_back_rank_mate_is_brilliant():
    board = chess.Board("r5k1/5ppp/8/8/8/3Q4/8/3R2K1 w - - 0 1")
    pv = _line(board, "Qd8+", "Rxd8", "Rxd8#")
    score = chess.engine.Mate(2)
    assert classify_move(board, pv[0], pv[0], score, score, played_line=pv).label == "brilliant"


def test_check_preserves_decisive_advantage_after_a_short_mate():
    from chessplease.retry import sufficient_attempt
    from chessplease.scores import mate_comparison

    board = chess.Board("7k/8/4K3/8/8/8/8/3Q4 w - - 0 1")
    best, played = chess.engine.Mate(3), chess.engine.Cp(1300)
    assert mate_comparison(best, played)[0] != "winning_mate_lost"
    assert sufficient_attempt(best, played)
    assert classify_move(board, board.parse_san("Qd8+"), board.parse_san("Kf7"), best, played).label == "excellent"
    assert not sufficient_attempt(best, chess.engine.Cp(90))


def test_easy_alternative_win_downgrades_an_optional_sacrifice():
    board = chess.Board("3q2k1/6pp/8/8/8/3B4/8/3Q2K1 w - - 0 1")
    pv = _line(board, "Bxh7+", "Kxh7", "Qxd8", "Kg6", "Qd7")
    score = chess.engine.Cp(590)
    assert classify_move(
        board, pv[0], pv[0], score, score, second_score=chess.engine.Cp(550), played_line=pv,
    ).label == "best"


def test_missing_mate_and_dropping_a_queen_can_still_be_a_blunder():
    other = chess.Board("r5k1/5ppp/8/8/8/3Q4/8/3R2K1 w - - 0 1")
    line = _line(other, "Qa3", "Rxa3")
    grade = classify_move(other, line[0], other.parse_san("Qd8+"), chess.engine.Mate(2),
                          chess.engine.Cp(800), played_line=line)
    assert grade.label == "blunder"
