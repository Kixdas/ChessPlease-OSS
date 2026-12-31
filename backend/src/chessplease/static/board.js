const files = "abcdefgh";
const ranks = "87654321";
const names = { k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn" };

function readPlacement(fen) {
  const position = new Map();
  const rows = fen.split(" ", 1)[0].split("/");
  if (rows.length !== 8) throw new Error("The position has an invalid FEN.");

  rows.forEach((row, rankIndex) => {
    let fileIndex = 0;
    for (const symbol of row) {
      if (/^[1-8]$/.test(symbol)) {
        fileIndex += Number(symbol);
      } else if (fileIndex < 8 && /^[kqrbnp]$/i.test(symbol)) {
        position.set(files[fileIndex] + ranks[rankIndex], symbol);
        fileIndex += 1;
      } else {
        throw new Error("The position has an invalid FEN.");
      }
    }
    if (fileIndex !== 8) throw new Error("The position has an invalid FEN.");
  });
  return position;
}

// A line contains legal UCI moves produced by Stockfish or parsed from the PGN.
export function replayPosition(fen, uciLine) {
  const pieces = readPlacement(fen);
  let lastMove = null;
  for (const uci of uciLine) {
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) {
      throw new Error("The line contains an invalid move.");
    }
    const from = uci.slice(0, 2);
    const target = uci.slice(2, 4);
    const piece = pieces.get(from);
    if (!piece) throw new Error("The line does not match the starting position.");
    const white = piece === piece.toUpperCase();
    const type = piece.toLowerCase();
    const targetPiece = pieces.get(target);
    const homeRank = white ? "1" : "8";
    const rook = white ? "R" : "r";
    let to = target;
    let rookMove;

    pieces.delete(from);
    if (type === "k" && from[1] === homeRank && target[1] === homeRank &&
        (targetPiece === rook || (from[0] === "e" && "cg".includes(target[0])))) {
      const kingSide = target[0] > from[0];
      // Chess960 writes the rook's starting square as the king's UCI destination.
      const rookFrom = targetPiece === rook ? target : (kingSide ? "h" : "a") + homeRank;
      pieces.delete(rookFrom);
      const rookTo = (kingSide ? "f" : "d") + homeRank;
      pieces.set(rookTo, rook);
      rookMove = { from: rookFrom, to: rookTo };
      to = (kingSide ? "g" : "c") + homeRank;
    } else if (type === "p" && from[0] !== target[0] && !targetPiece) {
      pieces.delete(target[0] + from[1]); // En passant captures behind the destination.
    }

    const promotion = uci[4];
    pieces.set(to, promotion ? (white ? promotion.toUpperCase() : promotion) : piece);
    // In Chess960 the king can already be on its castling destination.
    lastMove = rookMove && from === to ? rookMove : { from, to };
  }
  return { pieces, lastMove };
}

function makeMoveArrow(move, fileOrder, rankOrder, lineMode) {
  const dx = fileOrder.indexOf(move.to[0]) - fileOrder.indexOf(move.from[0]);
  const dy = rankOrder.indexOf(move.to[1]) - rankOrder.indexOf(move.from[1]);
  const distance = Math.hypot(dx, dy);
  if (!distance) return null;

  const arrow = document.createElement("span");
  arrow.className = "board-move-arrow arrow-" + lineMode;
  arrow.setAttribute("aria-hidden", "true");
  Object.assign(arrow.style, {
    position: "absolute",
    zIndex: "2",
    pointerEvents: "none",
    left: "50%",
    top: "50%",
    width: (distance * 100 - 10) + "%",
    height: lineMode === "threat" ? "60%" : "42%",
    transform: "translateY(-50%) rotate(" + Math.atan2(dy, dx) + "rad)",
    transformOrigin: "left center",
    opacity: ".93",
    backgroundColor: "var(--board-arrow-" + lineMode + ", #ffc45e)",
    clipPath: "polygon(0 30%, calc(100% - 4.5cqw) 30%, calc(100% - 4.5cqw) 0, 100% 50%, calc(100% - 4.5cqw) 100%, calc(100% - 4.5cqw) 70%, 0 70%)"
  });
  return arrow;
}

function moveTargets(pieces, legalMoves) {
  const byOrigin = new Map();
  for (const uci of legalMoves) {
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    if (!byOrigin.has(from)) byOrigin.set(from, new Map());
    const targets = byOrigin.get(from);
    if (!targets.has(to)) targets.set(to, []);
    targets.get(to).push(uci);
  }

  // Chess960 UCI identifies castling by the rook's square. Also accept the
  // king's destination when that square doesn't already denote another move.
  for (const [from, targets] of byOrigin) {
    const king = pieces.get(from);
    if (king?.toLowerCase() !== "k") continue;
    const rook = king === "K" ? "R" : "r";
    for (const [to, moves] of targets) {
      if (pieces.get(to) !== rook || from[1] !== to[1]) continue;
      const kingTo = (to[0] > from[0] ? "g" : "c") + from[1];
      if (kingTo !== from && !targets.has(kingTo)) targets.set(kingTo, moves);
    }
  }
  return byOrigin;
}

function pickPromotion(board, square, choices, onMove) {
  const target = square.getBoundingClientRect();
  const bounds = board.getBoundingClientRect();
  const menu = document.createElement("dialog");
  menu.className = "piece-picker";
  menu.setAttribute("aria-label", "Promote pawn");
  const bottom = target.top > bounds.top + bounds.height / 2;
  const color = choices[0][3] === "8" ? "w" : "b";
  menu.style.width = target.width + "px";
  menu.style.left = target.left + "px";
  menu.style.top = (bottom ? target.bottom - target.height * choices.length : target.top) + "px";
  menu.classList.toggle("from-bottom", bottom);
  function dismiss() {
    menu.close();
    menu.remove();
    square.focus({ preventScroll: true });
  }
  for (const type of "qrbn") {
    const move = choices.find(uci => uci[4] === type);
    if (!move) continue;
    const option = document.createElement("button");
    option.type = "button";
    option.setAttribute("aria-label", "Promote to " + names[type]);
    const icon = document.createElement("img");
    icon.alt = "";
    icon.src = "/static/pieces/cburnett/" + color + type.toUpperCase() + ".svg";
    option.append(icon);
    option.onclick = () => { dismiss(); onMove(move); };
    menu.append(option);
  }
  menu.oncancel = dismiss;
  menu.onclick = event => { if (event.target === menu) dismiss(); };
  board.append(menu);
  menu.showModal();
}

// Move the actual piece so a drag never leaves a second copy on its source.
function bindDrag(cell, icon, from, select, play) {
  let drag, swallowClick = false;
  cell.style.touchAction = "none";
  cell.addEventListener("click", event => {
    if (swallowClick && event.detail) event.stopImmediatePropagation();
    swallowClick = false;
  }, true);
  cell.addEventListener("pointerdown", event => {
    if (event.button !== 0 || !event.isPrimary || event.defaultPrevented) return;
    swallowClick = false;
    const rect = cell.getBoundingClientRect();
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, last: event.clientX,
      time: event.timeStamp, tilt: 0, rect, board: cell.parentElement };
    cell.setPointerCapture(event.pointerId);
  });
  cell.addEventListener("pointermove", event => {
    if (drag?.id !== event.pointerId) return;
    const x = event.clientX, y = event.clientY;
    if (!drag.active && Math.hypot(x - drag.x, y - drag.y) < 5) return;
    if (!drag.active) {
      drag.active = true;
      select(from);
      cell.style.zIndex = "12";
      icon.getAnimations().forEach(effect => effect.cancel());
      icon.style.pointerEvents = "none";
      icon.style.filter = "drop-shadow(0 7px 5px #0006)";
    }
    const speed = (x - drag.last) / Math.max(8, event.timeStamp - drag.time);
    drag.tilt = drag.tilt * .54 + Math.max(-16, Math.min(16, speed * 9)) * .46;
    drag.last = x;
    drag.time = event.timeStamp;
    const { left, top, width, height } = drag.rect;
    const lean = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : drag.tilt;
    icon.style.transform = "translate(" + (x - left - width / 2) + "px," + (y - top - height / 2) +
      "px) rotate(" + lean + "deg) scale(1.1)";
  });
  function finish(event) {
    if (event.pointerId !== drag?.id) return;
    const state = drag;
    drag = null;
    if (!state.active) return;
    swallowClick = true;
    cell.style.zIndex = "";
    icon.style.transform = icon.style.pointerEvents = icon.style.filter = "";
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-square]");
    if (event.type === "pointerup" && target?.parentElement === state.board) {
      state.board.draggedMove = from + target.dataset.square;
      if (play(from, target.dataset.square)) return;
      state.board.draggedMove = null;
    }
    select(null);
  }
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) cell.addEventListener(type, finish);
}

function animateMove(board, dragged, elapsed) {
  const effect = document.documentElement?.dataset.effect;
  if (elapsed > 360 || !effect || effect === "off" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const source = board.querySelector(".square-from");
  const target = board.querySelector(".square-to");
  const piece = target?.querySelector(".board-piece");
  if (!piece || !source || !target.offsetWidth) return;
  const dx = source.offsetLeft - target.offsetLeft, dy = source.offsetTop - target.offsetTop;
  const duration = effect === "default" ? 200 : 360;
  if (elapsed >= duration) return;
  const arcade = effect === "arcade";
  if (!dragged) {
    target.style.zIndex = "5";
    const flight = piece.animate([{ transform: "translate(" + dx + "px," + dy + "px)" },
      { transform: "translate(0,0)" }], { duration, delay: -elapsed, easing: arcade ? "steps(9)" : "ease-out" });
    flight.onfinish = flight.oncancel = () => { target.style.zIndex = ""; };
  }
  if (effect === "default") return;
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:4";
  canvas.setAttribute("aria-hidden", "true");
  const dpr = Math.min(2, devicePixelRatio);
  canvas.width = board.clientWidth * dpr;
  canvas.height = board.clientHeight * dpr;
  board.append(canvas);
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  const unit = target.offsetWidth;
  const x = target.offsetLeft + unit / 2, y = target.offsetTop + unit / 2;
  const start = performance.now() - elapsed;
  const sparks = Array.from({ length: 32 }, () => Math.random() - .5);
  function paint(now) {
    const t = (now - start) / duration;
    if (!canvas.isConnected || t >= 1.65) { canvas.remove(); return; }
    ctx.clearRect(0, 0, board.clientWidth, board.clientHeight);
    const head = dragged ? 1 : Math.min(1, t * 1.4);
    const fade = Math.max(0, (t - .35) / 1.3);
    ctx.globalAlpha = 1 - fade;
    const steps = Math.max(10, Math.round(Math.hypot(dx, dy) / unit * 7));
    ctx.beginPath();
    for (let i = Math.floor(steps * fade); i <= steps * head; i++) {
      const f = 1 - i / steps;
      const jitter = sparks[i % sparks.length] * unit;
      const px = x + dx * f, py = y + dy * f;
      if (arcade) {
        ctx.fillStyle = ["#5ffaff", "#ff4e99", "#fff080"][i % 3];
        ctx.fillRect(px + jitter * .42, py - jitter * .42, unit * .13, unit * .13);
      } else {
        ctx.lineTo(px + jitter * .29, py - jitter * .37);
      }
    }
    if (!arcade) {
      ctx.lineJoin = "round";
      ctx.shadowBlur = unit * .19;
      ctx.shadowColor = "#05e5ff";
      ctx.strokeStyle = "#069dff";
      ctx.lineWidth = unit * .09;
      ctx.stroke();
      ctx.strokeStyle = "#eaffff";
      ctx.lineWidth = unit * .04;
      ctx.stroke();
    }
    if (head === 1) {
      for (let i = 0; i < 12; i++) {
        const radius = unit * (.3 + fade * (.7 + sparks[i]));
        ctx.fillStyle = arcade ? ["#ff548d", "#fff474", "#5efffe"][i % 3] : "#e9ffff";
        ctx.fillRect(x + radius * Math.cos(i * .524), y + radius * Math.sin(i * .524), unit * .07, unit * .07);
      }
    }
    requestAnimationFrame(paint);
  }
  requestAnimationFrame(paint);
}

function enableMoveInput(cells, pieces, { legalMoves, onMove, onPromotion }) {
  const byOrigin = moveTargets(pieces, legalMoves);
  let selected = null;
  let dragOrigin = null;

  function select(origin) {
    selected = origin;
    const targets = byOrigin.get(origin);
    for (const [square, cell] of cells) {
      const playable = byOrigin.has(square);
      const isTarget = targets?.has(square) ?? false;
      cell.tabIndex = playable || isTarget ? 0 : -1;
      cell.classList.toggle("square-playable", playable);
      cell.classList.toggle("square-selected", square === selected);
      cell.classList.toggle("square-target", isTarget);
      cell.classList.toggle("square-capture-target", isTarget && pieces.has(square));
      if (playable) cell.setAttribute("aria-pressed", String(square === selected));
    }
  }

  function play(from, to) {
    const choices = byOrigin.get(from)?.get(to);
    if (!choices) return false;

    select(null);
    if (choices.length === 1) onMove(choices[0]);
    else if (onPromotion) onPromotion([...choices]);
    else onMove(choices.find(move => move.endsWith("q")) ?? choices[0]);
    return true;
  }

  for (const [square, cell] of cells) {
    cell.addEventListener("click", () => {
      if (!play(selected, square)) {
        select(square !== selected && byOrigin.has(square) ? square : null);
      }
    });
    cell.addEventListener("dragover", event => {
      if (!byOrigin.get(dragOrigin)?.has(square)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    });
    cell.addEventListener("drop", event => {
      if (dragOrigin === null) return;
      event.preventDefault();
      const origin = dragOrigin;
      dragOrigin = null;
      play(origin, square);
    });

    if (!byOrigin.has(square)) continue;
    const icon = cell.querySelector(".board-piece");
    if (typeof PointerEvent !== "undefined") {
      bindDrag(cell, icon, square, select, play);
      continue;
    }
    icon.draggable = true;
    icon.addEventListener("dragstart", event => {
      dragOrigin = square;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", square);
      select(square);
    });
    icon.addEventListener("dragend", () => {
      dragOrigin = null;
    });
  }

  select(null);
}

export function renderBoard(
  container, fen, uciLine = [], blackAtBottom = false, lineMode = "played", interaction = null,
  { showLastArrow = true, lastMove: recordedMove } = {}
) {
  const { pieces, lastMove: replayedMove } = replayPosition(fen, uciLine);
  const lastMove = recordedMove ?? replayedMove;
  const fileOrder = blackAtBottom ? [...files].reverse() : [...files];
  const rankOrder = blackAtBottom ? [...ranks].reverse() : [...ranks];
  const cells = document.createDocumentFragment();
  const squares = new Map();
  const pieceDescriptions = [];
  const interactive = typeof interaction?.onMove === "function";
  for (const [rankIndex, rank] of rankOrder.entries()) {
    for (const [fileIndex, file] of fileOrder.entries()) {
      const square = file + rank;
      const cell = document.createElement(interactive ? "button" : "div");
      cell.dataset.square = square;
      if (interactive) {
        cell.type = "button";
        squares.set(square, cell);
      }
      const light = (files.indexOf(file) + Number(rank)) % 2 === 0;
      cell.className = light ? "board-square square-light" : "board-square square-dark";
      if (lastMove?.from === square) cell.classList.add("square-from");
      if (lastMove?.to === square) cell.classList.add("square-to");

      const piece = pieces.get(square);
      let squareLabel = square + ", empty";
      if (piece) {
        const type = piece.toLowerCase();
        const color = piece === type ? "black" : "white";
        squareLabel = color + " " + names[type] + " on " + square;
        pieceDescriptions.push(squareLabel);
        const icon = document.createElement("span");
        icon.className = "board-piece piece-" + color;
        icon.setAttribute("aria-hidden", "true");
        const drawing = document.createElement("img");
        drawing.src = "/static/pieces/cburnett/" + color[0] + type.toUpperCase() + ".svg";
        drawing.alt = "";
        drawing.draggable = false;
        icon.append(drawing);
        cell.append(icon);
      }

      if (fileIndex === 0) {
        const coordinate = document.createElement("span");
        coordinate.className = "board-coordinate coordinate-rank";
        coordinate.textContent = rank;
        cell.append(coordinate);
      }
      if (rankIndex === 7) {
        const coordinate = document.createElement("span");
        coordinate.className = "board-coordinate coordinate-file";
        coordinate.textContent = file;
        cell.append(coordinate);
      }
      if (showLastArrow && lastMove?.from === square) {
        const arrow = makeMoveArrow(lastMove, fileOrder, rankOrder, lineMode);
        if (arrow) cell.append(arrow);
      }
      if (interactive) cell.setAttribute("aria-label", squareLabel);
      cells.append(cell);
    }
  }
  const orientation = blackAtBottom ? "Black" : "White";
  const lastMoveLabel = lastMove ? " Last move: " + lastMove.from + " to " + lastMove.to + "." : "";
  container.classList.toggle("board-interactive", interactive);
  container.setAttribute("role", interactive ? "group" : "img");
  container.setAttribute("aria-label", orientation + " at bottom." + lastMoveLabel + " " + pieceDescriptions.join(", "));
  if (interactive) enableMoveInput(squares, pieces, {
    ...interaction,
    onPromotion: interaction.onPromotion ?? (choices =>
      pickPromotion(container, squares.get(choices[0].slice(2, 4)), choices, interaction.onMove)),
  });
  const signature = lastMove ? lastMove.from + lastMove.to + fen + uciLine.join("") : "";
  const changed = signature && signature !== container.lastAnimation;
  container.lastAnimation = signature;
  container.replaceChildren(cells);
  // Legal moves can arrive while a piece is still traveling. Continue on the
  // replacement cells without restarting the animation or duplicating the piece.
  if (changed) container.motion = { start: performance.now(), dragged: container.draggedMove === lastMove.from + lastMove.to };
  if (signature && container.motion) animateMove(container, container.motion.dragged, performance.now() - container.motion.start);
  container.draggedMove = null;
}


const gradeIcons = {
  book: "▤", good: "✓", excellent: "✓+", best: "★",
  great: "!", brilliant: "!!", inaccuracy: "?!", miss: "×",
  mistake: "?", blunder: "??"
};

export function paintMoveGrade(container, grade) {
  const previous = container.querySelector(".board-move-grade");
  if (previous?.dataset.grade === grade) return;
  previous?.remove();
  if (!Object.hasOwn(gradeIcons, grade)) return;

  const target = container.querySelector(".square-to");
  if (!target) return;
  const badge = document.createElement("span");
  badge.className = "board-move-grade grade-" + grade;
  badge.dataset.grade = grade;
  badge.textContent = gradeIcons[grade];
  badge.title = grade[0].toUpperCase() + grade.slice(1);
  badge.setAttribute("role", "img");
  badge.setAttribute("aria-label", badge.title + " move");
  target.append(badge);
}

export function paintRecommendation(container, fen, uci, blackAtBottom) {
  container.querySelector(".analysis-recommendation")?.remove();
  if (!fen || !uci) return;
  const { lastMove } = replayPosition(fen, [uci]);
  const arrow = paintBoardArrow(container, lastMove, blackAtBottom, "best");
  if (!arrow) return;
  arrow.classList.add("analysis-recommendation");
  arrow.style.opacity = ".9";
}

export function paintBoardArrow(container, move, blackAtBottom, mode) {
  if (!move || !/^[a-h][1-8]$/.test(move.from) || !/^[a-h][1-8]$/.test(move.to)) return;
  const fileOrder = blackAtBottom ? [...files].reverse() : [...files];
  const rankOrder = blackAtBottom ? [...ranks].reverse() : [...ranks];
  const arrow = makeMoveArrow(move, fileOrder, rankOrder, mode);
  if (arrow) container.querySelector(`[data-square="${move.from}"]`)?.append(arrow);
  return arrow;
}
