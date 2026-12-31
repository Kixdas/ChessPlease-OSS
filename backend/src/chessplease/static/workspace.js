const toggle = document.querySelector("#menu-toggle");
const nav = document.querySelector("#app-nav");
const icons = {
  "/home": "M3 10l9-7 9 7v10H15v-7H9v7H3Z",
  "/review": "M16 16l5 5M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM7 11l2 2 5-5",
  "/stats": "M4 20v-6h3v6zm7 0V9h3v11zm7 0V3h3v17z",
  "/coach": "M2 9l10-5 10 5-10 5zM6 11v6q6 5 12 0v-6M22 9v7",
  "/bot": "M5 7h14q2 0 2 2v9q0 2-2 2H5q-2 0-2-2V9q0-2 2-2zM12 7V3M10 3h4M8 12v2m8-2v2M10 17h4",
  "/puzzles": "M3 5h6a3 3 0 1 1 6 0h4v5a3 3 0 1 1 0 6v5h-5a3 3 0 1 0-6 0H3v-6a3 3 0 1 0 0-6Z",
  "/lessons": "M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14",
  "/feed": "M3 4h15v14q0 2 2 2H5q-2 0-2-2zm15 5h4v9q0 2-2 2M7 9h7M7 13h7M7 16h4",
  "/settings": "M3 7h9m6 0h3M3 17h3m6 0h9M18 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM12 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"
};
for (const link of nav.querySelectorAll("a")) {
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(icon.namespaceURI, "path");
  path.setAttribute("d", icons[link.pathname]);
  icon.append(path);
  link.prepend(icon);
}

function closeMenu() {
  toggle.setAttribute("aria-expanded", "false");
}
toggle.addEventListener("click", () => {
  toggle.setAttribute("aria-expanded", toggle.getAttribute("aria-expanded") !== "true");
});
document.addEventListener("click", event => {
  if (!toggle.contains(event.target)) closeMenu();
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && toggle.getAttribute("aria-expanded") === "true") {
    closeMenu();
    toggle.focus();
  }
});
document.addEventListener("focusin", event => {
  if (!nav.contains(event.target) && event.target !== toggle) closeMenu();
});
document.addEventListener("chessplease-workspace", closeMenu);
function updateAccountLinks() {
  document.querySelector("#nav-settings").hidden = document.querySelector("#account-username").hidden;
}
document.addEventListener("chessplease-account", updateAccountLinks);
updateAccountLinks();
for (const button of document.querySelectorAll(".guest-signin")) {
  button.addEventListener("click", () => document.querySelector("#account-signin").click());
}
