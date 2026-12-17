const ICONS = {
  pencil: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l1-4L16.5 4.5a2 2 0 0 1 3 0l0 0a2 2 0 0 1 0 3L8 19z"/><path d="M14.5 6.5l3 3"/></svg>',
  grid: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5"/><rect x="13.5" y="4" width="6.5" height="6.5"/><rect x="4" y="13.5" width="6.5" height="6.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5"/></svg>',
  gear: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.89 5.11 L10.33 2.55 L13.67 2.55 L14.11 5.11 L15.38 5.64 L17.51 4.14 L19.86 6.49 L18.36 8.62 L18.89 9.89 L21.45 10.33 L21.45 13.67 L18.89 14.11 L18.36 15.38 L19.86 17.51 L17.51 19.86 L15.38 18.36 L14.11 18.89 L13.67 21.45 L10.33 21.45 L9.89 18.89 L8.62 18.36 L6.49 19.86 L4.14 17.51 L5.64 15.38 L5.11 14.11 L2.55 13.67 L2.55 10.33 L5.11 9.89 L5.64 8.62 L4.14 6.49 L6.49 4.14 L8.62 5.64 Z"/><circle cx="12" cy="12" r="3"/></svg>',
  list: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
};

/** Makes a small line icon from the fixed set: pencil, grid, list, gear. */
export function icon(name) {
  const node = document.createElement("span");
  node.className = "icon";
  node.innerHTML = ICONS[name];
  return node;
}

/** Makes an element with optional class and text. */
export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
