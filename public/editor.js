/**
 * Tree editor: nested bullets with add and reword. The server owns the file
 * write; this file only draws the outline and sends the two edits.
 */
import { el } from "./dom.js";

/** Indent step per level, in pixels. */
const STEP = 18;

/** The open inline form: { kind: "add" | "reword", id: string | null } or null. */
let open = null;
/** The last error line, or null. */
let problem = null;

/**
 * Computes the indent depth of every identified row.
 * Rows without a block id cannot be edited, so they are counted, not drawn.
 *
 * @param {{ id: string | null, parentId: string | null, body: string }[]} leaves
 */
export function outlineRows(leaves) {
  /** @type {Map<string, number>} */
  const depth = new Map();
  const rows = [];
  let hidden = 0;
  for (const leaf of leaves) {
    if (leaf.id === null) {
      hidden += 1;
      continue;
    }
    const level = leaf.parentId === null ? 0 : (depth.get(leaf.parentId) ?? 0) + 1;
    depth.set(leaf.id, level);
    rows.push({ id: leaf.id, body: leaf.body, depth: level });
  }
  return { rows, hidden };
}

/** Sends one edit. Returns an error message, or null when the edit landed. */
async function send(path, payload) {
  const res = await fetch(path, { method: "POST", body: JSON.stringify(payload) }).catch(() => null);
  if (res === null) return "No connection.";
  if (res.ok) return null;
  if (res.status === 409) return "The file changed in Obsidian. Reloaded; try again.";
  const body = await res.json().catch(() => ({}));
  return typeof body.error === "string" ? body.error : "Edit failed.";
}

/** Builds the inline text form for an add or a reword. */
function form(initial, label, onSave, onCancel) {
  const wrap = el("form", "edit");
  const input = el("input");
  input.type = "text";
  input.value = initial;
  input.enterKeyHint = "done";
  input.setAttribute("aria-label", label);
  const save = el("button", "", "Save");
  save.type = "submit";
  const cancel = el("button", "", "Cancel");
  cancel.type = "button";
  cancel.onclick = onCancel;
  wrap.onsubmit = (event) => {
    event.preventDefault();
    save.disabled = true;
    void onSave(input.value);
  };
  wrap.append(input, save, cancel);
  queueMicrotask(() => input.focus());
  return wrap;
}

/** Loads a tree and draws the editor into `host`. `onBack` returns to the tree list. */
export async function showEditor(host, treeId, treeName, onBack) {
  const res = await fetch(`/api/trees/${encodeURIComponent(treeId)}`);
  if (!res.ok) {
    host.replaceChildren(el("p", "empty", "Tree failed to load."));
    return;
  }
  const tree = await res.json();
  const { rows, hidden } = outlineRows(tree.leaves);

  const redraw = () => void showEditor(host, treeId, treeName, onBack);
  const cancel = () => {
    open = null;
    problem = null;
    redraw();
  };
  const run = async (path, payload) => {
    problem = await send(path, payload);
    if (problem === null) open = null;
    redraw();
  };

  const head = el("div", "head");
  const back = el("button", "back", "‹");
  back.type = "button";
  back.setAttribute("aria-label", "Back to trees");
  back.onclick = () => {
    open = null;
    problem = null;
    onBack();
  };
  head.append(back, el("span", "tree", treeName), el("span", "count", "editing"));

  const page = el("div", "page editor");
  page.append(head);
  if (problem !== null) page.append(el("p", "warn", problem));

  for (const row of rows) {
    const line = el("div", "row");
    line.style.marginLeft = `${row.depth * STEP}px`;
    line.append(el("span", "text", row.body));
    const reword = el("button", "tool", "✎");
    reword.type = "button";
    reword.setAttribute("aria-label", `Reword ${row.body}`);
    reword.onclick = () => {
      open = { kind: "reword", id: row.id };
      problem = null;
      redraw();
    };
    const add = el("button", "tool", "+");
    add.type = "button";
    add.setAttribute("aria-label", `Add under ${row.body}`);
    add.onclick = () => {
      open = { kind: "add", id: row.id };
      problem = null;
      redraw();
    };
    line.append(reword, add);
    page.append(line);
    if (open?.id === row.id) {
      const inline =
        open.kind === "reword"
          ? form(row.body, "New text", (text) => run("/api/reword", { treeId, leafId: row.id, body: text }), cancel)
          : form("", "New leaf text", (text) => run("/api/leaf", { treeId, parentId: row.id, body: text }), cancel);
      inline.style.marginLeft = `${(row.depth + (open.kind === "add" ? 1 : 0)) * STEP}px`;
      page.append(inline);
    }
  }

  if (open?.kind === "add" && open.id === null) {
    page.append(form("", "New top-level text", (text) => run("/api/leaf", { treeId, parentId: null, body: text }), cancel));
  } else {
    const top = el("button", "tool wide", "+ Add at top");
    top.type = "button";
    top.onclick = () => {
      open = { kind: "add", id: null };
      problem = null;
      redraw();
    };
    page.append(top);
  }
  if (hidden > 0) page.append(el("p", "empty", `${hidden} bullets have no id yet and are hidden.`));
  host.replaceChildren(page);
}
