function action(label, className, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = label;
  button.addEventListener("click", onClick);
  return button;
}

export function paintEngineLines(list, lines, { displayScore, moveName, onSelect, bindPreview }) {
  const rows = lines.map((line, index) => {
    const row = document.createElement("li");
    row.className = "engine-line";
    const score = document.createElement("span");
    score.className = "line-score";
    score.textContent = displayScore(line.evaluation);
    if (score.textContent.startsWith("+")) score.dataset.side = "white";
    if (score.textContent.startsWith("−")) score.dataset.side = "black";
    score.title = "Evaluation from White’s perspective";

    const moves = document.createElement("div");
    moves.className = "engine-line-moves";
    const buttons = line.san.map((san, offset) => {
      const text = moveName(san, offset);
      const ply = offset + 1;
      let canExplore;
      const button = action(text, "engine-move", () => {
        if (!canExplore || canExplore()) onSelect(line, ply);
      });
      canExplore = bindPreview?.(button, line, ply, text);
      return button;
    });
    moves.append(...buttons);

    const toggle = action("▾", "engine-line-toggle", () => {
      const expanded = row.classList.toggle("expanded");
      toggle.textContent = expanded ? "▴" : "▾";
      toggle.setAttribute("aria-expanded", String(expanded));
      toggle.setAttribute("aria-label", (expanded ? "Collapse" : "Expand") + " line " + (index + 1));
      buttons.forEach((button, offset) => { button.hidden = !expanded && offset >= 5; });
    });
    toggle.hidden = buttons.length <= 5;
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-label", "Expand line " + (index + 1));
    buttons.forEach((button, offset) => { button.hidden = offset >= 5; });
    row.append(score, moves, toggle);
    return row;
  });
  list.replaceChildren(...rows);
}

export function makeTrail({ label, sans, step, moveName, onStep, onReturn, returnLabel, comments, commentsBefore, onAction }) {
  const trail = document.createElement("div");
  trail.className = "variation-trail";
  const heading = document.createElement("span");
  heading.className = "variation-label";
  heading.textContent = label;
  trail.append(heading);

  const start = action("Start", "variation-step", () => onStep(0));
  if (step === 0) start.setAttribute("aria-current", "step");
  trail.append(start);
  sans.forEach((san, index) => {
    const ply = index + 1;
    const button = action(moveName(san, index), "variation-step", () => onStep(ply));
    if (onAction) bindMoveAnnotation(button, commentsBefore[index], comments[index], event => onAction(ply, event));
    if (ply === step) button.setAttribute("aria-current", "step");
    trail.append(button);
  });
  trail.append(action(returnLabel, "variation-return", onReturn));
  return trail;
}

export function bindMoveAnnotation(button, before, after, open) {
  for (const [comment, where] of [[before, "before"], [after, "after"]]) {
    if (!comment) continue;
    const note = document.createElement("span");
    note.className = "move-comment-note";
    note.textContent = comment;
    note.setAttribute("aria-label", "Comment " + where + ": " + comment);
    if (where === "before") button.prepend(note);
    else button.append(note);
  }
  button.addEventListener("contextmenu", event => {
    event.preventDefault();
    open(event);
  });
}
