import type { BackupStatus } from "../ports/backup-status.ts";
import type { SnapshotSource, SnapshotTarget } from "../ports/snapshot.ts";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Every snapshot of this window stays. */
const KEEP_ALL_MS = 48 * HOUR_MS;
/** Past the window, one snapshot a day stays until this age. */
const KEEP_DAILY_MS = 30 * DAY_MS;

const NAME = /^review-log-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\.db$/;

/** Builds the snapshot file name for an instant, e.g. review-log-20261210T123000Z.db. */
export function snapshotName(at: Date): string {
  const stamp = at.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  return `review-log-${stamp}.db`;
}

/** Reads the instant out of a snapshot name; null for any other file name. */
function snapshotTime(name: string): Date | null {
  const match = NAME.exec(name);
  if (match === null) return null;
  const [, y, mo, d, h, mi, s] = match;
  return new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}Z`);
}

/**
 * Names to delete: every snapshot of the last 48 hours stays, then the newest
 * snapshot of each day stays for 30 days. Names that do not match the
 * snapshot pattern are never listed, so unrelated files stay safe.
 */
export function expiredSnapshots(names: readonly string[], now: Date): string[] {
  const dated = names
    .map((name) => ({ name, time: snapshotTime(name) }))
    .filter((entry): entry is { name: string; time: Date } => entry.time !== null);
  const newestOfDay = new Map<string, { name: string; time: Date }>();
  for (const entry of dated) {
    const day = entry.time.toISOString().slice(0, 10);
    const best = newestOfDay.get(day);
    if (best === undefined || entry.time > best.time) newestOfDay.set(day, entry);
  }
  return dated
    .filter(({ name, time }) => {
      const age = now.getTime() - time.getTime();
      if (age <= KEEP_ALL_MS) return false;
      if (age > KEEP_DAILY_MS) return true;
      return newestOfDay.get(time.toISOString().slice(0, 10))?.name !== name;
    })
    .map((entry) => entry.name);
}

export interface SnapshotResult {
  /** The name the new snapshot got on the target. */
  name: string;
  /** Names the run deleted by the retention rule. */
  removed: string[];
}

/** One backup run: copy, upload, then prune. Owns no IO itself. */
export class SnapshotJob {
  private readonly source: SnapshotSource;
  private readonly target: SnapshotTarget;
  private readonly status: BackupStatus;

  constructor(source: SnapshotSource, target: SnapshotTarget, status: BackupStatus) {
    this.source = source;
    this.target = target;
    this.status = status;
  }

  /** Uploads a fresh snapshot, notes the success, then prunes. A failed upload changes nothing. */
  async run(now: Date): Promise<SnapshotResult> {
    const name = snapshotName(now);
    const file = await this.source.create();
    try {
      await this.target.put(file.path, name);
    } finally {
      await file.release();
    }
    await this.status.record(now);
    const removed = expiredSnapshots(await this.target.list(), now);
    if (removed.length > 0) await this.target.remove(removed);
    return { name, removed };
  }
}
