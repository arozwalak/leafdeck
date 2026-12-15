import type { BackupStatus } from "../../ports/backup-status.ts";

/** Fake for tests. Holds the last success in memory. */
export class MemoryBackupStatus implements BackupStatus {
  private last: Date | null = null;

  async record(at: Date): Promise<void> {
    this.last = at;
  }

  async lastSuccess(): Promise<Date | null> {
    return this.last;
  }
}
