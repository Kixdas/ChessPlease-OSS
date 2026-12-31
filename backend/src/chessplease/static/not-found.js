import { Chess } from "./chess-rules-1.4.0.js";
import { renderBoard } from "./board.js?v=review-polish";
import { bindReplayKeys, moveNavigation } from "./move-navigation.js";

const el = id => document.getElementById(id);
const board = el("position");
const impact = el("impact");
const story = document.querySelector("article");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const update = moveNavigation(el("steps"), step);
bindReplayKeys(story, step);
let games, game, fen, line, ply, timer;
let animations = [];

function clear() {
  clearTimeout(timer);
  for (const animation of animations) animation.cancel();
  animations = [];
  impact.querySelectorAll(".spark").forEach(node => node.remove());
}

function animate(node, frames, duration, delay = 0) {
  animations.push(node.animate(frames, { duration, delay, easing: "ease-out", fill: "both" }));
}

function burst() {
  const badge = impact.querySelector("b");
  animate(badge, [
    { transform: "scale(0) rotate(-35deg)" },
    { transform: "scale(2.35) rotate(-9deg)", offset: .23 },
    { transform: "scale(2.1) rotate(-9deg)", offset: .55 },
    { transform: "translate(32%, -30%) scale(.56)" },
  ], 980, 240);
  animate(impact.querySelector(".ring"), [{opacity: 1}, {opacity: 0, transform: "scale(6)"}], 550, 650);
  for (let i = 0; i < 30; i++) {
    const spark = document.createElement("i");
    spark.className = "spark";
    spark.style.background = ["#ff5764", "#ffce74", "#ffece1"][i % 3];
    impact.append(spark);
    const angle = 2 * Math.PI * i / 30;
    const speed = (2 + Math.random() * 2.7) * impact.offsetWidth;
    const path = Array.from({length: 10}, (_, j) => {
      const t = j / 9;
      const x = Math.cos(angle) * speed * t;
      const y = Math.sin(angle) * speed * t + 110 * t * t;
      return { transform: "translate(" + x + "px," + y + "px) rotate(" + (i * 30 + 310 * t) + "deg)", opacity: j ? 1 - t * t : 0 };
    });
    animate(spark, path, 630, 650);
  }
  for (const node of [board, document.querySelector("h1 span")]) {
    animate(node, ["0,0", "-6px,3px", "5px,-4px", "-3px,1px", "0,0"].map(xy =>
      ({ transform: "translate(" + xy + ")" })), 225, 650);
  }
}

function draw(count) {
  ply = count;
  const move = line[ply - 1];
  renderBoard(board, fen, line.slice(0, ply).map(m => m.lan), false, "played", null, { showLastArrow: false });
  update(ply, line.length);
  impact.hidden = ply !== 1;
  board.classList.toggle("finished", ply > 1);
  el("move").classList.toggle("good", ply > 1);
  el("move").textContent = !move ? "Black to move" :
    move.number + (move.color === "b" ? "… " : ". ") + move.san + (ply === 1 ? "??" : move.san.endsWith("#") ? "  1–0" : "");
  if (ply === 1) {
    impact.style.left = 12.5 * (move.to.charCodeAt(0) - 97) + "%";
    impact.style.top = 12.5 * (8 - Number(move.to[1])) + "%";
  }
}

function step(offset) {
  clear();
  draw(Math.max(0, Math.min(line.length, ply + offset)));
}

function replay() {
  clear();
  if (reduced.matches) return draw(1);
  draw(0);
  timer = setTimeout(() => {
    draw(1);
    const { from, to } = line[0];
    const piece = board.querySelector('[data-square="' + to + '"] .board-piece');
    const unit = board.clientWidth / 8;
    const x = (from.charCodeAt(0) - to.charCodeAt(0)) * unit;
    const y = (to[1] - from[1]) * unit;
    animate(piece, [{ transform: "translate(" + x + "px," + y + "px)" }, { transform: "none" }], 250);
    burst();
  }, 540);
}

function another() {
  const choices = games.filter(item => item !== game);
  game = choices[Math.floor(Math.random() * choices.length)];
  const chess = new Chess();
  for (const san of game.setup.split(" ")) chess.move(san);
  fen = chess.fen();
  line = [game.blunder, ...game.finish.split(" ")].map(san => {
    const number = chess.moveNumber();
    const { color, from, to, lan } = chess.move(san);
    return { number, color, from, to, lan, san };
  });
  for (const key of ["place", "title", "white", "black", "why"]) el(key).textContent = game[key];
  story.hidden = false;
  replay();
}

el("replay").onclick = replay;
el("another").onclick = another;
games = await (await fetch("/static/famous-games.json")).json();
another();
