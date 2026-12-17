import assert from "node:assert/strict";
import { test } from "node:test";

import { QuestionTypesService } from "../src/core/question-types-service.ts";
import type { QuestionTypeReader, TypesReport } from "../src/ports/question-types.ts";

const reader = (report: TypesReport): QuestionTypeReader => ({ report: async () => report });

test("the screen gets the built-in tag names, the types as plain fields, and the problems", async () => {
  const service = new QuestionTypesService({
    reader: reader({
      types: [
        { name: "patient-case", shape: "reveal", stage: "solid", isDefault: false, instruction: "Write a vignette.\nThen ask what to do." },
        { name: "quick-check", shape: "choice", stage: "new", isDefault: true, instruction: "Ask one thing." },
      ],
      problems: ['"Why": the name is a built-in type'],
      noteFound: true,
    }),
  });
  assert.deepEqual(await service.read(), {
    builtIn: ["recall", "true-or-false", "multiple-choice", "why", "case"],
    types: [
      { name: "patient-case", shape: "reveal", stage: "solid", default: false, instruction: "Write a vignette.\nThen ask what to do." },
      { name: "quick-check", shape: "choice", stage: "new", default: true, instruction: "Ask one thing." },
    ],
    problems: ['"Why": the name is a built-in type'],
    noteFound: true,
  });
});

test("a missing note gives an empty list and noteFound false", async () => {
  const service = new QuestionTypesService({ reader: reader({ types: [], problems: [], noteFound: false }) });
  const answer = await service.read();
  assert.deepEqual(answer.types, []);
  assert.deepEqual(answer.problems, []);
  assert.equal(answer.noteFound, false);
});

test("a change of the answer does not change the next one (the built-in list is a copy)", async () => {
  const service = new QuestionTypesService({ reader: reader({ types: [], problems: [], noteFound: true }) });
  (await service.read()).builtIn.push("hacked");
  assert.deepEqual((await service.read()).builtIn, ["recall", "true-or-false", "multiple-choice", "why", "case"]);
});
