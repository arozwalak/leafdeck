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
  const result = await scheduler.nextDue({ leafId: "leaf-1", history: [], retention: 0.9, maxIntervalDays: 36500 });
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
    retention: 0.9, maxIntervalDays: 36500,
  });
  assert.ok(Date.parse(after.dueAt) > Date.parse(reviewedAt));
});

test("Again comes back sooner than Good", async () => {
  const scheduler = new FsrsScheduler();
  const again = await scheduler.nextDue({ leafId: "leaf-1", history: [{ ...day(1), grade: "again" }], retention: 0.9, maxIntervalDays: 36500 });
  const good = await scheduler.nextDue({ leafId: "leaf-1", history: [day(1)], retention: 0.9, maxIntervalDays: 36500 });
  assert.ok(Date.parse(again.dueAt) < Date.parse(good.dueAt));
});

test("history replays in order: more reviews move due further out", async () => {
  const scheduler = new FsrsScheduler();
  const short = await scheduler.nextDue({ leafId: "leaf-1", history: [day(1)], retention: 0.9, maxIntervalDays: 36500 });
  const long = await scheduler.nextDue({ leafId: "leaf-1", history: [day(1), day(2)], retention: 0.9, maxIntervalDays: 36500 });
  assert.ok(Date.parse(long.dueAt) > Date.parse(short.dueAt));
});

const DAY_MS = 86_400_000;

test("the first Good on a new leaf schedules days ahead, not minutes", async () => {
  const scheduler = new FsrsScheduler();
  const reviewedAt = "2026-12-08T10:00:00Z";
  const result = await scheduler.nextDue({
    leafId: "leaf-1",
    history: [{ treeId: "t1", leafId: "leaf-1", grade: "good", reviewedAt }],
    retention: 0.9, maxIntervalDays: 36500,
  });
  assert.ok(Date.parse(result.dueAt) - Date.parse(reviewedAt) >= DAY_MS);
});

test("the first Easy on a new leaf is at least as far out as Good", async () => {
  const scheduler = new FsrsScheduler();
  const reviewedAt = "2026-12-08T10:00:00Z";
  const good = await scheduler.nextDue({ leafId: "leaf-1", history: [{ treeId: "t1", leafId: "leaf-1", grade: "good", reviewedAt }], retention: 0.9, maxIntervalDays: 36500 });
  const easy = await scheduler.nextDue({ leafId: "leaf-1", history: [{ treeId: "t1", leafId: "leaf-1", grade: "easy", reviewedAt }], retention: 0.9, maxIntervalDays: 36500 });
  assert.ok(Date.parse(easy.dueAt) >= Date.parse(good.dueAt));
});

const GOOD_AT = (iso: string): ReviewEvent => ({ treeId: "t1", leafId: "leaf-1", grade: "good", reviewedAt: iso });
/** Two Good grades: the first, and the second when the first interval (3 days) ran out. */
const TWO_GOODS = [GOOD_AT("2026-12-01T10:00:00Z"), GOOD_AT("2026-12-04T10:00:00Z")];
/** Days from the last grade to the due instant, rounded. */
const intervalDays = (dueAt: string, history: readonly ReviewEvent[]) => Math.round((Date.parse(dueAt) - Date.parse(history.at(-1)?.reviewedAt ?? "")) / DAY_MS);

/** Two Good grades at one retention: the second comes when the first interval ran out. Returns the second interval in days. */
async function secondInterval(retention: number): Promise<number> {
  const scheduler = new FsrsScheduler();
  const first = GOOD_AT("2026-12-01T10:00:00Z");
  const due = (await scheduler.nextDue({ leafId: "leaf-1", history: [first], retention, maxIntervalDays: 36500 })).dueAt;
  const history = [first, GOOD_AT(due)];
  return intervalDays((await scheduler.nextDue({ leafId: "leaf-1", history, retention, maxIntervalDays: 36500 })).dueAt, history);
}

test("a higher target retention brings the leaf back sooner: after two Good grades 95% gives 6 days, 90% gives 14, 83% gives 48", async () => {
  assert.deepEqual([await secondInterval(0.95), await secondInterval(0.9), await secondInterval(0.83)], [6, 14, 48]);
});

test("the retention changes the interval only: the stability, and so the stage, stays the same", async () => {
  const scheduler = new FsrsScheduler();
  const high = await scheduler.nextDue({ leafId: "leaf-1", history: TWO_GOODS, retention: 0.95, maxIntervalDays: 36500 });
  const low = await scheduler.nextDue({ leafId: "leaf-1", history: TWO_GOODS, retention: 0.83, maxIntervalDays: 36500 });
  assert.equal(high.stability, low.stability);
});

test("the same input gives the same answer, whatever retention came before it", async () => {
  const scheduler = new FsrsScheduler();
  const first = await scheduler.nextDue({ leafId: "leaf-1", history: TWO_GOODS, retention: 0.9, maxIntervalDays: 36500 });
  await scheduler.nextDue({ leafId: "leaf-1", history: TWO_GOODS, retention: 0.83, maxIntervalDays: 36500 });
  await scheduler.nextDue({ leafId: "leaf-1", history: TWO_GOODS, retention: 0.95, maxIntervalDays: 36500 });
  assert.deepEqual(await scheduler.nextDue({ leafId: "leaf-1", history: TWO_GOODS, retention: 0.9, maxIntervalDays: 36500 }), first);
});

/** Two Good grades at 83%: the second interval is 48 days with no cap. */
async function secondAt83(scheduler: FsrsScheduler, maxIntervalDays: number): Promise<number> {
  const first = GOOD_AT("2026-12-01T10:00:00Z");
  const due = (await scheduler.nextDue({ leafId: "leaf-1", history: [first], retention: 0.83, maxIntervalDays })).dueAt;
  const history = [first, GOOD_AT(due)];
  return intervalDays((await scheduler.nextDue({ leafId: "leaf-1", history, retention: 0.83, maxIntervalDays })).dueAt, history);
}

test("no interval is longer than the maximum", async () => {
  assert.equal(await secondAt83(new FsrsScheduler(), 30), 30);
});

test("a maximum above the interval changes nothing", async () => {
  const scheduler = new FsrsScheduler();
  assert.equal(await secondAt83(scheduler, 365), 48);
  assert.equal(await secondAt83(scheduler, 36500), 48);
});

test("the maximum is read on each call: one scheduler, a new cap, a new answer, and back", async () => {
  const scheduler = new FsrsScheduler();
  assert.equal(await secondAt83(scheduler, 365), 48);
  assert.equal(await secondAt83(scheduler, 30), 30);
  assert.equal(await secondAt83(scheduler, 365), 48);
});

test("a long history keeps the cap on every step, not only the last", async () => {
  // Without a cap the fourth interval at 83% is about 1388 days. With a 365-day cap every later interval stays at or under 365.
  const history: ReviewEvent[] = [GOOD_AT("2026-01-01T10:00:00Z")];
  const scheduler = new FsrsScheduler();
  for (let step = 0; step < 6; step++) {
    const verdict = await scheduler.nextDue({ leafId: "leaf-1", history, retention: 0.83, maxIntervalDays: 365 });
    assert.ok(Date.parse(verdict.dueAt) - Date.parse(history.at(-1)?.reviewedAt ?? "") <= 365 * DAY_MS + 1000, `step ${step}`);
    history.push(GOOD_AT(verdict.dueAt));
  }
});
