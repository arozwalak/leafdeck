import { readPictures } from "./picture-view.js";

/**
 * What a card shows around its priming. Pure state: no DOM, no network.
 *
 * @typedef {{ text: string, source: "yours" | "app" }} PrimerText
 * @typedef {{ priming: PrimerText | null, explanation: PrimerText | null, pictures: import("./picture-view.js").Picture[] }} Primer
 * @typedef {{ done: boolean, primer: Primer | null, acknowledged: boolean }} PrimerLoad
 */

/**
 * Which step a card is on: waiting for the primer, the "Before you answer" screen, or the card itself.
 * @param {PrimerLoad} load
 * @returns {"wait" | "primer" | "card"}
 */
export function cardStep(load) {
  if (!load.done) return "wait";
  if (load.primer?.priming != null && !load.acknowledged) return "primer";
  return "card";
}

/**
 * Only text that the app wrote may be flagged; the user's own text is never offered.
 * @param {PrimerText | null} priming
 */
export function canFlag(priming) {
  return priming?.source === "app";
}

/**
 * The explanation for the answer side. It stays hidden when the primer screen just showed it.
 * @param {PrimerLoad} load
 * @returns {PrimerText | null}
 */
export function answerExplanation(load) {
  if (!load.done || load.acknowledged) return null;
  return load.primer?.explanation ?? null;
}

/** @param {unknown} value @returns {PrimerText | null} */
function readText(value) {
  if (typeof value !== "object" || value === null) return null;
  const { text, source } = /** @type {Record<string, unknown>} */ (value);
  if (typeof text !== "string" || text.trim() === "") return null;
  return source === "app" || source === "yours" ? { text, source } : null;
}

/**
 * Starts the primer request of one card. A failure or a slow reply gives an empty primer,
 * so the card shows without priming. The server keeps writing a slow text for the next time.
 * @param {typeof fetch} fetchFn
 * @param {string} treeId
 * @param {string} leafId
 * @param {number} waitMs
 * @returns {PrimerLoad & { promise: Promise<void> }}
 */
export function createPrimerLoad(fetchFn, treeId, leafId, waitMs) {
  /** @type {PrimerLoad & { promise: Promise<void> }} */
  const load = { done: false, primer: null, acknowledged: false, promise: Promise.resolve() };
  const query = new URLSearchParams({ treeId, leafId });
  load.promise = fetchFn(`/api/primer?${query}`, { signal: AbortSignal.timeout(waitMs) })
    .then((res) => (res.ok ? res.json() : null))
    .then((body) => {
      load.primer = { priming: readText(body?.priming), explanation: readText(body?.explanation), pictures: readPictures(body?.pictures) };
    })
    .catch(() => {
      load.primer = { priming: null, explanation: null, pictures: [] };
    })
    .finally(() => {
      load.done = true;
    });
  return load;
}
