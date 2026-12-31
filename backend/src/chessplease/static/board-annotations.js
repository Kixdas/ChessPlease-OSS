import { paintBoardArrow } from "./board.js?v=review-polish";

export function boardSquare(board, square) {
  return /^[a-h][1-8]$/.test(square) ? board.querySelector(`[data-square="${square}"]`) : null;
}

export function connectBoardMarks(board, isFlipped) {
  const arrows = new Map();
  const highlights = new Set();
  let drag;

  function paint() {
    for (const square of board.querySelectorAll(".square-user-highlight")) square.classList.remove("square-user-highlight");
    for (const square of highlights) boardSquare(board, square)?.classList.add("square-user-highlight");
    for (const arrow of board.querySelectorAll(".arrow-user")) arrow.remove();
    for (const move of arrows.values()) paintBoardArrow(board, move, isFlipped(), "user");
    if (drag?.to && !arrows.has(drag.from + drag.to)) {
      const arrow = paintBoardArrow(board, drag, isFlipped(), "user");
      if (arrow) arrow.style.opacity = ".55";
    }
  }

  function clear() {
    arrows.clear();
    highlights.clear();
    drag = undefined;
    paint();
  }

  function squareAt(event) {
    const cell = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-square]");
    return board.contains(cell) ? cell.dataset.square : undefined;
  }

  board.addEventListener("contextmenu", event => event.preventDefault());
  board.addEventListener("pointerdown", event => {
    if (event.button === 0 && !board.hasAttribute("data-drawing") && (arrows.size || highlights.size)) clear();
    if (event.button !== 2 || drag) return;
    const from = squareAt(event);
    if (!from) return;
    event.preventDefault();
    drag = { from, pointerId: event.pointerId };
    board.setPointerCapture(event.pointerId);
  });
  board.addEventListener("pointermove", event => {
    if (drag?.pointerId !== event.pointerId) return;
    const to = squareAt(event);
    if (to === drag.to) return;
    drag.to = to;
    paint();
  });
  board.addEventListener("pointerup", event => {
    if (drag?.pointerId !== event.pointerId || event.button !== 2) return;
    const { from } = drag;
    const to = squareAt(event);
    drag = undefined;
    if (to) toggle(from, to);
    else paint();
  });
  board.addEventListener("lostpointercapture", event => {
    if (drag?.pointerId !== event.pointerId) return;
    drag = undefined;
    paint();
  });
  function toggle(from, to) {
    if (from === to) {
      if (!highlights.delete(from)) highlights.add(from);
    } else {
      const key = from + to;
      if (!arrows.delete(key)) arrows.set(key, { from, to });
    }
    paint();
  }
  return { clear, paint, toggle };
}

// Match a whole coaching cue before looking for individual moves or coordinates.
// Preserve lowercase pawn files and uppercase piece names in SAN.
const piece = "(?:pawn|knight|bishop|rook|queen|king)";
const cue = new RegExp(String.raw`\b(?:(?:(?:push|drive|guide|move|bring|chase|force)s?\s+)?(?:(?:the|your|their)\s+)?(?:(?:defending|attacking|white|black)\s+)?${piece}\s+(?:to|towards?|onto|reaches|lands on)|${piece}\s+(?:on|at))\s+([a-h][1-8])\b`, "gi");
const notation = /\b(?:(?:[KQRBN](?:[a-h][1-8]?|[1-8])?x?|[a-h]x)?([a-h][1-8])(?:=[QRBN])?\b|O-O(?:-O)?\b)[+#]?/g;

export function* boardReferences(text) {
  let end = 0;
  const matches = [...text.matchAll(cue), ...text.matchAll(notation)].sort((a, b) => a.index - b.index);
  for (const match of matches) {
    if (match.index < end) continue;
    end = match.index + match[0].length;
    yield { label: match[0], index: match.index, square: match[1]?.toLowerCase() };
  }
}

let pathModule;
export function createSquareReferences(board, context) {
  const rendered = new WeakMap();
  let hovered;
  let focused;
  let generation = 0;

  function paint() {
    const version = ++generation;
    const active = hovered?.isConnected ? hovered : focused;
    board.querySelector(".square-reference-highlight")?.classList.remove("square-reference-highlight");
    for (const arrow of board.querySelectorAll(".arrow-reference")) arrow.remove();
    if (!active?.isConnected || active.closest("[hidden]")) return;
    const square = active.dataset.boardSquare;
    boardSquare(board, square)?.classList.add("square-reference-highlight");
    if (!context) return;
    pathModule ??= import("./reference-path.js");
    pathModule.then(({ referencePath }) => {
      if (generation !== version || !active.isConnected) return;
      const route = referencePath(context(active), active.textContent, square);
      const flipped = board.firstElementChild?.dataset.square === "h1";
      for (const move of route) paintBoardArrow(board, move, flipped, "reference");
      if (!square && route.length) boardSquare(board, route.at(-1).to)?.classList.add("square-reference-highlight");
    }).catch(() => {}); // Keep the destination visible if move lookup is unavailable.
  }

  function fragment(text) {
    const content = document.createDocumentFragment();
    let cursor = 0;
    for (const { label, index, square } of boardReferences(text)) {
      content.append(text.slice(cursor, index));
      const button = document.createElement("button");
      button.type = "button";
      button.className = "square-reference";
      if (square) button.dataset.boardSquare = square;
      button.textContent = label;
      button.addEventListener("pointerenter", () => { hovered = button; paint(); });
      button.addEventListener("pointerleave", () => { if (hovered === button) hovered = undefined; paint(); });
      button.addEventListener("focus", () => { focused = button; paint(); });
      button.addEventListener("blur", () => { if (focused === button) focused = undefined; paint(); });
      button.addEventListener("click", () => button.focus());
      content.append(button);
      cursor = index + label.length;
    }
    content.append(text.slice(cursor));
    return content;
  }

  return {
    fragment,
    paint,
    clear() {
      hovered = focused = undefined;
      paint();
    },
    render(container, text) {
      if (rendered.get(container) === text && container.textContent === text) return;
      rendered.set(container, text);
      container.replaceChildren(fragment(text));
      paint();
    },
  };
}
