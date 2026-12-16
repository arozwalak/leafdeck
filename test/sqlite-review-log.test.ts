import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SqliteReviewLog } from "../src/adapters/sqlite/sqlite-review-log.ts";
import type { ReviewEvent } from "../src/ports/review-log.ts";

const at = (n: number): ReviewEvent => ({
  treeId: "t1",
  leafId: `leaf-${n}`,
  grade: "good",
  reviewedAt: `2026-12-08T10:0${n}:00Z`,
});

async function dbPath(name: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "leafdeck-sqlite-"));
  return join(dir, name);
}

test("appends events and reads them back in append order", async () => {
  const log = new SqliteReviewLog({ path: await dbPath("a.db") });
  await log.append([at(2), at(1)]);
  assert.deepEqual(await log.readAll(), [at(2), at(1)]);
});

test("history survives closing and reopening the file", async () => {
  const path = await dbPath("b.db");
  const first = new SqliteReviewLog({ path });
  await first.append([at(1)]);
  await first.append([at(3)]);
  const second = new SqliteReviewLog({ path });
  assert.deepEqual(await second.readAll(), [at(1), at(3)]);
});

test("a malformed grade rejects the whole batch", async () => {
  const log = new SqliteReviewLog({ path: await dbPath("c.db") });
  const bad = [at(1), { ...at(2), grade: "super" as never }];
  await assert.rejects(() => log.append(bad));
  // Nothing from the rejected batch may reach the history.
  assert.deepEqual(await log.readAll(), []);
});

test("start-over markers round-trip in append order beside grades", async () => {
  const log = new SqliteReviewLog({ path: await dbPath("m.db") });
  const reset = { treeId: "t1", leafId: "leaf-1", marker: "reset" as const, reviewedAt: "2026-12-08T11:00:00Z" };
  const undo = { ...reset, marker: "unreset" as const, reviewedAt: "2026-12-08T12:00:00Z" };
  await log.append([at(1), reset, at(2), undo]);
  assert.deepEqual(await log.readAll(), [at(1), reset, at(2), undo]);
});

test("a malformed marker rejects the whole batch", async () => {
  const log = new SqliteReviewLog({ path: await dbPath("n.db") });
  const bad = { treeId: "t1", leafId: "leaf-1", marker: "wipe" as never, reviewedAt: "2026-12-08T11:00:00Z" };
  await assert.rejects(() => log.append([at(1), bad]));
  assert.deepEqual(await log.readAll(), []);
});

test("a database from before markers keeps every grade and accepts markers", async () => {
  const path = await dbPath("old.db");
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE review_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tree_id TEXT NOT NULL,
    leaf_id TEXT NOT NULL,
    grade TEXT NOT NULL CHECK (grade IN ('again','hard','good','easy')),
    reviewed_at TEXT NOT NULL
  )`);
  const insert = old.prepare("INSERT INTO review_events (tree_id, leaf_id, grade, reviewed_at) VALUES (?, ?, ?, ?)");
  for (const event of [at(1), at(2)]) insert.run(event.treeId, event.leafId, event.grade, event.reviewedAt);
  old.close();

  const log = new SqliteReviewLog({ path });
  assert.deepEqual(await log.readAll(), [at(1), at(2)]);
  const reset = { treeId: "t1", leafId: "leaf-1", marker: "reset" as const, reviewedAt: "2026-12-08T11:00:00Z" };
  await log.append([reset]);
  assert.deepEqual(await new SqliteReviewLog({ path }).readAll(), [at(1), at(2), reset]);
});

test("an event id is stored with its grade or marker and stored once, even after a reopen", async () => {
  const path = await dbPath("sync.db");
  const grade: ReviewEvent = { ...at(1), eventId: "dev-1" };
  const reset = { treeId: "t1", leafId: "leaf-1", marker: "reset" as const, reviewedAt: "2026-12-08T11:00:00Z", eventId: "dev-2" };
  const first = new SqliteReviewLog({ path });
  await first.append([grade, reset]);
  await first.append([grade]);
  const second = new SqliteReviewLog({ path });
  await second.append([reset, at(2)]);
  assert.deepEqual(await second.readAll(), [grade, reset, at(2)]);
});

test("a database from before event ids keeps every row and then stores an event id once", async () => {
  const path = await dbPath("before-sync.db");
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE review_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tree_id TEXT NOT NULL,
    leaf_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'grade' CHECK (kind IN ('grade','reset','unreset')),
    grade TEXT CHECK (grade IS NULL OR grade IN ('again','hard','good','easy')),
    reviewed_at TEXT NOT NULL,
    CHECK ((kind = 'grade') = (grade IS NOT NULL))
  )`);
  const insert = old.prepare("INSERT INTO review_events (tree_id, leaf_id, kind, grade, reviewed_at) VALUES (?, ?, 'grade', ?, ?)");
  for (const event of [at(1), at(2)]) insert.run(event.treeId, event.leafId, event.grade, event.reviewedAt);
  old.close();

  const log = new SqliteReviewLog({ path });
  assert.deepEqual(await log.readAll(), [at(1), at(2)]);
  const synced: ReviewEvent = { ...at(3), eventId: "dev-1" };
  await log.append([synced]);
  await new SqliteReviewLog({ path }).append([synced]);
  assert.deepEqual(await new SqliteReviewLog({ path }).readAll(), [at(1), at(2), synced]);
});

test("append returns the entries it stored, without the ones it already held", async () => {
  const log = new SqliteReviewLog({ path: await dbPath("stored.db") });
  const synced: ReviewEvent = { ...at(1), eventId: "dev-1" };
  assert.deepEqual(await log.append([synced, at(2)]), [synced, at(2)]);
  const next: ReviewEvent = { ...at(3), eventId: "dev-3" };
  assert.deepEqual(await log.append([synced, next, next]), [next]);
});
