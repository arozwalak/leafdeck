import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { SnapshotFile, SnapshotSource } from "../../ports/snapshot.ts";

export interface SqliteSnapshotSourceOptions {
  /** The live SQLite file to copy. */
  path: string;
}

/** Makes a consistent copy of the live review log with VACUUM INTO. */
export class SqliteSnapshotSource implements SnapshotSource {
  private readonly path: string;

  constructor(options: SqliteSnapshotSourceOptions) {
    this.path = options.path;
  }

  async create(): Promise<SnapshotFile> {
    // Opening a missing file would create an empty database and hide the problem.
    if (!existsSync(this.path)) throw new Error(`no database at ${this.path}`);
    const dir = await mkdtemp(join(tmpdir(), "leafdeck-snapshot-"));
    const copy = join(dir, "copy.db");
    const db = new DatabaseSync(this.path, { readOnly: true });
    try {
      // The target path comes from mkdtemp, so it holds no quote characters.
      db.exec(`VACUUM INTO '${copy}'`);
    } catch (error) {
      await rm(dir, { recursive: true, force: true });
      throw error;
    } finally {
      db.close();
    }
    return { path: copy, release: () => rm(dir, { recursive: true, force: true }) };
  }
}
