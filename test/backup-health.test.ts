import assert from "node:assert/strict";
import { test } from "node:test";

import { backupHealth } from "../src/core/backup-health.ts";

const NOW = new Date("2026-12-10T12:00:00Z");

test("a snapshot from 2 hours ago is healthy", () => {
  const health = backupHealth(new Date("2026-12-10T10:00:00Z"), NOW);
  assert.deepEqual(health, { ok: true, lastAt: "2026-12-10T10:00:00.000Z", ageHours: 2 });
});

test("a snapshot older than 3 hours is stale", () => {
  const health = backupHealth(new Date("2026-12-10T08:30:00Z"), NOW);
  assert.equal(health.ok, false);
  assert.equal(health.ageHours, 3);
});

test("exactly 3 hours old is still healthy", () => {
  assert.equal(backupHealth(new Date("2026-12-10T09:00:00Z"), NOW).ok, true);
});

test("no snapshot on record is stale", () => {
  assert.deepEqual(backupHealth(null, NOW), { ok: false, lastAt: null, ageHours: null });
});
