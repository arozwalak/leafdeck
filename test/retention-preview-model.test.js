import assert from "node:assert/strict";
import { test } from "node:test";

import { edit, emptyDraft, markReset } from "../public/settings-model.js";
import { PREVIEW_FAILED, PREVIEW_NO_LEAVES, previewRequest, previewText, readPreview } from "../public/retention-preview-model.js";

function field(extra) {
  return { value: 0, default: 0, fallback: 0, source: "default", kind: "count", min: 0, ...extra };
}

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

const ask = (draft, online = true) => previewRequest({ report: report(), draft, online });

test("no preview is wanted for an untouched screen, or when offline", () => {
  assert.equal(ask(emptyDraft()), null);
  assert.equal(ask(edit(emptyDraft(), "retentionHigh", "95"), false), null);
});

test("a changed retention number or longest wait asks for a preview with only those keys", () => {
  assert.deepEqual(ask(edit(emptyDraft(), "retentionHigh", "95")), { retentionHigh: 95 });
  assert.deepEqual(ask(edit(emptyDraft(), "maxIntervalDays", "200")), { maxIntervalDays: 200 });
  const both = edit(edit(emptyDraft(), "retentionMedium", "91"), "newPerDay", "5");
  assert.deepEqual(ask(both), { retentionMedium: 91 });
});

test("a change of new leaves a day or priming alone asks for nothing", () => {
  assert.equal(ask(edit(emptyDraft(), "newPerDay", "5")), null);
  assert.equal(ask(edit(emptyDraft(), "primingEnabled", false)), null);
});

test("a bad number or a broken order asks for nothing", () => {
  assert.equal(ask(edit(emptyDraft(), "retentionHigh", "abc")), null);
  assert.equal(ask(edit(emptyDraft(), "retentionLow", "95")), null);
});

test("a reset of a saved retention asks for a preview with null", () => {
  const saved = report({ retentionHigh: { value: 95, source: "saved" } });
  assert.deepEqual(previewRequest({ report: saved, draft: markReset(emptyDraft(), "retentionHigh"), online: true }), { retentionHigh: null });
});

test("the text names the counts and the effect on due now", () => {
  const p = (sooner, later, same, before, after) => previewText({ sooner, later, same, dueNow: { before, after } });
  assert.equal(p(12, 3, 50, 2, 6), "12 leaves come back sooner, 3 later, 50 stay the same. 4 more leaves are due now.");
  assert.equal(p(1, 0, 1, 5, 4), "1 leaf comes back sooner, 1 stays the same. 1 fewer leaf is due now.");
  assert.equal(p(0, 2, 0, 3, 3), "2 leaves come back later. No change in what is due now.");
  assert.equal(p(0, 0, 7, 0, 0), "7 leaves stay the same. No change in what is due now.");
  assert.equal(p(0, 0, 0, 0, 0), PREVIEW_NO_LEAVES);
});

test("the fixed texts", () => {
  assert.equal(PREVIEW_NO_LEAVES, "No reviewed leaves yet, so nothing moves.");
  assert.equal(PREVIEW_FAILED, "Could not work out the preview.");
});

test("a server answer is read; a damaged answer gives null", () => {
  const good = { sooner: 1, later: 2, same: 3, dueNow: { before: 4, after: 5 } };
  assert.deepEqual(readPreview(JSON.parse(JSON.stringify(good))), good);
  assert.equal(readPreview(null), null);
  assert.equal(readPreview({ ...good, sooner: "1" }), null);
  assert.equal(readPreview({ ...good, dueNow: null }), null);
  assert.equal(readPreview({ ...good, dueNow: { before: 1 } }), null);
});
