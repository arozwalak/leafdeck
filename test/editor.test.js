import assert from "node:assert/strict";
import { test } from "node:test";

import { outlineRows } from "../public/editor.js";

test("outlineRows gives each identified row its depth from the parent chain", () => {
  const { rows, hidden } = outlineRows([
    { id: "a", parentId: null, body: "Root" },
    { id: "b", parentId: "a", body: "Branch" },
    { id: "c", parentId: "b", body: "Leaf" },
    { id: "d", parentId: "a", body: "Sibling" },
  ]);
  assert.deepEqual(rows.map((r) => [r.id, r.depth]), [["a", 0], ["b", 1], ["c", 2], ["d", 1]]);
  assert.equal(hidden, 0);
});

test("outlineRows counts rows without an id instead of drawing them", () => {
  const { rows, hidden } = outlineRows([
    { id: "a", parentId: null, body: "Root" },
    { id: null, parentId: "a", body: "No id yet" },
  ]);
  assert.equal(rows.length, 1);
  assert.equal(hidden, 1);
});
