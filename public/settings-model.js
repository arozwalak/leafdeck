/**
 * What the settings screen needs to know. Pure state: no DOM, no network.
 *
 * @typedef {"count" | "percent" | "days" | "switch"} Kind
 * @typedef {{ value: number | boolean, default: number | boolean, fallback: number | boolean, source: "saved" | "env" | "default", kind: Kind, min?: number, max?: number }} Field
 * @typedef {{ settings: Record<string, Field> }} Report
 * @typedef {{ edits: Record<string, string | boolean>, resets: string[] }} Draft
 * @typedef {{ getItem(key: string): string | null, setItem(key: string, value: string): void }} KeyValueStorage
 * @typedef {{ key: string, label: string, kind: Kind, unit: string, input: string | boolean, hint: string, changed: boolean, resetting: boolean, canReset: boolean, problem: string | null, disabled: boolean }} Row
 */

export const RETENTION_NOTE = "Saving moves due dates of reviewed leaves at once.";
export const OFFLINE_NOTE = "Needs a connection to change.";

const STORAGE_KEY = "leafdeck.studySettings";

/** The settings in the order of the screen, with the label and unit of each. */
const ROWS = [
  { key: "newPerDay", label: "New leaves a day", unit: "" },
  { key: "retentionLow", label: "Retention, low yield", unit: "%" },
  { key: "retentionMedium", label: "Retention, medium yield", unit: "%" },
  { key: "retentionHigh", label: "Retention, high yield", unit: "%" },
  { key: "maxIntervalDays", label: "Longest wait", unit: "days" },
  { key: "primingEnabled", label: "Priming screen", unit: "" },
  { key: "primingDays", label: "Days between priming", unit: "days" },
];

const KINDS = ["count", "percent", "days", "switch"];
const SOURCES = ["saved", "env", "default"];

/** @returns {Draft} */
export function emptyDraft() {
  return { edits: {}, resets: [] };
}

/**
 * The user typed or switched a row.
 * @param {Draft} draft
 * @param {string} key
 * @param {string | boolean} input
 * @returns {Draft}
 */
export function edit(draft, key, input) {
  return { edits: { ...draft.edits, [key]: input }, resets: draft.resets.filter((item) => item !== key) };
}

/**
 * The user pressed Reset on a row.
 * @param {Draft} draft
 * @param {string} key
 * @returns {Draft}
 */
export function markReset(draft, key) {
  const { [key]: _gone, ...edits } = draft.edits;
  return { edits, resets: draft.resets.includes(key) ? draft.resets : [...draft.resets, key] };
}

/**
 * Drops the edit and the reset of a row.
 * @param {Draft} draft
 * @param {string} key
 * @returns {Draft}
 */
export function undoRow(draft, key) {
  const { [key]: _gone, ...edits } = draft.edits;
  return { edits, resets: draft.resets.filter((item) => item !== key) };
}

/** @param {string} text */
function parseNumber(text) {
  const trimmed = text.trim();
  return trimmed === "" ? Number.NaN : Number(trimmed);
}

/**
 * @param {number | boolean} value
 * @param {string} unit
 */
function show(value, unit) {
  if (typeof value === "boolean") return value ? "on" : "off";
  return unit === "days" ? `${value} days` : `${value}${unit}`;
}

/**
 * The message for an edited number that does not fit, or null.
 * @param {Field} field
 * @param {string | boolean} input
 */
function numberProblem(field, input) {
  if (field.kind === "switch") return null;
  const value = parseNumber(String(input));
  const min = field.min ?? 0;
  const max = field.max;
  if (field.kind === "percent") {
    return Number.isFinite(value) && value >= min && value <= (max ?? 100) ? null : `Enter a number from ${min} to ${max}.`;
  }
  if (field.kind === "days") {
    return Number.isInteger(value) && value >= min && value <= (max ?? Infinity) ? null : `Enter a whole number of days from ${min} to ${max}.`;
  }
  return Number.isInteger(value) && value >= min ? null : `Enter a whole number, ${min} or more.`;
}

/**
 * What a row shows now: the reset value, the typed text, or the saved value.
 * @param {Report} report
 * @param {Draft} draft
 * @param {string} key
 * @returns {string | boolean}
 */
function inputOf(report, draft, key) {
  const field = /** @type {Field} */ (report.settings[key]);
  const resetting = draft.resets.includes(key) && field.source === "saved";
  const raw = resetting ? field.fallback : key in draft.edits ? /** @type {string | boolean} */ (draft.edits[key]) : field.value;
  return typeof raw === "boolean" ? raw : String(raw);
}

/**
 * The value a row has after the change, or null when the typed text is not a number.
 * @param {Report} report
 * @param {Draft} draft
 * @param {string} key
 */
function numberOf(report, draft, key) {
  const input = inputOf(report, draft, key);
  const value = typeof input === "string" ? parseNumber(input) : Number.NaN;
  return Number.isFinite(value) ? value : null;
}

/**
 * Whether a row differs from the saved state: typed to another value, or marked for reset.
 * @param {Report} report
 * @param {Draft} draft
 * @param {string} key
 */
function isChanged(report, draft, key) {
  const field = /** @type {Field} */ (report.settings[key]);
  if (draft.resets.includes(key)) return field.source === "saved";
  if (!(key in draft.edits)) return false;
  const input = /** @type {string | boolean} */ (draft.edits[key]);
  if (typeof input === "boolean") return input !== field.value;
  const value = parseNumber(input);
  return !(Number.isFinite(value) && value === field.value);
}

/**
 * The rows of the screen with their state.
 * @param {Report} report
 * @param {Draft} draft
 * @param {{ online?: boolean }} [options]
 * @returns {Row[]}
 */
export function rows(report, draft, options = {}) {
  const online = options.online ?? true;
  const retentionChanged = ["retentionLow", "retentionMedium", "retentionHigh"].some((key) => isChanged(report, draft, key));
  const low = numberOf(report, draft, "retentionLow");
  const medium = numberOf(report, draft, "retentionMedium");
  const high = numberOf(report, draft, "retentionHigh");
  /** @type {Record<string, string>} */
  const order = {};
  if (retentionChanged) {
    if (low !== null && medium !== null && low > medium) order["retentionLow"] = "Low must not be above medium.";
    if (medium !== null && high !== null && medium > high) order["retentionMedium"] = "Medium must not be above high.";
  }
  return ROWS.map(({ key, label, unit }) => {
    const field = /** @type {Field} */ (report.settings[key]);
    const changed = isChanged(report, draft, key);
    const resetting = draft.resets.includes(key) && field.source === "saved";
    const typed = key in draft.edits && !resetting;
    const own = typed ? numberProblem(field, /** @type {string | boolean} */ (draft.edits[key])) : null;
    const hint = field.fallback === field.default ? `Default ${show(field.default, unit)}` : `Server setting ${show(field.fallback, unit)}`;
    return {
      key,
      label,
      kind: field.kind,
      unit,
      input: inputOf(report, draft, key),
      hint,
      changed,
      resetting,
      canReset: field.source === "saved" && !resetting,
      problem: own ?? order[key] ?? null,
      disabled: !online,
    };
  });
}

/**
 * The body of the save request: only what changed. A reset is null.
 * @param {Report} report
 * @param {Draft} draft
 * @returns {Record<string, number | boolean | null>}
 */
export function buildChange(report, draft) {
  /** @type {Record<string, number | boolean | null>} */
  const change = {};
  for (const { key } of ROWS) {
    if (!isChanged(report, draft, key)) continue;
    const field = /** @type {Field} */ (report.settings[key]);
    if (draft.resets.includes(key) && field.source === "saved") {
      change[key] = null;
      continue;
    }
    const input = /** @type {string | boolean} */ (draft.edits[key]);
    if (typeof input === "boolean") change[key] = input;
    else if (numberProblem(field, input) === null) change[key] = parseNumber(input);
  }
  return change;
}

/**
 * Whether the Save button works: something changed, nothing is wrong, and the phone is online.
 * @param {{ report: Report, draft: Draft, online: boolean }} state
 */
export function canSave({ report, draft, online }) {
  if (!online) return false;
  if (Object.keys(buildChange(report, draft)).length === 0) return false;
  return rows(report, draft).every((item) => item.problem === null);
}

/**
 * The report of the server, or null when it is damaged.
 * @param {unknown} value
 * @returns {Report | null}
 */
export function readReport(value) {
  if (typeof value !== "object" || value === null) return null;
  const settings = /** @type {Record<string, unknown>} */ (value).settings;
  if (typeof settings !== "object" || settings === null) return null;
  /** @type {Record<string, Field>} */
  const out = {};
  for (const { key } of ROWS) {
    const item = /** @type {Record<string, unknown>} */ (settings)[key];
    if (typeof item !== "object" || item === null) return null;
    const { value: now, default: byDefault, fallback, source, kind, min, max } = /** @type {Record<string, unknown>} */ (item);
    const plain = (/** @type {unknown} */ x) => typeof x === "boolean" || (typeof x === "number" && Number.isFinite(x));
    if (!plain(now) || !plain(byDefault) || !plain(fallback)) return null;
    if (typeof source !== "string" || !SOURCES.includes(source) || typeof kind !== "string" || !KINDS.includes(kind)) return null;
    out[key] = /** @type {Field} */ ({
      value: now,
      default: byDefault,
      fallback,
      source,
      kind,
      ...(typeof min === "number" ? { min } : {}),
      ...(typeof max === "number" ? { max } : {}),
    });
  }
  return { settings: out };
}

/**
 * Keeps the last report on the device, so the screen can show it with no connection.
 * @param {KeyValueStorage} storage
 * @param {Report} report
 */
export function rememberReport(storage, report) {
  storage.setItem(STORAGE_KEY, JSON.stringify(report));
}

/**
 * The last report kept on the device, or null.
 * @param {KeyValueStorage} storage
 * @returns {Report | null}
 */
export function lastReport(storage) {
  const text = storage.getItem(STORAGE_KEY);
  if (text === null) return null;
  try {
    return readReport(JSON.parse(text));
  } catch {
    return null;
  }
}
