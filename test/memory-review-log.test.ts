import assert from "node:assert/strict";
import { test } from "node:test";

import type { ReviewEvent } from "../src/ports/review-log.ts";

const at = (n: number): ReviewEvent => ({
  treeId: "t1",
  leafId: `leaf-${n}`,
  grade: "good",
  reviewedAt: `2026-12-08T10:0${n}:00Z`,
});

test("readAll returns empty before any append", async () => {
  const { MemoryReviewLog } = await import("../src/adapters/memory/memory-review-log.ts");
  const log = new MemoryReviewLog();
  assert.deepEqual(await log.readAll(), []);
});

test("readAll returns appended events in append order", async () => {
  const { MemoryReviewLog } = await import("../src/adapters/memory/memory-review-log.ts");
  const log = new MemoryReviewLog();
  await log.append([at(2), at(1)]);
  assert.deepEqual(await log.readAll(), [at(2), at(1)]);
});

test("repeated appends accumulate in file order", async () => {
  const { MemoryReviewLog } = await import("../src/adapters/memory/memory-review-log.ts");
  const log = new MemoryReviewLog();
  await log.append([at(1)]);
  await log.append([at(3)]);
  assert.deepEqual(await log.readAll(), [at(1), at(3)]);
});

test("append returns the entries it stored, without the ones it already held", async () => {
  const { MemoryReviewLog } = await import("../src/adapters/memory/memory-review-log.ts");
  const log = new MemoryReviewLog();
  const synced: ReviewEvent = { ...at(1), eventId: "dev-1" };
  assert.deepEqual(await log.append([synced, at(2)]), [synced, at(2)]);
  assert.deepEqual(await log.append([synced, { ...at(3), eventId: "dev-3" }, { ...at(3), eventId: "dev-3" }]), [{ ...at(3), eventId: "dev-3" }]);
});
