import json
from pathlib import Path

import chess


_GAMES = json.loads((Path(__file__).parents[1] / "src/chessplease/static/mini-games.json").read_text())


def test_sprint_positions_have_one_knight_fork_that_wins_the_queen():
    forks = _GAMES["forks"]
    assert len({fen for fen, _ in forks}) == len(forks) >= 120
    assert {chess.Board(fen).turn for fen, _ in forks} == {chess.WHITE, chess.BLACK}
    for fen, solution in forks:
        board = chess.Board(fen)
        assert board.is_valid() and not board.is_check()
        queen, = board.pieces(chess.QUEEN, not board.turn)
        candidates = [
            move for move in board.legal_moves
            if board.piece_type_at(move.from_square) == chess.KNIGHT and board.gives_check(move)
            and chess.BB_KNIGHT_ATTACKS[move.to_square] & chess.BB_SQUARES[queen]
        ]
        assert [move.uci() for move in candidates] == [solution], fen
        board.push(candidates[0])
        assert not board.is_game_over()
        for reply in list(board.legal_moves):
            board.push(reply)
            capture = chess.Move(candidates[0].to_square, queen)
            assert capture in board.legal_moves, (fen, reply)
            board.push(capture)
            assert not any(move.to_square == queen for move in board.legal_moves), (fen, reply)
            board.pop()
            board.pop()


def test_memory_games_play_six_legal_half_moves_from_the_starting_position():
    lines = _GAMES["openings"]
    assert len(set(lines)) == len(lines) >= 5
    for line in lines:
        board = chess.Board()
        for move in line.split():
            assert board.push_san(move)
        assert board.ply() == 6


def test_mate_sprint_has_a_single_mate_and_balanced_sides():
    mates = _GAMES["mates"]
    assert len(mates) >= 150
    assert sum(chess.Board(fen).turn for fen, _ in mates) * 2 == len(mates)
    seen = {fen.rsplit(" ", 2)[0] for fen, _ in _GAMES["forks"]}
    for fen, solution in mates:
        board = chess.Board(fen)
        assert board.is_valid() and not board.is_check()
        key = board.fen().rsplit(" ", 2)[0]
        assert key not in seen
        seen.add(key)
        wins = []
        for move in list(board.legal_moves):
            assert not move.promotion
            board.push(move)
            if board.is_checkmate():
                wins.append(move.uci())
            board.pop()
        assert wins == [solution], fen
