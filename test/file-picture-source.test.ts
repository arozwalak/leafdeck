import assert from "node:assert/strict";
import { mkdir, mkdtemp, open, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { FilePictureSource } from "../src/adapters/files/file-picture-source.ts";
import { PictureError } from "../src/ports/picture-source.ts";

/** A vault folder with the given files (path to text). Returns the root. */
async function vaultWith(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "leafdeck-pic-"));
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}

/** The kind of the error that a find rejects with, or "found". */
async function outcome(source: FilePictureSource, name: string): Promise<string> {
  try {
    await source.find(name);
    return "found";
  } catch (error) {
    return error instanceof PictureError ? error.kind : `other: ${String(error)}`;
  }
}

test("a bare name finds the file anywhere in the vault, with its bytes, type and path", async () => {
  const root = await vaultWith({ "98 Attachments/closure scope.png": "PNGDATA" });
  const picture = await new FilePictureSource({ root }).find("closure scope.png");
  assert.equal(Buffer.from(picture.bytes).toString(), "PNGDATA");
  assert.equal(picture.mime, "image/png");
  assert.equal(picture.path, "98 Attachments/closure scope.png");
});

test("a path finds the file from the vault root, and a path tail finds it under any folder", async () => {
  const root = await vaultWith({ "98 Attachments/js/heap.jpg": "JPG" });
  const source = new FilePictureSource({ root });
  assert.equal((await source.find("98 Attachments/js/heap.jpg")).path, "98 Attachments/js/heap.jpg");
  assert.equal((await source.find("js/heap.jpg")).path, "98 Attachments/js/heap.jpg");
  assert.equal(await outcome(source, "ttachments/js/heap.jpg"), "not-found");
});

test("the match ignores letter case, like Obsidian", async () => {
  const root = await vaultWith({ "Pics/Scope.PNG": "x" });
  assert.equal((await new FilePictureSource({ root }).find("scope.png")).path, "Pics/Scope.PNG");
});

test("the file type sets the media type", async () => {
  const root = await vaultWith({ "a.png": "x", "b.jpg": "x", "c.jpeg": "x", "d.gif": "x", "e.webp": "x", "f.svg": "<svg/>" });
  const source = new FilePictureSource({ root });
  const types = await Promise.all(["a.png", "b.jpg", "c.jpeg", "d.gif", "e.webp", "f.svg"].map(async (name) => (await source.find(name)).mime));
  assert.deepEqual(types, ["image/png", "image/jpeg", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"]);
});

test("when two folders hold the same name, the shortest path wins: fewer folders first, then fewer characters", async () => {
  const root = await vaultWith({ "A/B/C/x.png": "deep", "Zeta/x.png": "two", "Y/x.png": "short", "x.png.bak": "no" });
  assert.equal((await new FilePictureSource({ root }).find("x.png")).path, "Y/x.png");
  const top = await vaultWith({ "Pics/x.png": "pics", "x.png": "top" });
  assert.equal((await new FilePictureSource({ root: top }).find("x.png")).path, "x.png");
});

test("a name that no image file has is not found; a note, a pdf and an empty name are not pictures", async () => {
  const root = await vaultWith({ "notes/Python.md": "x", "book.pdf": "x", "real.png": "x" });
  const source = new FilePictureSource({ root });
  for (const name of ["missing.png", "Python.md", "book.pdf", "real", ""]) assert.equal(await outcome(source, name), "not-found", name);
});

test("a name that leaves the vault is not found", async () => {
  const root = await vaultWith({ "real.png": "x" });
  const outside = await vaultWith({ "secret.png": "x" });
  const source = new FilePictureSource({ root });
  for (const name of ["../secret.png", `${outside}/secret.png`, "/etc/hosts.png", "a/../real.png", "..\\secret.png", "real.png\u0000.png"]) {
    assert.equal(await outcome(source, name), "not-found", name);
  }
});

test("dot folders and links are not offered", async () => {
  const root = await vaultWith({ ".trash/gone.png": "x", ".obsidian/icon.png": "x" });
  const outside = await vaultWith({ "secret.png": "x" });
  await symlink(join(outside, "secret.png"), join(root, "link.png"));
  const source = new FilePictureSource({ root });
  for (const name of ["gone.png", "icon.png", "link.png"]) assert.equal(await outcome(source, name), "not-found", name);
});

test("a file that the Mac has not downloaded from iCloud is not ready, with no wait", async () => {
  const root = await vaultWith({});
  // A sparse file reports a size but takes no disk blocks, as an evicted iCloud file does.
  const handle = await open(join(root, "cloud.png"), "w");
  await handle.truncate(5000);
  await handle.close();
  assert.equal(await outcome(new FilePictureSource({ root }), "cloud.png"), "not-ready");
});

test("an iCloud placeholder file stands for a picture that is not ready", async () => {
  const root = await vaultWith({ "Pics/.cloud.png.icloud": "placeholder" });
  assert.equal(await outcome(new FilePictureSource({ root }), "cloud.png"), "not-ready");
});

test("a file over the size limit is too large", async () => {
  const root = await vaultWith({ "big.png": "0123456789", "small.png": "0123" });
  const source = new FilePictureSource({ root, maxBytes: 8 });
  assert.equal(await outcome(source, "big.png"), "too-large");
  assert.equal(await outcome(source, "small.png"), "found");
});

test("the version changes when the file changes", async () => {
  const root = await vaultWith({ "a.png": "one" });
  const source = new FilePictureSource({ root });
  const first = (await source.find("a.png")).version;
  await writeFile(join(root, "a.png"), "second text");
  assert.notEqual((await source.find("a.png")).version, first);
});

test("a picture added after the first lookup is found once the retry delay has passed, not before", async () => {
  const root = await vaultWith({ "old.png": "x" });
  let now = 1_000_000;
  const source = new FilePictureSource({ root, now: () => now, retryAfterMs: 5000 });
  assert.equal(await outcome(source, "late.png"), "not-found");
  await writeFile(join(root, "late.png"), "x");
  now += 1000;
  assert.equal(await outcome(source, "late.png"), "not-found");
  now += 5000;
  assert.equal(await outcome(source, "late.png"), "found");
});

test("a file that was deleted after the index was built is not found", async () => {
  const root = await vaultWith({ "a.png": "x" });
  const source = new FilePictureSource({ root });
  assert.equal(await outcome(source, "a.png"), "found");
  const { rm } = await import("node:fs/promises");
  await rm(join(root, "a.png"));
  assert.equal(await outcome(source, "a.png"), "not-found");
});
