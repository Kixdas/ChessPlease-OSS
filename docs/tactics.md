# Tactical evidence and coverage

The registry in `concepts.py` defines 19 concepts with stable IDs, display text, related IDs, categories, and future puzzle tags. The tags are metadata for a later training system. The detectors in `tactics.py` and `tactical_geometry.py` work on legal boards and replayed Stockfish lines.

| Concept | Scope of detection |
| --- | --- |
| Absolute and relative pins | Slider rays with exactly one opposing piece in front of the king or a more valuable piece. Absolute pins use the legal pin mask. Relative pins require a legal move that exposes a legal capture. Geometry alone does not imply an advantage. |
| Fork and double attack | A newly attacked second target plus a played engine line that wins material. A fork uses one attacker. The double-attack rule looks for an uncovered slider plus an attack by the moving piece. |
| Skewer | A slider checks the king, which moves away from a target behind it that is won in the continuation. |
| Discovered attack and check | Vacating a line opens a stationary piece’s attack. A check is verified directly. A non-checking attack requires a supported material capture. |
| Hanging piece | A legal immediate capture with no legal recapture on that square. The compared lines and score establish whether the material gain was taken, missed, or allowed. |
| Tempo | A new attack on a more valuable piece with a legal response. It describes pressure or an attempt to gain time, without promising that a particular reply is forced. |
| Removing the defender and interference | A defender could legally recapture before being removed or cut off, and can no longer do so in the legal material-winning line. |
| Deflection and overloaded defender | A defender that could guard a later target has to give up that defense in the shown exchange or forcing continuation. The labels describe that continuation. |
| Zwischenzug | A real preceding capture, an existing legal recapture, and a checking move with just one legal reply followed by the delayed recapture. |
| Sacrifice | The played line and grade support compensation for the offered piece, or a legal proof establishes a conditional queen offer. |
| Clearance | A later move by a different piece uses the square vacated by the first move and gives consequential check or mate. |
| Decoy | A noncapture check draws the king to its only legal destination, where the continuation mates. |
| Back-rank weakness | A replayable mate by a rook or queen along the back rank, with the king’s own pieces blocking its escape squares. |
| Forced mating combination | A legal checkmate, a score backed by a legal engine line, or a bounded proof. The short-mate proof tries checking moves and tests every legal defense. |

The tests cover representative positive cases, rejected false positives, and the actual Legal’s Mate game with Stockfish. The rules are deliberately narrow. They can miss quiet forcing moves, deeper combinations, and patterns outside the searched continuation. PV evidence describes a line and its evaluated consequence. It does not establish that every reply produces that same line.

## Legal’s Mate

Use **Import PGN or FEN → Legal’s Mate** in the app, or run:

```bash
python -m chessplease analyze src/chessplease/static/legal-mate.pgn --depth 10
```

At **4...Bg4**, the f3 knight can leave its relative pin at the cost of exposing d1. **5.h3** attacks the bishop. **6.Nxe5** exploits the pin and offers a queen trap. Only after **6...Bxd1** is **7.Bxf7+ Ke7 8.Nd5#** forced in the demonstrated line. The test also checks the legal reply **6...Nxe5**, which avoids this forced mate. Grades remain calculated from Stockfish’s evaluations.
