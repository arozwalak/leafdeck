import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FileQuestionTypeSource, type TypesFs } from "../src/adapters/files/file-question-type-source.ts";

const note = (name: string) => `## ${name}\n- shape: reveal\n- stage: new\n\nAsk.\n`;

/** A fake disk: one file with a text and a modified time, and switches for failures. */
function fakeDisk(first: string) {
  const state = { text: first, mtimeMs: 1, reads: 0, mode: "ok" as "ok" | "missing" | "broken" | "hang" };
  const fs: TypesFs = {
    async stat() {
      if (state.mode === "missing") throw Object.assign(new Error("no such file"), { code: "ENOENT" });
      if (state.mode === "hang") return new Promise(() => undefined);
      return { mtimeMs: state.mtimeMs };
    },
    async readFile() {
      state.reads += 1;
      if (state.mode === "broken") throw new Error("EACCES");
      return state.text;
    },
  };
  return { state, fs };
}

function build(first: string, timeoutMs = 50) {
  const disk = fakeDisk(first);
  const warnings: string[] = [];
  const source = new FileQuestionTypeSource({ path: "/x/types.md", fs: disk.fs, timeoutMs, warn: (m) => warnings.push(m) });
  return { ...disk, source, warnings };
}

test("a missing note gives no types and no warning", async () => {
  const { state, source, warnings } = build(note("A"));
  state.mode = "missing";
  assert.deepEqual(await source.load(), []);
  assert.deepEqual(warnings, []);
});

test("the note is parsed once per modified time; an edit shows on the next load", async () => {
  const { state, source } = build(note("First"));
  assert.deepEqual((await source.load()).map((t) => t.name), ["first"]);
  await source.load();
  assert.equal(state.reads, 1);
  state.text = note("Second");
  state.mtimeMs = 2;
  assert.deepEqual((await source.load()).map((t) => t.name), ["second"]);
  assert.equal(state.reads, 2);
});

test("problems in the note are warned once per parse, and the good sections still load", async () => {
  const { source, warnings } = build(`${note("Fine")}\n## Why\n- shape: reveal\n- stage: new\n\nAsk.\n`);
  assert.deepEqual((await source.load()).map((t) => t.name), ["fine"]);
  await source.load();
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0]?.includes("built-in"));
});

test("a failed read keeps the last good copy and warns once", async () => {
  const { state, source, warnings } = build(note("Kept"));
  await source.load();
  state.mtimeMs = 2;
  state.mode = "broken";
  assert.deepEqual((await source.load()).map((t) => t.name), ["kept"]);
  await source.load();
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0]?.includes("last good copy"));
});

test("a hung read counts as failed after the timeout: last good copy, or built-ins only when there was none", async () => {
  const fresh = build(note("A"), 20);
  fresh.state.mode = "hang";
  const started = Date.now();
  assert.deepEqual(await fresh.source.load(), []);
  assert.ok(Date.now() - started < 1000);
  assert.equal(fresh.warnings.length, 1);

  const kept = build(note("Kept"), 20);
  await kept.source.load();
  kept.state.mode = "hang";
  assert.deepEqual((await kept.source.load()).map((t) => t.name), ["kept"]);
});

test("a real missing file is not an error", async () => {
  const dir = await mkdtemp(join(tmpdir(), "leafdeck-types-"));
  const warnings: string[] = [];
  const source = new FileQuestionTypeSource({ path: join(dir, "_config", "question-types.md"), warn: (m) => warnings.push(m) });
  assert.deepEqual(await source.load(), []);
  assert.deepEqual(warnings, []);
});
