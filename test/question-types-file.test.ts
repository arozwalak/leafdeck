import assert from "node:assert/strict";
import { test } from "node:test";

import { parseTypesFile } from "../src/core/question-types-file.ts";

const GOOD = `# Question types

Notes for me. This text is ignored.

## Patient case
- shape: reveal
- stage: solid
- default: off

Write a short patient vignette that applies this fact.
Then ask what the clinician should do next.

## Quick check
- Shape: Choice
- stage: learning
- default: on

Write a one-line check with 3 options.
`;

test("a section becomes a type: name to tag form, list keys, the rest is the instruction", () => {
  const { types, problems } = parseTypesFile(GOOD);
  assert.deepEqual(problems, []);
  assert.deepEqual(types, [
    {
      name: "patient-case",
      shape: "reveal",
      stage: "solid",
      isDefault: false,
      instruction: "Write a short patient vignette that applies this fact.\nThen ask what the clinician should do next.",
    },
    { name: "quick-check", shape: "choice", stage: "learning", isDefault: true, instruction: "Write a one-line check with 3 options." },
  ]);
});

test("default is off when the key is missing; on, yes and true switch it on", () => {
  const section = (value: string) => `## T\n- shape: reveal\n- stage: new\n${value}\nAsk.\n`;
  assert.equal(parseTypesFile(section("")).types[0]?.isDefault, false);
  for (const word of ["on", "Yes", "TRUE"]) assert.equal(parseTypesFile(section(`- default: ${word}`)).types[0]?.isDefault, true);
  assert.equal(parseTypesFile(section("- default: off")).types[0]?.isDefault, false);
});

test("a bad section is skipped and reported; the good ones still load", () => {
  const text = `## Good one
- shape: reveal
- stage: new

Ask.

## Bad shape
- shape: essay
- stage: new

Ask.

## Bad stage
- shape: reveal
- stage: expert

Ask.

## No instruction
- shape: reveal
- stage: new

## Why
- shape: reveal
- stage: new

Ask.

## Good one
- shape: choice
- stage: new

Ask again.

## Has,comma
- shape: reveal
- stage: new

Ask.

## Missing stage
- shape: reveal

Ask.
`;
  const { types, problems } = parseTypesFile(text);
  assert.deepEqual(types.map((t) => t.name), ["good-one"]);
  assert.equal(types[0]?.shape, "reveal");
  assert.equal(problems.length, 7);
  const all = problems.join("\n");
  for (const part of ['"Bad shape"', '"Bad stage"', '"No instruction"', '"Why"', "built-in", '"Good one"', "twice", '"Has,comma"', '"Missing stage"'])
    assert.ok(all.includes(part), part);
});

test("text with no section, or an empty file, gives no types and no problems", () => {
  assert.deepEqual(parseTypesFile(""), { types: [], problems: [] });
  assert.deepEqual(parseTypesFile("# Just a title\nSome notes.\n"), { types: [], problems: [] });
});
