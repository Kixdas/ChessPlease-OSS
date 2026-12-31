import { bindReplayKeys, moveNavigation, revealReplay } from "./move-navigation.js";
import { renderBoard } from "./board.js?v=review-polish";
import { createSquareReferences } from "./board-annotations.js?v=lesson-controls-2";

const panels = [...document.querySelectorAll("[data-preview]")];
const links = [...document.querySelectorAll(".preview-nav a")];
const boards = {
  review: ["preview-review-board", "rnbqkb1r/ppp1ppp1/5n1p/6N1/8/3B4/PPP2PPP/RNBQK2R w KQkq - 0 6", true,
    ["g5f7", "e8f7", "d3g6", "f7g6", "d1d8"]],
  puzzles: ["preview-puzzle-board", "4k3/7q/8/3N4/8/8/8/4K3 w - - 0 1", false, ["d5f6"]],
  lessons: ["preview-lesson-board", "rnb2rk1/ppqb1ppp/2n1p3/3pP3/3P4/3B1N2/PPP2PPP/1NBQ1RK1 w - - 0 1", false,
    ["d3h7", "g8h7", "f3g5", "h7h8", "d1h5", "h8g8", "h5h7"]],
  "daily-puzzle": ["preview-daily-board", "1r2k1r1/pbppnp1p/1b3P2/8/Q7/B1PB1q2/P4PPP/3R2K1 w - - 0 21", false,
    ["a4d7", "e8d7", "d3f5"]],
};

function showSection() {
  const id = location.hash.slice(1);
  const selected = panels.find(panel => panel.id === id) ?? panels[0];
  for (const panel of panels) panel.hidden = panel !== selected;
  for (const link of links) {
    if (link.hash === "#" + selected.id) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  const sampleBoard = boards[selected.id];
  if (sampleBoard) {
    const [boardId, fen, flipped, line] = sampleBoard;
    const board = document.getElementById(boardId);
    if (!board.childElementCount) {
      const frame = document.createElement("div");
      const nav = document.createElement("div");
      board.replaceWith(frame);
      frame.append(board, nav);
      let shown = [];
      const references = createSquareReferences(board, () => ({ fen, shown, lines: [line] }));
      const updateNavigation = moveNavigation(nav, step);
      function step(offset) {
        const ply = Math.min(line.length, Math.max(0, shown.length + offset));
        shown = line.slice(0, ply);
        renderBoard(board, fen, shown, flipped, "played");
        updateNavigation(ply, line.length);
        if (offset) revealReplay(board, nav);
        references.paint();
      }
      bindReplayKeys(frame, step);
      step(0);
      for (const text of selected.querySelectorAll(".preview-card p")) {
        references.render(text, text.textContent);
      }
    }
  }
}

window.addEventListener("hashchange", showSection);
showSection();
