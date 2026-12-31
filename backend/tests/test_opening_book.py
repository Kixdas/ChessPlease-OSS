import chess

from chessplease.opening_book import is_book_move


def test_book_recognizes_moves_from_the_opening_catalog():
    board = chess.Board()
    assert is_book_move(board, board.parse_san("e4"))
    board.push_san("e4")
    assert is_book_move(board, board.parse_san("c5"))


def test_book_recognizes_transpositions_and_rejects_absent_moves():
    board = chess.Board()
    for san in ("Nf3", "Nc6", "e4", "e5"):
        board.push_san(san)

    assert is_book_move(board, board.parse_san("Bb5"))
    assert not is_book_move(board, board.parse_san("h3"))


def test_standard_book_does_not_label_chess960_moves():
    board = chess.Board.from_chess960_pos(518)
    assert not is_book_move(board, board.parse_san("e4"))
