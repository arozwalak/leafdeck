/**
 * What the retention preview line needs to know. Pure state: no DOM, no network.
 * The screen decides when to ask; this module decides whether a preview is wanted, what to send and what to say.
 */
import { buildChange, canSave } from "./settings-model.js";

export const PREVIEW_NO_LEAVES = "No reviewed leaves yet, so nothing moves.";
export const PREVIEW_FAILED = "Could not work out the preview.";

/** The settings that move due dates. */
const PREVIEW_KEYS = ["retentionLow", "retentionMedium", "retentionHigh", "maxIntervalDays"];

/**
 * The body of a preview request, or null when no preview is wanted:
 * offline, nothing changed in the retention numbers or the longest wait, or a problem on a row.
 * @param {{ report: import("./settings-model.js").Report, draft: import("./settings-model.js").Draft, online: boolean }} state
 * @returns {Record<string, number | null> | null}
 */
export function previewRequest({ report, draft, online }) {
  if (!canSave({ report, draft, online })) return null;
  const change = buildChange(report, draft);
  /** @type {Record<string, number | null>} */
  const body = {};
  for (const key of PREVIEW_KEYS) {
    const value = change[key];
    if (value !== undefined) body[key] = /** @type {number | null} */ (value);
  }
  return Object.keys(body).length === 0 ? null : body;
}

/** @param {number} n */
const leaves = (n) => (n === 1 ? "leaf" : "leaves");

/**
 * The line under the retention note.
 * @param {{ sooner: number, later: number, same: number, dueNow: { before: number, after: number } }} preview
 */
export function previewText(preview) {
  const { sooner, later, same, dueNow } = preview;
  if (sooner + later + same === 0) return PREVIEW_NO_LEAVES;
  /** @type {string[]} */
  const parts = [];
  /** @param {number} n @param {string} phrase @param {string} tail */
  const add = (n, phrase, tail) => {
    if (n === 0) return;
    parts.push(parts.length === 0 ? `${n} ${leaves(n)} ${phrase}` : `${n} ${tail}`);
  };
  add(sooner, `${sooner === 1 ? "comes" : "come"} back sooner`, "sooner");
  add(later, `${later === 1 ? "comes" : "come"} back later`, "later");
  add(same, `${same === 1 ? "stays" : "stay"} the same`, `${same === 1 ? "stays" : "stay"} the same`);
  const diff = dueNow.after - dueNow.before;
  const now =
    diff === 0
      ? "No change in what is due now."
      : `${Math.abs(diff)} ${diff > 0 ? "more" : "fewer"} ${leaves(Math.abs(diff))} ${Math.abs(diff) === 1 ? "is" : "are"} due now.`;
  return `${parts.join(", ")}. ${now}`;
}

/**
 * The server's answer, or null when it is damaged.
 * @param {unknown} value
 * @returns {{ sooner: number, later: number, same: number, dueNow: { before: number, after: number } } | null}
 */
export function readPreview(value) {
  if (typeof value !== "object" || value === null) return null;
  const { sooner, later, same, dueNow } = /** @type {Record<string, unknown>} */ (value);
  const count = (/** @type {unknown} */ n) => typeof n === "number" && Number.isFinite(n);
  if (!count(sooner) || !count(later) || !count(same) || typeof dueNow !== "object" || dueNow === null) return null;
  const { before, after } = /** @type {Record<string, unknown>} */ (dueNow);
  if (!count(before) || !count(after)) return null;
  return /** @type {never} */ ({ sooner, later, same, dueNow: { before, after } });
}
