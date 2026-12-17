import { DatabaseSync } from "node:sqlite";

import type { Outcome, SettledStore } from "../../ports/settled-store.ts";

export interface SqliteSettledStoreOptions {
  /** Database file. The review log file serves, so one snapshot covers every table. */
  path: string;
}

export class SqliteSettledStore implements SettledStore {
  private readonly db: DatabaseSync;

  constructor(options: SqliteSettledStoreOptions) {
    this.db = new DatabaseSync(options.path);
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;");
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS settled_proposals (note_id TEXT NOT NULL, proposal_id TEXT NOT NULL, outcome TEXT NOT NULL CHECK (outcome IN ('rejected','applied')), settled_at TEXT NOT NULL, PRIMARY KEY (note_id, proposal_id))",
    );
  }

  async settle(noteId: string, proposalIds: readonly string[], outcome: Outcome): Promise<void> {
    const insert = this.db.prepare("INSERT OR REPLACE INTO settled_proposals (note_id, proposal_id, outcome, settled_at) VALUES (?, ?, ?, ?)");
    const now = new Date().toISOString();
    this.db.exec("BEGIN");
    try {
      for (const id of proposalIds) insert.run(noteId, id, outcome, now);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  async settledIds(noteId: string): Promise<ReadonlySet<string>> {
    const rows = this.db.prepare("SELECT proposal_id FROM settled_proposals WHERE note_id = ?").all(noteId);
    return new Set(rows.map((row) => row["proposal_id"] as string));
  }
}
