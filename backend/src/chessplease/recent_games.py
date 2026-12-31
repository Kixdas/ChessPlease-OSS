"""Fetch PGNs from public game archives."""

from datetime import UTC, datetime
import json
import re
from time import monotonic
from typing import Literal
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/recent-games")
_LIMIT = 10
_MAX_RESPONSE = 24 * 1024 * 1024


class GameLookup(BaseModel):
    platform: Literal["chesscom", "lichess"]
    mode: Literal["ultrabullet", "bullet", "blitz", "rapid", "classical", "daily"] | None = None
    limit: int = Field(default=_LIMIT, ge=1, le=100)
    username: str = Field(pattern=r"^[A-Za-z0-9_-]{1,30}$")


def _read(url: str, accept: str, deadline: float) -> bytes:
    remaining = deadline - monotonic()
    if remaining <= 0:
        raise TimeoutError
    request = Request(url, headers={
        "Accept": accept,
        "User-Agent": "ChessPlease/1.0 (https://github.com/Kixdas/ChessPlease-OSS)",
    })
    with urlopen(request, timeout=min(remaining, 6)) as response:
        data = response.read(_MAX_RESPONSE + 1)
    if len(data) > _MAX_RESPONSE:
        raise ValueError("The archive is larger than ChessPlease can import.")
    return data


def _game(pgn, white, black, timestamp, username, *, milliseconds=False) -> dict | None:
    if not isinstance(pgn, str) or not pgn.strip() or len(pgn) > 1_000_000:
        return None
    date = ended_at = None
    if isinstance(timestamp, (float, int)) and 0 < timestamp < (10**13 if milliseconds else 10**10):
        ended_at = timestamp / (1000 if milliseconds else 1)
        date = datetime.fromtimestamp(ended_at, UTC).date().isoformat()
    result = re.search(r'^\[Result "(1-0|0-1|1/2-1/2)"\]\s*$', pgn, re.MULTILINE)
    player = username.casefold()
    side = "white" if (white or "").casefold() == player else "black" if (black or "").casefold() == player else None
    outcome = None
    if result and side:
        if result[1] == "1/2-1/2":
            outcome = "D"
        else:
            winner = "white" if result[1] == "1-0" else "black"
            outcome = "W" if side == winner else "L"
    return {
        "pgn": pgn, "white": white or "White", "black": black or "Black",
        "date": date, "ended_at": ended_at, "outcome": outcome,
    }


def _chesscom(username: str, deadline: float, mode=None, limit=_LIMIT) -> list[dict]:
    base = f"https://api.chess.com/pub/player/{username.lower()}/games/"
    archives = json.loads(_read(base + "archives", "application/json", deadline))["archives"]
    archive_pattern = re.compile(re.escape(base) + r"(\d{4}/(?:0[1-9]|1[0-2]))", re.IGNORECASE)
    months = {match[1] for archive in archives if (match := archive_pattern.fullmatch(archive))}
    accepted_modes = {"ultrabullet": {"bullet"}, "classical": {"rapid"}, "daily": {"daily"}}.get(mode, {mode})
    games = []
    for month in sorted(months, reverse=True)[:12 if limit > 50 else 6]:
        archive = json.loads(_read(base + month, "application/json", deadline))["games"]
        for item in sorted(archive, key=lambda game: game.get("end_time") or 0, reverse=True):
            if item.get("rules") not in {"chess", "chess960"} or (mode and item.get("time_class") not in accepted_modes):
                continue
            if mode in {"ultrabullet", "classical", "rapid"}:
                # Estimate the time control at 40 moves, as Lichess does.
                parts = str(item.get("time_control") or "").split("+")
                if all(part.isdigit() for part in parts) and len(parts) <= 2:
                    seconds = int(parts[0]) + (40 * int(parts[1]) if len(parts) == 2 else 0)
                    if (mode == "ultrabullet" and seconds >= 30 or mode == "classical" and seconds < 1500
                            or mode == "rapid" and seconds >= 1500):
                        continue
                elif mode != "rapid":
                    continue
            game = _game(
                item.get("pgn"), item["white"].get("username"), item["black"].get("username"),
                item.get("end_time"), username,
            )
            if game:
                game.update(white_rating=item["white"].get("rating"), black_rating=item["black"].get("rating"))
                game["rated"] = item.get("rated")
                own_side = "white" if game["white"].casefold() == username.casefold() else "black"
                losing_side = ("black" if own_side == "white" else "white") if game["outcome"] == "W" else own_side
                game["ending"] = item[losing_side].get("result")
                games.append(game)
                if len(games) == limit:
                    return games
    return games


def _lichess(username: str, deadline: float, mode=None, limit=_LIMIT) -> list[dict]:
    mode = {"daily": "correspondence", "ultrabullet": "ultraBullet"}.get(mode, mode)
    # Explicitly request PGN alongside each NDJSON game record.
    url = (
        f"https://lichess.org/api/games/user/{username.lower()}?max={limit}&pgnInJson=true"
        "&finished=true&ongoing=false&clocks=true&evals=false"
        f"&perfType={mode or 'ultraBullet,bullet,blitz,rapid,classical,correspondence,chess960'}"
    )
    data = _read(url, "application/x-ndjson", deadline)
    games = []
    for line in data.splitlines():
        if not line.strip():
            continue
        item = json.loads(line)
        if item.get("variant") not in {"standard", "chess960"}:
            continue
        players = item["players"]

        def player_name(color):
            side = players[color]
            level = side.get("aiLevel")
            return (side.get("user") or {}).get("name") or (f"Stockfish level {level}" if level else None)

        game = _game(
            item.get("pgn"), player_name("white"), player_name("black"),
            item.get("lastMoveAt") or item.get("createdAt"), username, milliseconds=True,
        )
        if game:
            game.update(white_rating=players["white"].get("rating"), black_rating=players["black"].get("rating"))
            game["rated"] = item.get("rated")
            game["ending"] = item.get("status")
            games.append(game)
    return games[:limit]


@router.post("")
def recent_games(lookup: GameLookup) -> dict:
    label = "Chess.com" if lookup.platform == "chesscom" else "Lichess"
    provider = _chesscom if lookup.platform == "chesscom" else _lichess
    try:
        games = provider(lookup.username, monotonic() + (24 if lookup.limit > 50 else 14), lookup.mode, lookup.limit)
    except HTTPError as error:
        if error.code == 404:
            raise HTTPException(404, f"Couldn’t find that username on {label}.") from error
        if error.code == 429:
            raise HTTPException(503, f"{label} is limiting requests. Try again in a minute.") from error
        raise HTTPException(502, f"Couldn’t load games from {label}. Try again shortly.") from error
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise HTTPException(502, f"Couldn’t load games from {label}. Try again shortly.") from error
    return {"games": games}


def preferred_rating(lookup: GameLookup) -> int | None:
    """Read only the selected time control. An unrated profile has no default Elo."""
    username = lookup.username.lower()
    mode = lookup.mode or "rapid"
    if lookup.platform == "chesscom":
        url = f"https://api.chess.com/pub/player/{username}/stats"
        key = "chess_" + mode
        path = (key, "last", "rating")
    else:
        url = f"https://lichess.org/api/user/{username}"
        key = {"daily": "correspondence", "ultrabullet": "ultraBullet"}.get(mode, mode)
        path = ("perfs", key, "rating")
    try:
        data = json.loads(_read(url, "application/json", monotonic() + 5))
        if lookup.platform == "lichess" and not data["perfs"][key].get("games"):
            return None
        for field in path:
            data = data[field]
        if type(data) is int and 100 <= data <= 4000:
            return data
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return None
    return None
