import { renderBoard } from "./board.js?v=course1";

const root = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const draftKey = "chessplease.scoresheet.draft";
const board = document.querySelector("#sheet-board");
const turn = document.querySelector("#sheet-turn");
const status = document.querySelector("#sheet-status");
const undo = document.querySelector("#sheet-undo");
const flip = document.querySelector("#sheet-flip");
const review = document.querySelector("#sheet-review");
const download = document.querySelector("#sheet-export");
const notation = document.querySelector("#sheet-notation");
const notationForm = document.querySelector("#sheet-notation-form");
const gap = document.querySelector("#sheet-gap");
const gapForm = document.querySelector("#sheet-gap-form");
const gapStatus = document.querySelector("#sheet-gap-status");
const continuation = document.querySelector("#sheet-continuation");
const candidates = document.querySelector("#sheet-candidates");
const select = document.querySelector("#sheet-candidate");
const confirm = document.querySelector("#sheet-confirm");
const movesTable = document.querySelector("#sheet-moves");
const white = document.querySelector("#sheet-white");
const black = document.querySelector("#sheet-black");

let game;
let busy = false;
let matches = [];
let blackAtBottom = false;
let manualFlip = false;
let linkedNames = [];
let confirmedContinuation = "";
let finding = false;
let placeholder = null;
let marking = false;
let editingIndex;
const placeholderButton = document.querySelector("#sheet-placeholder");
const moveMenu = document.querySelector("#sheet-move-menu");

function moveKeys() {
  return game?.line.map(move => move.uci) ?? [];
}

async function request(path, payload) {
  const response = await fetch(path, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(typeof result.detail === "string" ? result.detail : "Couldn’t read those moves.");
  return result;
}

function saveDraft() {
  if (!game) return;
  try {
    sessionStorage.setItem(draftKey, JSON.stringify({ moves: moveKeys(), white: white.value, black: black.value, blackAtBottom, manualFlip, placeholder }));
  } catch { /* The scoresheet still works without browser storage. */ }
}

function setBusy(value) {
  busy = value;
  undo.disabled = busy || !game?.line.length;
  review.disabled = download.disabled = undo.disabled || placeholder !== null;
  placeholderButton.disabled = busy || placeholder !== null || !game?.legal_moves.length;
  placeholderButton.setAttribute("aria-pressed", String(marking));
  notationForm.querySelector("button").disabled = busy || !game?.legal_moves.length;
  gapForm.querySelector("button").disabled = busy || finding || !game?.legal_moves.length;
  confirm.disabled = busy || finding;
}

function resetCandidates() {
  matches = [];
  confirmedContinuation = "";
  candidates.hidden = true;
  gapStatus.textContent = "";
}

function showBoard() {
  const moves = moveKeys();
  const preview = !candidates.hidden && matches[Number(select.value)];
  const interaction = game?.legal_moves.length && !preview && !busy
    ? { legalMoves: game.legal_moves, onMove: play } : null;
  renderBoard(board, root, preview ? [...moves, preview.uci] : moves, blackAtBottom, "played", interaction);
  const side = game?.color === "black" ? "Black" : "White";
  const number = Math.floor(moves.length / 2) + 1;
  turn.textContent = preview ? "Possible move " + preview.san : game?.outcome
    ? "Game ended · " + game.outcome.result
    : `Move ${number} · ${side} to move`;
}

function paintMoves() {
  const rows = [];
  for (let index = 0; index < game.line.length; index += 2) {
    const row = document.createElement("tr");
    const moveNumber = document.createElement("th");
    moveNumber.scope = "row";
    moveNumber.textContent = String(index / 2 + 1);
    row.append(moveNumber);
    for (const move of [game.line[index], game.line[index + 1]]) {
      const cell = document.createElement("td");
      if (move) {
        const ply = index + (row.cells.length - 1);
        const button = document.createElement("button");
        button.type = "button";
        button.className = "text-button";
        button.textContent = move.san + (ply === placeholder ? " ?" : "");
        button.setAttribute("aria-label", button.textContent + " move actions");
        const open = event => {
          event.preventDefault();
          editingIndex = ply;
          document.querySelector("#sheet-confirm-placeholder").hidden = ply !== placeholder;
          moveMenu.returnValue = "";
          moveMenu.showModal();
        };
        button.addEventListener("click", open);
        button.addEventListener("contextmenu", open);
        cell.append(button);
      }
      row.append(cell);
    }
    rows.push(row);
  }
  movesTable.replaceChildren(...rows);
  document.querySelector("#sheet-empty").hidden = Boolean(rows.length);
  const scrolling = movesTable.closest(".sheet-moves-scroll");
  scrolling.scrollTop = scrolling.scrollHeight;
}

async function update(moves, typed, pendingPlaceholder = placeholder) {
  if (busy) return false;
  resetCandidates();
  setBusy(true);
  status.textContent = game ? "Checking moves…" : "Loading the board…";
  try {
    game = await request("/api/scoresheet", { moves, notation: typed });
    placeholder = pendingPlaceholder !== null && pendingPlaceholder < game.line.length ? pendingPlaceholder : null;
    paintMoves();
    saveDraft();
    status.textContent = placeholder === null ? "" : "Provisional move marked ?. Confirm or edit it before reviewing.";
    return true;
  } catch (error) {
    status.textContent = error.message;
    return false;
  } finally {
    setBusy(false);
    showBoard();
  }
}

function play(uci) {
  const moves = moveKeys();
  const next = marking ? moves.length : placeholder;
  marking = false;
  update([...moves, uci], undefined, next);
}

function armPlaceholder() {
  if (placeholderButton.disabled) return;
  marking = !marking;
  placeholderButton.setAttribute("aria-pressed", String(marking));
  status.textContent = marking ? "Play a provisional move, then keep entering the game." : "";
}

placeholderButton.addEventListener("click", armPlaceholder);
board.addEventListener("contextmenu", event => { event.preventDefault(); armPlaceholder(); });

moveMenu.addEventListener("close", async () => {
  const action = moveMenu.returnValue;
  if (busy || !["edit", "delete", "confirm"].includes(action)) return;
  const index = editingIndex;
  const original = game.line[index];
  if (action === "confirm") {
    placeholder = null;
    paintMoves();
    saveDraft();
    setBusy(false);
    status.textContent = "Placeholder confirmed.";
    return;
  }
  const replacement = action === "edit" ? window.prompt("Enter the replacement move in chess notation.", original.san) : null;
  if (action === "edit" && !replacement?.trim()) return;
  const moves = moveKeys();
  const nextPlaceholder = placeholder === index ? null : action === "delete" && placeholder > index ? placeholder - 1 : placeholder;
  setBusy(true);
  try {
    const updated = await request("/api/position/edit", {
      fen: root, moves: moves.slice(0, index), replacement: replacement?.trim(),
      following: moves.slice(index + 1),
    });
    setBusy(false);
    await update(updated.moves, undefined, nextPlaceholder);
  } catch (error) {
    status.textContent = error.message + " Your scoresheet is intact.";
  } finally {
    setBusy(false);
  }
});

undo.addEventListener("click", () => {
  marking = false;
  update(moveKeys().slice(0, -1));
});
flip.addEventListener("click", () => {
  manualFlip = true;
  blackAtBottom = !blackAtBottom;
  flip.setAttribute("aria-pressed", String(blackAtBottom));
  showBoard();
  saveDraft();
});
function orientForPlayer() {
  const matches = field => linkedNames.includes(field.value.trim().toLowerCase());
  if (!manualFlip && matches(white) !== matches(black) && blackAtBottom !== matches(black)) {
    blackAtBottom = matches(black);
    flip.setAttribute("aria-pressed", String(blackAtBottom));
    showBoard();
  }
  saveDraft();
}
for (const player of [white, black]) player.addEventListener("input", orientForPlayer);

async function loadPlayerNames() {
  const session = await fetch("/api/accounts/session", { cache: "no-store" });
  if (!session.ok || (await session.json()).account_setup !== "ready") return;
  const result = await fetch("/api/accounts/settings", {
    cache: "no-store", headers: { "X-ChessPlease-Account": "1" },
  });
  if (!result.ok) return;
  const settings = await result.json();
  linkedNames = [settings.chesscom_username, settings.lichess_username].filter(Boolean).map(name => name.toLowerCase());
  orientForPlayer();
}
notationForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (await update(moveKeys(), notation.value.trim())) notation.value = "";
});

function previewCandidate() {
  const move = matches[Number(select.value)];
  document.querySelector("#sheet-candidate-line").textContent =
    "With the written moves: " + [move.san, ...move.continuation.slice(0, 6).map(item => item.san)].join(" ");
  showBoard();
}

gapForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (busy || finding) return;
  resetCandidates();
  const keys = moveKeys();
  const text = continuation.value.trim();
  finding = true;
  setBusy(false);
  gapStatus.textContent = "Checking legal continuations…";
  try {
    const result = await request("/api/scoresheet/gap", { moves: keys, notation: text });
    if (!gap.open || busy || text !== continuation.value.trim() || keys.join() !== moveKeys().join()) return;
    matches = result.candidates;
    if (!matches.length) {
      gapStatus.textContent = "No legal move fits. Check the moves after the gap for a typo.";
      return;
    }
    confirmedContinuation = text;
    select.replaceChildren(...matches.map((move, index) => new Option(move.san, index)));
    candidates.hidden = false;
    gapStatus.textContent = matches.length === 1 ? "One move fits. Confirm it before adding it to your game."
      : `${matches.length} moves fit. Check a candidate on the board, or add more written moves to narrow it down.`;
    previewCandidate();
  } catch (error) {
    if (gap.open && text === continuation.value.trim() && keys.join() === moveKeys().join()) gapStatus.textContent = error.message;
  } finally {
    finding = false;
    setBusy(busy);
  }
});
continuation.addEventListener("input", () => { resetCandidates(); showBoard(); });
gap.addEventListener("toggle", () => {
  if (!gap.open) { resetCandidates(); showBoard(); }
});
select.addEventListener("change", previewCandidate);
confirm.addEventListener("click", async () => {
  const move = matches[Number(select.value)];
  if (!move || confirmedContinuation !== continuation.value.trim()) return;
  if (await update([...moveKeys(), move.uci, ...move.continuation.map(item => item.uci)])) {
    continuation.value = "";
    gap.open = false;
  }
});

async function exportGame(openReview) {
  if (busy || placeholder !== null) return;
  setBusy(true);
  try {
    const { pgn } = await request("/api/position/export", { fen: root, moves: moveKeys(), white: white.value, black: black.value });
    if (openReview) {
      try {
        sessionStorage.setItem("chessplease.scoresheet.review", pgn);
        location.assign("/review?source=scoresheet");
        return;
      } catch {
        status.textContent = "Browser storage is blocked. Import the downloaded PGN in Game Review.";
      }
    }
    const url = URL.createObjectURL(new Blob([pgn], { type: "application/x-chess-pgn" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "chessplease-scoresheet.pgn";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    status.textContent = error.message;
  } finally {
    setBusy(false);
  }
}
review.addEventListener("click", () => exportGame(true));
download.addEventListener("click", () => exportGame(false));

let draft;
try { draft = JSON.parse(sessionStorage.getItem(draftKey)); } catch { /* Start with an empty scoresheet. */ }
white.value = draft?.white ?? "";
black.value = draft?.black ?? "";
blackAtBottom = Boolean(draft?.blackAtBottom);
manualFlip = draft?.manualFlip ?? blackAtBottom;
loadPlayerNames().catch(() => {}); // A scoresheet can also be used without an account.
flip.setAttribute("aria-pressed", String(blackAtBottom));
showBoard();
if (!await update(Array.isArray(draft?.moves) ? draft.moves : [], undefined, Number.isInteger(draft?.placeholder) ? draft.placeholder : null) && draft?.moves?.length) await update([]);
