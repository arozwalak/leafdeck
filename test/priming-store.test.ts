import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { MemoryPrimingStore } from "../src/adapters/memory/memory-priming-store.ts";
import { SqlitePrimingStore } from "../src/adapters/sqlite/sqlite-priming-store.ts";
import type { PrimingStore } from "../src/ports/priming-store.ts";

/** Every adapter of the port must pass the same tests. */
const ADAPTERS: ReadonlyArray<{ name: string; make: () => PrimingStore }> = [
  { name: "sqlite", make: () => new SqlitePrimingStore({ path: ":memory:" }) },
  { name: "memory", make: () => new MemoryPrimingStore() },
];

for (const { name, make } of ADAPTERS) {
  test(`${name}: app-written text is remembered per leaf, replaced on a new write, and forgotten`, async () => {
    const store = make();
    assert.equal(await store.written("ld-1"), null);
    await store.rememberWritten("ld-1", { fingerprint: "fp-a", bodyKey: "body-a" });
    await store.rememberWritten("ld-2", { fingerprint: "fp-x", bodyKey: "body-x" });
    assert.deepEqual(await store.written("ld-1"), { fingerprint: "fp-a", bodyKey: "body-a" });
    await store.rememberWritten("ld-1", { fingerprint: "fp-b", bodyKey: "body-b" });
    assert.deepEqual(await store.written("ld-1"), { fingerprint: "fp-b", bodyKey: "body-b" });
    await store.forgetWritten("ld-1");
    assert.equal(await store.written("ld-1"), null);
    assert.deepEqual(await store.written("ld-2"), { fingerprint: "fp-x", bodyKey: "body-x" });
  });

  test(`${name}: lastPrimedAt is the latest instant shown for the leaf, null when never`, async () => {
    const store = make();
    assert.equal(await store.lastPrimedAt("ld-1"), null);
    await store.markPrimed("ld-1", new Date("2026-12-10T09:00:00.000Z"));
    await store.markPrimed("ld-1", new Date("2026-12-12T09:30:00.000Z"));
    await store.markPrimed("ld-2", new Date("2026-12-14T00:00:00.000Z"));
    assert.equal(await store.lastPrimedAt("ld-1"), "2026-12-12T09:30:00.000Z");
    assert.equal(await store.lastPrimedAt("ld-2"), "2026-12-14T00:00:00.000Z");
  });

  test(`${name}: flag keeps the text and reason, forgets the ownership, and lists the newest three first`, async () => {
    const store = make();
    await store.rememberWritten("ld-1", { fingerprint: "fp", bodyKey: "k" });
    await store.rememberWritten("ld-2", { fingerprint: "other", bodyKey: "k" });
    await store.flag("ld-1", "Text 1", "too vague", new Date("2026-12-14T10:00:00.000Z"));
    assert.equal(await store.written("ld-1"), null);
    assert.deepEqual(await store.written("ld-2"), { fingerprint: "other", bodyKey: "k" });
    assert.deepEqual(await store.flagged("ld-1"), [{ text: "Text 1", reason: "too vague" }]);
    assert.deepEqual(await store.flagged("ld-2"), []);
    for (const n of [2, 3, 4]) await store.flag("ld-1", `Text ${n}`, "", new Date("2026-12-14T10:00:00.000Z"));
    assert.deepEqual((await store.flagged("ld-1")).map((f) => f.text), ["Text 4", "Text 3", "Text 2"]);
  });
}

test("sqlite: ownership and the primed log survive reopening the file", async () => {
  const path = join(await mkdtemp(join(tmpdir(), "leafdeck-p-")), "db.sqlite");
  await new SqlitePrimingStore({ path }).rememberWritten("ld-1", { fingerprint: "fp", bodyKey: "k" });
  await new SqlitePrimingStore({ path }).markPrimed("ld-1", new Date("2026-12-12T09:30:00.000Z"));
  const reopened = new SqlitePrimingStore({ path });
  assert.deepEqual(await reopened.written("ld-1"), { fingerprint: "fp", bodyKey: "k" });
  assert.equal(await reopened.lastPrimedAt("ld-1"), "2026-12-12T09:30:00.000Z");
});
