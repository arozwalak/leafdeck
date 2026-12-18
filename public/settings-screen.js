/**
 * The settings screen: the study settings (they live on the server) and the settings of this device.
 * The state and the rules come from settings-model.js; this file draws them and talks to the server.
 */
import { el } from "./dom.js";
import {
  OFFLINE_NOTE,
  RETENTION_NOTE,
  buildChange,
  canSave,
  edit,
  emptyDraft,
  lastReport,
  markReset,
  readReport,
  rememberReport,
  rows,
  undoRow,
} from "./settings-model.js";
import { PREVIEW_FAILED, previewRequest, previewText, readPreview } from "./retention-preview-model.js";

/**
 * Asks the server for the settings. Returns the report, or null when the server cannot be reached
 * or does not offer settings.
 */
async function fetchReport() {
  const res = await fetch("/api/settings").catch(() => null);
  if (res === null || !res.ok) return null;
  return readReport(await res.json().catch(() => null));
}

/**
 * Draws the settings screen into `host`.
 * @param {HTMLElement} host
 * @param {{ onBack: () => void, onOpenTypes: () => void, storage: Storage, deviceRows: () => HTMLElement[] }} options
 *   `deviceRows` builds the picture limit row. App.js owns the picture state, so it builds the row.
 */
export function showSettings(host, { onBack, onOpenTypes, storage, deviceRows }) {
  const page = el("div", "page settings");
  host.replaceChildren(page);

  const head = el("div", "head");
  const back = el("button", "back", "‹");
  back.type = "button";
  back.setAttribute("aria-label", "Back");
  back.onclick = onBack;
  head.append(back, el("span", "tree", "Settings"), el("span", "count", ""));
  const body = el("div", "settings-body");
  page.append(head, body);

  /** @type {import("./settings-model.js").Report | null} */
  let report = null;
  let online = true;
  let draft = emptyDraft();
  /** @type {Record<string, string>} */
  let serverErrors = {};
  /** @type {Record<string, { row: HTMLElement, input: HTMLInputElement, hint: HTMLElement, problem: HTMLElement, action: HTMLButtonElement }>} */
  let parts = {};
  let saveButton = /** @type {HTMLButtonElement | null} */ (null);
  let status = el("p", "settings-status");
  let previewLine = el("p", "notice retention-preview");
  previewLine.hidden = true;
  /** The request that the line shows or waits for, as text. An answer for an older request is dropped. */
  let previewKey = "";
  let previewSeq = 0;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let previewTimer;

  /** Asks the server, half a second after the last edit, how the change would move the due dates. */
  const refreshPreview = () => {
    const body = report === null ? null : previewRequest({ report, draft, online });
    const key = body === null ? "" : JSON.stringify(body);
    if (key === previewKey) return;
    previewKey = key;
    clearTimeout(previewTimer);
    const mine = ++previewSeq;
    previewLine.hidden = true;
    if (body === null) return;
    previewTimer = setTimeout(async () => {
      const res = await fetch("/api/settings/preview", { method: "POST", body: JSON.stringify(body) }).catch(() => null);
      const answer = res !== null && res.ok ? readPreview(await res.json().catch(() => null)) : null;
      if (mine !== previewSeq) return;
      previewLine.textContent = answer === null ? PREVIEW_FAILED : previewText(answer);
      previewLine.hidden = false;
    }, 500);
  };

  /** Updates the rows in place, so a field that has the keyboard keeps it. */
  const paint = () => {
    if (report === null) return;
    const list = rows(report, draft, { online });
    for (const item of list) {
      const part = parts[item.key];
      if (part === undefined) continue;
      if (part.input.type === "checkbox") part.input.checked = item.input === true;
      else if (document.activeElement !== part.input) part.input.value = String(item.input);
      part.input.disabled = item.disabled;
      part.hint.textContent = item.hint;
      const message = item.problem ?? serverErrors[item.key] ?? "";
      part.problem.textContent = message;
      part.problem.hidden = message === "";
      part.row.classList.toggle("changed", item.changed);
      const undo = item.resetting || item.changed;
      part.action.hidden = item.disabled || !(undo || item.canReset);
      part.action.textContent = undo ? "Undo" : "Reset";
    }
    if (saveButton !== null) saveButton.disabled = !canSave({ report, draft, online });
    refreshPreview();
  };

  const build = () => {
    clearTimeout(previewTimer);
    previewSeq++;
    previewKey = "";
    previewLine = el("p", "notice retention-preview");
    previewLine.hidden = true;
    const study = el("section", "settings-section");
    study.append(el("h2", "", "Study"));
    if (!online) study.append(el("p", "notice", OFFLINE_NOTE));
    parts = {};
    if (report === null) {
      study.append(el("p", "empty", "No study settings are saved on this device yet. Open this screen once with a connection."));
    } else {
      for (const item of rows(report, draft, { online })) {
        const row = el("div", "setting");
        const label = el("label", "setting-label", item.label);
        const input = /** @type {HTMLInputElement} */ (el("input"));
        input.setAttribute("aria-label", item.label);
        if (item.kind === "switch") {
          input.type = "checkbox";
        } else {
          input.type = "text";
          input.inputMode = item.kind === "percent" ? "decimal" : "numeric";
          input.autocomplete = "off";
        }
        const key = item.key;
        input.oninput = () => {
          delete serverErrors[key];
          draft = edit(draft, key, input.type === "checkbox" ? input.checked : input.value);
          paint();
        };
        const unit = el("span", "unit", item.unit);
        const field = el("div", "setting-field");
        field.append(input, unit);
        const action = /** @type {HTMLButtonElement} */ (el("button", "setting-action", "Reset"));
        action.type = "button";
        action.onclick = () => {
          delete serverErrors[key];
          const current = rows(/** @type {import("./settings-model.js").Report} */ (report), draft).find((r) => r.key === key);
          draft = current !== undefined && (current.resetting || current.changed) ? undoRow(draft, key) : markReset(draft, key);
          paint();
        };
        const hint = el("p", "hint");
        const problem = el("p", "warn problem");
        label.append(field);
        row.append(label, hint, problem, action);
        study.append(row);
        parts[key] = { row, input, hint, problem, action };
        if (key === "maxIntervalDays") study.append(el("p", "notice retention-note", RETENTION_NOTE), previewLine);
      }
      saveButton = /** @type {HTMLButtonElement} */ (el("button", "save", "Save"));
      saveButton.type = "button";
      saveButton.onclick = () => void save();
      study.append(saveButton, status);
    }

    const types = el("section", "settings-section");
    const open = /** @type {HTMLButtonElement} */ (el("button", "setting-link", "Question types ›"));
    open.type = "button";
    open.onclick = onOpenTypes;
    types.append(open);

    const device = el("section", "settings-section");
    device.append(el("h2", "", "This device"));
    device.append(...deviceRows());
    body.replaceChildren(study, types, device);
    paint();
  };

  const save = async () => {
    if (report === null) return;
    const change = buildChange(report, draft);
    status.textContent = "Saving…";
    const res = await fetch("/api/settings", { method: "PUT", body: JSON.stringify(change) }).catch(() => null);
    if (res === null) {
      status.textContent = "No connection. Nothing was saved.";
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      const fresh = readReport(data);
      if (fresh !== null) {
        report = fresh;
        rememberReport(storage, fresh);
      }
      draft = emptyDraft();
      serverErrors = {};
      build();
      status.textContent = "Saved.";
      return;
    }
    serverErrors = typeof data.errors === "object" && data.errors !== null ? data.errors : {};
    status.textContent = typeof data.error === "string" ? `Not saved: ${data.error}` : `Not saved. The server answered ${res.status}.`;
    paint();
  };

  void (async () => {
    const fresh = await fetchReport();
    online = fresh !== null;
    report = fresh ?? lastReport(storage);
    if (fresh !== null) rememberReport(storage, fresh);
    build();
  })();
}
