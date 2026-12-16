import assert from "node:assert/strict";
import { test } from "node:test";

import { ReviewQueue } from "../src/core/review-queue.ts";
import { MemoryReviewLog } from "../src/adapters/memory/memory-review-log.ts";
import { MemoryVaultStore } from "../src/adapters/memory/memory-vault-store.ts";
import { FsrsScheduler } from "../src/adapters/fsrs/fsrs-scheduler.ts";
import type { LeafRow } from "../src/ports/vault-store.ts";
import type { LeafHistory, ScheduleResult, Scheduler } from "../src/ports/scheduler.ts";
import type { VaultStore } from "../src/ports/vault-store.ts";

const NOW = "2026-12-08T10:00:00Z";

/** Deterministic scheduler: the test dictates due and stability per leaf id. */
class FakeScheduler implements Scheduler {
  private readonly cards: Readonly<Record<string, { due: string; stability: number }>>;

  constructor(cards: Readonly<Record<string, { due: string; stability: number }>>) {
    this.cards = cards;
  }

  async nextDue(input: LeafHistory): Promise<ScheduleResult> {
    const card = this.cards[input.leafId] ?? { due: NOW, stability: 1 };
    return { leafId: input.leafId, dueAt: card.due, stability: card.stability };
  }
}

/** Builds a one-tree fake store; tags are optional per row. */
function row(id: string | null, parentId: string | null, body: string, tags: Partial<Pick<LeafRow, "yieldTag" | "difficulty">> = {}): LeafRow {
  const out: LeafRow = { id, parentId, body };
  if (tags.yieldTag !== undefined) out.yieldTag = tags.yieldTag;
  if (tags.difficulty !== undefined) out.difficulty = tags.difficulty;
  return out;
}

function rows(rowsIn: readonly LeafRow[]): VaultStore {
  return new MemoryVaultStore(rowsIn);
}

test("the queue holds fresh leaves and leaves whose due passed", async () => {
  const log = new MemoryReviewLog();
  await log.append([{ treeId: "t1", leafId: "ld-old", grade: "good", reviewedAt: "2026-12-01T10:00:00Z" }]);
  const store = rows([row("ld-new", null, "New leaf"), row("ld-old", null, "Old leaf")]);
  const queue = new ReviewQueue(store, log, new FsrsScheduler());
  const due = await queue.due({ treeId: "t1", now: NOW });
  // The reviewed leaf comes back only when due; the fresh one always does.
  assert.deepEqual(due.map((entry) => entry.leafId), ["ld-new", "ld-old"]);
});

test("high yield leads, then medium, then low", async () => {
  const store = rows([
    row("low", null, "Low yield", { yieldTag: "low" }),
    row("high", null, "High yield", { yieldTag: "high" }),
    row("flat", null, "Default yield"),
  ]);
  const queue = new ReviewQueue(store, new MemoryReviewLog(), new FakeScheduler({}));
  const due = await queue.due({ treeId: "t1", now: NOW });
  assert.deepEqual(due.map((entry) => entry.leafId), ["high", "flat", "low"]);
});

test("a leaf inherits its branch yield", async () => {
  const store = rows([
    row("branch", null, "Branch", { yieldTag: "low" }),
    row("child", "branch", "Child of low branch"),
    row("toplevel", null, "Top level leaf"),
  ]);
  const queue = new ReviewQueue(store, new MemoryReviewLog(), new FakeScheduler({}));
  const due = await queue.due({ treeId: "t1", now: NOW });
  // Branch rows are not reviewable; the child inherits low; default is medium.
  assert.deepEqual(due.map((entry) => entry.leafId), ["toplevel", "child"]);
});

test("within one yield group, the weakest memory comes first", async () => {
  const log = new MemoryReviewLog();
  await log.append([
    { treeId: "t1", leafId: "strong", grade: "good", reviewedAt: "2026-12-05T10:00:00Z" },
    { treeId: "t1", leafId: "weak", grade: "again", reviewedAt: "2026-12-05T10:00:00Z" },
  ]);
  const store = rows([row("strong", null, "Strong"), row("weak", null, "Weak")]);
  const cards = { strong: { due: NOW, stability: 20 }, weak: { due: NOW, stability: 2 } };
  const queue = new ReviewQueue(store, log, new FakeScheduler(cards));
  const due = await queue.due({ treeId: "t1", now: NOW });
  assert.deepEqual(due.map((entry) => entry.leafId), ["weak", "strong"]);
});

test("no two leaves of one branch sit back to back", async () => {
  const store = rows([
    row("branch", null, "Branch"),
    row("l1", "branch", "First child"),
    row("l2", "branch", "Second child"),
    row("other", null, "Other leaf"),
  ]);
  const cards = { l1: { due: NOW, stability: 1 }, l2: { due: NOW, stability: 2 }, other: { due: NOW, stability: 3 } };
  const queue = new ReviewQueue(store, new MemoryReviewLog(), new FakeScheduler(cards));
  const due = await queue.due({ treeId: "t1", now: NOW });
  const ids = due.map((entry) => entry.leafId);
  const gap = Math.abs(ids.indexOf("l1") - ids.indexOf("l2"));
  assert.ok(gap > 1, `branch neighbours: ${ids.join(",")}`);
});

test("only ten fresh leaves enter the queue per day", async () => {
  const store = rows(Array.from({ length: 15 }, (_, i) => row(`fresh-${i}`, null, `Fresh ${i}`)));
  // Seven first-reviews dated today, so three fresh slots remain.
  const log = new MemoryReviewLog();
  await log.append(
    Array.from({ length: 7 }, (_, i) => ({
      treeId: "t1",
      leafId: `old-${i}`,
      grade: "good" as const,
      reviewedAt: "2026-12-08T09:00:00Z",
    })),
  );
  const queue = new ReviewQueue(store, log, new FsrsScheduler());
  const due = await queue.due({ treeId: "t1", now: NOW });
  assert.equal(due.length, 3);
});

test("the daily limit of fresh leaves is a setting", async () => {
  const store = rows(Array.from({ length: 15 }, (_, i) => row(`fresh-${i}`, null, `Fresh ${i}`)));
  const log = new MemoryReviewLog();
  await log.append(
    Array.from({ length: 7 }, (_, i) => ({ treeId: "t1", leafId: `old-${i}`, grade: "good" as const, reviewedAt: "2026-12-08T09:00:00Z" })),
  );
  const due = await new ReviewQueue(store, log, new FsrsScheduler(), { newPerDay: 100 }).due({ treeId: "t1", now: NOW });
  assert.equal(due.length, 15);
});

test("plan counts the fresh leaves that wait behind the daily limit, and extra raises the limit", async () => {
  const store = rows(Array.from({ length: 15 }, (_, i) => row(`fresh-${i}`, null, `Fresh ${i}`)));
  const queue = new ReviewQueue(store, new MemoryReviewLog(), new FsrsScheduler());
  const plain = await queue.plan({ treeId: "t1", now: NOW });
  assert.equal(plain.leaves.length, 10);
  assert.equal(plain.waitingNew, 5);
  const more = await queue.plan({ treeId: "t1", now: NOW, extraNew: 3 });
  assert.equal(more.leaves.length, 13);
  assert.equal(more.waitingNew, 2);
});

test("first-reviews from earlier days do not fill today's limit", async () => {
  const store = rows([row("fresh", null, "Fresh"), row("old", null, "Old")]);
  const log = new MemoryReviewLog();
  await log.append([
    { treeId: "t1", leafId: "a", grade: "good", reviewedAt: "2026-12-07T09:00:00Z" },
    { treeId: "t1", leafId: "b", grade: "good", reviewedAt: "2026-12-07T09:01:00Z" },
  ]);
  const queue = new ReviewQueue(store, log, new FsrsScheduler());
  const due = await queue.due({ treeId: "t1", now: NOW });
  // A fresh slot remains because yesterday's first-reviews do not count.
  assert.ok(due.length >= 1);
});

test("each due leaf carries its breadcrumb, root first", async () => {
  const store = rows([
    row("top", null, "Networking"),
    row("mid", "top", "TCP"),
    row("leaf", "mid", "Three-way handshake: SYN, SYN-ACK, ACK"),
  ]);
  const queue = new ReviewQueue(store, new MemoryReviewLog(), new FakeScheduler({}));
  const due = await queue.due({ treeId: "t1", now: NOW });
  assert.deepEqual(due.map((entry) => entry.breadcrumb), [["Networking", "TCP"]]);
});

test("a top-level leaf has an empty breadcrumb", async () => {
  const store = rows([row("solo", null, "Lonely leaf")]);
  const queue = new ReviewQueue(store, new MemoryReviewLog(), new FakeScheduler({}));
  const due = await queue.due({ treeId: "t1", now: NOW });
  assert.deepEqual(due.map((entry) => entry.breadcrumb), [[]]);
});

test("stage follows stability: new under 3 days, learning 3 to 14, solid over 14", async () => {
  const log = new MemoryReviewLog();
  const old = "2026-11-01T10:00:00Z";
  await log.append(
    ["fresh2", "edge3", "mid", "edge14", "solid"].map((leafId) => ({ treeId: "t1", leafId, grade: "good" as const, reviewedAt: old })),
  );
  const due = "2026-11-30T00:00:00Z";
  const scheduler = new FakeScheduler({
    fresh2: { due, stability: 2.9 },
    edge3: { due, stability: 3 },
    mid: { due, stability: 8 },
    edge14: { due, stability: 14 },
    solid: { due, stability: 14.1 },
  });
  const store = rows([
    row("never", null, "Never reviewed"),
    row("fresh2", null, "a"),
    row("edge3", null, "b"),
    row("mid", null, "c"),
    row("edge14", null, "d"),
    row("solid", null, "e"),
  ]);
  const result = await new ReviewQueue(store, log, scheduler).due({ treeId: "t1", now: NOW });
  const stages = Object.fromEntries(result.map((entry) => [entry.leafId, entry.stage]));
  assert.deepEqual(stages, { never: "new", fresh2: "new", edge3: "learning", mid: "learning", edge14: "learning", solid: "solid" });
});

test("a reset leaf comes back as a new leaf; undoing it restores its schedule", async () => {
  const log = new MemoryReviewLog();
  await log.append([{ treeId: "t1", leafId: "ld-a", grade: "easy", reviewedAt: "2026-12-07T09:00:00Z" }]);
  const store = rows([row("ld-a", null, "Known leaf")]);
  const queue = new ReviewQueue(store, log, new FsrsScheduler());
  // Easy on 7 Dec pushes the next review past NOW (8 Dec).
  assert.deepEqual(await queue.due({ treeId: "t1", now: NOW }), []);
  await log.append([{ treeId: "t1", leafId: "ld-a", marker: "reset", reviewedAt: "2026-12-07T10:00:00Z" }]);
  const afterReset = await queue.due({ treeId: "t1", now: NOW });
  assert.deepEqual(afterReset.map((entry) => [entry.leafId, entry.reason]), [["ld-a", "new"]]);
  await log.append([{ treeId: "t1", leafId: "ld-a", marker: "unreset", reviewedAt: "2026-12-07T11:00:00Z" }]);
  assert.deepEqual(await queue.due({ treeId: "t1", now: NOW }), []);
});

test("dueBy brings in leaves due before that instant and keeps later ones out", async () => {
  const log = new MemoryReviewLog();
  await log.append([
    { treeId: "t1", leafId: "ld-soon", grade: "good", reviewedAt: "2026-12-01T10:00:00Z" },
    { treeId: "t1", leafId: "ld-late", grade: "good", reviewedAt: "2026-12-01T10:00:00Z" },
  ]);
  const store = rows([row("ld-soon", null, "Soon leaf"), row("ld-late", null, "Late leaf")]);
  const scheduler = new FakeScheduler({ "ld-soon": { due: "2026-12-20T10:00:00Z", stability: 5 }, "ld-late": { due: "2026-12-30T10:00:00Z", stability: 5 } });
  const queue = new ReviewQueue(store, log, scheduler);
  assert.deepEqual((await queue.due({ treeId: "t1", now: NOW })).map((entry) => entry.leafId), []);
  const ahead = await queue.due({ treeId: "t1", now: NOW, dueBy: "2026-12-22T10:00:00Z" });
  assert.deepEqual(ahead.map((entry) => entry.leafId), ["ld-soon"]);
});

test("dueBy does not move the day that the daily limit counts", async () => {
  const log = new MemoryReviewLog();
  await log.append([{ treeId: "t1", leafId: "ld-today", grade: "good", reviewedAt: "2026-12-08T09:00:00Z" }]);
  const store = rows([row("ld-today", null, "Seen today"), row("f1", null, "Fresh one"), row("f2", null, "Fresh two")]);
  const queue = new ReviewQueue(store, log, new FakeScheduler({ "ld-today": { due: "2026-12-20T10:00:00Z", stability: 5 } }), { newPerDay: 1 });
  const ahead = await queue.due({ treeId: "t1", now: NOW, dueBy: "2026-12-22T10:00:00Z" });
  // The one fresh leaf of today is used up; looking ahead adds no new leaf.
  assert.deepEqual(ahead.map((entry) => entry.leafId), ["ld-today"]);
});

test("plannedNew uses up the daily limit of fresh leaves, like leaves first graded today", async () => {
  const store = rows([row("f1", null, "Fresh one"), row("f2", null, "Fresh two"), row("f3", null, "Fresh three")]);
  const queue = new ReviewQueue(store, new MemoryReviewLog(), new FakeScheduler({}), { newPerDay: 2 });
  assert.deepEqual((await queue.due({ treeId: "t1", now: NOW })).map((entry) => entry.leafId), ["f1", "f2"]);
  assert.deepEqual((await queue.due({ treeId: "t1", now: NOW, plannedNew: 1 })).map((entry) => entry.leafId), ["f1"]);
  assert.deepEqual(await queue.due({ treeId: "t1", now: NOW, plannedNew: 5 }), []);
});

test("plan counts the fresh leaves that plannedNew holds back as waiting", async () => {
  const store = rows([row("f1", null, "Fresh one"), row("f2", null, "Fresh two"), row("f3", null, "Fresh three")]);
  const queue = new ReviewQueue(store, new MemoryReviewLog(), new FakeScheduler({}), { newPerDay: 2 });
  const plan = await queue.plan({ treeId: "t1", now: NOW, plannedNew: 1 });
  assert.equal(plan.leaves.length, 1);
  assert.equal(plan.waitingNew, 2);
});
