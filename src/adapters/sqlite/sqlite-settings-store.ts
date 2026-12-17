import { DatabaseSync } from "node:sqlite";

import type { SettingValue, SettingsChange, SettingsStore } from "../../ports/settings-store.ts";

export interface SqliteSettingsStoreOptions {
  /** Database file. The review log file serves, so one snapshot covers every table. */
  path: string;
}

export class SqliteSettingsStore implements SettingsStore {
  private readonly db: DatabaseSync;

  constructor(options: SqliteSettingsStoreOptions) {
    this.db = new DatabaseSync(options.path);
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;");
    this.db.exec("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  }

  async readAll(): Promise<Readonly<Record<string, SettingValue>>> {
    const out: Record<string, SettingValue> = {};
    for (const row of this.db.prepare("SELECT key, value FROM settings").all()) {
      const value = parse(row["value"] as string);
      // A row that was edited by hand and is not a number or a switch is skipped.
      if (value !== undefined) out[row["key"] as string] = value;
    }
    return out;
  }

  async apply(change: SettingsChange): Promise<void> {
    const remove = this.db.prepare("DELETE FROM settings WHERE key = ?");
    const save = this.db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)");
    this.db.exec("BEGIN");
    try {
      for (const key of change.remove) remove.run(key);
      for (const [key, value] of Object.entries(change.set)) save.run(key, JSON.stringify(value));
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}

function parse(text: string): SettingValue | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "number" || typeof value === "boolean" ? value : undefined;
  } catch {
    return undefined;
  }
}
