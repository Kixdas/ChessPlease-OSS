import assert from "node:assert/strict";
import test from "node:test";
import { runReview } from "../src/chessplease/static/review-dialogs.js";

function reviewDialog() {
  const elements = {
    "#cancel-review": new EventTarget(),
    "#review-bar": { removeAttribute(key) { delete this[key]; } },
    "#progress-stage": { setAttribute() {} },
    "#progress-percent": {},
  };
  return Object.assign(new EventTarget(), {
    querySelector: key => elements[key],
    showModal() { this.open = true; },
    close() { this.open = false; },
  });
}

test("review progress follows completed moves, stays full for explanations and resets on retry", async () => {
  const dialog = reviewDialog();
  const bar = dialog.querySelector("#review-bar");
  const percent = dialog.querySelector("#progress-percent");
  const run = () => runReview(({ progress }) => {
    assert.equal(dialog.open, true);
    assert.equal(bar.value, undefined);
    assert.equal(percent.textContent, "");
    progress("Starting Stockfish…");
    assert.equal(bar.value, undefined);
    progress("Checking", 1, 3);
    assert.equal(bar.value, 1);
    assert.equal(bar.max, 3);
    assert.equal(percent.textContent, "33%");
    progress("Checking", 3, 3);
    progress("Finishing");
    assert.equal(percent.textContent, "100%");
    assert.equal(dialog.querySelector("#progress-stage").textContent, "Finishing");
    return "result";
  }, dialog);
  assert.equal(await run(), "result");
  assert.equal(dialog.open, false);
  await run();
});

test("the button and Escape both prevent a canceled review replacing the current game", async () => {
  const dialog = reviewDialog();
  for (const event of ["click", "cancel"]) {
    const target = event === "click" ? dialog.querySelector("#cancel-review") : dialog;
    await assert.rejects(runReview(({ signal }) => {
      target.dispatchEvent(new Event(event));
      assert.ok(signal.aborted);
      return "late result";
    }, dialog), { name: "AbortError" });
    assert.equal(dialog.open, false);
  }
  await assert.rejects(runReview(() => { throw new Error("Invalid PGN"); }, dialog), /Invalid PGN/);
  assert.equal(dialog.open, false);
});
