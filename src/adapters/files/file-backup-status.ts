import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import type { BackupStatus } from "../../ports/backup-status.ts";

export interface FileBackupStatusOptions {
  /** Path of the status file. */
  path: string;
}

/** Keeps the last good snapshot time as one ISO line in a file. */
export class FileBackupStatus implements BackupStatus {
  private readonly path: string;

  constructor(options: FileBackupStatusOptions) {
    this.path = options.path;
  }

  /** Writes to a temporary file, then renames, so a reader never sees half a line. */
  async record(at: Date): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    const temp = `${this.path}.tmp`;
    await writeFile(temp, `${at.toISOString()}\n`, "utf8");
    await rename(temp, this.path);
  }

  /** Returns null when the file is missing or does not hold a valid time. */
  async lastSuccess(): Promise<Date | null> {
    const text = await readFile(this.path, "utf8").catch(() => null);
    if (text === null) return null;
    const time = new Date(text.trim());
    return Number.isNaN(time.getTime()) ? null : time;
  }
}
