"""PGN parsing with token and legal position validation."""

from __future__ import annotations

import io
import re

import chess
import chess.pgn

from chessplease.errors import PGNError

_NUMBER = re.compile(r"(?:[0-9]+\.{1,3}|\.{1,3})")
_CLOCK = re.compile(r"\[%clk\s+[^\]]*\]", re.IGNORECASE)
_SUFFIX = re.compile(r"(?:[+#]{1,2}|e\.p\.)")


def without_clock(comment: str) -> str:
    return _CLOCK.sub("", comment).strip()


def set_move_comment(node: chess.pgn.ChildNode, *, before: str | None, after: str | None) -> None:
    if before is not None:
        node.starting_comment = without_clock(before).replace("{", "").replace("}", "")
    if after is not None:
        node.comment = without_clock(after).replace("{", "").replace("}", "")


def _validate_movetext(text: str) -> None:
    """Catch unrecognized text the permissive parser would otherwise drop."""
    in_comment = False
    variations = 0
    for line_number, original in enumerate(text.splitlines(), 1):
        line = original.strip()
        if not in_comment and (line.startswith("%") or chess.pgn.TAG_REGEX.fullmatch(line)):
            continue
        index = 0
        while index < len(line):
            if in_comment:
                end = line.find("}", index)
                if end < 0:
                    break
                in_comment = False
                index = end + 1
                continue
            char = line[index]
            if char.isspace():
                index += 1
                continue
            if char == ";":
                break
            if char == "{":
                in_comment = True
                index += 1
                continue
            if char in "()":
                variations += 1 if char == "(" else -1
                if variations < 0:
                    raise PGNError(f"Unexpected closing variation on PGN line {line_number}.")
                index += 1
                continue
            token = _NUMBER.match(line, index) or _SUFFIX.match(line, index) or chess.pgn.MOVETEXT_REGEX.match(line, index)
            if token is None:
                raise PGNError(f"Unrecognized PGN text on line {line_number} near {line[index:index + 24]!r}.")
            index = token.end()
    if in_comment or variations:
        raise PGNError("An unclosed comment or variation was found in the PGN.")


def parse_pgn(text: str) -> list[chess.pgn.Game]:
    """Parse all games, rejecting malformed text and illegal board positions."""
    text = text.lstrip("\ufeff")
    if not text.strip():
        raise PGNError("The PGN input is empty")

    _validate_movetext(text)
    stream = io.StringIO(text)
    games: list[chess.pgn.Game] = []
    while (game := chess.pgn.read_game(stream)) is not None:
        game_number = len(games) + 1
        if game.errors:
            error_text = "; ".join(str(error) for error in game.errors)
            raise PGNError(f"PGN game {game_number} could not be parsed cleanly: {error_text}")
        board = game.board()
        if type(board) is not chess.Board:
            raise PGNError(f"PGN game {game_number} uses an unsupported chess variant.")
        if (game.headers.get("SetUp") == "1" and "FEN" not in game.headers) or not board.is_valid():
            raise PGNError(f"PGN game {game_number} has an invalid starting position.")
        nodes = list(game.variations)
        while nodes:
            node = nodes.pop()
            if not node.move:
                raise PGNError(f"PGN game {game_number} contains a null move, which is not a legal game move.")
            nodes.extend(node.variations)
        games.append(game)

    if not games or not any(game.variations for game in games):
        raise PGNError("No moves found in the PGN. Paste a game with legal move notation.")
    return games
