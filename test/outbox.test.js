import assert from "node:assert/strict";
import { test } from "node:test";

import { Outbox } from "../public/outbox.js";

/** Storage that keeps the events in an array. A real device keeps them across reloads. */
function memoryStorage(initial = []) {
  return {
    saved: [...initial],
    async load() {
      return [...this.saved];
    },
    async save(events) {
      this.saved = [...events];
    },
  };
}

/** Ids e1, e2, ... and a clock that the test sets. */
function build({ storage = memoryStorage(), fetch = async () => ({ ok: true, status: 200, json: async () => ({ accepted: [] }) }) } = {}) {
  let counter = 0;
  const clock = { time: "2026-12-10T08:00:00.000Z" };
  const options = { storage, fetch, newId: () => `e${++counter}`, now: () => clock.time };
  return { storage, clock, open: () => Outbox.open(options) };
}

test("adding an event stores it with its own id and the time on the device, and counts it as unsynced", async () => {
  const { storage, open } = build();
  const outbox = await open();
  assert.equal(outbox.unsynced, 0);
  const event = await outbox.add({ type: "grade", treeId: "t1", leafId: "js-1", grade: "good" });
  const expected = { eventId: "e1", type: "grade", treeId: "t1", leafId: "js-1", grade: "good", reviewedAt: "2026-12-10T08:00:00.000Z" };
  assert.deepEqual(event, expected);
  assert.equal(outbox.unsynced, 1);
  assert.deepEqual(storage.saved, [expected]);
});

/** A fetch that records each request and answers with the given body. */
function answering(accepted, calls = []) {
  const fetch = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => ({ accepted }) };
  };
  return { fetch, calls };
}

test("sync posts the stored events to /api/sync and drops the ones the server accepted", async () => {
  const { fetch, calls } = answering(["e1"]);
  const { storage, open } = build({ fetch });
  const outbox = await open();
  const first = await outbox.add({ type: "grade", treeId: "t1", leafId: "js-1", grade: "good" });
  const second = await outbox.add({ type: "reset", treeId: "t1", leafId: "py-1" });
  await outbox.sync();
  assert.deepEqual(calls, [{ url: "/api/sync", method: "POST", headers: { "content-type": "application/json" }, body: { events: [first, second] } }]);
  assert.equal(outbox.unsynced, 1);
  assert.deepEqual(storage.saved, [second]);
});

test("an event added while the request runs stays in the outbox", async () => {
  let outbox;
  const fetch = async (url, init) => {
    await outbox.add({ type: "grade", treeId: "t1", leafId: "js-2", grade: "easy" });
    return { ok: true, status: 200, json: async () => ({ accepted: JSON.parse(init.body).events.map((event) => event.eventId) }) };
  };
  const { storage, open } = build({ fetch });
  outbox = await open();
  await outbox.add({ type: "grade", treeId: "t1", leafId: "js-1", grade: "good" });
  await outbox.sync();
  assert.equal(outbox.unsynced, 1);
  assert.deepEqual(storage.saved.map((event) => event.leafId), ["js-2"]);
});

test("a failed sync never throws, keeps every event and the next sync sends them again", async () => {
  const failures = [
    ["the network is down", async () => Promise.reject(new TypeError("offline")), "network"],
    ["the server answers 500", async () => ({ ok: false, status: 500, json: async () => ({ error: "boom" }) }), "server"],
    ["the answer is not a list of accepted ids", async () => ({ ok: true, status: 200, json: async () => ({ oops: true }) }), "bad-answer"],
    ["the answer is not JSON", async () => ({ ok: true, status: 200, json: async () => Promise.reject(new SyntaxError("not json")) }), "bad-answer"],
  ];
  for (const [name, failing, reason] of failures) {
    let attempt = failing;
    const calls = [];
    const fetch = (url, init) => {
      calls.push(JSON.parse(init.body).events.map((event) => event.eventId));
      return attempt(url, init);
    };
    const { storage, open } = build({ fetch });
    const outbox = await open();
    await outbox.add({ type: "grade", treeId: "t1", leafId: "js-1", grade: "good" });
    await outbox.add({ type: "grade", treeId: "t1", leafId: "py-1", grade: "again" });
    assert.deepEqual(await outbox.sync(), { ok: false, reason }, name);
    assert.equal(outbox.unsynced, 2, name);
    assert.equal(storage.saved.length, 2, name);
    attempt = async () => ({ ok: true, status: 200, json: async () => ({ accepted: ["e1", "e2"] }) });
    assert.deepEqual(await outbox.sync(), { ok: true }, name);
    assert.deepEqual(calls, [["e1", "e2"], ["e1", "e2"]], name);
    assert.equal(outbox.unsynced, 0, name);
    assert.deepEqual(storage.saved, [], name);
  }
});

test("events survive a reload and go out with the ones added after it", async () => {
  const { fetch, calls } = answering(["e1", "e2"]);
  const { storage, open } = build({ fetch });
  const before = await open();
  const first = await before.add({ type: "grade", treeId: "t1", leafId: "js-1", grade: "good" });
  const after = await open();
  assert.equal(after.unsynced, 1);
  const second = await after.add({ type: "unreset", treeId: "t1", leafId: "py-1" });
  assert.deepEqual(await after.sync(), { ok: true });
  assert.deepEqual(calls.map((call) => call.body.events), [[first, second]]);
  assert.equal(after.unsynced, 0);
  assert.deepEqual(storage.saved, []);
});

/** A fetch that holds each request until the test lets it go. */
function gated() {
  const calls = [];
  const fetch = (url, init) =>
    new Promise((resolve) => {
      const events = JSON.parse(init.body).events;
      calls.push({ ids: events.map((event) => event.eventId), release: () => resolve({ ok: true, status: 200, json: async () => ({ accepted: events.map((event) => event.eventId) }) }) });
    });
  return { fetch, calls };
}

/** Lets pending promise callbacks run. */
const settle = () => new Promise((done) => setTimeout(done, 0));

test("two syncs at once send one request and share its result", async () => {
  const { fetch, calls } = gated();
  const { open } = build({ fetch });
  const outbox = await open();
  await outbox.add({ type: "grade", treeId: "t1", leafId: "js-1", grade: "good" });
  const first = outbox.sync();
  const second = outbox.sync();
  await settle();
  assert.equal(calls.length, 1);
  calls[0].release();
  assert.deepEqual(await Promise.all([first, second]), [{ ok: true }, { ok: true }]);
  assert.equal(calls.length, 1);
  assert.equal(outbox.unsynced, 0);
});

test("a sync asked for during a request sends the events added meanwhile, in one more request", async () => {
  const { fetch, calls } = gated();
  const { open } = build({ fetch });
  const outbox = await open();
  await outbox.add({ type: "grade", treeId: "t1", leafId: "js-1", grade: "good" });
  const first = outbox.sync();
  await settle();
  await outbox.add({ type: "grade", treeId: "t1", leafId: "py-1", grade: "easy" });
  const second = outbox.sync();
  const third = outbox.sync();
  await settle();
  assert.equal(calls.length, 1);
  calls[0].release();
  await settle();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].ids, ["e2"]);
  calls[1].release();
  assert.deepEqual(await Promise.all([first, second, third]), [{ ok: true }, { ok: true }, { ok: true }]);
  assert.equal(calls.length, 2);
  assert.equal(outbox.unsynced, 0);
});

test("an expired login keeps every event and says so, so study never stops", async () => {
  const expired = [
    ["the server answers 401", { ok: false, status: 401, type: "basic" }],
    ["the server answers 403", { ok: false, status: 403, type: "basic" }],
    ["the login page redirects", { ok: false, status: 0, type: "opaqueredirect" }],
  ];
  for (const [name, response] of expired) {
    const redirects = [];
    const fetch = async (url, init) => {
      redirects.push(init.redirect);
      return { ...response, json: async () => Promise.reject(new SyntaxError("login page")) };
    };
    const { storage, open } = build({ fetch });
    const outbox = await open();
    await outbox.add({ type: "grade", treeId: "t1", leafId: "js-1", grade: "good" });
    assert.deepEqual(await outbox.sync(), { ok: false, reason: "login" }, name);
    assert.deepEqual(redirects, ["manual"], name);
    assert.equal(outbox.unsynced, 1, name);
    assert.equal(storage.saved.length, 1, name);
  }
});

test("a sync with nothing to send makes no request and still succeeds", async () => {
  const { fetch, calls } = answering([]);
  const { open } = build({ fetch });
  const outbox = await open();
  assert.deepEqual(await outbox.sync(), { ok: true });
  assert.equal(calls.length, 0);
});

test("pending lists the unsynced events, oldest first, as a copy", async () => {
  const { open } = build();
  const outbox = await open();
  const first = await outbox.add({ type: "grade", treeId: "t1", leafId: "js-1", grade: "good" });
  const second = await outbox.add({ type: "reset", treeId: "t1", leafId: "py-1" });
  assert.deepEqual(outbox.pending, [first, second]);
  outbox.pending.pop();
  assert.equal(outbox.unsynced, 2);
});

test("a grade keeps its asked flag, so the server can count the question use", async () => {
  const { fetch, calls } = answering(["e1", "e2"]);
  const { open } = build({ fetch });
  const outbox = await open();
  const asked = await outbox.add({ type: "grade", treeId: "t1", leafId: "js-1", grade: "good", asked: true });
  const plain = await outbox.add({ type: "grade", treeId: "t1", leafId: "py-1", grade: "good", asked: false });
  assert.equal(asked.asked, true);
  assert.equal(plain.asked, false);
  await outbox.sync();
  assert.deepEqual(calls[0].body.events.map((event) => event.asked), [true, false]);
});
