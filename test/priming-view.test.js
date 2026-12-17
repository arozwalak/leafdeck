import assert from "node:assert/strict";
import { test } from "node:test";

import { answerExplanation, canFlag, cardStep, createPrimerLoad } from "../public/priming-view.js";

const APP = { text: "Context.", source: "app" };
const YOURS = { text: "My note.", source: "yours" };

/** A primer load in the state the app keeps it. */
const load = (over = {}) => ({ done: true, primer: { priming: null, explanation: null }, acknowledged: false, ...over });

test("a card waits for its primer, shows the primer screen when there is priming, else goes to the card", () => {
  assert.equal(cardStep(load({ done: false, primer: null })), "wait");
  assert.equal(cardStep(load({ primer: { priming: APP, explanation: APP } })), "primer");
  assert.equal(cardStep(load({ primer: { priming: YOURS, explanation: YOURS } })), "primer");
  assert.equal(cardStep(load({ primer: { priming: APP, explanation: APP }, acknowledged: true })), "card");
  assert.equal(cardStep(load()), "card");
  assert.equal(cardStep(load({ primer: { priming: null, explanation: YOURS } })), "card");
});

test("only the app's own text can be flagged", () => {
  assert.equal(canFlag(APP), true);
  assert.equal(canFlag(YOURS), false);
  assert.equal(canFlag(null), false);
});

test("the answer side shows the explanation unless the primer screen just showed it", () => {
  assert.deepEqual(answerExplanation(load({ primer: { priming: null, explanation: YOURS } })), YOURS);
  assert.deepEqual(answerExplanation(load({ primer: { priming: null, explanation: APP } })), APP);
  assert.equal(answerExplanation(load({ primer: { priming: APP, explanation: APP }, acknowledged: true })), null);
  assert.equal(answerExplanation(load()), null);
  assert.equal(answerExplanation(load({ done: false, primer: null })), null);
});

const reply = (body, ok = true) => async () => ({ ok, json: async () => body });

test("the loader asks /api/primer with the leaf, and holds the reply once it is done", async () => {
  const asked = [];
  const fetchFn = async (url, init) => (asked.push({ url, hasSignal: init?.signal instanceof AbortSignal }), { ok: true, json: async () => ({ priming: APP, explanation: APP }) });
  const primer = createPrimerLoad(fetchFn, "js tree", "ld-1", 8000);
  assert.equal(primer.done, false);
  assert.equal(cardStep(primer), "wait");
  await primer.promise;
  assert.equal(primer.done, true);
  assert.deepEqual(primer.primer, { priming: APP, explanation: APP, pictures: [] });
  assert.equal(primer.acknowledged, false);
  assert.deepEqual(asked, [{ url: "/api/primer?treeId=js+tree&leafId=ld-1", hasSignal: true }]);
});

test("any failure skips priming: server error, network error, timeout, a reply of the wrong shape", async () => {
  const bad = [
    reply({}, false),
    async () => Promise.reject(new TypeError("offline")),
    async () => Promise.reject(new DOMException("slow", "TimeoutError")),
    reply(null),
    reply({ priming: "text", explanation: { text: 5, source: "app" } }),
    reply({ priming: { text: "x", source: "someone" }, explanation: { text: "  ", source: "app" } }),
  ];
  for (const fetchFn of bad) {
    const primer = createPrimerLoad(fetchFn, "t", "l", 8000);
    await primer.promise;
    assert.equal(primer.done, true);
    assert.deepEqual(primer.primer, { priming: null, explanation: null, pictures: [] });
    assert.equal(cardStep(primer), "card");
  }
});

test("the primer carries the pictures of the leaf, and a bad list gives none", async () => {
  const links = [{ name: "a.png", url: "/api/picture/a.png", alt: "Scope" }];
  const ok = createPrimerLoad(async () => ({ ok: true, json: async () => ({ priming: null, explanation: null, pictures: links }) }), "t1", "l1", 1000);
  await ok.promise;
  assert.deepEqual(ok.primer?.pictures, links);
  const bad = createPrimerLoad(async () => ({ ok: true, json: async () => ({ priming: null, explanation: null, pictures: "no" }) }), "t1", "l1", 1000);
  await bad.promise;
  assert.deepEqual(bad.primer?.pictures, []);
  const failed = createPrimerLoad(async () => Promise.reject(new Error("offline")), "t1", "l1", 1000);
  await failed.promise;
  assert.deepEqual(failed.primer, { priming: null, explanation: null, pictures: [] });
});
