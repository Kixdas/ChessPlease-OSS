import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { boardReferences } from "../src/chessplease/static/board-annotations.js";
import { Chess } from "../src/chessplease/static/chess-rules-1.4.0.js";
import { mergeReportHistory } from "../src/chessplease/static/coach-profile.js";
import { conversionResult, lessonBranch, lessonReferenceLines, matchCountLabel, matchesLesson } from "../src/chessplease/static/learning-workspace.js";
import { referencePath } from "../src/chessplease/static/reference-path.js";

const practical = JSON.parse(await readFile(new URL("../src/chessplease/data/lesson-practical-play.json", import.meta.url)));
const lucena = practical.find(item => item.id === "lucena-bridge").steps;

test("playing either Lucena defense selects the same continuation as its button", () => {
  const stage = lucena[3];
  const alternate = stage.replies[0];
  assert.equal(lessonBranch(stage, ["b1b4"], alternate), stage);
  assert.equal(lessonBranch(stage, ["b1d1"], stage), alternate);
  assert.equal(lessonBranch(stage, ["b1b4", "b5b4"]), stage);
  assert.equal(lessonBranch(stage, ["b1h1"], stage), undefined);
  const other = { line: ["b1b4", "b5a5"] };
  assert.equal(lessonBranch({ ...stage, replies: [other] }, ["b1b4"], other), other);
});

test("whole phrases, SAN, coordinates and promotions retain their boundaries", () => {
  const text = "Re1+ can push the defending king toward f7. Rc4, pawn on d7, Rxb4+, …Nxd8, e8=Q#, O-O, c5. Ignore 2h22.";
  const refs = [...boardReferences(text)];
  assert.deepEqual(refs.map(({ label, square }) => [label, square]), [
    ["Re1+", "e1"], ["push the defending king toward f7", "f7"], ["Rc4", "c4"],
    ["pawn on d7", "d7"], ["Rxb4+", "b4"], ["Nxd8", "d8"], ["e8=Q#", "e8"], ["O-O", undefined], ["c5", "c5"],
  ]);
  for (const { label, index } of refs) assert.equal(text.slice(index, index + label.length), label);
});

test("each move or movement cue in the lesson library has a legal illustration", async () => {
  const root = new URL("../src/chessplease/data/", import.meta.url);
  const load = async name => JSON.parse(await readFile(new URL(name, root)));
  const quizzes = await load("lesson-position-checks.json");
  for (const name of await readdir(root)) {
    if (!/^lesson-.*\.json$/.test(name) || name === "lesson-position-checks.json") continue;
    for (const { id, steps, conditions, theory } of await load(name)) {
      const quiz = quizzes[id];
      if (quiz) steps.push(...quiz.positions, { ...quiz.final, fen: steps.at(-1).fen });
      for (const [i, stage] of steps.entries()) {
        const { fen, prompt, explanation, guidance = {}, replies = [], choices = [] } = stage;
        const diagram = { fen, lines: lessonReferenceLines(steps, fen) };
        const prose = [prompt, explanation, ...Object.values(guidance), ...[...replies, ...choices].map(item => item.explanation)];
        if (!i) prose.push(theory, ...conditions);
        for (const text of prose.filter(Boolean)) {
          for (const { label, square } of boardReferences(text)) {
            if (label === square || /\b(on|at) [a-h][1-8]$/i.test(label)) continue;
            assert.ok(referencePath(diagram, label, square).length, id + " · " + label);
          }
        }
      }
    }
  }
});

test("a future rook block and a king route follow legal moves in the displayed line", () => {
  const { fen, line } = lucena.at(-1);
  const diagram = { fen, lines: [line] };
  const path = (context, label, square) => referencePath(context, label, square).map(move => move.from + move.to);
  assert.deepEqual(path(diagram, "push the defending king toward f7", "f7"), ["e7f7"]);
  assert.deepEqual(path(diagram, "Rc4", "c4"), ["d1e1", "e1e4", "e4c4"]);
  assert.deepEqual(path(diagram, "the king reaches c5", "c5"), ["c8d7", "d7c6", "c6d6", "d6c5"]);
  assert.deepEqual(path({ ...diagram, shown: line.slice(0, 5) }, "Rc4", "c4"), ["e4c4"]);
  assert.deepEqual(path(diagram, "king on c5", "c5"), []);
  assert.deepEqual(path({ fen, lines: [["d1e1", "e7g1", "e1c4"]] }, "Rc4", "c4"), []);
  assert.deepEqual(path({ fen, chess960: true }, "Re1+", "e1"), []);
  assert.deepEqual(path({ fen: lucena[3].fen }, "Rxb4+", "b4"), ["b1b4"]);
});

test("a live conversion accepts a genuine mate, and reports an impossible finish or a draw", () => {
  const stage = lucena.at(-1);
  const board = new Chess(stage.fen);
  for (const move of stage.line) board.move(move);
  assert.deepEqual(conversionResult(stage, board), { finished: true });
  const lost = new Chess("8/8/8/8/8/4k3/8/R3K3 w - - 0 1");
  assert.match(conversionResult({ ...stage, goal: "promotion-mate" }, lost).failure, /no pawn/);
  assert.deepEqual(conversionResult({ ...stage, goal: "mate" }, lost), {});
  const draw = new Chess("k7/8/1QK5/8/8/8/8/8 b - - 0 1");
  assert.match(conversionResult(stage, draw).failure, /Stalemate/);
  const otherMate = new Chess("k7/1Q6/2K5/8/8/8/8/8 b - - 0 1");
  assert.match(conversionResult({ ...stage, goal: "promotion-mate" }, otherMate).failure, /promoted/);
  assert.deepEqual(conversionResult({ ...stage, goal: "mate" }, otherMate), { finished: true });
});

test("deleted Stats reports stay out of local history without erasing other time controls", () => {
  const first = { mode: "rapid", date: 1 };
  const other = { mode: "blitz", date: 1 };
  const last = { mode: "rapid", date: 2 };
  assert.deepEqual(mergeReportHistory([first, other, last], { report: first, deleted: [first] }), [last, other]);
  assert.deepEqual(mergeReportHistory([last, first, other], { report: last, deleted: [last] }), [first, other]);
  assert.deepEqual(mergeReportHistory([], { report: last }), [last]);
});

test("lesson search handles accents, punctuation and multiple words in any order", () => {
  const study = { title: "Réti’s study", id: "reti-study", category: "endgame" };
  const opening = { title: "Queen’s Gambit Accepted", id: "queens-gambit-accepted", category: "opening" };
  assert.ok(matchesLesson(study, "RETI endgame"));
  assert.ok(matchesLesson(opening, "gambit queen's"));
  assert.ok(matchesLesson(opening, "queens-gambit"));
  assert.ok(!matchesLesson(study, "reti fork"));
});

test("lesson search match count covers zero, one and several results without duplicating the empty message", async () => {
  assert.equal(matchCountLabel(0), "");
  assert.equal(matchCountLabel(1), "1 lesson");
  assert.equal(matchCountLabel(4), "4 lessons");
  const html = await readFile(new URL("../src/chessplease/static/review.html", import.meta.url), "utf8");
  const source = await readFile(new URL("../src/chessplease/static/learning-workspace.js", import.meta.url), "utf8");
  const search = html.slice(html.indexOf('<div class="lesson-search">'), html.indexOf('<div id="lesson-categories"'));
  assert.match(search, /<p id="lesson-search-count"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(html, /<p id="lesson-filter-empty" class="muted" role="status" hidden>No lessons match these filters\.<\/p>/);
  const results = source.slice(source.indexOf("function drawResults()"), source.indexOf("function drawLibrary()"));
  assert.match(results, /matchCountLabel\(filtered\.length\)/);
  assert.match(results, /searchCount\.hidden = !countText/);
  assert.match(results, /if \(searchCount\.textContent !== countText\) searchCount\.textContent = countText/);
  assert.match(source, /search\.addEventListener\("input", drawResults\)/);
  assert.match(source, /clearFilters\.addEventListener\("click"/);
});
