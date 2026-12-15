const HOUR_MS = 3_600_000;
/** A snapshot older than this is stale. The job runs every hour. */
const MAX_AGE_MS = 3 * HOUR_MS;

export interface BackupHealth {
  /** False when the last good snapshot is stale or missing. */
  ok: boolean;
  /** ISO time of the last good snapshot, or null. */
  lastAt: string | null;
  /** Whole hours since the last good snapshot, or null. */
  ageHours: number | null;
}

/** Judges the backup: healthy only when a good snapshot is at most 3 hours old. */
export function backupHealth(last: Date | null, now: Date): BackupHealth {
  if (last === null) return { ok: false, lastAt: null, ageHours: null };
  const age = now.getTime() - last.getTime();
  return { ok: age <= MAX_AGE_MS, lastAt: last.toISOString(), ageHours: Math.floor(age / HOUR_MS) };
}
