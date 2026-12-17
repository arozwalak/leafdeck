import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { MemorySettingsStore } from "../src/adapters/memory/memory-settings-store.ts";
import { SqliteSettingsStore } from "../src/adapters/sqlite/sqlite-settings-store.ts";
import type { SettingsStore } from "../src/ports/settings-store.ts";

/** Every adapter of the port must pass the same tests. */
const ADAPTERS: ReadonlyArray<{ name: string; make: () => SettingsStore }> = [
  { name: "sqlite", make: () => new SqliteSettingsStore({ path: ":memory:" }) },
  { name: "memory", make: () => new MemorySettingsStore() },
];

for (const { name, make } of ADAPTERS) {
  test(`${name}: a new store holds nothing`, async () => {
    assert.deepEqual(await make().readAll(), {});
  });

  test(`${name}: saved numbers and booleans come back with their types`, async () => {
    const store = make();
    await store.apply({ set: { retentionHigh: 95, primingEnabled: false, newPerDay: 0 }, remove: [] });
    assert.deepEqual(await store.readAll(), { retentionHigh: 95, primingEnabled: false, newPerDay: 0 });
  });

  test(`${name}: a second save of a key replaces the first, and other keys stay`, async () => {
    const store = make();
    await store.apply({ set: { retentionHigh: 95, newPerDay: 4 }, remove: [] });
    await store.apply({ set: { retentionHigh: 91 }, remove: [] });
    assert.deepEqual(await store.readAll(), { retentionHigh: 91, newPerDay: 4 });
  });

  test(`${name}: remove deletes a key; removing a key that is not there is fine`, async () => {
    const store = make();
    await store.apply({ set: { retentionHigh: 95, newPerDay: 4 }, remove: [] });
    await store.apply({ set: {}, remove: ["retentionHigh", "neverSaved"] });
    assert.deepEqual(await store.readAll(), { newPerDay: 4 });
  });

  test(`${name}: one apply can set and remove together`, async () => {
    const store = make();
    await store.apply({ set: { newPerDay: 4, primingDays: 3 }, remove: [] });
    await store.apply({ set: { newPerDay: 6 }, remove: ["primingDays"] });
    assert.deepEqual(await store.readAll(), { newPerDay: 6 });
  });
}

test("sqlite: saved settings are still there after the database is opened again", async () => {
  const dir = await mkdtemp(join(tmpdir(), "leafdeck-settings-"));
  const path = join(dir, "review-log.db");
  await new SqliteSettingsStore({ path }).apply({ set: { retentionLow: 80, primingEnabled: false }, remove: [] });
  assert.deepEqual(await new SqliteSettingsStore({ path }).readAll(), { retentionLow: 80, primingEnabled: false });
});

test("sqlite: a value of the wrong kind that is saved by hand is skipped, not a crash", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const dir = await mkdtemp(join(tmpdir(), "leafdeck-settings-"));
  const path = join(dir, "review-log.db");
  const store = new SqliteSettingsStore({ path });
  await store.apply({ set: { newPerDay: 4 }, remove: [] });
  const raw = new DatabaseSync(path);
  raw.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run("broken", "{not json");
  raw.close();
  assert.deepEqual(await store.readAll(), { newPerDay: 4 });
});
