import { coachPracticeQueue, createPracticeFeed } from "./coach-profile.js?v=course1";

export function connectSavedGames({ currentReview, currentLine, onOpen, startCollectionPractice, busy }) {
  const controls = document.querySelector("#save-game-controls");
  const side = document.querySelector("#saved-game-side");
  const save = document.querySelector("#save-game");
  const saveStatus = document.querySelector("#save-game-status");
  const openButtons = document.querySelectorAll("[data-open-saved-games]");
  const dialog = document.querySelector("#my-games-dialog");
  const list = document.querySelector("#my-games-list");
  const status = document.querySelector("#my-games-status");
  const more = document.querySelector("#my-games-more");
  const filter = document.querySelector("#game-collection-filter");
  const reviewCollection = document.querySelector("#review-collection");
  const lineOption = document.querySelector("#save-line-option");
  const useLine = document.querySelector("#save-current-line");
  const copyOption = document.querySelector("#save-copy-option");
  const copy = document.querySelector("#save-as-copy");
  let savedId;
  let openedFromLibrary = false;
  let savedTitle;
  let linkedUsernames = [];
  let before;
  let signedIn = false;

  function updateSaveVisibility() {
    controls.hidden = !signedIn;
    copyOption.hidden = !openedFromLibrary || !savedId;
  }
  let libraryVisit = 0;
  let reviewVisit = 0;
  dialog.addEventListener("close", () => { libraryVisit++; });

  async function request(path, data, method = data ? "POST" : "GET", signal) {
    const response = await fetch("/api/accounts/games" + path, {
      method, signal,
      headers: { "X-ChessPlease-Account": "1", "Content-Type": "application/json" },
      body: data ? JSON.stringify(data) : undefined,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(typeof result.detail === "string" ? result.detail : "Could not load the saved game.");
    return result;
  }

  let collectionRun;
  document.addEventListener("chessplease-account", event => {
    collectionRun?.abort();
    reviewVisit++;
    signedIn = Boolean(event.detail);
    savedId = savedTitle = null;
    openedFromLibrary = false;
    copy.checked = false;
    for (const button of openButtons) button.hidden = !signedIn;
    updateSaveVisibility();
    if (!event.detail) {
      dialog.close();
      list.replaceChildren();
    }
  });
  function suggestSide() {
    if (!linkedUsernames.length) return;
    const headers = currentReview()?.analysis.games[0].headers;
    if (linkedUsernames.includes(headers?.White?.toLowerCase())) side.value = "white";
    if (linkedUsernames.includes(headers?.Black?.toLowerCase())) side.value = "black";
  }
  document.addEventListener("chessplease-player-settings", event => {
    linkedUsernames = [event.detail?.chesscom_username, event.detail?.lichess_username].filter(Boolean).map(name => name.toLowerCase());
    if (!side.value) suggestSide();
  });
  document.addEventListener("chessplease-board-line", event => {
    lineOption.hidden = !event.detail || !currentReview();
    useLine.checked = event.detail;
  });
  document.addEventListener("chessplease-review", event => {
    reviewVisit++;
    if (event.detail?.edited) return;
    savedId = savedTitle = null;
    openedFromLibrary = false;
    copy.checked = false;
    updateSaveVisibility();
    side.value = "";
    suggestSide();
    saveStatus.textContent = "";
  });

  save.addEventListener("click", async () => {
    if (!signedIn) {
      const signin = document.querySelector("#account-signin");
      if (signin && !signin.closest("[hidden]")) signin.click();
      else document.querySelector("#board-export-status").textContent = "Sign in to save games to your account.";
      return;
    }
    const visit = reviewVisit;
    const review = currentReview();
    if (!side.value) {
      saveStatus.textContent = "Choose the side you played.";
      side.focus();
      return;
    }
    save.disabled = true;
    saveStatus.textContent = "Saving…";
    try {
      const selectedSide = side.value;
      const originalId = savedId;
      const asCopy = copy.checked;
      const payload = !review || useLine.checked ? await currentLine() : review;
      const result = await request("", {
        ...payload, side: selectedSide, game_id: asCopy ? null : originalId,
        copy: asCopy, title: asCopy && savedTitle ? savedTitle.slice(0, 93) + " (copy)" : undefined,
      });
      if (visit !== reviewVisit) return;
      savedId = result.id;
      copy.checked = false;
      updateSaveVisibility();
      saveStatus.textContent = asCopy ? "Saved as a new game." : originalId ? "Saved changes." : "Saved to My Games.";
    } catch (error) {
      if (visit === reviewVisit) saveStatus.textContent = error.message;
    } finally {
      save.disabled = false;
    }
  });

  function collectionQuery(collection, cursor) {
    const query = new URLSearchParams();
    if (collection) query.set("collection", collection);
    if (cursor) query.set("before", cursor);
    return "?" + query;
  }

  async function loadCollections() {
    const visit = libraryVisit;
    const { collections } = await request("/collections");
    if (!dialog.open || visit !== libraryVisit) return;
    const selected = filter.value;
    filter.replaceChildren(new Option("All saved games", ""), ...collections.map(({ name, count }) =>
      new Option(name + " (" + count + ")", name)
    ));
    if (collections.some(({ name }) => name === selected)) filter.value = selected;
    reviewCollection.hidden = !filter.value;
  }

  async function refreshLibrary() {
    libraryVisit++;
    list.replaceChildren();
    try {
      await loadCollections();
      if (dialog.open) await loadPage();
    } catch (error) {
      status.textContent = error.message;
    }
  }

  async function loadPage(cursor) {
    const visit = libraryVisit;
    more.hidden = true;
    status.textContent = "Loading games…";
    try {
      const result = await request(collectionQuery(filter.value, cursor));
      if (!dialog.open || visit !== libraryVisit) return;
      before = result.before;
      for (const item of result.games) {
        const row = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "secondary";
        const label = () => item.title || (item.black ? item.white + " vs " + item.black : item.white);
        button.textContent = label();
        const details = document.createElement("small");
        const date = new Date(item.saved_at * 1000).toLocaleDateString();
        details.textContent = (item.collection ? item.collection + " · " : "") + (item.side === "white" ? "Played White" : "Played Black") + " · " + date;
        async function openGame(edit) {
          button.disabled = true;
          try {
            const game = await request("/" + item.id);
            if (dialog.open && visit === libraryVisit) {
              await onOpen(game, edit);
              savedId = item.id;
              openedFromLibrary = true;
              savedTitle = item.title;
              side.value = game.side;
              document.dispatchEvent(new Event("sync-options"));
              updateSaveVisibility();
              saveStatus.textContent = edit
                ? "Right-click a move to edit it, then save your changes."
                : "Saved to My Games.";
              dialog.close();
            }
          } catch (error) {
            status.textContent = error.message;
          } finally {
            button.disabled = false;
          }
        }
        function action(label, handler) {
          const control = document.createElement("button");
          control.type = "button";
          control.className = "text-button";
          control.textContent = label;
          control.addEventListener("click", handler);
          return control;
        }
        button.addEventListener("click", () => openGame(false));
        const actions = document.createElement("div");
        actions.className = "saved-game-actions";
        actions.append(
          action("Rename", async () => {
            const title = window.prompt("Game name", item.title || "");
            if (title === null) return;
            if (title.trim().length > 100) {
              status.textContent = "Use up to 100 characters for the game name.";
              return;
            }
            try {
              await request("/" + item.id, { title }, "PATCH");
              item.title = title.trim();
              if (savedId === item.id) savedTitle = item.title;
              button.textContent = label();
            } catch (error) { status.textContent = error.message; }
          }),
          action("Analyze", () => openGame(true)),
          action(item.collection ? "Move collection" : "Add to collection", async () => {
            const name = window.prompt("Collection name (leave blank to remove)", item.collection || filter.value);
            if (name === null) return;
            if (name.trim().length > 100) {
              status.textContent = "Use up to 100 characters for the collection name.";
              return;
            }
            try {
              await request("/" + item.id + "/collection", { name: name.trim() }, "PUT");
              await refreshLibrary();
            } catch (error) {
              status.textContent = error.message;
            }
          }),
          action("Delete", async () => {
            if (!window.confirm("Delete “" + label() + "” from My Games?")) return;
            try {
              await request("/" + item.id, undefined, "DELETE");
              if (savedId === item.id) {
                savedId = savedTitle = null;
                updateSaveVisibility();
              }
              await refreshLibrary();
            } catch (error) { status.textContent = error.message; }
          })
        );
        row.append(button, details, actions);
        list.append(row);
      }
      more.hidden = !before;
      status.textContent = list.children.length ? "" : "No saved games yet.";
    } catch (error) {
      status.textContent = error.message;
    }
  }

  for (const button of openButtons) {
    button.addEventListener("click", () => {
      dialog.showModal();
      refreshLibrary();
    });
  }
  filter.addEventListener("change", refreshLibrary);
  reviewCollection.addEventListener("click", async () => {
    const collection = filter.value;
    if (!collection || busy()) {
      status.textContent = "Wait for the current game analysis to finish.";
      return;
    }
    collectionRun?.abort();
    const controller = new AbortController();
    collectionRun = controller;
    const { signal } = controller;
    const feed = createPracticeFeed();
    reviewCollection.disabled = true;
    let started = false;
    try {
      let cursor;
      status.textContent = "Finding practice positions…";
      do {
        const page = await request(collectionQuery(collection, cursor), undefined, "GET", signal);
        for (const item of page.games) {
          if (signal.aborted || (!started && (!dialog.open || filter.value !== collection))) return;
          const game = await request("/" + item.id, undefined, "GET", signal);
          if (!game.analysis) continue;
          const positions = coachPracticeQueue([{ ...game, result: game.analysis }]);
          if (!positions.length) continue;
          feed.update(positions);
          if (!started) {
            if (!dialog.open || filter.value !== collection || busy()) return;
            started = true;
            dialog.close();
            startCollectionPractice(feed, collection);
          }
        }
        cursor = page.before;
      } while (cursor);
      if (!started) status.textContent = "No practice positions in this collection.";
    } catch (error) {
      if (!signal.aborted) {
        feed.error = error.message;
        status.textContent = error.message;
      }
    } finally {
      feed.update([], false);
      if (collectionRun === controller) reviewCollection.disabled = false;
    }
  });
  more.addEventListener("click", () => loadPage(before));
}
