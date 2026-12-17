import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FileVaultStore } from "../src/adapters/files/file-vault-store.ts";
import { MemoryPrimingStore } from "../src/adapters/memory/memory-priming-store.ts";
import { MemoryReviewLog } from "../src/adapters/memory/memory-review-log.ts";
import { PrimingService } from "../src/core/priming-service.ts";
import { MemorySettingsStore } from "../src/adapters/memory/memory-settings-store.ts";
import { fixedSettings, StoredSettingsSource, type SettingsView } from "../src/core/settings-source.ts";
import type { PrimingWriter } from "../src/ports/priming-writer.ts";
import type { FlaggedText } from "../src/ports/priming-store.ts";

const TREE = `# Tree

- JavaScript ^ld-aaaaaa
  - const is fixed ^ld-bbbbbb
  - let is mutable ^ld-cccccc
`;

interface Options {
  tree?: string;
  config?: { enabled: boolean; days: number };
  settings?: SettingsView<"priming">;
  quietMs?: number;
  write?: (call: number) => string | Error;
  errors?: string[];
}

async function setup(options: Options = {}) {
  const root = await mkdtemp(join(tmpdir(), "leafdeck-prime-"));
  const file = join(root, "t.md");
  await writeFile(file, options.tree ?? TREE, "utf8");
  const vault = new FileVaultStore({ root, quietMs: options.quietMs ?? 0 });
  const store = new MemoryPrimingStore();
  const log = new MemoryReviewLog();
  const calls: Array<{ trail: readonly string[]; body: string; avoid: readonly FlaggedText[] }> = [];
  const writer: PrimingWriter = {
    async write(input) {
      calls.push(input);
      const made = options.write?.(calls.length) ?? `Written text ${calls.length}.`;
      if (made instanceof Error) throw made;
      return made;
    },
  };
  const now = { value: new Date("2026-12-15T12:00:00.000Z") };
  const service = new PrimingService({ vault, editor: vault, store, log, writer, settings: options.settings ?? fixedSettings({ priming: options.config ?? { enabled: true, days: 7 } }), now: () => now.value, onError: (message) => void options.errors?.push(message) });
  return { service, store, log, calls, vault, now, read: () => readFile(file, "utf8"), file };
}

const ASK = { treeId: "t", leafId: "ld-bbbbbb" } as const;

test("a leaf with no explanation gets the model's text, written into the note under the bullet", async () => {
  const { service, calls, store, read } = await setup({ write: () => "A const binding is fixed.\nObjects can still change." });
  assert.deepEqual(await service.primingFor(ASK), { text: "A const binding is fixed.\nObjects can still change.", source: "app" });
  assert.deepEqual(calls.map((c) => [c.trail, c.body, c.avoid]), [[["JavaScript"], "const is fixed", []]]);
  assert.ok((await read()).includes("  - const is fixed ^ld-bbbbbb\n    A const binding is fixed.\n    Objects can still change.\n"));
  assert.notEqual(await store.written("ld-bbbbbb"), null);
});

function good(leafId: string, reviewedAt = "2026-12-01T10:00:00.000Z") {
  return { treeId: "t", leafId, grade: "good" as const, reviewedAt };
}

test("no priming, and no model call, when the rules say no: graded leaf, kill switch, branch, start over counts", async () => {
  const graded = await setup();
  await graded.log.append([good("ld-bbbbbb")]);
  assert.equal(await graded.service.primingFor(ASK), null);
  assert.equal(graded.calls.length, 0);

  const killed = await setup({ config: { enabled: false, days: 7 } });
  assert.equal(await killed.service.primingFor(ASK), null);
  assert.equal(killed.calls.length, 0);

  const branch = await setup();
  assert.equal(await branch.service.primingFor({ treeId: "t", leafId: "ld-aaaaaa" }), null);
  assert.equal(branch.calls.length, 0);

  const reset = await setup();
  await reset.log.append([good("ld-bbbbbb"), { treeId: "t", leafId: "ld-bbbbbb", marker: "reset", reviewedAt: "2026-12-02T10:00:00.000Z" }]);
  assert.notEqual(await reset.service.primingFor(ASK), null, "after Start over the leaf is new again");
});

test("an unknown leaf has no priming", async () => {
  const { service, calls } = await setup();
  assert.equal(await service.primingFor({ treeId: "t", leafId: "ld-404" }), null);
  assert.equal(calls.length, 0);
});

const WITH_OWN = TREE.replace("  - const is fixed ^ld-bbbbbb\n", "  - const is fixed ^ld-bbbbbb\n    My own note on const.\n");

test("the user's own explanation is served as theirs: no model call, no write, no ownership record", async () => {
  const { service, calls, store, read } = await setup({ tree: WITH_OWN });
  assert.deepEqual(await service.primingFor(ASK), { text: "My own note on const.", source: "yours" });
  assert.equal(calls.length, 0);
  assert.equal(await read(), WITH_OWN);
  assert.equal(await store.written("ld-bbbbbb"), null);
});

test("the app's own earlier text is served again without a model call; once the user edits it, it is theirs", async () => {
  const { service, calls, read, file } = await setup();
  await service.primingFor(ASK);
  assert.deepEqual(await service.primingFor(ASK), { text: "Written text 1.", source: "app" });
  assert.equal(calls.length, 1);
  await writeFile(file, (await read()).replace("Written text 1.", "Written text 1, and my correction."), "utf8");
  const after = await read();
  assert.deepEqual(await service.primingFor(ASK), { text: "Written text 1, and my correction.", source: "yours" });
  assert.equal(calls.length, 1);
  assert.equal(await read(), after, "the app never touches the edited text");
});

test("a reworded leaf makes the app's text stale: the answer side hides it, the next priming writes a new one over it", async () => {
  const { service, calls, vault, read } = await setup();
  await service.primingFor(ASK);
  assert.deepEqual(await service.explanationFor(ASK), { text: "Written text 1.", source: "app" });
  await vault.rewordLeaf({ treeId: "t", leafId: "ld-bbbbbb", body: "const bindings are fixed" });
  assert.equal(await service.explanationFor(ASK), null);
  assert.deepEqual(await service.primingFor(ASK), { text: "Written text 2.", source: "app" });
  assert.equal(calls[1]?.body, "const bindings are fixed");
  const file = await read();
  assert.ok(file.includes("  - const bindings are fixed ^ld-bbbbbb\n    Written text 2.\n  - let is mutable"));
  assert.ok(!file.includes("Written text 1."));
  assert.deepEqual(await service.explanationFor(ASK), { text: "Written text 2.", source: "app" });
});

test("explanationFor: the user's text, nothing for a leaf with none", async () => {
  const own = await setup({ tree: WITH_OWN });
  assert.deepEqual(await own.service.explanationFor(ASK), { text: "My own note on const.", source: "yours" });
  const none = await setup();
  assert.equal(await none.service.explanationFor(ASK), null);
  assert.equal(await none.service.explanationFor({ treeId: "t", leafId: "ld-404" }), null);
  assert.equal(none.calls.length, 0);
});

test("a failure skips priming and leaves no trace: model error, file changed moments ago, unusable reply", async () => {
  const down = await setup({ write: () => new Error("model down"), errors: [] });
  assert.equal(await down.service.primingFor(ASK), null);
  assert.equal(await down.read(), TREE);
  assert.equal(await down.store.written("ld-bbbbbb"), null);

  const errors: string[] = [];
  const busy = await setup({ quietMs: 30_000, errors });
  assert.equal(await busy.service.primingFor(ASK), null);
  assert.equal(await busy.read(), TREE);
  assert.equal(await busy.store.written("ld-bbbbbb"), null);
  assert.equal(errors.length, 1);
  assert.match(errors[0] ?? "", /ld-bbbbbb/);

  const blank = await setup({ write: () => "   ", errors: [] });
  assert.equal(await blank.service.primingFor(ASK), null);
  assert.equal(await blank.read(), TREE);
});

test("model text is cleaned into plain lines: list markers, fences and block ids never reach the note", async () => {
  const messy = "- First point.\n2. Second point.\n\n```js\n* Third point ^ld-evil\n---\r\n";
  const { service, calls, read } = await setup({ write: () => messy });
  assert.deepEqual(await service.primingFor(ASK), { text: "First point.\nSecond point.\nThird point", source: "app" });
  assert.ok((await read()).includes("  - const is fixed ^ld-bbbbbb\n    First point.\n    Second point.\n    Third point\n"));
  assert.deepEqual(await service.primingFor(ASK), { text: "First point.\nSecond point.\nThird point", source: "app" });
  assert.equal(calls.length, 1, "the cleaned text matches the fingerprint, so it counts as the app's");
});

test("flag deletes the app's text, keeps it with the reason, and the next text is written knowing it", async () => {
  const { service, calls, store, read } = await setup();
  await service.primingFor(ASK);
  assert.equal(await service.flag({ ...ASK, reason: "  too   vague \n" }), true);
  assert.equal(await read(), TREE);
  assert.equal(await store.written("ld-bbbbbb"), null);
  assert.deepEqual(await store.flagged("ld-bbbbbb"), [{ text: "Written text 1.", reason: "too vague" }]);
  assert.deepEqual(await service.primingFor(ASK), { text: "Written text 2.", source: "app" });
  assert.deepEqual(calls[1]?.avoid, [{ text: "Written text 1.", reason: "too vague" }]);
});

test("flag never touches the user's own text, an edited app text, or a leaf with no text", async () => {
  const own = await setup({ tree: WITH_OWN });
  assert.equal(await own.service.flag({ ...ASK, reason: "" }), false);
  assert.equal(await own.read(), WITH_OWN);

  const edited = await setup();
  await edited.service.primingFor(ASK);
  await writeFile(edited.file, (await edited.read()).replace("Written text 1.", "Edited by me."), "utf8");
  const before = await edited.read();
  assert.equal(await edited.service.flag({ ...ASK, reason: "" }), false);
  assert.equal(await edited.read(), before);
  assert.deepEqual(await edited.store.flagged("ld-bbbbbb"), []);

  const none = await setup();
  assert.equal(await none.service.flag({ ...ASK, reason: "" }), false);
  assert.equal(await none.service.flag({ treeId: "t", leafId: "ld-404", reason: "" }), false);
});

test("shown records the showing: no priming again within the gap, again after it; a priming never shown does not count", async () => {
  const { service, now, log } = await setup();
  assert.notEqual(await service.primingFor(ASK), null);
  assert.notEqual(await service.primingFor(ASK), null, "built but not shown: still due");
  await service.shown(ASK.leafId);
  assert.equal(await service.primingFor(ASK), null);
  await log.append([{ treeId: "t", leafId: "ld-bbbbbb", grade: "again", reviewedAt: "2026-12-16T10:00:00.000Z" }]);
  now.value = new Date("2026-12-21T12:00:00.000Z");
  assert.equal(await service.primingFor(ASK), null, "6 days");
  now.value = new Date("2026-12-22T12:00:00.000Z");
  assert.notEqual(await service.primingFor(ASK), null, "7 days, latest grade is again");
});

test("two requests at once make one model call and one write", async () => {
  const { service, calls, read } = await setup();
  const [a, b] = await Promise.all([service.primingFor(ASK), service.primingFor(ASK)]);
  assert.deepEqual(a, b);
  assert.equal(calls.length, 1);
  assert.equal((await read()).split("Written text 1.").length, 2);
});

test("live: the kill switch and the gap are read on each call, so a saved change needs no restart", async () => {
  const settings = new MemorySettingsStore();
  await settings.apply({ set: { primingEnabled: false }, remove: [] });
  const { service, calls } = await setup({ settings: new StoredSettingsSource(settings, {}) });
  assert.equal(await service.primingFor(ASK), null, "switched off");
  assert.equal(calls.length, 0);
  await settings.apply({ set: { primingEnabled: true }, remove: [] });
  assert.notEqual(await service.primingFor(ASK), null, "switched on again, same service");
  assert.equal(calls.length, 1);
});
