import { coachPracticeQueue, missedTactics, rankedCoachPractice } from "./coach-profile.js?v=course1";
import { coachStorage, normalizePuzzleKey, puzzleKey } from "./coach-storage.js?v=positions";
import { freshExercises } from "./puzzle-training.js?v=course1";

const dayLength = 86_400_000;
const dateLabel = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", dateStyle: "full" });
const stages = [
  { type: "tactics", label: "Tactics", goal: 6 },
  { type: "blunders", label: "Blunder Preventer", goal: 2 },
  { type: "advantage", label: "Advantage Capitalization", goal: 1 },
];
const totalGoal = stages.reduce((total, { goal }) => total + goal, 0);

export function trainingDay(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

export function remainingTraining(counts) {
  return stages.find(({ type, goal }) => (counts[type]?.length ?? 0) < goal);
}

function gameAdvantage(move) {
  const score = move.best_evaluation;
  return score?.type === "cp" ? score.centipawns >= 150 && score.centipawns < 700
    : score?.type === "mate" && score.mate_in > 0 && score.mate_in <= 3;
}

export function connectDailyTraining({ currentAccount, reviews, analyze, start, refreshReports, progress }) {
  const status = document.querySelector("#daily-status");
  const button = document.querySelector("#daily-start");
  const stats = new Map();
  let run;
  let renderedDay;
  let midnight;
  function key(account, day) {
    return "daily-utc:" + account + ":" + day;
  }
  async function load(id) {
    if (!stats.has(id)) stats.set(id, coachStorage(id).then(saved => saved ?? { blunders: [], tactics: [], advantage: [] }));
    return stats.get(id);
  }
  async function paint() {
    const now = new Date();
    const day = trainingDay(now);
    const account = currentAccount();
    clearTimeout(midnight);
    midnight = setTimeout(paint, dayLength - now.getTime() % dayLength + 100);
    if (day !== renderedDay) {
      status.textContent = "";
      renderedDay = day;
      document.querySelector("#daily-date").textContent = dateLabel.format(now);
      const monday = Date.parse(day) - ((now.getUTCDay() + 6) % 7) * dayLength;
      document.querySelector("#daily-week").replaceChildren(...Array.from({ length: 7 }, (_, i) => {
        const date = new Date(monday + i * dayLength);
        const cell = document.createElement("li");
        cell.textContent = date.getUTCDate();
        cell.title = dateLabel.format(date);
        if (trainingDay(date) === day) cell.setAttribute("aria-current", "date");
        return cell;
      }));
    }
    const counts = await load(key(account, day));
    if (currentAccount() !== account || trainingDay() !== day) return;
    let total = 0;
    for (const { type, goal } of stages) {
      const count = Math.min(goal, counts[type]?.length ?? 0);
      document.querySelector("#daily-" + type + "-count").textContent = count + " / " + goal;
      total += count;
    }
    document.querySelector("#daily-progress").value = total;
    document.querySelector("#daily-percent").textContent = Math.round(100 * total / totalGoal) + "%";
    button.textContent = total === totalGoal ? "Completed" : total ? "Continue" : "Start";
    button.disabled = Boolean(run) || total === totalGoal;
  }
  async function complete(entry) {
    const daily = entry.daily;
    if (!daily || daily.account !== currentAccount()) return;
    const id = key(daily.account, daily.day);
    const counts = await load(id);
    const positions = counts[daily.type] ??= [];
    const position = puzzleKey(entry);
    if (!positions.map(normalizePuzzleKey).includes(position)) {
      positions.push(position);
      await coachStorage(id, counts);
      paint();
    }
  }
  function celebrate() {
    const dialog = document.querySelector("#daily-finished");
    const confetti = document.querySelector("#daily-confetti");
    confetti.replaceChildren(...Array.from({ length: 32 }, (_, i) => {
      const piece = document.createElement("i");
      piece.style.setProperty("--x", (i * 29 % 100) + "%");
      piece.style.setProperty("--spin", (180 + i * 41) + "deg");
      piece.style.setProperty("--delay", (i % 8) * .08 + "s");
      return piece;
    }));
    if (!dialog.open) dialog.showModal();
  }
  async function launch(previous) {
    const account = currentAccount();
    if (run || !account) return false;
    const controller = new AbortController();
    run = controller;
    button.disabled = true;
    status.textContent = "Preparing today’s positions…";
    try {
      const day = trainingDay();
      const counts = await load(key(account, day));
      const stage = remainingTraining(counts);
      if (!stage) {
        status.textContent = "";
        celebrate();
        return true;
      }
      const { type, label, goal } = stage;
      const completed = counts[type] ?? [];
      const used = new Set([...Object.values(counts).flat().map(normalizePuzzleKey), ...progress.seen]);
      const remaining = goal - completed.length;
      if (previous?.type === type && previous.day === day) {
        status.textContent = "Solve the remaining positions to finish this activity.";
        return false;
      }
      if (!previous) refreshReports();
      const reviewed = await reviews();
      await Promise.all([progress.initialize(reviewed), progress.refreshStreaks()]);
      for (const position of progress.seen) used.add(position);
      const themes = missedTactics(reviewed).map(({ concept }) => concept);
      const priority = ({ move }) => {
        const index = themes.findIndex(concept => move.tactics?.some(finding =>
          finding.concept_id === concept && finding.action === "missing"));
        return index < 0 ? Infinity : index;
      };
      const candidates = type === "blunders" ? rankedCoachPractice(reviewed)
        : coachPracticeQueue(reviewed).filter(({ move }) => type === "advantage"
          ? gameAdvantage(move) : Number.isFinite(priority({ move }))).sort((a, b) => priority(a) - priority(b));
      const positions = [];
      const personalLimit = Math.ceil(remaining / 2);
      for (const entry of candidates) {
        if (positions.length >= personalLimit) break;
        const id = puzzleKey(entry);
        if (used.has(id)) continue;
        positions.push(entry);
        used.add(id);
      }

      const original = await freshExercises({
        limit: remaining - positions.length, seen: used, rating: progress.rating, day,
        analyze, signal: controller.signal, accept: type === "advantage" ? gameAdvantage : undefined,
        themes: type === "tactics" ? themes : [],
      });
      if (currentAccount() !== account || controller.signal.aborted ||
          !["/home", "/puzzles"].includes(location.pathname)) return false;
      const mixed = [];
      for (let i = 0; i < Math.max(positions.length, original.length); i++) {
        for (const entry of [positions[i], original[i]]) {
          if (entry) mixed.push({ ...entry, daily: { account, day, type } });
        }
      }
      if (!mixed.length) {
        status.textContent = "Couldn’t prepare this part of the plan. Try again or build a coach report.";
        return false;
      }
      status.textContent = "";
      start({ positions: mixed, loading: false }, label);
      return true;
    } catch {
      if (!controller.signal.aborted) status.textContent = "Couldn’t prepare today’s positions. Try again.";
      return false;
    } finally {
      if (run === controller) run = undefined;
      paint();
    }
  }

  button.addEventListener("click", () => launch());
  return {
    paint, complete, advance: launch, cancel: () => run?.abort(),
    get preparing() { return Boolean(run); },
    isCurrent: daily => daily.day === trainingDay() && daily.account === currentAccount(),
  };
}
