import { mkdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";

import { FileVaultStore } from "./adapters/files/file-vault-store.ts";
import { FileBackupStatus } from "./adapters/files/file-backup-status.ts";
import { FileQuestionTypeSource } from "./adapters/files/file-question-type-source.ts";
import { OllamaProvider } from "./adapters/ollama/ollama-provider.ts";
import { SqlitePrimingStore } from "./adapters/sqlite/sqlite-priming-store.ts";
import { SqliteQuestionStore } from "./adapters/sqlite/sqlite-question-store.ts";
import { AiPrimingWriter } from "./core/priming-writer.ts";
import { readPrimingConfig } from "./core/priming-rules.ts";
import { PrimingService } from "./core/priming-service.ts";
import { QuestionService } from "./core/question-service.ts";
import { SqliteReviewLog } from "./adapters/sqlite/sqlite-review-log.ts";
import { FsrsScheduler } from "./adapters/fsrs/fsrs-scheduler.ts";
import { ReviewQueue } from "./core/review-queue.ts";
import { startAppServer } from "./core/app-server.ts";
import { ConfigError, formatConfigError, readVaultConfig } from "./core/vault-config.ts";

/**
 * Composition root: the one place that reads the environment and wires
 * concrete adapters to the ports (coding guidelines, rule 4).
 */

const defaultDbPath = join(homedir(), ".local", "share", "leafdeck", "review-log.db");

const publicDir = new URL("../public/", import.meta.url).pathname;
const port = Number(process.env["PORT"] ?? 8787);
// Tunnels arrive from the LAN; set LEAFDECK_HOST to accept them.
const host = process.env["LEAFDECK_HOST"] ?? "127.0.0.1";
const treesDir = findTreesDir();
const dbPath = process.env["LEAFDECK_DB"] ?? defaultDbPath;

mkdirSync(dirname(dbPath), { recursive: true });

const store = new FileVaultStore({ root: treesDir });
const log = new SqliteReviewLog({ path: dbPath });
// Ten fresh leaves a day by default. LEAFDECK_NEW_PER_DAY overrides it, for example for testing.
const requested = Number(process.env["LEAFDECK_NEW_PER_DAY"] ?? 10);
const newPerDay = Number.isInteger(requested) && requested >= 0 ? requested : 10;
const queue = new ReviewQueue(store, log, new FsrsScheduler(), { newPerDay });
const backup = new FileBackupStatus({ path: process.env["LEAFDECK_BACKUP_STATUS"] ?? join(dirname(dbPath), "last-snapshot") });
// The signed-in Ollama on this machine serves the cloud model, so the app holds no API key.
const provider = new OllamaProvider({
  baseUrl: process.env["LEAFDECK_OLLAMA_URL"] ?? "http://localhost:11434",
  model: process.env["LEAFDECK_MODEL"] ?? "glm-5.3-flash:cloud",
});
// The custom question types live in a note in the vault, in a subfolder the tree list ignores.
const types = new FileQuestionTypeSource({ path: process.env["LEAFDECK_TYPES_FILE"] ?? join(treesDir, "_config", "question-types.md") });
const questions = new QuestionService({ vault: store, store: new SqliteQuestionStore({ path: dbPath }), provider, types });
// Priming: LEAFDECK_PRIMING=off is the kill switch, LEAFDECK_PRIMING_DAYS the gap between showings.
const priming = new PrimingService({
  vault: store,
  editor: store,
  store: new SqlitePrimingStore({ path: dbPath }),
  log,
  writer: new AiPrimingWriter(provider),
  config: readPrimingConfig(process.env),
});
const server = startAppServer({ root: publicDir, port, host, store, queue, log, backup, editor: store, questions, priming });

server.ready.then(() => {
  console.log(`leafdeck on ${server.url} (trees: ${treesDir}, db: ${dbPath})`);
});

/** The folder with the tree files. A missing or wrong setting stops the start with a message that says how to fix it. */
function findTreesDir(): string {
  try {
    const isDirectory = (path: string): boolean => {
      try {
        return statSync(path).isDirectory();
      } catch {
        return false;
      }
    };
    return readVaultConfig(process.env, { isDirectory, home: homedir() });
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(formatConfigError(error));
    process.exit(1);
  }
}
