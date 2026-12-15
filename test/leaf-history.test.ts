import assert from "node:assert/strict";
import { test } from "node:test";

import { effectiveHistory } from "../src/core/leaf-history.ts";
import type { LogEntry } from "../src/ports/review-log.ts";

const grade = (n: number, leafId = "a"): LogEntry => ({
  treeId: "t1",
  leafId,
  grade: "good",
  reviewedAt: `2026-12-0${n}T10:00:00Z`,
});
const marker = (marker: "reset" | "unreset", n: number, leafId = "a"): LogEntry => ({
  treeId: "t1",
  leafId,
  marker,
  reviewedAt: `2026-12-0${n}T12:00:00Z`,
});
const days = (entries: readonly LogEntry[], leafId = "a") =>
  (effectiveHistory(entries).get(leafId) ?? []).map((event) => event.reviewedAt.slice(8, 10));

test("without markers every grade counts, in order", () => {
  assert.deepEqual(days([grade(1), grade(2)]), ["01", "02"]);
});

test("a reset hides the grades before it and keeps the ones after", () => {
  assert.deepEqual(days([grade(1), grade(2), marker("reset", 3), grade(4)]), ["04"]);
});

test("a reset with nothing after it leaves the leaf as new", () => {
  assert.deepEqual(days([grade(1), marker("reset", 2)]), []);
});

test("undoing a reset brings the older grades back", () => {
  const entries = [grade(1), grade(2), marker("reset", 3), grade(4), marker("unreset", 5)];
  assert.deepEqual(days(entries), ["01", "02", "04"]);
});

test("two resets need two undos", () => {
  const twice = [grade(1), marker("reset", 2), grade(3), marker("reset", 4), grade(5)];
  assert.deepEqual(days(twice), ["05"]);
  assert.deepEqual(days([...twice, marker("unreset", 6)]), ["03", "05"]);
  assert.deepEqual(days([...twice, marker("unreset", 6), marker("unreset", 7)]), ["01", "03", "05"]);
});

test("an undo with no reset does nothing", () => {
  assert.deepEqual(days([grade(1), marker("unreset", 2)]), ["01"]);
});

test("a marker touches only its own leaf", () => {
  const entries = [grade(1, "a"), grade(1, "b"), marker("reset", 2, "a")];
  assert.deepEqual(days(entries, "a"), []);
  assert.deepEqual(days(entries, "b"), ["01"]);
});
