import assert from "node:assert/strict";
import { test } from "node:test";

import { BatchService } from "../src/core/batch-service.ts";
import { ReviewQueue } from "../src/core/review-queue.ts";
import { MemoryReviewLog } from "../src/adapters/memory/memory-review-log.ts";
import { MemoryVaultStore } from "../src/adapters/memory/memory-vault-store.ts";
import { FsrsScheduler } from "../src/adapters/fsrs/fsrs-scheduler.ts";

/** Six fresh JavaScript and Python leaves, in file order. */
const LEAVES = ["js-1", "js-2", "js-3", "py-1", "py-2", "py-3"];

/** Desks that count how many calls run at the same moment. Each call takes a few milliseconds. */
function busyDesks() {
  const state = { active: 0, peak: 0 };
  const busy = async <T>(result: T): Promise<T> => {
    state.active++;
    state.peak = Math.max(state.peak, state.active);
    await new Promise((done) => setTimeout(done, 5));
    state.active--;
    return result;
  };
  const questions = {
    questionFor: () => busy({ type: "true-false", question: "Does this hold?", options: ["True", "False"], answer: 0 }),
  };
  const priming = { primingFor: () => busy(null), explanationFor: () => busy(null) };
  return { state, questions, priming };
}

function buildService(concurrency: number) {
  const store = new MemoryVaultStore(LEAVES.map((id) => ({ id, parentId: null, body: `Leaf ${id}` })));
  const desks = busyDesks();
  const queue = new ReviewQueue(store, new MemoryReviewLog(), new FsrsScheduler());
  const service = new BatchService({ store, queue, editor: { stampIds: async () => 0 }, questions: desks.questions, priming: desks.priming, concurrency });
  return { service, state: desks.state };
}

test("the batch prepares at most `concurrency` leaves at once and keeps the queue order", async () => {
  const { service, state } = buildService(2);
  const batch = await service.build();
  assert.deepEqual(batch.leaves.map((leaf) => leaf.leafId), LEAVES);
  assert.equal(state.peak, 2);
});

test("a concurrency of 1 prepares one leaf at a time", async () => {
  const { service, state } = buildService(1);
  await service.build();
  assert.equal(state.peak, 1);
});
