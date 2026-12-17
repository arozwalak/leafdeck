import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FileNoteSource } from "../src/adapters/files/file-note-source.ts";
import { FileVaultStore } from "../src/adapters/files/file-vault-store.ts";
import { MemorySettledStore } from "../src/adapters/memory/memory-settled-store.ts";
import { ApplyService, type ApplyItem } from "../src/core/apply-service.ts";
import type { ExplanationEditor } from "../src/ports/explanation-editor.ts";
import { NoteError, type NoteSource } from "../src/ports/note-source.ts";
import { VaultEditError, type TreeEditor } from "../src/ports/tree-editor.ts";

const NOTE = { noteId: "Notes/Decorators.md", title: "Decorators", text: "..." };
const notes: NoteSource = {
  async listNotes() {
    return [];
  },
  async readNote(noteId) {
    if (noteId !== NOTE.noteId) throw new NoteError("unknown", `no note "${noteId}"`);
    return NOTE;
  },
};

/** Editors that record each call, and fail on the bodies listed in `failOn`. */
function recorders(failOn: string[] = [], settled?: MemorySettledStore) {
  const calls: string[] = [];
  const added: Array<Parameters<TreeEditor["addLeaf"]>[0]> = [];
  const editor: TreeEditor = {
    async addLeaf(input) {
      if (failOn.includes(input.body)) throw new VaultEditError("conflict", "the file changed");
      calls.push(`add ${input.body}`);
      added.push(input);
      return { leafId: `ld-${calls.length}` };
    },
    async rewordLeaf(input) {
      calls.push(`reword ${input.leafId} ${input.body}`);
    },
    async stampIds() {
      return 0;
    },
  };
  const explanations: ExplanationEditor = {
    async setExplanation(input) {
      calls.push(`explain ${input.leafId} ${input.text}`);
    },
    async clearExplanation() {},
  };
  return { calls, added, service: new ApplyService({ notes, editor, explanations, ...(settled === undefined ? {} : { settled }) }) };
}

const ITEM: ApplyItem = { treeId: "py", parentId: "ld-py01", branches: ["Syntax"], body: "The at sign is sugar", explanation: "It means f = log(f).", replaceLeafId: null, proposalId: null };

test("an item is added with its branches, its explanation and the note title as source", async () => {
  const { added, service } = recorders();
  const results = await service.apply(NOTE.noteId, [ITEM]);
  assert.deepEqual(results, [{ ok: true, leafId: "ld-1", replaced: false }]);
  assert.deepEqual(added, [{ treeId: "py", parentId: "ld-py01", branches: ["Syntax"], body: "The at sign is sugar", explanation: "It means f = log(f).", source: "Decorators" }]);
});

test("an empty explanation is not written", async () => {
  const { added, service } = recorders();
  await service.apply(NOTE.noteId, [{ ...ITEM, explanation: "" }]);
  assert.equal("explanation" in (added[0] ?? {}), false);
});

test("a replace rewords the leaf and sets its explanation; the leaf keeps its id and gets no new source", async () => {
  const { calls, service } = recorders();
  const results = await service.apply(NOTE.noteId, [{ ...ITEM, replaceLeafId: "ld-js02" }]);
  assert.deepEqual(results, [{ ok: true, leafId: "ld-js02", replaced: true }]);
  assert.deepEqual(calls, ["reword ld-js02 The at sign is sugar", "explain ld-js02 It means f = log(f)."]);
});

test("a replace with no explanation leaves the old explanation alone", async () => {
  const { calls, service } = recorders();
  await service.apply(NOTE.noteId, [{ ...ITEM, replaceLeafId: "ld-js02", explanation: "" }]);
  assert.deepEqual(calls, ["reword ld-js02 The at sign is sugar"]);
});

test("a failed item is reported; the others are still applied, in order", async () => {
  const { calls, service } = recorders(["bad"]);
  const results = await service.apply(NOTE.noteId, [{ ...ITEM, body: "first" }, { ...ITEM, body: "bad" }, { ...ITEM, body: "third" }]);
  assert.deepEqual(results.map((result) => result.ok), [true, false, true]);
  assert.deepEqual(results[1], { ok: false, error: "the file changed" });
  assert.deepEqual(calls, ["add first", "add third"]);
});

test("an unknown note writes nothing", async () => {
  const { calls, service } = recorders();
  await assert.rejects(service.apply("Missing.md", [ITEM]), (error: unknown) => error instanceof NoteError && error.kind === "unknown");
  assert.deepEqual(calls, []);
});

test("on real files: a leaf lands under a new branch with its source, and a replace keeps the id", async () => {
  const root = await mkdtemp(join(tmpdir(), "leafdeck-apply-"));
  await mkdir(join(root, "Leafdeck"));
  await mkdir(join(root, "Notes"));
  await writeFile(join(root, "Notes", "Decorators.md"), "A decorator wraps a function.", "utf8");
  await writeFile(join(root, "Leafdeck", "py.md"), "- Python ^ld-py0001\n  - A decorator is a function ^ld-py0002\n", "utf8");
  const store = new FileVaultStore({ root: join(root, "Leafdeck") });
  const service = new ApplyService({ notes: new FileNoteSource({ root, skipFolders: [join(root, "Leafdeck")] }), editor: store, explanations: store });
  const results = await service.apply("Notes/Decorators.md", [
    { treeId: "py", parentId: "ld-py0001", branches: ["Wrappers"], body: "A decorator wraps a function", explanation: "", replaceLeafId: null, proposalId: null },
    { treeId: "py", parentId: null, branches: [], body: "A decorator takes a function and returns a wrapped one", explanation: "The at sign is sugar.", replaceLeafId: "ld-py0002", proposalId: null },
  ]);
  assert.deepEqual(results.map((result) => result.ok), [true, true]);
  const rows = (await store.readTree("py")).leaves;
  const wrappers = rows.find((row) => row.body === "Wrappers");
  const added = rows.find((row) => row.body === "A decorator wraps a function");
  assert.equal(added?.parentId, wrappers?.id);
  assert.equal(added?.source, "Decorators");
  const replaced = rows.find((row) => row.id === "ld-py0002");
  assert.equal(replaced?.body, "A decorator takes a function and returns a wrapped one");
  assert.equal(replaced?.explanation, "The at sign is sugar.");
  assert.ok((await readFile(join(root, "Leafdeck", "py.md"), "utf8")).includes("From [[Decorators]]"));
});

test("on real files: a replace keeps the pictures that the leaf already had", async () => {
  const root = await mkdtemp(join(tmpdir(), "leafdeck-apply-"));
  await mkdir(join(root, "Leafdeck"));
  await writeFile(join(root, "Notes.md"), "A decorator wraps a function.", "utf8");
  await writeFile(join(root, "Leafdeck", "py.md"), "- Python ^ld-py0001\n  - A decorator is a function ^ld-py0002\n    Old text.\n    ![[wrap.png|Wrapping]]\n", "utf8");
  const store = new FileVaultStore({ root: join(root, "Leafdeck") });
  const service = new ApplyService({ notes: new FileNoteSource({ root, skipFolders: [join(root, "Leafdeck")] }), editor: store, explanations: store });
  const results = await service.apply("Notes.md", [
    { treeId: "py", parentId: null, branches: [], body: "A decorator wraps a function", explanation: "New text.", replaceLeafId: "ld-py0002", proposalId: null },
  ]);
  assert.deepEqual(results.map((result) => result.ok), [true]);
  const replaced = (await store.readTree("py")).leaves.find((row) => row.id === "ld-py0002");
  assert.equal(replaced?.explanation, "New text.");
  assert.deepEqual(replaced?.pictures, [{ name: "wrap.png", alt: "Wrapping" }]);
});

test("applied items with a proposal id are recorded as settled; a failed item is not", async () => {
  const settled = new MemorySettledStore();
  const { service } = recorders(["bad"], settled);
  await service.apply(NOTE.noteId, [{ ...ITEM, body: "first", proposalId: "p1" }, { ...ITEM, body: "bad", proposalId: "p2" }, { ...ITEM, body: "no id", proposalId: null }]);
  assert.deepEqual([...(await settled.settledIds(NOTE.noteId))], ["p1"]);
});

