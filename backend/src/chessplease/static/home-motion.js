const board = document.querySelector("#fork-board");
const replay = document.querySelector("#replay-fork");
const motion = matchMedia("(prefers-reduced-motion: reduce)");

function playFork() {
  board.classList.remove("replaying");
  void board.offsetWidth;
  board.classList.add("replaying");
}

function updateMotion() {
  replay.hidden = motion.matches;
  if (motion.matches) board.classList.remove("replaying");
  else playFork();
}

replay.addEventListener("click", playFork);
motion.addEventListener("change", updateMotion);
updateMotion();
