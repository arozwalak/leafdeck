import assert from "node:assert/strict";
import { test } from "node:test";

import { clearExplanation, setExplanation } from "../src/core/outline-edit.ts";
import { VaultEditError } from "../src/ports/tree-editor.ts";

const BASE = `- JavaScript ^ld-1
  - const is fixed /y_high ^ld-2
  - let is mutable ^ld-3
`;

test("setExplanation writes indented plain lines under a bullet that has none", () => {
  const out = setExplanation(BASE, "ld-2", "A const binding cannot be reassigned.\nThe value can still change if it is an object.");
  assert.equal(
    out,
    `- JavaScript ^ld-1
  - const is fixed /y_high ^ld-2
    A const binding cannot be reassigned.
    The value can still change if it is an object.
  - let is mutable ^ld-3
`,
  );
});

const EXPLAINED = `- JavaScript ^ld-1
\t- const is fixed ^ld-2
\t\tOld line one.
\t\tOld line two.
\t\t- A child bullet ^ld-4
\t\t\tChild detail stays.
\t- let is mutable ^ld-3
`;

test("setExplanation replaces the old lines, keeps their indent, and leaves children and other lines alone", () => {
  const out = setExplanation(EXPLAINED, "ld-2", "New text.");
  assert.equal(
    out,
    `- JavaScript ^ld-1
\t- const is fixed ^ld-2
\t\tNew text.
\t\t- A child bullet ^ld-4
\t\t\tChild detail stays.
\t- let is mutable ^ld-3
`,
  );
});

test("setExplanation keeps a block id that sits on a detail line: at the end of the text, or on its own line", () => {
  const onText = "- Root ^ld-1\n  - Lithium is avoided\n    The kidneys clear lithium. ^ld-7\n  - After ^ld-8\n";
  assert.equal(
    setExplanation(onText, "ld-7", "Line one.\nLine two."),
    "- Root ^ld-1\n  - Lithium is avoided\n    Line one.\n    Line two. ^ld-7\n  - After ^ld-8\n",
  );
  const alone = "- Root ^ld-1\n  - Lithium is avoided\n    Old text.\n    ^ld-7\n  - After ^ld-8\n";
  assert.equal(setExplanation(alone, "ld-7", "New text."), "- Root ^ld-1\n  - Lithium is avoided\n    New text.\n    ^ld-7\n  - After ^ld-8\n");
  const bare = "- Root ^ld-1\n  - Lithium is avoided\n    ^ld-7\n";
  assert.equal(setExplanation(bare, "ld-7", "Fresh."), "- Root ^ld-1\n  - Lithium is avoided\n    Fresh.\n    ^ld-7\n");
});

const invalid = (e: unknown) => e instanceof VaultEditError && e.kind === "invalid";

test("setExplanation refuses anything that would not stay plain text under the bullet", () => {
  for (const text of ["", "  \n ", "- a sub bullet", "ok\n  * star bullet", "+ plus", "1. numbered", "2) numbered", "```js\ncode", "~~~", "---", "text ^ld-evil", "x".repeat(1201)]) {
    assert.throws(() => setExplanation(BASE, "ld-2", text), invalid, JSON.stringify(text).slice(0, 30));
  }
});

test("setExplanation drops blank lines and trims each line; an unknown leaf is unknown", () => {
  assert.equal(setExplanation(BASE, "ld-3", "  One.  \n\n  Two.\r\n"), BASE.replace("  - let is mutable ^ld-3\n", "  - let is mutable ^ld-3\n    One.\n    Two.\n"));
  assert.throws(() => setExplanation(BASE, "ld-404", "x"), (e: unknown) => e instanceof VaultEditError && e.kind === "unknown");
});

test("setExplanation touches only the text lines: a code block under the bullet stays", () => {
  const md = "- Root ^ld-1\n  - Snippet ^ld-2\n    Old text.\n    ```js\n    const a = 1;\n    ```\n  - Next ^ld-3\n";
  assert.equal(setExplanation(md, "ld-2", "New text."), md.replace("Old text.", "New text."));
});

test("clearExplanation removes the lines and keeps everything else, children included", () => {
  assert.equal(
    clearExplanation(EXPLAINED, "ld-2"),
    "- JavaScript ^ld-1\n\t- const is fixed ^ld-2\n\t\t- A child bullet ^ld-4\n\t\t\tChild detail stays.\n\t- let is mutable ^ld-3\n",
  );
  assert.equal(clearExplanation(BASE, "ld-2"), BASE, "no lines: nothing changes");
});

test("clearExplanation moves a detail-line block id up to the bullet", () => {
  const onText = "- Root ^ld-1\n  - Lithium is avoided /d_3\n    The kidneys clear lithium. ^ld-7\n  - After ^ld-8\n";
  assert.equal(clearExplanation(onText, "ld-7"), "- Root ^ld-1\n  - Lithium is avoided /d_3 ^ld-7\n  - After ^ld-8\n");
  const alone = "- Root ^ld-1\n  - Lithium is avoided\n    Old.\n    ^ld-7\n";
  assert.equal(clearExplanation(alone, "ld-7"), "- Root ^ld-1\n  - Lithium is avoided ^ld-7\n");
  assert.throws(() => clearExplanation(BASE, "ld-404"), (e: unknown) => e instanceof VaultEditError && e.kind === "unknown");
});

const WITH_PICTURES = `- JavaScript ^ld-1
  - A closure keeps its scope ^ld-2
    Old text.
    ![[scope.png|Scope chain]]
    ![[98 Attachments/heap.jpg|300]]
    From [[JavaScript notes]]
  - let is mutable ^ld-3
`;

test("setExplanation keeps the picture lines, after the new text and before the source line", () => {
  const out = setExplanation(WITH_PICTURES, "ld-2", "New text.");
  assert.equal(
    out,
    `- JavaScript ^ld-1
  - A closure keeps its scope ^ld-2
    New text.
    ![[scope.png|Scope chain]]
    ![[98 Attachments/heap.jpg|300]]
    From [[JavaScript notes]]
  - let is mutable ^ld-3
`,
  );
});

test("clearExplanation keeps the picture lines and the source line", () => {
  const out = clearExplanation(WITH_PICTURES, "ld-2");
  assert.equal(
    out,
    `- JavaScript ^ld-1
  - A closure keeps its scope ^ld-2
    ![[scope.png|Scope chain]]
    ![[98 Attachments/heap.jpg|300]]
    From [[JavaScript notes]]
  - let is mutable ^ld-3
`,
  );
});

test("setExplanation on a leaf that has only a picture writes the text before it", () => {
  const out = setExplanation(`- JS ^ld-1\n  - Closure ^ld-2\n    ![[scope.png]]\n`, "ld-2", "It keeps its scope.");
  assert.equal(out, `- JS ^ld-1\n  - Closure ^ld-2\n    It keeps its scope.\n    ![[scope.png]]\n`);
});

test("a block id on its own line stays the last line of the explanation, after the pictures", () => {
  const out = setExplanation(`- JS ^ld-1\n  - Closure\n    Old text.\n    ![[scope.png]]\n    ^ld-2\n`, "ld-2", "New text.");
  assert.equal(out, `- JS ^ld-1\n  - Closure\n    New text.\n    ![[scope.png]]\n    ^ld-2\n`);
});

test("a block id written after a picture stays on the leaf when the explanation changes", () => {
  const set = setExplanation(`- JS ^ld-1\n  - Closure\n    Old text.\n    ![[scope.png]] ^ld-2\n`, "ld-2", "New text.");
  assert.equal(set, `- JS ^ld-1\n  - Closure\n    New text. ^ld-2\n    ![[scope.png]]\n`);
  const cleared = clearExplanation(`- JS ^ld-1\n  - Closure\n    Old text.\n    ![[scope.png]] ^ld-2\n`, "ld-2");
  assert.equal(cleared, `- JS ^ld-1\n  - Closure ^ld-2\n    ![[scope.png]]\n`);
});

test("an embed of a note is explanation text, so a change replaces it", () => {
  const out = setExplanation(`- JS ^ld-1\n  - Closure ^ld-2\n    ![[Closure notes]]\n`, "ld-2", "New text.");
  assert.equal(out, `- JS ^ld-1\n  - Closure ^ld-2\n    New text.\n`);
});
