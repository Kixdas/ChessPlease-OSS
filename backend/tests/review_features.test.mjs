import assert from "node:assert/strict";
import test from "node:test";

import { replayPosition } from "../src/chessplease/static/board.js";
import { createRetry, canRetry } from "../src/chessplease/static/learning.js";
import {
  createPreferenceStore, DEFAULT_PREFERENCES, engineSettings, engineSettingsChanged, PREFERENCES_KEY,
} from "../src/chessplease/static/preferences.js";
import { splitTerms } from "../src/chessplease/static/terms.js";
import { previewPrefix } from "../src/chessplease/static/variation-preview.js";
import { reviewStats } from "../src/chessplease/static/review-overview.js";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

test("overview counts each player's grades and estimates accuracy from the mover's scores", () => {
  const balanced = { type: "cp", centipawns: 0 };
  const stats = reviewStats({ headers: { White: "Alice", Black: "?" }, moves: [
    { color: "white", classification: { label: "best" }, best_evaluation: balanced, played_evaluation: balanced },
    { color: "black", classification: { label: "miss" }, best_evaluation: { type: "mate", mate_in: 1 }, played_evaluation: balanced },
    { color: "black", classification: { label: "book" } },
  ] });
  assert.equal(stats.white.name, "Alice");
  assert.equal(stats.black.name, "Black");
  assert.deepEqual(stats.black.counts, { miss: 1, book: 1 });
  assert.equal(stats.black.scored, 1);
  assert.equal(stats.white.sum.toFixed(1), "100.0");
  assert.ok(stats.black.sum < 50);
});

test("review preferences persist, engine changes remain pending, and reset restores defaults", () => {
  const values = new Map();
  const storage = {
    getItem: key => values.get(key),
    setItem: (key, value) => values.set(key, value),
  };
  const first = createPreferenceStore(storage);
  assert.equal(first.get().findBetterMove, false);
  assert.equal(first.get().variationPreviews, true);
  const applied = engineSettings(first.get());
  const saved = first.update({ depth: 18, multipv: 5, showEngineLines: false, findBetterMove: true });
  assert.equal(applied.depth, 14);
  assert.equal(engineSettingsChanged(saved, applied), true);
  const second = createPreferenceStore(storage);
  assert.deepEqual(second.get(), saved);
  assert.deepEqual(second.reset(), DEFAULT_PREFERENCES);
  assert.deepEqual(JSON.parse(values.get(PREFERENCES_KEY)), DEFAULT_PREFERENCES);
});

test("invalid, future, or unavailable local preference storage keeps usable defaults", () => {
  let stored = '{';
  const storage = { getItem: () => stored, setItem: () => { throw Error("Blocked"); } };
  assert.deepEqual(createPreferenceStore(storage).get(), DEFAULT_PREFERENCES);
  stored = JSON.stringify({ version: 3, depth: 20 });
  assert.deepEqual(createPreferenceStore(storage).get(), DEFAULT_PREFERENCES);
  stored = JSON.stringify({ version: 1, depth: 99, showThreats: true });
  const store = createPreferenceStore(storage);
  assert.equal(store.get().depth, 14);
  assert.equal(store.get().showThreats, true);
  assert.equal(store.update({ bestMoveArrows: false }).bestMoveArrows, false);
});

test("hovering the third ply starts from the original FEN and replays all preceding moves", () => {
  const line = { san: ["e4", "e5", "Nf3", "Nc6"], uci: ["e2e4", "e7e5", "g1f3", "b8c6"] };
  const prefix = previewPrefix(line, 3);
  assert.deepEqual(prefix, ["e2e4", "e7e5", "g1f3"]);
  const { pieces } = replayPosition(START, prefix);
  assert.equal(pieces.get("e4"), "P");
  assert.equal(pieces.get("e5"), "p");
  assert.equal(pieces.get("f3"), "N");
  assert.equal(pieces.get("b8"), "n");
  assert.deepEqual(previewPrefix(line, 6), []);
});

test("terms link detected concepts once and retain the original prose", () => {
  const registry = {
    relative_pin: { id: "relative_pin", name: "Relative pin", aliases: [] },
    forced_mating_combination: {
      id: "forced_mating_combination", name: "Forced mating combination", aliases: ["mating combination"],
    },
  };
  const phrase = "Exploits the relative pin. If Black falls for the relative pin, there is a forced mating combination.";
  const evidence = [{ concept_id: "relative_pin" }, { concept_id: "forced_mating_combination" }];
  const parts = splitTerms(phrase, evidence, registry);
  assert.equal(parts.map(part => part.text).join(""), phrase);
  assert.deepEqual(parts.filter(part => part.concept).map(part => part.text),
    ["relative pin", "forced mating combination"]);
  assert.deepEqual(splitTerms(phrase, [], registry), [{ text: phrase }]);
});

test("exercise is offered only for a significant alternative and discards a skipped request", async () => {
  const move = { classification: { label: "miss" }, best_move: { uci: "h5f7" }, played_move: { uci: "h5e2" } };
  assert.equal(canRetry(move), true);
  assert.equal(canRetry({ ...move, classification: { label: "book" } }), false);
  let resolve;
  let submitted;
  let accepted;
  const board = { fen: START, moves: [] };
  const retry = createRetry({
    submit: (context, uci, signal) => {
      submitted = { context, uci, signal };
      return new Promise(done => { resolve = done; });
    },
    onStatus() {},
    onAccept(result) { accepted = result; },
  });
  retry.start({ position: board });
  const first = retry.attempt("d2d4");
  await retry.attempt("e2e4");
  assert.equal(submitted.uci, "d2d4");
  assert.equal(retry.pending, true);
  retry.cancel();
  assert.equal(submitted.signal.aborted, true);
  resolve({ accepted: true, san: "d4" });
  await first;
  assert.equal(accepted, undefined);
  retry.start({ position: board });
  const second = retry.attempt("e2e4");
  resolve({ accepted: true, san: "e4" });
  await second;
  assert.equal(accepted.san, "e4");
  assert.deepEqual(board.moves, []);
});

test("coach counts only the player's mistakes and counts a theme once per game", async () => {
  const { summarizeCoachGames } = await import("../src/chessplease/static/coach-profile.js");
  const moves = [
    { ply: 1, color: "white", classification: { label: "miss" } },
    { ply: 2, color: "black", classification: { label: "blunder" } },
    { ply: 3, color: "white", classification: { label: "mistake" } },
  ];
  const result = { games: [{ moves, coaching: { moments: [
    { ply: 1, title: "Fork" }, { ply: 2, title: "Pin" }, { ply: 3, title: "Fork" },
  ] } }] };
  const summaries = summarizeCoachGames([
    { mode: "rapid", side: "white", result },
    { mode: "blitz", side: "white", result },
  ]);
  assert.equal(summaries.counts.rapid.errors, 2);
  assert.deepEqual(summaries.themes.map(([theme, examples]) => [theme, examples.length]), [["Fork", 2]]);
});

test("coach practice queues both modes newest first and skips opponent moves and non-exercises", async () => {
  const { coachPracticeQueue } = await import("../src/chessplease/static/coach-profile.js");
  const move = (ply, color, playable = true) => ({
    ply, color, classification: { label: "mistake" },
    played_move: { uci: "g1f3" }, best_move: { uci: playable ? "e2e4" : "g1f3" },
  });
  const review = (mode, ended_at, moves) => ({
    mode, ended_at, side: "white", result: { games: [{ moves }] },
  });
  const slow = review("rapid", 1, [move(1, "white")]);
  const fast = review("blitz", 2, [move(2, "black"), move(3, "white", false), move(5, "white"), move(7, "white")]);
  assert.deepEqual(coachPracticeQueue([slow, fast]).map(({ review, move }) => [review.mode, move.ply]),
    [["blitz", 5], ["blitz", 7], ["rapid", 1]]);
  assert.deepEqual(coachPracticeQueue([]), []);
});

test("practice feed exposes the first game while more positions are loading", async () => {
  const { createPracticeFeed } = await import("../src/chessplease/static/coach-profile.js");
  const feed = createPracticeFeed();
  const first = feed.ready();
  feed.update(["first"]);
  await first;
  assert.equal(feed.loading, true);
  const next = feed.ready();
  feed.update(["second"], false);
  await next;
  assert.deepEqual(feed.positions, ["first", "second"]);
  assert.equal(feed.loading, false);
});

test("coach counts a missed fork once per game and a hanging piece once per move", async () => {
  const { coachProfileStats } = await import("../src/chessplease/static/coach-profile.js");
  const fork = { concept_id: "fork", action: "missing" };
  const hanging = {
    concept_id: "hanging_piece", evidence: { outcome: "material_loss" },
    pieces: [{ role: "hanging", piece: "rook", color: "black" }],
  };
  const moves = [
    { color: "black", played_move: { san: "Qxb2+" }, classification: { label: "blunder" }, tactics: [fork, hanging, hanging] },
    { color: "black", classification: { label: "miss" }, tactics: [fork] },
    { color: "white", classification: { label: "mistake" }, tactics: [fork] },
  ];
  const stats = coachProfileStats([{ side: "black", result: { games: [{ moves }] } }]);
  assert.equal(stats.forkGames, 1);
  assert.equal(stats.hungPoints, 5);
  assert.equal(stats.checks, 1);
});

test("coach practice caps the ranked queue and preserves played positions during reranking", async () => {
  const { rankedCoachPractice } = await import("../src/chessplease/static/coach-profile.js");
  const move = (ply, best, played, tactics = [], mate_status) => ({
    ply, color: "white", classification: { label: "mistake" },
    played_move: { uci: "g1f3" }, best_move: { uci: "e2e4" },
    best_evaluation: { type: "cp", centipawns: best },
    played_evaluation: { type: "cp", centipawns: played }, tactics, mate_status,
  });
  const review = moves => ({ side: "white", result: { games: [{ moves }] } });
  const fork = { concept_id: "fork", evidence: { outcome: "material_gain" } };
  const minor = move(1, 0, -50);
  const first = review([minor, move(2, 0, -100, [fork]), move(3, 100, -180)]);
  const many = review(Array.from({ length: 40 }, (_, i) => move(i + 4, 90, -180, [fork])));
  const mate = move(5, 0, 0, [], "winning_mate_lost");
  mate.best_evaluation = { type: "mate", mate_in: 2 };
  const early = rankedCoachPractice([first], [], 2);
  assert.equal(early[0].move.ply, 3);
  assert.equal(early.some(entry => entry.move === minor), false);
  const next = rankedCoachPractice([first, many, review([mate])], early);
  assert.equal(next.length, 30);
  assert.deepEqual(next.slice(0, 2), early);
  assert.equal(new Set(next.map(entry => entry.move)).size, next.length);
  assert.equal(rankedCoachPractice([review([mate])])[0].move, mate);
});

test("coach report distinguishes missing data, results by side, and conversions", async () => {
  const { reportMetrics } = await import("../src/chessplease/static/coach-profile.js");
  const game = { headers: { ECO: "C50" }, moves: [{
    color: "white", move_number: 15, classification: { label: "best" },
    best_evaluation: { type: "cp", centipawns: 200 },
    played_evaluation: { type: "cp", centipawns: 180 },
  }] };
  const metrics = reportMetrics([{ side: "white", outcome: "W", mode: "rapid", result: { games: [game] } }]);
  assert.deepEqual(metrics.record.White, [1, 0, 0]);
  assert.deepEqual(metrics.record.Black, [0, 0, 0]);
  assert.deepEqual(metrics.categories.Conversion.slice(0, 2), [1, 1]);
  assert.equal(metrics.categories["Time management"][1], 0);
  assert.deepEqual(metrics.openingScores, [1.8]);
});

test("prepared puzzle grading accepts strong alternatives and rejects lost mates", async () => {
  const { gradePreparedAttempt } = await import("../src/chessplease/static/learning.js");
  const cp = centipawns => ({ type: "cp", centipawns });
  const mate = mate_in => ({ type: "mate", mate_in });
  assert.equal(gradePreparedAttempt(cp(100), cp(60)), true);
  assert.equal(gradePreparedAttempt(cp(100), cp(40)), true);
  assert.equal(gradePreparedAttempt(cp(100), cp(-10)), false);
  assert.equal(gradePreparedAttempt(mate(9), cp(1000)), true);
  assert.equal(gradePreparedAttempt(mate(2), cp(500)), false);
  assert.equal(gradePreparedAttempt(mate(2), mate(4)), true);
  assert.equal(gradePreparedAttempt(undefined, cp(60)), undefined);
});

test("a rook left hanging on successive moves produces one puzzle until the threat changes", async () => {
  const { coachPracticeQueue } = await import("../src/chessplease/static/coach-profile.js");
  const turn = (ply, square, uci = "a2a3") => ({
    ply, color: "white", classification: { label: "blunder" },
    best_move: { uci: "h1h2" }, played_move: { uci },
    tactics: square ? [{
      concept_id: "hanging_piece", evidence: { outcome: "material_loss" },
      pieces: [{ role: "hanging", piece: "rook", square, color: "white" }],
    }] : [],
  });
  const moves = [turn(3, "b1"), turn(5, "b1"), turn(7, "b2", "b1b2"),
    turn(9, undefined), turn(11, "b2"), turn(13, "h1")];
  const queue = coachPracticeQueue([{ side: "white", result: { games: [{ moves }] } }]);
  assert.deepEqual(queue.map(({ move }) => move.ply), [3, 9, 11, 13]);
});

test("missed tactics count the player's own missed opportunities by move and game", async () => {
  const { missedTactics } = await import("../src/chessplease/static/coach-profile.js");
  const finding = { concept_id: "fork", action: "missing" };
  const move = color => ({ color, classification: { label: "miss" }, tactics: [finding, finding] });
  const review = { side: "black", result: { games: [{ moves: [move("white"), move("black"), move("black")] }] } };
  assert.deepEqual(missedTactics([review]), [{ concept: "fork", count: 2, games: 1 }]);
});

test("daily plan switches stages and rolls over at midnight UTC", async () => {
  const { trainingDay, remainingTraining } = await import("../src/chessplease/static/daily-training.js");
  assert.equal(trainingDay(new Date("2026-12-09T23:59:59Z")), "2026-12-09");
  assert.equal(trainingDay(new Date("2026-12-09T18:00:00-06:00")), "2026-12-10");
  const counts = { tactics: Array(6).fill("puzzle"), blunders: ["one", "two"], advantage: [] };
  assert.equal(remainingTraining(counts).type, "advantage");
  counts.advantage.push("winning");
  assert.equal(remainingTraining(counts), undefined);
});

test("coach filters exclude unknown rated status and group accuracy by moved piece", async () => {
  const { collectInsights, filterReports } = await import("../src/chessplease/static/coach-insights.js");
  const move = {
    color: "white", ply: 1, move_number: 1, position_fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    played_move: { san: "Nf3", uci: "g1f3" }, classification: { label: "book" },
    best_evaluation: { type: "cp", centipawns: 50 }, played_evaluation: { type: "cp", centipawns: 50 },
  };
  const review = { side: "white", outcome: "W", rated: true, ending: "resigned", date: "2026-12-09",
    result: { games: [{ moves: [move] }] } };
  assert.deepEqual(filterReports([review, { ...review, rated: null }], { rated: "rated", from: "2026-12-09" }), [review]);
  const report = collectInsights([review]);
  assert.equal(report.pieces.get("Knight").accuracy[0].toFixed(1), "100.0");
  assert.deepEqual(report.endings.get("Resignation").results, [1, 0, 0]);
  assert.equal(report.bookDepth, 1);
});

test("puzzle history recognizes the same position across review sources and FEN counters", async () => {
  const { normalizePuzzleKey, puzzleKey } = await import("../src/chessplease/static/coach-storage.js");
  const base = "5k2/7q/8/4N3/8/8/5P2/6K1 w - -";
  assert.equal(normalizePuzzleKey(base + " 0 1|white|f2f3"), base);
  assert.equal(puzzleKey({ move: { position_fen: base + " 1 18", played_move: { uci: "e5g6" } } }), base);
  assert.notEqual(normalizePuzzleKey(base.replace(" w ", " b ") + " 0 18"), base);
});

test("rated solutions distinguish best, excellent, good and assisted moves", async () => {
  const { puzzleOutcome } = await import("../src/chessplease/static/learning.js");
  const move = { best_move: { uci: "e2e4" }, best_evaluation: { type: "cp", centipawns: 180 } };
  const attempt = (uci, centipawns) => ({ uci, evaluation: { type: "cp", centipawns } });
  assert.equal(puzzleOutcome(move, attempt("e2e4", 180)), "best");
  assert.equal(puzzleOutcome(move, attempt("d2d4", 159)), "excellent");
  assert.equal(puzzleOutcome(move, attempt("g1f3", 112)), "good");
  assert.equal(puzzleOutcome(move, attempt("e2e4", 180), "piece"), "hint");
});

test("practice skips moves that only delay a decisive loss", async () => {
  const { canRetry } = await import("../src/chessplease/static/learning.js");
  const move = {
    best_move: { uci: "d1d2" },
    played_move: { uci: "e2e1" },
    classification: { label: "blunder" },
    best_evaluation: { type: "cp", centipawns: -743 },
    played_evaluation: { type: "mate", mate_in: -5 },
  };
  assert.equal(canRetry(move), false);
  assert.equal(canRetry({ ...move, best_evaluation: { type: "mate", mate_in: -9 } }), false);
  assert.equal(canRetry({ ...move, best_evaluation: { type: "cp", centipawns: -120 } }), true);
});

test("the trainer ignores mate in three to +13 even in a saved report", async () => {
  const { coachPracticeQueue } = await import("../src/chessplease/static/coach-profile.js");
  const { gradePreparedAttempt, keepsDecisiveWin } = await import("../src/chessplease/static/learning.js");
  const move = {
    color: "white", classification: { label: "miss" }, mate_status: "winning_mate_lost",
    best_move: { uci: "a1a2" }, played_move: { uci: "a1a3" },
    best_evaluation: { type: "mate", mate_in: 3 }, played_evaluation: { type: "cp", centipawns: 1300 },
  };
  const games = [{ moves: [move] }];
  assert.equal(coachPracticeQueue([{ side: "white", result: { games } }]).length, 0);
  assert.equal(gradePreparedAttempt(move.best_evaluation, move.played_evaluation), true);
  assert.equal(keepsDecisiveWin(move), true);
  assert.equal(canRetry({ ...move, played_evaluation: { type: "cp", centipawns: 80 } }), true);
});

test("bot chat distinguishes a legal check from the engine recommendation", async () => {
  const { Chess } = await import("../src/chessplease/static/chess-rules-1.4.0.js");
  const { focusTip } = await import("../src/chessplease/static/coach-play.js");
  const board = new Chess();
  for (const san of ["e3", "d5", "Bb5+", "Bd7"]) board.move(san);
  assert.ok(board.moves().includes("Bxd7+"));
  assert.doesNotMatch(focusTip(board, "attacking"), /check/i);
  assert.match(focusTip(board, "attacking", { uci: ["g1f3"] }), /quiet move/);
  assert.match(focusTip(board, "attacking", { uci: ["b5d7"] }), /favors a check/);
  assert.doesNotMatch(focusTip(board, "attacking", { uci: ["b5d7"], hangs_piece: true }), /favors a check/);
});
