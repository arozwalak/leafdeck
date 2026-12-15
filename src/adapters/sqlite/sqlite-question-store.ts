import { DatabaseSync } from "node:sqlite";

import type { FlaggedQuestion, NewQuestion, QuestionStore, QuestionType, StoredQuestion } from "../../ports/question-store.ts";

export interface SqliteQuestionStoreOptions {
  /** Database file. The review log file serves, so one snapshot covers both. */
  path: string;
}

export class SqliteQuestionStore implements QuestionStore {
  private readonly db: DatabaseSync;

  constructor(options: SqliteQuestionStoreOptions) {
    this.db = new DatabaseSync(options.path);
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;");
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS questions (leaf_id TEXT PRIMARY KEY, type TEXT NOT NULL, body_key TEXT NOT NULL, question TEXT NOT NULL, options TEXT NOT NULL, answer INTEGER NOT NULL, uses INTEGER NOT NULL DEFAULT 0)",
    );
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS flagged_questions (id INTEGER PRIMARY KEY AUTOINCREMENT, leaf_id TEXT NOT NULL, question TEXT NOT NULL, reason TEXT NOT NULL, flagged_at TEXT NOT NULL)",
    );
  }

  async get(leafId: string): Promise<StoredQuestion | null> {
    const row = this.db.prepare("SELECT * FROM questions WHERE leaf_id = ?").get(leafId);
    if (row === undefined) return null;
    return {
      leafId,
      type: row["type"] as QuestionType,
      bodyKey: row["body_key"] as string,
      question: row["question"] as string,
      options: JSON.parse(row["options"] as string) as string[],
      answer: Number(row["answer"]),
      uses: Number(row["uses"]),
    };
  }

  async put(q: NewQuestion): Promise<void> {
    this.db
      .prepare("INSERT OR REPLACE INTO questions (leaf_id, type, body_key, question, options, answer, uses) VALUES (?, ?, ?, ?, ?, ?, 0)")
      .run(q.leafId, q.type, q.bodyKey, q.question, JSON.stringify(q.options), q.answer);
  }

  async used(leafId: string): Promise<void> {
    this.db.prepare("UPDATE questions SET uses = uses + 1 WHERE leaf_id = ?").run(leafId);
  }

  async flag(leafId: string, reason: string, at: Date): Promise<boolean> {
    const row = this.db.prepare("SELECT question FROM questions WHERE leaf_id = ?").get(leafId);
    if (row === undefined) return false;
    this.db.exec("BEGIN");
    try {
      this.db
        .prepare("INSERT INTO flagged_questions (leaf_id, question, reason, flagged_at) VALUES (?, ?, ?, ?)")
        .run(leafId, row["question"] as string, reason, at.toISOString());
      this.db.prepare("DELETE FROM questions WHERE leaf_id = ?").run(leafId);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return true;
  }

  async flagged(leafId: string): Promise<FlaggedQuestion[]> {
    return this.db
      .prepare("SELECT question, reason FROM flagged_questions WHERE leaf_id = ? ORDER BY flagged_at DESC, id DESC LIMIT 3")
      .all(leafId)
      .map((row) => ({ question: row["question"] as string, reason: row["reason"] as string }));
  }
}
