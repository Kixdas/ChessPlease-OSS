"""Offline lookup for moves in the bundled opening theory catalog."""

from functools import cache
from gzip import GzipFile
from importlib.resources import files

import chess


@cache
def _book_entries() -> frozenset[str]:
    resource = files("chessplease").joinpath("data", "openings.tsv.gz")
    with resource.open("rb") as compressed, GzipFile(fileobj=compressed) as data:
        return frozenset(data.read().decode("ascii").splitlines())


def is_book_move(board: chess.Board, move: chess.Move) -> bool:
    """Return whether this position and move appear in a recorded opening line."""
    if type(board) is not chess.Board or board.chess960:
        return False
    # EPD ignores move counters, so known positions reached by transposition also match.
    return f"{board.epd()}\t{move.uci()}" in _book_entries()
