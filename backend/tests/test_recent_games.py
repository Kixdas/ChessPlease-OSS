import json
from urllib.error import HTTPError

import pytest
from fastapi import HTTPException

from chessplease import recent_games as imports


def test_chesscom_picks_latest_pgns_across_months(monkeypatch):
    base = "https://api.chess.com/pub/player/someone/games/"
    now = 1_780_000_000
    played = {
        "rules": "chess", "pgn": "1. e4 *",
        "white": {"username": "Someone"}, "black": {"username": "Opponent"},
    }
    responses = {
        base + "archives": {"archives": [base + "2026/05", "https://example.test/2026/12", base + "2026/06"]},
        base + "2026/06": {"games": [{**played, "end_time": now}]},
        base + "2026/05": {"games": [
            {**played, "end_time": now - 500},
            {**played, "pgn": "1. d4 *", "end_time": now - 50},
            {**played, "rules": "crazyhouse", "end_time": now},
        ]},
    }
    monkeypatch.setattr(imports, "_read", lambda url, *_: json.dumps(responses[url]).encode())
    games = imports.recent_games(imports.GameLookup(platform="chesscom", username="Someone"))["games"]
    assert [game["pgn"] for game in games] == ["1. e4 *", "1. d4 *", "1. e4 *"]
    assert games[0]["black"] == "Opponent"


def test_lichess_reads_pgn_from_ndjson(monkeypatch):
    def read(url, accept, deadline):
        assert "pgnInJson=true" in url
        assert accept == "application/x-ndjson"
        return json.dumps({
            "variant": "standard",
            "pgn": "1. d4 *",
            "players": {"white": {"user": {"name": "Someone"}}, "black": {"aiLevel": 2}},
            "lastMoveAt": 1780000000000,
        }).encode() + b"\n"

    monkeypatch.setattr(imports, "_read", read)
    [game] = imports.recent_games(imports.GameLookup(platform="lichess", username="Someone"))["games"]
    assert (game["white"], game["black"], game["pgn"]) == ("Someone", "Stockfish level 2", "1. d4 *")


def test_provider_rate_limit_is_explained(monkeypatch):
    def throttled(url, *_):
        raise HTTPError(url, 429, "Too many requests", None, None)

    monkeypatch.setattr(imports, "_read", throttled)
    with pytest.raises(HTTPException) as error:
        imports.recent_games(imports.GameLookup(platform="lichess", username="Someone"))
    assert error.value.status_code == 503
    assert "limiting requests" in error.value.detail


@pytest.mark.parametrize(("result", "username", "expected"), [
    ("1-0", "alice", "W"), ("1-0", "BOB", "L"), ("0-1", "bob", "W"),
    ("0-1", "alice", "L"), ("1/2-1/2", "Bob", "D"), ("*", "Alice", None),
])
def test_result_uses_the_looked_up_players_side(result, username, expected):
    game = imports._game(f'[Result "{result}"]\n\n1. e4 {result}', "Alice", "Bob", 0, username)
    assert game["outcome"] == expected


def test_lichess_requests_twenty_games_in_the_preferred_mode(monkeypatch):
    def read(url, *_):
        assert "max=20" in url
        assert "perfType=correspondence" in url
        return b""

    monkeypatch.setattr(imports, "_read", read)
    lookup = imports.GameLookup(platform="lichess", username="Someone", mode="daily", limit=20)
    assert imports.recent_games(lookup) == {"games": []}


@pytest.mark.parametrize("platform,mode,payload,expected", [
    ("chesscom", "rapid", {"chess_rapid": {"last": {"rating": 935}},
                           "chess_blitz": {"last": {"rating": 1200}}}, 935),
    ("chesscom", "blitz", {"chess_rapid": {"last": {"rating": 935}}}, None),
    ("lichess", "daily", {"perfs": {"correspondence": {"games": 5, "rating": 1275}}}, 1275),
    ("lichess", "rapid", {"perfs": {"rapid": {"games": 0, "rating": 1500}}}, None),
])
def test_preferred_rating_uses_only_the_linked_time_control(monkeypatch, platform, mode, payload, expected):
    monkeypatch.setattr(imports, "_read", lambda *args: json.dumps(payload).encode())
    lookup = imports.GameLookup(platform=platform, username="Example", mode=mode)
    assert imports.preferred_rating(lookup) == expected
