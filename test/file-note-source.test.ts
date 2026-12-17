import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { FileNoteSource } from "../src/adapters/files/file-note-source.ts";
import { NoteError } from "../src/ports/note-source.ts";

/** Builds a vault folder with the given files. The trees folder is "Leafdeck". */
async function withVault(files: Record<string, string>, fn: (notes: FileNoteSource, root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "leafdeck-notes-"));
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), content, "utf8");
  }
  await fn(new FileNoteSource({ root, skipFolders: [join(root, "Leafdeck")] }), root);
}

const VAULT = {
  "Python decorators.md": "A decorator wraps a function.",
  "Projects/JavaScript closures.md": "A closure keeps its scope.",
  "Leafdeck/Python.md": "- a tree, not a note",
  ".obsidian/workspace.md": "app data",
  "Projects/.trash/old.md": "deleted note",
  "Projects/diagram.png": "not text",
  "Projects/readme.txt": "not markdown",
};

test("lists the markdown notes: no trees folder, no dot folders, no other file types", async () => {
  await withVault(VAULT, async (notes) => {
    const list = await notes.listNotes();
    assert.deepEqual(
      list.map((note) => note.noteId),
      ["Projects/JavaScript closures.md", "Python decorators.md"],
    );
  });
});

test("the title is the file name without the extension", async () => {
  await withVault(VAULT, async (notes) => {
    const list = await notes.listNotes();
    assert.deepEqual(
      list.map((note) => note.title),
      ["JavaScript closures", "Python decorators"],
    );
  });
});

test("a query keeps the notes whose path contains it, in any letter case", async () => {
  await withVault(VAULT, async (notes) => {
    assert.deepEqual(
      (await notes.listNotes("PROJECTS/java")).map((note) => note.noteId),
      ["Projects/JavaScript closures.md"],
    );
    assert.deepEqual(await notes.listNotes("nothing like this"), []);
  });
});

test("the list stops at the limit", async () => {
  const files: Record<string, string> = {};
  for (let i = 0; i < 7; i++) files[`note ${i}.md`] = "text";
  await withVault(files, async (notes, root) => {
    const small = new FileNoteSource({ root, skipFolders: [], limit: 3 });
    assert.equal((await small.listNotes()).length, 3);
  });
});

test("reads one note by its id", async () => {
  await withVault(VAULT, async (notes) => {
    const note = await notes.readNote("Projects/JavaScript closures.md");
    assert.deepEqual(note, { noteId: "Projects/JavaScript closures.md", title: "JavaScript closures", text: "A closure keeps its scope." });
  });
});

test("an id outside the vault is refused as invalid", async () => {
  await withVault(VAULT, async (notes) => {
    for (const bad of ["../secret.md", "/etc/passwd", "Projects/../../secret.md", "Projects\u0000.md"]) {
      await assert.rejects(notes.readNote(bad), (error: unknown) => error instanceof NoteError && error.kind === "invalid");
    }
  });
});

test("a note that is not listed cannot be read: missing, hidden, in the trees folder, or not markdown", async () => {
  await withVault(VAULT, async (notes) => {
    for (const hidden of ["Missing.md", "Leafdeck/Python.md", ".obsidian/workspace.md", "Projects/.trash/old.md", "Projects/readme.txt"]) {
      await assert.rejects(notes.readNote(hidden), (error: unknown) => error instanceof NoteError && error.kind === "unknown", hidden);
    }
  });
});
