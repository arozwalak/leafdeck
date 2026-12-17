import assert from "node:assert/strict";
import { test } from "node:test";

import { OFFLINE_NOTE, builtInLine, cardView, lastTypes, noteHint, readTypesScreen, rememberTypes, summaryLine } from "../public/question-types-model.js";

function fakeStorage() {
  const items = new Map();
  return { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => void items.set(key, value) };
}

const CARD = { name: "patient-case", shape: "reveal", stage: "solid", default: false, instruction: "Write a vignette.\nThen ask what to do." };
const SCREEN = { builtIn: ["recall", "true-or-false", "multiple-choice", "why", "case"], types: [CARD], problems: ['"Broken": shape must be reveal or choice'], noteFound: true };

test("a card shows the tag, a line of facts and the instruction as it was written", () => {
  assert.deepEqual(cardView(CARD), { tag: "/q_patient-case", facts: "reveal · stage solid · default off", instruction: "Write a vignette.\nThen ask what to do." });
  assert.equal(cardView({ ...CARD, shape: "choice", stage: "new", default: true }).facts, "choice · stage new · default on");
});

test("the built-in line lists the names the server sent", () => {
  assert.equal(builtInLine(SCREEN.builtIn), "Built in: recall, true-or-false, multiple-choice, why, case");
  assert.equal(builtInLine([]), "");
});

test("the hint names the note to edit, or says that there is none yet", () => {
  assert.equal(noteHint(true), "To change these, edit the note question-types.md in the _config folder of your trees, in Obsidian. A change shows here the next time you open this screen.");
  assert.equal(noteHint(false), "No types note yet. To add your own types, create the note question-types.md in the _config folder of your trees, in Obsidian.");
});

test("the summary counts the types and the problems", () => {
  assert.equal(summaryLine(SCREEN), "1 custom type, 1 problem");
  assert.equal(summaryLine({ ...SCREEN, types: [CARD, { ...CARD, name: "b" }], problems: [] }), "2 custom types, no problems");
  assert.equal(summaryLine({ ...SCREEN, types: [], problems: [] }), "No custom types, no problems");
  assert.equal(summaryLine({ ...SCREEN, types: [], problems: ["a", "b"] }), "No custom types, 2 problems");
});

test("a server answer is read; a damaged answer gives null", () => {
  assert.deepEqual(readTypesScreen(JSON.parse(JSON.stringify(SCREEN))), SCREEN);
  assert.equal(readTypesScreen(null), null);
  assert.equal(readTypesScreen({}), null);
  assert.equal(readTypesScreen({ ...SCREEN, builtIn: "x" }), null);
  assert.equal(readTypesScreen({ ...SCREEN, types: "x" }), null);
  assert.equal(readTypesScreen({ ...SCREEN, problems: [1] }), null);
  assert.equal(readTypesScreen({ ...SCREEN, noteFound: "yes" }), null);
});

test("a damaged card is left out and the rest stay", () => {
  const damaged = { ...SCREEN, types: [null, { name: "x" }, { ...CARD, shape: "round" }, { ...CARD, stage: "late" }, { ...CARD, default: "off" }, { ...CARD, instruction: 3 }, CARD] };
  assert.deepEqual(readTypesScreen(damaged).types, [CARD]);
});

test("the last answer is kept on the device for the offline screen", () => {
  const storage = fakeStorage();
  assert.equal(lastTypes(storage), null);
  rememberTypes(storage, SCREEN);
  assert.deepEqual(lastTypes(storage), SCREEN);
  storage.setItem("leafdeck.questionTypes", "{not json");
  assert.equal(lastTypes(storage), null);
  storage.setItem("leafdeck.questionTypes", JSON.stringify({ builtIn: 1 }));
  assert.equal(lastTypes(storage), null);
});

test("the offline note is fixed text", () => {
  assert.equal(OFFLINE_NOTE, "Needs a connection to refresh.");
});
