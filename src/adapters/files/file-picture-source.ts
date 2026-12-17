import { lstat, readdir, readFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";

import { PictureError, type PictureFile, type PictureSource } from "../../ports/picture-source.ts";

export interface FilePictureSourceOptions {
  /** The vault folder. */
  root: string;
  /** The biggest file to read, in bytes. Default 20 MB. */
  maxBytes?: number;
  /** The clock, in milliseconds. Default Date.now. */
  now?: () => number;
  /** After a name was not found, the least time before the vault is walked again. Default 5 seconds. */
  retryAfterMs?: number;
}

const DEFAULT_MAX_BYTES = 20 * 1024 * 1024;
const DEFAULT_RETRY_MS = 5000;
const PLACEHOLDER = /^\.(.+)\.icloud$/;

const TYPES: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

/** One image file of the vault, by its path from the vault root. */
interface Entry {
  path: string;
  /** True for an iCloud placeholder: the picture exists, but not on this Mac yet. */
  placeholder: boolean;
}

/**
 * Finds the pictures of a vault folder by Obsidian's rule: a name matches the end of a file's path,
 * in any letter case. Dot folders and links stay out. A file that iCloud has not downloaded is "not ready".
 */
export class FilePictureSource implements PictureSource {
  private readonly root: string;
  private readonly maxBytes: number;
  private readonly now: () => number;
  private readonly retryAfterMs: number;
  private index: Entry[] | null = null;
  private builtAt = 0;

  constructor(options: FilePictureSourceOptions) {
    this.root = resolve(options.root);
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    this.now = options.now ?? Date.now;
    this.retryAfterMs = options.retryAfterMs ?? DEFAULT_RETRY_MS;
  }

  async find(name: string): Promise<PictureFile> {
    const wanted = this.normalise(name);
    if (wanted === null) throw new PictureError("not-found", `no picture "${name}"`);
    let entry = this.match(wanted);
    if (entry === undefined) {
      // The index can be old: look again, but not for every miss.
      if (this.index !== null && this.now() - this.builtAt < this.retryAfterMs) throw new PictureError("not-found", `no picture "${name}"`);
      await this.rebuild();
      entry = this.match(wanted);
    }
    if (entry === undefined) throw new PictureError("not-found", `no picture "${name}"`);
    return this.read(entry, name);
  }

  /** The name in lower case with "/" between folders, or null when it cannot be a picture name. */
  private normalise(name: string): string | null {
    const parts = name.split("/");
    if (name === "" || name.includes("\u0000") || name.includes("\\") || parts.some((part) => part === "" || part === "." || part === "..")) return null;
    if (!(extname(name).toLowerCase() in TYPES)) return null;
    return name.toLowerCase();
  }

  /** The best entry for a name: fewest folders, then fewest characters, then path order. */
  private match(wanted: string): Entry | undefined {
    const hits = (this.index ?? []).filter((entry) => {
      const path = entry.path.toLowerCase();
      return path === wanted || path.endsWith(`/${wanted}`);
    });
    return hits.sort((a, b) => a.path.split("/").length - b.path.split("/").length || a.path.length - b.path.length || a.path.localeCompare(b.path))[0];
  }

  private async read(entry: Entry, name: string): Promise<PictureFile> {
    if (entry.placeholder) throw new PictureError("not-ready", `"${name}" is not downloaded from iCloud yet`);
    const full = join(this.root, ...entry.path.split("/"));
    const info = await lstat(full).catch(() => null);
    if (info === null || !info.isFile()) {
      // The file went away after the walk: the next miss may walk again.
      this.index = null;
      throw new PictureError("not-found", `no picture "${name}"`);
    }
    // An evicted iCloud file reports a size but holds no disk blocks. Reading it would start a download.
    if (info.size > 0 && info.blocks === 0) throw new PictureError("not-ready", `"${name}" is not downloaded from iCloud yet`);
    if (info.size > this.maxBytes) throw new PictureError("too-large", `"${name}" is larger than ${this.maxBytes} bytes`);
    const bytes = await readFile(full);
    return { bytes, mime: TYPES[extname(full).toLowerCase()] ?? "application/octet-stream", version: `${info.mtimeMs}-${info.size}`, path: entry.path };
  }

  private async rebuild(): Promise<void> {
    this.index = await this.walk(this.root, "");
    this.builtAt = this.now();
  }

  /** The image files and iCloud placeholders under a folder. A folder that cannot be read counts as empty. */
  private async walk(folder: string, prefix: string): Promise<Entry[]> {
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    const found: Entry[] = [];
    for (const entry of entries) {
      const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      const placeholder = PLACEHOLDER.exec(entry.name)?.[1];
      if (placeholder !== undefined && entry.isFile() && extname(placeholder).toLowerCase() in TYPES) {
        found.push({ path: prefix === "" ? placeholder : `${prefix}/${placeholder}`, placeholder: true });
        continue;
      }
      if (entry.name.startsWith(".")) continue;
      if (entry.isDirectory()) found.push(...(await this.walk(join(folder, entry.name), path)));
      else if (entry.isFile() && extname(entry.name).toLowerCase() in TYPES) found.push({ path, placeholder: false });
    }
    return found.filter((entry) => !entry.placeholder || !found.some((other) => !other.placeholder && other.path === entry.path));
  }
}
