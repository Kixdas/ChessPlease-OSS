// Keep prose intact and link only the first relevant mention of each concept.
export function splitTerms(text, findings, registry) {
  const ranges = [];
  const seen = new Set();
  for (const finding of findings ?? []) {
    const concept = registry?.[finding.concept_id];
    if (!concept || seen.has(concept.id)) continue;
    const terms = [concept.name, ...concept.aliases].sort((a, b) => b.length - a.length);
    for (const term of terms) {
      const escaped = term.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&");
      const occurrences = text.matchAll(new RegExp("\\b" + escaped + "\\b", "gi"));
      const match = [...occurrences].find(item => ranges.every(range =>
        item.index + item[0].length <= range.start || item.index >= range.end));
      if (!match) continue;
      ranges.push({ start: match.index, end: match.index + match[0].length, concept, finding });
      seen.add(concept.id);
      break;
    }
  }
  ranges.sort((a, b) => a.start - b.start);
  const parts = [];
  let cursor = 0;
  for (const range of ranges) {
    if (range.start > cursor) parts.push({ text: text.slice(cursor, range.start) });
    parts.push({ text: text.slice(range.start, range.end), concept: range.concept, finding: range.finding });
    cursor = range.end;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor) });
  return parts;
}

export function makeTerminology(panel, { canHighlight, onHighlight, clearHighlight, squareReferences }) {
  const name = panel.querySelector("h4");
  const definition = panel.querySelector(".term-definition");
  const detail = panel.querySelector(".term-detail");
  const context = panel.querySelector(".term-context");
  const highlight = panel.querySelector(".term-highlight");
  let current;
  const painted = new WeakMap();

  function close(restoreFocus = false) {
    if (!current) return;
    const { button } = current;
    current = null;
    panel.hidden = true;
    button.setAttribute("aria-expanded", "false");
    clearHighlight();
    if (restoreFocus && button.isConnected) button.focus();
  }

  function open(button, part) {
    if (current?.button === button) {
      close();
      return;
    }
    close();
    const { concept, finding } = part;
    current = { button, finding };
    name.textContent = concept.name;
    definition.textContent = concept.definition;
    detail.hidden = !concept.detail;
    detail.textContent = concept.detail ?? "";
    context.hidden = !finding.pieces?.length;
    const squares = finding.pieces?.map(piece => piece.piece + " on " + piece.square).join(" · ") ?? "";
    if (squareReferences) squareReferences.render(context, squares);
    else context.textContent = squares;
    highlight.hidden = !canHighlight(finding);
    highlight.setAttribute("aria-pressed", "false");
    button.setAttribute("aria-expanded", "true");
    panel.hidden = false;
    const bounds = button.getBoundingClientRect();
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    panel.style.left = Math.max(8, Math.min(bounds.left, window.innerWidth - width - 8)) + "px";
    panel.style.top = Math.max(8, bounds.bottom + height + 8 <= window.innerHeight
      ? bounds.bottom + 6 : bounds.top - height - 6) + "px";
    panel.querySelector(".term-close").focus({ preventScroll: true });
  }

  highlight.addEventListener("click", () => {
    if (!current || !canHighlight(current.finding)) return;
    const active = highlight.getAttribute("aria-pressed") === "true";
    if (active) clearHighlight();
    else onHighlight(current.finding);
    highlight.setAttribute("aria-pressed", String(!active));
  });
  panel.querySelector(".term-close").addEventListener("click", () => close(true));
  document.addEventListener("pointerdown", event => {
    if (current && !panel.contains(event.target) && !current.button.contains(event.target)) close();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && current) {
      event.preventDefault();
      close(true);
    }
  });

  return {
    close,
    render(container, text, findings, registry) {
      const previous = painted.get(container);
      if (previous?.text === text && previous.findings === findings && previous.registry === registry) return;
      painted.set(container, { text, findings, registry });
      if (current && container.contains(current.button)) close();
      const parts = splitTerms(text, findings, registry);
      container.replaceChildren(...parts.map(part => {
        if (!part.concept) return squareReferences?.fragment(part.text) ?? document.createTextNode(part.text);
        const button = document.createElement("button");
        button.type = "button";
        button.className = "tactic-term";
        button.textContent = part.text;
        button.setAttribute("aria-expanded", "false");
        button.setAttribute("aria-controls", panel.id);
        button.addEventListener("click", () => open(button, part));
        return button;
      }));
      squareReferences?.paint();
    }
  };
}
