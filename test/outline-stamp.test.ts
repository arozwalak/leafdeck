import assert from "node:assert/strict";
import { test } from "node:test";

import { addChild, stampIds } from "../src/core/outline-edit.ts";

function ids(): () => string {
  let n = 0;
  return () => `ld-${++n}`;
}

test("stampIds gives an id to each bullet without one and keeps the others", () => {
  const out = stampIds("- Root ^ld-a\n  - Branch\n    - Leaf /d_2\n  - Done ^mine\n", ids());
  assert.equal(out, "- Root ^ld-a\n  - Branch ^ld-1\n    - Leaf /d_2 ^ld-2\n  - Done ^mine\n");
});

test("stampIds puts the id on its own line after the detail lines", () => {
  const out = stampIds("- Leaf\n  First detail.\n  ![[pic.png]]\n- Next ^ld-a\n", ids());
  assert.equal(out, "- Leaf\n  First detail.\n  ![[pic.png]]\n  ^ld-1\n- Next ^ld-a\n");
});

test("stampIds sees an id that sits on a detail line", () => {
  const text = "- Leaf\n  Detail. ^ld-a\n- Other\n  ^ld-b\n";
  assert.equal(stampIds(text, ids()), text);
});

test("stampIds never touches front matter, code blocks or rules", () => {
  const text = "---\ntags:\n  - leafdeck\n---\n\n```\n- not a bullet\n```\n\n- - -\n";
  assert.equal(stampIds(text, ids()), text);
});

test("stampIds puts the id after a code block that belongs to the bullet", () => {
  const out = stampIds("- Leaf\n  ```\n- inside\n  ```\n- Next ^ld-a\n", ids());
  assert.equal(out, "- Leaf\n  ```\n- inside\n  ```\n  ^ld-1\n- Next ^ld-a\n");
});

test("stampIds handles a bullet that opens a code block", () => {
  const out = stampIds("- ```js\n  - x\n  ```\n", ids());
  assert.equal(out, "- ```js\n  - x\n  ```\n  ^ld-1\n");
});

test("stampIds keeps tabs and CRLF line ends", () => {
  assert.equal(stampIds("- Root\r\n\t- Leaf\r\n", ids()), "- Root ^ld-1\r\n\t- Leaf ^ld-2\r\n");
});

test("stampIds does not reuse an id that the file already holds", () => {
  assert.equal(stampIds("- Old ^ld-1\n- New\n", ids()), "- Old ^ld-1\n- New ^ld-2\n");
});

test("addChild does not take a bullet inside a code block as a parent", () => {
  assert.throws(() => addChild("```\n- x ^ld-a\n```\n", "ld-a", "y", "ld-9"), /unknown leaf/);
});

test("stampIds keeps the first of two equal ids and gives the copy a new one", () => {
  const out = stampIds("- Leaf ^ld-a\n- Leaf copy /d_2 ^ld-a\n", ids());
  assert.equal(out, "- Leaf ^ld-a\n- Leaf copy /d_2 ^ld-1\n");
});

test("stampIds renews every id of a copied branch", () => {
  const out = stampIds("- B ^ld-b\n  - L ^ld-l\n- B ^ld-b\n  - L ^ld-l\n", ids());
  assert.equal(out, "- B ^ld-b\n  - L ^ld-l\n- B ^ld-1\n  - L ^ld-2\n");
});

test("stampIds renews a copied id that sits on its own line and keeps the indent", () => {
  const out = stampIds("- L\r\n\t^ld-a\r\n- L\r\n\t^ld-a\r\n", ids());
  assert.equal(out, "- L\r\n\t^ld-a\r\n- L\r\n\t^ld-1\r\n");
});
