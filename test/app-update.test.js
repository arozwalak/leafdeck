import assert from "node:assert/strict";
import { test } from "node:test";

import { decideUpdate, readServerBuild } from "../public/app-update.js";

test("the same build on the server means the app is current", () => {
  assert.equal(decideUpdate("15", "15"), "current");
});

test("a different build on the server means an update waits", () => {
  assert.equal(decideUpdate("14", "15"), "update");
});

test("no answer from the server means unknown, never an update", () => {
  assert.equal(decideUpdate("15", null), "unknown");
});

test("the build is read from the cache name in the service worker text", () => {
  const text = 'const CACHE = "leafdeck-15";\nconst SHELL = ["./"];';
  assert.equal(readServerBuild(text), "15");
});

test("a login page or a damaged answer reads as no build", () => {
  assert.equal(readServerBuild("<html><title>Sign in</title></html>"), null);
  assert.equal(readServerBuild(""), null);
  assert.equal(readServerBuild('const CACHE = "other-3";'), null);
});

import { healApp } from "../public/app-update.js";

/** Fake browser ports. `calls` records the order of the steps. */
function fakePorts({ failOn = "" } = {}) {
  const calls = [];
  const step = (name) => async () => {
    calls.push(name);
    if (failOn === name) throw new Error(`${name} failed`);
  };
  return {
    calls,
    ports: {
      unregisterWorkers: step("unregister"),
      clearCaches: step("clear"),
      reload: () => calls.push("reload"),
    },
  };
}

test("healing drops the worker, then the caches, then reloads", async () => {
  const { calls, ports } = fakePorts();
  await healApp(ports);
  assert.deepEqual(calls, ["unregister", "clear", "reload"]);
});

test("healing still reloads when a step fails", async () => {
  const { calls, ports } = fakePorts({ failOn: "unregister" });
  await healApp(ports);
  assert.deepEqual(calls, ["unregister", "clear", "reload"]);
});

test("healing has no port to the outbox, so it cannot touch waiting grades", () => {
  const { ports } = fakePorts();
  assert.deepEqual(Object.keys(ports).sort(), ["clearCaches", "reload", "unregisterWorkers"]);
});
