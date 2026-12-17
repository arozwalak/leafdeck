import { lstat, readdir, readFile } from "node:fs/promises";
import { basename, isAbsolute, join, resolve, sep } from "node:path";

import { NoteError, type Note, type NoteInfo, type NoteSource } from "../../ports/note-source.ts";

export interface FileNoteSourceOptions {
  /** The vault folder. */
  root: string;
  /** Folders inside the vault that hold no notes, such as the trees folder. */
  skipFolders: readonly string[];
  /** The most notes one list returns. Default 50. */
  limit?: number;
}

const DEFAULT_LIMIT = 50;
const ENDING = ".md";

/** Reads the markdown notes of a vault folder. Dot folders, links and the skipped folders stay out. */
export class FileNoteSource implements NoteSource {
  private readonly root: string;
  private readonly skip: readonly string[];
  private readonly limit: number;

  constructor(options: FileNoteSourceOptions) {
    this.root = resolve(options.root);
    this.skip = options.skipFolders.map((folder) => resolve(folder));
    this.limit = options.limit ?? DEFAULT_LIMIT;
  }

  async listNotes(query = ""): Promise<readonly NoteInfo[]> {
    const ids = await this.walk(this.root);
    const wanted = query.trim().toLowerCase();
    return ids
      .filter((id) => id.toLowerCase().includes(wanted))
      .sort()
      .slice(0, this.limit)
      .map((noteId) => ({ noteId, title: titleOf(noteId) }));
  }

  async readNote(noteId: string): Promise<Note> {
    const path = this.pathOf(noteId);
    const info = await lstat(path).catch(() => null);
    if (info === null || !info.isFile()) throw new NoteError("unknown", `no note "${noteId}"`);
    return { noteId, title: titleOf(noteId), text: await readFile(path, "utf8") };
  }

  /** The file path of an id. A bad id or a note that the list would not offer is refused. */
  private pathOf(noteId: string): string {
    const parts = noteId.split("/");
    if (noteId === "" || noteId.includes("\u0000") || noteId.includes("\\") || isAbsolute(noteId) || parts.some((part) => part === "" || part === "." || part === "..")) {
      throw new NoteError("invalid", `"${noteId}" is not a note id`);
    }
    const path = resolve(join(this.root, ...parts));
    const folders = parts.slice(0, -1);
    if (!path.startsWith(this.root + sep) || !noteId.endsWith(ENDING) || parts.some((part) => part.startsWith(".")) || this.isSkipped(resolve(join(this.root, ...folders)))) {
      throw new NoteError("unknown", `no note "${noteId}"`);
    }
    return path;
  }

  private isSkipped(folder: string): boolean {
    return this.skip.some((skipped) => folder === skipped || folder.startsWith(skipped + sep));
  }

  /** The ids of every note under a folder. A folder that cannot be read counts as empty. */
  private async walk(folder: string): Promise<string[]> {
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    const found: string[] = [];
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        if (!this.isSkipped(path)) found.push(...(await this.walk(path)));
      } else if (entry.isFile() && entry.name.endsWith(ENDING)) {
        found.push(path.slice(this.root.length + 1).split(sep).join("/"));
      }
    }
    return found;
  }
}

function titleOf(noteId: string): string {
  return basename(noteId, ENDING);
}
