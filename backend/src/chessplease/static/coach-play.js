import { connectBoardMarks } from "./board-annotations.js?v=bot3";
import { connectBotProfile } from "./bot-profile.js?v=2";
import { createLiveBoard } from "./explore.js?v=bot3";
import { paintMoveGrade, renderBoard } from "./board.js?v=course1";
import { Chess } from "./chess-rules-1.4.0.js";
import { coachMove } from "./browser-stockfish.js?v=bot3";

const el = id => document.getElementById(id);
const tips = {
  learning: "Tap a piece to see its legal squares, then tap where you want it to go.",
  defensive: "What did the last move attack? Check whether your pieces are defended.",
  positional: "Which of your pieces has the fewest useful squares? Try improving it.",
  attacking: "Which piece could join your attack? What could your opponent take in reply?",
  balanced: "Check your king’s safety, then look for an active move.",
};

const pieces = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };

export function focusTip(board, style, line) {
  if (board.isCheck()) return "Look for a safe king move, a capture of the attacker or a block.";
  const last = board.history({ verbose: true }).at(-1);
  if (last && ["learning", "defensive"].includes(style)) {
    const target = board.board().flat().find(piece => piece?.color === board.turn() &&
      board.attackers(piece.square, last.color).includes(last.to));
    if (target) return "The " + pieces[last.promotion || last.piece] + " on " + last.to +
      " attacks your " + pieces[target.type] + " on " + target.square + ". Is it defended?";
  }
  if (board.moves().some(move => move.endsWith("#"))) return "You can give mate in one. Which escape squares are covered?";
  const candidate = line?.uci?.[0];
  const top = candidate && board.moves({ verbose: true }).find(move => move.lan === candidate);
  if (top && !line.hangs_piece && style === "attacking") {
    if (top.san.endsWith("+")) return "Stockfish favors a check here. Find it and predict the strongest reply.";
    if (top.captured) return "Look for a capture with your " + pieces[top.piece] + ". Count the recaptures.";
    if (board.moves().some(san => san.endsWith("+"))) {
      return "Stockfish prefers a quiet move to a check. What can your " + pieces[top.piece] + " improve?";
    }
  }
  if (style === "positional" && top?.san === "O-O") {
    return "You can castle short. Would your king be safer there?";
  }
  return tips[style];
}

const startFen = new Chess().fen();

export function connectCoach(request) {
  const strength = el("coach-strength");
  const turn = el("coach-turn");
  const tip = el("coach-tip");
  const surface = el("coach-board");
  const list = el("bot-moves");
  const feedback = el("bot-feedback");
  let board, side, pending, flipped, cursor = 0, drawing = false, origin;
  let history = [], manual = false;
  const marks = connectBoardMarks(surface, () => flipped);
  const result = el("bot-result");
  const resign = el("resign-confirm");
  let resigned = false;
  el("bot-resign").onclick = () => {
    resign.returnValue = "";
    resign.showModal();
  };
  resign.onclose = () => {
    if (resign.returnValue !== "resign" || !board || board.isGameOver()) return;
    resigned = true;
    cursor = history.length;
    refresh();
    showResult();
  };
  const level = el("bot-level");
  function displayLevel() {
    const fraction = (strength.valueAsNumber - Number(strength.min)) / (strength.max - strength.min);
    strength.style.setProperty("--fill", fraction * 100 + "%");
    level.value = (Number(strength.value) < 1400 ? "≈ " : "") + strength.value;
  }
  displayLevel();
  strength.oninput = () => { manual = true; displayLevel(); };
  const style = connectBotProfile(request, rating => {
    if (!manual && !history.length) strength.value = Math.max(200, Math.min(2400, Math.round(rating / 200) * 200));
    displayLevel();
  });

  function stop() {
    pending?.abort();
    pending = null;
  }

  function showFeedback() {
    feedback.replaceChildren();
    if (!cursor) feedback.textContent = "Play a move to see its grade and an explanation.";
    for (const entry of history.slice(Math.max(0, cursor - 2), cursor).reverse()) {
      const title = document.createElement("strong");
      const grade = entry.analysis?.classification;
      title.textContent = entry.label + " · " + (grade?.label || (entry.failed ? "Unrated" : "Analyzing…"));
      const text = document.createElement("p");
      text.textContent = grade?.reason || "";
      if (entry.analysis?.best_move?.uci === entry.uci) text.textContent += " Stockfish’s top choice.";
      else if (entry.analysis?.best_move?.san && !text.textContent.includes(entry.analysis.best_move.san)) text.textContent += " Stockfish suggests " + entry.analysis.best_move.san + ".";
      feedback.append(title, text);
      if (entry.failed) {
        const retry = document.createElement("button");
        retry.textContent = "Retry analysis";
        retry.onclick = () => analyze(entry);
        feedback.append(retry);
      }
    }
    paintMoveGrade(surface, history[cursor - 1]?.analysis?.classification?.label);
  }

  function analyze(entry) {
    entry.failed = false;
    const moves = history.slice(0, history.indexOf(entry) + 1).map(item => item.uci);
    function complete(result) {
      if (!history.includes(entry)) return;
      entry.analysis = result;
      entry.failed = !result;
      entry.button.textContent = entry.label + (result ? " · " + result.classification.label : "");
      showFeedback();
    }
    entry.engine = createLiveBoard({
      onLegal() {},
      onEvaluation(value) {
        complete(value.last_move_analysis);
        if (history.at(-1) !== entry || cursor !== history.length || pending || resigned ||
            board.isGameOver() || board.turn() !== side || entry.hinted) return;
        entry.line = value.lines?.[0];
        tip.textContent = focusTip(board, style(), entry.line);
      },
      onError: () => complete(null),
    });
    entry.engine.load({ fen: startFen, moves }, { depth: 12, hash_mb: 16, multipv: 1 }, {
      evaluate: true, classifyLast: true, opponentMistake: false,
    });
    showFeedback();
  }

  function outcome() {
    if (resigned) return side === "w" ? "0-1" : "1-0";
    if (board.isCheckmate()) return board.turn() === "w" ? "0-1" : "1-0";
    return board.isDraw() ? "1/2-1/2" : "*";
  }

  function showResult() {
    const draw = board.isDraw();
    const won = !resigned && !draw && board.turn() !== side;
    el("result-title").textContent = draw ? "Draw" : won ? "You won!" : "Bot wins";
    const reason = resigned ? "Resignation" : !draw ? "Checkmate" : board.isStalemate() ? "Stalemate"
      : board.isInsufficientMaterial() ? "Insufficient material"
      : board.isThreefoldRepetition() ? "Threefold repetition" : "Fifty-move rule";
    const count = Math.ceil(history.length / 2);
    el("result-reason").textContent = reason + " · " + count + (count === 1 ? " move" : " moves");
    el("result-score").textContent = draw ? "½ – ½" : won ? "1 – 0" : "0 – 1";
    el("result-bot").textContent = "Bot · " + strength.value;
    const king = draw || won ? side : (side === "w" ? "b" : "w");
    el("result-king").src = "/static/pieces/cburnett/" + king + "K.svg";
    el("result-review").disabled = !history.length;
    result.showModal();
  }

  function review() {
    if (!history.length) return;
    const bot = "ChessPlease Bot " + strength.value;
    board.setHeader("Event", "ChessPlease practice");
    board.setHeader("White", side === "w" ? "You" : bot);
    board.setHeader("Black", side === "b" ? "You" : bot);
    board.setHeader("Result", outcome());
    result.close();
    document.dispatchEvent(new CustomEvent("chessplease-bot-review", {
      detail: { pgn: board.pgn(), side: side === "w" ? "white" : "black" },
    }));
  }

  el("result-close").onclick = () => result.close();
  el("result-review").onclick = el("bot-review").onclick = review;
  el("result-again").onclick = start;

  function play(uci) {
    const move = board.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    const button = document.createElement("button");
    const index = history.length;
    const label = (1 + Math.floor(index / 2)) + (index % 2 ? "… " : ". ") + move.san;
    button.className = "secondary";
    button.textContent = label;
    button.onclick = () => seek(index + 1);
    const entry = { uci, label, button, fen: board.fen() };
    list.append(button);
    history.push(entry);
    cursor = history.length;
    origin = null;
    marks.clear();
    analyze(entry);
    refresh();
    if (board.isGameOver()) { resign.close("cancel"); showResult(); }
  }

  function draw() {
    const moves = history.slice(0, cursor).map(move => move.uci);
    const live = cursor === history.length;
    const active = live && !resigned && !pending && !board.isGameOver() && board.turn() === side;
    const current = history[cursor - 1];
    renderBoard(surface, current?.fen ?? startFen, [], flipped, "played", active && !drawing ? {
      legalMoves: board.moves({ verbose: true }).map(move => move.lan), onMove: play,
    } : null, { lastMove: current && { from: current.uci.slice(0, 2), to: current.uci.slice(2, 4) } });
    marks.paint();
    showFeedback();
    el("coach-hint").disabled = !active;
    el("coach-undo").disabled = resigned || !live || moves.length < (side === "w" ? 1 : 2);
    el("bot-first").disabled = el("bot-back").disabled = cursor === 0;
    el("bot-live").disabled = el("bot-forward").disabled = live;
    el("bot-resign").disabled = resigned || board.isGameOver();
    strength.disabled = resigned || Boolean(pending) || board.isGameOver();
    el("bot-review").disabled = !history.length;
    list.querySelector("[aria-current]")?.removeAttribute("aria-current");
    const selected = history[cursor - 1]?.button;
    if (selected) {
      selected.setAttribute("aria-current", "step");
      const bounds = list.getBoundingClientRect();
      const rect = selected.getBoundingClientRect();
      if (rect.bottom > bounds.bottom) list.scrollTop += rect.bottom - bounds.bottom;
      if (rect.top < bounds.top) list.scrollTop += rect.top - bounds.top;
    } else list.scrollTop = 0;
    return moves;
  }

  async function think(hint) {
    const job = pending = new AbortController();
    const moves = draw();
    turn.textContent = hint ? "Finding a hint…" : "Bot is thinking…";
    try {
      const rating = Number(strength.value);
      const legal = board.moves({ verbose: true });
      // Below Stockfish's Elo floor, mix in legal practice moves at decreasing frequency.
      const practice = !hint && rating < 1400 && Math.random() < (1400 - rating) / 1400;
      let uci;
      if (practice) {
        await new Promise(resolve => setTimeout(resolve, 550));
        uci = legal[Math.floor(Math.random() * legal.length)].lan;
      } else {
        uci = await coachMove(moves, hint ? 2500 : rating, job.signal);
      }
      if (job !== pending) return;
      const move = legal.find(item => item.lan === uci);
      if (!move) throw new Error("No legal reply");
      pending = null;
      if (!hint) return play(uci);
      draw();
      turn.textContent = "Your move";
      if (history.length) history.at(-1).hinted = true;
      tip.textContent = "Try moving your " + pieces[move.piece] + " from " + move.from + " to " + move.to + " (" + move.san + ").";
    } catch {
      if (job !== pending) return;
      pending = null;
      draw();
      turn.textContent = "Stockfish couldn’t load. Check your connection and retry.";
      el("coach-retry").hidden = hint;
    }
  }

  function refresh() {
    stop();
    el("coach-retry").hidden = true;
    tip.textContent = "";
    if (cursor === history.length && !resigned && !board.isGameOver() && board.turn() !== side) {
      think(false);
      return;
    }
    draw();
    if (cursor !== history.length) {
      turn.textContent = "Replay · " + (history[cursor - 1]?.label || "Starting position");
      tip.textContent = "Return to the live board to play.";
    } else if (resigned) {
      turn.textContent = "You resigned · Bot wins";
    } else if (board.isCheckmate()) {
      turn.textContent = board.turn() === side ? "Checkmate · Bot wins" : "Checkmate · You win!";
    } else if (board.isDraw()) {
      turn.textContent = board.isStalemate() ? "Draw by stalemate" : "Draw";
    } else {
      turn.textContent = board.isCheck() ? "You’re in check. Protect your king." : "Your move";
      tip.textContent = focusTip(board, style(), history.at(-1)?.line);
    }
  }

  function seek(index) {
    if (index < 0 || index > history.length || index === cursor) return;
    cursor = index;
    origin = null;
    marks.clear();
    refresh();
  }

  function truncate(length) {
    for (const entry of history.splice(length)) {
      entry.engine?.cancel();
      entry.button.remove();
    }
    cursor = length;
    origin = null;
    marks.clear();
  }

  function start() {
    resigned = false;
    resign.close("cancel");
    truncate(0);
    result.close();
    const selected = document.querySelector('input[name="bot-side"]:checked').value;
    side = selected === "random" ? (Math.random() < 0.5 ? "w" : "b") : selected;
    flipped = side === "b";
    board = new Chess();
    drawing = false;
    surface.removeAttribute("data-drawing");
    el("bot-mark").setAttribute("aria-pressed", "false");
    refresh();
  }
  el("coach-new").onclick = start;
  for (const option of document.querySelectorAll('input[name="bot-side"]')) {
    option.onchange = () => {
      if (!resigned && history.length === 0) start();
      else tip.textContent = "Your color choice applies to the next game.";
    };
  }
  el("coach-hint").onclick = () => think(true);
  el("coach-retry").onclick = refresh;
  el("coach-undo").onclick = () => {
    board.undo();
    if (board.turn() !== side) board.undo();
    truncate(board.history().length);
    refresh();
  };
  el("bot-first").onclick = () => seek(0);
  el("bot-back").onclick = () => seek(cursor - 1);
  el("bot-forward").onclick = () => seek(cursor + 1);
  el("bot-live").onclick = () => seek(history.length);
  el("bot-flip").onclick = () => { flipped = !flipped; draw(); };
  el("bot-mark").onclick = () => {
    drawing = !drawing;
    surface.toggleAttribute("data-drawing", drawing);
    origin = null;
    el("bot-mark").setAttribute("aria-pressed", String(drawing));
    if (!drawing) marks.clear();
    draw();
  };
  surface.addEventListener("click", event => {
    const square = event.target.closest("[data-square]")?.dataset.square;
    if (!drawing || !square) return;
    if (!origin) {
      origin = square;
      event.target.closest("[data-square]").classList.add("square-user-highlight");
    } else {
      marks.toggle(origin, square);
      origin = null;
    }
  });
  document.addEventListener("keydown", event => {
    if (location.pathname !== "/bot" || event.target.closest("input, select, textarea, dialog") ||
        event.altKey || event.metaKey || event.ctrlKey) return;
    if (["ArrowLeft", "ArrowRight"].includes(event.key)) {
      event.preventDefault();
      seek(cursor + (event.key === "ArrowLeft" ? -1 : 1));
    }
  });
  function route() {
    if (location.pathname !== "/bot") {
      resign.close("cancel");
      result.close();
      return stop();
    }
    if (!board) start();
    else refresh();
  }
  document.addEventListener("chessplease-workspace", route);
  document.addEventListener("chessplease-account", () => {
    stop();
    truncate(0);
    manual = false;
    board = null;
    route();
  });
  route();
}
