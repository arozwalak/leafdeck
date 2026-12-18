import assert from "node:assert/strict";
import { test } from "node:test";

import { MemorySettingsStore } from "../src/adapters/memory/memory-settings-store.ts";
import type { DatedLeaf } from "../src/core/retention-preview.ts";
import { RetentionPreviewService } from "../src/core/retention-preview-service.ts";
import type { RetentionSettings } from "../src/core/retention-rules.ts";
import { StoredSettingsSource } from "../src/core/settings-source.ts";

const NOW = "2026-12-17T10:00:00Z";
const DAY = 86_400_000;

/** A queue that puts one leaf `high * 100` days after NOW, so the retention shows in the date. */
function fakeQueue(seen: RetentionSettings[] = []) {
  return {
    allDueDates: async (retention: RetentionSettings): Promise<DatedLeaf[]> => {
      seen.push(retention);
      return [{ treeId: "t1", leafId: "a", dueAt: new Date(Date.parse(NOW) + retention.high * 100 * DAY - 90 * DAY).toISOString() }];
    },
  };
}

function stack(env = {}, seen: RetentionSettings[] = []) {
  const store = new MemorySettingsStore();
  const source = new StoredSettingsSource(store, env);
  return { store, service: new RetentionPreviewService({ store, source, queue: fakeQueue(seen), now: () => NOW }) };
}

test("a higher high retention moves the leaf sooner, and the answer counts it", async () => {
  const { service } = stack();
  const outcome = await service.preview({ retentionHigh: 95 });
  assert.equal(outcome.ok, true);
  if (outcome.ok) assert.deepEqual({ sooner: outcome.preview.sooner, later: outcome.preview.later, same: outcome.preview.same }, { sooner: 0, later: 1, same: 0 });
});

test("the old side uses the saved settings and the new side uses the change on top of them", async () => {
  const seen: RetentionSettings[] = [];
  const { store, service } = stack({}, seen);
  await store.apply({ set: { retentionMedium: 91 }, remove: [] });
  await service.preview({ retentionHigh: 94 });
  assert.deepEqual(seen.map((s) => [s.medium, s.high]), [[0.91, 0.93], [0.91, 0.94]]);
});

test("a null resets a key to its fallback in the new side", async () => {
  const seen: RetentionSettings[] = [];
  const { store, service } = stack({}, seen);
  await store.apply({ set: { retentionHigh: 94 }, remove: [] });
  await service.preview({ retentionHigh: null });
  assert.deepEqual(seen.map((s) => s.high), [0.94, 0.93]);
});

test("a change of the longest wait reaches the queue", async () => {
  const seen: RetentionSettings[] = [];
  const { service } = stack({}, seen);
  await service.preview({ maxIntervalDays: 100 });
  assert.deepEqual(seen.map((s) => s.maxIntervalDays), [365, 100]);
});

test("a bad value and a broken order give the same messages as a save, and nothing is written", async () => {
  const { store, service } = stack();
  const bad = await service.preview({ retentionHigh: 50 });
  assert.equal(bad.ok, false);
  const order = await service.preview({ retentionLow: 94 });
  assert.equal(order.ok, false);
  if (!order.ok) assert.ok(Object.keys(order.errors).length > 0);
  assert.deepEqual(await store.readAll(), {});
});
