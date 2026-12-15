import assert from "node:assert/strict";
import { test } from "node:test";

import { addExtra, extraToday } from "../public/extra-allowance.js";

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, String(value)),
    removeItem: (key) => void map.delete(key),
    keys: () => [...map.keys()],
  };
}

const DAY = new Date("2026-12-14T10:00:00Z");

test("no extra on a fresh day", () => {
  assert.equal(extraToday(fakeStorage(), DAY), 0);
});

test("adding extra accumulates within the day", () => {
  const storage = fakeStorage();
  assert.equal(addExtra(storage, DAY, 5), 5);
  assert.equal(addExtra(storage, DAY, 5), 10);
  assert.equal(extraToday(storage, DAY), 10);
});

test("a new day starts at zero and clears yesterday's key", () => {
  const storage = fakeStorage();
  addExtra(storage, DAY, 5);
  assert.equal(extraToday(storage, new Date("2026-12-15T00:30:00Z")), 0);
  assert.deepEqual(storage.keys(), []);
});

test("a damaged value counts as zero", () => {
  const storage = fakeStorage();
  storage.setItem("leafdeck-extra-2026-12-14", "junk");
  assert.equal(extraToday(storage, DAY), 0);
});
