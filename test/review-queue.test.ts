import assert from "node:assert/strict";
import { test } from "node:test";

import { ReviewQueue } from "../src/core/review-queue.ts";
import { MemoryReviewLog } from "../src/adapters/memory/memory-review-log.ts";
import { MemoryVaultStore } from "../src/adapters/memory/memory-vault-store.ts";
import { FsrsScheduler } from "../src/adapters/fsrs/fsrs-scheduler.ts";
import type { LeafRow } from "../src/ports/vault-store.ts";
import type { LeafHistory, ScheduleResult, Scheduler } from "../src/ports/scheduler.ts";
import type { VaultStore } from "../src/ports/vault-store.ts";
import { MemorySettingsStore } from "../src/adapters/memory/memory-settings-store.ts";
import { fixedSettings, StoredSettingsSource } from "../src/core/settings-source.ts";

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
  const due = await new ReviewQueue(store, log, new FsrsScheduler(), fixedSettings({ newPerDay: 100 })).due({ treeId: "t1", now: NOW });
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
  const queue = new ReviewQueue(store, log, new FakeScheduler({ "ld-today": { due: "2026-12-20T10:00:00Z", stability: 5 } }), fixedSettings({ newPerDay: 1 }));
  const ahead = await queue.due({ treeId: "t1", now: NOW, dueBy: "2026-12-22T10:00:00Z" });
  // The one fresh leaf of today is used up; looking ahead adds no new leaf.
  assert.deepEqual(ahead.map((entry) => entry.leafId), ["ld-today"]);
});

test("plannedNew uses up the daily limit of fresh leaves, like leaves first graded today", async () => {
  const store = rows([row("f1", null, "Fresh one"), row("f2", null, "Fresh two"), row("f3", null, "Fresh three")]);
  const queue = new ReviewQueue(store, new MemoryReviewLog(), new FakeScheduler({}), fixedSettings({ newPerDay: 2 }));
  assert.deepEqual((await queue.due({ treeId: "t1", now: NOW })).map((entry) => entry.leafId), ["f1", "f2"]);
  assert.deepEqual((await queue.due({ treeId: "t1", now: NOW, plannedNew: 1 })).map((entry) => entry.leafId), ["f1"]);
  assert.deepEqual(await queue.due({ treeId: "t1", now: NOW, plannedNew: 5 }), []);
});

test("plan counts the fresh leaves that plannedNew holds back as waiting", async () => {
  const store = rows([row("f1", null, "Fresh one"), row("f2", null, "Fresh two"), row("f3", null, "Fresh three")]);
  const queue = new ReviewQueue(store, new MemoryReviewLog(), new FakeScheduler({}), fixedSettings({ newPerDay: 2 }));
  const plan = await queue.plan({ treeId: "t1", now: NOW, plannedNew: 1 });
  assert.equal(plan.leaves.length, 1);
  assert.equal(plan.waitingNew, 2);
});

/** A scheduler that records the retention it was asked for, per leaf id. */
class RecordingScheduler implements Scheduler {
  readonly asked = new Map<string, number>();
  readonly askedCap = new Map<string, number>();

  async nextDue(input: LeafHistory): Promise<ScheduleResult> {
    this.asked.set(input.leafId, input.retention);
    this.askedCap.set(input.leafId, input.maxIntervalDays);
    return { leafId: input.leafId, dueAt: "2020-01-01T00:00:00Z", stability: 5 };
  }
}

/** Every leaf of the store gets one Good grade, so the queue asks the scheduler about it. */
async function askedRetentions(store: VaultStore, settings?: { low: number; medium: number; high: number; maxIntervalDays: number }): Promise<Map<string, number>> {
  const log = new MemoryReviewLog();
  const tree = await store.readTree("t1");
  await log.append(tree.leaves.filter((leaf) => leaf.id !== null).map((leaf) => ({ treeId: "t1", leafId: leaf.id as string, grade: "good" as const, reviewedAt: "2026-12-01T10:00:00Z" })));
  const scheduler = new RecordingScheduler();
  await new ReviewQueue(store, log, scheduler, fixedSettings(settings === undefined ? {} : { retention: settings })).due({ treeId: "t1", now: NOW });
  return scheduler.asked;
}

test("the queue asks for the retention of the ticket 08 table: yield and difficulty set it", async () => {
  const asked = await askedRetentions(
    rows([
      row("plain", null, "No tags"),
      row("high", null, "High", { yieldTag: "high" }),
      row("low", null, "Low", { yieldTag: "low" }),
      row("hard", null, "Hard", { difficulty: 5 }),
      row("easy", null, "Easy", { difficulty: 1 }),
      row("high-hard", null, "High and hard", { yieldTag: "high", difficulty: 5 }),
      row("low-easy", null, "Low and easy", { yieldTag: "low", difficulty: 1 }),
    ]),
  );
  assert.deepEqual(Object.fromEntries(asked), { plain: 0.9, high: 0.93, low: 0.85, hard: 0.92, easy: 0.88, "high-hard": 0.95, "low-easy": 0.83 });
});

test("yield and difficulty come from the nearest tagged branch, and a leaf's own tag wins", async () => {
  const asked = await askedRetentions(
    rows([
      row("branch", null, "Branch", { yieldTag: "high", difficulty: 5 }),
      row("inherits", "branch", "Inherits both"),
      row("own-difficulty", "branch", "Own difficulty", { difficulty: 1 }),
      row("own-yield", "branch", "Own yield", { yieldTag: "low" }),
      row("deep-parent", "branch", "Deeper branch", { difficulty: 2 }),
      row("deep-leaf", "deep-parent", "Under the deeper branch"),
    ]),
  );
  assert.equal(asked.get("inherits"), 0.95);
  assert.equal(asked.get("own-difficulty"), 0.91);
  assert.equal(asked.get("own-yield"), 0.87);
  assert.equal(asked.get("deep-leaf"), 0.92);
});

test("the base retentions are a queue setting, and the result is still clamped", async () => {
  const asked = await askedRetentions(rows([row("high", null, "High", { yieldTag: "high" }), row("medium", null, "Medium")]), { low: 0.8, medium: 0.88, high: 0.97, maxIntervalDays: 365 });
  assert.equal(asked.get("high"), 0.95);
  assert.equal(asked.get("medium"), 0.88);
});

test("with the real scheduler a high-yield leaf comes back before an untagged one with the same grades", async () => {
  const store = rows([row("plain", null, "No tags"), row("high", null, "High", { yieldTag: "high" })]);
  const log = new MemoryReviewLog();
  // Both leaves: a Good on day 1, a Good when the 3-day interval ran out. The second interval is 14 days at 90% and 8 days at 93%.
  for (const leafId of ["plain", "high"]) {
    await log.append([
      { treeId: "t1", leafId, grade: "good", reviewedAt: "2026-12-01T10:00:00Z" },
      { treeId: "t1", leafId, grade: "good", reviewedAt: "2026-12-04T10:00:00Z" },
    ]);
  }
  const queue = new ReviewQueue(store, log, new FsrsScheduler());
  const ids = async (now: string) => (await queue.due({ treeId: "t1", now })).map((entry) => entry.leafId);
  assert.deepEqual(await ids("2026-12-10T10:00:00Z"), []);
  assert.deepEqual(await ids("2026-12-13T10:00:00Z"), ["high"]);
  assert.deepEqual((await ids("2026-12-19T10:00:00Z")).sort(), ["high", "plain"]);
});

test("the queue passes the maximum interval of the settings to the scheduler", async () => {
  const store = rows([row("a", null, "Leaf")]);
  const log = new MemoryReviewLog();
  await log.append([{ treeId: "t1", leafId: "a", grade: "good", reviewedAt: "2026-12-01T10:00:00Z" }]);
  const scheduler = new RecordingScheduler();
  await new ReviewQueue(store, log, scheduler).due({ treeId: "t1", now: NOW });
  assert.equal(scheduler.askedCap.get("a"), 365);
  await new ReviewQueue(store, log, scheduler, fixedSettings({ retention: { low: 0.85, medium: 0.9, high: 0.93, maxIntervalDays: 120 } })).due({ treeId: "t1", now: NOW });
  assert.equal(scheduler.askedCap.get("a"), 120);
});

/** Two Good grades on 1 and 4 December: due about 14 days later at 90%, 48 days at 83%. */
async function twoGoodsLeaf(): Promise<{ store: VaultStore; log: MemoryReviewLog }> {
  const log = new MemoryReviewLog();
  await log.append([
    { treeId: "t1", leafId: "plain", grade: "good", reviewedAt: "2026-12-01T10:00:00Z" },
    { treeId: "t1", leafId: "plain", grade: "good", reviewedAt: "2026-12-04T10:00:00Z" },
  ]);
  return { store: rows([row("plain", null, "No tags")]), log };
}

test("live: a saved retention changes what is due on the next call, with the same queue object", async () => {
  const { store, log } = await twoGoodsLeaf();
  const settings = new MemorySettingsStore();
  const queue = new ReviewQueue(store, log, new FsrsScheduler(), new StoredSettingsSource(settings, {}));
  const ids = async (now: string) => (await queue.due({ treeId: "t1", now })).map((entry) => entry.leafId);
  assert.deepEqual(await ids("2026-12-13T10:00:00Z"), [], "at 90% the second wait is 14 days");
  await settings.apply({ set: { retentionMedium: 95 }, remove: [] });
  assert.deepEqual(await ids("2026-12-13T10:00:00Z"), ["plain"], "at 95% the second wait is 6 days");
  await settings.apply({ set: {}, remove: ["retentionMedium"] });
  assert.deepEqual(await ids("2026-12-13T10:00:00Z"), [], "reset brings the 90% back");
});

test("live: a saved maximum interval changes what is due on the next call", async () => {
  const { store, log } = await twoGoodsLeaf();
  const settings = new MemorySettingsStore();
  await settings.apply({ set: { retentionMedium: 83 }, remove: [] });
  const queue = new ReviewQueue(store, log, new FsrsScheduler(), new StoredSettingsSource(settings, {}));
  const ids = async () => (await queue.due({ treeId: "t1", now: "2027-01-05T10:00:00Z" })).map((entry) => entry.leafId);
  assert.deepEqual(await ids(), [], "at 83% the second wait is 48 days, to 21 January");
  await settings.apply({ set: { maxIntervalDays: 30 }, remove: [] });
  assert.deepEqual(await ids(), ["plain"], "a 30-day cap brings it back on 3 January");
});

test("live: a saved new-leaves-a-day number changes how many fresh leaves the next call returns", async () => {
  const store = rows(Array.from({ length: 6 }, (_, i) => row(`fresh-${i}`, null, `Fresh ${i}`)));
  const settings = new MemorySettingsStore();
  const queue = new ReviewQueue(store, new MemoryReviewLog(), new FakeScheduler({}), new StoredSettingsSource(settings, {}));
  assert.equal((await queue.due({ treeId: "t1", now: NOW })).length, 6);
  await settings.apply({ set: { newPerDay: 2 }, remove: [] });
  assert.equal((await queue.due({ treeId: "t1", now: NOW })).length, 2);
  await settings.apply({ set: { newPerDay: 4 }, remove: [] });
  assert.equal((await queue.due({ treeId: "t1", now: NOW })).length, 4);
});

/** A store of several trees, to test what reads all of them. */
class ManyTreesStore implements VaultStore {
  private readonly trees: Readonly<Record<string, readonly LeafRow[]>>;
  constructor(trees: Readonly<Record<string, readonly LeafRow[]>>) {
    this.trees = trees;
  }
  async listTrees() {
    return Object.keys(this.trees).map((treeId) => ({ treeId, name: treeId }));
  }
  async readTree(treeId: string) {
    const leaves = this.trees[treeId];
    if (leaves === undefined) throw new Error(`unknown tree: ${treeId}`);
    return { treeId, name: treeId, leaves };
  }
}

/** A scheduler that records the retention it gets and puts the due date that many days out. */
class RetentionEcho implements Scheduler {
  readonly seen: number[] = [];
  async nextDue(input: LeafHistory): Promise<ScheduleResult> {
    this.seen.push(input.retention);
    const dueAt = new Date(Date.parse("2026-12-01T10:00:00Z") + input.retention * 100 * 86_400_000).toISOString();
    return { leafId: input.leafId, dueAt, stability: 5 };
  }
}

const SETTINGS_90 = { low: 0.85, medium: 0.9, high: 0.93, maxIntervalDays: 365 };

test("allDueDates gives the due date of every reviewed leaf in every tree and skips new leaves and branches", async () => {
  const log = new MemoryReviewLog();
  await log.append([
    { treeId: "t1", leafId: "ld-a", grade: "good", reviewedAt: "2026-12-01T10:00:00Z" },
    { treeId: "t2", leafId: "ld-b", grade: "good", reviewedAt: "2026-12-01T10:00:00Z" },
    { treeId: "t1", leafId: "ld-branch", grade: "good", reviewedAt: "2026-12-01T10:00:00Z" },
  ]);
  const store = new ManyTreesStore({
    t1: [row("ld-branch", null, "Branch"), row("ld-a", "ld-branch", "Leaf A"), row("ld-new", null, "Fresh")],
    t2: [row("ld-b", null, "Leaf B")],
  });
  const queue = new ReviewQueue(store, log, new FsrsScheduler());
  const dates = await queue.allDueDates(SETTINGS_90);
  assert.deepEqual(dates.map((d) => `${d.treeId}/${d.leafId}`).sort(), ["t1/ld-a", "t2/ld-b"]);
  assert.ok(dates.every((d) => !Number.isNaN(Date.parse(d.dueAt))));
});

test("allDueDates uses the yield and difficulty rule with the settings it is given, not the saved ones", async () => {
  const log = new MemoryReviewLog();
  await log.append([
    { treeId: "t1", leafId: "ld-hi", grade: "good", reviewedAt: "2026-12-01T10:00:00Z" },
    { treeId: "t1", leafId: "ld-lo", grade: "good", reviewedAt: "2026-12-01T10:00:00Z" },
  ]);
  const store = new ManyTreesStore({ t1: [row("ld-hi", null, "Hi", { yieldTag: "high" }), row("ld-lo", null, "Lo", { yieldTag: "low" })] });
  const scheduler = new RetentionEcho();
  const queue = new ReviewQueue(store, log, scheduler, fixedSettings({ retention: { low: 0.7, medium: 0.7, high: 0.7, maxIntervalDays: 10 } }));
  await queue.allDueDates(SETTINGS_90);
  assert.deepEqual(scheduler.seen.sort(), [0.85, 0.93]);
});

test("allDueDates ignores a reset leaf and changes nothing: plan still answers as before", async () => {
  const log = new MemoryReviewLog();
  await log.append([{ treeId: "t1", leafId: "ld-a", grade: "good", reviewedAt: "2026-12-01T10:00:00Z" }]);
  await log.append([{ treeId: "t1", leafId: "ld-a", marker: "reset", reviewedAt: "2026-12-02T10:00:00Z" }]);
  const store = new ManyTreesStore({ t1: [row("ld-a", null, "A")] });
  const queue = new ReviewQueue(store, log, new FsrsScheduler());
  assert.deepEqual(await queue.allDueDates(SETTINGS_90), []);
  assert.deepEqual((await queue.due({ treeId: "t1", now: NOW })).map((l) => l.reason), ["new"]);
});

