import assert from "node:assert/strict";
import { test } from "node:test";

import { ReviewSession } from "../public/review-session.js";

const leaf = (leafId, body = leafId, breadcrumb = []) => ({ leafId, body, breadcrumb, reason: "new" });

test("a session shows the first card with its answer hidden", () => {
  const session = new ReviewSession([leaf("a"), leaf("b")]);
  assert.equal(session.current()?.leafId, "a");
  assert.equal(session.revealed, false);
  assert.equal(session.remaining, 2);
});

test("reveal shows the answer without moving on", () => {
  const session = new ReviewSession([leaf("a"), leaf("b")]);
  session.reveal();
  assert.equal(session.revealed, true);
  assert.equal(session.current()?.leafId, "a");
});

test("grading moves to the next card and hides its answer", () => {
  const session = new ReviewSession([leaf("a"), leaf("b")]);
  session.reveal();
  const graded = session.grade("good");
  assert.deepEqual(graded, { leafId: "a", grade: "good" });
  assert.equal(session.current()?.leafId, "b");
  assert.equal(session.revealed, false);
  assert.equal(session.remaining, 1);
});

test("grading before the reveal is refused", () => {
  const session = new ReviewSession([leaf("a")]);
  assert.throws(() => session.grade("good"), /reveal/);
  assert.equal(session.remaining, 1);
});

test("the session ends with no current card", () => {
  const session = new ReviewSession([leaf("a")]);
  session.reveal();
  session.grade("easy");
  assert.equal(session.current(), null);
  assert.equal(session.remaining, 0);
});

test("the prompt is the nearest parent; the trail is the ancestors above it", () => {
  const nested = new ReviewSession([leaf("a", "SYN, SYN-ACK, ACK", ["Networking", "TCP"])]);
  assert.deepEqual(nested.question(), { trail: ["Networking"], prompt: "TCP" });
  const top = new ReviewSession([leaf("b", "Lonely leaf")]);
  assert.deepEqual(top.question(), { trail: [], prompt: "" });
});

/** Reveals and grades the current card; returns its id. */
function pass(session, grade) {
  session.reveal();
  return session.grade(grade).leafId;
}

const cards = (...ids) => ids.map((id) => leaf(id));

test("again returns the card after five other cards", () => {
  const session = new ReviewSession(cards("a", "b", "c", "d", "e", "f", "g", "h"));
  pass(session, "again");
  const order = [];
  while (session.current() !== null) order.push(pass(session, "good"));
  assert.deepEqual(order, ["b", "c", "d", "e", "f", "a", "g", "h"]);
});

test("again with fewer than five cards left sends the card to the end", () => {
  const session = new ReviewSession(cards("a", "b", "c"));
  pass(session, "again");
  const order = [];
  while (session.current() !== null) order.push(pass(session, "good"));
  assert.deepEqual(order, ["b", "c", "a"]);
});

test("an again card keeps coming back until it gets another grade", () => {
  const session = new ReviewSession(cards("a", "b"));
  pass(session, "again");
  pass(session, "good");
  assert.equal(session.current()?.leafId, "a");
  pass(session, "again");
  assert.equal(session.current()?.leafId, "a");
  pass(session, "good");
  assert.equal(session.current(), null);
});

test("hard on a new leaf's first grade keeps it in the session", () => {
  const session = new ReviewSession([{ ...leaf("a"), reason: "new" }, leaf("b")]);
  pass(session, "hard");
  assert.equal(session.current()?.leafId, "b");
  pass(session, "good");
  assert.equal(session.current()?.leafId, "a");
});

test("hard on a due leaf, or a second hard, does not repeat the card", () => {
  const due = new ReviewSession([{ ...leaf("a"), reason: "due" }]);
  pass(due, "hard");
  assert.equal(due.current(), null);
  const fresh = new ReviewSession([{ ...leaf("n"), reason: "new" }]);
  pass(fresh, "hard");
  pass(fresh, "hard");
  assert.equal(fresh.current(), null);
});

test("drop removes the current card without a grade and hides the next answer", () => {
  const session = new ReviewSession(cards("a", "b"));
  session.reveal();
  const dropped = session.drop();
  assert.equal(dropped?.leafId, "a");
  assert.equal(session.current()?.leafId, "b");
  assert.equal(session.revealed, false);
  assert.equal(session.remaining, 1);
});

test("a dropped card does not return, even after again on others", () => {
  const session = new ReviewSession(cards("a", "b", "c"));
  session.drop();
  pass(session, "again");
  const order = [];
  while (session.current() !== null) order.push(pass(session, "good"));
  assert.deepEqual(order, ["c", "b"]);
});

test("drop on an empty session returns null", () => {
  const session = new ReviewSession([]);
  assert.equal(session.drop(), null);
});

test("hide turns a revealed card back to its question side", () => {
  const session = new ReviewSession([{ leafId: "a", body: "A", breadcrumb: ["P"], stage: "new", reason: "new" }]);
  session.reveal();
  session.hide();
  assert.equal(session.revealed, false);
  assert.equal(session.remaining, 1);
});
