import assert from "node:assert/strict";
import { test } from "node:test";

import { FsrsScheduler } from "../src/adapters/fsrs/fsrs-scheduler.ts";
import type { ReviewEvent } from "../src/ports/review-log.ts";

const day = (n: number, hour = 10): ReviewEvent => ({
  treeId: "t1",
  leafId: "leaf-1",
  grade: "good",
  reviewedAt: `2026-12-0${n}T${String(hour).padStart(2, "0")}:00:00Z`,
});

test("an empty history is due now", async () => {
  const scheduler = new FsrsScheduler();
  const result = await scheduler.nextDue({ leafId: "leaf-1", history: [] });
  const due = Date.parse(result.dueAt);
  const age = Date.now() - due;
  // Fresh cards are due immediately; allow one minute of test slack.
  assert.ok(age > -60_000 && age < 60_000, `unexpected due age ${age}`);
});

test("a Good grade moves the due instant past the review", async () => {
  const scheduler = new FsrsScheduler();
  const reviewedAt = "2026-12-08T10:00:00Z";
  const after = await scheduler.nextDue({
    leafId: "leaf-1",
    history: [{ treeId: "t1", leafId: "leaf-1", grade: "good", reviewedAt }],
  });
  assert.ok(Date.parse(after.dueAt) > Date.parse(reviewedAt));
});

test("Again comes back sooner than Good", async () => {
  const scheduler = new FsrsScheduler();
  const again = await scheduler.nextDue({ leafId: "leaf-1", history: [{ ...day(1), grade: "again" }] });
  const good = await scheduler.nextDue({ leafId: "leaf-1", history: [day(1)] });
  assert.ok(Date.parse(again.dueAt) < Date.parse(good.dueAt));
});

test("history replays in order: more reviews move due further out", async () => {
  const scheduler = new FsrsScheduler();
  const short = await scheduler.nextDue({ leafId: "leaf-1", history: [day(1)] });
  const long = await scheduler.nextDue({ leafId: "leaf-1", history: [day(1), day(2)] });
  assert.ok(Date.parse(long.dueAt) > Date.parse(short.dueAt));
});

const DAY_MS = 86_400_000;

test("the first Good on a new leaf schedules days ahead, not minutes", async () => {
  const scheduler = new FsrsScheduler();
  const reviewedAt = "2026-12-08T10:00:00Z";
  const result = await scheduler.nextDue({
    leafId: "leaf-1",
    history: [{ treeId: "t1", leafId: "leaf-1", grade: "good", reviewedAt }],
  });
  assert.ok(Date.parse(result.dueAt) - Date.parse(reviewedAt) >= DAY_MS);
});

test("the first Easy on a new leaf is at least as far out as Good", async () => {
  const scheduler = new FsrsScheduler();
  const reviewedAt = "2026-12-08T10:00:00Z";
  const good = await scheduler.nextDue({ leafId: "leaf-1", history: [{ treeId: "t1", leafId: "leaf-1", grade: "good", reviewedAt }] });
  const easy = await scheduler.nextDue({ leafId: "leaf-1", history: [{ treeId: "t1", leafId: "leaf-1", grade: "easy", reviewedAt }] });
  assert.ok(Date.parse(easy.dueAt) >= Date.parse(good.dueAt));
});
