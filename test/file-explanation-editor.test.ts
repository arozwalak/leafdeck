import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FileVaultStore, type FileVaultStoreOptions } from "../src/adapters/files/file-vault-store.ts";
import { VaultEditError } from "../src/ports/tree-editor.ts";

const TREE = `# Tree

- JavaScript ^ld-aaaaaa
  - const is fixed /y_high ^ld-bbbbbb
`;

async function withVault(fn: (ctx: { root: string; make: (extra?: Partial<FileVaultStoreOptions>) => FileVaultStore }) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "leafdeck-expl-"));
  await writeFile(join(root, "t.md"), TREE, "utf8");
  await fn({ root, make: (extra) => new FileVaultStore({ root, quietMs: 0, ...extra }) });
}

test("setExplanation writes plain lines the reader then shows; clearExplanation takes them away", async () => {
  await withVault(async ({ root, make }) => {
    const store = make();
    await store.setExplanation({ treeId: "t", leafId: "ld-bbbbbb", text: "A const binding cannot be reassigned.\nObjects stay mutable." });
    assert.ok((await readFile(join(root, "t.md"), "utf8")).includes("  - const is fixed /y_high ^ld-bbbbbb\n    A const binding cannot be reassigned.\n    Objects stay mutable.\n"));
    const leaf = (await store.readTree("t")).leaves.find((row) => row.id === "ld-bbbbbb");
    assert.equal(leaf?.explanation, "A const binding cannot be reassigned.\nObjects stay mutable.");
    assert.equal(leaf?.body, "const is fixed");
    await store.clearExplanation({ treeId: "t", leafId: "ld-bbbbbb" });
    assert.equal(await readFile(join(root, "t.md"), "utf8"), TREE);
  });
});

test("setExplanation refuses a file that changed moments ago; clearExplanation does not wait", async () => {
  await withVault(async ({ root, make }) => {
    const store = make({ quietMs: 30_000 });
    await assert.rejects(store.setExplanation({ treeId: "t", leafId: "ld-bbbbbb", text: "x" }), (e: unknown) => e instanceof VaultEditError && e.kind === "conflict");
    assert.equal(await readFile(join(root, "t.md"), "utf8"), TREE);
    const old = new Date(Date.now() - 120_000);
    await utimes(join(root, "t.md"), old, old);
    await store.setExplanation({ treeId: "t", leafId: "ld-bbbbbb", text: "Quiet now." });
    // The app's own write is fresh, yet a Flag must still work at once.
    await store.clearExplanation({ treeId: "t", leafId: "ld-bbbbbb" });
    assert.equal(await readFile(join(root, "t.md"), "utf8"), TREE);
  });
});

test("explanation writes keep the safe-write rules: conflict on a change mid-edit, unknown tree and leaf", async () => {
  await withVault(async ({ root, make }) => {
    const racing = make({ beforeCommit: async () => void (await writeFile(join(root, "t.md"), `${TREE}- Typed meanwhile\n`, "utf8")) });
    await assert.rejects(racing.setExplanation({ treeId: "t", leafId: "ld-bbbbbb", text: "x" }), (e: unknown) => e instanceof VaultEditError && e.kind === "conflict");
    assert.equal(await readFile(join(root, "t.md"), "utf8"), `${TREE}- Typed meanwhile\n`);
    const store = make();
    await assert.rejects(store.setExplanation({ treeId: "nope", leafId: "ld-bbbbbb", text: "x" }), (e: unknown) => e instanceof VaultEditError && e.kind === "unknown");
    await assert.rejects(store.clearExplanation({ treeId: "t", leafId: "ld-404" }), (e: unknown) => e instanceof VaultEditError && e.kind === "unknown");
    await assert.rejects(store.setExplanation({ treeId: "t", leafId: "ld-bbbbbb", text: "- bullet" }), (e: unknown) => e instanceof VaultEditError && e.kind === "invalid");
  });
});
