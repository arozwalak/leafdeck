/**
 * The question types screen: the custom types the app understood from the types note, and the sections it skipped.
 * Read-only. The server reads the note; the text comes from question-types-model.js.
 */
import { el } from "./dom.js";
import { OFFLINE_NOTE, builtInLine, cardView, lastTypes, noteHint, readTypesScreen, rememberTypes, summaryLine } from "./question-types-model.js";

/** The server's answer, or null when it cannot be reached or does not offer question types. */
async function fetchTypes() {
  const res = await fetch("/api/question-types").catch(() => null);
  if (res === null || !res.ok) return null;
  return readTypesScreen(await res.json().catch(() => null));
}

/**
 * Draws the question types screen into `host`.
 * @param {HTMLElement} host
 * @param {{ onBack: () => void, storage: Storage }} options
 */
export function showQuestionTypes(host, { onBack, storage }) {
  const page = el("div", "page types");
  host.replaceChildren(page);

  const head = el("div", "head");
  const back = el("button", "back", "‹");
  back.type = "button";
  back.setAttribute("aria-label", "Back");
  back.onclick = onBack;
  head.append(back, el("span", "tree", "Question types"), el("span", "count", ""));
  const body = el("div", "types-body");
  body.append(el("p", "empty", "Loading…"));
  page.append(head, body);

  /**
   * @param {import("./question-types-model.js").TypesScreen | null} screen
   * @param {boolean} online
   */
  const draw = (screen, online) => {
    if (screen === null) {
      body.replaceChildren(el("p", "empty", "No question types are saved on this device yet. Open this screen once with a connection."));
      return;
    }
    const nodes = [];
    if (!online) nodes.push(el("p", "notice", OFFLINE_NOTE));
    nodes.push(el("p", "types-built-in", builtInLine(screen.builtIn)));
    nodes.push(el("p", "types-summary", summaryLine(screen)));
    for (const problem of screen.problems) nodes.push(el("p", "warn", problem));
    const list = el("div", "types-list" + (online ? "" : " offline"));
    for (const type of screen.types) {
      const view = cardView(type);
      const card = el("div", "type-card");
      card.append(el("p", "type-tag", view.tag), el("p", "hint", view.facts), el("p", "type-instruction", view.instruction));
      list.append(card);
    }
    nodes.push(list, el("p", "hint types-hint", noteHint(screen.noteFound)));
    body.replaceChildren(...nodes);
  };

  void (async () => {
    const fresh = await fetchTypes();
    if (fresh !== null) rememberTypes(storage, fresh);
    draw(fresh ?? lastTypes(storage), fresh !== null);
  })();
}
