// Original geometric and pixel silhouettes. Use the same art in promotion menus.
const shapes = {
  modern: {
    P: "M12 36L18 22A9 9 0 1 1 30 22L36 36Z",
    R: "M13 36L15 18H9V6H16V12H21V6H27V12H32V6H39V18H33L35 36ZM15 20H33",
    N: "M10 36L24 19L12 25L6 20L17 9L15 4L29 8L37 19L38 36ZM18 14H21",
    B: "M10 36L19 26Q7 19 24 4L28 8L22 17L31 12Q38 22 29 26L38 36ZM18 28H30",
    Q: "M12 36L5 9L17 19L24 4L31 19L43 9L36 36ZM12 30H36",
    K: "M24 3V17M18 9H30M13 36L7 21Q10 12 24 18Q38 12 41 21L35 36ZM12 29H36",
  },
  pixel: {
    P: "M12 36V30H18V21H15V9H20V6H28V9H33V21H30V30H36V36Z",
    R: "M12 36V30H16V18H9V6H15V12H21V6H27V12H33V6H39V18H32V30H36V36Z",
    N: "M10 36V30H16V25H22V20H16V23H6V15H11V10H17V5H29V10H34V16H39V36ZM18 14H22",
    B: "M10 36V30H18V24H12V13H17V8H21V4H27V8H31V13H26V18H32V13H36V24H30V30H38V36Z",
    Q: "M12 36V24H8V15H4V8H11V15H17V21H21V6H27V21H31V15H37V8H44V15H40V24H36V36ZM13 29H35",
    K: "M21 4H27V9H32V14H27V19H40V28H35V36H13V28H8V19H21V14H16V9H21ZM14 28H34",
  },
};
const art = document.createElement("style");
for (const [style, set] of Object.entries(shapes)) {
  for (const [type, path] of Object.entries(set)) {
    for (const color of ["w", "b"]) {
      const ink = color === "w" ? "#fffdf4" : "#132036";
      const edge = color === "w" ? "#152139" : "#060d19";
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><g fill="${ink}" stroke="${edge}" stroke-width="2.2" stroke-linejoin="${style === "pixel" ? "miter" : "round"}"><path d="${path}"/><path d="M8 36H40V42H8Z"/></g><path stroke="${color === "w" ? "#8699a5" : "#91b4c4"}" stroke-width="2" d="M12 39H36"/></svg>`;
      art.textContent += `html[data-pieces="${style}"] img[src$="/cburnett/${color}${type}.svg"] {content:url("data:image/svg+xml,${encodeURIComponent(svg)}")}\n`;
    }
  }
}
document.head.append(art);

const key = "chessplease.appearance.v1";
export const options = {
  theme: ["Slate", "Forest", "Walnut", "Ocean", "Amethyst", "Ember"],
  pieces: ["Classic", "Modern", "Pixel"],
  effect: ["Default", "Lightning", "Arcade", "Off"],
};
export function appearance(changes = {}) {
  let stored;
  try { stored = JSON.parse(localStorage.getItem(key)); } catch {}
  const values = {};
  for (const [name, choices] of Object.entries(options)) {
    const value = changes[name] ?? stored?.[name];
    values[name] = choices.includes(value) ? value : choices[0];
    document.documentElement.dataset[name] = values[name].toLowerCase();
  }
  try { localStorage.setItem(key, JSON.stringify(values)); } catch {}
  return values;
}
appearance();
