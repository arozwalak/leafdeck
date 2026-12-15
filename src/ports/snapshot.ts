/**
 * Ports for the review-log backup. The job depends on these interfaces,
 * never on SQLite, rsync or SSH directly.
 */

/** A temporary local copy of the store. The job releases it when done. */
export interface SnapshotFile {
  /** Local path of the copy. */
  path: string;
  /** Deletes the temporary copy. */
  release(): Promise<void>;
}

/** Where a consistent copy of the live store comes from. */
export interface SnapshotSource {
  /** Writes a consistent copy of the live store to a temporary file. */
  create(): Promise<SnapshotFile>;
}

/** Where snapshots are kept. Names are flat file names, no paths. */
export interface SnapshotTarget {
  /** Stores the local file under the given name. Rejects if the stored bytes differ. */
  put(localPath: string, name: string): Promise<void>;
  /** Lists the stored names. */
  list(): Promise<string[]>;
  /** Deletes the given stored names. */
  remove(names: readonly string[]): Promise<void>;
}
