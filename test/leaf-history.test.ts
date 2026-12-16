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

test("a grade that syncs late takes its place by the time it was given", () => {
  assert.deepEqual(days([grade(3), grade(1), grade(2)]), ["01", "02", "03"]);
});

test("grades with the same time keep the order they were logged", () => {
  const at = "2026-12-05T10:00:00Z";
  const entries: LogEntry[] = [
    { treeId: "t1", leafId: "a", grade: "hard", reviewedAt: at },
    { treeId: "t1", leafId: "a", grade: "easy", reviewedAt: at },
  ];
  assert.deepEqual((effectiveHistory(entries).get("a") ?? []).map((event) => event.grade), ["hard", "easy"]);
});

test("a reset counts by the time it was given, not by when it synced", () => {
  // Synced late, given before the reset: hidden. Given after the reset, logged before it: kept.
  assert.deepEqual(days([marker("reset", 3), grade(1), grade(2)]), []);
  assert.deepEqual(days([grade(4), marker("reset", 3)]), ["04"]);
});

test("an unreset that syncs late still undoes the reset it follows by time", () => {
  assert.deepEqual(days([grade(1), marker("reset", 2), marker("unreset", 4), grade(3)]), ["01", "03"]);
});
