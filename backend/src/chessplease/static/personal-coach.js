import { bindReplayKeys, moveNavigation, revealReplay } from "./move-navigation.js";
import { renderBoard } from "./board.js?v=course1";
import { createSquareReferences } from "./board-annotations.js?v=lesson-controls-2";

const modeNames = {
  ultrabullet: "Ultra Bullet", bullet: "Bullet", blitz: "Blitz",
  rapid: "Rapid", classical: "Classical", daily: "Daily",
};

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function workspaceLink(path, text, secondary = false) {
  const link = element("a", text, secondary ? "button secondary" : "button");
  link.href = path;
  link.dataset.workspace = "";
  return link;
}

function gameExample(example, initial = 0, flipped = example.fen.split(" ")[1] === "b") {
  const content = element("div", "", "personal-coach-example");
  const board = element("div", "", "board personal-coach-board");
  let shown = [];
  const references = createSquareReferences(board, () => ({
    fen: example.fen, shown, chess960: example.chess960,
    lines: [shown, ...(example.lines ?? []), ...options.map(option => option.line)],
  }));
  const controls = element("div", "", "personal-coach-compare");
  const note = element("p", "", "personal-coach-game-note");
  note.setAttribute("aria-live", "polite");
  const options = [
    { text: "Before your move", line: [] },
    { text: "You played " + example.played, line: [example.played_uci], note: example.played_note },
    { text: "Suggested " + example.best, line: [example.best_uci], note: example.best_note },
  ];
  if (example.reply && example.reply_uci) options.push({
    text: "Reply " + example.reply, line: [example.played_uci, example.reply_uci], note: example.reply_note,
  });
  const buttons = options.map(({ text }) => {
    const button = element("button", text, "secondary");
    button.type = "button";
    return button;
  });
  const flip = element("button", "Flip board", "secondary");
  flip.type = "button";
  const frame = element("div");
  const nav = element("div");
  const caption = element("p", "", "muted");
  caption.setAttribute("aria-live", "polite");
  frame.append(board, nav, caption);
  // Original and suggested moves are separate branches, never consecutive moves.
  const lines = example.lines ?? [options[3]?.line ?? options[1].line, options[2].line];
  let branch = initial === 2 ? 1 : 0;
  let ply = initial ? 1 : 0;
  const updateNavigation = moveNavigation(nav, step);

  function display() {
    const line = lines[branch];
    shown = line.slice(0, ply);
    const index = !ply ? 0 : branch ? 2 : ply === 1 ? 1 : 3;
    const option = options[index];
    flip.setAttribute("aria-pressed", String(flipped));
    for (const [i, button] of buttons.entries()) {
      button.setAttribute("aria-pressed", String(index === i && options[i].line.length === ply));
    }
    renderBoard(board, example.fen, shown, flipped, branch ? "best" : "played");
    updateNavigation(ply, line.length);
    const san = example.line_san?.[branch]?.[ply - 1];
    caption.textContent = (branch ? "Suggested line" : "Original line") + " · " +
      (ply ? (san || shown.at(-1)) + " · " + ply + " / " + line.length : "Start");
    const explanation = option?.line.length === ply ? option.note : "";
    note.hidden = !explanation;
    references.render(note, explanation || "");
    references.paint();
  }

  function step(offset) {
    ply = Math.min(lines[branch].length, Math.max(0, ply + offset));
    display();
    revealReplay(board, nav);
  }
  for (const [index, button] of buttons.entries()) button.addEventListener("click", () => {
    if (index) branch = index === 2 ? 1 : 0;
    ply = options[index].line.length;
    display();
    revealReplay(board, nav);
  });
  bindReplayKeys(content, step);
  flip.addEventListener("click", () => {
    flipped = !flipped;
    display();
  });
  controls.append(...buttons, flip, note);
  content.append(frame, controls);
  display();
  return content;
}

function practiceSet(drills, progress) {
  const container = element("section", "", "personal-coach-drill");
  let index = 0;
  let solved = 0;
  let flipped;

  function showPosition() {
    const example = drills[index];
    const black = example.fen.split(" ")[1] === "b";
    flipped = black;
    const heading = element("h3", `Position ${index + 1} of ${drills.length} · ${black ? "Black" : "White"} to move`);
    const board = element("div", "", "board personal-coach-board");
    const prompt = element("p", "Find the move suggested in your game review.");
    prompt.setAttribute("role", "status");
    const controls = element("div", "", "personal-coach-compare");
    const panel = element("div", "", "personal-coach-example");
    let attempted = false;
    let finished = false;

    function button(label, action) {
      const node = element("button", label, "secondary");
      node.type = "button";
      node.onclick = action;
      return node;
    }

    function play(uci) {
      if (finished) return;
      if (uci !== example.best_uci) {
        attempted = true;
        prompt.textContent = uci === example.played_uci
          ? "That’s your original move. " + example.played_note + " Try another move."
          : "That’s legal. The report suggests a different move. Try again or reveal it.";
        paint();
        board.querySelector('[data-square="' + uci.slice(0, 2) + '"]')?.focus({ preventScroll: true });
        return;
      }
      finish(true);
    }

    function paint() {
      renderBoard(board, example.fen, [], flipped, "played", {
        legalMoves: example.legal_moves,
        onMove: play,
      });
    }

    function finish(found) {
      finished = true;
      if (found) progress.complete(example.fen, example.chess960);
      if (found && !attempted) solved++;
      const result = found ? "You found it! " : "The review suggests ";
      const feedback = element("p", result + example.best + ".");
      feedback.setAttribute("role", "status");
      const review = gameExample(example, 2, flipped);
      container.replaceChildren(heading, feedback, review);
      if (index + 1 < drills.length) {
        const next = button("Next position →", () => {
          index++;
          showPosition();
        });
        container.append(next);
        next.focus({ preventScroll: true });
      } else {
        const score = element("p", `Session complete · ${solved} of ${drills.length} on the first try`);
        container.append(score, workspaceLink("/puzzles", "More puzzles"));
      }
    }

    controls.append(heading, prompt, button("Hint", () => {
      attempted = true;
      const origin = example.best_uci.slice(0, 2);
      board.querySelector('[data-square="' + origin + '"]').classList.add("puzzle-hint-square");
      prompt.textContent = "Look for a move from " + origin + ".";
    }), button("Flip board", () => {
      flipped = !flipped;
      paint();
    }), button("Reveal move", () => finish(false)));
    panel.append(board, controls);
    container.replaceChildren(panel);
    paint();
    panel.scrollIntoView({ block: "nearest" });
    board.querySelector(".square-playable")?.focus({ preventScroll: true });
  }

  const start = element("button", "Practice " + drills.length + (drills.length === 1 ? " position" : " positions") + " from your games");
  start.type = "button";
  start.onclick = showPosition;
  container.append(start);
  return container;
}

function priorityCard(focus, games, index, progress) {
  const article = element("article", "", "personal-coach-priority");
  if (index === 0) article.classList.add("personal-coach-featured");
  const heading = element("h2", focus.title);
  const count = element("p", `Seen in ${focus.games} of ${games} reviewed ${games === 1 ? "game" : "games"}`, "muted");
  const habit = element("p", focus.habit, "personal-coach-habit");
  const assignment = element("p", focus.assignment);
  const actions = element("div", "", "personal-coach-actions");
  if (focus.lesson) {
    const path = "/lessons#" + encodeURIComponent(focus.lesson.id);
    actions.append(workspaceLink(path, focus.lesson.title));
  }
  actions.append(workspaceLink("/puzzles", "Practice missed moves", Boolean(focus.lesson)));
  if (index === 0) article.append(element("p", "Start here", "featured-label"));
  article.append(heading, count, habit, assignment, actions);
  const drills = focus.drills?.filter(drill => !progress.pending(drill.fen));
  if (drills?.length) article.append(practiceSet(drills, progress));
  if (focus.example) {
    const details = element("details", "", "personal-coach-position");
    details.append(element("summary", "Review a position from your games"));
    details.addEventListener("toggle", () => {
      if (details.open && !details.querySelector(".board")) details.append(gameExample(focus.example));
    });
    article.append(details);
  }
  return article;
}

export function connectPersonalCoach(currentAccount, progress) {
  const status = document.getElementById("personal-coach-status");
  const plan = document.getElementById("personal-coach-plan");
  let request;

  async function open() {
    request?.abort();
    if (location.pathname !== "/coach") return;
    plan.replaceChildren();
    if (!currentAccount()) {
      status.textContent = "Sign in to see a plan based on your games.";
      return;
    }
    request = new AbortController();
    const { signal } = request;
    status.textContent = "Reading your latest Stats report…";
    try {
      await progress.ready;
      await progress.syncSolutions();
      const response = await fetch("/api/accounts/personal-coach", {
        headers: { "X-ChessPlease-Account": "1" },
        cache: "no-store",
        signal,
      });
      const data = await response.json();
      if (signal.aborted || location.pathname !== "/coach") return;
      if (response.status === 409 || response.ok && !data.games) {
        status.textContent = "Start with a Stats report. Your coach will use those games to choose what to practice.";
        plan.append(workspaceLink("/stats", "Go to Stats"), workspaceLink("/settings", "Account settings", true));
        return;
      }
      if (!response.ok) throw new Error(data.detail || "Couldn’t load your coaching plan.");
      const mode = modeNames[data.mode];
      const sample = data.games + (data.games === 1 ? " reviewed game" : " reviewed games");
      status.textContent = mode ? mode + " · " + sample : sample;
      if (data.reviewed_at) {
        const date = new Date(data.reviewed_at);
        status.textContent += " · Stats report from " + date.toLocaleDateString(undefined, { dateStyle: "medium" });
      }
      if (!data.priorities.length) {
        plan.append(element("p", "This report has no clear training priority yet. Review more games to build a larger sample."));
        return;
      }
      plan.append(...data.priorities.map((focus, index) => priorityCard(focus, data.games, index, progress)));
    } catch (error) {
      if (signal.aborted) return;
      status.textContent = "Couldn’t load your coaching plan.";
      const retry = element("button", "Retry", "secondary");
      retry.type = "button";
      retry.addEventListener("click", open);
      plan.append(retry);
    }
  }

  document.addEventListener("chessplease-workspace", open);
  document.addEventListener("chessplease-account", open);
  open();
}
