/**
 * What the question types screen needs to know. Pure state: no DOM, no network.
 *
 * @typedef {{ name: string, shape: "reveal" | "choice", stage: "new" | "learning" | "solid", default: boolean, instruction: string }} TypeCard
 * @typedef {{ builtIn: string[], types: TypeCard[], problems: string[], noteFound: boolean }} TypesScreen
 * @typedef {{ getItem(key: string): string | null, setItem(key: string, value: string): void }} KeyValueStorage
 */

export const OFFLINE_NOTE = "Needs a connection to refresh.";

const STORAGE_KEY = "leafdeck.questionTypes";
const SHAPES = ["reveal", "choice"];
const STAGES = ["new", "learning", "solid"];

/**
 * What one card shows: the tag to type in a tree, a line of facts, and the instruction as written.
 * @param {TypeCard} type
 */
export function cardView(type) {
  return {
    tag: `/q_${type.name}`,
    facts: `${type.shape} · stage ${type.stage} · default ${type.default ? "on" : "off"}`,
    instruction: type.instruction,
  };
}

/**
 * The line that lists the built-in tag names.
 * @param {string[]} names
 */
export function builtInLine(names) {
  return names.length === 0 ? "" : `Built in: ${names.join(", ")}`;
}

/**
 * The line that tells where to change the types.
 * @param {boolean} noteFound
 */
export function noteHint(noteFound) {
  return noteFound
    ? "To change these, edit the note question-types.md in the _config folder of your trees, in Obsidian. A change shows here the next time you open this screen."
    : "No types note yet. To add your own types, create the note question-types.md in the _config folder of your trees, in Obsidian.";
}

/**
 * "1 custom type, 2 problems".
 * @param {TypesScreen} screen
 */
export function summaryLine(screen) {
  const count = screen.types.length;
  const types = count === 0 ? "No custom types" : `${count} custom ${count === 1 ? "type" : "types"}`;
  const bad = screen.problems.length;
  const problems = bad === 0 ? "no problems" : `${bad} ${bad === 1 ? "problem" : "problems"}`;
  return `${types}, ${problems}`;
}

/**
 * One card from the server's answer, or null when it is damaged.
 * @param {unknown} value
 * @returns {TypeCard | null}
 */
function readCard(value) {
  if (typeof value !== "object" || value === null) return null;
  const { name, shape, stage, default: byDefault, instruction } = /** @type {Record<string, unknown>} */ (value);
  if (typeof name !== "string" || typeof instruction !== "string" || typeof byDefault !== "boolean") return null;
  if (typeof shape !== "string" || !SHAPES.includes(shape) || typeof stage !== "string" || !STAGES.includes(stage)) return null;
  return /** @type {TypeCard} */ ({ name, shape, stage, default: byDefault, instruction });
}

/**
 * The server's answer, or null when it is damaged. A damaged card is left out.
 * @param {unknown} value
 * @returns {TypesScreen | null}
 */
export function readTypesScreen(value) {
  if (typeof value !== "object" || value === null) return null;
  const { builtIn, types, problems, noteFound } = /** @type {Record<string, unknown>} */ (value);
  const texts = (/** @type {unknown} */ list) => Array.isArray(list) && list.every((item) => typeof item === "string");
  if (!texts(builtIn) || !texts(problems) || !Array.isArray(types) || typeof noteFound !== "boolean") return null;
  /** @type {TypeCard[]} */
  const cards = [];
  for (const item of types) {
    const card = readCard(item);
    if (card !== null) cards.push(card);
  }
  return { builtIn: /** @type {string[]} */ (builtIn), types: cards, problems: /** @type {string[]} */ (problems), noteFound };
}

/**
 * Keeps the last answer on the device, so the screen can show it with no connection.
 * @param {KeyValueStorage} storage
 * @param {TypesScreen} screen
 */
export function rememberTypes(storage, screen) {
  storage.setItem(STORAGE_KEY, JSON.stringify(screen));
}

/**
 * The last answer kept on the device, or null.
 * @param {KeyValueStorage} storage
 * @returns {TypesScreen | null}
 */
export function lastTypes(storage) {
  const text = storage.getItem(STORAGE_KEY);
  if (text === null) return null;
  try {
    return readTypesScreen(JSON.parse(text));
  } catch {
    return null;
  }
}
