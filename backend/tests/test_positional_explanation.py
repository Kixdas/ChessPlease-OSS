import chess

from chessplease.positional_explanation import explain_position


def test_king_pawn_controls_center_and_opens_two_lines():
    board = chess.Board()
    assert explain_position(board, board.parse_san("e4")) == (
        "Advances the e-pawn to e4, which controls d5 and opens lines for the bishop and queen."
    )
    assert board.fen() == chess.STARTING_FEN


def test_developing_knight_adds_control_of_center():
    board = chess.Board()
    assert explain_position(board, board.parse_san("Nf3")) == (
        "Develops the knight to f3 and controls d4 and e5."
    )


def test_developing_knight_guards_a_center_pawn():
    board = chess.Board()
    for san in ("e4", "e5", "Nf3"):
        board.push_san(san)
    assert explain_position(board, board.parse_san("Nc6")) == (
        "Develops the knight to c6 and guards the pawn on e5."
    )


def test_castling_and_recapture_use_the_displayed_board():
    board = chess.Board()
    for san in ("e4", "e5", "Nf3", "Nf6", "Bc4", "Nxe4"):
        board.push_san(san)
    assert explain_position(board, board.parse_san("O-O")) == (
        "Castles kingside with the king on g1 and rook on f1."
    )
    assert explain_position(board, board.parse_san("Nxe5")) == "Captures the pawn on e5."

    board = chess.Board()
    for san in ("e4", "d5", "exd5"):
        board.push_san(san)
    assert explain_position(board, board.parse_san("Qxd5")) == "Recaptures on d5, taking a pawn."


def test_en_passant_mentions_the_square_of_the_captured_pawn():
    board = chess.Board()
    for san in ("e4", "a6", "e5", "d5"):
        board.push_san(san)
    assert explain_position(board, board.parse_san("exd6")) == "Takes the pawn on d5 en passant."


def test_promotion_and_giving_check():
    board = chess.Board("4k3/P7/8/8/8/8/8/4K3 w - - 0 1")
    assert explain_position(board, board.parse_san("a8=Q+")) == (
        "Promotes the pawn on a8 to a queen, giving check."
    )


def test_blocks_an_existing_check_and_uses_open_file_language():
    board = chess.Board("4k3/4r3/8/8/8/5N2/8/4K3 w - - 0 1")
    assert explain_position(board, board.parse_san("Ne5")) == "Blocks the check with the knight on e5."
    board = chess.Board("4k3/8/8/8/8/8/8/R3K3 w - - 0 1")
    assert explain_position(board, board.parse_san("Rd1")) == "Moves the rook to d1 on the open d-file."


def test_illegal_move_has_no_explanation():
    board = chess.Board()
    assert explain_position(board, chess.Move.from_uci("e2e5")) is None
