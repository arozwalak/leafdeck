import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { MemorySettledStore } from "../src/adapters/memory/memory-settled-store.ts";
import { SqliteSettledStore } from "../src/adapters/sqlite/sqlite-settled-store.ts";
import type { SettledStore } from "../src/ports/settled-store.ts";

/** Every adapter of the port must pass the same tests. */
const ADAPTERS: ReadonlyArray<{ name: string; make: () => SettledStore }> = [
  { name: "sqlite", make: () => new SqliteSettledStore({ path: ":memory:" }) },
  { name: "memory", make: () => new MemorySettledStore() },
];

for (const { name, make } of ADAPTERS) {
  test(`${name}: a note with no history has nothing settled`, async () => {
    assert.deepEqual([...(await make().settledIds("a.md"))], []);
  });

  test(`${name}: rejected and applied proposals are both settled, per note`, async () => {
    const store = make();
    await store.settle("a.md", ["p1", "p2"], "rejected");
    await store.settle("a.md", ["p3"], "applied");
    await store.settle("b.md", ["p9"], "rejected");
    assert.deepEqual([...(await store.settledIds("a.md"))].sort(), ["p1", "p2", "p3"]);
    assert.deepEqual([...(await store.settledIds("b.md"))], ["p9"]);
  });

  test(`${name}: settling the same proposal twice is harmless`, async () => {
    const store = make();
    await store.settle("a.md", ["p1"], "rejected");
    await store.settle("a.md", ["p1"], "applied");
    assert.deepEqual([...(await store.settledIds("a.md"))], ["p1"]);
  });

  test(`${name}: settling nothing is harmless`, async () => {
    const store = make();
    await store.settle("a.md", [], "rejected");
    assert.deepEqual([...(await store.settledIds("a.md"))], []);
  });
}

test("sqlite: settled proposals survive a reopen of the file", async () => {
  const path = join(await mkdtemp(join(tmpdir(), "leafdeck-settled-")), "db.sqlite");
  await new SqliteSettledStore({ path }).settle("a.md", ["p1"], "rejected");
  assert.deepEqual([...(await new SqliteSettledStore({ path }).settledIds("a.md"))], ["p1"]);
});
