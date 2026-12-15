import assert from "node:assert/strict";
import { test } from "node:test";

import { writeQuestion } from "../src/core/question-writer.ts";
import type { CustomType } from "../src/ports/question-types.ts";
import type { PromptRequest, Provider } from "../src/ports/provider.ts";

function replies(...texts: string[]) {
  const asked: PromptRequest[] = [];
  const provider: Provider = {
    async answer(request) {
      asked.push(request);
      return { text: texts[asked.length - 1] ?? "" };
    },
  };
  return { asked, provider };
}

const LEAF = { trail: ["Bipolar disorder", "Treatment"], body: "Lithium is avoided with poor kidney function" };
const MC = JSON.stringify({ question: "Why?", options: ["a", "b", "c", "d"], answer: 2 });

test("a multiple choice reply becomes a question; the prompt carries the leaf and its path", async () => {
  const { asked, provider } = replies(MC);
  assert.deepEqual(await writeQuestion(provider, "multiple-choice", LEAF), { question: "Why?", options: ["a", "b", "c", "d"], answer: 2 });
  assert.ok(asked[0]?.prompt.includes("Bipolar disorder > Treatment"));
  assert.ok(asked[0]?.prompt.includes(LEAF.body));
});

test("a true or false reply becomes two options", async () => {
  const { provider } = replies('```json\n{"statement":"Lithium is safe for weak kidneys.","truth":false}\n```');
  assert.deepEqual(await writeQuestion(provider, "true-false", LEAF, false), {
    question: "Lithium is safe for weak kidneys.",
    options: ["True", "False"],
    answer: 1,
  });
});

test("a bad reply is retried once with the reason", async () => {
  const { asked, provider } = replies('{"question":"q","options":["a","a"],"answer":0}', MC);
  assert.equal((await writeQuestion(provider, "multiple-choice", LEAF)).question, "Why?");
  assert.equal(asked.length, 2);
  assert.match(asked[1]?.prompt ?? "", /rejected/);
});

test("two bad replies fail", async () => {
  for (const bad of ["nonsense", '{"question":"","options":["a","b","c","d"],"answer":0}', '{"question":"q","options":["a","b","c","d"],"answer":4}']) {
    const { provider } = replies(bad, bad);
    await assert.rejects(() => writeQuestion(provider, "multiple-choice", LEAF), /no usable question/);
  }
});

test("the caller sets whether the statement is true, and the wrong kind is retried", async () => {
  const { asked, provider } = replies('{"statement":"s","truth":true}', '{"statement":"t","truth":false}');
  assert.equal((await writeQuestion(provider, "true-false", LEAF, false)).question, "t");
  assert.match(asked[0]?.prompt ?? "", /must be FALSE/);
});

test("flagged questions go into the prompt so the model does not repeat them", async () => {
  const { asked, provider } = replies(MC);
  await writeQuestion(provider, "multiple-choice", LEAF, true, [{ question: "Old question?", reason: "two answers fit" }]);
  assert.match(asked[0]?.prompt ?? "", /flagged/);
  assert.match(asked[0]?.prompt ?? "", /Old question\?.*two answers fit/);
});

test("a why reply becomes a reveal question: one model answer, no choices", async () => {
  const { asked, provider } = replies(JSON.stringify({ question: "Why avoid lithium with weak kidneys?", answer: "The kidneys clear lithium, so it builds up to toxic levels." }));
  assert.deepEqual(await writeQuestion(provider, "why", LEAF), {
    question: "Why avoid lithium with weak kidneys?",
    options: ["The kidneys clear lithium, so it builds up to toxic levels."],
    answer: 0,
  });
  assert.ok(asked[0]?.prompt.includes("cause and effect"));
  assert.ok(asked[0]?.prompt.includes(LEAF.body));
});

test("a case reply becomes a reveal question that applies the fact", async () => {
  const { asked, provider } = replies(JSON.stringify({ question: "A patient with eGFR 25 needs a mood stabiliser. What changes?", answer: "Avoid lithium; pick another agent." }));
  const made = await writeQuestion(provider, "case", LEAF);
  assert.equal(made.options[0], "Avoid lithium; pick another agent.");
  assert.ok(asked[0]?.prompt.includes("short case"));
});

test("a reveal reply with an empty answer is rejected and retried with the fault", async () => {
  const { asked, provider } = replies(JSON.stringify({ question: "Why?", answer: " " }), JSON.stringify({ question: "Why?", answer: "Because." }));
  assert.equal((await writeQuestion(provider, "why", LEAF)).options[0], "Because.");
  assert.ok(asked[1]?.prompt.includes("need a question and an answer"));
});

test("a reveal request makes the model name the fact's language first, and the reply may carry it", async () => {
  for (const type of ["why", "case"] as const) {
    const { asked, provider } = replies(JSON.stringify({ language: "English", question: "Q?", answer: "A." }));
    assert.deepEqual(await writeQuestion(provider, type, LEAF), { question: "Q?", options: ["A."], answer: 0 });
    assert.ok(asked[0]?.prompt.includes("First write the language of the fact in `language`"), type);
    assert.deepEqual(Object.keys((asked[0]?.schema as { properties: object }).properties), ["language", "question", "answer"]);
  }
});

const PATIENT: CustomType = { name: "patient-case", shape: "reveal", stage: "solid", isDefault: false, instruction: "Write a patient vignette that applies this fact." };
const QUICK: CustomType = { name: "quick-check", shape: "choice", stage: "learning", isDefault: true, instruction: "Write a one-line check." };

test("a custom reveal type: the user's instruction goes into the prompt; the reply is a question and a model answer", async () => {
  const { asked, provider } = replies(JSON.stringify({ language: "English", question: "What now?", answer: "Stop lithium." }));
  assert.deepEqual(await writeQuestion(provider, "patient-case", LEAF, true, [], PATIENT), { question: "What now?", options: ["Stop lithium."], answer: 0 });
  assert.ok(asked[0]?.prompt.includes("Write a patient vignette that applies this fact."));
  assert.ok(asked[0]?.prompt.includes("First write the language of the fact in `language`"));
  assert.ok(asked[0]?.prompt.includes(LEAF.body));
  assert.deepEqual(Object.keys((asked[0]?.schema as { properties: object }).properties), ["language", "question", "answer"]);
});

test("a custom choice type takes 2 to 4 options and keeps the right index", async () => {
  const three = JSON.stringify({ language: "English", question: "Q?", options: ["a", "b", "c"], answer: 2 });
  const { asked, provider } = replies(three);
  assert.deepEqual(await writeQuestion(provider, "quick-check", LEAF, true, [], QUICK), { question: "Q?", options: ["a", "b", "c"], answer: 2 });
  assert.ok(asked[0]?.prompt.includes("Write a one-line check."));
  assert.ok(asked[0]?.prompt.includes("2 to 4"));
  assert.deepEqual(Object.keys((asked[0]?.schema as { properties: object }).properties), ["language", "question", "options", "answer"]);
});

test("a custom choice reply with one option, five options, or a wrong index is rejected and retried with the fault", async () => {
  const good = JSON.stringify({ language: "English", question: "Q?", options: ["a", "b"], answer: 1 });
  for (const bad of [
    { options: ["a"], answer: 0 },
    { options: ["a", "b", "c", "d", "e"], answer: 0 },
    { options: ["a", "b"], answer: 2 },
  ]) {
    const { asked, provider } = replies(JSON.stringify({ language: "English", question: "Q?", ...bad }), good);
    assert.equal((await writeQuestion(provider, "quick-check", LEAF, true, [], QUICK)).answer, 1);
    assert.ok(asked[1]?.prompt.includes("rejected"));
  }
});
