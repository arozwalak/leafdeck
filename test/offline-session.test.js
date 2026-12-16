import assert from "node:assert/strict";
import { test } from "node:test";

import { offlineCards } from "../public/offline-session.js";
import { ReviewSession } from "../public/review-session.js";

const question = { type: "true-false", question: "Is JavaScript single-threaded?", options: ["True", "False"], answer: 0 };
const batchLeaf = (leafId, extra = {}) => ({
  treeId: "t1",
  leafId,
  body: `Body of ${leafId}`,
  breadcrumb: ["JavaScript", "Runtime"],
  stage: "new",
  reason: "new",
  question,
  priming: null,
  explanation: null,
  ...extra,
});
const batch = (...leaves) => ({ generatedAt: "2026-12-10T08:00:00.000Z", leaves });
const pending = (leafId, type, grade) => ({ eventId: `e-${leafId}-${type}`, type, treeId: "t1", leafId, ...(grade === undefined ? {} : { grade }), reviewedAt: "2026-12-10T09:00:00.000Z" });

test("the stored batch becomes the cards of a review session, in batch order, with their quiz and texts", () => {
  const priming = { text: "Think about the event loop.", source: "app" };
  const explanation = { text: "One call stack runs at a time.", source: "yours" };
  const cards = offlineCards(batch(batchLeaf("js-1", { priming, explanation }), batchLeaf("py-1", { reason: "due", stage: "learning" })), []);
  assert.deepEqual(cards, [
    { treeId: "t1", leafId: "js-1", body: "Body of js-1", breadcrumb: ["JavaScript", "Runtime"], stage: "new", reason: "new", quiz: question, priming, explanation },
    { treeId: "t1", leafId: "py-1", body: "Body of py-1", breadcrumb: ["JavaScript", "Runtime"], stage: "learning", reason: "due", quiz: question, priming: null, explanation: null },
  ]);
  const session = new ReviewSession(cards);
  assert.equal(session.current()?.leafId, "js-1");
  assert.equal(session.remaining, 2);
});

test("a leaf that has an unsynced grade or start-over marker is not studied twice, except after Again", () => {
  const cards = offlineCards(
    batch(batchLeaf("done-good"), batchLeaf("done-easy"), batchLeaf("done-reset"), batchLeaf("done-again"), batchLeaf("untouched")),
    [pending("done-good", "grade", "good"), pending("done-easy", "grade", "easy"), pending("done-reset", "reset"), pending("done-again", "grade", "again")],
  );
  assert.deepEqual(cards.map((card) => card.leafId), ["done-again", "untouched"]);
});

test("only the latest unsynced event of a leaf decides: Again then Good removes it, Good then Again keeps it", () => {
  const cards = offlineCards(batch(batchLeaf("a"), batchLeaf("b")), [
    { ...pending("a", "grade", "again"), reviewedAt: "2026-12-10T09:00:00.000Z" },
    { ...pending("a", "grade", "good"), eventId: "e-a-2", reviewedAt: "2026-12-10T09:05:00.000Z" },
    { ...pending("b", "grade", "again"), eventId: "e-b-2", reviewedAt: "2026-12-10T09:05:00.000Z" },
    { ...pending("b", "grade", "good"), eventId: "e-b-1", reviewedAt: "2026-12-10T09:00:00.000Z" },
  ]);
  assert.deepEqual(cards.map((card) => card.leafId), ["b"]);
});

test("a leaf with no question becomes a plain card with no quiz", () => {
  const cards = offlineCards(batch(batchLeaf("plain", { question: null })), []);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].quiz, null);
  const session = new ReviewSession(cards);
  assert.equal(session.current()?.leafId, "plain");
});
