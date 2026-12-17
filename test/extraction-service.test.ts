import assert from "node:assert/strict";
import { test } from "node:test";

import { MemorySettledStore } from "../src/adapters/memory/memory-settled-store.ts";
import { ExtractionError, ExtractionService } from "../src/core/extraction-service.ts";
import { NoteError, type Note, type NoteSource } from "../src/ports/note-source.ts";
import type { PromptRequest, Provider } from "../src/ports/provider.ts";
import type { LeafRow, TreeSnapshot, VaultStore } from "../src/ports/vault-store.ts";

const JS_ROWS: LeafRow[] = [
  { id: "ld-js01", parentId: null, body: "Functions" },
  { id: "ld-js02", parentId: "ld-js01", body: "A closure keeps the scope where it was made" },
];
const PY_ROWS: LeafRow[] = [{ id: "ld-py01", parentId: null, body: "Decorators" }];

/** Two trees, so the service must pick between them. */
const vault: VaultStore = {
  async listTrees() {
    return [
      { treeId: "js", name: "JavaScript" },
      { treeId: "py", name: "Python" },
    ];
  },
  async readTree(treeId): Promise<TreeSnapshot> {
    if (treeId === "js") return { treeId, name: "JavaScript", leaves: JS_ROWS };
    if (treeId === "py") return { treeId, name: "Python", leaves: PY_ROWS };
    throw new Error(`unknown tree: ${treeId}`);
  },
};

const NOTE: Note = { noteId: "Projects/Decorators.md", title: "Decorators", text: "A decorator wraps a function. It runs code before and after the call." };
const notes: NoteSource = {
  async listNotes() {
    return [];
  },
  async readNote(noteId) {
    if (noteId !== NOTE.noteId) throw new NoteError("unknown", `no note "${noteId}"`);
    return NOTE;
  },
};

/** A provider that gives the canned replies in order and records each request. */
function replies(...texts: string[]) {
  const asked: PromptRequest[] = [];
  const provider: Provider = {
    async answer(request) {
      asked.push(request);
      return { text: texts[asked.length - 1] ?? "" };
    },
  };
  return { asked, provider };
}

function service(provider: Provider, maxNoteChars?: number, settled?: MemorySettledStore) {
  return new ExtractionService({ notes, vault, provider, ...(maxNoteChars === undefined ? {} : { maxNoteChars }), ...(settled === undefined ? {} : { settled }) });
}

const GOOD = {
  treeId: "py",
  parentId: "ld-py01",
  newBranches: [],
  body: "A decorator wraps a function",
  explanation: "It runs code before and after the call.",
  duplicateOf: null,
  contradicts: null,
};
const reply = (...items: unknown[]) => JSON.stringify({ proposals: items });

test("the prompt carries the note and every tree with its ids", async () => {
  const { asked, provider } = replies(reply());
  await service(provider).extract(NOTE.noteId);
  const prompt = asked[0]?.prompt ?? "";
  assert.ok(prompt.includes("Decorators"));
  assert.ok(prompt.includes("A decorator wraps a function."));
  assert.ok(prompt.includes("js") && prompt.includes("JavaScript"));
  assert.ok(prompt.includes("py") && prompt.includes("Python"));
  assert.ok(prompt.includes("[ld-js02]") && prompt.includes("A closure keeps the scope where it was made"));
  assert.match(prompt, /\n {2}- A closure/);
});

test("a good reply becomes proposals with the note and a stable id", async () => {
  const { provider } = replies(reply(GOOD));
  const result = await service(provider).extract(NOTE.noteId);
  assert.equal(result.noteId, NOTE.noteId);
  assert.equal(result.title, "Decorators");
  assert.equal(result.proposals.length, 1);
  assert.deepEqual({ ...result.proposals[0], proposalId: "x" }, { ...GOOD, parentIsLeaf: true, proposalId: "x" });
  assert.match(result.proposals[0]?.proposalId ?? "", /^[0-9a-f]{16}$/);
});

test("the proposal id is the same for the same note and fact, and differs for another fact", async () => {
  const first = await service(replies(reply(GOOD)).provider).extract(NOTE.noteId);
  const again = await service(replies(reply({ ...GOOD, explanation: "Other words." })).provider).extract(NOTE.noteId);
  const other = await service(replies(reply({ ...GOOD, body: "A decorator is a function" })).provider).extract(NOTE.noteId);
  assert.equal(first.proposals[0]?.proposalId, again.proposals[0]?.proposalId);
  assert.notEqual(first.proposals[0]?.proposalId, other.proposals[0]?.proposalId);
});

test("a reply inside a code fence is read", async () => {
  const { provider } = replies("```json\n" + reply(GOOD) + "\n```");
  assert.equal((await service(provider).extract(NOTE.noteId)).proposals.length, 1);
});

test("a proposal with a new branch and no parent is kept", async () => {
  const { provider } = replies(reply({ ...GOOD, parentId: null, newBranches: ["Wrappers", "Decorators"] }));
  const [proposal] = (await service(provider).extract(NOTE.noteId)).proposals;
  assert.equal(proposal?.parentId, null);
  assert.deepEqual(proposal?.newBranches, ["Wrappers", "Decorators"]);
});

test("a duplicate or a contradiction names a leaf of the same tree", async () => {
  const dup = { ...GOOD, treeId: "js", parentId: "ld-js01", body: "A closure keeps its scope", duplicateOf: "ld-js02" };
  const clash = { ...GOOD, treeId: "js", parentId: "ld-js01", body: "A closure forgets its scope", contradicts: "ld-js02" };
  const { proposals } = await service(replies(reply(dup, clash)).provider).extract(NOTE.noteId);
  assert.equal(proposals[0]?.duplicateOf, "ld-js02");
  assert.equal(proposals[1]?.contradicts, "ld-js02");
});

test("a reference to a leaf that does not exist in that tree becomes null; the proposal stays", async () => {
  const { proposals } = await service(replies(reply({ ...GOOD, duplicateOf: "ld-js02", contradicts: "ld-zzz" })).provider).extract(NOTE.noteId);
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0]?.duplicateOf, null);
  assert.equal(proposals[0]?.contradicts, null);
});

test("a missing explanation becomes an empty one", async () => {
  const { explanation: _gone, ...bare } = GOOD;
  const { proposals } = await service(replies(reply(bare)).provider).extract(NOTE.noteId);
  assert.equal(proposals[0]?.explanation, "");
});

test("bad items are dropped and counted; good ones stay", async () => {
  const bad = [
    { ...GOOD, treeId: "nope" },
    { ...GOOD, parentId: "ld-js01" },
    { ...GOOD, body: "" },
    { ...GOOD, body: "two\nlines" },
    { ...GOOD, body: "ends with an id ^ld-abc123" },
    { ...GOOD, body: "x".repeat(501) },
    { ...GOOD, newBranches: "Wrappers" },
    { ...GOOD, newBranches: ["ok", ""] },
    "not an object",
  ];
  const result = await service(replies(reply(GOOD, ...bad)).provider).extract(NOTE.noteId);
  assert.equal(result.proposals.length, 1);
  assert.equal(result.dropped, bad.length);
});

test("a reply that is not the wanted shape is asked again once, with the reason", async () => {
  const { asked, provider } = replies("Sure! Here are the facts.", reply(GOOD));
  const result = await service(provider).extract(NOTE.noteId);
  assert.equal(result.proposals.length, 1);
  assert.equal(asked.length, 2);
  assert.ok(asked[1]?.prompt.includes("rejected"));
});

test("a second bad reply is a model error", async () => {
  const { provider } = replies("no", '{"facts":[]}');
  await assert.rejects(service(provider).extract(NOTE.noteId), (error: unknown) => error instanceof ExtractionError && error.kind === "model");
});

test("a provider that throws is a model error", async () => {
  const provider: Provider = {
    async answer() {
      throw new Error("down");
    },
  };
  await assert.rejects(service(provider).extract(NOTE.noteId), (error: unknown) => error instanceof ExtractionError && error.kind === "model");
});

test("a note longer than the limit is cut, and the result says so", async () => {
  const { asked, provider } = replies(reply());
  const result = await service(provider, 20).extract(NOTE.noteId);
  assert.equal(result.truncated, true);
  assert.ok(asked[0]?.prompt.includes(NOTE.text.slice(0, 20)));
  assert.ok(!asked[0]?.prompt.includes(NOTE.text.slice(0, 40)));
  assert.equal((await service(replies(reply()).provider).extract(NOTE.noteId)).truncated, false);
});

test("an unknown note is not sent to the model", async () => {
  const { asked, provider } = replies(reply());
  await assert.rejects(service(provider).extract("Missing.md"), (error: unknown) => error instanceof NoteError && error.kind === "unknown");
  assert.equal(asked.length, 0);
});

test("a proposal says when its parent is a leaf: adding under it would turn the leaf into a branch", async () => {
  const under = (parentId: string | null, treeId = "js") => ({ ...GOOD, treeId, parentId });
  const { proposals } = await service(replies(reply(under("ld-js02"), under("ld-js01"), under(null))).provider).extract(NOTE.noteId);
  assert.deepEqual(
    proposals.map((proposal) => proposal.parentIsLeaf),
    [true, false, false],
  );
});

const OTHER = { ...GOOD, body: "functools.wraps keeps the name" };

test("settled proposals of the note are left out and counted; the rest stay", async () => {
  const settled = new MemorySettledStore();
  const first = await service(replies(reply(GOOD, OTHER)).provider, undefined, settled).extract(NOTE.noteId);
  await settled.settle(NOTE.noteId, [first.proposals[0]?.proposalId ?? ""], "applied");
  const again = await service(replies(reply(GOOD, OTHER)).provider, undefined, settled).extract(NOTE.noteId);
  assert.deepEqual(again.proposals.map((proposal) => proposal.body), [OTHER.body]);
  assert.equal(again.hidden, 1);
  assert.equal(first.hidden, 0);
});

test("reject records the ids, so the next extraction hides them", async () => {
  const settled = new MemorySettledStore();
  const svc = service(replies(reply(GOOD), reply(GOOD)).provider, undefined, settled);
  const first = await svc.extract(NOTE.noteId);
  await svc.reject(NOTE.noteId, first.proposals.map((proposal) => proposal.proposalId));
  assert.deepEqual([...(await settled.settledIds(NOTE.noteId))], first.proposals.map((proposal) => proposal.proposalId));
  assert.equal((await svc.extract(NOTE.noteId)).proposals.length, 0);
});

test("without a settled store nothing is hidden, and reject does nothing", async () => {
  const svc = service(replies(reply(GOOD)).provider);
  await svc.reject(NOTE.noteId, ["x"]);
  const result = await svc.extract(NOTE.noteId);
  assert.equal(result.proposals.length, 1);
  assert.equal(result.hidden, 0);
});

