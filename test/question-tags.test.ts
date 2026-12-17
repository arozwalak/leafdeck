import assert from "node:assert/strict";
import { test } from "node:test";

import { BUILT_IN_TAG_NAMES, RESERVED_NAMES, allowedKinds, pickKind, shapeOf, unknownNames } from "../src/core/question-tags.ts";
import type { CustomType } from "../src/ports/question-types.ts";
import type { LeafRow, QuestionTag } from "../src/ports/vault-store.ts";

const ALL = ["recall", "true-false", "multiple-choice", "why", "case"];

function rows(...specs: Array<[id: string, parentId: string | null, tag?: QuestionTag]>): LeafRow[] {
  return specs.map(([id, parentId, questionTag]) => ({ id, parentId, body: id, ...(questionTag === undefined ? {} : { questionTag }) }));
}
const replace = (...names: string[]): QuestionTag => ({ mode: "replace", names });
const add = (...names: string[]): QuestionTag => ({ mode: "add", names });
const custom = (name: string, extra: Partial<CustomType> = {}): CustomType => ({ name, shape: "reveal", stage: "learning", isDefault: false, instruction: "Ask.", ...extra });

function resolve(all: LeafRow[], id: string, customs: CustomType[] = []) {
  const leaf = all.find((row) => row.id === id) as LeafRow;
  return allowedKinds(leaf, all, customs);
}

test("with no tag, every built-in type is allowed", () => {
  assert.deepEqual(resolve(rows(["a", null]), "a"), ALL);
});

test("a replace tag sets the list for its bullet and the bullets below; the closest tag wins", () => {
  const all = rows(["root", null, replace("recall", "case")], ["mid", "root"], ["leaf", "mid", replace("why")]);
  assert.deepEqual(resolve(all, "mid"), ["recall", "case"]);
  assert.deepEqual(resolve(all, "leaf"), ["why"]);
});

test("tag names map to types: true-or-false is the stored true-false", () => {
  assert.deepEqual(resolve(rows(["a", null, replace("true-or-false")]), "a"), ["true-false"]);
});

test("an add tag extends the list that applies: the defaults, or the nearest tag's list", () => {
  assert.deepEqual(resolve(rows(["a", null, add("why")]), "a"), ALL);
  const all = rows(["root", null, replace("recall")], ["leaf", "root", add("why", "recall")]);
  assert.deepEqual(resolve(all, "leaf"), ["recall", "why"]);
});

test("a tag with no valid name has no effect", () => {
  const all = rows(["root", null, replace("case")], ["leaf", "root", replace("bogus")]);
  assert.deepEqual(resolve(all, "leaf"), ["case"]);
});

test("a custom type with default on joins every tree; with default off, only a tag brings it in", () => {
  const customs = [custom("on-type", { isDefault: true }), custom("off-type")];
  assert.deepEqual(resolve(rows(["a", null]), "a", customs), [...ALL, "on-type"]);
  assert.deepEqual(resolve(rows(["a", null, replace("off-type")]), "a", customs), ["off-type"]);
  assert.deepEqual(resolve(rows(["a", null, add("off-type")]), "a", customs), [...ALL, "on-type", "off-type"]);
});

test("unknownNames lists names that no built-in or custom type has, from the leaf and its ancestors", () => {
  const all = rows(["root", null, replace("why", "bogus")], ["leaf", "root", add("off-type", "nope")]);
  const leaf = all[1] as LeafRow;
  assert.deepEqual(unknownNames(leaf, all, [custom("off-type")]), [
    { rowId: "leaf", name: "nope" },
    { rowId: "root", name: "bogus" },
  ]);
});

test("shapeOf: why and case reveal, recall is the plain card, the rest are choice; a custom type has its own shape", () => {
  const customs = [custom("c1", { shape: "choice" }), custom("c2")];
  assert.deepEqual(["why", "case", "recall", "true-false", "multiple-choice", "c1", "c2"].map((k) => shapeOf(k, customs)), ["reveal", "reveal", "plain", "choice", "choice", "choice", "reveal"]);
});

test("pickKind: allowed types of the stage, random pick; nearest stage when none; the earlier stage on a tie", () => {
  const rand = (n: number) => () => n;
  assert.equal(pickKind("learning", ALL, rand(0.1), []), "why");
  assert.equal(pickKind("learning", ALL, rand(0.9), []), "multiple-choice");
  assert.equal(pickKind("solid", ["multiple-choice"], rand(0.9), []), "multiple-choice");
  assert.equal(pickKind("learning", ["recall", "case"], rand(0.9), []), "recall");
  assert.equal(pickKind("learning", [], rand(0.9), []), null);
});

test("pickKind: a custom type sits in its stage's pool after the built-ins", () => {
  const customs = [custom("c1", { stage: "learning" }), custom("c2", { stage: "solid" })];
  const allowed = [...ALL, "c1", "c2"];
  // Learning pool: why, multiple-choice, c1. One third each.
  assert.deepEqual([0.1, 0.5, 0.9].map((n) => pickKind("learning", allowed, () => n, customs)), ["why", "multiple-choice", "c1"]);
  // Solid pool: case, c2.
  assert.deepEqual([0.1, 0.9].map((n) => pickKind("solid", allowed, () => n, customs)), ["case", "c2"]);
  // Only a custom type allowed, wrong stage: the nearest stage that has one.
  assert.equal(pickKind("new", ["c2"], () => 0.5, customs), "c2");
});

test("BUILT_IN_TAG_NAMES lists the five names a /q_ tag accepts, without the stored alias", () => {
  assert.deepEqual([...BUILT_IN_TAG_NAMES], ["recall", "true-or-false", "multiple-choice", "why", "case"]);
  assert.ok(!BUILT_IN_TAG_NAMES.includes("true-false"));
});

test("every built-in tag name is reserved, so a custom type cannot take it", () => {
  for (const name of BUILT_IN_TAG_NAMES) assert.ok(RESERVED_NAMES.includes(name), name);
});
