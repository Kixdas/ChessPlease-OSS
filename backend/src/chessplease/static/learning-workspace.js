import { moveNavigation, revealReplay } from "./move-navigation.js";
import { paintBoardArrow, renderBoard } from "./board.js?v=course1";
import { boardSquare, connectBoardMarks, createSquareReferences } from "./board-annotations.js?v=lesson-controls-2";

const el = id => document.getElementById(id);
const dayLength = 86_400_000;
const continueDelay = 1300;

export async function request(path, body, keepalive = false) {
  const response = await fetch("/api/accounts/" + path, {
    cache: "no-store",
    keepalive,
    headers: { "Content-Type": "application/json", "X-ChessPlease-Account": "1" },
    ...(body && { method: "POST", body: JSON.stringify(body) }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const error = new Error(typeof result?.detail === "string" ? result.detail : "Couldn’t finish that request.");
    error.status = response.status;
    throw error;
  }
  return result;
}

const categories = [
  ["all", "All lessons"],
  ["beginner", "Beginner"],
  ["endgame", "Endgames"],
  ["middlegame", "Middlegames"],
  ["opening", "Opening principles"],
  ["concepts", "General concepts"],
  ["tactics", "Tactics and calculation"],
];
const stageTitles = {
  theory: "Theory",
  example: "Worked example",
  choice: "Compare two moves",
  quiz: "Check your understanding",
  practice: "Independent practice",
  conversion: "Play it to the finish",
};
let rules;
let engineModule;

function boardAt({ fen }, moves = []) {
  const board = new rules.Chess(fen);
  for (const move of moves) {
    board.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] });
  }
  return board;
}

function legalMoves(board) {
  return board.moves({ verbose: true }).map(move => move.from + move.to + (move.promotion || ""));
}

function follows(moves, line) {
  return moves.every((move, i) => move === line[i]);
}

export function lessonBranch(stage, moves, selected) {
  if (selected && follows(moves, selected.line)) return selected;
  return [stage, ...(stage.replies ?? [])].find(branch => follows(moves, branch.line));
}

export function lessonReferenceLines(steps, fen, current = []) {
  // Theory can refer to later moves in a worked example of the same position.
  const lines = new Set([current]);
  for (const step of steps) {
    if (step.fen !== fen) continue;
    if (step.line?.length) lines.add(step.line);
    for (const reply of step.replies ?? []) lines.add(reply.line);
    for (const line of step.illustrations ?? []) lines.add(line);
  }
  return [...lines];
}

function promotedSquares(board) {
  const promoted = new Set();
  for (const move of board.history({ verbose: true })) {
    const movedPromotedPiece = promoted.delete(move.from);
    promoted.delete(move.to);
    if (move.promotion || movedPromotedPiece) promoted.add(move.to);
  }
  return promoted;
}

export function conversionResult(stage, board) {
  const player = stage.fen.split(" ")[1];
  const needsPromotion = stage.goal === "promotion-mate";
  const won = board.isCheckmate() && board.turn() !== player;
  if (won) {
    if (!needsPromotion) return { finished: true };
    const promoted = promotedSquares(board);
    const [king] = board.findPiece({ type: "k", color: board.turn() });
    if (board.attackers(king, player).some(square => promoted.has(square))) return { finished: true };
    return { failure: "Give checkmate with the piece you promoted." };
  }
  if (board.isStalemate()) return { failure: "Stalemate. Leave the king a legal move until you can mate." };
  if (board.isCheckmate()) return { failure: "Your king was checkmated." };
  if (board.isDraw()) return { failure: "This position is a draw." };
  if (!board.findPiece({ type: "p", color: player }).length) {
    if (needsPromotion && ![...promotedSquares(board)].some(square => board.get(square)?.color === player)) {
      return { failure: "You have no pawn or promoted piece left." };
    }
    if (!board.board().flat().some(piece => piece?.color === player && piece.type !== "k")) {
      return { failure: "A lone king can’t give checkmate." };
    }
  }
  return {};
}

function control(text, action, pressed) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "secondary";
  button.textContent = text;
  if (pressed !== undefined) button.setAttribute("aria-pressed", String(pressed));
  button.addEventListener("click", action);
  return button;
}

export function matchCountLabel(count) {
  if (count === 0) return "";
  return count === 1 ? "1 lesson" : `${count} lessons`;
}

export function matchesLesson(lesson, text) {
  const normalize = value => value.normalize("NFD").replace(/\p{M}/gu, "")
    .toLowerCase().replace(/[’']/g, "").replace(/[-_]/g, " ");
  const group = categories.find(([id]) => id === lesson.category)?.[1] ?? "";
  const content = normalize([lesson.title, lesson.id, group].join(" "));
  return normalize(text).trim().split(/\s+/).every(word => content.includes(word));
}

export function attachPreview(card, fen, black = false) {
  const preview = document.createElement("span");
  preview.className = "board lesson-diagram";
  preview.setAttribute("aria-hidden", "true");
  card.append(preview);
  function show() {
    if (!preview.childElementCount) renderBoard(preview, fen, [], black);
    const rect = card.getBoundingClientRect();
    const size = Math.min(235, innerWidth - 32);
    preview.style.width = size + "px";
    preview.style.left = Math.max(12, Math.min(innerWidth - size - 24, rect.left)) + "px";
    preview.style.top = (rect.top > size + 20 ? rect.top - size - 8 : Math.min(innerHeight - size - 12, rect.bottom + 8)) + "px";
  }
  card.addEventListener("pointerenter", show);
  card.addEventListener("focus", show);
}

function lessonCard(lesson, why, open, warm) {
  const card = control("", () => open(lesson.id));
  card.className = "lesson-card";
  const title = document.createElement("h3");
  title.textContent = lesson.title;
  const metadata = document.createElement("p");
  metadata.className = "lesson-card-meta";
  const category = categories.find(([id]) => id === lesson.category)?.[1];
  metadata.textContent = [category, lesson.minutes && lesson.minutes + " min"].filter(Boolean).join(" · ");
  const detail = document.createElement("p");
  detail.className = "muted";
  detail.textContent = why || (lesson.step >= lesson.total ? "Completed"
    : lesson.step ? "In progress" : lesson.previous_edition ? "Expanded edition" : "");
  card.addEventListener("pointerenter", () => warm(lesson.id));
  card.addEventListener("focus", () => warm(lesson.id));
  if (lesson.preview_fen) attachPreview(card, lesson.preview_fen);
  card.append(metadata, title);
  if (detail.textContent) card.append(detail);
  return card;
}

function connectLessons(currentAccount) {
  const library = el("lesson-library");
  const reader = el("lesson-reader");
  const status = el("lesson-status");
  const feedback = el("lesson-feedback");
  const updateNavigation = moveNavigation(el("lesson-line-controls"), moveInLine, {
    backId: "lesson-line-back", nextId: "lesson-line-next",
  });
  const advance = el("lesson-continue");
  const arrowStatus = el("lesson-arrow-status");
  const gameButton = el("lesson-game");
  const stageBack = el("lesson-stage-back");
  const retry = el("lesson-save-retry");
  const replyRetry = el("lesson-reply-retry");
  const reset = el("lesson-reset");
  const hint = el("lesson-hint");
  const resume = el("lesson-resume");
  const exploreReset = el("lesson-explore-reset");
  const boardElement = el("lesson-board");
  const flip = el("lesson-flip");
  const filter = el("lesson-filter");
  const search = el("lesson-search");
  const searchCount = el("lesson-search-count");
  const clearFilters = el("lesson-clear");
  const isFlipped = () => {
    const stage = view?.fromGame || view?.stage;
    return view?.flipped ?? (stage?.perspective ?? stage?.fen.split(" ")[1]) === "b";
  };
  const marks = connectBoardMarks(boardElement, isFlipped);
  const references = createSquareReferences(boardElement, () => {
    if (!view) return;
    const { fromGame, stage, lesson, ply, exploration } = view;
    const shown = lineFor(view).slice(0, ply);
    if (fromGame) return { fen: fromGame.fen, shown, lines: fromGame.lines };
    const current = lineFor(view);
    const lines = exploration ? [current] : lessonReferenceLines(lesson.steps, stage.fen, current);
    return { fen: stage.fen, shown, lines };
  });
  const runs = new Map();
  const prefetched = new Map();
  let visit = 0;
  let timer;
  let continueTimer;
  let catalog;
  let displayedDay;
  let view;
  let browsing = "all";
  let owner;
  let dailyRequested = false;
  let opponent;

  const isLessonPage = () => location.pathname === "/lessons";
  const usable = saved => view === saved && isLessonPage() && saved.run.owner === currentAccount();
  const runKey = (account, lesson) => JSON.stringify([account, lesson]);
  const lessonPath = id => "lessons/" + encodeURIComponent(id);
  const canCompleteByReading = state => state.stage.kind === "theory" || state.stage.kind === "example";
  const done = state => state.run.step > state.index;
  const lineFor = state => state.exploration?.line ?? state.variation?.line ?? state.played;
  const canExplore = state => state.stage.kind === "example" && !state.fromGame;
  const canContinue = state => state.fromGame || canCompleteByReading(state) || done(state);
  advance.style.setProperty("--lesson-continue-delay", continueDelay + "ms");

  function courseFromUrl() {
    const id = location.hash.slice(1);
    return /^[a-z0-9-]+$/.test(id) ? id : "";
  }

  function stopReader() {
    cancelArrowAdvance();
    view = undefined;
    marks.clear();
    references.clear();
    opponent?.dispose();
    opponent = undefined;
    reader.hidden = true;
    library.hidden = !el("study").hidden;
  }

  function prefetch(id) {
    const account = currentAccount();
    if (!account || !id) return;
    const key = runKey(account, id);
    const cached = prefetched.get(key);
    if (cached && Date.now() - cached.started < 5000) return cached.request;
    if (prefetched.size >= 8) prefetched.delete(prefetched.keys().next().value);
    const job = request(lessonPath(id));
    prefetched.set(key, { request: job, started: Date.now() });
    job.catch(() => {
      if (prefetched.get(key)?.request === job) prefetched.delete(key);
    });
    return job;
  }

  function updateSaveStatus() {
    const run = view?.run;
    const sync = el("lesson-sync-status");
    const message = run?.error?.status === 409 ? "Your progress changed on another device."
      : run?.error ? "Your progress hasn’t synced yet."
        : run?.queue.length ? "" : "Progress synced to your account";
    if (sync.textContent !== message) sync.textContent = message;
    retry.hidden = !run?.error;
    retry.textContent = run?.error?.status === 409 ? "Load saved progress" : "Retry save";
  }

  function checkpoint(state, step, moves, nextStep = step, options = {}) {
    const run = state.run;
    run.step = nextStep;
    run.moves = nextStep === step ? [...moves] : [];
    run.queue.push({ step, moves: [...moves], ...options });
    updateSaveStatus();
    flush(run);
  }

  async function flush(run) {
    if (run.saving || run.error || run.owner !== currentAccount()) return;
    run.saving = true;
    try {
      while (run.queue.length && run.owner === currentAccount()) {
        const result = await request(lessonPath(run.id), { ...run.queue[0], version: run.version }, true);
        run.version = result.version;
        run.queue.shift();
        const entry = run.owner === currentAccount() && catalog?.lessons.find(item => item.id === run.id);
        if (entry) entry.step = result.step;
      }
    } catch (error) {
      run.error = error;
    } finally {
      run.saving = false;
      if (view?.run === run) {
        updateSaveStatus();
        if (run.error?.status === 409) draw();
        if (!run.error && run.leaveAfterSave) libraryBack();
      }
    }
  }

  function say(message = "", result = "") {
    feedback.textContent = message;
    feedback.dataset.result = result;
  }

  function showVariation(state, variation, ply = 0) {
    cancelArrowAdvance();
    state.exploration = undefined;
    state.hintMove = undefined;
    marks.clear();
    state.variation = variation;
    state.ply = ply;
    draw();
    revealBoard();
  }

  function updateChoices(state) {
    const choices = el("lesson-choices");
    const replies = el("lesson-replies");
    const primary = state.stage;
    const variants = primary.kind === "example" && primary.replies.length ? [primary, ...primary.replies] : [];
    if (state.controlsStage !== primary) {
      state.controlsStage = primary;
      choices.replaceChildren(...primary.choices.map(move => control(move.san, () => compare(state, move.uci))));
      el("lesson-answers").replaceChildren(...(primary.kind === "quiz"
        ? [true, false].map(answer => control(answer ? "Yes" : "No", () => answerQuiz(state, answer)))
        : []));
      let shared = 0;
      while (primary.line[shared] && variants.every(branch => branch.line[shared] === primary.line[shared])) shared++;
      replies.replaceChildren(...variants.map((branch, index) => {
        const notation = branch.san[shared];
        const black = (primary.fen.split(" ")[1] === "b") !== (shared % 2 === 1);
        const label = notation ? (black ? "…" : "") + notation : "Stop here";
        return control(index ? label : "Main line · " + label,
          () => showVariation(state, branch, Math.min(shared + 1, branch.line.length)));
      }));
    }
    [...choices.children].forEach((button, index) => {
      button.setAttribute("aria-pressed", String(state.choice === primary.choices[index].uci));
      button.disabled = state.run.error?.status === 409;
    });
    [...replies.children].forEach((button, index) => {
      button.setAttribute("aria-pressed", String(!state.exploration && state.variation === variants[index]));
    });
    [...el("lesson-answers").children].forEach((button, index) => {
      button.setAttribute("aria-pressed", String(state.choice === (index === 0)));
      button.disabled = state.run.error?.status === 409;
    });
  }

  function cancelArrowAdvance() {
    clearTimeout(continueTimer);
    if (view) view.arrowAdvance = "";
  }

  function drawContinue(state) {
    const waiting = state.arrowAdvance === "waiting";
    advance.hidden = !canContinue(state);
    advance.disabled = waiting || (!state.fromGame && state.run.error?.status === 409);
    advance.textContent = state.fromGame ? "Return to lesson"
      : state.index + 1 === state.lesson.total ? "Back to lessons"
        : state.stage.kind === "quiz" && state.index === state.lesson.total - 2 ? "Show me" : "Continue";
    advance.dataset.arrowAdvance = state.arrowAdvance || "";
    const message = state.arrowAdvance === "ready" && !advance.disabled ? "Press → again to continue." : "";
    if (arrowStatus.textContent !== message) arrowStatus.textContent = message;
  }

  function draw() {
    const state = view;
    if (!state) return;
    const { stage, variation, exploration, ply, index, lesson } = state;
    const line = lineFor(state);
    const boardMode = stage.kind === "practice" || stage.kind === "conversion";
    const atCurrent = ply === line.length && !variation;
    const locked = state.run.error?.status === 409;
    const canPlay = !state.fromGame && !done(state) && !state.waiting && !state.replyError && !locked && !state.terminal
      && ((boardMode && atCurrent) || (stage.kind === "choice" && !variation));

    const visiblePosition = state.fromGame || stage;
    const board = state.fromGame ? null : boardAt(visiblePosition, line.slice(0, ply));
    const exploring = canExplore(state);
    let targets = canPlay || exploring && !board.isGameOver() ? legalMoves(board) : [];
    if (stage.kind === "choice") targets = targets.filter(move => stage.choices.some(choice => choice.uci === move));
    const flipped = isFlipped();
    flip.setAttribute("aria-pressed", String(flipped));
    renderBoard(boardElement, visiblePosition.fen, line.slice(0, ply), flipped, "played",
      targets.length ? { legalMoves: targets, onMove: play } : undefined);
    marks.paint();
    references.paint();
    if (canPlay && atCurrent && state.hintMove) {
      const from = state.hintMove.slice(0, 2);
      const to = state.hintMove.slice(2, 4);
      paintBoardArrow(boardElement, { from, to }, flipped, "hint");
      boardSquare(boardElement, to)?.classList.add("puzzle-hint-square");
    }
    el("lesson-step").textContent = state.fromGame ? "From your games" : stage.kind === "quiz"
      ? `Position check ${index - lesson.quiz_start + 1} of 3` : stageTitles[stage.kind];
    el("lesson-stage-count").textContent = `Step ${index + 1} of ${lesson.total}` + (state.run.step >= lesson.total ? " · Complete" : "");
    el("lesson-stage-progress").max = lesson.total;
    el("lesson-stage-progress").value = index + 1;
    const intro = !state.fromGame && stage.kind === "theory" && index === 0;
    const checklist = intro && state.conditions;
    el("lesson-tabs").hidden = !intro || !lesson.conditions?.length;
    el("lesson-step").hidden = !el("lesson-tabs").hidden;
    el("lesson-checklist").setAttribute("aria-pressed", String(Boolean(checklist)));
    el("lesson-read").setAttribute("aria-pressed", String(!checklist));
    el("lesson-conditions").hidden = !checklist;
    references.render(el("lesson-theory"), intro && !checklist ? lesson.theory : "");
    references.render(el("lesson-prompt"), checklist ? "" : visiblePosition.prompt);
    el("lesson-prompt").hidden = Boolean(checklist);

    const notation = (variation && !exploration ? variation.san : board.history()).slice(0, ply);
    references.render(el("lesson-notation"), notation.join(" "));
    const explanation = state.choiceExplanation ?? (
      state.fromGame || (stage.kind === "example" && ply > 0) ? variation?.explanation
        : (done(state) && stage.kind !== "quiz") || stage.kind === "theory" ? stage.explanation : ""
    );
    references.render(el("lesson-explanation"), !exploration ? explanation || "" : "");
    el("lesson-explanation").hidden = !explanation || Boolean(exploration || checklist);
    const reviewingExercise = !state.fromGame && boardMode && !done(state) && !atCurrent;
    const guidance = reviewingExercise ? "Resume the position to play your next move."
      : canPlay && boardMode ? stage.guidance?.[state.played.at(-1)] || "" : "";
    references.render(el("lesson-guidance"), guidance);
    el("lesson-guidance").hidden = !guidance;
    el("lesson-line-controls").hidden = !line.length;
    updateNavigation(ply, line.length);
    stageBack.disabled = index === 0;
    drawContinue(state);
    const turn = targets.length ? board.turn() === "b" ? "Black to move" : "White to move" : "";
    el("lesson-turn").textContent = exploration ? ["Exploring", turn].filter(Boolean).join(" · ") : turn;
    el("lesson-choices-panel").hidden = stage.kind !== "choice" || Boolean(state.fromGame);
    el("lesson-answers").hidden = stage.kind !== "quiz" || Boolean(state.fromGame);
    el("lesson-replies-panel").hidden = stage.kind !== "example" || !stage.replies?.length || Boolean(state.fromGame);
    reset.hidden = state.fromGame || !boardMode || done(state) || !state.played.length;
    reset.disabled = state.waiting || locked;
    hint.hidden = state.fromGame || !canPlay || !boardMode;
    resume.hidden = !reviewingExercise;
    exploreReset.hidden = !exploration;
    replyRetry.hidden = !state.replyError;
    updateChoices(state);
    updateSaveStatus();
  }

  function revealBoard() {
    if (matchMedia("(pointer: coarse), (max-width: 660px)").matches) {
      const controls = el("lesson-line-controls");
      revealReplay(boardElement, controls.hidden ? boardElement : controls);
    }
  }

  function showStage(index, { position, restart = false } = {}) {
    const state = view;
    while (index === state.run.step && state.lesson.steps[index]?.already_solved) {
      checkpoint(state, index, [], index + 1, { skip_solved: true });
      index++;
      if (index === state.lesson.total) {
        state.run.leaveAfterSave = true;
        say("You’ve already solved this position. Saving lesson completion…");
        return;
      }
    }
    const changingStep = state.stage && state.index !== index;
    cancelArrowAdvance();
    if (changingStep) {
      state.visited.set(state.index, {
        played: state.played,
        variation: state.fromGame ? state.fromGame.variation : state.variation,
        choice: state.choice,
        choiceExplanation: state.choiceExplanation,
      });
    }
    const saved = restart ? undefined : state.visited.get(index);
    if (state.stage?.fen !== state.lesson.steps[index].fen || state.fromGame) state.flipped = undefined;
    state.index = index;
    state.stage = state.lesson.steps[index];
    state.conditions = false;
    state.misses = 0;
    state.waiting = state.terminal = state.replyError = false;
    state.fromGame = undefined;
    state.exploration = undefined;
    state.hintMove = undefined;
    marks.clear();
    references.clear();
    state.choice = saved?.choice;
    state.choiceExplanation = saved?.choiceExplanation;
    state.variation = saved?.variation;
    state.played = state.run.step === index ? [...state.run.moves] : [...(saved?.played ?? [])];
    if (state.stage.kind === "practice" && !done(state) && state.played.length % 2 === 1) {
      const reply = lessonBranch(state.stage, state.played)?.line[state.played.length];
      if (reply) {
        state.played.push(reply);
        checkpoint(state, index, state.played);
      }
    }
    if (!saved && (state.stage.kind === "theory" || state.stage.kind === "example" ||
        (done(state) && !state.played.length))) {
      state.variation = state.stage;
    }
    const start = position === "first" || (position !== "last" && state.variation && state.stage.kind !== "theory");
    state.ply = start ? 0 : lineFor(state).length;
    gameButton.setAttribute("aria-pressed", "false");
    gameButton.textContent = "See a position from your games";
    say();
    draw();
    if (changingStep) revealBoard();
    if (state.stage.kind === "conversion" && !done(state)) {
      const board = boardAt(state.stage, state.played);
      const { failure } = conversionResult(state.stage, board);
      if (failure && state.played.length) restartPosition(state, failure);
      else if (board.turn() !== state.stage.fen.split(" ")[1]) reply(state);
      else warmConversion(state, state.stage, state.played);
    }
  }

  async function open(id, fresh = false) {
    const account = currentAccount();
    if (!account || !isLessonPage()) return;
    const tag = ++visit;
    const key = runKey(account, id);
    status.textContent = "Opening lesson…";
    try {
      const job = fresh ? request(lessonPath(id)) : prefetch(id);
      const [lesson, chess] = await Promise.all([job, import("./chess-rules-1.4.0.js")]);
      if (tag !== visit || !isLessonPage() || account !== currentAccount()) return;
      rules = chess;
      prefetched.delete(key);
      let run = runs.get(key);
      if (!run?.queue.length) {
        run = { id, owner: account, step: lesson.step, moves: lesson.moves || [], version: lesson.version, queue: [] };
        runs.set(key, run);
      }
      stopReader();
      view = { lesson, run, visited: new Map() };
      library.hidden = true;
      reader.hidden = false;
      document.dispatchEvent(new Event("lesson-opened"));
      if (courseFromUrl() !== id) history.replaceState(null, "", "/lessons#" + id);
      status.textContent = "";
      el("lesson-title").textContent = lesson.title;
      el("lesson-conditions").replaceChildren(...(lesson.conditions || []).map(condition => {
        const item = document.createElement("li");
        references.render(item, condition);
        return item;
      }));
      gameButton.hidden = !catalog?.recommended.find(item => item.id === id)?.example;
      showStage(run.step < lesson.total ? run.step : 0);
      if (run.step < lesson.total) {
        const conversion = lesson.steps.find((step, index) => index > view.index && step.kind === "conversion");
        if (conversion) warmConversion(view, conversion, []);
      }
      el("lesson-back").focus();
    } catch (error) {
      if (tag === visit && account === currentAccount() && isLessonPage()) status.textContent = error.message;
    }
  }

  function compare(state, uci) {
    if (!usable(state) || state.fromGame || state.run.error?.status === 409) return;
    const { stage } = state;
    const selected = stage.choices.find(choice => choice.uci === uci);
    if (!selected) return;
    state.choice = uci;
    state.choiceExplanation = selected.explanation;
    const correct = uci === stage.line[0];
    if (!correct && !done(state) && !stage.replies?.length) {
      state.variation = undefined;
      state.ply = 0;
      say("Try the other move on the board.", "incorrect");
      draw();
      return;
    }
    if (correct && !done(state)) checkpoint(state, state.index, [uci], state.index + 1);
    const line = correct ? stage : stage.replies?.find(candidate => candidate.line[0] === uci);
    say(correct ? "Right idea. Step through the reply before continuing."
      : done(state) ? "Compare this line with the recommended move." : "Look at the reply, then try the other move.",
    correct ? "correct" : "incorrect");
    showVariation(state, line || { line: [uci], san: [selected.san] }, 1);
  }

  function answerQuiz(state, answer) {
    if (!usable(state) || state.fromGame || state.run.error?.status === 409) return;
    const correct = answer === state.stage.answer;
    state.choice = answer;
    state.choiceExplanation = state.stage.explanation;
    if (correct && !done(state)) checkpoint(state, state.index, [], state.index + 1, { answer });
    say(correct ? "Correct." : state.stage.answer ? "Yes, this can work. Try again." : "No, the defense holds. Try again.",
      correct ? "correct" : "incorrect");
    draw();
  }

  function play(uci) {
    const state = view;
    if (!state || !usable(state)) return;
    if (canExplore(state)) {
      const line = [...lineFor(state).slice(0, state.ply), uci];
      const branch = lessonBranch(state.stage, line, state.variation);
      if (branch) return showVariation(state, branch, line.length);
      cancelArrowAdvance();
      state.exploration = { line, start: Math.min(state.exploration?.start ?? state.ply, state.ply) };
      state.ply = line.length;
      draw();
      return;
    }
    if (state.waiting || state.fromGame || done(state) ||
        state.terminal || state.run.error?.status === 409 || state.ply !== state.played.length) return;
    const { stage, played, index } = state;
    if (stage.kind === "choice") return compare(state, uci);
    state.hintMove = undefined;
    if (stage.kind === "practice") {
      const lineToPlay = lessonBranch(stage, [...played, uci]);
      if (!lineToPlay) {
        const final = index === state.lesson.total - 1;
        if (final && ++state.misses >= 2) return restartPosition(state, "Both moves missed the plan.");
        say(final ? "Try again or use Hint. A second miss restarts this position."
          : "That move misses the plan. Try again or use Hint.", "incorrect");
        draw();
        return;
      }
      state.misses = 0;
      const line = lineToPlay.line.slice(0, played.length + 2);
      const finished = line.length === lineToPlay.line.length;
      state.played = line;
      state.ply = line.length;
      state.choiceExplanation = finished ? lineToPlay.explanation : undefined;
      checkpoint(state, index, line, finished ? index + 1 : index);
      say(finished ? "Well played. You completed the line." : "Good move. Work out your next move against the reply.", "correct");
      draw();
      return;
    }
    if (stage.kind !== "conversion") return;
    const board = boardAt(stage, [...played, uci]);
    state.played.push(uci);
    state.ply = state.played.length;
    if (saveConversion(state, board)) reply(state);
  }

  function restartPosition(state, reason = "") {
    if (!usable(state) || state.waiting || done(state) || state.run.error?.status === 409) return;
    checkpoint(state, state.index, [], state.index, { reset: true });
    showStage(state.index, { restart: true });
    if (reason) say(reason + " Position restarted.", "incorrect");
  }

  function saveConversion(state, board, evaluation) {
    const { finished, failure } = conversionResult(state.stage, board);
    if (failure) return restartPosition(state, failure);
    if (!finished && state.played.length >= 240) return restartPosition(state, "Move limit reached.");
    // An off-script win still counts. Only restart for a poor engine outlook
    // after consecutive replies, allowing the learner a chance to recover.
    if (evaluation) {
      const slipping = evaluation.kind === "mate" ? evaluation.score > 0
        : evaluation.depth >= 14 && evaluation.score >= -15;
      state.misses = slipping ? state.misses + 1 : 0;
      if (state.misses >= 2) return restartPosition(state, "Stockfish still sees no clear win.");
      if (slipping) say("Stockfish sees no clear win. Find a way back now or this position will restart.", "incorrect");
    }
    state.terminal = Boolean(finished);
    if (finished) say("Checkmate. You finished the exercise.", "correct");
    checkpoint(state, state.index, state.played, finished ? state.index + 1 : state.index);
    draw();
    return !finished;
  }

  async function getOpponent(state) {
    engineModule ??= import("./browser-stockfish.js?v=lesson-controls-2");
    const { createLessonOpponent } = await engineModule;
    if (!usable(state)) return null;
    return opponent ??= createLessonOpponent();
  }

  function warmConversion(state, stage, moves) {
    getOpponent(state).then(engine => {
      const board = boardAt(stage, moves);
      if (!engine || board.isGameOver()) return;
      return engine.prepare({ fen: stage.fen, moves: [...moves] }, legalMoves(board));
    }).catch(() => {});  // Speculative work must not block a lesson.
  }

  async function reply(state) {
    const { stage, played } = state;
    const current = () => usable(state) && state.played === played;
    state.waiting = true;
    state.replyError = false;
    say();
    draw();
    try {
      const matchesLesson = follows(state.played, stage.line);
      const scripted = matchesLesson && stage.line[state.played.length];
      let move = scripted;
      let evaluation;
      if (!move) {
        const engine = await getOpponent(state);
        if (!engine || !current()) return;
        say("Stockfish is finding a reply…");
        evaluation = await engine.reply({ fen: stage.fen, moves: [...played] });
        move = evaluation.move;
      }
      if (!current()) return;
      const board = boardAt(stage, [...played, move]);
      if (state.ply === played.length) state.ply++;
      played.push(move);
      state.waiting = false;
      say();
      if (saveConversion(state, board, evaluation)) warmConversion(state, stage, state.played);
    } catch {
      if (!current()) return;
      state.waiting = false;
      state.replyError = true;
      say("The opponent’s reply couldn’t load. Try it again.", "incorrect");
      draw();
    }
  }

  function updatedEntry(item) {
    const run = runs.get(runKey(currentAccount(), item.id));
    return run?.queue.length ? { ...item, step: run.step } : item;
  }

  function drawPersonal() {
    const entries = new Map(catalog.lessons.map(item => [item.id, updatedEntry(item)]));
    el("lesson-week").textContent = catalog.recommended.length
      ? "From your Stats report · Week of " + catalog.week
      : catalog.personalStatus;
    const suggested = catalog.recommended.filter(item => entries.has(item.id));
    const included = new Set(suggested.map(item => item.id));
    el("lesson-recommendations").replaceChildren(...suggested.map(item =>
      lessonCard(entries.get(item.id), `This theme came up in ${item.games} of your reviewed games.`, open, prefetch)));
    el("lesson-progress-list").replaceChildren(...[...entries.values()]
      .filter(item => item.step > 0 && item.step < item.total && !included.has(item.id))
      .map(item => lessonCard(item, "In progress", open, prefetch)));
    if (view) gameButton.hidden = !suggested.find(item => item.id === view.lesson.id)?.example;
  }

  function drawResults() {
    if (!catalog?.lessons) return;
    const query = search.value.trim();
    clearFilters.hidden = !query && browsing === "all" && filter.value === "all";
    const filtered = catalog.lessons.map(updatedEntry).filter(item =>
      (browsing === "all" || item.category === browsing) &&
      (filter.value === "all" || (item.step >= item.total) === (filter.value === "complete")) &&
      (!query || matchesLesson(item, query)));
    el("lesson-filter-empty").hidden = filtered.length > 0;
    const countText = matchCountLabel(filtered.length);
    if (searchCount.textContent !== countText) searchCount.textContent = countText;
    searchCount.hidden = !countText;
    el("lesson-cards").replaceChildren(...filtered.map(item => lessonCard(item, "", open, prefetch)));
  }

  function drawLibrary() {
    const entries = catalog.lessons.map(updatedEntry);
    const daily = entries.find(item => item.id === catalog.daily);
    el("home-lesson-title").textContent = daily?.title ?? "All lessons complete";
    el("lesson-daily").hidden = !daily;
    if (daily) {
      el("lesson-daily-title").textContent = daily.title;
      el("lesson-daily-meta").textContent = daily.minutes + " min";
      const hero = el("lesson-daily");
      hero.querySelector(".lesson-diagram")?.remove();
      if (daily.preview_fen) attachPreview(hero, daily.preview_fen);
    }
    if (!el("lesson-categories").childElementCount) {
      el("lesson-categories").replaceChildren(...categories.map(([id, label]) =>
        control(label, () => { browsing = id; drawLibrary(); })));
    }
    [...el("lesson-categories").children].forEach((button, i) =>
      button.setAttribute("aria-pressed", String(categories[i][0] === browsing)));
    drawResults();
    drawPersonal();
    for (const id of ["lesson-personal", "lesson-collection"]) el(id).hidden = false;
  }

  async function load({ preserve = false } = {}) {
    clearTimeout(timer);
    const nextOwner = currentAccount();
    if (owner !== nextOwner) {
      search.value = "";
      filter.value = browsing = "all";
      runs.clear();
      prefetched.clear();
      catalog = undefined;
      displayedDay = undefined;
      owner = nextOwner;
    }
    const path = location.pathname;
    if (!preserve || path !== "/lessons") stopReader();
    const tag = ++visit;
    if (path !== "/home" && path !== "/lessons") return;
    timer = setTimeout(() => load({ preserve: true }), dayLength - Date.now() % dayLength + 100);
    if (!nextOwner) {
      for (const id of ["lesson-daily", "lesson-personal", "lesson-collection"]) el(id).hidden = true;
      status.textContent = "Sign in to open lessons and save your progress.";
      return;
    }
    if (path === "/lessons") {
      import("./chess-rules-1.4.0.js").catch(() => {});
      if (courseFromUrl() && !preserve) prefetch(courseFromUrl());
      if (catalog?.lessons) drawLibrary();
      else if (!view) status.textContent = "Opening lesson library…";
    }
    try {
      const data = await request(path === "/home" ? "lessons?daily_only=true" : "lessons?include_personal=false");
      if (tag !== visit || nextOwner !== currentAccount() || location.pathname !== path) return;
      displayedDay = data.day;
      if (path === "/home") {
        el("home-lesson-title").textContent = data.title;
        return;
      }
      data.personalStatus = "Finding lessons from your stats…";
      if (catalog?.week === data.week) data.recommended = catalog.recommended;
      catalog = data;
      status.textContent = "";
      drawLibrary();
      if (!view && (!preserve || dailyRequested)) {
        const course = courseFromUrl();
        const id = dailyRequested ? data.daily : course;
        dailyRequested = false;
        if (id) open(id);
        else prefetch(data.daily);
      }
      try {
        const personal = await request("lessons/recommendations");
        if (nextOwner !== currentAccount() || !isLessonPage() || catalog !== data || data.week !== personal.week) return;
        data.recommended = personal.recommended;
        data.personalStatus = "Build or update your Stats report for recommendations based on your games.";
      } catch {
        if (nextOwner !== currentAccount() || !isLessonPage() || catalog !== data) return;
        data.personalStatus = "Recommendations couldn’t load.";
      }
      drawPersonal();
    } catch (error) {
      if (tag === visit && nextOwner === currentAccount() && isLessonPage() && !view) status.textContent = error.message;
    }
  }

  function libraryBack() {
    history.replaceState(null, "", "/lessons");
    load();
    document.dispatchEvent(new Event("lesson-closed"));
  }

  function returnFromGame(state) {
    const { variation, ply, flipped } = state.fromGame;
    state.flipped = flipped;
    state.fromGame = undefined;
    gameButton.setAttribute("aria-pressed", "false");
    gameButton.textContent = "See a position from your games";
    say();
    showVariation(state, variation, ply);
  }

  function continueLesson(position) {
    const state = view;
    if (!state || advance.hidden || advance.disabled) return;
    if (state.fromGame) return returnFromGame(state);
    if (!done(state) && canCompleteByReading(state)) checkpoint(state, state.index, [], state.index + 1);
    if (!done(state)) return;
    if (state.index + 1 === state.lesson.total) libraryBack();
    else showStage(state.index + 1, { position });
  }

  function moveInLine(direction) {
    if (!view) return false;
    const target = view.ply + direction;
    if (target < 0 || target > lineFor(view).length) return false;
    cancelArrowAdvance();
    view.ply = target;
    draw();
    revealBoard();
    return true;
  }

  function continueWithArrow(state) {
    if (advance.hidden || advance.disabled) return;
    if (state.arrowAdvance === "ready") {
      continueLesson("first");
      return;
    }
    state.arrowAdvance = "waiting";
    drawContinue(state);
    continueTimer = setTimeout(() => {
      if (!usable(state) || state.arrowAdvance !== "waiting") return;
      state.arrowAdvance = "ready";
      drawContinue(state);
    }, continueDelay);
  }

  el("lesson-daily").addEventListener("click", () => { if (catalog?.daily) open(catalog.daily); });
  el("lesson-back").addEventListener("click", libraryBack);
  filter.addEventListener("change", drawResults);
  search.addEventListener("input", drawResults);
  clearFilters.addEventListener("click", () => {
    search.value = "";
    filter.value = browsing = "all";
    drawLibrary();
    search.focus({ preventScroll: true });
  });
  flip.addEventListener("click", () => {
    if (!view) return;
    view.flipped = !isFlipped();
    draw();
  });
  el("lesson-tabs").addEventListener("click", event => {
    if (!view || !event.target.closest("button")) return;
    view.conditions = event.target.id === "lesson-checklist";
    references.clear();
    draw();
  });
  stageBack.addEventListener("click", () => { if (view?.index > 0) showStage(view.index - 1, { position: "last" }); });
  advance.addEventListener("click", () => continueLesson());
  resume.addEventListener("click", () => {
    if (view) moveInLine(view.played.length - view.ply);
  });
  exploreReset.addEventListener("click", () => {
    if (view?.exploration) showVariation(view, view.variation, view.exploration.start);
  });
  retry.addEventListener("click", () => {
    const run = view?.run;
    if (!run?.error) return;
    if (run.error.status === 409) {
      const key = runKey(run.owner, run.id);
      runs.delete(key);
      prefetched.delete(key);
      open(run.id, true);
    } else {
      run.error = undefined;
      updateSaveStatus();
      flush(run);
    }
  });
  replyRetry.addEventListener("click", () => { if (view?.replyError && !view.waiting && view.run.error?.status !== 409) reply(view); });
  reset.addEventListener("click", () => { if (view) restartPosition(view); });
  hint.addEventListener("click", async () => {
    const state = view;
    if (!state || hint.hidden) return;
    const { stage, index } = state;
    const played = [...state.played];
    const branch = [stage, ...stage.replies].find(item => follows(played, item.line) && item.san[played.length]);
    if (branch) {
      state.hintMove = branch.line[played.length];
      draw();
      if (!state.misses) say();
      return;
    }
    const current = () => usable(state) && state.index === index && !hint.hidden &&
      played.join(" ") === state.played.join(" ");
    try {
      const engine = await getOpponent(state);
      if (!engine) return;
      const { move } = await engine.reply({ fen: stage.fen, moves: played });
      if (current()) {
        boardAt(stage, [...played, move]);
        state.hintMove = move;
        draw();
        if (!state.misses) say();
      }
    } catch {
      if (current()) say("The hint couldn’t load. Try again.", "incorrect");
    }
  });
  gameButton.addEventListener("click", () => {
    if (!view || view.waiting) return;
    if (view.fromGame) return returnFromGame(view);
    const example = catalog?.recommended.find(item => item.id === view.lesson.id)?.example;
    if (!example) return;
    view.fromGame = {
      fen: example.fen,
      lines: [[example.played_uci], [example.best_uci]],
      flipped: view.flipped,
      prompt: `You played ${example.played}. Your review suggested ${example.best}.`,
      variation: view.variation,
      ply: view.exploration?.start ?? view.ply,
    };
    view.flipped = undefined;
    gameButton.setAttribute("aria-pressed", "true");
    gameButton.textContent = "Return to the lesson";
    say();
    showVariation(view, { line: [example.best_uci], san: [example.best] });
  });
  document.addEventListener("keydown", event => {
    if (!view || !usable(view) || reader.hidden || event.defaultPrevented || event.altKey || event.ctrlKey ||
        event.metaKey || event.shiftKey || document.querySelector("dialog[open]") ||
        event.target.closest?.("input, textarea, select, [contenteditable]")) return;
    const direction = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (!direction) return;
    event.preventDefault();
    if (moveInLine(direction) || event.repeat) return;
    if (direction > 0) {
      continueWithArrow(view);
    } else if (view.index > 0) {
      showStage(view.index - 1, { position: "last" });
    } else if (view.fromGame) {
      returnFromGame(view);
    } else {
      cancelArrowAdvance();
      drawContinue(view);
    }
  });
  window.addEventListener("hashchange", () => {
    if (!isLessonPage() || !owner) return;
    const id = courseFromUrl();
    if (id && id !== view?.lesson.id) open(id);
    else if (!id && view) libraryBack();
  });
  document.addEventListener("click", event => {
    if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey &&
        event.target.closest("[data-daily-lesson]")) dailyRequested = true;
  }, true);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && displayedDay !== new Date().toISOString().slice(0, 10)) load({ preserve: true });
  });
  return load;
}

function connectFeed(currentAccount) {
  const form = el("feed-composer");
  const submit = form.querySelector("button[type=submit]");
  const posts = el("feed-posts");
  const more = el("feed-more");
  const status = el("feed-status");
  let visit = 0;
  let cursor;

  async function load(before) {
    const opened = ++visit;
    if (location.pathname !== "/feed") return;
    const owner = currentAccount();
    const current = () => opened === visit && owner === currentAccount() && location.pathname === "/feed";
    more.hidden = true;
    if (!before) {
      posts.replaceChildren();
      form.hidden = true;
    }
    status.textContent = "Loading announcements…";
    try {
      const result = await request("feed" + (before ? "?before=" + encodeURIComponent(before) : ""));
      if (!current()) return;
      form.hidden = !result.can_publish;
      cursor = result.before;
      for (const post of result.posts) {
        const article = document.createElement("article");
        article.className = "feed-post";
        const title = document.createElement("h2");
        title.textContent = post.title;
        const time = document.createElement("time");
        const date = new Date(post.created_at * 1000);
        time.dateTime = date.toISOString();
        time.textContent = "ChessPlease · " + date.toLocaleDateString(undefined, { dateStyle: "medium" });
        const body = document.createElement("p");
        body.textContent = post.body;
        article.append(title, time, body);
        posts.append(article);
      }
      status.textContent = posts.childElementCount ? "" : "No announcements yet.";
      more.hidden = cursor === null;
    } catch (error) {
      if (current()) status.textContent = error.message;
    }
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const owner = currentAccount();
    submit.disabled = true;
    status.textContent = "";
    try {
      await request("feed", Object.fromEntries(new FormData(form)));
      if (owner !== currentAccount() || location.pathname !== "/feed") return;
      form.reset();
      await load();
    } catch (error) {
      if (owner === currentAccount() && location.pathname === "/feed") status.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });
  more.addEventListener("click", () => load(cursor));
  return () => load();
}

export function connectLearningWorkspace(currentAccount) {
  const lessons = connectLessons(currentAccount);
  const feed = connectFeed(currentAccount);
  const update = () => { lessons(); feed(); };
  document.addEventListener("chessplease-workspace", update);
  document.addEventListener("chessplease-account", update);
  update();
}
