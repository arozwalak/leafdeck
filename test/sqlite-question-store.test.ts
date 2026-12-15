import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SqliteQuestionStore } from "../src/adapters/sqlite/sqlite-question-store.ts";

const STORED = { leafId: "ld-1", type: "multiple-choice", bodyKey: "k", question: "q", options: ["a", "b"], answer: 1 } as const;

test("a stored question reads back with zero uses, also after reopening", async () => {
  const path = join(await mkdtemp(join(tmpdir(), "leafdeck-q-")), "db.sqlite");
  await new SqliteQuestionStore({ path }).put(STORED);
  assert.deepEqual(await new SqliteQuestionStore({ path }).get("ld-1"), { ...STORED, options: ["a", "b"], uses: 0 });
});

test("used counts up, put replaces and resets the count, unknown leaf is null", async () => {
  const store = new SqliteQuestionStore({ path: ":memory:" });
  await store.put(STORED);
  await store.used("ld-1");
  await store.used("ld-1");
  await store.used("ld-missing");
  assert.equal((await store.get("ld-1"))?.uses, 2);
  await store.put({ ...STORED, question: "new" });
  assert.equal((await store.get("ld-1"))?.uses, 0);
  assert.equal(await store.get("ld-missing"), null);
});

test("flag removes the question and keeps it, with its reason, for the next writer", async () => {
  const store = new SqliteQuestionStore({ path: ":memory:" });
  await store.put(STORED);
  assert.equal(await store.flag("ld-1", "wrong answer", new Date("2026-12-14T10:00:00Z")), true);
  assert.equal(await store.get("ld-1"), null);
  assert.deepEqual(await store.flagged("ld-1"), [{ question: "q", reason: "wrong answer" }]);
  assert.equal(await store.flag("ld-1", "", new Date()), false);
});

test("flagged lists the newest first and at most three", async () => {
  const store = new SqliteQuestionStore({ path: ":memory:" });
  for (let i = 1; i <= 4; i++) {
    await store.put({ ...STORED, question: `q${i}` });
    await store.flag("ld-1", "", new Date(`2026-12-14T10:0${i}:00Z`));
  }
  assert.deepEqual((await store.flagged("ld-1")).map((f) => f.question), ["q4", "q3", "q2"]);
});
