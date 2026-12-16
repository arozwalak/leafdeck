import { DatabaseSync } from "node:sqlite";

import { isMarker, type Grade, type LogEntry, type ReviewLog } from "../../ports/review-log.ts";

export interface SqliteReviewLogOptions {
  /** SQLite database file. The adapter creates the file and schema. */
  path: string;
}

const GRADES: Readonly<Record<Grade, true>> = { again: true, hard: true, good: true, easy: true };
const MARKERS: Readonly<Record<string, true>> = { reset: true, unreset: true };

/** Guards one entry before any row is written. */
function validate(entry: LogEntry): string {
  if (isMarker(entry)) {
    if (!(entry.marker in MARKERS)) return `unknown marker: ${String(entry.marker)}`;
  } else if (!(entry.grade in GRADES)) {
    return `unknown grade: ${String(entry.grade)}`;
  }
  if (entry.treeId === "") return "empty treeId";
  if (entry.leafId === "") return "empty leafId";
  if (Number.isNaN(Date.parse(entry.reviewedAt))) return `bad reviewedAt: ${entry.reviewedAt}`;
  return "";
}

/** The review table. A grade row has a grade; a marker row has none. */
const CREATE_TABLE = `
  CREATE TABLE review_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tree_id TEXT NOT NULL,
    leaf_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'grade' CHECK (kind IN ('grade','reset','unreset')),
    grade TEXT CHECK (grade IS NULL OR grade IN ('again','hard','good','easy')),
    reviewed_at TEXT NOT NULL,
    event_id TEXT,
    CHECK ((kind = 'grade') = (grade IS NOT NULL))
  )
`;

/** One device event id counts once. Rows without an event id stay out of the index. */
const CREATE_EVENT_INDEX = "CREATE UNIQUE INDEX IF NOT EXISTS review_events_event_id ON review_events (event_id) WHERE event_id IS NOT NULL";

/** The review truth store: an append-only SQLite table in WAL mode. */
export class SqliteReviewLog implements ReviewLog {
  private readonly db: DatabaseSync;

  constructor(options: SqliteReviewLogOptions) {
    this.db = new DatabaseSync(options.path);
    this.db.exec("PRAGMA journal_mode = WAL");
    this.prepareSchema();
  }

  /** Creates the table, or rebuilds a pre-marker table without losing a row. */
  private prepareSchema(): void {
    const columns = this.db.prepare("PRAGMA table_info(review_events)").all() as Array<{ name: string }>;
    if (columns.length === 0) {
      this.db.exec(CREATE_TABLE);
      this.db.exec(CREATE_EVENT_INDEX);
      return;
    }
    if (columns.some((column) => column.name === "kind")) {
      if (!columns.some((column) => column.name === "event_id")) this.db.exec("ALTER TABLE review_events ADD COLUMN event_id TEXT");
      this.db.exec(CREATE_EVENT_INDEX);
      return;
    }
    this.db.exec("BEGIN");
    try {
      this.db.exec("ALTER TABLE review_events RENAME TO review_events_old");
      this.db.exec(CREATE_TABLE);
      this.db.exec(`
        INSERT INTO review_events (id, tree_id, leaf_id, kind, grade, reviewed_at)
        SELECT id, tree_id, leaf_id, 'grade', grade, reviewed_at FROM review_events_old ORDER BY id
      `);
      this.db.exec("DROP TABLE review_events_old");
      this.db.exec(CREATE_EVENT_INDEX);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  async append(entries: readonly LogEntry[]): Promise<LogEntry[]> {
    for (const entry of entries) {
      const problem = validate(entry);
      if (problem !== "") throw new Error(`invalid review event: ${problem}`);
    }
    const stored: LogEntry[] = [];
    this.db.exec("BEGIN");
    try {
      const insert = this.db.prepare(
        "INSERT INTO review_events (tree_id, leaf_id, kind, grade, reviewed_at, event_id) VALUES (?, ?, ?, ?, ?, ?)",
      );
      const known = this.db.prepare("SELECT 1 FROM review_events WHERE event_id = ?");
      for (const entry of entries) {
        // A device sends an event again until it hears back: a known id is skipped.
        if (entry.eventId !== undefined && known.get(entry.eventId) !== undefined) continue;
        const eventId = entry.eventId ?? null;
        if (isMarker(entry)) insert.run(entry.treeId, entry.leafId, entry.marker, null, entry.reviewedAt, eventId);
        else insert.run(entry.treeId, entry.leafId, "grade", entry.grade, entry.reviewedAt, eventId);
        stored.push(entry);
      }
      this.db.exec("COMMIT");
      return stored;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  async readAll(): Promise<LogEntry[]> {
    // The columns follow our own schema, so the cast keeps the truth.
    const rows = this.db
      .prepare("SELECT tree_id, leaf_id, kind, grade, reviewed_at, event_id FROM review_events ORDER BY id")
      .all() as Array<{ tree_id: string; leaf_id: string; kind: string; grade: string | null; reviewed_at: string; event_id: string | null }>;
    return rows.map((row): LogEntry => {
      const eventId = row.event_id === null ? {} : { eventId: row.event_id };
      if (row.kind === "grade") {
        return { treeId: row.tree_id, leafId: row.leaf_id, grade: row.grade as Grade, reviewedAt: row.reviewed_at, ...eventId };
      }
      return { treeId: row.tree_id, leafId: row.leaf_id, marker: row.kind as "reset" | "unreset", reviewedAt: row.reviewed_at, ...eventId };
    });
  }
}
