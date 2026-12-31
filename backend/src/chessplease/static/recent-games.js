const preferenceKey = "chessplease.recent-games";

export function connectRecentGames({ request, onAnalyze }) {
  const form = document.querySelector("#recent-game-search");
  const platform = document.querySelector("#recent-platform");
  const username = document.querySelector("#recent-username");
  const load = document.querySelector("#load-recent-games");
  const results = document.querySelector("#recent-game-results");
  const select = document.querySelector("#recent-game-select");
  const analyze = document.querySelector("#analyze-recent-game");
  const status = document.querySelector("#recent-games-status");
  let profile;
  let games = [];
  let reviewBusy = false;
  let remembered = {};
  try {
    remembered = JSON.parse(localStorage.getItem(preferenceKey)) ?? {};
  } catch { /* Imports still work when browser storage is unavailable. */ }

  function restoreUsername() {
    const defaultUsername = platform.value === "chesscom" ? profile?.chesscom_username : profile?.lichess_username;
    username.value = defaultUsername || remembered[platform.value] || "";
  }

  document.addEventListener("chessplease-player-settings", event => {
    profile = event.detail;
    if (profile?.platform) platform.value = profile.platform;
    clearResults();
    restoreUsername();
  });

  function clearResults() {
    games = [];
    select.replaceChildren();
    results.hidden = true;
    status.textContent = "";
  }

  platform.addEventListener("change", () => {
    clearResults();
    restoreUsername();
  });
  username.addEventListener("input", clearResults);
  restoreUsername();

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (load.disabled) return;
    clearResults();
    load.disabled = platform.disabled = username.disabled = true;
    status.textContent = "Finding public games…";
    try {
      const response = await request("/api/recent-games", {
        platform: platform.value,
        username: username.value.trim(),
      });
      games = response.games;
      remembered = { ...remembered, [platform.value]: username.value.trim() };
      try {
        localStorage.setItem(preferenceKey, JSON.stringify(remembered));
      } catch { /* The current game list is still available. */ }
      if (!games.length) {
        status.textContent = "No recent supported public games were found.";
        return;
      }
      select.replaceChildren(...games.map((game, index) => new Option(
        game.white + " vs " + game.black + (game.date ? " · " + game.date : "") + (game.outcome ? " · " + game.outcome : ""),
        index,
      )));
      analyze.disabled = reviewBusy;
      results.hidden = false;
      status.textContent = games.length + (games.length === 1 ? " game found." : " games found.");
    } catch (error) {
      status.textContent = error.message || "Could not load recent games.";
    } finally {
      load.disabled = platform.disabled = username.disabled = false;
    }
  });

  analyze.addEventListener("click", () => {
    const game = games[Number(select.value)];
    if (game && !reviewBusy) onAnalyze(game.pgn, username.value.trim());
  });

  return busy => {
    reviewBusy = busy;
    analyze.disabled = busy;
  };
}

export function connectRecentHistory({ request, busy, onAnalyze }) {
  const dialog = document.querySelector("#my-games-dialog");
  const select = document.querySelector("#recent-history-select");
  const analyze = document.querySelector("#recent-history-analyze");
  const retry = document.querySelector("#recent-history-retry");
  const shortcut = document.querySelector("#open-recent-history");
  const status = document.querySelector("#recent-history-status");
  let profile;
  let games = [];
  let pending;

  async function load() {
    pending?.abort();
    const controller = new AbortController();
    pending = controller;
    const platform = profile?.platform;
    const username = profile?.[platform + "_username"];
    select.hidden = analyze.hidden = retry.hidden = true;
    games = [];
    status.textContent = username ? "Loading recent games…" : "Link your main chess account in Settings to see your recent games.";
    if (!username) return;
    try {
      const response = await request("/api/recent-games", { platform, username, limit: 100 }, controller.signal);
      if (controller.signal.aborted || !dialog.open) return;
      games = response.games;
      select.replaceChildren(...games.map((game, index) => new Option(
        [game.white + " vs " + game.black, game.date, game.outcome].filter(Boolean).join(" · "), index
      )));
      select.hidden = analyze.hidden = !games.length;
      status.textContent = games.length ? `${games.length} recent games from ${username}.` : "No supported recent games found.";
    } catch (error) {
      if (controller.signal.aborted) return;
      status.textContent = error.message;
      retry.hidden = false;
    }
  }

  document.addEventListener("chessplease-player-settings", event => {
    profile = event.detail;
    if (dialog.open) load();
  });
  const savedGames = document.querySelector("#my-games");
  savedGames.addEventListener("click", load);
  document.addEventListener("chessplease-account", event => { shortcut.hidden = !event.detail; });
  shortcut.addEventListener("click", () => {
    savedGames.click();
    requestAnimationFrame(() => document.querySelector(".recent-history").scrollIntoView({ block: "start" }));
  });
  dialog.addEventListener("close", () => pending?.abort());
  retry.addEventListener("click", load);
  analyze.addEventListener("click", () => {
    const game = games[Number(select.value)];
    if (!game || busy()) return;
    const username = profile[profile.platform + "_username"];
    dialog.close();
    onAnalyze(game.pgn, username);
  });
}
