import { appearance, options } from "./appearance.js";
import { renderBoard } from "./board.js?v=course1";

const byId = id => document.getElementById(id);
const fen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const line = ["e2e4","e7e5","g1f3","b8c6","f1c4","g8f6","f3g5","d7d5"];
const studios = [...document.querySelectorAll("[data-studio]")];
function paint(changes) {
  const values = appearance(changes);
  for (const panel of studios) {
    for (const button of panel.querySelectorAll("[data-choice]")) {
      button.setAttribute("aria-pressed", values[button.dataset.choice] === button.textContent);
    }
    const preview = panel.querySelector(".board");
    preview.lastAnimation = "";
    renderBoard(preview, fen, line.slice(0, 3));
  }
}
for (const panel of studios) {
  panel.innerHTML = '<div class="board"></div><div class="style-fields"></div>';
  for (const [name, choices] of Object.entries(options)) {
    const field = document.createElement("fieldset");
    const title = { theme:"Board", pieces:"Pieces", effect:"Move effect" }[name];
    field.innerHTML = "<legend>" + title + "</legend>";
    for (const choice of choices) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.choice = name;
      if (name === "theme") button.dataset.theme = choice.toLowerCase();
      button.textContent = choice;
      button.onclick = () => paint({ [name]: choice });
      field.append(button);
    }
    panel.lastElementChild.append(field);
  }
  const reset = document.createElement("button");
  reset.type = "button";
  reset.className = "text-button";
  reset.textContent = "Reset board styles";
  reset.onclick = resetBoard;
  panel.lastElementChild.append(reset);
}
function resetBoard() { paint({ theme:"Slate", pieces:"Classic", effect:"Default" }); }
byId("restore-preferences").addEventListener("click", resetBoard);
paint();

// The Review controls remain the source of truth for analysis preferences.
const mirrors = [];
for (const original of document.querySelectorAll("#settings-board [data-preference]")) {
  const label = original.closest("label").cloneNode(true);
  const input = label.querySelector("input");
  input.removeAttribute("data-preference");
  input.onchange = () => {
    original.checked = input.checked;
    original.dispatchEvent(new Event("change", { bubbles:true }));
  };
  const refresh = () => { input.checked = original.checked; };
  mirrors.push(refresh);
  refresh();
  byId("account-board").append(label);
}

// Keep the original form values for imports and engine preferences.
const sync = [];
document.addEventListener("sync-options", () => queueMicrotask(() => mirrors.forEach(refresh => refresh())));
function enhance(select) {
  if (select.dataset.enhanced) return;
  select.dataset.enhanced = "true";
  const group = document.createElement("span");
  group.className = "switches";
  const title = select.getAttribute("aria-label") || select.labels[0]?.firstChild?.textContent.trim() || select.name;
  select.after(group);
  select.classList.add("native-value");
  function update(value) {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles:true }));
  }
  const entries = [...select.options];
  let refresh;
  if (select.dataset.preference) {
    const slider = document.createElement("input");
    slider.type = "range";
    slider.setAttribute("aria-label", title);
    slider.min = 0;
    slider.max = entries.length - 1;
    const label = document.createElement("output");
    group.append(slider, label);
    slider.oninput = () => update(entries[slider.value].value);
    refresh = () => {
      slider.value = select.selectedIndex;
      label.value = select.value;
      slider.setAttribute("aria-valuetext", select.value);
      slider.disabled = select.disabled;
    };
  } else {
    group.setAttribute("role","group");
    group.setAttribute("aria-label",title);
    for (const option of entries) {
      if (option.text.startsWith("Choose")) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.value = option.value;
      button.textContent = option.text;
      button.onclick = () => update(option.value);
      group.append(button);
    }
    refresh = () => {
      for (const button of group.children) {
        button.setAttribute("aria-pressed", button.value === select.value);
        button.disabled = select.disabled;
      }
    };
  }
  select.addEventListener("change",refresh);
  new MutationObserver(refresh).observe(select,{attributes:true,attributeFilter:["disabled"]});
  if (select.id) sync.push(refresh);
  refresh();
}
for (const id of ["lesson-filter","fix-game-side","saved-game-side","recent-platform","import-format","multipv","depth","threads","hash"]) enhance(byId(id));
function syncChoices() { for (const refresh of sync) refresh(); }
for (const event of ["chessplease-workspace","chessplease-review","chessplease-player-settings","click","change","sync-options"]) {
  document.addEventListener(event, () => queueMicrotask(syncChoices));
}

const stats = byId("coach-profile-results");
const reveal = window.IntersectionObserver && new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    entry.target.classList.add("entered");
    reveal.unobserve(entry.target);
  }
}, { rootMargin:"0px 0px -5% 0px" });
function observeReport(records = []) {
  for (const record of records) {
    for (const removed of record.removedNodes) {
      if (removed.nodeType !== 1) continue;
      reveal?.unobserve(removed);
      for (const node of removed.querySelectorAll(".tracked")) reveal?.unobserve(node);
    }
  }
  for (const node of stats.querySelectorAll(".rating-trend:not(.tracked),.coach-record:not(.tracked)")) {
    node.classList.add("tracked");
    reveal?.observe(node);
  }
  for (const select of stats.querySelectorAll("select:not(#coach-history)")) enhance(select);
}
new MutationObserver(observeReport).observe(stats,{ childList:true, subtree:true });
observeReport();

const steps = [
  ["home", "Your daily plan", "Home tracks your streaks and practice goals. Open Analyze to try the board."],
  ["review", "Analyze both sides", "Use New review for games, or play a move on the board. Try the flip button to see your opponent’s view.", "#flip", "Flip board"],
  ["review", "Explore a line", "Use the arrows to replay. Review board moves grades your line. Open Stats to see where your games go wrong."],
  ["stats", "Find patterns", "Build a report after linking a profile. Choose a saved report to revisit it. Hover or right-click a report to find Delete."],
  ["coach", "Choose your focus", "Coach turns report mistakes into practice. Change your rating range and playing style here."],
  ["bot", "Practice against a bot", "Choose a color and strength. Try the flip button, then open Puzzles.", "#bot-flip", "Flip board"],
  ["bot", "Play and review", "Use Hint for a recommendation, then Game review after playing. Open Puzzles to try a tactical challenge."],
  ["puzzles", "Train a tactic", "Practice mistakes from your games or choose a mini-game. Your daily training counts toward the plan on Home."],
  ["lessons", "Learn a technique", "Select Endgames to see a worked example before trying it against Stockfish.", "[data-category=endgames]", "Open endgames"],
  ["lessons", "Build a repertoire", "Select Opening repertoire to explore the English, Sicilian and Dutch.", "[data-category=openings]", "Open repertoire"],
  ["lessons", "Practice a line", "Choose a card to step through a line, recall it on the board or try a different move against Stockfish."],
  ["feed", "See what’s new", "Find announcements and new features here. Next, personalize your board."],
  ["settings", "Make the board yours", "Select Board to see the themes, pieces and move trails.", "#settings-appearance", "Open board settings"],
  ["settings", "Ready to play", "Try a move effect in the preview. Replay this guide anytime from Settings."],
];
const guide = byId("guide");
let index = 0, offered = false, owner;
const linkFor = path => document.querySelector('#app-nav a[href="/' + path + '"]');
function untarget() {
  for (const element of document.querySelectorAll(".guide-target")) element.classList.remove("guide-target");
}
function target() {
  const [path,,,selector] = steps[index];
  if (location.pathname !== "/" + path) return linkFor(path);
  return selector ? document.querySelector(selector) : steps[index+1] && linkFor(steps[index+1][0]);
}
function slide(next) {
  index = next;
  untarget();
  const [path,title,text,selector,action] = steps[index];
  const here = location.pathname === "/" + path;
  const focus = target();
  byId("guide-title").textContent = title;
  byId("guide-text").textContent = here ? text : "Return to " + linkFor(path).textContent + " to continue the guide.";
  byId("guide-count").textContent = "GUIDE   /   " + (index+1) + " of " + steps.length;
  guide.querySelector(".guide-track div").style.width = ((index+1)/steps.length*100)+"%";
  byId("guide-back").disabled = !index;
  byId("guide-next").textContent = selector && here ? action : focus ? "Open " + focus.textContent.replace("Beta","").trim() : "Finish";
  if (focus) {
    focus.classList.add("guide-target");
    if (focus.closest("#app-nav") && !focus.offsetWidth) byId("menu-toggle").classList.add("guide-target");
    else if (here && selector) focus.scrollIntoView({ block: "nearest" });
  }
}
function launch() {
  if (guide.open) return;
  linkFor("home").click();
  guide.show();
  slide(0);
  byId("guide-next").focus({ preventScroll:true });
}
byId("tour-replay").onclick = launch;
byId("guide-back").onclick = () => {
  const previous = index - 1;
  linkFor(steps[previous][0]).click();
  slide(previous);
};
byId("guide-next").onclick = () => {
  const control = target();
  if (control) control.click();
  else guide.close();
};
document.addEventListener("click", event => {
  if (!guide.open || guide.contains(event.target)) return;
  const current = index;
  const expected = target();
  if (!expected?.contains(event.target)) return;
  const advance = location.pathname === "/" + steps[current][0];
  queueMicrotask(() => {
    if (guide.open && index === current) slide(advance ? current+1 : current);
  });
}, true);
document.addEventListener("chessplease-workspace", () => {
  if (guide.open) slide(index);
});
document.addEventListener("keydown", event => {
  if (guide.open && event.key === "Escape" && !document.querySelector("dialog:modal")) guide.close();
});
byId("guide-skip").onclick = () => guide.close();
guide.onclose = () => {
  untarget();
  if (!owner) return;
  fetch("/api/accounts/guide-complete", {method:"POST",headers:{"X-ChessPlease-Account":"1"},keepalive:true}).catch(() => {});
};
document.addEventListener("chessplease-account", event => {
  owner = event.detail;
  offered = false;
  if (!owner) guide.close();
});
document.addEventListener("chessplease-player-settings", event => {
  if (!event.detail || event.detail.guide_seen || offered) return;
  offered = true;
  const welcome = byId("coach-welcome");
  const show = () => { if (owner && !guide.open) launch(); };
  queueMicrotask(() => {
    if (welcome.open) welcome.addEventListener("close",show,{once:true});
    else show();
  });
});
