import assert from "node:assert/strict";
import { test } from "node:test";

import { batchAgeMs, batchStore, localOutboxStorage, settledStore } from "../public/offline-store.js";

/** The part of localStorage that the store uses. `limit` makes setItem fail like a full disk. */
function fakeStorage({ limit = Infinity } = {}) {
  const items = new Map();
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem(key, value) {
      if ([...items.values()].join("").length + value.length > limit) throw new DOMException("full", "QuotaExceededError");
      items.set(key, value);
    },
    removeItem: (key) => items.delete(key),
  };
}

const event = { eventId: "e1", type: "grade", treeId: "t1", leafId: "js-1", grade: "good", reviewedAt: "2026-12-10T08:00:00.000Z" };

test("the outbox storage keeps events across a reload", async () => {
  const storage = fakeStorage();
  await localOutboxStorage(storage).save([event]);
  assert.deepEqual(await localOutboxStorage(storage).load(), [event]);
  assert.deepEqual(await localOutboxStorage(fakeStorage()).load(), []);
});

test("a damaged outbox is set aside, not erased, and the outbox starts empty", async () => {
  const storage = fakeStorage();
  storage.setItem("leafdeck.outbox", "{oops");
  assert.deepEqual(await localOutboxStorage(storage).load(), []);
  assert.equal(storage.getItem("leafdeck.outbox.damaged"), "{oops");
});

test("a full disk makes the outbox save fail loudly, so a grade is never lost unseen", async () => {
  await assert.rejects(localOutboxStorage(fakeStorage({ limit: 10 })).save([event]), /full/);
});

test("the batch store keeps the batch and reads it back", () => {
  const store = batchStore(fakeStorage());
  assert.equal(store.load(), null);
  const batch = { generatedAt: "2026-12-10T08:00:00.000Z", trees: [], leaves: [] };
  assert.equal(store.save(batch), true);
  assert.deepEqual(store.load(), batch);
});

test("a batch that does not fit leaves the old batch in place and says so", () => {
  const storage = fakeStorage({ limit: 200 });
  const store = batchStore(storage);
  const small = { generatedAt: "2026-12-10T08:00:00.000Z", trees: [], leaves: [] };
  assert.equal(store.save(small), true);
  assert.equal(store.save({ ...small, leaves: Array.from({ length: 50 }, (_, n) => ({ leafId: `leaf-${n}` })) }), false);
  assert.deepEqual(store.load(), small);
});

test("a damaged batch reads as no batch", () => {
  const storage = fakeStorage();
  storage.setItem("leafdeck.batch", "[1");
  assert.equal(batchStore(storage).load(), null);
});

test("the age of a batch counts from the time the server built it", () => {
  const batch = { generatedAt: "2026-12-10T08:00:00.000Z" };
  assert.equal(batchAgeMs(batch, Date.parse("2026-12-10T08:30:00.000Z")), 30 * 60 * 1000);
  assert.equal(batchAgeMs(null, Date.parse("2026-12-10T08:30:00.000Z")), Infinity);
});

test("settled events are remembered until a newer batch replaces them", () => {
  const store = settledStore(fakeStorage());
  assert.deepEqual(store.all(), []);
  const other = { ...event, eventId: "e2", leafId: "py-1" };
  store.add([event], 1000);
  store.add([other], 3000);
  assert.deepEqual(store.all(), [event, other]);
  store.dropBefore(2000);
  assert.deepEqual(store.all(), [other]);
  store.dropBefore(5000);
  assert.deepEqual(store.all(), []);
});

test("damaged settled events read as none", () => {
  const storage = fakeStorage();
  storage.setItem("leafdeck.settled", "{oops");
  assert.deepEqual(settledStore(storage).all(), []);
});
