import assert from "node:assert/strict";
import { test } from "node:test";

import { addChild, rewordLeaf } from "../src/core/outline-edit.ts";
import { VaultEditError } from "../src/ports/tree-editor.ts";

const TREE = `---
AutoNoteMover: disable
---

# Tree

- Root /y_high ^ld-1
  - Branch ^ld-2
    - Leaf one /d_2 ^ld-3
      Detail line of leaf one.
    - Leaf two ^ld-5
  - Other ^ld-6
`;

const DETAIL_ID = `- Root ^ld-1
  - Lithium is avoided /d_3
    The kidneys clear lithium. ^ld-7
  - After ^ld-8
`;

function lines(text: string): string[] {
  return text.split("\n");
}

test("addChild puts the new bullet after the last descendant of a branch", () => {
  const out = addChild(TREE, "ld-2", "Leaf three", "ld-9");
  assert.deepEqual(lines(out).slice(10, 14), ["    - Leaf two ^ld-5", "    - Leaf three ^ld-9", "  - Other ^ld-6", ""]);
});

test("addChild under a leaf makes it the first child, one level deeper, after the detail lines", () => {
  const out = addChild(TREE, "ld-3", "Sub point", "ld-9");
  assert.deepEqual(lines(out).slice(8, 12), [
    "    - Leaf one /d_2 ^ld-3",
    "      Detail line of leaf one.",
    "      - Sub point ^ld-9",
    "    - Leaf two ^ld-5",
  ]);
});

test("addChild finds a parent whose id sits on a detail line", () => {
  const out = addChild(DETAIL_ID, "ld-7", "Child", "ld-9");
  assert.deepEqual(lines(out).slice(1, 5), [
    "  - Lithium is avoided /d_3",
    "    The kidneys clear lithium. ^ld-7",
    "    - Child ^ld-9",
    "  - After ^ld-8",
  ]);
});

test("addChild with no parent appends a top-level bullet at the end", () => {
  const out = addChild(TREE, null, "Second root", "ld-9");
  assert.ok(out.endsWith("  - Other ^ld-6\n- Second root ^ld-9\n"));
});

test("addChild keeps every other line byte for byte", () => {
  const out = addChild(TREE, "ld-2", "Leaf three", "ld-9");
  assert.equal(out.replace("    - Leaf three ^ld-9\n", ""), TREE);
});

test("addChild rejects an unknown parent", () => {
  assert.throws(() => addChild(TREE, "ld-404", "x", "ld-9"), (e: unknown) => e instanceof VaultEditError && e.kind === "unknown");
});

test("addChild rejects an empty body, a multi-line body and a forged block id", () => {
  for (const body of ["", "   ", "a\nb", "text ^ld-evil"]) {
    assert.throws(() => addChild(TREE, "ld-2", body, "ld-9"), (e: unknown) => e instanceof VaultEditError && e.kind === "invalid");
  }
});

test("rewordLeaf replaces the text and keeps tags and block id", () => {
  const out = rewordLeaf(TREE, "ld-3", "Leaf uno");
  assert.ok(out.includes("    - Leaf uno /d_2 ^ld-3\n"));
  assert.equal(out.replace("Leaf uno", "Leaf one"), TREE);
});

test("rewordLeaf works when the id sits on a detail line", () => {
  const out = rewordLeaf(DETAIL_ID, "ld-7", "Lithium needs good kidneys");
  assert.ok(out.includes("  - Lithium needs good kidneys /d_3\n    The kidneys clear lithium. ^ld-7\n"));
});

test("rewordLeaf rejects an unknown leaf and an invalid body", () => {
  assert.throws(() => rewordLeaf(TREE, "ld-404", "x"), (e: unknown) => e instanceof VaultEditError && e.kind === "unknown");
  assert.throws(() => rewordLeaf(TREE, "ld-3", " "), (e: unknown) => e instanceof VaultEditError && e.kind === "invalid");
});

test("rewordLeaf keeps a /q_ tag with its commas and plus sign", () => {
  const tree = "- Root ^ld-1\n  - Old text /q_why,case /y_high ^ld-2\n  - Other /q_+why ^ld-3\n";
  assert.equal(rewordLeaf(tree, "ld-2", "New text"), "- Root ^ld-1\n  - New text /q_why,case /y_high ^ld-2\n  - Other /q_+why ^ld-3\n");
  assert.ok(rewordLeaf(tree, "ld-3", "Newer").includes("Newer /q_+why ^ld-3"));
});

test("rewordLeaf keeps /p_off and /p_on tags", () => {
  const md = "- Root ^ld-1\n  - Old text /p_off /y_high ^ld-2\n  - Other /p_on ^ld-3\n";
  const out = rewordLeaf(rewordLeaf(md, "ld-2", "New text"), "ld-3", "Newer");
  assert.ok(out.includes("  - New text /p_off /y_high ^ld-2\n"));
  assert.ok(out.includes("  - Newer /p_on ^ld-3\n"));
});
