# Opening book data

The bundled book comes from the [Lichess Chess Openings catalog](https://github.com/lichess-org/chess-openings/tree/48a8c0e733facfdc9a3723fe882e51ec28014074), revision `48a8c0e733facfdc9a3723fe882e51ec28014074`. Lichess released the catalog under the [CC0 1.0 public domain dedication](https://github.com/lichess-org/chess-openings/blob/48a8c0e733facfdc9a3723fe882e51ec28014074/COPYING.txt).

`openings.tsv.gz` contains 8,192 unique position and move pairs derived from 3,865 catalog lines in `a.tsv` through `e.tsv`. To reproduce it, parse each `pgn` column with python-chess, replay its main line, and write one row per move with `board.epd()` before the move, a tab, and `move.uci()`. Deduplicate and sort the rows, add a trailing newline, and gzip the ASCII text with `mtime=0`.

The catalog lists recorded opening lines, including traps and some uncommon choices. It does not recommend every listed move or cover every known opening. ChessPlease uses Stockfish to assess the strength of moves.
