import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, readdir } from "node:fs/promises";

const read = (name) => readFile(new URL(`../public/${name}`, import.meta.url), "utf8");

test("the build label, the cache name and the shell list agree", async () => {
  const build = /const BUILD = "(\d+)"/.exec(await read("app.js"))?.[1];
  const sw = await read("sw.js");
  const cache = /const CACHE = "leafdeck-(\d+)"/.exec(sw)?.[1];
  assert.equal(build, "16");
  assert.equal(cache, build, "bump BUILD in app.js and the cache name in sw.js together");
  const shell = [...(/const SHELL = \[([^\]]*)\]/.exec(sw)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  for (const file of (await readdir(new URL("../public/", import.meta.url))).filter((name) => name.endsWith(".js") && name !== "sw.js")) {
    assert.ok(shell.includes(file), `${file} is missing from the SHELL list in sw.js`);
  }
});

test("the service worker lets a no-store request pass, so the update check sees the network", async () => {
  const sw = await readFile(new URL("../public/sw.js", import.meta.url), "utf8");
  assert.match(sw, /event\.request\.cache === "no-store"\) return;/);
});
