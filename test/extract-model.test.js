import assert from "node:assert/strict";
import { test } from "node:test";

import { applyItems, branchesText, buildOutline, leftBehindIds, parseBranches, startChoices } from "../public/extract-model.js";

/** An API proposal with defaults; each test overrides what it needs. */
function proposal(over = {}) {
  return { proposalId: "p1", treeId: "py", parentId: "ld-py02", parentIsLeaf: false, newBranches: [], body: "A fact", explanation: "Why.", duplicateOf: null, contradicts: null, ...over };
}

test("a new proposal starts ticked; a duplicate or a contradiction starts unticked", () => {
  const choices = startChoices([proposal(), proposal({ proposalId: "p2", duplicateOf: "ld-x" }), proposal({ proposalId: "p3", contradicts: "ld-y" })]);
  assert.deepEqual(choices.map((choice) => choice.ticked), [true, false, false]);
});

test("a duplicate starts in replace mode, everything else in add mode", () => {
  const choices = startChoices([proposal(), proposal({ proposalId: "p2", duplicateOf: "ld-x" }), proposal({ proposalId: "p3", contradicts: "ld-y" })]);
  assert.deepEqual(choices.map((choice) => choice.mode), ["add", "replace", "add"]);
});

test("a choice carries the proposal's text and place, as editable fields", () => {
  const [choice] = startChoices([proposal({ newBranches: ["Syntax"] })]);
  assert.deepEqual(choice, { proposalId: "p1", treeId: "py", parentId: "ld-py02", parentIsLeaf: false, branches: ["Syntax"], body: "A fact", explanation: "Why.", duplicateOf: null, contradicts: null, ticked: true, mode: "add" });
});

test("only ticked choices are applied; replace mode names the leaf to replace", () => {
  const choices = startChoices([proposal(), proposal({ proposalId: "p2", duplicateOf: "ld-x", body: "Same fact" }), proposal({ proposalId: "p3", body: "Skipped" })]);
  choices[1].ticked = true;
  choices[2].ticked = false;
  assert.deepEqual(applyItems(choices), [
    { treeId: "py", parentId: "ld-py02", branches: [], body: "A fact", explanation: "Why.", replaceLeafId: null, proposalId: "p1" },
    { treeId: "py", parentId: "ld-py02", branches: [], body: "Same fact", explanation: "Why.", replaceLeafId: "ld-x", proposalId: "p2" },
  ]);
});

test("a duplicate set to add anyway is added, not replaced", () => {
  const [choice] = startChoices([proposal({ duplicateOf: "ld-x" })]);
  choice.ticked = true;
  choice.mode = "add";
  assert.equal(applyItems([choice])[0].replaceLeafId, null);
});

test("an edited body and explanation, and a moved place, are what gets applied", () => {
  const [choice] = startChoices([proposal()]);
  Object.assign(choice, { body: "My wording", explanation: "", treeId: "js", parentId: null, branches: ["Misc"] });
  assert.deepEqual(applyItems([choice])[0], { treeId: "js", parentId: null, branches: ["Misc"], body: "My wording", explanation: "", replaceLeafId: null, proposalId: "p1" });
});

test("the unticked choices are the ones left behind", () => {
  const choices = startChoices([proposal(), proposal({ proposalId: "p2", duplicateOf: "ld-x" })]);
  assert.deepEqual(leftBehindIds(choices), ["p2"]);
});

test("branch names go to text and back; blanks are dropped", () => {
  assert.equal(branchesText(["Syntax", "At sign"]), "Syntax > At sign");
  assert.equal(branchesText([]), "");
  assert.deepEqual(parseBranches(" Syntax >  At sign > "), ["Syntax", "At sign"]);
  assert.deepEqual(parseBranches(""), []);
});

const ROWS = [
  { id: "ld-py01", parentId: null, body: "Python" },
  { id: "ld-py02", parentId: "ld-py01", body: "Decorators" },
  { id: "ld-py03", parentId: "ld-py02", body: "A decorator wraps a function" },
  { id: "ld-py04", parentId: "ld-py01", body: "Generators" },
  { id: "ld-py05", parentId: "ld-py04", body: "A generator pauses at yield" },
];

/** A compact text of the outline, so a test reads as the screen does. */
function show(nodes, depth = 0) {
  return nodes.flatMap((node) => {
    const label = node.kind === "proposal" ? `+ ${node.choice.body}` : node.kind === "branch" ? `+ [${node.name}]` : `${node.body}${node.flag === null ? "" : ` (${node.flag})`}${node.more > 0 ? ` …${node.more} more` : ""}`;
    return [`${"  ".repeat(depth)}${label}`, ...show(node.children ?? [], depth + 1)];
  });
}

test("the outline shows the parent with its ancestors and existing leaves, and the proposal under it; other branches stay out", () => {
  const out = buildOutline(ROWS, startChoices([proposal({ body: "New fact" })]));
  assert.deepEqual(show(out), ["Python", "  Decorators", "    A decorator wraps a function", "    + New fact"]);
});

test("new branches nest under the parent; two proposals with the same branch share it", () => {
  const choices = startChoices([proposal({ body: "One", newBranches: ["Syntax", "At sign"] }), proposal({ proposalId: "p2", body: "Two", newBranches: ["syntax", "At sign"] }), proposal({ proposalId: "p3", body: "Three", newBranches: ["Syntax"] })]);
  assert.deepEqual(show(buildOutline(ROWS, choices)), ["Python", "  Decorators", "    A decorator wraps a function", "    + [Syntax]", "      + [At sign]", "        + One", "        + Two", "      + Three"]);
});

test("a branch name that exists under the parent is the existing branch, not a new one", () => {
  const choices = startChoices([proposal({ parentId: "ld-py01", body: "New fact", newBranches: ["generators"] })]);
  assert.deepEqual(show(buildOutline(ROWS, choices)), ["Python", "  Generators", "    A generator pauses at yield", "    + New fact"]);
});

test("with no parent the proposal sits at the top, after the existing top rows", () => {
  const choices = startChoices([proposal({ parentId: null, body: "Top fact" }), proposal({ proposalId: "p2", parentId: null, body: "Other", newBranches: ["Testing"] })]);
  assert.deepEqual(show(buildOutline(ROWS, choices)), ["Python", "+ Top fact", "+ [Testing]", "  + Other"]);
});

test("the leaf that a proposal duplicates or contradicts is shown with its flag", () => {
  const choices = startChoices([proposal({ parentId: "ld-py01", body: "Same", duplicateOf: "ld-py03" }), proposal({ proposalId: "p2", parentId: "ld-py01", body: "Opposite", contradicts: "ld-py05" })]);
  assert.deepEqual(show(buildOutline(ROWS, choices)), [
    "Python",
    "  Decorators",
    "    A decorator wraps a function (duplicate)",
    "  Generators",
    "    A generator pauses at yield (contradiction)",
    "  + Same",
    "  + Opposite",
  ]);
});

test("a parent with many existing leaves shows the first few and a count of the rest", () => {
  const rows = [{ id: "ld-a", parentId: null, body: "Root" }, ...Array.from({ length: 7 }, (_, i) => ({ id: `ld-c${i}`, parentId: "ld-a", body: `Child ${i}` }))];
  const out = buildOutline(rows, startChoices([proposal({ parentId: "ld-a", body: "New" })]));
  assert.deepEqual(show(out), ["Root …3 more", "  Child 0", "  Child 1", "  Child 2", "  Child 3", "  + New"]);
});
