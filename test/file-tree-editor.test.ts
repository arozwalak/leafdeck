import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readdir, readFile, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FileVaultStore, type FileVaultStoreOptions } from "../src/adapters/files/file-vault-store.ts";
import { VaultEditError } from "../src/ports/tree-editor.ts";

const TREE = `# Tree

- Root ^ld-aaaaaa
  - Leaf /d_2 ^ld-bbbbbb
`;

async function withVault(fn: (ctx: { root: string; make: (extra?: Partial<FileVaultStoreOptions>) => FileVaultStore }) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "leafdeck-edit-"));
  await writeFile(join(root, "t.md"), TREE, "utf8");
  await fn({ root, make: (extra) => new FileVaultStore({ root, ...extra }) });
}

test("addLeaf writes a new bullet that readTree then shows under its parent", async () => {
  await withVault(async ({ root, make }) => {
    const store = make();
    const { leafId } = await store.addLeaf({ treeId: "t", parentId: "ld-aaaaaa", body: "Zażółć gęślą jaźń" });
    assert.match(leafId, /^ld-[0-9a-f]{6}$/);
    const tree = await store.readTree("t");
    const row = tree.leaves.find((leaf) => leaf.id === leafId);
    assert.deepEqual(row, { id: leafId, parentId: "ld-aaaaaa", body: "Zażółć gęślą jaźń" });
    assert.ok((await readFile(join(root, "t.md"), "utf8")).includes(`  - Zażółć gęślą jaźń ^${leafId}\n`));
  });
});

test("rewordLeaf changes the text and keeps the id and tags", async () => {
  await withVault(async ({ make }) => {
    const store = make();
    await store.rewordLeaf({ treeId: "t", leafId: "ld-bbbbbb", body: "New wording" });
    const row = (await store.readTree("t")).leaves.find((leaf) => leaf.id === "ld-bbbbbb");
    assert.deepEqual(row, { id: "ld-bbbbbb", parentId: "ld-aaaaaa", body: "New wording", difficulty: 2 });
  });
});

test("an edit leaves no temporary file in the vault folder", async () => {
  await withVault(async ({ root, make }) => {
    await make().addLeaf({ treeId: "t", parentId: null, body: "Another root" });
    assert.deepEqual(await readdir(root), ["t.md"]);
  });
});

test("unknown tree and unknown leaf fail with kind unknown", async () => {
  await withVault(async ({ make }) => {
    const store = make();
    const unknown = (e: unknown) => e instanceof VaultEditError && e.kind === "unknown";
    await assert.rejects(() => store.addLeaf({ treeId: "nope", parentId: null, body: "x" }), unknown);
    await assert.rejects(() => store.rewordLeaf({ treeId: "t", leafId: "ld-zzzzzz", body: "x" }), unknown);
    await assert.rejects(() => store.rewordLeaf({ treeId: "../etc/passwd", leafId: "ld-bbbbbb", body: "x" }), unknown);
  });
});

test("a file that changes during the edit is not overwritten", async () => {
  await withVault(async ({ root, make }) => {
    const store = make({
      beforeCommit: async () => {
        await writeFile(join(root, "t.md"), `${TREE}- Added in Obsidian ^ld-cccccc\n`, "utf8");
      },
    });
    await assert.rejects(
      () => store.addLeaf({ treeId: "t", parentId: "ld-aaaaaa", body: "Mine" }),
      (e: unknown) => e instanceof VaultEditError && e.kind === "conflict",
    );
    assert.equal(await readFile(join(root, "t.md"), "utf8"), `${TREE}- Added in Obsidian ^ld-cccccc\n`);
  });
});

test("two edits at the same moment both land", async () => {
  await withVault(async ({ root, make }) => {
    const store = make();
    await Promise.all([
      store.addLeaf({ treeId: "t", parentId: "ld-aaaaaa", body: "One" }),
      store.addLeaf({ treeId: "t", parentId: "ld-aaaaaa", body: "Two" }),
    ]);
    const text = await readFile(join(root, "t.md"), "utf8");
    assert.ok(text.includes("- One ^") && text.includes("- Two ^"));
  });
});

test("a generated id that already exists in the file is skipped", async () => {
  await withVault(async ({ make }) => {
    const ids = ["ld-aaaaaa", "ld-dddddd"];
    const store = make({ newId: () => ids.shift() ?? "ld-ffffff" });
    assert.deepEqual(await store.addLeaf({ treeId: "t", parentId: null, body: "x" }), { leafId: "ld-dddddd" });
  });
});

async function age(path: string): Promise<void> {
  const past = new Date(Date.now() - 120_000);
  await utimes(path, past, past);
}

test("stampIds writes ids into a quiet file and reports the count", async () => {
  await withVault(async ({ root, make }) => {
    await writeFile(join(root, "t.md"), "- Root\n\t- Leaf\n", "utf8");
    await age(join(root, "t.md"));
    const store = make();
    assert.equal(await store.stampIds("t"), 2);
    const rows = (await store.readTree("t")).leaves;
    assert.ok(rows.every((row) => row.id !== null));
    assert.equal(rows[1]?.parentId, rows[0]?.id);
  });
});

test("stampIds leaves a file alone that changed moments ago", async () => {
  await withVault(async ({ root, make }) => {
    await writeFile(join(root, "t.md"), "- Fresh\n", "utf8");
    assert.equal(await make().stampIds("t"), 0);
    assert.equal(await readFile(join(root, "t.md"), "utf8"), "- Fresh\n");
  });
});

test("stampIds does not rewrite a file that has all ids", async () => {
  await withVault(async ({ root, make }) => {
    const path = join(root, "t.md");
    await age(path);
    const before = (await stat(path)).ino;
    assert.equal(await make().stampIds("t"), 0);
    assert.equal((await stat(path)).ino, before);
  });
});

test("addLeaf can make branches, and add an explanation and a source: one write, all readable", async () => {
  await withVault(async ({ root, make }) => {
    const store = make();
    const { leafId } = await store.addLeaf({
      treeId: "t",
      parentId: "ld-aaaaaa",
      branches: ["Syntax"],
      body: "The at sign is sugar",
      explanation: "It means f = log(f).",
      source: "Python notes",
    });
    const rows = (await store.readTree("t")).leaves;
    const branch = rows.find((row) => row.body === "Syntax");
    assert.equal(branch?.parentId, "ld-aaaaaa");
    assert.match(branch?.id ?? "", /^ld-[0-9a-f]{6}$/);
    assert.deepEqual(rows.find((row) => row.id === leafId), { id: leafId, parentId: branch?.id, body: "The at sign is sugar", explanation: "It means f = log(f).", source: "Python notes" });
    const file = await readFile(join(root, "t.md"), "utf8");
    assert.ok(file.includes(`    - The at sign is sugar ^${leafId}\n      It means f = log(f).\n      From [[Python notes]]\n`));
  });
});

test("addLeaf reuses a branch that is already there: a second leaf in the same run shares it", async () => {
  await withVault(async ({ make }) => {
    const store = make();
    await store.addLeaf({ treeId: "t", parentId: null, branches: ["Testing"], body: "Use fakes at the ports" });
    await store.addLeaf({ treeId: "t", parentId: null, branches: ["testing"], body: "Test at the seams" });
    const rows = (await store.readTree("t")).leaves;
    assert.equal(rows.filter((row) => row.body === "Testing").length, 1);
    const testing = rows.find((row) => row.body === "Testing");
    assert.equal(rows.filter((row) => row.parentId === testing?.id).length, 2);
  });
});

test("a bad branch name or source is refused as invalid and writes nothing", async () => {
  await withVault(async ({ root, make }) => {
    const store = make();
    for (const input of [{ branches: [""] }, { source: "a]]b" }, { explanation: "- a bullet" }]) {
      await assert.rejects(store.addLeaf({ treeId: "t", parentId: null, body: "x", ...input }), (error: unknown) => error instanceof VaultEditError && error.kind === "invalid");
    }
    assert.equal(await readFile(join(root, "t.md"), "utf8"), TREE);
  });
});
