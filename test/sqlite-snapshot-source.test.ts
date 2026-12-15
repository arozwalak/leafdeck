import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SqliteReviewLog } from "../src/adapters/sqlite/sqlite-review-log.ts";
import { SqliteSnapshotSource } from "../src/adapters/sqlite/sqlite-snapshot-source.ts";

const grade = (n: number) => ({ treeId: "t1", leafId: `leaf-${n}`, grade: "good" as const, reviewedAt: `2026-12-08T10:0${n}:00Z` });

test("a snapshot copies every row of a live database, WAL included", async () => {
  const path = join(await mkdtemp(join(tmpdir(), "leafdeck-snap-")), "live.db");
  const live = new SqliteReviewLog({ path });
  await live.append([grade(1), grade(2)]);
  const file = await new SqliteSnapshotSource({ path }).create();
  try {
    assert.deepEqual(await new SqliteReviewLog({ path: file.path }).readAll(), [grade(1), grade(2)]);
  } finally {
    await file.release();
  }
});

test("the live database keeps taking writes while a snapshot exists", async () => {
  const path = join(await mkdtemp(join(tmpdir(), "leafdeck-snap-")), "live.db");
  const live = new SqliteReviewLog({ path });
  await live.append([grade(1)]);
  const file = await new SqliteSnapshotSource({ path }).create();
  await live.append([grade(2)]);
  assert.equal((await live.readAll()).length, 2);
  assert.equal((await new SqliteReviewLog({ path: file.path }).readAll()).length, 1);
  await file.release();
});

test("release removes the temporary copy", async () => {
  const path = join(await mkdtemp(join(tmpdir(), "leafdeck-snap-")), "live.db");
  await new SqliteReviewLog({ path }).append([grade(1)]);
  const file = await new SqliteSnapshotSource({ path }).create();
  assert.equal(existsSync(file.path), true);
  await file.release();
  assert.equal(existsSync(file.path), false);
});

test("a missing database is an error, never an empty snapshot", async () => {
  const path = join(await mkdtemp(join(tmpdir(), "leafdeck-snap-")), "nope.db");
  await assert.rejects(() => new SqliteSnapshotSource({ path }).create(), /no database/);
});
