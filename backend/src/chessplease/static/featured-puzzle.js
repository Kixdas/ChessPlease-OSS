import { moveNavigation, revealReplay } from "./move-navigation.js";
import { renderBoard, paintMoveGrade } from "./board.js?v=course1";
import { createSquareReferences } from "./board-annotations.js?v=lesson-controls-2";

const dayLength = 86_400_000;
const retryDelay = 15_000;
const headers = { "X-ChessPlease-Account": "1", "Content-Type": "application/json" };
const utcDay = () => new Date().toISOString().slice(0, 10);
const syncError = "Couldn’t sync your moves. Retry to save your progress.";

export function connectFeaturedPuzzle({ currentAccount, refreshStreaks, openWorkspace }) {
  const button = document.querySelector("#featured-start");
  const source = document.querySelector("#featured-source");
  const status = document.querySelector("#featured-status");
  const puzzleBoard = document.querySelector("#featured-board");
  const flip = document.querySelector("#featured-flip");
  const references = createSquareReferences(puzzleBoard, () => {
    const line = session.puzzle.line.map(move => move.uci);
    return { fen: session.puzzle.fen, lines: [line], shown: line.slice(0, shown) };
  });
  const playStatus = document.querySelector("#featured-play-status");
  const solution = document.querySelector("#featured-solution");
  const resume = document.querySelector("#featured-resume");
  const reveal = document.querySelector("#featured-reveal");
  const updateNavigation = moveNavigation(document.querySelector("#featured-navigation"), navigate, {
    backId: "featured-back", nextId: "featured-forward",
  });
  const opening = document.querySelector("#featured-opening");
  const grade = document.querySelector("#featured-grade");
  const retryButton = document.querySelector("#featured-retry");
  let tryAgain;
  let scheduled;
  let refreshAt = 0;
  let browserDay;
  let cardVisit = 0;
  let session;
  let shown;
  let revealed = false;
  let visit = 0;

  async function request(body) {
    for (let attempt = 0; attempt < 2; attempt++) {
      let response;
      try {
        response = await fetch("/api/accounts/featured-puzzle", {
          headers, cache: "no-store", signal: AbortSignal.timeout(8000),
          ...(body && { method: "POST", body: JSON.stringify(body), keepalive: true }),
        });
      } catch {
        if (!attempt) continue;
        throw new Error("Couldn’t connect to the Daily Puzzle.");
      }
      if (response.status >= 500 && !attempt) continue;
      const result = await response.json().catch(() => null);
      if (!response.ok || !result) {
        const error = new Error(result?.detail || "Daily Puzzle is unavailable.");
        error.status = response.status;
        throw error;
      }
      return result;
    }
  }

  function offerRetry(action) {
    tryAgain = action;
    retryButton.hidden = !action;
  }

  function scheduleRefresh(delay) {
    clearTimeout(scheduled);
    refreshAt = Date.now() + delay;
    browserDay = utcDay();
    scheduled = setTimeout(refreshCurrentPage, delay);
  }

  function scheduleRollover({ refresh_after_ms: delay }) {
    const remaining = Number.isFinite(delay) && delay >= 0 && delay <= dayLength
      ? delay : dayLength - Date.now() % dayLength;
    scheduleRefresh(remaining + 250);
  }

  function refreshCurrentPage() {
    if (document.hidden || !currentAccount()) return;
    if (location.pathname === "/home") paint();
    if (location.pathname === "/puzzles/daily") open();
  }

  function checkRollover() {
    if (Date.now() >= refreshAt || browserDay !== utcDay()) refreshCurrentPage();
  }

  async function paint() {
    const attempt = ++cardVisit;
    const owner = currentAccount();
    const onHome = () => attempt === cardVisit && location.pathname === "/home" && owner === currentAccount();
    if (!owner || !onHome()) return;
    try {
      const progress = await request();
      if (!onHome()) return;
      scheduleRollover(progress);
      const { puzzle, solved, step } = progress;
      document.querySelector("#featured-title").textContent = puzzle?.title ?? "Daily set complete";
      button.hidden = !puzzle;
      if (!puzzle) {
        source.hidden = true;
        status.textContent = "You’ve finished every available position.";
        return;
      }
      source.hidden = !puzzle.source;
      if (puzzle.source) {
        source.href = puzzle.source;
        source.textContent = `${puzzle.white} vs. ${puzzle.black} · ${puzzle.event}`;
      }
      status.textContent = "";
      button.textContent = solved ? "Review solution" : step ? "Resume puzzle" : "Play puzzle";
      button.disabled = false;
    } catch (error) {
      if (!onHome()) return;
      scheduleRefresh(retryDelay);
      status.textContent = error.message;
      button.disabled = false;
    }
  }

  function savedPly() {
    return Math.min(session.step * 2, session.puzzle.line.length);
  }

  function isVisible(current) {
    return current === session && current?.owner === currentAccount() && location.pathname === "/puzzles/daily";
  }

  function draw() {
    const { puzzle, solved } = session;
    const moves = puzzle.line.slice(0, shown).map(move => move.uci);
    const reviewing = solved || revealed;
    const showOpening = Boolean(shown && puzzle.opening_explanation);
    opening.hidden = !showOpening;
    references.render(opening, showOpening ? puzzle.opening_explanation : "");
    grade.hidden = !shown;
    const playerPly = shown - (shown % 2 === 0 ? 1 : 0);
    const label = playerPly === 1 ? puzzle.grade : "solution";
    grade.textContent = label[0].toUpperCase() + label.slice(1);
    grade.className = "finding grade-" + label;
    grade.title = playerPly > 0 ? puzzle.line[playerPly - 1].san : "";
    solution.hidden = !reviewing;
    references.render(document.querySelector("#featured-explanation"), reviewing ? puzzle.explanation : "");
    references.render(document.querySelector("#featured-notation"), !shown ? "Starting position"
      : shown % 2 ? puzzle.line[shown - 1].san
        : puzzle.line[shown - 2].san + " · Reply " + puzzle.line[shown - 1].san);
    reveal.hidden = reviewing;
    updateNavigation(shown, reviewing ? puzzle.line.length : savedPly());
    resume.hidden = solved || (!revealed && shown === savedPly());
    document.querySelector("#featured-step").textContent = solved ? "Solved · Unrated" : revealed
      ? "Solution · Unrated" : `Move ${session.step + 1} of ${Math.ceil(puzzle.line.length / 2)} · Unrated`;
    const input = !reviewing && shown === savedPly()
      ? { legalMoves: session.legal_moves[session.step], onMove: play } : undefined;
    flip.setAttribute("aria-pressed", String(session.flipped));
    renderBoard(puzzleBoard, puzzle.fen, moves, session.flipped, "played", input);
    references.paint();
    paintMoveGrade(puzzleBoard, shown % 2 && label === "brilliant" ? label : null);
  }

  function play(uci) {
    if (!session || !isVisible(session) || revealed || session.solved || shown !== savedPly()) return;
    const current = session;
    const expected = current.puzzle.line[current.step * 2];
    if (uci !== expected?.uci) {
      playStatus.textContent = "Try another move in this continuation.";
      draw();
      return;
    }
    current.writes.push({ position: current.position, day: current.day, step: current.step, uci });
    current.step++;
    current.solved = savedPly() === current.puzzle.line.length;
    shown = savedPly();
    playStatus.textContent = current.solved ? "Daily Puzzle complete." : "Correct. Play the next move.";
    draw();
    syncProgress(current);
  }

  function mergeProgress(current, progress) {
    if (progress.step <= current.step) return;
    const follow = !revealed && current === session && shown === savedPly();
    current.step = progress.step;
    current.solved = progress.solved;
    if (follow) shown = savedPly();
    if (isVisible(current)) {
      if (current.solved) playStatus.textContent = "Daily Puzzle complete.";
      draw();
    }
  }

  async function syncProgress(current) {
    if (current.syncing || current.owner !== currentAccount() || !current.writes.length) return;
    current.syncing = true;
    if (isVisible(current)) offerRetry(null);
    try {
      while (session === current && current.owner === currentAccount() && current.writes.length) {
        const write = current.writes[0];
        const progress = await request(write);
        if (progress.step <= write.step) {
          throw new Error("Couldn’t confirm this move.");
        }
        while (current.writes[0]?.step < progress.step) current.writes.shift();
        mergeProgress(current, progress);
        if (progress.solved && current.owner === currentAccount()) refreshStreaks();
      }
      if (isVisible(current) && playStatus.textContent === syncError) {
        playStatus.textContent = current.solved ? "Daily Puzzle complete." : "Progress synced.";
      }
      if (location.pathname === "/home" && current.owner === currentAccount()) paint();
    } catch (error) {
      if (isVisible(current)) {
        if (error.status === 409) {
          open();
        } else {
          playStatus.textContent = syncError;
          offerRetry(() => syncProgress(current));
        }
      }
    } finally {
      current.syncing = false;
    }
  }

  async function open() {
    const attempt = ++visit;
    offerRetry(null);
    const owner = currentAccount();
    playStatus.textContent = owner ? "Loading Daily Puzzle…" : "Sign in to play and save your progress.";
    if (!owner) return;
    try {
      const progress = await request();
      if (attempt !== visit || owner !== currentAccount() || location.pathname !== "/puzzles/daily") return;
      scheduleRollover(progress);
      for (const node of document.querySelectorAll("#featured-play .featured-board-frame, #featured-play .live-actions, #featured-play .featured-move")) {
        node.hidden = !progress.puzzle;
      }
      if (!progress.puzzle) {
        session = undefined;
        solution.hidden = opening.hidden = true;
        document.querySelector("#featured-step").textContent = "";
        document.querySelector("#featured-play-title").textContent = "Daily set complete";
        playStatus.textContent = "You’ve finished every available position.";
        return;
      }
      if (session?.owner === owner && session.day === progress.day && session.puzzle.fen === progress.puzzle.fen) {
        while (session.writes[0]?.step < progress.step) session.writes.shift();
        mergeProgress(session, progress);
      } else {
        session = { ...progress, owner, writes: [], syncing: false, flipped: progress.puzzle.fen.split(" ")[1] === "b" };
      }
      shown = savedPly();
      revealed = false;
      document.querySelector("#featured-play-title").textContent = session.puzzle.title;
      playStatus.textContent = session.solved ? "Daily Puzzle complete."
        : session.step ? "Your turn. Play the next move." : "Find the first move of the featured line.";
      draw();
      syncProgress(session);
    } catch (error) {
      if (attempt === visit && owner === currentAccount() && location.pathname === "/puzzles/daily") {
        scheduleRefresh(retryDelay);
        playStatus.textContent = error.message;
        offerRetry(open);
      }
    }
  }

  retryButton.addEventListener("click", () => tryAgain?.());
  flip.addEventListener("click", () => {
    if (!session || !isVisible(session)) return;
    session.flipped = !session.flipped;
    draw();
  });
  button.addEventListener("click", () => openWorkspace("/puzzles/daily"));
  document.addEventListener("visibilitychange", checkRollover);
  window.addEventListener("focus", checkRollover);
  window.addEventListener("pageshow", event => { if (event.persisted) checkRollover(); });
  window.addEventListener("online", () => {
    checkRollover();
    if (session) syncProgress(session);
  });
  reveal.addEventListener("click", () => {
    if (!session || !isVisible(session)) return;
    playStatus.textContent = "Walk through the line with Previous move and Next move.";
    revealed = true;
    shown = session.puzzle.line.length;
    draw();
    revealReplay(puzzleBoard, document.querySelector("#featured-navigation"));
  });
  function navigate(offset) {
    if (!session || !isVisible(session)) return;
    const end = session.solved || revealed ? session.puzzle.line.length : savedPly();
    const target = Math.max(0, Math.min(end, shown + offset));
    if (target === shown) return;
    shown = target;
    if (!session.solved && !revealed) playStatus.textContent = shown === end
      ? "Your turn. Play the next move."
      : "Reviewing earlier moves. Use Resume puzzle to return to your turn.";
    draw();
    revealReplay(puzzleBoard, document.querySelector("#featured-navigation"));
  }
  resume.addEventListener("click", () => {
    if (!session || !isVisible(session)) return;
    revealed = false;
    shown = savedPly();
    playStatus.textContent = "Your turn. Play the next move.";
    draw();
  });
  document.addEventListener("keydown", event => {
    if (location.pathname !== "/puzzles/daily" || event.defaultPrevented || event.altKey ||
        event.ctrlKey || event.metaKey || event.shiftKey || document.querySelector("dialog[open]") ||
        event.target.closest?.("input, textarea, select, [contenteditable]")) return;
    const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -Infinity, ArrowDown: Infinity };
    if (!Object.hasOwn(offsets, event.key)) return;
    event.preventDefault();
    navigate(offsets[event.key]);
  });
  return {
    paint, open,
    cancel() {
      visit++;
      offerRetry(null);
      puzzleBoard.replaceChildren();
      solution.hidden = true;
      opening.hidden = true;
      grade.hidden = true;
      document.querySelector("#featured-play-title").textContent = "Daily Puzzle";
      document.querySelector("#featured-step").textContent = "";
      document.querySelector("#featured-notation").textContent = "";
      updateNavigation(0, 0);
      reveal.hidden = resume.hidden = true;
    },
  };
}
