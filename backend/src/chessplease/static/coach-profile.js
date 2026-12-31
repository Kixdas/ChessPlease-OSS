import { collectInsights, filterReports } from "./coach-insights.js";
import { openingLines } from "./opening-lines.js";
import { openingNames } from "./opening-names.js";
import { coachStorage, puzzleKey } from "./coach-storage.js?v=positions";
import { canRetry } from "./learning.js?v=course1";

const errors = new Set(["miss", "mistake", "blunder"]);
export const modeLabels = {
  ultrabullet: "Ultra Bullet", bullet: "Bullet", blitz: "Blitz",
  rapid: "Rapid", classical: "Classical", daily: "Daily",
};

export function summarizeCoachGames(reviews) {
  const counts = { rapid: { games: 0, errors: 0 }, blitz: { games: 0, errors: 0 } };
  const themes = new Map();
  for (const review of reviews) {
    const game = review.result.games[0];
    const byPly = new Map(game.moves.map(move => [move.ply, move]));
    counts[review.mode] ??= { games: 0, errors: 0 };
    counts[review.mode].games++;
    counts[review.mode].errors += game.moves.filter(move =>
      move.color === review.side && errors.has(move.classification.label)
    ).length;
    for (const moment of game.coaching?.moments ?? []) {
      const move = byPly.get(moment.ply);
      if (move?.color !== review.side || !errors.has(move.classification.label)) continue;
      if (["Miss", "Mistake", "Blunder"].includes(moment.title)) continue;
      const examples = themes.get(moment.title) ?? [];
      const existing = examples.findIndex(example => example.review === review);
      if (existing === -1) examples.push({ review, move });
      else if (!canRetry(examples[existing].move) && canRetry(move)) examples[existing] = { review, move };
      themes.set(moment.title, examples);
    }
  }
  return { counts, themes: [...themes].sort((a, b) => b[1].length - a[1].length).slice(0, 3) };
}

function hangingTarget(move) {
  return (move.tactics ?? []).find(finding =>
    finding.concept_id === "hanging_piece" && finding.evidence?.outcome === "material_loss"
  )?.pieces?.find(piece => piece.role === "hanging" && piece.color === move.color);
}

export function distinctPracticePositions(positions) {
  const episodes = new Map();
  return positions.filter(({ review, move }) => {
    const target = hangingTarget(move);
    if (!target) return true;
    let reviewed = episodes.get(review);
    if (!reviewed) {
      reviewed = new Map();
      episodes.set(review, reviewed);
    }
    if (!reviewed.has(move.color)) {
      let prior, priorPly;
      const firsts = new Set();
      for (const current of review.result.games[0].moves) {
        if (current.color !== move.color) continue;
        const hanging = hangingTarget(current);
        const continued = hanging && prior?.piece === hanging.piece && current.ply - priorPly === 2 &&
          (prior.square === hanging.square ||
           current.played_move.uci.slice(0, 4) === prior.square + hanging.square);
        if (hanging && !continued) firsts.add(current.ply);
        prior = hanging;
        priorPly = current.ply;
      }
      reviewed.set(move.color, firsts);
    }
    return reviewed.get(move.color).has(move.ply);
  });
}

export function coachPracticeQueue(reviews) {
  return distinctPracticePositions([...reviews].sort((a, b) => (b.ended_at ?? 0) - (a.ended_at ?? 0)).flatMap(review =>
    review.result.games[0].moves
      .filter(move => move.color === review.side && canRetry(move))
      .map(move => ({ review, move }))
  ));
}

const practiceLimit = 30;
const tacticalOutcomes = new Set(["material_gain", "material_loss", "forced_mate"]);

function weaknessKeys(move) {
  return [...new Set((move.tactics ?? [])
    .filter(finding => tacticalOutcomes.has(finding.evidence?.outcome))
    .map(finding => finding.concept_id))];
}

function practiceImpact(move) {
  const best = move.best_evaluation;
  const played = move.played_evaluation;
  if (move.mate_status === "winning_mate_lost") return 4;
  if (played?.type === "mate" && played.mate_in < 0 && best?.type === "cp" && best.centipawns > -300) return 5;
  if (best?.type !== "cp" || played?.type !== "cp") return 0;
  // Changes between competitive positions matter more than the same loss in a decided game.
  const swing = Math.min(best.centipawns, 500) - Math.max(played.centipawns, -500);
  if (best.centipawns >= 75 && played.centipawns <= -75) return 5;
  return swing >= 225 ? 3 : 0;
}

export function rankedCoachPractice(reviews, completed = [], limit = practiceLimit) {
  const candidates = coachPracticeQueue(reviews);
  const gamesByTheme = new Map();
  const keysFor = ({ move }) => weaknessKeys(move);
  for (const candidate of candidates) {
    for (const key of keysFor(candidate)) {
      if (!gamesByTheme.has(key)) gamesByTheme.set(key, new Set());
      gamesByTheme.get(key).add(candidate.review);
    }
  }

  const shown = new Set(completed.map(({ move }) => move));
  const shownByTheme = new Map();
  const noteTheme = key => {
    if (key) shownByTheme.set(key, (shownByTheme.get(key) ?? 0) + 1);
  };
  function recurringTheme(candidate) {
    return keysFor(candidate).filter(key => gamesByTheme.get(key).size >= 2)
      .sort((a, b) => gamesByTheme.get(b).size - gamesByTheme.get(a).size)[0];
  }
  for (const candidate of completed) noteTheme(recurringTheme(candidate));

  const pool = candidates.flatMap(candidate => {
    if (shown.has(candidate.move)) return [];
    const theme = recurringTheme(candidate);
    const impact = practiceImpact(candidate.move);
    if (!theme && !impact && !keysFor(candidate).length) return [];
    return [{ candidate, theme, impact }];
  });
  const result = [...completed];
  const mateMisses = completed.filter(({ move }) => move.mate_status === "winning_mate_lost").length;
  const reserve = Math.max(0, Math.min(limit - result.length, (limit >= 10 ? 2 : 1) - mateMisses));
  for (let count = 0; count < reserve; count++) {
    const index = pool.findIndex(({ candidate }) => candidate.move.mate_status === "winning_mate_lost");
    if (index < 0) break;
    const [{ candidate, theme }] = pool.splice(index, 1);
    result.push(candidate);
    noteTheme(theme);
  }
  while (result.length < limit && pool.length) {
    const score = ({ theme, impact }) => impact * 3 + (theme
      ? 8 + Math.min(6, gamesByTheme.get(theme).size) - 2 * (shownByTheme.get(theme) ?? 0)
      : 0);
    pool.sort((a, b) => score(b) - score(a));
    const [{ candidate, theme }] = pool.splice(0, 1);
    result.push(candidate);
    noteTheme(theme);
  }
  return result;
}

export function coachProfileStats(reviews) {
  const pieceValues = { knight: 3, bishop: 3, rook: 5, queen: 9 };
  let hungPoints = 0, forkGames = 0, sacrificeGames = 0;
  let checks = 0, captures = 0, total = 0;
  const stages = { earlier: { moves: 0, errors: 0 }, endings: { moves: 0, errors: 0 } };
  for (const { result, side } of reviews) {
    let missedFork = false, sacrificed = false;
    for (const move of result.games[0].moves) {
      if (move.color !== side) continue;
      total++;
      const san = move.played_move?.san ?? "";
      if (/[+#]$/.test(san)) checks++;
      if (san.includes("x")) captures++;
      const placement = move.position_fen?.split(" ")[0];
      const nonPawnMaterial = [...(placement ?? "")].reduce((sum, piece) =>
        sum + ({ n: 3, b: 3, r: 5, q: 9 }[piece.toLowerCase()] ?? 0), 0);
      const stage = placement && nonPawnMaterial <= 24 ? stages.endings : stages.earlier;
      const error = errors.has(move.classification.label);
      stage.moves++;
      if (error) stage.errors++;
      let hung = 0;
      for (const finding of move.tactics ?? []) {
        if (finding.concept_id === "sacrifice" && finding.action === "executing") sacrificed = true;
        if (!error) continue;
        if (finding.concept_id === "fork" && finding.action === "missing") missedFork = true;
        if (finding.concept_id === "hanging_piece" && finding.evidence?.outcome === "material_loss") {
          const piece = finding.pieces.find(item => item.role === "hanging" && item.color === side);
          hung = Math.max(hung, pieceValues[piece?.piece] ?? 0);
        }
      }
      hungPoints += hung;
    }
    if (missedFork) forkGames++;
    if (sacrificed) sacrificeGames++;
  }
  const { earlier, endings } = stages;
  const strongerEndings = endings.moves >= 12 && earlier.moves >= 12
    && endings.errors / endings.moves + .05 < earlier.errors / earlier.moves;
  let style = "No clear style yet.";
  if (total >= 30) {
    if (sacrificeGames >= 2) style = "Sacrificial attacker · an echo of Judit Polgár’s tactical approach.";
    else if (strongerEndings) style = "Endgame specialist · an echo of José Raúl Capablanca’s approach.";
    else if (checks / total >= .12 || captures / total >= .3) style = "Forcing attacker · an echo of Garry Kasparov’s active approach.";
    else style = "Quiet maneuverer · an echo of Anatoly Karpov’s positional approach.";
  }
  return { checks, captures, total, hungPoints, forkGames, sacrificeGames, style };
}

// The board can consume ready positions while the next game is being prepared.
export function missedTactics(reviews) {
  const themes = new Map();
  for (const review of reviews) {
    const seen = new Set();
    for (const move of review.result.games[0].moves) {
      if (move.color !== review.side || !["miss", "mistake", "blunder"].includes(move.classification?.label)) continue;
      const concepts = new Set((move.tactics ?? []).filter(finding => finding.action === "missing").map(finding => finding.concept_id));
      for (const concept of concepts) {
        const trend = themes.get(concept) ?? { concept, count: 0, games: 0 };
        trend.count++;
        if (!seen.has(concept)) trend.games++;
        seen.add(concept);
        themes.set(concept, trend);
      }
    }
  }
  return [...themes.values()].sort((a, b) => b.games - a.games || b.count - a.count);
}

export function reportMetrics(reviews) {
  const record = { Overall: [0, 0, 0], White: [0, 0, 0], Black: [0, 0, 0] };
  const categories = {
    Opening: [0, 0, "Moves through move 15 without a major error"],
    Tactics: [0, 0, "Detected tactical moves without a major error"],
    Endgame: [0, 0, "Moves in simplified positions without a major error"],
    "Conversion": [0, 0, "Games won after reaching +1.50 or better"],
    "Recovery": [0, 0, "Games won or drawn after reaching −1.50 or worse"],
    "Time management": [0, 0, "Timed moves with at least 10 seconds left afterward"],
  };
  const openingScores = [];
  const openings = new Map();
  const errorsPerGame = [0, 0];
  const gradeCounts = { You: {}, Opponents: {} };
  const phaseErrors = { Opening: [0, 0], Middlegame: [0, 0], Endgame: [0, 0] };
  const ratingMatchups = new Map();
  const ratingHistory = [];
  const recovery = [-150, -200, -300, -400].map(score => ({ score, games: 0, saved: 0 }));
  function count(label, success) {
    categories[label][1]++;
    if (success) categories[label][0]++;
  }
  for (const review of reviews) {
    const { result, side, outcome, mode, white_rating, black_rating, ended_at } = review;
    const game = result.games[0];
    const outcomeIndex = ["W", "D", "L"].indexOf(outcome);
    const ownRating = Number((side === "white" ? white_rating ?? game.headers?.WhiteElo : black_rating ?? game.headers?.BlackElo));
    const opponentRating = Number((side === "white" ? black_rating ?? game.headers?.BlackElo : white_rating ?? game.headers?.WhiteElo));
    if (ownRating > 0 && ended_at) ratingHistory.push({ rating: ownRating, date: ended_at });
    if (ownRating > 0 && opponentRating > 0 && outcomeIndex >= 0) {
      const difference = opponentRating - ownRating;
      const group = difference >= 250 ? "Much higher-rated opponents" : difference >= 100 ? "Higher-rated opponents"
        : difference <= -250 ? "Much lower-rated opponents" : difference <= -100 ? "Lower-rated opponents" : "Similar-rated opponents";
      const scores = ratingMatchups.get(group) ?? [0, 0, 0];
      scores[outcomeIndex]++;
      ratingMatchups.set(group, scores);
    }
    if (outcomeIndex >= 0) {
      record.Overall[outcomeIndex]++;
      record[side === "white" ? "White" : "Black"][outcomeIndex]++;
    }
    let catalogName;
    let line = "";
    for (const move of game.moves.slice(0, 40)) {
      if (!move.played_move?.san) break;
      line += (line ? " " : "") + move.played_move.san;
      catalogName = openingLines.get(line) ?? catalogName;
    }
    const header = game.headers?.Opening;
    const name = (header && !/^[A-E]\d{2}$/i.test(header) ? header : undefined)
      || catalogName || openingNames[game.headers?.ECO] || "Unknown opening";
    const opening = openings.get(name) ?? { title: name, count: 0, scores: [], record: [0, 0, 0], sides: {}, sideScores: {}, examples: [] };
    if (opening) {
      opening.count++;
      opening.examples.push({ review, side, outcome });
      const sideRecord = opening.sides[side] ??= [0, 0, 0];
      if (outcomeIndex >= 0) {
        opening.record[outcomeIndex]++;
        sideRecord[outcomeIndex]++;
      }
      openings.set(name, opening);
    }
    let ahead = false, lowestScore = Infinity;
    for (const move of game.moves) {
      const error = errors.has(move.classification.label);
      const label = move.classification.label;
      const grades = gradeCounts[move.color === side ? "You" : "Opponents"];
      grades[label] = (grades[label] ?? 0) + 1;
      if (error) errorsPerGame[move.color === side ? 0 : 1]++;
      if (move.color !== side) continue;
      if (mode !== "daily" && Number.isFinite(move.clock_seconds)) count("Time management", move.clock_seconds >= 10);
      const score = move.best_evaluation;
      if (score?.type === "cp") {
        ahead ||= score.centipawns >= 150;
        lowestScore = Math.min(lowestScore, score.centipawns);
      }
      if (move.move_number === 15 && move.played_evaluation?.type === "cp") {
        const value = move.played_evaluation.centipawns / 100;
        openingScores.push(value);
        if (opening) {
          opening.scores.push(value);
          (opening.sideScores[side] ??= []).push(value);
        }
      }
      const placement = move.position_fen?.split(" ")[0];
      const material = [...(placement ?? "")].reduce((sum, piece) =>
        sum + ({ n: 3, b: 3, r: 5, q: 9 }[piece.toLowerCase()] ?? 0), 0);
      const phase = placement && material <= 24 ? "Endgame" : move.move_number <= 15 ? "Opening" : "Middlegame";
      phaseErrors[phase][0] += Number(error);
      phaseErrors[phase][1]++;
      if (move.move_number <= 15) count("Opening", !error);
      if (placement && material <= 24) count("Endgame", !error);
      if (weaknessKeys(move).length) count("Tactics", !error);
    }
    if (ahead && outcomeIndex >= 0) count("Conversion", outcome === "W");
    if (lowestScore <= -150 && outcomeIndex >= 0) count("Recovery", outcome !== "L");
    if (outcomeIndex >= 0) {
      for (const level of recovery) {
        if (lowestScore <= level.score) {
          level.games++;
          if (outcome !== "L") level.saved++;
        }
      }
    }
  }
  return { record, categories, openingScores, openings, errorsPerGame, gradeCounts, recovery, phaseErrors, ratingMatchups, ratingHistory };
}

export function createPracticeFeed() {
  let resolve;
  let changed = new Promise(done => { resolve = done; });
  const feed = { positions: [], shown: 0, loading: true, ready: () => changed, update(positions, loading = true, replace = false) {
    if (replace) feed.positions = positions;
    else feed.positions.push(...positions);
    feed.loading = loading;
    resolve();
    changed = new Promise(done => { resolve = done; });
  } };
  return feed;
}

export function mergeReportHistory(stored, { report, deleted = [] }) {
  const id = item => item.mode + ":" + item.date;
  const removed = new Set(deleted.map(id));
  const reports = new Map(stored.map(item => [id(item), item]));
  if (report) reports.set(id(report), report);
  return [...reports.values()].filter(item => !removed.has(id(item))).sort((a, b) => b.date - a.date).slice(0, 10);
}

export function connectCoachProfile({ puzzleProgress, request, busy, analyze, openExample, startPractice, preparePractice, addPuzzles }) {
  const source = document.querySelector("#coach-source");
  const button = document.querySelector("#build-coach-profile");
  const status = document.querySelector("#coach-profile-status");
  const results = document.querySelector("#coach-profile-results");
  const historySelect = document.querySelector("#coach-history");
  let settings, account, controller, history = [];
  let historyKey;
  let liveReviews;
  let historyReady = Promise.resolve();

  async function syncReport(report, method = report ? "PUT" : "GET") {
    const response = await fetch("/api/accounts/coach-report", {
      method,
      headers: { "X-ChessPlease-Account": "1", "Content-Type": "application/json" },
      body: report ? JSON.stringify(report) : undefined,
      cache: "no-store",
    });
    if (!response.ok) throw new Error("Report sync is unavailable. Refresh Stats and try again.");
    return response.json();
  }

  document.addEventListener("chessplease-account", event => {
    account = event.detail;
  });

  function refreshHistory(index = 0) {
    historySelect.replaceChildren(...history.map(({ date, mode, reviews }, index) =>
      new Option(new Date(date).toLocaleString() + " · " + modeLabels[mode] + " · " + reviews.length + " games", index)
    ));
    document.querySelector("#coach-history-label").hidden = !history.length;
    historySelect.selectedIndex = Math.min(index, history.length - 1);
    const list = document.querySelector("#report-list");
    list.replaceChildren(...Array.from(historySelect.options, (option, i) => {
      const row = document.createElement("div");
      const open = document.createElement("button");
      const remove = document.createElement("button");
      open.className = "secondary";
      open.textContent = option.textContent;
      open.setAttribute("aria-pressed", option.selected);
      open.onclick = () => {
        if (historySelect.disabled) return;
        historySelect.selectedIndex = i;
        for (const peer of list.querySelectorAll("[aria-pressed]")) peer.setAttribute("aria-pressed", peer === open);
        viewHistory(i);
      };
      remove.textContent = "Delete";
      remove.className = "remove-report";
      remove.setAttribute("aria-label", "Delete " + option.textContent);
      remove.onclick = () => deleteReport(i);
      row.oncontextmenu = event => {
        event.preventDefault();
        remove.focus();
      };
      row.append(open, remove);
      return row;
    }));
    list.scrollTop = Math.max(0, historySelect.selectedIndex - 1) * 44;
  }

  async function savedFeed(reviews) {
    await puzzleProgress.ready;
    const completed = puzzleProgress.seen;
    const feed = createPracticeFeed();
    feed.update(rankedCoachPractice(reviews, [], practiceLimit + completed.size)
      .filter(entry => !completed.has(puzzleKey(entry))).slice(0, practiceLimit), false);
    return feed;
  }

  async function viewHistory(index) {
    const report = history[index];
    if (!report) return;
    const key = historyKey;
    const feed = await savedFeed(report.reviews);
    if (historyKey !== key || history[index] !== report || Number(historySelect.value) !== index || button.disabled) return;
    filters.mode = "";
    render(report.reviews, report.mode, feed, report.totalGames);
    const prior = history[index + 1];
    if (prior) {
      const now = reportMetrics(report.reviews).record.Overall;
      const previous = reportMetrics(prior.reviews).record.Overall;
      const pct = values => values.some(Boolean)
        ? Math.round(100 * values[0] / values.reduce((a, b) => a + b)) : null;
      if (pct(now) !== null && pct(previous) !== null && report.mode === prior.mode) {
        paragraph(results, `Previous report: ${pct(previous)}% wins · This report: ${pct(now)}% wins`);
      }
    }
  }

  historySelect.addEventListener("change", () => viewHistory(Number(historySelect.value)));

  async function deleteReport(index) {
    const key = historyKey;
    const current = history[historySelect.selectedIndex];
    const report = history[index];
    if (!report || !key || button.disabled) return;
    const { date, mode } = report;
    const { platform } = settings;
    const username = settings[platform + "_username"];
    if (!window.confirm(`Delete the ${modeLabels[mode]} report from ${new Date(date).toLocaleString()}? Your saved games will stay in your library.`)) return;
    button.disabled = historySelect.disabled = true;
    status.textContent = "Deleting report…";
    try {
      await syncReport({ date, mode, platform, username }, "DELETE");
      if (historyKey !== key || history[index] !== report) return;
      history.splice(index, 1);
      liveReviews = undefined;
      observer?.disconnect();
      results.replaceChildren();
      refreshHistory(current === report ? index : history.indexOf(current));
      const saved = await coachStorage(key, history);
      if (historyKey !== key) return;
      status.textContent = saved ? "Report deleted." : "Report deleted from your account. Local storage is unavailable.";
    } catch (error) {
      if (historyKey === key) status.textContent = error.message;
    } finally {
      if (historyKey === key) {
        button.disabled = historySelect.disabled = false;
        if (history[index] !== report) await viewHistory(historySelect.selectedIndex);
      }
    }
  }

  document.addEventListener("chessplease-player-settings", event => {
    settings = event.detail;
    controller?.abort();
    liveReviews = undefined;
    results.replaceChildren();
    status.textContent = "";
    const platform = settings?.platform;
    const username = settings?.[platform + "_username"];
    button.disabled = !username;
    historySelect.disabled = false;
    historyKey = account && username ? "reports:" + account + ":" + platform + ":" + username : undefined;
    const key = historyKey;
    history = [];
    refreshHistory();
    historyReady = (async () => {
      if (!key) return;
      const stored = await coachStorage(key);
      if (key !== historyKey) return;
      history = stored ?? [];
      try {
        const remote = await syncReport();
        if (key !== historyKey) return;
        const { report } = remote;
        const merged = mergeReportHistory(history, remote);
        if (merged.length !== history.length || merged.some((item, i) => item.date !== history[i].date || item.mode !== history[i].mode)) {
          history = merged;
          await coachStorage(key, history);
          if (key !== historyKey) return;
        }
        const local = history.find(item => item.mode === settings?.review_mode);
        if (local && (!report || local.date > report.date)) await syncReport(local);
      } catch {
        if (key === historyKey) status.textContent = "Account sync is unavailable. Reports saved here are still available.";
      }
      if (key !== historyKey) return;
      refreshHistory();
      if (history.length) await viewHistory(0);
    })();
    button.hidden = Boolean(account && !username);
    document.querySelector("#link-for-stats").hidden = !button.hidden;
    source.textContent = username
      ? username + " · " + (platform === "chesscom" ? "Chess.com" : "Lichess") + " · " + modeLabels[settings.review_mode ?? "rapid"]
      : account ? "Link Chess.com or Lichess to see your results, accuracy and recurring mistakes."
      : "Sign in and link your Chess.com or Lichess username in Account settings.";
  });

  function paragraph(parent, value) {
    const item = document.createElement("p");
    item.textContent = value;
    parent.append(item);
  }

  let observer;
  const seenSections = new Set();
  let openingSide = "";
  const filters = { side: "", rated: "", from: "", through: "", mode: "" };
  const labels = ["Wins", "Draws", "Losses"];
  const formatEval = value => (value < 0 ? "−" : value > 0 ? "+" : "") + Math.abs(value).toFixed(2);

  function bar(parent, values, classes) {
    const track = document.createElement("div");
    track.className = "coach-record";
    track.setAttribute("aria-hidden", "true");
    values.forEach((value, index) => {
      const part = document.createElement("span");
      part.className = classes[index];
      part.style.flexGrow = value;
      track.append(part);
    });
    parent.append(track);
  }

  function recordRow(parent, title, values) {
    const row = document.createElement("div");
    row.className = "report-chart-row";
    const total = values.reduce((sum, n) => sum + n);
    const heading = document.createElement("strong");
    heading.textContent = title;
    row.append(heading);
    if (total) {
      bar(row, values, ["win", "draw", "loss"]);
      paragraph(row, values.map((n, index) => n + " " + labels[index].toLowerCase()).join(" · "));
    } else paragraph(row, "No completed games");
    parent.append(row);
  }

  function render(sample, mode, feed, totalGames) {
    const snapshots = new Map([[mode, sample]]);
    for (const report of history) {
      if (!snapshots.has(report.mode)) snapshots.set(report.mode, report.reviews);
    }
    const activeMode = snapshots.has(filters.mode) ? filters.mode : mode;
    const reviews = filterReports(snapshots.get(activeMode), filters);
    const { themes } = summarizeCoachGames(reviews);
    const summary = coachProfileStats(reviews);
    const practiceFocused = document.activeElement?.classList.contains("coach-practice");
    if (!results.querySelector(".coach-report-grid")) seenSections.clear();
    observer?.disconnect();
    results.replaceChildren();
    const metrics = reportMetrics(reviews);
    const extra = collectInsights(reviews);
    const controls = document.createElement("div");
    controls.className = "report-filters";
    const fields = [
      ["mode", "Time control", [["", "Current report"], ...[...snapshots.keys()].map(key => [key, modeLabels[key]])]],
      ["side", "Piece color", [["", "Both"], ["white", "White"], ["black", "Black"]]],
      ["rated", "Game type", [["", "All"], ["rated", "Rated"], ["unrated", "Unrated"]]],
      ["from", "From"], ["through", "Through"],
    ];
    for (const [key, label, options] of fields) {
      const wrapper = document.createElement("label");
      wrapper.textContent = label;
      const control = document.createElement(options ? "select" : "input");
      if (options) control.append(...options.map(([value, text]) => new Option(text, value)));
      else control.type = "date";
      control.value = filters[key];
      control.addEventListener("change", () => {
        filters[key] = control.value;
        render(sample, mode, feed, totalGames);
        controlsFor(key)?.focus({ preventScroll: true });
      });
      control.dataset.reportFilter = key;
      wrapper.append(control);
      controls.append(wrapper);
    }
    const controlsFor = key => results.querySelector('[data-report-filter="' + key + '"]');
    results.append(controls);
    if (!reviews.length) paragraph(results, "No reviewed games match these filters.");
    const cards = document.createElement("div");
    cards.className = "coach-report-grid";
    results.append(cards);
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches && "IntersectionObserver" in window) {
      observer = new IntersectionObserver(entries => {
        for (const entry of entries) if (entry.isIntersecting) {
          seenSections.add(entry.target.id);
          entry.target.classList.add("report-visible");
          observer.unobserve(entry.target);
        }
      });
    } else observer = undefined;
    function section(title, id) {
      const card = document.createElement("section");
      card.className = "coach-card";
      card.id = id;
      if (observer && !seenSections.has(id)) {
        card.classList.add("report-reveal");
        observer.observe(card);
      }
      const heading = document.createElement("h3");
      heading.textContent = title;
      card.append(heading);
      cards.append(card);
      return card;
    }
    const overview = section("Playing profile", "report-overview");
    paragraph(overview, `${modeLabels[activeMode]} · ${reviews.length} games in this view`);
    if (feed.loading) paragraph(overview, `Analyzed ${sample.length} of ${totalGames} games so far.`);
    paragraph(overview, summary.style);
    paragraph(overview, `${summary.hungPoints} points of material left hanging · ${feed.positions.length} practice positions ready`);
    const skills = section("Performance", "report-performance");
    for (const [name, [good, total, definition]] of Object.entries(metrics.categories)) {
      const row = document.createElement("div");
      row.className = "coach-metric";
      paragraph(row, name + (total ? " · " + Math.round(100 * good / total) + "%" : " · No data"));
      if (total) {
        const bar = document.createElement("meter");
        bar.max = total;
        bar.value = good;
        bar.setAttribute("aria-label", name);
        row.append(bar);
      }
      paragraph(row, definition);
      skills.append(row);
    }
    const resultsCard = section("Game results", "report-results");
    for (const [label, values] of Object.entries(metrics.record)) recordRow(resultsCard, label, values);
    const opening = section("Opening results", "report-openings");
    const { openingScores, openings, errorsPerGame, gradeCounts, recovery } = metrics;
    const average = values => values.reduce((sum, value) => sum + value, 0) / values.length;
    if (openingScores.length) paragraph(opening, "Average engine evaluation after your 15th move: " + formatEval(average(openingScores)));
    paragraph(opening, "Positive means you were ahead. Negative means you were behind.");
    const sideFilter = document.createElement("select");
    sideFilter.setAttribute("aria-label", "Opening results by color");
    sideFilter.append(new Option("Both colors", ""), new Option("White", "white"), new Option("Black", "black"));
    sideFilter.value = openingSide;
    const openingRows = document.createElement("div");
    openingRows.className = "report-opening-rows";
    function showOpenings() {
      openingRows.replaceChildren();
      const side = openingSide = sideFilter.value;
      const rows = [...openings.values()].map(data => ({
        data, values: side ? data.sides[side] : data.record,
      })).filter(({ values }) => values?.some(Boolean));
      rows.sort((a, b) => b.values.reduce((sum, n) => sum + n) - a.values.reduce((sum, n) => sum + n));
      for (const { data, values } of rows.slice(0, 6)) {
        const row = document.createElement("article");
        row.className = "report-opening-row";
        const chart = document.createElement("div");
        recordRow(chart, data.title, values);
        const scores = side ? data.sideScores[side] ?? [] : data.scores;
        const score = document.createElement("div");
        score.className = "report-opening-score";
        const value = document.createElement("strong");
        value.textContent = scores.length ? formatEval(average(scores)) : "—";
        if (scores.length) value.dataset.sign = average(scores) < 0 ? "negative" : "positive";
        score.append(value);
        paragraph(score, "Engine eval after move 15");
        const matches = data.examples.filter(item => !side || item.side === side);
        if (matches.length) {
          const archive = document.createElement("details");
          const title = document.createElement("summary");
          title.textContent = "Review games (" + matches.length + ")";
          archive.append(title);
          for (const example of matches) {
            const { review, side: player, outcome } = example;
            const moves = review.result.games[0].moves;
            const exit = moves.find(move => move.color === player && move.classification?.label !== "book");
            const button = document.createElement("button");
            button.className = "text-button";
            button.type = "button";
            const opponent = player === "white" ? review.black : review.white;
            const result = { W: "Win", D: "Draw", L: "Loss" }[outcome];
            button.textContent = [opponent || "Review game", result, exit?.move_number ? "Book exit: move " + exit.move_number : ""]
              .filter(Boolean).join(" · ");
            button.addEventListener("click", () => {
              if (!busy()) openExample(review, exit?.ply ?? 1);
            });
            archive.append(button);
          }
          chart.append(archive);
        }
        row.append(chart, score);
        openingRows.append(row);
      }
      if (!rows.length) paragraph(openingRows, "No completed games with opening data for this selection.");
    }
    sideFilter.addEventListener("change", showOpenings);
    opening.append(sideFilter, openingRows);
    showOpenings();
    const tactics = section("Tactics and move quality", "report-tactics");
    const sectionLinks = document.createElement("nav");
    sectionLinks.className = "report-links";
    sectionLinks.setAttribute("aria-label", "Report sections");
    for (const [id, label] of [["report-performance", "Performance"], ["report-results", "Results"],
      ["report-openings", "Openings"], ["report-tactics", "Tactics"], ["report-recovery", "Recovery"], ["report-missed-tactics", "Missed tactics"], ["report-insights", "Insights"], ["report-accuracy", "Accuracy"], ["report-game-shape", "Game shapes"]]) {
      const link = document.createElement("a");
      link.href = "#" + id;
      link.textContent = label;
      sectionLinks.append(link);
    }
    controls.after(sectionLinks);
    if (reviews.length) {
      const [you, opponents] = errorsPerGame.map(count => (count / reviews.length).toFixed(1));
      paragraph(tactics, `Major errors per game · You ${you} · Opponents ${opponents}`);
      const gradeLabels = ["mistake", "blunder", "miss"];
      const maxErrors = Math.max(1, ...errorsPerGame);
      for (const [index, label] of ["You", "Opponents"].entries()) {
        const row = document.createElement("div");
        row.className = "report-chart-row";
        paragraph(row, label + " · " + [you, opponents][index] + " per game");
        const values = gradeLabels.map(grade => gradeCounts[label][grade] ?? 0);
        bar(row, [...values, maxErrors - errorsPerGame[index]], ["warning", "loss", "draw", "empty"]);
        tactics.append(row);
      }
      const comparison = document.createElement("table");
      const header = comparison.createTHead().insertRow();
      for (const label of ["Per game", "You", "Opponents"]) {
        const cell = document.createElement("th");
        cell.scope = "col";
        cell.textContent = label;
        header.append(cell);
      }
      for (const grade of gradeLabels) {
        const row = comparison.insertRow();
        row.insertCell().textContent = grade[0].toUpperCase() + grade.slice(1);
        for (const side of ["You", "Opponents"]) row.insertCell().textContent = ((gradeCounts[side][grade] ?? 0) / reviews.length).toFixed(1);
      }
      tactics.append(comparison);
    }
    const defensive = section("Saving difficult positions", "report-recovery");
    paragraph(defensive, "Win or draw rate after falling behind by each evaluation threshold.");
    for (const { score, games, saved } of recovery) {
      const row = document.createElement("div");
      row.className = "report-chart-row";
      paragraph(row, `Reached ${formatEval(score / 100)} or worse · ${games ? Math.round(100 * saved / games) + "% saved" : "No qualifying games"}`);
      if (games) {
        bar(row, [saved, games - saved], ["win", "loss"]);
        paragraph(row, saved + " of " + games + " games won or drawn");
      }
      defensive.append(row);
    }
    const missed = section("Missed tactics", "report-missed-tactics");
    const missedRows = missedTactics(reviews);
    if (!missedRows.length) paragraph(missed, "No verified missed tactics in this sample.");
    for (const { concept, count, games } of missedRows) {
      const title = concept.split("_").map(word => word[0].toUpperCase() + word.slice(1)).join(" ");
      paragraph(missed, title + " · " + count + " misses across " + games + (games === 1 ? " game" : " games"));
      bar(missed, [games, reviews.length - games], ["warning", "empty"]);
    }
    const insights = section("Game insights", "report-insights");
    for (const [phase, [errorCount, moves]] of Object.entries(metrics.phaseErrors)) {
      if (!moves) continue;
      paragraph(insights, phase + " · " + (100 * errorCount / moves).toFixed(1) + " major errors per 100 moves");
      bar(insights, [errorCount, moves - errorCount], ["loss", "win"]);
    }
    for (const [label, values] of metrics.ratingMatchups) recordRow(insights, label, values);
    const ratings = metrics.ratingHistory.sort((a, b) => a.date - b.date);
    if (ratings.length > 1) {
      const first = ratings[0].rating;
      const last = ratings.at(-1).rating;
      paragraph(insights, "Rating across this sample · " + first + " → " + last);
      const range = Math.max(1, Math.max(...ratings.map(item => item.rating)) - Math.min(...ratings.map(item => item.rating)));
      const low = Math.min(...ratings.map(item => item.rating));
      const trend = document.createElement("div");
      trend.className = "rating-trend";
      trend.setAttribute("aria-hidden", "true");
      for (const { rating } of ratings) {
        const column = document.createElement("span");
        column.style.height = (15 + 85 * (rating - low) / range) + "%";
        trend.append(column);
      }
      insights.append(trend);
    }
    const mean = values => values.length
      ? (values.reduce((total, n) => total + n, 0) / values.length).toFixed(1) + "%" : "—";
    const accuracyCard = section("Move accuracy", "report-accuracy");
    paragraph(accuracyCard, "Estimated from Stockfish evaluations. Phase results count games that reached that phase.");
    const accuracyTable = (parent, title, rows, withResults = false) => {
      if (!rows.size) return;
      const heading = document.createElement("h4");
      heading.textContent = title;
      const table = document.createElement("table");
      table.className = "insight-table";
      const header = table.createTHead().insertRow();
      for (const label of ["Group", "Accuracy", ...(withResults ? ["Wins", "Draws", "Losses"] : [])]) {
        const cell = document.createElement("th");
        cell.scope = "col";
        cell.textContent = label;
        header.append(cell);
      }
      const body = table.createTBody();
      for (const [label, data] of rows) {
        const row = body.insertRow();
        row.insertCell().textContent = label;
        row.insertCell().textContent = mean(data.accuracy);
        if (withResults) for (const value of data.results) row.insertCell().textContent = value;
      }
      parent.append(heading, table);
    };
    accuracyTable(accuracyCard, "By result", extra.accuracy);
    accuracyTable(accuracyCard, "By phase", extra.phases, true);
    accuracyTable(accuracyCard, "By piece", extra.pieces);
    accuracyTable(accuracyCard, "Castling habits", extra.castling, true);
    if (extra.moveNumbers.size) {
      const heading = document.createElement("h4");
      heading.textContent = "Accuracy by move number";
      accuracyCard.append(heading);
      const curve = document.createElement("div");
      curve.className = "rating-trend insight-curve";
      for (const [number, data] of [...extra.moveNumbers].sort((a, b) => a[0] - b[0])) {
        if (!data.accuracy.length) continue;
        const column = document.createElement("span");
        column.style.height = mean(data.accuracy);
        column.title = "Move " + number + " · " + mean(data.accuracy) + " over " + data.accuracy.length + " moves";
        curve.append(column);
      }
      accuracyCard.append(curve);
      const movesDetail = document.createElement("details");
      const summary = document.createElement("summary");
      summary.textContent = "Read accuracy by move number";
      movesDetail.append(summary);
      accuracyTable(movesDetail, "Move numbers", new Map([...extra.moveNumbers].sort((a, b) => a[0] - b[0])));
      accuracyCard.append(movesDetail);
    }
    const shapes = section("Game shapes and endings", "report-game-shape");
    paragraph(shapes, "ChessPlease groups games by the size and frequency of engine swings.");
    for (const [label, data] of extra.shapes) recordRow(shapes, label, data.results);
    const endTitle = document.createElement("h4");
    endTitle.textContent = "How games ended";
    shapes.append(endTitle);
    for (const [label, data] of extra.endings) recordRow(shapes, label, data.results);
    if (extra.bookDepth !== undefined) paragraph(opening, "Average opening-book depth: " + extra.bookDepth.toFixed(1) + " of your moves");
    const gradeTotal = Object.values(extra.grades).reduce((sum, n) => sum + n, 0);
    if (gradeTotal) {
      const quality = document.createElement("details");
      const title = document.createElement("summary");
      title.textContent = "Move quality breakdown and trends";
      quality.append(title);
      for (const [grade, n] of Object.entries(extra.grades)) {
        paragraph(quality, grade[0].toUpperCase() + grade.slice(1) + " · " + (100 * n / gradeTotal).toFixed(1) + "%");
      }
      for (const [key, label] of [["best", "Best moves"], ["blunders", "Blunders"]]) if (extra.trends.length) {
        paragraph(quality, label + " over time · " + extra.trends[0][key].toFixed(1) + "% → " + extra.trends.at(-1)[key].toFixed(1) + "%");
        const chart = document.createElement("div");
        chart.className = "rating-trend insight-curve";
        for (const point of extra.trends) {
          const column = document.createElement("span");
          column.style.height = Math.max(1, point[key]) + "%";
          column.title = new Date(point.date * 1000).toLocaleDateString() + " · " + point[key].toFixed(1) + "%";
          chart.append(column);
        }
        quality.append(chart);
      }
      tactics.append(quality);
    }
    paragraph(missed, extra.freePieces + " free-piece captures · " + extra.hungPieces + " hanging-piece mistakes");
    for (const [length, { found, missed: missedCount }] of [...extra.mates].sort((a, b) => a[0] - b[0])) {
      paragraph(missed, "Mate in " + length + (length === 3 ? "+" : "") + " · " + found + " found · " + missedCount + " missed");
    }
    const motifs = document.createElement("details");
    const motifsTitle = document.createElement("summary");
    motifsTitle.textContent = "Found vs. missed by motif and piece";
    motifs.append(motifsTitle);
    for (const [key, data] of [...extra.motifs].sort((a, b) => b[1].missed - a[1].missed)) {
      const label = key.replaceAll("_", " ");
      paragraph(motifs, label + " · " + data.found + " found · " + data.missed + " missed");
      for (const [piece, counts] of Object.entries(data.pieces)) {
        paragraph(motifs, piece + " · " + counts.found + " found · " + counts.missed + " missed");
      }
      if (data.example) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "text-button";
        button.textContent = "Open " + label + " position";
        button.addEventListener("click", () => {
          if (!busy()) openExample(data.example.review, data.example.ply);
        });
        motifs.append(button);
        const { review, ply } = data.example;
        const move = review.result.games[0].moves.find(item => item.ply === ply);
        if (canRetry(move)) {
          const practice = document.createElement("button");
          practice.type = "button";
          practice.className = "text-button";
          practice.textContent = "Retry this position";
          practice.addEventListener("click", () => {
            if (!busy()) startPractice({ positions: [{ review, move }], loading: false }, "Tactic practice");
          });
          motifs.append(practice);
        }
      }
    }
    if (extra.motifs.size) missed.append(motifs);
    if (feed.positions.length) {
      const action = document.createElement("button");
      action.type = "button";
      action.className = "coach-practice";
      action.textContent = "Practice recent mistakes";
      action.addEventListener("click", () => {
        if (busy()) {
          status.textContent = "Wait for the current game analysis to finish.";
          return;
        }
        startPractice(feed);
      });
      overview.append(action);
      if (practiceFocused) action.focus({ preventScroll: true });
    } else if (!feed.loading) {
      paragraph(overview, "No practice positions were found in the games reviewed.");
    }
    const examplesPanel = document.createElement("details");
    examplesPanel.className = "report-examples";
    const examplesTitle = document.createElement("summary");
    examplesTitle.textContent = "Review example games";
    examplesPanel.append(examplesTitle);
    if (themes.length) tactics.append(examplesPanel);
    for (const [theme, examples] of themes) {
      const group = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = theme + " · " + examples.length + (examples.length === 1 ? " game" : " games");
      group.append(title);
      for (const { review, move } of examples) {
        const example = document.createElement("button");
        example.type = "button";
        example.className = "text-button";
        example.textContent = `${review.white} vs ${review.black} · ${move.move_number}${move.color === "white" ? "." : "..."} ${move.played_move.san}`;
        example.addEventListener("click", () => {
          if (busy()) {
            status.textContent = "Wait for the current game analysis to finish.";
            return;
          }
            openExample(review, move.ply);
        });
        group.append(example);
      }
      examplesPanel.append(group);
    }
  }

  async function build(automatic = false) {
    const platform = settings?.platform;
    const username = settings?.[platform + "_username"];
    const mode = settings?.review_mode ?? "rapid";
    if (!username) {
      status.textContent = "Set your main platform and username in Account settings first.";
      return;
    }
    if (busy()) {
      status.textContent = "Wait for the current game analysis to finish.";
      return;
    }
    if (button.disabled) return;
    const run = new AbortController();
    const key = historyKey;
    await historyReady;
    if (key !== historyKey || button.disabled) return;
    controller = run;
    const { signal } = run;
    button.disabled = historySelect.disabled = true;
    const feed = createPracticeFeed();
    const reviews = [];
    await puzzleProgress.ready;
    const completed = puzzleProgress.seen;
    if (signal.aborted) return;
    const cached = new Map((history.find(report => report.mode === mode)?.reviews ?? [])
      .map(review => [review.pgn, review.result]));
    function refreshQueue(loading) {
      const shown = feed.positions.slice(0, feed.shown);
      const limit = loading ? Math.min(practiceLimit - 6, Math.max(2, reviews.length * 2)) : practiceLimit;
      const ranked = rankedCoachPractice(reviews, shown, practiceLimit + completed.size);
      const keys = new Set(completed);
      for (const entry of shown) keys.delete(puzzleKey(entry));
      const queue = ranked.filter(entry => {
        const key = puzzleKey(entry);
        if (keys.has(key)) return false;
        keys.add(key);
        return true;
      }).slice(0, limit);
      feed.update(queue, loading, true);
      if (automatic) addPuzzles(feed);
      preparePractice(feed.positions[feed.shown], signal);
    }
    if (!automatic) results.replaceChildren();
    status.textContent = "Finding your recent " + modeLabels[mode] + " games…";
    try {
      const recent = await request("/api/recent-games", { platform, username, mode, limit: 50 }, signal);
      const games = recent.games.slice(0, 50);
      const totalGames = games.length;
      let skipped = 0;
      for (const [index, game] of games.entries()) {
        if (signal.aborted) return;
        const side = game.white.toLowerCase() === username.toLowerCase() ? "white"
          : game.black.toLowerCase() === username.toLowerCase() ? "black" : null;
        try {
          if (!side) throw new Error("Player not found in game");
          const result = cached.get(game.pgn) ?? await analyze(game.pgn, message => {
            if (!signal.aborted) status.textContent = `Game ${index + 1} of ${games.length} · ${message}`;
          }, signal);
          if (signal.aborted) return;
          if (result.games.length !== 1) throw new Error("Expected one game");
          const review = { ...game, mode, side, result };
          reviews.push(review);
          liveReviews = reviews;
          refreshQueue(true);
          if (reviews.length <= 2 || reviews.length % 5 === 0) render(reviews, mode, feed, totalGames);
        } catch {
          skipped++;
        }
      }
      if (signal.aborted) return;
      feed.error = skipped ? `${skipped} games could not be analyzed.` : "";
      refreshQueue(false);
      render(reviews, mode, feed, totalGames);
      if (key && reviews.length &&
          (!automatic || reviews.some(review => !cached.has(review.pgn)))) {
        history = [{ date: Date.now(), mode, reviews, totalGames }, ...history].slice(0, 10);
        refreshHistory();
        const report = history[0];
        await coachStorage(key, history);
        if (!signal.aborted) {
          try {
            await syncReport(report);
          } catch (error) {
            if (!signal.aborted) status.textContent = "Report built. " + error.message;
            return;
          }
        }
      }
      status.textContent = skipped ? `${skipped} of ${games.length} games could not be analyzed.`
        : games.length ? "" : "No recent public " + modeLabels[mode] + " games found.";
    } catch (error) {
      if (!signal.aborted) status.textContent = error.message;
    } finally {
      feed.update([], false);
      if (automatic && !signal.aborted) addPuzzles(feed);
      if (controller === run && !signal.aborted) button.disabled = historySelect.disabled = false;
    }
  }
  button.addEventListener("click", () => build());
  return {
    checkForNewPuzzles() {
      if (settings?.[settings.platform + "_username"] && !button.disabled) return build(true);
    },
    async trainingReviews() {
      await historyReady;
      const mode = settings?.review_mode ?? "rapid";
      const saved = history.find(report => report.mode === mode)?.reviews ?? [];
      const combined = [...(liveReviews ?? []), ...saved];
      const seen = new Set();
      return combined.filter(review => {
        if (seen.has(review.pgn)) return false;
        seen.add(review.pgn);
        return true;
      }).slice(0, 50);
    },
  };
}
