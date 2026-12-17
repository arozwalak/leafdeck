import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FileVaultStore } from "../src/adapters/files/file-vault-store.ts";
import type { VaultStore } from "../src/ports/vault-store.ts";

async function withVault(files: Record<string, string>, fn: (store: VaultStore) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "leafdeck-vault-"));
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(root, name), content, "utf8");
  }
  await fn(new FileVaultStore({ root }));
}

/** Every bullet carries a block id, so parent links are visible in the test. */
const LINKED = `# Bipolar disorder

- Bipolar disorder /y_high ^ld-000001
  - Treatment ^ld-000002
    - Lithium is avoided with poor kidney function /d_3
      The kidneys clear lithium, so it builds up. ^ld-000003
    - Follow a stable daily routine ^ld-000004
`;

/** Treatment has no id yet: the app adds block ids in a later feature. */
const PARTIAL = `- Root
  - Unidentified branch
    - Identified leaf ^ld-000009
`;

test("listTrees lists one entry per markdown file", async () => {
  await withVault({ "bipolar.md": LINKED, "notes.txt": "skip" }, async (store) => {
    assert.deepEqual(await store.listTrees(), [{ treeId: "bipolar", name: "Bipolar disorder" }]);
  });
});

test("readTree links every leaf to its parent by indent", async () => {
  await withVault({ "bipolar.md": LINKED }, async (store) => {
    const tree = await store.readTree("bipolar");
    const [root, treatment, lithium, routine] = tree.leaves;
    assert.equal(root?.id, "ld-000001");
    assert.equal(root?.parentId, null);
    assert.equal(treatment?.parentId, "ld-000001");
    assert.equal(lithium?.parentId, "ld-000002");
    assert.equal(routine?.parentId, "ld-000002");
  });
});

test("readTree strips tags from the body", async () => {
  await withVault({ "bipolar.md": LINKED }, async (store) => {
    const tree = await store.readTree("bipolar");
    assert.equal(tree.leaves[0]?.body, "Bipolar disorder");
    assert.equal(tree.leaves[2]?.body, "Lithium is avoided with poor kidney function");
  });
});

test("an unidentified leaf keeps a null id", async () => {
  await withVault({ "t.md": PARTIAL }, async (store) => {
    const tree = await store.readTree("t");
    assert.equal(tree.leaves[0]?.id, null);
    assert.equal(tree.leaves[1]?.id, null);
    assert.equal(tree.leaves[1]?.body, "Unidentified branch");
    assert.equal(tree.leaves[2]?.id, "ld-000009");
  });
});

test("a missing trees folder lists nothing and still rejects reads", async () => {
  const store = new FileVaultStore({ root: join(tmpdir(), "leafdeck-vault-missing-xyz") });
  assert.deepEqual(await store.listTrees(), []);
  await assert.rejects(() => store.readTree("missing"), /unknown tree/);
});

/** The block id sits at the end of the last detail line, text included. */
const DETAIL_ID = `# Tree

- Branch ^ld-000011
  - Leaf with detail
    The detail explains the leaf. ^ld-000012
`;

test("a block id on a text detail line belongs to the leaf above", async () => {
  await withVault({ "t.md": DETAIL_ID }, async (store) => {
    const tree = await store.readTree("t");
    assert.equal(tree.leaves[1]?.id, "ld-000012");
  });
});

/** Yield lives on the branch, difficulty on the leaf: both become row fields. */
const TAGGED = `# Tree

- Branch /y_low
  - Easy leaf /d_2 ^ld-000021
  - Plain leaf ^ld-000022
`;

test("yield and difficulty tags become row fields and leave the body", async () => {
  await withVault({ "t.md": TAGGED }, async (store) => {
    const tree = await store.readTree("t");
    const easy = tree.leaves[1];
    assert.equal(easy?.body, "Easy leaf");
    assert.equal(tree.leaves[0]?.yieldTag, "low");
    assert.equal(easy?.yieldTag, undefined);
    assert.equal(easy?.difficulty, 2);
    // Tags inherit from the branch at queue level, not on the row.
    assert.equal(tree.leaves[0]?.difficulty, undefined);
  });
});

test("readTree rejects an unknown tree id", async () => {
  await withVault({}, async (store) => {
    await assert.rejects(() => store.readTree("missing"), /unknown tree/);
  });
});

test("readTree nests tab-indented bullets, the Obsidian default", async () => {
  await withVault({ "t.md": "- Root ^ld-a\n\t- Branch ^ld-b\n\t\t- Leaf ^ld-c\n" }, async (store) => {
    assert.deepEqual((await store.readTree("t")).leaves.map((row) => row.parentId), [null, "ld-a", "ld-b"]);
  });
});

test("readTree ignores front matter lists and code blocks", async () => {
  await withVault({ "t.md": "---\ntags:\n  - x\n---\n\n```\n- code\n```\n\n- Real ^ld-a\n" }, async (store) => {
    assert.deepEqual((await store.readTree("t")).leaves.map((row) => row.body), ["Real"]);
  });
});

const Q_TAGS = `- Root /q_recall,case ^ld-000001
  - Adds one /q_+why ^ld-000002
  - Mixed /q_why,bogus,Multiple-Choice ^ld-000003
  - Plain ^ld-000004
  - Tag in the middle /q_case and more text ^ld-000005
`;

test("readTree reads /q_ tags: replace, add, names kept as written (lowercase), tag stripped from the body", async () => {
  await withVault({ "q.md": Q_TAGS }, async (store) => {
    const [root, adds, mixed, plain, middle] = (await store.readTree("q")).leaves;
    assert.deepEqual(root?.questionTag, { mode: "replace", names: ["recall", "case"] });
    assert.equal(root?.body, "Root");
    assert.deepEqual(adds?.questionTag, { mode: "add", names: ["why"] });
    assert.deepEqual(mixed?.questionTag, { mode: "replace", names: ["why", "bogus", "multiple-choice"] });
    assert.equal(plain?.questionTag, undefined);
    assert.deepEqual(middle?.questionTag, { mode: "replace", names: ["case"] });
    assert.equal(middle?.body, "Tag in the middle and more text");
  });
});

test("listTrees ignores subfolders: the _config folder with the types note is not a tree", async () => {
  const root = await mkdtemp(join(tmpdir(), "leafdeck-vault-"));
  await writeFile(join(root, "bipolar.md"), LINKED, "utf8");
  await mkdir(join(root, "_config"));
  await writeFile(join(root, "_config", "question-types.md"), "## T\n- shape: reveal\n- stage: new\n\nAsk.\n", "utf8");
  assert.deepEqual((await new FileVaultStore({ root }).listTrees()).map((t) => t.treeId), ["bipolar"]);
});

const EXPLAINED = `- JavaScript ^ld-a00001
  - const cannot be reassigned ^ld-a00002
    A const binding is fixed after it is set.
    The value itself can still change if it is an object.
  - let allows reassignment
    The block id sits on its own line below. ^ld-a00003
  - var is function scoped ^ld-a00004
  - Hoisting moves declarations up
    ^ld-a00005
`;

test("a leaf carries its explanation: the indented lines under the bullet", async () => {
  await withVault({ "js.md": EXPLAINED }, async (store) => {
    const rows = (await store.readTree("js")).leaves;
    const byId = (id: string) => rows.find((row) => row.id === id);
    assert.equal(byId("ld-a00002")?.explanation, "A const binding is fixed after it is set.\nThe value itself can still change if it is an object.");
    assert.equal(byId("ld-a00003")?.explanation, "The block id sits on its own line below.");
    assert.equal(byId("ld-a00004")?.explanation, undefined);
    assert.equal(byId("ld-a00005")?.explanation, undefined);
    assert.equal(byId("ld-a00002")?.body, "const cannot be reassigned");
  });
});

test("readTree reads /p_off and /p_on: own tag only, stripped from the body, any order with other tags", async () => {
  const md = `- Python ^ld-b00001
  - Skip the primer /p_off ^ld-b00002
  - Force the primer /y_high /p_on ^ld-b00003
  - No priming tag ^ld-b00004
  - Odd value /p_maybe ^ld-b00005
`;
  await withVault({ "py.md": md }, async (store) => {
    const rows = (await store.readTree("py")).leaves;
    const byId = (id: string) => rows.find((row) => row.id === id);
    assert.equal(byId("ld-b00002")?.primingTag, "off");
    assert.equal(byId("ld-b00002")?.body, "Skip the primer");
    assert.equal(byId("ld-b00003")?.primingTag, "on");
    assert.equal(byId("ld-b00003")?.yieldTag, "high");
    assert.equal(byId("ld-b00003")?.body, "Force the primer");
    assert.equal(byId("ld-b00004")?.primingTag, undefined);
    assert.equal(byId("ld-b00005")?.primingTag, undefined);
  });
});

const WITH_SOURCE = `- Python ^ld-000001
  - Decorators ^ld-000002
    A decorator wraps a function.
    From [[Python notes]]
  - Closures ^ld-000003
    From [[Python notes]]
  - Generators ^ld-000004
    A generator pauses at yield.
`;

test("a From line is the leaf's source, not part of its explanation", async () => {
  await withVault({ "python.md": WITH_SOURCE }, async (store) => {
    const [, decorators, closures, generators] = (await store.readTree("python")).leaves;
    assert.equal(decorators?.source, "Python notes");
    assert.equal(decorators?.explanation, "A decorator wraps a function.");
    assert.equal(closures?.source, "Python notes");
    assert.equal(closures?.explanation, undefined);
    assert.equal(generators?.source, undefined);
    assert.equal(generators?.explanation, "A generator pauses at yield.");
  });
});

const WITH_PICTURES = `- JavaScript ^ld-000001
  - Closures ^ld-000002
    A closure keeps its scope.
    ![[scope.png|Scope chain]]
    ![[98 Attachments/heap.jpg|300]]
    From [[JavaScript notes]]
  - Hoisting ^ld-000003
    ![[hoist.svg]]
  - Scope ^ld-000004
    Scope is where a name is visible.
    ![[Scope notes]]
`;

test("picture lines are the leaf's pictures, not part of its explanation", async () => {
  await withVault({ "javascript.md": WITH_PICTURES }, async (store) => {
    const [, closures, hoisting, scope] = (await store.readTree("javascript")).leaves;
    assert.deepEqual(closures?.pictures, [{ name: "scope.png", alt: "Scope chain" }, { name: "98 Attachments/heap.jpg", alt: "" }]);
    assert.equal(closures?.explanation, "A closure keeps its scope.");
    assert.equal(closures?.source, "JavaScript notes");
    assert.deepEqual(hoisting?.pictures, [{ name: "hoist.svg", alt: "" }]);
    assert.equal(hoisting?.explanation, undefined);
    assert.equal(scope?.pictures, undefined);
    assert.equal(scope?.explanation, "Scope is where a name is visible.\n![[Scope notes]]");
  });
});

