import assert from "node:assert/strict";
import { test } from "node:test";

import { PictureCatalog, pictureLinks } from "../src/core/picture-catalog.ts";
import { MemoryVaultStore } from "../src/adapters/memory/memory-vault-store.ts";

test("a picture link has the name, the url that serves it, and the alt text", () => {
  assert.deepEqual(pictureLinks([{ name: "98 Attachments/closure scope.png", alt: "Scope chain" }]), [
    { name: "98 Attachments/closure scope.png", url: "/api/picture/98%20Attachments%2Fclosure%20scope.png", alt: "Scope chain" },
  ]);
});

test("no pictures give an empty list", () => {
  assert.deepEqual(pictureLinks(undefined), []);
  assert.deepEqual(pictureLinks([]), []);
});

test("the catalog lists the pictures of one leaf, in file order", async () => {
  const store = new MemoryVaultStore([
    { id: "ld-a", parentId: null, body: "JavaScript" },
    { id: "ld-b", parentId: "ld-a", body: "A closure keeps its scope", pictures: [{ name: "a.png", alt: "" }, { name: "b.svg", alt: "Heap" }] },
  ]);
  const catalog = new PictureCatalog({ store });
  assert.deepEqual((await catalog.picturesFor({ treeId: "t1", leafId: "ld-b" })).map((link) => link.name), ["a.png", "b.svg"]);
  assert.deepEqual(await catalog.picturesFor({ treeId: "t1", leafId: "ld-a" }), []);
});

test("an unknown leaf or tree has no pictures", async () => {
  const catalog = new PictureCatalog({ store: new MemoryVaultStore([{ id: "ld-a", parentId: null, body: "JS" }]) });
  assert.deepEqual(await catalog.picturesFor({ treeId: "t1", leafId: "ld-zzz" }), []);
  assert.deepEqual(await catalog.picturesFor({ treeId: "nope", leafId: "ld-a" }), []);
});
