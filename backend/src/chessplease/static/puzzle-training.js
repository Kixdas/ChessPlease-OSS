import { coachStorage, normalizePuzzleKey, puzzleKey } from "./coach-storage.js?v=positions";

import { keepsDecisiveWin } from "./learning.js?v=course1";

const defaultRating = 1200;
const headers = { "X-ChessPlease-Account": "1" };
let library;
// Original positions from engine self-play. Difficulty is an estimate, and the
// live engine must independently confirm the recorded solution before serving one.
const analyses = new Map();

export function trainingLibrary() {
  library ??= fetch("/static/training-positions.json").then(response => {
    if (!response.ok) throw new Error("Couldn’t load the puzzle library.");
    return response.json();
  }).catch(error => {
    library = undefined;
    throw error;
  });
  return library;
}

export async function analyzeExercisePosition({ fen, move, best, rating: difficulty, white = "White", black = "Black" }, analyze, signal) {
  const [, turn, , , , fullmove] = fen.split(" ");
  const side = turn === "w" ? "white" : "black";
  const pgn = `[White "${white}"]
[Black "${black}"]
[SetUp "1"]
[FEN "${fen}"]

${fullmove}${turn === "w" ? "." : "..."} ${move} *`;
  const result = analyses.get(pgn) ?? await analyze(pgn, signal);
  if (signal.aborted) return;
  analyses.set(pgn, result);
  const reviewed = result.games[0]?.moves[0];
  if (keepsDecisiveWin(reviewed) || reviewed?.best_move?.uci !== best || reviewed.best_move.uci === reviewed.played_move.uci) return;
  return { review: { result, pgn, side, original: true }, move: reviewed, difficulty };
}

export async function freshExercises({ limit, seen, rating, day, analyze, signal, accept, themes = [] }) {
  if (limit <= 0) return [];
  const catalog = await trainingLibrary();
  const offset = Math.floor(Date.parse(day) / 86_400_000) % catalog.length;
  const ranked = [...catalog.slice(offset), ...catalog.slice(0, offset)]
    .filter(item => !seen.has(normalizePuzzleKey(item.fen)))
    .sort((a, b) => Math.abs(a.rating - rating) - Math.abs(b.rating - rating));
  const exercises = [];
  const chosen = new Set();
  for (const { fen, move, best, rating: difficulty } of ranked) {
    if (signal.aborted || exercises.length >= limit + (themes.length ? 2 : 0)) break;
    const key = normalizePuzzleKey(fen);
    if (chosen.has(key) || seen.has(key)) continue;
    const entry = await analyzeExercisePosition({ fen, move, best, rating: difficulty }, analyze, signal);
    if (!entry || (accept && !accept(entry.move))) continue;
    const score = entry.move.best_evaluation;
    if (score?.type === "cp" && score.centipawns <= -500 || score?.type === "mate" && score.mate_in <= 0) continue;
    const theme = themes.findIndex(concept => entry.move.tactics?.some(finding =>
      finding.action === "missing" && finding.concept_id === concept));
    chosen.add(key);
    exercises.push({ ...entry, theme });
  }
  return exercises.sort((a, b) => (a.theme < 0 ? Infinity : a.theme) - (b.theme < 0 ? Infinity : b.theme)).slice(0, limit);
}

export function connectPuzzleProgress({ recent }) {
  let account;
  let settings;
  let rating;
  let seed = defaultRating;
  let streak;
  let featuredStreak;
  let startingRating;
  let seen = new Set();
  let ready = Promise.resolve();
  let writes = Promise.resolve();
  let syncing = Promise.resolve();
  let pending = new Map();

  function remember(position) {
    seen.add(position);
    coachStorage("completed:" + (account ?? "guest"), [...seen]);
  }

  // Keep unsent Coach and Sprint solutions on this device until the account syncs.
  function syncSolutions() {
    const owner = account;
    const queue = pending;
    if (!owner || !queue.size) return syncing;
    syncing = syncing.then(async () => {
      for (const [key, payload] of queue) {
        if (owner !== account || pending !== queue) break;
        const response = await fetch("/api/accounts/practice-completed", {
          method: "POST", keepalive: true, headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!response.ok) break;
        queue.delete(key);
        await coachStorage("solutions:" + owner, [...queue]);
      }
    }).catch(() => {});
    return syncing;
  }

  function complete(fen, chess960 = false) {
    const key = normalizePuzzleKey(fen);
    remember(key);
    if (!account) return;
    pending.set(key, { fen, chess960 });
    coachStorage("solutions:" + account, [...pending]);
    syncSolutions();
  }

  window.addEventListener("online", syncSolutions);

  function paint() {
    const label = rating ?? (account ? seed : null);
    document.querySelector("#dashboard-rating").textContent = label ?? "—";
    const days = count => count === undefined ? "—" : `${count} ${count === 1 ? "day" : "days"}`;
    document.querySelector("#dashboard-streak").textContent = days(streak);
    document.querySelector("#dashboard-featured-streak").textContent = days(featuredStreak);
    return label === null ? "" : `Puzzle rating ${label}`;
  }

  async function request(options) {
    const response = await fetch("/api/accounts/puzzle-progress", { ...options, cache: "no-store", headers: {
      ...headers, ...options?.headers,
    } });
    if (!response.ok) throw new Error("Puzzle progress couldn’t sync.");
    return response.json();
  }

  document.addEventListener("chessplease-account", event => {
    const owner = account = event.detail;
    settings = rating = streak = featuredStreak = startingRating = undefined;
    seen = new Set();
    pending = new Map();
    seed = defaultRating;
    paint();
    ready = (async () => {
      const previous = await coachStorage("completed:" + (owner ?? "guest"));
      if (owner !== account) return;
      for (const position of previous ?? []) seen.add(normalizePuzzleKey(position));
      if (!owner) return;
      const unsent = await coachStorage("solutions:" + owner);
      if (owner !== account) return;
      for (const [key, payload] of unsent ?? []) {
        pending.set(key, payload);
        seen.add(key);
      }
      await syncSolutions();
      try {
        const saved = await request();
        if (owner !== account) return;
        rating = saved.rating;
        streak = saved.streak;
        featuredStreak = saved.featured_streak;
        for (const position of saved.seen) seen.add(position);
      } catch {
        // Local attempts are still available for filtering.
      }
      paint();
    })();
  });

  document.addEventListener("chessplease-player-settings", event => {
    settings = event.detail;
    startingRating = undefined;
    seed = defaultRating;
    if (settings?.configured && location.pathname === "/home") initialize().catch(() => {});
  });

  async function initialize(reviews = []) {
    await ready;
    if (!account || rating !== null && rating !== undefined) return;
    const owner = account;
    if (!settings?.configured) {
      const response = await fetch("/api/accounts/settings", { headers, cache: "no-store" }).catch(() => null);
      if (owner !== account) return;
      if (response?.ok) {
        const linkedSettings = await response.json();
        if (owner !== account) return;
        if (!settings?.configured) settings = linkedSettings;
      }
    }
    const source = settings;
    const mode = source?.review_mode;
    const linked = source?.[source.platform + "_username"];
    if (!linked || !mode) return;
    const playerRating = game => Number(game.white?.toLowerCase() === linked.toLowerCase() ? game.white_rating : game.black_rating);
    const findRating = games => games.find(game => game.rated !== false && playerRating(game) > 0 && [game.white, game.black].some(name =>
      name?.toLowerCase() === linked.toLowerCase()));
    const savedGame = findRating(reviews.filter(game => game.mode === mode));
    startingRating ??= (async () => {
      try {
        const { games } = await recent({ platform: source.platform, mode, username: linked, limit: 10 });
        return findRating(games) ?? savedGame;
      } catch {
        return savedGame;
      }
    })();
    const game = await startingRating;
    if (account !== owner || settings !== source || !game) return;
    const value = playerRating(game);
    if (Number.isInteger(value) && value >= 100 && value <= 3500) seed = value;
    paint();
  }

  async function refreshStreaks() {
    const owner = account;
    if (!owner) return;
    await syncSolutions();
    if (owner !== account) return;
    const progress = await request().catch(() => null);
    if (progress && owner === account) {
      for (const key of progress.seen) seen.add(normalizePuzzleKey(key));
      streak = progress.streak;
      featuredStreak = progress.featured_streak;
      paint();
    }
  }

  return {
    initialize, refreshStreaks, complete, syncSolutions,
    pending: fen => pending.has(normalizePuzzleKey(fen)),
    get ready() { return ready; },
    get seen() { return seen; },
    get rating() { return rating ?? seed; },
    label() {
      const text = paint();
      return rating == null && account && seed === defaultRating
        ? text + " · provisional" : text;
    },
    record(entry, { outcome, solved, daily }) {
      const owner = account;
      const position = puzzleKey(entry);
      remember(position);
      if (!owner) return Promise.resolve(null);
      const send = async () => {
        if (owner !== account) return null;
        await initialize();
        if (owner !== account) return null;
        const difficulty = entry.difficulty ?? (Number(entry.review?.[entry.review.side + "_rating"]) || seed);
        const payload = { fen: entry.move.position_fen, seed, difficulty: Math.max(100, Math.min(3500, Math.round(difficulty))), outcome, solved, daily, chess960: Boolean(entry.review?.result?.games[0]?.chess960) };
        let result;
        try {
          result = await request({ method: "POST", keepalive: true,
            headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
        } catch (error) {
          if (solved && owner === account) complete(payload.fen, payload.chess960);
          throw error;
        }
        if (owner !== account) return null;
        rating = result.rating;
        paint();
        if (daily && solved) await refreshStreaks();
        return result;
      };
      const recorded = writes.then(send);
      writes = recorded.catch(() => {});
      return recorded;
    },
  };
}
