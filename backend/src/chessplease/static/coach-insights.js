import { moveAccuracy } from "./review-overview.js?v=training-insights";

const pieceNames = { p: "Pawn", n: "Knight", b: "Bishop", r: "Rook", q: "Queen", k: "King" };
const endingNames = {
  checkmated: "Checkmate", mate: "Checkmate", resigned: "Resignation", resign: "Resignation",
  timeout: "Timeout", timevsinsufficient: "Timeout with insufficient material", outoftime: "Timeout",
  abandoned: "Abandonment", aborted: "Abandoned or aborted", stalemate: "Stalemate",
  repetition: "Repetition", agreed: "Agreement", insufficient: "Insufficient material",
  "50move": "Fifty-move rule", draw: "Draw (reason unavailable)",
};

export function filterReports(reviews, filters) {
  return reviews.filter(review => {
    const day = review.ended_at ? new Date(review.ended_at * 1000).toISOString().slice(0, 10) : review.date;
    return (!filters.side || review.side === filters.side)
      && (!filters.rated || review.rated === (filters.rated === "rated"))
      && (!filters.from || (day && day >= filters.from))
      && (!filters.through || (day && day <= filters.through));
  });
}

function pieceMoved(move) {
  const square = move.played_move?.uci?.slice(0, 2);
  const placement = move.position_fen?.split(" ")[0];
  if (!square || !placement) return undefined;
  return placement.split("/")[8 - Number(square[1])]?.replace(/[1-8]/g, n => ".".repeat(Number(n)))
    [square.charCodeAt(0) - 97]?.toLowerCase();
}

export function collectInsights(reviews) {
  const accuracy = new Map(), phases = new Map(), pieces = new Map(), moveNumbers = new Map();
  const endings = new Map(), castling = new Map(), shapes = new Map(), motifs = new Map();
  const mates = new Map();
  const grades = {};
  const trends = [];
  let bookMoves = 0, openingGames = 0, freePieces = 0, hungPieces = 0;
  const bucket = (map, key) => {
    if (!map.has(key)) map.set(key, { accuracy: [], results: [0, 0, 0] });
    return map.get(key);
  };
  const addScore = (data, value) => { if (value !== undefined) data.accuracy.push(value); };
  const foundMissed = (map, key) => {
    if (!map.has(key)) map.set(key, { found: 0, missed: 0 });
    return map.get(key);
  };
  const cap = score => score?.type === "mate" ? (score.mate_in > 0 ? 800 : -800)
    : score?.type === "cp" ? Math.max(-800, Math.min(800, score.centipawns)) : undefined;

  for (const review of reviews) {
    const game = review.result.games[0];
    const outcome = ["W", "D", "L"].indexOf(review.outcome);
    const own = game.moves.filter(move => move.color === review.side);
    const ownAccuracy = [];
    const phasesReached = new Set();
    const castled = own.find(move => /^O-O(?:-O)?[+#]?$/.test(move.played_move?.san ?? ""));
    const castles = bucket(castling, castled ? castled.played_move.san.startsWith("O-O-O")
      ? "Queenside" : "Kingside" : "No castle");
    const final = game.moves.at(-1);
    const termination = endingNames[review.ending] ??
      (final?.played_move?.san?.endsWith("#") ? "Checkmate"
        : /time forfeit/i.test(game.headers?.Termination ?? "") ? "Timeout" : "Reason unavailable");
    if (outcome >= 0) {
      bucket(endings, termination).results[outcome]++;
      castles.results[outcome]++;
    }
    if (own[0]?.move_number === 1) {
      const firstNonBook = own.findIndex(move => move.classification?.label !== "book");
      bookMoves += firstNonBook === -1 ? own.length : firstNonBook;
      openingGames++;
    }

    let maximumSwing = 0, totalSwing = 0, scoredSwings = 0, reversals = 0;
    for (const move of game.moves) {
      const best = cap(move.best_evaluation);
      const played = cap(move.played_evaluation);
      if (best === undefined || played === undefined) continue;
      const swing = Math.max(0, best - played);
      maximumSwing = Math.max(maximumSwing, swing);
      totalSwing += swing;
      scoredSwings++;
      if (best >= 120 && played <= -120) reversals++;
    }
    if (scoredSwings && outcome >= 0) {
      const average = totalSwing / scoredSwings;
      const shape = reversals >= 3 ? "Giveaway" : average >= 175 ? "Wild" : maximumSwing >= 550 && average < 85 ? "Sudden"
        : average >= 110 ? "Intense" : average >= 65 ? "Sharp" : average >= 30 ? "Balanced" : "Smooth";
      bucket(shapes, shape).results[outcome]++;
    }

    for (const move of own) {
      const score = moveAccuracy(move);
      const grade = move.classification?.label;
      const piece = pieceNames[pieceMoved(move)];
      if (grade) grades[grade] = (grades[grade] ?? 0) + 1;
      if (score !== undefined) ownAccuracy.push(score);
      const placement = move.position_fen?.split(" ")[0] ?? "";
      const material = [...placement].reduce((sum, char) => sum + ({ q: 9, r: 5, b: 3, n: 3 }[char.toLowerCase()] ?? 0), 0);
      const phase = placement && material <= 24 ? "Endgame" : move.move_number <= 15 ? "Opening" : "Middlegame";
      phasesReached.add(phase);
      addScore(bucket(phases, phase), score);
      addScore(castles, score);
      if (piece) addScore(bucket(pieces, piece), score);
      if (move.move_number) addScore(bucket(moveNumbers, move.move_number), score);
      const bestMate = move.best_evaluation?.type === "mate" ? move.best_evaluation.mate_in : 0;
      const playedMate = move.played_evaluation?.type === "mate" ? move.played_evaluation.mate_in : 0;
      if (move.mate_status === "winning_mate_lost" && bestMate > 0) {
        foundMissed(mates, Math.min(bestMate, 3)).missed++;
      } else if (playedMate > 0) {
        foundMissed(mates, Math.min(playedMate, 3)).found++;
      }
      const entries = new Set();
      let free = false, hung = false;
      for (const finding of move.tactics ?? []) {
        if (finding.concept_id === "hanging_piece") {
          free ||= finding.action === "executing";
          hung ||= finding.evidence?.outcome === "material_loss";
        }
        const action = finding.action === "missing" ? "missed" : finding.action === "executing" ? "found" : undefined;
        if (!action || !finding.concept_id) continue;
        const signature = finding.concept_id + ":" + action;
        if (entries.has(signature)) continue;
        entries.add(signature);
        const motif = foundMissed(motifs, finding.concept_id);
        motif[action]++;
        motif.pieces ??= {};
        if (piece) {
          const counts = motif.pieces[piece] ??= { found: 0, missed: 0 };
          counts[action]++;
        }
        if (action === "missed") motif.example ??= { review, ply: move.ply };
      }
      freePieces += Number(free);
      hungPieces += Number(hung);
    }
    for (const phase of phasesReached) if (outcome >= 0) bucket(phases, phase).results[outcome]++;
    if (ownAccuracy.length) {
      const mean = ownAccuracy.reduce((sum, value) => sum + value, 0) / ownAccuracy.length;
      addScore(bucket(accuracy, "Overall"), mean);
      if (outcome >= 0) addScore(bucket(accuracy, ["Wins", "Draws", "Losses"][outcome]), mean);
    }
    if (own.length && review.ended_at) trends.push({
      date: review.ended_at,
      best: own.filter(move => move.classification?.label === "best").length / own.length * 100,
      blunders: own.filter(move => move.classification?.label === "blunder").length / own.length * 100,
    });
  }
  return { accuracy, phases, pieces, moveNumbers, endings, castling, shapes, motifs, mates, freePieces, hungPieces,
    grades, trends: trends.sort((a, b) => a.date - b.date), bookDepth: openingGames ? bookMoves / openingGames : undefined };
}
