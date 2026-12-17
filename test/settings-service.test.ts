import assert from "node:assert/strict";
import { test } from "node:test";

import { MemorySettingsStore } from "../src/adapters/memory/memory-settings-store.ts";
import { SettingsService } from "../src/core/settings-service.ts";
import { StoredSettingsSource } from "../src/core/settings-source.ts";

function build(env: ConstructorParameters<typeof StoredSettingsSource>[1] = {}) {
  const store = new MemorySettingsStore();
  return { store, service: new SettingsService({ store, source: new StoredSettingsSource(store, env) }) };
}

test("read: every study setting, in screen order, with value, default, source and limits", async () => {
  const { settings } = await build().service.read();
  assert.deepEqual(Object.keys(settings), ["newPerDay", "retentionLow", "retentionMedium", "retentionHigh", "maxIntervalDays", "primingEnabled", "primingDays"]);
  assert.deepEqual(settings.newPerDay, { value: 10, default: 10, fallback: 10, source: "default", kind: "count", min: 0 });
  assert.deepEqual(settings.retentionLow, { value: 85, default: 85, fallback: 85, source: "default", kind: "percent", min: 70, max: 99 });
  assert.deepEqual(settings.retentionMedium, { value: 90, default: 90, fallback: 90, source: "default", kind: "percent", min: 70, max: 99 });
  assert.deepEqual(settings.retentionHigh, { value: 93, default: 93, fallback: 93, source: "default", kind: "percent", min: 70, max: 99 });
  assert.deepEqual(settings.maxIntervalDays, { value: 365, default: 365, fallback: 365, source: "default", kind: "days", min: 30, max: 36500 });
  assert.deepEqual(settings.primingEnabled, { value: true, default: true, fallback: true, source: "default", kind: "switch" });
  assert.deepEqual(settings.primingDays, { value: 7, default: 7, fallback: 7, source: "default", kind: "count", min: 1 });
});

test("read: an env value shows as the value with source env, and the default stays the built-in one", async () => {
  const { settings } = await build({ retentionHigh: 91 }).service.read();
  assert.equal(settings.retentionHigh.value, 91);
  assert.equal(settings.retentionHigh.source, "env");
  assert.equal(settings.retentionHigh.default, 93);
});

test("save: a valid change is stored, and the answer is the new read", async () => {
  const { service, store } = build();
  const outcome = await service.save({ retentionHigh: 95, newPerDay: 3, primingEnabled: false });
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.deepEqual(outcome.report.settings.retentionHigh, { value: 95, default: 93, fallback: 93, source: "saved", kind: "percent", min: 70, max: 99 });
  assert.equal(outcome.report.settings.newPerDay.value, 3);
  assert.equal(outcome.report.settings.primingEnabled.value, false);
  assert.deepEqual(await store.readAll(), { retentionHigh: 95, newPerDay: 3, primingEnabled: false });
});

test("save: null resets a key, and the other saved keys stay", async () => {
  const { service, store } = build({ newPerDay: 4 });
  await service.save({ retentionHigh: 95, newPerDay: 3 });
  const outcome = await service.save({ newPerDay: null });
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.equal(outcome.report.settings.newPerDay.value, 4);
  assert.equal(outcome.report.settings.newPerDay.source, "env");
  assert.equal(outcome.report.settings.retentionHigh.value, 95);
  assert.deepEqual(await store.readAll(), { retentionHigh: 95 });
});

test("save: one bad field rejects the whole change, with a message per field, and nothing is written", async () => {
  const { service, store } = build();
  const outcome = await service.save({ retentionLow: 80, retentionHigh: 100, maxIntervalDays: 3 });
  assert.equal(outcome.ok, false);
  if (outcome.ok) return;
  assert.deepEqual(Object.keys(outcome.errors).sort(), ["maxIntervalDays", "retentionHigh"]);
  assert.deepEqual(await store.readAll(), {});
});

test("save: an empty change is fine and writes nothing", async () => {
  const { service, store } = build();
  const outcome = await service.save({});
  assert.equal(outcome.ok, true);
  assert.deepEqual(await store.readAll(), {});
});

test("save: low above medium, or medium above high, is rejected, with the message on the field that is out of order", async () => {
  const { service, store } = build();
  const low = await service.save({ retentionLow: 95 });
  assert.equal(low.ok, false);
  if (!low.ok) {
    assert.deepEqual(Object.keys(low.errors), ["retentionLow"]);
    assert.match(low.errors["retentionLow"] ?? "", /retentionMedium/);
  }
  // Only high is sent, and the saved medium (the default 90) is above it: the message lands on medium.
  const high = await service.save({ retentionHigh: 80 });
  assert.equal(high.ok, false);
  if (!high.ok) {
    assert.deepEqual(Object.keys(high.errors), ["retentionMedium"]);
    assert.match(high.errors["retentionMedium"] ?? "", /retentionHigh/);
  }
  assert.deepEqual(await store.readAll(), {});
});

test("save: equal retentions are fine, and a whole new order sent at once is judged as a whole", async () => {
  const { service } = build();
  assert.equal((await service.save({ retentionLow: 90, retentionMedium: 90, retentionHigh: 90 })).ok, true);
  assert.equal((await service.save({ retentionLow: 70, retentionMedium: 75, retentionHigh: 80 })).ok, true);
});

test("save: a reset that would leave the numbers out of order is rejected", async () => {
  const { service } = build();
  await service.save({ retentionLow: 70, retentionMedium: 80 });
  const outcome = await service.save({ retentionLow: null });
  assert.equal(outcome.ok, false);
  if (!outcome.ok) assert.deepEqual(Object.keys(outcome.errors), ["retentionLow"]);
});

test("save: a change that does not touch the retentions is not blocked by an out-of-order env", async () => {
  const { service } = build({ retentionLow: 95 });
  assert.equal((await service.save({ newPerDay: 3 })).ok, true);
  assert.equal((await service.save({ retentionHigh: 96 })).ok, false);
});

test("read: the fallback is what a reset would give: the env value if the env sets one, else the default", async () => {
  const { service } = build({ retentionHigh: 91 });
  await service.save({ retentionHigh: 95, newPerDay: 3 });
  const { settings } = await service.read();
  assert.equal(settings.retentionHigh.value, 95);
  assert.equal(settings.retentionHigh.default, 93);
  assert.equal(settings.retentionHigh.fallback, 91);
  assert.equal(settings.newPerDay.value, 3);
  assert.equal(settings.newPerDay.fallback, 10);
});
