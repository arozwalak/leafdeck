import assert from "node:assert/strict";
import { test } from "node:test";

import { otherMode, readViewMode, saveViewMode } from "../public/tree-view.js";

/** The part of localStorage that the module uses. `full` makes setItem fail like a full disk. */
function fakeStorage({ full = false } = {}) {
  const items = new Map();
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem(key, value) {
      if (full) throw new DOMException("full", "QuotaExceededError");
      items.set(key, value);
    },
  };
}

test("the tree list starts as a grid, as before", () => {
  assert.equal(readViewMode(fakeStorage()), "grid");
});

test("the chosen view is kept on the device", () => {
  const storage = fakeStorage();
  saveViewMode(storage, "list");
  assert.equal(readViewMode(storage), "list");
  saveViewMode(storage, "grid");
  assert.equal(readViewMode(storage), "grid");
});

test("a stored value that is not a view reads as the grid", () => {
  const storage = fakeStorage();
  storage.setItem("leafdeck.treeView", "carousel");
  assert.equal(readViewMode(storage), "grid");
});

test("a full disk does not stop the switch: saving fails quietly", () => {
  assert.doesNotThrow(() => saveViewMode(fakeStorage({ full: true }), "list"));
});

test("the toggle switches to the other view", () => {
  assert.equal(otherMode("grid"), "list");
  assert.equal(otherMode("list"), "grid");
});
