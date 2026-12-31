import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { bindReplayKeys, moveNavigation, replayLine } from "../src/chessplease/static/move-navigation.js";

// The production file is an ES module served directly to browsers.
const source = await readFile(new URL("../src/chessplease/static/board.js", import.meta.url));
const { renderBoard } = await import("data:text/javascript;base64," + source.toString("base64"));

class Element {
  className = "";
  dataset = {};
  style = {};
  children = [];
  attributes = new Map();
  events = new Map();

  classList = {
    contains: name => this.className.split(" ").includes(name),
    add: name => this.classList.toggle(name, true),
    toggle: (name, force) => {
      const names = new Set(this.className.split(" ").filter(Boolean));
      if (force) names.add(name);
      else names.delete(name);
      this.className = [...names].join(" ");
    },
  };

  constructor(tag) {
    this.tagName = tag;
  }

  append(child) { this.children.push(child); }
  replaceChildren(fragment) { this.children = fragment.children; }
  setAttribute(name, value) { this.attributes.set(name, value); }
  querySelector(selector) { return this.children.find(child => child.classList.contains(selector.slice(1))); }
  addEventListener(name, callback) { this.events.set(name, callback); }
  fire(name, event) { this.events.get(name)?.(event); }
}

globalThis.document = {
  createElement: tag => new Element(tag),
  createElementNS: (_namespace, tag) => new Element(tag),
  createDocumentFragment: () => new Element("fragment"),
};

function setup(fen, legalMoves, blackAtBottom = false) {
  const board = new Element("div");
  const played = [];
  const promotions = [];
  renderBoard(board, fen, [], blackAtBottom, "played", {
    legalMoves,
    onMove: move => played.push(move),
    onPromotion: choices => promotions.push(choices),
  });
  const square = name => board.children.find(child => child.dataset.square === name);
  return { board, square, played, promotions };
}

const opening = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

test("clicking a legal origin only marks its legal destinations", () => {
  const { board, square, played } = setup(opening, ["e2e3", "e2e4", "g1f3"]);
  assert.equal(board.children.length, 64);
  assert.equal(square("e2").attributes.get("aria-label"), "white pawn on e2");
  assert.equal(square("e4").tabIndex, -1);
  square("e2").fire("click");
  assert.equal(square("e2").attributes.get("aria-pressed"), "true");
  assert.ok(square("e4").classList.contains("square-target"));
  assert.equal(square("e4").tabIndex, 0);
  assert.ok(!square("e5").classList.contains("square-target"));
  square("e5").fire("click");
  assert.deepEqual(played, []);
  assert.ok(!square("e4").classList.contains("square-target"));
  square("e2").fire("click");
  square("e4").fire("click");
  assert.deepEqual(played, ["e2e4"]);
  assert.equal(square("e2").attributes.get("aria-pressed"), "false");
});

test("dragging sends the legal UCI move even with the board flipped", () => {
  const { board, square, played } = setup(opening, ["e2e4"], true);
  assert.equal(board.children[0].dataset.square, "h1");
  const icon = square("e2").querySelector(".board-piece");
  const dataTransfer = { setData() {} };
  icon.fire("dragstart", { dataTransfer });
  assert.equal(dataTransfer.effectAllowed, "move");
  let dropAllowed = false;
  square("e5").fire("dragover", { dataTransfer, preventDefault: () => { dropAllowed = true; } });
  assert.equal(dropAllowed, false);
  square("e4").fire("dragover", { dataTransfer, preventDefault: () => { dropAllowed = true; } });
  assert.equal(dropAllowed, true);
  square("e4").fire("drop", { preventDefault() {} });
  assert.deepEqual(played, ["e2e4"]);
});

test("promotion requests a choice and distinguishes capture targets", () => {
  const moves = ["e7d8q", "e7d8r", "e7d8b", "e7d8n"];
  const { square, played, promotions } = setup("3r3k/4P3/8/8/8/8/8/7K w - - 0 1", moves);
  square("e7").fire("click");
  assert.ok(square("d8").classList.contains("square-capture-target"));
  square("d8").fire("click");
  assert.deepEqual(played, []);
  assert.deepEqual(promotions, [moves]);
});

test("Chess960 serves the castling rook square and only adds an unambiguous king destination", () => {
  const fen = "4k3/8/8/8/8/8/8/5K1R w K - 0 1";
  const castle = setup(fen, ["f1h1"]);
  castle.square("f1").fire("click");
  castle.square("g1").fire("click");
  assert.deepEqual(castle.played, ["f1h1"]);
  const separate = setup(fen, ["f1g1", "f1h1"]);
  separate.square("f1").fire("click");
  separate.square("g1").fire("click");
  separate.square("f1").fire("click");
  separate.square("h1").fire("click");
  assert.deepEqual(separate.played, ["f1g1", "f1h1"]);
});

test("both sides use vector pawn artwork instead of platform glyphs", () => {
  const { square } = setup(opening, []);
  const white = square("a2").querySelector(".board-piece");
  const black = square("a7").querySelector(".board-piece");
  assert.ok(white.classList.contains("piece-white"));
  assert.ok(black.classList.contains("piece-black"));
  assert.equal(white.children[0].tagName, "img");
  assert.equal(white.children[0].src, "/static/pieces/cburnett/wP.svg");
  assert.equal(black.children[0].src, "/static/pieces/cburnett/bP.svg");
});

test("replay controls follow the visible line through nested analysis", () => {
  const game = { moves: ["e2e4", "e7e5"] };
  const branch = { moves: ["c7c5", "g1f3", "d7d6"], step: 2 };
  const preview = { uci: ["b8c6"], step: 1 };
  assert.deepEqual(replayLine(null, null, null, -1), { kind: "game", ply: 0, length: 0 });
  assert.deepEqual(replayLine(null, null, game, -1), { kind: "game", ply: 0, length: 2 });
  assert.deepEqual(replayLine(null, null, game, 1), { kind: "game", ply: 2, length: 2 });
  assert.deepEqual(replayLine(null, branch, game, 0), { kind: "exploration", ply: 2, length: 3 });
  assert.deepEqual(replayLine(preview, branch, game, 0), { kind: "preview", ply: 1, length: 1 });
});

test("touch controls disable at the ends and send the same steps as the keyboard", () => {
  const panel = new Element("div");
  const steps = [];
  const step = offset => steps.push(offset);
  const update = moveNavigation(panel, step, { jumps: true });
  bindReplayKeys(panel, step);
  const [first, back, next, last] = panel.children;
  const disabled = () => panel.children.map(button => button.disabled);
  assert.equal(back.attributes.get("aria-label"), "Previous move");
  assert.equal(next.attributes.get("aria-label"), "Next move");
  update(0, 0);
  assert.deepEqual(disabled(), [true, true, true, true]);
  update(0, 2);
  assert.deepEqual(disabled(), [true, true, false, false]);
  next.fire("click");
  update(1, 2);
  assert.deepEqual(disabled(), [false, false, false, false]);
  back.fire("click");
  last.fire("click");
  update(2, 2);
  assert.deepEqual(disabled(), [false, false, true, true]);
  first.fire("click");
  for (const key of ["ArrowRight", "ArrowLeft"]) panel.fire("keydown", { key, preventDefault() {} });
  panel.fire("keydown", { key: "ArrowLeft", altKey: true });
  assert.deepEqual(steps, [1, -1, Infinity, -Infinity, 1, -1]);
});

test("a replay snapshot keeps both queens and marks the last move without replaying it twice", () => {
  const board = new Element("div");
  const position = "2bQ3r/Np3kpp/4pp2/p2Q4/1bP1p3/4P1P1/3BNPBP/R3K2R b KQ - 1 15";
  for (const flipped of [false, true]) {
    renderBoard(board, position, [], flipped, "played", null, { lastMove: { from: "c1", to: "d2" } });
    const cell = square => board.children.find(child => child.dataset.square === square);
    assert.ok(cell("c1").classList.contains("square-from"));
    assert.ok(cell("d2").classList.contains("square-to"));
    for (const square of ["d8", "d5"]) {
      assert.ok(board.attributes.get("aria-label").includes("white queen on " + square));
    }
  }
});
