import assert from "node:assert/strict";
import { test } from "node:test";

import { addLeafPath, clearExplanation, setExplanation } from "../src/core/outline-edit.ts";
import { VaultEditError } from "../src/ports/tree-editor.ts";

/** Ids in a fixed order, so the written text can be compared whole. */
function ids(...list: string[]) {
  let at = 0;
  return () => list[at++] ?? "ld-spare";
}

const TREE = ["- Python ^ld-py01", "  - Decorators ^ld-py02", "  - Wrappers ^ld-py03", "    - A wrapper adds code around a call ^ld-py04", ""].join("\n");

test("a leaf goes last under its parent; the explanation and the source are detail lines under it", () => {
  const out = addLeafPath(TREE, { parentId: "ld-py03", branches: [], body: "wraps keeps the name", explanation: "It copies the name.\nIt copies the docstring.", source: "Python notes" }, ids("ld-new1"));
  assert.equal(out.leafId, "ld-new1");
  assert.equal(
    out.markdown,
    [
      "- Python ^ld-py01",
      "  - Decorators ^ld-py02",
      "  - Wrappers ^ld-py03",
      "    - A wrapper adds code around a call ^ld-py04",
      "    - wraps keeps the name ^ld-new1",
      "      It copies the name.",
      "      It copies the docstring.",
      "      From [[Python notes]]",
      "",
    ].join("\n"),
  );
});

test("missing branches are made, nested, each with an id; the leaf comes last", () => {
  const out = addLeafPath(TREE, { parentId: "ld-py02", branches: ["Syntax", "At sign"], body: "@f means f = log(f)" }, ids("ld-b1", "ld-b2", "ld-leaf"));
  assert.equal(out.leafId, "ld-leaf");
  assert.equal(
    out.markdown,
    [
      "- Python ^ld-py01",
      "  - Decorators ^ld-py02",
      "    - Syntax ^ld-b1",
      "      - At sign ^ld-b2",
      "        - @f means f = log(f) ^ld-leaf",
      "  - Wrappers ^ld-py03",
      "    - A wrapper adds code around a call ^ld-py04",
      "",
    ].join("\n"),
  );
});

test("a branch that already exists under that parent is reused, whatever its letter case; only the rest is made", () => {
  const out = addLeafPath(TREE, { parentId: "ld-py01", branches: ["wrappers", "Order"], body: "Wrappers apply bottom up" }, ids("ld-b1", "ld-leaf"));
  assert.equal(
    out.markdown,
    [
      "- Python ^ld-py01",
      "  - Decorators ^ld-py02",
      "  - Wrappers ^ld-py03",
      "    - A wrapper adds code around a call ^ld-py04",
      "    - Order ^ld-b1",
      "      - Wrappers apply bottom up ^ld-leaf",
      "",
    ].join("\n"),
  );
});

test("with no parent the branches start at the top of the tree, and a top branch is reused too", () => {
  const made = addLeafPath(TREE, { parentId: null, branches: ["Testing"], body: "Use fakes at the ports" }, ids("ld-b1", "ld-leaf"));
  assert.equal(made.markdown, [...TREE.trimEnd().split("\n"), "- Testing ^ld-b1", "  - Use fakes at the ports ^ld-leaf", ""].join("\n"));
  const reused = addLeafPath(TREE, { parentId: null, branches: ["python"], body: "Indent matters" }, ids("ld-leaf"));
  assert.ok(reused.markdown.includes("  - Indent matters ^ld-leaf"));
  assert.equal(reused.markdown.split("\n").filter((line) => line.includes("Python")).length, 1);
});

test("bad input is refused with the edit error that says why", () => {
  const kind = (input: Parameters<typeof addLeafPath>[1]) => {
    try {
      addLeafPath(TREE, input, ids("a", "b", "c"));
    } catch (error) {
      return error instanceof VaultEditError ? error.kind : "other";
    }
    return "none";
  };
  assert.equal(kind({ parentId: "ld-nope", branches: [], body: "x" }), "unknown");
  assert.equal(kind({ parentId: null, branches: [""], body: "x" }), "invalid");
  assert.equal(kind({ parentId: null, branches: ["two\nlines"], body: "x" }), "invalid");
  assert.equal(kind({ parentId: null, branches: [], body: "" }), "invalid");
  assert.equal(kind({ parentId: null, branches: [], body: "x", source: "a]]b" }), "invalid");
  assert.equal(kind({ parentId: null, branches: [], body: "x", source: "" }), "invalid");
  assert.equal(kind({ parentId: null, branches: [], body: "x", explanation: "- a bullet" }), "invalid");
});

const WITH_SOURCE = ["- Python ^ld-py01", "  - Decorators ^ld-py02", "    The old explanation.", "    From [[Python notes]]", ""].join("\n");

test("setExplanation keeps the From line", () => {
  assert.equal(
    setExplanation(WITH_SOURCE, "ld-py02", "A new explanation."),
    ["- Python ^ld-py01", "  - Decorators ^ld-py02", "    A new explanation.", "    From [[Python notes]]", ""].join("\n"),
  );
});

test("clearExplanation removes the explanation but keeps the From line", () => {
  assert.equal(clearExplanation(WITH_SOURCE, "ld-py02"), ["- Python ^ld-py01", "  - Decorators ^ld-py02", "    From [[Python notes]]", ""].join("\n"));
});
