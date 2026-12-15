import assert from "node:assert/strict";
import { test } from "node:test";

import { answerLines, isReveal } from "../public/quiz-shape.js";

const WHY = { type: "why", question: "Why?", options: [], answer: -1, reveal: "Because." };
const CHOICE = { type: "multiple-choice", question: "Q", options: ["a", "b", "c", "d"], answer: 1 };

test("a card with a model answer is a reveal card, whatever its type name", () => {
  assert.equal(isReveal(WHY), true);
  assert.equal(isReveal({ ...WHY, type: "case" }), true);
  assert.equal(isReveal({ ...WHY, type: "patient-case" }), true);
  assert.equal(isReveal(CHOICE), false);
  assert.equal(isReveal({ type: "true-false", question: "S", options: ["True", "False"], answer: 0 }), false);
  assert.equal(isReveal({ type: "quick-check", question: "Q", options: ["a", "b"], answer: 0 }), false);
  assert.equal(isReveal(null), false);
});

test("a revealed reveal card shows the model answer, then the fact", () => {
  assert.deepEqual(answerLines(WHY, "The fact"), ["Because.", "The fact"]);
  assert.deepEqual(answerLines({ ...WHY, type: "patient-case" }, "The fact"), ["Because.", "The fact"]);
  assert.deepEqual(answerLines(CHOICE, "The fact"), ["The fact"]);
  assert.deepEqual(answerLines(null, "The fact"), ["The fact"]);
});
