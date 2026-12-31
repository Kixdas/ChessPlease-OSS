import { normalizePuzzleKey } from "./coach-storage.js?v=positions";
import { Chess } from "./chess-rules-1.4.0.js";
import { renderBoard, paintBoardArrow } from "./board.js?v=course1";

const forks = "/puzzles/fork-sprint";
const mates = "/puzzles/mate-sprint";
const timed = path => path === forks || path === mates;
export const gameTitles = { [forks]: "Fork Sprint", [mates]: "Mate Sprint", "/puzzles/move-memory": "Move Memory" };
const rounds = 5;
const seconds = 60;

function shuffle(items) {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function connectMiniGames(history) {
  const get = id => document.getElementById("mini-" + id);
  const board = get("board");
  const action = get("action");
  const stage = get("stage");
  const progress = get("progress");
  const flip = get("flip");
  const play = document.querySelector(".mini-play");
  const start = new Chess().fen();
  let active, data, timer, transition;
  let deck, index, score, deadline, assisted, line, flipped, view;

  function stop() {
    clearInterval(timer);
    clearTimeout(transition);
  }

  function note(text, miss = false) {
    get("note").textContent = text;
    get("note").dataset.miss = String(miss);
  }

  function button(text, fn) {
    action.textContent = text;
    action.disabled = !fn;
    action.onclick = fn;
  }

  function paint(fen, moves, onMove, targets = []) {
    view = () => paint(fen, moves, onMove, targets);
    const position = new Chess(fen);
    for (const uci of moves) position.move({ from: uci.slice(0, 2), to: uci.slice(2) });
    const interactive = onMove && { legalMoves: position.moves({ verbose: true }).map(m => m.lan), onMove };
    renderBoard(board, fen, moves, flipped, "best", interactive);
    for (const target of targets) {
      paintBoardArrow(board, { from: moves[0].slice(2), to: target }, flipped, "threat");
    }
    if (onMove) board.querySelector(".square-playable")?.focus({ preventScroll: true });
  }

  flip.onclick = () => {
    flipped = !flipped;
    view();
  };

  function showScore() {
    const label = active === mates ? "Mates" : "Forks";
    get("score").textContent = timed(active) ? label + " " + score : score + " / " + rounds;
  }

  function freshPositions() {
    return (active === mates ? data.mates : data.forks).filter(([fen]) => !history.seen.has(normalizePuzzleKey(fen)));
  }

  function exhausted() {
    board.hidden = true;
    board.replaceChildren();
    flip.hidden = true;
    stage.textContent = "All positions solved";
    note("You solved every position in " + gameTitles[active] + ". Try Move Memory or a rated puzzle.");
    button("Set complete", null);
  }

  function begin() {
    stop();
    score = 0;
    index = 0;
    showScore();
    if (timed(active)) {
      deck = shuffle(freshPositions());
      if (!deck.length) return exhausted();
      deadline = performance.now() + seconds * 1000;
      nextPosition();
      timer = setInterval(tick, 100);
    } else {
      deck = shuffle(data.openings).slice(0, rounds);
      startRound();
    }
    play.scrollIntoView({ block: "nearest" });
  }

  function finish() {
    stop();
    const isSprint = timed(active);
    stage.textContent = isSprint && index < deck.length ? "Time’s up" : "Session complete";
    if (isSprint) {
      progress.value = 0;
      const last = index < deck.length ? showSolution() : null;
      const noun = active === mates ? "mate" : "fork";
      note("You found " + score + " " + noun + (score === 1 ? "." : "s.") +
        (last ? " The last solution was " + last + "." : " You finished the whole set."));
    } else {
      note("You remembered " + score + " of " + rounds + " sequences without help.");
    }
    if (isSprint && !freshPositions().length) return exhausted();
    button("Play again", begin);
    action.focus({ preventScroll: true });
  }

  function tick() {
    const left = Math.max(0, deadline - performance.now());
    if (!left) {
      finish();
      return false;
    }
    const color = deck[index][0].split(" ")[1] === "b" ? "Black" : "White";
    stage.textContent = Math.ceil(left / 1000) + "s · " + color + " to move";
    progress.value = left / 1000;
    return true;
  }

  function showSolution() {
    const [fen, move] = deck[index];
    const position = new Chess(fen);
    const enemy = position.turn() === "b" ? "w" : "b";
    const result = position.move(move);
    const targets = active === mates ? [] : ["k", "q"].flatMap(type => position.findPiece({ type, color: enemy }));
    paint(fen, [move], null, targets);
    return result.san;
  }

  function resolvePosition(solved) {
    if (!tick()) return;
    if (solved) {
      score++;
      history.complete(deck[index][0]);
    }
    showScore();
    const san = showSolution();
    if (active === mates) note(solved ? "Checkmate! " + san : "The mate was " + san);
    else note(solved ? "Check! The knight also attacks the queen." : "Follow both arrows from the knight.");
    button(solved ? "Correct" : "Skipped", null);
    transition = setTimeout(() => {
      index++;
      if (index === deck.length) finish();
      else nextPosition();
    }, solved ? 600 : 1300);
  }

  function nextPosition() {
    const [fen, solution] = deck[index];
    flipped = fen.split(" ")[1] === "b";
    if (!tick()) return;
    note(active === mates ? "Find checkmate in one move." : "Move a knight to attack the king and queen together.");
    button("Show & skip", () => resolvePosition(false));
    paint(fen, [], move => {
      if (move === solution) return resolvePosition(true);
      deadline -= 2000;
      if (!tick()) return;
      if (active === forks) return note("−2s. Try a knight check that also hits the queen.", true);
      const position = new Chess(fen);
      position.move(move);
      const reply = position.moves()[0];
      note(reply ? "−2s. Your opponent can play " + reply + ". Try again." : "−2s. Stalemate. Try again.", true);
    });
  }

  function startRound() {
    assisted = false;
    const position = new Chess();
    line = deck[index].split(" ").slice(0, index + 2).map(san => position.move(san).lan);
    progress.value = index;
    watch();
  }

  function watch() {
    let ply = 0;
    button("Watching…", null);
    note("Remember the moves for both sides. The board will reset.");
    function advance() {
      if (ply > line.length) return recall(0);
      stage.textContent = "Round " + (index + 1) + " · Watch " + ply + " of " + line.length;
      paint(start, line.slice(0, ply));
      ply++;
      transition = setTimeout(advance, 950);
    }
    advance();
  }

  function recall(ply) {
    stage.textContent = "Round " + (index + 1) + " · Replay " + (ply + 1) + " of " + line.length;
    note((ply % 2 ? "Black" : "White") + " to move. Replay the sequence you saw.");
    button("Watch again", () => {
      assisted = true;
      watch();
    });
    paint(start, line.slice(0, ply), move => {
      if (move !== line[ply]) {
        assisted = true;
        note("That move was different. Try again or watch the sequence.", true);
        return;
      }
      if (ply + 1 < line.length) return recall(ply + 1);
      paint(start, line);
      if (!assisted) score++;
      showScore();
      progress.value = ++index;
      if (index === rounds) return finish();
      stage.textContent = "Round " + index + " complete";
      note(assisted ? "You got the sequence with help. Try the next one from memory." : "Perfect recall! One more move next round.");
      button("Next round", startRound);
      action.focus({ preventScroll: true });
    });
  }

  let visit = 0;
  async function load(path) {
    const tag = ++visit;
    button("Loading…", null);
    flip.hidden = true;
    if (!data) {
      try {
        const response = await fetch("/static/mini-games.json?v=mates");
        if (!response.ok) throw new Error();
        data = await response.json();
      } catch {
        if (active !== path || tag !== visit) return;
        note("Couldn’t load the positions. Check your connection and try again.", true);
        button("Retry", () => load(path));
        return;
      }
    }
    if (timed(path)) {
      await history.ready;
      await history.refreshStreaks();
    }
    if (active !== path || tag !== visit) return;
    const isSprint = timed(path);
    flip.hidden = false;
    progress.max = isSprint ? seconds : rounds;
    progress.value = isSprint ? seconds : 0;
    stage.textContent = isSprint ? "60 seconds" : "5 rounds · 2 to 6 moves";
    const remaining = isSprint ? freshPositions() : [];
    if (isSprint && !remaining.length) return exhausted();
    const goal = path === mates ? "Find checkmate in one move." : "Fork the king and queen with a knight.";
    note(isSprint ? goal + " Wrong moves cost two seconds. " + remaining.length + " positions left."
      : "Watch both sides play, then repeat the moves. Earn one point per round without mistakes or replays.");
    const fen = isSprint ? remaining[0][0] : start;
    flipped = fen.split(" ")[1] === "b";
    board.hidden = false;
    paint(fen, []);
    button(isSprint ? "Start sprint" : "Start watching", begin);
  }

  document.addEventListener("chessplease-account", () => {
    if (!timed(active)) return;
    stop();
    score = 0;
    showScore();
    board.replaceChildren();
    load(active);
  });

  return path => {
    get("games").hidden = path !== "/puzzles";
    if (active === path) return;
    active = path;
    stop();
    get("game").hidden = !Object.hasOwn(gameTitles, path);
    if (get("game").hidden) return;
    get("title").textContent = gameTitles[path];
    stage.textContent = "";
    board.replaceChildren();
    note("");
    score = 0;
    showScore();
    load(path);
  };
}
