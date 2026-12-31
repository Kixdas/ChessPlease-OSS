// A ply is one move by one side. The caller owns the line and any saved progress.
export function moveNavigation(container, onStep, { backId, nextId, jumps = false } = {}) {
  container.classList.add("move-nav");
  container.setAttribute("role", "group");
  container.setAttribute("aria-label", "Move navigation");

  function button(id, label, glyph, key, offset) {
    const node = document.createElement("button");
    node.type = "button";
    node.className = "secondary";
    if (id) node.id = id;
    node.textContent = glyph;
    node.disabled = true;
    node.title = label;
    node.setAttribute("aria-label", label);
    node.setAttribute("aria-keyshortcuts", key);
    node.addEventListener("click", () => onStep(offset));
    container.append(node);
    return node;
  }

  const first = jumps && button("first-move", "Starting position", "│‹", "ArrowUp", -Infinity);
  const previous = button(backId, "Previous move", "←", "ArrowLeft", -1);
  const next = button(nextId, "Next move", "→", "ArrowRight", 1);
  const last = jumps && button("last-move", "Last move", "›│", "ArrowDown", Infinity);
  return (ply, length) => {
    previous.disabled = ply <= 0;
    next.disabled = ply >= length;
    if (jumps) {
      first.disabled = previous.disabled;
      last.disabled = next.disabled;
    }
  };
}

// A variation can start from an exploration inside a reviewed game.
export function replayLine(preview, exploration, game, moveIndex) {
  if (preview) return { kind: "preview", ply: preview.step, length: preview.uci.length };
  if (exploration) return { kind: "exploration", ply: exploration.step, length: exploration.moves.length };
  return { kind: "game", ply: game ? moveIndex + 1 : 0, length: game?.moves.length ?? 0 };
}

// Keep a phone user who just tapped a control below the board oriented.
export function revealReplay(board, controls) {
  const top = board.getBoundingClientRect().top;
  const bottom = controls.getBoundingClientRect().bottom;
  if ((top < 0 || bottom > innerHeight) && bottom - top <= innerHeight) {
    board.scrollIntoView({ block: "start" });
  }
}

// Small embedded players have their own keyboard scope, unlike the full review workspace.
export function bindReplayKeys(panel, step) {
  panel.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    step(event.key === "ArrowLeft" ? -1 : 1);
  });
}
