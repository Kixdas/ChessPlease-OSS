// Reconstruct the piece's route only from legal moves in this diagram's lines.
// In particular a future Rc4 may require two rook moves before it is legal.
import { Chess } from "./chess-rules-1.4.0.js";

const pieces = { pawn: "p", knight: "n", bishop: "b", rook: "r", queen: "q", king: "k" };

function matches(move, label, square) {
  const piece = label.match(/\b(pawn|knight|bishop|rook|queen|king)\b/i);
  if (piece) return move.to === square && move.piece === pieces[piece[1].toLowerCase()];
  return move.san.replace(/[+#]$/, "") === label.replace(/[+#]$/, "");
}

function replay(fen, line, shown, label, square) {
  const chess = new Chess(fen);
  const routes = new Map();
  let previous;
  for (const [i, uci] of line.slice(0, 64).entries()) {
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci) || chess.isGameOver()) break;
    const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    const arrow = { from: move.from, to: move.to };
    const route = [...(routes.get(move.from) ?? []), arrow];
    routes.delete(move.from);
    routes.set(move.to, route);
    if (matches(move, label, square)) {
      if (i >= shown) return route;
      previous = [arrow];
    }
    if (i + 1 === shown) routes.clear();
  }
  return previous;
}

export function referencePath({ fen, lines = [], shown = [], chess960 } = {}, label, square) {
  if (!fen || chess960 || /\b(on|at)\s+[a-h][1-8]$/i.test(label)) return [];
  for (const line of lines) {
    if (!Array.isArray(line) || !line.length) continue;
    const prefix = shown.every((uci, i) => uci === line[i]) ? shown.length : 0;
    try {
      const route = replay(fen, line, prefix, label, square);
      if (route) return route;
    } catch { /* Ignore stale or invalid continuations in saved reviews. */ }
  }
  // Prose can mention a legal alternative outside the saved variations. Never
  // infer a piece origin from geometry alone or turn a bare square into a hint.
  if (label === square) return [];
  try {
    const board = new Chess(fen);
    const candidates = board.moves({ verbose: true }).filter(move => matches(move, label, square));
    if (candidates.length === 1) return [{ from: candidates[0].from, to: candidates[0].to }];
  } catch { /* A square-only reference still works for a nonstandard position. */ }
  return [];
}
