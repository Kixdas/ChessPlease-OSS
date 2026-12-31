import { Chess } from "./chess-rules-1.4.0.js";
import { renderBoard } from "./board.js?v=review-polish";

const source = new URLSearchParams(location.search).get("utm_source") || "direct";
function openBeta() {
  document.querySelector("footer details").open = true;
  document.querySelector("#beta-password").focus();
}
function checkBetaLink() {
  if (location.hash === "#unlock" || location.hash.startsWith("#reset-password=")) openBeta();
}
window.addEventListener("hashchange", checkBetaLink);
document.querySelector('a[href="#unlock"]').addEventListener("click", event => {
  event.preventDefault();
  openBeta();
});
checkBetaLink();

for (const form of document.querySelectorAll("form")) {
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const button = form.querySelector("button");
    if (button.disabled) return;
    const status = form.querySelector('[role="status"]');
    const fields = new FormData(form);
    const joining = form.id === "join";
    const body = joining
      ? { email: fields.get("email"), age_confirmed: fields.has("age_confirmed"), source }
      : { password: fields.get("password") };
    status.textContent = "";
    button.disabled = true;
    try {
      const response = await fetch("/api/waitlist/" + form.id, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-ChessPlease-Account": "1" },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(typeof result.detail === "string" ? result.detail : "Check your entry and try again.");
      form.reset();
      if (joining) {
        form.classList.add("joined");
        for (const field of form.querySelectorAll("label, .fields")) field.hidden = true;
        status.textContent = "You’re on the list. We’ll email you when review opens.";
        const preview = document.createElement("a");
        preview.href = document.querySelector("header nav a").href;
        preview.textContent = "Explore the read-only preview →";
        form.append(preview);
      }
      else location.replace(location.hash.startsWith("#reset-password=") ? "/review" + location.hash : "/");
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
}

// The Opera Game after 15...Nxd7. Replay the same line for the guided demo and board input.
const fen = "4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 0 16";
const line = ["b3b8", "d7b8", "d1d8"];
const notes = [
  "Can you find Morphy’s sacrifice? Play a move on the board or step through the finish.",
  "Qb8+! The queen checks along the back rank. Only the knight on d7 can stop it.",
  "Nxb8 pulls the knight off the d-file. Now deliver checkmate with White.",
  "Rd8# ends it. The bishop on g5 protects the rook. Giving up the queen cleared the way.",
];
const demo = document.querySelector(".demo");
const board = demo.querySelector(".board");
const feedback = demo.querySelector("#feedback");
const previous = demo.querySelector("#previous");
const advance = demo.querySelector("#advance");
const hint = demo.querySelector("#hint");
let ply = 0;

function display(next) {
  const focusedBoard = board.contains(document.activeElement);
  ply = next;
  demo.querySelector("#challenge").textContent = [
    "White to move · Mate in two", "Black to move · In check", "White to move · Mate in one", "Checkmate · White wins",
  ][ply];
  const chess = new Chess(fen);
  const played = line.slice(0, ply);
  for (const move of played) chess.move({ from: move.slice(0, 2), to: move.slice(2) });
  const legal = chess.moves({ verbose: true });
  const interaction = {
    legalMoves: legal.map(move => move.lan),
    onMove(move) {
      if (move === line[ply]) {
        display(ply + 1);
        return;
      }
      const san = legal.find(candidate => candidate.lan === move).san;
      feedback.textContent = ply === 0
        ? san + " misses the mate in two. Try a check that forces the knight away from d7."
        : san + " gives Black another turn. Look for a check along the back rank.";
    },
  };
  renderBoard(board, fen, played, false, "best", chess.isCheckmate() ? null : interaction);
  feedback.textContent = notes[ply];
  if (focusedBoard || (!ply && document.activeElement === previous)) advance.focus({ preventScroll: true });
  previous.disabled = !ply;
  hint.hidden = ply === line.length;
  advance.textContent = ["Show move →", "Black’s reply →", "Show mate →", "Try again"][ply];
}

hint.onclick = () => {
  const square = line[ply].slice(0, 2);
  board.querySelector('[data-square="' + square + '"]').classList.add("puzzle-hint-square");
  feedback.textContent = [
    "The knight blocks your rook. Use the queen on b3 to pull it away with check.",
    "Black must capture the queen. Which knight can reach b8?",
    "Your rook has a clear run up the d-file. The bishop guards the landing square.",
  ][ply];
};
previous.onclick = () => display(ply - 1);
advance.onclick = () => display((ply + 1) % (line.length + 1));
demo.addEventListener("keydown", event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.key === "ArrowLeft" && ply > 0) display(ply - 1);
  else if (event.key === "ArrowRight" && ply < line.length) display(ply + 1);
  else return;
  event.preventDefault();
  advance.focus({ preventScroll: true });
});
display(0);
