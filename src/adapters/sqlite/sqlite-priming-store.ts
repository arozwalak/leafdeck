import { DatabaseSync } from "node:sqlite";

import type { FlaggedText, PrimingStore, WrittenText } from "../../ports/priming-store.ts";

export interface SqlitePrimingStoreOptions {
  /** Database file. The review log file serves, so one snapshot covers every table. */
  path: string;
}

export class SqlitePrimingStore implements PrimingStore {
  private readonly db: DatabaseSync;

  constructor(options: SqlitePrimingStoreOptions) {
    this.db = new DatabaseSync(options.path);
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;");
    this.db.exec("CREATE TABLE IF NOT EXISTS priming_written (leaf_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, body_key TEXT NOT NULL)");
    this.db.exec("CREATE TABLE IF NOT EXISTS priming_shown (id INTEGER PRIMARY KEY AUTOINCREMENT, leaf_id TEXT NOT NULL, shown_at TEXT NOT NULL)");
    this.db.exec("CREATE TABLE IF NOT EXISTS priming_flagged (id INTEGER PRIMARY KEY AUTOINCREMENT, leaf_id TEXT NOT NULL, text TEXT NOT NULL, reason TEXT NOT NULL, flagged_at TEXT NOT NULL)");
  }

  async written(leafId: string): Promise<WrittenText | null> {
    const row = this.db.prepare("SELECT fingerprint, body_key FROM priming_written WHERE leaf_id = ?").get(leafId);
    return row === undefined ? null : { fingerprint: row["fingerprint"] as string, bodyKey: row["body_key"] as string };
  }

  async rememberWritten(leafId: string, text: WrittenText): Promise<void> {
    this.db.prepare("INSERT OR REPLACE INTO priming_written (leaf_id, fingerprint, body_key) VALUES (?, ?, ?)").run(leafId, text.fingerprint, text.bodyKey);
  }

  async forgetWritten(leafId: string): Promise<void> {
    this.db.prepare("DELETE FROM priming_written WHERE leaf_id = ?").run(leafId);
  }

  async markPrimed(leafId: string, at: Date): Promise<void> {
    this.db.prepare("INSERT INTO priming_shown (leaf_id, shown_at) VALUES (?, ?)").run(leafId, at.toISOString());
  }

  async lastPrimedAt(leafId: string): Promise<string | null> {
    const row = this.db.prepare("SELECT MAX(shown_at) AS latest FROM priming_shown WHERE leaf_id = ?").get(leafId);
    return (row?.["latest"] as string | null | undefined) ?? null;
  }

  async flag(leafId: string, text: string, reason: string, at: Date): Promise<void> {
    this.db.exec("BEGIN");
    try {
      this.db.prepare("INSERT INTO priming_flagged (leaf_id, text, reason, flagged_at) VALUES (?, ?, ?, ?)").run(leafId, text, reason, at.toISOString());
      this.db.prepare("DELETE FROM priming_written WHERE leaf_id = ?").run(leafId);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  async flagged(leafId: string): Promise<FlaggedText[]> {
    return this.db
      .prepare("SELECT text, reason FROM priming_flagged WHERE leaf_id = ? ORDER BY flagged_at DESC, id DESC LIMIT 3")
      .all(leafId)
      .map((row) => ({ text: row["text"] as string, reason: row["reason"] as string }));
  }
}
