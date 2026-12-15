import assert from "node:assert/strict";
import { test } from "node:test";

import { QuestionService } from "../src/core/question-service.ts";
import { MemoryQuestionStore } from "../src/adapters/memory/memory-question-store.ts";
import { MemoryVaultStore } from "../src/adapters/memory/memory-vault-store.ts";
import type { Provider } from "../src/ports/provider.ts";
import type { CustomType } from "../src/ports/question-types.ts";
import type { QuestionTag } from "../src/ports/vault-store.ts";

function setup(options: { fail?: boolean; random?: number; body?: string; parentTag?: QuestionTag; leafTag?: QuestionTag; warnings?: string[]; customs?: CustomType[] } = {}) {
  const state = { calls: 0, prompts: [] as string[], fail: options.fail ?? false, body: options.body ?? "Leaf fact", customs: options.customs ?? ([] as CustomType[]) };
  const provider: Provider = {
    async answer(request) {
      state.calls += 1;
      state.prompts.push(request.prompt);
      if (state.fail) throw new Error("down");
      return {
        text: request.prompt.includes("PATIENT-INSTRUCTION")
          ? JSON.stringify({ language: "English", question: `P${state.calls}`, answer: `PA${state.calls}` })
          : request.prompt.includes("QUICK-INSTRUCTION")
            ? JSON.stringify({ language: "English", question: `K${state.calls}`, options: ["right", "w1", "w2"], answer: 0 })
            : request.prompt.includes("cause and effect") || request.prompt.includes("short case")
          ? JSON.stringify({ question: `R${state.calls}`, answer: `A${state.calls}` })
          : request.prompt.includes("true or false")
          ? JSON.stringify({ statement: `S${state.calls}`, truth: !request.prompt.includes("must be FALSE") })
          : JSON.stringify({ question: `Q${state.calls}`, options: ["right", "w1", "w2", "w3"], answer: 0 }),
      };
    },
  };
  const vault = {
    listTrees: async () => [],
    readTree: async () => new MemoryVaultStore([
      { id: "ld-p", parentId: null, body: "Parent", ...(options.parentTag === undefined ? {} : { questionTag: options.parentTag }) },
      { id: "ld-1", parentId: "ld-p", body: state.body, ...(options.leafTag === undefined ? {} : { questionTag: options.leafTag }) },
    ]).readTree("t1"),
  };
  const store = new MemoryQuestionStore();
  const service = new QuestionService({ vault, store, provider, types: { load: async () => state.customs }, random: () => options.random ?? 0.9, warn: (message) => void options.warnings?.push(message) });
  return { state, store, service };
}

const ASK = { treeId: "t1", leafId: "ld-1", stage: "learning" } as const;

test("a learning leaf gets a multiple choice question, written once and cached", async () => {
  const { state, service } = setup();
  const first = await service.questionFor(ASK);
  const second = await service.questionFor(ASK);
  assert.equal(first?.type, "multiple-choice");
  assert.equal(first?.question, "Q1");
  assert.equal(second?.question, "Q1");
  assert.equal(state.calls, 1);
});

test("the served options are shuffled and the answer index follows", async () => {
  const { service } = setup({ random: 0 });
  const served = await service.questionFor(ASK);
  assert.notEqual(served?.options[0], "right");
  assert.equal(served?.options[served.answer], "right");
});

test("two requests at the same time make one model call", async () => {
  const { state, service } = setup();
  await Promise.all([service.questionFor(ASK), service.questionFor(ASK)]);
  assert.equal(state.calls, 1);
});

test("a new leaf gets true or false, or the plain card, by chance", async () => {
  assert.equal((await setup({ random: 0.9 }).service.questionFor({ ...ASK, stage: "new" }))?.type, "true-false");
  assert.equal(await setup({ random: 0.1 }).service.questionFor({ ...ASK, stage: "new" }), null);
});

test("after five uses a fresh question is written", async () => {
  const { service } = setup();
  await service.questionFor(ASK);
  for (let i = 0; i < 5; i++) await service.used("ld-1");
  assert.equal((await service.questionFor(ASK))?.question, "Q2");
});

test("a reworded leaf discards its question", async () => {
  const { state, service } = setup();
  await service.questionFor(ASK);
  state.body = "Other fact";
  assert.equal((await service.questionFor(ASK))?.question, "Q2");
});

test("when the model fails, a worn question still serves and a missing one gives the plain card", async () => {
  const { state, service } = setup();
  await service.questionFor(ASK);
  for (let i = 0; i < 5; i++) await service.used("ld-1");
  state.fail = true;
  assert.equal((await service.questionFor(ASK))?.question, "Q1");
  assert.equal(await setup({ fail: true }).service.questionFor(ASK), null);
});

test("an unknown leaf and a branch give null without a model call", async () => {
  const { state, service } = setup();
  assert.equal(await service.questionFor({ ...ASK, leafId: "ld-zz" }), null);
  assert.equal(await service.questionFor({ ...ASK, leafId: "ld-p" }), null);
  assert.equal(state.calls, 0);
});

test("flag drops the question; the next ask writes a new one that avoids the flagged text", async () => {
  const { state, service } = setup();
  await service.questionFor(ASK);
  assert.equal(await service.flag("ld-1", "  silly\noptions "), true);
  const replacement = await service.questionFor(ASK);
  assert.equal(replacement?.question, "Q2");
  assert.match(state.prompts[1] ?? "", /Q1.*silly options/);
});

test("flag on a leaf without a question does nothing", async () => {
  assert.equal(await setup().service.flag("ld-1", ""), false);
});

test("the old shapes never serve a reveal card: solid and learning give multiple choice", async () => {
  assert.equal((await setup({ random: 0.1 }).service.questionFor({ ...ASK, stage: "solid" }))?.type, "multiple-choice");
  assert.equal((await setup({ random: 0.1 }).service.questionFor(ASK))?.type, "multiple-choice");
});

test("with any shape, a learning leaf gets why or multiple choice by chance", async () => {
  const why = await setup({ random: 0.1 }).service.questionFor({ ...ASK, shapes: "any" });
  assert.deepEqual([why?.type, why?.question, why?.reveal, why?.options, why?.answer], ["why", "R1", "A1", [], -1]);
  assert.equal((await setup({ random: 0.9 }).service.questionFor({ ...ASK, shapes: "any" }))?.type, "multiple-choice");
});

test("with any shape, a solid leaf always gets a case", async () => {
  for (const random of [0.1, 0.9]) {
    const served = await setup({ random }).service.questionFor({ ...ASK, stage: "solid", shapes: "any" });
    assert.deepEqual([served?.type, served?.reveal], ["case", "A1"]);
  }
});

test("a reveal question is cached and counts uses like any other", async () => {
  const { state, service } = setup({ random: 0.1 });
  const ask = { ...ASK, shapes: "any" } as const;
  await service.questionFor(ask);
  assert.equal((await service.questionFor(ask))?.question, "R1");
  assert.equal(state.calls, 1);
  for (let i = 0; i < 5; i++) await service.used("ld-1");
  assert.equal((await service.questionFor(ask))?.question, "R2");
});

const only = (...names: string[]): QuestionTag => ({ mode: "replace", names });

test("a /q_ tag on a leaf narrows the types; a tag on the parent is inherited", async () => {
  assert.equal((await setup({ leafTag: only("why"), random: 0.9 }).service.questionFor({ ...ASK, shapes: "any" }))?.type, "why");
  assert.equal((await setup({ parentTag: only("multiple-choice"), random: 0.1 }).service.questionFor({ ...ASK, shapes: "any" }))?.type, "multiple-choice");
});

test("when the stage has no allowed type, the nearest stage that has one decides", async () => {
  // Learning leaf, only recall allowed: recall belongs to New, so the plain card.
  assert.equal(await setup({ leafTag: only("recall") }).service.questionFor({ ...ASK, shapes: "any" }), null);
  // New leaf, only case allowed: Solid is the only stage with a type.
  assert.equal((await setup({ leafTag: only("case") }).service.questionFor({ ...ASK, stage: "new", shapes: "any" }))?.type, "case");
});

test("two stages equally near: the earlier stage wins", async () => {
  // Learning leaf; recall (New) and case (Solid) both sit one stage away.
  assert.equal(await setup({ leafTag: only("recall", "case") }).service.questionFor({ ...ASK, shapes: "any" }), null);
});

test("the choice-only shape drops reveal types, then falls back to the plain card when nothing is left", async () => {
  assert.equal(await setup({ leafTag: only("case") }).service.questionFor({ ...ASK, stage: "solid" }), null);
  assert.equal((await setup({ leafTag: only("multiple-choice", "case") }).service.questionFor({ ...ASK, stage: "solid" }))?.type, "multiple-choice");
});

test("an unknown name in a tag is reported once and does not stop the rest of the tag", async () => {
  const warnings: string[] = [];
  const tag: QuestionTag = { mode: "replace", names: ["why", "bogus"] };
  const { service } = setup({ leafTag: tag, warnings });
  assert.equal((await service.questionFor({ ...ASK, shapes: "any" }))?.type, "why");
  await service.questionFor({ ...ASK, shapes: "any" });
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0]?.includes("bogus") && warnings[0].includes("ld-1"));
});

const PATIENT: CustomType = { name: "patient-case", shape: "reveal", stage: "solid", isDefault: false, instruction: "PATIENT-INSTRUCTION" };
const QUICK: CustomType = { name: "quick-check", shape: "choice", stage: "learning", isDefault: false, instruction: "QUICK-INSTRUCTION" };
const addTag = (...names: string[]): QuestionTag => ({ mode: "add", names });

test("a custom reveal type, named in a tag, serves a reveal card in its stage", async () => {
  const { service } = setup({ customs: [PATIENT], leafTag: only("patient-case") });
  const served = await service.questionFor({ ...ASK, stage: "solid", shapes: "any" });
  assert.deepEqual([served?.type, served?.question, served?.reveal, served?.options, served?.answer], ["patient-case", "P1", "PA1", [], -1]);
});

test("a custom choice type serves options, shuffled, and the answer index follows", async () => {
  const { service } = setup({ customs: [QUICK], leafTag: only("quick-check"), random: 0 });
  const served = await service.questionFor({ ...ASK, shapes: "any" });
  assert.equal(served?.type, "quick-check");
  assert.equal(served?.options.length, 3);
  assert.equal(served?.options[served.answer], "right");
  assert.notEqual(served?.options[0], "right");
});

test("a custom type with default on joins its stage's pool; with default off it stays out until tagged", async () => {
  // Learning pool with the custom type on: why, multiple-choice, quick-check; 0.9 picks the third.
  const on = setup({ customs: [{ ...QUICK, isDefault: true }], random: 0.9 });
  assert.equal((await on.service.questionFor({ ...ASK, shapes: "any" }))?.type, "quick-check");
  const off = setup({ customs: [QUICK], random: 0.9 });
  assert.equal((await off.service.questionFor({ ...ASK, shapes: "any" }))?.type, "multiple-choice");
  const added = setup({ customs: [QUICK], leafTag: addTag("quick-check"), random: 0.9 });
  assert.equal((await added.service.questionFor({ ...ASK, shapes: "any" }))?.type, "quick-check");
});

test("the choice-only shape serves a custom choice type but never a custom reveal type", async () => {
  const choice = setup({ customs: [QUICK], leafTag: only("quick-check") });
  assert.equal((await choice.service.questionFor(ASK))?.type, "quick-check");
  const reveal = setup({ customs: [PATIENT], leafTag: only("patient-case") });
  assert.equal(await reveal.service.questionFor({ ...ASK, stage: "solid" }), null);
});

test("editing a type's instruction replaces its stored question on the next ask", async () => {
  const { state, service } = setup({ customs: [PATIENT], leafTag: only("patient-case") });
  const ask = { ...ASK, stage: "solid", shapes: "any" } as const;
  assert.equal((await service.questionFor(ask))?.question, "P1");
  assert.equal((await service.questionFor(ask))?.question, "P1");
  state.customs = [{ ...PATIENT, instruction: "PATIENT-INSTRUCTION, now with labs" }];
  assert.equal((await service.questionFor(ask))?.question, "P2");
  assert.equal(state.calls, 2);
});

test("a deleted type drops its stored question: the leaf gets a new one of a type that exists", async () => {
  const { state, store, service } = setup({ customs: [PATIENT], leafTag: addTag("patient-case") });
  const ask = { ...ASK, stage: "solid", shapes: "any" } as const;
  state.customs = [PATIENT];
  await store.put({ leafId: "ld-1", type: "patient-case", bodyKey: "old", question: "stale", options: ["a"], answer: 0 });
  state.customs = [];
  const served = await service.questionFor(ask);
  assert.notEqual(served?.type, "patient-case");
  assert.notEqual(served?.question, "stale");
});

test("a tag naming a custom type is not unknown; a name nobody defined still is", async () => {
  const warnings: string[] = [];
  const { service } = setup({ customs: [QUICK], leafTag: { mode: "replace", names: ["quick-check", "ghost"] }, warnings });
  await service.questionFor({ ...ASK, shapes: "any" });
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0]?.includes("ghost"));
});
