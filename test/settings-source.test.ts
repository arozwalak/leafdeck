import assert from "node:assert/strict";
import { test } from "node:test";

import { MemorySettingsStore } from "../src/adapters/memory/memory-settings-store.ts";
import { fixedSettings, StoredSettingsSource } from "../src/core/settings-source.ts";

const DEFAULT_LIVE = {
  newPerDay: 10,
  retention: { low: 0.85, medium: 0.9, high: 0.93, maxIntervalDays: 365 },
  priming: { enabled: true, days: 7 },
};

test("fixedSettings: the defaults, and the parts a test overrides", async () => {
  assert.deepEqual(await fixedSettings().current(), DEFAULT_LIVE);
  const live = await fixedSettings({ newPerDay: 3, priming: { enabled: false, days: 2 } }).current();
  assert.equal(live.newPerDay, 3);
  assert.deepEqual(live.priming, { enabled: false, days: 2 });
  assert.deepEqual(live.retention, DEFAULT_LIVE.retention);
});

test("with nothing saved and nothing in the env, the defaults apply", async () => {
  assert.deepEqual(await new StoredSettingsSource(new MemorySettingsStore(), {}).current(), DEFAULT_LIVE);
});

test("the env beats the default, and a saved value beats the env", async () => {
  const store = new MemorySettingsStore();
  const source = new StoredSettingsSource(store, { newPerDay: 4, retentionHigh: 91, maxIntervalDays: 180 });
  const first = await source.current();
  assert.equal(first.newPerDay, 4);
  assert.equal(first.retention.high, 0.91);
  assert.equal(first.retention.maxIntervalDays, 180);
  await store.apply({ set: { retentionHigh: 95.5 }, remove: [] });
  assert.equal((await source.current()).retention.high, 0.955);
});

test("a change in the store shows in the very next call, with no restart", async () => {
  const store = new MemorySettingsStore();
  const source = new StoredSettingsSource(store, {});
  assert.equal((await source.current()).newPerDay, 10);
  await store.apply({ set: { newPerDay: 25, primingEnabled: false, primingDays: 2, retentionLow: 80, retentionMedium: 88, maxIntervalDays: 90 }, remove: [] });
  const live = await source.current();
  assert.equal(live.newPerDay, 25);
  assert.deepEqual(live.priming, { enabled: false, days: 2 });
  assert.deepEqual(live.retention, { low: 0.8, medium: 0.88, high: 0.93, maxIntervalDays: 90 });
  await store.apply({ set: {}, remove: ["newPerDay", "primingEnabled"] });
  const reset = await source.current();
  assert.equal(reset.newPerDay, 10);
  assert.equal(reset.priming.enabled, true);
});

test("resolved() tells the user's screen the value and where it comes from", async () => {
  const store = new MemorySettingsStore();
  await store.apply({ set: { retentionLow: 80 }, remove: [] });
  const resolved = await new StoredSettingsSource(store, { newPerDay: 4 }).resolved();
  assert.equal(resolved.values.retentionLow, 80);
  assert.equal(resolved.sources.retentionLow, "saved");
  assert.equal(resolved.values.newPerDay, 4);
  assert.equal(resolved.sources.newPerDay, "env");
  assert.equal(resolved.values.primingDays, 7);
  assert.equal(resolved.sources.primingDays, "default");
});
