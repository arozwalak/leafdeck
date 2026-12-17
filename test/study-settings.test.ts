import assert from "node:assert/strict";
import { test } from "node:test";

import { ConfigError } from "../src/core/config-error.ts";
import { envOverrides, orderErrors, resolveSettings, validateChange, type StudySettings } from "../src/core/study-settings.ts";

const DEFAULTS: StudySettings = {
  newPerDay: 10,
  retentionLow: 85,
  retentionMedium: 90,
  retentionHigh: 93,
  maxIntervalDays: 365,
  primingEnabled: true,
  primingDays: 7,
};

test("with nothing saved and nothing in the env, every value is the default and says so", () => {
  const resolved = resolveSettings({}, {});
  assert.deepEqual(resolved.values, DEFAULTS);
  for (const key of Object.keys(DEFAULTS)) assert.equal(resolved.sources[key as keyof StudySettings], "default", key);
});

test("an env value beats the default; a saved value beats the env value", () => {
  const resolved = resolveSettings({ retentionHigh: 95 }, { retentionHigh: 91, newPerDay: 4 });
  assert.equal(resolved.values.retentionHigh, 95);
  assert.equal(resolved.sources.retentionHigh, "saved");
  assert.equal(resolved.values.newPerDay, 4);
  assert.equal(resolved.sources.newPerDay, "env");
  assert.equal(resolved.values.retentionLow, 85);
  assert.equal(resolved.sources.retentionLow, "default");
});

test("a saved value that is out of range (a hand-edited database) is ignored", () => {
  const resolved = resolveSettings({ retentionLow: 12, maxIntervalDays: 2.5, primingEnabled: "yes" as unknown as boolean }, { retentionLow: 80 });
  assert.equal(resolved.values.retentionLow, 80);
  assert.equal(resolved.sources.retentionLow, "env");
  assert.equal(resolved.values.maxIntervalDays, 365);
  assert.equal(resolved.sources.maxIntervalDays, "default");
  assert.equal(resolved.values.primingEnabled, true);
});

test("a saved key that is not a study setting is ignored", () => {
  assert.deepEqual(resolveSettings({ somethingElse: 3 } as never, {}).values, DEFAULTS);
});

test("envOverrides: only what the env sets; retentions stay in percent", () => {
  assert.deepEqual(envOverrides({}), {});
  assert.deepEqual(
    envOverrides({ LEAFDECK_RETENTION_LOW: "80", LEAFDECK_RETENTION_HIGH: " 96.5 ", LEAFDECK_MAX_INTERVAL_DAYS: "180", LEAFDECK_NEW_PER_DAY: "3" }),
    { retentionLow: 80, retentionHigh: 96.5, maxIntervalDays: 180, newPerDay: 3 },
  );
});

test("envOverrides: priming off and its days", () => {
  assert.deepEqual(envOverrides({ LEAFDECK_PRIMING: "off", LEAFDECK_PRIMING_DAYS: "3" }), { primingEnabled: false, primingDays: 3 });
  assert.deepEqual(envOverrides({ LEAFDECK_PRIMING: "on" }), { primingEnabled: true });
  assert.deepEqual(envOverrides({ LEAFDECK_PRIMING: " OFF " }), { primingEnabled: false });
  for (const bad of ["0", "-2", "x", "2.5"]) assert.deepEqual(envOverrides({ LEAFDECK_PRIMING_DAYS: bad }), {}, `bad days ${bad}`);
});

test("envOverrides: a bad retention or cap stops the start; a bad new-per-day or priming-days is ignored as before", () => {
  assert.throws(() => envOverrides({ LEAFDECK_RETENTION_HIGH: "0.93" }), ConfigError);
  assert.throws(() => envOverrides({ LEAFDECK_MAX_INTERVAL_DAYS: "10" }), ConfigError);
  assert.deepEqual(envOverrides({ LEAFDECK_NEW_PER_DAY: "many", LEAFDECK_PRIMING_DAYS: "0" }), {});
});

test("validateChange: a full valid change gives the values to save", () => {
  const result = validateChange({ newPerDay: 0, retentionLow: 70, retentionMedium: 90, retentionHigh: 99, maxIntervalDays: 36500, primingEnabled: false, primingDays: 1 });
  assert.deepEqual(result, { ok: true, set: { newPerDay: 0, retentionLow: 70, retentionMedium: 90, retentionHigh: 99, maxIntervalDays: 36500, primingEnabled: false, primingDays: 1 }, reset: [] });
});

test("validateChange: null resets a key; an empty change is valid and does nothing", () => {
  assert.deepEqual(validateChange({ retentionHigh: null, newPerDay: 5 }), { ok: true, set: { newPerDay: 5 }, reset: ["retentionHigh"] });
  assert.deepEqual(validateChange({}), { ok: true, set: {}, reset: [] });
});

test("validateChange: each bad field gets its own message that names the field and the limit", () => {
  const result = validateChange({ retentionLow: 69.9, retentionMedium: 100, maxIntervalDays: 29, newPerDay: -1, primingDays: 0 });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.deepEqual(Object.keys(result.errors).sort(), ["maxIntervalDays", "newPerDay", "primingDays", "retentionLow", "retentionMedium"]);
  assert.match(result.errors.retentionLow ?? "", /70/);
  assert.match(result.errors.retentionLow ?? "", /99/);
  assert.match(result.errors.maxIntervalDays ?? "", /30/);
  assert.match(result.errors.maxIntervalDays ?? "", /36500/);
  assert.match(result.errors.newPerDay ?? "", /0/);
  assert.match(result.errors.primingDays ?? "", /1/);
});

test("validateChange: one bad field rejects the whole change, and the good fields are not offered for saving", () => {
  const result = validateChange({ newPerDay: 5, retentionLow: 12 });
  assert.equal(result.ok, false);
  assert.ok(!("set" in result));
});

test("validateChange: wrong types fail, text numbers included", () => {
  const result = validateChange({ retentionLow: "85", newPerDay: 2.5, maxIntervalDays: 365.5, primingEnabled: "on", primingDays: Number.NaN });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.deepEqual(Object.keys(result.errors).sort(), ["maxIntervalDays", "newPerDay", "primingDays", "primingEnabled", "retentionLow"]);
});

test("validateChange: a key that is not a study setting is an error, so a typo does not pass silently", () => {
  const result = validateChange({ retentionHihg: 93 });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok("retentionHihg" in result.errors);
});

test("orderErrors: low above medium, medium above high; equal is fine", () => {
  assert.deepEqual(orderErrors({ ...DEFAULTS }), {});
  assert.deepEqual(orderErrors({ ...DEFAULTS, retentionLow: 91 }), { retentionLow: "retentionLow must not be above retentionMedium." });
  assert.deepEqual(orderErrors({ ...DEFAULTS, retentionHigh: 89 }), { retentionMedium: "retentionMedium must not be above retentionHigh." });
  assert.deepEqual(orderErrors({ ...DEFAULTS, retentionLow: 90, retentionMedium: 90, retentionHigh: 90 }), {});
  assert.deepEqual(Object.keys(orderErrors({ ...DEFAULTS, retentionLow: 99, retentionMedium: 95, retentionHigh: 90 })).sort(), ["retentionLow", "retentionMedium"]);
});
