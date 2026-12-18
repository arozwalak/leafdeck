import assert from "node:assert/strict";
import { test } from "node:test";

import { compareDueDates, type DatedLeaf } from "../src/core/retention-preview.ts";

const NOW = "2026-12-17T10:00:00Z";
const day = (n: number): string => new Date(Date.parse(NOW) + n * 86_400_000).toISOString();
const leaf = (leafId: string, dueAt: string, treeId = "t1"): DatedLeaf => ({ treeId, leafId, dueAt });

test("a leaf that comes back a day or more earlier counts as sooner, later as later, equal as same", () => {
  const before = [leaf("a", day(10)), leaf("b", day(10)), leaf("c", day(10)), leaf("d", day(10))];
  const after = [leaf("a", day(4)), leaf("b", day(11)), leaf("c", day(10)), leaf("d", day(9))];
  const result = compareDueDates(before, after, NOW);
  assert.deepEqual({ sooner: result.sooner, later: result.later, same: result.same }, { sooner: 2, later: 1, same: 1 });
});

test("a shift of under one day counts as the same", () => {
  const result = compareDueDates([leaf("a", day(5))], [leaf("a", new Date(Date.parse(day(5)) + 3_600_000).toISOString())], NOW);
  assert.deepEqual({ sooner: result.sooner, later: result.later, same: result.same }, { sooner: 0, later: 0, same: 1 });
});

test("due now counts the leaves at or before now, before and after", () => {
  const before = [leaf("a", day(-3)), leaf("b", day(3)), leaf("c", NOW)];
  const after = [leaf("a", day(-1)), leaf("b", day(-2)), leaf("c", day(2))];
  assert.deepEqual(compareDueDates(before, after, NOW).dueNow, { before: 2, after: 2 });
  assert.deepEqual(compareDueDates([leaf("b", day(3))], [leaf("b", day(-2))], NOW).dueNow, { before: 0, after: 1 });
});

test("an overdue leaf that stays overdue is the same for due now", () => {
  const result = compareDueDates([leaf("a", day(-10))], [leaf("a", day(-15))], NOW);
  assert.deepEqual(result.dueNow, { before: 1, after: 1 });
  assert.equal(result.sooner, 1);
});

test("leaves in two trees with one id are told apart; a leaf in only one list is ignored", () => {
  const before = [leaf("a", day(5), "t1"), leaf("a", day(5), "t2"), leaf("gone", day(5))];
  const after = [leaf("a", day(2), "t1"), leaf("a", day(5), "t2"), leaf("new", day(5))];
  const result = compareDueDates(before, after, NOW);
  assert.deepEqual({ sooner: result.sooner, later: result.later, same: result.same }, { sooner: 1, later: 0, same: 1 });
});

test("no leaves gives all zeros", () => {
  assert.deepEqual(compareDueDates([], [], NOW), { sooner: 0, later: 0, same: 0, dueNow: { before: 0, after: 0 } });
});
