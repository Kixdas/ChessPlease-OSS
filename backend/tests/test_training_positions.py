import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import chess
from fastapi import Response

from chessplease import api


def test_puzzle_library_has_legal_distinct_positions_and_removes_the_false_fork():
    library = Path(api.__file__).with_name("static") / "training-positions.json"
    positions = json.loads(library.read_text())
    seen = set()
    difficulties = set()
    false_fork = "5k2/7q/8/4N3/8/8/5P2/6K1"
    for item in positions:
        board = chess.Board(item["fen"])
        placement = board.board_fen()
        assert placement != false_fork and placement not in seen
        assert board.is_valid()
        assert board.parse_uci(item["best"]) != board.parse_san(item["move"])
        difficulties.add(item["rating"])
        seen.add(placement)
    assert len(seen) >= 100
    assert len(difficulties) >= 4


def test_featured_catalog_ends_in_mate_or_a_material_advantage():
    library = Path(api.__file__).with_name("static") / "featured-positions.json"
    positions = json.loads(library.read_text())
    assert len(positions) >= 17
    assert len({item["title"] for item in positions}) == len(positions)
    placements = set()
    for item in positions:
        board = chess.Board(item["fen"])
        assert board.is_valid()
        assert board.board_fen() not in placements
        placements.add(board.board_fen())
        player = board.turn
        assert len(item["line"]) >= 3 and len(item["line"]) % 2 == 1
        for move in item["line"]:
            legal = board.parse_uci(move["uci"])
            assert board.san(legal) == move["san"]
            board.push(legal)
        values = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9}
        advantage = sum(value * (len(board.pieces(piece, player)) - len(board.pieces(piece, not player)))
                        for piece, value in values.items())
        assert board.is_checkmate() or advantage >= 2
        assert item["title"] and item["explanation"]
        if "source" in item:
            assert item["source"].startswith("https://")
            assert all(item[field] for field in ("white", "black", "event"))


def test_featured_rotation_uses_utc_date(monkeypatch):
    from chessplease import accounts

    class Clock:
        now_at = datetime(2026, 12, 9, 23, 59, 59, tzinfo=UTC)

        @classmethod
        def now(cls, zone):
            return cls.now_at.astimezone(zone)

    monkeypatch.setattr(accounts, "datetime", Clock)
    day, puzzle = accounts._featured_today()
    assert day == "2026-12-09"
    assert puzzle["title"] == "The queen can wait"
    Clock.now_at = datetime(2026, 12, 10, tzinfo=UTC)
    day, next_puzzle = accounts._featured_today()
    assert day == "2026-12-10"
    assert next_puzzle["title"] != puzzle["title"]
    Clock.now_at = datetime(2026, 12, 11, 23, 59, 59, tzinfo=UTC)
    assert accounts._featured_today()[1]["title"] == "The first check matters"
    Clock.now_at += timedelta(seconds=1)
    day, refreshed = accounts._featured_today()
    assert day == "2026-12-12"
    assert refreshed["title"] == "The pawn joins the attack"
    new_titles = []
    for _ in range(12):
        new_titles.append(accounts._featured_today()[1]["title"])
        Clock.now_at += timedelta(days=1)
    assert len(set(new_titles)) == 12
    assert accounts._featured_today()[1]["title"] == puzzle["title"]


def test_featured_response_counts_down_using_utc_server_time(monkeypatch):
    from chessplease import accounts

    class Store:
        def featured_choice(self, owner, day, default):
            return default

        def featured_progress(self, owner, day):
            assert owner == 1 and day == "2026-12-12"
            return {"step": 1, "solved": False}

    class Clock:
        @classmethod
        def now(cls, zone):
            return datetime(2026, 12, 12, 23, 59, 58, 500_000, tzinfo=zone)

    monkeypatch.setattr(accounts, "datetime", Clock)
    monkeypatch.setattr(accounts, "_game_owner", lambda request, store: 1)
    response = Response()
    featured = accounts.featured_puzzle(None, response, Store())
    assert featured["refresh_after_ms"] == 1500
    assert featured["step"] == 1 and not featured["solved"]
    assert response.headers["cache-control"] == "no-store"


def test_404_replays_real_moves_to_checkmate():
    games = json.loads((Path(api.__file__).with_name("static") / "famous-games.json").read_text())
    assert len({game["title"] for game in games}) >= 4
    assert any(game["title"] == "The Opera Game" and game["finish"].endswith("Rd8#") for game in games)
    for game in games:
        assert all(game[key] for key in ("white", "black", "why", "place"))
        board = chess.Board()
        for san in game["setup"].split():
            board.push_san(san)
        assert board.turn == chess.BLACK
        for san in [game["blunder"], *game["finish"].split()]:
            move = board.parse_san(san)
            assert board.san(move) == san
            board.push(move)
        assert board.is_checkmate() and board.turn == chess.BLACK
