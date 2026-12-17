import assert from "node:assert/strict";
import { test } from "node:test";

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
} from "../public/settings-model.js";

function field(extra) {
  return { value: 0, default: 0, fallback: 0, source: "default", kind: "count", min: 0, ...extra };
}

/** A report as the server sends it, with the defaults. Pass changes per key. */
function report(changes = {}) {
  const base = {
    newPerDay: field({ value: 10, default: 10, fallback: 10, kind: "count", min: 0 }),
    retentionLow: field({ value: 85, default: 85, fallback: 85, kind: "percent", min: 70, max: 99 }),
    retentionMedium: field({ value: 90, default: 90, fallback: 90, kind: "percent", min: 70, max: 99 }),
    retentionHigh: field({ value: 93, default: 93, fallback: 93, kind: "percent", min: 70, max: 99 }),
    maxIntervalDays: field({ value: 365, default: 365, fallback: 365, kind: "days", min: 30, max: 36500 }),
    primingEnabled: field({ value: true, default: true, fallback: true, kind: "switch" }),
    primingDays: field({ value: 7, default: 7, fallback: 7, kind: "count", min: 1 }),
  };
  for (const [key, extra] of Object.entries(changes)) base[key] = { ...base[key], ...extra };
  return { settings: base };
}

function fakeStorage() {
  const items = new Map();
  return { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => void items.set(key, value), removeItem: (key) => void items.delete(key) };
}

const row = (r, d, key) => rows(r, d).find((item) => item.key === key);

test("the screen shows the seven study rows in order, with a label and a unit", () => {
  const list = rows(report(), emptyDraft());
  assert.deepEqual(list.map((item) => item.key), ["newPerDay", "retentionLow", "retentionMedium", "retentionHigh", "maxIntervalDays", "primingEnabled", "primingDays"]);
  assert.deepEqual(list.map((item) => item.label), ["New leaves a day", "Retention, low yield", "Retention, medium yield", "Retention, high yield", "Longest wait", "Priming screen", "Days between priming"]);
  assert.deepEqual(list.map((item) => item.unit), ["", "%", "%", "%", "days", "", "days"]);
});

test("each row shows the current value as text, and the switch as a flag", () => {
  const list = rows(report(), emptyDraft());
  assert.equal(list[0].input, "10");
  assert.equal(list[3].input, "93");
  assert.equal(list[5].input, true);
  assert.equal(list.every((item) => !item.changed && item.problem === null), true);
});

test("the hint shows the default, or the server's own setting when it differs from the default", () => {
  assert.equal(row(report(), emptyDraft(), "retentionHigh").hint, "Default 93%");
  assert.equal(row(report(), emptyDraft(), "newPerDay").hint, "Default 10");
  assert.equal(row(report(), emptyDraft(), "maxIntervalDays").hint, "Default 365 days");
  assert.equal(row(report(), emptyDraft(), "primingEnabled").hint, "Default on");
  assert.equal(row(report({ retentionHigh: { value: 91, fallback: 91, source: "env" } }), emptyDraft(), "retentionHigh").hint, "Server setting 91%");
});

test("a saved value can be reset; a default or env value cannot", () => {
  const r = report({ retentionHigh: { value: 95, source: "saved" }, newPerDay: { value: 4, fallback: 4, source: "env" } });
  assert.equal(row(r, emptyDraft(), "retentionHigh").canReset, true);
  assert.equal(row(r, emptyDraft(), "newPerDay").canReset, false);
  assert.equal(row(r, emptyDraft(), "retentionLow").canReset, false);
});

test("typing a different value marks the row changed; typing the same value back does not", () => {
  const r = report();
  const typed = edit(emptyDraft(), "newPerDay", "20");
  assert.equal(row(r, typed, "newPerDay").input, "20");
  assert.equal(row(r, typed, "newPerDay").changed, true);
  assert.equal(row(r, edit(typed, "newPerDay", "10"), "newPerDay").changed, false);
});

test("buildChange sends only what changed, numbers as numbers and the switch as true or false", () => {
  const r = report();
  let draft = edit(emptyDraft(), "newPerDay", "20");
  draft = edit(draft, "retentionHigh", " 94.5 ");
  draft = edit(draft, "primingEnabled", false);
  draft = edit(draft, "primingDays", "7");
  assert.deepEqual(buildChange(r, draft), { newPerDay: 20, retentionHigh: 94.5, primingEnabled: false });
});

test("a reset sends null, and only for a value that is saved", () => {
  const r = report({ retentionHigh: { value: 95, source: "saved" } });
  assert.deepEqual(buildChange(r, markReset(emptyDraft(), "retentionHigh")), { retentionHigh: null });
  assert.deepEqual(buildChange(r, markReset(emptyDraft(), "retentionLow")), {});
  const shown = row(r, markReset(emptyDraft(), "retentionHigh"), "retentionHigh");
  assert.equal(shown.input, "93");
  assert.equal(shown.resetting, true);
  assert.equal(shown.changed, true);
});

test("a reset shows the fallback value, which is the server's setting when there is one", () => {
  const r = report({ retentionHigh: { value: 95, default: 93, fallback: 91, source: "saved" } });
  assert.equal(row(r, markReset(emptyDraft(), "retentionHigh"), "retentionHigh").input, "91");
});

test("editing a row that was marked for reset cancels the reset; undo drops both", () => {
  const r = report({ retentionHigh: { value: 95, source: "saved" } });
  const edited = edit(markReset(emptyDraft(), "retentionHigh"), "retentionHigh", "96");
  assert.deepEqual(buildChange(r, edited), { retentionHigh: 96 });
  assert.deepEqual(buildChange(r, undoRow(edited, "retentionHigh")), {});
  assert.deepEqual(buildChange(r, undoRow(markReset(emptyDraft(), "retentionHigh"), "retentionHigh")), {});
});

test("a bad number shows its message under the row and stops the save", () => {
  const r = report();
  const cases = [
    ["retentionLow", "69", "Enter a number from 70 to 99."],
    ["retentionLow", "abc", "Enter a number from 70 to 99."],
    ["retentionLow", "", "Enter a number from 70 to 99."],
    ["maxIntervalDays", "29", "Enter a whole number of days from 30 to 36500."],
    ["maxIntervalDays", "365.5", "Enter a whole number of days from 30 to 36500."],
    ["newPerDay", "-1", "Enter a whole number, 0 or more."],
    ["newPerDay", "2.5", "Enter a whole number, 0 or more."],
    ["primingDays", "0", "Enter a whole number, 1 or more."],
  ];
  for (const [key, text, message] of cases) {
    const draft = edit(emptyDraft(), key, text);
    assert.equal(row(r, draft, key).problem, message, `${key}=${text}`);
    assert.equal(canSave({ report: r, draft, online: true }), false, `${key}=${text}`);
  }
});

test("a decimal retention is fine; the limits themselves are fine", () => {
  const r = report();
  for (const [key, text] of [["retentionHigh", "96.5"], ["retentionLow", "70"], ["retentionHigh", "99"], ["maxIntervalDays", "30"], ["maxIntervalDays", "36500"], ["newPerDay", "0"], ["primingDays", "1"]]) {
    assert.equal(row(r, edit(emptyDraft(), key, text), key).problem, null, `${key}=${text}`);
  }
});

test("low above medium, or medium above high, is a problem on the row that is out of order, judged on the numbers as they would be", () => {
  const r = report();
  assert.equal(row(r, edit(emptyDraft(), "retentionLow", "95"), "retentionLow").problem, "Low must not be above medium.");
  assert.equal(row(r, edit(emptyDraft(), "retentionHigh", "80"), "retentionMedium").problem, "Medium must not be above high.");
  const ordered = edit(edit(edit(emptyDraft(), "retentionLow", "70"), "retentionMedium", "75"), "retentionHigh", "80");
  assert.equal(rows(r, ordered).every((item) => item.problem === null), true);
});

test("canSave needs a change, no problem and a connection", () => {
  const r = report();
  assert.equal(canSave({ report: r, draft: emptyDraft(), online: true }), false, "nothing changed");
  const draft = edit(emptyDraft(), "newPerDay", "20");
  assert.equal(canSave({ report: r, draft, online: true }), true);
  assert.equal(canSave({ report: r, draft, online: false }), false, "offline");
});

test("offline, the rows are greyed out with the note; online they are not", () => {
  const offline = rows(report(), emptyDraft(), { online: false });
  assert.equal(offline.every((item) => item.disabled), true);
  assert.equal(rows(report(), emptyDraft(), { online: true }).some((item) => item.disabled), false);
  assert.equal(OFFLINE_NOTE, "Needs a connection to change.");
});

test("the retention note is fixed text", () => {
  assert.equal(RETENTION_NOTE, "Saving moves due dates of reviewed leaves at once.");
});

test("readReport accepts a server report and refuses a damaged one", () => {
  const r = report();
  assert.deepEqual(readReport(JSON.parse(JSON.stringify(r))), r);
  assert.equal(readReport(null), null);
  assert.equal(readReport({}), null);
  assert.equal(readReport({ settings: { newPerDay: field({ value: 10 }) } }), null, "a missing setting");
  const damaged = report();
  damaged.settings.retentionLow = { value: "x" };
  assert.equal(readReport(damaged), null);
});

test("the last report is kept on the device for the offline screen", () => {
  const storage = fakeStorage();
  assert.equal(lastReport(storage), null);
  rememberReport(storage, report({ newPerDay: { value: 4, source: "saved" } }));
  assert.equal(lastReport(storage).settings.newPerDay.value, 4);
  storage.setItem("leafdeck.studySettings", "{not json");
  assert.equal(lastReport(storage), null);
});
