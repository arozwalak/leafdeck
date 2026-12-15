/** Where the backup job notes its last good run, and where the app reads it. */
export interface BackupStatus {
  /** Notes the time of a good snapshot. */
  record(at: Date): Promise<void>;
  /** Time of the last good snapshot, or null when none is on record. */
  lastSuccess(): Promise<Date | null>;
}
