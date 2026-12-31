// Keep foreground review state separate from background reports and puzzle searches.
export function connectImporter(onSample) {
  const importer = document.querySelector("#import-game");
  document.querySelector("#sample-review").addEventListener("click", onSample);
  document.querySelector("#open-import").addEventListener("click", () => {
    document.querySelector("#import-status").textContent = "";
    importer.showModal();
  });
  document.querySelector("#close-import").addEventListener("click", () => importer.close());
  const sources = importer.querySelectorAll(".source-tabs button");
  for (const button of sources) {
    button.addEventListener("click", () => {
      for (const choice of sources) {
        choice.setAttribute("aria-pressed", choice === button);
        document.getElementById(choice.getAttribute("aria-controls")).hidden = choice !== button;
      }
      document.querySelector("#import-status").textContent = "";
    });
  }
  return importer;
}

export async function runReview(search, dialog = document.querySelector("#review-progress")) {
  const bar = dialog.querySelector("#review-bar");
  const stage = dialog.querySelector("#progress-stage");
  const percent = dialog.querySelector("#progress-percent");
  const controller = new AbortController();
  const { signal } = controller;
  const cancel = () => controller.abort();
  dialog.addEventListener("cancel", cancel, { signal });
  dialog.querySelector("#cancel-review").addEventListener("click", cancel, { signal });
  bar.removeAttribute("value");
  stage.textContent = "Reading your game…";
  percent.textContent = "";
  dialog.showModal();
  try {
    const result = await search({
      signal,
      progress(message, done, total) {
        // Native progress exposes the move count. Announce only changes of stage.
        stage.setAttribute("aria-live", total ? "off" : "polite");
        stage.textContent = message;
        if (!total) return;
        bar.max = total;
        bar.value = done;
        percent.textContent = Math.floor(100 * done / total) + "%";
      }
    });
    signal.throwIfAborted();
    return result;
  } finally {
    controller.abort();
    dialog.close();
  }
}
