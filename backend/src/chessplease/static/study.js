import { Chess } from "./chess-rules-1.4.0.js";
import { renderBoard } from "./board.js?v=course1";
import { attachPreview, request as accountRequest } from "./learning-workspace.js?v=course3";
import { createLessonOpponent } from "./browser-stockfish.js?v=bot3";

const id = name => document.getElementById(name);
const section = id("study");
const menu = id("study-menu");
const reader = id("study-reader");
const board = id("study-board");
const status = id("study-status");
const library = id("lesson-library");
const notes = id("study-notes");
const buttons = [...id("study-tabs").querySelectorAll("button")];
let category, catalog, unit, game, start, mode, opponent, player, line, busy = false;
let request = 0;
const moves = () => game.history({ verbose: true }).map(move => move.lan);

function stop() {
  clearTimeout(refreshTimer);
  session = null;
  request++;
  opponent?.dispose();
  opponent = null;
  busy = false;
}

function textElement(tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

let progress = {};
let lessons = [];
let returnTab, refreshTimer;
let saved, assisted, session, pendingSave = Promise.resolve();
const available = u => !u.warning;
const due = u => progress[u.key]?.due <= Date.now() / 1000;
const byCourse = slug => catalog.filter(u => u.course === slug).sort((a,b) =>
  a.key.localeCompare(b.key, "en", {numeric:true}));
const dueLines = () => catalog.filter(u => u.opening && available(u) && due(u))
  .sort((a,b) => progress[a.key].due - progress[b.key].due);

function action(label, callback) {
  const button = textElement("button", label);
  button.className = "secondary";
  button.onclick = callback;
  return button;
}

function reviewLabel(u) {
  const item = progress[u.key];
  if (u.warning) return "Watch the trap";
  if (!item) return "New";
  if (!u.opening) return item.level ? "Mastered ✓" : "Try again";
  if (!item.level) {
    const [, turn, , , , number] = u.fen.split(" ");
    const move = Number(number) + Math.floor((item.miss + Number(turn === "b")) / 2);
    return "Missed move " + move + (due(u) ? " · due now" : " · retry soon");
  }
  if (due(u)) return "Review now";
  const days = Math.ceil((item.due * 1000 - Date.now()) / 86400000);
  return "Review in " + days + (days === 1 ? " day" : " days");
}

function showMenu() {
  stop();
  unit = null;
  reader.hidden = true;
  menu.hidden = false;
  const expanded = [...menu.querySelectorAll("details[open]")].map(list => list.dataset.course);
  menu.replaceChildren();
  const opening = category === "openings";
  const queue = dueLines();
  const nextDue = Math.min(...Object.values(progress).map(item => item.due * 1000).filter(time => time > Date.now()));
  if (opening && Number.isFinite(nextDue)) {
    refreshTimer = setTimeout(showMenu, Math.min(2_000_000_000, nextDue - Date.now() + 100));
  }
  const summary = textElement("div", "");
  summary.className = "study-summary";
  summary.append(textElement("p", opening
    ? "Knowledge shows the share of lines recalled without help and still current. Missed moves return in 10 minutes."
    : "Work up from short finishes to longer wins and defensive draws. Beat Stockfish or hold the target draw without hints or takebacks."));
  if (opening && queue.length) summary.append(action("Review due lines · " + queue.length, () => launch(queue[0], "recall")));
  menu.append(summary);
  const courses = new Set(catalog.filter(u => !!u.opening === opening).map(u => u.course));
  for (const slug of courses) {
    const units = byCourse(slug);
    const first = units[0];
    const lesson = lessons.find(item => item.id === slug);
    const drills = units.filter(available);
    const count = drills.filter(u => progress[u.key]?.level && (!opening || !due(u))).length;
    const block = textElement("article", "");
    block.className = "study-course";
    const card = action("", () => {
      returnTab = category;
      location.hash = slug;
    });
    card.className = "lesson-card";
    const score = opening ? Math.round(100 * count / drills.length) + "% knowledge" : count + " / " + drills.length + " mastered";
    const bar = document.createElement("progress");
    bar.max = drills.length;
    bar.value = count;
    bar.setAttribute("aria-label", score);
    card.append(textElement("span", (opening ? first.side === "w" ? "White" : "Black" : "Endgame") + " · " + score),
      textElement("strong", first.group), bar);
    const plans = {
      "english-repertoire": "Find the pawn forks and decide when to open the f-file.",
      "dragon-repertoire": "Break with …d5 or adapt when White controls d5.",
      "dutch-repertoire": "Protect your king and set up a fork on e4.",
    };
    if (opening) card.insertBefore(textElement("p", plans[slug]), bar);
    if (lesson) card.append(textElement("b", lesson.step >= lesson.total ? "Revisit lesson" :
      lesson.step ? "Continue lesson · " + (lesson.step + 1) + "/" + lesson.total : "Learn on the board →"));
    attachPreview(card, catalog.find(u => u.course === slug).fen, first.side === "b");
    const list = document.createElement("details");
    list.dataset.course = slug;
    list.open = expanded.includes(slug);
    const weak = drills.filter(u => progress[u.key]?.level === 0).length;
    list.append(textElement("summary", (opening ? "Practice lines" : "Mastery challenges") +
      (weak ? " · " + weak + " to revisit" : "")));
    units.forEach((u, i) => {
      const row = action("", () => launch(u, opening ? u.warning ? "learn" : "recall" : "play"));
      row.append(textElement("span", (opening ? "" : (i+1) + ". ") + u.title), textElement("small", reviewLabel(u)));
      list.append(row);
    });
    block.append(card);
    if (opening) block.append(action("Explore opening tree", () => launch(first, "tree")));
    block.append(list);
    menu.append(block);
  }
  if (opening) return;
  const extra = lessons.filter(l => l.category === "endgame" && !courses.has(l.id));
  menu.append(textElement("h2", "More endgame techniques"));
  for (const lesson of extra) {
    const card = action("", () => {
      returnTab = category;
      location.hash = lesson.id;
    });
    card.className = "lesson-card";
    card.append(textElement("span", lesson.minutes + " min · " + (lesson.step === lesson.total ?
      "Completed" : lesson.step ? "Resume" : "Learn on the board")), textElement("strong", lesson.title + " →"));
    attachPreview(card, lesson.preview_fen, lesson.preview_fen.split(" ")[1] === "b");
    menu.append(card);
  }
}

function launch(selected, next) {
  mode = null;
  unit = selected;
  menu.hidden = true;
  reader.hidden = false;
  id("study-heading").textContent = selected.title;
  id("study-group").textContent = selected.group;
  id("study-database").hidden = !selected.opening;
  id("study-frequency").hidden = selected.trap === undefined;
  id("study-frequency").disabled = false;
  id("study-data").textContent = "";
  id("study-setup").hidden = !selected.opening;
  id("study-rehearse").hidden = !selected.opening || selected.warning;
  begin(next);
  reader.scrollIntoView({ block: "nearest" });
}

function record(missed = false) {
  if (saved || mode !== "recall" && (mode !== "play" || unit.opening || assisted)) return;
  saved = true;
  const attempt = session;
  const store = progress;
  const { key, opening } = unit;
  const played = moves();
  const feedback = id("study-feedback");
  feedback.textContent = "Saving…";
  pendingSave = pendingSave.then(async () => {
    if (store !== progress) return;
    store[key] = await accountRequest("study", { key, moves: played, assisted: missed, version: store[key]?.version || 0 });
    if (store !== progress) return;
    if (!unit && category !== "library" && !section.hidden) showMenu();
    if (attempt !== session || !unit) return;
    const item = store[key];
    feedback.textContent = missed ? "Review " + line[item.miss] + " again in 10 minutes." :
      opening ? "Saved · " + reviewLabel(unit) : item.level ? "Mastered ✓" : "Try again to earn mastery.";
    if (opening && !missed && dueLines().length) {
      feedback.append(action("Next review", () => launch(dueLines()[0], "recall")));
    } else if (!opening && item.level) {
      const next = byCourse(unit.course).find(u => !store[u.key]?.level);
      if (next) feedback.append(action("Next challenge", () => launch(next, "play")));
    }
  }).catch(() => {
    if (attempt === session) feedback.textContent = "Couldn’t save. Reopen this section and retry.";
  });
}

// Each path includes the setup from move one. Match a prefix to expose every authored continuation.
function branches() {
  const played = game.history();
  const options = new Map();
  for (const u of byCourse(unit.course)) {
    const path = (u.setup + " " + u.line).split(" ");
    if (!played.every((san, i) => path[i] === san)) continue;
    const san = path[played.length];
    if (san && !options.has(san)) options.set(san, u);
  }
  return options;
}

function treeMove(san) {
  const selected = branches().get(san);
  if (!selected) {
    notes.textContent = "That move is outside this repertoire. Choose a branch below.";
    return;
  }
  game.move(san);
  unit = selected;
  id("study-heading").textContent = unit.title;
  id("study-rehearse").hidden = !!unit.warning;
  id("study-frequency").hidden = unit.trap === undefined;
  id("study-data").textContent = "";
  draw();
}

function drawTree() {
  const choices = id("study-branches");
  choices.replaceChildren();
  const options = branches();
  const history = game.history();
  const index = history.length - unit.setup.split(" ").length;
  const key = Object.keys(unit.notes).map(Number).filter(step => step <= index).at(-1);
  status.textContent = "Opening tree · " + (options.size ? (game.turn() === "w" ? "White" : "Black") + " to move" : "End of line");
  notes.textContent = unit.notes[key] || "Play a listed move on the board or choose a continuation. Go back to compare another branch.";
  for (const [san,u] of options) {
    choices.append(action(san + (options.size > 1 ? " · " + u.title : ""), () => treeMove(san)));
  }
  if (options.size === 1) choices.append(action("Next branch →", () => {
    while (branches().size === 1) {
      const [san, next] = branches().entries().next().value;
      unit = next;
      game.move(san);
    }
    id("study-heading").textContent = unit.title;
    id("study-rehearse").hidden = !!unit.warning;
    id("study-frequency").hidden = unit.trap === undefined;
    id("study-data").textContent = "";
    draw();
  }));
}

async function choose(next) {
  stop();
  unit = null;
  category = next;
  buttons.forEach(button => button.setAttribute("aria-pressed", button.dataset.category === next));
  section.hidden = next === "library";
  library.hidden = !section.hidden;
  if (section.hidden) return;
  reader.hidden = true;
  menu.hidden = false;
  menu.textContent = "Loading positions…";
  const visit = request;
  try {
    await pendingSave;
    if (visit !== request) return;
    const [units, results, libraryData] = await Promise.all([
      catalog || fetch("/static/study-courses.json?v=3").then(r => r.json()),
      accountRequest("study"), accountRequest("lessons?include_personal=false"),
    ]);
    if (request !== visit) return;
    lessons = libraryData.lessons;
    catalog = units;
    progress = results;
    showMenu();
  } catch {
    if (request === visit) menu.textContent = "Could not load the positions. Select the section again to retry.";
  }
}
for (const button of buttons) button.onclick = () => choose(button.dataset.category);
document.addEventListener("chessplease-workspace", () => {
  if (location.pathname !== "/lessons") {
    returnTab = null;
    if (category && category !== "library") choose("library");
  }
});
document.addEventListener("chessplease-account", () => {
  returnTab = null;
  progress = {};
  choose("library");
});
document.addEventListener("lesson-opened", () => {
  if (category !== "library") {
    stop();
    unit = null;
    section.hidden = true;
  }
});
document.addEventListener("lesson-closed", () => {
  if (returnTab && location.pathname === "/lessons") choose(returnTab);
  returnTab = null;
});

function begin(next) {
  stop();
  const continuation = next === "play" && mode === "tree" && unit.opening && !reader.hidden ? game.fen() : null;
  mode = next;
  session = {};
  saved = assisted = false;
  id("study-feedback").textContent = "";
  id("study-branches").hidden = mode !== "tree";
  start = mode === "tree" ? new Chess().fen() : mode === "play" ? continuation || unit.practice || unit.fen : unit.fen;
  game = new Chess(start);
  player = unit.side || game.turn();
  line = unit.line.split(" ");
  if (mode === "play") opponent = createLessonOpponent();
  if (mode === "recall" && game.turn() !== player) game.move(line[0]);
  draw();
  if (mode === "play" && game.turn() !== player) reply();
}

function draw() {
  const history = moves();
  const ply = history.length;
  const guided = mode === "learn" || mode === "tree";
  const recall = mode === "recall";
  const done = game.isGameOver();
  const active = !guided && !done && !busy && game.turn() === player && (!recall || ply < line.length);
  const follow = guided && !done && (mode === "tree" || ply < line.length);
  renderBoard(board, start, history, player === "b", "played", active || follow ? {
    legalMoves: game.moves({ verbose: true }).map(move => move.lan), onMove: play,
  } : null);
  id("study-back").disabled = !ply || busy || (!guided && ply === 1 && game.turn() === player);
  id("study-forward").hidden = !guided || mode === "tree";
  id("study-forward").disabled = ply === line.length;
  id("study-hint").hidden = !active;
  const notation = id("study-moves");
  notation.textContent = game.history().join("  ");
  notation.scrollTop = notation.scrollHeight;
  id("study-play").textContent = mode === "play" ? "Restart practice" : "Play against Stockfish";
  id("study-watch").hidden = mode === "learn";
  id("study-setup").disabled = mode === "tree";
  id("study-explorer").href = "https://lichess.org/analysis/standard/" + game.fen().replaceAll(" ", "_");
  const color = game.turn() === "w" ? "White" : "Black";
  const turn = color + " to move";
  const endLabel = game.isCheckmate() ? "Checkmate" : game.isStalemate() ? "Stalemate" : "Draw";
  if (mode === "tree") return drawTree();
  if (guided) {
    status.textContent = "Walkthrough" + " · " + ply + " / " + line.length;
    const step = Object.keys(unit.notes).map(Number).filter(i => i <= ply).at(-1);
    notes.textContent = unit.notes[step];
    if (done || ply < line.length) status.textContent += " · " + (done ? endLabel : turn);
  } else if (recall && ply === line.length) {
    record();
    status.textContent = "Line complete";
    notes.textContent = unit.notes[ply] || "You remembered the sequence. Try it against Stockfish.";
  } else if (done) {
    record();
    status.textContent = game.isCheckmate() ? (game.turn() !== player ? "You won by checkmate" : "Stockfish won by checkmate")
      : game.isStalemate() ? "Draw by stalemate" : game.isInsufficientMaterial() ? "Draw by insufficient material"
      : game.isThreefoldRepetition() ? "Draw by repetition" : "Draw by the fifty-move rule";
    notes.textContent = unit.draw && game.isDraw() ? "You held the draw." :
      game.isCheckmate() && game.turn() !== player ? "You converted the position." : "Review the walkthrough or try another defense.";
    if (assisted && !unit.opening) notes.textContent += " Restart without help for mastery.";
  } else {
    status.textContent = busy ? "Stockfish is thinking…" : turn;
    notes.textContent = recall ? "Play the move from the example. Use Hint if you get stuck."
      : unit.draw ? "Defend the position. Aim for a draw." : unit.opening ? "Explore your own continuation." : "Convert the advantage to checkmate.";
  }
}

async function reply(hint = false) {
  if (busy || game.isGameOver()) return;
  const job = ++request;
  busy = true;
  draw();
  try {
    const { move } = await opponent.reply({ fen: start, moves: moves() });
    if (job !== request) return;
    const candidate = game.moves({ verbose: true }).find(m => m.lan === move);
    if (!candidate) throw new Error("No legal reply");
    busy = false;
    if (!hint) game.move(candidate.san);
    draw();
    if (hint) notes.textContent = "Stockfish suggests " + candidate.san + ". What will it attack or defend?";
  } catch {
    if (job !== request) return;
    busy = false;
    draw();
    status.textContent = "Stockfish stopped. Restart practice to try again.";
  }
}

function play(uci) {
  const move = game.moves({ verbose: true }).find(m => m.lan === uci);
  if (!move || busy) return;
  const ply = moves().length;
  if (mode === "tree") return treeMove(move.san);
  if (mode === "learn") {
    if (move.san === line[ply]) step(1);
    else {
      draw();
      notes.textContent = "The example continues with " + line[ply] + ". " + notes.textContent;
    }
    return;
  }
  if (game.turn() !== player) return;
  if (mode === "recall" && move.san !== line[ply]) {
    record(true);
    notes.textContent = move.san + " is legal. Try to recall the example move, or play freely against Stockfish.";
    return;
  }
  game.move(move.san);
  if (mode === "recall" && line[ply + 1]) game.move(line[ply + 1]);
  if (mode === "play" && !game.isGameOver()) reply();
  else draw();
}

function step(delta) {
  if (busy || !unit) return;
  if (mode === "tree") {
    if (delta < 0) game.undo();
    else if (branches().size === 1) return treeMove(branches().keys().next().value);
    draw();
    return;
  }
  if (mode === "learn") {
    if (delta < 0) game.undo();
    else if (moves().length < line.length) game.move(line[moves().length]);
  } else if (delta < 0 && !id("study-back").disabled) {
    assisted = true;
    if (!unit.opening) id("study-feedback").textContent = "Takeback used · restart for mastery.";
    game.undo();
    if (game.turn() !== player) game.undo();
  }
  draw();
}
id("study-back").onclick = () => step(-1);
id("study-forward").onclick = () => step(1);
id("study-hint").onclick = () => {
  if (mode === "recall") {
    record(true);
    notes.textContent = "Look for " + line[moves().length] + ".";
  } else {
    assisted = true;
    if (!unit.opening) id("study-feedback").textContent = "Hint used · restart for mastery.";
    reply(true);
  }
};
id("study-close").onclick = showMenu;
for (const [name, next] of Object.entries({ watch:"learn", setup:"tree", rehearse:"recall", play:"play" })) {
  id("study-" + name).onclick = () => begin(next);
}
document.addEventListener("keydown", event => {
  if (!unit || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
      document.querySelector("dialog[open]") || !["ArrowLeft","ArrowRight"].includes(event.key)) return;
  event.preventDefault();
  step(event.key === "ArrowLeft" ? -1 : 1);
});

// Send only the authored position after an explicit click. Never infer rates from engine scores.
id("study-frequency").onclick = async event => {
  const selected = unit;
  const position = new Chess(selected.fen);
  const sequence = selected.line.split(" ");
  sequence.slice(0, selected.trap).forEach(san => position.move(san));
  const move = selected.trapMove || sequence[selected.trap];
  const result = id("study-data");
  result.textContent = "Checking Lichess games…";
  event.target.disabled = true;
  try {
    const response = await fetch("https://explorer.lichess.ovh/lichess?moves=50&fen=" + encodeURIComponent(position.fen()),
      { credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error();
    const data = await response.json();
    const total = row => row.white + row.draws + row.black;
    const games = total(data);
    const match = data.moves.find(m => m.san === move);
    if (unit !== selected) return;
    result.textContent = match && games ? move + " was played in " + total(match).toLocaleString() +
      " of " + games.toLocaleString() + " games here (" + (100 * total(match) / games).toFixed(1) +
      "%). This measures move frequency, not whether the trap succeeded." : "No reliable sample for " + move + " in this position.";
  } catch {
    if (unit === selected) result.textContent = "Live counts unavailable. Check the position in the Lichess explorer.";
  } finally {
    event.target.disabled = false;
  }
};
