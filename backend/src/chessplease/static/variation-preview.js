import { renderBoard } from "./board.js?v=cburnett";

export function previewPrefix(line, ply) {
  if (!Number.isInteger(ply) || ply < 1 || ply > line.uci.length) return [];
  return line.uci.slice(0, ply);
}

export function createVariationPreview(panel, { isEnabled, isFlipped }) {
  const diagram = panel.querySelector(".variation-mini");
  const caption = panel.querySelector(".preview-caption");
  let openButton;
  let touchButton;

  function close() {
    openButton = null;
    touchButton = null;
    panel.hidden = true;
  }

  function show(button, fen, line, ply, label) {
    if (!isEnabled() || !fen) return;
    const prefix = previewPrefix(line, ply);
    if (!prefix.length) return;
    renderBoard(diagram, fen, prefix, isFlipped(), "best", null, { showLastArrow: false });
    openButton = button;
    caption.textContent = label + (touchButton === button ? " · Tap again to explore" : "");
    panel.hidden = false;
    const bounds = button.getBoundingClientRect();
    panel.style.left = Math.max(8, Math.min(bounds.left, window.innerWidth - panel.offsetWidth - 8)) + "px";
    panel.style.top = Math.max(8, bounds.top > panel.offsetHeight + 10
      ? bounds.top - panel.offsetHeight - 6 : bounds.bottom + 6) + "px";
  }

  document.addEventListener("pointerdown", event => {
    if (openButton && !openButton.contains(event.target)) close();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && openButton) close();
  });
  window.addEventListener("resize", close);
  window.addEventListener("scroll", close, { passive: true });

  return {
    close,
    bind(button, fen, line, ply, label) {
      button.addEventListener("pointerenter", event => {
        if (event.pointerType === "mouse") show(button, fen, line, ply, label);
      });
      button.addEventListener("pointerleave", event => {
        if (event.pointerType === "mouse" && openButton === button) close();
      });
      button.addEventListener("focus", () => {
        if (button.matches(":focus-visible")) show(button, fen, line, ply, label);
      });
      button.addEventListener("blur", () => {
        if (openButton === button && touchButton !== button) close();
      });
      let isTouch = false;
      button.addEventListener("pointerdown", event => { isTouch = event.pointerType === "touch"; });
      return () => {
        if (isEnabled() && isTouch && touchButton !== button && fen) {
          touchButton = button;
          show(button, fen, line, ply, label);
          isTouch = false;
          return false;
        }
        close();
        isTouch = false;
        return true;
      };
    }
  };
}
