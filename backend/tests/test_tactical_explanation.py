import chess
import chess.engine

from chessplease.tactical_explanation import explain_tactics


def board_after(*sans):
    board = chess.Board()
    for san in sans:
        board.push_san(san)
    return board


def moves(*ucis):
    return [chess.Move.from_uci(uci) for uci in ucis]


def test_queen_move_threatens_a_mate_only_if_black_ignores_it():
    board = board_after("e4", "e5", "Bc4", "Nc6")
    queen, best = moves("d1h5", "g1f3")
    original = board.fen()

    explanation = explain_tactics(
        board, queen, best, chess.engine.Cp(40), chess.engine.Cp(5), label="good",
    )

    assert "queen out early" in explanation
    assert "Qxf7#" in explanation
    assert "if Black ignores it" in explanation
    assert board.fen() == original


def test_allowed_mate_identifies_the_reply_and_protecting_piece():
    board = board_after("e4", "e5", "Bc4", "Nc6", "Qh5")
    played, winning_reply, best = moves("g8f6", "h5f7", "g7g6")

    explanation = explain_tactics(
        board, played, best, chess.engine.Cp(20), chess.engine.Mate(-1),
        played_line=[played, winning_reply], label="blunder",
    )

    assert "3... Nf6 allows White to checkmate with 4. Qxf7#" in explanation
    assert "bishop on c4 protects the queen on f7" in explanation


def test_missed_immediate_mate_identifies_the_winning_move():
    board = board_after("e4", "e5", "Bc4", "Nc6", "Qh5", "Nf6")
    played, best = moves("h5e2", "h5f7")

    explanation = explain_tactics(
        board, played, best, chess.engine.Mate(1), chess.engine.Cp(-337), label="miss",
    )

    assert "You had mate in one with 4. Qxf7#" in explanation


def test_missed_queen_capture_identifies_the_best_move():
    board = board_after("e4", "e5", "Qh5", "Nf6", "Qh6")
    played, best = moves("d7d6", "g7h6")

    explanation = explain_tactics(
        board, played, best, chess.engine.Cp(851), chess.engine.Cp(115),
        best_line=[best], played_line=[played], label="miss",
    )

    assert explanation == "You could have taken White’s queen on h6 with 3... gxh6."


def test_queen_blunder_identifies_the_capture_the_move_allows():
    board = board_after("e4", "e5", "Qh5", "Nf6")
    played, capture, best = moves("h5h6", "g7h6", "h5e5")

    explanation = explain_tactics(
        board, played, best, chess.engine.Cp(-60), chess.engine.Cp(-850),
        played_line=[played, capture], label="blunder",
    )

    assert explanation == "Black can take your queen on h6 with gxh6."


def test_later_capture_explains_the_first_reply():
    board = chess.Board("3r4/p4k1p/5p1B/2b2p2/8/5KPP/PP3P2/4R3 w - - 0 27")
    assert board.is_valid()
    played, reply, king, capture, best = moves("f3f4", "d8d2", "f4f3", "d2f2", "h6f4")
    explanation = explain_tactics(
        board, played, best, chess.engine.Cp(10), chess.engine.Cp(-140),
        played_line=[played, reply, king, capture], label="mistake",
    )
    assert explanation == "Black can start with Rd2 and later take your pawn on f2."


def test_brilliant_sacrifice_tells_what_it_gives_up_and_what_follows():
    board = chess.Board("4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 0 16")
    played, capture, mate = moves("b3b8", "d7b8", "d1d8")

    explanation = explain_tactics(
        board, played, played, chess.engine.Mate(2), chess.engine.Mate(2),
        played_line=[played, capture, mate], label="brilliant",
    )

    assert "give up your queen" in explanation
    assert "force mate in 2" in explanation
    assert "One line starts with 16. Qb8+ 16... Nxb8 17. Rd8#" in explanation


def test_tactics_defers_on_a_quiet_move_without_a_verified_tactical_change():
    board = chess.Board()
    book, best = moves("e2e4", "d2d4")

    explanation = explain_tactics(
        board, book, best, chess.engine.Cp(31), chess.engine.Cp(26), label="book",
    )

    assert explanation is None
