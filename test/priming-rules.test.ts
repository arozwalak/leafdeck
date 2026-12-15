import assert from "node:assert/strict";
import { test } from "node:test";

import { readPrimingConfig, shouldPrime } from "../src/core/priming-rules.ts";
import type { ReviewEvent } from "../src/ports/review-log.ts";
import type { LeafRow } from "../src/ports/vault-store.ts";

const NOW = "2026-12-15T12:00:00.000Z";
const CONFIG = { enabled: true, days: 7 };

function row(id: string, parentId: string | null, extra: Partial<LeafRow> = {}): LeafRow {
  return { id, parentId, body: `Fact ${id}`, ...extra };
}

function grade(grade: ReviewEvent["grade"], reviewedAt: string): ReviewEvent {
  return { treeId: "js", leafId: "ld-leaf", grade, reviewedAt };
}

/** One leaf under one branch, the common shape. */
const BRANCH = row("ld-branch", null);
const LEAF = row("ld-leaf", "ld-branch");

function ask(overrides: { grades?: ReviewEvent[]; lastPrimedAt?: string | null; rows?: LeafRow[]; leaf?: LeafRow; config?: { enabled: boolean; days: number } } = {}) {
  const leaf = overrides.leaf ?? LEAF;
  return shouldPrime({
    leaf,
    rows: overrides.rows ?? [BRANCH, leaf],
    grades: overrides.grades ?? [],
    lastPrimedAt: overrides.lastPrimedAt ?? null,
    now: NOW,
    config: overrides.config ?? CONFIG,
  });
}

test("a leaf with no grade yet is primed", () => {
  assert.equal(ask(), true);
});

test("a leaf whose latest grade is good is not primed", () => {
  assert.equal(ask({ grades: [grade("good", "2026-12-01T10:00:00.000Z")] }), false);
});

test("a leaf whose latest grade is again is primed; an old again followed by good is not", () => {
  const again = grade("again", "2026-12-10T10:00:00.000Z");
  assert.equal(ask({ grades: [grade("good", "2026-12-01T10:00:00.000Z"), again] }), true);
  assert.equal(ask({ grades: [again, grade("good", "2026-12-11T10:00:00.000Z")] }), false);
  assert.equal(ask({ grades: [grade("hard", "2026-12-10T10:00:00.000Z")] }), false);
});

test("priming shows at most once per configured days, counted from the last time it was shown", () => {
  assert.equal(ask({ lastPrimedAt: "2026-12-10T12:00:01.000Z" }), false);
  assert.equal(ask({ lastPrimedAt: "2026-12-08T12:00:00.000Z" }), true, "exactly 7 days is allowed again");
  assert.equal(ask({ lastPrimedAt: "2026-12-14T12:00:00.000Z", config: { enabled: true, days: 1 } }), true);
  assert.equal(ask({ lastPrimedAt: "2026-12-14T12:00:01.000Z", config: { enabled: true, days: 1 } }), false);
});

test("a branch is never primed, only a leaf", () => {
  assert.equal(ask({ leaf: BRANCH, rows: [BRANCH, LEAF] }), false);
  const deep = row("ld-deep", "ld-leaf");
  assert.equal(ask({ rows: [BRANCH, LEAF, deep] }), false, "a leaf with a child counts as a branch");
  assert.equal(ask({ leaf: deep, rows: [BRANCH, LEAF, deep] }), true);
});

test("/p_off on a leaf or an ancestor stops priming; the closest tag wins, so /p_on turns it back on", () => {
  const off = row("ld-branch", null, { primingTag: "off" });
  assert.equal(ask({ rows: [off, LEAF] }), false, "inherited off");
  assert.equal(ask({ leaf: row("ld-leaf", "ld-branch", { primingTag: "off" }), rows: [BRANCH, row("ld-leaf", "ld-branch", { primingTag: "off" })] }), false, "own off");
  const on = row("ld-leaf", "ld-branch", { primingTag: "on" });
  assert.equal(ask({ leaf: on, rows: [off, on] }), true, "own on beats ancestor off");
  const mid = row("ld-mid", "ld-branch", { primingTag: "on" });
  const low = row("ld-low", "ld-mid");
  assert.equal(ask({ leaf: low, rows: [off, mid, low] }), true, "nearest ancestor on beats a higher off");
  const midOff = row("ld-mid", "ld-branch", { primingTag: "off" });
  assert.equal(ask({ leaf: low, rows: [BRANCH, midOff, low] }), false);
});

test("the kill switch stops every leaf, even one tagged /p_on", () => {
  const on = row("ld-leaf", "ld-branch", { primingTag: "on" });
  assert.equal(ask({ leaf: on, rows: [BRANCH, on], config: { enabled: false, days: 7 } }), false);
});

test("readPrimingConfig: on by default, LEAFDECK_PRIMING=off kills it, LEAFDECK_PRIMING_DAYS sets the gap", () => {
  assert.deepEqual(readPrimingConfig({}), { enabled: true, days: 7 });
  assert.deepEqual(readPrimingConfig({ LEAFDECK_PRIMING: "off" }), { enabled: false, days: 7 });
  assert.deepEqual(readPrimingConfig({ LEAFDECK_PRIMING: " OFF " }), { enabled: false, days: 7 });
  assert.deepEqual(readPrimingConfig({ LEAFDECK_PRIMING: "on", LEAFDECK_PRIMING_DAYS: "3" }), { enabled: true, days: 3 });
  for (const bad of ["0", "-2", "x", "", "2.5"]) assert.equal(readPrimingConfig({ LEAFDECK_PRIMING_DAYS: bad }).days, 7, `bad days ${bad}`);
});
